import { beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { WorkplaneShape } from "@/types/layerling";

vi.mock("@/lib/brepKernel", async () => {
  const brep = await import("brepjs");
  const { OcctKernel } = await import("occt-wasm");
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  let ready: Promise<typeof brep> | null = null;
  let raw: Awaited<ReturnType<typeof OcctKernel.init>> | null = null;
  return {
    occtKernel: () => raw,
    dropOcctKernel: () => undefined,
    loadBrepWithOcct: () =>
      (ready ??= (async () => {
        const kernel = await OcctKernel.init({ wasm });
        raw = kernel;
        brep.registerKernel("occt-wasm", brep.OcctWasmAdapter.fromKernel(kernel));
        return brep;
      })()),
  };
});

let exportShapesToStep: typeof import("@/lib/stepExport").exportShapesToStep;

beforeAll(async () => {
  ({ exportShapesToStep } = await import("@/lib/stepExport"));
  const { loadBrepWithOcct } = await import("@/lib/brepKernel");
  await loadBrepWithOcct();
});

function box(name: string, x = 0): WorkplaneShape {
  return {
    id: `b_${x}`,
    name,
    kind: "box",
    color: "#e63946",
    x,
    z: 0,
    size: 20,
    width: 20,
    depth: 20,
    height: 20,
    rotation: 0,
  } as WorkplaneShape;
}

describe("Audit gp58-10: STEP export never leaks OCCT internal XCAF label for blank part names", () => {
  it("falls back to Body N when a shape name is empty or whitespace-only", async () => {
    const { importedStepFileWithXcaf } = await import("@/lib/stepAssemblyImport");
    const res = await exportShapesToStep([box("   ", -20), box("\x00\x07", 20)]);
    const text = await res.blob.text();
    expect(text).not.toContain("=>[0:");
    expect(text).toContain("PRODUCT('Body 1','Body 1'");
    expect(text).toContain("PRODUCT('Body 2','Body 2'");
    const back = await importedStepFileWithXcaf("blank.step", await res.blob.arrayBuffer());
    expect(back?.shapes.map((s) => s.name)).toEqual(["Body 1", "Body 2"]);
  });
});
