import type {
  ResourceExtractionResult,
  ResourceField,
  ReviewFlagCode,
} from "../../src/tasks/resource-extract/types.js";
import type { GoldCase } from "./gold.js";

const normalize = (s: string): string =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Numeric markers are compared before fuzzy prose. This deliberately
 * avoids inferring equivalent dates/times or accepting a different
 * amount merely because the surrounding words are similar.
 */
export function valueMatches(
  goldSubstring: string,
  claimValue: string,
  field?: ResourceField,
  evidenceQuotes: readonly string[] = [],
): boolean {
  const g = normalize(goldSubstring);
  const c = normalize(claimValue);
  if (g.length === 0 || c.length === 0) return false;
  if (
    field === "application_requirements" ||
    field === "eligibility_description" ||
    field === "cost"
  ) {
    const hasNegativePolarity = (value: string) =>
      /\b(?:no|not|never|without|waived|optional|exempt)\b/.test(value);
    if (hasNegativePolarity(g) !== hasNegativePolarity(c)) return false;
  }
  if (field === "application_deadline") {
    // An evidenced early-closing condition can qualify a complete date.
    const supportedCondition =
      c.startsWith(g + " or ") &&
      evidenceQuotes.some((quote) => (" " + normalize(quote) + " ").includes(" " + c + " "));
    if (supportedCondition) return true;
  }
  // Phone punctuation is presentation; all digits must still agree.
  const goldDigits = goldSubstring.replace(/\D/g, "");
  if (field === "contact" && /^\d{10,15}$/.test(goldDigits)) {
    return goldDigits === claimValue.replace(/\D/g, "");
  }
  const numericMarkers = (value: string): string[] =>
    (value.normalize("NFKC").match(/\d+(?:\.\d+)?/g) ?? []).map((number) => String(Number(number)));
  const goldNumbers = numericMarkers(goldSubstring);
  const claimNumbers = numericMarkers(claimValue);
  if (
    (goldNumbers.length > 0 || field === "application_deadline") &&
    JSON.stringify(goldNumbers) !== JSON.stringify(claimNumbers)
  ) {
    return false;
  }
  // Equal digits with a different month or AM/PM are still different.
  const temporalMarkers = (value: string): string[] =>
    value
      .toLowerCase()
      .replace(/a\.m\./g, "am")
      .replace(/p\.m\./g, "pm")
      .match(
        /\b(?:am|pm|january|february|march|april|may|june|july|august|september|october|november|december)\b/g,
      ) ?? [];
  if (
    goldNumbers.length > 0 &&
    JSON.stringify(temporalMarkers(goldSubstring)) !== JSON.stringify(temporalMarkers(claimValue))
  ) {
    return false;
  }
  if (c.includes(g) || g.includes(c)) return true;
  const gTokens = new Set(g.split(" "));
  const cTokens = new Set(c.split(" "));
  let overlap = 0;
  for (const t of gTokens) if (cTokens.has(t)) overlap++;
  const union = new Set([...gTokens, ...cTokens]).size;
  return union > 0 && overlap / union >= 0.5;
}

export interface CaseScore {
  id: string;
  status: string;
  failureCode?: string;
  latencyMs: number;
  goldValues: number;
  matchedValues: number;
  spuriousClaims: number;
  unknownExpected: number;
  unknownCorrect: number;
  flagsExpected: ReviewFlagCode[];
  flagsHit: ReviewFlagCode[];
  conflictExpected: ResourceField[];
  conflictHit: ResourceField[];
  reportedExperienceHit?: boolean;
}

export function scoreCase(
  gold: GoldCase,
  result: ResourceExtractionResult,
  latencyMs: number,
): CaseScore {
  const goldClaims = gold.expect.claims ?? {};
  const base: CaseScore = {
    id: gold.id,
    status: result.status,
    latencyMs,
    goldValues: Object.values(goldClaims).reduce((total, values) => total + values.length, 0),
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
  const unknownSet = new Set(gold.expect.unknown ?? []);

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
    const evidenceQuotes =
      claim.field === "application_deadline"
        ? claim.evidence.flatMap(({ block_id, quote }) =>
            gold.blocks.some((block) => block.block_id === block_id && block.text.includes(quote))
              ? [quote]
              : [],
          )
        : [];
    if (goldValues) {
      for (const gv of goldValues) {
        if (valueMatches(gv, claim.value, claim.field, evidenceQuotes)) {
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
      goldClaims["availability"]?.some((gv) => valueMatches(gv, claim.value, claim.field))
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
