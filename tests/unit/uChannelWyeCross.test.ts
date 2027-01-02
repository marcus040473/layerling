import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { bentTubeEndPatch, bentTubeEnds, type BentTubeEndKey } from "@/lib/bentTubeEnds";
import {
  bentTubeNaturalDimensions,
  bentTubeParameterPatch,
  bentTubeSectionPatch,
  bentTubeSettings,
  buildBentTubeMesh,
  channelBranchFormPatch,
  channelBranchRemovedPatch,
  normalizedBentTubeFields,
  uChannelFloor,
  type BentTubeShapeFields,
} from "@/lib/bentTubeGeometry";
import { newUChannelLid, uChannelLidFields, withUChannelLidsFollowing } from "@/lib/bentTubeLid";
import { mcpShapeSummary } from "@/lib/editorMcpSummary";
import { linkedFieldsForHandle } from "@/lib/linkedInspectorFields";
import { meshIsClosed } from "@/lib/meshSeams";
import { channelCrossAsset, channelTeeAsset, channelWyeAsset, libraryShapeAssets, makeShapeFromAsset, parseDroppedShapeAsset } from "@/lib/shapeCatalog";
import { assertMcpChannelBranchResult, channelBranchPlan, validateChannelBranchMcpParams } from "@/lib/uChannelDovetail";
import { specialFieldsForShape } from "@/components/workplane/WorkspaceSettingsModal";
import type { WorkplaneShape } from "@/types/layerling";

const straight = (length: number) => [{ length, bendAngle: 0, bendRadius: 15, roll: 0 }];
const channel = (fields: BentTubeShapeFields): BentTubeShapeFields => ({
  bentTubeProfile: "uChannel", bentTubeSize: 10, bentTubeProfileWidth: 20, bentTubeWall: 1.5, bentTubeQuality: 32,
  bentTubeSegments: straight(60), channelBranch: "tail", channelBranchLength: 30, channelDovetail: "both", ...fields,
});
const planOf = (fields: BentTubeShapeFields) => channelBranchPlan(bentTubeSettings(channel(fields)));
const piece = (asset: typeof channelWyeAsset, fields: Partial<WorkplaneShape> = {}) => ({ ...makeShapeFromAsset(asset), x: 0, z: 0, elevation: 0, ...fields }) as WorkplaneShape;

function volume(fields: BentTubeShapeFields) {
  const { positions, indices } = buildBentTubeMesh(bentTubeSettings(fields));
  const at = (index: number) => new THREE.Vector3(...positions.slice(index * 3, index * 3 + 3) as [number, number, number]);
  let sum = 0;
  for (let i = 0; i < indices.length; i += 3) sum += at(indices[i]).dot(at(indices[i + 1]).cross(at(indices[i + 2])));
  return sum / 6;
}

