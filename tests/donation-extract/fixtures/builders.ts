/**
 * Synthetic fixture builders. All data is invented; digests are computed with
 * the production helper so fixtures never carry placeholder hashes.
 */
import { computeEvidenceContentSha256 } from "../../../src/tasks/donation-extract/digest.js";
import type {
  EvidenceBlock,
  EvidenceReference,
  ModelClaim,
  DonationExtractionOutput,
} from "../../../src/tasks/donation-extract/types.js";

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
    provider_ref: "suzi-synthetic:org/bright-corner-collective",
    subject_refs: ["suzi-synthetic:community/eastside-households"],
    viewer_refs: [
      "suzi-synthetic:org/bright-corner-collective",
      "suzi-synthetic:team/support-reviewers",
    ],
    consent: {
      basis: "provider_consent",
      disclosed_use: "Extract the letter's stated fields for support-request review.",
    },
    ...overrides,
  };
}

export const DONATION_TEXT =
  "Bright Corner Collective requests a cash donation of $7,500 for the Spring Pantry Restock Drive on Saturday, April 17, 2027.";

export function donationInput(overrides: Json = {}): Json {
  return {
    contract_version: "1.0",
    request_id: "req-test-1",
    target: { mode: "new_submission", name_hint: "Spring Pantry Restock Drive" },
    requested_fields: ["sender_organization", "amount_requested", "event_date", "contact_name"],
    evidence: [source("ev1", [{ block_id: "b1", text: DONATION_TEXT }])],
    governance: governance(),
    ...overrides,
  };
}

export function ref(quote: string, evidenceId = "ev1", blockId = "b1"): EvidenceReference {
  return { evidence_id: evidenceId, block_id: blockId, quote };
}

export function claim(id: string, field: ModelClaim["field"], quote: string, extra: Partial<ModelClaim> = {}): ModelClaim {
  return {
    claim_id: id,
    field,
    value: quote,
    assertion_kind: "source_statement",
    evidence: [ref(quote)],
    ...extra,
  };
}

export function donationOutput(overrides: Partial<DonationExtractionOutput> = {}): DonationExtractionOutput {
  return {
    contract_version: "1.0",
    outcome: "extracted",
    abstention_reason: null,
    claims: [
      claim("c1", "sender_organization", "Bright Corner Collective"),
      claim("c2", "amount_requested", "requests a cash donation of $7,500"),
      claim("c3", "event_date", "April 17, 2027"),
    ],
    unknown_fields: [{ field: "contact_name", reason: "not_stated" }],
    conflicts: [],
    review_flags: [],
    ...overrides,
  };
}
