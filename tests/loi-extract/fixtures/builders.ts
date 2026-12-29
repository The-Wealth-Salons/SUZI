/**
 * Synthetic fixture builders. All data is invented; digests are computed with
 * the production helper so fixtures never carry placeholder hashes.
 */
import { computeEvidenceContentSha256 } from "../../../src/tasks/loi-extract/digest.js";
import type {
  EvidenceBlock,
  EvidenceReference,
  ModelClaim,
  LoiExtractionOutput,
} from "../../../src/tasks/loi-extract/types.js";

export type Json = Record<string, unknown>;

export function source(evidenceId: string, blocks: EvidenceBlock[], overrides: Json = {}): Json {
  return {
    evidence_id: evidenceId,
    source_ref: `suzi-synthetic:source/${evidenceId}`,
    source_kind: "provider_material",
    retrieved_at: "2026-12-21T12:00:00Z",
    content_sha256: computeEvidenceContentSha256(blocks),
    blocks,
    provenance: {
      record_ref: `suzi-synthetic:record/${evidenceId}`,
      origin_kind: "provider_publication",
      collected_by_ref: "suzi-synthetic:collector/test",
      collection_method: "manual_entry",
      verification_state: "unreviewed",
      rights_record_ref: "suzi-synthetic:rights/test",
      handling_policy_ref: "suzi-synthetic:policy/test",
      preparation: [],
    },
    ...overrides,
  };
}

export function governance(overrides: Json = {}): Json {
  return {
    provider_ref: "suzi-synthetic:org/harborlight-youth-alliance",
    subject_refs: ["suzi-synthetic:community/bayview-portside-students"],
    viewer_refs: [
      "suzi-synthetic:org/harborlight-youth-alliance",
      "suzi-synthetic:team/grant-reviewers",
    ],
    consent: {
      basis: "provider_consent",
      disclosed_use: "Extract the letter's stated fields for grant review.",
    },
    ...overrides,
  };
}

export const LOI_TEXT =
  "Harborlight Youth Alliance submits this letter of intent for the Weekend Makers Studio project. We request $48,500 to run the project from March 2027 through February 2028.";

export function loiInput(overrides: Json = {}): Json {
  return {
    contract_version: "1.0",
    request_id: "req-test-1",
    target: { mode: "new_submission", name_hint: "Weekend Makers Studio" },
    requested_fields: ["applicant_organization", "amount_requested", "project_period", "contact"],
    evidence: [source("ev1", [{ block_id: "b1", text: LOI_TEXT }])],
    governance: governance(),
    ...overrides,
  };
}

export function ref(quote: string, evidenceId = "ev1", blockId = "b1"): EvidenceReference {
  return { evidence_id: evidenceId, block_id: blockId, quote };
}

export function claim(
  id: string,
  field: ModelClaim["field"],
  quote: string,
  extra: Partial<ModelClaim> = {},
): ModelClaim {
  return {
    claim_id: id,
    field,
    value: quote,
    assertion_kind: "source_statement",
    evidence: [ref(quote)],
    ...extra,
  };
}

export function loiOutput(overrides: Partial<LoiExtractionOutput> = {}): LoiExtractionOutput {
  return {
    contract_version: "1.0",
    outcome: "extracted",
    abstention_reason: null,
    claims: [
      claim("c1", "applicant_organization", "Harborlight Youth Alliance"),
      claim("c2", "amount_requested", "We request $48,500"),
      claim("c3", "project_period", "from March 2027 through February 2028"),
    ],
    unknown_fields: [{ field: "contact", reason: "not_stated" }],
    conflicts: [],
    review_flags: [],
    ...overrides,
  };
}
