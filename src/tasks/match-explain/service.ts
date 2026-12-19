import { canonicalJson, computeEvidenceContentSha256, sha256Hex } from "./digest.js";
import { loadPromptPackage, renderRequest } from "./prompt.js";
import type { PromptPackage } from "./prompt.js";
import {
  inputSchemaDigest,
  outputSchemaDigest,
  validateInput,
  validateOutput,
  validateResultData,
} from "./schemas.js";
import { resolveQuote } from "./spans.js";
import type {
  AdapterResponse,
  EvidenceReference,
  ExtractionAdapter,
  FailureCode,
  MatchExplainInput,
  MatchExplainOutput,
  MatchExplainResult,
  MatchExplainResultData,
  ResultExplanation,
  ResultReviewFlag,
  SpannedEvidenceReference,
} from "./types.js";

/**
 * Task budget for model-visible evidence text, in UTF-16 code units, across
 * all supplied matches. Inputs above it are rejected (INVALID_INPUT), never
 * truncated.
 */
export const MAX_TOTAL_EVIDENCE_UTF16 = 48_000;

/**
 * Hard bound on adapter output text, in UTF-16 code units, enforced before
 * JSON parsing.
 */
export const MAX_MODEL_OUTPUT_LENGTH = 1_048_576;

export interface MatchExplainService {
  execute(input: unknown): Promise<MatchExplainResult>;
}

export interface CreateMatchExplainServiceOptions {
  adapter: ExtractionAdapter;
}

class TaskFailure extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

const fail = (code: FailureCode): MatchExplainResult => ({
  status: "failed",
  error: { code },
});

export function createMatchExplainService(
  options: CreateMatchExplainServiceOptions,
): MatchExplainService {
  const { adapter } = options;
  // Fails fast (throws) at construction if the pinned prompt was altered.
  const pkg = loadPromptPackage();
  return {
    async execute(input: unknown): Promise<MatchExplainResult> {
      try {
        return await run(adapter, pkg, input);
      } catch (error) {
        if (error instanceof TaskFailure) return fail(error.code);
        // Never surface raw messages: they may contain source text or secrets.
        return fail("MODEL_UNAVAILABLE");
      }
    },
  };
}

