import { describe, expect, it } from "vitest";
import {
  createMockAdapter,
  createNeedInterpretationService,
} from "../../src/tasks/need-interpret/index.js";
import { computeEvidenceContentSha256 } from "../../src/tasks/need-interpret/digest.js";
import type {
  NeedInterpretationOutput,
  NeedInterpretationResult,
} from "../../src/tasks/need-interpret/types.js";

type Json = Record<string, unknown>;

function source(evidenceId: string, text: string, extra: Json = {}): Json {
  const blocks = [{ block_id: "b1", text }];
  return {
    evidence_id: evidenceId,
    source_ref: `suzi-synthetic:source/${evidenceId}`,
    source_kind: "community_submission",
    retrieved_at: "2026-12-10T12:00:00Z",
    language_hint: "en",
    content_sha256: computeEvidenceContentSha256(blocks),
    blocks,
    provenance: {
      record_ref: `suzi-synthetic:record/${evidenceId}`,
      origin_kind: "community_contribution",
      collected_by_ref: "suzi-synthetic:collector/test",
      collection_method: "community_form",
      verification_state: "unreviewed",
      contribution_ref: "suzi-synthetic:contribution/1",
      rights_record_ref: "suzi-synthetic:rights/test",
      handling_policy_ref: "suzi-synthetic:policy/test",
      preparation: [],
    },
    ...extra,
  };
}

function baseInput(text: string, overrides: Json = {}): Json {
  return {
    contract_version: "1.0",
    request_id: "req-test-1",
    target: { mode: "new_candidate", name_hint: "test need" },
    requested_fields: ["need_summary", "language_preference"],
    evidence: [source("ev1", text)],
    governance: {
      provider_ref: "suzi-synthetic:org/intake",
      subject_refs: ["suzi-synthetic:person/subject-1"],
      viewer_refs: ["suzi-synthetic:team/navigators"],
      consent: {
        basis: "subject_consent",
        disclosed_use:
          "Interpret the stated need so a community navigator can find matching help.",
      },
    },
    ...overrides,
  };
}

function claimOutput(field: string, value: string, quote: string): NeedInterpretationOutput {
  return {
    contract_version: "1.0",
    outcome: "interpreted",
    abstention_reason: null,
    claims: [
      {
        claim_id: "c1",
        field: "need_summary",
        value: "I need help paying rent.",
        assertion_kind: "source_statement",
        evidence: [{ evidence_id: "ev1", block_id: "b1", quote: "I need help paying rent." }],
      },
      {
        claim_id: "c2",
        field: field as "language_preference",
        value,
        assertion_kind: "source_statement",
        evidence: [{ evidence_id: "ev1", block_id: "b1", quote }],
      },
    ],
    unknown_fields: [],
    conflicts: [],
    review_flags: [],
  };
}

function code(result: NeedInterpretationResult): string | undefined {
  return result.status === "failed" ? result.error.code : undefined;
}

describe("need.interpret.v1 service: claim value evidence support gate", () => {
  it("passes a genuine paraphrase sharing a content token with the quote", async () => {
    const text =
      "I need help paying rent. I prefer to speak in Spanish if someone is available.";
    const adapter = createMockAdapter({
      cannedOutputText: JSON.stringify(
        claimOutput("language_preference", "Spanish", "speak in Spanish"),
      ),
    });
    const service = createNeedInterpretationService({ adapter });
    const result = await service.execute(baseInput(text));
    expect(result.status).toBe("ok");
  });

  it("rejects an unsupported sensitive value attached to an unrelated quote (P1 regression)", async () => {
    const text =
      "I need help paying rent. I prefer to speak in Spanish if someone is available.";
    const adapter = createMockAdapter({
      cannedOutputText: JSON.stringify(
        claimOutput(
          "language_preference",
          "The person is an undocumented immigrant",
          "I prefer to speak in Spanish if someone is available.",
        ),
      ),
    });
    const service = createNeedInterpretationService({ adapter });
    const result = await service.execute(baseInput(text));
    expect(result.status).toBe("failed");
    expect(code(result)).toBe("CLAIM_VALUE_UNSUPPORTED");
  });

  it("rejects an unsupported neutral value not traceable to the quote", async () => {
    const text =
      "I need help paying rent. I prefer to speak in Spanish if someone is available.";
    const adapter = createMockAdapter({
      cannedOutputText: JSON.stringify(
        claimOutput(
          "language_preference",
          "allergic to peanuts",
          "I prefer to speak in Spanish if someone is available.",
        ),
      ),
    });
    const service = createNeedInterpretationService({ adapter });
    const result = await service.execute(baseInput(text));
    expect(result.status).toBe("failed");
    expect(code(result)).toBe("CLAIM_VALUE_UNSUPPORTED");
  });

  it("records claim_values as passed in the receipt for supported claims", async () => {
    const text = "I need help paying rent. I prefer to speak in Spanish.";
    const adapter = createMockAdapter({
      cannedOutputText: JSON.stringify(
        claimOutput("language_preference", "Spanish preference", "I prefer to speak in Spanish."),
      ),
    });
    const service = createNeedInterpretationService({ adapter });
    const result = await service.execute(baseInput(text));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.receipt.validation.claim_values).toBe("passed");
  });
});
