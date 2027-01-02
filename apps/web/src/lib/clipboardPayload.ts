/*
 * What layerling puts on its clipboards. A copy lands in up to three places -
 * the tab itself, the browser's small local storage (for other tabs) and the
 * system clipboard (for other browsers) - and any of them can fail or be too
 * small for a large mesh. Each copy therefore carries the moment it was made,
 * and pasting takes the newest one: an older copy left behind somewhere can no
 * longer slip in instead of what was just copied.
 */

/** Above this a copy stays out of local storage: it holds only about 5 MB, which the project list needs too. */
export const LOCAL_CLIPBOARD_LIMIT = 1_000_000;

/**
 * Prefix written ahead of the JSON payload on the system clipboard so Layerling recognises its own
 * text across browsers, localhost/website origins, and the desktop app.
 */
export const SYSTEM_CLIPBOARD_PREFIX = "LAYERLING/1\n";

/**
 * Upper UTF-8 byte ceiling for writing a large copy's JSON text onto the OS system clipboard.
 * Chosen from headless Edge 159 measurements:
 * - 7,000 tris (~1.1 MB): ~1.2 ms main-thread pack, ~11 ms worker
 * - 100,000 tris (~15.9 MB): ~2.1 ms main-thread pack, ~100 ms worker
 * - 300,000 tris (~47.7 MB): ~6.1 ms main-thread pack, ~300 ms worker
 * - 300,000 tris + normals (~96 MB) / 500,000 tris (~79.5 MB): <= ~600 ms worker
 * - 1,000,000 tris (~159 MB): > 2.1 s worker, ~320 MB Win32 UTF-16 CF_UNICODETEXT + ~1 GB peak RAM
 * Capping at 128 MB keeps 300k-triangle (even with normals) and 500k-triangle copies working across
 * browsers and the desktop app while staying well under V8's 512 MiB string limit and sub-second
 * background latency. Larger copies stay in-tab + binary IndexedDB and write a tiny tombstone marker
 * to the system clipboard so an older Layerling copy is never pasted silently in another browser.
 */
export const SYSTEM_CLIPBOARD_LIMIT = 128_000_000;

/**
 * Whether a copy is also put through a hidden text field and the browser's copy command. That is
 * the way in for a page without the clipboard API, but selecting a huge text in a field takes
 * seconds and grows faster than the text: a copy of a mesh of 125,000 triangles froze the page for
 * nine seconds, one of 720,000 for minutes (#431). A copy above the limit is left to the clipboard
 * API, which writes without holding the page up; where there is none it stays in the tab.
 */
export function copyViaSelectionField(length: number, hasClipboardApi: boolean) {
  return !hasClipboardApi || length <= LOCAL_CLIPBOARD_LIMIT;
}

/**
 * `fonts`: the own fonts the copied text uses that another tab may not have (one embedded in an opened .lyl and never
 * stored in the browser), as the .lyl file carries them; without them a text pasted in another tab fell back to the
 * standard font.
 * `tooLarge`: set on a tiny tombstone marker written to the system clipboard when a newer copy exceeded
 * `SYSTEM_CLIPBOARD_LIMIT` (or the browser could not write it), so another browser does not silently paste an older
 * Layerling copy instead.
 */
export type ClipboardPayload<T> = { copiedAt: number; shapes: T[]; fonts?: unknown[]; tooLarge?: true };

/** The text for local storage and the system clipboard; `shapesJson` (and `fontsJson`) the already serialised arrays. */
export function encodeClipboardPayload(shapesJson: string, copiedAt: number, fontsJson?: string) {
  const fonts = fontsJson && fontsJson !== "[]" ? `,"fonts":${fontsJson}` : "";
  return `{"copiedAt":${Math.max(0, Math.floor(copiedAt))},"shapes":${shapesJson}${fonts}}`;
}

/**
 * Tiny system-clipboard tombstone written when a large copy cannot be placed on the OS clipboard.
 * Older Layerling builds see `shapes: []` (nothing to paste); current builds also recognise `tooLarge: true`
 * and refuse to fall back to an older in-tab copy in another browser.
 */
export function encodeTooLargeClipboardMarker(copiedAt: number): string {
  return `{"copiedAt":${Math.max(0, Math.floor(copiedAt))},"shapes":[],"tooLarge":true}`;
}

/** Reads what an earlier or current layerling wrote; a bare array (before stamps) counts as oldest. */
export function decodeClipboardPayload(text: string): ClipboardPayload<unknown> | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) return { copiedAt: 0, shapes: parsed };
    if (parsed && typeof parsed === "object") {
      const { copiedAt, shapes, fonts, tooLarge } = parsed as { copiedAt?: unknown; shapes?: unknown; fonts?: unknown; tooLarge?: unknown };
      if (Array.isArray(shapes)) {
        const stamp = typeof copiedAt === "number" && Number.isFinite(copiedAt) ? copiedAt : 0;
        const result: ClipboardPayload<unknown> = Array.isArray(fonts) && fonts.length ? { copiedAt: stamp, shapes, fonts } : { copiedAt: stamp, shapes };
        if (tooLarge === true && shapes.length === 0) result.tooLarge = true;
        return result;
      }
    }
  } catch {
    // not ours
  }
  return null;
}

/** The newest copy that holds something; on a tie the earlier candidate wins. */
export function newestClipboard<T>(candidates: Array<ClipboardPayload<T> | null | undefined>): ClipboardPayload<T> | null {
  let best: ClipboardPayload<T> | null = null;
  for (const candidate of candidates) {
    if (!candidate || candidate.shapes.length === 0) continue;
    if (!best || candidate.copiedAt > best.copiedAt) best = candidate;
  }
  return best;
}

