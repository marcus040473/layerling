import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { WorkplaneShape } from "@/types/layerling";
import {
  clipboardTextCouldBeNewer,
  decodeClipboardPayload,
  encodeClipboardPayload,
  encodeTooLargeClipboardMarker,
  exceedsClipboardTextLimit,
  LOCAL_CLIPBOARD_LIMIT,
  newestClipboard,
  nextClipboardCopiedAt,
  peekClipboardCopiedAt,
  SYSTEM_CLIPBOARD_LIMIT,
  SYSTEM_CLIPBOARD_PREFIX,
} from "@/lib/clipboardPayload";
import {
  CLIPBOARD_META_STORAGE_KEY,
  CLIPBOARD_PAYLOAD_STORE,
  CLIPBOARD_RESOURCES_STORE,
  createLargeClipboardController,
  packMeshFloatArray,
  unpackMeshFloatArray,
} from "@/lib/clipboardStore";
import {
  createSystemClipboardController,
  serializeLargeClipboardInSlices,
} from "@/lib/clipboardSystem";
import { canonicalizeShape, cloneWorkplaneShapesWithFreshIds, serializeShapesForSync } from "@/lib/workplaneShapes";
import { forEachShapeWorldPoint, meshForShape } from "@/lib/editorMeshCore";
import { pasteAtShift, pasteCenteringShift } from "@/lib/pasteCentering";
import { horizontalPlacementWorkplane, type PlacementWorkplane } from "@/lib/placementWorkplane";
import { objectResourceSignature, resourceSignatureCache } from "@/lib/resourceSignature";

/** Minimal in-memory Storage mock. */
function makeMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => [...data.keys()][index] ?? null,
    removeItem: (key: string) => { data.delete(key); },
    setItem: (key: string, value: string) => { data.set(key, String(value)); },
  };
}

/** Minimal BroadcastChannel bus connecting multiple simulated tabs. */
function makeChannelBus() {
  const channels = new Set<{ onmessage: ((ev: MessageEvent) => void) | null; closed: boolean }>();
  const createChannel = () => {
    const ch: {
      onmessage: ((ev: MessageEvent) => void) | null;
      closed: boolean;
      postMessage: (data: unknown) => void;
      close: () => void;
    } = {
      onmessage: null,
      closed: false,
      postMessage: (data: unknown) => {
        for (const peer of [...channels]) {
          if (peer !== ch && !peer.closed) {
            queueMicrotask(() => {
              if (!peer.closed) peer.onmessage?.({ data } as MessageEvent);
            });
          }
        }
      },
      close: () => {
        ch.closed = true;
        channels.delete(ch);
      },
    };
    channels.add(ch);
    return ch as unknown as BroadcastChannel;
  };
  return { createChannel };
}

/** Minimal in-memory IndexedDB mock supporting payload + resources stores, get/put/delete/clear/getAllKeys, open-without-create, and open counts. */
function makeFakeIndexedDb() {
  let exists = false;
  let openCalls = 0;
  const stores = new Map<string, Map<string, unknown>>();

  const makeRequest = <T>(run: () => T): IDBRequest<T> => {
    const req: { result?: T; error: unknown; onsuccess?: () => void; onerror?: () => void } = { error: null };
    queueMicrotask(() => {
      try {
        req.result = run();
        req.onsuccess?.();
      } catch (err) {
        req.error = err;
        req.onerror?.();
      }
    });
    return req as unknown as IDBRequest<T>;
  };

  const makeDb = () => ({
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      return {};
    },
    close: () => undefined,
    onversionchange: null as unknown,
    transaction: (_names: string | string[], _mode: string) => {
      let pending = 0;
      let aborted = false;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (aborted) tx.onabort?.();
        else tx.oncomplete?.();
      };
      const schedule = <T>(op: () => T): IDBRequest<T> => {
        pending += 1;
        const req: { result?: T; error: unknown; onsuccess?: () => void; onerror?: () => void } = { error: null };
        queueMicrotask(() => {
          if (aborted) {
            pending -= 1;
            if (pending === 0) finish();
            return;
          }
          try {
            req.result = op();
            req.onsuccess?.();
          } catch (err) {
            req.error = err;
            req.onerror?.();
          } finally {
            pending -= 1;
            if (pending === 0) queueMicrotask(() => { if (pending === 0) finish(); });
          }
        });
        return req as unknown as IDBRequest<T>;
      };
      const tx: {
        error: unknown;
        oncomplete?: () => void;
        onerror?: () => void;
        onabort?: () => void;
        abort: () => void;
        objectStore: (name: string) => unknown;
      } = {
        error: null,
        abort: () => {
          aborted = true;
          if (pending === 0) queueMicrotask(finish);
        },
        objectStore: (name: string) => {
          const map = stores.get(name)!;
          return {
            get: (key: string) => schedule(() => map.get(key)),
            put: (value: { id: string }) => schedule(() => { map.set(value.id, value); return value.id; }),
            delete: (key: string) => schedule(() => { map.delete(key); }),
            clear: () => schedule(() => { map.clear(); }),
            getAllKeys: () => schedule(() => [...map.keys()]),
          };
        },
      };
      return tx;
    },
  });

  const factory = {
    open: (_name: string, version?: number) => {
      openCalls += 1;
      const req: {
        result?: unknown;
        error: unknown;
        transaction: { abort: () => void } | null;
        onupgradeneeded?: () => void;
        onsuccess?: () => void;
        onerror?: () => void;
      } = { error: null, transaction: null };
      queueMicrotask(() => {
        const db = makeDb();
        req.result = db;
        if (!exists) {
          let upgradeAborted = false;
          req.transaction = { abort: () => { upgradeAborted = true; } };
          req.onupgradeneeded?.();
          req.transaction = null;
          if (upgradeAborted) {
            req.error = new Error("Aborted");
            req.onerror?.();
            return;
          }
          if (version !== undefined) exists = true;
        }
        req.onsuccess?.();
      });
      return req;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    stores,
    getOpenCalls: () => openCalls,
    resetOpenCalls: () => { openCalls = 0; },
    makeRequest,
  };
}

