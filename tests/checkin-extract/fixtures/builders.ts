/**
 * Synthetic fixture builders. All data is invented; digests are computed with
 * the production helper so fixtures never carry placeholder hashes.
 */
import { computeEvidenceContentSha256 } from "../../../src/tasks/checkin-extract/digest.js";
import type {
  EvidenceBlock,
  EvidenceReference,
  ModelAttendee,
  ModelClaim,
  CheckinExtractionOutput,
} from "../../../src/tasks/checkin-extract/types.js";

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
    provider_ref: "suzi-synthetic:org/harborview-neighborhood-association",
    subject_refs: ["suzi-synthetic:community/wellness-fair-attendees"],
    viewer_refs: [
      "suzi-synthetic:org/harborview-neighborhood-association",
      "suzi-synthetic:team/event-organizers",
    ],
    consent: {
      basis: "provider_consent",
      disclosed_use: "Extract the check-in sheet's stated fields and attendee rows for event follow-up.",
    },
    ...overrides,
  };
}

export const CHECKIN_TEXT =
  "Harborview Neighborhood Association hosted the Community Wellness Fair on April 10, 2027 at Harborview Community Hall.\nAlicia Gomez | Harborview Clinic | alicia.gomez@harborviewclinic.example | ✓ 9:02 AM";

export function checkinInput(overrides: Json = {}): Json {
  return {
    contract_version: "1.0",
    request_id: "req-test-1",
    target: { mode: "new_event", name_hint: "Community Wellness Fair" },
    requested_fields: ["event_host", "event_date", "attendees", "organizer_contact"],
    evidence: [source("ev1", [{ block_id: "b1", text: CHECKIN_TEXT }])],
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

export function attendee(id: string, quote: string, extra: Partial<ModelAttendee> = {}): ModelAttendee {
  return {
    attendee_id: id,
    name: "Alicia Gomez",
    organization: "Harborview Clinic",
    contact: "alicia.gomez@harborviewclinic.example",
    checkin_marker: "✓",
    checkin_time: "9:02 AM",
    evidence: [ref(quote)],
    ...extra,
  };
}

export const ATTENDEE_ROW =
  "Alicia Gomez | Harborview Clinic | alicia.gomez@harborviewclinic.example | ✓ 9:02 AM";

export function checkinOutput(overrides: Partial<CheckinExtractionOutput> = {}): CheckinExtractionOutput {
  return {
    contract_version: "1.0",
    outcome: "extracted",
    abstention_reason: null,
    claims: [
      claim("c1", "event_host", "Harborview Neighborhood Association"),
      claim("c2", "event_date", "April 10, 2027"),
    ],
    attendees: [attendee("a1", ATTENDEE_ROW)],
    unknown_fields: [{ field: "organizer_contact", reason: "not_stated" }],
    conflicts: [],
    review_flags: [],
    ...overrides,
  };
}
