/**
 * Synthetic fixture builders. All data is invented; digests are computed with
 * the production helper so fixtures never carry placeholder hashes.
 */
import { computeEvidenceContentSha256 } from "../../../src/tasks/media-extract/digest.js";
import type {
  EvidenceBlock,
  EvidenceReference,
  ModelClaim,
  MediaExtractionOutput,
} from "../../../src/tasks/media-extract/types.js";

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
    provider_ref: "suzi-synthetic:org/spring-lantern-festival-team",
    subject_refs: ["suzi-synthetic:community/festival-attendees"],
    viewer_refs: [
      "suzi-synthetic:org/spring-lantern-festival-team",
      "suzi-synthetic:team/media-reviewers",
    ],
    consent: {
      basis: "provider_consent",
      disclosed_use: "Extract the media record's stated fields for media review.",
    },
    ...overrides,
  };
}

export const MEDIA_TEXT =
  "Spring Lantern Festival media record. Event date: April 18, 2026. Venue: Rosewood Community Hall.";

export function mediaInput(overrides: Json = {}): Json {
  return {
    contract_version: "1.0",
    request_id: "req-test-1",
    target: { mode: "new_submission", name_hint: "Spring Lantern Festival" },
    requested_fields: ["event_name", "venue", "event_date", "credit_line"],
    evidence: [source("ev1", [{ block_id: "b1", text: MEDIA_TEXT }])],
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

export function mediaOutput(overrides: Partial<MediaExtractionOutput> = {}): MediaExtractionOutput {
  return {
    contract_version: "1.0",
    outcome: "extracted",
    abstention_reason: null,
    claims: [
      claim("c1", "event_name", "Spring Lantern Festival"),
      claim("c2", "venue", "Rosewood Community Hall"),
      claim("c3", "event_date", "April 18, 2026"),
    ],
    unknown_fields: [{ field: "credit_line", reason: "not_stated" }],
    conflicts: [],
    review_flags: [],
    ...overrides,
  };
}