describe("Y and X pieces of a U channel (Discussion #3344)", () => {
  it("are closed at the least length for every angle, end and section, as a channel and as its lid", () => {
    const open: string[] = [];
    const forms: BentTubeShapeFields[] = [
      ...(["plain", "socket", "tail"] as const).map((channelBranchOpposite) => ({ channelBranchForm: "cross" as const, channelBranchOpposite })),
      ...[20, 33.3, 45, 60, 80].map((channelBranchAngle) => ({ channelBranchForm: "wye" as const, channelBranchAngle })),
    ];
    for (const form of forms) for (const lid of [undefined, { of: "channel", play: 0.5 }]) for (const channelBranch of ["plain", "socket", "tail"] as const) {
      for (const section of [{}, { bentTubeSize: 4, bentTubeProfileWidth: 14.4 }, { bentTubeSize: 30, bentTubeProfileWidth: 60, bentTubeWall: 6, bentTubeQuality: 12 }, { bentTubeProfileWidth: 100, bentTubeWall: 0.8 }]) {
        const given = channel({ ...form, ...section, channelBranch, channelBranchLength: 1, channelDovetailGap: 0.3, ...(lid ? { bentTubeLid: lid } : {}) });
        const fields = { ...given, bentTubeSegments: straight(planOf({ ...given, bentTubeSegments: straight(900) }).minLength) };
        expect(channelBranchPlan(bentTubeSettings(fields)).end, JSON.stringify(fields)).not.toBeNull();
        if (!meshIsClosed(buildBentTubeMesh(bentTubeSettings(fields)).indices) || !(volume(fields) > 0)) open.push(JSON.stringify(fields));
      }
    }
    expect(open).toEqual([]);
  });

  it("reach as far as their settings say", () => {
    const size = (fields: BentTubeShapeFields) => bentTubeNaturalDimensions(channel(fields));
    // Crossing: 60 and a tail along the channel, both branches and their tails across it.
    expect(size({ channelBranchForm: "cross", channelBranchOpposite: "tail" })).toMatchObject({ width: 70, depth: 80, height: 10 });
    expect(size({ channelBranchForm: "cross", channelBranchOpposite: "plain" }).depth).toBeCloseTo(70, 6);
    // Two branches of 30 at 45 degrees with their ridge: as far to one side as to the other.
    const y = size({ channelBranchForm: "wye", channelDovetail: "none", channelBranch: "plain", bentTubeSegments: straight(30) });
    expect(y.depth).toBeCloseTo(2 * (30 + 10.8) * Math.SQRT1_2, 6);
    expect(y.width).toBeCloseTo(30 + (30 + 10.8) * Math.SQRT1_2, 6);
  });

  it("store only what their form has, and nothing of it once the branch is off", () => {
    const stored = (fields: BentTubeShapeFields) => Object.keys(normalizedBentTubeFields(channel(fields))).filter((key) => key.startsWith("channelBranch")).sort();
    expect(stored({ channelBranchForm: "tee", channelBranchAngle: 30, channelBranchOpposite: "tail" })).toEqual(["channelBranch", "channelBranchLength"]);
    expect(stored({ channelBranchForm: "wye", channelBranchOpposite: "tail" })).toEqual(["channelBranch", "channelBranchAngle", "channelBranchForm", "channelBranchLength"]);
    expect(stored({ channelBranchForm: "cross", channelBranchAngle: 30 })).toEqual(["channelBranch", "channelBranchForm", "channelBranchLength", "channelBranchOpposite"]);
    expect(stored({ channelBranchForm: "star" as never })).toEqual(["channelBranch", "channelBranchLength"]);
    const off = bentTubeParameterPatch(piece(channelCrossAsset), { channelBranch: undefined, channelBranchLength: undefined });
    for (const key of ["channelBranch", "channelBranchLength", "channelBranchForm", "channelBranchOpposite"]) expect(off).toHaveProperty(key, undefined);
    // The gap goes with a socket on either branch.
    expect(normalizedBentTubeFields(channel({ channelDovetail: "none", channelBranchForm: "cross", channelBranchOpposite: "socket" })).channelDovetailGap).toBeDefined();
    expect(uChannelFloor(bentTubeSettings(channel({ channelDovetail: "none", channelBranch: "plain", channelBranchForm: "cross", channelBranchOpposite: "socket" })))).toBe(3);
  });

  it("change from one into the other with every end where it reached, and grow where the corners need it", () => {
    const tee = piece(channelTeeAsset);
    const as = (shape: WorkplaneShape, changes: Parameters<typeof channelBranchFormPatch>[1]) => ({ ...shape, ...channelBranchFormPatch(shape, changes) }) as WorkplaneShape;
    const wye = as(tee, { channelBranchForm: "wye" });
    expect(wye).toMatchObject({ channelBranchForm: "wye", channelBranchAngle: 45, bentTubeSegments: [{ length: 30 }] });
    const cross = as(wye, { channelBranchForm: "cross" });
    expect(cross).toMatchObject({ channelBranchForm: "cross", channelBranchAngle: undefined, channelBranchOpposite: "tail", bentTubeSegments: [{ length: 60 }] });
    const back = as(cross, { channelBranchForm: "tee" });
    expect(back.channelBranchForm).toBeUndefined();
    expect(back.channelBranchOpposite).toBeUndefined();
    expect([back.x, back.z, back.width, back.depth]).toEqual([tee.x, tee.z, tee.width, tee.depth].map((value) => expect.closeTo(value!, 6)));
    // A stem at its least is too short for half a T piece.
    const short = as({ ...wye, ...bentTubeParameterPatch(wye, { bentTubeSegments: straight(15) }) } as WorkplaneShape, { channelBranchForm: "tee" });
    expect(channelBranchPlan(bentTubeSettings(short))).toMatchObject({ end: "tail", length: 40 });
    // Narrower branches part later, so they have to be longer.
    const narrow = channelBranchPlan(bentTubeSettings(as(wye, { channelBranchAngle: 20 })));
    expect(narrow).toMatchObject({ end: "tail", angle: 20 });
    expect(narrow.branchLength).toBeGreaterThan(50);
    const wide = { ...wye, ...bentTubeSectionPatch(wye, { bentTubeProfileWidth: 80 }) } as WorkplaneShape;
    expect(channelBranchPlan(bentTubeSettings(wide)).end).toBe("tail");
  });

  it("have a handle on every open end, which pulls that end and keeps the start", () => {
    for (const [asset, keys] of [[channelWyeAsset, ["tube-branch", "tube-end"]], [channelCrossAsset, ["tube-branch", "tube-opposite"]]] as const) {
      const shape = piece(asset, { x: 12, z: -7, elevation: 3, rotation: 35 });
      const ends = bentTubeEnds(shape);
      expect(ends.map((end) => end.key).sort()).toEqual(["tube-branch", "tube-end", "tube-start", ...(asset === channelCrossAsset ? ["tube-opposite"] : [])].sort());
      const at = (of: WorkplaneShape, key: BentTubeEndKey) => bentTubeEnds(of).find((end) => end.key === key)!;
      for (const key of keys) {
        const end = at(shape, key);
        expect(end).toMatchObject({ length: 30, segment: null });
        const pulled = { ...shape, ...bentTubeEndPatch(shape, key, 47)!.patch } as WorkplaneShape;
        expect(at(pulled, key).point.distanceTo(end.point.clone().addScaledVector(end.way, 17))).toBeLessThan(1e-6);
        expect(at(pulled, "tube-start").point.distanceTo(at(shape, "tube-start").point)).toBeLessThan(1e-6);
        expect(linkedFieldsForHandle("height", key, "height-top slope-end tube-end tube-side-branch")).toEqual(["channelBranchLength"]);
      }
      // The start pulled leaves the branches of a Y piece where they are.
      if (asset !== channelWyeAsset) continue;
      const pulled = { ...shape, ...bentTubeEndPatch(shape, "tube-start", 50)!.patch } as WorkplaneShape;
      for (const key of ["tube-branch", "tube-end"] as const) expect(at(pulled, key).point.distanceTo(at(shape, key).point)).toBeLessThan(1e-6);
    }
  });

  it("have a lid that goes along, with plain ends", () => {
    const cross = piece(channelCrossAsset);
    expect(uChannelLidFields(cross, 0.2)).toMatchObject({ channelBranch: "plain", channelBranchForm: "cross", channelBranchOpposite: "plain", channelDovetail: undefined });
    for (const asset of [channelWyeAsset, channelCrossAsset]) {
      const shape = piece(asset);
      const before = [shape, newUChannelLid(shape, 0.2)];
      const changed = { ...shape, ...(asset === channelWyeAsset ? channelBranchFormPatch(shape, { channelBranchAngle: 60 }) : channelBranchFormPatch(shape, { channelBranchForm: "wye" })) } as WorkplaneShape;
      const [, lid] = withUChannelLidsFollowing(before, [changed, before[1]]);
      expect(lid).toMatchObject({ channelBranchForm: "wye", channelBranchAngle: changed.channelBranchAngle, channelBranch: "plain" });
      expect(lid.channelBranchOpposite).toBeUndefined();
      // A T piece made of it has a T piece's lid.
      const tee = { ...shape, ...channelBranchFormPatch(shape, { channelBranchForm: "tee" }) } as WorkplaneShape;
      const [, teeLid] = withUChannelLidsFollowing(before, [tee, before[1]]);
      for (const key of ["channelBranchForm", "channelBranchAngle", "channelBranchOpposite"] as const) expect(teeLid[key], key).toBeUndefined();
      expect(teeLid).toMatchObject({ channelBranch: "plain", width: newUChannelLid(tee, 0.2).width, depth: newUChannelLid(tee, 0.2).depth });
      // Another end of a branch is none of the lid's business.
      const end = { ...shape, ...bentTubeParameterPatch(shape, { channelBranch: "socket" }) } as WorkplaneShape;
      expect(withUChannelLidsFollowing(before, [end, before[1]])[1]).toMatchObject({ width: before[1].width, depth: before[1].depth });
    }
  });

  it("have entries of their own that start joined, each with what was saved for its own form", () => {
    const ids = libraryShapeAssets.map((asset) => asset.id);
    expect(ids.slice(ids.indexOf("channelTee"), ids.indexOf("channelTee") + 3)).toEqual(["channelTee", "channelWye", "channelCross"]);
    expect(parseDroppedShapeAsset(JSON.stringify(channelWyeAsset))).toMatchObject({ id: "channelWye", kind: "bentTube" });
    expect(makeShapeFromAsset(channelWyeAsset)).toMatchObject({ name: "Channel Y piece", channelBranchForm: "wye", channelBranchAngle: 45, channelBranch: "tail", channelDovetail: "both", bentTubeSegments: [{ length: 30 }] });
    expect(makeShapeFromAsset(channelCrossAsset)).toMatchObject({ name: "Channel X piece", channelBranchForm: "cross", channelBranch: "tail", channelBranchOpposite: "tail", bentTubeSegments: [{ length: 60 }] });
    const saved = { bentTubeProfile: "uChannel", bentTubeSize: 11, bentTubeProfileWidth: 50, bentTubeWall: 2, channelBranch: "plain", channelBranchForm: "wye", channelBranchAngle: 30, channelBranchLength: 70 } as const;
    expect(makeShapeFromAsset(channelWyeAsset, undefined, saved)).toMatchObject({ bentTubeProfileWidth: 50, channelBranch: "plain", channelBranchAngle: 30, channelBranchLength: 70 });
    const tee = makeShapeFromAsset(channelTeeAsset, undefined, saved);
    expect(tee).toMatchObject({ bentTubeProfileWidth: 50, channelBranch: "tail", channelDovetail: "both" });
    expect(tee.channelBranchForm).toBeUndefined();
    for (const asset of [channelWyeAsset, channelCrossAsset]) for (const own of [{ bentTubeSize: 20, bentTubeProfileWidth: 60, bentTubeWall: 9 }, { bentTubeProfileWidth: 100 }, saved]) {
      expect(channelBranchPlan(bentTubeSettings(makeShapeFromAsset(asset, undefined, { bentTubeProfile: "uChannel", ...own }))).end).not.toBeNull();
    }
    const keys = (customization: BentTubeShapeFields) => specialFieldsForShape("bentTube", { width: 70, depth: 50, height: 10 }, customization).map((field) => field.key);
    expect(keys(saved)).toEqual(expect.arrayContaining(["channelBranchForm", "channelBranchAngle"]));
    expect(keys(saved)).not.toContain("channelBranchOpposite");
    expect(keys({ ...saved, channelBranchForm: "cross" })).toContain("channelBranchOpposite");
  });

  it("are told and checked over MCP as built", () => {
    expect(JSON.stringify(mcpShapeSummary(piece(channelWyeAsset)))).toMatch(/"channelBranchForm":"wye","channelBranchAngle":45|"channelBranchAngle":45.*"channelBranchForm":"wye"/);
    const cross = JSON.stringify(mcpShapeSummary(piece(channelCrossAsset)));
    expect(cross).toContain('"channelBranchForm":"cross"');
    expect(cross).toContain('"channelBranchOpposite":"tail"');
    expect(JSON.stringify(mcpShapeSummary(piece(channelTeeAsset)))).toContain('"channelBranchForm":"tee"');
    expect(() => validateChannelBranchMcpParams({ channelBranchForm: "star" })).toThrow(/tee, wye, cross/);
    expect(() => validateChannelBranchMcpParams({ channelBranchAngle: 10 })).toThrow(/20 and 80/);
    expect(() => validateChannelBranchMcpParams({ channelBranchOpposite: "none" })).toThrow(/plain, socket, tail/);
    const check = (fields: BentTubeShapeFields, params: Record<string, unknown>, before?: BentTubeShapeFields) =>
      () => assertMcpChannelBranchResult(before ? planOf(before) : null, bentTubeSettings(channel(fields)), params);
    expect(check({ channelBranchForm: "wye" }, { channelBranchForm: "wye", channelBranchAngle: 45 })).not.toThrow();
    expect(check({ channelBranch: undefined }, { channelBranchForm: "wye" })).toThrow(/needs a channelBranch/);
    expect(check({}, { channelBranchAngle: 45 })).toThrow(/Y piece/);
    expect(check({ channelBranchForm: "wye" }, { channelBranchOpposite: "tail" })).toThrow(/X piece/);
    expect(check({ channelBranchForm: "cross", channelBranchOpposite: "tail", bentTubeProfileWidth: 12 }, { channelBranchOpposite: "tail" })).toThrow(/channelBranchOpposite "tail" needs a channel at least 14.4/);
    expect(check({ bentTubeSegments: straight(20) }, { channelBranchForm: "tee" }, { channelBranchForm: "wye", bentTubeSegments: straight(20) })).toThrow(/at least 40 mm long/);
    // A normal piece still refuses 1001 mm; a very wide, thick Y piece at 20° whose minimum exceeds 1000 mm takes its minimum and refuses anything above it.
    expect(check({ channelBranchForm: "wye" }, { channelBranchLength: 1001 })).toThrow(/at most 1000 mm/);
    const wide = { channelBranchForm: "wye" as const, channelBranchAngle: 20, bentTubeSize: 200, bentTubeProfileWidth: 500, bentTubeWall: 150, bentTubeSegments: straight(900) };
    const wideMin = planOf(wide).minBranchLength;
    expect(wideMin).toBeGreaterThan(1000);
    expect(() => validateChannelBranchMcpParams({ channelBranchLength: wideMin })).not.toThrow();
    expect(check({ ...wide, channelBranchLength: wideMin }, { channelBranchLength: wideMin })).not.toThrow();
    expect(normalizedBentTubeFields(channel({ ...wide, channelBranchLength: wideMin })).channelBranchLength).toBe(wideMin);
    expect(check({ ...wide, channelBranchLength: wideMin }, { channelBranchLength: wideMin + 1 })).toThrow(new RegExp(`at most ${wideMin} mm`));
  });

  it("have no form, angle or second end come back that another version left without a branch", () => {
    for (const left of [{ channelBranchForm: "cross", channelBranchOpposite: "tail" }, { channelBranchForm: "wye", channelBranchAngle: 70 }] as const) {
      const shape = { ...piece(channelTeeAsset), channelBranch: undefined, channelBranchLength: undefined, ...left } as WorkplaneShape;
      const after = { ...shape, ...bentTubeParameterPatch(shape, { channelBranch: "plain", channelBranchLength: 30 }) } as WorkplaneShape;
      expect(channelBranchPlan(bentTubeSettings(after)).form).toBe("tee");
      expect([after.channelBranchForm, after.channelBranchAngle, after.channelBranchOpposite]).toEqual([undefined, undefined, undefined]);
    }
  });

  it("can have their branch back after it was taken off", () => {
    for (const asset of [channelTeeAsset, channelWyeAsset, channelCrossAsset]) for (const channelBranchAngle of [20, 45, 80]) {
      const made = piece(asset);
      const shape = (asset === channelWyeAsset ? { ...made, ...channelBranchFormPatch(made, { channelBranchAngle }) } : made) as WorkplaneShape;
      const bare = { ...shape, ...channelBranchRemovedPatch(shape) } as WorkplaneShape;
      expect([bare.channelBranch, bare.channelBranchForm, bare.channelBranchAngle, bare.channelBranchOpposite]).toEqual([undefined, undefined, undefined, undefined]);
      expect(channelBranchPlan(bentTubeSettings(bare)).longEnough).toBe(true);
      // The start stays where it was.
      const start = (of: WorkplaneShape) => bentTubeEnds(of).find(({ key }) => key === "tube-start")!.point;
      expect(new THREE.Vector3().copy(start(bare)).distanceTo(new THREE.Vector3().copy(start(shape)))).toBeLessThan(1e-6);
    }
  });

  it("are whole at the largest size and the smallest angle, and can be pulled there", () => {
    for (const lid of [undefined, { of: "channel", play: 0.5 }]) for (const [bentTubeProfileWidth, bentTubeWall] of [[500, 120], [500, 150], [400, 180], [450, 140]]) {
      const fields = channel({ channelBranchForm: "wye", channelBranchAngle: 20, bentTubeSize: 200, bentTubeProfileWidth, bentTubeWall, bentTubeSegments: straight(900), ...(lid ? { bentTubeLid: lid } : {}) });
      const plan = channelBranchPlan(bentTubeSettings(fields));
      expect(plan.branchLength).toBeGreaterThanOrEqual(plan.minBranchLength);
      expect(meshIsClosed(buildBentTubeMesh(bentTubeSettings(fields)).indices)).toBe(true);
    }
  });

  it("start an X piece's second branch with the end that was set, also while the channel is too narrow for it", () => {
    const narrow = { ...piece(channelTeeAsset), ...bentTubeSectionPatch(piece(channelTeeAsset), { bentTubeProfileWidth: 12 }) } as WorkplaneShape;
    const cross = { ...narrow, ...channelBranchFormPatch(narrow, { channelBranchForm: "cross" }) } as WorkplaneShape;
    const wide = { ...cross, ...bentTubeSectionPatch(cross, { bentTubeProfileWidth: 20 }) } as WorkplaneShape;
    expect(channelBranchPlan(bentTubeSettings(wide))).toMatchObject({ end: "tail", opposite: "tail" });
  });

  it("tell the angle and the second end as built, whatever a file holds", () => {
    const told = (fields: Partial<WorkplaneShape>) => JSON.stringify(mcpShapeSummary(piece(channelWyeAsset, fields)));
    expect(told({ channelBranchAngle: 300 })).toContain('"channelBranchAngle":80');
    expect(told({ channelBranchAngle: undefined })).toContain('"channelBranchAngle":45');
    expect(told({ channelBranchOpposite: "socket" })).not.toContain("channelBranchOpposite");
  });

  it("show in the shape defaults the second end a new X piece gets", () => {
    const saved = { bentTubeProfile: "uChannel" as const, channelBranch: "tail" as const, channelBranchForm: "cross" as const };
    const field = specialFieldsForShape("bentTube", { width: 70, depth: 50, height: 10 }, saved).find(({ key }) => key === "channelBranchOpposite")!;
    expect(field.defaultValue).toBe(makeShapeFromAsset(channelCrossAsset, undefined, saved).channelBranchOpposite);
  });
});
