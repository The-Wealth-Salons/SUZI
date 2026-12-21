import { describe, expect, it } from "vitest";
import {
  createOpenAICompatibleAdapter,
  openAICompatibleConfigFromEnv,
  ModelConfigurationError,
  loadPromptPackage,
  renderRequest,
  validateInput,
} from "../../src/tasks/checkin-extract/index.js";
import { checkinInput, checkinOutput } from "./fixtures/builders.js";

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
