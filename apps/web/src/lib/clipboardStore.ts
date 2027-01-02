import type { WorkplaneShape } from "@/types/layerling";
import type { ClipboardPayload } from "@/lib/clipboardPayload";
import { objectResourceSignature, resourceSignatureCache, type ResourceSignature } from "@/lib/resourceSignature";

/*
 * Out-of-band binary clipboard storage for large copies (e.g. 300k-1M triangle imports).
 *
 * Inside the same tab (same design or another design), `pageClipboard` shares the immutable
 * `importedMesh` references directly with zero serialisation. For a second tab or a reload
 * of the same browser, large copies cannot fit in `localStorage` (5 MB limit) and turning
 * millions of coordinates into JSON freezes the UI for seconds or overflows V8's string limit.
 *
 * Instead, large copies write a tiny timestamp marker to `localStorage` + `BroadcastChannel`
 * synchronously (< 0.1 ms) and persist compact shapes + deduplicated binary Float32/Float64
 * mesh buffers to IndexedDB asynchronously in short non-blocking slices. Other tabs and
 * reloaded editors read only the tiny marker on startup (to enable the Paste button) and
 * hydrate the binary meshes lazily only when the user actually pastes.
 */

export const CLIPBOARD_DB_NAME = "layerling.clipboard";
export const CLIPBOARD_DB_VERSION = 1;
export const CLIPBOARD_PAYLOAD_STORE = "payload";
export const CLIPBOARD_RESOURCES_STORE = "resources";
export const CLIPBOARD_META_STORAGE_KEY = "layerling.clipboard.meta";
export const CLIPBOARD_CHANNEL_NAME = "layerling-clipboard";

const PAYLOAD_KEY = "latest";
/** ~50,000 triangles per slice (~8 ms), keeping background packing invisible to 60 fps UI. */
const PACK_CHUNK_FLOATS = 450_000;
const DB_OPEN_TIMEOUT_MS = 10_000;
const CROSS_TAB_FLUSH_WAIT_MS = 4_000;
/** How long a copying tab has to answer `flush` before it counts as closed: one busy with the copy answers late. */
const CROSS_TAB_FLUSH_ACK_MS = 1_000;

export type ImportedMeshResource = NonNullable<WorkplaneShape["importedMesh"]>;

export type StoredClipboardMeta = {
  copiedAt: number;
  large: true;
};

type StoredClipboardRecord = {
  id: typeof PAYLOAD_KEY;
  copiedAt: number;
  shapes: WorkplaneShape[];
  fonts?: unknown[];
};

type StoredClipboardMeshResource = {
  id: string;
  positions: Float32Array | Float64Array;
  normals?: Float32Array | Float64Array;
  baseWidth: number;
  baseDepth: number;
  baseHeight: number;
  triangleCount: number;
  partTriangleCounts?: number[];
  sourceFormat: ImportedMeshResource["sourceFormat"];
  assetId?: string;
  brepStep?: string;
  signature?: ResourceSignature;
};

type ClipboardChannelMessage =
  | { type: "pending"; copiedAt: number }
  | { type: "ready"; copiedAt: number }
  | { type: "cleared"; copiedAt: number }
  | { type: "failed"; copiedAt: number }
  | { type: "flush"; copiedAt: number }
  | { type: "flushing"; copiedAt: number };

export type ClipboardStoreEnv = {
  indexedDB?: IDBFactory | null;
  localStorage?: Storage | null;
  createChannel?: (name: string) => BroadcastChannel | null;
  yieldSlice?: () => Promise<void>;
};

function defaultEnv(): ClipboardStoreEnv {
  return {
    indexedDB: typeof window !== "undefined" ? (window.indexedDB ?? null) : (typeof indexedDB !== "undefined" ? indexedDB : null),
    localStorage: typeof window !== "undefined" ? window.localStorage : null,
    createChannel: (name) => {
      if (typeof BroadcastChannel === "undefined") return null;
      try {
        return new BroadcastChannel(name);
      } catch {
        return null;
      }
    },
    yieldSlice: () => new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 0) as unknown as { unref?: () => void };
      timer.unref?.();
    }),
  };
}

