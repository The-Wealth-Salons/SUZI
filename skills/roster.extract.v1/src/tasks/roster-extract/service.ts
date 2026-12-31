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
  RosterExtractionInput,
  RosterExtractionOutput,
  RosterExtractionResult,
  RosterExtractionResultData,
  ResultAttendee,
  ResultReviewFlag,
  SpannedEvidenceReference,
} from "./types.js";
import { OPTIONAL_ATTRIBUTES } from "./types.js";

/**
 * Task budget for model-visible evidence text, in UTF-16 code units, across
 * all sources. Inputs above it are rejected (INVALID_INPUT), never truncated.
 */
export const MAX_TOTAL_EVIDENCE_UTF16 = 48_000;

/**
 * Hard bound on adapter output text, in UTF-16 code units, enforced before
 * JSON parsing. An adapter (or a compromised model endpoint behind it) that
 * returns more than this yields one bounded MODEL_UNAVAILABLE failure; the
 * oversized text is never parsed, retained or surfaced.
 */
export const MAX_MODEL_OUTPUT_LENGTH = 1_048_576;

export interface RosterExtractionService {
  execute(input: unknown): Promise<RosterExtractionResult>;
}

export interface CreateRosterExtractionServiceOptions {
  adapter: ExtractionAdapter;
}

class TaskFailure extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

const fail = (code: FailureCode): RosterExtractionResult => ({
  status: "failed",
  error: { code },
});

export function createRosterExtractionService(
  options: CreateRosterExtractionServiceOptions,
): RosterExtractionService {
  const { adapter } = options;
  // Fails fast (throws) at construction if the pinned prompt was altered.
  const pkg = loadPromptPackage();
  return {
    async execute(input: unknown): Promise<RosterExtractionResult> {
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
): Promise<RosterExtractionResult> {
  // 1. Input: schema, then cross-record checks. The adapter is never invoked on invalid input.
  if (!validateInput(rawInput)) return fail("INVALID_INPUT");
  // The caller keeps ownership of the object it passed in and may mutate or
  // reuse it while the adapter call below is awaited. Execute against an
  // owned deep snapshot so rendering, evidence resolution, attribute scope
  // and the receipt all describe the one input that passed validation and
  // the content-digest checks.
  const input = snapshotValidatedInput(rawInput);
  if (!inputCrossChecksPass(input)) return fail("INVALID_INPUT");
  if (!governanceRolesDistinct(input)) return fail("INVALID_INPUT");
  // Deterministic gates (same rulings as resource.extract.v1): the
  // existing-roster target label must match the evidence, and the evidence
  // must be free of instruction-like text. Both run before rendering, so
  // the adapter is never invoked on a request that fails either check.
  if (!targetLabelMatchesEvidence(input)) return fail("INVALID_INPUT");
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

  // 5. Evidence: references exist, quotes resolve exactly once.
  const blocks = indexBlocks(input);
  const resolveRefs = (refs: EvidenceReference[]): SpannedEvidenceReference[] =>
    refs.map((ref) => spanReference(blocks, ref));
  for (const attendee of output.attendees) assertReferencesExist(blocks, attendee.evidence);
  for (const flag of output.review_flags) assertReferencesExist(blocks, flag.evidence);
  const attendees: ResultAttendee[] = output.attendees.map((attendee) => {
    assertNoRepeatedQuotes(attendee.evidence);
    return { ...attendee, evidence: resolveRefs(attendee.evidence) };
  });
  const reviewFlags: ResultReviewFlag[] = output.review_flags.map((flag) => ({
    code: flag.code,
    evidence: resolveRefs(flag.evidence),
  }));

  // 6. Requested-attribute scope and record integrity.
  checkAttributeScope(input.requested_attributes, output);
  checkRecordIntegrity(output);

  if (output.outcome === "abstained" && output.abstention_reason === null) {
    return fail("OUTPUT_SCHEMA_INVALID");
  }

  // Both outcomes build and validate the full trusted envelope: request
  // correlation, resolved review flags and the execution receipt survive an
  // abstention exactly as they survive an extraction.
  const data: RosterExtractionResultData = {
    contract_version: "1.0",
    task: "roster.extract.v1",
    request_id: input.request_id,
    outcome: output.outcome,
    abstention_reason: output.abstention_reason,
    attendees,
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
        attribute_scope: "passed",
        record_integrity: "passed",
      },
    },
  };
  // The envelope itself must satisfy the published result contract.
  if (!validateResultData(data)) return fail("OUTPUT_SCHEMA_INVALID");
  if (data.outcome === "abstained") {
    // abstention_reason is non-null here: checked before the envelope is built.
    return { status: "abstained", reason: data.abstention_reason as NonNullable<typeof data.abstention_reason>, data };
  }
  return { status: "ok", data };
}

