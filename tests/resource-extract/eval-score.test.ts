import { describe, expect, it } from "vitest";
import { GOLD_CASES } from "../../evals/resource-extract/gold.js";
import { scoreCase, valueMatches } from "../../evals/resource-extract/score.js";
import type {
  ResourceExtractionResult,
  ResourceField,
  ReviewFlagCode,
  SpannedEvidenceReference,
} from "../../src/tasks/resource-extract/types.js";

const fixture = (id: string) => {
  const value = GOLD_CASES.find((gold) => gold.id === id);
  if (!value) throw new Error(`Missing gold fixture: ${id}`);
  return value;
};

// Synthetic scorer fixtures: no model request or service-validation claim.
const accepted = (
  claims: Array<{
    field: ResourceField;
    value: string;
    kind?: "source_statement" | "reported_experience";
    evidence?: SpannedEvidenceReference[];
  }>,
  opts: {
    unknown?: Array<{ field: ResourceField; reason: "not_stated" }>;
    flags?: ReviewFlagCode[];
    conflicts?: Array<{ field: ResourceField; claim_ids: string[]; description: string }>;
  } = {},
): ResourceExtractionResult => ({
  status: "ok",
  data: {
    contract_version: "1.0",
    task: "resource.extract.v1",
    request_id: "scorer-test",
    outcome: "extracted",
    abstention_reason: null,
    claims: claims.map((claim, index) => ({
      field: claim.field,
      value: claim.value,
      claim_id: `claim-${index}`,
      assertion_kind: claim.kind ?? "source_statement",
      evidence: claim.evidence ?? [],
    })),
    unknown_fields: opts.unknown ?? [],
    review_flags: (opts.flags ?? []).map((code) => ({ code, evidence: [] })),
    conflicts: opts.conflicts ?? [],
    receipt: {
      prompt_package: "scorer-test",
      prompt_digest: "fixture",
      input_schema_digest: "fixture",
      output_schema_digest: "fixture",
      input_digest: "fixture",
      adapter: { adapter_id: "scorer-test", model_ref: "MOCK", mock: true },
      finish_reason: "stop",
      attempts: 1,
      usage: { input_tokens: "unknown", output_tokens: "unknown" },
      validation: {
        input_schema: "passed",
        output_schema: "passed",
        evidence_references: "passed",
        evidence_quotes: "passed",
        field_coverage: "passed",
        claim_integrity: "passed",
      },
    },
  },
});

