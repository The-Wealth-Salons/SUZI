import { afterEach, expect, it, vi } from "vitest";

const init = vi.hoisted(() => vi.fn());
vi.mock("@sentry/tanstackstart-react", () => ({ init }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  init.mockClear();
});

it.each([
  [" preview ", "development", "preview"],
  ["", "development", "development"],
  ["   ", "test", "test"],
  [undefined, "", "production"],
])("uses a nonempty environment for %j with NODE_ENV %j", async (environment, node, expected) => {
  vi.stubEnv("VITE_SENTRY_DSN", "https://example.invalid");
  vi.stubEnv("SENTRY_ENVIRONMENT", environment);
  vi.stubEnv("NODE_ENV", node);
  // The server preload is a standalone JavaScript entry point.
  // @ts-expect-error -- no declaration is generated for this side-effect-only module.
  await import("../../instrument.server.mjs");
  expect(init).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ environment: expected, sendDefaultPii: false }),
  );
});
