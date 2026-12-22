import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createMockAdapter as createSkillMockAdapter,
  createNeedInterpretationService as createSkillService,
<<<<<<< HEAD
} from "../../skills/need.interpret.v1/src/tasks/need-interpret/index.js";
import type { NeedInterpretationOutput } from "../../src/tasks/need-interpret/types.js";

=======
  computeEvidenceContentSha256,
} from "../../skills/need.interpret.v1/src/tasks/need-interpret/index.js";
import type { NeedInterpretationOutput } from "../../src/tasks/need-interpret/types.js";

function addEvidenceSource(input: Record<string, unknown>, evidenceId: string, text: string): Record<string, unknown> {
  const blocks = [{ block_id: "b1", text }];
  const source = {
    evidence_id: evidenceId,
    source_ref: `suzi-synthetic:source/${evidenceId}`,
    source_kind: "community_submission",
    retrieved_at: "2026-12-10T12:00:00Z",
    language_hint: "en",
    content_sha256: computeEvidenceContentSha256(blocks),
    blocks,
    provenance: {
      record_ref: `suzi-synthetic:record/${evidenceId}`,
      origin_kind: "community_contribution",
      collected_by_ref: "suzi-synthetic:collector/test",
      collection_method: "community_form",
      contribution_ref: `suzi-synthetic:contribution/${evidenceId}`,
      rights_record_ref: "suzi-synthetic:rights/test",
      handling_policy_ref: "suzi-synthetic:policy/test",
      preparation: [],
      verification_state: "unreviewed",
    },
  };
  return { ...input, evidence: [...(input["evidence"] as Record<string, unknown>[]), source] };
}

