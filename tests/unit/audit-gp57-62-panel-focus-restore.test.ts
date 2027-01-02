// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CookieCutterPanel } from "@/components/workplane/CookieCutterPanel";
import { LightLettersPanel } from "@/components/workplane/LightLettersPanel";
import { MovableToolPanel } from "@/components/workplane/MovableToolPanel";
import { ToolInsertPanel } from "@/components/workplane/ToolInsertPanel";
import { TopActionPanel } from "@/components/workplane/TopActionPanel";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
const extras: HTMLElement[] = [];

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  while (extras.length) extras.pop()!.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
});

function mount(element: React.ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(element));
  return host;
}

describe("Audit gp57-62: tool panel focus on open and return to visible toolbar/shape-menu triggers", () => {
  it("returns focus to a collapsed ribbon group's visible trigger instead of a hidden button inside the closed group", () => {
    const section = document.createElement("div");
    section.className = "toolbar-section";
    section.setAttribute("data-collapsed", "");
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.setAttribute("data-collapse-trigger", "");
    const inner = document.createElement("button");
    inner.type = "button";
    section.append(trigger, inner);
    document.body.appendChild(section);
    extras.push(section);

    inner.focus();
    expect(document.activeElement).toBe(inner);

    mount(
      createElement(MovableToolPanel, {
        className: "split-panel",
        ariaLabel: "Split",
        focusOnOpen: true,
        children: () => createElement("button", { type: "button" }, "Apply"),
      }),
    );

    expect(document.activeElement).toBe(host!.querySelector("aside"));

    // Unmount simulates Escape closing the panel after the collapsed ribbon popup closed.
    act(() => root!.render(null));
    expect(document.activeElement).toBe(trigger);
  });

  it("returns focus to the shape-menu trigger when a panel was opened from inside the shape library popup", () => {
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "shape-menu-trigger";
    const menu = document.createElement("div");
    menu.className = "shape-menu-panel";
    const shapeBtn = document.createElement("button");
    shapeBtn.type = "button";
    menu.appendChild(shapeBtn);
    document.body.append(trigger, menu);
    extras.push(trigger, menu);

    shapeBtn.focus();
    expect(document.activeElement).toBe(shapeBtn);

    mount(
      createElement(LightLettersPanel, {
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        selection: null,
        onTakeSelection: async () => null,
        onClose: vi.fn(),
        onCreate: async () => "ll-1",
      }),
    );

    // Shape menu unmounts as soon as the panel opens.
    menu.remove();
    expect(host!.querySelector("aside")?.contains(document.activeElement)).toBe(true);

    act(() => root!.render(null));
    expect(document.activeElement).toBe(trigger);
  });

  it("focuses CookieCutterPanel, ToolInsertPanel, and TopActionPanel (import) on open and restores opener focus on close", () => {
    const opener = document.createElement("button");
    opener.type = "button";
    document.body.appendChild(opener);
    extras.push(opener);

    // 1. CookieCutterPanel
    opener.focus();
    mount(
      createElement(CookieCutterPanel, {
        targetName: "Star",
        settings: {
          support: "stamp",
          plate: 1.6,
          stampClearance: 0.4,
          stampThickness: 4,
          stampRelief: 2,
          stampPattern: "lines",
          stampHandle: true,
          stampPocketFit: 0.2,
          keepOutside: false,
        },
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        busy: false,
        error: null,
        onChange: vi.fn(),
        onApply: vi.fn(),
        onCancel: vi.fn(),
      }),
    );
    expect(host!.querySelector("aside")?.contains(document.activeElement)).toBe(true);
    act(() => root!.render(null));
    expect(document.activeElement).toBe(opener);

    // 2. ToolInsertPanel (small)
    act(() => root!.unmount());
    host!.remove();
    opener.focus();
    mount(
      createElement(ToolInsertPanel, {
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        onClose: vi.fn(),
        onCreate: async () => "ti-1",
      }),
    );
    expect(host!.querySelector("aside")?.contains(document.activeElement)).toBe(true);
    act(() => root!.render(null));
    expect(document.activeElement).toBe(opener);

    // 3. TopActionPanel (import)
    act(() => root!.unmount());
    host!.remove();
    opener.focus();
    mount(
      createElement(TopActionPanel, {
        panel: "import",
        projectName: "Design",
        shapeCount: 0,
        estimateShapes: [],
        selectedCount: 0,
        totalShapeCount: 0,
        onlyBody: false,
        stepExporting: false,
        lylExporting: false,
        drawingExporting: false,
        fileExporting: false,
        sharedProjectsEnabled: false,
        linkedLylFileName: null,
        linkedSlicerFile: null,
        workspaceHistoryLimit: 50,
        attachments: [],
        attachmentsLocked: false,
        onAttachmentsChange: vi.fn(),
        onAttachmentDownload: vi.fn(),
        onAttachmentView: vi.fn(),
        onAttachmentNotice: vi.fn(),
        onClose: vi.fn(),
        onPickProjectFile: vi.fn(),
        onPickInsertProjectFile: vi.fn(),
        onInsertDesignFile: vi.fn(),
        onPickReferenceImage: vi.fn(),
        onPickFile: vi.fn(),
        onImportFiles: vi.fn(),
        onExport: vi.fn(),
        onExportStep: vi.fn(),
        onExportDrawing: vi.fn(),
        onExportLyl: vi.fn(),
        onExportSvg: vi.fn(),
        onExportDxf: vi.fn(),
        onExportImage: vi.fn(),
      }),
    );
    expect(host!.querySelector("aside")?.contains(document.activeElement)).toBe(true);
    act(() => root!.render(null));
    expect(document.activeElement).toBe(opener);
  });

  it("returns focus to [data-collapse-trigger] when opened from [data-more-box] inside a collapsed ribbon group", () => {
    const section = document.createElement("div");
    section.className = "toolbar-section";
    section.setAttribute("data-collapsed", "");
    const collapseTrigger = document.createElement("button");
    collapseTrigger.type = "button";
    collapseTrigger.setAttribute("data-collapse-trigger", "");
    const moreWrap = document.createElement("span");
    moreWrap.setAttribute("data-more", "");
    const moreTrigger = document.createElement("button");
    moreTrigger.type = "button";
    moreTrigger.setAttribute("data-more-trigger", "");
    const moreBox = document.createElement("div");
    moreBox.setAttribute("data-more-box", "");
    const inner = document.createElement("button");
    inner.type = "button";
    moreBox.appendChild(inner);
    moreWrap.append(moreTrigger, moreBox);
    section.append(collapseTrigger, moreWrap);
    document.body.appendChild(section);
    extras.push(section);

    inner.focus();
    mount(
      createElement(MovableToolPanel, {
        className: "split-panel",
        ariaLabel: "Split",
        focusOnOpen: true,
        children: () => createElement("button", { type: "button" }, "Apply"),
      }),
    );

    expect(document.activeElement).toBe(host!.querySelector("aside"));
    act(() => root!.render(null));
    expect(document.activeElement).toBe(collapseTrigger);
  });

  it("returns focus to [data-favorite-id='shapes-panel'] when Shapes is hidden from the ribbon", () => {
    const favTrigger = document.createElement("button");
    favTrigger.type = "button";
    favTrigger.setAttribute("data-favorite-id", "shapes-panel");
    const menu = document.createElement("div");
    menu.className = "shape-menu-panel";
    const shapeBtn = document.createElement("button");
    shapeBtn.type = "button";
    menu.appendChild(shapeBtn);
    document.body.append(favTrigger, menu);
    extras.push(favTrigger, menu);

    shapeBtn.focus();
    mount(
      createElement(MovableToolPanel, {
        className: "light-letters-panel",
        ariaLabel: "Light letters",
        focusOnOpen: true,
        children: () => createElement("button", { type: "button" }, "Create"),
      }),
    );
    menu.remove();

    expect(document.activeElement).toBe(host!.querySelector("aside"));
    act(() => root!.render(null));
    expect(document.activeElement).toBe(favTrigger);
  });
});
