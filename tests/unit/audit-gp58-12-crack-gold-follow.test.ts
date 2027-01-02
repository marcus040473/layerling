import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { partsLaidOver, partsOverlayKeepingBody, type PartsRemade } from "@/lib/drawerRebuild";
import { DEFAULT_SURFACE_TEXTURE } from "@/lib/surfaceTexture";
import {
  sceneWithSurfaceBody,
  surfaceTextureGoldShape,
  surfaceTextureInput,
  surfaceTextureResultShape,
  textureSurfacePositions,
  updatedSurfaceFillForRebuild,
} from "@/lib/surfaceTextureShape";
import { canonicalizeShape, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

function makeBox(id: string, width: number, depth = 40, height = 30, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color: "#3b82f6",
    x: 0,
    z: 0,
    elevation: 0,
    size: Math.max(width, depth),
    width,
    depth,
    height,
    rotation: 0,
    ...extra,
  });
}

const crackGoldSettings = {
  ...DEFAULT_SURFACE_TEXTURE,
  pattern: "cracks" as const,
  direction: "inward" as const,
  crackGold: true,
  crackStyle: "web" as const,
  crackStart: "anywhere" as const,
  crackLines: 4,
  crackLength: 80,
  crackWidth: 2,
  depth: 1.2,
  detail: "coarse" as const,
};

function makeCrackedBodyAndGold(base: WorkplaneShape) {
  const outcome = textureSurfacePositions(surfaceTextureInput(base), crackGoldSettings);
  expect(outcome.fill && outcome.fill.length >= 9).toBe(true);
  const body = surfaceTextureResultShape(base, base, outcome, crackGoldSettings, [], `${base.name} – Pattern`)!;
  const gold = surfaceTextureGoldShape(body, outcome.fill!, `${body.name} – Gold`)!;
  return { body, gold, fill: outcome.fill! };
}

