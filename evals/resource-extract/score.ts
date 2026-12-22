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

type BoundDirection = "lower" | "upper";
type BoundStrictness = "strict" | "inclusive";

interface DirectionalBound {
  direction: BoundDirection;
  strictness: BoundStrictness;
}

function hasDirectionalBound(value: string): DirectionalBound | null {
  const text = normalizeForComparison(value);
  const strictLower = /\b(?:older\s+than|above|over)\b/.test(text);
  const inclusiveLower = /\b(?:at\s+least|or\s+older|and\s+older)\b/.test(text);
  if (strictLower || inclusiveLower) {
    return {
      direction: "lower",
      strictness: inclusiveLower ? "inclusive" : "strict",
    };
  }
  const strictUpper = /\b(?:younger\s+than|below|under)\b/.test(text);
  const inclusiveUpper =
    /\b(?:at\s+most|or\s+younger|and\s+younger)\b/.test(text) ||
    /\b(?:up\s+to|at\s+or\s+below)\b/.test(text);
  const boundUpper =
    /\b(?:not\s+exceed|does\s+not\s+exceed|must\s+not\s+exceed|no\s+more\s+than)\b/.test(text);
  if (strictUpper || inclusiveUpper || boundUpper) {
    return {
      direction: "upper",
      strictness: strictUpper && !inclusiveUpper && !boundUpper ? "strict" : "inclusive",
    };
  }
  return null;
}

const numericMarkers = (value: string): string[] =>
  (value.normalize("NFKC").match(/\d+(?:\.\d+)?/g) ?? []).map((number) => String(Number(number)));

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
  // Percentage of a named threshold (e.g. "130% of the federal poverty
  // line", "130% of state median income", "130% of area median income",
  // or the abbreviated "130% federal poverty line"). Spelled-out
  // "percent" / "percentage" must be recognized alongside "%" so that
  // explicit percentage units do not fall through to unit-less matching.
  const pctToken = /(?:%|\s*(?:percent|percentage|per\s+cent)\b)/.source;
  const pctThreshold = new RegExp(
    `\\b\\d+(?:\\.\\d+)?${pctToken}\\s*(?:of\\s+(?:the\\s+)?)?(federal\\s+poverty\\s+line|state\\s+median\\s+income|area\\s+median\\s+income)\\b`,
  ).exec(text);
  if (pctThreshold) return pctThreshold[1]!.replace(/\s+/g, "-");
  // Bare percentage. Accept "%" and spelled-out "percent" / "percentage"
  // to keep bare percentage claims from being treated as unit-less.
  if (new RegExp(`\\b\\d+(?:\\.\\d+)?${pctToken}`).test(text)) return "percent";
  // Explicit monetary amounts are incompatible with any non-monetary
  // eligibility threshold. "dollars" is a first-class unit family so the
  // scorer can reject "at or below 130 dollars" matching "130% of the
  // federal poverty line" rather than treating it as unit-less.
  if (/\bdollars?\b/.test(text) || /\$\d+(?:\.\d+)?/.test(text)) return "dollars";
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
  // A bare number with no unit or age anchor is too ambiguous to assign a
  // family; returning null keeps it compatible with anything (legacy
  // unit-less behavior). Explicit monetary families are already handled by
  // eligibilityUnit above.
  return null;
}

/**
 * Detect any explicit recurring billing period in a cost phrase so that
 * materially different prices ("$25 per month" vs "$25 per year") are not
 * treated as equivalent by numeric matching alone.
 */
function costBillingPeriod(value: string): string | null {
  const text = normalizeForComparison(value);
  if (/\b(?:per\s+month|monthly|a\s+month|every\s+month)\b/.test(text)) return "month";
  if (/\b(?:per\s+year|yearly|annual(?:ly)?|a\s+year|every\s+year)\b/.test(text)) return "year";
  if (/\b(?:per\s+week|weekly|a\s+week|every\s+week)\b/.test(text)) return "week";
  if (/\b(?:per\s+session|per\s+visit|per\s+appointment|per\s+class)\b/.test(text)) {
    return "session";
  }
  return null;
}

/**
 * Determine whether a single clause negates/waives its monetary component.
 */
function clauseCostNegated(clause: string): boolean {
  // Reject the amount when its clause is negated or waived. This catches
  // plurals/inflections ("fees waived", "$25 not charged") as well as
  // explicitly free-service clauses that still contain a monetary word.
  const negationWords =
    /\b(?:no|not|never|without|none|waived|covered|gratis|free|exempt|optional)\b/;
  const monetaryWords =
    /\b(?:charge|charges|charged|cost|costs|costing|fee|fees|pay|paid|payment|payments|price|prices)\b/;
  return negationWords.test(clause) && monetaryWords.test(clause);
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
  const escapedMarker = String(marker).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const markerRe = new RegExp(`\\b${escapedMarker}\\b`);
  const clausesWithMarker = clauses.filter((clause) => markerRe.test(clause));
  if (clausesWithMarker.length === 0) return false;
  return clausesWithMarker.every(clauseCostNegated);
}

