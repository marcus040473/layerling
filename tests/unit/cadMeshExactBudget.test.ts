import { describe, expect, it } from "vitest";
import type { OcctKernel } from "occt-wasm";
import { exactSolidFromMesh, type ExactMeshFallbackReason } from "@/lib/cadMeshExact";
import { MeshBudgetExceeded, meshTimeBudget } from "@/lib/meshTimeBudget";
import { segmentMesh, weldMesh } from "@/lib/meshSurfaceSegments";
import { buildTopology } from "@/lib/meshSurfaceTopology";

// A closed unit cube, 12 triangles, 6 planar faces. No actual kernel is needed to exercise control flow.
const positions = [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1];
const indices = [0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7];

function kernel(overrides: Record<string, (...args: unknown[]) => unknown> = {}) {
  const calls: string[] = [];
  const cad = new Proxy({}, {
    get(_target, property) {
      const key = String(property);
      return (...args: unknown[]) => {
        calls.push(key);
        if (key in overrides) return overrides[key](...args);
        switch (key) {
          case "isValid": case "isSolid": return true;
          case "getVolume": return 1;
          case "getSurfaceArea": return 314;
          case "subShapeCount": return 6;
          case "toBREP": return "brep";
          case "uvFromPoint": return { u: 0, v: 0 };
          case "surfaceNormal": return { x: 0, y: 0, z: 1 };
          case "getSubShapes": return [1];
          case "surfaceType": return "cylinder";
          default: return 1;
        }
      };
    },
  }) as unknown as OcctKernel;
  return { cad, calls };
}

describe("exact mesh budget and fallback", () => {
  it.each([0, -1, NaN, Infinity])("does no work for invalid or empty budget %s", (budgetMs) => {
    const { cad, calls } = kernel();
    const reasons: ExactMeshFallbackReason[] = [];
    expect(exactSolidFromMesh(cad, positions, indices, { budgetMs, now: () => 0, refuseFreeform: true, onFallback: (r) => reasons.push(r) })).toBeNull();
    expect(reasons).toEqual(["timeout"]);
    expect(calls).toEqual([]);
  });

  it("uses a monotonic shared search deadline rather than a new budget for each phase", () => {
    let time = 0;
    const budget = meshTimeBudget(100, () => time);
    time = 74;
    expect(budget.checkSearch).not.toThrow();
    time = 75;
    expect(budget.checkSearch).toThrow(MeshBudgetExceeded);
    expect(budget.check).not.toThrow();
    time = 100;
    expect(budget.check).toThrow(MeshBudgetExceeded);
  });

  it("does not mistake an incomplete search for freeform or start another tolerance or a solid", () => {
    const { cad, calls } = kernel();
    const reasons: ExactMeshFallbackReason[] = [];
    let time = 0;
    let attempts = 0;
    const result = exactSolidFromMesh(cad, positions, indices, {
      budgetMs: 100, now: () => time, refuseFreeform: true,
      debug: (message) => { if (message.startsWith("tolerance ")) { attempts += 1; time = 75; } },
      onFallback: (r) => reasons.push(r),
    });
    expect(result).toBeNull();
    expect(reasons).toEqual(["timeout"]);
    expect(attempts).toBe(1);
    expect(calls).toEqual(["checkpoint", "releaseSince"]);
  });

  it("propagates cancellation from segmentation and topology rather than returning an incomplete result", () => {
    const mesh = weldMesh(positions, indices);
    const stop = () => { throw new MeshBudgetExceeded(); };
    expect(segmentMesh(mesh, { budgetMs: 0 })).toBeNull();
    expect(() => segmentMesh(mesh, { checkBudget: stop })).toThrow(MeshBudgetExceeded);
    const seg = segmentMesh(mesh)!;
    let checks = 0;
    expect(() => buildTopology(seg, new Map(), () => { if (++checks === 10) stop(); })).toThrow(MeshBudgetExceeded);
    expect(checks).toBe(10);
  });

  it.each(["sewAndSolidify", "toBREP", "fromBREP"])("discards a late result of %s and frees the transient shapes", (step) => {
    let time = 0;
    const { cad, calls } = kernel({ [step]: () => { time = 100; return step === "toBREP" ? "brep" : 1; } });
    const reasons: ExactMeshFallbackReason[] = [];
    expect(exactSolidFromMesh(cad, positions, indices, { budgetMs: 100, now: () => time, onFallback: (r) => reasons.push(r) })).toBeNull();
    expect(reasons).toEqual(["timeout"]);
    expect(calls.includes(step)).toBe(true);
    expect(calls.slice(calls.indexOf(step) + 1)).toEqual(["releaseSince"]);
    expect(calls.filter((c) => c === "releaseSince")).toHaveLength(step === "fromBREP" ? 2 : 1);
  });

  it("still returns a successful result on time", () => {
    const { cad, calls } = kernel();
    const reasons: ExactMeshFallbackReason[] = [];
    const exact = exactSolidFromMesh(cad, positions, indices, { budgetMs: 100, now: () => 0, onFallback: (r) => reasons.push(r) });
    expect(exact?.report).toMatchObject({ faces: 6, triangles: 12, plane: 6 });
    expect(reasons).toEqual([]);
    expect(calls).toContain("fromBREP");
  });

  it("refuses an initially fragmented segmentation before constructing any CAD edges", () => {
    const { cad, calls } = kernel();
    const reasons: ExactMeshFallbackReason[] = [];
    const p = [0,0,0,1,0,0,0,1,0,0,0,1];
    const i = [0,2,1,0,1,3,1,2,3,2,0,3];
    expect(exactSolidFromMesh(cad, p, i, { tolerance: 0.002, onFallback: (r) => reasons.push(r) })).toBeNull();
    expect(reasons).toEqual(["too_fragmented"]);
    expect(calls).toEqual(["checkpoint", "releaseSince"]);
  });

  it("rejects a solid whose final face count exceeds the limit", () => {
    const { cad, calls } = kernel({ subShapeCount: () => 7 });
    const reasons: ExactMeshFallbackReason[] = [];
    expect(exactSolidFromMesh(cad, positions, indices, { onFallback: (r) => reasons.push(r) })).toBeNull();
    expect(reasons).toEqual(["too_fragmented"]);
    expect(calls).not.toContain("toBREP");
  });

  it("does not retry a cylinder as facets after sewing fails and demotion would exceed the limit", () => {
    const n = 32, p: number[] = [], i: number[] = [];
    for (const z of [0, 5]) for (let k = 0; k < n; k += 1) {
      const a = 2 * Math.PI * k / n;
      p.push(10 * Math.cos(a), 10 * Math.sin(a), z);
    }
    p.push(0, 0, 0, 0, 0, 5);
    for (let k = 0; k < n; k += 1) {
      const l = (k + 1) % n;
      i.push(k,l,n+l,k,n+l,n+k,2*n,l,k,2*n+1,n+k,n+l);
    }
    const { cad, calls } = kernel({ sewAndSolidify: () => { throw new Error("forced sewing failure"); } });
    const reasons: ExactMeshFallbackReason[] = [];
    expect(exactSolidFromMesh(cad, p, i, { tolerance: 0.002, onFallback: (r) => reasons.push(r) })).toBeNull();
    expect(reasons).toEqual(["too_fragmented"]);
    expect(calls.filter((c) => c === "sewAndSolidify")).toHaveLength(5);
    expect(calls).not.toContain("toBREP");
  });
});
