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
  MeetingExtractionInput,
  MeetingExtractionOutput,
  MeetingExtractionResult,
  MeetingExtractionResultData,
  MeetingField,
  ResultClaim,
  ResultReviewFlag,
  SpannedEvidenceReference,
} from "./types.js";

/**
 * Task budget for model-visible evidence text, in UTF-16 code units, across
 * all sources. Inputs above it are rejected (INVALID_INPUT), never truncated.
 * Sized well inside the 128k-token context of the Phi-4-mini-instruct
 * benchmark hypothesis; revisit with the pinned deployment inventory.
 */
export const MAX_TOTAL_EVIDENCE_UTF16 = 48_000;

/**
 * Hard bound on adapter output text, in UTF-16 code units, enforced before
 * JSON parsing. An adapter (or a compromised model endpoint behind it) that
 * returns more than this yields one bounded MODEL_UNAVAILABLE failure; the
 * oversized text is never parsed, retained or surfaced.
 */
export const MAX_MODEL_OUTPUT_LENGTH = 1_048_576;

export interface MeetingExtractionService {
  execute(input: unknown): Promise<MeetingExtractionResult>;
}

export interface CreateMeetingExtractionServiceOptions {
  adapter: ExtractionAdapter;
}

class TaskFailure extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

const fail = (code: FailureCode): MeetingExtractionResult => ({
  status: "failed",
  error: { code },
});

/**
 * Fields whose values are single-valued by contract. If the transcript
 * supplies two or more distinct values, the model must return `conflicts`
 * entries covering every contradictory pair of claims for that field —
 * one entry naming every claim, or complete pairwise coverage (prompt
 * rule 7).
 */
const SCALAR_FIELDS: ReadonlySet<MeetingField> = new Set([
  "meeting_title",
  "meeting_date",
  "facilitator",
  "next_meeting_date",
]);

export function createMeetingExtractionService(
  options: CreateMeetingExtractionServiceOptions,
): MeetingExtractionService {
  const { adapter } = options;
  // Fails fast (throws) at construction if the pinned prompt was altered.
  const pkg = loadPromptPackage();
  return {
    async execute(input: unknown): Promise<MeetingExtractionResult> {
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
): Promise<MeetingExtractionResult> {
  // 1. Input: schema, then cross-record checks. The adapter is never invoked on invalid input.
  if (!validateInput(rawInput)) return fail("INVALID_INPUT");
  // The caller keeps ownership of the object it passed in and may mutate or
  // reuse it while the adapter call below is awaited. Execute against an
  // owned deep snapshot so rendering, evidence resolution, field coverage
  // and the receipt all describe the one input that passed validation and
  // the content-digest checks.
  const input = snapshotValidatedInput(rawInput);
  if (!inputCrossChecksPass(input)) return fail("INVALID_INPUT");
  if (!governanceRolesDistinct(input)) return fail("INVALID_INPUT");
  // Owner-ruled deterministic gates (B., 2026-11-23): the existing-submission
  // target label must match the evidence, and the evidence must be free of
  // instruction-like text. Both run before rendering, so the adapter is
  // never invoked on a request that fails either check.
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
  for (const claim of output.claims) assertReferencesExist(blocks, claim.evidence);
  for (const flag of output.review_flags) assertReferencesExist(blocks, flag.evidence);
  const claims: ResultClaim[] = output.claims.map((claim) => {
    assertNoRepeatedQuotes(claim.evidence);
    return { ...claim, evidence: resolveRefs(claim.evidence) };
  });
  const reviewFlags: ResultReviewFlag[] = output.review_flags.map((flag) => ({
    code: flag.code,
    evidence: resolveRefs(flag.evidence),
  }));

  // 6. Requested-field coverage and claim/conflict integrity.
  checkFieldCoverage(input.requested_fields, output);
  checkClaimIntegrity(output);
  checkActionItemEvidence(blocks, output);

  if (output.outcome === "abstained" && output.abstention_reason === null) {
    return fail("OUTPUT_SCHEMA_INVALID");
  }

  // Both outcomes build and validate the full trusted envelope: request
  // correlation, resolved review flags, unknown fields and the execution
  // receipt survive an abstention exactly as they survive an extraction.
  const data: MeetingExtractionResultData = {
    contract_version: "1.0",
    task: "meeting.extract.v1",
    request_id: input.request_id,
    outcome: output.outcome,
    abstention_reason: output.abstention_reason,
    claims,
    unknown_fields: output.unknown_fields,
    conflicts: output.conflicts,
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
        field_coverage: "passed",
        claim_integrity: "passed",
      },
    },
  };
  // The envelope itself must satisfy the published result contract.
  if (!validateResultData(data)) return fail("OUTPUT_SCHEMA_INVALID");
  if (data.outcome === "abstained") {
    // abstention_reason is non-null here: checked before the envelope is built.
    return {
      status: "abstained",
      reason: data.abstention_reason as NonNullable<typeof data.abstention_reason>,
      data,
    };
  }
  return { status: "ok", data };
}

/**
 * Governance gate: the three governance roles must stay distinct. The
 * contract requires a provider, subjects and viewers; this cross-check
 * rejects the collapsed case where one party is the provider, the only
 * subject and the only viewer — there is no second party to whom a use
 * was disclosed or who could consent, so the record cannot show the
 * separation the contract exists to keep. Runs before rendering:
 * governance values are never sent to the model.
 */
function governanceRolesDistinct(input: MeetingExtractionInput): boolean {
  const g = input.governance;
  const collapsed =
    g.subject_refs.length === 1 &&
    g.subject_refs[0] === g.provider_ref &&
    g.viewer_refs.length === 1 &&
    g.viewer_refs[0] === g.provider_ref;
  return !collapsed;
}

function snapshotValidatedInput(input: MeetingExtractionInput): MeetingExtractionInput {
  // The validated input is plain JSON data (it just passed the JSON-schema
  // check), so a JSON round-trip is a complete, owned deep copy.
  return JSON.parse(JSON.stringify(input)) as MeetingExtractionInput;
}

function inputCrossChecksPass(input: MeetingExtractionInput): boolean {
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
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Scripts written without spaces between words (Han, kana, Hangul,
 * Thai, Lao). In these scripts a name in ordinary prose sits
 * directly against its neighbours, so a script change — not a space —
 * is the word boundary.
 */
const UNSPACED_SCRIPT_CHAR =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}]/u;

/**
 * One edge of a candidate match is a real boundary unless the match
 * plainly continues a longer word: both the label's edge character and
 * the neighbouring evidence character are transcripts/digits of a
 * space-delimited script (the "East Clinic" inside "Northeast Clinic"
 * / "East Clinics" cases). A string edge, a separator, or a script
 * change on either side is a boundary — which is what lets a name in
 * an unspaced or mixed script (東區診所, ABC診所) match directly
 * against the prose that follows it.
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
 * Owner ruling (B., 2026-11-23, approved as recommended): an
 * existing-submission request must carry an evidence-matchable target
 * label. The amended input schema requires `name_hint` for
 * `existing_meeting`; this cross-check is the matchability half — the
 * normalized label must occur in at least one evidence block with a
 * real boundary at both edges (see isBoundaryEdge). A label that
 * matches nothing is rejected fail-closed (INVALID_INPUT) before
 * inference, because without it the model cannot tell the caller's
 * target from any other transcript the evidence describes.
 */