function makeMesh(triangles: number, withNormals = false, exactFloat32 = true, seed = 1): NonNullable<WorkplaneShape["importedMesh"]> {
  const positions = new Array<number>(triangles * 9);
  for (let i = 0; i < triangles; i += 1) {
    const base = i * 9;
    const x = exactFloat32 ? Math.fround((i % 37) * 0.5 + seed * 0.25) : (i % 37) / 3 + seed * 0.1;
    const y = exactFloat32 ? Math.fround(Math.floor(i / 37) * 0.25) : Math.floor(i / 37) / 7;
    const z = exactFloat32 ? Math.fround(((i * 5) % 29) * 0.5) : ((i * 5) % 29) / 11;
    positions[base] = x;
    positions[base + 1] = y;
    positions[base + 2] = z;
    positions[base + 3] = exactFloat32 ? Math.fround(x + 1) : x + 1 / 3;
    positions[base + 4] = y;
    positions[base + 5] = z;
    positions[base + 6] = x;
    positions[base + 7] = exactFloat32 ? Math.fround(y + 1) : y + 1 / 7;
    positions[base + 8] = exactFloat32 ? Math.fround(z + 0.5) : z + 1 / 9;
  }
  const normals = withNormals ? positions.map((_, idx) => (idx % 3 === 1 ? 1 : 0)) : undefined;
  return {
    positions,
    ...(normals ? { normals } : {}),
    baseWidth: 20,
    baseDepth: 20,
    baseHeight: 20,
    triangleCount: triangles,
    sourceFormat: "stl",
    assetId: `asset-${seed}`,
  };
}

function makeImportedShape(id: string, mesh: NonNullable<WorkplaneShape["importedMesh"]>, extra?: Partial<WorkplaneShape>): WorkplaneShape {
  return canonicalizeShape({
    id,
    name: `Import ${id}`,
    kind: "mesh",
    color: "#3b82f6",
    x: 10,
    z: -5,
    elevation: 2,
    width: 30,
    depth: 25,
    height: 18,
    size: 30,
    rotation: 0,
    importedMesh: mesh,
    ...extra,
  } as WorkplaneShape);
}

function bruteForcePasteCenteringShift(shapes: WorkplaneShape[], workplane: PlacementWorkplane) {
  const unit = (v: { x: number; y: number; z: number }) => {
    const length = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / length, y: v.y / length, z: v.z / length };
  };
  const xAxis = unit(workplane.xAxis);
  const yAxis = unit(workplane.normal);
  const zAxis = unit(workplane.zAxis);
  const origin = workplane.origin;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, minZ = Infinity, maxZ = -Infinity;
  shapes.forEach((shape) => {
    meshForShape(shape).vertices.forEach(([x, y, z]) => {
      const [dx, dy, dz] = [x - origin.x, y - origin.y, z - origin.z];
      const along = (axis: { x: number; y: number; z: number }) => dx * axis.x + dy * axis.y + dz * axis.z;
      const [px, py, pz] = [along(xAxis), along(yAxis), along(zAxis)];
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      minZ = Math.min(minZ, pz);
      maxZ = Math.max(maxZ, pz);
    });
  });
  if (![minX, maxX, minY, minZ, maxZ].every(Number.isFinite)) return null;
  const [moveX, moveY, moveZ] = [-(minX + maxX) / 2, -minY, -(minZ + maxZ) / 2];
  return {
    x: xAxis.x * moveX + yAxis.x * moveY + zAxis.x * moveZ,
    y: xAxis.y * moveX + yAxis.y * moveY + zAxis.y * moveZ,
    z: xAxis.z * moveX + yAxis.z * moveY + zAxis.z * moveZ,
  };
}