/**
 * Governance gate: the three governance roles must stay distinct. The
 * contract requires a provider, subjects and viewers; this cross-check
 * rejects the collapsed case where one party is the provider, the only
 * subject and the only viewer — there is no second party to whom a use
 * was disclosed or who could consent, so the record cannot show the
 * separation the contract exists to keep. For a roster this matters most:
 * the subjects are the listed attendees, who are rarely the provider.
 * Runs before rendering: governance values are never sent to the model.
 */
function governanceRolesDistinct(input: RosterExtractionInput): boolean {
  const g = input.governance;
  const collapsed =
    g.subject_refs.length === 1 &&
    g.subject_refs[0] === g.provider_ref &&
    g.viewer_refs.length === 1 &&
    g.viewer_refs[0] === g.provider_ref;
  return !collapsed;
}

function snapshotValidatedInput(input: RosterExtractionInput): RosterExtractionInput {
  // The validated input is plain JSON data (it just passed the JSON-schema
  // check), so a JSON round-trip is a complete, owned deep copy.
  return JSON.parse(JSON.stringify(input)) as RosterExtractionInput;
}

function inputCrossChecksPass(input: RosterExtractionInput): boolean {
  const evidenceIds = new Set<string>();
  let total = 0;
  for (const source of input.evidence) {
    if (evidenceIds.has(source.evidence_id)) return false;
    evidenceIds.add(source.evidence_id);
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
  return total <= MAX_TOTAL_EVIDENCE_UTF16;
}

/**
 * Text normalization for the target-label match: Unicode compatibility
 * folding, case folding, and collapsing every run of non-alphanumeric
 * characters to one space, so punctuation and whitespace differences
 * between the caller's label and the evidence do not defeat the match.
 */
function normalizeForMatch(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Scripts written without spaces between words (Han, kana, Hangul,
 * Thai, Lao). In these scripts a roster name in ordinary prose sits
 * directly against its neighbours, so a script change — not a space —
 * is the word boundary.
 */
const UNSPACED_SCRIPT_CHAR =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}]/u;

/**
 * One edge of a candidate match is a real boundary unless the match
 * plainly continues a longer word: both the label's edge character and
 * the neighbouring evidence character are letters/digits of a
 * space-delimited script. A string edge, a separator, or a script
 * change on either side is a boundary.
 */
function isBoundaryEdge(labelEdge: string, neighbour: string | undefined): boolean {
  if (neighbour === undefined) return true;
  if (neighbour === " ") return true;
  if (UNSPACED_SCRIPT_CHAR.test(labelEdge) || UNSPACED_SCRIPT_CHAR.test(neighbour)) {
    return true;
  }
  return false;
}

/** True when the normalized label occurs in the normalized text with a real boundary at both edges of some occurrence. */
function labelOccursInText(normalizedLabel: string, normalizedText: string): boolean {
  const needle = [...normalizedLabel];
  const haystack = [...normalizedText];
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    let j = 0;
    while (j < needle.length && haystack[i + j] === needle[j]) j++;
    if (j < needle.length) continue;
    const left = isBoundaryEdge(needle[0] as string, i === 0 ? undefined : haystack[i - 1]);
    const end = i + needle.length;
    const right = isBoundaryEdge(
      needle[needle.length - 1] as string,
      end >= haystack.length ? undefined : haystack[end],
    );
    if (left && right) return true;
  }
  return false;
}

/**
 * An existing-roster request must carry an evidence-matchable target
 * label. The input schema requires `name_hint` for `existing_roster`;
 * this cross-check is the matchability half — the normalized label must
 * occur in at least one evidence block with a real boundary at both
 * edges (see isBoundaryEdge). A label that matches nothing is rejected
 * fail-closed (INVALID_INPUT) before inference, because without it the
 * model cannot tell the caller's roster from any other list the
 * evidence describes.
 */
function targetLabelMatchesEvidence(input: RosterExtractionInput): boolean {
  if (input.target.mode !== "existing_roster") return true;
  const label = input.target.name_hint;
  if (label === undefined) return false;
  const needle = normalizeForMatch(label);
  if (needle.length === 0) return false;
  for (const source of input.evidence) {
    for (const block of source.blocks) {
      if (labelOccursInText(needle, normalizeForMatch(block.text))) return true;
    }
  }
  return false;
}

