import { afterAll, describe, expect, it } from "vitest";
import Module from "manifold-3d";
import { buildWallPart } from "@/generators/engine/build";
import { defaultValues } from "@/generators/engine/validate";
import { PRESETS, partById, presetPart } from "@/generators/index";
import { mountById } from "@/generators/mounts";
import type { BuildContext, ParamValues } from "@/generators/types";

/*
 * Every catalogue entry must come out as one closed body: with volume, without an error from the kernel, the holder
 * exactly as big as the part says it is, nothing under the bed as it is printed, the clips behind the wall plane and the
 * holder in front of it.
 */

const kernelPromise = (async () => {
  const manifold = await Module();
  manifold.setup();
  return manifold;
})();

const mount = mountById("skadis");
const made: { delete: () => void }[] = [];
afterAll(() => made.forEach((object) => object.delete()));

async function holderBounds(partId: string, values: ParamValues) {
  const part = partById(partId)!;
  const kernel = await kernelPromise;
  const ctx: BuildContext = { manifold: kernel, mount, fit: 0.2, quality: "entwurf", keep: (object) => (made.push(object), object) };
  const body = part.build(values, ctx);
  return { body, bounds: body.boundingBox(), outer: part.outerSize(values) };
}

describe("wall part generator geometry", () => {
  for (const preset of PRESETS) {
    it(`builds ${preset.id} as one closed body`, async () => {
      const kernel = await kernelPromise;
      const part = presetPart(preset);
      const values = defaultValues(part, mount, preset);
      const result = buildWallPart(kernel, { partId: part.id, values, quality: "entwurf", view: "druck" });
      if (!result.ok) throw new Error(`${preset.id}: ${JSON.stringify(result.issues)}`);
      expect(result.volume).toBeGreaterThan(0);
      expect(result.triangles).toBeGreaterThan(0);
      // In the print view the part stands on y = 0 of the scene: nothing under the bed.
      const ys = result.mesh.vertices.filter((_, i) => i % 3 === 1);
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(-1e-6);

      const { body, bounds, outer } = await holderBounds(part.id, values);
      expect(body.status()).toBe("NoError");
      if (part.id !== "fitTest") {
        expect(bounds.min[0]).toBeGreaterThanOrEqual(-0.01);
        expect(bounds.max[0]).toBeCloseTo(outer.x, 1);
        expect(bounds.max[1] - bounds.min[1]).toBeCloseTo(outer.y, 1);
        expect(bounds.max[2]).toBeCloseTo(outer.z, 1);
        expect(bounds.min[2]).toBeGreaterThanOrEqual(-0.01);
      }
    });
  }

  it("puts the clips behind the wall plane", async () => {
    const kernel = await kernelPromise;
    const part = partById("bin")!;
    const values = defaultValues(part, mount);
    const wall = buildWallPart(kernel, { partId: "bin", values, quality: "entwurf", view: "wand" });
    if (!wall.ok) throw new Error(JSON.stringify(wall.issues));
    // Scene z is the part's x: the clips reach behind the holder's back by the board and the nose.
    const zs = wall.mesh.vertices.filter((_, i) => i % 3 === 2);
    const depth = Math.max(...zs) - Math.min(...zs);
    expect(depth).toBeGreaterThan(part.outerSize(values).x + 5);
    expect(wall.board).not.toBeNull();
  });
});
