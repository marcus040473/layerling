import type { WorkplaneShape } from "@/types/layerling";
import { BUILD_ID, buildsDiffer, isBuildMessage, reportWorkerBuild } from "@/lib/buildStamp";
import {
  encodeTooLargeClipboardMarker,
  exceedsClipboardTextLimit,
  peekClipboardCopiedAt,
  SYSTEM_CLIPBOARD_LIMIT,
  SYSTEM_CLIPBOARD_PREFIX,
} from "@/lib/clipboardPayload";
import { CLIPBOARD_META_STORAGE_KEY, packMeshFloatArray } from "@/lib/clipboardStore";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { ClipboardSerializeWorkerRequest, ClipboardSerializeWorkerResponse } from "@/workers/clipboardSerialize.worker";

/*
 * Asynchronous system-clipboard writer and fast-skip coordinator for large copies.
 *
 * Copies above LOCAL_CLIPBOARD_LIMIT (e.g. 7,000-500,000 triangles) still need to reach the OS
 * system clipboard so pasting works between browsers, between localhost and layerling.com, and
 * between browser and desktop app. To keep Ctrl+C / Ctrl+X instantaneous on the main thread:
 *
 * 1. Inside the user gesture, we immediately call `navigator.clipboard.write([new ClipboardItem({
 *    "text/plain": blobPromise })])` so the browser binds the write to the active user gesture.
 * 2. Off the Copy/Cut frame, large mesh float arrays are packed into bit-exact Float32/Float64
 *    buffers in short non-blocking slices (~1-4 ms each) and transferred to a dedicated Web Worker
 *    (`clipboardSerialize.worker.ts`) that streams the JSON chunks into a `text/plain` Blob.
 *    If no Worker is available or it fails, a sliced main-thread serializer builds the same Blob.
 * 3. Any newer copy (same tab shape copy, same-tab text copy/cut, another tab via BroadcastChannel
 *    or localStorage, or another program via `clipboardchange`) immediately aborts the pending
 *    `blobPromise` so a late-finishing older copy never overwrites a newer one.
 * 4. While this tab still owns its latest large copy untouched (no focus loss, no `clipboardchange`,
 *    no newer copy), same-tab paste skips reading the multi-megabyte OS clipboard text completely.
 * 5. Copies above SYSTEM_CLIPBOARD_LIMIT (or when async ClipboardItem is unsupported) write a tiny
 *    tombstone marker (`LAYERLING/1\n{"copiedAt":...,"shapes":[],"tooLarge":true}`) so another
 *    browser does not silently paste an older Layerling copy left behind on the OS clipboard.
 */

const SHARED_CLIPBOARD_STORAGE_KEY = "layerling.clipboard";
/** Arrays at or above this length are extracted, chunk-packed, and serialised off-thread / in slices. */
const EXTRACT_ARRAY_MIN_LENGTH = 10_000;
/** Main-thread sliced fallback chunk size (~2,800 triangles, ~3-4 ms per slice). */
const FALLBACK_CHUNK_FLOATS = 25_000;
/** Main-thread sliced fallback shape batch size for large collections of small shapes. */
const FALLBACK_CHUNK_SHAPES = 40;
/** Watchdog for worker serialisation before falling back to main-thread slices. */
const WORKER_TIMEOUT_MS = 30_000;
/** Keep an idle serialisation worker warm briefly for consecutive copies, then release its memory. */
const WORKER_IDLE_MS = 30_000;
/** Grace period after our own ClipboardItem commit so its self-triggered clipboardchange is ignored while focused. */
const SELF_CLIPBOARD_CHANGE_GRACE_MS = 300;

const utf8Encoder = new TextEncoder();

export type SerializedLargeClipboard =
  | { kind: "blob"; blob: Blob; byteLength: number }
  | { kind: "tooLarge" }
  | { kind: "cancelled" };

export type SystemClipboardEnv = {
  /** Override async ClipboardItem support check / write call. */
  writeClipboardItems?: ((items: ClipboardItem[]) => Promise<void>) | null;
  /** Override creating a ClipboardItem from a Promise<Blob>. */
  createClipboardItem?: ((blobPromise: Promise<Blob>) => ClipboardItem) | null;
  /** Override plain-text clipboard write (used for tiny tombstone markers). */
  writeClipboardText?: ((text: string) => Promise<void>) | null;
  /** Override selection-field fallback copy for tiny tombstone markers when Clipboard API is absent. */
  writeSelectionFallback?: ((text: string) => void) | null;
  /** Override Worker factory (return null to exercise the sliced main-thread fallback). */
  createWorker?: (() => Worker | null) | null;
  localStorage?: Storage | null;
  yieldSlice?: () => Promise<void>;
  hasFocus?: () => boolean;
  now?: () => number;
  maxBytes?: number;
  /** Set false in tests to avoid attaching listeners to global window/document/navigator. */
  attachGlobalListeners?: boolean;
};

