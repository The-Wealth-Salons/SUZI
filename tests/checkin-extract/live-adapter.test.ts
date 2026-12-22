import { describe, expect, it } from "vitest";
import {
  createLiveAdapter,
  createCheckinExtractionService,
  liveAdapterConfigFromEnv,
  ModelConfigurationError,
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

describe("live adapter shim (no network: fetch is injected)", () => {
  it("runs a real extraction through the service with the configured model named in the receipt", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify(checkinOutput())));
    const adapter = createLiveAdapter({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "free-candidate-model@pinned",
      fetchImpl: impl,
    });
    expect(adapter.descriptor).toEqual({
      adapter_id: "openai-compatible-chat@1",
      model_ref: "free-candidate-model@pinned",
      mock: false,
    });
    const result = await createCheckinExtractionService({ adapter }).execute(checkinInput());
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.data.receipt.adapter.model_ref).toBe("free-candidate-model@pinned");
      expect(result.data.receipt.adapter.mock).toBe(false);
    }
    expect(calls).toHaveLength(1);
    expect(String(calls[0]?.[0])).toBe("http://127.0.0.1:11434/v1/chat/completions");
  });

  it("classifies a stop-completed malformed (non-JSON) response as INVALID_JSON, not MODEL_UNAVAILABLE", async () => {
    const { impl, calls } = fakeFetch(completion("not json"));
    const adapter = createLiveAdapter({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "free-candidate-model@pinned",
      fetchImpl: impl,
    });
    const result = await createCheckinExtractionService({ adapter }).execute(checkinInput());
    expect(result).toEqual({ status: "failed", error: { code: "INVALID_JSON" } });
    expect(calls).toHaveLength(1);
  });

  it("classifies a stop-completed empty response as INVALID_JSON, not MODEL_UNAVAILABLE", async () => {
    const { impl, calls } = fakeFetch(completion(""));
    const adapter = createLiveAdapter({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "free-candidate-model@pinned",
      fetchImpl: impl,
    });
    const result = await createCheckinExtractionService({ adapter }).execute(checkinInput());
    expect(result).toEqual({ status: "failed", error: { code: "INVALID_JSON" } });
    expect(calls).toHaveLength(1);
  });

  it("inherits the transport policy: cleartext http to a non-loopback host is rejected at construction", () => {
    const { impl, calls } = fakeFetch(completion("{}"));
    expect(() =>
      createLiveAdapter({ baseUrl: "http://models.example.org/v1", model: "m", fetchImpl: impl }),
    ).toThrow(ModelConfigurationError);
    expect(calls).toHaveLength(0);
  });

  it("reads its configuration from the environment by name only", () => {
    expect(
      liveAdapterConfigFromEnv({
        SUZI_MODEL_BASE_URL: "http://127.0.0.1:8080/v1",
        SUZI_MODEL_ID: "some-free-model",
      }),
    ).toEqual({ baseUrl: "http://127.0.0.1:8080/v1", model: "some-free-model" });
  });

  it("errors on missing configuration instead of falling back to a mock", () => {
    expect(() => liveAdapterConfigFromEnv({})).toThrow(ModelConfigurationError);
    expect(() => liveAdapterConfigFromEnv({ SUZI_MODEL_ID: "m" })).toThrow(/SUZI_MODEL_BASE_URL/);
  });
});
