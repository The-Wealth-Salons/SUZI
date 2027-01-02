import { describe, expect, it } from "vitest";
import { createOpenAICompatibleAdapter, renderRequest, validateInput, loadPromptPackage } from "../../src/tasks/checkin-extract/index.js";
import { checkinInput, checkinOutput } from "./fixtures/builders.js";
import { outputSchema as schema } from "../../src/tasks/checkin-extract/schemas.js";
import { Ajv2020 } from "ajv/dist/2020.js";

type FetchArgs = Parameters<typeof fetch>;

function fakeFetch(body: unknown, status = 200) {
  const calls: FetchArgs[] = [];
  const impl = (async (...args: FetchArgs) => {
    calls.push(args);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { impl, calls };
}

const completion = (content: string) => ({
  choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
  usage: { prompt_tokens: 100, completion_tokens: 50 },
});

function extractSubmittedSchema(calls: FetchArgs[]) {
  const init = calls[0]?.[1] as RequestInit | undefined;
  const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
  const responseFormat = body["response_format"] as Record<string, unknown>;
  const jsonSchema = responseFormat["json_schema"] as Record<string, unknown>;
  if (jsonSchema["strict"] !== true) throw new Error("expected strict schema");
  return jsonSchema["schema"] as Record<string, unknown>;
}

function rendered() {
  const input = checkinInput();
  if (!validateInput(input)) throw new Error("fixture invalid");
  return renderRequest(input, loadPromptPackage());
}

describe("provider schema regression (no network)", () => {
  it("accepts a canonical extracted sample", async () => {
    const sample = checkinOutput();
    const { impl, calls } = fakeFetch(completion(JSON.stringify(sample)));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen-test",
      fetchImpl: impl,
    });
    await adapter.generate(rendered());
    const submittedSchema = extractSubmittedSchema(calls);

    const providerAjv = new Ajv2020({ strict: false });
    const validateProvider = providerAjv.compile(structuredClone(submittedSchema));
    expect(validateProvider(sample)).toBe(true);
  });

  it("accepts an abstained response and rejects extracted-with-reason", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify({ ...checkinOutput(), outcome: "abstained", abstention_reason: "not_a_checkin_sheet" })));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen-test",
      fetchImpl: impl,
    });
    await adapter.generate(rendered());
    const submittedSchema = extractSubmittedSchema(calls);

    const providerAjv = new Ajv2020({ strict: false });
    const validateProvider = providerAjv.compile(structuredClone(submittedSchema));
    expect(
      validateProvider({
        contract_version: "1.0",
        outcome: "abstained",
        abstention_reason: "not_a_checkin_sheet",
        claims: [],
        attendees: [],
        unknown_fields: [],
        conflicts: [],
        review_flags: [],
      }),
    ).toBe(true);

    const canonicalAjv = new Ajv2020({ strict: false });
    const validateCanonical = canonicalAjv.compile(structuredClone(schema));

    const invalidExtracted = checkinOutput();
    // The provider-facing schema intentionally loses conditional rules such
    // as "when outcome is extracted, abstention_reason must be null" because
    // strict endpoints do not support `if`/`then`. The canonical contract
    // validator still catches this case; assert that the service (not the
    // adapter) remains the gatekeeper.
    // The invalid provider payload must still be rejected by the canonical contract.
    invalidExtracted.abstention_reason = "not_a_checkin_sheet";
    expect(validateProvider(invalidExtracted)).toBe(true);
    expect(validateCanonical(invalidExtracted)).toBe(false);
  });
});
