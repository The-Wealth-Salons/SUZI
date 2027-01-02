import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createMockAdapter as createSkillMockAdapter,
  createOrderExtractionService as createSkillService,
} from "../../skills/order.extract.v1/src/tasks/order-extract/index.js";
import { claim, orderInput, orderOutput, ref, source } from "./fixtures/builders.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL = join(ROOT, "skills", "order.extract.v1");

/**
 * The skill folder is a packaged copy of the canonical sources. These pairs
 * must stay byte-identical: if a change lands in one tree and not the other,
 * the downloadable skill and the in-repo implementation have forked, and
 * this suite is where that fork is caught.
 */
const PAIRS: [string, string][] = [
  [
    "contracts/tasks/order.extract.v1/input.schema.json",
    "contracts/tasks/order.extract.v1/input.schema.json",
  ],
  [
    "contracts/tasks/order.extract.v1/output.schema.json",
    "contracts/tasks/order.extract.v1/output.schema.json",
  ],
  [
    "contracts/tasks/order.extract.v1/result.schema.json",
    "contracts/tasks/order.extract.v1/result.schema.json",
  ],
  [
    "prompts/order.extract.v1/1.0.0/manifest.json",
    "prompts/order.extract.v1/1.0.0/manifest.json",
  ],
  ["prompts/order.extract.v1/1.0.0/system.md", "prompts/order.extract.v1/1.0.0/system.md"],
  [
    "prompts/order.extract.v1/1.0.0/CHANGELOG.md",
    "prompts/order.extract.v1/1.0.0/CHANGELOG.md",
  ],
  ["src/tasks/order-extract/index.ts", "src/tasks/order-extract/index.ts"],
  ["src/tasks/order-extract/types.ts", "src/tasks/order-extract/types.ts"],
  ["src/tasks/order-extract/digest.ts", "src/tasks/order-extract/digest.ts"],
  ["src/tasks/order-extract/spans.ts", "src/tasks/order-extract/spans.ts"],
  ["src/tasks/order-extract/schemas.ts", "src/tasks/order-extract/schemas.ts"],
  ["src/tasks/order-extract/prompt.ts", "src/tasks/order-extract/prompt.ts"],
  ["src/tasks/order-extract/service.ts", "src/tasks/order-extract/service.ts"],
  ["src/tasks/order-extract/adapters/mock.ts", "src/tasks/order-extract/adapters/mock.ts"],
  [
    "src/tasks/order-extract/adapters/openai-compatible.ts",
    "src/tasks/order-extract/adapters/openai-compatible.ts",
  ],
  ["src/tasks/order-extract/adapters/live.ts", "src/tasks/order-extract/adapters/live.ts"],
];

