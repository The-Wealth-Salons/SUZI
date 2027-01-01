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
  OrderExtractionInput,
  OrderExtractionOutput,
  OrderExtractionResult,
  OrderExtractionResultData,
  OrderField,
  ResultClaim,
  ResultReviewFlag,
  SpannedEvidenceReference,
} from "./types.js";

// Whether a token sequence explicitly negates the EXISTENCE of
// the claimed field's monetary concept (review 6454593946):
// "Subtotal is not yet provided, amount due: $60.00" — the amount
// is stated, but the subtotal is stated to be ABSENT, so a
// subtotal claim against that amount must fail even though no
// other label governs it. Existence negation = the field's label
// followed (after intervening modifiers) by a negator and a
// provision word — the same test the backward scan applies.
function statementNegatesField(tokens: string[], field: string): boolean {
  for (let i = 0; i < tokens.length; i++) {
    // A compound's head token is not an independent label (review
    // 6455693022): the "total" of "Sub total" must not negate
    // total_amount on its own — the compound was evaluated as a
    // unit at its first token.
    if (
      tokens[i] === "total" &&
      (tokens[i - 1] === "sub" || tokens[i - 1] === "line")
    ) {
      continue;
    }
    let labelAt = -1;
    if (MONETARY_LABEL_WORDS[tokens[i]!] === field) labelAt = i;
    if (
      tokens[i] === "sub" && tokens[i + 1] === "total" && field === "subtotal"
    ) {
      // The compound label spans two tokens (review 6455502292):
      // the negation scan starts after "total", not after "sub".
      labelAt = i + 1;
    }
    if (labelAt < 0) continue;
    if (labelExistenceNegated(tokens, labelAt)) return true;
  }
  return false;
}

// Postfix monetary labels (review 6453877854): "$60.00 (subtotal)"
// and "Amount: $60.00 subtotal" state their concept AFTER the
// amount. The forward scan mirrors the backward one's discipline:
// currency annotations are skipped, the first real label word
// governs, anything else ends the scan unlabeled.
function monetaryLabelAfterNumeric(
  tokens: string[],
  index: number,
): string | undefined {
  let inCurrencyAnnotation = false;
  // No fixed token bound (review 6454307668): a started annotation
  // resolves through its actual extent — the scan runs to the end
  // of the token sequence, stopping only at another amount (whose
  // own label must not be borrowed) or at the governing label.
  for (let i = index + 1; i < tokens.length; i++) {
    const token = tokens[i]!;
    // Compound concepts first (review 6454008640): the forward
    // scan meets the compound's FIRST word ("line", "unit", "sub")
    // before its head — resolve the pair before any skip rule can
    // swallow it ("sub" is three letters and reads as a currency
    // annotation on its own).
    if (token === "line" && tokens[i + 1] === "total") return "line_total";
    if (token === "item" && tokens[i + 1] === "total") return "line_total";
    if (token === "unit" && tokens[i + 1] === "price") return "unit_price";
    if (token === "sub" && tokens[i + 1] === "total") return "subtotal";
    // Spelled-out currency annotations resolve completely before
    // binding (review 6454088970): "(US dollars subtotal)" and
    // "(New Taiwan dollars subtotal)" — the qualifier words before
    // the currency word and the currency word itself are all
    // annotation; the label after them governs.
    if (MONETARY_CURRENCY_WORDS.has(token)) {
      inCurrencyAnnotation = true;
      continue;
    }
    // Another amount ends the scan: its label is not this
    // amount's (mirrors the backward scan's numeric stop).
    if (NUMERIC_TOKEN_RE.test(token)) return undefined;
    // Whole qualifier sequences (reviews 6454162978, 6454229717):
    // "United States dollars", "South African rand", "United
    // States of America dollars" — a qualifier is part of the
    // annotation when a currency word follows it before any label
    // word does, however long the qualifier runs; the lookahead
    // spans the rest of the sequence, so qualifier length cannot
    // silently unlabel the amount.
    {
      const ahead = tokens.slice(i);
      const currencyAhead = ahead.findIndex((t) => MONETARY_CURRENCY_WORDS.has(t));
      const labelAhead = ahead.findIndex((t) => MONETARY_LABEL_WORDS[t] !== undefined);
      if (currencyAhead >= 0 && (labelAhead < 0 || currencyAhead < labelAhead)) {
        inCurrencyAnnotation = true;
        continue;
      }
    }
    if (inCurrencyAnnotation && MONETARY_LABEL_WORDS[token] === undefined) {
      continue;
    }
    inCurrencyAnnotation = false;
    if (/^[a-z]{3}$/.test(token) && MONETARY_LABEL_WORDS[token] === undefined) {
      continue;
    }
    const label = MONETARY_LABEL_WORDS[token];
    if (label !== undefined) return label;
    // Ordinary qualifiers inside parenthetical annotations
    // (review PRRT_kwDOVcqe487HcAJX): "$60.00 (estimated
    // subtotal)" — "estimated" is neither a label, currency, nor
    // numeric; skip it so the scan reaches "subtotal".
    if (/^[a-z]+$/.test(token)) continue;
    return undefined;
  }
  return undefined;
}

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

export interface OrderExtractionService {
  execute(input: unknown): Promise<OrderExtractionResult>;
}

export interface CreateOrderExtractionServiceOptions {
  adapter: ExtractionAdapter;
}

class TaskFailure extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

const fail = (code: FailureCode): OrderExtractionResult => ({
  status: "failed",
  error: { code },
});

