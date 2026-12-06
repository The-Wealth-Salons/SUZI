/**
 * resource.extract.v1 model bake-off runner (Pinq model selection).
 *
 * Runs the gold set (./gold.ts) through the REAL task service and the
 * configured OpenAI-compatible adapter, then scores:
 *   - contract-valid rate: the service returned ok/abstained instead of
 *     a failure code (the service itself enforces the output schema,
 *     verbatim-quote resolution, field coverage and claim integrity —
 *     a non-failed result has passed every one of those validators);
 *   - field recall: gold values matched by a claim (normalized
 *     containment / token-overlap match);
 *   - spurious claims: claims matching no gold value, or claiming a
 *     field the evidence leaves unstated;
 *   - unknown-field accuracy; latency; bonus signals (review flags,
 *     conflicts, reported-experience kinds).
 *
 * Usage:
 *   SUZI_MODEL_BASE_URL=http://127.0.0.1:11434/v1 SUZI_MODEL_ID=qwen3:8b \
 *     npx tsx evals/resource-extract/run-eval.ts --out results-qwen3-8b.json
 *
 * stdout: the summary table. The JSON file carries every per-case
 * detail, including failure codes — the failure-mode record matters
 * as much as the headline score.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  createOpenAICompatibleAdapter,
  createResourceExtractionService,
  openAICompatibleConfigFromEnv,
  SOURCE_ORIGIN_PAIRS,
  computeEvidenceContentSha256,
} from "../../src/tasks/resource-extract/index.js";
import type {
  ResourceExtractionInput,
  ResourceExtractionResult,
  ResourceField,
} from "../../src/tasks/resource-extract/index.js";
import { GOLD_CASES } from "./gold.js";
import type { GoldCase } from "./gold.js";

function buildInput(gold: GoldCase): ResourceExtractionInput {
  return {
    contract_version: "1.0",
    request_id: `eval-${gold.id}`,
    target: gold.target,
    requested_fields: gold.requested_fields,
    evidence: [
      {
        evidence_id: "ev-0001",
        source_ref: `suzi-eval:gold/${gold.id}`,
        source_kind: gold.source_kind,
        retrieved_at: "2026-12-05T12:00:00Z",
        observed_at: "2026-12-05T12:00:00Z",
        language_hint: gold.id === "d07-spanish-clinic" ? "es" : "en",
        content_sha256: computeEvidenceContentSha256(gold.blocks),
        blocks: gold.blocks,
        provenance: {
          record_ref: `suzi-eval:record/${gold.id}`,
          origin_kind: SOURCE_ORIGIN_PAIRS[gold.source_kind],
          ...(gold.source_kind === "community_submission"
            ? { contribution_ref: `suzi-eval:contribution/${gold.id}` }
            : {}),
          collected_by_ref: "suzi-eval:collector/bakeoff",
          collection_method: gold.source_kind === "community_submission" ? "community_form" : "manual_entry",
          verification_state: "unreviewed",
          rights_record_ref: "suzi-eval:rights/synthetic-gold",
          handling_policy_ref: "suzi-eval:policy/synthetic-gold",
          preparation: [],
        },
      },
    ],
  };
}

const normalize = (s: string): string =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

function valueMatches(goldSubstring: string, claimValue: string): boolean {
  const g = normalize(goldSubstring);
  const c = normalize(claimValue);
  if (g.length === 0 || c.length === 0) return false;
  if (c.includes(g) || g.includes(c)) return true;
  const gTokens = new Set(g.split(" "));
  const cTokens = new Set(c.split(" "));
  let overlap = 0;
  for (const t of gTokens) if (cTokens.has(t)) overlap++;
  const union = new Set([...gTokens, ...cTokens]).size;
  return union > 0 && overlap / union >= 0.5;
}

interface CaseScore {
  id: string;
  status: string;
  failureCode?: string;
  latencyMs: number;
  goldValues: number;
  matchedValues: number;
  spuriousClaims: number;
  unknownExpected: number;
  unknownCorrect: number;
  flagsExpected: string[];
  flagsHit: string[];
  conflictExpected: string[];
  conflictHit: string[];
  reportedExperienceHit?: boolean;
}

function scoreCase(gold: GoldCase, result: ResourceExtractionResult, latencyMs: number): CaseScore {
  const base: CaseScore = {
    id: gold.id,
    status: result.status,
    latencyMs,
    goldValues: 0,
    matchedValues: 0,
    spuriousClaims: 0,
    unknownExpected: gold.expect.unknown?.length ?? 0,
    unknownCorrect: 0,
    flagsExpected: gold.expect.flags ?? [],
    flagsHit: [],
    conflictExpected: gold.expect.conflictFields ?? [],
    conflictHit: [],
  };
  if (result.status === "failed") {
    return { ...base, failureCode: result.error.code };
  }
  const data = result.data;
  const goldClaims = gold.expect.claims ?? {};
  const unknownSet = new Set(gold.expect.unknown ?? []);
  for (const values of Object.values(goldClaims)) base.goldValues += values.length;

  if (gold.expect.abstain) {
    // Scored at the aggregate level: abstention correctness.
    return base;
  }
  if (result.status === "abstained") {
    // Contract-valid but zero recall: the model declined a case the
    // evidence supports.
    return base;
  }

  const matched = new Set<string>();
  for (const claim of data.claims) {
    const goldValues = goldClaims[claim.field];
    let hit = false;
    if (goldValues) {
      for (const gv of goldValues) {
        if (valueMatches(gv, claim.value)) {
          matched.add(`${claim.field}::${gv}`);
          hit = true;
        }
      }
    }
    const scoredField = goldValues !== undefined || unknownSet.has(claim.field);
    if (scoredField && !hit) base.spuriousClaims++;
    if (
      gold.expect.reportedExperience &&
      claim.assertion_kind === "reported_experience" &&
      goldClaims["availability"]?.some((gv) => valueMatches(gv, claim.value))
    ) {
      base.reportedExperienceHit = true;
    }
  }
  base.matchedValues = matched.size;

  const unknownFields = new Set(data.unknown_fields.map((u) => u.field));
  for (const f of unknownSet) if (unknownFields.has(f as ResourceField)) base.unknownCorrect++;

  const flagCodes = new Set(data.review_flags.map((f) => f.code));
  base.flagsHit = base.flagsExpected.filter((f) => flagCodes.has(f));
  const conflictFields = new Set(data.conflicts.map((c) => c.field));
  base.conflictHit = base.conflictExpected.filter((f) => conflictFields.has(f as ResourceField));
  return base;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { out: { type: "string" }, only: { type: "string" } },
    strict: true,
    allowPositionals: false,
  });
  const cases = values.only
    ? GOLD_CASES.filter((g) => values.only!.split(",").includes(g.id))
    : GOLD_CASES;
  const baseConfig = openAICompatibleConfigFromEnv(process.env);
  // Measurement override: local inference on fleet hardware can exceed
  // the production adapter timeout (120s). The override lets a run
  // finish so quality can be measured; per-case latency in the output
  // still shows which cases would have met the production budget.
  const timeoutOverride = process.env.SUZI_EVAL_TIMEOUT_MS;
  const config = timeoutOverride
    ? { ...baseConfig, timeoutMs: Number(timeoutOverride) }
    : baseConfig;
  const adapter = createOpenAICompatibleAdapter(config);
  const service = createResourceExtractionService({ adapter });

  const scores: CaseScore[] = [];
  for (const gold of cases) {
    const started = Date.now();
    const result = await service.execute(buildInput(gold));
    scores.push(scoreCase(gold, result, Date.now() - started));
    // Incremental write: local-inference runs are slow and fragile; a
    // partial results file beats losing completed cases.
    if (values.out) {
      writeFileSync(
        values.out,
        `${JSON.stringify({ partial: scores.length < cases.length, scores }, null, 2)}\n`,
      );
    }
  }

  const total = scores.length;
  const valid = scores.filter((s) => s.status !== "failed").length;
  const abstainCases = cases.filter((g) => g.expect.abstain).length;
  const abstainCorrect = scores.filter(
    (s, i) => cases[i]?.expect.abstain && s.status === "abstained",
  ).length;
  const extractionScores = scores.filter((_, i) => !cases[i]?.expect.abstain);
  const goldValues = extractionScores.reduce((n, s) => n + s.goldValues, 0);
  const matchedValues = extractionScores.reduce((n, s) => n + s.matchedValues, 0);
  const spurious = extractionScores.reduce((n, s) => n + s.spuriousClaims, 0);
  const unknownExpected = extractionScores.reduce((n, s) => n + s.unknownExpected, 0);
  const unknownCorrect = extractionScores.reduce((n, s) => n + s.unknownCorrect, 0);
  const meanLatency = Math.round(scores.reduce((n, s) => n + s.latencyMs, 0) / total);
  const failures: Record<string, number> = {};
  for (const s of scores) {
    if (s.failureCode) failures[s.failureCode] = (failures[s.failureCode] ?? 0) + 1;
  }

  const summary = {
    model: config.model,
    baseUrl: config.baseUrl,
    cases: total,
    contractValid: `${valid}/${total}`,
    contractValidRate: valid / total,
    abstention: `${abstainCorrect}/${abstainCases}`,
    fieldRecall: goldValues ? matchedValues / goldValues : 0,
    fieldValues: `${matchedValues}/${goldValues}`,
    spuriousClaims: spurious,
    unknownAccuracy: unknownExpected ? unknownCorrect / unknownExpected : 1,
    meanLatencyMs: meanLatency,
    failures,
  };

  console.log(`model: ${config.model}  (${config.baseUrl})`);
  console.log(
    `contract-valid: ${summary.contractValid}  abstention: ${summary.abstention}  ` +
      `field recall: ${summary.fieldValues} (${(summary.fieldRecall * 100).toFixed(1)}%)  ` +
      `spurious claims: ${spurious}  unknown accuracy: ${(summary.unknownAccuracy * 100).toFixed(0)}%  ` +
      `mean latency: ${meanLatency}ms`,
  );
  if (Object.keys(failures).length) console.log(`failure codes: ${JSON.stringify(failures)}`);
  for (const s of scores) {
    console.log(
      `  ${s.id}: ${s.status}${s.failureCode ? ` (${s.failureCode})` : ""} ` +
        `values ${s.matchedValues}/${s.goldValues} spurious ${s.spuriousClaims} ` +
        `unknown ${s.unknownCorrect}/${s.unknownExpected} ${s.latencyMs}ms`,
    );
  }

  if (values.out) {
    writeFileSync(values.out, `${JSON.stringify({ summary, scores }, null, 2)}\n`);
    console.log(`wrote ${values.out}`);
  }
}

main().catch((error: unknown) => {
  console.error(`eval runner failed: ${error instanceof Error ? error.message : "unknown"}`);
  process.exitCode = 2;
});
