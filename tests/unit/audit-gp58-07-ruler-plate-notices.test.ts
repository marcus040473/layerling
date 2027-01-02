import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { printerPlateDimensionsLabel } from "@/components/workplane/viewportScene";
import { rulerTicks } from "@/lib/rulerDimensions";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";

describe("Audit gp58-07: straight ruler ticks, printer plate label, removed-feature notice, and section SVG metadata use workspace units", () => {
  it("rulerTicks supports cm, m, ft, and stud scales in addition to mm and in", () => {
    const cm = rulerTicks(100, "cm");
    expect(cm.filter((tick) => tick.label !== undefined).map((tick) => tick.label)).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);

    const stud = rulerTicks(40, "stud");
    expect(stud.filter((tick) => tick.label !== undefined).map((tick) => tick.label)).toEqual(["0", "1", "2", "3", "4", "5"]);
    expect(stud[4]?.offset).toBeCloseTo(8, 6);

    const meters = rulerTicks(50, "m");
    expect(meters.filter((tick) => tick.label !== undefined).map((tick) => tick.label)).toEqual(["0", "0.01", "0.02", "0.03", "0.04", "0.05"]);

    const feet = rulerTicks(50.8, "ft");
    expect(feet.filter((tick) => tick.label !== undefined).map((tick) => tick.label)).toEqual(['0"', '1"', '2"']);
  });

  it("LayerlingEditor uses edgeHistoryLabel in workspace units for status.removedFeature and formats section SVG offset in workspace units", () => {
    const source = readFileSync(resolve(__dirname, "../../apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    const removeIdx = source.indexOf('setNotice(t("status.removedFeature"');
    expect(removeIdx).toBeGreaterThan(0);
    const removeSnippet = source.slice(removeIdx, removeIdx + 160);
    expect(removeSnippet).toContain("edgeHistoryLabel(option, workspaceSettingsRef.current)");

    const svgStart = source.indexOf("const buildSectionSvg = useCallback(");
    const svgEnd = source.indexOf("const sectionSketchAt = useCallback(", svgStart);
    const svgSection = source.slice(svgStart, svgEnd);
    expect(svgSection).not.toContain("${formatSectionOffset(offset)} mm");
  });

  it("viewportScene WorkplanePrinterLabel formats dimensions in workspace units instead of hardcoded mm", () => {
    const source = readFileSync(resolve(__dirname, "../../apps/web/src/components/workplane/viewportScene.ts"), "utf8");
    const idx = source.indexOf('printerLabel.name = "WorkplanePrinterLabel"');
    expect(idx).toBeGreaterThan(0);
    const block = source.slice(Math.max(0, idx - 600), idx);
    expect(block).not.toContain("${printer.height} mm");

    const mm = { ...DEFAULT_WORKPLANE_WORKSPACE };
    const inchDec = { ...mm, units: "Imperial", scale: "1:1 (inches)", inchFormat: "decimal" as const };
    const stud = { ...mm, units: "Bricks", scale: "1:1 (studs)" };
    expect(printerPlateDimensionsLabel({ width: 254, depth: 254, height: 254 }, mm)).toBe("254 × 254 × 254 mm");
    expect(printerPlateDimensionsLabel({ width: 254, depth: 254, height: 254 }, inchDec)).toBe("10 × 10 × 10 in");
    expect(printerPlateDimensionsLabel({ width: 256, depth: 256, height: 256 }, stud)).toBe("32 × 32 × 32 stud");
    expect(printerPlateDimensionsLabel({ width: 254, depth: 254, height: 254, round: true }, inchDec)).toBe("Ø 10 × 10 in");
  });
});
