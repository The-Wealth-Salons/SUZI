/**
 * Synthetic fixture builders. All data is invented; digests are computed with
 * the production helper so fixtures never carry placeholder hashes.
 */
import { computeEvidenceContentSha256 } from "../../../src/tasks/order-extract/digest.js";
import type {
  EvidenceBlock,
  EvidenceReference,
  ModelClaim,
  OrderExtractionOutput,
} from "../../../src/tasks/order-extract/types.js";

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
    provider_ref: "suzi-synthetic:org/solstice-ceramics-co",
    subject_refs: ["suzi-synthetic:person/customer-marisol-vega"],
    viewer_refs: [
      "suzi-synthetic:org/solstice-ceramics-co",
      "suzi-synthetic:team/order-processors",
    ],
    consent: {
      basis: "provider_consent",
      disclosed_use: "Extract the order sheet's stated fields for order fulfillment.",
    },
    ...overrides,
  };
}

export const ORDER_TEXT =
  "Solstice Ceramics Co. submits the merch order sheet for the spring market, dated March 3, 2027. Total due: $66.50.";

export function orderInput(overrides: Json = {}): Json {
  return {
    contract_version: "1.0",
    request_id: "req-test-1",
    target: { mode: "new_submission", name_hint: "Solstice Ceramics Co." },
    requested_fields: ["seller_name", "order_date", "total_amount", "customer_contact"],
    evidence: [source("ev1", [{ block_id: "b1", text: ORDER_TEXT }])],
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

export function orderOutput(overrides: Partial<OrderExtractionOutput> = {}): OrderExtractionOutput {
  return {
    contract_version: "1.0",
    outcome: "extracted",
    abstention_reason: null,
    claims: [
      claim("c1", "seller_name", "Solstice Ceramics Co."),
      claim("c2", "order_date", "March 3, 2027"),
      claim("c3", "total_amount", "Total due: $66.50"),
    ],
    unknown_fields: [{ field: "customer_contact", reason: "not_stated" }],
    conflicts: [],
    review_flags: [],
    ...overrides,
  };
}