describe("Audit gp58-12: crack gold filler (surfaceFillOf) follows hollow resize, lid change, and pattern change", () => {
  it("resizes gold in the same overlay step while preserving id, rename, recolour, hidden state, and folder", () => {
    const small = makeBox("box-1", 40, 40, 30);
    const { body: oldBody, gold: rawGold } = makeCrackedBodyAndGold(small);
    const customizedGold: WorkplaneShape = canonicalizeShape({
      ...rawGold,
      name: "My Kintsugi",
      nameTyped: true,
      color: "#c0c0c0",
      finish: "silk",
      transparent: true,
      hidden: true,
      listFolder: "Decor",
    });
    const other = makeBox("other", 20, 20, 20, { x: 80 });
    const sceneBefore = [oldBody, customizedGold, other];

    // Simulate resizing box-1 from 40 -> 70 mm and re-texturing it.
    const big = makeBox("box-1", 70, 40, 30);
    const { body: newBody, fill: newFill } = makeCrackedBodyAndGold(big);

    const fillUpdate = updatedSurfaceFillForRebuild(sceneBefore, oldBody.id, newBody, newFill, `${newBody.name} – Gold`);
    expect(fillUpdate.mode).toBe("update");
    if (fillUpdate.mode !== "update") throw new Error("expected update");

    const updatedGold = fillUpdate.gold;
    expect(updatedGold.id).toBe(customizedGold.id);
    expect(updatedGold.name).toBe("My Kintsugi");
    expect(updatedGold.nameTyped).toBe(true);
    expect(updatedGold.color).toBe("#c0c0c0");
    expect(updatedGold.finish).toBe("silk");
    expect(updatedGold.transparent).toBe(true);
    expect(updatedGold.hidden).toBe(true);
    expect(updatedGold.listFolder).toBe("Decor");
    expect(updatedGold.surfaceFillOf).toBe(oldBody.id);
    // Geometry grew with the resized box.
    expect(shapeWidth(updatedGold)).toBeGreaterThan(shapeWidth(customizedGold) + 10);

    // Apply via partsOverlayKeepingBody + partsLaidOver (the exact textured-hollow resize path in replaceRebuiltShape).
    const before = [big, customizedGold, other];
    const overlay = partsOverlayKeepingBody(oldBody.id, big, before, null, { existing: customizedGold, next: updatedGold });
    expect(overlay).toBeDefined();
    const afterScene = partsLaidOver([newBody, customizedGold, other], overlay!.before, overlay!.after);
    expect(afterScene).toHaveLength(3);
    expect(afterScene[0]).toBe(newBody);
    expect(afterScene[1].id).toBe(customizedGold.id);
    expect(shapeWidth(afterScene[1])).toBeCloseTo(shapeWidth(updatedGold), 4);
    expect(afterScene[1].name).toBe("My Kintsugi");
    expect(afterScene[1].color).toBe("#c0c0c0");
    expect(afterScene[1].hidden).toBe(true);
  });

  it("updates gold in place alongside remade lids in a single step", () => {
    const small = makeBox("box-1", 40, 40, 30);
    const { body: oldBody, gold } = makeCrackedBodyAndGold(small);
    const lid = makeBox("box-1-lid", 40, 40, 8, { x: 60, lidFor: { body: "box-1", options: { type: "cap" } } });
    const remadeLid = makeBox("box-1-lid", 70, 40, 8, { x: 90, lidFor: { body: "box-1", options: { type: "cap" } } });
    const big = makeBox("box-1", 70, 40, 30);
    const { body: newBody, fill: newFill } = makeCrackedBodyAndGold(big);

    const before = [big, gold, lid];
    const parts: PartsRemade = { shapes: [big, gold, remadeLid], remade: 1, failed: null, insert: null, insertFailed: null };
    const fillUpdate = updatedSurfaceFillForRebuild(before, oldBody.id, newBody, newFill, `${newBody.name} – Gold`);
    expect(fillUpdate.mode).toBe("update");
    if (fillUpdate.mode !== "update") throw new Error("expected update");

    const overlay = partsOverlayKeepingBody(oldBody.id, big, before, parts, { existing: fillUpdate.existing, next: fillUpdate.gold });
    const afterResize = partsLaidOver([newBody, gold, lid], overlay!.before, overlay!.after);
    expect(shapeWidth(afterResize.find((s) => s.id === "box-1-lid")!)).toBe(70);
    expect(shapeWidth(afterResize.find((s) => s.id === gold.id)!)).toBeGreaterThan(shapeWidth(gold) + 10);

    // Also verify sceneWithSurfaceBody (used by changeLid & texture updates) replaces gold in place.
    const ordered = [lid, gold, oldBody];
    const afterLidChange = sceneWithSurfaceBody(ordered, oldBody.id, newBody, fillUpdate.gold);
    expect(afterLidChange.map((s) => s.id)).toEqual([lid.id, gold.id, newBody.id]);
    expect(shapeWidth(afterLidChange[1])).toBeCloseTo(shapeWidth(fillUpdate.gold), 4);
  });

  it("never resurrects gold after the user deleted it", () => {
    const big = makeBox("box-1", 70, 40, 30);
    const { body: newBody, fill: newFill } = makeCrackedBodyAndGold(big);
    // Scene has no surfaceFillOf shape because the user deleted it.
    const fillUpdate = updatedSurfaceFillForRebuild([newBody], newBody.id, newBody, newFill, `${newBody.name} – Gold`);
    expect(fillUpdate.mode).toBe("absent");
  });

  it("leaves locked or shape-locked gold untouched on rebuild", () => {
    const small = makeBox("box-1", 40, 40, 30);
    const { body: oldBody, gold } = makeCrackedBodyAndGold(small);
    const big = makeBox("box-1", 70, 40, 30);
    const { body: newBody, fill: newFill } = makeCrackedBodyAndGold(big);

    const lockedGold: WorkplaneShape = { ...gold, locked: true };
    expect(updatedSurfaceFillForRebuild([oldBody, lockedGold], oldBody.id, newBody, newFill, `${newBody.name} – Gold`)).toEqual({
      mode: "locked",
      existing: lockedGold,
    });

    const shapeLockedGold: WorkplaneShape = { ...gold, shapeLocked: true };
    expect(updatedSurfaceFillForRebuild([oldBody, shapeLockedGold], oldBody.id, newBody, newFill, `${newBody.name} – Gold`)).toEqual({
      mode: "locked",
      existing: shapeLockedGold,
    });
  });

  it("removes unlocked gold when the rebuilt texture produces no fill", () => {
    const small = makeBox("box-1", 40, 40, 30);
    const { body: oldBody, gold } = makeCrackedBodyAndGold(small);
    const fillUpdate = updatedSurfaceFillForRebuild([oldBody, gold], oldBody.id, oldBody, undefined, `${oldBody.name} – Gold`);
    expect(fillUpdate).toEqual({ mode: "remove", existing: gold });

    const before = [oldBody, gold];
    const overlay = partsOverlayKeepingBody(oldBody.id, oldBody, before, null, { existing: gold, next: null });
    const after = partsLaidOver(before, overlay!.before, overlay!.after);
    expect(after.some((s) => s.id === gold.id)).toBe(false);
  });

  it("wires surfaceFillOf updates in LayerlingEditor across resize, changeLid, makeLid, makeSurfaceTexture, and MCP texture_surface", () => {
    const editor = readFileSync(path.resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    // surfaceTexturedAgain returns both body and fill
    const againStart = editor.indexOf("async function surfaceTexturedAgain(");
    const againBlock = editor.slice(againStart);
    expect(againBlock).toContain("outcome.fill ? { fill: outcome.fill } : {}");

    // changeLid updates surfaceFillOf in the same commit via updatedSurfaceFillForRebuild
    const changeLidStart = editor.indexOf("const changeLid = useCallback(");
    const changeLidBlock = editor.slice(changeLidStart, editor.indexOf("const startLidTool = useCallback(", changeLidStart));
    expect(changeLidBlock).toContain("updatedSurfaceFillForRebuild(");
    expect(changeLidBlock).toContain("sceneWithSurfaceBody(");

    // makeLid keeps surfaceFillOf moving with toPlateMiddle and relinked on lid-group creation
    const makeLidStart = editor.indexOf("const makeLid = useCallback(");
    const makeLidBlock = editor.slice(makeLidStart, editor.indexOf("const withLidsRemade = useCallback(", makeLidStart));
    expect(makeLidBlock).toContain("shape.surfaceFillOf && boxIds.has(shape.surfaceFillOf)");
    expect(makeLidBlock).toContain("next.surfaceFillOf === targets[0].id");

    // MCP texture_surface guards locked gold and preserves existing gold metadata / respects deleted gold
    const mcpStart = editor.indexOf('if (command.action === "texture_surface")');
    const mcpEnd = editor.indexOf('if (command.action ===', mcpStart + 1);
    const mcpBlock = editor.slice(mcpStart, mcpEnd);
    expect(mcpBlock).toContain("shape.surfaceFillOf === target.id && bodyLocked(shape)");
    expect(mcpBlock).toContain("!hadGold && params.crackGold === undefined ? { crackGold: false }");
    expect(mcpBlock).toContain("surfaceTextureGoldShape(textured, outcome.fill,");
  });
});
