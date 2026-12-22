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
