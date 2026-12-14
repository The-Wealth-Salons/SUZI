import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createMockAdapter as createSkillMockAdapter,
  createNeedInterpretationService as createSkillService,
} from "../../skills/need.interpret.v1/src/tasks/need-interpret/index.js";
import type { NeedInterpretationOutput } from "../../src/tasks/need-interpret/types.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL = join(ROOT, "skills", "need.interpret.v1");

/**
 * The skill folder is a packaged copy of the canonical sources. These pairs
 * must stay byte-identical: if a change lands in one tree and not the other,
 * the downloadable skill and the in-repo implementation have forked, and
 * this suite is where that fork is caught.
 */
const PAIRS: [string, string][] = [
  [
    "contracts/tasks/need.interpret.v1/input.schema.json",
    "contracts/tasks/need.interpret.v1/input.schema.json",
  ],
  [
    "contracts/tasks/need.interpret.v1/output.schema.json",
    "contracts/tasks/need.interpret.v1/output.schema.json",
  ],
  [
    "contracts/tasks/need.interpret.v1/result.schema.json",
    "contracts/tasks/need.interpret.v1/result.schema.json",
  ],
  [
    "prompts/need.interpret.v1/1.0.0/manifest.json",
    "prompts/need.interpret.v1/1.0.0/manifest.json",
  ],
  ["prompts/need.interpret.v1/1.0.0/system.md", "prompts/need.interpret.v1/1.0.0/system.md"],
  [
    "prompts/need.interpret.v1/1.0.0/CHANGELOG.md",
    "prompts/need.interpret.v1/1.0.0/CHANGELOG.md",
  ],
  ["src/tasks/need-interpret/index.ts", "src/tasks/need-interpret/index.ts"],
  ["src/tasks/need-interpret/types.ts", "src/tasks/need-interpret/types.ts"],
  ["src/tasks/need-interpret/digest.ts", "src/tasks/need-interpret/digest.ts"],
  ["src/tasks/need-interpret/spans.ts", "src/tasks/need-interpret/spans.ts"],
  ["src/tasks/need-interpret/schemas.ts", "src/tasks/need-interpret/schemas.ts"],
  ["src/tasks/need-interpret/prompt.ts", "src/tasks/need-interpret/prompt.ts"],
  ["src/tasks/need-interpret/service.ts", "src/tasks/need-interpret/service.ts"],
  ["src/tasks/need-interpret/adapters/mock.ts", "src/tasks/need-interpret/adapters/mock.ts"],
  [
    "src/tasks/need-interpret/adapters/openai-compatible.ts",
    "src/tasks/need-interpret/adapters/openai-compatible.ts",
  ],
  ["src/tasks/need-interpret/adapters/live.ts", "src/tasks/need-interpret/adapters/live.ts"],
];

describe("downloadable skill package (skills/need.interpret.v1)", () => {
  it("carries a manifest naming the skill and its version", () => {
    const manifest = readFileSync(join(SKILL, "SKILL.md"), "utf8");
    expect(manifest).toContain("name: need.interpret.v1");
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

  it("rejects a packaged model output that pairs a real quote with an unsupported value", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c9"
          ? { ...claim, value: "The person is an undocumented immigrant" }
          : claim,
      ),
    };
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(tampered) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("failed");
    expect(result.status === "failed" && result.error.code).toBe("CLAIM_VALUE_UNSUPPORTED");
  });

  it("rejects a value that shares only one word token with the quote (P1 single-token gate)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    // c9's genuine value is "Spanish" with quote "in Spanish with my landlord".
    // Tamper it to a longer assertion that still shares "spanish" but adds
    // unsupported content words.
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c9"
          ? { ...claim, value: "Spanish-speaking undocumented immigrant" }
          : claim,
      ),
    };
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(tampered) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("failed");
    expect(result.status === "failed" && result.error.code).toBe("CLAIM_VALUE_UNSUPPORTED");
  });
});
