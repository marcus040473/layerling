import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ManifoldToplevel } from "manifold-3d";
import { afterEach, describe, expect, it } from "vitest";
import { forgetManifoldRuntime, loadedManifoldRuntime, manifoldFaults, rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { sketchNoteFrame } from "@/lib/sketchNotes";
import type { SketchProfile, WorkplaneShape } from "@/types/layerling";

const editorSource = readFileSync(resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");

afterEach(() => {
  forgetManifoldRuntime();
});

describe("audit gp57-55: revolveBuildProfile and preview catches report Manifold faults", () => {
  it("drops a broken Manifold runtime when revolveBuildProfile traps in sketchNoteFrame", () => {
    const brokenRuntime = {
      CrossSection: Object.assign(
        function BrokenCrossSection() {
          throw new WebAssembly.RuntimeError("memory access out of bounds");
        },
        {
          union() {
            throw new WebAssembly.RuntimeError("memory access out of bounds");
          },
          ofPolygons() {
            throw new WebAssembly.RuntimeError("memory access out of bounds");
          },
        },
      ),
    } as unknown as ManifoldToplevel;

    rememberManifoldRuntime(brokenRuntime);
    const faultsBefore = manifoldFaults();

    const profile: SketchProfile = {
      points: [
        { id: "p0", x: -10, z: 0 },
        { id: "p1", x: -10, z: 20 },
      ],
      segments: [{ id: "s0", startId: "p0", endId: "p1", kind: "line" }],
      stroke: { width: 2, align: "center", join: "round", cap: "round" },
    };
    const body = {
      id: "rev-1",
      name: "Revolve",
      kind: "mesh",
      x: 0,
      z: 0,
      elevation: 0,
      width: 20,
      depth: 20,
      height: 20,
      size: 20,
      rotation: 0,
      color: "#78b96b",
      sketchOperation: "revolve",
      sketchProfile: profile,
    } as WorkplaneShape;

    const frame = sketchNoteFrame(body, "revolve", profile);
    expect(frame.kind).toBe("revolve");
    expect(loadedManifoldRuntime()).toBeNull();
    expect(manifoldFaults()).toBe(faultsBefore + 1);
  });

  it("calls noteManifoldFault in every catch around revolveBuildProfile and Manifold sketch previews in LayerlingEditor", () => {
    const markers = [
      "if (runtime) built = revolveBuildProfile(runtime, currentTarget.sketchProfile);",
      "anchorZ = sketchOutlineBounds(revolveBuildProfile(runtime, sourceProfile))?.maxZ;",
      ".then((runtime) => buildSketchRevolveMesh(runtime, revolveBuildProfile(runtime, sketchProfile), sketchRevolveSettings))",
      "const stroked = strokedSketchProfile(runtime, sketchProfile.silhouette ? silhouetteSketchProfile(sketchProfile) : sketchProfile",
      "const built = buildSupportRib(runtime, face, settings, source);",
    ];
    for (const marker of markers) {
      const at = editorSource.indexOf(marker);
      expect(at, `marker missing: ${marker}`).toBeGreaterThan(-1);
      const windowAfter = editorSource.slice(at, at + 1200);
      const catchAt = windowAfter.indexOf("catch");
      expect(catchAt, `catch missing after: ${marker}`).toBeGreaterThan(-1);
      expect(windowAfter.slice(catchAt, catchAt + 220), `noteManifoldFault missing for: ${marker}`).toContain("noteManifoldFault(");
    }
  });
});
