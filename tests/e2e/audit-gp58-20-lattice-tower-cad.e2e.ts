import { beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import manifoldModule from "manifold-3d";
import { OcctKernel } from "occt-wasm";
import { applyCadTransform } from "@/lib/cadModifierRuntime";
import { cadModifierEnclosureForShape, cadProfileExpectation } from "@/lib/cadProfileExtrusion";
import { cadProfileSolidMismatch } from "@/lib/cadProfileSolid";
import { meshForShape } from "@/lib/editorMeshCore";
import { enclosurePartSolid } from "@/lib/enclosureSolid";
import { latticeTowerSettingsPatch } from "@/lib/latticeTowerEdit";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import type { LatticeTowerFields } from "@/lib/latticeTower";

let cad: OcctKernel;

beforeAll(async () => {
  cad = await OcctKernel.init({ wasm: join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm") });
  const runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
});

function editorTower(fields: LatticeTowerFields) {
  const asset = toolbarShapeAssets.find((entry) => entry.kind === "latticeTower")!;
  const base = makeShapeFromAsset(asset);
  return { ...base, ...latticeTowerSettingsPatch(base, fields) };
}

describe("Audit gp58-20: latticeTower exact CAD succeeds at wide face / shallow brace angles", () => {
  it.each<[string, LatticeTowerFields]>([
    ["default 120/150 wide face", { towerHeight: 120, towerFace: 150 }],
    ["120/150 cross bracing", { towerHeight: 120, towerFace: 150, towerBracing: "cross" }],
    ["60/200 wide shallow bays", { towerHeight: 60, towerFace: 200, towerBay: 20 }],
    ["205/209 triangle rungs", { towerPart: "section", towerPlan: "triangle", towerBracing: "rungs", towerFace: 209.23, towerLeg: 10.65, towerBrace: 4.91, towerHeight: 205.05, towerBay: 50.94, towerEnd: 16.17, towerPin: 4.24, towerPinLength: 4.74, towerPlay: 0.35 }],
    ["45/281 square top", { towerPart: "top", towerPlan: "square", towerBracing: "rungs", towerFace: 280.87, towerLeg: 9.38, towerBrace: 4.82, towerHeight: 44.64, towerBay: 15.65, towerEnd: 2.04, towerTaper: 71.96, towerPipe: 5, towerPipeWall: 3.86, towerPipeLength: 35.19, towerPin: 4.04, towerPinLength: 13.7, towerPlay: 0.72 }],
  ])("builds valid exact solid matching mesh volume: %s", (_label, fields) => {
    const shape = editorTower(fields);
    const mesh = meshForShape(shape)!;
    const expected = cadProfileExpectation(mesh.vertices, mesh.faces);
    const part = cadModifierEnclosureForShape(shape)!;
    expect(part).not.toBeNull();
    const built = enclosurePartSolid(cad, part);
    const placed = applyCadTransform(cad, built, part.transform);
    try {
      expect(cad.isValid(placed)).toBe(true);
      expect(cad.isSolid(placed)).toBe(true);
      expect(cadProfileSolidMismatch(cad, placed, expected)).toBeNull();
      const ratio = Math.abs(cad.getVolume(placed)) / Math.abs(expected.volume);
      expect(ratio).toBeGreaterThan(0.999);
      expect(ratio).toBeLessThan(1.03);
    } finally {
      if (placed !== built) cad.release(placed);
      cad.release(built);
    }
  }, 180_000);
});
