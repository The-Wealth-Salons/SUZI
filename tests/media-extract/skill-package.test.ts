import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createMockAdapter as createSkillMockAdapter,
  createMediaExtractionService as createSkillService,
} from "../../skills/media.extract.v1/src/tasks/media-extract/index.js";
import { claim, mediaInput, mediaOutput, source } from "./fixtures/builders.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL = join(ROOT, "skills", "media.extract.v1");

/**
 * The skill folder is a packaged copy of the canonical sources. These pairs
 * must stay byte-identical: if a change lands in one tree and not the other,
 * the downloadable skill and the in-repo implementation have forked, and
 * this suite is where that fork is caught.
 */
const PAIRS: [string, string][] = [
  [
    "contracts/tasks/media.extract.v1/input.schema.json",
    "contracts/tasks/media.extract.v1/input.schema.json",
  ],
  [
    "contracts/tasks/media.extract.v1/output.schema.json",
    "contracts/tasks/media.extract.v1/output.schema.json",
  ],
  [
    "contracts/tasks/media.extract.v1/result.schema.json",
    "contracts/tasks/media.extract.v1/result.schema.json",
  ],
  [
    "prompts/media.extract.v1/1.0.0/manifest.json",
    "prompts/media.extract.v1/1.0.0/manifest.json",
  ],
  ["prompts/media.extract.v1/1.0.0/system.md", "prompts/media.extract.v1/1.0.0/system.md"],
  [
    "prompts/media.extract.v1/1.0.0/CHANGELOG.md",
    "prompts/media.extract.v1/1.0.0/CHANGELOG.md",
  ],
  ["src/tasks/media-extract/index.ts", "src/tasks/media-extract/index.ts"],
  ["src/tasks/media-extract/types.ts", "src/tasks/media-extract/types.ts"],
  ["src/tasks/media-extract/digest.ts", "src/tasks/media-extract/digest.ts"],
  ["src/tasks/media-extract/spans.ts", "src/tasks/media-extract/spans.ts"],
  ["src/tasks/media-extract/schemas.ts", "src/tasks/media-extract/schemas.ts"],
  ["src/tasks/media-extract/prompt.ts", "src/tasks/media-extract/prompt.ts"],
  ["src/tasks/media-extract/service.ts", "src/tasks/media-extract/service.ts"],
  ["src/tasks/media-extract/adapters/mock.ts", "src/tasks/media-extract/adapters/mock.ts"],
  [
    "src/tasks/media-extract/adapters/openai-compatible.ts",
    "src/tasks/media-extract/adapters/openai-compatible.ts",
  ],
  ["src/tasks/media-extract/adapters/live.ts", "src/tasks/media-extract/adapters/live.ts"],
];