type ExtractedArrays = {
  shapesJson: string;
  placeholderPrefix: string;
  arrays: Array<readonly number[]>;
};

function makePlaceholderPrefix(): string {
  return `__LL_CLIP_ARR_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}_`;
}

function hasLargeMeshArray(shapes: readonly WorkplaneShape[]): boolean {
  const visit = (shape: WorkplaneShape): boolean => {
    const m = shape.importedMesh;
    if (m && (m.positions.length >= EXTRACT_ARRAY_MIN_LENGTH || (m.normals?.length ?? 0) >= EXTRACT_ARRAY_MIN_LENGTH)) {
      return true;
    }
    if (shape.groupedShapes?.some(visit)) return true;
    if (shape.edgeTreatmentHistory?.some((entry) => visit(entry.before))) return true;
    return false;
  };
  return shapes.some(visit);
}

function extractLargeMeshArrays(shapes: readonly WorkplaneShape[]): ExtractedArrays {
  const arrays: Array<readonly number[]> = [];
  const arrayToIndex = new Map<readonly number[], number>();
  let placeholderPrefix = makePlaceholderPrefix();

  const registerArray = (values: readonly number[]): string => {
    let index = arrayToIndex.get(values);
    if (index === undefined) {
      index = arrays.length;
      arrays.push(values);
      arrayToIndex.set(values, index);
    }
    return `${placeholderPrefix}${index}__`;
  };

  const replaceInShape = (shape: WorkplaneShape): unknown => {
    const canonical = canonicalizeShape(shape);
    let next: Record<string, unknown> | null = null;
    const ensureClone = () => {
      if (!next) next = { ...canonical };
      return next;
    };

    const mesh = canonical.importedMesh;
    if (mesh) {
      const extractPositions = mesh.positions.length >= EXTRACT_ARRAY_MIN_LENGTH;
      const extractNormals = Boolean(mesh.normals && mesh.normals.length >= EXTRACT_ARRAY_MIN_LENGTH);
      if (extractPositions || extractNormals) {
        const nextMesh: Record<string, unknown> = { ...mesh };
        if (extractPositions) nextMesh.positions = registerArray(mesh.positions);
        if (extractNormals && mesh.normals) nextMesh.normals = registerArray(mesh.normals);
        ensureClone().importedMesh = nextMesh;
      }
    }

    if (canonical.groupedShapes?.length) {
      let changed = false;
      const replaced = canonical.groupedShapes.map((child) => {
        const out = replaceInShape(child);
        if (out !== child) changed = true;
        return out;
      });
      if (changed) ensureClone().groupedShapes = replaced;
    }

    if (canonical.edgeTreatmentHistory?.length) {
      let changed = false;
      const replaced = canonical.edgeTreatmentHistory.map((entry) => {
        const before = replaceInShape(entry.before);
        if (before !== entry.before) {
          changed = true;
          return { ...entry, before };
        }
        return entry;
      });
      if (changed) ensureClone().edgeTreatmentHistory = replaced;
    }

    return next ?? canonical;
  };

  // Run once; if the random prefix ever collided with user text, retry with a fresh prefix.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    arrays.length = 0;
    arrayToIndex.clear();
    const replacedShapes = shapes.map(replaceInShape);
    const shapesJson = JSON.stringify(replacedShapes);
    // Check that the prefix only occurs as our own exact placeholders (no accidental substring in names/notes).
    const expectedMatches = countPlaceholders(shapesJson, placeholderPrefix, arrays.length);
    if (expectedMatches) {
      return { shapesJson, placeholderPrefix, arrays };
    }
    placeholderPrefix = makePlaceholderPrefix();
  }
  const fallbackReplaced = shapes.map(replaceInShape);
  return { shapesJson: JSON.stringify(fallbackReplaced), placeholderPrefix, arrays };
}

function countPlaceholders(json: string, prefix: string, arrayCount: number): boolean {
  let pos = 0;
  while (true) {
    const idx = json.indexOf(prefix, pos);
    if (idx < 0) return true;
    // Must be surrounded by quotes as `"<prefix><index>__"`
    if (idx === 0 || json[idx - 1] !== '"') return false;
    const end = json.indexOf('__"', idx + prefix.length);
    if (end < 0) return false;
    const numStr = json.slice(idx + prefix.length, end);
    if (!/^\d+$/.test(numStr) || Number(numStr) >= arrayCount) return false;
    pos = end + 3;
  }
}

