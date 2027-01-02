// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SurfaceTextureCard } from "@/components/workplane/ShapeInspector";
import { DEFAULT_SURFACE_TEXTURE, normalizeSurfaceTexture, type SurfaceTextureSettings } from "@/lib/surfaceTexture";
import { forgetSurfaceTexture, rememberSurfaceTexture, surfaceTextureStart } from "@/lib/surfaceTextureMemory";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const makeBox = (id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color: "#3b82f6",
    x: 0,
    z: 0,
    elevation: 0,
    size: 40,
    width: 40,
    depth: 40,
    height: 30,
    rotation: 0,
    ...extra,
  } as WorkplaneShape);

describe("Audit gp58-18: SurfaceTextureCard syncs crackGold on hasSurfaceFill changes and skips remembering aborted applies", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    container = null;
    root = null;
    forgetSurfaceTexture();
  });

  const clickApply = async () => {
    const applyBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>("button")).find((btn) =>
      /apply|anwenden|change texture|muster ändern/i.test(btn.textContent ?? ""),
    );
    expect(applyBtn).toBeDefined();
    await act(async () => { applyBtn!.click(); });
  };

  it("clears crackGold when gold is deleted while the body stays selected or when switching to an identical textured body without gold", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    const crackSettings = normalizeSurfaceTexture({
      ...DEFAULT_SURFACE_TEXTURE,
      pattern: "cracks",
      direction: "inward",
      crackGold: true,
    });
    const historyFor = (base: WorkplaneShape) => [
      { id: "st-1", createdAt: 1, feature: { kind: "surfaceTexture" as const, amount: 0 }, before: base },
    ];
    const body1 = makeBox("body-1", { surfaceTexture: crackSettings, edgeTreatmentHistory: historyFor(makeBox("body-1")) });
    const body2 = makeBox("body-2", { surfaceTexture: crackSettings, edgeTreatmentHistory: historyFor(makeBox("body-2")) });

    const applied: SurfaceTextureSettings[] = [];
    const onApply = vi.fn(async (settings: SurfaceTextureSettings) => {
      applied.push(settings);
      return true;
    });

    await act(async () => {
      root!.render(createElement(SurfaceTextureCard, {
        shape: body1,
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        disabled: false,
        open: true,
        onOpenChange: () => {},
        onRemove: () => {},
        hasSurfaceFill: true,
        onApply,
      }));
    });
    await clickApply();
    expect(applied.at(-1)?.crackGold).toBe(true);

    // 1. User deletes the crack-gold filler while body1 remains selected: hasSurfaceFill flips to false.
    await act(async () => {
      root!.render(createElement(SurfaceTextureCard, {
        shape: body1,
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        disabled: false,
        open: true,
        onOpenChange: () => {},
        onRemove: () => {},
        hasSurfaceFill: false,
        onApply,
      }));
    });
    await clickApply();
    expect(applied.at(-1)?.crackGold).toBe(false);

    // 2. Undo restores the gold filler while body1 remains selected: hasSurfaceFill flips back to true.
    await act(async () => {
      root!.render(createElement(SurfaceTextureCard, {
        shape: body1,
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        disabled: false,
        open: true,
        onOpenChange: () => {},
        onRemove: () => {},
        hasSurfaceFill: true,
        onApply,
      }));
    });
    await clickApply();
    expect(applied.at(-1)?.crackGold).toBe(true);

    // 3. Switch selection directly from body1 (has gold) to body2 (same surfaceTexture settings, no gold).
    await act(async () => {
      root!.render(createElement(SurfaceTextureCard, {
        shape: body2,
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        disabled: false,
        open: true,
        onOpenChange: () => {},
        onRemove: () => {},
        hasSurfaceFill: false,
        onApply,
      }));
    });
    await clickApply();
    expect(applied.at(-1)?.crackGold).toBe(false);
  });

  it("does not leak aborted texture settings into surfaceTextureStart() when onApply returns false", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    // Seed memory with an earlier completed texture ("honeycomb"), then open a body with "bricks" whose apply aborts.
    rememberSurfaceTexture(normalizeSurfaceTexture({ ...DEFAULT_SURFACE_TEXTURE, pattern: "honeycomb" }));
    const brickBody = makeBox("brick-1", {
      surfaceTexture: normalizeSurfaceTexture({ ...DEFAULT_SURFACE_TEXTURE, pattern: "bricks" }),
      edgeTreatmentHistory: [{ id: "st-1", createdAt: 1, feature: { kind: "surfaceTexture" as const, amount: 0 }, before: makeBox("brick-1") }],
    });
    const abortedApply = vi.fn(async () => false);

    await act(async () => {
      root!.render(createElement(SurfaceTextureCard, {
        shape: brickBody,
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        disabled: false,
        open: true,
        onOpenChange: () => {},
        onRemove: () => {},
        hasSurfaceFill: false,
        onApply: abortedApply,
      }));
    });
    await clickApply();

    expect(abortedApply).toHaveBeenCalledTimes(1);
    expect(surfaceTextureStart().pattern).toBe("honeycomb");

    // Verify LayerlingEditor.textureSelectedSurface returns false when aborted/refused and true on commit.
    const editor = readFileSync(path.resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    const start = editor.indexOf("const textureSelectedSurface = useCallback(");
    const end = editor.indexOf("/**\n   * Copies the texture of the selected body", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const fnBody = editor.slice(start, end);
    expect(fnBody).toContain("if (!made) return false;");
    expect(fnBody).toContain("return commitShapes(");
  });
});
