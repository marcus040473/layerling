// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearanceMarkFor, clearanceRows, formatClearanceVolume } from "@/components/workplane/ClearancePanel";
import { formatPrintCheckArea, PrintCheckPanel, printCheckRows } from "@/components/workplane/PrintCheckPanel";
import { findingLine, findingValueText } from "@/components/workplane/findingText";
import { clearancePairKey, type ClearanceResult } from "@/lib/clearanceCheck";
import { setLanguage, t } from "@/lib/i18n";
import { formatGapWithUnit, formatLengthWithUnit, lengthDisplayUnit } from "@/lib/measurementUnits";
import { overhangFiguresText } from "@/lib/overhangFigures";
import type { PrintCheckResult } from "@/lib/printCheck";
import { SCALE_MIN_SIZE_MM } from "@/lib/scaleByPercent";
import { MIN_TEXT_PATH_LENGTH } from "@/lib/textPath";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { MeasurementAccuracy, WorkplaneWorkspaceSettings } from "@/types/layerling";
import { editorSource } from "./editorPiece";

const MM_WS: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE };
const IN_FRAC_WS: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Imperial", scale: "1:1 (inches)", inchFormat: "fraction" };
const IN_DEC_WS: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Imperial", scale: "1:1 (inches)", inchFormat: "decimal" };
const FT_WS: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Imperial", scale: "1:1 (feet)", inchFormat: "decimal" };
const CM_WS: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Metric (Default)", scale: "1:10 (centimeters)" };
const M_WS: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Metric (Default)", scale: "1:1000 (meters)" };

let activeRoot: Root | null = null;
let activeContainer: HTMLDivElement | null = null;

afterEach(() => {
  if (activeRoot) {
    act(() => activeRoot!.unmount());
    activeRoot = null;
  }
  activeContainer?.remove();
  activeContainer = null;
  setLanguage("en", false);
});

