import { describe, expect, it } from "vitest";
import {
  createOpenAICompatibleAdapter,
  openAICompatibleConfigFromEnv,
  ModelConfigurationError,
  loadPromptPackage,
  renderRequest,
  validateInput,
} from "../../src/tasks/checkin-extract/index.js";
import { checkinInput, checkinOutput, ATTENDEE_ROW } from "./fixtures/builders.js";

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

function rendered() {
  const input = checkinInput();
  if (!validateInput(input)) throw new Error("fixture invalid");
  return renderRequest(input, loadPromptPackage());
}

const UNSUPPORTED_STRICT_KEYWORDS = new Set([
  "allOf",
  "anyOf",
  "oneOf",
  "if",
  "then",
  "else",
  "not",
  "dependentRequired",
  "dependentSchemas",
  "unevaluatedProperties",
  "propertyNames",
  "patternProperties",
  "contains",
  "minContains",
  "maxContains",
]);

interface StrictIssue {
  path: string;
  message: string;
}

function isSchemaObject(node: unknown): node is Record<string, unknown> {
  return node !== null && typeof node === "object" && !Array.isArray(node);
}

/**
 * Walk the submitted JSON schema and report violations of the strict
 * Structured-Outputs grammar rules the review calls out: every object must
 * list all of its properties in `required`, `additionalProperties` must be
 * false, and unsupported conditional/compositional keywords must be absent.
 */
function strictIssues(schema: unknown, path = "schema"): StrictIssue[] {
  const issues: StrictIssue[] = [];
  walk(schema, path);
  return issues;

  function walk(node: unknown, nodePath: string) {
    if (!isSchemaObject(node)) return;
    for (const key of Object.keys(node)) {
      if (UNSUPPORTED_STRICT_KEYWORDS.has(key)) {
        issues.push({ path: nodePath, message: `unsupported keyword: ${key}` });
      }
    }
    // Strict endpoints require an explicit `type` wherever an enum is
    // used; a mixed null/string enum (abstention_reason) previously
    // submitted with no type at all and was rejected before inference.
    if ("enum" in node && node["type"] === undefined) {
      issues.push({ path: nodePath, message: "enum without an explicit type" });
    }
    const ref = node["$ref"];
    if (typeof ref === "string" && !ref.startsWith("#")) {
      issues.push({ path: nodePath, message: `non-local $ref: ${ref}` });
    }
    if (
      node["type"] === "object" &&
      isSchemaObject(node["properties"])
    ) {
      const properties = node["properties"];
      const required = new Set(
        Array.isArray(node["required"]) ? (node["required"] as string[]) : [],
      );
      for (const key of Object.keys(properties)) {
        if (!required.has(key)) {
          issues.push({
            path: `${nodePath}.properties.${key}`,
            message: "property missing from required",
          });
        }
        walk(properties[key], `${nodePath}.properties.${key}`);
      }
      if (node["additionalProperties"] !== false) {
        issues.push({
          path: nodePath,
          message: "additionalProperties must be false",
        });
      }
    }
    if (node["type"] === "array" && node["items"] !== undefined) {
      walk(node["items"], `${nodePath}.items`);
    }
    if (isSchemaObject(node["$defs"])) {
      for (const [key, value] of Object.entries(node["$defs"])) {
        walk(value, `${nodePath}.$defs.${key}`);
      }
    }
  }
}

