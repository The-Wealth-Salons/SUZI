import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fetchHandler, captureException, consumeLastCapturedError } = vi.hoisted(() => ({
  fetchHandler: vi.fn<(...args: unknown[]) => Promise<Response>>(),
  captureException: vi.fn(),
  consumeLastCapturedError: vi.fn(),
}));

vi.mock("../instrument.server.mjs", () => ({}));
vi.mock("../src/lib/error-capture", () => ({ consumeLastCapturedError }));
vi.mock("@tanstack/react-start/server-entry", () => ({ default: { fetch: fetchHandler } }));
vi.mock("@sentry/tanstackstart-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sentry/tanstackstart-react")>()),
  captureException,
}));

import server from "../src/server";

describe("Sentry-wrapped server entry", () => {
  beforeEach(() => {
    fetchHandler.mockReset();
    captureException.mockReset();
    consumeLastCapturedError.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("accepts a one-argument request and preserves a successful response", async () => {
    const request = new Request("https://example.invalid/");
    fetchHandler.mockResolvedValue(new Response("ready"));
    const response = await server.fetch(request);
    expect(await response.text()).toBe("ready");
    expect(fetchHandler).toHaveBeenCalledWith(request, undefined, undefined);
    expect(captureException).not.toHaveBeenCalled();
  });

  it("preserves options and runtime context through the real SDK wrapper", async () => {
    const request = new Request("https://example.invalid/");
    const options = { context: { requestId: "fixture-request" } };
    const runtimeContext = { waitUntil: vi.fn() };
    fetchHandler.mockResolvedValue(new Response("ready"));
    await Reflect.apply(server.fetch, server, [request, options, runtimeContext]);
    expect(fetchHandler).toHaveBeenCalledWith(request, options, runtimeContext);
  });

  it("reports a caught handler error and retains the friendly 500 response", async () => {
    const error = new Error("fixture handler failure");
    fetchHandler.mockRejectedValue(error);
    const response = await server.fetch(new Request("https://example.invalid/"));
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("This page didn't load");
    expect(captureException).toHaveBeenCalledExactlyOnceWith(error);
  });

  it("reports the original swallowed SSR error before replacing the response", async () => {
    const error = new Error("fixture SSR failure");
    consumeLastCapturedError.mockReturnValue(error);
    fetchHandler.mockResolvedValue(
      Response.json({ unhandled: true, message: "HTTPError" }, { status: 500 }),
    );
    const response = await server.fetch(new Request("https://example.invalid/"));
    expect(response.status).toBe(500);
    expect(await response.text()).toContain("This page didn't load");
    expect(captureException).toHaveBeenCalledExactlyOnceWith(error);
  });

  it("reports a synthesized error when the swallowed error has no captured original", async () => {
    fetchHandler.mockResolvedValue(
      Response.json({ unhandled: true, message: "HTTPError" }, { status: 500 }),
    );
    await server.fetch(new Request("https://example.invalid/"));
    expect(captureException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: expect.stringContaining("h3 swallowed SSR error") }),
    );
  });

  it("leaves ordinary JSON errors intact", async () => {
    fetchHandler.mockResolvedValue(Response.json({ error: "unavailable" }, { status: 503 }));
    const response = await server.fetch(new Request("https://example.invalid/"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
    expect(captureException).not.toHaveBeenCalled();
  });
});