describe("GP58-26: fast clipboard payload helpers", () => {
  it("peeks copiedAt without JSON.parse and rejects stale/legacy text when in-memory copy is newer", () => {
    const encoded = encodeClipboardPayload('[{"name":"Huge"}]', 5000);
    expect(peekClipboardCopiedAt(encoded)).toBe(5000);
    expect(clipboardTextCouldBeNewer(encoded, 5000)).toBe(false);
    expect(clipboardTextCouldBeNewer(encoded, 5001)).toBe(false);
    expect(clipboardTextCouldBeNewer(encoded, 4999)).toBe(true);
    expect(clipboardTextCouldBeNewer(encoded, 0)).toBe(true);

    // Legacy unstamped array has copiedAt = 0
    expect(peekClipboardCopiedAt('[{"name":"old"}]')).toBe(0);
    expect(clipboardTextCouldBeNewer('[{"name":"old"}]', 1)).toBe(false);
    expect(clipboardTextCouldBeNewer('[{"name":"old"}]', 0)).toBe(true);

    // Arbitrary external text returns null from peek (safe fallback to decode -> null)
    expect(peekClipboardCopiedAt("plain clipboard text")).toBeNull();
  });

  it("issues strictly monotonic timestamps even within the same millisecond", () => {
    expect(nextClipboardCopiedAt(1000, 1000, 999)).toBe(1001);
    expect(nextClipboardCopiedAt(1000, 1050)).toBe(1051);
    expect(nextClipboardCopiedAt(2000, 1050)).toBe(2000);
  });

  it("detects large imports, nested group imports, and heavy paint strokes in O(1) without serializing", () => {
    const smallBox = canonicalizeShape({
      id: "b1", name: "Box", kind: "box", color: "#cc4444", x: 0, z: 0, elevation: 0, width: 20, depth: 20, height: 20, size: 20, rotation: 0,
    } as WorkplaneShape);
    expect(exceedsClipboardTextLimit([smallBox], LOCAL_CLIPBOARD_LIMIT)).toBe(false);

    // 100,000 triangles -> 900,000 coords * 16 = 14.4 MB > 1 MB
    const largeMesh = { positions: new Array(900_000) as number[] };
    expect(exceedsClipboardTextLimit([{ importedMesh: largeMesh }], LOCAL_CLIPBOARD_LIMIT)).toBe(true);
    expect(exceedsClipboardTextLimit([{ groupedShapes: [{ importedMesh: largeMesh }] }], LOCAL_CLIPBOARD_LIMIT)).toBe(true);
    expect(exceedsClipboardTextLimit([{ edgeTreatmentHistory: [{ before: { importedMesh: largeMesh } }] }], LOCAL_CLIPBOARD_LIMIT)).toBe(true);
    expect(exceedsClipboardTextLimit([{ paint: [{ faces: new Array(200_000) }] }], LOCAL_CLIPBOARD_LIMIT)).toBe(true);
  });
});