function eligibilityUnitsCompatible(goldValue: string, claimValue: string): boolean {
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
      const boundPhrase =
        /\b(?:not\s+exceed|does\s+not\s+exceed|must\s+not\s+exceed|no\s+more\s+than|up\s+to|at\s+or\s+below|at\s+most)\b/.test(
          text,
        );
      const rawNegation = /\b(?:no|not|never|without|waived|optional|exempt)\b/.test(text);
      return { rawNegation, boundPhrase };
    };
    const boundPhrasePattern =
      /\b(?:not\s+exceed|does\s+not\s+exceed|must\s+not\s+exceed|no\s+more\s+than|up\s+to|at\s+or\s+below|at\s+most)\b/g;
    const independentNegation = (value: string): boolean => {
      const stripped = normalizeForComparison(value).replace(boundPhrasePattern, " ").trim();
      return /\b(?:no|not|never|without|waived|optional|exempt)\b/.test(stripped);
    };
    const goldPol = polarity(goldSubstring);
    const claimPol = polarity(claimValue);
    if (goldPol.boundPhrase || claimPol.boundPhrase) {
      const goldIndep = independentNegation(goldSubstring);
      const claimIndep = independentNegation(claimValue);
      if (goldIndep !== claimIndep) return false;
    } else if (goldPol.rawNegation !== claimPol.rawNegation) {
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
    if (goldBound && claimBound && goldBound.direction !== claimBound.direction) return false;
    // Same-direction bounds with matching numeric markers are semantically
    // equivalent even when the surrounding prose differs (e.g., "at or below"
    // ↔ "must not exceed"). Accept without requiring token overlap, but only
    // if the underlying attribute/units are compatible (years stay years,
    // a named poverty-line threshold stays the same threshold) AND the
    // strictness matches ("older than 18" excludes 18-year-olds, so it must
    // not match "18 or older" which includes them).
    if (goldBound && claimBound && goldBound.direction === claimBound.direction) {
      if (goldBound.strictness !== claimBound.strictness) return false;
      const goldNums = numericMarkers(goldSubstring);
      const claimNums = numericMarkers(claimValue);
      if (goldNums.length > 0 && arraysEqual(goldNums, claimNums)) {
        if (eligibilityUnitsCompatible(goldSubstring, claimValue)) {
          // A same-direction bound with the same number and compatible units
          // is a valid paraphrase. Reject only when the claim adds a content
          // word after the final numeric marker that does not appear in the
          // gold value (e.g. "18 or older and unemployed"). Bound/function
          // words are ignored, and contextual prefixes such as "Household
          // income must..." are allowed to be omitted.
          const boundWords = new Set([
            "older",
            "younger",
            "than",
            "above",
            "over",
            "below",
            "under",
            "at",
            "least",
            "or",
            "and",
            "up",
            "to",
            "most",
            "not",
            "exceed",
            "does",
            "must",
            "no",
            "more",
            "be",
            "of",
            "the",
            "is",
            "age",
            "old",
            "years",
            "year",
            "months",
            "month",
            "percent",
            "percentage",
            "cent",
          ]);
          const lastNumberRe = /\d+(?:\.\d+)?(?!.*\d)/;
          const goldLast = lastNumberRe.exec(normalizeForComparison(goldSubstring));
          const claimLast = lastNumberRe.exec(normalizeForComparison(claimValue));
          if (claimLast) {
            const afterLast = normalizeForComparison(claimValue).slice(
              claimLast.index + claimLast[0].length,
            );
            const goldTokens = new Set(normalize(goldSubstring).split(" "));
            const extras = normalize(afterLast)
              .split(" ")
              .filter(
                (t) =>
                  /^\p{L}+$/u.test(t) && !boundWords.has(t) && t.length >= 2 && !goldTokens.has(t),
              );
            if (extras.length > 0) return false;
          }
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
    // Normalize monetary amounts to a common unit (cents as integer strings)
    // so "$25", "25 dollars", and "2500 cents" compare equal, while "25"
    // and "25 cents" do not. Derive denomination-aware markers from both the
    // gold and claim texts independently.
    /**
     * A parsed monetary component with its normalized cents key and the
     * original clause it came from. Carrying both lets polarity checks inspect
     * the specific clause that actually matched, rather than reconstructing a
     * marker number after unit conversion.
     */
    interface CostComponent {
      key: string;
      clause: string;
    }

    /**
     * Enumerate each denomination-aware monetary amount in `value` with
     * its original clause. Every "$X.Y" / "X dollars" / "X cents" token
     * becomes its own component so independent prices joined by ordinary
     * prose are never summed. Only an explicit trailing "and N cents"
     * phrase attaches to the immediately preceding dollar amount
     * ("$25 and 50 cents"). Independent service prices separated by clause
     * delimiters also stay separate.
     */
    const costAmountComponents = (value: string): CostComponent[] => {
      const clauses = normalizeForComparison(value).split(/[;:,](?=\s|$)/);
      const components: CostComponent[] = [];
      for (const clause of clauses) {
        const trimmed = clause.trim();
        if (!trimmed) continue;

        // Explicit word-boundary dollar token(s). Emit a separate
        // component for each independent dollar amount so prices joined
        // by ordinary prose ("$10 for intake and $15 for follow-up")
        // are never accidentally summed. A trailing "and N cents" phrase
        // attaches to the last dollar amount in the clause only.
        const dollarAmounts = [...trimmed.matchAll(/\$(\d+(?:\.\d+)?)\b/g)];
        if (dollarAmounts.length > 0) {
          // Determine whether an "and N cents" adjuster belongs to the last amount.
          const centsAddon = trimmed.match(/\band\s+(\d+)\s+cents?\b/);
          dollarAmounts.forEach((m, idx) => {
            const base = Math.round(Number(m[1]!) * 100);
            const isLast = idx === dollarAmounts.length - 1;
            const total = isLast && centsAddon ? base + Number(centsAddon[1]!) : base;
            components.push({ key: String(total), clause: trimmed });
          });
          continue;
        }

        // Spelled-out dollars / cents. Same attached-cents handling.
        const wordAmounts = [...trimmed.matchAll(/(\d+(?:\.\d+)?)\s*(dollars?|cents?)\b/gi)];
        if (wordAmounts.length > 0) {
          const first = wordAmounts[0]!;
          const isCentsWord = first[2]!.toLowerCase().startsWith("cent");
          let total = isCentsWord
            ? Math.round(Number(first[1]!))
            : Math.round(Number(first[1]!) * 100);
          const centsAddon = trimmed.match(/\band\s+(\d+)\s+cents?\b/);
          if (centsAddon) {
            total += Number(centsAddon[1]!);
          }
          components.push({ key: String(total), clause: trimmed });
          continue;
        }

        // Numbers followed by a unit-cost word ("sessions cost 25", "25 fee").
        // Require a word boundary and disallow hyphenated forms so
        // "25 cost-free sessions" is not treated as a price.
        const unitAmounts = [
          ...trimmed.matchAll(
            /(\d+(?:\.\d+)?)\s*(?:charges?|costs?|fees?|pay(?:ments?)?|prices?)\b(?![-\w])/gi,
          ),
        ];
        if (unitAmounts.length > 0) {
          components.push({
            key: String(Math.round(Number(unitAmounts[0]![1]!) * 100)),
            clause: trimmed,
          });
          continue;
        }
      }
      return components;
    };
    const costAmountKeys = (value: string): string[] =>
      costAmountComponents(value).map((c) => c.key);
    const goldComponents = costAmountComponents(goldSubstring);
    const goldKeys = goldComponents.map((c) => c.key);
    if (goldKeys.length === 0) {
      // No parsable monetary amount in the gold value; fall back to previous
      // numeric-set behaviour for non-monetary cost phrasings (e.g. "free").
      const matchIndex = claimNumbers.findIndex((claimNumber) => goldNumbers.includes(claimNumber));
      if (matchIndex === -1) return false;
      const marker = claimNumbers[matchIndex]!;
      if (costNumberNegated(claimValue, marker)) return false;
    } else {
      const claimComponents = costAmountComponents(claimValue);
      const claimKeys = claimComponents.map((c) => c.key);
      if (!goldKeys.some((goldKey) => claimKeys.includes(goldKey))) return false;
      // If both sides express explicit recurring periods, incompatible periods
      // ("$25 per month" vs "$25 per year") must reject even when the numeric
      // amount matches.
      const goldPeriod = costBillingPeriod(goldSubstring);
      const claimPeriod = costBillingPeriod(claimValue);
      if (goldPeriod && claimPeriod && goldPeriod !== claimPeriod) return false;
      // Determine polarity within the clause containing the matched amount so
      // that a negation from a separate free-service clause does not invalidate
      // an unambiguous paid component. Because each component already carries
      // its source clause, we can test that clause directly instead of
      // reconstructing a bare numeric marker after unit conversion.
      const matchedGoldKey = goldKeys.find((goldKey) => claimKeys.includes(goldKey));
      const matchedComponent = claimComponents.find((c) => c.key === matchedGoldKey);
      if (matchedComponent && clauseCostNegated(matchedComponent.clause)) return false;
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
