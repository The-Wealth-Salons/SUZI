import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createMockAdapter as createSkillMockAdapter,
  createMeetingExtractionService as createSkillService,
} from "../../skills/meeting.extract.v1/src/tasks/meeting-extract/index.js";
import { claim, meetingInput, meetingOutput, ref, source } from "./fixtures/builders.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL = join(ROOT, "skills", "meeting.extract.v1");

/**
 * The skill folder is a packaged copy of the canonical sources. These pairs
 * must stay byte-identical: if a change lands in one tree and not the other,
 * the downloadable skill and the in-repo implementation have forked, and
 * this suite is where that fork is caught.
 */
const PAIRS: [string, string][] = [
  [
    "contracts/tasks/meeting.extract.v1/input.schema.json",
    "contracts/tasks/meeting.extract.v1/input.schema.json",
  ],
  [
    "contracts/tasks/meeting.extract.v1/output.schema.json",
    "contracts/tasks/meeting.extract.v1/output.schema.json",
  ],
  [
    "contracts/tasks/meeting.extract.v1/result.schema.json",
    "contracts/tasks/meeting.extract.v1/result.schema.json",
  ],
  [
    "prompts/meeting.extract.v1/1.0.0/manifest.json",
    "prompts/meeting.extract.v1/1.0.0/manifest.json",
  ],
  ["prompts/meeting.extract.v1/1.0.0/system.md", "prompts/meeting.extract.v1/1.0.0/system.md"],
  [
    "prompts/meeting.extract.v1/1.0.0/CHANGELOG.md",
    "prompts/meeting.extract.v1/1.0.0/CHANGELOG.md",
  ],
  ["src/tasks/meeting-extract/index.ts", "src/tasks/meeting-extract/index.ts"],
  ["src/tasks/meeting-extract/types.ts", "src/tasks/meeting-extract/types.ts"],
  ["src/tasks/meeting-extract/digest.ts", "src/tasks/meeting-extract/digest.ts"],
  ["src/tasks/meeting-extract/spans.ts", "src/tasks/meeting-extract/spans.ts"],
  ["src/tasks/meeting-extract/schemas.ts", "src/tasks/meeting-extract/schemas.ts"],
  ["src/tasks/meeting-extract/prompt.ts", "src/tasks/meeting-extract/prompt.ts"],
  ["src/tasks/meeting-extract/service.ts", "src/tasks/meeting-extract/service.ts"],
  ["src/tasks/meeting-extract/adapters/mock.ts", "src/tasks/meeting-extract/adapters/mock.ts"],
  [
    "src/tasks/meeting-extract/adapters/openai-compatible.ts",
    "src/tasks/meeting-extract/adapters/openai-compatible.ts",
  ],
  ["src/tasks/meeting-extract/adapters/live.ts", "src/tasks/meeting-extract/adapters/live.ts"],
];