describe("GP58-27 Task 1: workspace-unit areas, volumes, overhangs, and non-mm texts", () => {
  it("keeps mm area formatting character-for-character identical and formats imperial/metric areas without zeroing positive values", async () => {
    // mm unchanged
    expect(formatPrintCheckArea(0, MM_WS)).toBe("0.00 mm²");
    expect(formatPrintCheckArea(0.002, MM_WS)).toBe("0.002 mm²");
    expect(formatPrintCheckArea(0.0004, MM_WS)).toBe("0.0004 mm²");
    expect(formatPrintCheckArea(0.5, MM_WS)).toBe("0.50 mm²");
    expect(formatPrintCheckArea(57.6, MM_WS)).toBe("57.6 mm²");
    expect(formatPrintCheckArea(120, MM_WS)).toBe("1.20 cm²");
    expect(formatPrintCheckArea(12_345, MM_WS)).toBe("123.5 cm²");

    // inches
    expect(formatPrintCheckArea(0, IN_DEC_WS)).toBe("0.00 in²");
    expect(formatPrintCheckArea(1, IN_DEC_WS)).toBe("0.002 in²");
    expect(formatPrintCheckArea(645.16, IN_DEC_WS)).toBe("1.00 in²");
    expect(formatPrintCheckArea(6451.6, IN_DEC_WS)).toBe("10.0 in²");
    // Tiny positive area never rounds to 0
    const tinyIn = formatPrintCheckArea(0.001, IN_DEC_WS);
    expect(tinyIn).toMatch(/^0\.0+2 in²$/);
    expect(Number.parseFloat(tinyIn)).toBeGreaterThan(0);

    // feet: in² below 1 ft², ft² from 1 ft² up
    expect(formatPrintCheckArea(100, FT_WS)).toBe("0.155 in²");
    expect(formatPrintCheckArea(304.8 * 304.8, FT_WS)).toBe("1.00 ft²");
    expect(formatPrintCheckArea(10 * 304.8 * 304.8, FT_WS)).toBe("10.0 ft²");

    // cm and m
    expect(formatPrintCheckArea(1, CM_WS)).toBe("0.01 cm²");
    expect(formatPrintCheckArea(0.01, CM_WS)).toBe("0.0001 cm²");
    expect(formatPrintCheckArea(40_000, M_WS)).toBe("0.040 m²");
    expect(formatPrintCheckArea(1, M_WS)).toBe("0.01 cm²");

    // German decimal comma
    await setLanguage("de", false);
    expect(formatPrintCheckArea(1, IN_DEC_WS)).toBe("0,002 in²");
    expect(formatPrintCheckArea(304.8 * 304.8, FT_WS)).toBe("1,00 ft²");
  });

  it("formats clearance overlap volumes in workspace units (in³/ft³/cm³/m³) while keeping mm identical across locales", async () => {
    const result: ClearanceResult = {
      parts: [
        { key: "a", id: "a", name: "Box", part: 0, box: { min: [0, 0, 0], max: [20, 20, 20] }, triangles: 12 },
        { key: "b", id: "b", name: "Pin", part: 0, box: { min: [10, 0, 0], max: [30, 20, 20] }, triangles: 12 },
      ],
      overlaps: [{ a: "a", b: "b", volumeMm3: 16_387.064, center: [15, 10, 10], box: { min: [10, 0, 0], max: [20, 20, 20] } }],
      touching: [],
      tight: [],
      fine: [],
      clearCount: 0,
      unchecked: [],
      notClosed: [],
      lids: [{
        key: "lid:l:a",
        lid: "l",
        lidName: "Lid",
        body: "a",
        bodyName: "Box",
        overlap: { volumeMm3: 10, center: [10, 20, 10], box: { min: [0, 18, 0], max: [20, 22, 20] } },
        gapMm: null,
        tight: false,
      }],
      tooFew: false,
    };

    // mm stays exact
    expect(clearanceMarkFor(result, clearancePairKey("a", "b"), MM_WS, 1)?.label).toBe("16,387.1 mm³");
    expect(clearanceMarkFor(result, "lid:l:a", MM_WS, 1)?.label).toBe("10.0 mm³");
    expect(clearanceRows(result, MM_WS)[1].detail).toBe("16,387.1 mm³ in common, prints as one piece");
    expect(clearanceRows(result, MM_WS)[0].detail).toBe("closed: does not go on, 10.0 mm³ in the way");

    // inches
    expect(clearanceMarkFor(result, clearancePairKey("a", "b"), IN_DEC_WS, 1)?.label).toBe("1.00 in³");
    expect(clearanceMarkFor(result, "lid:l:a", IN_DEC_WS, 1)?.label).toBe("0.001 in³");
    expect(clearanceRows(result, IN_DEC_WS)[1].detail).toBe("1.00 in³ in common, prints as one piece");
    expect(clearanceRows(result, IN_DEC_WS)[0].detail).toBe("closed: does not go on, 0.001 in³ in the way");

    // tiny positive overlap volume never prints 0
    const tinyVol = formatClearanceVolume(0.01, IN_DEC_WS);
    expect(tinyVol).toMatch(/^0\.0+6 in³$/);
    expect(Number.parseFloat(tinyVol)).toBeGreaterThan(0);

    // ft switches to ft³ at 1 ft³
    expect(formatClearanceVolume(304.8 ** 3, FT_WS)).toBe("1.00 ft³");
    expect(formatClearanceVolume(16_387.064, FT_WS)).toBe("1.00 in³");

    // German decimal comma
    await setLanguage("de", false);
    expect(clearanceRows(result, IN_DEC_WS)[1].detail).toBe("1,00 in³ gemeinsam, wird als ein Stück gedruckt");

    // Arabic & Hebrew RTL keep mm exact and isolate in³ with LRI/PDI
    await setLanguage("ar", false);
    expect(clearanceRows(result, MM_WS)[0].detail).toContain("مم³");
    expect(clearanceRows(result, IN_DEC_WS)[1].detail).toContain("\u20661.00 in³\u2069");
    expect(clearanceRows(result, IN_DEC_WS)[0].detail).toContain("\u20660.001 in³\u2069");

    await setLanguage("he", false);
    expect(clearanceRows(result, MM_WS)[0].detail).toContain("מ״מ³");
    expect(clearanceRows(result, IN_DEC_WS)[1].detail).toContain("\u20661.00 in³\u2069");
  });

  it("formats overhangFiguresText in workspace units while keeping mm identical and non-zero for tiny overhangs", async () => {
    const figures = { angle: 45, areaMm2: 645.16, steepest: { degrees: 61.2, id: "s1", name: "Lid" } };
    expect(overhangFiguresText(figures, MM_WS)).toBe("Steepest overhang 61° on \"Lid\" · 6.5 cm² beyond 45° need supports");
    expect(overhangFiguresText(figures, IN_DEC_WS)).toBe("Steepest overhang 61° on \"Lid\" · 1 in² beyond 45° need supports");

    const tiny = overhangFiguresText({ angle: 45, areaMm2: 0.2, steepest: { degrees: 60, id: "s1", name: "Pin" } }, IN_DEC_WS);
    expect(tiny).toContain("0.0003 in²");
    expect(tiny).not.toContain(" 0 in²");

    const bigFt = overhangFiguresText({ angle: 45, areaMm2: 2 * 304.8 * 304.8, steepest: { degrees: 60, id: "s1", name: "Roof" } }, FT_WS);
    expect(bigFt).toContain("2 ft²");

    await setLanguage("de", false);
    expect(overhangFiguresText({ angle: 45, areaMm2: 1000, steepest: { degrees: 60, id: "s1", name: "Deckel" } }, IN_DEC_WS)).toContain("1,6 in²");

    await setLanguage("ar", false);
    expect(overhangFiguresText(figures, MM_WS)).toContain("سم²");
    expect(overhangFiguresText(figures, IN_DEC_WS)).toContain("\u20661 in²\u2069");
  });

  it("renders PrintCheckPanel rows and hint in inches/feet without hardcoded mm in the hint while keeping nozzle in mm", () => {
    const result: PrintCheckResult = {
      nozzleMm: 0.4,
      minimumWallMm: 0.8,
      wallTriangles: 100,
      thinWalls: {
        places: [{ id: "a", name: "Wall", thinnestMm: 0.4, areaMm2: 645.16, point: [0, 5, 0], box: { min: [0, 0, 0], max: [10, 10, 1] } }],
        painted: [],
      },
      pieces: [{ key: "a", ids: ["a"], name: "Tower", onPlate: true, floating: false, belowPlate: false, smallContact: true, heightMm: 50.8, footprintMm2: 10, box: { min: [0, 0, 0], max: [4, 50.8, 4] } }],
      overhang: { angle: 45, areaMm2: 645.16, steepest: { degrees: 60, id: "a", name: "Wall" } },
      openMeshes: [],
      unchecked: [],
      joined: true,
    };

    const inRows = printCheckRows(result, IN_DEC_WS);
    expect(inRows.find((r) => r.line === "thin")?.detail).toContain("1.00 in²");
    expect(inRows.find((r) => r.line === "contact")?.detail).toContain("0.016 in²");
    expect(inRows.find((r) => r.line === "overhang")?.detail).toContain("1 in²");

    const panelProps = (workspace: WorkplaneWorkspaceSettings) => ({
      scope: "All bodies",
      settings: { nozzle: 0.4 },
      workspace,
      result,
      running: false,
      stale: false,
      error: null,
      shown: [] as const,
      onChange: vi.fn(),
      onCheck: vi.fn(),
      onShow: vi.fn(),
      onExport: vi.fn(),
      onClose: vi.fn(),
    });

    activeContainer = document.createElement("div");
    document.body.appendChild(activeContainer);
    activeRoot = createRoot(activeContainer);
    act(() => activeRoot!.render(createElement(PrintCheckPanel, panelProps(IN_DEC_WS))));
    const hintIn = activeContainer.querySelector(".clearance-hint")?.textContent ?? "";
    expect(hintIn).toContain("0.002 in²");
    expect(hintIn).toContain("0.020 in²");
    expect(hintIn).toContain("1 in");
    expect(hintIn).not.toMatch(/\bmm\b|mm²/);
    // Nozzle stays mm
    expect(activeContainer.querySelector(".print-check-nozzle-field span")?.textContent).toBe("mm");

    // In mm, hint keeps exact mm wording
    act(() => activeRoot!.render(createElement(PrintCheckPanel, panelProps(MM_WS))));
    const hintMm = activeContainer.querySelector(".clearance-hint")?.textContent ?? "";
    expect(hintMm).toBe(
      "Measured on the triangle mesh. Left out: thin places under 1.00 mm² and sharp edges. A part within 0.05 mm of the plate or of another part stands on it. Small contact: under 0.5 mm² of footprint, 0.10 mm above the plate, for each mm of height.",
    );
  });

  it("formats findingText areas in workspace units", () => {
    const adhesion = { id: "f1", kind: "adhesion" as const, level: "hint" as const, partIds: ["a"], areaMm2: 645.16, point: [0, 0, 0] as [number, number, number] };
    expect(findingValueText(adhesion, MM_WS)).toBe("first layer 6.45 cm²");
    expect(findingValueText(adhesion, IN_DEC_WS)).toBe("first layer 1.00 in²");

    const overhang = { id: "f2", kind: "overhang" as const, level: "problem" as const, partIds: ["a"], areaMm2: 645.16, value: 62, layerFrom: 1, layerTo: 5, zFrom: 0.2, zTo: 1, point: [0, 1, 0] as [number, number, number] };
    expect(findingLine(overhang, MM_WS)).toContain("6.45 cm²");
    expect(findingLine(overhang, IN_DEC_WS)).toContain("1.00 in²");
  });

  it("formats scalePercent.errorTooSmall and status.textPathNone in workspace units while keeping MCP scale_objects in mm", async () => {
    const scaleSrc = editorSource('const planScaleByPercent = useCallback(', 'const scaleSelectionByPercent = useCallback(');
    expect(scaleSrc).toContain('scalePercent.errorTooSmallUnit');
    expect(scaleSrc).toContain('options?.inMillimeters');

    const mcpScaleSrc = editorSource('const result = planScaleByPercent(ids, percent, mode', 'if (!result.ok) throw new Error(result.message);');
    expect(mcpScaleSrc).toContain('inMillimeters: true');

    const textPathSrc = editorSource('const drawn = textPathFromSketch(drawnProfile', 'if (bodyLocked(editedBody))');
    expect(textPathSrc).toContain('status.textPathNoneUnit');

    // Verify exact formatted values
    expect(t("scalePercent.errorTooSmall", { name: "Pin" })).toBe("\"Pin\" would become smaller than 0.01 mm.");
    expect(t("scalePercent.errorTooSmallUnit", { name: "Pin", min: formatGapWithUnit(SCALE_MIN_SIZE_MM, IN_DEC_WS) })).toBe("\"Pin\" would become smaller than 0.0004 in.");
    expect(t("scalePercent.errorTooSmallUnit", { name: "Pin", min: formatGapWithUnit(SCALE_MIN_SIZE_MM, FT_WS) })).toBe("\"Pin\" would become smaller than 0.00003 ft.");

    expect(t("status.textPathNone")).toBe("Draw a line at least 1 mm long for the text to follow");
    const minFrac = formatLengthWithUnit(MIN_TEXT_PATH_LENGTH, { ...IN_FRAC_WS, accuracy: Math.max(IN_FRAC_WS.accuracy, 2) as MeasurementAccuracy });
    const minDec = formatLengthWithUnit(MIN_TEXT_PATH_LENGTH, { ...IN_DEC_WS, accuracy: Math.max(IN_DEC_WS.accuracy, 2) as MeasurementAccuracy });
    const minFt = formatLengthWithUnit(MIN_TEXT_PATH_LENGTH, { ...FT_WS, accuracy: Math.max(FT_WS.accuracy, lengthDisplayUnit(FT_WS).label === "ft" ? 4 : 2) as MeasurementAccuracy });
    expect(t("status.textPathNoneUnit", { min: minFrac })).toBe("Draw a line at least 3/64 in long for the text to follow");
    expect(t("status.textPathNoneUnit", { min: minDec })).toBe("Draw a line at least 0.04 in long for the text to follow");
    expect(t("status.textPathNoneUnit", { min: minFt })).toBe("Draw a line at least 0.0033 ft long for the text to follow");

    await setLanguage("de", false);
    expect(t("scalePercent.errorTooSmallUnit", { name: "Stift", min: formatGapWithUnit(SCALE_MIN_SIZE_MM, IN_DEC_WS) })).toBe("„Stift“ würde kleiner als 0,0004 in.");
    expect(t("status.textPathNoneUnit", { min: formatLengthWithUnit(MIN_TEXT_PATH_LENGTH, { ...IN_DEC_WS, accuracy: 2 }) })).toBe("Zeichne eine mindestens 0,04 in lange Linie, der der Text folgen soll");

    await setLanguage("ar", false);
    expect(t("scalePercent.errorTooSmallUnit", { name: "A", min: formatGapWithUnit(SCALE_MIN_SIZE_MM, IN_DEC_WS) })).toContain("\u20660.0004 in\u2069");
    expect(t("status.textPathNoneUnit", { min: minDec })).toContain("\u20660.04 in\u2069");
  });
});