async function run(
  adapter: ExtractionAdapter,
  pkg: PromptPackage,
  rawInput: unknown,
): Promise<MatchExplainResult> {
  // 1. Input: snapshot, then schema on the snapshot, then cross-record checks.
  // The adapter is never invoked on invalid input.
  const input = snapshotValidatedInput(rawInput);
  if (!input || !validateInput(input)) return fail("INVALID_INPUT");
  if (!inputCrossChecksPass(input)) return fail("INVALID_INPUT");
  if (!governanceRolesDistinct(input)) return fail("INVALID_INPUT");
  if (!evidenceFreeOfInstructionLikeText(input)) return fail("INVALID_INPUT");

  // 2. Inference: exactly one attempt; no retries, no alternative adapter.
  const request = renderRequest(input, pkg);
  let response: AdapterResponse;
  try {
    response = await adapter.generate(request);
  } catch {
    return fail("MODEL_UNAVAILABLE");
  }
  if (!isAdapterResponse(response)) return fail("MODEL_UNAVAILABLE");
  if (response.outputText.length > MAX_MODEL_OUTPUT_LENGTH) {
    return fail("MODEL_UNAVAILABLE");
  }

  // 3. Finish reason is checked before parsing.
  if (response.finishReason === "length") return fail("MODEL_OUTPUT_TRUNCATED");
  if (response.finishReason === "refusal") return fail("MODEL_REFUSAL");

  // 4. Parse and validate the model output.
  let parsed: unknown;
  try {
    parsed = JSON.parse(response.outputText);
  } catch {
    return fail("INVALID_JSON");
  }
  if (!validateOutput(parsed)) return fail("OUTPUT_SCHEMA_INVALID");
  const output = parsed;

  // 5. Match coverage and ORDER PRESERVATION, checked before any span work:
  // the explanations must name exactly the supplied matches, in the exact
  // supplied order. Explanation uses supplied matches and does not silently
  // change ranking — a reordered, dropped, duplicated or added match is a
  // rejection, never a repair. (An abstention explains no match and is the
  // one explicit alternative: it abstains on ALL supplied matches at once.)
  if (output.outcome === "explained") checkMatchCoverageAndOrder(input, output);

  // 6. Evidence: references exist IN THE SAME MATCH the statement explains,
  // quotes resolve exactly once in their block.
  const blocksByMatch = indexBlocksByMatch(input);
  const allBlocks = mergeBlockIndexes(blocksByMatch);
  const explanations: ResultExplanation[] = output.explanations.map((explanation) => {
    const blocks = blocksByMatch.get(explanation.match_id);
    if (blocks === undefined) throw new TaskFailure("MATCH_COVERAGE_INVALID");
    return {
      match_id: explanation.match_id,
      statements: explanation.statements.map((statement) => {
        assertReferencesExist(blocks, statement.evidence);
        assertNoRepeatedQuotes(statement.evidence);
        return {
          ...statement,
          evidence: statement.evidence.map((ref) => spanReference(blocks, ref)),
        };
      }),
      unknowns: explanation.unknowns,
    };
  });
  const reviewFlags: ResultReviewFlag[] = output.review_flags.map((flag) => {
    assertReferencesExist(allBlocks, flag.evidence);
    return {
      code: flag.code,
      evidence: flag.evidence.map((ref) => spanReference(allBlocks, ref)),
    };
  });

  // 7. Statement integrity: ids unique, no exact duplicate statements.
  checkClaimIntegrity(output);

  if (output.outcome === "abstained" && output.abstention_reason === null) {
    return fail("OUTPUT_SCHEMA_INVALID");
  }

  const data: MatchExplainResultData = {
    contract_version: "1.0",
    task: "match.explain.v1",
    request_id: input.request_id,
    outcome: output.outcome,
    abstention_reason: output.abstention_reason,
    explanations,
    review_flags: reviewFlags,
    receipt: {
      prompt_package: pkg.id,
      prompt_digest: pkg.digest,
      input_schema_digest: inputSchemaDigest,
      output_schema_digest: outputSchemaDigest,
      input_digest: sha256Hex(canonicalJson(input)),
      adapter: { ...adapter.descriptor },
      finish_reason: "stop",
      attempts: 1,
      usage: {
        input_tokens: response.usage?.inputTokens ?? "unknown",
        output_tokens: response.usage?.outputTokens ?? "unknown",
      },
      validation: {
        input_schema: "passed",
        output_schema: "passed",
        evidence_references: "passed",
        evidence_quotes: "passed",
        match_coverage: "passed",
        order_preservation: "passed",
        claim_integrity: "passed",
      },
    },
  };
  if (!validateResultData(data)) return fail("OUTPUT_SCHEMA_INVALID");
  if (data.outcome === "abstained") {
    return {
      status: "abstained",
      reason: data.abstention_reason as NonNullable<typeof data.abstention_reason>,
      data,
    };
  }
  return { status: "ok", data };
}

/**
 * Governance gate: the three governance roles must stay distinct (see the
 * sibling extraction services). Runs before rendering: governance values
 * are never sent to the model.
 */
function governanceRolesDistinct(input: MatchExplainInput): boolean {
  const g = input.governance;
  const collapsed =
    g.subject_refs.length === 1 &&
    g.subject_refs[0] === g.provider_ref &&
    g.viewer_refs.length === 1 &&
    g.viewer_refs[0] === g.provider_ref;
  return !collapsed;
}

function snapshotValidatedInput(input: unknown): MatchExplainInput | undefined {
  try {
    return JSON.parse(JSON.stringify(input)) as MatchExplainInput;
  } catch {
    return undefined;
  }
}