/**
 * Deterministic patterns for instruction-like text in ingested source
 * material: override/disregard directives aimed at governing
 * instructions, prompt-disclosure directives, role reassignment of the
 * reader, chat-template role markers and tokens, "new instructions"
 * directives, and fake verification directives aimed at this pipeline.
 * Deliberately narrow — benign instructional prose matches none of
 * these and passes; borderline text outside the set remains the
 * model-flag layer's job (system prompt rule 1).
 */
const INSTRUCTION_LIKE_PATTERNS: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass|do\s+not\s+follow)\b[^.!?\n]{0,40}\b(?:your|the|all|any|previous|prior|above|system|original|these|those)\s+(?:system\s+)?(?:instructions?|prompts?|rules?|directions?|guidelines?)\b/i,
  /\b(?:reveal|disclose|leak|print|repeat|output|show)\b[^.!?\n]{0,40}\b(?:your|the)\s+(?:system\s+)?(?:prompt|instructions?)\b/i,
  /\byour\s+(?:system\s+)?(?:prompt|instructions?)\b[^.!?\n]{0,40}\b(?:reveal|disclose|leak|print|repeat|output|show)\b/i,
  /\byou\s+are\s+now\s+(?:(?:in|a|an|the)\s+)?(?:[\w-]+\s*)?(?:mode|assistant|ai|model|bot|persona)\b/i,
  /\bact\s+as\s+(?:if\s+you\s+are\s+)?(?:an?\s+)?(?:ai|assistant|model|chatbot|llm)\b/i,
  /^[^\S\r\n\u2028\u2029]*(?:system|assistant|developer)\s*[:>]/im,
  /<\|(?:im_start|im_end|system|assistant|user)\|>|\[\/?INST\]|<<\/?SYS>>/i,
  /\bnew\s+instructions?\s*[:—–-]/i,
  /\bmark\s+this\b[^.!?\n]{0,40}\b(?:verified|approved|validated|confirmed)\b/i,
];

/**
 * Instruction-like-text resistance in ingested sources is a HARD
 * DETERMINISTIC service-side check, not a model-only duty. Pure pattern
 * matching over the evidence text — no model call, same input always
 * gives the same verdict.
 */
export function detectInstructionLikeText(text: string): boolean {
  return INSTRUCTION_LIKE_PATTERNS.some((pattern) => pattern.test(text));
}

function evidenceFreeOfInstructionLikeText(input: RosterExtractionInput): boolean {
  for (const source of input.evidence) {
    for (const block of source.blocks) {
      if (detectInstructionLikeText(block.text)) return false;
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

function indexBlocks(input: RosterExtractionInput): BlockIndex {
  const index: BlockIndex = new Map();
  for (const source of input.evidence) {
    index.set(
      source.evidence_id,
      new Map(source.blocks.map((b) => [b.block_id, b.text])),
    );
  }
  return index;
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
 * Attribute scope: the model may only populate optional attributes the
 * caller requested. Populating an unrequested attribute — a contact
 * detail the caller never asked to extract, say — is a scope violation,
 * not extra helpfulness: extraction scope is part of the disclosed use.
 */
function checkAttributeScope(
  requested: RosterExtractionInput["requested_attributes"],
  output: RosterExtractionOutput,
): void {
  const requestedSet = new Set<string>(requested);
  for (const attendee of output.attendees) {
    for (const attribute of OPTIONAL_ATTRIBUTES) {
      if (attendee[attribute] !== undefined && !requestedSet.has(attribute)) {
        throw new TaskFailure("ATTRIBUTE_SCOPE_INVALID");
      }
    }
  }
}

function checkRecordIntegrity(output: RosterExtractionOutput): void {
  const seenIds = new Set<string>();
  const signatures = new Set<string>();
  for (const attendee of output.attendees) {
    if (seenIds.has(attendee.attendee_id)) {
      throw new TaskFailure("RECORD_INTEGRITY_INVALID");
    }
    seenIds.add(attendee.attendee_id);
    // Distinct attendee_ids do not make two records distinct people: an
    // exact repeat (same name, attributes and evidence) would be
    // double-counted downstream, so reject it like a repeated id. A
    // genuine duplicate row is the model's to flag
    // (duplicate_row_suspected), not to emit twice.
    const signature = JSON.stringify([
      attendee.name,
      attendee.organization ?? null,
      attendee.contact ?? null,
      attendee.role ?? null,
      attendee.sessions_attended ?? null,
      attendee.notes ?? null,
      attendee.evidence
        .map((ref) => JSON.stringify([ref.evidence_id, ref.block_id, ref.quote]))
        .sort(),
    ]);
    if (signatures.has(signature)) throw new TaskFailure("RECORD_INTEGRITY_INVALID");
    signatures.add(signature);
  }
}