/**
 * Packs a numeric array into a `Float32Array` when every value survives round-tripping through
 * 32-bit float bit-for-bit (the common case for STL/OBJ/3MF imports, halving size), or falls
 * back to an exact `Float64Array` otherwise. Yields between chunks when `shouldYield` is true.
 */
export async function packMeshFloatArray(
  values: readonly number[],
  shouldYield: () => boolean,
  isCancelled: () => boolean,
  yieldSlice: () => Promise<void>,
): Promise<Float32Array | Float64Array | null> {
  const n = values.length;
  const f32 = new Float32Array(n);
  let f64: Float64Array | null = null;
  for (let start = 0; start < n; start += PACK_CHUNK_FLOATS) {
    if (isCancelled()) return null;
    const end = Math.min(n, start + PACK_CHUNK_FLOATS);
    if (!f64) {
      for (let i = start; i < end; i += 1) {
        const v = values[i];
        f32[i] = v;
        if (!Object.is(f32[i], v)) {
          f64 = new Float64Array(n);
          for (let j = 0; j < i; j += 1) f64[j] = f32[j];
          for (let j = i; j < end; j += 1) f64[j] = values[j];
          break;
        }
      }
    } else {
      for (let i = start; i < end; i += 1) {
        f64[i] = values[i];
      }
    }
    if (end < n && shouldYield()) {
      await yieldSlice();
    }
  }
  if (isCancelled()) return null;
  return f64 ?? f32;
}

/** Unpacks a stored `Float32Array` or `Float64Array` back into a plain `number[]` bit-for-bit. */
export function unpackMeshFloatArray(packed: ArrayLike<number>): number[] {
  const n = packed.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i += 1) out[i] = packed[i];
  return out;
}

function collectCompactClipboardShapes(
  shapes: readonly WorkplaneShape[],
): { compact: WorkplaneShape[]; resources: Map<string, { mesh: ImportedMeshResource; signature: ResourceSignature }> } {
  const resources = new Map<string, { mesh: ImportedMeshResource; signature: ResourceSignature }>();
  const compactMesh = (mesh: ImportedMeshResource): ImportedMeshResource => {
    const signature = objectResourceSignature(mesh);
    const id = signature.fingerprint;
    if (!resources.has(id)) resources.set(id, { mesh, signature });
    return {
      positions: [],
      baseWidth: mesh.baseWidth,
      baseDepth: mesh.baseDepth,
      baseHeight: mesh.baseHeight,
      triangleCount: mesh.triangleCount,
      ...(mesh.partTriangleCounts ? { partTriangleCounts: mesh.partTriangleCounts } : {}),
      sourceFormat: mesh.sourceFormat,
      ...(mesh.assetId !== undefined ? { assetId: mesh.assetId } : {}),
      storageResourceId: id,
    };
  };
  const compactShape = (shape: WorkplaneShape): WorkplaneShape => {
    let next = shape;
    if (shape.importedMesh) {
      next = { ...next, importedMesh: compactMesh(shape.importedMesh) };
    }
    if (shape.groupedShapes) {
      const groupedShapes = shape.groupedShapes.map(compactShape);
      next = next === shape ? { ...shape, groupedShapes } : { ...next, groupedShapes };
    }
    if (shape.edgeTreatmentHistory) {
      const edgeTreatmentHistory = shape.edgeTreatmentHistory.map((entry) => ({
        ...entry,
        before: compactShape(entry.before),
      }));
      next = next === shape ? { ...shape, edgeTreatmentHistory } : { ...next, edgeTreatmentHistory };
    }
    return next;
  };
  return { compact: shapes.map(compactShape), resources };
}

function collectReferencedResourceIds(shapes: readonly WorkplaneShape[]): Set<string> {
  const ids = new Set<string>();
  const visit = (shape: WorkplaneShape) => {
    const id = shape.importedMesh?.storageResourceId;
    if (id) ids.add(id);
    shape.groupedShapes?.forEach(visit);
    shape.edgeTreatmentHistory?.forEach((entry) => visit(entry.before));
  };
  shapes.forEach(visit);
  return ids;
}

