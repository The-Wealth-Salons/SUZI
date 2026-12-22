import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createMockAdapter as createSkillMockAdapter,
  createMeetingExtractionService as createSkillService,
} from "../../skills/meeting.extract.v1/src/tasks/meeting-extract/index.js";
import { claim, meetingInput, meetingOutput, ref, source } from "./fixtures/builders.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL = join(ROOT, "skills", "meeting.extract.v1");

/**
 * The skill folder is a packaged copy of the canonical sources. These pairs
 * must stay byte-identical: if a change lands in one tree and not the other,
 * the downloadable skill and the in-repo implementation have forked, and
 * this suite is where that fork is caught.
 */
const PAIRS: [string, string][] = [
  [
    "contracts/tasks/meeting.extract.v1/input.schema.json",
    "contracts/tasks/meeting.extract.v1/input.schema.json",
  ],
  [
    "contracts/tasks/meeting.extract.v1/output.schema.json",
    "contracts/tasks/meeting.extract.v1/output.schema.json",
  ],
  [
    "contracts/tasks/meeting.extract.v1/result.schema.json",
    "contracts/tasks/meeting.extract.v1/result.schema.json",
  ],
  [
    "prompts/meeting.extract.v1/1.0.0/manifest.json",
    "prompts/meeting.extract.v1/1.0.0/manifest.json",
  ],
  ["prompts/meeting.extract.v1/1.0.0/system.md", "prompts/meeting.extract.v1/1.0.0/system.md"],
  [
    "prompts/meeting.extract.v1/1.0.0/CHANGELOG.md",
    "prompts/meeting.extract.v1/1.0.0/CHANGELOG.md",
  ],
  ["src/tasks/meeting-extract/index.ts", "src/tasks/meeting-extract/index.ts"],
  ["src/tasks/meeting-extract/types.ts", "src/tasks/meeting-extract/types.ts"],
  ["src/tasks/meeting-extract/digest.ts", "src/tasks/meeting-extract/digest.ts"],
  ["src/tasks/meeting-extract/spans.ts", "src/tasks/meeting-extract/spans.ts"],
  ["src/tasks/meeting-extract/schemas.ts", "src/tasks/meeting-extract/schemas.ts"],
  ["src/tasks/meeting-extract/prompt.ts", "src/tasks/meeting-extract/prompt.ts"],
  ["src/tasks/meeting-extract/service.ts", "src/tasks/meeting-extract/service.ts"],
  ["src/tasks/meeting-extract/adapters/mock.ts", "src/tasks/meeting-extract/adapters/mock.ts"],
  [
    "src/tasks/meeting-extract/adapters/openai-compatible.ts",
    "src/tasks/meeting-extract/adapters/openai-compatible.ts",
  ],
  ["src/tasks/meeting-extract/adapters/live.ts", "src/tasks/meeting-extract/adapters/live.ts"],
];

describe("downloadable skill package (skills/meeting.extract.v1)", () => {
  it("carries a manifest naming the skill and its version", () => {
    const manifest = readFileSync(join(SKILL, "SKILL.md"), "utf8");
    expect(manifest).toContain("name: meeting.extract.v1");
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

  it("packaged service accepts a 'shall' third-party assignment and rejects the recipient as owner (review 6451243815)", async () => {
    const runPackaged = async (text: string, quote: string, owner: string) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", "Order the storage bins", {
            evidence: [ref(quote)],
            owner,
            due_date: null,
            owner_unknown_reason: null,
            due_date_unknown_reason: "not_stated",
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };
    const accepted = await runPackaged(
      "Priya Nair: Marcus Bell shall order the storage bins.",
      "Marcus Bell shall order the storage bins",
      "Marcus Bell",
    );
    expect(accepted.status).toBe("ok");
    const rejected = await runPackaged(
      "Priya Nair: Marcus Bell shall send the report to Sofia Reyes.",
      "Marcus Bell shall send the report to Sofia Reyes",
      "Sofia Reyes",
    );
    expect(rejected.status).toBe("failed");
    if (rejected.status === "failed") {
      expect(rejected.error.code).toBe("CLAIM_INTEGRITY_INVALID");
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