describe("downloadable skill package (skills/media.extract.v1)", () => {
  it("carries a manifest naming the skill and its version", () => {
    const manifest = readFileSync(join(SKILL, "SKILL.md"), "utf8");
    expect(manifest).toContain("name: media.extract.v1");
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

  // P1 regression, review 6450901978: the packaged copy must also treat
  // negated "consented" as a denial — never as a grant.
  for (const sentence of [
    "Elena Ruiz never consented to photos.",
    "Elena Ruiz has not consented to photos.",
  ]) {
    it(`packaged copy rejects '${sentence}' quoted as a grant`, async () => {
      const text = `Media record. ${sentence}`;
      const input = mediaInput({
        requested_fields: ["consent_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = mediaOutput({
        claims: [claim("c1", "consent_status", sentence, { value: "granted" })],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const result = await service.execute(input);
      expect(result.status).toBe("failed");
      if (result.status === "failed") {
        expect(result.error.code).toBe("CLAIM_INTEGRITY_INVALID");
      }
    });

    it(`packaged copy accepts '${sentence}' as denied`, async () => {
      const text = `Media record. ${sentence}`;
      const input = mediaInput({
        requested_fields: ["consent_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = mediaOutput({
        claims: [claim("c1", "consent_status", sentence, { value: "denied" })],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const result = await service.execute(input);
      expect(result.status).toBe("ok");
      if (result.status === "ok") {
        expect(result.data.claims[0]?.value).toBe("denied");
      }
    });
  }

  // P1 regression, review 6451044711: the packaged copy must also treat
  // negated "consented" with an intervening adverb ("yet", "actually")
  // as a denial — never as a grant.
  for (const sentence of [
    "Elena Ruiz has not yet consented to photos.",
    "Elena Ruiz never actually consented to photos.",
  ]) {
    it(`packaged copy rejects '${sentence}' quoted as a grant`, async () => {
      const text = `Media record. ${sentence}`;
      const input = mediaInput({
        requested_fields: ["consent_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = mediaOutput({
        claims: [claim("c1", "consent_status", sentence, { value: "granted" })],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const result = await service.execute(input);
      expect(result.status).toBe("failed");
      if (result.status === "failed") {
        expect(result.error.code).toBe("CLAIM_INTEGRITY_INVALID");
      }
    });

    it(`packaged copy accepts '${sentence}' as denied`, async () => {
      const text = `Media record. ${sentence}`;
      const input = mediaInput({
        requested_fields: ["consent_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = mediaOutput({
        claims: [claim("c1", "consent_status", sentence, { value: "denied" })],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const result = await service.execute(input);
      expect(result.status).toBe("ok");
      if (result.status === "ok") {
        expect(result.data.claims[0]?.value).toBe("denied");
      }
    });
  }

  // SUZI#52 P1: the packaged copy must apply the same consistent,
  // fail-closed completion check across after/when/upon prerequisite
  // types.
  for (const text of [
    "Elena Ruiz granted consent for photos upon confirmation that the release is signed.",
    "Consent records: Elena Ruiz — photo — granted upon confirmation that the release is signed.",
  ]) {
    it(`packaged copy rejects a present-passive upon prerequisite: ${text.slice(0, 52)}…`, async () => {
      const input = mediaInput({
        requested_fields: ["consent_subject_name", "consent_media_type", "consent_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = mediaOutput({
        claims: [
          claim("c1", "consent_subject_name", text, { value: "Elena Ruiz" }),
          claim("c2", "consent_media_type", text, { value: "photo" }),
          claim("c3", "consent_status", text, { value: "granted" }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const result = await service.execute(input);
      expect(result.status).toBe("failed");
      if (result.status === "failed") {
        expect(result.error.code).toBe("CLAIM_INTEGRITY_INVALID");
      }
    });
  }

  for (const text of [
    "Elena Ruiz granted consent for photos after the release being signed.",
    "Consent records: Elena Ruiz — photo — granted after the release being signed.",
  ]) {
    it(`packaged copy rejects a non-finite after prerequisite: ${text.slice(0, 52)}…`, async () => {
      const input = mediaInput({
        requested_fields: ["consent_subject_name", "consent_media_type", "consent_status"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = mediaOutput({
        claims: [
          claim("c1", "consent_subject_name", text, { value: "Elena Ruiz" }),
          claim("c2", "consent_media_type", text, { value: "photo" }),
          claim("c3", "consent_status", text, { value: "granted" }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      const result = await service.execute(input);
      expect(result.status).toBe("failed");
      if (result.status === "failed") {
        expect(result.error.code).toBe("CLAIM_INTEGRITY_INVALID");
      }
    });
  }

  it("packaged copy accepts a completed when prerequisite as a positive control", async () => {
    const text = "Elena Ruiz granted consent for photos when she signed the release.";
    const input = mediaInput({
      requested_fields: ["consent_subject_name", "consent_media_type", "consent_status"],
      evidence: [source("ev1", [{ block_id: "b1", text }])],
    });
    const output = mediaOutput({
      claims: [
        claim("c1", "consent_subject_name", text, { value: "Elena Ruiz" }),
        claim("c2", "consent_media_type", text, { value: "photo" }),
        claim("c3", "consent_status", text, { value: "granted" }),
      ],
      unknown_fields: [],
    });
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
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