describe("GP58-26: binary mesh packing and cross-tab/reload IndexedDB clipboard", () => {
  it("packs float32-exact coordinates as Float32Array and non-float32 as Float64Array bit-for-bit", async () => {
    const f32Vals = [0, -0, 1.5, Math.fround(Math.PI), -42.25];
    const packed32 = await packMeshFloatArray(f32Vals, () => false, () => false, async () => undefined);
    expect(packed32).toBeInstanceOf(Float32Array);
    const unpacked32 = unpackMeshFloatArray(packed32!);
    expect(unpacked32.length).toBe(f32Vals.length);
    for (let i = 0; i < f32Vals.length; i += 1) expect(Object.is(unpacked32[i], f32Vals[i])).toBe(true);

    const f64Vals = [0, 1 / 3, 0.1 + 0.2, Math.PI];
    const packed64 = await packMeshFloatArray(f64Vals, () => false, () => false, async () => undefined);
    expect(packed64).toBeInstanceOf(Float64Array);
    const unpacked64 = unpackMeshFloatArray(packed64!);
    for (let i = 0; i < f64Vals.length; i += 1) expect(Object.is(unpacked64[i], f64Vals[i])).toBe(true);

    // Cancellation mid-pack returns null
    const cancelled = await packMeshFloatArray([1, 2, 3], () => false, () => true, async () => undefined);
    expect(cancelled).toBeNull();
  });

  it("shares across tabs with lazy read, preserves paint/groups/links/fonts, deduplicates meshes, and survives reload", async () => {
    const storage = makeMemoryStorage();
    const idb = makeFakeIndexedDb();
    const bus = makeChannelBus();

    const tab1 = createLargeClipboardController({
      indexedDB: idb.factory,
      localStorage: storage,
      createChannel: bus.createChannel,
      yieldSlice: () => Promise.resolve(),
    });
    const tab2 = createLargeClipboardController({
      indexedDB: idb.factory,
      localStorage: storage,
      createChannel: bus.createChannel,
      yieldSlice: () => Promise.resolve(),
    });

    const sharedMesh = makeMesh(400, true, true, 7);
    const lidMesh = makeMesh(120, false, false, 8);
    const body = makeImportedShape("body-1", sharedMesh, {
      paint: [{ mode: "circle", color: "#ef4444", size: [30, 18, 25], point: [1, 2, 3], normal: [0, 1, 0], diameter: 4 }],
    });
    const bodyCopySameMesh = makeImportedShape("body-2", sharedMesh, { x: 60 });
    const lid = makeImportedShape("lid-1", lidMesh, {
      lidFor: { body: "body-1", style: "flat", clearance: 0.2 } as WorkplaneShape["lidFor"],
      insertFor: { body: "body-1", clearance: 0.2 } as WorkplaneShape["insertFor"],
      surfaceFillOf: "body-1",
    });
    const grouped = canonicalizeShape({
      id: "grp-1", name: "Group", kind: "box", color: "#3b82f6", x: 0, z: 40, elevation: 0, width: 60, depth: 30, height: 20, size: 60, rotation: 0,
      groupOperation: "bundle",
      groupedShapes: [makeImportedShape("child-1", sharedMesh, { x: -10 })],
      groupedBaseWidth: 60, groupedBaseDepth: 30, groupedBaseHeight: 20,
    } as WorkplaneShape);
    const fonts = [{ id: "custom-font-1", name: "MyFont", typeface: { glyphs: {} } }];

    let tab2Notified = 0;
    const unsub = tab2.subscribe((meta) => {
      if (meta?.large) tab2Notified = meta.copiedAt;
    });

    const writeDone = tab1.scheduleWrite([body, bodyCopySameMesh, lid, grouped], 10_000, fonts);
    // Synchronously writes lightweight meta and notifies tab2 without reading IDB
    expect(storage.getItem(CLIPBOARD_META_STORAGE_KEY)).toContain("10000");
    expect(tab2.hasLargeCopy(0)).toBe(true);

    // Same-tab paste at minCopiedAt === 10000 skips IndexedDB completely!
    idb.resetOpenCalls();
    expect(await tab1.readIfNewer(10_000)).toBeNull();
    expect(idb.getOpenCalls()).toBe(0);

    expect(await writeDone).toBe(true);
    expect(tab2Notified).toBe(10_000);

    // Deduplication: body, bodyCopySameMesh, and grouped.child-1 all share `sharedMesh`, so only 2 resource records stored!
    expect(idb.stores.get(CLIPBOARD_RESOURCES_STORE)?.size).toBe(2);

    // Tab 2 reads lazily on paste and gets bit-for-bit identical meshes, links, paint, groups, and fonts
    const fromTab2 = await tab2.readIfNewer(0);
    expect(fromTab2).not.toBeNull();
    expect(fromTab2!.copiedAt).toBe(10_000);
    expect(fromTab2!.fonts).toEqual(fonts);
    expect(fromTab2!.shapes).toHaveLength(4);
    // Shared meshes within the same clipboard payload stay shared after hydration!
    expect(fromTab2!.shapes[0].importedMesh).toBe(fromTab2!.shapes[1].importedMesh);
    expect(fromTab2!.shapes[0].importedMesh).toBe(fromTab2!.shapes[3].groupedShapes![0].importedMesh);
    expect(fromTab2!.shapes[0].importedMesh!.positions).toEqual(sharedMesh.positions);
    expect(fromTab2!.shapes[0].importedMesh!.normals).toEqual(sharedMesh.normals);
    expect(fromTab2!.shapes[2].importedMesh!.positions).toEqual(lidMesh.positions);
    expect(fromTab2!.shapes[0].paint).toEqual(body.paint);
    expect(fromTab2!.shapes[2].lidFor).toEqual(lid.lidFor);
    expect(fromTab2!.shapes[2].insertFor).toEqual(lid.insertFor);
    expect(fromTab2!.shapes[2].surfaceFillOf).toBe("body-1");
    expect(fromTab2!.shapes[0].importedMesh!.storageResourceId).toBeUndefined();

    // Seeded resourceSignatureCache matches unseeded objectResourceSignature exactly
    const seededSig = resourceSignatureCache.get(fromTab2!.shapes[0].importedMesh!);
    expect(seededSig).toEqual(objectResourceSignature(sharedMesh));

    // When Tab 2 already has `sharedMesh` in its live scene, hydrating reuses the exact live reference!
    const fromTab2Reusing = await tab2.readIfNewer(0, [body]);
    expect(fromTab2Reusing!.shapes[0].importedMesh).toBe(sharedMesh);

    // Fresh IDs & cross-body link relinking on cloned paste preserve shared immutable mesh reference
    const pastedClones = cloneWorkplaneShapesWithFreshIds(fromTab2!.shapes, "paste");
    expect(pastedClones[0].id).not.toBe(body.id);
    expect(pastedClones[0].importedMesh).toBe(fromTab2!.shapes[0].importedMesh);
    expect(pastedClones[2].lidFor?.body).toBe(pastedClones[0].id);
    expect(pastedClones[2].insertFor?.body).toBe(pastedClones[0].id);
    expect(pastedClones[2].surfaceFillOf).toBe(pastedClones[0].id);

    // Reload simulation: brand new controller with empty memory still sees meta and hydrates from IDB
    const reloaded = createLargeClipboardController({
      indexedDB: idb.factory,
      localStorage: storage,
      createChannel: bus.createChannel,
      yieldSlice: () => Promise.resolve(),
    });
    expect(reloaded.hasLargeCopy(0)).toBe(true);
    const afterReload = await reloaded.readIfNewer(0);
    expect(afterReload?.copiedAt).toBe(10_000);
    expect(afterReload?.shapes[0].importedMesh?.positions).toEqual(sharedMesh.positions);

    // Replacing with a new large mesh prunes old unreferenced resources from IndexedDB
    const otherMesh = makeMesh(100, false, true, 99);
    expect(await tab1.scheduleWrite([makeImportedShape("other-1", otherMesh)], 20_000)).toBe(true);
    expect(idb.stores.get(CLIPBOARD_RESOURCES_STORE)?.size).toBe(1);

    // Copying a small shape clears IndexedDB payload + resources and removes meta
    await tab1.clearForSmallCopy(30_000);
    expect(storage.getItem(CLIPBOARD_META_STORAGE_KEY)).toBeNull();
    expect(idb.stores.get(CLIPBOARD_PAYLOAD_STORE)?.size).toBe(0);
    expect(idb.stores.get(CLIPBOARD_RESOURCES_STORE)?.size).toBe(0);
    expect(reloaded.hasLargeCopy(0)).toBe(false);

    unsub();
    tab1.dispose();
    tab2.dispose();
    reloaded.dispose();
  });

  it("cancels superseded chunked writes and never lets a stale write overwrite a newer copy", async () => {
    const storage = makeMemoryStorage();
    const idb = makeFakeIndexedDb();
    const bus = makeChannelBus();
    let releaseSlice!: () => void;
    let sliceWaits = 0;

    const ctrl = createLargeClipboardController({
      indexedDB: idb.factory,
      localStorage: storage,
      createChannel: bus.createChannel,
      yieldSlice: () => new Promise<void>((r) => {
        sliceWaits += 1;
        releaseSlice = r;
      }),
    });

    const first = makeImportedShape("first", makeMesh(60_000, false, true, 1));
    const second = makeImportedShape("second", makeMesh(100, false, true, 2));
    const p1 = ctrl.scheduleWrite([first], 100);
    // Start a newer copy right away -> supersedes p1
    const p2 = ctrl.scheduleWrite([second], 200);
    if (sliceWaits > 0) releaseSlice();
    expect(await p1).toBe(false);
    expect(await p2).toBe(true);

    const stored = await ctrl.readIfNewer(0);
    expect(stored?.copiedAt).toBe(200);
    expect(stored?.shapes[0].id).toBe("second");
    ctrl.dispose();
  });
});

