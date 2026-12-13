/**
 * Types for match.explain.v1.
 *
 * These interfaces mirror the canonical JSON Schemas under
 * contracts/tasks/match.explain.v1/. The schemas are authoritative: values
 * only acquire these types through the compiled AJV validators in
 * ./schemas.ts (type guards), never through casts.
 *
 * match.explain.v1 explains matches a caller has ALREADY selected and
 * ranked. It never selects, re-ranks, scores or verifies a match: the
 * supplied order is the output order, enforced by the service.
 */

export const EXPLANATION_ASPECTS = [
  "fit_to_need",
  "supplied_features",
  "availability",
  "cost",
  "location",
  "eligibility",
  "schedule",
  "other",
] as const;
export type ExplanationAspect = (typeof EXPLANATION_ASPECTS)[number];

export type SourceKind =
  | "provider_material"
  | "government_material"
  | "community_submission"
  | "third_party_material"
  | "documented_verification";

export type OriginKind =
  | "provider_publication"
  | "government_publication"
  | "community_contribution"
  | "third_party_publication"
  | "documented_verification";

export const SOURCE_ORIGIN_PAIRS: Readonly<Record<SourceKind, OriginKind>> = {
  provider_material: "provider_publication",
  government_material: "government_publication",
  community_submission: "community_contribution",
  third_party_material: "third_party_publication",
  documented_verification: "documented_verification",
};

export interface PreparationEvent {
  event_ref: string;
  operation:
    | "html_to_text"
    | "document_text_extraction"
    | "ocr"
    | "redaction"
    | "translation"
    | "normalization"
    | "segmentation";
  performed_at: string;
  performed_by_ref: string;
  implementation_ref: string;
  input_artifact_refs: string[];
  output_artifact_ref: string;
}

export interface Provenance {
  record_ref: string;
  origin_kind: OriginKind;
  contribution_ref?: string;
  collected_by_ref: string;
  collection_method:
    | "http_fetch"
    | "api_import"
    | "file_upload"
    | "community_form"
    | "manual_entry"
    | "documented_contact";
  verification_state:
    | "unreviewed"
    | "partially_verified"
    | "verified"
    | "disputed"
    | "rejected";
  verification_event_ref?: string;
  rights_record_ref: string;
  handling_policy_ref: string;
  preparation: PreparationEvent[];
}

export interface EvidenceBlock {
  block_id: string;
  text: string;
}

export interface EvidenceSource {
  evidence_id: string;
  source_ref: string;
  source_kind: SourceKind;
  source_url?: string;
  published_at?: string;
  observed_at?: string;
  retrieved_at: string;
  language_hint?: string;
  content_sha256: string;
  blocks: EvidenceBlock[];
  provenance: Provenance;
}

/** One caller-supplied match. `rank` is the caller's ranking, carried, never recomputed. */
export interface SuppliedMatch {
  match_id: string;
  rank: number;
  title: string;
  supplied_features: string[];
  evidence: EvidenceSource[];
}

/**
 * Governance keeps three roles distinct, and the contract fails closed if
 * any is missing:
 * - `provider_ref` — who supplied the match records to the caller;
 * - `subject_refs` — who or what the match records are about;
 * - `viewer_refs` — who may view the explanations.
 * `consent` records the basis relied on and the use that was disclosed.
 * Governance values are enforced by the service before inference and are
 * never sent to the model.
 */
export interface Governance {
  provider_ref: string;
  subject_refs: string[];
  viewer_refs: string[];
  consent: {
    basis:
      | "public_document"
      | "provider_consent"
      | "subject_consent"
      | "organizational_authority";
    disclosed_use: string;
    recorded_at?: string;
  };
}

export interface MatchExplainInput {
  contract_version: "1.0";
  request_id: string;
  need: { statement: string };
  matches: SuppliedMatch[];
  governance: Governance;
}

export type AbstentionReason =
  | "insufficient_evidence"
  | "unsupported_language"
  | "outside_task_scope";

export interface EvidenceReference {
  evidence_id: string;
  block_id: string;
  quote: string;
}