describe("downloadable skill package (skills/order.extract.v1)", () => {
  it("carries a manifest naming the skill and its version", () => {
    const manifest = readFileSync(join(SKILL, "SKILL.md"), "utf8");
    expect(manifest).toContain("name: order.extract.v1");
    expect(manifest).toContain("version: 0.1.0");
    expect(manifest).toContain('contract_version: "1.0"');
  });

  it("is byte-identical to the canonical sources, file for file", () => {
    for (const [canonical, packaged] of PAIRS) {
      const a = readFileSync(join(ROOT, canonical));
      const b = readFileSync(join(SKILL, packaged));
      expect(b.equals(a), `${packaged} drifted from ${canonical}`).toBe(true);
    }
  });

  it("runs standalone: the packaged copy reproduces the sample's expected output", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const canned = readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8");
    const expected: unknown = JSON.parse(
      readFileSync(join(SKILL, "sample", "expected-output.json"), "utf8"),
    );
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: canned }),
    });
    const result = await service.execute(input);
    expect(result).toEqual(expected);
  });

  it("rejects a fabricated amount beside an authentic quote", async () => {
    const input = orderInput({
      requested_fields: ["total_amount"],
      evidence: [source("ev1", [{ block_id: "b1", text: "Total due: $66.50" }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "total_amount", "$999999.00", { evidence: [ref("Total due: $66.50")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects an items value whose numerics are reversed against the quote", async () => {
    const input = orderInput({
      requested_fields: ["items"],
      evidence: [source("ev1", [{ block_id: "b1", text: "Mug 3 $10 $30" }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "items", "Mug $30 $10 3", { evidence: [ref("Mug 3 $10 $30")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects a paid claim whose quote negates it across an intervening word", async () => {
    const input = orderInput({
      requested_fields: ["payment_status"],
      evidence: [source("ev1", [{ block_id: "b1", text: "Payment is not yet paid" }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "payment_status", "paid", { evidence: [ref("Payment is not yet paid")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects an affirmative payment status negated through ordinary wording (packaged copy)", async () => {
    for (const text of [
      "Payment status: not marked paid.",
      "Payment status: don't regard it as paid.",
      "Payment status: not regarded as paid.",
      "Payment status: do not consider it paid.",
      "Payment status: not deemed paid.",
      "Payment status: not considered to be paid.",
      "Payment status: not recorded as paid.",
      "Payment status: not treated as paid.",
    ]) {
      const input = orderInput({
        requested_fields: ["payment_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = orderOutput({
        claims: [claim("c1", "payment_status", "paid", { evidence: [ref(text)] })],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const result = await service.execute(input);
      expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
    }
    // The faithfully negated transcription still passes in each case.
    for (const [text, value] of [
      ["Payment status: not marked paid.", "not marked paid"],
      ["Payment status: don't regard it as paid.", "don't regard it as paid"],
      ["Payment status: not regarded as paid.", "not regarded as paid"],
      ["Payment status: do not consider it paid.", "do not consider it paid"],
      ["Payment status: not deemed paid.", "not deemed paid"],
      ["Payment status: not considered to be paid.", "not considered to be paid"],
      ["Payment status: not recorded as paid.", "not recorded as paid"],
      ["Payment status: not treated as paid.", "not treated as paid"],
    ] as const) {
      const negInput = orderInput({
        requested_fields: ["payment_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const negOutput = orderOutput({
        claims: [claim("c1", "payment_status", value, { evidence: [ref(text)] })],
        unknown_fields: [],
      });
      const negService = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(negOutput) }),
      });
      const neg = await negService.execute(negInput);
      expect(neg.status).toBe("ok");
    }
    // Affirmative control: source that genuinely states paid passes.
    const affText = "Payment status: paid.";
    const affInput = orderInput({
      requested_fields: ["payment_status"],
      evidence: [source("ev1", [{ block_id: "b1", text: affText }])],
    });
    const affOutput = orderOutput({
      claims: [claim("c1", "payment_status", "paid", { evidence: [ref(affText)] })],
      unknown_fields: [],
    });
    const affService = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(affOutput) }),
    });
    const aff = await affService.execute(affInput);
    expect(aff.status).toBe("ok");
  });

  it("rejects an affirmative payment status negated through ordinary predicate verbs (packaged copy)", async () => {
    for (const text of [
      "Payment status: not confirmed as paid.",
      "Payment status: not believed to be paid.",
      "Payment status: not believed paid.",
      "Payment status: not thought to be paid.",
      "Payment status: not known to be paid.",
      "Payment status: not found to be paid.",
      "Payment status: not shown to be paid.",
      "Payment status: not determined to be paid.",
      "Payment status: not established as paid.",
      "Payment status: not certified as paid.",
      "Payment status: not verified as paid.",
      "Payment status: not reported as paid.",
      "Payment status: not stated as paid.",
      "Payment status: not declared as paid.",
      "Payment status: not described as paid.",
      "Payment status: not listed as paid.",
      "Payment status: not classified as paid.",
    ]) {
      const input = orderInput({
        requested_fields: ["payment_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = orderOutput({
        claims: [claim("c1", "payment_status", "paid", { evidence: [ref(text)] })],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const result = await service.execute(input);
      expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
    }
    // The faithfully negated transcription still passes in each case.
    for (const value of [
      "not confirmed as paid",
      "not believed to be paid",
      "not believed paid",
      "not classified as paid",
    ]) {
      const text = `Payment status: ${value}.`;
      const input = orderInput({
        requested_fields: ["payment_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = orderOutput({
        claims: [claim("c1", "payment_status", value, { evidence: [ref(text)] })],
        unknown_fields: [],
      });
      const negService = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const neg = await negService.execute(input);
      expect(neg.status).toBe("ok");
    }
    // Affirmative control: source that genuinely states paid passes.
    const affText = "Payment status: confirmed as paid.";
    const affInput = orderInput({
      requested_fields: ["payment_status"],
      evidence: [source("ev1", [{ block_id: "b1", text: affText }])],
    });
    const affOutput = orderOutput({
      claims: [claim("c1", "payment_status", "paid", { evidence: [ref(affText)] })],
      unknown_fields: [],
    });
    const affService = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(affOutput) }),
    });
    const aff = await affService.execute(affInput);
    expect(aff.status).toBe("ok");
  });

  it("rejects a shipping_amount supported only by a tax label", async () => {
    const input = orderInput({
      requested_fields: ["shipping_amount"],
      evidence: [source("ev1", [{ block_id: "b1", text: "Tax: $12.00" }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "shipping_amount", "$12.00", { evidence: [ref("Tax: $12.00")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects a total_amount supported only by a discount label", async () => {
    const input = orderInput({
      requested_fields: ["total_amount"],
      evidence: [source("ev1", [{ block_id: "b1", text: "Discount: $5.00" }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "total_amount", "$5.00", { evidence: [ref("Discount: $5.00")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects a total_amount supported only by a subtotal label across a modifier", async () => {
    const input = orderInput({
      requested_fields: ["total_amount"],
      evidence: [source("ev1", [{ block_id: "b1", text: "Subtotal amount: $60.00" }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "total_amount", "$60.00", { evidence: [ref("Subtotal amount: $60.00")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("accepts shipping and total amounts under their own labels across a modifier", async () => {
    const cases: ["shipping_amount" | "total_amount", string, string][] = [
      ["shipping_amount", "Shipping amount: $12.00", "$12.00"],
      ["total_amount", "Total amount: $60.00", "$60.00"],
    ];
    for (const [field, quote, value] of cases) {
      const input = orderInput({
        requested_fields: [field],
        evidence: [source("ev1", [{ block_id: "b1", text: quote }])],
      });
      const output = orderOutput({
        claims: [claim("c1", field, value, { evidence: [ref(quote)] })],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const result = await service.execute(input);
      expect(result.status).toBe("ok");
    }
  });

  it("rejects a claim when an unlabeled numeric quote is contradicted by a labeled quote for a different field (cross-quote label check)", async () => {
    const text1 = "Not $60.00.";
    const text2 = "Subtotal: $60.00.";
    const input = orderInput({
      requested_fields: ["total_amount"],
      evidence: [source("ev1", [
        { block_id: "b1", text: text1 },
        { block_id: "b2", text: text2 },
      ])],
    });
    const output = orderOutput({
      claims: [claim("c1", "total_amount", "$60.00", {
        evidence: [ref(text1, "ev1", "b1"), ref(text2, "ev1", "b2")],
      })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects an items variant fabricated across separate item lines (blue mug)", async () => {
    const text = "Mug red 3 $10 $30; Tote blue 2 $5 $10";
    const input = orderInput({
      requested_fields: ["items"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "items", "Mug blue 3 $10 $30", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("accepts an items value bound to a single item line of a multi-line quote", async () => {
    const text = "Mug red 3 $10 $30; Tote blue 2 $5 $10";
    const input = orderInput({
      requested_fields: ["items"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "items", "Tote blue 2 $5 $10", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("accepts a delivery_address faithfully transcribed with an abbreviation (12 St. James Street)", async () => {
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text: "12 St. James Street" }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "12 St. James Street", { evidence: [ref("12 St. James Street")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("rejects a calculated total from subtotal and shipping quotes", async () => {
    const input = orderInput({
      requested_fields: ["total_amount"],
      evidence: [source("ev1", [{ block_id: "b1", text: "Subtotal: $60.00. Shipping: $6.50." }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "total_amount", "$66.50", { evidence: [ref("Subtotal: $60.00. Shipping: $6.50.")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  // Regression (review PRR_kwDOVcqe487KgHAA): the packaged copy
  // must also recognize Currency, Items, and Gift wrap as
  // non-concept field-label boundaries for concept-governed values.
  it("rejects a delivery address crossing a Currency label within one comma-separated statement (packaged copy, numeric path)", async () => {
    const text = "Delivery address: 12 Main Street, Currency: USD";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "12 Main Street Currency USD", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects a delivery address crossing an Items label within one comma-separated statement (packaged copy, word-only path)", async () => {
    const text = "Delivery address: Main Street, Items: Mug";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Main Street Items Mug", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects a delivery address crossing a Gift wrap label within one comma-separated statement (packaged copy, numeric path)", async () => {
    const text = "Delivery address: 12 Main Street, Gift wrap: requested";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "12 Main Street Gift wrap requested", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  // P2 — Monetary labels with modifiers (Shipping amount:, Total due:)
  // must enter the cross-field boundary guard in the packaged service.
  it("rejects a delivery address crossing a Shipping amount label within one comma-separated statement (packaged copy, numeric-bearing path)", async () => {
    const text = "Delivery address: 12 Main Street, Shipping amount: Free";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "12 Main Street Shipping amount Free", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects a delivery address crossing a Total due label within one comma-separated statement (packaged copy, word-only path)", async () => {
    const text = "Delivery address: Main Street, Total due: $60.00";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Main Street Total due $60.00", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  // P2 — Values that start AFTER a non-concept label must be governed
  // by that label in the packaged service too (review 6565372443).
  it("rejects a delivery_address value that starts after a Shipping amount label (packaged copy, word-only path)", async () => {
    const text = "Delivery address: 12 Main Street, Shipping amount: Free";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Free", { evidence: [ref("Free", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects a delivery_address value that starts after a Total due label (packaged copy, numeric-only path)", async () => {
    const text = "Delivery address: Main Street, Total due: $60.00";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "$60.00", { evidence: [ref("$60.00", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("accepts a faithful delivery address when Shipping amount is a separate field (packaged copy, positive control)", async () => {
    const text = "Delivery address: 12 Main Street, Shipping amount: Free";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "12 Main Street", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  // P1 (review PRRT_kwDOVcqe487LGie5): non-party field labels are
  // boundaries for party-name fields in the packaged copy too.
  it("rejects a seller_name value that starts after a Notes label (packaged copy, word-only path)", async () => {
    const text = "Seller: Blue Market, Notes: Mug Club";
    const input = orderInput({
      requested_fields: ["seller_name"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "seller_name", "Mug Club", { evidence: [ref("Mug Club", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects a seller_name that crosses a Notes label (packaged copy)", async () => {
    const text = "Seller: Blue Market, Notes: Mug Club";
    const input = orderInput({
      requested_fields: ["seller_name"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "seller_name", "Blue Market Notes Mug Club", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("accepts a faithful seller_name before a Notes label (packaged copy, positive control)", async () => {
    const text = "Seller: Blue Market, Notes: Mug Club";
    const input = orderInput({
      requested_fields: ["seller_name"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "seller_name", "Blue Market", { evidence: [ref("Blue Market", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  // P2 (review PRR_kwDOVcqe488AAAABiGH-yw): contact validation
  // respects non-party field boundaries in the packaged copy.
  it("rejects customer_contact taken from a delivery-address field (packaged copy)", async () => {
    const text = "Delivery address: ann@example.com";
    const input = orderInput({
      requested_fields: ["customer_contact"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "customer_contact", "ann@example.com", { evidence: [ref("ann@example.com", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects customer_contact taken from a Notes label after the party (packaged copy)", async () => {
    const text = "Customer: Alice, Notes: ann@example.com";
    const input = orderInput({
      requested_fields: ["customer_contact"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "customer_contact", "ann@example.com", { evidence: [ref("ann@example.com", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("accepts customer_contact under its own Customer email label (packaged copy, positive control)", async () => {
    const text = "Customer email: ann@example.com";
    const input = orderInput({
      requested_fields: ["customer_contact"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "customer_contact", "ann@example.com", { evidence: [ref("ann@example.com", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("rejects a customer_contact that consumes another party's labeled contact (packaged copy, review PRR_kwDOVcqe488AAAABiIa9-g)", async () => {
    const text = "Customer contact: ann@example.com, Seller: bob@example.com";
    const input = orderInput({
      requested_fields: ["customer_contact"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });

    const contaminatedOutput = orderOutput({
      claims: [claim("c1", "customer_contact", "ann@example.com, Seller: bob@example.com", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const contaminatedService = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(contaminatedOutput) }),
    });
    const contaminated = await contaminatedService.execute(input);
    expect(contaminated).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });

    const cleanOutput = orderOutput({
      claims: [claim("c1", "customer_contact", "ann@example.com", { evidence: [ref("ann@example.com", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const cleanService = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(cleanOutput) }),
    });
    const clean = await cleanService.execute(input);
    expect(clean.status).toBe("ok");

    const sellerOutput = orderOutput({
      claims: [claim("c1", "customer_contact", "bob@example.com", { evidence: [ref("bob@example.com", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const sellerService = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(sellerOutput) }),
    });
    const seller = await sellerService.execute(input);
    expect(seller).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  // P1 (review 6565792970): party labels are field boundaries in
  // the packaged copy too.
  it("rejects a delivery_address value that starts after a Customer label (packaged copy, word-only path)", async () => {
    const text = "Delivery address: Main Street, Customer: Mug Club";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Mug Club", { evidence: [ref("Mug Club", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("accepts a faithful delivery address before a Customer label (packaged copy, positive control)", async () => {
    const text = "Delivery address: Main Street, Customer: Mug Club";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Main Street", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  // review PRR_kwDOVcqe488AAAABh5y-bg: shortened address-continuation
  // quote must expand past newlines to recover the governing label.
  it("rejects a delivery_address claim whose shortened quote drops a seller-address label across a newline (packaged copy)", async () => {
    const text = "Seller address: 12 Main Street\nSpringfield";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Springfield", { evidence: [ref("Springfield", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("accepts a delivery_address claim whose shortened quote expands into a delivery-address label across a newline (packaged copy)", async () => {
    const text = "Delivery address: 12 Main Street\nSpringfield";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Springfield", { evidence: [ref("Springfield", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  // P1: label-word-as-street-name not misread as field label
  // (review PRR_kwDOVcqe488AAAABh6MRYA, packaged copy).
  it("rejects a delivery_address claim whose shortened quote drops a seller-address label when the continuation line contains a label word (packaged copy)", async () => {
    const text = "Seller address: 12 Main Street\nTotal Street";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Total Street", { evidence: [ref("Total Street", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  // Positive control: label-word-as-street-name under genuine
  // delivery-address label (packaged copy).
  it("accepts a delivery_address claim whose shortened quote expands into a delivery-address label when the continuation line contains a label word (packaged copy)", async () => {
    const text = "Delivery address: 12 Main Street\nTotal Street";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Total Street", { evidence: [ref("Total Street", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  // P1: a later labeled line must not make an address continuation
  // look like a field boundary (review PRR_kwDOVcqe488AAAABh6MRYA
  // follow-up, packaged copy).
  it("rejects a delivery_address claim whose shortened quote drops a seller-address label when a later line has a field label (packaged copy)", async () => {
    const text = "Seller address: 12 Main Street\nTotal Street\nNotes: Gift wrap";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Total Street", { evidence: [ref("Total Street", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  it("rejects a delivery_address claim whose shortened quote drops a billing-address label when a later line has a field label (packaged copy)", async () => {
    const text = "Billing address: 99 Elm Street\nTax Lane\nNotes: Gift wrap";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Tax Lane", { evidence: [ref("Tax Lane", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  // Positive control: delivery-address with later labeled line.
  it("accepts a delivery_address claim whose shortened quote expands into a delivery-address label when a later line has a field label (packaged copy)", async () => {
    const text = "Delivery address: 12 Main Street\nTotal Street\nNotes: Gift wrap";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Total Street", { evidence: [ref("Total Street", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  // payment_status field-label governance (review PRR_kwDOVcqe488AAAABiGhpGg, packaged copy).
  it("rejects a payment_status claim whose value comes from a Notes label (cross-field boundary, packaged copy)", async () => {
    const text = "Payment status: Pending, Notes: paid";
    const input = orderInput({
      requested_fields: ["payment_status"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "payment_status", "paid", { evidence: [ref("paid", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  // Positive control: faithful payment_status from own label (packaged copy).
  it("accepts a payment_status claim whose value comes from its own Payment status label (packaged copy)", async () => {
    const text = "Payment status: paid";
    const input = orderInput({
      requested_fields: ["payment_status"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "payment_status", "paid", { evidence: [ref("paid", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  // Same-field label preservation (review PRR_kwDOVcqe488AAAABiG0fLA):
  // a faithfully transcribed value that includes its own field label
  // must not be rejected as a cross-field boundary.
  it("accepts a payment_status claim whose value and quote carry the governing Payment status label (packaged copy)", async () => {
    const text = "Payment status: paid";
    const input = orderInput({
      requested_fields: ["payment_status"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "payment_status", "Payment status: paid", { evidence: [ref("Payment status: paid", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  // Positive control: a labeled value from a DIFFERENT concept field
  // label must still be rejected.
  it("rejects a delivery_address claim whose value carries a Payment status label (packaged copy)", async () => {
    const text = "Delivery address: 12 Main Street, Payment status: paid";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "12 Main Street Payment status paid", { evidence: [ref("12 Main Street, Payment status: paid", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result).toEqual({ status: "failed", error: { code: "CLAIM_INTEGRITY_INVALID" } });
  });

  // P2 (review PRRT_kwDOVcqe487LNIwq): when the source contains
  // a duplicate value under both seller and delivery address labels,
  // the delivery-address occurrence must be accepted even though the
  // first (seller) occurrence is validly rejected.
  it("certifies a multiline delivery address whose value repeats as a seller address earlier in the quote (packaged copy)", async () => {
    const text = "Seller address: 12 Main Street\nSpringfield, Delivery address: 12 Main Street\nSpringfield";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "12 Main Street\nSpringfield", { evidence: [ref(text)] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  // Address-continuation offset double-count (review
  // PRR_kwDOVcqe487LKNxV): effectiveSegment already includes merged
  // continuation tokens, so the skip loop must not add them to the
  // offset a second time.
  it("accepts a delivery_address shortened quote that omits a seller-address continuation but includes a later delivery-address occurrence (packaged copy)", async () => {
    const text = "Seller address: Main Street\nSpringfield; Delivery address: Springfield";
    const input = orderInput({
      requested_fields: ["delivery_address"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = orderOutput({
      claims: [claim("c1", "delivery_address", "Springfield", { evidence: [ref("Main Street\nSpringfield; Delivery address: Springfield", "ev1", "b1")] })],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });
});
