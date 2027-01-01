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
  MediaExtractionInput,
  MediaExtractionOutput,
  MediaExtractionResult,
  MediaExtractionResultData,
  MediaField,
  ModelClaim,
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

export interface MediaExtractionService {
  execute(input: unknown): Promise<MediaExtractionResult>;
}

export interface CreateMediaExtractionServiceOptions {
  adapter: ExtractionAdapter;
}

class TaskFailure extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

const fail = (code: FailureCode): MediaExtractionResult => ({
  status: "failed",
  error: { code },
});

export function createMediaExtractionService(
  options: CreateMediaExtractionServiceOptions,
): MediaExtractionService {
  const { adapter } = options;
  // Fails fast (throws) at construction if the pinned prompt was altered.
  const pkg = loadPromptPackage();
  return {
    async execute(input: unknown): Promise<MediaExtractionResult> {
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
): Promise<MediaExtractionResult> {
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
  checkClaimIntegrity(output, blocks);

  if (output.outcome === "abstained" && output.abstention_reason === null) {
    return fail("OUTPUT_SCHEMA_INVALID");
  }

  // Both outcomes build and validate the full trusted envelope: request
  // correlation, resolved review flags, unknown fields and the execution
  // receipt survive an abstention exactly as they survive an extraction.
  const data: MediaExtractionResultData = {
    contract_version: "1.0",
    task: "media.extract.v1",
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
 * separation the contract exists to keep. Runs before rendering:
 * governance values are never sent to the model.
 */
function governanceRolesDistinct(input: MediaExtractionInput): boolean {
  const g = input.governance;
  const collapsed =
    g.subject_refs.length === 1 &&
    g.subject_refs[0] === g.provider_ref &&
    g.viewer_refs.length === 1 &&
    g.viewer_refs[0] === g.provider_ref;
  return !collapsed;
}

function snapshotValidatedInput(input: MediaExtractionInput): MediaExtractionInput {
  // The validated input is plain JSON data (it just passed the JSON-schema
  // check), so a JSON round-trip is a complete, owned deep copy.
  return JSON.parse(JSON.stringify(input)) as MediaExtractionInput;
}

function inputCrossChecksPass(input: MediaExtractionInput): boolean {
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
 * the neighbouring evidence character are records/digits of a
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
 * `existing_submission`; this cross-check is the matchability half — the
 * normalized label must occur in at least one evidence block with a
 * real boundary at both edges (see isBoundaryEdge). A label that
 * matches nothing is rejected fail-closed (INVALID_INPUT) before
 * inference, because without it the model cannot tell the caller's
 * target from any other record the evidence describes.
 */
function targetLabelMatchesEvidence(input: MediaExtractionInput): boolean {
  if (input.target.mode !== "existing_submission") return true;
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

function evidenceFreeOfInstructionLikeText(input: MediaExtractionInput): boolean {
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

function indexBlocks(input: MediaExtractionInput): BlockIndex {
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

function checkFieldCoverage(
  requested: MediaField[],
  output: MediaExtractionOutput,
): void {
  const requestedSet = new Set<MediaField>(requested);
  const claimed = new Set<MediaField>();
  for (const claim of output.claims) {
    if (!requestedSet.has(claim.field)) throw new TaskFailure("FIELD_COVERAGE_INVALID");
    claimed.add(claim.field);
  }
  const unknown = new Set<MediaField>();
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

function checkClaimIntegrity(output: MediaExtractionOutput, blocks: BlockIndex): void {
  const VALUE_SETS: Partial<Record<MediaField, ReadonlySet<string>>> = {
    consent_status: new Set(["granted", "denied", "not_recorded"]),
    consent_media_type: new Set(["photo", "video"]),
    creator_role: new Set(["photographer", "videographer", "other"]),
  };

  const fieldById = new Map<string, MediaField>();
  const claimSignatures = new Set<string>();
  for (const claim of output.claims) {
    const allowed = VALUE_SETS[claim.field];
    if (allowed !== undefined && !allowed.has(claim.value)) {
      throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
    }
    if (fieldById.has(claim.claim_id)) throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
    fieldById.set(claim.claim_id, claim.field);
    // Distinct claim_ids do not make two claims distinct facts: an exact
    // repeat (same field, value, assertion kind and evidence) would be
    // double-counted downstream, so reject it like a repeated id.
    const signature = JSON.stringify([
      claim.field,
      claim.value,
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

  // Affirmative/negative consent_status claims must be anchored to an explicit
  // consent entry in the evidence, not merely to a subject mention.
  for (const claim of output.claims) {
    if (claim.field !== "consent_status") continue;
    if (claim.value !== "granted" && claim.value !== "denied") continue;
    if (!consentStatusHasEntrySupport(claim, output.claims, blocks)) {
      throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
    }
  }
}

interface ConsentEntry {
  start: number;
  end: number;
  dispositionStart: number;
  dispositionEnd: number;
  subject: string;
  mediaType: "photo" | "video";
  disposition: "granted" | "denied";
}

/**
 * Recognise explicit consent records of the form
 * "<subject> — <photo|video> — <granted|denied>" (em dash or hyphen).
 * The match span covers the whole entry; dispositionStart/End pinpoint the
 * word that must appear inside the claim's verbatim quote.
 * The subject capture excludes sentence/label punctuation (. ; :) so a
 * match that starts at the beginning of a block cannot swallow preceding
 * sentences or metadata (event date, venue, "Consent records:" label, …)
 * into the subject: the entry must start within one sentence segment.
 */
const CONSENT_ENTRY_RE =
  /(?:^|(?<=[.;]\s*|\n+))\s*(?:Consent records:\s*)?([^\n.;:]+?)\s*[—\-]\s*(photo|video)\s*[—\-]\s*(granted|denied)\b/gis;

function extractConsentEntries(text: string): ConsentEntry[] {
  return [...extractDashConsentEntries(text), ...extractProseConsentEntries(text)];
}


// Whether a trailing "after" clause states an UNFULFILLED
// prerequisite (review 6453982076): enumerating its event verbs
// never converged ("after the release is notarized"). The clause
// preserves the entry only when it narrates a COMPLETED past
// event ("after she signed the release", "after the release was
// signed"); a present-passive event ("is notarized", "is
// countersigned") or any other after-clause is a prerequisite
// that has not been recorded as satisfied.

// Whether a clause states a COMPLETED past event via a
// predicative participle (shared by the after/when prerequisite
// checks): the participle must be governed by a subject or
// auxiliary, not by an article, possessive, document noun, or
// event noun (where it is an adjective on that noun).
function clauseHasCompletedEvent(clause: string): boolean {
  const PARTICIPLE_WORDS = new Set([
    "countersigned", "notarized", "signed", "approved", "granted", "paid",
    "submitted", "completed", "recorded", "filed", "issued",
  ]);
  const participleRe =
    /\b(countersigned|notarized|signed|approved|granted|paid|submitted|completed|recorded|filed|issued)\b/gi;
  let completed = false;
  for (const pm of clause.matchAll(participleRe)) {
    const beforeWords = clause
      .slice(0, pm.index)
      .trimEnd()
      .split(/\s+/)
      .map((w) => w.toLowerCase().replace(/[,;]+$/, ""));
    // Adverbs between the governor and the participle do not
    // change its role (review 6454393877): "a fully signed
    // release" is still an adjective on the release. Walk back
    // over -ly adverbs to the governing word. A coordinated
    // participle shares its predecessor's governor (review
    // 6454457154): in "a signed and notarized release" the "and"
    // chains back over the first participle to the same article.
    let gi = beforeWords.length - 1;
    // Follow the WHOLE chain (review 6454510777): adverbs and
    // coordinated participles ("a signed and notarized and
    // approved release") chain back to the one governor.
    // The adverb class the walk skips: -ly adverbs plus the
    // non--ly adverbs then/now/already/just/fully/still/yet
    // (review 6455475548: "an already signed release").
    const isAdverb = (w: string): boolean =>
      /(?:ly)$/.test(w) ||
      w === "then" || w === "now" || w === "already" || w === "just" ||
      w === "fully" || w === "still" || w === "yet";
    for (;;) {
      while (gi >= 0 && isAdverb(beforeWords[gi]!)) gi--;
      if (
        gi >= 0 &&
        (beforeWords[gi] === "and" || beforeWords[gi] === "or") &&
        gi - 1 >= 0 &&
        PARTICIPLE_WORDS.has(beforeWords[gi - 1]!)
      ) {
        gi -= 2;
        continue;
      }
      // A comma-coordinated participle is transparent too
      // (review 6454574854): "a signed, notarized and approved
      // release" — each participle takes the previous one's
      // governor.
      if (gi >= 0 && PARTICIPLE_WORDS.has(beforeWords[gi]!)) {
        gi--;
        continue;
      }
      break;
    }
    const prevWord = gi >= 0 ? beforeWords[gi]! : "";
    // Plural governors read like their singulars (review
    // 6455766013): "approvals granted by…", "releases signed
    // by…" — check the singular form against the exclusions too.
    const prevSingular = prevWord.replace(/s$/, "");
    if (
      [
        "the", "a", "an", "this", "that", "her", "his", "their", "its",
        "release", "form", "document", "agreement", "contract", "letter",
        "waiver", "permit", "certificate", "approval", "payment", "notice",
        "application", "request", "signature", "receipt", "invoice",
        "authorization", "confirmation", "endorsement", "submission",
        "filing",
      ].includes(prevSingular)
    ) {
      continue;
    }
    if (
      prevWord === "the" || prevWord === "a" || prevWord === "an" ||
      prevWord === "this" || prevWord === "that" ||
      prevWord === "her" || prevWord === "his" || prevWord === "their" ||
      prevWord === "its" ||
      // A postpositive participle after a document noun is an
      // adjective on the document (review 6455559668): "a release
      // signed by Elena" — the signing describes the release; the
      // clause's event is its (unrecorded) receipt.
      prevWord === "release" || prevWord === "form" ||
      prevWord === "document" || prevWord === "agreement" ||
      prevWord === "contract" || prevWord === "letter" ||
      prevWord === "waiver" || prevWord === "permit" ||
      prevWord === "certificate" ||
      // Event nouns likewise (review 6455653732): "approval
      // granted by the coordinator" — the participle modifies
      // the approval; the clause's event is its unrecorded
      // receipt, not the granting.
      prevWord === "approval" || prevWord === "payment" ||
      prevWord === "notice" || prevWord === "application" ||
      prevWord === "request" || prevWord === "signature" ||
      prevWord === "receipt" || prevWord === "invoice" ||
      prevWord === "authorization" || prevWord === "confirmation" ||
      prevWord === "endorsement" || prevWord === "submission" ||
      prevWord === "filing"
    ) {
      continue;
    }
    // A present-tense main verb governor followed by a content
    // word after the participle means the participle is
    // adjectival, not a completed event (SUZI#52): "the
    // coordinator gets signed forms" — "gets" is the clause's
    // present-tense main verb, and "signed" describes "forms".
    // First-person and plural present-tense forms ("receive",
    // "get", "collect") carry the same present-tense force as
    // their third-person counterparts; the governor's role is
    // determined by exclusion: it is a present-tense main verb
    // (making the participle adjectival) unless it is an
    // auxiliary or a subject pronoun (which can govern a
    // genuinely completed predicative participle: "she signed").
    if (
      /^(?:is|are|was|were|be|been|being|am|have|has|had|having|do|does|did|doing|will|shall|would|should|could|might|may|must|can|cannot)$/i.test(
        prevWord,
      ) === false &&
      /^(?:i|we|you|he|she|it|they)$/i.test(prevWord) === false
    ) {
      const after = clause.slice(pm.index! + pm[0].length);
      const nm = after.match(/^\s*(\w+)/);
      if (
        nm &&
        /^(?:by|to|for|with|from|in|on|at|as|of|or|and|but|the|a|an|that|this|her|his|their|its)$/i.test(
          nm[1]!,
        ) === false
      ) {
        continue;
      }
    }
    completed = true;
  }
  return completed;
}


// A trailing "when" clause is an unfulfilled prerequisite
// unless it narrates a completed past event (review 6456205174):
// enumerating its event verbs never converged ("when the
// coordinator notarizes the release"). The test mirrors the
// after-clause logic: negation/modal or a present-passive or a
// coordinated present-tense event is unfulfilled; a predicative
// past participle is the only completion evidence.
function trailingWhenIsUnfulfilled(trailing: string): boolean {
  // EVERY when-clause is evaluated independently (review
  // 6456456853): a completed first prerequisite must not mask an
  // unresolved second one ("when she signed the release and
  // when the coordinator notarizes the release").
  const starts: number[] = [];
  for (const m of trailing.matchAll(/\bwhen\b/gi)) {
    starts.push(m.index ?? 0);
  }
  if (starts.length === 0) return false;
  return starts.some((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1]! : trailing.length;
    return whenClauseIsUnfulfilled(trailing.slice(start, end));
  });
}

function whenClauseIsUnfulfilled(whenClause: string): boolean {
  const m = /\bwhen\b([^.;]*)/i.exec(whenClause);
  if (m === null) return false;
  const clause = m[1]!.replace(/[\u2018\u2019]/g, "'");
  if (/\b(?:not|never|will|shall|would|could|should|ought|may|might|must|cannot|can't|hasn't|hadn't|didn't|doesn't|isn't|aren't|wasn't|weren't|won't|wouldn't|couldn't|shouldn't)\b/i.test(clause)) {
    return true;
  }
  if (/\b(?:is|are)\s+(?:(?:[a-z]+ly|then|now|already|just|fully)\s+)*(?:countersigned|notarized|signed|approved|obtained|granted|executed|received|completed|recorded|filed|issued)\b/i.test(clause)) {
    return true;
  }
  // A non-finite construction — "being" + participle, "to be" +
  // participle, "getting"/"got"/"gotten" + participle — describes
  // an ongoing or atemporal state, not a completed event (SUZI#52
  // P1). The same check already guards upon clauses.
  if (/\b(?:being|to\s+be|get|gets|getting|got|gotten)\s+(?:(?:[a-z]+ly|then|now|already|just|fully|still|yet)\s+)*(?:countersigned|notarized|signed|approved|obtained|granted|executed|received|completed|recorded|filed|issued)\b/i.test(clause)) {
    return true;
  }
  // Coordinated events are evaluated independently (reviews
  // 6455907864, 6456973151): a completed first event does not
  // discharge a coordinated second one, whatever verb it uses —
  // the clause is fulfilled only when EVERY coordinated part
  // states a completed event.
  const parts = clause.split(/\b(?:and|but|or)\b/i);
  if (parts.length > 1) {
    return !parts.every(
      (part) => part.trim() === "" || clauseHasCompletedEvent(part),
    );
  }
  return !clauseHasCompletedEvent(clause);
}

function trailingAfterIsUnfulfilled(trailing: string): boolean {
  // EVERY after-clause is evaluated independently (review
  // 6454916865): a completed first prerequisite must not mask an
  // unresolved second one ("after she signed the release and
  // after the coordinator approves publication").
  const starts: number[] = [];
  for (const m of trailing.matchAll(/\bafter\b/gi)) {
    starts.push(m.index ?? 0);
  }
  if (starts.length === 0) return false;
  return starts.some((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1]! : trailing.length;
    return afterClauseIsUnfulfilled(trailing.slice(start, end));
  });
}

function afterClauseIsUnfulfilled(afterClause: string): boolean {
  const m = /\bafter\b([^.;]*)/i.exec(afterClause);
  if (m === null) return false;
  // Curly apostrophes normalize to straight ones (review
  // 6454209979): records use both, and the contraction list below
  // is written with straight quotes.
  const clause = m[1]!.replace(/[\u2018\u2019]/g, "'");
  // Negation and future/modal marking void completion (review
  // 6454067000): "after she has not signed" records a NON-event,
  // and "after she will have signed" a future one — a participle
  // token alone establishes nothing.
  if (/\b(?:not|never|will|shall|would|could|should|ought|may|might|must|cannot|can't|hasn't|hadn't|didn't|doesn't|isn't|aren't|wasn't|weren't|won't|wouldn't|couldn't|shouldn't)\b/i.test(clause)) {
    return true;
  }
  if (/\b(?:is|are)\s+(?:(?:[a-z]+ly|then|now|already|just|fully)\s+)*(?:countersigned|notarized|signed|approved|obtained|granted|executed|received|completed|recorded|filed|issued)\b/i.test(clause)) {
    return true;
  }
  // A non-finite construction — "being" + participle, "to be" +
  // participle, "getting"/"got"/"gotten" + participle — describes
  // an ongoing or atemporal state, not a completed event (SUZI#52
  // P1). The same check already guards upon clauses.
  if (/\b(?:being|to\s+be|get|gets|getting|got|gotten)\s+(?:(?:[a-z]+ly|then|now|already|just|fully|still|yet)\s+)*(?:countersigned|notarized|signed|approved|obtained|granted|executed|received|completed|recorded|filed|issued)\b/i.test(clause)) {
    return true;
  }
  // Coordinated events are evaluated independently (reviews
  // 6455907864, 6456973151): a completed first event does not
  // discharge a coordinated second one, whatever verb it uses —
  // the clause is fulfilled only when EVERY coordinated part
  // states a completed event.
  const parts = clause.split(/\b(?:and|but|or)\b/i);
  if (parts.length > 1) {
    return !parts.every(
      (part) => part.trim() === "" || clauseHasCompletedEvent(part),
    );
  }
  return !clauseHasCompletedEvent(clause);
}

// Leading "after"/"when" clauses (P1, review 6565758197): bare
// clause-initial "after"/"when" before the disposition are
// prerequisites just like their trailing counterparts. The check
// mirrors trailingAfterIsUnfulfilled/trailingWhenIsUnfulfilled: every
// instance in the leading text is evaluated independently, and a
// genuinely completed clause ("After she signed the release, …")
// passes through.
function leadingAfterIsUnfulfilled(leading: string): boolean {
  const starts: number[] = [];
  for (const m of leading.matchAll(/\bafter\b/gi)) {
    starts.push(m.index ?? 0);
  }
  if (starts.length === 0) return false;
  return starts.some((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1]! : leading.length;
    return afterClauseIsUnfulfilled(leading.slice(start, end));
  });
}

function leadingWhenIsUnfulfilled(leading: string): boolean {
  const starts: number[] = [];
  for (const m of leading.matchAll(/\bwhen\b/gi)) {
    starts.push(m.index ?? 0);
  }
  if (starts.length === 0) return false;
  return starts.some((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1]! : leading.length;
    return whenClauseIsUnfulfilled(leading.slice(start, end));
  });
}

// "Upon" prerequisite clauses (P1, review 6566770651): an entry is
// conditional when it is qualified by a trailing or leading "upon"
// clause, not only the previously enumerated "upon approval" and
// "upon receipt of" noun phrases. The clause is satisfied only when
// it records a completed event via the same completion test used for
// after/when prerequisites.
function uponPrerequisiteIsUnfulfilled(text: string): boolean {
  const starts: number[] = [];
  for (const m of text.matchAll(/\bupon\b/gi)) {
    starts.push(m.index ?? 0);
  }
  if (starts.length === 0) return false;
  return starts.some((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1]! : text.length;
    return uponClauseIsUnfulfilled(text.slice(start, end));
  });
}

function uponClauseIsUnfulfilled(uponClause: string): boolean {
  const m = /\bupon\b([^.;,]*)/i.exec(uponClause);
  if (m === null) return false;
  // Curly apostrophes normalize to straight ones (review
  // 6454209979): records use both, and the contraction list below
  // is written with straight quotes.
  const clause = m[1]!.replace(/[\u2018\u2019]/g, "'");
  // Negation and future/modal marking void completion: "upon the
  // release not being signed" and "upon the release will be signed"
  // are non-events; the same guard used for after/when (SUZI#52,
  // review 6567527806).
  if (/\b(?:not|never|will|shall|would|could|should|ought|may|might|must|cannot|can't|hasn't|hadn't|didn't|doesn't|isn't|aren't|wasn't|weren't|won't|wouldn't|couldn't|shouldn't)\b/i.test(clause)) {
    return true;
  }
  // A non-finite construction — "being" + participle, "to be" +
  // participle, "getting"/"got"/"gotten" + participle — describes
  // an ongoing or atemporal state, not a completed event (SUZI#52,
  // review 6567527806). "having" + participle (perfect) is the
  // finite completed form and is NOT rejected here.
  if (/\b(?:being|to\s+be|get|gets|getting|got|gotten)\s+(?:(?:[a-z]+ly|then|now|already|just|fully|still|yet)\s+)*(?:countersigned|notarized|signed|approved|obtained|granted|executed|received|completed|recorded|filed|issued)\b/i.test(clause)) {
    return true;
  }
  // A present-passive event ("is signed", "is countersigned") is a
  // state or ongoing requirement, not a recorded completed event
  // (SUZI#52 P1). The same check already guards after/when clauses.
  if (/\b(?:is|are)\s+(?:(?:[a-z]+ly|then|now|already|just|fully)\s+)*(?:countersigned|notarized|signed|approved|obtained|granted|executed|received|completed|recorded|filed|issued)\b/i.test(clause)) {
    return true;
  }
  // Coordinated "upon" clauses are evaluated independently: every
  // part must record a completed event.
  const parts = clause.split(/\b(?:and|but|or)\b/i);
  if (parts.length > 1) {
    return !parts.every(
      (part) => part.trim() === "" || clauseHasCompletedEvent(part),
    );
  }
  return !clauseHasCompletedEvent(clause);
}

function extractDashConsentEntries(text: string): ConsentEntry[] {
  const entries: ConsentEntry[] = [];
  const re = new RegExp(CONSENT_ENTRY_RE.source, "gis");
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    // A conditional dash entry records no disposition (review
    // 6452221060): "Elena Ruiz — photo — granted if she attended the
    // event" states a condition, matching the prose extractor's
    // segment-wide rule. Check the whole segment containing the
    // match for an "if" token, on either side of the disposition.
    const segStart =
      Math.max(
        text.lastIndexOf(".", match.index),
        text.lastIndexOf(";", match.index),
        text.lastIndexOf("\n", match.index),
      ) + 1;
    let segEnd = text.length;
    for (const delim of [".", ";", "\n"]) {
      const at = text.indexOf(delim, match.index + match[0].length);
      if (at >= 0 && at < segEnd) segEnd = at;
    }
    if (/\bif\b/i.test(text.slice(segStart, segEnd))) continue;
    // A LEADING unresolved qualification in the same segment voids
    // the dash entry too (review 6452670148): "Pending approval,
    // Elena Ruiz — photo — granted." is conditional permission, not
    // a recorded grant — the same full qualifier set as the prose
    // guard. The qualification sits inside the match's subject
    // capture (the entry regex starts at the segment start), so the
    // checked text is the pre-match segment text plus the captured
    // subject.
    const dashLeading = text.slice(segStart, match.index) + " " + (match[1] ?? "");
    if (
      /\b(pending|conditional|conditionally|contingent|provisional|tentative)\b/i.test(dashLeading) ||
      /\bsubject to\b/i.test(dashLeading) ||
      // Leading conditional constructions (review 6452867096):
      // "Only after approval is obtained, Elena Ruiz - photo -
      // granted." states a prerequisite, not a recorded grant.
      /\b(provided\s+(?!by\b)|only upon|only after|only when|only with\s+(?:\w+\s+){0,4}?(?:approval|consent|permission|release)\b|upon approval|upon receipt of|on condition (?:that|of)|(?:once\s+(?:approval|approved|consent|permission)|once\s+(?:\w+\s+){0,2}?(?:approv\w*|consent|permission|release)|as long as)|contingent (?:on|upon))\b/i.test(dashLeading) ||
      // A clause-initial subordinator (review 6453039050): the
      // segment OPENS with the prerequisite clause ("Once her
      // supervisor signs the form, Elena Ruiz - photo - granted.").
      /^\s*(once|as soon as|as long as|provided|unless)\b/i.test(dashLeading) ||
      // Bare clause-initial "after"/"when" (P1, review 6565758197):
      // same protection as the prose leading guard.
      leadingAfterIsUnfulfilled(dashLeading) ||
      leadingWhenIsUnfulfilled(dashLeading) ||
      // Ordinary "upon" prerequisite clauses (P1, review 6566770651):
      // "Upon her supervisor's signature, Elena Ruiz — photo — granted."
      uponPrerequisiteIsUnfulfilled(dashLeading)
    ) {
      continue;
    }
    // An unresolved qualification trailing the disposition voids the
    // entry the same way (review 6452277783): "granted pending
    // approval" is not an actual grant. The qualifier must follow the
    // disposition word within the segment; an unconditional record
    // ("granted, no restrictions") carries none of these.
    const trailing = text.slice(match.index + match[0].length, segEnd);
    if (
      /\b(pending|conditional|conditionally|contingent|provisional|tentative)\b/i.test(trailing) ||
      /\bsubject to\b/i.test(trailing) ||
      // Conditional constructions (reviews 6452730431, 6452803157):
      // "granted provided that approval is obtained", "granted only
      // upon approval|upon receipt of", "granted only after approval is obtained",
      // and "provided approval is obtained" (no "that") state a
      // condition, not a recorded grant. "provided by …" is a
      // provenance phrase, not a condition, and is excluded.
      /\b(provided\s+(?!by\b)|only upon|only after|only when|only with\s+(?:\w+\s+){0,4}?(?:approval|consent|permission|release)\b|upon approval|upon receipt of|on condition (?:that|of)|(?:once\b|as long as)|contingent (?:on|upon)|as soon as|unless)\b/i.test(trailing) ||
      trailingAfterIsUnfulfilled(trailing) ||
      trailingWhenIsUnfulfilled(trailing) ||
      // Ordinary "upon" prerequisite clauses (P1, review 6566770651):
      // "Elena Ruiz — photo — granted upon her supervisor's signature."
      uponPrerequisiteIsUnfulfilled(trailing)
    ) {
      continue;
    }
    const subject = match[1]!.trim();
    const mediaType = match[2]!.toLowerCase() as "photo" | "video";
    const disposition = match[3]!.toLowerCase() as "granted" | "denied";
    const dispositionStart = match.index + match[0].length - disposition.length;
    const dispositionEnd = match.index + match[0].length;
    entries.push({
      start: match.index,
      end: match.index + match[0].length,
      dispositionStart,
      dispositionEnd,
      subject,
      mediaType,
      disposition,
    });
  }
  return entries;
}

/**
 * Recognise explicit consent statements written as ordinary prose, e.g.
 * "Elena Ruiz explicitly granted consent for photos.",
 * "Elena Ruiz declined consent for videos.", or
 * "Elena Ruiz did not grant consent for photos." (a denial).
 * The input contract accepts free-text records and no dash-delimited form
 * is required, so the gate must not fail valid extraction on formatting
 * alone. The non-inference safeguard is unchanged: a prose segment only
 * yields an entry when it contains the word "consent" (or a conjugation
 * of it: "consented", "consents", "consenting"), an explicit disposition
 * phrase, and an explicit media type — a subject merely appearing in a
 * photo/subject list states none of those and still yields no entry.
 * Negated grant phrases ("did not grant", "never gave", …) and refusal
 * verbs ("declined", "refused", "denied", "withheld", "revoked") map to
 * `denied` and are matched BEFORE any positive phrase, so a denial can
 * never be read as a grant. The negated matcher covers the SAME verb
 * conjugation family the positive matcher accepts — in particular
 * "consented", "consents" and "consenting" — because a negated matcher
 * that only recognised the bare stem "consent" silently turned
 * "Elena Ruiz never consented to photos." and "Elena Ruiz has not
 * consented to photos." into grants (review 6450901978).
 *
 * Polarity is decided by a bounded negation window over the segment's
 * tokens, not by enumerating the words that may sit between a negation
 * and its verb: a fixed intervening-word list ("explicitly", "been")
 * silently turned "Elena Ruiz has not yet consented to photos." and
 * "Elena Ruiz never actually consented to photos." into grants, because
 * the positive matcher then found the bare verb (review 6451044711).
 * Instead, a negation cue ("never", "not", "no", "cannot", or an "n't"
 * contraction) appearing within PROSE_NEGATION_WINDOW_TOKENS tokens
 * BEFORE any consent-verb form in the segment makes that verb's polarity
 * negative, whatever adverbs intervene. A negation cue that appears
 * before a positive grant verb but outside the window binds to no verb,
 * so the segment's polarity is ambiguous and it fails closed: it yields
 * no entry at all rather than falling through to a positive match.
 */
const PROSE_REFUSAL_RE = /\b(?:declined|refused|denied|withheld|revoked|withdrew)\b/i;
const PROSE_GRANT_RE = /\b(?:granted|gave|provided|consented|consenting|consents|approved)\b/i;
const PROSE_MEDIA_RE = /\b(photos?|photographs?|pictures?|videos?|filming)\b/i;

const PROSE_NEGATION_WINDOW_TOKENS = 6;

const PROSE_CONSENT_VERB_FORMS = new Set([
  "grant", "grants", "granted", "granting",
  "give", "gives", "gave", "given", "giving",
  "provide", "provides", "provided", "providing",
  "consent", "consents", "consented", "consenting",
  "approve", "approves", "approved", "approving",
]);

const PROSE_REFUSAL_VERB_FORMS = new Set([
  "decline", "declines", "declined", "declining",
  "refuse", "refuses", "refused", "refusing",
  "deny", "denies", "denied", "denying",
  "withhold", "withholds", "withheld", "withholding",
  "revoke", "revokes", "revoked", "revoking",
  "withdraw", "withdraws", "withdrew", "withdrawing", "withdrawn",
]);

const PROSE_AUXILIARY_TOKENS = new Set([
  "has", "have", "had", "did", "does", "do", "is", "are", "was", "were",
  "will", "would", "can", "could", "shall", "should", "may", "might",
  "must", "been", "be",
]);

interface ProseToken {
  word: string;
  start: number;
  end: number;
}

function proseTokens(segment: string): ProseToken[] {
  const tokens: ProseToken[] = [];
  const re = /[A-Za-z]+(?:['’][A-Za-z]+)?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(segment)) !== null) {
    tokens.push({
      word: match[0].toLowerCase().replace(/’/g, "'"),
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

function isProseNegationCue(word: string): boolean {
  return (
    word === "never" ||
    word === "not" ||
    word === "no" ||
    word === "cannot" ||
    word.endsWith("n't")
  );
}

/**
 * The span of a negated consent verb in the segment — auxiliaries and the
 * negation cue through the verb ("has not yet consented", "never actually
 * consented", "did not grant") — or null when no consent-verb form has a
 * negation cue inside the bounded window before it.
 */
const PROSE_PROVISION_VERB_FORMS = new Set([
  "give", "gives", "gave", "given", "giving",
  "provide", "provides", "provided", "providing",
]);

// Document objects: what paperwork is made of. A provision verb whose
// object is one of these — "has not provided a consent form", "has not
// given a copy of her consent" (review 6451450144) — records MISSING
// PAPERWORK, not a withheld disposition: the sentence never states the
// subject refused anything.
const PROSE_DOCUMENT_OBJECT_TOKENS = new Set([
  "form", "forms", "copy", "copies", "record", "records", "document",
  "documents", "paperwork", "documentation", "release", "waiver",
  "signature", "signatures",
]);

// Whether the provision verb at token index `verbIdx` takes CONSENT
// ITSELF as its object — the only reading under which provision is a
// disposition. The object is read off the tokens after the verb,
// skipping determiners and possessives ("a", "the", "her", …): the
// first content token must be "consent", and it must not be the head
// of a document compound ("a consent form") or itself the modifier of
// a document noun phrase ("a copy of her consent"). Everything else —
// a document object (reviews 6451450144, 6451491663) or a different
// object entirely, such as the media ("provided photos for a consent
// review", "gave photos to the consent team", review 6451525174) —
// is a paperwork or media fact, not a disposition, in either polarity.
// Absence of a paperwork noun is NOT proof of a grant; consent must be
// the actual object.
const PROSE_OBJECT_SKIP_TOKENS = new Set([
  "a", "an", "the", "her", "his", "their", "its", "my", "our", "your",
]);

const PROSE_PASSIVE_BRIDGE_TOKENS = new Set([
  "for", "photo", "photos", "photograph", "photographs", "picture",
  "pictures", "video", "videos", "filming",
]);

// Auxiliaries that establish a RECORDED passive disposition — past or
// present state ("was granted", "is granted", "has been granted").
// Future, conditional, and possibility modals (will, may, might, would,
// could, can, shall, should, must) promise or hypothesize consent; they
// do not record it, and the passive construction fails closed for them
// (review 6451731409).
const PROSE_PASSIVE_AUXILIARY_TOKENS = new Set([
  "was", "were", "is", "are", "been", "has", "have", "had",
]);

function provisionObjectIsConsent(
  tokens: ProseToken[],
  verbIdx: number,
): boolean {
  // Passive construction (review 6451611444): "Consent for photos was
  // granted by Elena Ruiz." — consent is the subject BEFORE the verb,
  // bridged only by auxiliaries, "for", and media words. Recognize it
  // without letting an unrelated object pass: any other content token
  // between the consent subject and the verb breaks the construction.
  for (let c = verbIdx - 1; c >= 0; c--) {
    if (tokens[c]!.word !== "consent") continue;
    let hasAuxiliary = false;
    let bridged = true;
    for (let m = c + 1; m < verbIdx; m++) {
      const w = tokens[m]!.word;
      if (PROSE_PASSIVE_AUXILIARY_TOKENS.has(w)) {
        hasAuxiliary = true;
      } else if (isProseNegationCue(w)) {
        // Polarity is the caller's decision (the negated span matcher
        // runs before the positive matchers): a cue in the bridge
        // ("was not granted") does not change WHAT the object is.
        continue;
      } else if (PROSE_AUXILIARY_TOKENS.has(w)) {
        // A modal or future auxiliary in the bridge ("will be
        // granted", "may be granted") breaks the recorded-state
        // construction outright.
        bridged = false;
        break;
      } else if (!PROSE_PASSIVE_BRIDGE_TOKENS.has(w)) {
        bridged = false;
        break;
      }
    }
    if (bridged && hasAuxiliary) return true;
    break;
  }
  let m = verbIdx + 1;
  while (m < tokens.length && PROSE_OBJECT_SKIP_TOKENS.has(tokens[m]!.word)) m++;
  if (m >= tokens.length) return false;
  if (tokens[m]!.word !== "consent") return false;
  return !(
    tokens[m + 1] !== undefined &&
    PROSE_DOCUMENT_OBJECT_TOKENS.has(tokens[m + 1]!.word)
  );
}

// EVERY transitive disposition verb — grant side (granted, gave,
// provided, approved) and refusal side (declined, refused, denied,
// withheld, revoked, withdrew) — binds only when consent itself is its
// object (review 6451574399). "Approved photos for a consent review"
// and "granted access to photos for a consent review" state no consent
// disposition: approving review material or granting access is not
// consenting. The consent conjugations (consented / consents /
// consenting) are the disposition verb itself and need no object.
const PROSE_TRANSITIVE_GRANT_WORDS = new Set([
  "granted", "gave", "provided", "approved",
]);
const PROSE_TRANSITIVE_REFUSAL_WORDS = new Set([
  "declined", "refused", "denied", "withheld", "revoked", "withdrew",
]);

// Hypothetical, conditional, and future modals governing a disposition
// verb void the disposition (review 6451817728): "may have granted
// consent" and "would have consented" record no actual grant, exactly
// as the modal passives failed the recorded-state test in review
// 6451731409. The guard applies to the positive matchers (grant and
// refusal regexes); the negated span matcher has its own polarity
// logic, where "cannot consent" is a recorded inability.
const PROSE_MODAL_TOKENS = new Set([
  "may", "might", "would", "could", "will", "shall", "should", "must",
]);

function modalGovernsVerb(segment: string, verbIndex: number): boolean {
  return proseTokens(segment).some(
    (token) => token.start < verbIndex && PROSE_MODAL_TOKENS.has(token.word),
  );
}

// Non-recorded modals — the set that voids even a NEGATED disposition
// (reviews 6451920007, 6451990510): "may not have granted consent"
// states uncertainty, "should not have granted" an obligation
// assessment, "must not have granted" an inference — none records a
// denial. Flat future negation ("will not grant") is a stated refusal
// stance and is not in this set; "cannot" is a single
// recorded-inability token, never a modal + cue pair.
const PROSE_HYPOTHETICAL_MODAL_TOKENS = new Set([
  "may", "might", "would", "could", "should", "must",
]);

function hypotheticalModalInSpan(
  segment: string,
  spanEnd: number,
): boolean {
  return proseTokens(segment).some(
    (token) =>
      token.start < spanEnd && PROSE_HYPOTHETICAL_MODAL_TOKENS.has(token.word),
  );
}

// A conditional clause records no disposition (review 6452063498):
// "If Elena Ruiz consented to photos, the team can publish them"
// states a condition, not that she consented. An "if" token anywhere
// before the disposition verb — leading or trailing clause — voids
// the match in both polarities.
function conditionalGoverns(segment: string, verbIndex: number): boolean {
  return proseTokens(segment).some(
    (token) => token.start < verbIndex && token.word === "if",
  );
}

function dispositionObjectIsConsent(
  segment: string,
  match: RegExpExecArray,
  transitiveWords: Set<string>,
): boolean {
  const word = match[0].toLowerCase();
  if (!transitiveWords.has(word)) return true;
  const tokens = proseTokens(segment);
  const verbIdx = tokens.findIndex((t) => t.start === match.index);
  if (verbIdx < 0) return false;
  return provisionObjectIsConsent(tokens, verbIdx);
}

// The transitive forms inside PROSE_CONSENT_VERB_FORMS: every grant /
// give / provide / approve conjugation. The consent conjugations are
// excluded — they are the disposition verb itself.
const PROSE_TRANSITIVE_NEGATED_FORMS = new Set([
  "grant", "grants", "granted", "granting",
  "give", "gives", "gave", "given", "giving",
  "provide", "provides", "provided", "providing",
  "approve", "approves", "approved", "approving",
]);

function negatedConsentVerbSpan(segment: string): { start: number; end: number } | null {
  const tokens = proseTokens(segment);
  for (let i = 0; i < tokens.length; i++) {
    if (!PROSE_CONSENT_VERB_FORMS.has(tokens[i]!.word)) continue;
    // EVERY transitive form — grant, give, provide, approve families —
    // binds only when consent itself is its object (review 6451611444):
    // not a document ("a consent form", "a copy of her consent"), not
    // the media ("provided photos for a consent review"), and not an
    // unrelated object ("has not approved photos", "has not granted
    // access"). The consent conjugations are the verb itself.
    if (
      PROSE_TRANSITIVE_NEGATED_FORMS.has(tokens[i]!.word) &&
      !provisionObjectIsConsent(tokens, i)
    ) {
      continue;
    }
    // The bare stem "consent" is a disposition verb only in its verbal
    // use: the infinitive complement "consent to …" with the stem
    // directly governed by a negation cue or an auxiliary/modal — "did
    // not consent to photos", "cannot consent to photos". In "has not
    // recorded consent to photos" (review 6451413105) and "has not
    // recorded consent for photos" (review 6451358515) the stem is the
    // NOUN — the object of the recordkeeping verb "recorded", which
    // directly precedes it — and binding the cue to the noun certified
    // ABSENCE of a record as a denial. The conjugated forms (consented /
    // consents / consenting) are unambiguous verbs and are unaffected,
    // as are grant verbs ("has not given consent" binds at "given").
    if (tokens[i]!.word === "consent") {
      const prev = tokens[i - 1]?.word;
      const verbal =
        tokens[i + 1]?.word === "to" &&
        prev !== undefined &&
        (isProseNegationCue(prev) || PROSE_AUXILIARY_TOKENS.has(prev) || prev === "to");
      if (!verbal) continue;
    }
    for (let j = Math.max(0, i - PROSE_NEGATION_WINDOW_TOKENS); j < i; j++) {
      if (!isProseNegationCue(tokens[j]!.word)) continue;
      let start = tokens[j]!.start;
      let k = j - 1;
      while (k >= 0 && PROSE_AUXILIARY_TOKENS.has(tokens[k]!.word)) {
        start = tokens[k]!.start;
        k--;
      }
      return { start, end: tokens[i]!.end };
    }
  }
  return null;
}

/**
 * True when a refusal verb in the segment has a negation cue inside the
 * bounded window before it — a NEGATED REFUSAL ("has not denied consent",
 * "did not refuse consent", review 6451313258). A negated refusal records
 * neither a denial nor a grant: the subject did not refuse, and nothing
 * states they consented. Without this check, the bounded-window matcher
 * bound the cue to the following noun "consent" and certified the segment
 * as a denial. Callers fail closed (no entry) for such segments.
 */
function negatedRefusalPresent(segment: string): boolean {
  const tokens = proseTokens(segment);
  for (let i = 0; i < tokens.length; i++) {
    if (!PROSE_REFUSAL_VERB_FORMS.has(tokens[i]!.word)) continue;
    for (let j = Math.max(0, i - PROSE_NEGATION_WINDOW_TOKENS); j < i; j++) {
      if (isProseNegationCue(tokens[j]!.word)) return true;
    }
  }
  return false;
}

/**
 * True when a negation cue appears before the segment's positive grant
 * verb but outside the bounded window, so it binds to no verb and the
 * segment's polarity cannot be determined. Callers fail closed (no entry)
 * rather than let the positive matcher read the verb as a grant.
 */
function hasUnboundNegationCue(segment: string): boolean {
  const grant = PROSE_GRANT_RE.exec(segment);
  if (grant === null) return false;
  return proseTokens(segment).some(
    (token) => token.end <= grant.index && isProseNegationCue(token.word),
  );
}

const PROSE_SUBJECT_FILLER = new Set([
  "explicitly", "formally", "personally", "photo", "photos", "photograph",
  "photographs", "picture", "pictures", "video", "videos", "was", "were",
  "has", "have", "had", "been", "being", "is", "are", "the", "a", "an",
  "her", "his", "their", "its", "to", "for", "of",
]);

function proseSubjectFromPrefix(prefix: string): string | null {
  let rest = prefix;
  // Drop any leading label clause ("Consent records: …") and keep only the
  // final comma-separated clause, which is where the subject sits.
  if (rest.includes(":")) rest = rest.slice(rest.lastIndexOf(":") + 1);
  if (rest.includes(",")) rest = rest.slice(rest.lastIndexOf(",") + 1);
  // "Elena Ruiz's consent was granted": the subject precedes "consent".
  const consentAt = rest.toLowerCase().search(/\bconsent(?:ed|s|ing)?\b/);
  if (consentAt >= 0) rest = rest.slice(0, consentAt);
  let subject = rest.trim().replace(/[’']s$/i, "").trim();
  const words = subject.split(/\s+/).filter((w) => w.length > 0);
  while (words.length > 0 && PROSE_SUBJECT_FILLER.has(words[words.length - 1]!.toLowerCase())) {
    words.pop();
  }
  while (words.length > 0 && ["and", "but", "the", "a", "an"].includes(words[0]!.toLowerCase())) {
    words.shift();
  }
  subject = words.join(" ");
  if (subject.length === 0 || subject.length > 80 || words.length > 8) return null;
  // A dash in the candidate means this is the dash-delimited form, which
  // the dash extractor already owns; prose parsing must not invent a
  // second, garbled subject for it.
  if (/[—\-–]/.test(subject) || !/[A-Za-z]/.test(subject)) return null;
  return subject;
}

function extractProseConsentEntries(text: string): ConsentEntry[] {
  const entries: ConsentEntry[] = [];
  const segmentRe = /[^.;\n]+/g;
  let seg: RegExpExecArray | null;
  while ((seg = segmentRe.exec(text)) !== null) {
    const segment = seg[0];
    if (!/\bconsent(?:ed|s|ing)?\b/i.test(segment)) continue;
    // A conditional segment records no disposition at all (reviews
    // 6452063498, 6452155132): the condition may precede the verb
    // ("If Elena consented, ...") or follow it ("Elena granted
    // consent for photos if she attended the event") — either way the
    // sentence states a condition on consent, not recorded consent.
    if (proseTokens(segment).some((token) => token.word === "if")) continue;

    // Disposition: negations and refusals first, so "did not grant
    // consent" is a denial and never a grant. Negation is the bounded
    // token window above, so intervening adverbs ("yet", "actually",
    // "explicitly", "just", "ever") cannot flip a denial into a grant.
    let disposition: "granted" | "denied" | null = null;
    let disp: { index: number; length: number } | null = null;
    // A negated refusal ("has not denied consent", "did not refuse
    // consent") is neither a denial nor a grant — fail closed with no
    // entry before any matcher can bind its negation cue to the noun
    // "consent" and certify a denial that was never stated.
    if (negatedRefusalPresent(segment)) continue;
    const rawNegated = negatedConsentVerbSpan(segment);
    // A hypothetical modal governing the negated clause voids the
    // denial too (review 6451920007): "may not have granted consent"
    // is uncertainty. A conditional clause voids it the same way
    // (review 6452063498). Voiding falls through to the positive
    // matchers, where the now-unbound negation cue fails the segment
    // closed.
    const negated =
      rawNegated !== null &&
      (hypotheticalModalInSpan(segment, rawNegated.end) ||
        conditionalGoverns(segment, rawNegated.end))
        ? null
        : rawNegated;
    if (negated !== null) {
      disposition = "denied";
      disp = { index: negated.start, length: negated.end - negated.start };
    } else {
      const rawRefusal = PROSE_REFUSAL_RE.exec(segment);
      const rawGrant = PROSE_GRANT_RE.exec(segment);
      // A disposition verb binds only with\s+(?:\w+\s+){0,4}?(?:approval|consent|permission|release)\b consent as its object
      // (reviews 6451491663, 6451525174, 6451574399): paperwork
      // provision, media provision, review approval, and access grants
      // are not consent dispositions in either polarity.
      const refusal =
        rawRefusal !== null &&
        (!dispositionObjectIsConsent(segment, rawRefusal, PROSE_TRANSITIVE_REFUSAL_WORDS) ||
          modalGovernsVerb(segment, rawRefusal.index) ||
          conditionalGoverns(segment, rawRefusal.index))
          ? null
          : rawRefusal;
      const grant =
        rawGrant !== null &&
        (!dispositionObjectIsConsent(segment, rawGrant, PROSE_TRANSITIVE_GRANT_WORDS) ||
          modalGovernsVerb(segment, rawGrant.index) ||
          conditionalGoverns(segment, rawGrant.index))
          ? null
          : rawGrant;
      if (refusal !== null) {
        disposition = "denied";
        disp = { index: refusal.index, length: refusal[0].length };
      } else if (grant !== null && hasUnboundNegationCue(segment)) {
        // A negation cue is present but binds to no verb: polarity is
        // ambiguous, so fail closed with no entry instead of a grant.
        continue;
      } else if (grant !== null) {
        disposition = "granted";
        disp = { index: grant.index, length: grant[0].length };
      }
    }
    if (disposition === null || disp === null) continue;

    // An unresolved qualification trailing the disposition voids the
    // prose entry too (review 6452336997): "granted consent for
    // photos pending approval" and "subject to approval" are not
    // recorded consent — the same rule the dash extractor applies.
    const proseTrailing = segment.slice(disp.index + disp.length);
    if (
      /\b(pending|conditional|conditionally|contingent|provisional|tentative)\b/i.test(proseTrailing) ||
      /\bsubject to\b/i.test(proseTrailing) ||
      // Conditional constructions (reviews 6452730431, 6452803157):
      // "granted consent … provided that approval is obtained",
      // "granted only upon approval|upon receipt of", "granted only after approval
      // is obtained", and "provided approval is obtained" (no
      // "that") state conditions, not recorded grants; "provided
      // by …" provenance is excluded.
      /\b(provided\s+(?!by\b)|only upon|only after|only when|only with\s+(?:\w+\s+){0,4}?(?:approval|consent|permission|release)\b|upon approval|upon receipt of|on condition (?:that|of)|(?:once\b|as long as)|contingent (?:on|upon)|as soon as|unless)\b/i.test(proseTrailing) ||
      trailingAfterIsUnfulfilled(proseTrailing) ||
      trailingWhenIsUnfulfilled(proseTrailing) ||
      // Ordinary "upon" prerequisite clauses (P1, review 6566770651):
      // "Elena Ruiz granted consent for photos upon her supervisor's signature."
      uponPrerequisiteIsUnfulfilled(proseTrailing)
    ) {
      continue;
    }
    // A LEADING unresolved qualification governs the disposition
    // just as much (reviews 6452572412, 6452633410): "Pending
    // approval, Elena Ruiz granted consent for photos", "Subject to
    // approval, …", "Conditional on approval, …", and "Tentative
    // consent: Elena Ruiz granted consent …" all record no grant.
    // The leading check uses the SAME qualifier set as the trailing
    // guard above it — the two sides are equivalent.
    const proseLeading = segment.slice(0, disp.index);
    if (
      /\b(pending|conditional|conditionally|contingent|provisional|tentative)\b/i.test(proseLeading) ||
      /\bsubject to\b/i.test(proseLeading) ||
      // Leading conditional constructions (review 6452867096):
      // "Only after approval is obtained, Elena Ruiz granted
      // consent for photos." states a prerequisite, not a grant.
      /\b(provided\s+(?!by\b)|only upon|only after|only when|only with\s+(?:\w+\s+){0,4}?(?:approval|consent|permission|release)\b|upon approval|upon receipt of|on condition (?:that|of)|(?:once\s+(?:approval|approved|consent|permission)|once\s+(?:\w+\s+){0,2}?(?:approv\w*|consent|permission|release)|as long as)|contingent (?:on|upon))\b/i.test(proseLeading) ||
      // A clause-initial subordinator (review 6453039050): the
      // segment OPENS with the prerequisite clause ("Once the event
      // coordinator approves the release, consent for photos was
      // granted by Elena Ruiz.").
      /^\s*(once|as soon as|as long as|provided|unless)\b/i.test(proseLeading) ||
      // Bare clause-initial "after"/"when" (P1, review 6565758197):
      // "After the coordinator approves the release, Elena Ruiz
      // granted consent." and "When the coordinator notarizes the
      // release, Elena Ruiz granted consent." state unresolved
      // prerequisites, matching the trailing-side evaluation. The
      // same clause-completion test applies: a genuinely completed
      // leading prerequisite ("After she signed the release, …")
      // passes through.
      leadingAfterIsUnfulfilled(proseLeading) ||
      leadingWhenIsUnfulfilled(proseLeading) ||
      // Ordinary "upon" prerequisite clauses (P1, review 6566770651):
      // "Upon her supervisor's signature, Elena Ruiz granted consent for photos."
      uponPrerequisiteIsUnfulfilled(proseLeading)
    ) {
      continue;
    }

    const media = PROSE_MEDIA_RE.exec(segment);
    if (media === null) continue;
    const mediaType: "photo" | "video" = /^(?:photo|picture)/i.test(media[1]!)
      ? "photo"
      : "video";

    // Subject: passive "… was granted by <subject>" takes the name after
    // "by"; the active form takes the clause before the disposition.
    let subject: string | null = null;
    const by = /\bby\s+([A-Z][A-Za-z’'.-]*(?:\s+(?:[A-Z][A-Za-z’'.-]*|de|van|von)){0,3})/.exec(
      segment,
    );
    if (by !== null && by.index > disp.index) {
      subject = by[1]!.trim().replace(/[’']s$/i, "");
    } else {
      subject = proseSubjectFromPrefix(segment.slice(0, disp.index));
    }
    if (subject === null) continue;

    const leading = segment.length - segment.trimStart().length;
    entries.push({
      start: seg.index + leading,
      end: seg.index + segment.trimEnd().length,
      dispositionStart: seg.index + disp.index,
      dispositionEnd: seg.index + disp.index + disp.length,
      subject,
      mediaType,
      disposition,
    });
  }
  return entries;
}

function quoteSpanContainsDisposition(
  resolution: { span: { start: number; end: number } },
  entry: ConsentEntry,
): boolean {
  return (
    resolution.span.start <= entry.dispositionStart &&
    resolution.span.end >= entry.dispositionEnd
  );
}

function consentStatusHasEntrySupport(
  statusClaim: ModelClaim,
  allClaims: ModelClaim[],
  blocks: BlockIndex,
): boolean {
  return statusClaim.evidence.some((ref) => {
    const text = blocks.get(ref.evidence_id)?.get(ref.block_id);
    if (text === undefined) return false;
    const resolution = resolveQuote(text, ref.quote);
    if (resolution.kind !== "resolved") return false;
    for (const entry of extractConsentEntries(text)) {
      if (entry.disposition !== statusClaim.value) continue;
      if (!quoteSpanContainsDisposition(resolution, entry)) continue;
      if (!consentSubjectAndMediaMatchEntry(statusClaim, allClaims, entry, ref.evidence_id, ref.block_id, blocks)) {
        continue;
      }
      return true;
    }
    return false;
  });
}

function consentSubjectAndMediaMatchEntry(
  statusClaim: ModelClaim,
  allClaims: ModelClaim[],
  entry: ConsentEntry,
  entryEvidenceId: string,
  entryBlockId: string,
  blocks: BlockIndex,
): boolean {
  // Per-entry association (reviews 6453548514, 6453607542,
  // 6453677055): the output carries one claim set PER consent
  // entry, grouped by shared evidence. A subject/media claim
  // ASSOCIATES with an entry when one of its quotes (resolved in
  // its own block) overlaps that entry, or when it shares an exact
  // evidence quote with a status claim. Rules:
  //  - a claim associated with THIS entry must match it;
  //  - a claim associated with another entry is fine only when
  //    that entry supports some status claim in the output (a
  //    complete sibling record set);
  //  - a claim associated with nothing — no overlapped entry and
  //    no shared status quote — is orphaned and rejects the set:
  //    it cannot ride on an unrelated entry in another block.
  const entriesByBlock = new Map<string, ConsentEntry[]>();
  const entriesFor = (evidenceId: string, blockId: string): ConsentEntry[] => {
    const key = evidenceId + " " + blockId;
    let list = entriesByBlock.get(key);
    if (list === undefined) {
      const text = blocks.get(evidenceId)?.get(blockId);
      list = text === undefined ? [] : extractConsentEntries(text);
      entriesByBlock.set(key, list);
    }
    return list;
  };
  const supportedEntryKeys = new Set<string>();
  const statusQuoteKeys = new Set<string>();
  for (const other of allClaims) {
    if (other.field !== "consent_status") continue;
    for (const ref of other.evidence) {
      statusQuoteKeys.add(ref.evidence_id + " " + ref.block_id + " " + ref.quote);
      if (other.value !== "granted" && other.value !== "denied") continue;
      const text = blocks.get(ref.evidence_id)?.get(ref.block_id);
      if (text === undefined) continue;
      const resolution = resolveQuote(text, ref.quote);
      if (resolution.kind !== "resolved") continue;
      for (const candidate of entriesFor(ref.evidence_id, ref.block_id)) {
        if (candidate.disposition !== other.value) continue;
        if (!quoteSpanContainsDisposition(resolution, candidate)) continue;
        supportedEntryKeys.add(
          ref.evidence_id + " " + ref.block_id + " " + candidate.start + ":" + candidate.end,
        );
      }
    }
  }
  const thisKey = entryEvidenceId + " " + entryBlockId + " " + entry.start + ":" + entry.end;
  for (const claim of allClaims) {
    if (claim.field !== "consent_subject_name" && claim.field !== "consent_media_type") continue;
    let associatedHere = false;
    let associatedElsewhere = false;
    for (const ref of claim.evidence) {
      if (statusQuoteKeys.has(ref.evidence_id + " " + ref.block_id + " " + ref.quote)) {
        // Sharing the status claim's exact quote associates the
        // claim with the status claim's own record set; which entry
        // that is gets decided by the overlap test below and, for
        // not_recorded sets, by the shared quote itself.
        associatedElsewhere = true;
      }
      const text = blocks.get(ref.evidence_id)?.get(ref.block_id);
      if (text === undefined) continue;
      const resolution = resolveQuote(text, ref.quote);
      if (resolution.kind !== "resolved") continue;
      for (const candidate of entriesFor(ref.evidence_id, ref.block_id)) {
        if (resolution.span.start >= candidate.end || resolution.span.end <= candidate.start) {
          continue;
        }
        const key = ref.evidence_id + " " + ref.block_id + " " + candidate.start + ":" + candidate.end;
        if (key === thisKey) associatedHere = true;
        else if (supportedEntryKeys.has(key)) associatedElsewhere = true;
      }
    }
    if (associatedHere) {
      if (claim.field === "consent_subject_name") {
        if (claim.value.trim().toLowerCase() !== entry.subject.toLowerCase()) return false;
      } else {
        if (claim.value.trim().toLowerCase() !== entry.mediaType) return false;
      }
    } else if (!associatedElsewhere) {
      return false;
    }
  }
  return true;
}
