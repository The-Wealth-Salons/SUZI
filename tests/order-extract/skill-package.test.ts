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
});