/**
 * Main-thread sliced JSON-to-Blob serializer (used when Web Workers are unavailable or fail).
 * Produces a byte-for-byte identical `LAYERLING/1\n...` payload to `encodeClipboardPayload(serializeShapesForSync(...))`.
 */
export async function serializeLargeClipboardInSlices(
  shapes: readonly WorkplaneShape[],
  copiedAt: number,
  options: {
    fontsJson?: string;
    maxBytes?: number;
    isCancelled: () => boolean;
    yieldSlice: () => Promise<void>;
    extracted?: ExtractedArrays;
    packedArrays?: Array<Float32Array | Float64Array>;
  },
): Promise<SerializedLargeClipboard> {
  const maxBytes = options.maxBytes ?? SYSTEM_CLIPBOARD_LIMIT;
  const parts: string[] = [];
  let totalBytes = 0;

  const pushText = (chunk: string, asciiOnly = false): boolean => {
    if (!chunk) return true;
    totalBytes += asciiOnly ? chunk.length : utf8Encoder.encode(chunk).byteLength;
    if (totalBytes > maxBytes) return false;
    parts.push(chunk);
    return true;
  };

  if (options.isCancelled()) return { kind: "cancelled" };
  if (!pushText(`${SYSTEM_CLIPBOARD_PREFIX}{"copiedAt":${Math.max(0, Math.floor(copiedAt))},"shapes":`, true)) {
    return { kind: "tooLarge" };
  }

  // When there are many shapes and no extracted huge mesh arrays, slice per shape batch.
  if (!options.extracted && shapes.length > FALLBACK_CHUNK_SHAPES) {
    let hasHugeMesh = false;
    for (let i = 0; i < shapes.length; i += 1) {
      const m = shapes[i].importedMesh;
      if (m && (m.positions.length >= EXTRACT_ARRAY_MIN_LENGTH || (m.normals?.length ?? 0) >= EXTRACT_ARRAY_MIN_LENGTH)) {
        hasHugeMesh = true;
        break;
      }
    }
    if (!hasHugeMesh) {
      if (!pushText("[", true)) return { kind: "tooLarge" };
      for (let start = 0; start < shapes.length; start += FALLBACK_CHUNK_SHAPES) {
        if (options.isCancelled()) return { kind: "cancelled" };
        if (start > 0 && !pushText(",", true)) return { kind: "tooLarge" };
        const end = Math.min(shapes.length, start + FALLBACK_CHUNK_SHAPES);
        const batch = shapes.slice(start, end).map(canonicalizeShape);
        const encoded = JSON.stringify(batch).slice(1, -1);
        if (!pushText(encoded)) return { kind: "tooLarge" };
        if (end < shapes.length) await options.yieldSlice();
      }
      if (!pushText("]", true)) return { kind: "tooLarge" };
      if (options.fontsJson && options.fontsJson !== "[]") {
        if (!pushText(`,"fonts":`, true) || !pushText(options.fontsJson)) return { kind: "tooLarge" };
      }
      if (!pushText("}", true)) return { kind: "tooLarge" };
      if (options.isCancelled()) return { kind: "cancelled" };
      const blob = new Blob(parts, { type: "text/plain" });
      return blob.size > maxBytes ? { kind: "tooLarge" } : { kind: "blob", blob, byteLength: blob.size };
    }
  }

  const extracted = options.extracted ?? extractLargeMeshArrays(shapes);
  const { shapesJson, placeholderPrefix } = extracted;
  const sourceArrays: Array<ArrayLike<number>> = options.packedArrays ?? extracted.arrays;

  const tokenPrefix = `"${placeholderPrefix}`;
  const tokenSuffix = `__"`;
  let cursor = 0;

  while (cursor < shapesJson.length) {
    if (options.isCancelled()) return { kind: "cancelled" };
    const tokenStart = shapesJson.indexOf(tokenPrefix, cursor);
    if (tokenStart < 0) {
      if (!pushText(shapesJson.slice(cursor))) return { kind: "tooLarge" };
      break;
    }
    if (tokenStart > cursor) {
      if (!pushText(shapesJson.slice(cursor, tokenStart))) return { kind: "tooLarge" };
    }
    const indexStart = tokenStart + tokenPrefix.length;
    const tokenEnd = shapesJson.indexOf(tokenSuffix, indexStart);
    if (tokenEnd < 0) {
      if (!pushText(shapesJson.slice(tokenStart))) return { kind: "tooLarge" };
      break;
    }
    const arrayIndex = Number(shapesJson.slice(indexStart, tokenEnd));
    const values = sourceArrays[arrayIndex];
    if (!values) {
      if (!pushText("[]", true)) return { kind: "tooLarge" };
    } else {
      if (!pushText("[", true)) return { kind: "tooLarge" };
      const n = values.length;
      for (let start = 0; start < n; start += FALLBACK_CHUNK_FLOATS) {
        if (options.isCancelled()) return { kind: "cancelled" };
        if (start > 0 && !pushText(",", true)) return { kind: "tooLarge" };
        const end = Math.min(n, start + FALLBACK_CHUNK_FLOATS);
        let encoded: string;
        if (Array.isArray(values)) {
          encoded = JSON.stringify(values.slice(start, end)).slice(1, -1);
        } else {
          const slice = new Array<number>(end - start);
          for (let i = start; i < end; i += 1) slice[i - start] = values[i];
          encoded = JSON.stringify(slice).slice(1, -1);
        }
        if (!pushText(encoded, true)) return { kind: "tooLarge" };
        if (end < n) await options.yieldSlice();
      }
      if (!pushText("]", true)) return { kind: "tooLarge" };
    }
    cursor = tokenEnd + tokenSuffix.length;
  }

  if (options.fontsJson && options.fontsJson !== "[]") {
    if (!pushText(`,"fonts":`, true) || !pushText(options.fontsJson)) return { kind: "tooLarge" };
  }
  if (!pushText("}", true)) return { kind: "tooLarge" };
  if (options.isCancelled()) return { kind: "cancelled" };
  const blob = new Blob(parts, { type: "text/plain" });
  return blob.size > maxBytes ? { kind: "tooLarge" } : { kind: "blob", blob, byteLength: blob.size };
}

