import { describe, expect, it } from "vitest";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  createOpenAICompatibleAdapter,
  createLoiExtractionService,
  ModelConfigurationError,
  openAICompatibleConfigFromEnv,
} from "../../src/tasks/loi-extract/index.js";
import { loiInput, loiOutput } from "./fixtures/builders.js";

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

const completion = (
  content: string,
  finish_reason = "stop",
  extra: Record<string, unknown> = {},
) => ({
  choices: [{ message: { role: "assistant", content, ...extra }, finish_reason }],
  usage: { prompt_tokens: 812, completion_tokens: 240 },
});

describe("OpenAI-compatible small-model adapter (no network: fetch is injected)", () => {
  it("sends one structured-output request and the service validates the reply", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify(loiOutput())));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1:8080/v1/",
      model: "microsoft/Phi-4-mini-instruct@Q4_K_M",
      fetchImpl: impl,
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.data.receipt.adapter).toEqual({
        adapter_id: "openai-compatible-chat@1",
        model_ref: "microsoft/Phi-4-mini-instruct@Q4_K_M",
        mock: false,
      });
      expect(result.data.receipt.usage).toEqual({ input_tokens: 812, output_tokens: 240 });
    }
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0] ?? [];
    expect(String(url)).toBe("http://127.0.0.1:8080/v1/chat/completions");
    const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(sent["model"]).toBe("microsoft/Phi-4-mini-instruct@Q4_K_M");
    expect(sent["temperature"]).toBe(0);
    expect((sent["response_format"] as Record<string, unknown>)["type"]).toBe("json_schema");
    expect(new Headers(init?.headers).get("authorization")).toBeNull();
  });

  it("maps length, content_filter and refusal finish states", async () => {
    const cases: [unknown, string][] = [
      [completion("{", "length"), "MODEL_OUTPUT_TRUNCATED"],
      [completion("", "content_filter"), "MODEL_REFUSAL"],
      [completion("", "stop", { refusal: "I can't do that" }), "MODEL_REFUSAL"],
    ];
    for (const [body, expected] of cases) {
      const adapter = createOpenAICompatibleAdapter({
        baseUrl: "http://127.0.0.1/v1",
        model: "m",
        fetchImpl: fakeFetch(body).impl,
      });
      const result = await createLoiExtractionService({ adapter }).execute(loiInput());
      expect(result).toEqual({ status: "failed", error: { code: expected } });
    }
  });

  it("maps HTTP errors and malformed bodies to MODEL_UNAVAILABLE", async () => {
    for (const fetcher of [fakeFetch({ error: "boom" }, 500), fakeFetch({ nope: true })]) {
      const adapter = createOpenAICompatibleAdapter({
        baseUrl: "http://127.0.0.1/v1",
        model: "m",
        fetchImpl: fetcher.impl,
      });
      const result = await createLoiExtractionService({ adapter }).execute(loiInput());
      expect(result).toEqual({ status: "failed", error: { code: "MODEL_UNAVAILABLE" } });
    }
  });

  it("rejects an oversized streamed response with no Content-Length, in one call, leaking nothing", async () => {
    const filler = "A".repeat(512);
    let calls = 0;
    const impl = (async () => {
      calls += 1;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode(filler));
        },
      });
      // No content-length header: the limit must be enforced on streamed bytes.
      return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
      maxResponseBytes: 1024,
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result).toEqual({ status: "failed", error: { code: "MODEL_UNAVAILABLE" } });
    expect(calls).toBe(1);
    expect(JSON.stringify(result)).not.toContain("AAAA");
  });

  it("rejects a response whose declared Content-Length exceeds the limit", async () => {
    const impl = (async () =>
      new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json", "content-length": "2049" },
      })) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
      maxResponseBytes: 1024,
    });
    await expect(
      adapter.generate({
        messages: [{ role: "user", content: "x" }],
        response_format: { name: "out", schema: {} },
        generation: { temperature: 0, max_output_tokens: 16 },
      }),
    ).rejects.toThrow("model response too large");
  });

  it("cancels an unfinished body when the declared Content-Length exceeds the limit", async () => {
    let cancelled = false;
    const impl = (async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("{}"));
          // The stream is never closed: only cancellation releases it.
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "application/json", "content-length": "2049" },
      });
    }) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
      maxResponseBytes: 1024,
    });
    await expect(
      adapter.generate({
        messages: [{ role: "user", content: "x" }],
        response_format: { name: "out", schema: {} },
        generation: { temperature: 0, max_output_tokens: 16 },
      }),
    ).rejects.toThrow("model response too large");
    expect(cancelled).toBe(true);
  });

  it("cancels a streaming error body and fails once, without retrying", async () => {
    let cancelled = false;
    let calls = 0;
    const impl = (async () => {
      calls += 1;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode("error"));
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream, { status: 500, headers: { "content-type": "text/plain" } });
    }) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result).toEqual({ status: "failed", error: { code: "MODEL_UNAVAILABLE" } });
    expect(calls).toBe(1);
    expect(cancelled).toBe(true);
  });

  it("snapshots the configuration at construction, ignoring later caller mutation", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify(loiOutput())));
    const config = {
      baseUrl: "http://127.0.0.1:8080/v1",
      model: "original-model",
      apiKey: "original-key",
      fetchImpl: impl,
    };
    const adapter = createOpenAICompatibleAdapter(config);
    config.model = "mutated-model";
    config.apiKey = "mutated-key";
    config.baseUrl = "http://127.0.0.1:9999/v9";
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result.status).toBe("ok");
    if (result.status === "ok")
      expect(result.data.receipt.adapter.model_ref).toBe("original-model");
    const [url, init] = calls[0] ?? [];
    expect(String(url)).toBe("http://127.0.0.1:8080/v1/chat/completions");
    const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(sent["model"]).toBe("original-model");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer original-key");
  });

  it("appends the chat route to the URL path when the base URL carries a query string", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify(loiOutput())));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1:8080/v1?api-version=2024-10-21",
      model: "m",
      fetchImpl: impl,
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result.status).toBe("ok");
    expect(String(calls[0]?.[0])).toBe(
      "http://127.0.0.1:8080/v1/chat/completions?api-version=2024-10-21",
    );
  });

  it("does not follow redirects from the model server", async () => {
    const { impl, calls } = fakeFetch({ error: "redirect" }, 302);
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result).toEqual({ status: "failed", error: { code: "MODEL_UNAVAILABLE" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("sends a strict provider schema without the unsupported outcome conditionals", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify(loiOutput())));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    await createLoiExtractionService({ adapter }).execute(loiInput());
    const sent = JSON.parse(String(calls[0]?.[1]?.body)) as Record<string, unknown>;
    const rf = sent["response_format"] as {
      json_schema: { strict: boolean; schema: Record<string, unknown> };
    };
    expect(rf.json_schema.strict).toBe(true);
    expect(rf.json_schema.schema).not.toHaveProperty("allOf");
    expect(rf.json_schema.schema["properties"]).toHaveProperty("claims");
  });

  it("rejects a streamed body whose UTF-8 bytes exceed the limit while its string length does not", async () => {
    // "é" is one UTF-16 code unit but two UTF-8 bytes: this finite body's
    // string length stays under the cap while its encoded size exceeds it.
    const bodyText = JSON.stringify(completion("é".repeat(500)));
    expect(bodyText.length).toBeLessThan(1024);
    expect(new TextEncoder().encode(bodyText).byteLength).toBeGreaterThan(1024);
    const impl = (async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(bodyText));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
      maxResponseBytes: 1024,
    });
    await expect(
      adapter.generate({
        messages: [{ role: "user", content: "x" }],
        response_format: { name: "out", schema: {} },
        generation: { temperature: 0, max_output_tokens: 16 },
      }),
    ).rejects.toThrow("model response too large");
  });

  it("accepts a valid streamed response at under the byte limit", async () => {
    const bodyText = JSON.stringify(completion("ok"));
    expect(new TextEncoder().encode(bodyText).byteLength).toBeLessThan(1024);
    const impl = (async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(bodyText));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
      maxResponseBytes: 1024,
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("ok");
    expect(response.finishReason).toBe("stop");
  });

  it("sends an optional bearer token only in a header", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify(loiOutput())));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      apiKey: "local-test-token",
      fetchImpl: impl,
    });
    await createLoiExtractionService({ adapter }).execute(loiInput());
    const [url, init] = calls[0] ?? [];
    expect(String(url)).not.toContain("local-test-token");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer local-test-token");
  });
});

