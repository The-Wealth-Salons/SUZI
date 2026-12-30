/**
 * Synthetic fixture builders. All data is invented; digests are computed with
 * the production helper so fixtures never carry placeholder hashes.
 */
import { computeEvidenceContentSha256 } from "../../../src/tasks/meeting-extract/digest.js";
import type {
  EvidenceBlock,
  EvidenceReference,
  ModelClaim,
  MeetingExtractionOutput,
} from "../../../src/tasks/meeting-extract/types.js";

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
    provider_ref: "suzi-synthetic:org/northside-community-kitchen",
    subject_refs: ["suzi-synthetic:community/northside-meeting-attendees"],
    viewer_refs: [
      "suzi-synthetic:org/northside-community-kitchen",
      "suzi-synthetic:team/meeting-reviewers",
    ],
    consent: {
      basis: "provider_consent",
      disclosed_use: "Extract the meeting transcript's stated fields for meeting records.",
    },
    ...overrides,
  };
}

export const MEETING_TEXT =
  "Volunteer Planning Meeting of the Northside Community Kitchen took place on January 12, 2027. The next meeting will be on February 9, 2027.";

export function meetingInput(overrides: Json = {}): Json {
  return {
    contract_version: "1.0",
    request_id: "req-test-1",
    target: { mode: "new_meeting", name_hint: "Volunteer Planning Meeting" },
    requested_fields: ["meeting_title", "meeting_date", "next_meeting_date", "facilitator"],
    evidence: [source("ev1", [{ block_id: "b1", text: MEETING_TEXT }])],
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

export function meetingOutput(overrides: Partial<MeetingExtractionOutput> = {}): MeetingExtractionOutput {
  return {
    contract_version: "1.0",
    outcome: "extracted",
    abstention_reason: null,
    claims: [
      claim("c1", "meeting_title", "Volunteer Planning Meeting"),
      claim("c2", "meeting_date", "January 12, 2027"),
      claim("c3", "next_meeting_date", "February 9, 2027"),
    ],
    unknown_fields: [{ field: "facilitator", reason: "not_stated" }],
    conflicts: [],
    review_flags: [],
    ...overrides,
  };
}
