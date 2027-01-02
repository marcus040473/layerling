import { describe, expect, it } from "vitest";
import { normalizeFlexiOptions } from "@/lib/flexiJoints";
import { runMcpAction } from "./helpers/mcpActionHarness";

describe("audit gp57-16: flexi_joints refuses negative start and end", () => {
  const shape = { id: "b1", name: "Box", kind: "box" };

  function makeScope(onMakeFlexi: (asked: Record<string, unknown>) => void) {
    return {
      mcpObjectIds: (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []),
      currentShapes: () => [shape],
      normalizeFlexiOptions,
      mcpShapeSummary: (s: unknown) => s,
      makeFlexi: async (asked: Record<string, unknown>) => {
        onMakeFlexi(asked);
        return { ok: true, id: "b1", joints: 3, links: 4, swing: 30, axis: "x", bend: "side" };
      },
    };
  }

  it("refuses negative start or end (number or numeric string)", async () => {
    let called = false;
    const scope = makeScope(() => { called = true; });
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], start: -5 }, scope)).rejects.toThrow("start must be 0 or greater");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], end: -0.5 }, scope)).rejects.toThrow("end must be 0 or greater");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], start: "-2" }, scope)).rejects.toThrow("start must be 0 or greater");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], end: "-3" }, scope)).rejects.toThrow("end must be 0 or greater");
    expect(called).toBe(false);
  });

  it("allows 0, positive values, numeric strings, null and blank strings for start/end", async () => {
    const calls: Record<string, unknown>[] = [];
    const scope = makeScope((asked) => { calls.push(asked); });
    await runMcpAction("flexi_joints", { ids: ["b1"], start: 0, end: 0 }, scope);
    await runMcpAction("flexi_joints", { ids: ["b1"], start: "12", end: "10" }, scope);
    await runMcpAction("flexi_joints", { ids: ["b1"], start: null, end: "" }, scope);
    expect(calls).toHaveLength(3);
  });

  it("validates positions array and refuses wrong types or non-positive entries", async () => {
    const calls: Record<string, unknown>[] = [];
    const scope = makeScope((asked) => { calls.push(asked); });
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], positions: "25,45" }, scope)).rejects.toThrow("positions must be an array of finite numbers");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], positions: 25 }, scope)).rejects.toThrow("positions must be an array of finite numbers");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], positions: ["25"] }, scope)).rejects.toThrow("positions must be an array of finite numbers");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], positions: [25, NaN] }, scope)).rejects.toThrow("positions must be an array of finite numbers");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], positions: [25, -5] }, scope)).rejects.toThrow("positions must be greater than 0");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], positions: [0, 25] }, scope)).rejects.toThrow("positions must be greater than 0");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], positions: [45, 45] }, scope)).rejects.toThrow("positions must not contain duplicate values");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], positions: [25, 45, 25.0] }, scope)).rejects.toThrow("positions must not contain duplicate values");
    const tooMany = Array.from({ length: 31 }, (_, i) => (i + 1) * 5);
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], positions: tooMany }, scope)).rejects.toThrow("positions can have at most 30 joints");
    expect(calls).toHaveLength(0);

    await runMcpAction("flexi_joints", { ids: ["b1"], positions: [25, 45, 100] }, scope);
    await runMcpAction("flexi_joints", { ids: ["b1"], positions: [] }, scope);
    await runMcpAction("flexi_joints", { ids: ["b1"], positions: null }, scope);
    expect(calls).toHaveLength(3);
    expect(calls[0].positions).toEqual([25, 45, 100]);
  });
});