describe("GP58-26: exact pasteCenteringShift / pasteAtShift fast-paths", () => {
  it("matches meshForShape brute-force oracle for unturned, rotated, mirrored, resized imports and bundles on base and tilted workplanes", () => {
    const baseWp = horizontalPlacementWorkplane();
    const tiltedWp: PlacementWorkplane = {
      origin: { x: 12, y: 7, z: -9 },
      normal: { x: 0.3, y: 0.8, z: 0.5 },
      xAxis: { x: 0.9, y: -0.4, z: 0.1 },
      zAxis: { x: 0.1, y: 0.2, z: -0.95 },
    };
    const plateSpot = { ...baseWp, origin: { x: 33.4, y: 0, z: -18.7 }, onPlate: true };

    const plain = makeImportedShape("p1", makeMesh(200, false, true, 11));
    const rotatedMirrored = makeImportedShape("p2", makeMesh(200, false, true, 12), {
      x: -22, z: 17, elevation: 5, width: 44, depth: 19, height: 31, rotation: 37, rotationX: 15, rotationZ: -25, mirrorX: true, mirrorZ: true,
    });
    const childA = makeImportedShape("cA", makeMesh(150, false, true, 13), { x: -15, z: 5, elevation: 0 });
    const childB = makeImportedShape("cB", makeMesh(150, false, true, 14), { x: 20, z: -8, elevation: 4, rotation: 45 });
    const holeChild = makeImportedShape("cH", makeMesh(50, false, true, 15), { x: 80, z: 80, hole: true });
    const unturnedBundle = canonicalizeShape({
      id: "b-unturned", name: "Bundle", kind: "box", color: "#3b82f6",
      x: 15, z: -10, elevation: 3, width: 90, depth: 50, height: 40, size: 90, rotation: 0, mirrorX: true,
      groupOperation: "bundle",
      groupedShapes: [childA, childB, holeChild],
      groupedBaseWidth: 70, groupedBaseDepth: 40, groupedBaseHeight: 25,
    } as WorkplaneShape);
    const turnedBundle = canonicalizeShape({
      ...unturnedBundle,
      id: "b-turned",
      rotation: 30,
      rotationX: 12,
      mirrorY: true,
    } as WorkplaneShape);
    const smallBox = canonicalizeShape({
      id: "sb", name: "Box", kind: "box", color: "#cc4444", x: -40, z: 25, elevation: 1, width: 14, depth: 10, height: 12, size: 14, rotation: 20,
    } as WorkplaneShape);

    const cases: WorkplaneShape[][] = [
      [plain],
      [rotatedMirrored],
      [plain, rotatedMirrored, smallBox],
      [unturnedBundle],
      [turnedBundle],
      [unturnedBundle, turnedBundle, plain],
    ];

    for (const shapes of cases) {
      for (const wp of [baseWp, tiltedWp]) {
        const fast = pasteCenteringShift(shapes, wp);
        const oracle = bruteForcePasteCenteringShift(shapes, wp);
        expect(fast).not.toBeNull();
        expect(fast!.x).toBeCloseTo(oracle!.x, 10);
        expect(fast!.y).toBeCloseTo(oracle!.y, 10);
        expect(fast!.z).toBeCloseTo(oracle!.z, 10);
      }
      const fastAt = pasteAtShift(shapes, plateSpot, 1, { x: 0, z: 0 });
      const oracleShift = bruteForcePasteCenteringShift(shapes, plateSpot)!;
      expect(fastAt!.x).toBeCloseTo(Math.round(oracleShift.x), 6);
      expect(fastAt!.y).toBeCloseTo(oracleShift.y, 10);
      expect(fastAt!.z).toBeCloseTo(Math.round(oracleShift.z), 6);
    }

    // Verify zero-alloc streaming visits exact same vertex count as meshForShape for bundles
    let streamed = 0;
    forEachShapeWorldPoint(turnedBundle, () => { streamed += 1; });
    expect(streamed).toBe(meshForShape(turnedBundle).vertices.length);
  });

  it("uses cached O(1) bounds on base workplane without re-reading raw imported positions", () => {
    const raw = makeMesh(500, false, true, 21);
    let reads = 0;
    const watchedPositions = new Proxy(raw.positions, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && /^\d+$/.test(prop)) reads += 1;
        return Reflect.get(target, prop, receiver);
      },
    });
    const mesh = { ...raw, positions: watchedPositions };
    const shape = makeImportedShape("watched", mesh);
    const wp = horizontalPlacementWorkplane();
    // First call populates WeakMap raw box cache
    pasteCenteringShift([shape], wp);
    const readsAfterWarm = reads;
    // Second call (e.g. on pasted clone sharing the same importedMesh!) reads 0 vertex coordinates
    const [clone] = cloneWorkplaneShapesWithFreshIds([shape], "paste");
    pasteCenteringShift([clone], wp);
    expect(reads).toBe(readsAfterWarm);
  });
});