describe("downloadable skill package (skills/meeting.extract.v1)", () => {
  it("carries a manifest naming the skill and its version", () => {
    const manifest = readFileSync(join(SKILL, "SKILL.md"), "utf8");
    expect(manifest).toContain("name: meeting.extract.v1");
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

  it("packaged service accepts a 'shall' third-party assignment and rejects the recipient as owner (review 6451243815)", async () => {
    const runPackaged = async (text: string, quote: string, owner: string) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", "Order the storage bins", {
            evidence: [ref(quote)],
            owner,
            due_date: null,
            owner_unknown_reason: null,
            due_date_unknown_reason: "not_stated",
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };
    const accepted = await runPackaged(
      "Priya Nair: Marcus Bell shall order the storage bins.",
      "Marcus Bell shall order the storage bins",
      "Marcus Bell",
    );
    expect(accepted.status).toBe("ok");
    const rejected = await runPackaged(
      "Priya Nair: Marcus Bell shall send the report to Sofia Reyes.",
      "Marcus Bell shall send the report to Sofia Reyes",
      "Sofia Reyes",
    );
    expect(rejected.status).toBe("failed");
    if (rejected.status === "failed") {
      expect(rejected.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }
  });

  it("propagates governing modality/polarity through elided clause chains (SUZI#54 P1 round 2)", async () => {
    // Packaged path regression: bare-verb elided clauses must inherit
    // the nearest auxiliary-led clause's modality/polarity, not the
    // original named assignment's affirmative owner.
    const runPackaged = async (text: string, quote: string, owner: string, action: string) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", action, {
            evidence: [ref(quote)],
            owner,
            due_date: null,
            owner_unknown_reason: null,
            due_date_unknown_reason: "not_stated",
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };

    // Named-subject tentative chain: rejected.
    const namedTentative = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and might draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(namedTentative.status).toBe("failed");
    if (namedTentative.status === "failed") {
      expect(namedTentative.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Named-subject negative chain: rejected.
    const namedNegative = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and will not draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(namedNegative.status).toBe("failed");
    if (namedNegative.status === "failed") {
      expect(namedNegative.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // First-person tentative chain: rejected.
    const fpTentative = await runPackaged(
      "Priya Nair: I will order bins and might draft the schedule and send the report.",
      "send the report",
      "Priya Nair",
      "Send the report",
    );
    expect(fpTentative.status).toBe("failed");
    if (fpTentative.status === "failed") {
      expect(fpTentative.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // First-person negative chain: rejected.
    const fpNegative = await runPackaged(
      "Priya Nair: I will order bins and will not draft the schedule and send the report.",
      "send the report",
      "Priya Nair",
      "Send the report",
    );
    expect(fpNegative.status).toBe("failed");
    if (fpNegative.status === "failed") {
      expect(fpNegative.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Affirmative named-subject chain: accepted.
    const namedAffirmative = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(namedAffirmative.status).toBe("ok");

    // Affirmative first-person chain: accepted.
    const fpAffirmative = await runPackaged(
      "Priya Nair: I will order bins and draft the schedule and send the report.",
      "send the report",
      "Priya Nair",
      "Send the report",
    );
    expect(fpAffirmative.status).toBe("ok");
  });

  it("recognizes a named tentative subject boundary in the packaged copy (SUZI#54 CLASS-2)", async () => {
    const runPackaged = async (text: string, quote: string, owner: string, action: string) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", action, {
            evidence: [ref(quote)],
            owner,
            due_date: null,
            owner_unknown_reason: null,
            due_date_unknown_reason: "not_stated",
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };

    // Named affirmative -> named tentative -> bare verb: reject the
    // earlier affirmative owner for the bare-verb continuation.
    const namedTentative = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and Sofia Reyes might draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(namedTentative.status).toBe("failed");
    if (namedTentative.status === "failed") {
      expect(namedTentative.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // First-person affirmative -> named tentative -> bare verb: reject
    // the speaker for the bare-verb continuation.
    const fpTentative = await runPackaged(
      "Priya Nair: I will order bins and Sofia Reyes might draft the schedule and send the report.",
      "send the report",
      "Priya Nair",
      "Send the report",
    );
    expect(fpTentative.status).toBe("failed");
    if (fpTentative.status === "failed") {
      expect(fpTentative.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Affirmative control: the first task still keeps its owner.
    const affirmativeControl = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and Sofia Reyes might draft the schedule and send the report.",
      "order bins",
      "Marcus Bell",
      "Order bins",
    );
    expect(affirmativeControl.status).toBe("ok");

    // Negative control: a bare-verb after a negative anchor still
    // inherits no owner.
    const negativeControl = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and will not draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(negativeControl.status).toBe("failed");
    if (negativeControl.status === "failed") {
      expect(negativeControl.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }
  });

  it("treats 'should' and contracted negatives as non-owning boundaries in the packaged copy (review 6576642484)", async () => {
    const runPackaged = async (text: string, quote: string, owner: string, action: string) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", action, {
            evidence: [ref(quote)],
            owner,
            due_date: null,
            owner_unknown_reason: null,
            due_date_unknown_reason: "not_stated",
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };

    const shouldReject = await runPackaged(
      "Priya Nair: Marcus Bell should order bins and draft the schedule.",
      "draft the schedule",
      "Marcus Bell",
      "Draft the schedule",
    );
    expect(shouldReject.status).toBe("failed");
    if (shouldReject.status === "failed") {
      expect(shouldReject.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    const wontReject = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and Sofia Reyes won't draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(wontReject.status).toBe("failed");
    if (wontReject.status === "failed") {
      expect(wontReject.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Curly apostrophe normalized like the canonical copy.
    const curlyReject = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and Sofia Reyes won’t draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(curlyReject.status).toBe("failed");
    if (curlyReject.status === "failed") {
      expect(curlyReject.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Multi-word-name negative subject does not leak an owner.
    const longNameReject = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and Sofia Maria Reyes won't draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(longNameReject.status).toBe("failed");
    if (longNameReject.status === "failed") {
      expect(longNameReject.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Advisory "should" splits after an affirmative anchor.
    const advisoryReject = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and should draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(advisoryReject.status).toBe("failed");
    if (advisoryReject.status === "failed") {
      expect(advisoryReject.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Curly-apostrophe elided auxiliary must split (review 6579308288).
    const curlyElidedReject = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and won’t draft the schedule.",
      "won’t draft the schedule",
      "Marcus Bell",
      "Draft the schedule",
    );
    expect(curlyElidedReject.status).toBe("failed");
    if (curlyElidedReject.status === "failed") {
      expect(curlyElidedReject.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    const curlyElidedContinuationReject = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and won’t draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(curlyElidedContinuationReject.status).toBe("failed");
    if (curlyElidedContinuationReject.status === "failed") {
      expect(curlyElidedContinuationReject.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Subordinate negation must not deny main-commitment ownership
    // (SUZI#54 subordinate-negation fix).
    const subNegAccept = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and will ensure volunteers at no point enter the venue.",
      "ensure volunteers at no point enter the venue",
      "Marcus Bell",
      "Ensure volunteers at no point enter the venue",
    );
    expect(subNegAccept.status).toBe("ok");

    const subNegControl = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and will at no point draft the schedule.",
      "draft the schedule",
      "Marcus Bell",
      "Draft the schedule",
    );
    expect(subNegControl.status).toBe("failed");
    if (subNegControl.status === "failed") {
      expect(subNegControl.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }
  });

  it("rejects bare-negator coordinated tasks led by 'in no way' or 'at no point' in the packaged copy (SUZI#54 review 3db29f77-f57f-495f-a115-9ff0d6ef7c26)", async () => {
    const runPackaged = async (text: string, quote: string, owner: string, action: string) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", action, {
            evidence: [ref(quote)],
            owner,
            due_date: null,
            owner_unknown_reason: null,
            due_date_unknown_reason: "not_stated",
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };

    // Named-subject bare multi-word negators: rejected.
    const namedInNoWay = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and in no way draft the schedule.",
      "draft the schedule",
      "Marcus Bell",
      "Draft the schedule",
    );
    expect(namedInNoWay.status).toBe("failed");
    if (namedInNoWay.status === "failed") {
      expect(namedInNoWay.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    const namedAtNoPoint = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and at no point draft the schedule.",
      "draft the schedule",
      "Marcus Bell",
      "Draft the schedule",
    );
    expect(namedAtNoPoint.status).toBe("failed");
    if (namedAtNoPoint.status === "failed") {
      expect(namedAtNoPoint.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // First-person bare multi-word negators: rejected.
    const fpInNoWay = await runPackaged(
      "Priya Nair: I will order bins and in no way draft the schedule.",
      "draft the schedule",
      "Priya Nair",
      "Draft the schedule",
    );
    expect(fpInNoWay.status).toBe("failed");
    if (fpInNoWay.status === "failed") {
      expect(fpInNoWay.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    const fpAtNoPoint = await runPackaged(
      "Priya Nair: I will order bins and at no point draft the schedule.",
      "draft the schedule",
      "Priya Nair",
      "Draft the schedule",
    );
    expect(fpAtNoPoint.status).toBe("failed");
    if (fpAtNoPoint.status === "failed") {
      expect(fpAtNoPoint.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Subsequent affirmative task still inherits the owner (control).
    const namedContinuationControl = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and in no way draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(namedContinuationControl.status).toBe("ok");

    const fpContinuationControl = await runPackaged(
      "Priya Nair: I will order bins and at no point draft the schedule and send the report.",
      "send the report",
      "Priya Nair",
      "Send the report",
    );
    expect(fpContinuationControl.status).toBe("ok");
  });

  it("rejects adverb-prefixed bare-negator coordinated tasks in the packaged copy (SUZI#54 review 6584693767)", async () => {
    const runPackaged = async (text: string, quote: string, owner: string, action: string) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", action, {
            evidence: [ref(quote)],
            owner,
            due_date: null,
            owner_unknown_reason: null,
            due_date_unknown_reason: "not_stated",
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };

    // Named-subject adverb-prefixed denials: rejected.
    const namedThen = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and then not draft the schedule.",
      "draft the schedule",
      "Marcus Bell",
      "Draft the schedule",
    );
    expect(namedThen.status).toBe("failed");
    if (namedThen.status === "failed") {
      expect(namedThen.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    const namedAlso = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and also not draft the schedule.",
      "draft the schedule",
      "Marcus Bell",
      "Draft the schedule",
    );
    expect(namedAlso.status).toBe("failed");
    if (namedAlso.status === "failed") {
      expect(namedAlso.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // First-person adverb-prefixed denials: rejected.
    const fpThen = await runPackaged(
      "Priya Nair: I will order bins and then not draft the schedule.",
      "draft the schedule",
      "Priya Nair",
      "Draft the schedule",
    );
    expect(fpThen.status).toBe("failed");
    if (fpThen.status === "failed") {
      expect(fpThen.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    const fpAlso = await runPackaged(
      "Priya Nair: I will order bins and also not draft the schedule.",
      "draft the schedule",
      "Priya Nair",
      "Draft the schedule",
    );
    expect(fpAlso.status).toBe("failed");
    if (fpAlso.status === "failed") {
      expect(fpAlso.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    // Subsequent affirmative task still inherits the owner (control).
    const namedContinuationControl = await runPackaged(
      "Priya Nair: Marcus Bell will order bins and then not draft the schedule and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(namedContinuationControl.status).toBe("ok");

    const fpContinuationControl = await runPackaged(
      "Priya Nair: I will order bins and also not draft the schedule and send the report.",
      "send the report",
      "Priya Nair",
      "Send the report",
    );
    expect(fpContinuationControl.status).toBe("ok");
  });

  it("keeps subordinate negation in an anchor separate from the anchor's polarity (SUZI#54 review 6580742203 follow-through)", async () => {
    const runPackaged = async (text: string, quote: string, owner: string, action: string) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", action, {
            evidence: [ref(quote)],
            owner,
            due_date: null,
            owner_unknown_reason: null,
            due_date_unknown_reason: "not_stated",
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };

    // Affirmative anchor with subordinate negation: bare-verb
    // continuation inherits the owner.
    const subNegAnchorAffirm = await runPackaged(
      "Priya Nair: Marcus Bell will ensure volunteers at no point enter the venue and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(subNegAnchorAffirm.status).toBe("ok");

    const subNegWontAffirm = await runPackaged(
      "Priya Nair: Marcus Bell will ensure volunteers won't enter the venue and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(subNegWontAffirm.status).toBe("ok");

    // Control: genuinely negated anchor still rejects the owner.
    const negControl = await runPackaged(
      "Priya Nair: Marcus Bell will not ensure volunteers enter the venue and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(negControl.status).toBe("failed");
    if (negControl.status === "failed") {
      expect(negControl.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }

    const negControl2 = await runPackaged(
      "Priya Nair: Marcus Bell will at no point ensure volunteers enter the venue and send the report.",
      "send the report",
      "Marcus Bell",
      "Send the report",
    );
    expect(negControl2.status).toBe("failed");
    if (negControl2.status === "failed") {
      expect(negControl2.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }
  });

  it("rejects ownership when perhaps shields a negator in the packaged service (SUZI#54 review 6584693767 follow-through F1)", async () => {
    const runPackaged = async (text: string) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", "Order bins", {
            evidence: [ref("Marcus Bell will perhaps not order bins")],
            owner: "Marcus Bell",
            due_date: null,
            owner_unknown_reason: null,
            due_date_unknown_reason: "not_stated",
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };
    const result = await runPackaged(
      "Priya Nair: Marcus Bell will perhaps not order bins.",
    );
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }
  });

  it("splits a sequencing-adverb-led elided task in the packaged service (SUZI#54 review 6584693767 follow-through F2)", async () => {
    const runPackaged = async (text: string, quote: string, dueDate: string | null, unknownReason: string | null) => {
      const input = meetingInput({
        requested_fields: ["action_items"],
        evidence: [source("ev1", [{ block_id: "b1", text }])],
      });
      const output = meetingOutput({
        claims: [
          claim("c1", "action_items", "Draft the schedule", {
            evidence: [ref(quote)],
            owner: "Sofia Reyes",
            due_date: dueDate,
            owner_unknown_reason: null,
            due_date_unknown_reason: unknownReason,
          }),
        ],
        unknown_fields: [],
      });
      const service = createSkillService({
        adapter: createSkillMockAdapter({ cannedOutputText: JSON.stringify(output) }),
      });
      return service.execute(input);
    };
    // Borrowed deadline — must fail.
    const borrowed = await runPackaged(
      "Sofia Reyes: I will order bins by January 20, 2027 and then draft the schedule.",
      "draft the schedule",
      "January 20, 2027",
      null,
    );
    expect(borrowed.status).toBe("failed");
    if (borrowed.status === "failed") {
      expect(borrowed.error.code).toBe("CLAIM_INTEGRITY_INVALID");
    }
    // No borrowed deadline — ok.
    const noDeadline = await runPackaged(
      "Sofia Reyes: I will order bins by January 20, 2027 and then draft the schedule.",
      "draft the schedule",
      null,
      "not_stated",
    );
    expect(noDeadline.status).toBe("ok");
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
});
