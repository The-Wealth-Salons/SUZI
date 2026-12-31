import { afterEach, describe, expect, it, vi } from "vitest";

const { init, hydrateRoot } = vi.hoisted(() => ({ init: vi.fn(), hydrateRoot: vi.fn() }));
vi.mock("@sentry/tanstackstart-react", () => ({ init }));
vi.mock("react-dom/client", () => ({ hydrateRoot }));
vi.mock("@tanstack/react-start/client", () => ({ StartClient: () => null }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.resetModules();
});

describe("browser Sentry entry", () => {
  it("initializes configured monitoring before hydration", async () => {
    vi.stubEnv("VITE_SENTRY_DSN", "https://fixture@example.invalid/1");
    vi.stubEnv("VITE_SENTRY_ENVIRONMENT", "test");
    await import("../client");
    expect(init).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        dsn: "https://fixture@example.invalid/1",
        environment: "test",
        sendDefaultPii: false,
        dataCollection: { userInfo: false, httpBodies: [] },
      }),
    );
    expect(hydrateRoot).toHaveBeenCalledOnce();
    expect(init.mock.invocationCallOrder[0]).toBeLessThan(hydrateRoot.mock.invocationCallOrder[0]!);
  });

  it("hydrates without initializing monitoring when the DSN is absent", async () => {
    vi.stubEnv("VITE_SENTRY_DSN", "");
    await import("../client");
    expect(init).not.toHaveBeenCalled();
    expect(hydrateRoot).toHaveBeenCalledOnce();
  });
});