describe("SSE streaming transport", () => {
  const sseResponse = (lines: string) =>
    new Response(lines, { status: 200, headers: { "content-type": "text/event-stream" } });

  function sseFetch(lines: string): typeof fetch {
    return (async () => sseResponse(lines)) as unknown as typeof fetch;
  }

  function sseDeltaChunk(content: string) {
    return `data: ${JSON.stringify({ choices: [{ delta: { content }, index: 0 }] })}\n\n`;
  }

  function sseFinishChunk(
    finish_reason: string,
    usage?: { prompt_tokens: number; completion_tokens: number },
  ) {
    const obj: Record<string, unknown> = {
      choices: [{ delta: {}, finish_reason, index: 0 }],
    };
    if (usage) obj["usage"] = usage;
    return `data: ${JSON.stringify(obj)}\n\n`;
  }

  function sseDone() {
    return "data: [DONE]\n\n";
  }

  function sseDeltaChunkNoSpace(content: string) {
    return `data:${JSON.stringify({ choices: [{ delta: { content }, index: 0 }] })}\n\n`;
  }

  function sseFinishChunkNoSpace(
    finish_reason: string,
    usage?: { prompt_tokens: number; completion_tokens: number },
  ) {
    const obj: Record<string, unknown> = {
      choices: [{ delta: {}, finish_reason, index: 0 }],
    };
    if (usage) obj["usage"] = usage;
    return `data:${JSON.stringify(obj)}\n\n`;
  }

  function sseDoneNoSpace() {
    return "data:[DONE]\n\n";
  }

  function crSep(text: string) {
    return text.replace(/\n/g, "\r");
  }

  function crlfSep(text: string) {
    return text.replace(/\n/g, "\r\n");
  }

  it("assembles content from multiple delta chunks", async () => {
    const lines =
      sseDeltaChunk("Hello") +
      sseDeltaChunk(" world") +
      sseFinishChunk("stop", { prompt_tokens: 10, completion_tokens: 2 }) +
      sseDone();
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: sseFetch(lines),
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("Hello world");
    expect(response.finishReason).toBe("stop");
    expect(response.usage).toEqual({ inputTokens: 10, outputTokens: 2 });
  });

  it("reassembles a chat-completion event split across multiple data: lines", async () => {
    const lines =
      'data: {"choices":\n' +
      'data: [{"delta":{"content":"{\\"ok\\":true}"},"finish_reason":"stop"}]}\n' +
      "\n" +
      sseDone();
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: sseFetch(lines),
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe('{"ok":true}');
    expect(response.finishReason).toBe("stop");
  });

  it("reassembles events when boundaries are split across streamed reads", async () => {
    const payload = sseDeltaChunk("Hello") + sseFinishChunk("stop") + sseDone();
    const encoder = new TextEncoder();
    const allBytes = encoder.encode(payload);
    let offset = 0;
    const chunkSize = 7;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= allBytes.length) {
          controller.close();
          return;
        }
        const end = Math.min(offset + chunkSize, allBytes.length);
        controller.enqueue(allBytes.slice(offset, end));
        offset = end;
      },
    });
    const impl = (async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("Hello");
    expect(response.finishReason).toBe("stop");
  });

  it("maps refusal via delta.refusal in a chunk", async () => {
    const lines =
      sseDeltaChunk("ok") +
      `data: ${JSON.stringify({ choices: [{ delta: { refusal: "I cannot help with that" }, index: 0 }] })}\n\n` +
      sseFinishChunk("stop") +
      sseDone();
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: sseFetch(lines),
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result).toEqual({ status: "failed", error: { code: "MODEL_REFUSAL" } });
  });

  it("maps finish_reason content_filter to refusal", async () => {
    const lines = sseDeltaChunk("x") + sseFinishChunk("content_filter") + sseDone();
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: sseFetch(lines),
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result).toEqual({ status: "failed", error: { code: "MODEL_REFUSAL" } });
  });

  it("aborts mid-stream when the byte cap is exceeded", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode(sseDeltaChunk("A".repeat(256))));
      },
      cancel() {
        cancelled = true;
      },
    });
    const impl = (async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
      maxResponseBytes: 512,
    });
    await expect(
      adapter.generate({
        messages: [{ role: "user", content: "x" }],
        response_format: { name: "out", schema: {} },
        generation: { temperature: 0, max_output_tokens: 16 },
      }),
    ).rejects.toThrow("model response too large");
    expect(cancelled).toBe(true);
  });

  it("fails with bad response on a malformed SSE data event", async () => {
    const lines = sseDeltaChunk("ok") + "data: not-json\n\n" + sseDone();
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: sseFetch(lines),
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result).toEqual({ status: "failed", error: { code: "MODEL_UNAVAILABLE" } });
  });

  it("fails with bad response when the stream ends without [DONE] and without a finish_reason", async () => {
    const lines = sseDeltaChunk("hello") + sseDeltaChunk(" world");
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: sseFetch(lines),
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result).toEqual({ status: "failed", error: { code: "MODEL_UNAVAILABLE" } });
  });

  it("terminates at [DONE] and resolves even when the stream never closes", async () => {
    let cancelled = false;
    const chunks = [sseDeltaChunk("Hello"), sseFinishChunk("stop"), sseDone()];
    let index = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index < chunks.length) {
          controller.enqueue(new TextEncoder().encode(chunks[index]));
          index += 1;
        }
      },
      cancel() {
        cancelled = true;
      },
    });
    const impl = (async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("Hello");
    expect(response.finishReason).toBe("stop");
    expect(cancelled).toBe(true);
  });

  it("accepts SSE data fields without the optional leading space", async () => {
    const lines =
      sseDeltaChunkNoSpace("Hello") +
      sseDeltaChunkNoSpace(" world") +
      sseFinishChunkNoSpace("stop", { prompt_tokens: 10, completion_tokens: 2 }) +
      sseDoneNoSpace();
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: sseFetch(lines),
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("Hello world");
    expect(response.finishReason).toBe("stop");
    expect(response.usage).toEqual({ inputTokens: 10, outputTokens: 2 });
  });

  it("terminates at no-space [DONE] and resolves even when the stream never closes", async () => {
    let cancelled = false;
    const chunks = [sseDeltaChunkNoSpace("Hello"), sseFinishChunkNoSpace("stop"), sseDoneNoSpace()];
    let index = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index < chunks.length) {
          controller.enqueue(new TextEncoder().encode(chunks[index]));
          index += 1;
        }
      },
      cancel() {
        cancelled = true;
      },
    });
    const impl = (async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("Hello");
    expect(response.finishReason).toBe("stop");
    expect(cancelled).toBe(true);
  });

  it("accepts SSE events delimited by bare CR line endings", async () => {
    const lines = crSep(
      sseDeltaChunk("Hello") +
        sseDeltaChunk(" world") +
        sseFinishChunk("stop", { prompt_tokens: 10, completion_tokens: 2 }) +
        sseDone(),
    );
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: sseFetch(lines),
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("Hello world");
    expect(response.finishReason).toBe("stop");
    expect(response.usage).toEqual({ inputTokens: 10, outputTokens: 2 });
  });

  it("accepts SSE events delimited by CRLF line endings", async () => {
    const lines = crlfSep(
      sseDeltaChunk("Hello") +
        sseDeltaChunk(" world") +
        sseFinishChunk("stop", { prompt_tokens: 10, completion_tokens: 2 }) +
        sseDone(),
    );
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: sseFetch(lines),
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("Hello world");
    expect(response.finishReason).toBe("stop");
    expect(response.usage).toEqual({ inputTokens: 10, outputTokens: 2 });
  });

  it("reassembles events when CRLF boundary is split across streamed reads", async () => {
    const payload = crlfSep(sseDeltaChunk("Hello") + sseFinishChunk("stop") + sseDone());
    const encoder = new TextEncoder();
    const allBytes = encoder.encode(payload);
    let offset = 0;
    const chunkSize = 7;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= allBytes.length) {
          controller.close();
          return;
        }
        const end = Math.min(offset + chunkSize, allBytes.length);
        controller.enqueue(allBytes.slice(offset, end));
        offset = end;
      },
    });
    const impl = (async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("Hello");
    expect(response.finishReason).toBe("stop");
  });

  it("reassembles events when CR boundary is split across streamed reads", async () => {
    const payload = crSep(sseDeltaChunk("Hello") + sseFinishChunk("stop") + sseDone());
    const encoder = new TextEncoder();
    const allBytes = encoder.encode(payload);
    let offset = 0;
    const chunkSize = 7;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= allBytes.length) {
          controller.close();
          return;
        }
        const end = Math.min(offset + chunkSize, allBytes.length);
        controller.enqueue(allBytes.slice(offset, end));
        offset = end;
      },
    });
    const impl = (async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe("Hello");
    expect(response.finishReason).toBe("stop");
  });

  it("reassembles multiline events when CRLF is split between data lines", async () => {
    // CRLF split *within* a single SSE event: the CR arrives at the end of
    // one chunk and the LF at the start of the next. If the parser consumes
    // CR as a premature line ending, the event is dispatched as two invalid
    // JSON fragments instead of one valid multiline data payload.
    const payload =
      'data: {"choices":\r\n' +
      'data: [{"delta":{"content":"{\\"ok\\":true}"},"finish_reason":"stop"}]}\r\n' +
      "\r\n" +
      sseDone();
    const encoder = new TextEncoder();
    const allBytes = encoder.encode(payload);
    // Position the split after the data prefix and opening brace, right
    // before the CR. This forces the CR to arrive as the last byte of a
    // chunk and its matching LF as the first byte of the following chunk.
    const splitPoint = encoder.encode('data: {"choices":').byteLength;
    let offset = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= allBytes.length) {
          controller.close();
          return;
        }
        if (offset === 0) {
          controller.enqueue(allBytes.slice(0, splitPoint));
          offset = splitPoint;
          return;
        }
        const end = Math.min(offset + 8, allBytes.length);
        controller.enqueue(allBytes.slice(offset, end));
        offset = end;
      },
    });
    const impl = (async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const response = await adapter.generate({
      messages: [{ role: "user", content: "x" }],
      response_format: { name: "out", schema: {} },
      generation: { temperature: 0, max_output_tokens: 16 },
    });
    expect(response.outputText).toBe('{"ok":true}');
    expect(response.finishReason).toBe("stop");
  });

  it("fallback: non-stream JSON response still works when server ignores stream:true", async () => {
    const { impl } = fakeFetch(completion(JSON.stringify(loiOutput())));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result.status).toBe("ok");
  });
});

