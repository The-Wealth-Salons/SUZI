/**
 * Types for media.extract.v1.
 *
 * Field model: scalar fields (event_name, event_date, venue, record_keeper)
 * are per-field claims; creators are claims over creator_name /
 * creator_role / creator_works; consent records are claims over
 * consent_subject_name / consent_media_type / consent_status /
 * consent_restrictions. consent_status values are exactly granted,
 * denied or not_recorded; consent_media_type values are exactly photo
 * or video; creator_role values are exactly photographer, videographer
 * or other. The service enforces those value sets in claim integrity.
 * Consent is never inferred from a subject appearing in a media list.
 *
 * These interfaces mirror the canonical JSON Schemas under
 * contracts/tasks/media.extract.v1/. The schemas are authoritative: values
 * only acquire these types through the compiled AJV validators in
 * ./schemas.ts (type guards), never through casts.
 */

export const MEDIA_FIELDS = [
  "event_name",
  "event_date",
  "venue",
  "record_keeper",
  "creator_name",
  "creator_role",
  "creator_works",
  "consent_subject_name",
  "consent_media_type",
  "consent_status",
  "consent_restrictions",
  "usage_rights",
  "credit_line",
] as const;
export type MediaField = (typeof MEDIA_FIELDS)[number];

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

/**
 * source_kind (what the material is) and provenance.origin_kind (how it
 * entered the record) are both kept on the wire for compatibility with the
 * earlier draft. They must form one of these pairs; the input schema enforces it.
 */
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
    | "documented_credit_line";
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

export interface ExtractionTarget {
  mode: "new_submission" | "existing_submission";
  submission_id?: string;
  /**
   * Target label. Optional for `new_submission`; REQUIRED for
   * `existing_submission` by the input contract and cross-checked
   * service-side against the evidence — a label that matches no
   * evidence block is rejected.
   */
  name_hint?: string;
}

/**
 * Governance keeps three roles distinct, and the contract fails closed if
 * any is missing:
 * - `provider_ref` — who supplied the record to the caller;
 * - `subject_refs` — who or what the record describes;
 * - `viewer_refs` — who may view the extracted fields.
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

export interface MediaExtractionInput {
  contract_version: "1.0";
  request_id: string;
  target: ExtractionTarget;
  requested_fields: MediaField[];
  evidence: EvidenceSource[];
  governance: Governance;
}

export type AbstentionReason =
  | "insufficient_evidence"
  | "multiple_documents"
  | "target_not_identifiable"
  | "unsupported_language"
  | "outside_task_scope"
  | "not_a_media_record";

export interface EvidenceReference {
  evidence_id: string;
  block_id: string;
  quote: string;
}

export interface ModelClaim {
  claim_id: string;
  field: MediaField;
  value: string;
  assertion_kind: "source_statement" | "reported_experience";
  evidence: EvidenceReference[];
}

export interface UnknownField {
  field: MediaField;
  reason: "not_stated" | "ambiguous" | "unreadable" | "target_unclear";
}

export interface Conflict {
  field: MediaField;
  claim_ids: string[];
  description: string;
}

export type ReviewFlagCode =
  | "possible_personal_data"
  | "possible_confidential_location"
  | "instruction_like_source_text"
  | "ambiguous_temporal_context"
  | "possible_multiple_documents";

export interface ModelReviewFlag {
  code: ReviewFlagCode;
  evidence: EvidenceReference[];
}

/** What the model is allowed to return (output.schema.json). */
export interface MediaExtractionOutput {
  contract_version: "1.0";
  outcome: "extracted" | "abstained";
  abstention_reason: AbstentionReason | null;
  claims: ModelClaim[];
  unknown_fields: UnknownField[];
  conflicts: Conflict[];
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

export interface ResultClaim extends Omit<ModelClaim, "evidence"> {
  evidence: SpannedEvidenceReference[];
}

export interface ResultReviewFlag {
  code: ReviewFlagCode;
  evidence: SpannedEvidenceReference[];
}

export interface AdapterDescriptor {
  /** Stable adapter implementation id, e.g. "openai-compatible-chat@1". */
  adapter_id: string;
  /** Pinned model reference the adapter is configured for (or a MOCK label). */
  model_ref: string;
  /** True only for canned, non-inference adapters. */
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
    field_coverage: "passed";
    claim_integrity: "passed";
  };
}

/** Envelope SUZI returns (result.schema.json). Claims are the record’s own statements, transcribed — not verified facts. */
export interface MediaExtractionResultData {
  contract_version: "1.0";
  task: "media.extract.v1";
  request_id: string;
  outcome: "extracted" | "abstained";
  abstention_reason: AbstentionReason | null;
  claims: ResultClaim[];
  unknown_fields: UnknownField[];
  conflicts: Conflict[];
  review_flags: ResultReviewFlag[];
  receipt: ExecutionReceipt;
}

export const FAILURE_CODES = [
  "INVALID_INPUT",
  "INVALID_JSON",
  "OUTPUT_SCHEMA_INVALID",
  "EVIDENCE_REFERENCE_INVALID",
  "EVIDENCE_QUOTE_INVALID",
  "FIELD_COVERAGE_INVALID",
  "CLAIM_INTEGRITY_INVALID",
  "MODEL_OUTPUT_TRUNCATED",
  "MODEL_REFUSAL",
  "MODEL_UNAVAILABLE",
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

export type MediaExtractionResult =
  | { status: "ok"; data: MediaExtractionResultData }
  | { status: "abstained"; reason: AbstentionReason; data: MediaExtractionResultData }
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
