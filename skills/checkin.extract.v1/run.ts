/**
 * checkin.extract.v1 skill runner — self-contained inside this folder.
 *
 *   npx tsx run.ts                                  # offline MOCK, bundled sample
 *   npx tsx run.ts --adapter mock --input my.json   # MOCK, your contract input
 *   npx tsx run.ts --adapter live --input my.json   # real model (needs SUZI_MODEL_* env)
 *   npx tsx run.ts --mode live --input sheet.md --out result.json
 *                                                   # real model on a plain
 *                                                   # markdown/text check-in sheet
 *
 * stdout: exactly one JSON result (safe to redirect), unless --out is given,
 * in which case the result JSON is written to that file. stderr: warnings/errors.
 * Exit codes: 0 ok or valid abstention; 1 extraction failed (status "failed");
 * 2 usage, file, JSON or model-configuration error; 3 unexpected runner error.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  computeEvidenceContentSha256,
  createLiveAdapter,
  createMockAdapter,
  createCheckinExtractionService,
  liveAdapterConfigFromEnv,
  ModelConfigurationError,
} from "./src/tasks/checkin-extract/index.js";
import type { ExtractionAdapter } from "./src/tasks/checkin-extract/index.js";

const HERE = new URL("./", import.meta.url);
const DEFAULT_INPUT = fileURLToPath(new URL("sample/input.json", HERE));
const MOCK_OUTPUT = fileURLToPath(new URL("sample/mock-model-output.json", HERE));

const USAGE = `usage: run.ts [--adapter <mock|live>] [--mode <mock|live>] [--input <path>] [--out <path>]
  --adapter mock  offline MOCK: canned response for the bundled sample, no model, no network (default)
  --adapter live  real model via the live adapter; requires SUZI_MODEL_BASE_URL and SUZI_MODEL_ID
  --mode <mock|live>  alias for --adapter (used by the live-baseline lane)
  --input <path>  input JSON, or a .md/.txt check-in sheet (default: sample/input.json in this skill folder)
  --out <path>    write the result JSON to this file instead of stdout`;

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

/**
 * Wrap a plain markdown/text check-in sheet as a contract input: one
 * evidence source with one block carrying the whole text, under a
 * synthetic local-run governance block. Used only by this runner for
 * local/live-baseline runs; library callers supply a full contract input.
 */
function wrapSheetText(text: string): unknown {
  const blocks = [{ block_id: "b1", text }];
  return {
    contract_version: "1.0",
    request_id: "local-run-checkin-0001",
    target: { mode: "new_event" },
    requested_fields: [
      "event_name",
      "event_date",
      "event_host",
      "venue",
      "organizer_contact",
      "attendees",
      "attendee_count",
      "notes",
    ],
    evidence: [
      {
        evidence_id: "ev-0001",
        source_ref: "suzi-local:source/checkin-sheet",
        source_kind: "provider_material",
        retrieved_at: "2026-12-21T12:00:00Z",
        language_hint: "en",
        content_sha256: computeEvidenceContentSha256(blocks),
        blocks,
        provenance: {
          record_ref: "suzi-local:record/checkin-sheet",
          origin_kind: "provider_publication",
          collected_by_ref: "suzi-local:collector/runner",
          collection_method: "manual_entry",
          verification_state: "unreviewed",
          rights_record_ref: "suzi-local:rights/local-run",
          handling_policy_ref: "suzi-local:policy/local-run",
          preparation: [],
        },
      },
    ],
    governance: {
      provider_ref: "suzi-local:org/sheet-provider",
      subject_refs: ["suzi-local:community/sheet-attendees"],
      viewer_refs: ["suzi-local:org/sheet-provider", "suzi-local:team/event-organizers"],
      consent: {
        basis: "provider_consent",
        disclosed_use:
          "Extract the check-in sheet's stated fields and attendee rows for event follow-up. Attendee contact details are personal data.",
      },
    },
  };
}

function readInput(path: string): unknown {
  if (/\.(md|markdown|txt)$/i.test(path)) {
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "unknown";
      throw new UsageError(`cannot read input file (${code === "ENOENT" ? "file not found" : code})`);
    }
    return wrapSheetText(text);
  }
  return readJsonFile(path, "input file");
}

function buildAdapter(kind: string | undefined): ExtractionAdapter {
  const adapterKind = kind ?? "mock";
  if (adapterKind === "mock") {
    process.stderr.write(
      "WARNING: MOCK MODE, NO MODEL. The adapter returns a canned response written for the bundled sample evidence. " +
        "This demonstrates the offline workflow and real validation; it is not inference and says nothing about model accuracy.\n",
    );
    let canned: string;
    try {
      canned = readFileSync(MOCK_OUTPUT, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "unknown";
      throw new UsageError(
        `cannot read canned model output (${code === "ENOENT" ? "file not found" : code})`,
      );
    }
    return createMockAdapter({ cannedOutputText: canned });
  }
  if (adapterKind === "live") {
    return createLiveAdapter(liveAdapterConfigFromEnv(process.env));
  }
  throw new UsageError("unknown --adapter/--mode value");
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
  if (values.adapter !== undefined && values.mode !== undefined && values.adapter !== values.mode) {
    throw new UsageError("--adapter and --mode disagree");
  }
  const adapter = buildAdapter(values.adapter ?? values.mode);
  const input = readInput(values.input ?? DEFAULT_INPUT);
  const service = createCheckinExtractionService({ adapter });
  const result = await service.execute(input);
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (values.out !== undefined) {
    try {
      writeFileSync(values.out, text, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "unknown";
      throw new UsageError(
        `cannot write output file (${code === "ENOENT" ? "file not found" : code})`,
      );
    }
  } else {
    process.stdout.write(text);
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
