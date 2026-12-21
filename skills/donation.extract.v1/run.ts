/**
 * donation.extract.v1 skill runner — self-contained inside this folder.
 *
 *   npx tsx run.ts                                  # offline MOCK, bundled sample
 *   npx tsx run.ts --adapter mock --input my.json   # MOCK, your contract input
 *   npx tsx run.ts --adapter live --input my.json   # real model (needs SUZI_MODEL_* env)
 *
 * stdout: exactly one JSON result (safe to redirect). stderr: warnings/errors.
 * Exit codes: 0 ok or valid abstention; 1 extraction failed (status "failed");
 * 2 usage, file, JSON or model-configuration error; 3 unexpected runner error.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  computeEvidenceContentSha256,
  createLiveAdapter,
  createMockAdapter,
  createDonationExtractionService,
  DONATION_FIELDS,
  liveAdapterConfigFromEnv,
  ModelConfigurationError,
} from "./src/tasks/donation-extract/index.js";
import type { ExtractionAdapter } from "./src/tasks/donation-extract/index.js";

const HERE = new URL("./", import.meta.url);
const DEFAULT_INPUT = fileURLToPath(new URL("sample/input.json", HERE));
const MOCK_OUTPUT = fileURLToPath(new URL("sample/mock-model-output.json", HERE));

const USAGE = `usage: run.ts [--adapter <mock|live>] [--mode <mock|live>] [--input <path>] [--out <path>]
  --adapter mock  offline MOCK: canned response for the bundled sample, no model, no network (default)
  --adapter live  real model via the live adapter; requires SUZI_MODEL_BASE_URL and SUZI_MODEL_ID
  --mode <mock|live>  alias for --adapter (used by the baseline receipt command)
  --input <path>  input JSON, or a .md/.txt letter which is wrapped into a contract input (default: sample/input.json in this skill folder)
  --out <path>    write the JSON result to this file instead of stdout`;

class UsageError extends Error {}

function readJsonFile(path: string, label: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown";
    throw new UsageError(`cannot read ${label} (${code === "ENOENT" ? "file not found" : code})`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`${label} is not valid JSON`);
  }
}

function readInputFile(path: string): unknown {
  if (!/\.(md|txt)$/i.test(path)) return readJsonFile(path, "input file");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown";
    throw new UsageError(`cannot read input file (${code === "ENOENT" ? "file not found" : code})`);
  }
  const blocks = text
    .split(/\n\s*\n/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .map((t, i) => ({ block_id: `b${i + 1}`, text: t }));
  if (blocks.length === 0) throw new UsageError("input file is empty");
  return {
    contract_version: "1.0",
    request_id: "baseline-donation-0001",
    target: { mode: "new_submission" },
    requested_fields: [...DONATION_FIELDS],
    evidence: [
      {
        evidence_id: "ev-0001",
        source_ref: "suzi-synthetic:source/baseline-letter",
        source_kind: "provider_material",
        retrieved_at: "2026-12-21T12:00:00Z",
        language_hint: "en",
        content_sha256: computeEvidenceContentSha256(blocks),
        blocks,
        provenance: {
          record_ref: "suzi-synthetic:record/baseline-letter",
          origin_kind: "provider_publication",
          collected_by_ref: "suzi-synthetic:collector/baseline",
          collection_method: "manual_entry",
          verification_state: "unreviewed",
          rights_record_ref: "suzi-synthetic:rights/synthetic-example",
          handling_policy_ref: "suzi-synthetic:policy/public-synthetic",
          preparation: [],
        },
      },
    ],
    governance: {
      provider_ref: "suzi-synthetic:org/baseline-provider",
      subject_refs: ["suzi-synthetic:community/baseline-subjects"],
      viewer_refs: [
        "suzi-synthetic:org/baseline-provider",
        "suzi-synthetic:team/support-reviewers",
      ],
      consent: {
        basis: "provider_consent",
        disclosed_use: "Extract the letter's stated fields for support-request review.",
      },
    },
  };
}

function buildAdapter(kind: string | undefined): ExtractionAdapter {
  const adapterKind = kind ?? "mock";
  if (adapterKind === "mock") {
    process.stderr.write(
      "WARNING: MOCK MODE, NO MODEL. The adapter returns a canned response written for the bundled sample evidence. " +
        "This demonstrates the offline workflow and real validation; it is not inference and says nothing about model accuracy.\n",
    );
    const canned = readFileSync(MOCK_OUTPUT, "utf8");
    return createMockAdapter({ cannedOutputText: canned });
  }
  if (adapterKind === "live") {
    return createLiveAdapter(liveAdapterConfigFromEnv(process.env));
  }
  throw new UsageError("unknown --adapter value");
}

async function main(): Promise<number> {
  let values: {
    adapter?: string | undefined;
    mode?: string | undefined;
    input?: string | undefined;
    out?: string | undefined;
    help?: boolean | undefined;
  };
  try {
    ({ values } = parseArgs({
      options: {
        adapter: { type: "string" },
        mode: { type: "string" },
        input: { type: "string" },
        out: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    throw new UsageError("unrecognized arguments");
  }
  if (values.help) {
    process.stderr.write(`${USAGE}\n`);
    return 0;
  }
  const adapter = buildAdapter(values.adapter ?? values.mode);
  const input = readInputFile(values.input ?? DEFAULT_INPUT);
  const service = createDonationExtractionService({ adapter });
  const result = await service.execute(input);
  const rendered = `${JSON.stringify(result, null, 2)}\n`;
  if (values.out !== undefined) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(values.out, rendered, "utf8");
  } else {
    process.stdout.write(rendered);
  }
  if (result.status === "failed") {
    process.stderr.write(`error: extraction failed with ${result.error.code}.\n`);
    return 1;
  }
  if (result.status === "abstained") {
    process.stderr.write(`note: the task abstained (${result.reason}); this is a valid outcome.\n`);
  }
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof UsageError || error instanceof ModelConfigurationError) {
      process.stderr.write(`error: ${error.message}\n${USAGE}\n`);
      process.exitCode = 2;
      return;
    }
    process.stderr.write("error: unexpected runner failure (details withheld)\n");
    process.exitCode = 3;
  },
);
