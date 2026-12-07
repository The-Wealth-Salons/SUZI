import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createMockAdapter,
  createResourceExtractionService,
  validateInput,
} from "../../src/tasks/resource-extract/index.js";
import { computeEvidenceContentSha256 } from "../../src/tasks/resource-extract/digest.js";
import {
  buildInputFromText,
  splitIntoBlocks,
} from "../../examples/resource-extract/build-input.js";
import { displayText } from "../../examples/resource-extract/display.js";
import type { ResourceField } from "../../src/tasks/resource-extract/index.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const DEMO = join(ROOT, "examples", "resource-extract", "demo.ts");
const NO_NETWORK = join(ROOT, "tests", "resource-extract", "fixtures", "no-network.mjs");
const SAMPLES = join(ROOT, "examples", "resource-extract", "samples");

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("SUZI_") || /proxy/i.test(k) || k === "NODE_OPTIONS") continue;
    env[k] = v;
  }
  env["NODE_OPTIONS"] = `--import=${NO_NETWORK}`;
  return env;
}

function runDemo(args: string[]) {
  return spawnSync(process.execPath, [TSX_CLI, DEMO, ...args], {
    cwd: ROOT,
    env: cleanEnv(),
    encoding: "utf8",
    timeout: 60_000,
  });
}

interface SampleFiles {
  manifest: { requested_fields: ResourceField[] };
  documentText: string;
  cannedText: string;
}

function loadSample(id: string): SampleFiles {
  const dir = join(SAMPLES, id);
  const manifest = JSON.parse(
    readFileSync(join(dir, "sample.json"), "utf8"),
  ) as SampleFiles["manifest"];
  return {
    manifest,
    documentText: readFileSync(join(dir, "document.txt"), "utf8"),
    cannedText: readFileSync(join(dir, "canned-output.json"), "utf8"),
  };
}

async function runSampleMock(id: string) {
  const { manifest, documentText, cannedText } = loadSample(id);
  const input = buildInputFromText(documentText, {
    requestedFields: manifest.requested_fields,
    requestId: `demo-test-${id}`,
    retrievedAt: "2026-12-05T12:00:00Z",
  });
  const service = createResourceExtractionService({
    adapter: createMockAdapter({ cannedOutputText: cannedText }),
  });
  return service.execute(input);
}

describe("demo input builder", () => {
  it("splits paragraphs into blocks and produces a contract-valid input", () => {
    const input = buildInputFromText("First paragraph.\n\nSecond paragraph.\n", {
      requestId: "demo-test-x",
      retrievedAt: "2026-12-05T12:00:00Z",
    });
    expect(validateInput(input)).toBe(true);
    const source = input.evidence[0];
    expect(source?.blocks).toEqual([
      { block_id: "b1", text: "First paragraph." },
      { block_id: "b2", text: "Second paragraph." },
    ]);
    expect(source?.content_sha256).toBe(computeEvidenceContentSha256(source?.blocks ?? []));
    expect(input.requested_fields).toHaveLength(14);
  });

  it("rejects empty text instead of building an evidence-free input", () => {
    expect(splitIntoBlocks("  \n\n  ")).toEqual([]);
    expect(() => buildInputFromText("   ")).toThrow(/no evidence text/);
  });
});

describe("bundled samples through the real service (MOCK adapter)", () => {
  it("sample 01 extracts with the qualified cost preserved", async () => {
    const result = await runSampleMock("01");
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      const costs = result.data.claims.filter((c) => c.field === "cost").map((c) => c.value);
      expect(costs).toEqual([
        "Initial consultations are free.",
        "Follow-up appointments cost $50.",
      ]);
      expect(result.data.unknown_fields).toEqual([{ field: "hours", reason: "not_stated" }]);
    }
  });

  it("sample 02 extracts ten fields and reports four as unknown, not guessed", async () => {
    const result = await runSampleMock("02");
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.data.claims).toHaveLength(10);
      expect(result.data.unknown_fields.map((u) => u.field).sort()).toEqual(
        ["accessibility", "application_deadline", "application_requirements", "cost"].sort(),
      );
      const url = result.data.claims.find((c) => c.field === "application_url");
      expect(url?.evidence[0]?.quote).toBe("Apply online at harborlight.example.org/apply");
      expect(url?.evidence[0]?.span.start).toBeGreaterThanOrEqual(0);
    }
  });

  it("sample 03 abstains on multiple resources instead of merging them", async () => {
    const result = await runSampleMock("03");
    expect(result.status).toBe("abstained");
    if (result.status === "abstained") {
      expect(result.reason).toBe("multiple_resources");
      expect(result.data.claims).toEqual([]);
      expect(result.data.unknown_fields).toHaveLength(14);
    }
  });
});

describe("demo CLI (spawned subprocess, no model, no network)", () => {
  it("default run shows the reading view for sample 01 and labels MOCK on stderr", () => {
    const res = runDemo([]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("name: Example Career Center");
    expect(res.stdout).toContain('evidence [b1 chars 23–54]: "Initial consultations are free."');
    expect(res.stdout).toContain("hours: unknown — not stated in the evidence");
    expect(res.stderr).toMatch(/MOCK MODE, NO MODEL/);
  });

  it("sample 03 exits 0 with an abstention, a valid outcome", () => {
    const res = runDemo(["--sample", "03"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("Outcome: abstained");
    expect(res.stderr).toMatch(/abstained \(multiple_resources\)/);
  });

  it("custom text without --live is a usage error, never a fake extraction", () => {
    const res = runDemo(["--text", "A brand new program. It is free."]);
    expect(res.status).toBe(2);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(/MOCK cannot extract from new text/);
  });

  it("--json prints the raw result for piping", () => {
    const res = runDemo(["--sample", "02", "--json"]);
    expect(res.status).toBe(0);
    const parsed = JSON.parse(res.stdout) as { status: string; data: { claims: unknown[] } };
    expect(parsed.status).toBe("ok");
    expect(parsed.data.claims).toHaveLength(10);
  });

  it("--file and --text together are a usage error", () => {
    const res = runDemo(["--file", "doc.txt", "--text", "some text", "--live"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/--file and --text are alternatives/);
  });

  it("MOCK --fields must match the canned response's field set exactly", () => {
    const bad = runDemo(["--sample", "01", "--fields", "name"]);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/canned response for sample 01 covers exactly/);
    const good = runDemo(["--sample", "01", "--fields", "name,cost,hours"]);
    expect(good.status).toBe(0);
    expect(good.stdout).toContain("name: Example Career Center");
  });
});

describe("displayText (reading-view escaping)", () => {
  it("escapes control characters and line breaks, keeps ordinary text verbatim", () => {
    expect(displayText("plain text $50.")).toBe("plain text $50.");
    expect(displayText("line one\nline two")).toBe("line one\\nline two");
    expect(displayText("a\rb\tc")).toBe("a\\rb\\tc");
    expect(displayText("bell\u0007x")).toBe("bell\\u0007x");
    expect(displayText("esc\u001b[31mred")).toBe("esc\\u001b[31mred");
  });
});
