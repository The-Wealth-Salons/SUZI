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

function normalizeForComparison(s: string): string {
  return s
    .toLowerCase()
    .replace(/a\.m\./g, "am")
    .replace(/p\.m\./g, "pm");
}

function hasDirectionalBound(value: string): "lower" | "upper" | null {
  const text = normalizeForComparison(value);
  if (/\b(?:older|above|at least|or older|and older)\b/.test(text)) return "lower";
  if (/\b(?:younger|below|at most|or younger|and younger|under)\b/.test(text)) return "upper";
  if (/\b(?:not exceed|does not exceed|must not exceed|no more than|up to|at or below)\b/.test(text))
    return "upper";
  return null;
}

const numericMarkers = (value: string): string[] =>
  (value.normalize("NFKC").match(/\d+(?:\.\d+)?/g) ?? []).map((number) =>
    String(Number(number)),
  );

const arraysEqual = <T>(a: T[], b: T[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * Unit markers for eligibility bounds. Used with directional bounds
 * to reject "18 years" matching "18 months" while allowing equivalent
 * attribute paraphrases ("old" / "of age").
 */
function eligibilityUnit(value: string): string | null {
  const text = normalizeForComparison(value);
  // Age — all year-based claims map to the same unit regardless of
  // whether they contain "years old", "years of age", or bare "years".
  // The unit exists to distinguish years from months/percent, not to
  // split year-based phrasings from each other.
  if (/\byears?\b/.test(text)) return "years";
  if (/\bmonths?\b/.test(text)) return "months";
  // Percentage of a named threshold
  const pctThreshold = /\b\d+(?:\.\d+)?%\s*(?:of\s+the\s+)?(federal\s+poverty\s+line|state\s+median\s+income|area\s+median\s+income)\b/.exec(text);
  if (pctThreshold) return pctThreshold[1]!.replace(/\s+/g, "-");
  if (/\b\d+(?:\.\d+)?%\b/.test(text)) return "percent";
  return null;
}

/**
 * Infer the broad attribute family for a bound phrasing. Generic age bounds
 * such as "18 or older" do not name a unit, but they still describe an age
 * measured in years, so they must not be conflated with a months-based claim.
 */
function eligibilityUnitFamily(unit: string | null, value: string): string | null {
  if (unit) return unit;
  const text = normalizeForComparison(value);
  if (/\b(?:older|younger|old|age|and\s+older|or\s+older)\b/.test(text)) {
    return "years";
  }
  return null;
}

/**
 * Determine whether every clause containing a specific numeric cost amount
 * negates that amount. Splits the claim by clause delimiters so that
 * negation in an unrelated free-service clause does not invalidate a
 * supported paid component.
 */
function costNumberNegated(claimValue: string, marker: string): boolean {
  const text = normalizeForComparison(claimValue);
  const clauses = text.split(/[;:,](?=\s|$)/);
  const clausesWithMarker = clauses.filter((clause) => clause.includes(marker));
  if (clausesWithMarker.length === 0) return false;
  return clausesWithMarker.every(
    (clause) =>
      /\b(?:no|not)\b/.test(clause) &&
      /\b(?:charge|cost|fee|pay)\b/.test(clause),
  );
}

function eligibilityUnitsCompatible(
  goldValue: string,
  claimValue: string,
): boolean {
  const goldUnit = eligibilityUnit(goldValue);
  const claimUnit = eligibilityUnit(claimValue);
  if (goldUnit === null || claimUnit === null) {
    // If one side is unit-less, infer its family so generic age bounds stay
    // compatible with explicit year claims but do not match months/percent.
    const goldFamily = eligibilityUnitFamily(goldUnit, goldValue);
    const claimFamily = eligibilityUnitFamily(claimUnit, claimValue);
    if (goldFamily && claimFamily) {
      return goldFamily === claimFamily;
    }
    return true;
  }
  return goldUnit === claimUnit;
}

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
  // Strip :00 minute notation for hours fields so that "9 AM" and
  // "9:00 AM" extract the same numeric markers. ":30" etc. are kept.
  const rawGold = field === "hours" ? goldSubstring.replace(/:00\b/g, "") : goldSubstring;
  const rawClaim = field === "hours" ? claimValue.replace(/:00\b/g, "") : claimValue;
  const g = normalize(rawGold);
  const c = normalize(rawClaim);
  if (g.length === 0 || c.length === 0) return false;
  if (
    field === "application_requirements" ||
    field === "eligibility_description" ||
    field === "cost"
  ) {
    const polarity = (value: string) => {
      const text = normalizeForComparison(value);
      // Upper-bound phrases such as "not exceed" preserve the original
      // meaning and should not trigger a polarity rejection.
      const boundPhrase =
        /\b(?:not\s+exceed|does\s+not\s+exceed|must\s+not\s+exceed|no\s+more\s+than|up\s+to|at\s+or\s+below|at\s+most)\b/.test(
          text,
        );
      const negation =
        boundPhrase ||
        /\b(?:no|not|never|without|waived|optional|exempt)\b/.test(text);
      return { negation, boundPhrase };
    };
    const goldPol = polarity(goldSubstring);
    const claimPol = polarity(claimValue);
    // An upper-bound phrase ("not exceed", "at or below") is intrinsically
    // negated but semantically equivalent to a plain upper-bound claim.
    // It must not mask an unrelated negation such as "are not eligible".
    if (goldPol.boundPhrase || claimPol.boundPhrase) {
      // If only the intrinsic bound negation differs, fall through to
      // numeric/temporal checks. An independent negation ("not eligible")
      // still represents a true polarity flip and should reject the claim.
      if (goldPol.negation !== claimPol.negation) {
        return false;
      } else {
        // Both sides are negated. The bound-phrase negation is intrinsic
        // and acceptable, but an additional independent negation such as
        // "are not eligible" still represents a true polarity flip.
        const independentNegation = (value: string, boundPhrase: boolean) => {
          if (!boundPhrase) {
            return /\b(?:no|not|never|without|waived|optional|exempt)\b/.test(
              normalizeForComparison(value),
            );
          }
          // Strip the intrinsic bound phrase and see whether any negation
          // remains outside it.
          const stripped = normalizeForComparison(value)
            .replace(
              /\b(?:not\s+exceed|does\s+not\s+exceed|must\s+not\s+exceed|no\s+more\s+than|up\s+to|at\s+or\s+below|at\s+most)\b/g,
              " ",
            )
            .trim();
          return /\b(?:no|not|never|without|waived|optional|exempt)\b/.test(stripped);
        };
        const goldIndep = independentNegation(goldSubstring, goldPol.boundPhrase);
        const claimIndep = independentNegation(claimValue, claimPol.boundPhrase);
        if (goldIndep !== claimIndep) return false;
      }
    } else if (goldPol.negation !== claimPol.negation) {
      // For cost, allow a mixed free/paid claim to match a paid gold value
      // if a numeric component matches. We still keep rejections for
      // "free" vs "not free" / "no charge" vs "charge".
      if (field === "cost") {
        const costGold = numericMarkers(goldSubstring);
        const costClaim = numericMarkers(claimValue);
        if (!costGold.some((n) => costClaim.includes(n))) return false;
      } else {
        return false;
      }
    }
  }
  // Reversed directional eligibility comparisons must not pass on token overlap.
  if (field === "eligibility_description") {
    const goldBound = hasDirectionalBound(goldSubstring);
    const claimBound = hasDirectionalBound(claimValue);
    if (goldBound && claimBound && goldBound !== claimBound) return false;
    // Same-direction bounds with matching numeric markers are semantically
    // equivalent even when the surrounding prose differs (e.g., "at or below"
    // ↔ "must not exceed"). Accept without requiring token overlap, but only
    // if the underlying attribute/units are compatible (years stay years,
    // a named poverty-line threshold stays the same threshold).
    if (goldBound && claimBound && goldBound === claimBound) {
      const goldNums = numericMarkers(goldSubstring);
      const claimNums = numericMarkers(claimValue);
      if (
        goldNums.length > 0 &&
        arraysEqual(goldNums, claimNums)
      ) {
        if (eligibilityUnitsCompatible(goldSubstring, claimValue)) {
          return true;
        }
      }
    }
    // Eligibility claims with explicit, differing attributes or units must not
    // be conflated, even when token overlap (or same direction + same numbers)
    // would otherwise accept them. A unit is explicit when the text contains
    // a named attribute beyond the bare number and bound phrase; generic
    // age-bound phrasings such as "18 or older" still imply years and must not
    // match a months-based claim, while "18 years" and "18 months" directly
    // disagree.
    if (!eligibilityUnitsCompatible(goldSubstring, claimValue)) return false;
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
  const goldNumbers = numericMarkers(rawGold);
  const claimNumbers = numericMarkers(rawClaim);
  // For cost, allow numeric matching per component so a mixed free/paid
  // claim ("No charge ...; follow-up sessions cost $25") can match the
  // "$25" gold component even though the wider claim contains negation.
  // A matched number must not itself be negated: "No charge of $25" is not
  // a $25 charge. The matching number must also carry monetary meaning so
  // that quantities of free items ("4 free meals") are not mistaken for
  // prices ("$4").
  if (field === "cost" && goldNumbers.length > 0) {
    const matchIndex = claimNumbers.findIndex((claimNumber) =>
      goldNumbers.includes(claimNumber),
    );
    if (matchIndex === -1) return false;
    // Determine polarity within the clause containing the matched amount so
    // that a negation from a separate free-service clause does not invalidate
    // an unambiguous paid component.
    const marker = claimNumbers[matchIndex]!;
    if (costNumberNegated(claimValue, marker)) return false;
    // Require a monetary marker directly associated with the matched number
    // rather than just anywhere in the same clause, so that quantities like
    // "25 sessions" in "$2 for 25 sessions" or "25 sessions cost $2" are not
    // credited as price matches for a "$25" gold value. We check the original
    // (non-normalized) claim text to preserve "$" sigils.
    {
      const monetaryNumbers = new Set<string>();
      // Numbers directly preceded by a dollar sign: "$25", "$2"
      const dollarAmounts = [
        ...claimValue.matchAll(/\$(\d+(?:\.\d+)?)/g),
      ];
      for (const m of dollarAmounts) {
        monetaryNumbers.add(String(Number(m[1]!)));
      }
      // Numbers directly followed by a monetary word
      const wordAmounts = [
        ...claimValue.matchAll(
          /(\d+(?:\.\d+)?)\s*(?:charge|cost|fee|pay|price|payment)/gi,
        ),
      ];
      for (const m of wordAmounts) {
        monetaryNumbers.add(String(Number(m[1]!)));
      }
      if (!monetaryNumbers.has(marker)) return false;
    }
    // A numeric match is sufficient for cost; do not fall through to
    // substring/token-overlap that could equate "$25" and "$2".
    return true;
  }
  if (
    (goldNumbers.length > 0 || field === "application_deadline") &&
    !arraysEqual(goldNumbers, claimNumbers)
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
    !arraysEqual(temporalMarkers(goldSubstring), temporalMarkers(claimValue))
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