export function createOrderExtractionService(
  options: CreateOrderExtractionServiceOptions,
): OrderExtractionService {
  const { adapter } = options;
  // Fails fast (throws) at construction if the pinned prompt was altered.
  const pkg = loadPromptPackage();
  return {
    async execute(input: unknown): Promise<OrderExtractionResult> {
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
): Promise<OrderExtractionResult> {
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
  const data: OrderExtractionResultData = {
    contract_version: "1.0",
    task: "order.extract.v1",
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
function governanceRolesDistinct(input: OrderExtractionInput): boolean {
  const g = input.governance;
  const collapsed =
    g.subject_refs.length === 1 &&
    g.subject_refs[0] === g.provider_ref &&
    g.viewer_refs.length === 1 &&
    g.viewer_refs[0] === g.provider_ref;
  return !collapsed;
}

function snapshotValidatedInput(input: OrderExtractionInput): OrderExtractionInput {
  // The validated input is plain JSON data (it just passed the JSON-schema
  // check), so a JSON round-trip is a complete, owned deep copy.
  return JSON.parse(JSON.stringify(input)) as OrderExtractionInput;
}

function inputCrossChecksPass(input: OrderExtractionInput): boolean {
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
 * characters to one space. Combining marks (\p{M}, e.g. Devanagari
 * vowel signs) are kept, so labels differing only in such marks do
 * not collapse to the same normalized form. Punctuation and whitespace
 * differences between the caller's label and the evidence do not
 * defeat the match.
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
 * Thai, Lao). In these scripts a name in ordinary prose sits
 * directly against its neighbours, so a script change — not a space —
 * is the word boundary.
 */
const UNSPACED_SCRIPT_CHAR =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}]/u;

/**
 * One edge of a candidate match is a real boundary unless the match
 * plainly continues a longer word: both the label's edge character and
 * the neighbouring evidence character are letters/digits of a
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
 * target from any other order sheet the evidence describes.
 */
function targetLabelMatchesEvidence(input: OrderExtractionInput): boolean {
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

function evidenceFreeOfInstructionLikeText(input: OrderExtractionInput): boolean {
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

function indexBlocks(input: OrderExtractionInput): BlockIndex {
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
  requested: OrderField[],
  output: OrderExtractionOutput,
): void {
  const requestedSet = new Set<OrderField>(requested);
  const claimed = new Set<OrderField>();
  for (const claim of output.claims) {
    if (!requestedSet.has(claim.field)) throw new TaskFailure("FIELD_COVERAGE_INVALID");
    claimed.add(claim.field);
  }
  const unknown = new Set<OrderField>();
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

function checkClaimIntegrity(output: OrderExtractionOutput, blocks: BlockIndex): void {
  const fieldById = new Map<string, OrderField>();
  const claimSignatures = new Set<string>();
  for (const claim of output.claims) {
    if (fieldById.has(claim.claim_id)) throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
    fieldById.set(claim.claim_id, claim.field);
    // Verbatim-transcription contract: every claim value must be grounded in
    // its own supporting quote(s). A value absent from its quote — including
    // a fabricated amount beside an authentic quote or an unstated total
    // derived by arithmetic — is rejected fail-closed.
    if (!claimValueSupportedByEvidence(claim.value, claim.evidence, blocks, claim.field)) {
      throw new TaskFailure("CLAIM_INTEGRITY_INVALID");
    }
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
}

/**
 * Deterministic evidence-support gate for claim values.
 *
 * A claim's `value` must be traceable to its quoted evidence. Every distinct
 * word token in the normalized value must appear verbatim in at least one
 * normalized quote, and numeric tokens must appear in the quote as that exact
 * amount and in the same sequence order. These requirements close the paths
 * where a genuine quote is paired with an arbitrary value: a fabricated amount
 * beside an authentic quote, an unstated total derived by arithmetic, a short
 * token matched as a substring inside a longer word, or amounts reassigned
 * between facts.
 *
 * Word tokens additionally require that the value's word-token sequence forms
 * a contiguous run in at least one quote (not merely set membership), and the
 * matched run must not be negated. Negation is checked across intervening
 * modifiers (see isNegatedAt), so this closes the path where "Paid" is
 * accepted against "Not paid" and where "paid" is accepted against "Payment
 * is not yet paid", while a value that faithfully quotes "not yet paid"
 * still matches. The numeric subsequence match must likewise be complete —
 * every numeric in the value matched in order — so a value whose numerics
 * all exist in the quote but in a different order is rejected.
 *
 * Numeric tokens carry a field-aware label check: when the value's numeric
 * is governed in a quote by a label word denoting a different monetary
 * concept, the match is rejected. Labels stay distinct (tax is not
 * shipping; discount/deposit/balance/adjustment/credit are not the total;
 * subtotal is not total) and association survives ordinary modifiers, so
 * $60.00 from "Subtotal amount: $60.00" is rejected as total_amount while
 * "Total amount: $60.00" and "Shipping amount: $12.00" support their own
 * fields.
 *
 * A value carrying both words and numerics must be jointly supported by
 * one statement segment of one quote (see the joint binding in
 * claimValueSupportedByEvidence): description/variant words may not be
 * borrowed from one item line and the numerics from another. The one
 * exception, for non-item fields, is a faithful contiguous
 * transcription: when the value's complete token sequence (words and
 * numerics interleaved, in order) occurs as one contiguous, non-negated
 * run inside a single quote, the quote itself states the value verbatim,
 * so statement segmentation — which splits on ". " and would break an
 * address abbreviation such as "St." in "12 St. James Street" — must not
 * reject it. The item-line binding for `items` is unchanged, and a
 * fabricated cross-item value is never a contiguous run of any quote,
 * so this exception cannot reopen cross-item fabrication.
 *
 * Normalization (see normalizeForValueSupport and normalizeForContainmentFallback):
 * Unicode NFKC compatibility folding, case folding, preservation of decimal
 * dots, digit-grouping commas, currency symbols, and digit-internal dashes as
 * part of numeric tokens, then splitting on remaining non-alphanumeric
 * separators. Short tokens (1-2 characters) fall back to boundary-aware
 * normalized-string containment so "LA" matches "live in LA" but not "place".
 */

// Common negator words that invert the meaning of a following token.
// Negators, including the contraction STEMS normalization produces
// (review 6452651286): the apostrophe is stripped as punctuation,
// so "hasn't" tokenizes to "hasn" + "t" — the stem alone must read
// as the negator, with the stray "t" handled in isNegatedAt.
const NEGATORS = new Set([
  "not", "never", "no", "non", "cannot", "can't", "wont", "won't",
  "dont", "don't",
  "hasn", "haven", "isn", "aren", "wasn", "weren", "didn", "doesn",
  "couldn", "shouldn", "wouldn", "mustn", "ain",
]);

// Contraction stems that negate ONLY as "stem + t" (can't, won't,
// don't): normalization strips the apostrophe, leaving "can t" /
// "won t" / "don t". They are deliberately NOT in NEGATORS — a bare
// "can" is an ordinary modal (review 6452729735).
const CONTRACTION_NEGATION_STEMS = new Set(["can", "won", "don"]);

// Modifier words that can intervene between a negator and the token it
// negates without breaking the negation: "not yet paid" and "not still
// pending" negate "paid"/"pending" even though the negator is not the
// immediately preceding token.
const NEGATION_INTERVENING_MODIFIERS = new Set([
  "yet", "still", "fully", "been", "be", "being", "just", "already",
  // Ordinary adverbial modifiers (review 6452974200): "not currently
  // paid" and "not actually paid" negate exactly like "not yet
  // paid" — the negator's scope runs through them.
  "currently", "actually", "really", "necessarily", "technically",
  "officially", "formally", "simply", "merely", "even",
  // Non--ly degree modifiers (review 6453057363): "not quite paid".
  "quite", "somewhat", "nearly", "almost", "rather",
  // Ordinary status-construction words (review PRRT_kwDOVcqe487KtVev):
  // "not marked paid", "not regarded as paid" — these predicate words
  // sit between the negator and the status value without changing that
  // the value is negated.
  "marked", "regard", "regarded", "consider", "considered",
  "deem", "deemed", "as",
  // Ordinary predicate connectors (review PRRT_kwDOVcqe487KtVev P1):
  // "not considered to be paid", "not recorded as paid", "not treated
  // as paid" — these linking words form predicate constructions that
  // carry negation to the status value without breaking its scope.
  "to", "be", "recorded", "treated",
  // Ordinary predicate verbs that carry negation (review at head 53e5935):
  // "not confirmed as paid", "not believed to be paid" — the predicate
  // verb sits between the negator and the value without breaking scope.
  "confirmed", "believed", "believe", "thought", "known", "found",
  "shown", "determined", "established", "certified", "verified",
  "reported", "stated", "declared", "described", "listed",
  // Ordinary predicate verbs that carry negation (review at head 9836a965):
  // "not classified as paid" — "classified" is an ordinary passive
  // predicate verb; the negator's scope runs through it to the value.
  "classified",
]);

// Tokens whose trailing period is an abbreviation, not a statement
// boundary (review 6451825672): "St. James Merch", "Dr. Jane Smith".
// Used to rejoin statement segments split mid-name by the period rule;
// single-letter initials ("J. Smith") are handled alongside by length.
const WORD_ONLY_ABBREVIATION_TOKENS = new Set([
  "st", "dr", "mr", "mrs", "ms", "jr", "sr", "prof", "hon", "vs",
  "etc", "inc", "ltd", "co", "corp", "ave", "blvd", "rd", "mt",
]);

// Statement segments with abbreviation periods rejoined (reviews
// 6451825672, 6451940161, 6452020675, 6452097696): a segment joins
// its successor ONLY across a period boundary when it ends in an
// abbreviation token or a single-letter initial. Hard delimiters
// (semicolon, newline, !, ?) are never crossed, so no value can be
// assembled from two statements.
function abbreviationMergedSegments(quote: string): string[][] {
  const rawSegments = statementSegmentsWithBoundaries(quote);
  const segments: string[][] = [];
  for (const seg of rawSegments) {
    const prev = segments[segments.length - 1];
    if (
      prev !== undefined &&
      prev.length > 0 &&
      seg.boundaryBefore === "period" &&
      (WORD_ONLY_ABBREVIATION_TOKENS.has(prev[prev.length - 1]!) ||
        /^\p{L}$/u.test(prev[prev.length - 1]!)) &&
      // Period is a statement boundary when the next statement opens
      // with a field label (review PRRT_kwDOVcqe487HWQ13).
      !segmentStartsWithFieldLabel(seg.tokens)
    ) {
      prev.push(...seg.tokens);
    } else {
      segments.push([...seg.tokens]);
    }
  }
  return segments;
}

/**
 * Segments with boundary-type information preserved. Like
 * abbreviationMergedSegments but retains the boundaryBefore of
 * each output segment's first raw segment (after abbreviation
 * merges), so address-continuation logic can distinguish newline
 * continuations from semicolons and periods.
 */
function abbreviationMergedSegmentsWithBoundary(
  quote: string,
): { tokens: string[]; boundaryBefore: "period" | "newline" | "semicolon" | null }[] {
  const rawSegments = statementSegmentsWithBoundaries(quote);
  const out: { tokens: string[]; boundaryBefore: "period" | "newline" | "semicolon" | null }[] = [];
  for (const seg of rawSegments) {
    const prev = out[out.length - 1];
    if (
      prev !== undefined &&
      prev.tokens.length > 0 &&
      seg.boundaryBefore === "period" &&
      (WORD_ONLY_ABBREVIATION_TOKENS.has(prev.tokens[prev.tokens.length - 1]!) ||
        /^\p{L}$/u.test(prev.tokens[prev.tokens.length - 1]!)) &&
      // Period is a statement boundary when the next statement opens
      // with a field label (review PRRT_kwDOVcqe487HWQ13):
      // "Seller: Acme Co. Customer: Mug" — "Co." is an abbreviation but
      // "Customer:" is a field label; merging would splice separate fields.
      !segmentStartsWithFieldLabel(seg.tokens)
    ) {
      prev.tokens.push(...seg.tokens);
    } else {
      out.push({ tokens: [...seg.tokens], boundaryBefore: seg.boundaryBefore });
    }
  }
  return out;
}

/**
 * True when the token at `index` in `tokens` is negated: scanning backwards
 * from the token, a negator appears before any word other than an
 * intervening modifier. This preserves negation across modifiers, so a
 * claim of "paid" is not supported by "Payment is not yet paid".
 */
function isNegatedAt(tokens: string[], index: number): boolean {
  for (let i = index - 1; i >= 0; i--) {
    const token = tokens[i]!;
    if (NEGATORS.has(token)) {
      // "not only … but also …" is an emphatically affirmative
      // construction (review PRRT_kwDOVcqe487HcAJm):
      // "not only paid but also shipped" affirms "paid";
      // the negation runs through "only", not the negated word.
      if (token === "not" && tokens[i + 1] === "only") {
        // Check for "but also" after the negated word (index).
        for (let j = index + 1; j + 1 < tokens.length; j++) {
          if (tokens[j] === "but" && tokens[j + 1] === "also") {
            return false;
          }
        }
      }
      return true;
    }
    // Adverbs intervene freely (review 6453002828): "not completely
    // paid", "not entirely paid" — enumerating adverbs one review at
    // a time never converges, so the -ly adverb class itself is an
    // intervening modifier alongside the named set.
    if (/^[a-z]+ly$/.test(token)) continue;
    // The stray "t" of a stripped contraction ("hasn" + "t"): the
    // negator stem immediately before it governs (review 6452651286).
    // Stems like "can"/"won"/"don" are negators ONLY in this
    // contraction position (review 6452729735) — bare "can" is an
    // ordinary modal and must never read as negation on its own.
    if (
      token === "t" &&
      i > 0 &&
      (NEGATORS.has(tokens[i - 1]!) ||
        CONTRACTION_NEGATION_STEMS.has(tokens[i - 1]!))
    ) {
      return true;
    }
    // Keep the negation scoped across verb+it status constructions
    // (review PRRT_kwDOVcqe487KtVev): "don't regard it as paid",
    // "do not consider it paid", "don't deem it paid" — the verb+it
    // pair is ordinary predicate wording that does not break negation.
    if (
      token === "it" &&
      i > 0 &&
      ["consider", "regard", "deem"].includes(tokens[i - 1]!)
    ) {
      i--;
      continue;
    }
    if (!NEGATION_INTERVENING_MODIFIERS.has(token)) return false;
  }
  return false;
}

// Label words that name a specific monetary concept. Each label maps to
// its OWN identity — never to a different claimable field: tax is not
// shipping, and discount / deposit / balance / adjustment / credit are
// not the total. When the label associated with a numeric token in the
// quote denotes a concept other than the claimed monetary field, the
// numeric does not support that field's claim.
const MONETARY_LABEL_WORDS: Record<string, string> = {
  subtotal: "subtotal",
  shipping: "shipping_amount",
  tax: "tax_amount",
  handling: "handling_amount",
  discount: "discount_amount",
  deposit: "deposit_amount",
  balance: "balance_amount",
  adjustment: "adjustment_amount",
  credit: "credit_amount",
  total: "total_amount",
  "sub-total": "subtotal",
  "sub_total": "subtotal",
};
const MONETARY_FIELDS = new Set(["subtotal", "shipping_amount", "total_amount"]);

// Ordinary words that can sit between a monetary label and its amount
// without changing which field the label names: "Total amount: $60.00",
// "Total due: $66.50", "Subtotal amount: $60.00". Label association scans
// backwards over these modifiers to find the governing label word, so a
// modifier neither breaks a field's own label ("Shipping amount" still
// supports shipping_amount) nor launders a different field's label
// ("Subtotal amount" still does not support total_amount).
const MONETARY_LABEL_MODIFIERS = new Set(["amount", "due", "is", "the", "of"]);

/**
 * The monetary concept governing the numeric at `index` in `tokens`: scan
 * backwards over ordinary label modifiers; the first other word decides.
 * Returns the label's concept, or undefined when no label governs the
 * numeric (start of quote, another numeric, or an unrelated word first).
 */
// Spelled-out currency words that form annotations with the same
// effect as codes (review 6452570916): "Subtotal (US dollars)".
const MONETARY_CURRENCY_WORDS = new Set([
  "dollars", "dollar", "euros", "euro", "pounds", "pound", "pesos",
  "peso", "rupees", "rupee", "yen", "francs", "franc", "kronor",
  "krona", "yuan", "won", "reals", "real", "rand", "cents", "cent",
]);

// Structured-field label concepts (review 6457056862): some
// fields are distinguished by the statement's opening label — a
// "Seller address:" is not a delivery_address, a "Delivery
// date:" is not an order_date, a "Payment method:" is not a
// fulfillment_method. A statement whose opening matches a known
// concept supports only that concept's field.
const STATEMENT_CONCEPTS: { pattern: RegExp; concept: string }[] = [
  { pattern: /^(?:seller|vendor) address$/, concept: "seller_address" },
  { pattern: /^delivery address$/, concept: "delivery_address" },
  { pattern: /^shipping address$/, concept: "shipping_address" },
  { pattern: /^billing address$/, concept: "billing_address" },
  { pattern: /^order date$/, concept: "order_date" },
  { pattern: /^delivery date$/, concept: "delivery_date" },
  { pattern: /^shipping date$/, concept: "shipping_date" },
  { pattern: /^payment method$/, concept: "payment_method" },
  { pattern: /^fulfillment method$/, concept: "fulfillment_method" },
  { pattern: /^delivery method$/, concept: "delivery_method" },
  { pattern: /^payment status$/, concept: "payment_status" },
];
const CONCEPT_GOVERNED_FIELDS = new Set(
  STATEMENT_CONCEPTS.map((c) => c.concept),
);

// Address-like fields whose value may span unlabeled continuation
// lines after a hard delimiter (review 6457921384): "Delivery
// address: Main Street\nSpringfield" is one faithful address value
// split across a newline; the continuation "Springfield" has no
// field label of its own and belongs to the address.
const ADDRESS_LIKE_FIELDS = new Set(
  STATEMENT_CONCEPTS.filter((c) => c.concept.endsWith("_address")).map((c) => c.concept),
);

// Non-concept, non-party field labels whose presence in a segment
// starts a new field and must stop address-continuation merging
// (review 6457921384): "Payment status:", "Shipping:", "Notes:" and
// similar labels are not in STATEMENT_CONCEPTS but still name a
// distinct field.
const FIELD_LABEL_WORD_PATTERNS: { head: string; concept?: string }[] = [
  { head: "payment status", concept: "payment_status" },
  { head: "notes" },
  { head: "gift wrap" },
  { head: "currency" },
  { head: "items" },
  { head: "shipping", concept: "shipping_amount" },
  { head: "subtotal", concept: "subtotal" },
  { head: "sub-total", concept: "subtotal" },
  { head: "sub_total", concept: "subtotal" },
  { head: "tax", concept: "tax_amount" },
  { head: "handling", concept: "handling_amount" },
  { head: "discount", concept: "discount_amount" },
  { head: "deposit", concept: "deposit_amount" },
  { head: "balance", concept: "balance_amount" },
  { head: "adjustment", concept: "adjustment_amount" },
  { head: "credit", concept: "credit_amount" },
  { head: "total", concept: "total_amount" },
];

function segmentStartsWithFieldLabel(tokens: string[]): boolean {
  if (tokens.length === 0) return false;
  // Party labels (seller, customer, etc.) — already covered by
  // labelIndices, but also detectable from first-token patterns.
  if (statementConceptForSegment(tokens) !== undefined) return true;
  for (const { head } of FIELD_LABEL_WORD_PATTERNS) {
    const headWords = head.split(" ");
    if (headWords.length <= tokens.length) {
      let match = true;
      for (let i = 0; i < headWords.length; i++) {
        if (tokens[i] !== headWords[i]) { match = false; break; }
      }
      if (match) return true;
    }
  }
  // Standalone monetary label words (e.g. "Shipping:" as first and
  // only label word of a segment — "Shipping: Free" tokenizes to
  // ["shipping","free"]).
  if (MONETARY_LABEL_WORDS[tokens[0]!] !== undefined) return true;
  return false;
}

function statementConceptForSegment(tokens: string[]): string | undefined {
  for (const len of [2, 3]) {
    if (tokens.length < len) continue;
    const head = tokens.slice(0, len).join(" ");
    for (const { pattern, concept } of STATEMENT_CONCEPTS) {
      if (pattern.test(head)) return concept;
    }
  }
  return undefined;
}

// Returns true when the token sequence starts with a statement
// concept (e.g. "seller address", "delivery address").  This is
// stricter than segmentStartsWithFieldLabel: it does NOT match
// bare monetary label words like "total" or "shipping", so an
// ordinary address continuation ("Total Street") is not mistaken
// for a field label (review PRR_kwDOVcqe488AAAABh6MRYA).
function segmentStartsWithStatementConcept(tokens: string[]): boolean {
  return statementConceptForSegment(tokens) !== undefined;
}

// The concept governing an OCCURRENCE (review 6457437179): the
// nearest concept label at or before the occurrence — a statement
// can carry several labeled fields ("Payment method: Cash,
// Fulfillment method: Pickup"), and the second field's value is
// governed by its own label, not the statement's opening one.
function governingConceptForOccurrence(
  tokens: string[],
  runStart: number,
): string | undefined {
  for (let i = runStart; i >= 0; i--) {
    for (const len of [2, 3]) {
      if (i + len - 1 > runStart + 1) continue;
      const head = tokens.slice(i, i + len).join(" ");
      for (const { pattern, concept } of STATEMENT_CONCEPTS) {
        if (pattern.test(head)) return concept;
      }
    }
  }
  return statementConceptForSegment(tokens);
}

function conceptOk(
  field: string,
  tokens: string[],
  runStart: number,
  runLength: number,
  conceptLabelIndices: Set<number>,
  partyLabelIndices: Set<number>,
): boolean {
  if (!CONCEPT_GOVERNED_FIELDS.has(field)) return true;
  // Governing concept: the nearest label position before the run.
  // Only positions that carry label punctuation in the raw quote
  // are recognized — words inside a value ("Payment Method Road")
  // do not carry a colon and are NOT labels (review
  // PRRT_kwDOVcqe487HfxFJ). The nearest label may be a non-concept
  // field boundary such as "Shipping amount:" or "Total due:";
  // those must resolve to their own concept so a value that starts
  // after them is not mis-certified as a concept-governed field
  // (review 6565372443). Party labels are also boundaries: a value
  // wholly after "Customer:" belongs to the customer field, not to
  // an earlier delivery_address label (review 6565792970).
  let governing: string | undefined;
  for (let i = runStart - 1; i >= 0; i--) {
    // Party labels bind first by proximity if the nearest label is
    // a party label.
    const partyField = partyLabelIndices.has(i)
      ? PARTY_FIELD_FOR_LABEL.get(tokens[i]!)
      : undefined;
    if (partyField !== undefined) {
      governing = partyField;
      break;
    }
    if (conceptLabelIndices.has(i)) {
      for (const len of [1, 2, 3]) {
        if (i + len > tokens.length) continue;
        const head = tokens.slice(i, i + len).join(" ");
        for (const { pattern, concept } of STATEMENT_CONCEPTS) {
          if (pattern.test(head)) { governing = concept; break; }
        }
        if (governing !== undefined) break;
        // Non-concept field labels (Notes, Payment status,
        // Shipping amount, Total due, Currency, Items, Gift wrap,
        // etc.) are recorded in conceptLabelIndices but are not in
        // STATEMENT_CONCEPTS. Resolve them through
        // FIELD_LABEL_WORD_PATTERNS so they govern occurrences that
        // follow them.
        for (const { head: labelHead, concept: labelConcept } of FIELD_LABEL_WORD_PATTERNS) {
          if (head === labelHead) {
            governing = labelConcept ?? labelHead;
            break;
          }
        }
        if (governing !== undefined) break;
      }
      break;
    }
  }
  if (governing !== undefined && governing !== field) return false;
  // A contiguous quote can still span two differently labeled
  // fields when a concept label appears inside the run.
  // Every concept-label position in the run is checked
  // (review PRRT_kwDOVcqe487KRAB6): a same-field label does not
  // end the scan — a later label for a different field must still
  // be caught. "Delivery address: Main Street, Delivery address:
  // Annex, Payment method: Cash" must reject the delivery_address
  // claim because it crosses into "Payment method:".
  // Extended (review PRR_kwDOVcqe488AAAABhxDZnA): also reject
  // when the run crosses a non-concept field label such as
  // "Notes:" or "Payment status:" — those are field boundaries
  // that no concept-governed value may consume.
  // Party labels inside the run are a boundary too (review
  // 6565792970): "Delivery address: Main Street, Customer: Mug
  // Club" must not certify "Mug Club" as delivery_address.
  for (let i = runStart; i < runStart + runLength && i < tokens.length; i++) {
    const partyField = partyLabelIndices.has(i)
      ? PARTY_FIELD_FOR_LABEL.get(tokens[i]!)
      : undefined;
    if (partyField !== undefined && partyField !== field) return false;
    if (!conceptLabelIndices.has(i)) continue;
    for (const len of [1, 2, 3]) {
      if (i + len > tokens.length) continue;
      const head = tokens.slice(i, i + len).join(" ");
      for (const { pattern, concept } of STATEMENT_CONCEPTS) {
        if (pattern.test(head) && concept !== field) return false;
      }
      // Non-concept field labels (and concept labels not in
      // STATEMENT_CONCEPTS) that appear inside a concept-governed
      // value's run are always a boundary — unless the label
      // belongs to the claimed field itself, in which case a
      // faithful value transcription under its own governing
      // label is preserved (review PRR_kwDOVcqe488AAAABiG0fLA).
      for (const { head: labelHead, concept: labelConcept } of FIELD_LABEL_WORD_PATTERNS) {
        if (head === labelHead && labelConcept !== field) return false;
      }
    }
  }
  return true;
}

// Party-name fields and the statement labels that identify them
// (review 6453057363): a statement opening with a party label
// ("Seller:", "Customer:") states THAT party's name.
const PARTY_FIELDS = new Set(["seller_name", "customer_name"]);
const PARTY_FIELD_FOR_LABEL = new Map<string, string>([
  ["seller", "seller_name"],
  ["vendor", "seller_name"],
  ["customer", "customer_name"],
  ["buyer", "customer_name"],
  ["client", "customer_name"],
]);

// The party label governing an occurrence (review 6453112323): the
// nearest party-label token BEFORE the occurrence within the same
// statement segment. A statement can carry several labeled parties
// ("Seller: Blue Market, Customer: Mug Club.") — each name belongs
// to the label that precedes it, on every value path (word-only
// and numeric-bearing alike: "Studio 54" is a name too).
//
// A party word is a LABEL only where the raw text actually labels
// it — "Seller:" with its colon (review 6453280670). Tokenization
// drops the colon, so label positions are computed from the raw
// quote: a party word inside a name ("Customer First Merch") is
// part of the name, never a label.
function partyLabelIndicesForQuote(quote: string): Set<number> {
  const indices = new Set<number>();
  // Search the compatibility-normalized representation (review
  // 6453380730): the support tokenizer applies Unicode NFKC, under
  // which a full-width colon (：) is label punctuation — searching
  // the raw text for ASCII ":" alone made such labels invisible to
  // the guard while the name still matched.
  const normalized = quote.normalize("NFKC");
  // Also recognize contact-purpose labels (review PRRT_kwDOVcqe487HcAJg):
  // "Seller email:", "Customer phone:" — these label the contact
  // just as "Seller contact:" does and must bind to the same party.
  for (const match of normalized.matchAll(/\b(seller|vendor|customer|buyer|client)(?:\s+(?:name|contact|email|phone))?\s*:/gi)) {
    // Count with the SAME tokenizer the segments use
    // (normalizeForValueSupport, review 6453327707): the match
    // tokenizer splits decimals, grouped amounts, and hyphenated
    // text the support tokenizer preserves, which shifted every
    // label position after such content.
    indices.add(normalizeForValueSupport(normalized.slice(0, match.index)).length);
  }
  return indices;
}

// Concept-label positions computed from the raw quote (review
// PRRT_kwDOVcqe487HfxFJ): concept-governed fields use label
// punctuation (colon) to distinguish actual labels from matching
// words inside a value. "Delivery address: Payment Method Road"
// must not treat "Payment Method" (no colon) as a label — it is
// part of the address value. Mirrors partyLabelIndicesForQuote.
const CONCEPT_LABEL_RE =
  /\b(?:seller|vendor|delivery|shipping|billing)\s+address\s*:|\b(?:order|delivery|shipping)\s+date\s*:|\b(?:payment|fulfillment|delivery)\s+method\s*:|\bnotes\s*:|\bpayment\s+status\s*:|\bcurrency\s*:|\bitems\s*:|\bgift\s+wrap\s*:|\b(?:shipping|subtotal|sub-total|sub_total|tax|handling|discount|deposit|balance|adjustment|credit|total)(?:\s+(?:amount|due|is|the|of))*\s*:/gi;

// Extended regex for checking whether a raw continuation line
// starts with a field label (requires label punctuation such as
// a colon).  The token-based segmentStartsWithFieldLabel matches
// bare words like "total" that are ordinary address content
// ("Total Street"), not field labels.  Raw-text detection with
// mandatory colon punctuation distinguishes actual field labels
// from label words inside address values (review
// PRR_kwDOVcqe488AAAABh6MRYA).
const RAW_FIELD_LABEL_RE =
  /(?:seller|vendor|customer|buyer|client)(?:\s+(?:name|contact|email|phone|address))?\s*:|\b(?:seller|vendor|delivery|shipping|billing)\s+address\s*:|\b(?:order|delivery|shipping)\s+date\s*:|\b(?:payment|fulfillment|delivery)\s+method\s*:|\bnotes\s*:|\bpayment\s+status\s*:|\bcurrency\s*:|\bitems\s*:|\bgift\s+wrap\s*:|\b(?:shipping|subtotal|sub-total|sub_total|tax|handling|discount|deposit|balance|adjustment|credit|total)(?:\s+(?:amount|due|is|the|of))*\s*:/i;

function conceptLabelIndicesForQuote(quote: string): Set<number> {
  const indices = new Set<number>();
  const normalized = quote.normalize("NFKC");
  for (const match of normalized.matchAll(CONCEPT_LABEL_RE)) {
    indices.add(normalizeForValueSupport(normalized.slice(0, match.index)).length);
  }
  return indices;
}

// Abbreviation-merged segments carrying each segment's LOCAL label
// token indices (global quote label indices rebased by the
// segments' cumulative token offsets — merged segments are a
// partition of the quote's token stream) and the boundary type
// before each segment (review 6457921384 second pass: address
// continuation must distinguish newline continuations from
// semicolons and periods).
function abbreviationMergedSegmentsWithLabels(
  quote: string,
): { tokens: string[]; labelIndices: Set<number>; conceptLabelIndices: Set<number>; boundaryBefore: "period" | "newline" | "semicolon" | null }[] {
  const globalLabels = partyLabelIndicesForQuote(quote);
  const globalConceptLabels = conceptLabelIndicesForQuote(quote);
  const segments = abbreviationMergedSegmentsWithBoundary(quote);
  const out: { tokens: string[]; labelIndices: Set<number>; conceptLabelIndices: Set<number>; boundaryBefore: "period" | "newline" | "semicolon" | null }[] = [];
  let offset = 0;
  for (const { tokens, boundaryBefore } of segments) {
    const local = new Set<number>();
    for (const g of globalLabels) {
      if (g >= offset && g < offset + tokens.length) local.add(g - offset);
    }
    const localConcept = new Set<number>();
    for (const g of globalConceptLabels) {
      if (g >= offset && g < offset + tokens.length) localConcept.add(g - offset);
    }
    out.push({ tokens, labelIndices: local, conceptLabelIndices: localConcept, boundaryBefore });
    offset += tokens.length;
  }
  return out;
}

function partyOccurrenceOk(
  field: string,
  tokens: string[],
  labelIndices: Set<number>,
  conceptLabelIndices: Set<number>,
  runStart: number,
  runLength = 1,
): boolean {
  if (!PARTY_FIELDS.has(field)) return true;
  // Governing label: the nearest LABEL position before the run.
  // Party labels bind to their party field, but non-party field
  // labels (Notes, Payment status, Currency, etc.) are boundaries
  // too — a party name claimed from text after such a label is
  // reading from the wrong field (review PRRT_kwDOVcqe487LGie5).
  let governing: string | undefined;
  let governingIsParty = false;
  for (let i = runStart - 1; i >= 0; i--) {
    if (labelIndices.has(i)) {
      governing = PARTY_FIELD_FOR_LABEL.get(tokens[i]!);
      governingIsParty = true;
      break;
    }
    if (conceptLabelIndices.has(i)) {
      governing = "__nonparty__";
      break;
    }
  }
  if (governing !== undefined && (!governingIsParty || governing !== field)) return false;
  // The run itself may not CROSS another party's label (review
  // 6453217761): "Blue Market, Customer: Mug Club" claimed as one
  // seller name starts under the Seller label but consumes the
  // customer's name across the Customer label inside the run.
  for (let k = runStart; k < runStart + runLength && k < tokens.length; k++) {
    if (labelIndices.has(k)) {
      const inner = PARTY_FIELD_FOR_LABEL.get(tokens[k]!);
      if (inner !== undefined && inner !== field) return false;
    }
    if (conceptLabelIndices.has(k)) return false;
  }
  return true;
}

// Numeric-token matcher at module scope (review 6452920905): the
// label scan and the claim-support check must share one definition
// — a copy local to claimValueSupportedByEvidence left the helper
// referencing an undefined identifier.
const NUMERIC_TOKEN_RE = /^[$€£¥]?-?\d+(?:,\d{3})*(?:\.\d+)?$/;

// Shared existence-negation test (reviews 6454408973, 6454467799,
// 6454534450, 6455502292, 6455589774): whether the label ENDING at
// labelEndIndex is existence-negated — auxiliaries and intervening
// modifiers skipped, the negator plain ("not") or contracted
// (stem + stray "t"), followed (after modifiers) by a provision
// word. One implementation for every label consumer, so the
// compound/contraction forms cannot drift apart again.
function labelExistenceNegated(tokens: string[], labelEndIndex: number): boolean {
  const PROVISION_WORDS = new Set([
    "provided", "stated", "shown", "listed", "given", "available",
    "included", "present", "specified", "recorded",
  ]);
  const CONTRACTION_STEMS = new Set([
    "isn", "aren", "wasn", "weren", "hasn", "haven", "didn", "doesn",
    "couldn", "shouldn", "wouldn", "mustn", "ain",
  ]);
  let j = labelEndIndex + 1;
  const skipModifiers = (): void => {
    while (
      j < tokens.length &&
      (tokens[j] === "is" || tokens[j] === "are" || tokens[j] === "was" ||
        tokens[j] === "were" ||
        NEGATION_INTERVENING_MODIFIERS.has(tokens[j]!) ||
        /^[a-z]+ly$/.test(tokens[j]!))
    ) {
      j++;
    }
  };
  skipModifiers();
  const plainNegator =
    tokens[j] === "not" || tokens[j] === "never" || tokens[j] === "no";
  const contractionNegator =
    tokens[j + 1] === "t" && CONTRACTION_STEMS.has(tokens[j] ?? "");
  if (!plainNegator && !contractionNegator) return false;
  j += contractionNegator ? 2 : 1;
  skipModifiers();
  return PROVISION_WORDS.has(tokens[j] ?? "");
}

function monetaryLabelForNumeric(tokens: string[], index: number): string | undefined {
  // Whether the scan is inside a spelled-out currency annotation
  // (the token just skipped, toward the amount, was a currency
  // word such as "dollars" or "pesos").
  let skippedCurrencyWord = false;
  // Unrecognized (non-label, non-annotation) words skipped while
  // looking for the governing label (review 6452863656).
  let unrecognizedSkips = 0;
  for (let i = index - 1; i >= 0; i--) {
    const token = tokens[i]!;
    if (MONETARY_LABEL_MODIFIERS.has(token)) continue;
    if (MONETARY_CURRENCY_WORDS.has(token)) {
      skippedCurrencyWord = true;
      continue;
    }
    // Inside a spelled-out annotation ("US dollars", "Mexican
    // pesos", "New Taiwan dollars"), the qualifier tokens preceding
    // the currency word belong to the annotation too: skip them
    // until a label word (or the compound "total") stops the scan.
    if (
      skippedCurrencyWord &&
      MONETARY_LABEL_WORDS[token] === undefined &&
      token !== "total"
    ) {
      continue;
    }
    skippedCurrencyWord = false;
    // A currency annotation between label and amount does not change
    // the governing label (reviews 6452497054, 6452535143):
    // "Subtotal (USD): $60.00" is still the subtotal. An allowlist of
    // codes left every unlisted code (MXN, INR, SEK, …) unresolved,
    // so the rule is structural instead: a three-letter token that
    // is not itself a label word is an ISO-4217-style annotation and
    // is skipped. The rule excludes table words by condition, so
    // "tax" (three letters, in the table) still governs its amount.
    if (/^[a-z]{3}$/.test(token) && MONETARY_LABEL_WORDS[token] === undefined) {
      continue;
    }
    // Compound label (review 6452302453): "Sub total" is a subtotal,
    // not a total — a "total" token directly preceded by "sub"
    // resolves to the subtotal concept. (The hyphenated "sub-total"
    // survives normalization as one token and is in the table.)
    if (token === "total" && i > 0 && tokens[i - 1] === "sub") {
      if (!labelExistenceNegated(tokens, i)) return "subtotal";
    }
    // Distinct monetary concepts that are NOT order totals (review
    // 6453819008): "Unit price" and "Line total" govern their own
    // amounts — an unrecognized concept must not read as unlabeled
    // and let a total_amount claim through.
    if (token === "price" && i > 0 && tokens[i - 1] === "unit") {
      if (!labelExistenceNegated(tokens, i)) return "unit_price";
    }
    if (token === "total" && i > 0 && tokens[i - 1] === "line") {
      if (!labelExistenceNegated(tokens, i)) return "line_total";
    }
    if (token === "total" && i > 0 && tokens[i - 1] === "item") {
      if (!labelExistenceNegated(tokens, i)) return "line_total";
    }
    const label = MONETARY_LABEL_WORDS[token];
    if (label !== undefined) {
      // An EXISTENCE-negated label governs nothing (reviews
      // 6454408973, 6455589774): "Subtotal is not provided …,
      // amount due: $60.00 (total)" — the subtotal is explicitly
      // absent; the scan skips it and keeps looking. Negation of
      // a QUALIFIER leaves the label in force ("Subtotal is not
      // final"). The shared helper applies the full test.
      if (!labelExistenceNegated(tokens, i)) return label;
    }
    // Ordinary intervening wording does not erase the governing
    // label (reviews 6452863656, 6454354592): "Subtotal estimate:
    // $60.00" and "Subtotal, as shown on the order form for this
    // customer: $60.00" are still subtotals. The scan continues
    // past unrecognized words without a fixed bound — a longer
    // annotation merely moved the bypass — stopping only at
    // another amount (a label is never borrowed across one).
    if (NUMERIC_TOKEN_RE.test(token)) return undefined;
    unrecognizedSkips++;
  }
  return undefined;
}

/**
 * Statement segments of a quote: item lines and sentences are separate
 * statements. Delimiters are ";" and newlines, and a sentence-ending
 * ".", "!" or "?" followed by whitespace or the end of the text — a dot
 * between digits (a decimal point) or inside a token (an email address)
 * is not a delimiter.
 */
function statementSegments(text: string): string[][] {
  return text
    .split(/(?:[;\n\r]+|\.(?=\s|$)|[!?](?=\s|$))+/)
    .map((part) => normalizeForValueSupport(part))
    .filter((tokens) => tokens.length > 0);
}

// The same segmentation, retaining WHAT the boundary before each
// segment was made of (review 6451940161): a run of periods only
// ("period") versus any run containing a semicolon, newline, or
// sentence-final !/? ("hard"). Abbreviation rejoining in the word-only
// gate may cross a period boundary only — never a hard delimiter.
function statementSegmentsWithBoundaries(
  text: string,
): { tokens: string[]; boundaryBefore: "period" | "newline" | "semicolon" | null }[] {
  const parts = text.split(/((?:[;\n\r]+|\.(?=\s|$)|[!?](?=\s|$))+)/);
  const out: { tokens: string[]; boundaryBefore: "period" | "newline" | "semicolon" | null }[] = [];
  // Boundary state ACCUMULATES across skipped empty segments (review
  // 6452020675): in "Seller: Co; . Customer: Mug" the middle segment
  // normalizes to zero tokens, and the boundary before "Customer" must
  // still remember the semicolon. Precedence: semicolon > newline >
  // period — a mixed delimiter run with any semicolon is semicolon.
  let pendingSeen = false;
  let pendingSemicolon = false;
  let pendingNewline = false;
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      pendingSeen = true;
      if (/[;!?]/.test(parts[i]!)) pendingSemicolon = true;
      else if (/[\n\r]/.test(parts[i]!)) pendingNewline = true;
      continue;
    }
    const tokens = normalizeForValueSupport(parts[i]!);
    if (tokens.length === 0) continue;
    out.push({
      tokens,
      boundaryBefore:
        out.length === 0
          ? null
          : pendingSemicolon
            ? "semicolon"
            : pendingNewline
              ? "newline"
              : pendingSeen
                ? "period"
                : null,
    });
    pendingSeen = false;
    pendingSemicolon = false;
    pendingNewline = false;
  }
  return out;
}

function normalizeForValueSupport(text: string): string[] {
  return text
    .normalize("NFKC")
    // The Unicode MINUS folds to ASCII "-" (review 6456534840):
    // NFKC leaves U+2212 untouched, so a stated negative amount
    // ("Total: − $60.00") lost its sign in the strip below and
    // certified as positive. Only U+2212 and the hyphen forms
    // U+2010/U+2011 fold — the dash PUNCTUATION range
    // (U+2012–U+2015: figure/en/em dashes, horizontal bar) is
    // ordinary punctuation, not a sign (review 6456809448:
    // "Total — $60.00" states a positive total).
    .replace(/[\u2212\u2010\u2011]/g, "-")
    // Accounting parentheses are a negative sign (review
    // 6456936419): "($60.00)" states a negative amount. An
    // opening paren directly before a currency symbol or digit
    // becomes a separated minus token, so the existing sign
    // binding applies; other parentheses stay punctuation.
    .replace(/\(\s*(?=[€$£¥]|\d)/g, " - ")
    .toLowerCase()
    // Protect decimal dots so "50.18" stays as one token.
    .replace(/(\d)\.(\d)/g, "$1\u0000$2")
    // Protect digit-grouping commas so "$1,000.00" stays as one token
    // and cannot be matched by "$1" or "000.00".
    .replace(/(\d),(\d)/g, "$1\u0004$2")
    // Preserve currency symbols adjacent to digits so "$300", "€300",
    // "$-300" remain distinct tokens. Encode them as marker strings that
    // survive the next strip.
    .replace(/\$/g, "\u0001USD\u0002")
    .replace(/€/g, "\u0001EUR\u0002")
    .replace(/£/g, "\u0001GBP\u0002")
    .replace(/¥/g, "\u0001JPY\u0002")
    // Protect dash in phone numbers / number ranges.
    .replace(/(\d)-(\d)/g, "$1\u0003$2")
    .replace(/-/g, "\u0001MINUS\u0002")
    .replace(/[^\p{L}\p{N}\p{M}\u0000\u0001\u0002\u0003\u0004]+/gu, " ")
    .replace(/\u0000/g, ".")
    .replace(/\u0004/g, ",")
    .replace(/\u0001USD\u0002/g, "$")
    .replace(/\u0001EUR\u0002/g, "€")
    .replace(/\u0001GBP\u0002/g, "£")
    .replace(/\u0001JPY\u0002/g, "¥")
    .replace(/\u0001MINUS\u0002/g, "-")
    .replace(/\u0001/g, "")
    .replace(/\u0002/g, "")
    .replace(/\u0003/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter((token) => token.length > 0);
}

function normalizeForContainmentFallback(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d)\.(\d)/g, "$1\u0000$2")
    .replace(/(\d),(\d)/g, "$1\u0004$2")
    .replace(/\$/g, "\u0001USD\u0002")
    .replace(/€/g, "\u0001EUR\u0002")
    .replace(/£/g, "\u0001GBP\u0002")
    .replace(/¥/g, "\u0001JPY\u0002")
    .replace(/(\d)-(\d)/g, "$1\u0003$2")
    .replace(/-/g, "\u0001MINUS\u0002")
    .replace(/[^\p{L}\p{N}\p{M}\u0000\u0001\u0002\u0003\u0004]+/gu, " ")
    .replace(/\u0000/g, ".")
    .replace(/\u0004/g, ",")
    .replace(/\u0001USD\u0002/g, "$")
    .replace(/\u0001EUR\u0002/g, "€")
    .replace(/\u0001GBP\u0002/g, "£")
    .replace(/\u0001JPY\u0002/g, "¥")
    .replace(/\u0001MINUS\u0002/g, "-")
    .replace(/\u0001/g, "")
    .replace(/\u0002/g, "")
    .replace(/\u0003/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

// The support context for an evidence reference (review
// 6453452180): guards (party labels, monetary labels, negation)
// must resolve against the SOURCE BLOCK's statement containing
// the quote, not the model-selected quote alone — the contract
// allows any unique contiguous substring as a quote, so a shortened
// quote ("Mug Club", "$60.00", "paid") would otherwise omit the
// very context that governs it. The quote is expanded to its
// enclosing statement in the block (delimiters as in
// statementSegmentsWithBoundaries); an unlocatable quote falls
// back to itself.
function supportTextForRef(
  ref: EvidenceReference,
  blocks: BlockIndex,
  field: string,
): { text: string; quoteLocalStart: number; quoteLocalEnd: number } {
  const block = blocks.get(ref.evidence_id)?.get(ref.block_id);
  if (block === undefined) return { text: ref.quote, quoteLocalStart: 0, quoteLocalEnd: ref.quote.length };
  const at = block.indexOf(ref.quote);
  if (at < 0) return { text: ref.quote, quoteLocalStart: 0, quoteLocalEnd: ref.quote.length };
  const quoteEnd = at + ref.quote.length;
  // When the field is address-like, a newline is NOT a hard
  // boundary if the line after it is an unlabeled continuation
  // (no party label, concept label, or other field label at its
  // start).  Otherwise the governing label is dropped and a
  // seller-address continuation can be certified as a delivery
  // address (review PRR_kwDOVcqe488AAAABh5y-bg).
  const addressLike = ADDRESS_LIKE_FIELDS.has(field);
  const newlineIsContinuationBoundary = (nlIdx: number): boolean => {
    // nlIdx is the position of the \n.  Look at the line after it.
    const lineStart = nlIdx + 1;
    // Skip leading whitespace.
    let p = lineStart;
    while (p < block.length && (block[p] === " " || block[p] === "\t")) p++;
    const lineAfter = block.slice(p, Math.min(p + 120, block.length));
    // Bound raw-text label detection to the first line only — a
    // label on a later line must not make this continuation look
    // like a field boundary (review PRR_kwDOVcqe488AAAABh6MRYA
    // follow-up: "Total Street\nNotes: Gift wrap" — the "Notes:"
    // on line 3 must not break the address continuation on line 2).
    const firstLine = lineAfter.includes("\n")
      ? lineAfter.slice(0, lineAfter.indexOf("\n"))
      : lineAfter;
    const tokens = normalizeForValueSupport(lineAfter);
    // If the line starts with a field label, the newline IS a
    // boundary — we must not cross into a different field's text.
    // Require raw-text confirmation (colon) for labels that are
    // bare label words, otherwise ordinary address content like
    // "Total Street" is mistaken for a field label.  Statement
    // concepts ("seller address") are detected from tokens alone
    // because they are multi-word and unlikely to be street names
    // (review PRR_kwDOVcqe488AAAABh6MRYA).
    return RAW_FIELD_LABEL_RE.test(firstLine.trimStart()) ||
      segmentStartsWithStatementConcept(tokens);
  };
  const isBoundary = (i: number): boolean => {
    const ch = block[i]!;
    if (ch === ";") return true;
    if (ch === "\n" || ch === "\r") {
      if (addressLike && !newlineIsContinuationBoundary(i)) return false;
      return true;
    }
    if (ch === "." || ch === "!" || ch === "?") {
      if (!(i + 1 >= block.length || /\s/.test(block[i + 1]!))) return false;
      // Abbreviation periods are not boundaries (review
      // 6453513581): "Customer: Dr. Jane Smith" is one statement —
      // the same merging the segmenter applies, so a governing
      // label before an abbreviation survives expansion.
      if (ch === ".") {
        let j = i - 1;
        while (j >= 0 && /[A-Za-z]/.test(block[j]!)) j--;
        const word = block.slice(j + 1, i).toLowerCase();
        if (word.length === 1 || WORD_ONLY_ABBREVIATION_TOKENS.has(word)) {
          return false;
        }
      }
      return true;
    }
    return false;
  };
  let start = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (isBoundary(i)) {
      start = i + 1;
      break;
    }
  }
  let stop = block.length;
  for (let i = quoteEnd; i < block.length; i++) {
    if (isBoundary(i)) {
      stop = i;
      break;
    }
  }
  const text = block.slice(start, stop);
  const quoteLocalStart = at - start;
  const quoteLocalEnd = quoteEnd - start;
  return { text, quoteLocalStart, quoteLocalEnd };
}

// Dual evaluation (reviews 6453452180, 6453513581, 6453576092):
// the value must be FULLY supported by the model-selected quotes
// themselves (membership — the complete value is stated inside the
// quoted evidence), AND fully supported when each quote is
// expanded to its enclosing source-block statement (governing
// context — party labels, monetary labels, and negation the
// shortened quote omitted). Either failure rejects the claim.
function claimValueSupportedByEvidence(
  value: string,
  evidence: EvidenceReference[],
  blocks: BlockIndex,
  field: string,
): boolean {
  if (!evaluateValueSupport(value, evidence, blocks, field)) return false;
  // Expand each quote to its enclosing statement and carry the
  // original quote's character span into the governing-context
  // evaluation so that an occurrence outside the cited text is
  // never certified (review PRR_kwDOVcqe488AAAABh2YvgA): a
  // shortened quote that omits the wrong-field label must not be
  // validated by a later, correctly governed occurrence of the
  // same words elsewhere in the same statement.
  const supportEvidence: (EvidenceReference & { _quoteTokenSpan?: { start: number; end: number } })[] = [];
  for (const ref of evidence) {
    const expanded = supportTextForRef(ref, blocks, field);
    const evRef: EvidenceReference & { _quoteTokenSpan?: { start: number; end: number } } = { ...ref, quote: expanded.text };
    if (!(expanded.quoteLocalStart === 0 && expanded.quoteLocalEnd === expanded.text.length)) {
      const prefix = normalizeForValueSupport(expanded.text.slice(0, expanded.quoteLocalStart));
      const quoteToks = normalizeForValueSupport(expanded.text.slice(expanded.quoteLocalStart, expanded.quoteLocalEnd));
      evRef._quoteTokenSpan = { start: prefix.length, end: prefix.length + quoteToks.length };
    }
    supportEvidence.push(evRef);
  }
  return evaluateValueSupport(value, supportEvidence, blocks, field);
}

// Returns true when tokenSpan is undefined (no constraint) or when
// the token range [matchStart, matchStart + matchLength) is fully
// inside the span [tokenSpan.start, tokenSpan.end).
function tokenRangeInsideSpan(
  matchStart: number,
  matchLength: number,
  tokenSpan: { start: number; end: number } | undefined,
): boolean {
  if (tokenSpan === undefined) return true;
  return matchStart >= tokenSpan.start && matchStart + matchLength <= tokenSpan.end;
}

function evaluateValueSupport(
  value: string,
  evidence: (EvidenceReference & { _quoteTokenSpan?: { start: number; end: number } })[],
  blocks: BlockIndex,
  field: string,
): boolean {
  const numericRE = NUMERIC_TOKEN_RE;
  const supportEvidence = evidence;

  // Contact values keep their punctuation (review 6453707597):
  // token normalization turns "maria@example.com" and
  // "maria.example@com" into the same token sequence, certifying
  // an altered contact. A contact-shaped value (an "@" in the
  // value, or a contact/email field) must occur VERBATIM —
  // case-insensitively, punctuation intact — inside the evidence
  // text this leg evaluates.
  if (value.includes("@") || /contact|email/i.test(field)) {
    const needle = value.trim().toLowerCase();
    if (needle.length === 0) return false;
    const needleTokens = normalizeForValueSupport(needle);
    // Boundary-aware (review 6453770288): a substring of a longer
    // contact ("ann@example.com" inside "joann@example.com") is a
    // DIFFERENT contact — the match must not be flanked by
    // contact-continuation characters.
    // Party binding for contacts (review 6454767662): a contact
    // stated under the OTHER party's label ("Seller contact:
    // seller@example.com") is not the claimed party's contact,
    // however exactly it matches. The occurrence's governing label
    // is resolved in its own statement segment.
    const contactPartyField =
      field === "customer_contact"
        ? "customer_name"
        : field === "seller_contact"
          ? "seller_name"
          : undefined;
    const occursBounded = (haystack: string): boolean => {
      const text = haystack.toLowerCase();
      let from = 0;
      for (;;) {
        const at = text.indexOf(needle, from);
        if (at < 0) return false;
        const before = at > 0 ? text[at - 1]! : "";
        const after = at + needle.length < text.length ? text[at + needle.length]! : "";
        // Sentence-ending period after a complete contact
        // (review PRRT_kwDOVcqe487HcAJv): "ann@example.com."
        // — the period is punctuation, not a domain extension.
        // Still reject partial contacts followed by a domain
        // extension: "ann@example.com.evil".
        const afterPeriod =
          after === "." &&
          (at + needle.length + 1 >= text.length ||
            !/[a-z0-9]/.test(text[at + needle.length + 1]!));
        if (!/[a-z0-9._%+-]/.test(before) &&
            (afterPeriod || !/[a-z0-9.-]/.test(after))) {
          // Occurrence-local checks in the occurrence's own
          // statement segment: governing party label (above) and
          // NEGATION (review 6455044479) — "Customer contact: not
          // ann@example.com" states no customer contact; a value
          // carrying its own negation ("not ann@example.com")
          // still matches, because then the negator is part of
          // the matched needle itself.
          const tokenIndex = normalizeForValueSupport(haystack.slice(0, at)).length;
          let segStart = 0;
          let ok = false;
          for (const seg of abbreviationMergedSegmentsWithLabels(haystack)) {
            if (tokenIndex < segStart + seg.tokens.length) {
              const local = tokenIndex - segStart;
              // Governing label: nearest party or non-party field
              // label before the contact occurrence.  Non-party
              // labels (Notes, Currency, Delivery address, etc.)
              // are boundaries — a contact harvested from text
              // after such a label reads from the wrong field
              // (review PRR_kwDOVcqe488AAAABiGH-yw).
              let governing: string | undefined;
              let governingIsParty = false;
              let nearestLabel = -1;
              for (const li of seg.labelIndices) {
                if (li < local && li > nearestLabel) {
                  governing = PARTY_FIELD_FOR_LABEL.get(seg.tokens[li]!);
                  governingIsParty = true;
                  nearestLabel = li;
                }
              }
              for (const li of seg.conceptLabelIndices) {
                if (li < local && li > nearestLabel) {
                  governing = "__nonparty__";
                  governingIsParty = false;
                  nearestLabel = li;
                }
              }
              const partyOk =
                governing === undefined ||
                (governingIsParty &&
                  (contactPartyField === undefined ||
                    governing === contactPartyField));
              // The contact occurrence must not CROSS any field
              // label inside the matched value.  Non-party labels
              // are boundaries as before, and a different party's
              // label inside the value would absorb that party's
              // separately labeled contact
              // (review PRR_kwDOVcqe488AAAABiIa9-g).
              const localEnd = local + needleTokens.length;
              let crossOk = true;
              for (const li of seg.conceptLabelIndices) {
                if (li >= local && li < localEnd) { crossOk = false; break; }
              }
              if (crossOk) {
                for (const li of seg.labelIndices) {
                  if (li >= local && li < localEnd) { crossOk = false; break; }
                }
              }
              const negated = local > 0 && isNegatedAt(seg.tokens, local);
              ok = partyOk && crossOk && !negated;
              break;
            }
            segStart += seg.tokens.length;
          }
          if (ok) return true;
        }
        from = at + 1;
      }
    };
    return evidence.some((ref) => {
      if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) return false;
      const span = ref._quoteTokenSpan;
      if (!span) return occursBounded(ref.quote);
      // With a quote-span constraint (review
      // PRR_kwDOVcqe488AAAABh2YvgA), the matched contact
      // occurrence must fall inside the original quote's token
      // range.  We search manually instead of calling occursBounded
      // so we can stop at the span-valid occurrence.
      const haystack = ref.quote.toLowerCase();
      let pos = 0;
      for (;;) {
        const at = haystack.indexOf(needle, pos);
        if (at < 0) return false;
        const tokIdx = normalizeForValueSupport(haystack.slice(0, at)).length;
        const tokLen = normalizeForValueSupport(needle).length;
        if (tokIdx >= span.start && tokIdx + tokLen <= span.end) {
          // Character match found — now run the full occursBounded
          // checks (boundary, party label, negation) starting from
          // this position.  We reproduce the critical checks inline
          // so we can restrict to the span.
          const before = at > 0 ? haystack[at - 1]! : "";
          const after = at + needle.length < haystack.length ? haystack[at + needle.length]! : "";
          const afterPeriod =
            after === "." &&
            (at + needle.length + 1 >= haystack.length ||
              !/[a-z0-9]/.test(haystack[at + needle.length + 1]!));
          if (!/[a-z0-9._%+-]/.test(before) &&
              (afterPeriod || !/[a-z0-9.-]/.test(after))) {
            const tokenIndex = normalizeForValueSupport(haystack.slice(0, at)).length;
            let segStart = 0;
            let ok = false;
            for (const seg of abbreviationMergedSegmentsWithLabels(ref.quote)) {
              if (tokenIndex < segStart + seg.tokens.length) {
                const local = tokenIndex - segStart;
                // Governing label: nearest party or non-party field
                // label before the contact occurrence (review
                // PRR_kwDOVcqe488AAAABiGH-yw).
                let governing: string | undefined;
                let governingIsParty = false;
                let nearestLabel = -1;
                for (const li of seg.labelIndices) {
                  if (li < local && li > nearestLabel) {
                    governing = PARTY_FIELD_FOR_LABEL.get(seg.tokens[li]!);
                    governingIsParty = true;
                    nearestLabel = li;
                  }
                }
                for (const li of seg.conceptLabelIndices) {
                  if (li < local && li > nearestLabel) {
                    governing = "__nonparty__";
                    governingIsParty = false;
                    nearestLabel = li;
                  }
                }
                const partyOk =
                  governing === undefined ||
                  (governingIsParty &&
                    (contactPartyField === undefined ||
                      governing === contactPartyField));
                // Reject a run crossing any field label inside the
                // matched value, including another party's label
                // (review PRR_kwDOVcqe488AAAABiIa9-g).
                const localEnd = local + needleTokens.length;
                let crossOk = true;
                for (const li of seg.conceptLabelIndices) {
                  if (li >= local && li < localEnd) { crossOk = false; break; }
                }
                if (crossOk) {
                  for (const li of seg.labelIndices) {
                    if (li >= local && li < localEnd) { crossOk = false; break; }
                  }
                }
                const negated = local > 0 && isNegatedAt(seg.tokens, local);
                ok = partyOk && crossOk && !negated;
                break;
              }
              segStart += seg.tokens.length;
            }
            if (ok) return true;
          }
        }
        pos = at + 1;
      }
    });
  }

  const valueTokens = normalizeForValueSupport(value);
  if (valueTokens.length === 0) {
    // Short content/literal values (e.g. "LA", "東京") are dropped by the
    // length filter. Fall back to boundary-aware normalized-string
    // containment: the collapsed value must occur inside at least one
    // quote's collapsed string with a real token boundary on both sides.
    const collapsedValue = normalizeForContainmentFallback(value);
    if (collapsedValue.length === 0) return false;
    for (const ref of supportEvidence) {
      if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
      if (labelOccursInText(collapsedValue, normalizeForContainmentFallback(ref.quote))) return true;
    }
    return false;
  }

  // Collect all quote token sequences per evidence / quote.
  const quoteTokenSeqs: string[][] = [];
  for (const ref of supportEvidence) {
    if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
    quoteTokenSeqs.push(normalizeForValueSupport(ref.quote));
  }

  // Collect all quote tokens as a union set for verbatim-membership checks.
  const allQuoteTokens = new Set<string>();
  for (const seq of quoteTokenSeqs) {
    for (const token of seq) seq && allQuoteTokens.add(token);
  }

  // Classify value tokens into numeric and word tokens.
  const valueNumerics = valueTokens.filter((t) => numericRE.test(t));
  const valueWords = valueTokens.filter((t) => !numericRE.test(t));

  // Word tokens: the value's word-token sequence must form a contiguous
  // subsequence in at least one quote, and the matched run must not be
  // negated. Negation is preserved across intervening modifiers, so this
  // closes both "Paid" against "Not paid" and "paid" against "Payment is
  // not yet paid", while a faithfully quoted "not yet paid" value — whose
  // own token sequence includes the negator — still matches.
  if (valueWords.length > 0) {
    let wordMatchOk = false;
    for (const ref of supportEvidence) {
      if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
      const qt = normalizeForValueSupport(ref.quote);
      // Any NON-NEGATED occurrence of the value word sequence in this
      // quote supports the match (review 6452236649): the first
      // occurrence may be negated ("Payment status: Not paid") while a
      // later statement affirms the value ("Payment status: paid").
      // A negated run — a negator before it, allowing intervening
      // modifiers such as "yet" in "not yet paid" — is invalid
      // (negation changes the meaning), but only for that occurrence.
      // When a quote span is available, only occurrences inside the
      // original quote token span are considered (review P2
      // 6568703946): a non-negated occurrence outside the cited text
      // never validates a shortened quote whose cited occurrence is
      // actually negated.  The full token array is searched so
      // negation context (e.g. "not" before the match) is preserved;
      // the span check rejects matches at positions outside the span.
      let matchInSpan = false;
      for (let i = 0; i + valueWords.length <= qt.length; i++) {
        let j = 0;
        while (j < valueWords.length && qt[i + j] === valueWords[j]) j++;
        if (j !== valueWords.length) continue;
        // Span constraint: the match must sit inside the original
        // quote token range.
        if (ref._quoteTokenSpan && !tokenRangeInsideSpan(i, valueWords.length, ref._quoteTokenSpan)) continue;
        // Negation: a negator before this occurrence invalidates it.
        if (i > 0 && isNegatedAt(qt, i)) continue;
        matchInSpan = true;
        break;
      }
      if (!matchInSpan) continue;
      wordMatchOk = true;
      break;
    }
    if (valueNumerics.length === 0) {
      // A textual monetary value carrying its OWN label binds to
      // it (review 6455303629): "Shipping: Free" claimed as
      // total_amount is a shipping fact whatever statement it sits
      // in — the first monetary label word (or compound) inside
      // the value itself governs it, mirroring the numeric path's
      // own-label guard.
      if (MONETARY_FIELDS.has(field)) {
        let ownLabel: string | undefined;
        for (let i = 0; i < valueTokens.length; i++) {
          const t = valueTokens[i]!;
          if (t === "total" && valueTokens[i - 1] === "sub") ownLabel = "subtotal";
          else if (t === "total" && valueTokens[i - 1] === "line") ownLabel = "line_total";
          else if (t === "total" && valueTokens[i - 1] === "item") ownLabel = "line_total";
          else if (t === "price" && valueTokens[i - 1] === "unit") ownLabel = "unit_price";
          else if (MONETARY_LABEL_WORDS[t] !== undefined) ownLabel = MONETARY_LABEL_WORDS[t];
          if (ownLabel !== undefined) break;
        }
        if (ownLabel !== undefined && ownLabel !== field) return false;
      }
      // Word-only values (names and other pure-word fields) are supported
      // ONLY as a complete phrase inside ONE statement: the contiguous,
      // non-negated run must occur within a single statement segment of
      // a single quote (reviews 6451315989, 6451541283, 6451588642).
      // Token membership fabricates values from separate facts sharing
      // a segment ("Blue Mug" from "Seller: Blue Market, Customer: Mug
      // Club."), and even a contiguous run in the whole-quote token
      // stream splices across statement delimiters, which tokenization
      // drops ("red Tote" from "Mug red; Tote blue"; "Blue Customer"
      // from "Seller: Blue; Customer: Mug"). A name is its phrase,
      // stated in one statement, or it is not stated.
      let segmentMatchOk = false;
      if (wordMatchOk) {
        for (const ref of supportEvidence) {
          if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
          // Abbreviation-aware segments (reviews 6451825672,
          // 6451940161): statementSegments splits at every period,
          // dividing faithful abbreviated names ("St. James Merch",
          // "Dr. Jane Smith") mid-phrase; abbreviationMergedSegments
          // rejoins only across abbreviation periods, never across a
          // hard delimiter, so "Co Customer" across "Seller: Co;
          // Customer: Mug" stays a splice, not a name.
          const segments = abbreviationMergedSegmentsWithLabels(ref.quote);
          // Running token offset for quote-span validation
          // (review PRR_kwDOVcqe488AAAABh2YvgA): an occurrence
          // must fall inside the original quote's token range
          // within the expanded statement.
          let segOffset = 0;
          for (let si = 0; si < segments.length; si++) {
            const { tokens: segment, labelIndices, conceptLabelIndices } = segments[si]!;
            // Address continuation lines (review 6457921384): a
            // newline may split a faithful address across segments
            // ("Delivery address: Main Street\nSpringfield").
            // Unlabeled continuation segments — those with no party
            // labels, no statement-concept label, and no other field
            // label of their own — belong to the same address field.
            // Only newline boundaries are crossed (semicolons and
            // periods end the address), and a continuation segment
            // that carries its own numeric data (e.g. "99 items
            // ordered") is a separate statement — not part of the
            // address — so "Delivery address: 12 Main Street\n99
            // items ordered" never certifies "12 Main Street 99".
            let effectiveSegment = segment;
            let effLabelIndices: Set<number> | null = null;
            let effConceptLabelIndices: Set<number> | null = null;
            if (ADDRESS_LIKE_FIELDS.has(field)) {
              let j = si + 1;
              while (j < segments.length) {
                const next = segments[j]!;
                if (next.boundaryBefore !== "newline") break;
                if (
                  next.labelIndices.size > 0 ||
                  next.conceptLabelIndices.size > 0 ||
                  segmentStartsWithStatementConcept(next.tokens)
                ) {
                  break;
                }
                // A continuation segment starting with a numeric
                // token is a separate statement when it also
                // contains word tokens ("99 items ordered",
                // "$5 shipping"); a purely-numeric segment
                // ("90210") is a legitimate address continuation
                // (a postal code on its own line, review
                // PRR_kwDOVcqe488AAAABhoStRQ P2).
                if (
                  NUMERIC_TOKEN_RE.test(next.tokens[0]!) &&
                  next.tokens.some((t) => !NUMERIC_TOKEN_RE.test(t))
                )
                  break;
                j++;
              }
              if (j > si + 1) {
                const joined: string[] = [...segment];
                const joinedLabels = new Set(labelIndices);
                const joinedConceptLabels = new Set(conceptLabelIndices);
                for (let k = si + 1; k < j; k++) {
                  const base = joined.length;
                  joined.push(...segments[k]!.tokens);
                  for (const l of segments[k]!.labelIndices) joinedLabels.add(base + l);
                  for (const l of segments[k]!.conceptLabelIndices) joinedConceptLabels.add(base + l);
                }
                effectiveSegment = joined;
                effLabelIndices = joinedLabels;
                effConceptLabelIndices = joinedConceptLabels;
              }
            }
            // Party-label binding is PER-OCCURRENCE (reviews
            // 6453057363, 6453112323, 6453162865): the occurrence
            // scan below binds each run to its nearest preceding
            // party label. An opening-label veto here would wrongly
            // reject the SECOND party's faithful name in a two-party
            // statement, so there is deliberately no segment-level
            // veto.
            // Same occurrence enumeration within the segment (review
            // 6452236649): a negated first occurrence does not end
            // the search inside this statement either. Each
            // occurrence must ALSO sit under its own party label
            // (review 6453112323): in "Seller: Blue Market, Customer:
            // Mug Club." the Mug Club occurrence is governed by the
            // Customer label, not the statement's opening Seller.
            let occurrenceOk = false;
            for (let start = 0; start + valueWords.length <= effectiveSegment.length; start++) {
              let run = true;
              for (let k = 0; k < valueWords.length; k++) {
                if (effectiveSegment[start + k] !== valueWords[k]) {
                  run = false;
                  break;
                }
              }
              if (!run) continue;
              if (start > 0 && isNegatedAt(effectiveSegment, start)) continue;
              const labels = effLabelIndices ?? labelIndices;
              const conceptLabels = effConceptLabelIndices ?? conceptLabelIndices;
              if (!partyOccurrenceOk(field, effectiveSegment, labels, conceptLabels, start, valueWords.length)) continue;
              if (!conceptOk(field, effectiveSegment, start, valueWords.length, conceptLabels, labels)) continue;
              // Textual monetary values bind to their governing
              // label too (review 6455121378): "Free" is a stated
              // amount, and "Shipping: Free" claimed as total_amount
              // transfers another field's fact exactly like a
              // numeric amount would. The segment-local
              // existence-negation veto applies here as at the
              // numeric gate (review 6455408875): an explicitly
              // absent concept ("Subtotal is not yet provided,
              // amount due: Free") rejects its own field.
              if (MONETARY_FIELDS.has(field)) {
                if (statementNegatesField(effectiveSegment, field)) continue;
                const labelField =
                  monetaryLabelForNumeric(effectiveSegment, start) ??
                  monetaryLabelAfterNumeric(effectiveSegment, start);
                if (labelField !== undefined && labelField !== field) continue;
              }
              // Quote-span validation (review
              // PRR_kwDOVcqe488AAAABh2YvgA): only occurrences
              // whose tokens fall inside the original selected
              // quote's token range are valid governing-context
              // support.  An occurrence in another part of the
              // expanded statement certifies the WRONG cited text.
              if (ref._quoteTokenSpan) {
                if (!tokenRangeInsideSpan(segOffset + start, valueWords.length, ref._quoteTokenSpan)) continue;
              }
              occurrenceOk = true;
              break;
            }
            if (!occurrenceOk) {
              segOffset += effectiveSegment.length;
              // Skip over merged address-continuation segments so the
              // outer loop advances correctly.  Do NOT add
              // next.tokens.length to segOffset: effectiveSegment
              // already includes the merged continuation tokens
              // (review PRR_kwDOVcqe487LKNxV).
              if (ADDRESS_LIKE_FIELDS.has(field)) {
                let j = si + 1;
                while (j < segments.length) {
                  const next = segments[j]!;
                  if (next.boundaryBefore !== "newline") break;
                  if (next.labelIndices.size > 0 || next.conceptLabelIndices.size > 0 || segmentStartsWithStatementConcept(next.tokens)) break;
                  if (NUMERIC_TOKEN_RE.test(next.tokens[0]!) && next.tokens.some((t) => !NUMERIC_TOKEN_RE.test(t))) break;
                  j++;
                }
                if (j > si + 1) si = j - 1; // outer for will increment past merged
              }
              continue;
            }
            segmentMatchOk = true;
            break;
          }
          if (segmentMatchOk) break;
        }
      }
      // The single-statement requirement binds NAME-like fields
      // (review 6454894757): party names and other *_name values
      // must be stated as one phrase in one statement — that is
      // what stops cross-statement name splices. Free-text fields
      // (notes and the like) are faithful transcriptions whose
      // value legitimately spans a semicolon inside its own quote
      // ("Gift wrap requested; include a handwritten card"); for
      // them the quote-level contiguous non-negated run
      // (wordMatchOk) is the support, exactly as quoted.
      const nameLikeField =
        PARTY_FIELDS.has(field) || field.endsWith("_name") || field === "payment_status";
      // Monetary fields require the segment result too (review
      // 6455198181): the label guard for textual amounts lives in
      // the segment loop, so a monetary field may not fall through
      // on the quote-level run alone.
      const segmentRequired =
        nameLikeField || MONETARY_FIELDS.has(field) || CONCEPT_GOVERNED_FIELDS.has(field);
      if (segmentRequired && !segmentMatchOk) return false;
      if (!segmentRequired && !wordMatchOk) return false;
    }
    if (!wordMatchOk) {
      // Fallback (R4): the verbatim-phrase attempt above (the complete
      // word sequence as one contiguous, non-negated run in a single
      // quote) has failed. Token membership may then support the value
      // ONLY when every distinct word token co-occurs within ONE
      // statement segment of ONE quote, each with a non-negated
      // occurrence in that segment. Independent membership across the
      // quote union is NOT support: it fabricated "Blue Mug" from
      // "Seller: Blue Market. Customer: Mug Club.", joining a word from
      // one statement with a word from an unrelated statement. Values
      // whose words are spread across segments or quotes fail here.
      // Short tokens (< 3 chars) keep the boundary-aware containment
      // check, scoped to the same single segment's text. Word-only
      // values never reach this fallback (see above); the joint
      // word+numeric binding below is the guard for mixed values.
      let segmentOk = false;
      // Complete-run pre-check (review 6452447017): a faithful
      // transcription whose complete token sequence — words and
      // numerics interleaved exactly as written — occurs as one
      // contiguous run inside ONE merged segment is supported even
      // when the value itself retains a negative qualifier ("St.
      // James Mug 3 no print $10 $30"): the per-word negation check
      // below would reject "print" for following the value's OWN
      // "no", although the run as a whole is not negated (nothing
      // negates its start). Claims that OMIT the qualifier still
      // fail: their shorter sequence's run is a different run, and
      // the co-occurrence check below still applies to them.
      for (const ref of supportEvidence) {
        if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
        let segOffsetFallback = 0;
        for (const seg of abbreviationMergedSegments(ref.quote)) {
          const at = findContiguousSubsequence(seg, valueTokens);
          if (at < 0) { segOffsetFallback += seg.length; continue; }
          if (at > 0 && isNegatedAt(seg, at)) { segOffsetFallback += seg.length; continue; }
          // Quote-span validation (review
          // PRR_kwDOVcqe488AAAABh2YvgA).
          if (ref._quoteTokenSpan &&
              !tokenRangeInsideSpan(segOffsetFallback + at, valueTokens.length, ref._quoteTokenSpan)) {
            segOffsetFallback += seg.length;
            continue;
          }
          segmentOk = true;
          break;
        }
        if (segmentOk) break;
      }
      for (const ref of supportEvidence) {
        if (segmentOk) break;
        if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
        // Abbreviation-aware segments (review 6452360117): the
        // fallback must not split "St." from "James" either — a
        // faithful mixed item line ("St. James Mug 3 red $10 $30",
        // quantity between description words) has all its words in
        // ONE merged segment. Merged segments never cross a hard
        // delimiter, so the cross-statement protection is unchanged.
        // The segment text for short-token containment is the merged
        // segment's tokens rejoined.
        let segOffsetFallback2 = 0;
        for (const segment of abbreviationMergedSegments(ref.quote)) {
          const segmentText = segment.join(" ");
          let allInSegment = true;
          for (const word of [...new Set(valueWords)]) {
            if (word.length >= 3) {
              let wordOk = false;
              for (let i = 0; i < segment.length; i++) {
                if (segment[i] !== word) continue;
                if (i > 0 && isNegatedAt(segment, i)) continue;
                // Quote-span validation (review
                // PRR_kwDOVcqe488AAAABh2YvgA): each word must
                // fall inside the original quote's token range.
                if (ref._quoteTokenSpan &&
                    !tokenRangeInsideSpan(segOffsetFallback2 + i, 1, ref._quoteTokenSpan)) continue;
                wordOk = true;
                break;
              }
              if (!wordOk) { allInSegment = false; break; }
            } else {
              const collapsedWord = normalizeForContainmentFallback(word);
              if (collapsedWord.length === 0) continue;
              if (!labelOccursInText(collapsedWord, normalizeForContainmentFallback(segmentText))) { allInSegment = false; break; }
            }
          }
          if (allInSegment) { segmentOk = true; break; }
          segOffsetFallback2 += segment.length;
        }
        if (segmentOk) break;
      }
      if (!segmentOk) return false;
    }
  }

  // Joint word+numeric binding (including numeric-only): every item
  // value — whether it carries words, numerics, or both — must be
  // supported as a complete, single-segment transcription of one
  // item/fact. Without this, "Mug blue 3 $10 $30" accepted against
  // "Mug red 3 $10 $30; Tote blue 2 $5 $10", and the numeric-only
  // "3 $5 $10" accepted against the same quote (quantity from the mug,
  // prices from the tote — no item line states those figures together).
  if (valueNumerics.length > 0) {
    let jointOk = false;
    // Faithful contiguous transcription (non-item fields only): the
    // value's complete token sequence occurs verbatim as one
    // contiguous, non-negated run inside ONE abbreviation-merged
    // statement segment. Segmentation splits on ". " and breaks
    // address abbreviations such as "St." in "12 St. James Street";
    // the merged segments rejoin exactly those abbreviation periods,
    // so the faithful address still matches — but the run may never
    // cross a hard delimiter (review 6452097696): the whole-quote
    // token stream drops semicolons/newlines, which let
    // "12 Main Street 99" borrow the 99 from "99 items ordered"
    // across a "; ". The `items` binding below is deliberately
    // unchanged: item claims get no exception in any case.
    // Monetary binding for mixed values (review 6455813271): the
    // complete-value run itself must sit under the claimed field's
    // label — the numeric gate's independent occurrence retry may
    // not certify a run from a different statement ("Estimated
    // $60.00" occurs only under Subtotal; the equal total amount
    // elsewhere never says "Estimated").
    const monetaryRunOk = (seg: string[], runStart: number): boolean => {
      if (!MONETARY_FIELDS.has(field)) return true;
      if (statementNegatesField(seg, field)) return false;
      let lastNumeric = -1;
      for (let k = 0; k < valueTokens.length; k++) {
        if (NUMERIC_TOKEN_RE.test(valueTokens[k]!)) lastNumeric = runStart + k;
      }
      if (lastNumeric < 0) return true;
      // A separated minus binds the run's amount too (review
      // 6455970015).
      {
        let firstNumeric = -1;
        for (let k = 0; k < valueTokens.length; k++) {
          if (NUMERIC_TOKEN_RE.test(valueTokens[k]!)) {
            firstNumeric = runStart + k;
            break;
          }
        }
        const valueFirstNumericIdx = firstNumeric - runStart;
        const signRetained =
          valueTokens[valueFirstNumericIdx]!.startsWith("-") ||
          valueTokens[valueFirstNumericIdx]!.startsWith("$-") ||
          (valueFirstNumericIdx > 0 &&
            valueTokens[valueFirstNumericIdx - 1] === "-");
        if (firstNumeric > 0 && seg[firstNumeric - 1] === "-" && !signRetained) {
          return false;
        }
      }
      const labelField =
        monetaryLabelForNumeric(seg, lastNumeric) ??
        monetaryLabelAfterNumeric(seg, lastNumeric);
      return labelField === undefined || labelField === field;
    };
    if (field !== "items") {
      for (const ref of supportEvidence) {
        if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
        const segments = abbreviationMergedSegmentsWithLabels(ref.quote);
        // Running token offset for quote-span validation
        // (review PRR_kwDOVcqe488AAAABh2YvgA).
        let segOffsetNumeric = 0;
        for (let si = 0; si < segments.length; si++) {
          const { tokens: seg, labelIndices, conceptLabelIndices, boundaryBefore: _bnd } = segments[si]!;
          // Address continuation lines for numeric-bearing values
          // (review 6457921384 second pass): the word-only path
          // already merges unlabeled continuation segments for
          // address-like fields; the joint word+numeric path must
          // apply the same rule so that "12 Main Street\nSpringfield"
          // is not rejected (its numeric "12" routes it here, and
          // without continuation the four-token value spans two
          // segments and matches neither alone). The same safety
          // rules apply: only newline boundaries, no field labels,
          // and no numeric-bearing continuation segments.
          let effSeg = seg;
          let effLabels = labelIndices;
          let effConceptLabels = conceptLabelIndices;
          if (ADDRESS_LIKE_FIELDS.has(field)) {
            let j = si + 1;
            while (j < segments.length) {
              const next = segments[j]!;
              if (next.boundaryBefore !== "newline") break;
              if (
                next.labelIndices.size > 0 ||
                next.conceptLabelIndices.size > 0 ||
                segmentStartsWithStatementConcept(next.tokens)
              ) {
                break;
              }
              // A continuation segment starting with a numeric
              // token is a separate statement when it also
              // contains word tokens ("99 items ordered",
              // "$5 shipping"); a purely-numeric segment
              // ("90210") is a legitimate address continuation
              // (a postal code on its own line, review
              // PRR_kwDOVcqe488AAAABhoStRQ P2).
              if (
                NUMERIC_TOKEN_RE.test(next.tokens[0]!) &&
                next.tokens.some((t) => !NUMERIC_TOKEN_RE.test(t))
              )
                break;
              j++;
            }
            if (j > si + 1) {
              const joined: string[] = [...seg];
              const joinedLabels = new Set(labelIndices);
              const joinedConceptLabels = new Set(conceptLabelIndices);
              for (let k = si + 1; k < j; k++) {
                const base = joined.length;
                joined.push(...segments[k]!.tokens);
                for (const l of segments[k]!.labelIndices) joinedLabels.add(base + l);
                for (const l of segments[k]!.conceptLabelIndices) joinedConceptLabels.add(base + l);
              }
              effSeg = joined;
              effLabels = joinedLabels;
              effConceptLabels = joinedConceptLabels;
            }
          }
          const verbatimAt = findContiguousSubsequence(effSeg, valueTokens);
          if (
            verbatimAt >= 0 &&
            !(verbatimAt > 0 && isNegatedAt(effSeg, verbatimAt)) &&
            partyOccurrenceOk(field, effSeg, effLabels, effConceptLabels, verbatimAt, valueTokens.length) &&
            conceptOk(field, effSeg, verbatimAt, valueTokens.length, effConceptLabels, effLabels) &&
            monetaryRunOk(effSeg, verbatimAt)
          ) {
            // Quote-span validation (review
            // PRR_kwDOVcqe488AAAABh2YvgA): verify the match
            // falls inside the original selected quote's token
            // range in the expanded statement.
            if (ref._quoteTokenSpan) {
              if (!tokenRangeInsideSpan(segOffsetNumeric + verbatimAt, valueTokens.length, ref._quoteTokenSpan)) {
                // Continue scanning this segment for another
                // occurrence that does land inside the span.
                for (let retryAt = verbatimAt + 1; retryAt + valueTokens.length <= effSeg.length; retryAt++) {
                  if (effSeg[retryAt] !== valueTokens[0]) continue;
                  let run = true;
                  for (let k = 1; k < valueTokens.length; k++) {
                    if (effSeg[retryAt + k] !== valueTokens[k]) { run = false; break; }
                  }
                  if (!run) continue;
                  if (retryAt > 0 && isNegatedAt(effSeg, retryAt)) continue;
                  if (!tokenRangeInsideSpan(segOffsetNumeric + retryAt, valueTokens.length, ref._quoteTokenSpan)) continue;
                  if (!partyOccurrenceOk(field, effSeg, effLabels, effConceptLabels, retryAt, valueTokens.length)) continue;
                  if (!conceptOk(field, effSeg, retryAt, valueTokens.length, effConceptLabels, effLabels)) continue;
                  if (!monetaryRunOk(effSeg, retryAt)) continue;
                  jointOk = true;
                  break;
                }
              } else {
                jointOk = true;
              }
            } else {
              jointOk = true;
            }
            if (jointOk) break;
          }
          // Advance segment offset.
          segOffsetNumeric += effSeg.length;
          // Skip merged address-continuation segments past the outer
          // loop.  Do NOT add next.tokens.length to segOffsetNumeric:
          // effSeg already includes the merged continuation tokens
          // (review PRR_kwDOVcqe487LKNxV).
          if (ADDRESS_LIKE_FIELDS.has(field)) {
            let j = si + 1;
            while (j < segments.length) {
              const next = segments[j]!;
              if (next.boundaryBefore !== "newline") break;
              if (next.labelIndices.size > 0 || next.conceptLabelIndices.size > 0 || segmentStartsWithStatementConcept(next.tokens)) break;
              if (NUMERIC_TOKEN_RE.test(next.tokens[0]!) && next.tokens.some((t) => !NUMERIC_TOKEN_RE.test(t))) break;
              j++;
            }
            if (j > si + 1) si = j - 1;
          }
        }
        if (jointOk) break;
      }
    }
    for (const ref of supportEvidence) {
      if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
      // Abbreviation-aware segments (review 6452302453): a faithful
      // item line containing "St." is one item line; merged segments
      // rejoin only abbreviation periods, never hard delimiters, so
      // cross-item splices stay rejected.
      let segOffsetJoint = 0;
      for (const { tokens: segment, labelIndices, conceptLabelIndices } of abbreviationMergedSegmentsWithLabels(ref.quote)) {
        // The value's COMPLETE token sequence — words and numerics
        // interleaved exactly as written — must occur as one contiguous,
        // non-negated run inside this single segment: the complete
        // transcription of one item/fact (review 6451437323). Matching
        // the words and the numeric subsequence independently within
        // the segment still transferred another item's numerics to the
        // matched words: "Mug red 2 $5 $10" passed against "Mug red 3
        // $10 $30, Tote blue 2 $5 $10" (the mug's words, the tote's
        // numbers). Bag membership was removed for the same reason in
        // review 6451382743 ("Mug blue 3 $10 $30"; "Blue Mug 3"). A
        // value whose parts are merely co-present in a segment is not
        // stated by that segment.
        for (let start = 0; start + valueTokens.length <= segment.length; start++) {
          if (segment[start] !== valueTokens[0]) continue;
          let run = true;
          for (let k = 1; k < valueTokens.length; k++) {
            if (segment[start + k] !== valueTokens[k]) {
              run = false;
              break;
            }
          }
          if (!run) continue;
          if (start > 0 && isNegatedAt(segment, start)) continue;
          if (!partyOccurrenceOk(field, segment, labelIndices, conceptLabelIndices, start, valueTokens.length)) continue;
          if (!conceptOk(field, segment, start, valueTokens.length, conceptLabelIndices, labelIndices)) continue;
          if (!monetaryRunOk(segment, start)) continue;
          // Quote-span validation (review
          // PRR_kwDOVcqe488AAAABh2YvgA).
          if (ref._quoteTokenSpan) {
            if (!tokenRangeInsideSpan(segOffsetJoint + start, valueTokens.length, ref._quoteTokenSpan)) continue;
          }
          jointOk = true;
          break;
        }
        if (jointOk) break;
        segOffsetJoint += segment.length;
      }
      if (jointOk) break;
    }
    if (!jointOk) return false;
  }

  // Word-only items values: the same one-item binding (review
  // 6451541283). A word-only `items` value ("red Tote") carries no
  // numerics, so the joint gate above does not run, and the word branch
  // matches against the whole normalized quote — splicing the variant
  // of one item line onto the description of another ("Mug red; Tote
  // blue"). A word-only items value is supported only as one
  // contiguous, non-negated run of its complete token sequence inside
  // a single statement segment.
  if (field === "items" && valueNumerics.length === 0 && valueWords.length > 0) {
    let runOk = false;
    for (const ref of supportEvidence) {
      if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
      let segOffsetItems = 0;
      for (const segment of abbreviationMergedSegments(ref.quote)) {
        for (let start = 0; start + valueTokens.length <= segment.length; start++) {
          if (segment[start] !== valueTokens[0]) continue;
          let run = true;
          for (let k = 1; k < valueTokens.length; k++) {
            if (segment[start + k] !== valueTokens[k]) {
              run = false;
              break;
            }
          }
          if (!run) continue;
          if (start > 0 && isNegatedAt(segment, start)) continue;
          // Quote-span validation (review
          // PRR_kwDOVcqe488AAAABh2YvgA).
          if (ref._quoteTokenSpan) {
            if (!tokenRangeInsideSpan(segOffsetItems + start, valueTokens.length, ref._quoteTokenSpan)) continue;
          }
          runOk = true;
          break;
        }
        if (runOk) break;
        segOffsetItems += segment.length;
      }
      if (runOk) break;
    }
    if (!runOk) return false;
  }

  // Numeric tokens: every numeric from the value must appear verbatim in
  // a quote (including its currency/sign prefix and grouping commas),
  // AND the sequence of the full normalized numeric tokens must be a
  // subsequence of their order in at least one quote. Additionally, when
  // the claimed field is a monetary field, the matched numeric must not
  // be governed by a label word for a *different* monetary concept
  // (see monetaryLabelForNumeric).
  if (valueNumerics.length > 0) {
    // The value's OWN label binds first (review 6452651286): when the
    // claimed value itself carries a monetary label ("Subtotal (US
    // dollars): $60.00" claimed as total_amount), that label governs
    // the value — the quote-side occurrence search may not wander to
    // a different, equal amount under the claimed field's label and
    // certify the value from an occurrence that does not state it.
    if (MONETARY_FIELDS.has(field)) {
      let lastNumericIdx = -1;
      for (let i = 0; i < valueTokens.length; i++) {
        if (numericRE.test(valueTokens[i]!)) lastNumericIdx = i;
      }
      if (lastNumericIdx >= 0) {
        const ownLabel =
          monetaryLabelForNumeric(valueTokens, lastNumericIdx) ??
          monetaryLabelAfterNumeric(valueTokens, lastNumericIdx);
        if (ownLabel !== undefined && ownLabel !== field) return false;
      }
    }
    const distinctNumerics = [...new Set(valueNumerics)];
    for (const num of distinctNumerics) {
      if (!allQuoteTokens.has(num)) return false;
    }

    const quoteNumericSeqs: { tokens: string[]; fullSeq: string[]; fullIndices: number[] }[] = [];
    const quoteTextsForSeqs: string[] = [];
    {
      let seqIdx = 0;
      for (const ref of supportEvidence) {
        if (blocks.get(ref.evidence_id)?.get(ref.block_id) === undefined) continue;
        const qt = quoteTokenSeqs[seqIdx++]!;
        const qn: string[] = [];
        const indices: number[] = [];
        for (let i = 0; i < qt.length; i++) {
          if (numericRE.test(qt[i]!)) {
            qn.push(qt[i]!);
            indices.push(i);
          }
        }
        quoteNumericSeqs.push({ tokens: qn, fullSeq: qt, fullIndices: indices });
        quoteTextsForSeqs.push(ref.quote);
      }
    }
    // Mixed values (words + numerics) are certified by the JOINT
    // occurrence alone (review 6455813271): the complete run
    // contains every numeric verbatim, in place, under its own
    // label — the independent subsequence search may not re-certify
    // the numerics from a different occurrence.
    let subseqOk = valueWords.length > 0;
    for (let qnIdx = 0; qnIdx < quoteNumericSeqs.length && !subseqOk; qnIdx++) {
      const qn = quoteNumericSeqs[qnIdx]!;
      // Try successive starting positions (review 6452182390): a
      // greedy first-occurrence match governed by ANOTHER field's
      // label must not end the search — a later occurrence of the
      // same amount may be governed by the claimed field ("Subtotal:
      // $60.00; Total: $60.00" states the total as well). On a label
      // failure the scan retries from just after the failed attempt's
      // first matched token; the label check always binds to the
      // occurrence the successful attempt actually used.
      for (let startQi = 0; startQi < qn.tokens.length && !subseqOk; startQi++) {
        let qi = startQi;
        let matchedCount = 0;
        let firstQi = -1;
        let firstFullIdx = -1;
        let lastMatchedFullIndex = -1;
        for (const n of valueNumerics) {
          while (qi < qn.tokens.length && qn.tokens[qi] !== n) qi++;
          if (qi >= qn.tokens.length) break;
          if (firstQi < 0) { firstQi = qi; firstFullIdx = qn.fullIndices[qi]!; }
          lastMatchedFullIndex = qn.fullIndices[qi]!;
          qi++;
          matchedCount++;
        }
        // The subsequence match must be COMPLETE: every numeric in the
        // value matched, in order. A partial match — some numerics matched
        // before the scan ran off the end — is not support: it would accept
        // a value whose numerics merely exist in the quote in a different
        // order (e.g. "Mug $30 $10 3" against "Mug 3 $10 $30"), letting
        // quantity, unit price, and line total be exchanged.
        if (matchedCount === valueNumerics.length && matchedCount > 0) {
          // Field-label check: if the claimed field is a monetary field,
          // the numeric actually matched in the quote must not be governed
          // by a label for a different monetary concept. The label is
          // resolved across ordinary modifiers ("amount", "due"), so
          // "Subtotal amount: $60.00" does not support total_amount while
          // "Total amount: $60.00" and "Shipping amount: $12.00" support
          // their own fields.
          if (MONETARY_FIELDS.has(field) && lastMatchedFullIndex >= 0) {
            // An explicitly ABSENT concept rejects its own field
            // outright (review 6454593946), whatever label (or
            // lack of one) governs the amount — scoped to the
            // STATEMENT containing the matched occurrence (review
            // 6454693415): an earlier statement's absent subtotal
            // must not veto a later statement's stated one
            // ("Subtotal is not provided; Corrected subtotal:
            // $60.00").
            // Both the negation veto and the label resolution are
            // scoped to the matched occurrence's own STATEMENT
            // (reviews 6454693415, 6454968161): the whole-quote
            // token stream drops statement boundaries, so a label
            // from an unrelated preceding statement ("Shipping is
            // not charged; $60.00 (total)") must not govern this
            // amount.
            const quoteText = quoteTextsForSeqs[qnIdx] ?? "";
            let segStart = 0;
            let containing: string[] = qn.fullSeq;
            for (const seg of abbreviationMergedSegments(quoteText)) {
              if (lastMatchedFullIndex < segStart + seg.length) {
                containing = seg;
                break;
              }
              segStart += seg.length;
            }
            const localIdx = lastMatchedFullIndex - segStart;
            if (statementNegatesField(containing, field)) {
              startQi = firstQi; // for-loop increment moves past it
              continue;
            }
            const labelField =
              monetaryLabelForNumeric(containing, localIdx) ??
              monetaryLabelAfterNumeric(containing, localIdx);
            if (labelField !== undefined && labelField !== field) {
              startQi = firstQi; // for-loop increment moves past it
              continue;
            }
            // Cross-quote label check (review 645...): an unlabeled
            // numeric match in one quote must not override a
            // contradicting label in another evidence quote for the
            // same claim. If any other quote carries the same numeric
            // governed by a different monetary label, the claim is
            // not supported — the labeled quote states a different
            // field's fact, and the unlabeled one proves nothing
            // about the claimed field.
            if (
              MONETARY_FIELDS.has(field) &&
              labelField === undefined &&
              matchedCount > 0
            ) {
              let otherLabelOk = true;
              for (let oi = 0; oi < quoteNumericSeqs.length && otherLabelOk; oi++) {
                const oqn = quoteNumericSeqs[oi]!;
                const oQuoteText = quoteTextsForSeqs[oi] ?? "";
                // Enumerate every matching occurrence of the value's
                // numeric subsequence in every quote including the
                // candidate's own (reviews
                // PRR_kwDOVcqe488AAAABhtVmcQ and
                // PRR_kwDOVcqe488AAAABhu0-3w): the first occurrence
                // may be unlabeled and hide a later occurrence that
                // carries a different monetary label — whether in
                // another quote or in the same quote. If ANY matching
                // occurrence is governed by a label for a different
                // field, the unlabeled candidate cannot prove the
                // claimed field.
                for (let oStart = 0; oStart < oqn.tokens.length && otherLabelOk; ) {
                  let om = 0;
                  let oQi = oStart;
                  let oLastIdx = -1;
                  for (const n of valueNumerics) {
                    while (oQi < oqn.tokens.length && oqn.tokens[oQi] !== n) oQi++;
                    if (oQi >= oqn.tokens.length) break;
                    oLastIdx = oqn.fullIndices[oQi]!;
                    oQi++;
                    om++;
                  }
                  if (om !== valueNumerics.length) break;
                  let oSegStart = 0;
                  let oContaining: string[] = oqn.fullSeq;
                  for (const oSeg of abbreviationMergedSegments(oQuoteText)) {
                    if (oLastIdx < oSegStart + oSeg.length) {
                      oContaining = oSeg;
                      break;
                    }
                    oSegStart += oSeg.length;
                  }
                  const oLocalIdx = oLastIdx - oSegStart;
                  const oLabel =
                    monetaryLabelForNumeric(oContaining, oLocalIdx) ??
                    monetaryLabelAfterNumeric(oContaining, oLocalIdx);
                  if (oLabel !== undefined && oLabel !== field) {
                    otherLabelOk = false;
                  }
                  // Advance past this occurrence's first matched
                  // numeric to keep searching for later occurrences
                  // of the same subsequence in this quote.
                  oStart = oStart + 1;
                }
              }
              if (!otherLabelOk) {
                startQi = firstQi;
                continue;
              }
            }
            // A separated minus binds its amount (review
            // 6455970015): "Total: - $60.00" states a NEGATIVE
            // amount — an unsigned value may not certify from an
            // occurrence immediately preceded by a "-" token.
            {
              const firstValueNumeric = valueNumerics[0]!;
              // A sign RETAINED in the value's own tokens ("-"
              // as its own token before the first numeric, or
              // attached) is a faithful signed transcription
              // (review 6456325470); only an OMITTED sign rejects.
              const firstNumericValueIdx = valueTokens.findIndex((t) =>
                NUMERIC_TOKEN_RE.test(t),
              );
              const signRetained =
                firstValueNumeric.startsWith("-") ||
                firstValueNumeric.startsWith("$-") ||
                (firstNumericValueIdx > 0 &&
                  valueTokens[firstNumericValueIdx - 1] === "-");
              if (!signRetained && qn.fullSeq[firstFullIdx - 1] === "-") {
                startQi = firstQi; // for-loop increment moves past it
                continue;
              }
            }
          }
          // Quote-span validation (review
          // PRR_kwDOVcqe488AAAABh2YvgA): the matched numeric
          // subsequence must fall inside the original selected
          // quote's token range within the expanded statement.
          {
            const spanRef = supportEvidence[qnIdx];
            if (spanRef?._quoteTokenSpan && !tokenRangeInsideSpan(firstFullIdx, 1, spanRef._quoteTokenSpan)) {
              startQi = firstQi; // for-loop increment moves past it
              continue;
            }
          }
          subseqOk = true;
        }
      }
      if (subseqOk) break;
    }
    if (!subseqOk) return false;
  }

  return valueTokens.length > 0;
}

/** True when `needle` occurs contiguously in `haystack` at at least
 *  one position whose run is NOT negated (review 6452236649). The
 *  first occurrence may be the negated one ("Payment status: Not
 *  paid; Payment status: paid") — later occurrences must be searched
 *  before the value is rejected; rejection stands only when every
 *  occurrence is negated. */
function hasNonNegatedOccurrence(haystack: string[], needle: string[]): boolean {
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    let j = 0;
    while (j < needle.length && haystack[i + j] === needle[j]) j++;
    if (j !== needle.length) continue;
    if (i > 0 && isNegatedAt(haystack, i)) continue;
    return true;
  }
  return false;
}

/** Returns the start index of `needle` as a contiguous subsequence of
 *  `haystack`, or -1 if not found. */
function findContiguousSubsequence(haystack: string[], needle: string[]): number {
  if (needle.length === 0 || needle.length > haystack.length) return -1;
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    let j = 0;
    while (j < needle.length && haystack[i + j] === needle[j]) j++;
    if (j === needle.length) return i;
  }
  return -1;
}