export interface ModelStatement {
  statement_id: string;
  aspect: ExplanationAspect;
  text: string;
  assertion_kind: "source_statement" | "reported_experience";
  evidence: EvidenceReference[];
}

export interface UnknownAspect {
  aspect: ExplanationAspect;
  reason: "not_stated" | "ambiguous" | "unreadable";
}

export interface ModelExplanation {
  match_id: string;
  statements: ModelStatement[];
  unknowns: UnknownAspect[];
}

export type ReviewFlagCode =
  | "possible_personal_data"
  | "possible_confidential_location"
  | "instruction_like_source_text"
  | "possible_unsupported_claim";

export interface ModelReviewFlag {
  code: ReviewFlagCode;
  evidence: EvidenceReference[];
}

/** What the model is allowed to return (output.schema.json). */
export interface MatchExplainOutput {
  contract_version: "1.0";
  outcome: "explained" | "abstained";
  abstention_reason: AbstentionReason | null;
  explanations: ModelExplanation[];
  review_flags: ModelReviewFlag[];
}

/** UTF-16 code-unit span, exclusive end, into the exact model-visible block text. */
export interface QuoteSpan {
  start: number;
  end: number;
  unit: "utf16_code_unit";
}

export interface SpannedEvidenceReference extends EvidenceReference {
  span: QuoteSpan;
}

export interface ResultStatement extends Omit<ModelStatement, "evidence"> {
  evidence: SpannedEvidenceReference[];
}

export interface ResultExplanation {
  match_id: string;
  statements: ResultStatement[];
  unknowns: UnknownAspect[];
}

export interface ResultReviewFlag {
  code: ReviewFlagCode;
  evidence: SpannedEvidenceReference[];
}

export interface AdapterDescriptor {
  adapter_id: string;
  model_ref: string;
  mock: boolean;
}

export interface ExecutionReceipt {
  prompt_package: string;
  prompt_digest: string;
  input_schema_digest: string;
  output_schema_digest: string;
  input_digest: string;
  adapter: AdapterDescriptor;
  finish_reason: "stop";
  attempts: 1;
  usage: {
    input_tokens: number | "unknown";
    output_tokens: number | "unknown";
  };
  validation: {
    input_schema: "passed";
    output_schema: "passed";
    evidence_references: "passed";
    evidence_quotes: "passed";
    match_coverage: "passed";
    order_preservation: "passed";
    claim_integrity: "passed";
  };
}

/** Envelope SUZI returns (result.schema.json). Explanations are in supplied order. */
export interface MatchExplainResultData {
  contract_version: "1.0";
  task: "match.explain.v1";
  request_id: string;
  outcome: "explained" | "abstained";
  abstention_reason: AbstentionReason | null;
  explanations: ResultExplanation[];
  review_flags: ResultReviewFlag[];
  receipt: ExecutionReceipt;
}

export const FAILURE_CODES = [
  "INVALID_INPUT",
  "INVALID_JSON",
  "OUTPUT_SCHEMA_INVALID",
  "EVIDENCE_REFERENCE_INVALID",
  "EVIDENCE_QUOTE_INVALID",
  "MATCH_COVERAGE_INVALID",
  "ORDER_PRESERVATION_INVALID",
  "CLAIM_INTEGRITY_INVALID",
  "MODEL_OUTPUT_TRUNCATED",
  "MODEL_REFUSAL",
  "MODEL_UNAVAILABLE",
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

export type MatchExplainResult =
  | { status: "ok"; data: MatchExplainResultData }
  | { status: "abstained"; reason: AbstentionReason; data: MatchExplainResultData }
  | { status: "failed"; error: { code: FailureCode } };

export type FinishReason = "stop" | "length" | "refusal";

export interface AdapterResponse {
  outputText: string;
  finishReason: FinishReason;
  usage?: { inputTokens?: number; outputTokens?: number };
}

/**
 * Provider-neutral transport. The task service owns validation; the adapter
 * only formats the rendered request for its runtime and returns raw text.
 * Adapters must not retry with a different model or provider.
 */
export interface ExtractionAdapter {
  readonly descriptor: AdapterDescriptor;
  generate(request: unknown): Promise<AdapterResponse>;
}