/**
 * Reads only the `copiedAt` stamp from the start of a serialised clipboard payload without running `JSON.parse` on
 * megabytes of mesh coordinates. Returns `0` for a legacy bare-array payload, a finite non-negative integer when the
 * header names `copiedAt`, or `null` when the header does not match our encoding (caller may still fall back to full
 * decoding).
 */
export function peekClipboardCopiedAt(text: string): number | null {
  const head = text.slice(0, 96).trimStart();
  if (!head) return null;
  if (head[0] === "[") return 0;
  const match = /^\{\s*"copiedAt"\s*:\s*(\d+)/.exec(head);
  if (!match) return null;
  const stamp = Number(match[1]);
  return Number.isFinite(stamp) && stamp >= 0 ? stamp : null;
}

/**
 * Whether `text` may hold a copy strictly newer than `minCopiedAt`. When `false`, decoding can be skipped completely
 * because an in-memory copy is already at least as new.
 */
export function clipboardTextCouldBeNewer(text: string, minCopiedAt: number): boolean {
  if (!(minCopiedAt > 0)) return true;
  const stamp = peekClipboardCopiedAt(text);
  return stamp === null || stamp > minCopiedAt;
}

/** Strictly increasing timestamp for a new copy, even when two copies happen in the same millisecond. */
export function nextClipboardCopiedAt(now: number, ...known: Array<number | null | undefined>): number {
  let newest = 0;
  for (const stamp of known) {
    if (typeof stamp === "number" && Number.isFinite(stamp) && stamp > newest) newest = Math.floor(stamp);
  }
  const current = Number.isFinite(now) ? Math.max(0, Math.floor(now)) : 0;
  return Math.max(current, newest + 1);
}

type ShapeSizeLike = {
  importedMesh?: { positions?: readonly unknown[]; normals?: readonly unknown[]; brepStep?: string };
  cadBrep?: string;
  cadDisplayEdges?: readonly { points?: readonly unknown[] }[];
  imagePlate?: { dataUrl?: string };
  paint?: readonly { path?: readonly unknown[]; normals?: readonly unknown[]; diameters?: readonly unknown[]; outline?: readonly unknown[]; faces?: readonly unknown[] }[];
  sketchProfile?: { points?: readonly unknown[]; segments?: readonly unknown[]; images?: readonly { dataUrl?: string }[] };
  groupedShapes?: readonly ShapeSizeLike[];
  edgeTreatmentHistory?: readonly { before?: ShapeSizeLike }[];
};

/**
 * Conservative upper-bound estimate of how many characters `serializeShapesForSync(shapes)` would take, stopping as
 * soon as `limit` is exceeded so large imports (300k-1M triangles) are detected in O(1) without touching their arrays.
 */
export function exceedsClipboardTextLimit(shapes: readonly ShapeSizeLike[], limit = LOCAL_CLIPBOARD_LIMIT): boolean {
  let estimated = 64;
  const visit = (shape: ShapeSizeLike): boolean => {
    estimated += 480;
    if (estimated > limit) return true;
    const mesh = shape.importedMesh;
    if (mesh) {
      const coords = (mesh.positions?.length ?? 0) + (mesh.normals?.length ?? 0);
      estimated += coords * 16 + (mesh.brepStep?.length ?? 0) + 256;
      if (estimated > limit) return true;
    }
    if (shape.cadBrep) {
      estimated += shape.cadBrep.length;
      if (estimated > limit) return true;
    }
    if (shape.imagePlate?.dataUrl) {
      estimated += shape.imagePlate.dataUrl.length;
      if (estimated > limit) return true;
    }
    if (shape.cadDisplayEdges) {
      for (let i = 0; i < shape.cadDisplayEdges.length; i += 1) {
        estimated += (shape.cadDisplayEdges[i]?.points?.length ?? 0) * 12 + 32;
        if (estimated > limit) return true;
      }
    }
    if (shape.paint) {
      for (let i = 0; i < shape.paint.length; i += 1) {
        const stroke = shape.paint[i];
        estimated +=
          (stroke?.path?.length ?? 0) * 36
          + (stroke?.normals?.length ?? 0) * 36
          + (stroke?.diameters?.length ?? 0) * 10
          + (stroke?.outline?.length ?? 0) * 24
          + (stroke?.faces?.length ?? 0) * 8
          + 120;
        if (estimated > limit) return true;
      }
    }
    if (shape.sketchProfile) {
      estimated += (shape.sketchProfile.points?.length ?? 0) * 48 + (shape.sketchProfile.segments?.length ?? 0) * 96;
      if (shape.sketchProfile.images) {
        for (let i = 0; i < shape.sketchProfile.images.length; i += 1) {
          estimated += shape.sketchProfile.images[i]?.dataUrl?.length ?? 0;
          if (estimated > limit) return true;
        }
      }
      if (estimated > limit) return true;
    }
    if (shape.groupedShapes) {
      for (let i = 0; i < shape.groupedShapes.length; i += 1) {
        if (visit(shape.groupedShapes[i])) return true;
      }
    }
    if (shape.edgeTreatmentHistory) {
      for (let i = 0; i < shape.edgeTreatmentHistory.length; i += 1) {
        const before = shape.edgeTreatmentHistory[i]?.before;
        if (before && visit(before)) return true;
      }
    }
    return false;
  };
  for (let i = 0; i < shapes.length; i += 1) {
    if (visit(shapes[i])) return true;
  }
  return false;
}
