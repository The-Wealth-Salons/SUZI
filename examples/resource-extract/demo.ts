/**
 * resource.extract.v1 demo: the two-minute path to a real extraction.
 *
 *   npm run --silent demo                          # sample 01, offline MOCK
 *   npm run --silent demo -- --sample 02           # sample 02, offline MOCK
 *   npm run --silent demo -- --sample 03           # a valid abstention, offline MOCK
 *   npm run --silent demo -- --live --file doc.txt # YOUR text, real model (needs SUZI_MODEL_* env)
 *   npm run --silent demo -- --json                # machine-readable result instead of the reading view
 *
 * MOCK mode returns a canned response written for the bundled sample it runs
 * on. Everything after the adapter is the real pipeline: digest checks,
 * schema validation, verbatim-quote and span resolution, field coverage and
 * the receipt. MOCK says nothing about model accuracy, and it cannot extract
 * from new text — a canned reply's quotes would not resolve against evidence
 * it was never written for, so custom text requires --live.
 *
 * Exit codes mirror run.ts: 0 ok or valid abstention; 1 extraction failed;
 * 2 usage, file, JSON or model-configuration error; 3 unexpected failure.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  createLiveAdapter,
  createMockAdapter,
  createResourceExtractionService,
  liveAdapterConfigFromEnv,
  ModelConfigurationError,
} from "../../src/tasks/resource-extract/index.js";
import type {
  ExtractionAdapter,
  ResourceExtractionResult,
  ResourceField,
} from "../../src/tasks/resource-extract/index.js";
import { buildInputFromText } from "./build-input.js";
import { displayText } from "./display.js";

const SAMPLES_DIR = new URL("samples/", import.meta.url);
const SAMPLE_IDS = ["01", "02", "03"] as const;

const USAGE = `usage: demo.ts [--sample <01|02|03>] [--file <path.txt> | --text <text>] [--live] [--json] [--fields <a,b,c>]
  --sample   bundled sample document (default 01); MOCK works offline
  --file     your own plain-text document (requires --live)
  --text     your own text, inline (requires --live)
  --live     real model via the live adapter; requires SUZI_MODEL_BASE_URL and SUZI_MODEL_ID
  --json     print the raw result JSON instead of the reading view
  --fields   comma-separated requested fields (default: the sample's set, or all fields for your text)`;

class UsageError extends Error {}

interface SampleManifest {
  id: string;
  title: string;
  about: string;
  requested_fields: ResourceField[];
  document: string;
  canned: string;
}

function readTextFile(path: string, label: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown";
    throw new UsageError(`cannot read ${label} (${code === "ENOENT" ? "file not found" : code})`);
  }
}

function loadSample(id: string): {
  manifest: SampleManifest;
  documentText: string;
  cannedText: string;
} {
  const dir = new URL(`${id}/`, SAMPLES_DIR);
  const manifestRaw = readTextFile(
    fileURLToPath(new URL("sample.json", dir)),
    `sample ${id} manifest`,
  );
  let manifest: SampleManifest;
  try {
    manifest = JSON.parse(manifestRaw) as SampleManifest;
  } catch {
    throw new UsageError(`sample ${id} manifest is not valid JSON`);
  }
  const documentText = readTextFile(
    fileURLToPath(new URL(manifest.document, dir)),
    `sample ${id} document`,
  );
  const cannedText = readTextFile(
    fileURLToPath(new URL(manifest.canned, dir)),
    `sample ${id} canned output`,
  );
  return { manifest, documentText, cannedText };
}

const UNKNOWN_REASON_TEXT: Record<string, string> = {
  not_stated: "not stated in the evidence",
  ambiguous: "ambiguous in the evidence",
  unreadable: "unreadable in the evidence",
  target_unclear: "the target resource is unclear",
};

const ABSTENTION_TEXT: Record<string, string> = {
  insufficient_evidence: "the evidence does not support an extraction",
  multiple_resources:
    "the evidence describes more than one resource, so no single record was built",
  target_not_identifiable: "the target resource could not be identified in the evidence",
  unsupported_language: "the evidence language is not supported",
  outside_task_scope: "the evidence is outside this task's scope",
};

const FAILURE_TEXT: Record<string, string> = {
  INVALID_INPUT: "the input failed contract validation before any model call",
  INVALID_JSON: "the model reply was not JSON",
  OUTPUT_SCHEMA_INVALID: "the model reply did not satisfy the output contract",
  EVIDENCE_REFERENCE_INVALID: "the model cited evidence that does not exist",
  EVIDENCE_QUOTE_INVALID:
    "a quoted span was missing, repeated or inexact in the evidence — the result was rejected, not repaired",
  FIELD_COVERAGE_INVALID: "the reply did not account for every requested field",
  CLAIM_INTEGRITY_INVALID: "the reply's claims or conflicts were internally inconsistent",
  MODEL_OUTPUT_TRUNCATED: "the model reply hit the output limit",
  MODEL_REFUSAL: "the model refused or was filtered",
  MODEL_UNAVAILABLE: "the model could not be reached or returned an unusable response",
};

function renderReadingView(result: ResourceExtractionResult, heading: string): string {
  const lines: string[] = [heading, ""];
  if (result.status === "failed") {
    lines.push(`Extraction failed: ${result.error.code}`);
    lines.push(FAILURE_TEXT[result.error.code] ?? "the extraction did not complete");
    lines.push("Nothing was repaired, guessed or partially returned.");
    return lines.join("\n");
  }
  const data = result.data;
  if (data.outcome === "abstained") {
    lines.push(
      `Outcome: abstained — ${ABSTENTION_TEXT[data.abstention_reason ?? ""] ?? data.abstention_reason}`,
    );
  } else {
    lines.push("Outcome: extracted");
  }
  lines.push("");
  // Values, quotes and descriptions are model/evidence-supplied text: escape
  // control characters at this display boundary (see display.ts). The result
  // object and --json keep the verbatim data.
  for (const claim of data.claims) {
    lines.push(`${claim.field}: ${displayText(claim.value)}`);
    for (const ref of claim.evidence) {
      lines.push(
        `  evidence [${ref.block_id} chars ${ref.span.start}–${ref.span.end}]: "${displayText(ref.quote)}"`,
      );
    }
  }
  for (const unknown of data.unknown_fields) {
    lines.push(
      `${unknown.field}: unknown — ${UNKNOWN_REASON_TEXT[unknown.reason] ?? unknown.reason}`,
    );
  }
  for (const conflict of data.conflicts) {
    lines.push(`conflict on ${conflict.field}: ${displayText(conflict.description)}`);
  }
  for (const flag of data.review_flags) {
    const refs = flag.evidence.map((ref) => `"${displayText(ref.quote)}"`).join(", ");
    lines.push(`review flag ${flag.code}: ${refs}`);
  }
  const receipt = data.receipt;
  lines.push("");
  lines.push(
    `receipt: prompt ${receipt.prompt_package} · adapter ${receipt.adapter.adapter_id} (${receipt.adapter.model_ref}) · ` +
      `attempts ${receipt.attempts} · tokens in ${receipt.usage.input_tokens} / out ${receipt.usage.output_tokens} · all validations passed`,
  );
  return lines.join("\n");
}

interface DemoPlan {
  adapter: ExtractionAdapter;
  heading: string;
  documentText: string;
  requestedFields?: readonly ResourceField[];
  nameHint?: string;
}

function plan(values: {
  sample?: string | undefined;
  file?: string | undefined;
  text?: string | undefined;
  live?: boolean | undefined;
  fields?: string | undefined;
}): DemoPlan {
  if (values.file !== undefined && values.text !== undefined) {
    throw new UsageError("--file and --text are alternatives — pass one, not both");
  }
  const custom = values.file !== undefined || values.text !== undefined;
  if (custom && values.sample !== undefined) {
    throw new UsageError("choose either a bundled --sample or your own --file/--text, not both");
  }
  const fields = values.fields
    ? (values.fields
        .split(",")
        .map((f) => f.trim())
        .filter((f) => f.length > 0) as ResourceField[])
    : undefined;

  if (!custom) {
    const id = values.sample ?? "01";
    if (!(SAMPLE_IDS as readonly string[]).includes(id)) {
      throw new UsageError(`unknown sample "${id}" (have: ${SAMPLE_IDS.join(", ")})`);
    }
    const { manifest, documentText, cannedText } = loadSample(id);
    if (values.live) {
      const adapter = createLiveAdapter(liveAdapterConfigFromEnv(process.env));
      return {
        adapter,
        heading: `SUZI resource.extract.v1 — sample ${id} "${manifest.title}" · LIVE model`,
        documentText,
        requestedFields: fields ?? manifest.requested_fields,
      };
    }
    if (fields) {
      // A canned reply accounts for exactly one field set. Asking MOCK for any
      // other set can only fail coverage inside the service, so say so here,
      // as a usage error, before any of that machinery runs.
      let covered: Set<string> | undefined;
      try {
        const canned = JSON.parse(cannedText) as {
          claims?: { field: string }[];
          unknown_fields?: { field: string }[];
        };
        covered = new Set([
          ...(canned.claims ?? []).map((c) => c.field),
          ...(canned.unknown_fields ?? []).map((u) => u.field),
        ]);
      } catch {
        covered = undefined; // unparseable canned output: the service reports it properly
      }
      if (covered && (covered.size !== fields.length || fields.some((f) => !covered.has(f)))) {
        throw new UsageError(
          `MOCK's canned response for sample ${id} covers exactly: ${[...covered].join(", ")}. ` +
            `--fields must match that set in MOCK mode — drop --fields, or run --live to choose fields freely.`,
        );
      }
    }
    process.stderr.write(
      "MOCK MODE, NO MODEL. The adapter returns a canned response written for this sample's evidence. " +
        "The validation, quote checks and receipt are real; the inference is not.\n",
    );
    return {
      adapter: createMockAdapter({ cannedOutputText: cannedText }),
      heading: `SUZI resource.extract.v1 — sample ${id} "${manifest.title}" · MOCK (no model)`,
      documentText,
      requestedFields: fields ?? manifest.requested_fields,
    };
  }

  if (!values.live) {
    throw new UsageError(
      "MOCK cannot extract from new text: its canned response was written for the bundled samples, " +
        "and its quotes would not resolve against your evidence. Re-run with --live and SUZI_MODEL_* set (see README), " +
        "or use --sample to see the offline demo.",
    );
  }
  const adapter = createLiveAdapter(liveAdapterConfigFromEnv(process.env));
  const documentText =
    values.text !== undefined ? values.text : readTextFile(values.file as string, "input document");
  return {
    adapter,
    heading: "SUZI resource.extract.v1 — your document · LIVE model",
    documentText,
    ...(fields ? { requestedFields: fields } : {}),
  };
}

async function main(): Promise<number> {
  let values: {
    sample?: string | undefined;
    file?: string | undefined;
    text?: string | undefined;
    live?: boolean | undefined;
    json?: boolean | undefined;
    fields?: string | undefined;
    help?: boolean | undefined;
  };
  try {
    ({ values } = parseArgs({
      options: {
        sample: { type: "string" },
        file: { type: "string" },
        text: { type: "string" },
        live: { type: "boolean" },
        json: { type: "boolean" },
        fields: { type: "string" },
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
  const demoPlan = plan(values);
  const input = buildInputFromText(demoPlan.documentText, {
    ...(demoPlan.requestedFields ? { requestedFields: demoPlan.requestedFields } : {}),
    ...(demoPlan.nameHint ? { nameHint: demoPlan.nameHint } : {}),
  });
  const service = createResourceExtractionService({ adapter: demoPlan.adapter });
  const result = await service.execute(input);
  if (values.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`${renderReadingView(result, demoPlan.heading)}\n`);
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
    if (error instanceof Error && error.message.startsWith("no evidence text")) {
      process.stderr.write(`error: ${error.message}\n${USAGE}\n`);
      process.exitCode = 2;
      return;
    }
    process.stderr.write("error: unexpected demo failure (details withheld)\n");
    process.exitCode = 3;
  },
);
