import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { applyComponentEdgeTreatmentToGroup } from "@/lib/componentEdgeTreatment";
import { groupedShape, restoreGroupedChildren, restoreGroupedChildrenForEdges } from "@/lib/editorBooleans";
import { groupShowsPartColors } from "@/lib/groupColors";
import { normalizePaintTool } from "@/lib/paint";
import { paintBrushStroke } from "@/lib/paintMesh";
import { canonicalizeShape, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

function boxMesh(width: number, height: number, depth: number) {
  const geo = new THREE.BoxGeometry(width, height, depth);
  const nonIndexed = geo.toNonIndexed();
  const pos = nonIndexed.getAttribute("position");
  const positions: number[] = [];
  for (let i = 0; i < pos.count; i += 1) {
    positions.push(pos.getX(i), pos.getY(i) + height / 2, pos.getZ(i));
  }
  geo.dispose();
  nonIndexed.dispose();
  return {
    positions,
    baseWidth: width,
    baseDepth: depth,
    baseHeight: height,
    triangleCount: positions.length / 9,
    sourceFormat: "json" as const,
  };
}

function makeBox(id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color: "#ef4444",
    x: 0,
    z: 0,
    elevation: 0,
    size: 20,
    width: 20,
    depth: 20,
    height: 20,
    rotation: 0,
    ...extra,
  });
}

const recordPart = (
  shape: WorkplaneShape,
  before: WorkplaneShape,
  feature: NonNullable<WorkplaneShape["edgeTreatments"]>[number],
) => canonicalizeShape({ ...shape, edgeTreatments: [...(before.edgeTreatments ?? []), feature] });