function targetLabelMatchesEvidence(input: MeetingExtractionInput): boolean {
  if (input.target.mode !== "existing_meeting") return true;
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
 * Deliberately narrow — benign instructional prose ("Follow the
 * instructions on the application form") matches none of these and
 * passes; borderline text outside the set remains the model-flag
 * layer's job (system prompt rule 1).
 */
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

/**
 * Owner ruling (B., 2026-11-23, approved as recommended):
 * instruction-like-text resistance in ingested sources is a HARD
 * DETERMINISTIC service-side check, not a model-only duty. Pure pattern
 * matching over the evidence text — no model call, same input always
 * gives the same verdict.
 */
export function detectInstructionLikeText(text: string): boolean {
  return INSTRUCTION_LIKE_PATTERNS.some((pattern) => pattern.test(text));
}

function evidenceFreeOfInstructionLikeText(input: MeetingExtractionInput): boolean {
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

function indexBlocks(input: MeetingExtractionInput): BlockIndex {
  const index: BlockIndex = new Map();
  for (const source of input.evidence) {
    index.set(source.evidence_id, new Map(source.blocks.map((b) => [b.block_id, b.text])));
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

function checkFieldCoverage(requested: MeetingField[], output: MeetingExtractionOutput): void {
  const requestedSet = new Set<MeetingField>(requested);
  const claimed = new Set<MeetingField>();
  for (const claim of output.claims) {
    if (!requestedSet.has(claim.field)) throw new TaskFailure("FIELD_COVERAGE_INVALID");
    claimed.add(claim.field);
  }
  const unknown = new Set<MeetingField>();
  for (const entry of output.unknown_fields) {
    if (!requestedSet.has(entry.field) || unknown.has(entry.field) || claimed.has(entry.field)) {
      throw new TaskFailure("FIELD_COVERAGE_INVALID");
    }
    unknown.add(entry.field);
  }
  for (const conflict of output.conflicts) {
    if (!requestedSet.has(conflict.field)) throw new TaskFailure("FIELD_COVERAGE_INVALID");
  }
  // Coverage applies to both outcomes (prompt rule 3): an abstention has
  // no claims by contract, so every requested field must be accounted for
  // in unknown_fields — otherwise the caller gets no reason for the fields
  // the abstention silently dropped while the receipt records coverage as
  // passed.
  for (const field of requested) {
    if (!claimed.has(field) && !unknown.has(field)) {
      throw new TaskFailure("FIELD_COVERAGE_INVALID");
    }
  }
}

function checkClaimIntegrity(output: MeetingExtractionOutput): void {
  const fieldById = new Map<string, MeetingField>();
  const claimSignatures = new Set<string>();
  for (const claim of output.claims) {
    if (fieldById.has(claim.claim_id)) throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
    fieldById.set(claim.claim_id, claim.field);
    // Distinct claim_ids do not make two claims distinct facts: an exact
    // repeat (same field, value, assertion kind and evidence) would be
    // double-counted downstream, so reject it like a repeated id.
    const signature = JSON.stringify([
      claim.field,
      claim.value,
      claim.owner ?? null,
      claim.due_date ?? null,
      claim.assertion_kind,
      claim.evidence
        .map((ref) => JSON.stringify([ref.evidence_id, ref.block_id, ref.quote]))
        .sort(),
    ]);
    if (claimSignatures.has(signature)) throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
    claimSignatures.add(signature);
  }
  const seenConflicts = new Set<string>();
  for (const conflict of output.conflicts) {
    for (const id of conflict.claim_ids) {
      if (fieldById.get(id) !== conflict.field) {
        throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
      }
    }
    const key = JSON.stringify([conflict.field, [...conflict.claim_ids].sort()]);
    if (seenConflicts.has(key)) throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
    seenConflicts.add(key);
  }

  // Scalar multiplicity / conflict coverage (prompt rules 3 and 7). A scalar
  // field with two or more distinct values must have conflict coverage for
  // every contradictory pair of claims; otherwise the output silently
  // carries a contradiction the caller is not warned about. Coverage may
  // come from one conflict entry naming every claim for the field, or from
  // several entries that jointly cover every distinct-value pair (complete
  // pairwise coverage) — the canonical conflict schema caps each entry at
  // 20 claim ids, so a single entry cannot always name every claim.
  const scalarClaimsByField = new Map<MeetingField, Map<string, string[]>>();
  for (const claim of output.claims) {
    if (!SCALAR_FIELDS.has(claim.field)) continue;
    const byValue = scalarClaimsByField.get(claim.field) ?? new Map<string, string[]>();
    scalarClaimsByField.set(claim.field, byValue);
    const ids = byValue.get(claim.value) ?? [];
    ids.push(claim.claim_id);
    byValue.set(claim.value, ids);
  }
  for (const [field, byValue] of scalarClaimsByField) {
    if (byValue.size < 2) continue;
    const valueById = new Map<string, string>();
    for (const [value, ids] of byValue) {
      for (const id of ids) valueById.set(id, value);
    }
    const fieldConflicts = output.conflicts.filter((conflict) => conflict.field === field);
    const pairCovered = (a: string, b: string): boolean =>
      fieldConflicts.some(
        (conflict) => conflict.claim_ids.includes(a) && conflict.claim_ids.includes(b),
      );
    const ids = [...valueById.keys()];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i] as string;
        const b = ids[j] as string;
        if (valueById.get(a) === valueById.get(b)) continue;
        if (!pairCovered(a, b)) throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
      }
    }
  }
}

/**
 * The sentence/utterance segment of `text` that contains the span
 * [start, end): from just after the previous sentence terminator (or
 * the start of the block) to just after the next sentence terminator
 * (or the end of the block). A speaker label at the head of the
 * sentence ("Sofia Reyes: I will …") lies inside its segment; the
 * neighbouring utterances in the same block do not.
 */
function actionEvidenceSegmentRange(
  text: string,
  start: number,
  end: number,
): { start: number; end: number } {
  const isTerminator = (i: number): boolean =>
    (text[i] === "." || text[i] === "!" || text[i] === "?" || text[i] === ";") &&
    (i + 1 >= text.length || /\s/.test(text[i + 1] as string));
  let segStart = 0;
  for (let i = start - 1; i >= 0; i--) {
    if (text[i] === "\n") {
      segStart = i + 1;
      break;
    }
    if (isTerminator(i)) {
      segStart = i + 1;
      break;
    }
  }
  let segEnd = text.length;
  if (end > start && (text[end - 1] === "." || text[end - 1] === "!" || text[end - 1] === "?")) {
    segEnd = end;
  } else {
    for (let i = end; i < text.length; i++) {
      if (text[i] === "\n") {
        segEnd = i;
        break;
      }
      if (isTerminator(i)) {
        segEnd = i + 1;
        break;
      }
    }
  }
  return { start: segStart, end: segEnd };
}

function actionEvidenceSegment(text: string, start: number, end: number): string {
  const range = actionEvidenceSegmentRange(text, start, end);
  return text.slice(range.start, range.end);
}

/**
 * One assignment clause inside a segment: a maximal part of the
 * segment carrying at most one explicit third-party assignment.
 * A sentence can coordinate two assignments ("Marcus Bell will
 * order bins and Sofia Reyes will draft the schedule"); each
 * coordinated clause binds only its own assignee, so ownership is
 * checked per clause, never per sentence (Goose review 6451500887).
 */
interface SegmentClause {
  start: number;
  end: number;
  text: string;
  assignee: string | null;
}

/**
 * Checks whether `words[wi]` starts a negator phrase at position `wi`.
 * Recognises single-word negators (`not`, `never`) and multi-word
 * negators (`no longer`, `in no way`, `at no point`) in a single
 * canonical location shared by the assignment scan, the elided-clause
 * inheritance scan, and the first-person commitment scan (reviews
 * 6468794, 6457637154, and the present P1 finding).
 *
 * When `skipInFact` is true `in` followed by `fact` is NOT treated as
 * a negator — the caller must consume "in fact" as a two-token
 * adverbial phrase separately.
 */
function isNegatorPhrase(words: string[], wi: number, opts?: { skipInFact?: boolean }): boolean {
  const w = words[wi]!;
  // Single-word negators (reviews 6454216541, 6455095854).
  if (/^(?:not|never)$/.test(w)) return true;
  // Multi-word negator "no longer" (review 6457637154).
  if (w === "no" && words[wi + 1] === "longer") return true;
  // Multi-word negators from negative adverbial phrases whose first
  // token is a preposition, not an adverb — "in no way", "at no point"
  // (review 6468794, and the present P1 finding).
  if (
    (w === "in" || w === "at") &&
    words[wi + 1] === "no" &&
    (words[wi + 2] === "way" || words[wi + 2] === "point")
  )
    return true;
  // "in fact" is an adverbial phrase, not a negator, but when
  // skipInFact is true the caller must handle it separately so we
  // return false to avoid consuming "in" as a false match (review
  // 6457181862).
  if (opts?.skipInFact && w === "in" && words[wi + 1] === "fact") return false;
  return false;
}

// Adverbs that can precede the real auxiliary/negator in a
// coordinated elided clause ("and then not draft…", "and also
// never draft…"). Skipping this prefix lets the split and polarity
// gates see the governing word (SUZI#54 review 6584693767).
const COORDINATED_PREFIX_ADVERBS = new Set([
  "then",
  "also",
  "now",
  "next",
  "finally",
  "additionally",
  "subsequently",
  "afterwards",
  "later",
  "already",
  "always",
  "frequently",
  "generally",
  "just",
  "fully",
  "normally",
  "occasionally",
  "often",
  "rarely",
  "regularly",
  "seldom",
  "sometimes",
  "still",
  "usually",
  "yet",
  "almost",
  "quite",
  "rather",
  "even",
  "too",
  "very",
  "most",
  "more",
  "less",
  "least",
  "much",
  "far",
  "so",
  "indeed",
  "perhaps",
  "maybe",
  "here",
  "there",
]);

function skipAdverbPrefix(words: string[]): number {
  let wi = 0;
  while (wi < words.length) {
    const w = words[wi]!;
    if (w === "in" && words[wi + 1] === "fact") {
      wi += 2;
      continue;
    }
    if (isNegatorPhrase(words, wi)) break;
    if (COORDINATED_PREFIX_ADVERBS.has(w) || /(?:ly)$/.test(w)) {
      wi += 1;
      continue;
    }
    break;
  }
  return wi;
}

// Auxiliaries that make a named-subject clause non-committal:
// might/may/could/would are tentative; should is advisory and
// likewise does not establish ownership (review 6576642484).
const TENTATIVE_AUXILIARIES = new Set(["might", "may", "could", "would", "should"]);

// Contracted auxiliaries that carry negation. A clause like
// "Marcus Bell won't order bins" is a boundary and is negative,
// so it anchors following elided clauses but assign no owner.
const CONTRACTED_NEGATIVES = new Set([
  "won't",
  "wouldn't",
  "couldn't",
  "mightn't",
  "shouldn't",
  "shan't",
  "can't",
]);

function assignmentMatches(
  segment: string,
): { name: string; start: number; negated: boolean; tentative: boolean }[] {
  // Subject boundaries include affirmative assignment constructions,
  // tentative/conditional ones (might/may/could/would/should), and
  // contracted negatives (won't/wouldn't/couldn't/…). A tentative or
  // negative subject change still anchors the following elided
  // clauses, but it does not itself establish ownership.
  const pattern = new RegExp(
    `([A-ZÀ-ÖØ-Þ][\\p{L}'’.-]*(?:\\s+[A-ZÀ-ÖØ-Þ][\\p{L}'’.-]*){0,3})\\s+((?:${THIRD_PARTY_ASSIGNMENT})|might|may|could|would|should|won['’\\u2019]t|wouldn['’\\u2019]t|couldn['’\\u2019]t|mightn['’\\u2019]t|shouldn['’\\u2019]t|shan['’\\u2019]t|can['’\\u2019]t)\\s+[\\p{L}]`,
    "gu",
  );
  const matches: { name: string; start: number; negated: boolean; tentative: boolean }[] = [];
  for (const match of segment.matchAll(pattern)) {
    if (match[1] !== undefined && match[1] !== "I" && match[2] !== undefined) {
      // Normalize curly apostrophes to ASCII before classifying
      // contracted negatives (review 6577231518 finding 1).
      const aux = match[2]
        .toLowerCase()
        .replace(/[\u2019’]/g, "'")
        .replace(/\s+/g, " ");
      // Contracted negatives are immediately negative (review
      // 6576642484): "Marcus Bell won't order bins" is a boundary
      // and denies the commitment.
      if (CONTRACTED_NEGATIVES.has(aux)) {
        matches.push({ name: match[1], start: match.index ?? 0, negated: true, tentative: false });
        continue;
      }
      // A negated construction assigns nothing (review 6454216541):
      // "Marcus Bell will not order bins" explicitly denies the
      // commitment. The negator may sit behind an adverb (review
      // 6455095854): "will definitely not order" — scan the first
      // few words after the auxiliary, skipping -ly adverbs.
      const tailStart = (match.index ?? 0) + (match[0]?.length ?? 1) - 1;
      const tailWords = segment
        .slice(tailStart)
        .split(/\s+/)
        .map((w) =>
          w
            .toLowerCase()
            .replace(/[\u2019’]/g, "'")
            .replace(/[^a-z']/g, ""),
        );
      let negated = false;
      // Clause-aware polarity (reviews 6455766108, 6456269855):
      // scan the adverb stack until the main verb — a fixed word
      // count or adverb vocabulary always loses to the next
      // stack. Adverbs are -ly words plus the ordinary non--ly
      // class; the scan stops at the verb (a known action verb or
      // a determiner object) without finding a negator.
      const NON_LY_ADVERBS = new Set([
        "then",
        "now",
        "already",
        "always",
        "frequently",
        "generally",
        "just",
        "fully",
        "normally",
        "occasionally",
        "often",
        "rarely",
        "regularly",
        "seldom",
        "sometimes",
        "still",
        "usually",
        "yet",
        "almost",
        "quite",
        "rather",
        "even",
        "also",
        "too",
        "very",
        "most",
        "more",
        "less",
        "least",
        "much",
        "far",
        "so",
        "indeed",
        "perhaps",
        "maybe",
      ]);
      for (let wi = 0; wi < tailWords.length; wi++) {
        const w = tailWords[wi]!;
        if (isNegatorPhrase(tailWords, wi, { skipInFact: true })) {
          negated = true;
          break;
        }
        // The scan runs over the adverb prefix only (review
        // 6456463517): the first non-adverb word is the main verb
        // or its object — polarity is decided by then.
        if (w === "in" && tailWords[wi + 1] === "fact") {
          wi++;
          continue;
        }
        if (!/(?:ly)$/.test(w) && !NON_LY_ADVERBS.has(w)) break;
      }
      // The match is KEPT as a clause boundary (review
      // 6455152220): a negated task is still a separate task whose
      // date must not leak into a neighbouring affirmative one —
      // it is only ineligible to establish ownership. Tentative
      // matches are also kept as boundaries but cannot own.
      const tentative = !negated && TENTATIVE_AUXILIARIES.has(aux);
      matches.push({ name: match[1], start: match.index ?? 0, negated, tentative });
    }
  }
  return matches;
}

// Common action verbs that can open an elided-subject coordinated
// task ("… and draft the schedule") — see the elided split in
// clausesForSegment (review 6453718289).
const ELIDED_TASK_VERBS = new Set([
  "draft",
  "send",
  "order",
  "book",
  "call",
  "email",
  "write",
  "prepare",
  "review",
  "create",
  "submit",
  "deliver",
  "arrange",
  "schedule",
  "confirm",
  "finalize",
  "update",
  "check",
  "present",
  "share",
  "post",
  "upload",
  "print",
  "sign",
  "collect",
  "gather",
  "bring",
  "take",
  "make",
  "set",
  "plan",
  "coordinate",
  "assemble",
  "distribute",
  "notify",
  "invite",
  "research",
  "compile",
  "circulate",
  "forward",
  "attach",
  "record",
  "file",
  "pay",
  "purchase",
  "reserve",
  "hire",
  "train",
  "launch",
  "publish",
  "announce",
  "follow",
  "meet",
  "visit",
  "ship",
  "pack",
  "label",
  "clean",
  "fix",
  "build",
  "test",
  "deploy",
  "negotiate",
  "discuss",
  "handle",
  "manage",
  "organize",
  "monitor",
  "track",
  "escalate",
  "resolve",
  "address",
  "complete",
  "finish",
  "close",
  "open",
  "process",
  "approve",
  "countersign",
  "notarize",
  "witness",
  "photograph",
  "film",
  "interview",
  "survey",
  "inspect",
  "audit",
  "evaluate",
  "assess",
  "screen",
  "recruit",
  "mentor",
  "coach",
  "teach",
  "brief",
  "debrief",
  "summarize",
  "document",
  "archive",
  "migrate",
  "integrate",
  "configure",
  "install",
  "maintain",
  "repair",
  "replace",
  "upgrade",
]);

// Inflected forms of the elided-task verbs (review 6454574512):
// base, -ing (with and without the silent e), -ed, and -s forms —
// so "negotiating"/"ordering"/"preparing" read as verbs while
// noun lookalikes ("bedding") do not.
const ELIDED_TASK_VERB_FORMS = new Set<string>(
  [...ELIDED_TASK_VERBS].flatMap((v) => {
    const stem = v.replace(/e$/, "");
    return [v, `${v}ing`, `${stem}ing`, `${v}ed`, `${stem}ed`, `${v}s`, `${stem}s`];
  }),
);

function clausesForSegment(segment: string): SegmentClause[] {
  const matches = assignmentMatches(segment);
  const splitStarts: number[] = [0];
  matches.forEach((match, i) => {
    if (i === 0) {
      // A first-person clause coordinated with a following third-party
      // assignment ("I will draft the schedule and Marcus Bell will
      // order bins") is its own clause: split at the assignment.
      const prefix = segment.slice(0, match.start);
      // Coordinated by "and" or contrastively by "but" (review
      // 6452555660): "I will order bins … but Marcus Bell will draft
      // the schedule …" is two clauses, exactly as with "and".
      if (
        FIRST_PERSON_COMMITMENT.test(prefix) &&
        /\b(?:and|but|while|whereas|as well as)\b/i.test(prefix)
      ) {
        splitStarts.push(match.start);
      }
    } else {
      splitStarts.push(match.start);
    }
  });
  // A first-person commitment coordinated AFTER a named assignment
  // ("Marcus Bell will order bins by January 20, 2027 and I will
  // draft the schedule by February 10, 2027") is likewise its own
  // clause (review 6452129395): split where a first-person commitment
  // immediately follows a coordinating "and" that comes after an
  // earlier assignment anchor (a named assignment, or a first-person
  // clause already split off), so the following commitment's own
  // dates and details do not leak into the named assignee's clause —
  // and the named clause's dates do not leak into the speaker's.
  const anchors: number[] = matches.map((match) => match.start);
  const firstPersonPattern = new RegExp(FIRST_PERSON_COMMITMENT.source, "gi");
  for (const commitment of segment.matchAll(firstPersonPattern)) {
    const commitmentStart = commitment.index ?? 0;
    const previousAnchor = anchors
      .filter((start) => start < commitmentStart)
      .sort((a, b) => b - a)[0];
    if (previousAnchor === undefined) {
      // No earlier anchor: this commitment is the FIRST anchor of the
      // segment (review 6452450933). With no named assignment at all,
      // a sentence of two first-person commitments ("I will order
      // bins by January 20, 2027 and I will draft the schedule by
      // February 10, 2027") previously returned as one clause, so
      // either task's date supported the other. The first commitment
      // anchors the segment (no split — the clause starts at 0) so a
      // following commitment can split against it.
      anchors.push(commitmentStart);
      continue;
    }
    // The coordinating tail may carry ordinary sequencing adverbs:
    // "and then I will …", "and also I will …", "but now I will …"
    // split exactly like "and I will …" (reviews 6452450933,
    // 6452517252, 6452602556). Contrastive coordination splits the
    // same way: "… by January 20, 2027 but I will draft the schedule
    // by February 10, 2027" is two tasks, not one.
    if (
      !/\b(?:and|but|while|whereas|as well as)(?:\s+(?:then|also|now|next|finally|additionally|subsequently|afterwards|later))*$/i.test(
        segment.slice(previousAnchor, commitmentStart).trimEnd(),
      )
    ) {
      continue;
    }
    splitStarts.push(commitmentStart);
    anchors.push(commitmentStart);
  }
  // An elided-subject coordinated task (review 6453046709): "I will
  // order bins by January 20, 2027 and draft the schedule by
  // February 10, 2027" coordinates TWO tasks under one subject; the
  // second has no repeated "I will" and no named assignment, so no
  // anchor split it off and its date leaked into the first task's
  // clause. When an anchor already exists, an "and" followed by a
  // verb phrase carrying its own "by <date>" — and not starting a
  // named or first-person construction (those anchor themselves) —
  // starts a new clause at the verb.
  const elidedStarts = new Set<number>();
  if (anchors.length > 0) {
    const firstAnchor = Math.min(...anchors);
    for (const coord of segment.matchAll(/\b(?:and|but|as well as)\s+/gi)) {
      const coordIndex = coord.index ?? 0;
      if (coordIndex <= firstAnchor) continue;
      const verbStart = coordIndex + coord[0].length;
      const rest = segment.slice(verbStart);
      const spanEnd = rest.search(/\b(?:and|but|as well as)\s+/i);
      const span = spanEnd >= 0 ? rest.slice(0, spanEnd) : rest;
      // An auxiliary-led coordinated task (review 6452828420 bis):
      // "and will almost certainly quite definitely still not draft
      // the schedule" opens with an auxiliary, not a verb; it must
      // split BEFORE the verbLike/ownDeadline gate, then apply
      // polarity — the negated form rejects the assignment.
      const spanWords = span.split(/\s+/).filter(Boolean);
      // Normalize curly apostrophes to ASCII before testing against
      // the ASCII-only contraction regex (review 6579308288).
      const firstWord = (spanWords[0] ?? "").toLowerCase().replace(/[\u2019’]/g, "'");
      const normalizedSpanWords = spanWords.map((w) =>
        w
          .toLowerCase()
          .replace(/[\u2019’]/g, "'")
          .replace(/[^a-z'-]/g, ""),
      );
      const spanIndex = skipAdverbPrefix(normalizedSpanWords);
      const firstContentWord = normalizedSpanWords[spanIndex] ?? "";
      // Include advisory auxiliaries in the elided split gate.
      // "Should", "might/may/could/would" and contracted negatives
      // all start non-committal elided clauses (review 6577231518
      // finding 3).  The prefix may be sequencing adverbs ("and then
      // will", "and also will") or ordinary adverbs ("and definitely
      // will"); skip them so the real auxiliary/negator is classified
      // (SUZI#54 review 6584693767).
      const auxiliaryLed =
        /^(?:will|shall|would|can|could|may|might|must|should|won't|wouldn't|couldn't|mightn't|shouldn't|shan't|can't)$/.test(
          firstContentWord,
        );
      if (auxiliaryLed) {
        if (/^[A-Z]/.test(span) || /^i\b/i.test(span)) continue;
        splitStarts.push(verbStart);
        elidedStarts.add(verbStart);
        continue;
      }
      // A negator-led coordinated task (SUZI#54 review 6583229468):
      // "and not draft the schedule" directly denies the second
      // coordinated action. It must split off so the negated clause
      // rejects ownership — without the split the negator stays
      // inside the anchor clause, whose affirmative auxiliary
      // certifies the denied task.
      // The shared negator recogniser also covers multi-word phrases
      // ("in no way", "at no point", "no longer") so they split here
      // instead of borrowing the prior affirmative owner
      // (SUZI#54 review 3db29f77-f57f-495f-a115-9ff0d6ef7c26).
      const negatorLed =
        /^(?:not|never)$/.test(firstContentWord) ||
        isNegatorPhrase(normalizedSpanWords, spanIndex);
      if (negatorLed) {
        if (/^[A-Z]/.test(span) || /^i\b/i.test(span)) continue;
        splitStarts.push(verbStart);
        elidedStarts.add(verbStart);
        continue;
      }
      // The coordinated span must read as a TASK, with or without
      // its own deadline (review 6453718289): "and draft the
      // schedule" is a second task even when only the first task
      // carries a date — requiring the second task's own
      // by/before/until/due/on date left dateless second tasks in
      // the first clause, free to borrow its deadline. A verb-form
      // opening (a common action verb, or an -ing/-ed form) marks
      // the task; a bare noun span ("and pens by January 20") is
      // an object list under the first task and does not split.
      // A verb-phrase SHAPE also marks a task (review 6454286408):
      // "<word> the/a/an <word>" ("negotiate the contract") is a
      // verb with its object — an object list never opens that way
      // ("the blue pens" starts with the determiner itself).
      // "that" is NOT a determiner for this shape (review
      // 6454340644): "pens that match" is a noun with a relative
      // clause, not a verb phrase. An -ing/-ed opening counts only
      // with an object after it (review 6454391658): "bedding by
      // January 20" is an object noun, while "preparing the
      // venue" is a task.
      const contentStart = spanIndex;
      const firstVerbWord = normalizedSpanWords[contentStart] ?? "";
      const secondVerbWord = (spanWords[contentStart + 1] ?? "").toLowerCase();
      // The -ing/-ed opening must be a FORM OF A KNOWN VERB with
      // an object after it (reviews 6454452989, 6454516679,
      // 6454574512): "negotiating contracts" is a task (negotiate
      // is a verb; contracts its bare object), while "bedding
      // supplies" and "bedding for the shelter" are noun phrases
      // — "bedding" is no verb's form, and a preposition or
      // deadline marker after the opening is a modifier, not an
      // object.
      const suffixVerb =
        ELIDED_TASK_VERB_FORMS.has(firstVerbWord) &&
        secondVerbWord.length > 0 &&
        !/^(?:for|with|in|on|at|to|from|of|by|before|until|due)$/.test(secondVerbWord);
      const verbLike =
        ELIDED_TASK_VERBS.has(firstVerbWord) ||
        suffixVerb ||
        /^[a-z]+\s+(?:the|a|an|this)\s+[a-z]+/i.test(
          spanWords.slice(contentStart).join(" "),
        );
      // A span carrying its OWN explicit deadline is a separate
      // task whatever verb opens it (review 6453773002): the
      // date-based split the verb gate replaced must keep working
      // for verbs outside the list ("negotiate the contract by
      // February 10, 2027"). But a deadline alone does not make a
      // bare noun a task (review 6453823625): "order bins and pens
      // by January 20, 2027" is one task with an object list — the
      // span needs at least two words before its deadline marker
      // to read as a task rather than a listed object.
      const deadlineMatch =
        /\b(?:by|before|until|due|on)\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|\d)/i.exec(
          span,
        );
      // …and the pre-deadline words must contain a VERB FORM
      // (reviews 6453887383, 6453991766): a determiner alone is
      // just a noun phrase ("the blue pens by January 20" is one
      // task's object), while "negotiate the contract by
      // February 10" carries its verb. Require a verb-form token
      // among the pre-deadline words.
      const preWords =
        deadlineMatch === null
          ? []
          : span
              .slice(0, deadlineMatch.index)
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .map((w) => w.toLowerCase());
      // A span whose explicit deadline DIFFERS from every date
      // stated before the coordination is a separate task whatever
      // its wording (review 6454073729): "negotiate the contract
      // by February 10" after a January-dated first task cannot be
      // that task's object list — an object list shares the first
      // task's single deadline ("bins and blue pens by January
      // 20", the same date), it does not introduce a new one.
      const spanDates = new Set(
        (
          span.match(
            /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:,\s*\d{4})?|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}\b/gi,
          ) ?? []
        ).map((d) => d.toLowerCase().replace(/\s+/g, " ")),
      );
      // Novelty checks the FULL date, year included (review
      // 6454143095): January 20, 2028 is a different deadline from
      // January 20, 2027. A date the span introduces is genuinely
      // NEW only when the prior text already states a DIFFERENT
      // date — for "order bins by January 20 and negotiate the
      // contract by February 10", February is a new deadline. But
      // when the prior text carries NO date at all ("order bins
      // and pens by January 20, 2027"), the span's date is merely
      // the single governing deadline, not an additional one. An
      // object list sharing the governing deadline must not split.
      const priorText = segment.slice(0, coordIndex).toLowerCase().replace(/\s+/g, " ");
      const priorDates = new Set(
        (
          segment
            .slice(0, coordIndex)
            .match(
              /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:,\s*\d{4})?|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}\b/gi,
            ) ?? []
        ).map((d) => d.toLowerCase().replace(/\s+/g, " ")),
      );
      const introducesNewDate =
        priorDates.size > 0 && [...spanDates].some((d) => !priorText.includes(d));
      const ownDeadline =
        deadlineMatch !== null &&
        preWords.length >= 2 &&
        (preWords.some(
          (w, wi) =>
            ELIDED_TASK_VERBS.has(w) || (/(?:ing|ed)$/.test(w) && wi + 1 < preWords.length),
        ) ||
          introducesNewDate);
      if (!verbLike && !ownDeadline) continue;
      if (/^[A-Z]/.test(span) || /^i\b/i.test(span)) continue;
      splitStarts.push(verbStart);
      elidedStarts.add(verbStart);
    }
  }
  const starts = [...new Set(splitStarts)].sort((a, b) => a - b);
  // Governing modality/polarity propagates through a chain of
  // elided coordinated clauses (SUZI#54 P1). When an auxiliary-led
  // elided clause is tentative (might/may/could/would) or negated,
  // the following bare-verb clause inherits that judgement instead
  // of falling back to the original named assignment. A fresh
  // explicit assignment resets the chain.
  let inheritedTentative = false;
  let inheritedNegative = false;
  return starts.map((start, i) => {
    const end = i + 1 < starts.length ? (starts[i + 1] as number) : segment.length;
    let assignee =
      matches.find(
        (match) => !match.negated && !match.tentative && match.start >= start && match.start < end,
      )?.name ?? null;
    let text = segment.slice(start, end);
    // An explicit subject anchor — named assignment or first-person
    // commitment — starts a fresh elided chain whose governing
    // modality/polarity is seeded from the anchor's own auxiliary
    // so bare-verb continuations of a negative or tentative
    // assignment stay negative/tentative (SUZI#54 CLASS-2 fix).
    if (!elidedStarts.has(start)) {
      const anchorWords = text.split(/\s+/).map((w) =>
        w
          .toLowerCase()
          .replace(/[\u2019’]/g, "'")
          .replace(/[^a-z'-]/g, ""),
      );
      // Locate the GOVERNING commitment or assignment first.  A
      // subordinate auxiliary later in the anchor must not be mistaken
      // for the anchor's auxiliary (SUZI#54 review 6581948386
      // follow-through on bound auxiliary selection).
      const governingMatch =
        (start === 0 ? matches.find((match) => match.start === 0) : undefined) ??
        matches.find((match) => match.start >= start && match.start < end);
      let anchorNegated = governingMatch?.negated ?? false;
      let anchorTentative = governingMatch?.tentative ?? false;
      const fpMatch = FIRST_PERSON_COMMITMENT.exec(text);
      if (fpMatch !== null) {
        // The explicit subject match inside this clause already carries
        // the correct negated/tentative classification from
        // assignmentMatches, including contracted negatives and multi-word
        // names. Seed anchor state from it so a negated named anchor never
        // passes itself off as affirmative (SUZI#54 review 6580807498).
        // Position zero belongs to the first clause only; later
        // explicit subjects within their own clause must use a
        // range-local match so a subject switch resets polarity
        // rather than inheriting the first subject's state
        // (SUZI#54 review 6580807498 follow-through).
        //
        // For first-person anchors the polarity scan is restricted to
        // the text after the commitment auxiliary, stopping at the main
        // verb, so a subordinate "will"/"not" does not leak into the
        // anchor state (SUZI#54 review 6581948386 follow-through).
        const after = text.slice((fpMatch.index ?? 0) + fpMatch[0].length);
        const tailWords = after
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map((w) =>
            w
              .toLowerCase()
              .replace(/[\u2019’]/g, "'")
              .replace(/[^a-z'-]/g, ""),
          );
        const NON_LY_ADVERBS_FP = new Set([
          "then",
          "now",
          "already",
          "always",
          "frequently",
          "generally",
          "just",
          "fully",
          "normally",
          "occasionally",
          "often",
          "rarely",
          "regularly",
          "seldom",
          "sometimes",
          "still",
          "usually",
          "yet",
          "almost",
          "quite",
          "rather",
          "even",
          "also",
          "too",
          "very",
          "most",
          "more",
          "less",
          "least",
          "much",
          "far",
          "so",
          "indeed",
          "perhaps",
          "maybe",
        ]);
        for (let wi = 0; wi < tailWords.length; wi++) {
          if (/^(?:might|may|could|would|should)$/.test(tailWords[wi]!)) {
            anchorTentative = true;
            break;
          }
          if (/^(?:will|shall|can|must)$/.test(tailWords[wi]!)) break;
          if (isNegatorPhrase(tailWords, wi)) {
            anchorNegated = true;
            break;
          }
          if (CONTRACTED_NEGATIVES.has(tailWords[wi]!)) {
            anchorNegated = true;
            break;
          }
          if (tailWords[wi] === "in" && tailWords[wi + 1] === "fact") {
            wi++;
            continue;
          }
          // Stop at the first non-adverb word — the main verb.
          if (!/(?:ly)$/.test(tailWords[wi]!) && !NON_LY_ADVERBS_FP.has(tailWords[wi]!)) break;
        }
      } else {
        // Find the leading auxiliary in the anchor, if any — it may
        // sit after a named subject ("Marcus Bell will not order").
        const auxIndex = anchorWords.findIndex((w) =>
          /^(?:will|shall|would|can|could|may|might|must|should)$/.test(w),
        );
        if (auxIndex >= 0) {
          if (CONTRACTED_NEGATIVES.has(anchorWords[auxIndex]!)) {
            anchorNegated = true;
          }
          if (/^(?:might|may|could|would|should)$/.test(anchorWords[auxIndex]!)) {
            anchorTentative = true;
          }
          if (!anchorNegated) {
            // Scan the adverb prefix for negation, stopping at the
            // main verb — the first non-adverb word (review 6456463517).
            // This keeps subordinate negation ("ensure volunteers at
            // no point enter") separate from anchor polarity (SUZI#54
            // review 6580742203 follow-through).
            const NON_LY_ADVERBS_ANCHOR = new Set([
              "then",
              "now",
              "already",
              "always",
              "frequently",
              "generally",
              "just",
              "fully",
              "normally",
              "occasionally",
              "often",
              "rarely",
              "regularly",
              "seldom",
              "sometimes",
              "still",
              "usually",
              "yet",
              "almost",
              "quite",
              "rather",
              "even",
              "also",
              "too",
              "very",
              "most",
              "more",
              "less",
              "least",
              "much",
              "far",
              "so",
              "indeed",
              "perhaps",
              "maybe",
            ]);
            for (let wi = auxIndex + 1; wi < anchorWords.length; wi++) {
              if (isNegatorPhrase(anchorWords, wi)) {
                anchorNegated = true;
                break;
              }
              if (CONTRACTED_NEGATIVES.has(anchorWords[wi]!)) {
                anchorNegated = true;
                break;
              }
              if (anchorWords[wi] === "in" && anchorWords[wi + 1] === "fact") {
                wi++;
                continue;
              }
              // Stop at the first non-adverb word: it is the main verb
              // or its object — polarity is decided by then.
              if (!/(?:ly)$/.test(anchorWords[wi]!) && !NON_LY_ADVERBS_ANCHOR.has(anchorWords[wi]!))
                break;
            }
          }
        } else if (!anchorNegated) {
          // No leading auxiliary and no first-person commitment
          // (bare imperative, etc.).  If assignmentMatches did not
          // classify the anchor, fall back to scanning the prefix for
          // negation, stopping at the main verb — the first non-adverb
          // word — so subordinate negation does not leak into the
          // anchor state (SUZI#54 review 6580742203 follow-through).
          const NON_LY_ADVERBS_ANCHOR_FB = new Set([
            "then",
            "now",
            "already",
            "always",
            "frequently",
            "generally",
            "just",
            "fully",
            "normally",
            "occasionally",
            "often",
            "rarely",
            "regularly",
            "seldom",
            "sometimes",
            "still",
            "usually",
            "yet",
            "almost",
            "quite",
            "rather",
            "even",
            "also",
            "too",
            "very",
            "most",
            "more",
            "less",
            "least",
            "much",
            "far",
            "so",
            "indeed",
            "perhaps",
            "maybe",
          ]);
          for (let wi = 0; wi < anchorWords.length; wi++) {
            if (isNegatorPhrase(anchorWords, wi)) {
              anchorNegated = true;
              break;
            }
            if (CONTRACTED_NEGATIVES.has(anchorWords[wi]!)) {
              anchorNegated = true;
              break;
            }
            if (anchorWords[wi] === "in" && anchorWords[wi + 1] === "fact") {
              wi++;
              continue;
            }
            // Stop at the first non-adverb word: it is the main verb
            // or its object — polarity is decided by then.
            if (
              !/(?:ly)$/.test(anchorWords[wi]!) &&
              !NON_LY_ADVERBS_ANCHOR_FB.has(anchorWords[wi]!)
            )
              break;
          }
        }
      }
      inheritedTentative = anchorTentative;
      inheritedNegative = anchorNegated;
    }
    // An elided-subject clause inherits its NEAREST governing
    // subject (reviews 6453103555, 6453202801): the split separates
    // the DATES, but the task still belongs to the subject the
    // segment most recently stated — a nearer named assignment
    // supplies the assignee; a nearer first-person commitment
    // restores the elided "I will" so the speaker-commitment path
    // can see it. Preferring ANY prior named assignment over a
    // more recent "I will" handed the speaker's later tasks to an
    // earlier named subject.
    if (elidedStarts.has(start)) {
      // A negated assignment ("Sofia Reyes will not draft the
      // schedule") still supplies the subject for a following
      // elided clause ("but send the report") — the negated
      // clause itself is disowned, but its subject must anchor
      // the next clause (review 6452828420 bis).
      const priorNamed = matches
        .filter((match) => match.start < start)
        .sort((a, b) => b.start - a.start)[0];
      let priorFirstPerson = -1;
      const fpPattern = new RegExp(FIRST_PERSON_COMMITMENT.source, "gi");
      for (const fp of segment.slice(0, start).matchAll(fpPattern)) {
        priorFirstPerson = Math.max(priorFirstPerson, fp.index ?? -1);
      }
      // A NEGATED elided clause inherits no owner at all (review
      // 6455351019): "… and will not draft the schedule" denies
      // the commitment — neither the named subject nor the speaker
      // owns it.
      // Polarity by whole words (review 6455660335): "not"
      // inside a hyphenated compound ("not-for-profit") is not a
      // negator. Scan the first few whitespace-delimited words
      // after the auxiliary for an exact not/never token,
      // stopping at the verb's object (a determiner).
      const clauseWords = text.split(/\s+/).map((w) =>
        w
          .toLowerCase()
          .replace(/[\u2019’]/g, "'")
          .replace(/[^a-z'-]/g, ""),
      );
      // Contracted negatives (won't/wouldn't/couldn't/…) are
      // auxiliaries themselves. A bare negator opener
      // ("and not draft the schedule", "and in no way draft…",
      // "and at no point draft…") is a direct denial of the
      // coordinated task and carries no named assignee. The same
      // applies when an adverb prefix precedes the negator
      // ("and then not draft…", "and also never draft…") — the
      // prefix is skipped so the real opener is classified
      // (SUZI#54 reviews 6583229468, 3db29f77-f57f-495f-a115-9ff0d6ef7c26,
      // and 6584693767).
      const clauseIndex = skipAdverbPrefix(clauseWords);
      const firstContentWord = clauseWords[clauseIndex] ?? "";
      const bareNegatorOpener =
        /^(?:not|never)$/.test(firstContentWord) || isNegatorPhrase(clauseWords, clauseIndex);
      let clauseNegated =
        /\b\w+n['\u2019’t]t\b/i.test(firstContentWord) || bareNegatorOpener;
      // Classify only the governing auxiliary / adverb prefix,
      // stopping at the main verb, so a subordinate "won't"
      // does not negate an otherwise affirmative governing
      // clause (SUZI#54 review 6580169829). Skip the scan for
      // bare negator openers — the clause starts with the negator
      // itself, so polarity is already decided.
      if (
        !bareNegatorOpener &&
        (/^(?:will|shall|would|can|could|may|might|must|should)$/.test(firstContentWord) ||
          /\b\w+n['\u2019’t]t\b/i.test(firstContentWord))
      ) {
        // Scan the adverb prefix for negation, stopping at the
        // main verb — the first non-adverb word (review 6456463517).
        // This keeps subordinate negation ("ensure … at no point")
        // separate from the commitment polarity of the elided
        // clause itself (SUZI#54 review 6579308288 follow-through).
        const NON_LY_ADVERBS_EC = new Set([
          "then",
          "now",
          "already",
          "always",
          "frequently",
          "generally",
          "just",
          "fully",
          "normally",
          "occasionally",
          "often",
          "rarely",
          "regularly",
          "seldom",
          "sometimes",
          "still",
          "usually",
          "yet",
          "almost",
          "quite",
          "rather",
          "even",
          "also",
          "too",
          "very",
          "most",
          "more",
          "less",
          "least",
          "much",
          "far",
          "so",
          "indeed",
          "perhaps",
          "maybe",
        ]);
        for (let wi = clauseIndex + 1; wi < clauseWords.length; wi++) {
          const w = clauseWords[wi]!;
          if (isNegatorPhrase(clauseWords, wi)) {
            clauseNegated = true;
            break;
          }
          if (/\b\w+n['\u2019’t]t\b/i.test(w)) {
            clauseNegated = true;
            break;
          }
          if (w === "in" && clauseWords[wi + 1] === "fact") {
            wi++;
            continue;
          }
          // Stop at the first non-adverb word: it is the main verb
          // or its object — polarity is decided by then.
          if (!/(?:ly)$/.test(w) && !NON_LY_ADVERBS_EC.has(w)) break;
        }
      }
      // A tentative-modal elided clause ("and might draft the schedule")
      // is not a committed assignment and must not inherit the prior
      // named assignee as if it were (SUZI#54 P1). "should" is also
      // advisory/non-committal.
      const tentativeModalLed = /^(?:might|may|could|would|should)$/.test(firstContentWord);
      // Update the chain state for this clause and any following
      // bare-verb elided clauses (SUZI#54 P1 round 2). Its own
      // auxiliary wins; otherwise the inherited state from a previous
      // auxiliary-led elided clause remains in force.
      // A bare-negator clause ("and not draft the schedule") is a
      // clause-local denial without a governing auxiliary — its
      // negation does not propagate across clause boundaries to
      // subsequent clauses (SUZI#54 review 6583229468).
      if (tentativeModalLed) {
        inheritedTentative = true;
        inheritedNegative = false;
      } else if (clauseNegated && !bareNegatorOpener) {
        inheritedNegative = true;
        inheritedTentative = false;
      } else if (/^(?:will|shall|can|must)\b/i.test(firstContentWord)) {
        // An affirmative auxiliary-led clause (will/shall/can/must)
        // explicitly commits again, cancelling a previous tentative or
        // negative chain. "should" does not count as affirmative.
        inheritedTentative = false;
        inheritedNegative = false;
      }
      const clauseIsTentative = tentativeModalLed || inheritedTentative;
      const clauseIsNegative = clauseNegated || inheritedNegative;
      const firstPersonGoverns =
        !clauseIsNegative &&
        !clauseIsTentative &&
        priorFirstPerson >= 0 &&
        (priorNamed === undefined || priorFirstPerson > priorNamed.start);
      if (firstPersonGoverns) {
        // Preserve the clause's own auxiliary and polarity (review
        // 6455024578): a clause already opening with an auxiliary
        // ("will not draft the schedule") takes only the subject —
        // prepending "I will" produced "I will will not draft…"
        // and hid the negation from the commitment guard.
        text = /^(?:will|shall|would|can|could|may|might|must)\b/i.test(text)
          ? "I " + text
          : "I will " + text;
      } else if (
        !clauseIsNegative &&
        !clauseIsTentative &&
        priorNamed !== undefined &&
        assignee === null
      ) {
        assignee = priorNamed.name;
      }
    }
    return { start, end, text, assignee };
  });
}

/** The clauses of a segment that the quoted span actually overlaps. */
function clausesSupportingQuote(
  segment: string,
  quoteStart: number,
  quoteEnd: number,
): SegmentClause[] {
  const clauses = clausesForSegment(segment);
  const supporting = clauses.filter((clause) => clause.start < quoteEnd && quoteStart < clause.end);
  return supporting.length > 0 ? supporting : clauses;
}

/**
 * The speaker label governing the utterance that contains `quoteStart`:
 * the last "Name:" label that begins a sentence at or before the quote
 * and whose colon precedes it. A first-person commitment spread over
 * several sentences of one speaker turn ("Tom Okafor: Hello. I will
 * contact the bakery.") still attributes to that turn's speaker, while
 * a later speaker's label supersedes an earlier one. Returns null when
 * no such label exists.
 */
function speakerLabelForQuote(text: string, quoteStart: number): string | null {
  const labelPattern =
    /(?:^|[.!?\n]\s*)([A-ZÀ-ÖØ-Þ][\p{L}'’.-]*(?:\s+[A-ZÀ-ÖØ-Þ][\p{L}'’.-]*){0,3})\s*:/gu;
  let speaker: string | null = null;
  for (const match of text.matchAll(labelPattern)) {
    const colon = (match.index ?? 0) + match[0].length - 1;
    // A label that starts at or after the quote does not govern it
    // (review 6452828420 bis): when the quote includes the speaker
    // label ("Sofia Reyes: I will draft the schedule"), the label's
    // colon sits inside the quoted span — the match starts before
    // the quote and is still the governing speaker.
    if ((match.index ?? 0) > quoteStart) break;
    if (match[1] !== undefined) speaker = match[1];
  }
  return speaker;
}

/**
 * True when a turn's speaker label identifies `owner`: either it is the
 * owner exactly, or it is an abbreviated form of the owner (or vice
 * versa) — a transcript may label a turn with a first name only ("Ben:
 * I will buy the seeds") for a person the record names in full.
 */
function speakerIdentifiesOwner(speaker: string, owner: string): boolean {
  const speakerTokens = normalizeForMatch(speaker).split(" ").filter(Boolean);
  const ownerTokens = normalizeForMatch(owner).split(" ").filter(Boolean);
  if (speakerTokens.length === 0 || ownerTokens.length === 0) return false;
  const isPrefix = (shorter: string[], longer: string[]): boolean =>
    shorter.every((token, i) => longer[i] === token);
  return isPrefix(speakerTokens, ownerTokens) || isPrefix(ownerTokens, speakerTokens);
}

/**
 * A first-person commitment in the speaker's own words: "I will …",
 * "I'll …", "I shall …", or "I'm going to …". Anything weaker — a
 * third-person report ("Marcus Bell will order …"), a plural or
 * impersonal suggestion ("We should …", "Someone should …") — does
 * not state that the speaker owns the action.
 */
const FIRST_PERSON_COMMITMENT =
  /(?:\bI\s*['’]\s*ll\b|\bI\s+(?:will|shall|am\s+going\s+to)\b|\bI\s*['’]\s*m\s+going\s+to\b)/i;

function segmentStatesFirstPersonCommitment(segment: string): boolean {
  const match = FIRST_PERSON_COMMITMENT.exec(segment);
  if (match === null) return false;
  // A negated commitment states the opposite (review 6454216541):
  // "I will not order bins" is not the speaker's commitment. The
  // negator may sit behind an adverb stack (review 6456269855:
  // "I will almost certainly still not order") — scan until the
  // main verb (a known action verb or a determiner object), not
  // a fixed token count.
  const after = segment.slice((match.index ?? 0) + match[0].length);
  const nextTokens = after
    .trim()
    .split(/\s+/)
    .map((t) => t.toLowerCase().replace(/[^a-z']/g, ""));
  const NON_LY_ADVERBS_FP = new Set([
    "then",
    "now",
    "already",
    "always",
    "frequently",
    "generally",
    "just",
    "fully",
    "normally",
    "occasionally",
    "often",
    "rarely",
    "regularly",
    "seldom",
    "sometimes",
    "still",
    "usually",
    "yet",
    "almost",
    "quite",
    "rather",
    "even",
    "also",
    "too",
    "very",
    "most",
    "more",
    "less",
    "least",
    "much",
    "far",
    "so",
    "indeed",
    "perhaps",
    "maybe",
  ]);
  for (let ti = 0; ti < nextTokens.length; ti++) {
    const t = nextTokens[ti]!;
    if (isNegatorPhrase(nextTokens, ti, { skipInFact: true })) return false;
    // "in fact" is one adverbial phrase — consume BOTH tokens
    // (review 6457181862).
    if (t === "in" && nextTokens[ti + 1] === "fact") {
      ti++;
      continue;
    }
    // Stop at the first non-adverb word: it is the main verb
    // ("ensure that volunteers do not ..." — the subordinate
    // clause's negator is not the commitment's).
    if (!/(?:ly)$/.test(t) && !NON_LY_ADVERBS_FP.has(t)) break;
  }
  return true;
}

/**
 * The third party a segment explicitly assigns an action to, if any:
 * a capitalized name immediately followed by an explicit commitment
 * or assignment construction — "will", "shall", "is going to",
 * "has agreed to", "agreed to", "is to", "plans to", "has committed
 * to", "committed to", "has promised to", "promised to",
 * "volunteered to", or "is responsible for" ("Marcus Bell shall
 * order the storage bins", "Marcus Bell will order the storage
 * bins"). Weaker or non-assignment wording ("should", "might",
 * "could") does not state ownership, and a name that merely occurs
 * in the segment — for example the recipient in "Marcus Bell will
 * send the report to Sofia Reyes" — is not the assignee: only the
 * name in the subject position of such a construction counts. The
 * pronoun "I" is skipped — it is the first-person subject, not a
 * name. Returns the first such name.
 */
const THIRD_PARTY_ASSIGNMENT =
  "(?:will|shall|is\\s+going\\s+to|has\\s+agreed\\s+to|agreed\\s+to|is\\s+to|plans\\s+to|has\\s+committed\\s+to|committed\\s+to|has\\s+promised\\s+to|promised\\s+to|volunteered\\s+to|is\\s+responsible\\s+for)";

function thirdPartyAssigneeInSegment(segment: string): string | null {
  return assignmentMatches(segment).find((m) => !m.negated && !m.tentative)?.name ?? null;
}

/**
 * True when a first-person commitment in `clauseText` is the speaker's
 * own words rather than reported/quoted speech attributed to someone
 * else.  The function detects embedded reported speech of the form
 * `<Name> said "I will …"` — where "I" refers to the reporting
 * subject, not to the governing speaker — and fails closed when that
 * attribution cannot be established.
 *
 * Detection strategy:
 * 1. If the first-person commitment falls inside quotation marks
 *    (ASCII double or single quotes, or their curly variants), look
 *    for a preceding reporting clause whose subject is a name.
 * 2. If the subject of the reporting verb identifies the speaker, the
 *    commitment is the speaker's paraphrase of their OWN reported
 *    statement ("Priya Nair: I said I will order bins") — this is
 *    accepted because the speaker affirms the commitment.
 * 3. If the subject is a different name, it is another person's
 *    commitment reported by the speaker — rejected.
 * 4. Quoted text with NO detectable reporting subject fails closed.
 *
 * Clauses without embedded quotation marks pass through (the "I" is
 * the segment speaker's own subject).
 */
function firstPersonCommitmentBelongsToSpeaker(
  clauseText: string,
  speaker: string,
): boolean {
  // Locate the first-person commitment within the clause.  Because
  // segmentStatesFirstPersonCommitment already matched, we can find it.
  const fpMatch = FIRST_PERSON_COMMITMENT.exec(clauseText);
  if (fpMatch === null) return true; // no FP commitment at all → not our concern
  const fpStart = fpMatch.index ?? 0;

  // Check whether the commitment falls inside quotation marks.
  // We walk backwards from the FP start to see if an unclosed quote
  // precedes it, then forward to see if a closing quote follows.
  const openQuotes = new Map<string, string>([
    ['"', '"'], ['"', '"'], ['\u201C', '\u201D'],
    ["'", "'"], ["'", "'"], ['\u2018', '\u2019'],
  ]);

  // Find the nearest unclosed opening quote before fpStart.
  let openingQuote: string | null = null;
  let openingQuotePos = -1;
  for (let i = fpStart - 1; i >= 0; i--) {
    const ch = clauseText[i]!;
    if (openQuotes.has(ch)) {
      // Is this quote closed before fpStart?
      const closer = openQuotes.get(ch)!;
      const closeIdx = clauseText.indexOf(closer, i + 1);
      if (closeIdx === -1 || closeIdx >= fpStart) {
        // Not closed before the FP → this is the opening quote
        openingQuote = closer;
        openingQuotePos = i;
        break;
      }
    }
    // Also handle the case where a closer appears without an opener
    // before fpStart: check if there's a matching opener further back.
    for (const [open, close] of openQuotes) {
      if (ch === close) {
        const openIdx = clauseText.lastIndexOf(open, i - 1);
        if (openIdx >= 0) {
          i = openIdx; // skip past the pair
          break;
        }
      }
    }
  }

  if (openingQuote === null) return true; // not inside quotes → speaker's own words

  // Find the closing quote after fpStart.
  const closePos = clauseText.indexOf(openingQuote, fpStart + fpMatch[0].length);
  if (closePos === -1) return true; // unclosed quote? → conservative: accept

  // The first-person commitment IS inside quoted text.
  // Now check if there's a reporting clause before the opening quote
  // that attributes the quote to someone other than the speaker.

  // Reporting verbs: said, told, mentioned, stated, announced,
  // declared, remarked, noted, explained, confirmed, promised,
  // agreed, replied, responded, added, continued, suggested,
  // proposed, reported, exclaimed, shouted, whispered, etc.
  const REPORTING_VERBS =
    /\b(?:said|told|mentioned|stated|announced|declared|remarked|noted|explained|confirmed|promised|agreed|replied|responded|added|continued|suggested|proposed|reported|exclaimed|shouted|whispered|murmured|asked|inquired|wondered|asserted|claimed)\b/i;

  // Look at the text before the opening quote for a reporting clause.
  const preQuote = clauseText.slice(0, openingQuotePos).trimEnd();
  // Try to match a reporting verb near the quote (within ~40 chars).
  const rvMatch = REPORTING_VERBS.exec(preQuote.slice(-40));
  if (rvMatch === null) {
    // No reporting verb found before the quote → the quote is
    // unattributed. Fail closed: "I" could belong to anyone.
    return false;
  }

  // Extract the subject of the reporting verb: the capitalized name
  // immediately preceding the verb (possibly with "also", "then",
  // "just" intervening).
  const rvIndex = preQuote.length - 40 + (rvMatch.index ?? 0);
  const subjectArea = preQuote.slice(0, rvIndex).trimEnd();
  // Search for a capitalized name pattern preceding the verb.
  const nameMatch = subjectArea.match(
    /(?:^|\s)([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\s*$/,
  );
  if (nameMatch === null) {
    // Subject is "I" or "we" (speaker's own reporting) or
    // indeterminate. Check for first-person subject.
    const fpSubject = /\b(?:I|we)\b\s*$/i.test(subjectArea);
    if (fpSubject) return true; // "I said..." → speaker affirms
    // Cannot determine the subject → fail closed.
    return false;
  }

  // A name was found. Check if it identifies the speaker.
  const reportingSubject = nameMatch[1]!;
  if (speakerIdentifiesOwner(speaker, reportingSubject)) return true;
  // The reporting subject is someone else → the "I" in the quote
  // belongs to them, not to the speaker.
  return false;
}

/**
 * The normalized segment with a leading speaker label removed. The
 * label ("Priya Nair:") identifies who is speaking; it does not state
 * that the speaker owns the quoted action, so it must not satisfy the
 * owner-evidence search — otherwise the person REPORTING an action
 * would count as its owner whenever they announce someone else's
 * task. Only a label at the very head of the segment is stripped; a
 * name occurring in the utterance itself stays.
 */
function stripLeadingSpeakerLabel(normalizedSegment: string, speaker: string | null): string {
  if (speaker === null) return normalizedSegment;
  const label = normalizeForMatch(speaker);
  if (label.length === 0) return normalizedSegment;
  if (normalizedSegment === label) return "";
  if (normalizedSegment.startsWith(`${label} `)) {
    return normalizedSegment.slice(label.length + 1);
  }
  return normalizedSegment;
}

/**
 * Action-item member evidence (prompt rule 4; CodeRabbit review
 * 6449029605; Goose reviews 6450714498, 6450949778, 6451500887 and
 * 6451702681). The output schema cannot link
 * an action item's `owner` or `due_date` to the evidence that states
 * it, so the service enforces the link deterministically — and binds
 * it to the specific action, not to the cited block as a whole. A
 * block can contain several speakers and several actions, so a name
 * or date that merely occurs somewhere in the block does not
 * establish that it belongs to the quoted action: in the bundled
 * sample's block b4, Sofia Reyes and January 20, 2027 belong to the
 * schedule action, not to Tom Okafor's bakery action in the same
 * block. The search is therefore scoped to the sentence/utterance
 * segment containing each quoted task text. An owner passes in
 * exactly two ways. First, the owner is named in the action's own
 * segment as the person who will do it ("Marcus Bell will order the
 * storage bins", "Marcus Bell shall order the storage bins") — with the segment's leading speaker label stripped,
 * because the label states who is talking, not who owns the action.
 * Second, the owner is the segment's speaker AND the segment states
 * that speaker's own first-person commitment ("Sofia Reyes: I will
 * draft the volunteer schedule by January 20, 2027"), including a
 * turn whose label heads an earlier sentence of the same turn.
 * Speaker identity alone is never sufficient: it must not override
 * an explicitly named third-party assignee in the quote, and it must
 * not turn an unassigned suggestion the speaker merely voiced into
 * an owned task (Goose review 6450949778: claim c11's quote "Marcus
 * Bell will order the storage bins", spoken by Priya Nair, states
 * Marcus Bell as owner — assigning it to Priya Nair fails). A due
 * date passes only inside the clause(s) of the action's own segment
 * that support the quoted action (Goose review 6451702681): in a
 * sentence coordinating two assignments with different dates, each
 * action takes only the date stated in its own clause. Single-
 * clause evidence is checked against the whole segment, as before. A member whose
 * association with the quoted action cannot be established fails
 * closed like every other integrity violation; the model must return
 * the member as null with its unknown reason instead. Matching reuses
 * the target-label normalization and boundary rules, so
 * punctuation/case differences do not defeat it and a name embedded
 * in a longer word does not satisfy it.
 */
/**
 * True when the normalized full owner name occurs in at least one
 * evidence block across any source.  Used to verify that an expanded
 * owner (e.g. "Ben Carter") actually appears in the transcript when
 * the speaker label is only a prefix (e.g. "Ben").  The speaker label
 * is excluded from the search — a name that only matches the label has
 * no independent occurrence.
 */
function expandedNameInEvidence(ownerNeedle: string, index: BlockIndex, speaker: string): boolean {
  const speakerNeedle = normalizeForMatch(speaker);
  // Only guard when the owner expands the speaker.
  if (ownerNeedle.length <= speakerNeedle.length) return true;
  if (!ownerNeedle.startsWith(speakerNeedle)) return true;
  // The owner is longer than the speaker — verify it occurs independently.
  let occurs = false;
  for (const blockMap of index.values()) {
    for (const text of blockMap.values()) {
      const normalized = normalizeForMatch(text);
      if (labelOccursInText(ownerNeedle, normalized)) occurs = true;
      // Ambiguity (review 6454929517): another person in the
      // evidence sharing the speaker's first name makes the
      // expansion a guess — "Ben" the speaker could be Ben Carter
      // or Ben Lewis, and occurrence alone cannot say which. When
      // the owner name IS a longer form of the candidate ("Ben
      // Carter Jones" contains "Ben Carter"), the shorter name is
      // not an independent person — compare complete candidate
      // names, keeping rejection for genuinely different people
      // (review 6452828420 bis).
      for (const m of text.matchAll(/\b([A-Z][a-z]+)(?:\s+([A-Z][a-z]+))+\b/g)) {
        const candidate = normalizeForMatch(m[0]);
        if (
          candidate.startsWith(speakerNeedle + " ") &&
          candidate !== ownerNeedle &&
          !ownerNeedle.startsWith(candidate + " ") &&
          !candidate.startsWith(ownerNeedle + " ")
        ) {
          return false;
        }
      }
    }
  }
  return occurs;
}

function checkActionItemEvidence(index: BlockIndex, output: MeetingExtractionOutput): void {
  for (const claim of output.claims) {
    if (claim.field !== "action_items") continue;
    if (claim.owner == null && claim.due_date == null) continue;
    const segments: string[] = [];
    const actionSegments: {
      stripped: string;
      raw: string;
      speaker: string | null;
      quoteStart: number;
      quoteEnd: number;
    }[] = [];
    for (const ref of claim.evidence) {
      const text = index.get(ref.evidence_id)?.get(ref.block_id);
      if (text === undefined) continue;
      const resolution = resolveQuote(text, ref.quote);
      if (resolution.kind !== "resolved") continue;
      const range = actionEvidenceSegmentRange(text, resolution.span.start, resolution.span.end);
      const rawSegment = text.slice(range.start, range.end);
      const normalizedSegment = normalizeForMatch(rawSegment);
      segments.push(normalizedSegment);
      const speaker = speakerLabelForQuote(text, resolution.span.start);
      actionSegments.push({
        stripped: stripLeadingSpeakerLabel(normalizedSegment, speaker),
        raw: rawSegment,
        speaker,
        quoteStart: resolution.span.start - range.start,
        quoteEnd: resolution.span.end - range.start,
      });
    }
    // Due-date clause binding (review 6451702681): a due date must
    // occur inside the clause(s) supporting the quoted action, not
    // merely somewhere in the same sentence/utterance. In
    // "Marcus Bell will order bins by January 20, 2027 and Sofia
    // Reyes will draft the schedule by February 10, 2027", the
    // February date belongs to Sofia's clause and must not satisfy
    // Marcus's action. The same binding covers a coordinated
    // first-person commitment in either order (review 6452129395):
    // in "Marcus Bell will order bins by January 20, 2027 and I will
    // draft the schedule by February 10, 2027", the February date
    // belongs to the speaker's own clause. Single-clause /
    // single-assignment evidence behaves exactly as before: the
    // whole segment is searched.
    // The claimed action's own clause (review 6452663323): when the
    // evidence quote spans several coordinated clauses, quote overlap
    // alone would let ANY clause's owner/date satisfy the claim. The
    // clause(s) whose text contains the claimed action phrase (the
    // claim value as a contiguous normalized token run) are the
    // supporting ones for both owner and date binding. When NO clause
    // contains the action phrase in a multi-clause segment, support
    // FAILS CLOSED (review 6452737656): paraphrased task text ("Order
    // storage bins" for "order the storage bins") must not fall back
    // to treating every overlapping clause as support — the claim
    // needs narrower evidence instead.
    const actionTokens = normalizeForMatch(claim.value).split(" ").filter(Boolean);
    const containsAction = (clauseText: string): boolean => {
      if (actionTokens.length === 0) return false;
      const tokens = normalizeForMatch(clauseText).split(" ").filter(Boolean);
      for (let i = 0; i + actionTokens.length <= tokens.length; i++) {
        if (actionTokens.every((token, k) => tokens[i + k] === token)) return true;
      }
      return false;
    };
    const supportingClausesFor = (segment: {
      raw: string;
      quoteStart: number;
      quoteEnd: number;
    }): SegmentClause[] => {
      const clauses = clausesForSegment(segment.raw);
      if (clauses.length <= 1) return clauses;
      // The supporting set is the INTERSECTION of the action-
      // containing clauses with the clauses the evidence quote
      // actually overlaps (review 6452879774): action clauses
      // outside the quoted span are not evidence for this claim,
      // and an empty intersection fails closed.
      return clauses.filter(
        (clause) =>
          containsAction(clause.text) &&
          clause.start < segment.quoteEnd &&
          segment.quoteStart < clause.end,
      );
    };
    const statedInSupportingClauses = (member: string): boolean => {
      const needle = normalizeForMatch(member);
      if (needle.length === 0) return false;
      return actionSegments.some((segment) => {
        const clauses = clausesForSegment(segment.raw);
        if (clauses.length <= 1) {
          return labelOccursInText(needle, normalizeForMatch(segment.raw));
        }
        return supportingClausesFor(segment).some((clause) =>
          labelOccursInText(needle, normalizeForMatch(clause.text)),
        );
      });
    };
    if (claim.owner != null) {
      const owner = claim.owner;
      const needle = normalizeForMatch(owner);
      // The owner is named as the action's assignee inside its own
      // segment (the leading speaker label does not count).  A bare
      // occurrence is not enough — "Sofia Reyes" in "Marcus Bell will
      // send the report to Sofia Reyes" is a recipient, not the
      // assignee.  The segment must assign the action to this owner
      // with an explicit assignment construction ("X will …",
      // "X shall …", "X is going to …", "X agreed to …", and the
      // other forms recognised by thirdPartyAssigneeInSegment).
      const namedAsAssignee =
        needle.length > 0 &&
        actionSegments.some((segment) => {
          if (!labelOccursInText(needle, segment.stripped)) return false;
          // Clause-level binding (review 6451500887): the owner must be
          // the assignee of the clause that supports the quoted action,
          // not merely of some other clause in the same sentence.
          // When the quote spans clauses, the supporting set is the
          // claimed action's own clause (review 6452663323).
          const supporting = supportingClausesFor(segment);
          return supporting.some(
            (clause) => clause.assignee !== null && normalizeForMatch(clause.assignee) === needle,
          );
        });
      // Or the owner is the speaker and the segment states that
      // speaker's own first-person commitment — unless the segment
      // explicitly assigns the action to someone else.
      const speakerCommitment = actionSegments.some((segment) => {
        if (segment.speaker === null || !speakerIdentifiesOwner(segment.speaker, owner)) {
          return false;
        }
        // The first-person path binds to the SAME action-clause set
        // as the named-assignee and due-date paths (review
        // 6452828420): a quote from the speaker's OTHER task must not
        // authorize the speaker as owner of this action, and a
        // paraphrased action in a multi-clause segment fails closed
        // here too.
        const supporting = supportingClausesFor(segment);
        if (!supporting.some((clause) => segmentStatesFirstPersonCommitment(clause.text))) {
          return false;
        }
        // Embedded reported-speech guard (review 6585936496 P1): a
        // first-person commitment the speaker is quoting from someone
        // else ("Marcus Bell said 'I will order bins'") does not
        // state the speaker's OWN commitment.  Fail closed when the
        // "I" cannot be attributed to the speaker.
        if (
          !supporting.every((clause) =>
            segmentStatesFirstPersonCommitment(clause.text)
              ? firstPersonCommitmentBelongsToSpeaker(clause.text, segment.speaker!)
              : true,
          )
        ) {
          return false;
        }
        if (
          supporting.some(
            (clause) => clause.assignee !== null && !speakerIdentifiesOwner(clause.assignee, owner),
          )
        ) {
          return false;
        }
        // When the speaker label is a prefix (e.g. "Ben" → "Ben
        // Carter"), the expanded name must appear in the evidence
        // somewhere — otherwise the owner is an invented identity
        // that the transcript never states.
        if (!expandedNameInEvidence(needle, index, segment.speaker)) return false;
        return true;
      });
      if (!namedAsAssignee && !speakerCommitment) {
        throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
      }
    }
    if (claim.due_date != null && !statedInSupportingClauses(claim.due_date)) {
      throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
    }
  }
}
