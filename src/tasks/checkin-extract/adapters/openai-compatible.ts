import type { AdapterResponse, ExtractionAdapter, FinishReason } from "../types.js";

/**
 * Transport adapter for a self-hosted, OpenAI-compatible chat-completions
 * server (for example llama.cpp `llama-server`, Ollama, or vLLM) serving a
 * small open-weight model. The plan's benchmark hypothesis is
 * microsoft/Phi-4-mini-instruct (3.8B); that choice is not yet a verified
 * suitability claim. OpenAI-compatible transport does not prove behavioral
 * compatibility: pin and evaluate the exact model revision and quantization.
 *
 * This adapter makes one request. It never retries, never switches model or
 * provider, and never falls back to a mock or frontier model.
 */
export interface OpenAICompatibleAdapterConfig {
  /** Base URL ending before /chat/completions, e.g. http://127.0.0.1:8080/v1 */
  baseUrl: string;
  /** Exact served model id, ideally including revision/quantization. */
  model: string;
  /** Optional bearer token for servers that require one. Never logged. */
  apiKey?: string;
  timeoutMs?: number;
  /** Hard cap on the response body size in bytes. Defaults to MAX_MODEL_RESPONSE_BYTES. */
  maxResponseBytes?: number;
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * Hard byte limit on a model-server response body. `max_tokens` is only a
 * request parameter: an erroneous or compromised OpenAI-compatible server
 * can ignore it, so the body is read as a stream and rejected the moment it
 * exceeds this limit — including responses with no Content-Length.
 */
export const MAX_MODEL_RESPONSE_BYTES = 1_048_576;

async function readBodyWithLimit(res: Response, limit: number): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    // Terminate the body before rejecting: it may never end on its own, and
    // the caller has already given up on this response.
    await res.body?.cancel().catch(() => undefined);
    throw new Error("model response too large");
  }
  const body = res.body;
  if (body === null || typeof body.getReader !== "function") {
    const text = await res.text();
    if (new TextEncoder().encode(text).byteLength > limit) {
      throw new Error("model response too large");
    }
    return text;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value !== undefined) {
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        throw new Error("model response too large");
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export class ModelConfigurationError extends Error {}

export const MODEL_ENV = {
  baseUrl: "SUZI_MODEL_BASE_URL",
  model: "SUZI_MODEL_ID",
  apiKey: "SUZI_MODEL_API_KEY",
  timeoutMs: "SUZI_MODEL_TIMEOUT_MS",
} as const;

/**
 * The transport policy every configuration path enforces: the base URL
 * must be a valid http(s) URL, and plain http is only acceptable for a
 * loopback host — evidence and the optional bearer token would otherwise
 * cross the network in cleartext. Plain HTTP is only acceptable for a
 * model server on this same host (the documented self-hosted setup).
 * `label` names the value in error messages (the env var on the env path).
 */
function assertSafeModelBaseUrl(baseUrl: string, label: string): void {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new ModelConfigurationError(`${label} is not a valid URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ModelConfigurationError(`${label} must use http or https.`);
  }
  if (parsed.protocol === "http:" && !isLoopbackHost(parsed.hostname)) {
    throw new ModelConfigurationError(
      `${label} uses http for a non-loopback host; use https so evidence and credentials are not sent in cleartext.`,
    );
  }
}

/** Reads adapter config from the environment. Missing values are an error, not a mock fallback. */
export function openAICompatibleConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): OpenAICompatibleAdapterConfig {
  const baseUrl = env[MODEL_ENV.baseUrl]?.trim();
  const model = env[MODEL_ENV.model]?.trim();
  const missing = [
    ...(baseUrl ? [] : [MODEL_ENV.baseUrl]),
    ...(model ? [] : [MODEL_ENV.model]),
  ];
  if (!baseUrl || !model) {
    throw new ModelConfigurationError(
      `Model is not configured: set ${missing.join(" and ")}. There is no automatic fallback.`,
    );
  }
  assertSafeModelBaseUrl(baseUrl, MODEL_ENV.baseUrl);
  const apiKey = env[MODEL_ENV.apiKey]?.trim();
  const timeoutRaw = env[MODEL_ENV.timeoutMs]?.trim();
  let timeoutMs: number | undefined;
  if (timeoutRaw) {
    timeoutMs = Number(timeoutRaw);
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
      throw new ModelConfigurationError(
        `${MODEL_ENV.timeoutMs} must be a positive timer-compatible millisecond integer, got ${timeoutRaw}`,
      );
    }
  }
  return {
    baseUrl,
    model,
    ...(apiKey ? { apiKey } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/**
 * Build the chat-completions endpoint from the configured base URL. The
 * path segment is appended to the URL path, so a query string in the base
 * URL (for example an api-version parameter) stays a query string instead
 * of swallowing the route.
 */
function chatCompletionsEndpoint(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/chat/completions`;
    return url.toString();
  } catch {
    return `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  }
}

type JsonSchemaNode = Record<string, unknown> | unknown[] | string | number | boolean | null;

/**
 * Keywords that OpenAI-style strict Structured Outputs do not support.
 * Removing them loses provider-side enforcement, but the full canonical
 * schema is still applied by the service after normalization.
 */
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

function resolveRef(root: Record<string, unknown>, ref: string): Record<string, unknown> | undefined {
  if (!ref.startsWith("#/")) return undefined;
  const parts = ref.slice(2).split("/");
  let node: unknown = root;
  for (const part of parts) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "object" && node !== null ? (node as Record<string, unknown>) : undefined;
}

function isSchemaObject(node: unknown): node is Record<string, unknown> {
  return node !== null && typeof node === "object" && !Array.isArray(node);
}

<<<<<<< HEAD
function inferType(node: Record<string, unknown>): string | undefined {
=======
function inferType(node: Record<string, unknown>): string | string[] | undefined {
>>>>>>> origin/main
  if ("const" in node) {
    const c = node["const"];
    if (c === null) return "null";
    const t = typeof c;
    if (t === "string" || t === "number" || t === "boolean") return t;
    if (Array.isArray(c)) return "array";
    if (t === "object") return "object";
  }
  if ("enum" in node && Array.isArray(node["enum"])) {
    const types = new Set<string | undefined>(
      node["enum"].map((v) => {
        if (v === null) return "null";
        if (Array.isArray(v)) return "array";
        const t = typeof v;
        if (t === "string" || t === "number" || t === "boolean") return t;
        if (t === "object") return "object";
        return undefined;
      }),
    );
    types.delete(undefined);
<<<<<<< HEAD
    if (types.size === 1) {
      const t = Array.from(types)[0];
      if (t !== undefined) return t;
=======
    if (types.size >= 1) {
      // A mixed enum (for example [null, "a", "b"]) has no single member
      // type: emit every member type as an explicit type array, with
      // "null" last, so strict Structured Outputs endpoints that require
      // an explicit `type` accept the schema. inferType previously
      // returned undefined for mixed enums, leaving the submitted schema
      // with an enum and no type at all.
      const ordered = Array.from(types).sort((a, b) =>
        a === "null" ? 1 : b === "null" ? -1 : 0,
      );
      const first = ordered[0];
      if (ordered.length === 1) return first;
      if (first !== undefined) return ordered as string[];
>>>>>>> origin/main
    }
  }
  return undefined;
}

function makeNullable(node: Record<string, unknown>): Record<string, unknown> {
  const type = node["type"];
  if (Array.isArray(type)) {
    if (type.includes("null")) return node;
    return { ...node, type: [...type, "null"] };
  }
  if (type === undefined) {
    return { ...node, type: ["object", "null"] };
  }
  return { ...node, type: [type, "null"] };
}

function makeStrictSchemaCopy(node: unknown, root: Record<string, unknown>): JsonSchemaNode {
  if (node === null || typeof node !== "object") return node as JsonSchemaNode;
  if (Array.isArray(node)) return node.map((item) => makeStrictSchemaCopy(item, root));

  const obj = node as Record<string, unknown>;
  const ref = obj["$ref"];
  if (typeof ref === "string") {
    const resolved = resolveRef(root, ref);
    if (resolved !== undefined) {
      const { $ref: _, ...adjacent } = obj;
      return makeStrictSchemaCopy({ ...resolved, ...adjacent }, root);
    }
  }

  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (UNSUPPORTED_STRICT_KEYWORDS.has(key)) continue;
    copy[key] = makeStrictSchemaCopy(value, root);
  }

  if (copy["type"] === undefined) {
    const inferred = inferType(copy);
    if (inferred !== undefined) copy["type"] = inferred;
  }

  // Strict endpoints reject null as an enum member, but a nullable type
  // plus an enum that still excludes null would be conjunctive and forbid
  // the null case. Preserve null in the enum while also expressing the
  // nullable type so both null and the string alternatives remain valid.
  if (Array.isArray(copy["enum"]) && (copy["enum"] as unknown[]).includes(null)) {
    const type = copy["type"];
    const hadNullType = Array.isArray(type)
      ? (type as unknown[]).includes("null")
      : type === "null";
    if (copy["type"] === undefined) {
<<<<<<< HEAD
      const inferred = inferType(copy);
      if (inferred !== undefined) {
        let nonNullEnum = false;
        for (const v of copy["enum"] as unknown[]) {
          if (v !== null) { nonNullEnum = true; break; }
        }
        copy["type"] = nonNullEnum ? [inferred, "null"] : "null";
=======
      // inferType already includes "null" in the inferred type (as a
      // single "null" or as the last member of a type array) whenever the
      // enum contains null, so the inferred value is used as-is.
      const inferred = inferType(copy);
      if (inferred !== undefined) {
        copy["type"] = inferred;
>>>>>>> origin/main
      }
    } else if (!hadNullType) {
      copy["type"] = Array.isArray(type)
        ? [...(type as unknown[]), "null"]
        : [type, "null"];
    }
  }

  if (copy["type"] === "object" && isSchemaObject(copy["properties"])) {
    const properties = copy["properties"] as Record<string, unknown>;
    const originalRequired = new Set(
      Array.isArray(copy["required"]) ? (copy["required"] as string[]) : [],
    );
    const strictProperties: Record<string, unknown> = {};
    const strictRequired: string[] = [];
    for (const key of Object.keys(properties)) {
      strictRequired.push(key);
      let prop = makeStrictSchemaCopy(properties[key], root) as Record<string, unknown>;
      if (!originalRequired.has(key)) {
        prop = makeNullable(prop);
      }
      strictProperties[key] = prop;
    }
    copy["properties"] = strictProperties;
    copy["required"] = strictRequired;
    copy["additionalProperties"] = false;
  }

  return copy;
}

/**
 * The provider-facing strict schema is a strict-compatible variant of the
 * contract schema: unsupported conditional keywords are dropped and every
 * object property is listed in `required`. Canonically-optional scalar
 * properties are made nullable so absent values are represented as `null`
 * rather than omitted. These provider-side relaxations stay compensated by
 * the full AJV validation and the service's outcome checks on the normalized
 * response.
 */
function providerStrictSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return makeStrictSchemaCopy(schema, schema) as Record<string, unknown>;
}

function resolveEffectiveSchema(
  node: unknown,
  root: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!isSchemaObject(node)) return undefined;
  const ref = node["$ref"];
  if (typeof ref === "string") {
    const resolved = resolveRef(root, ref);
    if (resolved === undefined) return undefined;
    const { $ref: _, ...adjacent } = node;
    return { ...resolved, ...adjacent } as Record<string, unknown>;
  }
  return node;
}

/**
 * Convert the model's strict response back to the canonical optional-property
 * representation: a property that is not required by the canonical schema and
 * whose value is `null` is removed. Required properties (including
 * `abstention_reason`, which may be `null`) are preserved.
 */
function normalizeStrictToCanonical(
  schema: unknown,
  root: Record<string, unknown>,
  value: unknown,
): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const arrSchema = resolveEffectiveSchema(schema, root);
    if (isSchemaObject(arrSchema) && arrSchema["type"] === "array" && arrSchema["items"]) {
      const itemSchema = resolveEffectiveSchema(arrSchema["items"], root);
      return value.map((item) =>
        normalizeStrictToCanonical(itemSchema ?? arrSchema["items"], root, item),
      );
    }
    return value;
  }

  const objSchema = resolveEffectiveSchema(schema, root);
  const result: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  if (
    isSchemaObject(objSchema) &&
    objSchema["type"] === "object" &&
    isSchemaObject(objSchema["properties"])
  ) {
    const properties = objSchema["properties"] as Record<string, unknown>;
    const required = new Set(
      Array.isArray(objSchema["required"]) ? (objSchema["required"] as string[]) : [],
    );
    for (const key of Object.keys(properties)) {
      if (!required.has(key) && result[key] === null) {
        delete result[key];
      } else {
        const propSchema = resolveEffectiveSchema(properties[key], root);
        result[key] = normalizeStrictToCanonical(propSchema ?? properties[key], root, result[key]);
      }
    }
  }
  return result;
}

interface RenderedRequestShape {
  messages: { role: string; content: string }[];
  response_format: { name: string; schema: Record<string, unknown> };
  generation: { temperature: number; max_output_tokens: number };
}

function isRenderedRequest(value: unknown): value is RenderedRequestShape {
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const rf = v["response_format"];
  const gen = v["generation"];
  return (
    Array.isArray(v["messages"]) &&
    rf !== null &&
    typeof rf === "object" &&
    gen !== null &&
    typeof gen === "object"
  );
}

export function createOpenAICompatibleAdapter(
  config: OpenAICompatibleAdapterConfig,
): ExtractionAdapter {
  // Enforce the same transport policy as the env-config path before
  // snapshotting: direct callers must not be able to send evidence and
  // the optional bearer token over cleartext http to a remote host.
  assertSafeModelBaseUrl(config.baseUrl, "baseUrl");
  // Snapshot the configuration at construction. The caller keeps ownership
  // of the object it passed in; if it mutates or reuses that object later,
  // the request must still go to the model the descriptor (and therefore
  // the receipt) names, with the credentials and limits captured here.
  const snapshot = {
    baseUrl: config.baseUrl,
    model: config.model,
    ...(config.apiKey !== undefined ? { apiKey: config.apiKey } : {}),
    timeoutMs: config.timeoutMs ?? 120_000,
    maxResponseBytes: config.maxResponseBytes ?? MAX_MODEL_RESPONSE_BYTES,
    fetchImpl: config.fetchImpl ?? fetch,
  };
  const endpoint = chatCompletionsEndpoint(snapshot.baseUrl);
  return {
    descriptor: {
      adapter_id: "openai-compatible-chat@1",
      model_ref: snapshot.model,
      mock: false,
    },
    async generate(request: unknown): Promise<AdapterResponse> {
      if (!isRenderedRequest(request)) throw new Error("unsupported request");
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, snapshot.timeoutMs);
      let completed = false;
      try {
        const res = await snapshot.fetchImpl(endpoint, {
          method: "POST",
          signal: controller.signal,
          // Never follow redirects: a compromised or misconfigured model
          // server must not be able to send evidence and credentials to a
          // destination the operator never configured. A 3xx is not ok
          // and fails below like any other non-2xx response.
          redirect: "manual",
          headers: {
            "content-type": "application/json",
            ...(snapshot.apiKey ? { authorization: `Bearer ${snapshot.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: snapshot.model,
            messages: request.messages,
            temperature: request.generation.temperature,
            max_tokens: request.generation.max_output_tokens,
            response_format: {
              type: "json_schema",
              json_schema: {
                name: request.response_format.name,
                strict: true,
                schema: providerStrictSchema(request.response_format.schema),
              },
            },
          }),
        });
        if (!res.ok) {
          // Release the connection before failing: an error body may be
          // never-ending, and this adapter will not read it.
          await res.body?.cancel().catch(() => undefined);
          throw new Error(`model server returned HTTP ${res.status}`);
        }
        const text = await readBodyWithLimit(res, snapshot.maxResponseBytes);
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          throw new Error("bad response");
        }
        const parsed = parseChatCompletion(body);
        if (parsed.finishReason === "stop") {
          const canonicalSchema = request.response_format.schema;
<<<<<<< HEAD
          const strictOutput = JSON.parse(parsed.outputText);
          const normalized = normalizeStrictToCanonical(
            canonicalSchema,
            canonicalSchema,
            strictOutput,
          );
          parsed.outputText = JSON.stringify(normalized);
=======
          try {
            const strictOutput = JSON.parse(parsed.outputText);
            const normalized = normalizeStrictToCanonical(
              canonicalSchema,
              canonicalSchema,
              strictOutput,
            );
            parsed.outputText = JSON.stringify(normalized);
          } catch {
            // Malformed model content is not a transport failure: the model
            // was available and completed, it just produced output that is
            // not JSON. Return the original output text untouched so the
            // service's own JSON parsing stage classifies it as
            // INVALID_JSON instead of this adapter exception being reported
            // as MODEL_UNAVAILABLE.
          }
>>>>>>> origin/main
        }
        completed = true;
        return parsed;
      } finally {
        clearTimeout(timer);
        // On every failure path, terminate the request so an erroneous or
        // compromised server cannot retain the connection after the failure
        // has already been reported.
        if (!completed) controller.abort();
      }
    },
  };
}

