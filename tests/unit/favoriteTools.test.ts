// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FavoriteContextMenu, FavoritesRibbonGroup, TOUCH_HOLD_MS } from "@/components/workplane/FavoritesBar";
import { HISTORY_VIEW_COMMANDS, SecondaryToolbar } from "@/components/workplane/SecondaryToolbar";
import {
  clearFavoriteTools,
  favoriteColumns,
  favoriteToolLabel,
  FAVORITE_TOOLS_STORAGE_KEY,
  forgetFavoriteToolsCache,
  MAX_FAVORITES,
  moveFavoriteId,
  moveFavoriteIdTo,
  moveFavoriteTool,
  normalizeFavoriteTools,
  readFavoriteTools,
  setFavoriteTool,
  setFavoritesColumns,
  setFavoritesFloating,
  subscribeFavoriteTools,
} from "@/lib/favoriteTools";
import { setLanguage, t } from "@/lib/i18n";
import { setSimpleMode } from "@/lib/simpleMode";
import { parseSettingsFile, SETTINGS_FILE_FORMAT } from "@/lib/settingsFile";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  window.localStorage.clear();
  forgetFavoriteToolsCache();
});

describe("favourites (Discussion #2327)", () => {
  it("keeps ids once each, in their order, and brings the rest into range", () => {
    expect(normalizeFavoriteTools({ ids: ["fillet", " chamfer ", "fillet", "", 7, "x".repeat(121)], floating: "yes", columns: -3, collapsed: true }))
      .toEqual({ ids: ["fillet", "chamfer"], floating: false, columns: 0, collapsed: true });
    expect(normalizeFavoriteTools(["export", "shape-box"]).ids).toEqual(["export", "shape-box"]);
    expect(normalizeFavoriteTools(null)).toEqual({ ids: [], floating: false, columns: 0, collapsed: false });
    expect(normalizeFavoriteTools({ ids: Array.from({ length: 60 }, (_, index) => `tool-${index}`) }).ids).toHaveLength(MAX_FAVORITES);
    expect(normalizeFavoriteTools({ columns: 2.6 }).columns).toBe(3);
  });

  it("adds at the end, takes out, moves and remembers in this browser", () => {
    const heard: number[] = [];
    const stop = subscribeFavoriteTools(() => heard.push(1));
    setFavoriteTool("fillet", true);
    setFavoriteTool("export", true);
    setFavoriteTool("fillet", true);
    setFavoriteTool("shape-box", true);
    expect(readFavoriteTools().ids).toEqual(["fillet", "export", "shape-box"]);
    moveFavoriteTool("shape-box", -1);
    expect(readFavoriteTools().ids).toEqual(["fillet", "shape-box", "export"]);
    moveFavoriteTool("fillet", -1);
    expect(readFavoriteTools().ids).toEqual(["fillet", "shape-box", "export"]);
    setFavoriteTool("shape-box", false);
    setFavoritesFloating(true);
    setFavoritesColumns(1);
    forgetFavoriteToolsCache();
    expect(readFavoriteTools()).toEqual({ ids: ["fillet", "export"], floating: true, columns: 1, collapsed: false });
    clearFavoriteTools();
    expect(readFavoriteTools().ids).toEqual([]);
    stop();
    expect(heard.length).toBeGreaterThan(5);
  });

  it("forgets the storage entry once nothing is chosen", () => {
    setFavoriteTool("fillet", true);
    expect(window.localStorage.getItem(FAVORITE_TOOLS_STORAGE_KEY)).not.toBeNull();
    setFavoriteTool("fillet", false);
    expect(window.localStorage.getItem(FAVORITE_TOOLS_STORAGE_KEY)).toBeNull();
  });

  it("moves an id to a place, and counts columns from one to all in a row", () => {
    expect(moveFavoriteId(["a", "b", "c"], "c", -2)).toEqual(["c", "a", "b"]);
    expect(moveFavoriteId(["a", "b", "c"], "x", 1)).toEqual(["a", "b", "c"]);
    expect(moveFavoriteIdTo(["a", "b", "c", "d"], "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveFavoriteIdTo(["a", "b", "c"], "b", 99)).toEqual(["a", "c", "b"]);
    expect(favoriteColumns(0, 6)).toBe(6);
    expect(favoriteColumns(1, 6)).toBe(1);
    expect(favoriteColumns(9, 6)).toBe(6);
    expect(favoriteColumns(0, 0)).toBe(1);
  });

  it("comes in from a settings file, and a file from before them leaves them alone", () => {
    const withFavorites = parseSettingsFile(JSON.stringify({ format: SETTINGS_FILE_FORMAT, version: 1, workspace: {}, browser: { favoriteTools: { ids: ["hollow", "hollow"], floating: true } } }));
    expect(withFavorites!.browser.favoriteTools).toEqual({ ids: ["hollow"], floating: true, columns: 0, collapsed: false });
    const older = parseSettingsFile(JSON.stringify({ format: SETTINGS_FILE_FORMAT, version: 1, workspace: {}, browser: { theme: "dark" } }));
    expect(older!.browser.favoriteTools).toBeUndefined();
  });
});

describe("favourites in the editor (Discussion #2327)", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.innerHTML = "";
  });

  it("offers to add a button that is not a favourite, and to take out, move and float one that is", () => {
    const closed: number[] = [];
    const onClose = () => closed.push(1);
    act(() => root.render(createElement(FavoriteContextMenu, { menu: { id: "fillet", label: "Fillet", x: 10, y: 10, inBar: false }, favorites: readFavoriteTools(), onClose })));
    const items = () => [...document.querySelectorAll<HTMLButtonElement>(".favorite-context-menu button")];
    expect(items()).toHaveLength(1);
    act(() => items()[0].click());
    expect(readFavoriteTools().ids).toEqual(["fillet"]);
    expect(closed).toHaveLength(1);
    setFavoriteTool("export", true);
    act(() => root.render(createElement(FavoriteContextMenu, { menu: { id: "export", label: "Export", x: 10, y: 10, inBar: true }, favorites: readFavoriteTools(), onClose })));
    // Remove, move left (allowed), move right (the last one: not), float.
    expect(items().map((item) => item.disabled)).toEqual([false, false, true, false]);
    act(() => items()[1].click());
    expect(readFavoriteTools().ids).toEqual(["export", "fillet"]);
    act(() => root.render(createElement(FavoriteContextMenu, { menu: { id: "export", label: "Export", x: 10, y: 10, inBar: true }, favorites: readFavoriteTools(), onClose })));
    act(() => items()[3].click());
    expect(readFavoriteTools().floating).toBe(true);
  });

  it("moves a favourite held for a moment and dragged onto another on a touch screen, which sends no drag events", () => {
    vi.useFakeTimers();
    try {
      ["fillet", "chamfer", "export"].forEach((id) => setFavoriteTool(id, true));
      const items = ["fillet", "chamfer", "export"].map((id) => ({ id, label: id, group: "manage", node: createElement("button", { "data-favorite-id": id }, id) }));
      act(() => root.render(createElement(FavoritesRibbonGroup, { items, foldBox: null, sectionProps: {} })));
      const button = (id: string) => host.querySelector<HTMLButtonElement>(`[data-favorite-slot="${id}"] > button`)!;
      // jsdom lays nothing out: the last button stands under the finger, and its far half is where it is let go.
      const original = document.elementFromPoint;
      document.elementFromPoint = () => button("export");
      const touch = (target: Element, type: string, x: number) => act(() => {
        target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 3, pointerType: "touch", clientX: x, clientY: 0 }));
      });
      touch(button("fillet"), "pointerdown", 0);
      // Moved at once, before the hold: a scroll or a swipe, not a reorder.
      touch(button("fillet"), "pointermove", 40);
      touch(button("fillet"), "pointerup", 40);
      expect(readFavoriteTools().ids).toEqual(["fillet", "chamfer", "export"]);
      touch(button("fillet"), "pointerdown", 0);
      act(() => vi.advanceTimersByTime(TOUCH_HOLD_MS + 10));
      touch(button("fillet"), "pointermove", 40);
      touch(button("fillet"), "pointerup", 40);
      document.elementFromPoint = original;
      expect(readFavoriteTools().ids).toEqual(["chamfer", "export", "fillet"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets attachments open in the history view, read-only, as their File button does", () => {
    expect(HISTORY_VIEW_COMMANDS.has("attachments")).toBe(true);
  });

  it("draws the group with its buttons", () => {
    const items = [
      { id: "fillet", label: "Fillet", group: "edgesWalls", node: createElement("button", { "data-favorite-id": "fillet" }, "F") },
      { id: "export", label: "Export", group: "manage", node: createElement("button", { "data-favorite-id": "export" }, "E") },
    ];
    act(() => root.render(createElement(FavoritesRibbonGroup, { items, foldBox: null, sectionProps: { "data-collapse": "20" } })));
    const section = host.querySelector<HTMLElement>(".favorites-section");
    expect(section?.dataset.group).toBe("favorites");
    expect(section?.dataset.collapse).toBe("20");
    expect([...host.querySelectorAll<HTMLElement>("[data-favorite-slot]")].map((slot) => slot.dataset.favoriteSlot)).toEqual(["fillet", "export"]);
    expect(host.querySelector(".favorites-float-button")).toBeNull();
  });
});