function collectKnownMeshesByResourceId(shapes: readonly WorkplaneShape[] | undefined): Map<string, ImportedMeshResource> {
  const known = new Map<string, ImportedMeshResource>();
  if (!shapes?.length) return known;
  const visit = (shape: WorkplaneShape) => {
    const mesh = shape.importedMesh;
    if (mesh && !mesh.storageResourceId) {
      const cached = resourceSignatureCache.get(mesh);
      if (cached && !known.has(cached.fingerprint)) known.set(cached.fingerprint, mesh);
    }
    shape.groupedShapes?.forEach(visit);
    shape.edgeTreatmentHistory?.forEach((entry) => visit(entry.before));
  };
  shapes.forEach(visit);
  return known;
}

function hydrateClipboardShapes(
  shapes: readonly WorkplaneShape[],
  resources: ReadonlyMap<string, ImportedMeshResource>,
): WorkplaneShape[] | null {
  let missing = false;
  const hydrateShape = (shape: WorkplaneShape): WorkplaneShape => {
    let next = shape;
    const refId = shape.importedMesh?.storageResourceId;
    if (refId) {
      const resolved = resources.get(refId);
      if (!resolved) {
        missing = true;
        return shape;
      }
      next = { ...next, importedMesh: resolved };
    }
    if (shape.groupedShapes) {
      const groupedShapes = shape.groupedShapes.map(hydrateShape);
      next = next === shape ? { ...shape, groupedShapes } : { ...next, groupedShapes };
    }
    if (shape.edgeTreatmentHistory) {
      const edgeTreatmentHistory = shape.edgeTreatmentHistory.map((entry) => ({
        ...entry,
        before: hydrateShape(entry.before),
      }));
      next = next === shape ? { ...shape, edgeTreatmentHistory } : { ...next, edgeTreatmentHistory };
    }
    return next;
  };
  const hydrated = shapes.map(hydrateShape);
  return missing ? null : hydrated;
}

function unpackStoredMesh(record: StoredClipboardMeshResource): ImportedMeshResource {
  const mesh: ImportedMeshResource = {
    positions: unpackMeshFloatArray(record.positions),
    ...(record.normals ? { normals: unpackMeshFloatArray(record.normals) } : {}),
    baseWidth: record.baseWidth,
    baseDepth: record.baseDepth,
    baseHeight: record.baseHeight,
    triangleCount: record.triangleCount,
    ...(record.partTriangleCounts ? { partTriangleCounts: record.partTriangleCounts } : {}),
    sourceFormat: record.sourceFormat,
    ...(record.assetId !== undefined ? { assetId: record.assetId } : {}),
    ...(record.brepStep !== undefined ? { brepStep: record.brepStep } : {}),
  };
  if (record.signature && typeof record.signature.fingerprint === "string" && typeof record.signature.estimatedBytes === "number") {
    resourceSignatureCache.set(mesh, record.signature);
  }
  return mesh;
}

function openClipboardDb(factory: IDBFactory, createIfMissing: boolean): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    let missing = false;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("Clipboard storage open timed out"));
    }, DB_OPEN_TIMEOUT_MS) as unknown as { unref?: () => void };
    timer.unref?.();

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer as unknown as ReturnType<typeof setTimeout>);
      fn();
    };

    const request = createIfMissing ? factory.open(CLIPBOARD_DB_NAME, CLIPBOARD_DB_VERSION) : factory.open(CLIPBOARD_DB_NAME);
    request.onupgradeneeded = () => {
      if (!createIfMissing) {
        missing = true;
        request.transaction?.abort();
        return;
      }
      const db = request.result;
      if (!db.objectStoreNames.contains(CLIPBOARD_PAYLOAD_STORE)) {
        db.createObjectStore(CLIPBOARD_PAYLOAD_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(CLIPBOARD_RESOURCES_STORE)) {
        db.createObjectStore(CLIPBOARD_RESOURCES_STORE, { keyPath: "id" });
      }
    };
    request.onerror = () => finish(() => {
      if (missing) resolve(null);
      else reject(request.error ?? new Error("Could not open clipboard storage"));
    });
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (!db.objectStoreNames.contains(CLIPBOARD_PAYLOAD_STORE) || !db.objectStoreNames.contains(CLIPBOARD_RESOURCES_STORE)) {
        const nextVersion = db.version + 1;
        db.close();
        if (!createIfMissing) {
          finish(() => resolve(null));
          return;
        }
        const repairReq = factory.open(CLIPBOARD_DB_NAME, nextVersion);
        repairReq.onupgradeneeded = () => {
          const repaired = repairReq.result;
          if (!repaired.objectStoreNames.contains(CLIPBOARD_PAYLOAD_STORE)) {
            repaired.createObjectStore(CLIPBOARD_PAYLOAD_STORE, { keyPath: "id" });
          }
          if (!repaired.objectStoreNames.contains(CLIPBOARD_RESOURCES_STORE)) {
            repaired.createObjectStore(CLIPBOARD_RESOURCES_STORE, { keyPath: "id" });
          }
        };
        repairReq.onerror = () => finish(() => reject(repairReq.error ?? new Error("Could not repair clipboard storage")));
        repairReq.onsuccess = () => {
          const repaired = repairReq.result;
          repaired.onversionchange = () => repaired.close();
          finish(() => resolve(repaired));
        };
        return;
      }
      finish(() => resolve(db));
    };
  });
}

