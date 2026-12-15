// @vitest-environment-options { "url": "https://123e4567-e89b-12d3-a456-426614174000.lovable.app/" }
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brokeredPreviewStorage } from "@/integrations/supabase/previewAuthStorage";

// Regression coverage for the preview auth storage adapter's principal-revert
// defect: a local write that fails (quota) after the editor accepted the new
// session must not let a later silent-editor read resurrect the superseded
// session. The adapter now retains the latest per-key state in memory and uses
// it for the broker-failure fallback and the setItem acknowledgement guard.

const KEY = "sb-preview-auth-token";
const SESSION_A = '{"access_token":"session-a"}';
const SESSION_B = '{"access_token":"session-b"}';
const SESSION_C = '{"access_token":"session-c"}';
const EDITOR_ORIGIN = "https://lovable.dev";

class FakeStorage implements Storage {
  private map = new Map<string, string>();
  failSet = false;
  failRemove = false;
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string) {
    if (this.failSet) {
      const err = new Error("storage is full");
      err.name = "QuotaExceededError";
      throw err;
    }
    this.map.set(key, String(value));
  }
  removeItem(key: string) {
    if (this.failRemove) throw new Error("storage is blocked");
    this.map.delete(key);
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
}

interface BrokerMsg {
  type: string;
  requestId: string;
  projectId: string;
  key: string;
  value?: string;
}

/** Stands in for the Lovable editor on the other side of the postMessage broker. */
class FakeEditor {
  store = new Map<string, string>();
  silent = false;
  holdReplies = false;
  held: BrokerMsg[] = [];
  parent = {
    postMessage: (msg: BrokerMsg) => {
      if (this.silent) return;
      if (this.holdReplies) {
        this.held.push(msg);
        return;
      }
      this.answer(msg);
    },
  };
  answer(msg: BrokerMsg) {
    let value: string | null = null;
    if (msg.type === "lovable-preview-auth:set") {
      this.store.set(msg.key, msg.value ?? "");
      value = msg.value ?? "";
    } else if (msg.type === "lovable-preview-auth:get") {
      value = this.store.has(msg.key) ? (this.store.get(msg.key) as string) : (msg.value ?? null);
    } else if (msg.type === "lovable-preview-auth:remove") {
      this.store.delete(msg.key);
    }
    const ev = new Event("message");
    Object.defineProperties(ev, {
      data: { value: { type: "lovable-preview-auth:result", requestId: msg.requestId, ok: true, value } },
      origin: { value: EDITOR_ORIGIN },
      source: { value: this.parent },
    });
    window.dispatchEvent(ev);
  }
}

describe("brokeredPreviewStorage", () => {
  let storage: FakeStorage;
  let editor: FakeEditor;

  beforeEach(() => {
    storage = new FakeStorage();
    editor = new FakeEditor();
    vi.stubGlobal("localStorage", storage);
    Object.defineProperty(window, "parent", { value: editor.parent, configurable: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.defineProperty(window, "parent", { value: window, configurable: true });
  });

  const makeAdapter = () => {
    const adapter = brokeredPreviewStorage();
    if (!adapter || adapter === (storage as unknown)) throw new Error("expected the brokered adapter");
    return adapter;
  };

  it("returns the newest session after a quota-failing write when the editor goes silent", async () => {
    vi.useFakeTimers();
    storage.setItem(KEY, SESSION_A); // local storage holds session A
    const adapter = makeAdapter();

    storage.failSet = true; // quota: local writes now throw
    await adapter.setItem(KEY, SESSION_B); // local write fails; the editor stores B and acks
    expect(editor.store.get(KEY)).toBe(SESSION_B);
    expect(storage.getItem(KEY)).toBe(SESSION_A); // local still holds the superseded session

    editor.silent = true; // the editor stops answering: reads hit the broker timeout
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe(SESSION_B); // never A
  });

  it("does not resurrect a removed session when the local delete fails and the editor goes silent", async () => {
    vi.useFakeTimers();
    storage.setItem(KEY, SESSION_A);
    editor.store.set(KEY, SESSION_A);
    const adapter = makeAdapter();

    storage.failRemove = true; // the local delete throws; the editor still revokes
    await adapter.removeItem(KEY);
    expect(storage.getItem(KEY)).toBe(SESSION_A); // local copy survived the failed delete

    editor.silent = true;
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBeNull();
  });

  it("falls back to local storage for keys the adapter never wrote", async () => {
    vi.useFakeTimers();
    storage.setItem(KEY, SESSION_A);
    editor.silent = true;
    const adapter = makeAdapter();

    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe(SESSION_A);
  });

  it("a delayed ack does not overwrite another tab's newer session in local storage", async () => {
    vi.useFakeTimers();
    const adapter = makeAdapter();

    editor.holdReplies = true;
    const writeB = adapter.setItem(KEY, SESSION_B); // this tab's write lands locally; its ack is held
    expect(storage.getItem(KEY)).toBe(SESSION_B);
    storage.setItem(KEY, SESSION_C); // another tab signs in: local storage advances independently
    const heldB = editor.held.find((m) => m.type === "lovable-preview-auth:set" && m.value === SESSION_B);
    if (!heldB) throw new Error("expected the set request to be held");
    editor.answer(heldB); // the delayed B acknowledgement arrives
    await writeB;
    expect(storage.getItem(KEY)).toBe(SESSION_C); // not overwritten back to B

    editor.silent = true;
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe(SESSION_C);
  });

  it("a delayed ack does not recreate a session another tab removed on logout", async () => {
    vi.useFakeTimers();
    const adapter = makeAdapter();

    editor.holdReplies = true;
    const writeB = adapter.setItem(KEY, SESSION_B);
    expect(storage.getItem(KEY)).toBe(SESSION_B);
    storage.removeItem(KEY); // another tab logs out: the session is removed locally
    const heldB = editor.held.find((m) => m.type === "lovable-preview-auth:set" && m.value === SESSION_B);
    if (!heldB) throw new Error("expected the set request to be held");
    editor.answer(heldB); // the delayed B acknowledgement arrives
    await writeB;
    expect(storage.getItem(KEY)).toBeNull(); // the logged-out session is not recreated

    editor.silent = true;
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBeNull();
  });

  it("a late ack for a superseded write does not roll back the newer session", async () => {
    vi.useFakeTimers();
    const adapter = makeAdapter();

    editor.holdReplies = true;
    const writeB = adapter.setItem(KEY, SESSION_B);
    const writeC = adapter.setItem(KEY, SESSION_C); // supersedes B while its ack is held
    const heldB = editor.held.find((m) => m.type === "lovable-preview-auth:set" && m.value === SESSION_B);
    const heldC = editor.held.find((m) => m.type === "lovable-preview-auth:set" && m.value === SESSION_C);
    if (!heldB || !heldC) throw new Error("expected both set requests to be held");

    editor.answer(heldB); // B's acknowledgement arrives late
    await writeB;
    expect(storage.getItem(KEY)).toBe(SESSION_C); // not rolled back to B

    editor.answer(heldC);
    await writeC;
    expect(storage.getItem(KEY)).toBe(SESSION_C);

    editor.silent = true;
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe(SESSION_C);
  });
});
