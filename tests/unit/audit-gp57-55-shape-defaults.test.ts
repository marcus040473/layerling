import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { shapeDefaultsAsset, shapeDefaultsFromShape } from "@/lib/shapeDefaults";
import { normalizeWorkspaceSettings } from "@/lib/workplaneSettings";

describe("audit gp57-55: shape defaults cover all active shapes and turningKnob box follows settings", () => {
  it("does not store hidden width/depth for turningKnob when saving defaults", () => {
    const asset = shapeDefaultsAsset("turningKnob");
    expect(asset).not.toBeNull();
    const wing = {
      ...makeShapeFromAsset(asset!, undefined, { turningKnobGrip: "wing", turningKnobLength: 56, turningKnobHubDiameter: 20 }),
      height: 18,
    };
    const saved = shapeDefaultsFromShape(wing);
    expect(saved).not.toBeNull();
    expect(saved).toMatchObject({ turningKnobGrip: "wing", turningKnobLength: 56, turningKnobHubDiameter: 20, height: 18 });
    expect(saved).not.toHaveProperty("width");
    expect(saved).not.toHaveProperty("depth");
    // Switching back to a star knob in settings without a diameter must not inherit the old wing width.
    const normalized = normalizeWorkspaceSettings({
      shapeCustomizations: { turningKnob: { ...saved, turningKnobGrip: "star", turningKnobLength: undefined, turningKnobHubDiameter: undefined } },
    }).shapeCustomizations.turningKnob;
    const star = makeShapeFromAsset(asset!, undefined, normalized);
    const defaultStar = makeShapeFromAsset(asset!);
    expect(star.turningKnobDiameter).toBe(defaultStar.turningKnobDiameter);
    expect(star.height).toBe(18);
  });

  it("keeps tyre and rim excluded from saved shape defaults by design (preset-based)", () => {
    expect(shapeDefaultsAsset("tyre")).toBeNull();
    expect(shapeDefaultsAsset("rim")).toBeNull();
    const tyre = makeShapeFromAsset(toolbarShapeAssets.find((a) => a.kind === "tyre")!, undefined, { wheelDiameter: 80 });
    const rim = makeShapeFromAsset(toolbarShapeAssets.find((a) => a.kind === "rim")!, undefined, { rimSpokes: 7 });
    expect(shapeDefaultsFromShape(tyre)).toBeNull();
    expect(shapeDefaultsFromShape(rim)).toBeNull();
  });

  it("includes every setting normalized for active shapeDefaultsAsset kinds in SHAPE_DEFAULT_FIELDS", () => {
    const defaultsSrc = readFileSync(resolve("apps/web/src/lib/shapeDefaults.ts"), "utf8");
    const fieldsBlock = defaultsSrc.slice(defaultsSrc.indexOf("const SHAPE_DEFAULT_FIELDS = ["), defaultsSrc.indexOf("] as const;"));
    const listed = new Set([...fieldsBlock.matchAll(/"([a-zA-Z0-9_]+)"/g)].map((m) => m[1]));

    const wsSrc = readFileSync(resolve("apps/web/src/lib/workplaneSettings.ts"), "utf8");
    const normBlock = wsSrc.slice(wsSrc.indexOf("export function normalizeShapeCustomizations"), wsSrc.indexOf("export const DEFAULT_TAPER_DIMENSION_MAX"));
    const directAssigned = new Set([...normBlock.matchAll(/\bentry\.([a-zA-Z0-9_]+)\s*=/g)].map((m) => m[1]));

    // Intentionally handled outside SHAPE_DEFAULT_FIELDS or intentionally excluded:
    // - width, depth, height, color, maxDimension, vesaSpacing: handled explicitly in shapeDefaultsFromShape
    // - text, brailleText: per-instance text content, not a kind default
    // - hingeAngle: new hinges always start flat (#1336)
    // - brick*, ladder*, stairs*, platform*: kinds where shapeDefaultsAsset returns null
    const intentional = new Set([
      "width", "depth", "height", "color", "maxDimension", "vesaSpacing",
      "text", "brailleText",
      "hingeAngle",
      "brickType", "brickStuds", "brickScale", "brickHollow", "brickPitch",
      "brickPlayUnder", "brickPlayPins", "brickPlayBore", "brickWall",
      "ladderCage", "stairsStyle", "stairsRailing",
      "platformGrating", "platformBarsAlong", "platformOpening",
    ]);

    const missing = [...directAssigned].filter((key) => !listed.has(key) && !intentional.has(key)).sort();
    expect(missing).toEqual([]);
  });
});