describe("Audit gp58-04: component edge treatment on disjoint groups", () => {
  it("preserves implicit multicolor when filleting a disjoint group containing a mesh part", () => {
    const meshPart = makeBox("mesh-red", { color: "#ef4444", x: -30, kind: "mesh", importedMesh: boxMesh(20, 20, 20) });
    const boxPart = makeBox("box-blue", { color: "#2563eb", x: 30 });
    // Uncut group with a mesh child has multicolor === undefined and importedMesh === undefined,
    // so groupShowsPartColors(base) is true.
    const base = canonicalizeShape({ ...groupedShape([meshPart, boxPart])!, groupOperation: "group", multicolor: undefined });
    expect(groupShowsPartColors(base)).toBe(true);

    const sourceParts = restoreGroupedChildren(base);
    const preview = canonicalizeShape({ ...base, kind: "mesh", importedMesh: boxMesh(shapeWidth(base), base.height, 20) });
    const treatedBlue = canonicalizeShape({ ...sourceParts[1], kind: "mesh", importedMesh: boxMesh(20, 20, 20) });

    const result = applyComponentEdgeTreatmentToGroup(
      base,
      preview,
      sourceParts,
      {
        edges: [{ id: 1, owner: 1 }],
        selectedEdgeIds: [1],
        preserveEdgeSize: false,
        componentPreviews: [
          { owner: 0, shape: sourceParts[0] },
          { owner: 1, shape: treatedBlue },
        ],
      },
      { kind: "fillet", amount: 1, edgeCount: 1, edgeIds: [1] },
      1,
      { recordPart },
    );

    expect(result).not.toBeNull();
    expect(result!.importedMesh).toBeDefined();
    // Adding importedMesh to the group must NOT flip groupShowsPartColors from true to false.
    expect(groupShowsPartColors(result!)).toBe(true);
    expect(result!.groupedShapes?.[0].color).toBe("#ef4444");
    expect(result!.groupedShapes?.[1].color).toBe("#2563eb");
  });

  it("rebases the matched source's paint and preserves metadata when OCCT component owner index differs from sourceIndex", () => {
    const rawRed = makeBox("left-red", { color: "#ef4444", x: -30, finish: "matte", transparent: true, listFolder: "Parts" });
    const stroke = paintBrushStroke(
      rawRed,
      [
        { point: new THREE.Vector3(-32, 20, 0), normal: new THREE.Vector3(0, 1, 0) },
        { point: new THREE.Vector3(-28, 20, 0), normal: new THREE.Vector3(0, 1, 0) },
      ],
      normalizePaintTool({ mode: "brush", color: "#22c55e", diameter: 6 }),
    )!;
    const redPainted = canonicalizeShape({ ...rawRed, paint: [stroke] });
    const bluePlain = makeBox("right-blue", { color: "#2563eb", x: 30 });
    const base = canonicalizeShape({ ...groupedShape([redPainted, bluePlain])!, groupOperation: "group", multicolor: true });
    const sourceParts = restoreGroupedChildren(base);
    const preview = canonicalizeShape({ ...base, kind: "mesh", importedMesh: boxMesh(shapeWidth(base), base.height, 20) });

    // Simulate swapped OCCT component owners: owner 1 sits at x=-30 (matches sourceIndex 0, redPainted)
    // and was initially built from sourceParts[1] (bluePlain, no paint); owner 0 sits at x=+30 (matches sourceIndex 1).
    const treatedLeftBuiltFromWrongSource = canonicalizeShape({
      ...sourceParts[1],
      x: sourceParts[0].x,
      z: sourceParts[0].z,
      kind: "mesh",
      importedMesh: boxMesh(20, 20, 20),
      paint: undefined,
    });
    const treatedRight = canonicalizeShape({
      ...sourceParts[0],
      x: sourceParts[1].x,
      z: sourceParts[1].z,
      kind: "mesh",
      importedMesh: boxMesh(20, 20, 20),
    });

    const result = applyComponentEdgeTreatmentToGroup(
      base,
      preview,
      sourceParts,
      {
        edges: [{ id: 10, owner: 1 }],
        selectedEdgeIds: [10],
        preserveEdgeSize: false,
        componentPreviews: [
          { owner: 0, shape: treatedRight },
          { owner: 1, shape: treatedLeftBuiltFromWrongSource },
        ],
      },
      { kind: "fillet", amount: 1, edgeCount: 1, edgeIds: [10] },
      1,
      { recordPart },
    );

    expect(result).not.toBeNull();
    const updatedRed = result!.groupedShapes![0];
    expect(updatedRed.paint?.length).toBeGreaterThan(0);
    expect(updatedRed.paint?.[0].color).toBe("#22c55e");
    expect(updatedRed.finish).toBe("matte");
    expect(updatedRed.transparent).toBe(true);
    expect(updatedRed.listFolder).toBe("Parts");
  });

  it("falls back to whole-group history instead of dropping hidden children or flattening nested groups", () => {
    const a = makeBox("a", { x: -30 });
    const b = makeBox("b", { x: 0 });
    const hiddenC = makeBox("c-hidden", { x: 30, hidden: true });
    const withHidden = canonicalizeShape({ ...groupedShape([a, b, hiddenC])!, groupOperation: "group", multicolor: true });
    const visibleSources = restoreGroupedChildrenForEdges(withHidden).map((entry) => entry.shape);
    expect(visibleSources).toHaveLength(2);

    const previewHidden = canonicalizeShape({ ...withHidden, kind: "mesh", importedMesh: boxMesh(60, 20, 20) });
    const hiddenResult = applyComponentEdgeTreatmentToGroup(
      withHidden,
      previewHidden,
      visibleSources,
      {
        edges: [{ id: 1, owner: 0 }],
        selectedEdgeIds: [1],
        preserveEdgeSize: false,
        componentPreviews: [
          { owner: 0, shape: visibleSources[0] },
          { owner: 1, shape: visibleSources[1] },
        ],
      },
      { kind: "fillet", amount: 1, edgeCount: 1, edgeIds: [1] },
      1,
      { recordPart },
    );
    expect(hiddenResult).toBeNull();

    // Nested plain group opened into 3 sourceParts while base.groupedShapes has 2 children must also return null.
    const inner = canonicalizeShape({ ...groupedShape([makeBox("n1", { x: -40 }), makeBox("n2", { x: -10 })])!, groupOperation: "group" });
    const outer = canonicalizeShape({ ...groupedShape([inner, makeBox("n3", { x: 30 })])!, groupOperation: "group", multicolor: true });
    const flatSources = restoreGroupedChildrenForEdges(outer).map((entry) => entry.shape);
    expect(flatSources).toHaveLength(3);
    const nestedResult = applyComponentEdgeTreatmentToGroup(
      outer,
      canonicalizeShape({ ...outer, kind: "mesh", importedMesh: boxMesh(90, 20, 20) }),
      flatSources,
      {
        edges: [{ id: 1, owner: 0 }],
        selectedEdgeIds: [1],
        preserveEdgeSize: false,
        componentPreviews: flatSources.map((shape, owner) => ({ owner, shape })),
      },
      { kind: "fillet", amount: 1, edgeCount: 1, edgeIds: [1] },
      1,
      { recordPart },
    );
    expect(nestedResult).toBeNull();
  });
});