describe("adapter factory transport policy (direct callers get the env path's rule)", () => {
  it("rejects cleartext http for a non-loopback host at construction, before any request", () => {
    const { impl, calls } = fakeFetch(completion("{}"));
    expect(() =>
      createOpenAICompatibleAdapter({
        baseUrl: "http://models.example.org:8080/v1",
        model: "m",
        apiKey: "local-test-token",
        fetchImpl: impl,
      }),
    ).toThrow(ModelConfigurationError);
    expect(() =>
      createOpenAICompatibleAdapter({
        baseUrl: "http://models.example.org:8080/v1",
        model: "m",
        fetchImpl: impl,
      }),
    ).toThrow(
      /uses http for a non-loopback host; use https so evidence and credentials are not sent in cleartext/,
    );
    expect(calls).toHaveLength(0);
  });

  it("rejects an invalid URL and a non-http(s) scheme at construction", () => {
    const { impl } = fakeFetch(completion("{}"));
    expect(() =>
      createOpenAICompatibleAdapter({ baseUrl: "not a url", model: "m", fetchImpl: impl }),
    ).toThrow(ModelConfigurationError);
    expect(() =>
      createOpenAICompatibleAdapter({ baseUrl: "ftp://127.0.0.1/v1", model: "m", fetchImpl: impl }),
    ).toThrow(ModelConfigurationError);
  });

  it("allows loopback http at construction", () => {
    const { impl } = fakeFetch(completion("{}"));
    for (const baseUrl of [
      "http://127.0.0.1:8080/v1",
      "http://localhost:8080/v1",
      "http://[::1]:8080/v1",
    ]) {
      expect(() =>
        createOpenAICompatibleAdapter({ baseUrl, model: "m", fetchImpl: impl }),
      ).not.toThrow();
    }
  });

  it("allows remote https and sends the request to the https endpoint", async () => {
    const { impl, calls } = fakeFetch(completion(JSON.stringify(loiOutput())));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "https://models.example.org/v1",
      model: "m",
      fetchImpl: impl,
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result.status).toBe("ok");
    expect(String(calls[0]?.[0])).toBe("https://models.example.org/v1/chat/completions");
  });

  it("decides identically to the env-config path for every transport class", () => {
    const cases: [string, boolean][] = [
      ["http://models.example.org:8080/v1", false],
      ["http://192.0.2.10/v1", false],
      ["http://127.0.0.1:8080/v1", true],
      ["http://localhost:8080/v1", true],
      ["http://[::1]:8080/v1", true],
      ["https://models.example.org/v1", true],
      ["ftp://127.0.0.1/v1", false],
      ["not a url", false],
    ];
    const { impl } = fakeFetch(completion("{}"));
    for (const [baseUrl, allowed] of cases) {
      const envOutcome = () =>
        openAICompatibleConfigFromEnv({ SUZI_MODEL_BASE_URL: baseUrl, SUZI_MODEL_ID: "phi" });
      const factoryOutcome = () =>
        createOpenAICompatibleAdapter({ baseUrl, model: "phi", fetchImpl: impl });
      if (allowed) {
        expect(envOutcome, baseUrl).not.toThrow();
        expect(factoryOutcome, baseUrl).not.toThrow();
      } else {
        expect(envOutcome, baseUrl).toThrow(ModelConfigurationError);
        expect(factoryOutcome, baseUrl).toThrow(ModelConfigurationError);
      }
    }
  });
});

