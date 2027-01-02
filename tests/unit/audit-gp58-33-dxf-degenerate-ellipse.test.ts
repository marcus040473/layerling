// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { setLanguage, t } from "@/lib/i18n";
import { importFailureReason, importModelFiles } from "@/lib/modelImport";
import type { SketchProfile, WorkplaneShape } from "@/types/layerling";

function makeDxfFile(name: string, entities: string) {
  const dxf = `0\nSECTION\n2\nENTITIES\n${entities}0\nENDSEC\n0\nEOF\n`;
  const bytes = new TextEncoder().encode(dxf);
  const file = new File([bytes], name, { type: "application/dxf" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  return file;
}

const DEGENERATE_ELLIPSE = [
  "0", "ELLIPSE",
  "10", "0", "20", "0",
  "11", "20", "21", "0",
  "40", "0",
  "41", "0", "42", "6.283185307179586",
  "",
].join("\n");

const RECTANGLE_POLYLINE = [
  "0", "LWPOLYLINE",
  "90", "4", "70", "1",
  "10", "0", "20", "0",
  "10", "30", "20", "0",
  "10", "30", "20", "20",
  "10", "0", "20", "20",
  "",
].join("\n");

function stubSketchFromProfile(profile: SketchProfile, height: number): WorkplaneShape {
  return {
    id: `sketch-${Math.random().toString(36).slice(2)}`,
    name: "Sketch",
    kind: "extrude",
    color: "#3b82f6",
    x: 0,
    z: 0,
    elevation: 0,
    size: 20,
    width: 30,
    depth: 20,
    height,
    rotation: 0,
    rotationX: 0,
    rotationZ: 0,
    sketchProfile: profile,
  };
}

describe("Audit gp58-33: degenerate zero-minor-axis DXF ellipses", () => {
  it("rejects a DXF containing only a ratio=0 ellipse through the editor import path with the localized empty-DXF message", async () => {
    setLanguage("de");
    try {
      const file = makeDxfFile("flat-ellipse.dxf", DEGENERATE_ELLIPSE);
      const profiles: SketchProfile[] = [];
      const result = await importModelFiles([file], {
        nextIndex: 0,
        sketchFromProfile: async (profile, height) => {
          profiles.push(profile);
          return stubSketchFromProfile(profile, height);
        },
      });
      expect(result).not.toBeNull();
      expect(profiles).toHaveLength(0);
      expect(result!.shapes).toHaveLength(0);
      expect(result!.failures).toHaveLength(1);
      expect(importFailureReason(result!.failures[0])).toBe(t("status.importDxfEmpty"));
    } finally {
      setLanguage("en");
    }
  });

  it("drops a ratio=0 ellipse beside a valid closed outline so the valid outline still imports cleanly", async () => {
    const file = makeDxfFile("rect-and-flat-ellipse.dxf", `${RECTANGLE_POLYLINE}${DEGENERATE_ELLIPSE}`);
    const profiles: SketchProfile[] = [];
    const result = await importModelFiles([file], {
      nextIndex: 0,
      sketchFromProfile: async (profile, height) => {
        profiles.push(profile);
        return stubSketchFromProfile(profile, height);
      },
    });
    expect(result).not.toBeNull();
    expect(result!.failures).toHaveLength(0);
    expect(profiles).toHaveLength(1);
    expect(result!.shapes).toHaveLength(1);
  });
});