describe("openai-compatible adapter (no network: fetch is injected)", () => {
  it("posts the rendered request to /chat/completions and parses the completion", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify(checkinOutput())));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen-test",
      fetchImpl: impl,
    });
    const response = await adapter.generate(rendered());
    expect(response.finishReason).toBe("stop");
    expect(JSON.parse(response.outputText)).toEqual(checkinOutput());
    expect(response.usage).toEqual({ inputTokens: 100, outputTokens: 50 });
    expect(calls).toHaveLength(1);
    expect(String(calls[0]?.[0])).toBe("http://127.0.0.1:11434/v1/chat/completions");
    const init = calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body["model"]).toBe("qwen-test");
    expect(body["temperature"]).toBe(0);
  });

  it("submits a strict-compatible provider schema (all objects fully-required, no unsupported constructs)", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify(checkinOutput())));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen-test",
      fetchImpl: impl,
    });
    await adapter.generate(rendered());
    const init = calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    const responseFormat = body["response_format"] as Record<string, unknown>;
    expect(responseFormat["type"]).toBe("json_schema");
    const jsonSchema = responseFormat["json_schema"] as Record<string, unknown>;
    expect(jsonSchema["strict"]).toBe(true);
    const submittedSchema = jsonSchema["schema"] as Record<string, unknown>;

    const issues = strictIssues(submittedSchema);
    expect(issues).toEqual([]);

    // The canonical attendee schema has optional fields; in the strict
    // provider schema they must be required and nullable.
    const attendee = (submittedSchema["$defs"] as Record<string, unknown>)["attendee"] as Record<string, unknown>;
    expect(attendee["required"]).toEqual(
      expect.arrayContaining(["organization", "contact", "checkin_marker", "checkin_time"]),
    );
    const attendeeProps = attendee["properties"] as Record<string, unknown>;
    for (const key of ["organization", "contact", "checkin_marker", "checkin_time"]) {
      const type = (attendeeProps[key] as Record<string, unknown>)["type"];
      expect(type).toEqual(expect.arrayContaining(["string", "null"]));
    }

    // The top-level outcome conditionals are gone.
    expect(submittedSchema["allOf"]).toBeUndefined();
  });

  it("normalizes a strict model response (null optional properties) back to the canonical shape", async () => {
    const strictModelOutput = {
      ...checkinOutput(),
      attendees: [
        {
          attendee_id: "a1",
          name: "Alicia Gomez",
          organization: "Harborview Clinic",
          contact: null,
          checkin_marker: "✓",
          checkin_time: null,
          evidence: [{ evidence_id: "ev1", block_id: "b1", quote: ATTENDEE_ROW }],
        },
      ],
    };
    const { impl } = fakeFetch(completion(JSON.stringify(strictModelOutput)));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen-test",
      fetchImpl: impl,
    });
    const response = await adapter.generate(rendered());
    const parsed = JSON.parse(response.outputText);
    const expected = JSON.parse(JSON.stringify(checkinOutput())) as Record<string, unknown>;
    const expectedAttendee = (expected["attendees"] as Record<string, unknown>[])[0];
    if (!expectedAttendee) throw new Error("expected one attendee");
    delete expectedAttendee["contact"];
    delete expectedAttendee["checkin_time"];
    expect(parsed).toEqual(expected);
  });

  it("fails on a non-2xx response instead of returning its body", async () => {
    const { impl } = fakeFetch({ error: "nope" }, 500);
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen-test",
      fetchImpl: impl,
    });
    await expect(adapter.generate(rendered())).rejects.toThrow(/HTTP 500/);
  });

  it("rejects cleartext http to a non-loopback host at construction", () => {
    const { impl } = fakeFetch(completion("{}"));
    expect(() =>
      createOpenAICompatibleAdapter({
        baseUrl: "http://models.example.org/v1",
        model: "m",
        fetchImpl: impl,
      }),
    ).toThrow(ModelConfigurationError);
  });

  it("reads config from the environment and validates the timeout", () => {
    expect(
      openAICompatibleConfigFromEnv({
        SUZI_MODEL_BASE_URL: "https://models.example.org/v1",
        SUZI_MODEL_ID: "m",
        SUZI_MODEL_API_KEY: "k",
        SUZI_MODEL_TIMEOUT_MS: "5000",
      }),
    ).toEqual({
      baseUrl: "https://models.example.org/v1",
      model: "m",
      apiKey: "k",
      timeoutMs: 5000,
    });
    expect(() =>
      openAICompatibleConfigFromEnv({
        SUZI_MODEL_BASE_URL: "http://127.0.0.1:8080/v1",
        SUZI_MODEL_ID: "m",
        SUZI_MODEL_TIMEOUT_MS: "-1",
      }),
    ).toThrow(ModelConfigurationError);
    expect(() => openAICompatibleConfigFromEnv({})).toThrow(ModelConfigurationError);
  });
});