>>>>>>> origin/main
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

  it("rejects a two-word value where only one token overlaps (P1 two-token bypass)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    // c9's genuine value is "I prefer to speak in Spanish …" with quote ending
    // "… in Spanish if someone is available."  Tamper it to "Spanish undocumented"
    // — two word tokens, only one ("spanish") overlaps.  Without the floor-2
    // gate this would pass at 50 % with ceil(2 × 0.5) = 1 match.
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c9"
          ? { ...claim, value: "Spanish undocumented" }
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

  it("rejects a decimal amount whose digit groups are swapped relative to the quote (P3 unordered-numeric gate)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    // c5's genuine value is "The rent is $850 and I can pay $300 …" with quote
    // ending "… so I need help with the".  The quote contributes numeric tokens
    // {850, 300}.  Tamper the value to "$300.850" so the old unordered-set
    // check sees {300, 850} (both present) and passes, while the
    // decimal-preservation fix keeps "300.850" as one token and correctly
    // detects it is absent from the quote set.
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c5"
          ? {
              ...claim,
              value: "The rent is $300.850 and I can pay $300, so I need help with the rest.",
            }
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
<<<<<<< HEAD
=======

  it("passes an exact short literal value that matches the quote (P2 short-literal regression)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c9"
          ? { ...claim, value: "by", evidence: [{ evidence_id: "ev-0001", block_id: "b1", quote: "by bus" }] }
          : claim,
      ),
    };
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(tampered) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("passes a longer unspaced-script value 東京駅 that is a contiguous substring of the quote (P4 unspaced-script gate)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-unspaced-tokyo-station",
      "東京駅で助けが必要です。",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c9"
          ? { ...claim, value: "東京駅", evidence: [{ evidence_id: "ev-unspaced-tokyo-station", block_id: "b1", quote: "東京駅で助けが必要です。" }] }
          : claim,
      ),
    };
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(tampered) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("passes a longer Hangul value 서울역 that is a contiguous substring of the quote (P4 unspaced-script gate)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-unspaced-seoul-station",
      "서울역에서 도움이 필요합니다.",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c9"
          ? { ...claim, value: "서울역", evidence: [{ evidence_id: "ev-unspaced-seoul-station", block_id: "b1", quote: "서울역에서 도움이 필요합니다." }] }
          : claim,
      ),
    };
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(tampered) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("rejects a short value that is only a substring inside a longer word (P3 boundary gate)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c9"
          ? { ...claim, value: "LA", evidence: [{ evidence_id: "ev-0001", block_id: "b1", quote: "a place I can reach" }] }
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

  it("rejects a short value NOT present in the quote (P2 short-literal regression)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c9"
          ? { ...claim, value: "NY", evidence: [{ evidence_id: "ev-0001", block_id: "b1", quote: "in Spanish" }] }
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

  it("rejects €300 currency change against a $300 quote (P2 currency sign gate)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c5"
          ? { ...claim, value: "The rent is $850 and I can pay €300, so I need help with the rest." }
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

  it("rejects $-300 sign change against a $300 quote (P2 currency sign gate)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c5"
          ? { ...claim, value: "The rent is $850 and I can pay $-300, so I need help with the rest." }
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

  it("rejects −300 (U+2212 minus) sign change against a $300 quote (P2 Unicode minus gate)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c5"
          ? { ...claim, value: "The rent is $850 and I can pay −300, so I need help with the rest." }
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

  it("passes −300 (U+2212 minus) value against a quote stating the negative amount (P2 Unicode minus gate)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-unicode-minus",
      "I can pay −300.",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c5"
          ? {
              ...claim,
              value: "I can pay −300.",
              evidence: [{ evidence_id: "ev-unicode-minus", block_id: "b1", quote: "I can pay −300." }],
            }
          : claim,
      ),
    };
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(tampered) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("passes ASCII -300 value against a −300 (U+2212 minus) quote (P2 Unicode minus gate)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-unicode-minus-ascii",
      "I can pay −300.",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c5"
          ? {
              ...claim,
              value: "I can pay -300.",
              evidence: [
                { evidence_id: "ev-unicode-minus-ascii", block_id: "b1", quote: "I can pay −300." },
              ],
            }
          : claim,
      ),
    };
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(tampered) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("passes $300 vs $300 exact currency match (P2 currency sign gate)", async () => {
    const input: unknown = JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8"));
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(base) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("rejects a currency swap between two amounts (P3 numeric full-token sequence gate)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-swap-currency",
      "I can pay $300 or €300.",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c5"
          ? {
              ...claim,
              value: "I can pay €300 or $300.",
              evidence: [{ evidence_id: "ev-swap-currency", block_id: "b1", quote: "I can pay $300 or €300." }],
            }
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

  it("rejects a sign swap between two amounts (P3 numeric full-token sequence gate)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-swap-sign",
      "I can pay $300 or $-300.",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c5"
          ? {
              ...claim,
              value: "I can pay $-300 or $300.",
              evidence: [{ evidence_id: "ev-swap-sign", block_id: "b1", quote: "I can pay $300 or $-300." }],
            }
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

  it("rejects a mixed-length value whose short token is not in the quote (P3 mixed-length gate)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-mixed-la-ny",
      "I need housing in NY.",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c3"
          ? {
              ...claim,
              value: "housing in LA",
              evidence: [{ evidence_id: "ev-mixed-la-ny", block_id: "b1", quote: "I need housing in NY." }],
            }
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

  it("rejects a mixed-length value that adds an unsupported short negation (P3 mixed-length gate)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-mixed-no-housing",
      "I need housing.",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c2"
          ? {
              ...claim,
              value: "no housing",
              evidence: [{ evidence_id: "ev-mixed-no-housing", block_id: "b1", quote: "I need housing." }],
            }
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

  it("passes a mixed-length value whose short token is present in the quote (P3 mixed-length control)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-mixed-la-ok",
      "I need housing in LA.",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c3"
          ? {
              ...claim,
              value: "housing in LA",
              evidence: [{ evidence_id: "ev-mixed-la-ok", block_id: "b1", quote: "I need housing in LA." }],
            }
          : claim,
      ),
    };
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(tampered) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });

  it("passes a value whose short negation token is genuinely present in the quote (P3 mixed-length control)", async () => {
    const input = addEvidenceSource(
      JSON.parse(readFileSync(join(SKILL, "sample", "input.json"), "utf8")) as Record<string, unknown>,
      "ev-mixed-no-ok",
      "I need no housing.",
    );
    const base: NeedInterpretationOutput = JSON.parse(
      readFileSync(join(SKILL, "sample", "mock-model-output.json"), "utf8"),
    );
    const tampered: NeedInterpretationOutput = {
      ...base,
      claims: base.claims.map((claim) =>
        claim.claim_id === "c2"
          ? {
              ...claim,
              value: "no housing",
              evidence: [{ evidence_id: "ev-mixed-no-ok", block_id: "b1", quote: "I need no housing." }],
            }
          : claim,
      ),
    };
    const service = createSkillService({
      adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(tampered) }),
    });
    const result = await service.execute(input);
    expect(result.status).toBe("ok");
  });
>>>>>>> origin/main
});