describe("library tools as favourites (Discussion #2963)", () => {
  beforeAll(() => {
    const g = globalThis as unknown as Record<string, unknown>;
    g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  });

  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLanguage("en", false);
    setSimpleMode(false);
    host = document.createElement("div");
    host.className = "layerling-editor";
    const stage = document.createElement("div");
    stage.className = "workplane-stage";
    host.appendChild(stage);
    document.body.appendChild(host);
    const mountPoint = document.createElement("div");
    host.insertBefore(mountPoint, stage);
    root = createRoot(mountPoint);
  });

  afterEach(() => {
    act(() => root.unmount());
    setSimpleMode(false);
    host.remove();
    document.body.innerHTML = "";
  });

  function toolbarProps(overrides: Record<string, unknown> = {}) {
    const noop = vi.fn();
    return {
      toolbarMode: "geometry" as const,
      projectName: "Test",
      onToolbarModeChange: noop,
      outlinerOpen: false,
      onToggleOutliner: noop,
      alignMode: false,
      canAlign: false,
      canModifySelection: false,
      canEdgeModify: false,
      canOffset: false,
      edgeModifierKind: null,
      canGroup: false,
      canIntersect: false,
      canBlend: false,
      canHull: false,
      canAdapter: false,
      adapterActive: false,
      canCookieCutter: false,
      canFlexi: false,
      flexiActive: false,
      canJigsaw: false,
      jigsawActive: false,
      canLid: false,
      lidActive: false,
      moldActive: false,
      canCableChannel: false,
      cableChannelActive: false,
      canLoftSketches: false,
      canRedo: false,
      canUngroup: false,
      canUndo: false,
      canHistoryView: false,
      historyViewActive: false,
      onHistoryView: noop,
      hasClipboard: false,
      hasSelection: false,
      selectionFacts: { count: 0, locked: false, hasGroup: false, isMesh: false, loftable: false },
      hiddenShapeCount: 0,
      selectionHidden: false,
      mirrorMode: false,
      canSplit: false,
      splitMode: false,
      sketchActive: false,
      sketchOperation: "extrude" as const,
      sketchTool: "select" as const,
      sketchCanUndo: false,
      sketchCanRedo: false,
      sketchHasSelection: false,
      sketchHasClipboard: false,
      canEditSketch: false,
      onStartSketch: noop,
      onEditSketch: noop,
      onSketchTool: noop,
      onSketchPrimitive: noop,
      sketchShapeOptions: { sides: 6, innerPercent: 50 },
      onSketchShapeOptions: noop,
      onSketchImage: noop,
      onSketchImportSvg: noop,
      onSketchCopy: noop,
      onSketchPaste: noop,
      onSketchDuplicate: noop,
      onSketchDelete: noop,
      onSketchUndo: noop,
      onSketchRedo: noop,
      onSketchFinish: noop,
      onSketchCancel: noop,
      onAlign: noop,
      onChamfer: noop,
      onCopy: noop,
      onDelete: noop,
      onDuplicate: noop,
      onCenterOnWorkplane: noop,
      onDropToWorkplane: noop,
      onLayFlat: noop,
      layFlatActive: false,
      onMateFaces: noop,
      mateFacesActive: false,
      onHolePattern: noop,
      holePatternActive: false,
      onThreadInsert: noop,
      threadInsertActive: false,
      onMagnetPocket: noop,
      onDrillJig: noop,
      canHolePattern: false,
      onFaceTool: noop,
      faceToolActive: false,
      onSupportRib: noop,
      supportRibActive: false,
      onStencilBridges: noop,
      stencilBridgesActive: false,
      canStencilBridges: false,
      canFaceTool: false,
      onGroup: noop,
      onBundle: noop,
      onIntersect: noop,
      onBlend: noop,
      onHull: noop,
      onAdapter: noop,
      onCookieCutter: noop,
      onFlexi: noop,
      onJigsaw: noop,
      onLid: noop,
      onMold: noop,
      onCableChannel: noop,
      onLoftSketches: noop,
      intersectPreviewActive: false,
      onClearanceCheck: noop,
      clearanceActive: false,
      canCheckClearance: false,
      onPrintCheck: noop,
      printCheckActive: false,
      onLayerCheck: noop,
      layerCheckActive: false,
      onFillet: noop,
      onMoulding: noop,
      onHollow: noop,
      hollowActive: false,
      onOffset: noop,
      offsetActive: false,
      onCutOut: noop,
      canCutOut: false,
      cutOutActive: false,
      onPunch: noop,
      punchActive: false,
      canRuin: false,
      onRuin: noop,
      ruinActive: false,
      onDeleteFace: noop,
      deleteFaceActive: false,
      canSimplify: false,
      onSimplify: noop,
      simplifyActive: false,
      canMakeExact: false,
      onMakeExact: noop,
      makeExactBusy: false,
      canSurfaceTexture: false,
      onSurfaceTextureTool: noop,
      surfaceTextureActive: false,
      canPaint: false,
      onPaint: noop,
      paintActive: false,
      onMirror: noop,
      onRotationPivot: noop,
      rotationPivotActive: false,
      onArray: noop,
      arrayActive: false,
      onScalePercent: noop,
      onCarryOntoFace: noop,
      scalePercentActive: false,
      onSplit: noop,
      onPaste: noop,
      onRedo: noop,
      onSnap: noop,
      onShowHidden: noop,
      onHideOthers: noop,
      onInvertSelection: noop,
      onSelectSameColor: noop,
      onKeepSelection: noop,
      onNewListFolder: noop,
      selectionSetNames: [],
      onSelectSet: noop,
      onToggleHidden: noop,
      onUngroup: noop,
      onUngroupAll: noop,
      canUngroupAll: false,
      onUndo: noop,
      onTopPanel: noop,
      onAddShape: noop,
      onShortcuts: noop,
      onInteractiveHelp: noop,
      interactiveHelpActive: false,
      onGuide: noop,
      noteMode: false,
      notesVisible: true,
      noteCount: 0,
      attachmentCount: 0,
      onNoteTool: noop,
      onToggleNotes: noop,
      overhangsVisible: false,
      overhangAngle: 45,
      onToggleOverhangs: noop,
      shapeCustomizations: {},
      objects: [],
      onSelectObject: noop,
      ...overrides,
    };
  }

  const renderToolbar = (overrides: Record<string, unknown> = {}) =>
    act(() => root.render(createElement(SecondaryToolbar, toolbarProps(overrides) as never)));

  it("gives all three library tools favourite ids, non-draggable tiles, labels and a working context menu while greyed out", () => {
    const onThreadInsert = vi.fn();
    const onMagnetPocket = vi.fn();
    const onDrillJig = vi.fn();
    renderToolbar({
      hasSelection: true,
      canHolePattern: false,
      threadInsertActive: false,
      selectionFacts: { count: 2, locked: false, hasGroup: false, isMesh: false, loftable: false },
      onThreadInsert,
      onMagnetPocket,
      onDrillJig,
    });

    // Labels are registered for Settings > Ribbon so none falls back to a bare id.
    expect(favoriteToolLabel("shape-threadInsert")).toBe(t("threadInsert.title"));
    expect(favoriteToolLabel("shape-magnetPocket")).toBe(t("magnetPocket.title"));
    expect(favoriteToolLabel("shape-drillJig")).toBe(t("drillJig.title"));

    // Open the shape library and inspect the three tool tiles in the disabled state.
    act(() => host.querySelector<HTMLButtonElement>(".shape-menu-trigger")!.click());
    for (const id of ["threadInsert", "magnetPocket", "drillJig"] as const) {
      const tile = host.querySelector<HTMLButtonElement>(`.shape-menu-item[data-favorite-id="shape-${id}"]`);
      expect(tile, id).not.toBeNull();
      expect(tile!.draggable).toBe(false);
      expect(tile!.disabled).toBe(false);
      expect(tile!.getAttribute("aria-disabled")).toBe("true");
      expect(tile!.classList.contains("disabled")).toBe(true);
      expect(tile!.title).toContain(t("editor.needs.oneSolid"));
      // Click (and keyboard Enter/Space, which fires click on a button) does nothing while disabled.
      act(() => tile!.click());
    }
    expect(onThreadInsert).not.toHaveBeenCalled();
    expect(onMagnetPocket).not.toHaveBeenCalled();
    expect(onDrillJig).not.toHaveBeenCalled();

    // Right-click on the disabled magnet pocket tile still opens the favourites menu and adds it.
    const magnetTile = host.querySelector<HTMLButtonElement>('.shape-menu-item[data-favorite-id="shape-magnetPocket"]')!;
    act(() => {
      magnetTile.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
    });
    const menu = document.querySelector(".favorite-context-menu");
    expect(menu).not.toBeNull();
    expect(menu!.querySelector(".favorite-context-menu-title")?.textContent).toBe(t("magnetPocket.title"));
    act(() => menu!.querySelector<HTMLButtonElement>("button")!.click());
    expect(readFavoriteTools().ids).toEqual(["shape-magnetPocket"]);
    // Also appears in the shape library's Favorites section now.
    expect(host.querySelector('.shape-library-favorites [data-favorite-id="shape-magnetPocket"]')).not.toBeNull();
  });

  it("handles touch short tap once and long press for the favourites menu on library tool tiles", () => {
    vi.useFakeTimers();
    try {
      const onMagnetPocket = vi.fn();
      renderToolbar({ hasSelection: false, onMagnetPocket });
      act(() => host.querySelector<HTMLButtonElement>(".shape-menu-trigger")!.click());
      const tile = host.querySelector<HTMLButtonElement>('.shape-menu-item[data-favorite-id="shape-magnetPocket"]')!;

      // Long press opens the favourites menu and does not open the tool.
      act(() => {
        tile.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", clientX: 20, clientY: 20 }));
      });
      act(() => vi.advanceTimersByTime(TOUCH_HOLD_MS + 10));
      act(() => {
        tile.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", clientX: 20, clientY: 20 }));
        tile.click();
      });
      expect(document.querySelector(".favorite-context-menu")).not.toBeNull();
      expect(onMagnetPocket).not.toHaveBeenCalled();

      // Close menu and allow longPressFiredRef timeout to clear, then test short tap (pointerup + trailing click).
      act(() => vi.advanceTimersByTime(500));
      act(() => {
        tile.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 2, pointerType: "touch", clientX: 20, clientY: 20 }));
        tile.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerId: 2, pointerType: "touch", clientX: 20, clientY: 20 }));
        tile.click();
      });
      expect(onMagnetPocket).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws stored library tools in the ribbon and floating bar, greys them out with reason, and follows history view and simple mode", () => {
    setFavoriteTool("shape-threadInsert", true);
    setFavoriteTool("shape-magnetPocket", true);
    setFavoriteTool("shape-drillJig", true);
    setFavoriteTool("shape-box", true);

    const onThreadInsert = vi.fn();
    const onMagnetPocket = vi.fn();
    const onDrillJig = vi.fn();
    const onNotice = vi.fn();

    // 1. Nothing selected: all three favourites enabled in the ribbon and open their tools.
    renderToolbar({ hasSelection: false, canHolePattern: false, threadInsertActive: false, onThreadInsert, onMagnetPocket, onDrillJig, onNotice });
    const slotButton = (id: string) => host.querySelector<HTMLButtonElement>(`[data-favorite-slot="${id}"] > button`);
    for (const id of ["shape-threadInsert", "shape-magnetPocket", "shape-drillJig"]) {
      const btn = slotButton(id)!;
      expect(btn, id).not.toBeNull();
      expect(btn.getAttribute("aria-disabled")).toBeNull();
      expect(btn.classList.contains("disabled")).toBe(false);
    }
    act(() => slotButton("shape-threadInsert")!.click());
    act(() => slotButton("shape-magnetPocket")!.click());
    act(() => slotButton("shape-drillJig")!.click());
    expect(onThreadInsert).toHaveBeenCalledTimes(1);
    expect(onMagnetPocket).toHaveBeenCalledTimes(1);
    expect(onDrillJig).toHaveBeenCalledTimes(1);

    // 2. Unsuitable selection: greyed out with aria-disabled and editor.needs.oneSolid title; clicking does not open the tool.
    renderToolbar({
      hasSelection: true,
      canHolePattern: false,
      threadInsertActive: false,
      selectionFacts: { count: 2, locked: false, hasGroup: false, isMesh: false, loftable: false },
      onThreadInsert,
      onMagnetPocket,
      onDrillJig,
      onNotice,
    });
    const pocketBtn = slotButton("shape-magnetPocket")!;
    expect(pocketBtn.getAttribute("aria-disabled")).toBe("true");
    expect(pocketBtn.classList.contains("disabled")).toBe(true);
    expect(pocketBtn.title).toBe(`${t("magnetPocket.title")}: ${t("editor.needs.oneSolid")}`);
    act(() => pocketBtn.click());
    expect(onMagnetPocket).toHaveBeenCalledTimes(1);
    expect(onNotice).toHaveBeenCalledWith(t("editor.needs.oneSolid"));

    // 3. Tool already open (threadInsertActive): enabled again, click acts like the library card.
    renderToolbar({
      hasSelection: true,
      canHolePattern: false,
      threadInsertActive: true,
      selectionFacts: { count: 2, locked: false, hasGroup: false, isMesh: false, loftable: false },
      onMagnetPocket,
    });
    expect(slotButton("shape-magnetPocket")!.getAttribute("aria-disabled")).toBeNull();
    act(() => slotButton("shape-magnetPocket")!.click());
    expect(onMagnetPocket).toHaveBeenCalledTimes(2);

    // 4. History view: greyed out like other shapes.
    renderToolbar({ hasSelection: false, historyViewActive: true, onMagnetPocket });
    const historyBtn = slotButton("shape-magnetPocket")!;
    expect(historyBtn.getAttribute("aria-disabled")).toBe("true");
    expect(historyBtn.classList.contains("disabled")).toBe(true);
    expect(historyBtn.title).toBe(`${t("magnetPocket.title")}: ${t("editor.needs.historyView")}`);
    act(() => historyBtn.click());
    expect(onMagnetPocket).toHaveBeenCalledTimes(2);

    // 5. Floating bar: renders all three library tools too.
    act(() => setFavoritesFloating(true));
    renderToolbar({ hasSelection: false, historyViewActive: false, onDrillJig });
    const floatingDrill = host.querySelector<HTMLButtonElement>('.favorites-bar [data-favorite-slot="shape-drillJig"] > button');
    expect(floatingDrill).not.toBeNull();
    act(() => floatingDrill!.click());
    expect(onDrillJig).toHaveBeenCalledTimes(2);

    // 6. Simple mode: follows shownShapeAssets (library tools hidden, box kept, labels still known).
    act(() => setSimpleMode(true));
    renderToolbar({ hasSelection: false });
    expect(slotButton("shape-magnetPocket")).toBeNull();
    expect(slotButton("shape-threadInsert")).toBeNull();
    expect(slotButton("shape-drillJig")).toBeNull();
    expect(slotButton("shape-box")).not.toBeNull();
    expect(favoriteToolLabel("shape-magnetPocket")).toBe(t("magnetPocket.title"));
  });
});
