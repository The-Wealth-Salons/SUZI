// @vitest-environment-options { "url": "https://123e4567-e89b-12d3-a456-426614174000.lovable.app/" }
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  brokeredPreviewStorage,
  PREVIEW_SIGN_OUT_ERROR_EVENT,
} from "@/integrations/supabase/previewAuthStorage";
import type { PreviewAuthStorage } from "@/integrations/supabase/previewAuthStorage";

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
  failGet = false;
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    if (this.failGet) {
      const err = new Error("storage is blocked");
      err.name = "SecurityError";
      throw err;
    }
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
  received: BrokerMsg[] = [];
  parent = {
    postMessage: (msg: BrokerMsg) => {
      this.received.push(msg);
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

  it("seeds broker GETs with the retained session, so an editor that forgot the key cannot resurrect the superseded one", async () => {
    storage.setItem(KEY, SESSION_A); // local storage holds session A
    const adapter = makeAdapter();

    storage.failSet = true; // quota: local writes now throw
    await adapter.setItem(KEY, SESSION_B); // the editor stores B and acks; local still holds A
    expect(editor.store.get(KEY)).toBe(SESSION_B);

    editor.store.clear(); // the editor forgets the key (the never-cached-session case)
    editor.received.length = 0;
    await expect(adapter.getItem(KEY)).resolves.toBe(SESSION_B); // never A
    const get = editor.received.find((m) => m.type === "lovable-preview-auth:get");
    expect(get?.value).toBe(SESSION_B); // the seed was the retained session, not raw local A
  });

  it("seeds broker GETs with the retained removal, so an editor that forgot the key cannot resurrect a revoked session", async () => {
    storage.setItem(KEY, SESSION_A);
    editor.store.set(KEY, SESSION_A);
    const adapter = makeAdapter();

    storage.failRemove = true; // the local delete throws; the editor still revokes its copy
    await adapter.removeItem(KEY);
    expect(editor.store.has(KEY)).toBe(false);
    expect(storage.getItem(KEY)).toBe(SESSION_A); // local copy survived the failed delete

    editor.received.length = 0;
    await expect(adapter.getItem(KEY)).resolves.toBeNull(); // the revoked session stays revoked
    const get = editor.received.find((m) => m.type === "lovable-preview-auth:get");
    expect(get?.value).toBeUndefined(); // no seed: the retained state is a removal
  });

  it("sends the latest effective session with REMOVE, not the stale local copy", async () => {
    storage.setItem(KEY, SESSION_A);
    const adapter = makeAdapter();

    storage.failSet = true; // quota: the write of B lands only in the editor + retained state
    await adapter.setItem(KEY, SESSION_B);
    await adapter.removeItem(KEY);
    const remove = editor.received.find((m) => m.type === "lovable-preview-auth:remove");
    expect(remove?.value).toBe(SESSION_B); // the session actually revoked is B, not stale local A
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

  it("returns the retained session when local storage becomes unreadable after a successful write", async () => {
    vi.useFakeTimers();
    storage.setItem(KEY, SESSION_A); // local storage holds session A
    const adapter = makeAdapter();

    await adapter.setItem(KEY, SESSION_B); // write + ack succeed; B is retained and local
    expect(storage.getItem(KEY)).toBe(SESSION_B);

    storage.failGet = true; // storage becomes blocked: reads now throw SecurityError
    editor.silent = true; // the editor goes silent too
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe(SESSION_B); // an unreadable read is not a local change
  });

  it("seeds broker GETs with the retained session when local storage is unreadable", async () => {
    storage.setItem(KEY, SESSION_A);
    const adapter = makeAdapter();

    await adapter.setItem(KEY, SESSION_B);
    storage.failGet = true; // storage becomes blocked after the successful write
    editor.store.clear(); // the editor forgets the key and will answer with the seed
    editor.received.length = 0;
    await expect(adapter.getItem(KEY)).resolves.toBe(SESSION_B);
    const get = editor.received.find((m) => m.type === "lovable-preview-auth:get");
    expect(get?.value).toBe(SESSION_B); // the seed was the retained session, not null
  });

  it("an ack arriving while local storage is unreadable does not discard the retained session", async () => {
    vi.useFakeTimers();
    const adapter = makeAdapter();

    editor.holdReplies = true;
    const writeB = adapter.setItem(KEY, SESSION_B); // local write lands; the ack is held
    storage.failGet = true; // storage becomes blocked before the ack arrives
    const heldB = editor.held.find((m) => m.type === "lovable-preview-auth:set" && m.value === SESSION_B);
    if (!heldB) throw new Error("expected the set request to be held");
    editor.answer(heldB); // the ack arrives while local reads throw
    await writeB;

    editor.silent = true;
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe(SESSION_B); // the retained session survived the ack
  });

  it("preserves the writtenLocal baseline when a blocked-read GET follows a quota-failed SET", async () => {
    // Regression: after a SET whose local write failed (quota), the
    // retained entry's writtenLocal captured the superseded local value
    // (SESSION_A).  A subsequent GET where local reads throw
    // (blocked storage) must not overwrite that baseline with
    // undefined — otherwise when reads recover, the fallback loses
    // the ability to detect that local storage hasn't changed, and a
    // silent editor can return the superseded session.
    vi.useFakeTimers();
    storage.setItem(KEY, SESSION_A); // local storage holds session A
    const adapter = makeAdapter();

    storage.failSet = true; // quota: local writes throw; reads still work
    await adapter.setItem(KEY, SESSION_B); // editor stores B; local write fails
    expect(editor.store.get(KEY)).toBe(SESSION_B);
    expect(storage.getItem(KEY)).toBe(SESSION_A); // local still holds the superseded session

    // The blocked-read GET must reach the successful-reply path so that
    // the readLocal() === undefined guard updates writtenLocal with the
    // prior baseline rather than overwriting it with undefined.  Keep
    // the editor responsive so the GET resolves with SESSION_B through
    // the successful-reply branch.
    storage.failGet = true; // now reads throw too: storage is fully blocked
    await expect(adapter.getItem(KEY)).resolves.toBe(SESSION_B);

    // With the baseline preserved, silence the editor and  verify the
    // fallback still returns the retained session.
    editor.silent = true;
    const silentPending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(silentPending).resolves.toBe(SESSION_B); // never the superseded A

    // Now recover reads — the baseline must still be intact so the
    // fallback can tell local hasn't changed independently.
    storage.failGet = false;
    const afterRecovery = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(afterRecovery).resolves.toBe(SESSION_B); // still the retained session
  });

  it("discards the retained state once local storage is observed to have moved independently", async () => {
    vi.useFakeTimers();
    storage.setItem(KEY, SESSION_A); // local storage holds session A
    const adapter = makeAdapter();

    storage.failSet = true; // quota: the write of B lands only in the editor + retained state
    await adapter.setItem(KEY, SESSION_B);
    storage.failSet = false;

    storage.setItem(KEY, SESSION_C); // another tab signs in with a different session
    editor.silent = true;
    const first = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(first).resolves.toBe(SESSION_C); // local governs, and the retained B is discarded

    storage.setItem(KEY, SESSION_A); // another tab later writes the superseded value again
    const second = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(second).resolves.toBe(SESSION_A); // not resurrected B: the baseline no longer aliases
  });

  it("does not resurrect an editor-restored session another tab removed from local storage", async () => {
    vi.useFakeTimers();
    editor.store.set(KEY, SESSION_B); // the editor holds session B; local storage is empty
    const adapter = makeAdapter();

    await expect(adapter.getItem(KEY)).resolves.toBe(SESSION_B); // restored + seeded locally
    expect(storage.getItem(KEY)).toBe(SESSION_B);

    storage.removeItem(KEY); // another tab logs out: the restored session is removed locally
    editor.silent = true;
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBeNull(); // the removal governs, not the retained restore
  });

  it("a delayed tombstone reply does not remove the local baseline of a newer retained write", async () => {
    vi.useFakeTimers();
    storage.setItem(KEY, SESSION_A); // local storage holds session A
    editor.store.set(KEY, ""); // the editor has revoked its copy (tombstone)
    const adapter = makeAdapter();

    editor.holdReplies = true;
    const get = adapter.getItem(KEY); // starts from A; its tombstone reply is held
    storage.failSet = true; // quota: the write of B lands only in the editor + retained state
    const writeB = adapter.setItem(KEY, SESSION_B);
    storage.failSet = false; // B's local write already threw (synchronously); later writes work
    const heldGet = editor.held.find((m) => m.type === "lovable-preview-auth:get");
    const heldSet = editor.held.find((m) => m.type === "lovable-preview-auth:set");
    if (!heldGet || !heldSet) throw new Error("expected both requests to be held");

    editor.answer(heldGet); // the delayed tombstone reply arrives after B was retained
    await expect(get).resolves.toBe(SESSION_B);
    expect(storage.getItem(KEY)).toBe(SESSION_A); // the removal did not run over the newer write

    editor.answer(heldSet); // B's acknowledgement lands cleanly on the intact baseline
    await writeB;
    expect(storage.getItem(KEY)).toBe(SESSION_B);

    editor.silent = true;
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe(SESSION_B);
  });

  it("a delayed GET reply does not seed its older editor value over a newer retained write", async () => {
    vi.useFakeTimers();
    editor.store.set(KEY, SESSION_A); // the editor holds the older session A; local storage is empty
    const adapter = makeAdapter();

    editor.holdReplies = true;
    const get = adapter.getItem(KEY); // its reply (A) is held
    storage.failSet = true; // quota: the write of B lands only in the editor + retained state
    const writeB = adapter.setItem(KEY, SESSION_B);
    storage.failSet = false; // B's local write already threw (synchronously); later writes work
    const heldGet = editor.held.find((m) => m.type === "lovable-preview-auth:get");
    const heldSet = editor.held.find((m) => m.type === "lovable-preview-auth:set");
    if (!heldGet || !heldSet) throw new Error("expected both requests to be held");

    editor.answer(heldGet); // the delayed reply carries the older session A
    await expect(get).resolves.toBe(SESSION_B); // the newer retained write wins
    expect(storage.getItem(KEY)).toBeNull(); // but A was not seeded over the retained B

    editor.answer(heldSet); // B's acknowledgement applies on the untouched baseline
    await writeB;
    expect(storage.getItem(KEY)).toBe(SESSION_B);

    editor.silent = true;
    const pending = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe(SESSION_B);
  });

  it.each([false, true])("preserves the later logout with reverse replies=%s", async (reverse) => {
    storage.setItem(KEY, SESSION_A);
    editor.holdReplies = true;
    const adapter = makeAdapter();
    const first = adapter.getItem(KEY);
    const second = adapter.getItem(KEY);
    const older = editor.held[0]!;
    const newer = editor.held.find((m) => m.requestId !== older.requestId)!;
    if (!reverse) {
      editor.store.set(KEY, SESSION_A);
      editor.answer(older);
      await expect(first).resolves.toBe(SESSION_A);
    }
    editor.store.set(KEY, "");
    editor.answer(newer);
    await expect(second).resolves.toBeNull();
    if (reverse) {
      editor.store.set(KEY, SESSION_A);
      editor.answer(older);
      await expect(first).resolves.toBeNull();
    }
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("accepts a broker reply when storage becomes readable and empty", async () => {
    storage.failGet = true;
    editor.holdReplies = true;
    editor.store.set(KEY, SESSION_B);
    const adapter = makeAdapter();
    const pending = adapter.getItem(KEY);
    storage.failGet = false;
    editor.answer(editor.held[0]!);
    await expect(pending).resolves.toBe(SESSION_B);
    expect(storage.getItem(KEY)).toBe(SESSION_B);
  });

  it("accepts a broker tombstone when storage becomes readable and unchanged", async () => {
    // Regression: a GET whose starting read is blocked must use the retained
    // known baseline once reads recover, so a logout tombstone is not discarded
    // by mistaking the unchanged persisted session for an independent write.
    const adapter = makeAdapter();

    await adapter.setItem(KEY, SESSION_B); // establish retained B + writtenLocal baseline
    expect(storage.getItem(KEY)).toBe(SESSION_B);

    editor.holdReplies = true;
    storage.failGet = true; // reads blocked when GET starts
    const pending = adapter.getItem(KEY);
    storage.failGet = false; // reads recover before the reply; storage still holds B

    const held = editor.held.find((m) => m.type === "lovable-preview-auth:get");
    if (!held) throw new Error("expected the get request to be held");
    editor.store.set(KEY, ""); // editor replies with a logout tombstone
    editor.answer(held);

    await expect(pending).resolves.toBeNull();
    expect(storage.getItem(KEY)).toBeNull(); // persisted token removed
  });

  it.each([false, true])("retains a blocked write when access returns before ack=%s", async (early) => {
    vi.useFakeTimers();
    storage.failGet = storage.failSet = true;
    editor.holdReplies = true;
    const adapter = makeAdapter();
    const pending = adapter.setItem(KEY, SESSION_B);
    if (early) storage.failGet = storage.failSet = false;
    editor.answer(editor.held[0]!);
    await pending;
    storage.failGet = storage.failSet = false;
    editor.silent = true;
    const restored = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(restored).resolves.toBe(SESSION_B);
    storage.setItem(KEY, SESSION_C);
    const changed = adapter.getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(changed).resolves.toBe(SESSION_C);
  });

  it("a SET ack does not invalidate a later GET whose tombstone reply arrives after the ack", async () => {
    // Regression: the SET ack's retain advanced `applied` beyond the GET's
    // readOrder, so the GET's tombstone guard discarded the logout and left
    // the stale session in local storage.
    storage.setItem(KEY, SESSION_A); // local storage starts with session A
    editor.holdReplies = true;
    const adapter = makeAdapter();

    // setItem('auth', B): hold its broker reply
    const setPromise = adapter.setItem(KEY, SESSION_B);
    // getItem('auth'): hold its broker reply too
    const getPromise = adapter.getItem(KEY);

    const heldSet = editor.held.find((m) => m.type === "lovable-preview-auth:set" && m.value === SESSION_B);
    const heldGet = editor.held.find((m) => m.type === "lovable-preview-auth:get");
    if (!heldSet || !heldGet) throw new Error("expected both requests to be held");

    // The SET ack arrives first (editor confirms B).
    editor.store.set(KEY, SESSION_B);
    editor.answer(heldSet);
    await setPromise;

    // Then the GET reply arrives with a logout tombstone (editor revoked the session).
    editor.store.set(KEY, "");
    editor.answer(heldGet);
    const result = await getPromise;

    // The GET must return null (the tombstone) and local storage must be cleared.
    expect(result).toBeNull();
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("overwrites a different local session when adopting the editor session", async () => {
    storage.setItem(KEY, SESSION_A);
    editor.store.set(KEY, SESSION_B);
    const adapter = makeAdapter();
    await expect(adapter.getItem(KEY)).resolves.toBe(SESSION_B);
    expect(storage.getItem(KEY)).toBe(SESSION_B);
    // A reloaded page must also see the adopted session.
    editor.silent = true;
    vi.useFakeTimers();
    const reloaded = makeAdapter().getItem(KEY);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(reloaded).resolves.toBe(SESSION_B);
  });

  it.each([false, true])(
    "never falls back to a session superseded by the editor, removal blocked=%s",
    async (blocked) => {
      vi.useFakeTimers();
      storage.setItem(KEY, SESSION_A);
      editor.store.set(KEY, SESSION_B);
      storage.failSet = true;
      storage.failRemove = blocked;
      const adapter = makeAdapter();
      await expect(adapter.getItem(KEY)).resolves.toBe(SESSION_B);
      expect(storage.getItem(KEY)).toBe(blocked ? SESSION_A : null);
      editor.silent = true;
      editor.received.length = 0;
      const pending = adapter.getItem(KEY);
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(pending).resolves.toBe(SESSION_B);
      expect(editor.received[0]?.value).toBe(SESSION_B);
    },
  );

  it.each([
    { localFails: true, editor: "reject", notify: true },
    { localFails: true, editor: "silent", notify: true },
    { localFails: true, editor: "ok", notify: false },
    { localFails: false, editor: "reject", notify: false },
    { localFails: false, editor: "ok", notify: false },
  ])(
    "reports sign out failure only when both removals fail: %o",
    async ({ localFails, editor: mode, notify }) => {
      vi.useFakeTimers();
      storage.setItem(KEY, SESSION_A);
      editor.store.set(KEY, SESSION_A);
      storage.failRemove = localFails;
      editor.holdReplies = true;
      const listener = vi.fn();
      window.addEventListener(PREVIEW_SIGN_OUT_ERROR_EVENT, listener);
      try {
        const adapter = makeAdapter();
        const pending = adapter.removeItem(KEY);
        const msg = editor.held[0]!;
        if (mode !== "silent") {
          const ev = new Event("message");
          Object.defineProperties(ev, {
            data: {
              value: {
                type: "lovable-preview-auth:result",
                requestId: msg.requestId,
                ok: mode === "ok",
                value: null,
              },
            },
            origin: { value: EDITOR_ORIGIN },
            source: { value: editor.parent },
          });
          window.dispatchEvent(ev);
        }
        await vi.advanceTimersByTimeAsync(3000);
        await expect(pending).resolves.toBeUndefined();
        expect(listener).toHaveBeenCalledTimes(notify ? 1 : 0);
        editor.silent = true;
        const read = adapter.getItem(KEY);
        await vi.advanceTimersByTimeAsync(10_000);
        await expect(read).resolves.toBeNull();
      } finally {
        window.removeEventListener(PREVIEW_SIGN_OUT_ERROR_EVENT, listener);
      }
    },
  );
});

// ---------------------------------------------------------------------------
// Non-broker path tests (safeLocalStorage with memory fallback)
// ---------------------------------------------------------------------------

describe("brokeredPreviewStorage non-broker path", () => {
  let originalLocation: Location;
  let storage: Storage & { data: Map<string, string> };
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
    const mod = await import("@/integrations/supabase/previewAuthStorage");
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