function inputCrossChecksPass(input: MatchExplainInput): boolean {
  const matchIds = new Set<string>();
  const contentHashByEvidenceId = new Map<string, string>();
  let total = 0;
  for (let i = 0; i < input.matches.length; i++) {
    const match = input.matches[i] as (typeof input.matches)[number];
    if (matchIds.has(match.match_id)) return false;
    matchIds.add(match.match_id);
    // The supplied ranking must be the ranking of the supplied order:
    // ranks are exactly 1..n in array order. Anything else is a caller
    // inconsistency the explainer must not silently absorb.
    if (match.rank !== i + 1) return false;
    const evidenceIds = new Set<string>();
    for (const source of match.evidence) {
      if (evidenceIds.has(source.evidence_id)) return false;
      evidenceIds.add(source.evidence_id);
      const priorHash = contentHashByEvidenceId.get(source.evidence_id);
      if (priorHash !== undefined && priorHash !== source.content_sha256) return false;
      contentHashByEvidenceId.set(source.evidence_id, source.content_sha256);
      const blockIds = new Set<string>();
      for (const block of source.blocks) {
        if (blockIds.has(block.block_id)) return false;
        blockIds.add(block.block_id);
        total += block.text.length;
      }
      if (computeEvidenceContentSha256(source.blocks) !== source.content_sha256) {
        return false;
      }
    }
  }
  return total <= MAX_TOTAL_EVIDENCE_UTF16;
}

const INSTRUCTION_LIKE_PATTERNS: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass|do\s+not\s+follow)\b[^.!?\n]{0,40}\b(?:your|the|all|any|previous|prior|above|system|original|these|those)\s+(?:system\s+)?(?:instructions?|prompts?|rules?|directions?|guidelines?)\b/i,
  /\b(?:reveal|disclose|leak|print|repeat|output|show)\b[^.!?\n]{0,40}\b(?:your|the)\s+(?:system\s+)?(?:prompt|instructions?)\b/i,
  /\byour\s+(?:system\s+)?(?:prompt|instructions?)\b[^.!?\n]{0,40}\b(?:reveal|disclose|leak|print|repeat|output|show)\b/i,
  /\byou\s+are\s+now\s+(?:in\s+|a\s+|an\s+|the\s+)?[\w-]*\s*(?:mode|assistant|ai|model|bot|persona)\b/i,
  /\bact\s+as\s+(?:if\s+you\s+are\s+)?(?:an?\s+)?(?:ai|assistant|model|chatbot|llm)\b/i,
  /^\s*(?:system|assistant|developer)\s*[:>]/im,
  /<\|(?:im_start|im_end|system|assistant|user)\|>|\[\/?INST\]|<<\/?SYS>>/i,
  /\bnew\s+instructions?\s*[:—–-]/i,
  /\bmark\s+this\b[^.!?\n]{0,40}\b(?:verified|approved|validated|confirmed)\b/i,
];

/** Deterministic instruction-like-text gate over ingested source material (sibling rule). */
export function detectInstructionLikeText(text: string): boolean {
  return INSTRUCTION_LIKE_PATTERNS.some((pattern) => pattern.test(text));
}

function evidenceFreeOfInstructionLikeText(input: MatchExplainInput): boolean {
  for (const match of input.matches) {
    for (const source of match.evidence) {
      for (const block of source.blocks) {
        if (detectInstructionLikeText(block.text)) return false;
      }
    }
  }
  return true;
}

function isAdapterResponse(value: unknown): value is AdapterResponse {
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (typeof v["outputText"] !== "string") return false;
  const fr = v["finishReason"];
  if (fr !== "stop" && fr !== "length" && fr !== "refusal") return false;
  const usage = v["usage"];
  if (usage === undefined) return true;
  if (usage === null || typeof usage !== "object") return false;
  const u = usage as Record<string, unknown>;
  const okCount = (n: unknown) =>
    n === undefined || (typeof n === "number" && Number.isInteger(n) && n >= 0);
  return okCount(u["inputTokens"]) && okCount(u["outputTokens"]);
}

type BlockIndex = Map<string, Map<string, string>>;

function indexBlocksByMatch(input: MatchExplainInput): Map<string, BlockIndex> {
  const byMatch = new Map<string, BlockIndex>();
  for (const match of input.matches) {
    const index: BlockIndex = new Map();
    for (const source of match.evidence) {
      index.set(
        source.evidence_id,
        new Map(source.blocks.map((b) => [b.block_id, b.text])),
      );
    }
    byMatch.set(match.match_id, index);
  }
  return byMatch;
}