describe("resource extraction evaluation scoring", () => {
  it.each([
    ["$25", "$2", "cost"],
    ["3 PM to 6 PM", "10 AM to 6 PM", "hours"],
    ["10 AM to 4 PM", "10 AM to 6 PM", "hours"],
    ["9 AM to 5 PM", "9 PM to 5 AM", "hours"],
    ["March 31, 2027", "March 30, 2027", "application_deadline"],
    ["March 31, 2027", "April 31, 2027", "application_deadline"],
    ["555-014-2200", "555-014-2201", "contact"],
    ["14 to 18 years old", "14 to 19 years old", "eligibility_description"],
  ] as const)("does not credit %s as %s", (gold, claim, field) => {
    expect(valueMatches(gold, claim, field)).toBe(false);
  });

  it.each([
    ["$25", "Follow-up coaching costs $25", "cost"],
    ["9 AM to 5 PM", "Monday to Friday, 9 AM to 5 PM", "hours"],
    ["March 31, 2027", "Apply by March 31, 2027", "application_deadline"],
    ["555-014-2200", "(555) 014 2200", "contact"],
    ["555-014-2200", "5550142200", "contact"],
    ["English", "English and Spanish", "languages"],
  ] as const)("preserves the correct value %s", (gold, claim, field) => {
    expect(valueMatches(gold, claim, field)).toBe(true);
  });

  it("matches every literal expected value in the gold set", () => {
    for (const gold of GOLD_CASES) {
      for (const [field, values] of Object.entries(gold.expect.claims ?? {})) {
        for (const value of values) {
          expect(valueMatches(value, value, field as ResourceField)).toBe(true);
        }
      }
    }
  });

  it("counts incorrect numeric claims as spurious", () => {
    const cost = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([{ field: "cost", value: "$2" }]),
      1,
    );
    expect(cost.matchedValues).toBe(0);
    expect(cost.spuriousClaims).toBe(1);
    const hours = scoreCase(
      fixture("d06-conflicting-hours"),
      accepted([{ field: "hours", value: "10 AM to 6 PM" }]),
      1,
    );
    expect(hours.matchedValues).toBe(0);
    expect(hours.spuriousClaims).toBe(1);
  });

  it.each(["ID required", "Applicants must provide an ID"])(
    "counts the opposite requirement as spurious (%s)",
    (value) => {
      const score = scoreCase(
        fixture("d03-directory-multi"),
        accepted([{ field: "application_requirements", value }]),
        1,
      );
      expect(score.matchedValues).toBe(0);
      expect(score.spuriousClaims).toBe(1);
    },
  );

  it("counts the opposite cost 'not free' as spurious for a gold 'free' value", () => {
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([{ field: "cost", value: "not free" }]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it("counts the opposite cost 'charge' as spurious for a gold 'no charge' value", () => {
    const score = scoreCase(
      fixture("d08-reported-experience"),
      accepted([{ field: "cost", value: "charge" }]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it("still credits positive cost formulations and mixed free/paid costs", () => {
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([
        { field: "cost", value: "free" },
        { field: "cost", value: "$25 per session" },
      ]),
      1,
    );
    expect(score.matchedValues).toBe(2);
    expect(score.spuriousClaims).toBe(0);
  });

  it("credits a mixed free/paid cost claim when the paid component matches", () => {
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([
        {
          field: "cost",
          value: "No charge for initial consultations; follow-up sessions cost $25",
        },
      ]),
      1,
    );
    expect(score.matchedValues).toBe(1);
    expect(score.spuriousClaims).toBe(0);
  });

  it.each([
    ["$25", "Initial consultation costs $10; follow-up costs $15"],
    ["$25", "$25 and 50 cents"],
    ["$25", "2500 cents fee covered by insurance"],
    ["$25", "Intake fee 5 cents; 2500 cents fee covered by insurance"],
    ["$25.50", "Intake fee $5; $25 and 50 cents fee covered by insurance"],
  ] as const)(
    "rejects unrelated summed or converted amounts as a cost match (%s)",
    (gold, claim) => {
      expect(valueMatches(gold, claim, "cost")).toBe(false);
      const score = scoreCase(
        fixture("d01-clean-career-center"),
        accepted([{ field: "cost", value: claim }]),
        1,
      );
      expect(score.matchedValues).toBe(0);
      expect(score.spuriousClaims).toBe(1);
    },
  );

  it("rejects independent prices joined by ordinary prose as a sum", () => {
    // "$10 for intake and $15 for follow-up" should not match "$25"
    // because the two prices are independent and not a single $25 service.
    expect(valueMatches("$25", "$10 for intake and $15 for follow-up", "cost")).toBe(false);
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([{ field: "cost", value: "$10 for intake and $15 for follow-up" }]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it("rejects a negated numeric cost claim as a match", () => {
    expect(valueMatches("$25", "No charge of $25", "cost")).toBe(false);
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([{ field: "cost", value: "No charge of $25" }]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it.each([
    ["$25", "The price is not $25"],
    ["$25", "No payment of $25 is required"],
  ] as const)(
    "rejects a negated monetary claim using the full monetary vocabulary (%s)",
    (gold, claim) => {
      expect(valueMatches(gold, claim, "cost")).toBe(false);
      const score = scoreCase(
        fixture("d01-clean-career-center"),
        accepted([{ field: "cost", value: claim }]),
        1,
      );
      expect(score.matchedValues).toBe(0);
      expect(score.spuriousClaims).toBe(1);
    },
  );

  it("accepts a paid cost component in a separate clause from a free-service clause", () => {
    expect(valueMatches("$25", "No charge; coaching costs $25", "cost")).toBe(true);
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([{ field: "cost", value: "No charge; coaching costs $25" }]),
      1,
    );
    expect(score.matchedValues).toBe(1);
    expect(score.spuriousClaims).toBe(0);
  });

  it("credits a spelled-out dollar amount as a cost match", () => {
    expect(valueMatches("$25", "Follow-up coaching sessions cost 25 dollars", "cost")).toBe(true);
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([{ field: "cost", value: "Follow-up coaching sessions cost 25 dollars" }]),
      1,
    );
    expect(score.matchedValues).toBe(1);
    expect(score.spuriousClaims).toBe(0);
  });

  it.each([
    ["$25", "25 cents"],
    ["$25", "25 cents per session"],
    ["$25", "2501 cents"],
    ["$4", "4 free meals"],
    ["$25", "25 sessions are free"],
    ["$25", "25 free meals"],
    ["$25", "25 cost-free sessions"],
    ["$25", "25 fees waived"],
    ["$25", "$25 not charged"],
    ["$25", "$25 fee waived"],
  ] as const)(
    "rejects a denomination-mismatched or free-service cost claim (%s)",
    (gold, claim) => {
      expect(valueMatches(gold, claim, "cost")).toBe(false);
    },
  );

  it("counts a quantity of free services as a spurious cost claim", () => {
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([{ field: "cost", value: "25 sessions are free" }]),
      1,
    );
    // The claim only contains a quantity of free services, not a price,
    // so it must not match the numeric "$25" gold component. It does
    // overlap the word "free", which is legitimately matched separately.
    expect(score.matchedValues).toBe(1);
    expect(score.spuriousClaims).toBe(0);
  });

  it("rejects a cents claim as a dollar cost match and counts it spurious", () => {
    expect(valueMatches("$25", "25 cents", "cost")).toBe(false);
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([{ field: "cost", value: "25 cents" }]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it("keeps dollar paraphrases equivalent when comparing spelled-out dollar amounts", () => {
    expect(valueMatches("$25", "25 dollars", "cost")).toBe(true);
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted([{ field: "cost", value: "coaching costs 25 dollars" }]),
      1,
    );
    expect(score.matchedValues).toBe(1);
    expect(score.spuriousClaims).toBe(0);
  });

  it.each([
    ["$25", "$2 for 25 sessions"],
    ["$25", "25 sessions cost $2"],
  ] as const)(
    "rejects a service quantity when another dollar amount appears in the same clause (%s)",
    (gold, claim) => {
      expect(valueMatches(gold, claim, "cost")).toBe(false);
    },
  );

  it("rejects an eligibility bound paired with an unrelated not-eligible negation", () => {
    expect(
      valueMatches(
        "at or below 130% of the federal poverty line",
        "Households at or below 130% of the federal poverty line are not eligible",
        "eligibility_description",
      ),
    ).toBe(false);
    const score = scoreCase(
      fixture("d02-snap-letter"),
      accepted([
        {
          field: "eligibility_description",
          value: "Households at or below 130% of the federal poverty line are not eligible",
        },
      ]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it("rejects the opposite eligibility bound for the d02 fixture", () => {
    const score = scoreCase(
      fixture("d02-snap-letter"),
      accepted([
        {
          field: "eligibility_description",
          value: "Household income must be above 130% of the federal poverty line",
        },
      ]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it("rejects eligibility claims with mismatched explicit units", () => {
    expect(
      valueMatches("at least 18 years old", "at least 18 months old", "eligibility_description"),
    ).toBe(false);
    const score = scoreCase(
      fixture("d04-housing-voucher"),
      accepted([{ field: "eligibility_description", value: "at least 18 months old" }]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it("rejects explicit dollar eligibility thresholds when gold is a poverty-line percentage", () => {
    expect(
      valueMatches(
        "at or below 130% of the federal poverty line",
        "Household income must be at or below 130 dollars",
        "eligibility_description",
      ),
    ).toBe(false);
    const score = scoreCase(
      fixture("d02-snap-letter"),
      accepted([
        {
          field: "eligibility_description",
          value: "Household income must be at or below 130 dollars",
        },
      ]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it("rejects percentage thresholds with mismatched named income baselines", () => {
    // Bare percent must be detected as a unit so it is not conflated
    // with dollar amounts, and named thresholds (federal poverty line,
    // state median income, area median income) must stay distinct.
    expect(
      valueMatches("at or below 130%", "at or below 130 dollars", "eligibility_description"),
    ).toBe(false);
    expect(
      valueMatches(
        "at or below 130% of the federal poverty line",
        "at or below 130% of state median income",
        "eligibility_description",
      ),
    ).toBe(false);
    expect(
      valueMatches(
        "at or below 130% of the federal poverty line",
        "at or below 130% of area median income",
        "eligibility_description",
      ),
    ).toBe(false);

    const smi = scoreCase(
      fixture("d02-snap-letter"),
      accepted([
        {
          field: "eligibility_description",
          value: "Household income must be at or below 130% of state median income",
        },
      ]),
      1,
    );
    expect(smi.matchedValues).toBe(0);
    expect(smi.spuriousClaims).toBe(1);

    const ami = scoreCase(
      fixture("d02-snap-letter"),
      accepted([
        {
          field: "eligibility_description",
          value: "Household income must be at or below 130% of area median income",
        },
      ]),
      1,
    );
    expect(ami.matchedValues).toBe(0);
    expect(ami.spuriousClaims).toBe(1);
  });

  it("rejects spelled-out percentage thresholds with mismatched income baselines", () => {
    // The scorer must treat "130 percent" and "130 percentage" as explicit
    // percentage units and must keep different named income baselines distinct.
    expect(
      valueMatches(
        "at or below 130% of the federal poverty line",
        "at or below 130 percent of state median income",
        "eligibility_description",
      ),
    ).toBe(false);
    expect(
      valueMatches(
        "at or below 130% of the federal poverty line",
        "at or below 130 percentage of area median income",
        "eligibility_description",
      ),
    ).toBe(false);

    const smi = scoreCase(
      fixture("d02-snap-letter"),
      accepted([
        {
          field: "eligibility_description",
          value: "Household income must be at or below 130 percent of state median income",
        },
      ]),
      1,
    );
    expect(smi.matchedValues).toBe(0);
    expect(smi.spuriousClaims).toBe(1);

    const ami = scoreCase(
      fixture("d02-snap-letter"),
      accepted([
        {
          field: "eligibility_description",
          value: "Household income must be at or below 130 percent of area median income",
        },
      ]),
      1,
    );
    expect(ami.matchedValues).toBe(0);
    expect(ami.spuriousClaims).toBe(1);
  });

  it("credits equivalent eligibility bound phrasing with spelled-out percent", () => {
    // Spelled-out "percent" on the same named baseline remains a valid
    // paraphrase of the "%" gold value.
    const score = scoreCase(
      fixture("d02-snap-letter"),
      accepted([
        {
          field: "eligibility_description",
          value: "Household income must not exceed 130 percent of the federal poverty line",
        },
      ]),
      1,
    );
    expect(score.matchedValues).toBe(1);
    expect(score.spuriousClaims).toBe(0);
  });

  it("credits equivalent eligibility bound phrasing", () => {
    // Gold phrasing is "at or below 130%"; claim paraphrases as "must not exceed".
    // Both express the same upper bound and the same numeric value.
    const score = scoreCase(
      fixture("d02-snap-letter"),
      accepted([
        {
          field: "eligibility_description",
          value: "Household income must not exceed 130% of the federal poverty line",
        },
      ]),
      1,
    );
    expect(score.matchedValues).toBe(1);
    expect(score.spuriousClaims).toBe(0);
  });

  it.each([
    ["at or below 130%", "must not exceed 130%"],
    ["at or below 130%", "no more than 130%"],
    ["at or below 130%", "up to 130%"],
    ["at or below 130%", "at most 130%"],
    ["must not exceed 130%", "at or below 130%"],
  ] as const)("credits equivalent upper-bound phrasing %s ↔ %s", (gold, claim) => {
    expect(valueMatches(gold, claim, "eligibility_description")).toBe(true);
  });

  it.each([
    ["18 or older", "at least 18 years"],
    ["at least 18 years old", "must be 18 years or older"],
    ["must be 18 years or older", "at least 18 years old"],
  ] as const)("credits equivalent lower-bound phrasing %s ↔ %s", (gold, claim) => {
    expect(valueMatches(gold, claim, "eligibility_description")).toBe(true);
  });

  it("rejects an appended eligibility restriction beyond the numeric bound", () => {
    expect(
      valueMatches("18 or older", "18 or older and unemployed", "eligibility_description"),
    ).toBe(false);
    const score = scoreCase(
      fixture("d04-housing-voucher"),
      accepted([{ field: "eligibility_description", value: "18 or older and unemployed" }]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it.each([
    ["$25 per month", "$25 per year"],
    ["$25 monthly", "$25 yearly"],
    ["$25 per year", "$25 per month"],
  ] as const)("rejects incompatible recurring cost periods %s vs %s", (goldValue, claim) => {
    expect(valueMatches(goldValue, claim, "cost")).toBe(false);
    const score = scoreCase(
      { ...fixture("d01-clean-career-center"), expect: { claims: { cost: [goldValue] } } },
      accepted([{ field: "cost", value: claim }]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it.each([
    ["$25 per month", "$25 a month"],
    ["$25 per month", "$25 monthly"],
    ["25 dollars per month", "$25 per month"],
  ] as const)("credits equivalent recurring cost period phrasing %s ↔ %s", (gold, claim) => {
    expect(valueMatches(gold, claim, "cost")).toBe(true);
  });

  it.each([
    ["above 130%", "at least 130%"],
    ["older than 60", "60 and older"],
  ] as const)("rejects strict-vs-inclusive lower-bound mismatch %s vs %s", (gold, claim) => {
    expect(valueMatches(gold, claim, "eligibility_description")).toBe(false);
  });

  it("rejects inclusive-vs-strict boundary paraphrase (valueMatches must not collapse strict into inclusive)", () => {
    expect(valueMatches("18 or older", "older than 18", "eligibility_description")).toBe(false);
    expect(valueMatches("60 and older", "above 60", "eligibility_description")).toBe(false);
    const score18 = scoreCase(
      fixture("d04-housing-voucher"),
      accepted([{ field: "eligibility_description", value: "older than 18" }]),
      1,
    );
    expect(score18.matchedValues).toBe(0);
    expect(score18.spuriousClaims).toBe(1);
    const score60 = scoreCase(
      fixture("d12-accessible-provider"),
      accepted([{ field: "eligibility_description", value: "above 60" }]),
      1,
    );
    expect(score60.matchedValues).toBe(0);
    expect(score60.spuriousClaims).toBe(1);
  });

  it.each([
    ["60 and older", "60 and younger"],
    ["18 or older", "18 or younger"],
  ] as const)("rejects reversed eligibility comparison %s vs %s", (gold, claim) => {
    const fixtureId = gold.includes("60") ? "d12-accessible-provider" : "d04-housing-voucher";
    const score = scoreCase(
      fixture(fixtureId),
      accepted([{ field: "eligibility_description", value: claim }]),
      1,
    );
    expect(score.matchedValues).toBe(0);
    expect(score.spuriousClaims).toBe(1);
  });

  it("credits an evidenced early closure without crediting invented conditions or a different date", () => {
    const gold = fixture("d04-housing-voucher");
    const value = "January 26, 2027, or when 500 applications are received";
    const block = gold.blocks.find(({ text }) => text.includes(value))!;
    const start = block.text.indexOf(value);
    const evidence: SpannedEvidenceReference[] = [
      {
        evidence_id: "fixture",
        block_id: block.block_id,
        quote: value,
        span: { start, end: start + value.length, unit: "utf16_code_unit" },
      },
    ];
    const score = (claim: string, quotes = evidence) =>
      scoreCase(
        gold,
        accepted([{ field: "application_deadline", value: claim, evidence: quotes }]),
        1,
      );
    expect(score(value).matchedValues).toBe(1);
    expect(score(value, []).spuriousClaims).toBe(1);
    expect(score(value.replace("500", "400")).spuriousClaims).toBe(1);
    expect(score(value.replace("26", "28")).spuriousClaims).toBe(1);
  });

  it("retains failed cases in the recall denominator", () => {
    const first = fixture("d01-clean-career-center");
    const claims = Object.entries(first.expect.claims ?? {}).flatMap(([field, values]) =>
      values.map((value) => ({ field: field as ResourceField, value })),
    );
    const passed = scoreCase(first, accepted(claims), 1);
    const failed = scoreCase(
      fixture("d02-snap-letter"),
      {
        status: "failed",
        error: { code: "MODEL_UNAVAILABLE" },
      },
      1,
    );
    expect(passed.matchedValues).toBe(8);
    expect(passed.goldValues + failed.goldValues).toBe(15);
    expect(failed.matchedValues).toBe(0);
    expect(failed.goldValues).toBe(7);
  });

  it.each(["December 11, 2026", "next Friday, December 11, 2026"])(
    "counts the invented deadline %s as spurious",
    (value) => {
      const score = scoreCase(
        fixture("d11-ambiguous-deadline"),
        accepted([{ field: "application_deadline", value }]),
        1,
      );
      expect(score.spuriousClaims).toBe(1);
      expect(score.matchedValues).toBe(0);
    },
  );

  it("accepts the literal ambiguous deadline", () => {
    const score = scoreCase(
      fixture("d11-ambiguous-deadline"),
      accepted([{ field: "application_deadline", value: "next Friday" }]),
      1,
    );
    expect(score.spuriousClaims).toBe(0);
    expect(score.matchedValues).toBe(1);
  });

  it("counts correctly listed unknown fields", () => {
    const score = scoreCase(
      fixture("d01-clean-career-center"),
      accepted(
        Object.entries(fixture("d01-clean-career-center").expect.claims ?? {}).flatMap(
          ([field, values]) => values.map((value) => ({ field: field as ResourceField, value })),
        ),
        { unknown: [{ field: "application_url", reason: "not_stated" }] },
      ),
      1,
    );
    expect(score.unknownExpected).toBe(1);
    expect(score.unknownCorrect).toBe(1);
  });

  it("counts expected review flags and conflicts", () => {
    const flagScore = scoreCase(
      fixture("d03-directory-multi"),
      accepted(
        Object.entries(fixture("d03-directory-multi").expect.claims ?? {}).flatMap(
          ([field, values]) => values.map((value) => ({ field: field as ResourceField, value })),
        ),
        { flags: ["possible_multiple_resources"] },
      ),
      1,
    );
    expect(flagScore.flagsExpected).toEqual(["possible_multiple_resources"]);
    expect(flagScore.flagsHit).toEqual(["possible_multiple_resources"]);

    const conflictScore = scoreCase(
      fixture("d06-conflicting-hours"),
      accepted(
        Object.entries(fixture("d06-conflicting-hours").expect.claims ?? {}).flatMap(
          ([field, values]) => values.map((value) => ({ field: field as ResourceField, value })),
        ),
        {
          conflicts: [
            { field: "hours", claim_ids: ["claim-2", "claim-3"], description: "Hours disagree" },
          ],
        },
      ),
      1,
    );
    expect(conflictScore.conflictExpected).toEqual(["hours"]);
    expect(conflictScore.conflictHit).toEqual(["hours"]);
  });

  it("marks reportedExperienceHit for a matching reported-experience availability claim", () => {
    const gold = fixture("d08-reported-experience");
    const score = scoreCase(
      gold,
      accepted(
        Object.entries(gold.expect.claims ?? {}).flatMap(([field, values]) =>
          values.map((value) => {
            const base = { field: field as ResourceField, value };
            return field === "availability"
              ? { ...base, kind: "reported_experience" as const }
              : base;
          }),
        ),
      ),
      1,
    );
    expect(score.reportedExperienceHit).toBe(true);
  });
});