describe("model configuration", () => {
  it("errors on missing configuration instead of falling back to a mock", () => {
    expect(() => openAICompatibleConfigFromEnv({})).toThrow(ModelConfigurationError);
    expect(() =>
      openAICompatibleConfigFromEnv({ SUZI_MODEL_BASE_URL: "http://127.0.0.1:8080/v1" }),
    ).toThrow(/SUZI_MODEL_ID/);
    expect(() =>
      openAICompatibleConfigFromEnv({ SUZI_MODEL_BASE_URL: "ftp://x", SUZI_MODEL_ID: "m" }),
    ).toThrow(ModelConfigurationError);
  });

  it("reads a complete configuration", () => {
    expect(
      openAICompatibleConfigFromEnv({
        SUZI_MODEL_BASE_URL: "http://127.0.0.1:8080/v1",
        SUZI_MODEL_ID: "phi",
      }),
    ).toEqual({
      baseUrl: "http://127.0.0.1:8080/v1",
      model: "phi",
    });
  });

  it("rejects cleartext http for non-loopback hosts but allows loopback http and remote https", () => {
    expect(() =>
      openAICompatibleConfigFromEnv({
        SUZI_MODEL_BASE_URL: "http://models.example.org:8080/v1",
        SUZI_MODEL_ID: "phi",
      }),
    ).toThrow(ModelConfigurationError);
    expect(
      openAICompatibleConfigFromEnv({
        SUZI_MODEL_BASE_URL: "http://localhost:8080/v1",
        SUZI_MODEL_ID: "phi",
      }).baseUrl,
    ).toBe("http://localhost:8080/v1");
    expect(
      openAICompatibleConfigFromEnv({
        SUZI_MODEL_BASE_URL: "https://models.example.org/v1",
        SUZI_MODEL_ID: "phi",
      }).baseUrl,
    ).toBe("https://models.example.org/v1");
  });
});

