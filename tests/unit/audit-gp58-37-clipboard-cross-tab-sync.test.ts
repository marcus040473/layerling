import { describe, expect, it } from "vitest";
import { createLargeClipboardController } from "@/lib/clipboardStore";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Audit gp58-37: cross-tab BroadcastChannel state in clipboardStore must not leave
 * another tab stuck with a stale pending flag (causing 4 s paste stalls) when IndexedDB
 * is blocked/full, when a small copy clears the large clipboard, or when the copying tab
 * closes before IndexedDB finishes committing.
 */

function makeTestMesh(id: string): WorkplaneShape {
  return canonicalizeShape({
    id, name: `Mesh ${id}`, kind: "mesh", color: "#0098c7",
    x: 0, z: 0, elevation: 0, size: 20, width: 20, depth: 20, height: 20,
    rotation: 0, rotationX: 0, rotationZ: 0,
    importedMesh: {
      positions: [0, 0, 0, 10, 0, 0, 0, 10, 0],
      baseWidth: 20, baseDepth: 20, baseHeight: 20, triangleCount: 1, sourceFormat: "stl",
    },
  });
}

function createSharedBus() {
  const channels = new Set<{ onmessage: ((ev: { data: unknown }) => void) | null }>();
  const createChannel = () => {
    const ch = {
      onmessage: null as ((ev: { data: unknown }) => void) | null,
      postMessage(data: unknown) {
        for (const other of [...channels]) {
          if (other !== ch) other.onmessage?.({ data });
        }
      },
      close() {
        channels.delete(ch);
      },
    };
    channels.add(ch);
    return ch as unknown as BroadcastChannel;
  };
  const map = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => map.clear(),
    key: () => null,
    get length() { return map.size; },
  } as Storage;
  return { createChannel, localStorage };
}

function makeBlockedIdb(): IDBFactory {
  return {
    open() {
      const req: Record<string, unknown> = {
        onerror: null,
        onsuccess: null,
        onupgradeneeded: null,
        error: new DOMException("IndexedDB blocked", "SecurityError"),
      };
      setTimeout(() => {
        if (typeof req.onerror === "function") (req.onerror as () => void)();
      }, 0);
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

describe("Audit gp58-37: clipboardStore cross-tab failure, clear, and dead-tab liveness", () => {
  it("clears remote pending state immediately when IndexedDB is unavailable or blocked so another tab does not stall 4 s", async () => {
    const { createChannel, localStorage } = createSharedBus();
    const blockedIdb = makeBlockedIdb();
    const tab1 = createLargeClipboardController({ indexedDB: blockedIdb, localStorage, createChannel });
    const tab2 = createLargeClipboardController({ indexedDB: blockedIdb, localStorage, createChannel });
    tab2.subscribe(() => {});

    const wrote = await tab1.scheduleWrite([makeTestMesh("m1")], 1000);
    expect(wrote).toBe(false);
    expect(tab2.hasLargeCopy(0)).toBe(false);

    const start = Date.now();
    const read = await tab2.readIfNewer(0);
    const elapsed = Date.now() - start;
    expect(read).toBeNull();
    expect(elapsed).toBeLessThan(1000);

    tab1.dispose();
    tab2.dispose();
  });

  it("resets remote hasLargeCopy(0) to false when another tab clears for a small copy", async () => {
    const { createChannel, localStorage } = createSharedBus();
    const tab1 = createLargeClipboardController({ indexedDB: null, localStorage, createChannel });
    const tab2 = createLargeClipboardController({ indexedDB: null, localStorage, createChannel });
    tab2.subscribe(() => {});

    await tab1.scheduleWrite([makeTestMesh("m1")], 1000);
    await tab1.clearForSmallCopy(2000);
    expect(tab2.hasLargeCopy(0)).toBe(false);

    tab1.dispose();
    tab2.dispose();
  });

  it("does not stall 4 s when a tab posted pending and closed before flushing", async () => {
    const { createChannel, localStorage } = createSharedBus();
    const blockedIdb = makeBlockedIdb();
    const tab1 = createLargeClipboardController({ indexedDB: blockedIdb, localStorage, createChannel });
    const tab2 = createLargeClipboardController({ indexedDB: blockedIdb, localStorage, createChannel });
    tab2.subscribe(() => {});

    // Tab 1 announces pending, then immediately closes/disposes without finishing!
    void tab1.scheduleWrite([makeTestMesh("m-closed")], 3000);
    tab1.dispose();

    const start = Date.now();
    const read = await tab2.readIfNewer(0);
    const elapsed = Date.now() - start;
    expect(read).toBeNull();
    expect(elapsed).toBeLessThan(2000);
    expect(tab2.hasLargeCopy(0)).toBe(false);

    tab2.dispose();
  });
});
