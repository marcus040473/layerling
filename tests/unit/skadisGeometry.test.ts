import { beforeAll, describe, expect, it } from "vitest";
import manifoldModule from "manifold-3d";
import * as THREE from "three";
import {
  createSkadisGeometry,
  DEFAULT_SKADIS_CLEARANCE,
  DEFAULT_SKADIS_PLATE,
  normalizeSkadisClearance,
  skadisBoxes,
  skadisDepthForPlate,
  skadisHookDepth,
  skadisLayout,
  skadisPlateThickness,
  SKADIS_BOARD_THICKNESS,
  SKADIS_PITCH,
  SKADIS_SLOT_HEIGHT,
  SKADIS_SLOT_WIDTH,
  DEFAULT_SKADIS_BOARD,
  DEFAULT_SKADIS_CORNER_RADIUS,
  DEFAULT_SKADIS_SPACER,
  MIN_SKADIS_WALL,
  normalizeSkadisBoard,
  normalizeSkadisFloor,
  normalizeSkadisPart,
  normalizeSkadisWall,
  SKADIS_BOSS_DIAMETER,
  skadisBoardLayout,
  skadisDepthForHolder,
  skadisHolderDepth,
  skadisSpacer,
} from "@/lib/skadisGeometry";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";
import { displayShapeName, libraryShapeAssets, makeShapeFromAsset, shapeAssetLabel, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { SHAPE_LIBRARY_SECTIONS } from "@/lib/shapeLibrarySections";
import { guideSectionForShape } from "@/lib/guideLinks";

/** Directed half-edges without a partner on a 1e-4 mm grid: holes in the surface. */
function openEdges(geometry: THREE.BufferGeometry) {
  const p = geometry.getAttribute("position").array as Float32Array;
  const key = (at: number) => `${Math.round(p[at] * 1e4)},${Math.round(p[at + 1] * 1e4)},${Math.round(p[at + 2] * 1e4)}`;
  const count = new Map<string, number>();
  for (let at = 0; at < p.length; at += 9) {
    const corners = [key(at), key(at + 3), key(at + 6)];
    if (new Set(corners).size < 3) continue;
    for (let i = 0; i < 3; i += 1) {
      const edge = `${corners[i]}|${corners[(i + 1) % 3]}`;
      count.set(edge, (count.get(edge) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const [edge, n] of count) {
    const [from, to] = edge.split("|");
    if ((count.get(`${to}|${from}`) ?? 0) !== n) open += 1;
  }
  return open;
}

/** The enclosed volume by the divergence theorem: positive when every face points outwards. */
function signedVolume(geometry: THREE.BufferGeometry) {
  const p = geometry.getAttribute("position").array as Float32Array;
  let volume = 0;
  for (let at = 0; at < p.length; at += 9) {
    const a = new THREE.Vector3(p[at], p[at + 1], p[at + 2]);
    const b = new THREE.Vector3(p[at + 3], p[at + 4], p[at + 5]);
    const c = new THREE.Vector3(p[at + 6], p[at + 7], p[at + 8]);
    volume += a.dot(b.cross(c)) / 6;
  }
  return volume;
}

const boxVolume = (box: ReturnType<typeof skadisBoxes>[number]) => (box.x1 - box.x0) * (box.y1 - box.y0) * (box.z1 - box.z0);

describe("Skådis hook (Discussion #1427)", () => {
  it("puts one hook in a 30 mm plate, one per 40 mm column in a wider one, and pegs every 40 mm below", () => {
    expect(skadisLayout(30, 30).columns).toEqual([0]);
    expect(skadisLayout(30, 30).pegRows).toEqual([]);
    expect(skadisLayout(80, 30).columns).toEqual([-20, 20]);
    expect(skadisLayout(124, 30).columns).toEqual([-40, 0, 40]);
    const tall = skadisLayout(30, 100);
    expect(tall.tabTop).toBeCloseTo(98);
    expect(tall.pegRows).toEqual([tall.tabBottom - SKADIS_PITCH, tall.tabBottom - 2 * SKADIS_PITCH]);
  });

  it("fits the board: tabs narrower than the slot, hook and lip shorter than it, the lip behind a 5 mm board", () => {
    const layout = skadisLayout(30, 30, DEFAULT_SKADIS_CLEARANCE);
    expect(layout.tabWidth).toBeCloseTo(SKADIS_SLOT_WIDTH - 2 * DEFAULT_SKADIS_CLEARANCE);
    const shape = { width: 30, height: 30, depth: skadisDepthForPlate(DEFAULT_SKADIS_PLATE), skadisClearance: DEFAULT_SKADIS_CLEARANCE };
    const [plate, tab, lip] = skadisBoxes(shape);
    expect(plate.z1 - plate.z0).toBeCloseTo(DEFAULT_SKADIS_PLATE);
    expect(tab.z1 - tab.z0).toBeCloseTo(SKADIS_BOARD_THICKNESS + 2 * DEFAULT_SKADIS_CLEARANCE);
    expect(tab.z1).toBeCloseTo(plate.z0);
    expect(lip.z1).toBeCloseTo(tab.z0);
    // Hook and lip pass the slot straight, even where its round ends narrow it at the tab's corners.
    const roundEnd = SKADIS_SLOT_WIDTH / 2;
    const usable = SKADIS_SLOT_HEIGHT - 2 * (roundEnd - Math.sqrt(roundEnd ** 2 - (layout.tabWidth / 2) ** 2));
    expect(lip.y1 - lip.y0).toBeLessThan(usable);
    // The lip reaches below the tab, behind the board.
    expect(lip.y0).toBeLessThan(tab.y0 - 3);
  });

  it("keeps its depth as plate and hooks together", () => {
    expect(skadisHookDepth(0.2)).toBeCloseTo(8.4);
    expect(skadisPlateThickness(skadisDepthForPlate(3.5, 0.3), 0.3)).toBeCloseTo(3.5);
    expect(skadisPlateThickness(2, 0.2)).toBe(1);
    expect(normalizeSkadisClearance(5)).toBe(1);
    expect(normalizeSkadisClearance(undefined)).toBe(DEFAULT_SKADIS_CLEARANCE);
  });

  it("is a closed body that fills its box exactly, its faces pointing out", () => {
    for (const [width, height] of [[30, 30], [84, 90], [5, 13]]) {
      const shape = { width, height, depth: skadisDepthForPlate(4), skadisClearance: 0.2 };
      const geometry = createSkadisGeometry(shape);
      expect(openEdges(geometry), `${width}x${height}`).toBe(0);
      const volume = skadisBoxes(shape).reduce((sum, box) => sum + boxVolume(box), 0);
      expect(signedVolume(geometry)).toBeCloseTo(volume, 1);
      const box = geometry.boundingBox!;
      expect(box.max.x - box.min.x).toBeCloseTo(width);
      expect(box.min.y).toBeCloseTo(0);
      expect(box.max.y).toBeCloseTo(height);
      expect(box.max.z - box.min.z).toBeCloseTo(shape.depth);
      expect(box.max.z + box.min.z).toBeCloseTo(0);
    }
  });

  it("comes from the library under Wall-System, with its own guide section", () => {
    const asset = toolbarShapeAssets.find((entry) => entry.id === "skadis");
    expect(asset?.kind).toBe("skadis");
    expect(SHAPE_LIBRARY_SECTIONS.find((section) => section.id === "wallSystem")?.shapes).toContain("skadis");
    const shape = makeShapeFromAsset(asset!, { x: 0, z: 0 });
    expect(shape.width).toBe(30);
    expect(shape.height).toBe(30);
    expect(shape.depth).toBeCloseTo(skadisDepthForPlate(DEFAULT_SKADIS_PLATE));
    expect(shape.skadisClearance).toBe(DEFAULT_SKADIS_CLEARANCE);
    expect(guideSectionForShape(shape)).toBe("skadis");
  });
});

describe("Skådis bin, cup and board", () => {
  beforeAll(async () => {
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
  });

  const holderShape = (part: "bin" | "cup", width: number, height: number, holder: number, extra: Partial<WorkplaneShape> = {}) => ({
    width,
    height,
    depth: skadisDepthForHolder(holder, DEFAULT_SKADIS_CLEARANCE),
    skadisClearance: DEFAULT_SKADIS_CLEARANCE,
    skadisPart: part,
    ...extra,
  });

  /** Triangles whose middle lies behind the plane z = at: the hooks behind a holder's back. */
  const trianglesBehind = (geometry: THREE.BufferGeometry, at: number) => {
    const p = geometry.getAttribute("position").array as Float32Array;
    let count = 0;
    for (let i = 0; i < p.length; i += 9) if ((p[i + 2] + p[i + 5] + p[i + 8]) / 3 < at - 0.05) count += 1;
    return count;
  };

  it("builds a bin and a cup as closed bodies that fill their box, their back flat with the hooks behind it", () => {
    for (const shape of [holderShape("bin", 80, 50, 50), holderShape("bin", 124, 100, 30, { skadisCornerRadius: 0 }), holderShape("cup", 60, 90, 60), holderShape("cup", 40, 30, 70, { skadisFloor: 0 })]) {
      const geometry = createSkadisGeometry(shape);
      const label = `${shape.skadisPart} ${shape.width}x${shape.height}`;
      expect(openEdges(geometry), label).toBe(0);
      expect(signedVolume(geometry), label).toBeGreaterThan(0);
      const box = geometry.boundingBox!;
      expect(box.max.x - box.min.x, label).toBeCloseTo(shape.width, 1);
      expect(box.min.y, label).toBeCloseTo(0);
      expect(box.max.y, label).toBeCloseTo(shape.height);
      expect(box.max.z - box.min.z, label).toBeCloseTo(shape.depth, 1);
      expect(box.max.z + box.min.z, label).toBeCloseTo(0, 1);
    }
  });

  it("is hollow: a bin holds less than its box, a cup less than its round, an open cup less than a closed one", () => {
    const bin = holderShape("bin", 80, 50, 50);
    const binVolume = signedVolume(createSkadisGeometry(bin));
    expect(binVolume).toBeLessThan(80 * 50 * 50 * 0.4);
    expect(binVolume).toBeGreaterThan(80 * 50 * 50 - 76 * 48 * 46 - 1);
    // Its front corners are round: rounder ones take material off them.
    const square = signedVolume(createSkadisGeometry(holderShape("bin", 80, 50, 50, { skadisCornerRadius: 0 })));
    const round = signedVolume(createSkadisGeometry(holderShape("bin", 80, 50, 50, { skadisCornerRadius: 20 })));
    expect(round).toBeLessThan(square - 2 * (4 - Math.PI) * (20 * 20 - 18 * 18) / 4 * 48 * 0.5);
    const closed = signedVolume(createSkadisGeometry(holderShape("cup", 60, 90, 60)));
    const open = signedVolume(createSkadisGeometry(holderShape("cup", 60, 90, 60, { skadisFloor: 0 })));
    expect(closed).toBeLessThan(Math.PI * 30 * 30 * 90 * 0.4);
    expect(open).toBeLessThan(closed - Math.PI * 27 * 27 * 1.5);
  });

  it("grows hooks with its size instead of stretching them", () => {
    const back = (shape: ReturnType<typeof holderShape>) => shape.depth / 2 - skadisHolderDepth(shape.depth, DEFAULT_SKADIS_CLEARANCE);
    const narrow = holderShape("bin", 40, 30, 40);
    const wide = holderShape("bin", 124, 30, 40);
    const tall = holderShape("bin", 124, 110, 40);
    const hooks = (shape: ReturnType<typeof holderShape>) => trianglesBehind(createSkadisGeometry(shape), back(shape));
    expect(skadisLayout(40, 30).columns.length).toBe(1);
    expect(skadisLayout(124, 30).columns.length).toBe(3);
    expect(hooks(wide)).toBeCloseTo(3 * hooks(narrow), -1);
    expect(hooks(tall)).toBeGreaterThan(hooks(wide));
  });

  it("lays the board's slots in the Skådis pattern, with screw holes where a corner column has none", () => {
    const layout = skadisBoardLayout(200, 200, 0);
    const xs = [...new Set(layout.slots.map((slot) => slot.x))].sort((a, b) => a - b);
    expect(xs.length).toBe(10);
    expect(xs[1] - xs[0]).toBeCloseTo(20);
    expect(xs[0] + xs[xs.length - 1]).toBeCloseTo(0);
    // In each column the slots are 40 mm apart, and the column beside it is 20 mm higher or lower.
    const column = (x: number) => layout.slots.filter((slot) => slot.x === x).map((slot) => slot.y).sort((a, b) => a - b);
    expect(column(xs[0])[1] - column(xs[0])[0]).toBeCloseTo(40);
    expect(Math.abs(column(xs[1])[0] - column(xs[0])[0])).toBeCloseTo(20);
    // Every slot keeps its distance to the board's edges.
    for (const slot of layout.slots) {
      expect(Math.abs(slot.x) + SKADIS_SLOT_WIDTH / 2).toBeLessThanOrEqual(100 - 7.5 + 1e-6);
      expect(slot.y - SKADIS_SLOT_HEIGHT / 2).toBeGreaterThanOrEqual(7.5 - 1e-6);
    }
    // Four screw holes, each clear of every slot by more than its own radius.
    expect(layout.screws.length).toBe(4);
    for (const screw of layout.screws) {
      for (const slot of layout.slots) {
        const dx = Math.max(0, Math.abs(screw.x - slot.x) - SKADIS_SLOT_WIDTH / 2);
        const dy = Math.max(0, Math.abs(screw.y - slot.y) - SKADIS_SLOT_HEIGHT / 2);
        expect(Math.hypot(dx, dy)).toBeGreaterThan(SKADIS_BOSS_DIAMETER / 2);
      }
    }
    expect(skadisBoardLayout(200, 200, 0, false).screws).toEqual([]);
  });

  it("builds the board with its slots cut through and bosses behind, as deep as board and bosses", () => {
    const depth = DEFAULT_SKADIS_BOARD + DEFAULT_SKADIS_SPACER;
    const shape = { width: 120, height: 100, depth, skadisPart: "board" as const, skadisClearance: 0 };
    const geometry = createSkadisGeometry(shape);
    expect(openEdges(geometry)).toBe(0);
    const box = geometry.boundingBox!;
    expect(box.max.x - box.min.x).toBeCloseTo(120, 1);
    expect(box.max.y - box.min.y).toBeCloseTo(100, 1);
    expect(box.max.z - box.min.z).toBeCloseTo(depth, 1);
    const layout = skadisBoardLayout(120, 100, 0);
    const slotArea = layout.slots.length * (SKADIS_SLOT_WIDTH * SKADIS_SLOT_HEIGHT - (4 - Math.PI) * (SKADIS_SLOT_WIDTH / 2) ** 2);
    const plate = 120 * 100 - (4 - Math.PI) * DEFAULT_SKADIS_CORNER_RADIUS ** 2;
    const bosses = layout.screws.length * Math.PI * (SKADIS_BOSS_DIAMETER / 2) ** 2 * DEFAULT_SKADIS_SPACER;
    const expected = (plate - slotArea) * DEFAULT_SKADIS_BOARD + bosses;
    // Less the screw holes and their countersinks, a little.
    expect(signedVolume(geometry)).toBeLessThan(expected);
    expect(signedVolume(geometry)).toBeGreaterThan(expected - layout.screws.length * 400);
    const flat = createSkadisGeometry({ ...shape, depth: DEFAULT_SKADIS_BOARD, skadisScrewHoles: false });
    expect(flat.boundingBox!.max.z - flat.boundingBox!.min.z).toBeCloseTo(DEFAULT_SKADIS_BOARD, 1);
  });

  it("comes from the library right after the hook, each part in its own size and with more hooks the bigger it is", () => {
    const ids = libraryShapeAssets.map((asset) => asset.id);
    expect(ids.slice(ids.indexOf("skadis"), ids.indexOf("skadis") + 4)).toEqual(["skadis", "skadisBin", "skadisCup", "skadisBoard"]);
    // The hook, the box, the cup and the board have a section of their own, Wall-System, and nothing else is in it.
    expect(SHAPE_LIBRARY_SECTIONS.find((section) => section.id === "wallSystem")?.shapes).toEqual(["skadis", "skadisBin", "skadisCup", "skadisBoard"]);
    expect(SHAPE_LIBRARY_SECTIONS.find((section) => section.id === "systems")?.shapes).not.toEqual(expect.arrayContaining(["skadis"]));
    const make = (id: string) => makeShapeFromAsset(libraryShapeAssets.find((asset) => asset.id === id)!, { x: 0, z: 0 });
    const bin = make("skadisBin");
    expect(bin).toMatchObject({ kind: "skadis", skadisPart: "bin", width: 80, height: 50, skadisWall: 2, skadisFloor: 2, skadisCornerRadius: 5 });
    expect(skadisHolderDepth(bin.depth, bin.skadisClearance)).toBeCloseTo(50);
    const cup = make("skadisCup");
    expect(cup).toMatchObject({ kind: "skadis", skadisPart: "cup", width: 60, height: 90 });
    expect(skadisHolderDepth(cup.depth, cup.skadisClearance)).toBeCloseTo(60);
    const board = make("skadisBoard");
    expect(board).toMatchObject({ kind: "skadis", skadisPart: "board", width: 200, height: 200, skadisBoard: 5 });
    expect(board.depth).toBeCloseTo(DEFAULT_SKADIS_BOARD + DEFAULT_SKADIS_SPACER);
    expect(skadisSpacer(board)).toBeCloseTo(DEFAULT_SKADIS_SPACER);
    for (const shape of [bin, cup, board]) {
      expect(guideSectionForShape(shape)).toBe("skadis");
      expect(displayShapeName(shape)).toBe(shapeAssetLabel(libraryShapeAssets.find((asset) => asset.name === shape.name)!));
    }
    // The hook stays what it was.
    expect(make("skadis").skadisPart).toBeUndefined();
  });

  it("keeps its fields in range", () => {
    expect(normalizeSkadisPart("shelf")).toBe("hook");
    expect(normalizeSkadisPart("cup")).toBe("cup");
    expect(normalizeSkadisWall(0)).toBe(MIN_SKADIS_WALL);
    expect(normalizeSkadisFloor(0, "cup")).toBe(0);
    expect(normalizeSkadisFloor(0, "bin")).toBe(MIN_SKADIS_WALL);
    expect(normalizeSkadisBoard(50)).toBe(10);
    expect(skadisHolderDepth(skadisDepthForHolder(42, 0.3), 0.3)).toBeCloseTo(42);
    expect(skadisSpacer({ depth: 13, skadisBoard: 5 })).toBeCloseTo(8);
    expect(skadisSpacer({ depth: 13, skadisBoard: 5, skadisScrewHoles: false })).toBe(0);
  });
});