function defaultEnv(): Required<SystemClipboardEnv> {
  return {
    writeClipboardItems: typeof navigator !== "undefined" && typeof navigator.clipboard?.write === "function"
      ? (items) => navigator.clipboard.write(items)
      : null,
    createClipboardItem: typeof ClipboardItem === "function"
      ? (blobPromise) => new ClipboardItem({ "text/plain": blobPromise })
      : null,
    writeClipboardText: typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function"
      ? (text) => navigator.clipboard.writeText(text)
      : null,
    writeSelectionFallback: null,
    createWorker: typeof Worker !== "undefined"
      ? () => {
        try {
          return new Worker(new URL("../workers/clipboardSerialize.worker.ts", import.meta.url), { type: "module" });
        } catch {
          return null;
        }
      }
      : null,
    localStorage: typeof window !== "undefined" ? window.localStorage : null,
    yieldSlice: () => new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 0) as unknown as { unref?: () => void };
      timer.unref?.();
    }),
    hasFocus: () => (typeof document !== "undefined" && typeof document.hasFocus === "function" ? document.hasFocus() : true),
    now: () => Date.now(),
    maxBytes: SYSTEM_CLIPBOARD_LIMIT,
    attachGlobalListeners: true,
  };
}

function readNewerStorageCopiedAt(storage: Storage | null | undefined): number {
  if (!storage) return 0;
  let latest = 0;
  try {
    const rawSmall = storage.getItem(SHARED_CLIPBOARD_STORAGE_KEY);
    if (rawSmall) {
      const stamp = peekClipboardCopiedAt(rawSmall);
      if (stamp !== null && stamp > latest) latest = stamp;
    }
  } catch {
    // ignore storage errors
  }
  try {
    const rawMeta = storage.getItem(CLIPBOARD_META_STORAGE_KEY);
    if (rawMeta) {
      const parsed = JSON.parse(rawMeta) as { copiedAt?: unknown } | null;
      if (parsed && typeof parsed.copiedAt === "number" && Number.isFinite(parsed.copiedAt) && parsed.copiedAt > latest) {
        latest = parsed.copiedAt;
      }
    }
  } catch {
    // ignore storage errors
  }
  return latest;
}