describe("GP58-26 Runde 2: async system clipboard, race guards, fast-skip, and tombstone markers", () => {
  it("produces byte-for-byte identical LAYERLING/1 JSON to serializeShapesForSync for Float32, Float64, groups, fonts, and shape batches", async () => {
    const f32Mesh = makeMesh(1_400, true, true, 1); // 12,600 floats (> EXTRACT_ARRAY_MIN_LENGTH)
    const f64Mesh = makeMesh(1_400, false, false, 2); // Float64 precision
    const s1 = makeImportedShape("s1", f32Mesh, { x: 12.5, z: -4.25, rotation: 45 });
    const s2 = makeImportedShape("s2", f64Mesh, { x: -8, z: 14 });
    const grouped: WorkplaneShape = {
      ...s1,
      id: "grp-1",
      name: "Bundle",
      importedMesh: undefined,
      groupedShapes: [s1, s2],
    };
    const fonts = [{ name: "TestFont", dataUrl: "data:font/woff2;base64,AAAA" }];
    const fontsJson = JSON.stringify(fonts);

    const sliced = await serializeLargeClipboardInSlices([grouped, s1], 7777, {
      fontsJson,
      isCancelled: () => false,
      yieldSlice: () => Promise.resolve(),
    });
    expect(sliced.kind).toBe("blob");
    if (sliced.kind !== "blob") return;
    const expected = `${SYSTEM_CLIPBOARD_PREFIX}${encodeClipboardPayload(serializeShapesForSync([grouped, s1]), 7777, fontsJson)}`;
    expect(await sliced.blob.text()).toBe(expected);

    // Large batch of small shapes (no importedMesh arrays)
    const manyBoxes = Array.from({ length: 95 }, (_, idx) => ({
      ...makeImportedShape(`b-${idx}`, makeMesh(1, false, true, idx)),
      importedMesh: undefined,
      kind: "box" as const,
    }));
    const batchSliced = await serializeLargeClipboardInSlices(manyBoxes, 8888, {
      isCancelled: () => false,
      yieldSlice: () => Promise.resolve(),
    });
    expect(batchSliced.kind).toBe("blob");
    if (batchSliced.kind !== "blob") return;
    const expectedBatch = `${SYSTEM_CLIPBOARD_PREFIX}${encodeClipboardPayload(serializeShapesForSync(manyBoxes), 8888)}`;
    expect(await batchSliced.blob.text()).toBe(expectedBatch);
  });

  it("calls navigator.clipboard.write synchronously inside the user gesture with a ClipboardItem Promise and resolves to valid text", async () => {
    const mesh = makeMesh(1_500, false, true, 3); // 13,500 floats
    const shape = makeImportedShape("large-1", mesh);
    const writes: Array<Promise<Blob>> = [];
    let syncCalled = false;

    const controller = createSystemClipboardController({
      attachGlobalListeners: false,
      createWorker: null,
      localStorage: makeMemoryStorage(),
      createClipboardItem: (blobPromise) => ({ blobPromise } as unknown as ClipboardItem),
      writeClipboardItems: (items) => {
        syncCalled = true;
        const p = (items[0] as unknown as { blobPromise: Promise<Blob> }).blobPromise;
        writes.push(p);
        return p.then(() => undefined);
      },
      writeClipboardText: async () => undefined,
    });

    const done = controller.writeLargeCopy([shape], 5000);
    // Must be called synchronously inside the gesture before any await
    expect(syncCalled).toBe(true);
    expect(writes).toHaveLength(1);
    expect(controller.canSkipSystemClipboardRead(5000)).toBe(true);

    expect(await done).toBe("written");
    const blob = await writes[0];
    const text = await blob.text();
    expect(text).toBe(`${SYSTEM_CLIPBOARD_PREFIX}${encodeClipboardPayload(serializeShapesForSync([shape]), 5000)}`);
    expect(controller.canSkipSystemClipboardRead(5000)).toBe(true);
    controller.dispose();
  });

  it("aborts a late-finishing older large copy when superseded by a newer small copy, newer large copy, document copy, other tab, or external clipboardchange", async () => {
    const mesh = makeMesh(1_500, false, true, 4);
    const shape = makeImportedShape("slow-1", mesh);

    const runAbortScenario = async (trigger: (ctrl: ReturnType<typeof createSystemClipboardController>, storage: Storage) => void) => {
      const storage = makeMemoryStorage();
      let releaseSlice!: () => void;
      const sliceGate = new Promise<void>((r) => { releaseSlice = r; });
      let blobResolved = false;
      let blobRejected = false;
      const tombstones: string[] = [];

      const ctrl = createSystemClipboardController({
        attachGlobalListeners: false,
        createWorker: null,
        localStorage: storage,
        yieldSlice: () => sliceGate,
        createClipboardItem: (blobPromise) => ({ blobPromise } as unknown as ClipboardItem),
        writeClipboardItems: (items) => {
          const p = (items[0] as unknown as { blobPromise: Promise<Blob> }).blobPromise;
          return p.then(
            () => { blobResolved = true; },
            (err) => { blobRejected = true; throw err; },
          );
        },
        writeClipboardText: async (text) => { tombstones.push(text); },
      });

      const outcome = ctrl.writeLargeCopy([shape], 1000);
      trigger(ctrl, storage);
      releaseSlice();
      expect(await outcome).toBe("aborted");
      expect(blobResolved).toBe(false);
      expect(blobRejected).toBe(true);
      expect(tombstones).toHaveLength(0);
      ctrl.dispose();
    };

    // 1. Newer small copy in same tab
    await runAbortScenario((ctrl) => ctrl.onSmallCopy(1001));
    // 2. Newer large copy in same tab
    await runAbortScenario((ctrl) => { void ctrl.writeLargeCopy([shape], 1002); });
    // 3. Non-shape copy/cut in document (e.g. input field)
    await runAbortScenario((ctrl) => ctrl.notifyDocumentCopyOrCut());
    // 4. External program changed OS clipboard (clipboardchange while building)
    await runAbortScenario((ctrl) => ctrl.notifyClipboardChange());
    // 5. Another tab announced a newer copy via BroadcastChannel
    await runAbortScenario((ctrl) => ctrl.notifyExternalCopy(1005));
    // 6. Another tab wrote a newer copy to localStorage before ours finished
    await runAbortScenario((_ctrl, storage) => {
      storage.setItem(CLIPBOARD_META_STORAGE_KEY, JSON.stringify({ copiedAt: 1009, large: true }));
    });
  });

  it("ignores self-triggered copy during selection fallback and self clipboardchange during commit, but invalidates fast-skip on blur or external change", async () => {
    const mesh = makeMesh(1_500, false, true, 5);
    const shape = makeImportedShape("fast-skip", mesh);
    let nowMs = 10_000;
    let focused = true;

    const ctrl = createSystemClipboardController({
      attachGlobalListeners: false,
      createWorker: null,
      localStorage: makeMemoryStorage(),
      now: () => nowMs,
      hasFocus: () => focused,
      createClipboardItem: (blobPromise) => ({ blobPromise } as unknown as ClipboardItem),
      writeClipboardItems: (items) => (items[0] as unknown as { blobPromise: Promise<Blob> }).blobPromise.then(() => undefined),
      writeClipboardText: async () => undefined,
    });

    const outcome = ctrl.writeLargeCopy([shape], 2000);
    // Selection fallback guard must not abort or invalidate
    ctrl.setRunningSelectionFallback(true);
    ctrl.notifyDocumentCopyOrCut();
    ctrl.setRunningSelectionFallback(false);
    expect(ctrl.canSkipSystemClipboardRead(2000)).toBe(true);

    expect(await outcome).toBe("written");
    // Self-triggered clipboardchange right after commit while focused keeps fast-skip armed
    nowMs += 50;
    ctrl.notifyClipboardChange();
    expect(ctrl.canSkipSystemClipboardRead(2000)).toBe(true);

    // After grace period, an external clipboardchange disables fast-skip
    nowMs += 1_000;
    ctrl.notifyClipboardChange();
    expect(ctrl.canSkipSystemClipboardRead(2000)).toBe(false);

    // After checking system clipboard while focused and finding no newer copy, fast-skip re-arms
    ctrl.markSystemClipboardChecked(2000, false);
    expect(ctrl.canSkipSystemClipboardRead(2000)).toBe(true);

    // Losing focus (switching to another browser/app) disables fast-skip
    focused = false;
    ctrl.notifyFocusLoss();
    expect(ctrl.canSkipSystemClipboardRead(2000)).toBe(false);

    // Returning focus and verifying system clipboard has nothing newer re-arms fast-skip
    focused = true;
    ctrl.markSystemClipboardChecked(2000, false);
    expect(ctrl.canSkipSystemClipboardRead(2000)).toBe(true);
    ctrl.dispose();
  });

  it("writes a tiny tooLarge tombstone marker above SYSTEM_CLIPBOARD_LIMIT or when ClipboardItem is unsupported, preventing stale cross-browser paste", async () => {
    const mesh = makeMesh(1_500, false, true, 6);
    const shape = makeImportedShape("huge-over-limit", mesh);
    const writtenTexts: string[] = [];
    const selectionTexts: string[] = [];

    // Case 1: exceeds maxBytes ceiling
    const overLimitCtrl = createSystemClipboardController({
      attachGlobalListeners: false,
      createWorker: null,
      maxBytes: 1_000, // small ceiling for test
      localStorage: makeMemoryStorage(),
      createClipboardItem: (blobPromise) => ({ blobPromise } as unknown as ClipboardItem),
      writeClipboardItems: async () => undefined,
      writeClipboardText: async (text) => { writtenTexts.push(text); },
    });
    expect(await overLimitCtrl.writeLargeCopy([shape], 3000)).toBe("tombstone");
    expect(writtenTexts).toHaveLength(1);
    expect(writtenTexts[0]).toBe(`${SYSTEM_CLIPBOARD_PREFIX}${encodeTooLargeClipboardMarker(3000)}`);
    overLimitCtrl.dispose();

    // Case 2: browser lacks ClipboardItem & navigator.clipboard.writeText -> falls back to tiny selection-field tombstone
    const noApiCtrl = createSystemClipboardController({
      attachGlobalListeners: false,
      createWorker: null,
      localStorage: makeMemoryStorage(),
      createClipboardItem: null,
      writeClipboardItems: null,
      writeClipboardText: null,
      writeSelectionFallback: (text) => { selectionTexts.push(text); },
    });
    expect(await noApiCtrl.writeLargeCopy([shape], 3001)).toBe("tombstone");
    expect(selectionTexts).toHaveLength(1);
    expect(selectionTexts[0]).toBe(`${SYSTEM_CLIPBOARD_PREFIX}${encodeTooLargeClipboardMarker(3001)}`);
    noApiCtrl.dispose();

    // Decoding the tombstone:
    const decoded = decodeClipboardPayload(encodeTooLargeClipboardMarker(3000));
    expect(decoded).toEqual({ copiedAt: 3000, shapes: [], tooLarge: true });
    // Same-browser tab (has IndexedDB payload at copiedAt=3000) still picks its IndexedDB shapes
    const sameBrowserIdb = { copiedAt: 3000, shapes: [shape] };
    expect(decoded!.tooLarge && decoded!.copiedAt > sameBrowserIdb.copiedAt).toBe(false);
    expect(newestClipboard([sameBrowserIdb, decoded])?.shapes).toEqual([shape]);
    // Other browser (only had older copiedAt=1000) sees tooLarge with 3000 > 1000 -> refuses stale paste
    const otherBrowserOld = { copiedAt: 1000, shapes: [{ id: "old-box" }] };
    expect(decoded!.tooLarge && decoded!.copiedAt > otherBrowserOld.copiedAt).toBe(true);
    // And an older Layerling build (ignoring `tooLarge`) sees `shapes: []` so fresh browser pastes nothing
    expect(newestClipboard([decoded])).toBeNull();
    // SYSTEM_CLIPBOARD_LIMIT covers 300k tris (~48 MB) and 300k+normals (~96 MB)
    expect(SYSTEM_CLIPBOARD_LIMIT).toBeGreaterThanOrEqual(120_000_000);
  });

  it("wires async system clipboard, small-copy abort, fast-skip, and tombstone blocking into LayerlingEditor", () => {
    const src = readFileSync(resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    const writeStart = src.indexOf("function writeSharedClipboard(");
    const writeEnd = src.indexOf("/** A key ring hole", writeStart);
    expect(writeStart).toBeGreaterThan(-1);
    expect(writeEnd).toBeGreaterThan(writeStart);
    const body = src.slice(writeStart, writeEnd);
    expect(body).toContain("exceedsClipboardTextLimit(shapes, LOCAL_CLIPBOARD_LIMIT)");
    expect(body).toContain("defaultLargeClipboard.scheduleWrite(");
    expect(body).toContain("defaultSystemClipboard.writeLargeCopy(");
    expect(body).toContain("defaultSystemClipboard.onSmallCopy(");
    expect(body).toContain("defaultLargeClipboard.clearForSmallCopy(");
    // Large path returns before synchronous serializeShapesForSync and navigator.clipboard.writeText
    expect(body.indexOf("exceedsClipboardTextLimit")).toBeLessThan(body.indexOf("serializeShapesForSync"));
    expect(body.indexOf("persistLarge();")).toBeLessThan(body.indexOf("navigator.clipboard?.writeText"));
    // Fast-skip and tombstone handling in paste paths
    expect(src).toContain("defaultSystemClipboard.canSkipSystemClipboardRead(");
    expect(src).toContain("system?.tooLarge && system.copiedAt > afterShared");
  });
});