function readMetaFromStorage(storage: Storage | null | undefined): StoredClipboardMeta | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CLIPBOARD_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { copiedAt?: unknown; large?: unknown } | null;
    if (parsed && parsed.large === true && typeof parsed.copiedAt === "number" && Number.isFinite(parsed.copiedAt) && parsed.copiedAt > 0) {
      return { copiedAt: parsed.copiedAt, large: true };
    }
  } catch {
    // ignore malformed or unavailable storage
  }
  return null;
}

function writeMetaToStorage(storage: Storage | null | undefined, copiedAt: number) {
  if (!storage) return;
  try {
    storage.setItem(CLIPBOARD_META_STORAGE_KEY, JSON.stringify({ copiedAt: Math.max(0, Math.floor(copiedAt)), large: true }));
  } catch {
    // storage unavailable
  }
}

function removeMetaFromStorage(storage: Storage | null | undefined) {
  if (!storage) return;
  try {
    storage.removeItem(CLIPBOARD_META_STORAGE_KEY);
  } catch {
    // storage unavailable
  }
}

export type LargeClipboardController = {
  /** Reads the lightweight timestamp marker without touching IndexedDB. */
  readMeta(): StoredClipboardMeta | null;
  /** True when a large copy from this or another tab/session is known to exist. */
  hasLargeCopy(afterCopiedAt?: number): boolean;
  /**
   * Schedules a non-blocking binary persist of a large copy to IndexedDB and notifies other tabs
   * immediately. Cancels any earlier unfinished persist.
   */
  scheduleWrite(shapes: WorkplaneShape[], copiedAt: number, fonts?: unknown[]): Promise<boolean>;
  /** Finishes any in-flight chunked pack without yielding (e.g. on pagehide or cross-tab flush). */
  flushPendingWrite(): Promise<void>;
  /** Cancels any in-flight large persist and clears IndexedDB when superseded by a small copy. */
  clearForSmallCopy(copiedAt: number): Promise<void>;
  /**
   * Lazily reads and hydrates the binary large copy from IndexedDB only if its `copiedAt` is
   * strictly greater than `minCopiedAt`. Reuses already-loaded scene meshes when their
   * fingerprint matches.
   */
  readIfNewer(minCopiedAt: number, knownShapes?: readonly WorkplaneShape[]): Promise<ClipboardPayload<WorkplaneShape> | null>;
  /** Subscribes to cross-tab large-clipboard notifications (returns unsubscribe). */
  subscribe(listener: (meta: StoredClipboardMeta | null) => void): () => void;
  /** Closes the BroadcastChannel (for tests / teardown). */
  dispose(): void;
};

