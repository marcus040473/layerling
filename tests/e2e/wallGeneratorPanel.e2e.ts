// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import manifoldModule from "manifold-3d";
import { ShapeLibraryList } from "@/components/workplane/ShapeLibraryList";
import type { IndexedMesh } from "@/generators/engine/build";
import { GeneratorPanel, type WallGenPreview } from "@/generators/ui/GeneratorPanel";
import { setLanguage } from "@/lib/i18n";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { libraryShapeAssets, shapeAssetMenuLabel } from "@/lib/shapeCatalog";

const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => kernel.runtime,
}));
beforeAll(async () => {
  kernel.runtime = manifoldModule().then((runtime) => { runtime.setup(); rememberManifoldRuntime(runtime); return runtime; });
  await kernel.runtime;
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(async () => {
  window.localStorage.clear();
  await setLanguage("de", false);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

function mount(element: Parameters<Root["render"]>[0]) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(element));
  return container;
}

function typeInto(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    input.focus();
    setter.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function waitFor(check: () => boolean, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  }
  throw new Error("Timed out waiting for condition");
}

describe("Skådis wall part generator panel", () => {
  it("lists the Skådis holder in the shape library under systems and finds it by search", async () => {
    await setLanguage("en", false);
    const panel = mount(createElement(ShapeLibraryList<(typeof libraryShapeAssets)[number]>, {
      shapes: libraryShapeAssets,
      label: (shape) => shapeAssetMenuLabel(shape).replace(/\s+/g, " "),
      renderTile: (shape) => createElement("button", { key: shape.id, type: "button", "data-shape": shape.id }, shape.name),
      customShapes: null,
    }));
    const systems = panel.querySelector('section[aria-label="Systems & templates"]')!;
    expect([...systems.querySelectorAll<HTMLElement>("[data-shape]")].map((el) => el.dataset.shape)).toContain("wallGenerator");

    const search = panel.querySelector<HTMLInputElement>(".shape-library-search input")!;
    typeInto(search, "skadis");
    expect([...panel.querySelectorAll<HTMLElement>("[data-shape]")].map((el) => el.dataset.shape)).toContain("wallGenerator");
  });

  it("names the Skådis holder in the user's language in the library", async () => {
    const asset = libraryShapeAssets.find((shape) => shape.id === "wallGenerator")!;
    await setLanguage("en", false);
    expect(shapeAssetMenuLabel(asset)).toBe("Skådis holder");
    await setLanguage("de", false);
    expect(shapeAssetMenuLabel(asset)).toBe("Skådis-Halter");
  });

  it("builds a wall preview, rejects impossible values with a red message, switches presets and inserts a mesh", async () => {
    let preview: WallGenPreview = null;
    let inserted: { mesh: IndexedMesh; name: string } | null = null;
    const panel = mount(createElement(GeneratorPanel, {
      bed: { width: 220, depth: 220, height: 250 },
      onPreview: (next) => { preview = next; },
      onInsert: (mesh, name) => { inserted = { mesh, name }; },
      onClose: () => {},
    }));

    expect(panel.querySelector('[data-testid="wallgen-current-name"]')!.textContent).toBe("Sortimentsbehälter");
    await waitFor(() => preview !== null && preview.board !== null);
    expect(preview!.mesh.indices.length).toBeGreaterThan(0);

    // Print view removes the ghost board.
    act(() => panel.querySelector<HTMLButtonElement>('[data-testid="wallgen-view-druck"]')!.click());
    await waitFor(() => preview !== null && preview.board === null);

    // An out-of-range value stays in the input, marks the field red, clears the preview and disables export/insert.
    const widthInput = panel.querySelector<HTMLInputElement>('[data-testid="wallgen-innerWidth"]')!;
    typeInto(widthInput, "-10");
    expect(widthInput.getAttribute("aria-invalid")).toBe("true");
    expect(panel.textContent).toContain("muss größer als 0 sein");
    expect(preview).toBeNull();
    expect(panel.querySelector<HTMLButtonElement>('[data-testid="wallgen-stl"]')!.disabled).toBe(true);

    // Undo restores the valid measure and remembers fit in localStorage.
    typeInto(widthInput, "80");
    await waitFor(() => preview !== null);
    const fitInput = panel.querySelector<HTMLInputElement>('[data-testid="wallgen-fit"]')!;
    typeInto(fitInput, "0.25");
    expect(window.localStorage.getItem("layerling.wallGen.fit.skadis")).toBe("0.25");

    // Pick another preset from the catalogue and insert it into the scene.
    act(() => panel.querySelector<HTMLButtonElement>('[data-testid="wallgen-change-part"]')!.click());
    expect(panel.querySelector('[data-testid="wallgen-picker"]')).not.toBeNull();
    act(() => panel.querySelector<HTMLButtonElement>('[data-testid="wallgen-preset-pen-cup"]')!.click());
    expect(panel.querySelector('[data-testid="wallgen-current-name"]')!.textContent).toBe("Stiftköcher");
    // Stored fit carries over to the newly picked preset.
    expect(panel.querySelector<HTMLInputElement>('[data-testid="wallgen-fit"]')!.value).toBe("0.25");

    await waitFor(() => preview !== null);
    const insertButton = panel.querySelector<HTMLButtonElement>(".wallgen-footer button.primary")!;
    await act(async () => {
      insertButton.click();
    });
    await waitFor(() => inserted !== null);
    expect(inserted!.name).toBe("Stiftköcher");
    expect(inserted!.mesh.indices.length).toBeGreaterThan(100);
  });
});