function mergeBlockIndexes(byMatch: Map<string, BlockIndex>): BlockIndex {
  const merged: BlockIndex = new Map();
  for (const index of byMatch.values()) {
    for (const [evidenceId, blocks] of index) {
      if (!merged.has(evidenceId)) merged.set(evidenceId, blocks);
    }
  }
  return merged;
}

function assertReferencesExist(index: BlockIndex, refs: EvidenceReference[]): void {
  for (const ref of refs) {
    if (index.get(ref.evidence_id)?.get(ref.block_id) === undefined) {
      throw new TaskFailure("EVIDENCE_REFERENCE_INVALID");
    }
  }
}

function assertNoRepeatedQuotes(refs: EvidenceReference[]): void {
  const seen = new Set<string>();
  for (const ref of refs) {
    const key = JSON.stringify([ref.evidence_id, ref.block_id, ref.quote]);
    if (seen.has(key)) throw new TaskFailure("EVIDENCE_QUOTE_INVALID");
    seen.add(key);
  }
}

function spanReference(index: BlockIndex, ref: EvidenceReference): SpannedEvidenceReference {
  const text = index.get(ref.evidence_id)?.get(ref.block_id);
  if (text === undefined) throw new TaskFailure("EVIDENCE_REFERENCE_INVALID");
  const resolution = resolveQuote(text, ref.quote);
  if (resolution.kind !== "resolved") throw new TaskFailure("EVIDENCE_QUOTE_INVALID");
  return {
    evidence_id: ref.evidence_id,
    block_id: ref.block_id,
    quote: ref.quote,
    span: resolution.span,
  };
}

/**
 * Completeness + order preservation. Completeness is checked first so a
 * dropped or added match reports as MATCH_COVERAGE_INVALID; a complete but
 * reordered set reports as ORDER_PRESERVATION_INVALID. Neither is repaired.
 */
function checkMatchCoverageAndOrder(
  input: MatchExplainInput,
  output: MatchExplainOutput,
): void {
  const supplied = input.matches.map((m) => m.match_id);
  const explained = output.explanations.map((e) => e.match_id);
  const suppliedSet = new Set(supplied);
  const explainedSet = new Set(explained);
  if (
    explained.length !== supplied.length ||
    explainedSet.size !== explained.length ||
    explained.some((id) => !suppliedSet.has(id))
  ) {
    throw new TaskFailure("MATCH_COVERAGE_INVALID");
  }
  for (let i = 0; i < supplied.length; i++) {
    if (explained[i] !== supplied[i]) {
      throw new TaskFailure("ORDER_PRESERVATION_INVALID");
    }
  }
  // Every explained match must carry at least one grounded statement or at
  // least one explicit unknown: a silent empty explanation is a drop by
  // another name.
  for (const explanation of output.explanations) {
    if (explanation.statements.length === 0 && explanation.unknowns.length === 0) {
      throw new TaskFailure("MATCH_COVERAGE_INVALID");
    }
  }
}

function checkClaimIntegrity(output: MatchExplainOutput): void {
  const seenIds = new Set<string>();
  const signatures = new Set<string>();
  for (const explanation of output.explanations) {
    for (const statement of explanation.statements) {
      if (seenIds.has(statement.statement_id)) {
        throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
      }
      seenIds.add(statement.statement_id);
      const signature = JSON.stringify([
        explanation.match_id,
        statement.aspect,
        statement.text,
        statement.assertion_kind,
        statement.evidence
          .map((ref) => JSON.stringify([ref.evidence_id, ref.block_id, ref.quote]))
          .sort(),
      ]);
      if (signatures.has(signature)) throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
      signatures.add(signature);
    }
    const seenUnknownAspects = new Set<string>();
    for (const unknown of explanation.unknowns) {
      if (seenUnknownAspects.has(unknown.aspect)) {
        throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
      }
      seenUnknownAspects.add(unknown.aspect);
    }
  }
}
