import { describe, expect, it } from "vitest";
import { hollowBoxHasFollowingParts, partsLaidOver, partsOverlayKeepingBody, type PartsRemade } from "@/lib/drawerRebuild";
import { keepListFolders } from "@/lib/listFolders";
import { carryPreservedShapeMetadata } from "@/lib/shapeMetadataCarry";
import { canonicalizeShape, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

function makeBox(id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color: "#3b82f6",
    x: 0,
    z: 0,
    elevation: 0,
    size: 60,
    width: 60,
    depth: 40,
    height: 30,
    rotation: 0,
    ...extra,
  });
}

function makeHollow(id: string, dividers?: Record<string, unknown>): WorkplaneShape {
  const base = makeBox(id);
  const feature = { kind: "shell" as const, amount: 2, edgeCount: 0, openings: "top" as const, ...(dividers ? { shellDividers: dividers } : {}) };
  return canonicalizeShape({
    ...base,
    kind: "mesh",
    edgeTreatments: [feature],
    edgeTreatmentHistory: [{
      id: `${id}-h`,
      createdAt: 1,
      feature,
      before: base,
      appliedFrame: { x: 0, z: 0, elevation: 0, width: 60, depth: 40, height: 30, rotation: 0, rotationX: 0, rotationZ: 0, mirrorX: false, mirrorY: false, mirrorZ: false },
    }],
    importedMesh: {
      positions: [-30, 0, -20, 30, 0, -20, 0, 30, 20],
      baseWidth: 60,
      baseDepth: 40,
      baseHeight: 30,
      triangleCount: 1,
      sourceFormat: "json",
    },
  } as unknown as WorkplaneShape);
}

describe("Audit gp58-04: textured hollow resize remakes lids and plain inserts, and remade inserts keep metadata", () => {
  it("detects lids and plain (non-drawer) loose inserts on a resized hollow box", () => {
    const plainHollow = makeHollow("box-1");
    const lid = makeBox("box-1-lid", { x: 80, lidFor: { body: "box-1", options: { type: "cap" } } });
    expect(hollowBoxHasFollowingParts([plainHollow], plainHollow)).toBe(false);
    expect(hollowBoxHasFollowingParts([plainHollow, lid], plainHollow)).toBe(true);

    // Non-drawer divider insert (no rails/front -> mustFit is false) must still be remade.
    const dividedHollow = makeHollow("box-2", { x: 2, z: 1, insert: true });
    const insert = makeBox("box-2-insert", { x: 80, insertFor: { body: "box-2" } });
    expect(hollowBoxHasFollowingParts([dividedHollow, insert], dividedHollow)).toBe(true);
    expect(hollowBoxHasFollowingParts([dividedHollow], dividedHollow)).toBe(true);
  });

  it("overlays remade lid and insert onto the scene without overwriting the newly textured box", () => {
    const box = makeHollow("box-1");
    const oldLid = makeBox("box-1-lid", { x: 80, width: 60, lidFor: { body: "box-1", options: { type: "cap" } } });
    const oldInsert = makeBox("box-1-insert", { x: 160, width: 54, insertFor: { body: "box-1" } });

    const before = [box, oldLid, oldInsert];
    const remadeBoxWithMagnets = makeBox("box-1", { width: 80, name: "UntexturedWithMagnets" });
    const remadeLid = makeBox("box-1-lid", { x: 100, width: 80, lidFor: { body: "box-1", options: { type: "cap" } } });
    const remadeInsert = makeBox("box-1-insert", { x: 200, width: 74, insertFor: { body: "box-1" } });
    const textured = makeBox("box-1", { width: 80, name: "TexturedBox" });

    const parts: PartsRemade = {
      shapes: [remadeBoxWithMagnets, remadeLid, remadeInsert],
      remade: 1,
      failed: null,
      insert: "remade",
      insertFailed: null,
    };

    const overlay = partsOverlayKeepingBody("box-1", box, before, parts);
    expect(overlay).toBeDefined();

    // replaceRebuiltShape replaces box-1 with `textured`, then applies partsLaidOver.
    const afterOverlay = partsLaidOver([textured, oldLid, oldInsert], overlay!.before, overlay!.after);
    expect(afterOverlay.find((shape) => shape.id === "box-1")?.name).toBe("TexturedBox");
    expect(shapeWidth(afterOverlay.find((shape) => shape.id === "box-1-lid")!)).toBe(80);
    expect(shapeWidth(afterOverlay.find((shape) => shape.id === "box-1-insert")!)).toBe(74);
  });

  it("preserves listFolder, finish, transparent, and nameTyped when remaking a loose insert under its old id", () => {
    const oldInsert = makeBox("box-1-insert", {
      name: "My Tray",
      nameTyped: true,
      listFolder: "Trays",
      finish: "silk",
      transparent: true,
      insertFor: { body: "box-1" },
    });
    const fresh = makeBox("fresh-insert", { width: 74, insertFor: { body: "box-1" } });
    const laid = canonicalizeShape(carryPreservedShapeMetadata(oldInsert, {
      ...fresh,
      id: oldInsert.id,
      name: oldInsert.name,
      color: oldInsert.color,
    }));

    expect(laid.listFolder).toBe("Trays");
    expect(laid.finish).toBe("silk");
    expect(laid.transparent).toBe(true);
    expect(laid.nameTyped).toBe(true);

    // commitShapes runs keepListFolders: because listFolder stayed "Trays", it is not stripped.
    const committed = keepListFolders([oldInsert], [laid]);
    expect(committed[0].listFolder).toBe("Trays");
  });
});