export function createLargeClipboardController(envOverrides?: ClipboardStoreEnv): LargeClipboardController {
  const getEnv = () => (envOverrides ? { ...defaultEnv(), ...envOverrides } : defaultEnv());

  let writeGeneration = 0;
  let persistedResourceIds = new Set<string>();
  let localInFlight: { copiedAt: number; flush: () => void; done: Promise<boolean> } | null = null;
  let remotePendingCopiedAt = 0;
  let remoteReadyCopiedAt = 0;
  const readyWaiters = new Set<{ copiedAt: number; resolve: () => void; onAck?: () => void }>();
  const listeners = new Set<(meta: StoredClipboardMeta | null) => void>();

  let channel: BroadcastChannel | null = null;

  const notifyListeners = (meta: StoredClipboardMeta | null) => {
    for (const listener of listeners) {
      try {
        listener(meta);
      } catch {
        // ignore listener failure
      }
    }
  };

  const resolveWaitersUpTo = (copiedAt: number) => {
    for (const waiter of [...readyWaiters]) {
      if (copiedAt >= waiter.copiedAt) {
        readyWaiters.delete(waiter);
        waiter.resolve();
      }
    }
  };

  const ensureChannel = (): BroadcastChannel | null => {
    if (channel) return channel;
    const env = getEnv();
    const created = env.createChannel?.(CLIPBOARD_CHANNEL_NAME) ?? null;
    if (!created) return null;
    channel = created;
    channel.onmessage = (event: MessageEvent<ClipboardChannelMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object" || typeof msg.copiedAt !== "number") return;
      if (msg.type === "pending") {
        if (msg.copiedAt > remotePendingCopiedAt) remotePendingCopiedAt = msg.copiedAt;
        notifyListeners({ copiedAt: msg.copiedAt, large: true });
      } else if (msg.type === "ready") {
        if (msg.copiedAt > remoteReadyCopiedAt) remoteReadyCopiedAt = msg.copiedAt;
        if (msg.copiedAt > remotePendingCopiedAt) remotePendingCopiedAt = msg.copiedAt;
        resolveWaitersUpTo(msg.copiedAt);
        notifyListeners({ copiedAt: msg.copiedAt, large: true });
      } else if (msg.type === "cleared") {
        if (msg.copiedAt >= remotePendingCopiedAt) remotePendingCopiedAt = 0;
        if (msg.copiedAt >= remoteReadyCopiedAt) remoteReadyCopiedAt = 0;
        persistedResourceIds.clear();
        resolveWaitersUpTo(msg.copiedAt);
        notifyListeners(null);
      } else if (msg.type === "failed") {
        if (msg.copiedAt >= remotePendingCopiedAt) remotePendingCopiedAt = 0;
        resolveWaitersUpTo(msg.copiedAt);
        notifyListeners(readMeta());
      } else if (msg.type === "flush") {
        if (localInFlight && localInFlight.copiedAt >= msg.copiedAt) {
          post({ type: "flushing", copiedAt: localInFlight.copiedAt });
          localInFlight.flush();
        }
      } else if (msg.type === "flushing") {
        for (const waiter of [...readyWaiters]) {
          if (msg.copiedAt >= waiter.copiedAt) waiter.onAck?.();
        }
      }
    };
    return channel;
  };

  const post = (message: ClipboardChannelMessage) => {
    try {
      ensureChannel()?.postMessage(message);
    } catch {
      // channel unavailable or closed
    }
  };

  const readMeta = (): StoredClipboardMeta | null => readMetaFromStorage(getEnv().localStorage);

  const hasLargeCopy = (afterCopiedAt = 0): boolean => {
    const meta = readMeta();
    const latest = Math.max(meta?.copiedAt ?? 0, remotePendingCopiedAt, remoteReadyCopiedAt, localInFlight?.copiedAt ?? 0);
    return latest > afterCopiedAt;
  };

  const scheduleWrite = (shapes: WorkplaneShape[], copiedAt: number, fonts?: unknown[]): Promise<boolean> => {
    const env = getEnv();
    const generation = ++writeGeneration;
    let flushNow = false;
    let startImmediate: (() => void) | null = null;
    writeMetaToStorage(env.localStorage, copiedAt);
    post({ type: "pending", copiedAt });

    const done = (async (): Promise<boolean> => {
      if (!env.indexedDB) {
        if (generation === writeGeneration) {
          removeMetaFromStorage(env.localStorage);
          post({ type: "failed", copiedAt });
        }
        return false;
      }
      // Yield once so the Copy/Cut frame paints before any packing begins, unless flushed right away.
      await new Promise<void>((resolve) => {
        let resolved = false;
        const finish = () => {
          if (resolved) return;
          resolved = true;
          clearTimeout(timer as unknown as ReturnType<typeof setTimeout>);
          resolve();
        };
        startImmediate = finish;
        const timer = setTimeout(finish, 0) as unknown as { unref?: () => void };
        timer.unref?.();
      });
      startImmediate = null;
      if (generation !== writeGeneration) return false;

      const yieldSlice = env.yieldSlice ?? (() => Promise.resolve());
      const { compact, resources } = collectCompactClipboardShapes(shapes);
      if (generation !== writeGeneration) return false;

      const packedToWrite = new Map<string, StoredClipboardMeshResource>();
      for (const [id, { mesh, signature }] of resources) {
        if (generation !== writeGeneration) return false;
        if (persistedResourceIds.has(id)) continue;
        const positions = await packMeshFloatArray(mesh.positions, () => !flushNow, () => generation !== writeGeneration, yieldSlice);
        if (!positions || generation !== writeGeneration) return false;
        const normals = mesh.normals
          ? await packMeshFloatArray(mesh.normals, () => !flushNow, () => generation !== writeGeneration, yieldSlice)
          : undefined;
        if (mesh.normals && (!normals || generation !== writeGeneration)) return false;
        packedToWrite.set(id, {
          id,
          positions,
          ...(normals ? { normals } : {}),
          baseWidth: mesh.baseWidth,
          baseDepth: mesh.baseDepth,
          baseHeight: mesh.baseHeight,
          triangleCount: mesh.triangleCount,
          ...(mesh.partTriangleCounts ? { partTriangleCounts: mesh.partTriangleCounts } : {}),
          sourceFormat: mesh.sourceFormat,
          ...(mesh.assetId !== undefined ? { assetId: mesh.assetId } : {}),
          ...(mesh.brepStep !== undefined ? { brepStep: mesh.brepStep } : {}),
          signature,
        });
      }

      if (generation !== writeGeneration) return false;
      let db: IDBDatabase | null = null;
      try {
        db = await openClipboardDb(env.indexedDB, true);
        if (!db || generation !== writeGeneration) {
          db?.close();
          if (!db && generation === writeGeneration) {
            removeMetaFromStorage(env.localStorage);
            post({ type: "failed", copiedAt });
          }
          return false;
        }
        const neededIds = new Set(resources.keys());
        const committed = await new Promise<boolean>((resolve, reject) => {
          const tx = db!.transaction([CLIPBOARD_PAYLOAD_STORE, CLIPBOARD_RESOURCES_STORE], "readwrite");
          const payloadStore = tx.objectStore(CLIPBOARD_PAYLOAD_STORE);
          const resourceStore = tx.objectStore(CLIPBOARD_RESOURCES_STORE);
          let wrote = false;

          tx.oncomplete = () => resolve(wrote);
          tx.onerror = () => reject(tx.error ?? new Error("Clipboard write failed"));
          tx.onabort = () => resolve(false);

          const currentReq = payloadStore.get(PAYLOAD_KEY);
          currentReq.onsuccess = () => {
            const existing = currentReq.result as StoredClipboardRecord | undefined;
            if (existing && typeof existing.copiedAt === "number" && existing.copiedAt > copiedAt) {
              return;
            }
            const keysReq = resourceStore.getAllKeys();
            keysReq.onsuccess = () => {
              const existingKeys = new Set((keysReq.result as unknown[]).filter((k): k is string => typeof k === "string"));
              // If a resource was evicted from DB (e.g. another tab cleared it), make sure we still write it.
              for (const [id, packed] of packedToWrite) {
                if (!existingKeys.has(id)) resourceStore.put(packed);
              }
              // Check if any needed resource was skipped via session cache but is missing in DB.
              let missingInDb = false;
              for (const id of neededIds) {
                if (!existingKeys.has(id) && !packedToWrite.has(id)) {
                  missingInDb = true;
                  break;
                }
              }
              if (missingInDb) {
                // Retry next time with empty session cache; abort so we never write a broken pointer.
                persistedResourceIds.clear();
                tx.abort();
                return;
              }
              for (const key of existingKeys) {
                if (!neededIds.has(key)) resourceStore.delete(key);
              }
              const record: StoredClipboardRecord = {
                id: PAYLOAD_KEY,
                copiedAt,
                shapes: compact,
                ...(fonts?.length ? { fonts } : {}),
              };
              payloadStore.put(record);
              wrote = true;
            };
          };
        });
        db.close();
        if (committed) {
          if (generation === writeGeneration) {
            persistedResourceIds = neededIds;
            post({ type: "ready", copiedAt });
          }
          return true;
        }
        // If aborted solely because another tab cleared cached resources, retry once cleanly.
        if (generation === writeGeneration && persistedResourceIds.size === 0 && packedToWrite.size < resources.size) {
          return scheduleWrite(shapes, copiedAt, fonts);
        }
        return false;
      } catch {
        db?.close();
        if (generation === writeGeneration) {
          removeMetaFromStorage(env.localStorage);
          post({ type: "failed", copiedAt });
        }
        return false;
      } finally {
        if (localInFlight?.copiedAt === copiedAt) localInFlight = null;
      }
    })();

    localInFlight = {
      copiedAt,
      flush: () => {
        flushNow = true;
        startImmediate?.();
      },
      done,
    };
    return done;
  };

  const flushPendingWrite = async (): Promise<void> => {
    const job = localInFlight;
    if (!job) return;
    job.flush();
    await job.done.catch(() => undefined);
  };

  const clearForSmallCopy = async (copiedAt: number): Promise<void> => {
    const env = getEnv();
    writeGeneration += 1;
    localInFlight = null;
    persistedResourceIds.clear();
    removeMetaFromStorage(env.localStorage);
    post({ type: "cleared", copiedAt });
    if (!env.indexedDB) return;
    let db: IDBDatabase | null = null;
    try {
      db = await openClipboardDb(env.indexedDB, false);
      if (!db) return;
      await new Promise<void>((resolve) => {
        const tx = db!.transaction([CLIPBOARD_PAYLOAD_STORE, CLIPBOARD_RESOURCES_STORE], "readwrite");
        const payloadStore = tx.objectStore(CLIPBOARD_PAYLOAD_STORE);
        const resourceStore = tx.objectStore(CLIPBOARD_RESOURCES_STORE);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
        const req = payloadStore.get(PAYLOAD_KEY);
        req.onsuccess = () => {
          const existing = req.result as StoredClipboardRecord | undefined;
          if (!existing || existing.copiedAt <= copiedAt) {
            payloadStore.delete(PAYLOAD_KEY);
            resourceStore.clear();
          }
        };
      });
      db.close();
    } catch {
      db?.close();
    }
  };

  const readIfNewer = async (
    minCopiedAt: number,
    knownShapes?: readonly WorkplaneShape[],
  ): Promise<ClipboardPayload<WorkplaneShape> | null> => {
    const env = getEnv();
    if (!env.indexedDB) return null;

    const meta = readMeta();
    const expectedAt = Math.max(meta?.copiedAt ?? 0, remotePendingCopiedAt, remoteReadyCopiedAt, localInFlight?.copiedAt ?? 0);
    // When we have a known newer-or-equal in-memory copy and neither localStorage meta nor BroadcastChannel reports a
    // newer large copy, skip IndexedDB completely (0.005 ms on same-tab paste!).
    if (minCopiedAt > 0 && expectedAt <= minCopiedAt) return null;

    let deadPendingTargetAt = 0;
    if (localInFlight && localInFlight.copiedAt > minCopiedAt) {
      await flushPendingWrite();
    } else if (remotePendingCopiedAt > minCopiedAt && remoteReadyCopiedAt < remotePendingCopiedAt) {
      const targetAt = remotePendingCopiedAt;
      let acked = false;
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer as unknown as ReturnType<typeof setTimeout>);
          clearTimeout(ackTimer as unknown as ReturnType<typeof setTimeout>);
          readyWaiters.delete(waiter);
          resolve();
        };
        const waiter = {
          copiedAt: targetAt,
          resolve: finish,
          onAck: () => {
            acked = true;
            clearTimeout(ackTimer as unknown as ReturnType<typeof setTimeout>);
          },
        };
        readyWaiters.add(waiter);
        const ackTimer = setTimeout(() => {
          if (!acked) {
            deadPendingTargetAt = targetAt;
            if (remotePendingCopiedAt === targetAt) remotePendingCopiedAt = 0;
            finish();
          }
        }, CROSS_TAB_FLUSH_ACK_MS) as unknown as { unref?: () => void };
        ackTimer.unref?.();
        const timer = setTimeout(finish, CROSS_TAB_FLUSH_WAIT_MS) as unknown as { unref?: () => void };
        timer.unref?.();
        post({ type: "flush", copiedAt: targetAt });
      });
    }

    const clearDeadMeta = () => {
      if (deadPendingTargetAt > 0 && readMetaFromStorage(env.localStorage)?.copiedAt === deadPendingTargetAt) {
        removeMetaFromStorage(env.localStorage);
      }
    };

    let db: IDBDatabase | null = null;
    try {
      db = await openClipboardDb(env.indexedDB, false);
      if (!db) {
        clearDeadMeta();
        return null;
      }
      const record = await new Promise<StoredClipboardRecord | null>((resolve, reject) => {
        const tx = db!.transaction(CLIPBOARD_PAYLOAD_STORE, "readonly");
        const req = tx.objectStore(CLIPBOARD_PAYLOAD_STORE).get(PAYLOAD_KEY);
        req.onsuccess = () => resolve((req.result as StoredClipboardRecord | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error("Could not read clipboard payload"));
      });
      if (!record || !Array.isArray(record.shapes) || record.shapes.length === 0 || record.copiedAt <= minCopiedAt) {
        if (!record || record.copiedAt < deadPendingTargetAt) clearDeadMeta();
        db.close();
        return null;
      }
      if (record.copiedAt < deadPendingTargetAt) clearDeadMeta();

      const neededIds = collectReferencedResourceIds(record.shapes);
      const resolved = collectKnownMeshesByResourceId(knownShapes);
      const toFetch = [...neededIds].filter((id) => !resolved.has(id));

      if (toFetch.length > 0) {
        const fetched = await new Promise<StoredClipboardMeshResource[]>((resolve, reject) => {
          const tx = db!.transaction(CLIPBOARD_RESOURCES_STORE, "readonly");
          const store = tx.objectStore(CLIPBOARD_RESOURCES_STORE);
          const list: StoredClipboardMeshResource[] = [];
          tx.oncomplete = () => resolve(list);
          tx.onerror = () => reject(tx.error ?? new Error("Could not read clipboard mesh resources"));
          tx.onabort = () => reject(tx.error ?? new Error("Clipboard mesh read aborted"));
          for (const id of toFetch) {
            const req = store.get(id);
            req.onsuccess = () => {
              if (req.result) list.push(req.result as StoredClipboardMeshResource);
            };
          }
        });
        for (const item of fetched) {
          resolved.set(item.id, unpackStoredMesh(item));
        }
      }
      db.close();

      const hydrated = hydrateClipboardShapes(record.shapes, resolved);
      if (!hydrated) return null;
      return record.fonts?.length
        ? { copiedAt: record.copiedAt, shapes: hydrated, fonts: record.fonts }
        : { copiedAt: record.copiedAt, shapes: hydrated };
    } catch {
      db?.close();
      clearDeadMeta();
      return null;
    }
  };

  const subscribe = (listener: (meta: StoredClipboardMeta | null) => void): () => void => {
    ensureChannel();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const dispose = () => {
    writeGeneration += 1;
    localInFlight = null;
    listeners.clear();
    for (const waiter of readyWaiters) waiter.resolve();
    readyWaiters.clear();
    try {
      channel?.close();
    } catch {
      // ignore
    }
    channel = null;
  };

  return {
    readMeta,
    hasLargeCopy,
    scheduleWrite,
    flushPendingWrite,
    clearForSmallCopy,
    readIfNewer,
    subscribe,
    dispose,
  };
}

export const defaultLargeClipboard = createLargeClipboardController();
