import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createMockAdapter as createSkillMockAdapter,
  createResourceExtractionService as createSkillService,
} from "../../skills/resource.extract.v1/src/tasks/resource-extract/index.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL = join(ROOT, "skills", "resource.extract.v1");

/**
 * The skill folder is a packaged copy of the canonical sources. These pairs
 * must stay byte-identical: if a change lands in one tree and not the other,
 * the downloadable skill and the in-repo implementation have forked, and
 * this suite is where that fork is caught.
 */
const PAIRS: [string, string][] = [
  [
    "contracts/tasks/resource.extract.v1/input.schema.json",
    "contracts/tasks/resource.extract.v1/input.schema.json",
  ],
  [
    "contracts/tasks/resource.extract.v1/output.schema.json",
    "contracts/tasks/resource.extract.v1/output.schema.json",
  ],
  [
    "contracts/tasks/resource.extract.v1/result.schema.json",
    "contracts/tasks/resource.extract.v1/result.schema.json",
  ],
  [
    "prompts/resource.extract.v1/1.0.0/manifest.json",
    "prompts/resource.extract.v1/1.0.0/manifest.json",
  ],
  ["prompts/resource.extract.v1/1.0.0/system.md", "prompts/resource.extract.v1/1.0.0/system.md"],
  [
    "prompts/resource.extract.v1/1.0.0/CHANGELOG.md",
    "prompts/resource.extract.v1/1.0.0/CHANGELOG.md",
  ],
  ["src/tasks/resource-extract/index.ts", "src/tasks/resource-extract/index.ts"],
  ["src/tasks/resource-extract/types.ts", "src/tasks/resource-extract/types.ts"],
  ["src/tasks/resource-extract/digest.ts", "src/tasks/resource-extract/digest.ts"],
  ["src/tasks/resource-extract/spans.ts", "src/tasks/resource-extract/spans.ts"],
  ["src/tasks/resource-extract/schemas.ts", "src/tasks/resource-extract/schemas.ts"],
  ["src/tasks/resource-extract/prompt.ts", "src/tasks/resource-extract/prompt.ts"],
  ["src/tasks/resource-extract/service.ts", "src/tasks/resource-extract/service.ts"],
  ["src/tasks/resource-extract/adapters/mock.ts", "src/tasks/resource-extract/adapters/mock.ts"],
  [
    "src/tasks/resource-extract/adapters/openai-compatible.ts",
    "src/tasks/resource-extract/adapters/openai-compatible.ts",
  ],
  ["src/tasks/resource-extract/adapters/live.ts", "src/tasks/resource-extract/adapters/live.ts"],
  ["examples/resource-extract/input.json", "sample/input.json"],
  ["examples/resource-extract/mock-model-output.json", "sample/mock-model-output.json"],
  ["examples/resource-extract/expected-output.json", "sample/expected-output.json"],
];

describe("downloadable skill package (skills/resource.extract.v1)", () => {
  it("carries a manifest naming the skill and its version", () => {
    const manifest = readFileSync(join(SKILL, "SKILL.md"), "utf8");
    expect(manifest).toContain("name: resource.extract.v1");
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
});