describe("providerStrictSchema", () => {
  /**
   * The strict output schema sent to the model must preserve `abstention_reason`
   * with an explicit nullable type so that both extracted outcomes
   * (`abstention_reason: null`) and abstained outcomes (string reason) are
   * valid against root `additionalProperties: false`. The contract schema uses
   * `allOf` conditionals to make the property nullable (null when extracted,
   * string when abstained), but strict structured-output endpoints reject
   * `allOf`. The adapter strips `allOf` and must not delete the property or
   * strip null from the enum — instead it must produce `type: ["string",
   * "null"]` while keeping null in the enum values.
   */
  it("preserves abstention_reason in the provider schema with explicit nullable type", async () => {
    let requestBody: unknown = null;
    const impl = (async (_url1: unknown, init1: unknown) => {
      const ri = init1 as { body?: ReadableStream<Uint8Array> | string };
      if (ri?.body && typeof ri.body === "object" && "getReader" in ri.body) {
        const reader = (ri.body as ReadableStream<Uint8Array>).getReader();
        const chunks: Uint8Array[] = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) chunks.push(value);
        }
        const total = chunks.reduce((s, c) => s + c.byteLength, 0);
        const merged = new Uint8Array(total);
        let offset2 = 0;
        for (const c of chunks) {
          merged.set(c, offset2);
          offset2 += c.byteLength;
        }
        requestBody = JSON.parse(new TextDecoder().decode(merged));
      } else if (typeof ri?.body === "string") {
        requestBody = JSON.parse(ri.body);
      }
      // Return a valid extracted result so the service flow completes.
      return new Response(JSON.stringify(completion(JSON.stringify(loiOutput()))), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://127.0.0.1/v1",
      model: "m",
      fetchImpl: impl,
    });
    const result = await createLoiExtractionService({ adapter }).execute(loiInput());
    expect(result.status).toBe("ok");
    expect(requestBody).not.toBeNull();
    const req = requestBody as Record<string, unknown>;
    const responseFormat = req["response_format"] as Record<string, unknown> | undefined;
    expect(responseFormat).toBeDefined();
    // Structured output is nested: response_format.json_schema.schema
    const js = responseFormat!["json_schema"] as Record<string, unknown> | undefined;
    expect(js).toBeDefined();
    const s = js!["schema"] as Record<string, unknown> | undefined;
    expect(s).toBeDefined();
    const props = s!["properties"] as Record<string, Record<string, unknown>> | undefined;
    expect(props).toBeDefined();
    const ar = props!["abstention_reason"];
    if (!ar) throw new Error("abstention_reason missing from provider schema properties");
    expect(ar["type"]).toEqual(["string", "null"]);
    expect(ar["enum"]).toEqual([
      null,
      "insufficient_evidence",
      "multiple_documents",
      "target_not_identifiable",
      "unsupported_language",
      "outside_task_scope",
    ]);
    // The root required array must still include abstention_reason.
    const required = s!["required"] as string[] | undefined;
    expect(required).toBeDefined();
    expect(required).toContain("abstention_reason");
    // root additionalProperties must be false (strict mode requirement).
    expect(s!["additionalProperties"]).toBe(false);

    // Semantic validation: the provider schema must accept a contract-valid
    // extracted result with abstention_reason: null and a contract-valid
    // abstained result with a string reason.
    const providerAjv = new Ajv2020({ strict: false });
    const validateProvider = providerAjv.compile(structuredClone(s) as Record<string, unknown>);
    const extractedSample = loiOutput();
    const abstainedSample = {
      ...loiOutput(),
      outcome: "abstained",
      abstention_reason: "outside_task_scope",
      claims: [],
      conflicts: [],
      unknown_fields: [],
      review_flags: [],
    };
    expect(validateProvider(extractedSample)).toBe(true);
    expect(validateProvider(abstainedSample)).toBe(true);
  });
});