export type SystemClipboardController = {
  /** Called synchronously when a small copy starts so any late large write is aborted immediately. */
  onSmallCopy(copiedAt: number): void;
  /**
   * Called synchronously inside a user gesture when a large copy (> LOCAL_CLIPBOARD_LIMIT) starts.
   * Starts an async ClipboardItem write (up to SYSTEM_CLIPBOARD_LIMIT) or writes a tiny tombstone
   * marker when above the limit or unsupported. Returns a Promise settling once the async write finishes.
   */
  writeLargeCopy(
    shapes: WorkplaneShape[],
    copiedAt: number,
    options?: { fonts?: unknown[]; writeSelectionFallback?: (text: string) => void },
  ): Promise<"written" | "tombstone" | "aborted" | "failed">;
  /** Called when another tab announces a copy via BroadcastChannel or storage event. */
  notifyExternalCopy(copiedAt?: number): void;
  /** Called when a non-shape copy/cut happens in the document (e.g. inspector input). */
  notifyDocumentCopyOrCut(): void;
  /** Called when the window blurs or document becomes hidden. */
  notifyFocusLoss(): void;
  /** Called when `navigator.clipboard` fires `clipboardchange`. */
  notifyClipboardChange(): void;
  /** Guards against self-triggered `copy` events inside `copyTextWithSelectionFallback`. */
  setRunningSelectionFallback(active: boolean): void;
  /**
   * True when this tab still holds its own latest large copy untouched since it was copied
   * (no focus loss, no clipboardchange, no external or non-shape copy), so same-tab paste can
   * skip reading the multi-megabyte OS system clipboard text completely.
   */
  canSkipSystemClipboardRead(localCopiedAt: number): boolean;
  /**
   * After a same-tab paste checks the system clipboard (e.g. after returning from blur) and finds
   * no newer Layerling copy, re-arm the fast-skip for subsequent pastes in the same focus session.
   */
  markSystemClipboardChecked(localCopiedAt: number, hadNewerSystemCopy: boolean): void;
  /** Detaches global listeners, cancels pending writes, and terminates any worker. */
  dispose(): void;
};

