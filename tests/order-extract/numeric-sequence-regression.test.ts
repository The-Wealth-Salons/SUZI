/**
 * Regression tests for the numeric-sequence validation in the order-extract
 * claim-evidence check. These live in a dedicated file so the canonical and
 * packaged implementations can be exercised side-by-side.
 */
import { describe, expect, it } from "vitest";
import {
  createMockAdapter,
  createOrderExtractionService,
} from "../../src/tasks/order-extract/index.js";
import {
  createMockAdapter as createSkillMockAdapter,
  createOrderExtractionService as createSkillService,
} from "../../skills/order.extract.v1/src/tasks/order-extract/index.js";
import { claim, orderInput, orderOutput, ref, source } from "./fixtures/builders.js";

function canonical(quote: string, field: "shipping_amount" | "total_amount", value: string) {
  return {
    service: createOrderExtractionService({
      adapter: createMockAdapter({
        cannedOutputText: JSON.stringify(
          orderOutput({
            claims: [claim("c1", field, value, { evidence: [ref(quote)] })],
            unknown_fields: [],
          }),
        ),
      }),
    }),
    input: orderInput({
      requested_fields: [field],
      evidence: [source("ev1", [{ block_id: "b1", text: quote }])],
    }),
  };
}

function packaged(quote: string, field: "shipping_amount" | "total_amount", value: string) {
  return {
    service: createSkillService({
      adapter: createSkillMockAdapter({
        cannedOutputText: JSON.stringify(
          orderOutput({
            claims: [claim("c1", field, value, { evidence: [ref(quote)] })],
            unknown_fields: [],
          }),
        ),
      }),
    }),
    input: orderInput({
      requested_fields: [field],
      evidence: [source("ev1", [{ block_id: "b1", text: quote }])],
    }),
  };
}

function addressCanonical(quote: string, field: "delivery_address", value: string) {
  return {
    service: createOrderExtractionService({
      adapter: createMockAdapter({
        cannedOutputText: JSON.stringify(
          orderOutput({
            claims: [claim("c1", field, value, { evidence: [ref(quote)] })],
            unknown_fields: [],
          }),
        ),
      }),
    }),
    input: orderInput({
      requested_fields: [field],
      evidence: [source("ev1", [{ block_id: "b1", text: quote }])],
    }),
  };
}

function addressPackaged(quote: string, field: "delivery_address", value: string) {
  return {
    service: createSkillService({
      adapter: createSkillMockAdapter({
        cannedOutputText: JSON.stringify(
          orderOutput({
            claims: [claim("c1", field, value, { evidence: [ref(quote)] })],
            unknown_fields: [],
          }),
        ),
      }),
    }),
    input: orderInput({
      requested_fields: [field],
      evidence: [source("ev1", [{ block_id: "b1", text: quote }])],
    }),
  };
}

function fails(fn: typeof canonical) {
  describe(fn.name === "packaged" ? "packaged skill" : "canonical service", () => {
    it("rejects a reversed numeric order inside a quote", async () => {
      const quote = "Subtotal: $60.00. Shipping: $6.50.";
      const { service, input } = fn(quote, "shipping_amount", "$6.50 $60.00");
      const result = await service.execute(input);
      expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
    });

    it("rejects a numeric sequence split across two evidence quotes", async () => {
      const input = orderInput({
        requested_fields: ["total_amount"],
        evidence: [
          source("ev1", [{ block_id: "b1", text: "Subtotal: $60.00." }]),
          source("ev2", [{ block_id: "b1", text: "Shipping: $6.50." }]),
        ],
      });
      const output = orderOutput({
        claims: [
          claim("c1", "total_amount", "$60.00 $6.50", {
            evidence: [ref("Subtotal: $60.00.", "ev1", "b1"), ref("Shipping: $6.50.", "ev2", "b1")],
          }),
        ],
        unknown_fields: [],
      });
      const service =
        fn === canonical
          ? createOrderExtractionService({
              adapter: createMockAdapter({ cannedOutputText: JSON.stringify(output) }),
            })
          : createSkillService({
              adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
            });
      const result = await service.execute(input);
      expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
    });

    it("rejects tax-only evidence when claiming a monetary field", async () => {
      const quote = "Tax: $6.50";
      const { service, input } = fn(quote, "shipping_amount", "$6.50");
      const result = await service.execute(input);
      expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
    });
  });
}

describe("numeric sequence validation regressions", () => {
  fails(canonical);
  fails(packaged);
});

// P2 (review PRRT_kwDOVcqe487LNIwq): when a numeric-bearing value
// such as "12 Main Street\nSpringfield" repeats twice in the quote
// — first under a seller-address label that validly rejects it, then
// under a delivery-address label whose merged continuation segment
// makes it a valid match — the joint word+numeric path must enumerate
// every occurrence in the merged segment, not only the first.
function addressRegressions(fn: typeof addressCanonical) {
  describe(fn.name === "addressPackaged" ? "packaged skill" : "canonical service", () => {
    it("certifies a delivery address whose value repeats under a seller-address label earlier in the merged segment", async () => {
      const quote = "Seller address: 12 Main Street Springfield, Delivery address: 12 Main Street\nSpringfield";
      const { service, input } = fn(quote, "delivery_address", "12 Main Street\nSpringfield");
      const result = await service.execute(input);
      expect(result.status).toBe("ok");
    });

    it("rejects a delivery address claimed under a seller-address label", async () => {
      const quote = "Seller address: 12 Main Street Springfield. Delivery address: 456 Oak Avenue.";
      const { service, input } = fn(quote, "delivery_address", "12 Main Street Springfield");
      const result = await service.execute(input);
      expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
    });

    it("certifies a delivery address when the first matching run is under a seller-address label and a later run is under delivery-address", async () => {
      const quote = "Seller address: 456 Oak Avenue Springfield, Delivery address: 456 Oak Avenue\nSpringfield";
      const { service, input } = fn(quote, "delivery_address", "456 Oak Avenue\nSpringfield");
      const result = await service.execute(input);
      expect(result.status).toBe("ok");
    });

    it("positive control: delivery-only quote certifies its own address value", async () => {
      const quote = "Delivery address: 12 Main Street\nSpringfield";
      const { service, input } = fn(quote, "delivery_address", "12 Main Street\nSpringfield");
      const result = await service.execute(input);
      expect(result.status).toBe("ok");
    });
  });
}

describe("address repeated-value enumeration regressions", () => {
  addressRegressions(addressCanonical);
  addressRegressions(addressPackaged);
});
