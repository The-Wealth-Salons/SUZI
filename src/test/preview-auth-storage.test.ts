import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import type { PreviewAuthStorage } from "@/integrations/supabase/previewAuthStorage";

const MODULE = "@/integrations/supabase/previewAuthStorage";

describe("brokeredPreviewStorage non-broker path", () => {
  let originalLocation: Location;
  let storage: Storage;
  let listeners: Array<(event: MessageEvent<unknown>) => void> = [];

  beforeEach(() => {
    originalLocation = window.location;
    listeners = [];
    vi.stubGlobal("location", new URL("https://example.com/") as unknown as Location);
    storage = {
      data: new Map<string, string>(),
      get length() {
        return this.data.size;
      },
      key(index: number) {
        return Array.from(this.data.keys())[index] ?? null;
      },
      getItem(key: string) {
        return this.data.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        this.data.set(key, value);
      },
      removeItem(key: string) {
        this.data.delete(key);
      },
      clear() {
        this.data.clear();
      },
    } as Storage & { data: Map<string, string> };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("parent", window);
    vi.stubGlobal(
      "addEventListener",
      vi.fn((type: string, handler: (event: MessageEvent<unknown>) => void) => {
        if (type === "message") listeners.push(handler);
      }),
    );
    vi.stubGlobal("removeEventListener", vi.fn());
    vi.stubGlobal("postMessage", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, "location", {
      writable: true,
      value: originalLocation,
    });
  });

  async function loadStorage(): Promise<PreviewAuthStorage | undefined> {
    const mod = await import(MODULE);
    return mod.brokeredPreviewStorage();
  }

  it("returns localStorage directly when read and write probes succeed", async () => {
    const result = await loadStorage();
    expect(result).toBeDefined();
    await result!.setItem("-supabase-auth-token", "session-a");
    expect(storage.getItem("-supabase-auth-token")).toBe("session-a");
    expect(await result!.getItem("-supabase-auth-token")).toBe("session-a");
  });

  it("falls back to in-memory storage when localStorage writes fail with quota", async () => {
    let writes = 0;
    vi.stubGlobal("localStorage", {
      ...storage,
      setItem(key: string, value: string) {
        writes++;
        if (key === "__lovable_storage_probe__") {
          throw new DOMException("QuotaExceededError", "QuotaExceededError");
        }
        storage.setItem(key, value);
      },
      getItem(key: string) {
        return storage.getItem(key);
      },
      removeItem(key: string) {
        storage.removeItem(key);
      },
      get key() {
        return storage.key.bind(storage);
      },
      get length() {
        return storage.length;
      },
    } as unknown as Storage);
    storage.setItem("existing-session", "legacy");

    const result = await loadStorage();
    expect(result).toBeDefined();
    expect(writes).toBeGreaterThan(0);

    // Existing sessions remain readable from the seeded in-memory fallback.
    expect(await result!.getItem("existing-session")).toBe("legacy");

    // New writes do not throw and are readable for the runtime.
    await expect(
      Promise.resolve(result!.setItem("-supabase-auth-token", "mem-session")),
    ).resolves.toBeUndefined();
    expect(await result!.getItem("-supabase-auth-token")).toBe("mem-session");

    // The failing localStorage remains untouched by new writes.
    expect(storage.getItem("-supabase-auth-token")).toBeNull();
  });

  it("returns undefined when localStorage is fully blocked on reads", async () => {
    vi.stubGlobal(
      "localStorage",
      new Proxy({} as Storage, {
        get() {
          throw new DOMException("SecurityError", "SecurityError");
        },
        set() {
          throw new DOMException("SecurityError", "SecurityError");
        },
      }),
    );
    await expect(loadStorage()).resolves.toBeUndefined();
  });

  it("memory fallback survives setItem/removeItem roundtrips", async () => {
    vi.stubGlobal("localStorage", {
      ...storage,
      setItem() {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      },
      getItem(key: string) {
        return storage.getItem(key);
      },
      removeItem(key: string) {
        storage.removeItem(key);
      },
      get key() {
        return storage.key.bind(storage);
      },
      get length() {
        return storage.length;
      },
    } as unknown as Storage);

    const result = await loadStorage();
    await result!.setItem("-supabase-auth-token", "first");
    expect(await result!.getItem("-supabase-auth-token")).toBe("first");
    await result!.removeItem("-supabase-auth-token");
    expect(await result!.getItem("-supabase-auth-token")).toBeNull();
  });

  it("removes a seeded persisted session from localStorage when using the quota fallback", async () => {
    vi.stubGlobal("localStorage", {
      ...storage,
      setItem(key: string, value: string) {
        if (key === "__lovable_storage_probe__") {
          throw new DOMException("QuotaExceededError", "QuotaExceededError");
        }
        storage.setItem(key, value);
      },
      getItem(key: string) {
        return storage.getItem(key);
      },
      removeItem(key: string) {
        storage.removeItem(key);
      },
      get key() {
        return storage.key.bind(storage);
      },
      get length() {
        return storage.length;
      },
    } as unknown as Storage);

    storage.setItem("-supabase-auth-token", "old-session");

    const first = await loadStorage();
    expect(await first!.getItem("-supabase-auth-token")).toBe("old-session");

    await first!.removeItem("-supabase-auth-token");

    // The persistent token is gone and a fresh instance cannot resurrect it.
    expect(storage.getItem("-supabase-auth-token")).toBeNull();
    const second = await loadStorage();
    expect(await second!.getItem("-supabase-auth-token")).toBeNull();
  });

  it("clears a seeded persisted session from localStorage when using the quota fallback", async () => {
    vi.stubGlobal("localStorage", {
      ...storage,
      setItem(key: string, value: string) {
        if (key === "__lovable_storage_probe__") {
          throw new DOMException("QuotaExceededError", "QuotaExceededError");
        }
        storage.setItem(key, value);
      },
      getItem(key: string) {
        return storage.getItem(key);
      },
      removeItem(key: string) {
        storage.removeItem(key);
      },
      get key() {
        return storage.key.bind(storage);
      },
      get length() {
        return storage.length;
      },
    } as unknown as Storage);

    storage.setItem("-supabase-auth-token", "old-session");

    const first = await loadStorage();
    expect(await first!.getItem("-supabase-auth-token")).toBe("old-session");

    (first as Storage).clear();

    // The persistent token is gone and a fresh instance cannot resurrect it.
    expect(storage.getItem("-supabase-auth-token")).toBeNull();
    const second = await loadStorage();
    expect(await second!.getItem("-supabase-auth-token")).toBeNull();
  });
});