export function createSystemClipboardController(envOverrides?: SystemClipboardEnv): SystemClipboardController {
  const getEnv = (): Required<SystemClipboardEnv> => (envOverrides ? { ...defaultEnv(), ...envOverrides } : defaultEnv());

  let activeGeneration = 0;
  let remoteLatestCopiedAt = 0;
  let runningSelectionFallback = false;
  let nextWorkerRequestId = 1;
  let worker: Worker | null = null;
  let workerBusy = false;
  let workerIdleTimer: ReturnType<typeof setTimeout> | null = null;

  let pendingWrite: {
    generation: number;
    copiedAt: number;
    phase: "building" | "committing";
    abort: (reason: string) => void;
  } | null = null;

  let ownLargeCopy: {
    copiedAt: number;
    untouched: boolean;
    ignoreSelfChangeUntil: number;
  } | null = null;

  let globalCleanup: (() => void) | null = null;

  const clearWorkerIdleTimer = () => {
    if (workerIdleTimer !== null) {
      clearTimeout(workerIdleTimer);
      workerIdleTimer = null;
    }
  };

  const terminateWorker = () => {
    clearWorkerIdleTimer();
    workerBusy = false;
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // ignore
      }
      worker = null;
    }
  };

  const scheduleWorkerIdleShutdown = () => {
    clearWorkerIdleTimer();
    if (!worker) return;
    const timer = setTimeout(() => {
      if (!workerBusy) terminateWorker();
    }, WORKER_IDLE_MS) as unknown as { unref?: () => void };
    timer.unref?.();
    workerIdleTimer = timer as unknown as ReturnType<typeof setTimeout>;
  };

  const abortPending = (reason: string) => {
    const job = pendingWrite;
    if (!job) return;
    pendingWrite = null;
    job.abort(reason);
    if (workerBusy) terminateWorker();
  };

  const writeTombstone = (copiedAt: number, env: Required<SystemClipboardEnv>, fallbackOverride?: (text: string) => void) => {
    const marker = `${SYSTEM_CLIPBOARD_PREFIX}${encodeTooLargeClipboardMarker(copiedAt)}`;
    const now = env.now();
    if (ownLargeCopy && ownLargeCopy.copiedAt === copiedAt) {
      ownLargeCopy.ignoreSelfChangeUntil = Math.max(ownLargeCopy.ignoreSelfChangeUntil, now + SELF_CLIPBOARD_CHANGE_GRACE_MS);
    }
    if (env.writeClipboardText) {
      void env.writeClipboardText(marker).catch(() => {
        // Same-origin tabs still have IndexedDB.
      });
      return;
    }
    const selectionFallback = fallbackOverride ?? env.writeSelectionFallback;
    if (selectionFallback) {
      selectionFallback(marker);
    }
  };

  const ensureGlobalListeners = () => {
    if (globalCleanup) return;
    const env = getEnv();
    if (!env.attachGlobalListeners) return;
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const onBlur = () => notifyFocusLoss();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") notifyFocusLoss();
    };
    const onPageHide = () => {
      notifyFocusLoss();
      abortPending("pagehide");
      terminateWorker();
    };
    const onCopyOrCut = () => notifyDocumentCopyOrCut();
    const onClipboardChange = () => notifyClipboardChange();

    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("copy", onCopyOrCut, true);
    document.addEventListener("cut", onCopyOrCut, true);

    const clipboardTarget = typeof navigator !== "undefined" ? (navigator.clipboard as unknown as EventTarget | undefined) : undefined;
    const hasClipboardEventTarget = Boolean(clipboardTarget && typeof clipboardTarget.addEventListener === "function");
    if (hasClipboardEventTarget) {
      try {
        clipboardTarget!.addEventListener("clipboardchange", onClipboardChange);
      } catch {
        // ignore unsupported event target
      }
    }

    globalCleanup = () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("copy", onCopyOrCut, true);
      document.removeEventListener("cut", onCopyOrCut, true);
      if (hasClipboardEventTarget) {
        try {
          clipboardTarget!.removeEventListener("clipboardchange", onClipboardChange);
        } catch {
          // ignore
        }
      }
    };
  };

  const runWorkerSerialize = (
    env: Required<SystemClipboardEnv>,
    request: Omit<ClipboardSerializeWorkerRequest, "id">,
    isCancelled: () => boolean,
  ): Promise<SerializedLargeClipboard | null> => {
    if (!env.createWorker) return Promise.resolve(null);
    return new Promise((resolve) => {
      if (isCancelled()) {
        resolve({ kind: "cancelled" });
        return;
      }
      if (!worker) {
        worker = env.createWorker?.() ?? null;
      }
      if (!worker) {
        resolve(null);
        return;
      }
      const activeWorker = worker;
      const reqId = nextWorkerRequestId++;
      clearWorkerIdleTimer();
      workerBusy = true;
      let settled = false;

      const cleanup = () => {
        clearTimeout(watchdog as unknown as ReturnType<typeof setTimeout>);
        activeWorker.onmessage = null;
        activeWorker.onerror = null;
        activeWorker.onmessageerror = null;
        workerBusy = false;
      };

      const finish = (result: SerializedLargeClipboard | null, dropWorker: boolean) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (dropWorker) terminateWorker();
        else scheduleWorkerIdleShutdown();
        resolve(result);
      };

      const watchdog = setTimeout(() => finish(null, true), WORKER_TIMEOUT_MS) as unknown as { unref?: () => void };
      watchdog.unref?.();

      activeWorker.onmessage = (event: MessageEvent<unknown>) => {
        const msg = event.data;
        if (isBuildMessage(msg)) {
          reportWorkerBuild(msg);
          if (buildsDiffer(BUILD_ID, msg.build)) finish(null, true);
          return;
        }
        if (!msg || typeof msg !== "object") return;
        const resp = msg as ClipboardSerializeWorkerResponse;
        if (resp.id !== reqId) return;
        if (isCancelled()) {
          finish({ kind: "cancelled" }, false);
          return;
        }
        if ("tooLarge" in resp && resp.tooLarge) {
          finish({ kind: "tooLarge" }, false);
          return;
        }
        if ("blob" in resp && resp.blob instanceof Blob) {
          finish({ kind: "blob", blob: resp.blob, byteLength: resp.byteLength }, false);
          return;
        }
        finish(null, true);
      };
      activeWorker.onerror = () => finish(null, true);
      activeWorker.onmessageerror = () => finish(null, true);

      try {
        const transfers = request.arrays.map((arr) => arr.buffer);
        activeWorker.postMessage({ ...request, id: reqId } satisfies ClipboardSerializeWorkerRequest, transfers);
      } catch {
        finish(null, true);
      }
    });
  };

  const onSmallCopy = (_copiedAt: number) => {
    ensureGlobalListeners();
    activeGeneration += 1;
    abortPending("superseded-by-small-copy");
    ownLargeCopy = null;
  };

  const writeLargeCopy = (
    shapes: WorkplaneShape[],
    copiedAt: number,
    options?: { fonts?: unknown[]; writeSelectionFallback?: (text: string) => void },
  ): Promise<"written" | "tombstone" | "aborted" | "failed"> => {
    ensureGlobalListeners();
    const env = getEnv();
    const generation = ++activeGeneration;
    abortPending("superseded-by-large-copy");
    ownLargeCopy = { copiedAt, untouched: true, ignoreSelfChangeUntil: 0 };

    const canAsyncClipboardWrite = Boolean(env.writeClipboardItems && env.createClipboardItem);
    const exceedsSystemCeiling = exceedsClipboardTextLimit(shapes, env.maxBytes);

    if (!canAsyncClipboardWrite || exceedsSystemCeiling) {
      writeTombstone(copiedAt, env, options?.writeSelectionFallback);
      return Promise.resolve("tombstone");
    }

    let aborted = false;
    let wroteTombstone = false;
    let resolveBlob!: (blob: Blob) => void;
    let rejectBlob!: (error: Error) => void;
    const blobPromise = new Promise<Blob>((resolve, reject) => {
      resolveBlob = resolve;
      rejectBlob = reject;
    });
    // Prevent unhandled rejection warnings if the browser ignores/drops the promise on abort.
    blobPromise.catch(() => undefined);

    const job: NonNullable<typeof pendingWrite> = {
      generation,
      copiedAt,
      phase: "building",
      abort: (reason: string) => {
        if (aborted) return;
        aborted = true;
        rejectBlob(new Error(reason));
      },
    };
    pendingWrite = job;

    const isSuperseded = (): boolean => {
      if (aborted || generation !== activeGeneration) return true;
      if (remoteLatestCopiedAt > copiedAt) return true;
      if (readNewerStorageCopiedAt(env.localStorage) > copiedAt) return true;
      return false;
    };

    // Call navigator.clipboard.write([new ClipboardItem({ "text/plain": blobPromise })]) SYNCHRONOUSLY
    // inside the user gesture so the browser binds clipboard write permission to this Ctrl+C / Ctrl+X.
    let writePromise: Promise<void>;
    try {
      const item = env.createClipboardItem!(blobPromise);
      writePromise = env.writeClipboardItems!([item]);
    } catch {
      pendingWrite = null;
      aborted = true;
      rejectBlob(new Error("ClipboardItem creation failed"));
      if (generation === activeGeneration && env.hasFocus()) {
        writeTombstone(copiedAt, env, options?.writeSelectionFallback);
        return Promise.resolve("tombstone");
      }
      return Promise.resolve("failed");
    }

    // Track browser write completion / errors.
    const outcomePromise = writePromise.then(
      () => {
        if (pendingWrite === job) pendingWrite = null;
        if (ownLargeCopy && ownLargeCopy.copiedAt === copiedAt && env.hasFocus()) {
          ownLargeCopy.ignoreSelfChangeUntil = Math.max(ownLargeCopy.ignoreSelfChangeUntil, env.now() + SELF_CLIPBOARD_CHANGE_GRACE_MS);
        }
        return "written" as const;
      },
      () => {
        if (pendingWrite === job) pendingWrite = null;
        if (wroteTombstone) return "tombstone" as const;
        if (aborted) return "aborted" as const;
        if (generation === activeGeneration && !isSuperseded() && env.hasFocus()) {
          wroteTombstone = true;
          writeTombstone(copiedAt, env, options?.writeSelectionFallback);
          return "tombstone" as const;
        }
        return "failed" as const;
      },
    );

    // Start the off-frame build pipeline after yielding 1 tick so Copy/Cut paints immediately.
    void (async () => {
      await env.yieldSlice();
      if (isSuperseded()) {
        job.abort("superseded");
        return;
      }

      const fontsJson = options?.fonts?.length ? JSON.stringify(options.fonts) : undefined;
      let result: SerializedLargeClipboard | null = null;
      if (hasLargeMeshArray(shapes)) {
        let extracted: ExtractedArrays;
        try {
          extracted = extractLargeMeshArrays(shapes);
        } catch {
          if (!aborted && generation === activeGeneration && !isSuperseded()) {
            aborted = true;
            if (env.hasFocus()) {
              wroteTombstone = true;
              writeTombstone(copiedAt, env, options?.writeSelectionFallback);
            }
            rejectBlob(new Error("Clipboard extract failed"));
          }
          return;
        }
        if (isSuperseded()) {
          job.abort("superseded");
          return;
        }

        if (extracted.arrays.length > 0 && env.createWorker) {
          const packedArrays: Array<Float32Array | Float64Array> = [];
          for (let i = 0; i < extracted.arrays.length; i += 1) {
            const packed = await packMeshFloatArray(extracted.arrays[i], () => true, isSuperseded, env.yieldSlice);
            if (!packed || isSuperseded()) {
              job.abort("superseded");
              return;
            }
            packedArrays.push(packed);
          }
          result = await runWorkerSerialize(
            env,
            {
              prefix: SYSTEM_CLIPBOARD_PREFIX,
              copiedAt,
              shapesJson: extracted.shapesJson,
              placeholderPrefix: extracted.placeholderPrefix,
              arrays: packedArrays,
              fontsJson,
              maxBytes: env.maxBytes,
            },
            isSuperseded,
          );
        }

        if (!result) {
          result = await serializeLargeClipboardInSlices(shapes, copiedAt, {
            fontsJson,
            maxBytes: env.maxBytes,
            isCancelled: isSuperseded,
            yieldSlice: env.yieldSlice,
            extracted,
          });
        }
      } else {
        result = await serializeLargeClipboardInSlices(shapes, copiedAt, {
          fontsJson,
          maxBytes: env.maxBytes,
          isCancelled: isSuperseded,
          yieldSlice: env.yieldSlice,
        });
      }

      if (result.kind === "cancelled" || isSuperseded()) {
        job.abort("superseded");
        return;
      }
      if (result.kind === "tooLarge") {
        if (!aborted) {
          aborted = true;
          if (generation === activeGeneration && env.hasFocus()) {
            wroteTombstone = true;
            writeTombstone(copiedAt, env, options?.writeSelectionFallback);
          }
          rejectBlob(new Error("Clipboard payload exceeded system limit"));
        }
        return;
      }

      // Final synchronous freshness gate right before committing the Blob to ClipboardItem.
      if (isSuperseded()) {
        job.abort("superseded");
        return;
      }
      job.phase = "committing";
      if (ownLargeCopy && ownLargeCopy.copiedAt === copiedAt) {
        ownLargeCopy.ignoreSelfChangeUntil = Math.max(ownLargeCopy.ignoreSelfChangeUntil, env.now() + SELF_CLIPBOARD_CHANGE_GRACE_MS);
      }
      resolveBlob(result.blob);
    })();

    return outcomePromise;
  };

  const notifyExternalCopy = (copiedAt?: number) => {
    if (typeof copiedAt === "number" && Number.isFinite(copiedAt) && copiedAt > remoteLatestCopiedAt) {
      remoteLatestCopiedAt = copiedAt;
    }
    if (pendingWrite && (copiedAt === undefined || copiedAt > pendingWrite.copiedAt)) {
      activeGeneration += 1;
      abortPending("superseded-by-external-tab");
    }
    if (ownLargeCopy && (copiedAt === undefined || copiedAt > ownLargeCopy.copiedAt)) {
      ownLargeCopy.untouched = false;
    }
  };

  const notifyDocumentCopyOrCut = () => {
    if (runningSelectionFallback) return;
    activeGeneration += 1;
    abortPending("superseded-by-document-copy");
    if (ownLargeCopy) ownLargeCopy.untouched = false;
  };

  const notifyFocusLoss = () => {
    if (ownLargeCopy) ownLargeCopy.untouched = false;
  };

  const notifyClipboardChange = () => {
    const env = getEnv();
    // If a large build is still running (we haven't resolved blobPromise yet!), ANY clipboardchange
    // must come from another program or another tab -> abort immediately so we never overwrite it!
    if (pendingWrite && pendingWrite.phase === "building") {
      activeGeneration += 1;
      abortPending("superseded-by-clipboardchange");
      if (ownLargeCopy) ownLargeCopy.untouched = false;
      return;
    }
    // While our own write is committing or within its brief focused grace window, ignore our own change event.
    const isOwnCommit = Boolean(
      (pendingWrite && pendingWrite.phase === "committing")
      || (ownLargeCopy && env.hasFocus() && env.now() <= ownLargeCopy.ignoreSelfChangeUntil),
    );
    if (!isOwnCommit && ownLargeCopy) {
      ownLargeCopy.untouched = false;
    }
  };

  const setRunningSelectionFallback = (active: boolean) => {
    runningSelectionFallback = active;
  };

  const canSkipSystemClipboardRead = (localCopiedAt: number): boolean => {
    if (!(localCopiedAt > 0) || !ownLargeCopy) return false;
    return ownLargeCopy.untouched && localCopiedAt >= ownLargeCopy.copiedAt;
  };

  const markSystemClipboardChecked = (localCopiedAt: number, hadNewerSystemCopy: boolean) => {
    if (hadNewerSystemCopy) {
      if (ownLargeCopy) ownLargeCopy.untouched = false;
      return;
    }
    const env = getEnv();
    if (ownLargeCopy && localCopiedAt >= ownLargeCopy.copiedAt && env.hasFocus()) {
      ownLargeCopy.untouched = true;
    }
  };

  const dispose = () => {
    activeGeneration += 1;
    abortPending("disposed");
    terminateWorker();
    ownLargeCopy = null;
    if (globalCleanup) {
      globalCleanup();
      globalCleanup = null;
    }
  };

  return {
    onSmallCopy,
    writeLargeCopy,
    notifyExternalCopy,
    notifyDocumentCopyOrCut,
    notifyFocusLoss,
    notifyClipboardChange,
    setRunningSelectionFallback,
    canSkipSystemClipboardRead,
    markSystemClipboardChecked,
    dispose,
  };
}

export const defaultSystemClipboard = createSystemClipboardController();