function parseChatCompletion(body: unknown): AdapterResponse {
  if (body === null || typeof body !== "object") throw new Error("bad response");
  const choices = (body as Record<string, unknown>)["choices"];
  if (!Array.isArray(choices) || choices.length === 0) throw new Error("no choices");
  const choice: unknown = choices[0];
  if (choice === null || typeof choice !== "object") throw new Error("bad choice");
  const c = choice as Record<string, unknown>;
  const message = c["message"];
  if (message === null || typeof message !== "object") throw new Error("no message");
  const m = message as Record<string, unknown>;
  const refusal = m["refusal"];
  const content = m["content"];
  let finishReason: FinishReason;
  if ((typeof refusal === "string" && refusal.length > 0) || c["finish_reason"] === "content_filter") {
    finishReason = "refusal";
  } else if (c["finish_reason"] === "length") {
    finishReason = "length";
  } else if (c["finish_reason"] === "stop") {
    finishReason = "stop";
  } else {
    throw new Error("unsupported finish reason");
  }
  const usage = (body as Record<string, unknown>)["usage"];
  const u = usage !== null && typeof usage === "object" ? (usage as Record<string, unknown>) : {};
  const count = (n: unknown) =>
    typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : undefined;
  const inputTokens = count(u["prompt_tokens"]);
  const outputTokens = count(u["completion_tokens"]);
  return {
    outputText: typeof content === "string" ? content : "",
    finishReason,
    ...(inputTokens !== undefined || outputTokens !== undefined
      ? {
          usage: {
            ...(inputTokens !== undefined ? { inputTokens } : {}),
            ...(outputTokens !== undefined ? { outputTokens } : {}),
          },
        }
      : {}),
  };
}
