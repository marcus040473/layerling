import { describe, expect, it } from "vitest";
import Module from "manifold-3d";
import { defaultValues, validate, hasErrors } from "@/generators/engine/validate";
import { buildWallPart } from "@/generators/engine/build";
import { wallPart3mf, wallPartFileBase, wallPartStl } from "@/generators/engine/export";
import { partById } from "@/generators/index";
import { mountById } from "@/generators/mounts";
import { SKADIS_PITCH_Y, SKADIS_STAGGER, skadisClip, skadisLayout } from "@/generators/mounts/skadis";
import type { BuildContext } from "@/generators/types";

/*
 * The Skådis clips: one per 20 mm column, neighbours 20 mm higher and lower in turn, and as wide as the slot less the
 * play. And the checks: an impossible value gives a sentence and no body.
 */

const kernelPromise = (async () => {
  const manifold = await Module();
  manifold.setup();
  return manifold;
})();
const mount = mountById("skadis");

describe("Skådis clips", () => {
  it("puts one clip in every column, shifted in turn", () => {
    const points = skadisLayout({ width: 84, height: 52 }, { fit: 0.2, stagger: "jede-zweite-spalte", antiSwing: false });
    const clips = points.filter((point) => point.role === "clip").sort((a, b) => a.y - b.y);
    expect(clips.length).toBe(4);
    clips.slice(1).forEach((clip, i) => {
      expect(clip.y - clips[i].y).toBeCloseTo(SKADIS_PITCH_Y, 6);
      expect(Math.abs(clip.z - clips[i].z)).toBeCloseTo(SKADIS_STAGGER, 6);
    });
  });

  it("adds anti-swing pegs 40 mm under the clips on a tall back", () => {
    const points = skadisLayout({ width: 84, height: 80 }, { fit: 0.2, stagger: "jede-zweite-spalte", antiSwing: true });
    const pegs = points.filter((point) => point.role === "stift");
    expect(pegs.length).toBe(2);
    pegs.forEach((peg) => expect(points.some((clip) => clip.role === "clip" && clip.y === peg.y && Math.abs(clip.z - peg.z - 40) < 1e-6)).toBe(true));
  });

  for (const fit of [0.1, 0.2, 0.3]) {
    it(`makes a clip ${5 - fit} mm wide for a play of ${fit} mm`, async () => {
      const kernel = await kernelPromise;
      const made: { delete: () => void }[] = [];
      const ctx: BuildContext = { manifold: kernel, mount, fit, quality: "entwurf", keep: (object) => (made.push(object), object) };
      const bounds = skadisClip("clip", { fit }, ctx).boundingBox();
      expect(bounds.max[1] - bounds.min[1]).toBeCloseTo(5 - fit, 6);
      expect(bounds.max[0]).toBeLessThan(0.5);
      made.forEach((object) => object.delete());
    });
  }
});

describe("wall part checks", () => {
  const bin = partById("bin")!;
  const cases: [string, Record<string, number>][] = [
    ["wall 0", { wall: 0 }],
    ["height 0", { innerHeight: 0 }],
    ["negative width", { innerWidth: -10 }],
    ["slope 90°", { slopeAngle: 90 }],
    ["slope 120°", { slopeAngle: 120 }],
  ];
  for (const [name, change] of cases) {
    it(`refuses ${name} with a sentence and builds nothing`, async () => {
      const values = { ...defaultValues(bin, mount), ...change };
      const issues = validate(bin, mount, values);
      expect(hasErrors(issues)).toBe(true);
      expect(issues[0].fields.length).toBeGreaterThan(0);
      const result = buildWallPart(await kernelPromise, { partId: "bin", values, quality: "entwurf", view: "druck" });
      expect(result.ok).toBe(false);
    });
  }

  it("accepts the defaults without an issue", () => {
    expect(validate(bin, mount, defaultValues(bin, mount))).toEqual([]);
  });

  it("warns when the part is bigger than the bed", () => {
    const issues = validate(bin, mount, { ...defaultValues(bin, mount), innerWidth: 250 }, { bed: { width: 180, depth: 180 } });
    expect(issues.some((issue) => issue.severity === "warnung" && issue.message.key === "wallGen.rule.bedTooSmall")).toBe(true);
  });

  it("asks for a thicker floor for magnets", () => {
    const issues = validate(bin, mount, { ...defaultValues(bin, mount), magnets: true });
    expect(issues.some((issue) => issue.message.key === "wallGen.rule.magnetFloorThin")).toBe(true);
    expect(validate(bin, mount, { ...defaultValues(bin, mount), magnets: true, floor: 4 })).toEqual([]);
  });

  it("builds closed bodies with a label pocket, raised text and magnet pockets, and exports STL and 3MF", async () => {
    const kernel = await kernelPromise;
    const base = defaultValues(bin, mount);
    const withPocket = buildWallPart(kernel, { partId: "bin", values: { ...base, floor: 4, magnets: true, labelSlot: true }, quality: "entwurf", view: "druck" });
    if (!withPocket.ok) throw new Error(JSON.stringify(withPocket.issues));
    expect(withPocket.notes.some((note) => note.key === "wallGen.hint.magnetPause" && note.values?.height === 3.6)).toBe(true);

    const withText = buildWallPart(kernel, { partId: "bin", values: { ...base, labelSlot: true, labelText: "M3 × 10" }, quality: "entwurf", view: "druck" });
    if (!withText.ok) throw new Error(JSON.stringify(withText.issues));
    expect(withText.volume).toBeGreaterThan(0);

    expect(wallPartFileBase("parts-bin", bin, base)).toBe("parts-bin_skadis_84x56x52");
    const stl = wallPartStl(withText.mesh);
    expect(stl.size).toBe(84 + withText.triangles * 50);
    const threeMf = await wallPart3mf(withText.mesh, "Sortimentsbehälter", "#4f8fd8");
    expect(threeMf.size).toBeGreaterThan(200);
  });
});

describe("presets and magnets", () => {
  const mount = mountById("skadis");

  it("opens every preset without an error and without a warning other than the bed size", async () => {
    const { PRESETS, presetPart } = await import("@/generators/index");
    const bed = { width: 256, depth: 256, height: 256 };
    for (const preset of PRESETS) {
      const part = presetPart(preset);
      const keys = validate(part, mount, defaultValues(part, mount, preset), { bed }).map((issue) => issue.message.key);
      expect(keys.filter((key) => key !== "wallGen.rule.bedTooSmall" && key !== "wallGen.rule.spacingWidened"), preset.id).toEqual([]);
    }
  });

  it("thickens a bin's floor when the magnets are switched on, so the default magnets work at once", async () => {
    const { PRESETS, presetPart } = await import("@/generators/index");
    const { withRoomForMagnets } = await import("@/generators/mixins/magnetPockets");
    for (const preset of PRESETS.filter((entry) => entry.base === "bin" && entry.values.drainHole !== true)) {
      const part = presetPart(preset);
      const values = withRoomForMagnets(part, { ...defaultValues(part, mount, preset), magnets: true });
      expect(values.floor, preset.id).toBe(3.9);
      expect(hasErrors(validate(part, mount, values)), preset.id).toBe(false);
    }
    const bin = partById("bin")!;
    const off = { ...defaultValues(bin, mount), magnets: false };
    expect(withRoomForMagnets(bin, off)).toBe(off);
    const thick = { ...defaultValues(bin, mount), magnets: true, floor: 6 };
    expect(withRoomForMagnets(bin, thick).floor).toBe(6);
  });
});
