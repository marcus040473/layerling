// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { lightOutlineFromSvg } from "@/lib/editorLightLetters";
import { toolDrawingFromSvg } from "@/lib/editorToolInsert";
import { svgUnitInMm } from "@/lib/toolInsert";

describe("Audit gp58-07: SVG physical-unit scaling in tool insert and light letters", () => {
  it("keeps true physical size when SVG specifies physical root width/height without a viewBox", () => {
    const inchSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="2in" height="2in"><rect width="2in" height="2in"/></svg>';
    const cmSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="5cm" height="5cm"><rect width="5cm" height="5cm"/></svg>';
    const mmSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="50mm"><rect width="50mm" height="50mm"/></svg>';
    const unitlessInInchViewport = '<svg xmlns="http://www.w3.org/2000/svg" width="2in" height="2in"><rect width="192" height="192"/></svg>';

    expect(toolDrawingFromSvg(inchSvg).width).toBeCloseTo(50.8, 1);
    expect(toolDrawingFromSvg(cmSvg).width).toBeCloseTo(50, 1);
    expect(toolDrawingFromSvg(mmSvg).width).toBeCloseTo(50, 1);
    expect(toolDrawingFromSvg(unitlessInInchViewport).width).toBeCloseTo(50.8, 1);

    expect(lightOutlineFromSvg(inchSvg).height).toBeCloseTo(50.8, 1);
    expect(lightOutlineFromSvg(cmSvg).height).toBeCloseTo(50, 1);
    expect(lightOutlineFromSvg(mmSvg).height).toBeCloseTo(50, 1);
  });

  it("uses root height with viewBox when root width is omitted", () => {
    const heightOnlySvg = '<svg xmlns="http://www.w3.org/2000/svg" height="2in" viewBox="0 0 100 100"><rect width="100" height="100"/></svg>';

    expect(svgUnitInMm(heightOnlySvg)).toBeCloseTo(0.508, 6);
    expect(toolDrawingFromSvg(heightOnlySvg).width).toBeCloseTo(50.8, 1);
    expect(lightOutlineFromSvg(heightOnlySvg).height).toBeCloseTo(50.8, 1);
  });
});
