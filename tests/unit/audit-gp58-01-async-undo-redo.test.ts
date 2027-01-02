// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportLylProject } from "@/lib/lylProject";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { sceneShape } from "@/lib/shapeCatalog";
import { useCustomShapes } from "@/lib/useCustomShapes";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { ProjectAsset, WorkplaneNote, WorkplaneShape } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let readMyShapeGate: (() => Promise<Uint8Array>) | null = null;
vi.mock("@/lib/myShapes", () => ({
  listMyShapes: async () => [{ id: "my-1", name: "Bracket", createdAt: 1, modifiedAt: 1, sizeBytes: 100 }],
  listMyShapeFolders: async () => [],
  readMyShapePackage: async () => (readMyShapeGate ? readMyShapeGate() : new Uint8Array()),
  saveMyShape: async () => {},
  deleteMyShape: async () => {},
  renameMyShape: async () => {},
  moveMyShape: async () => {},
  createMyShapeFolder: async () => {},
  renameMyShapeFolder: async () => {},
  deleteMyShapeFolder: async () => {},
  onMyShapesChanged: () => () => {},
  customShapesBackupEntries: async () => [],
  restoreCustomShapesFromBackup: async () => ({ restored: 0, skipped: 0 }),
  myShapeNameFromFile: (n: string) => n,
  myShapesBackupFileName: () => "backup.zip",
}));
vi.mock("@/lib/customShapesServer", () => ({
  listServerCustomShapes: async () => null,
  readServerCustomShape: async () => new Uint8Array(),
  saveServerCustomShape: async () => {},
  deleteServerCustomShape: async () => {},
  renameServerCustomShape: async () => {},
  moveServerCustomShape: async () => {},
  createServerCustomShapeFolder: async () => {},
  renameServerCustomShapeFolder: async () => {},
  deleteServerCustomShapeFolder: async () => {},
  serverCustomShapeId: (p: string) => `server:${p}`,
}));

const source = readFileSync(path.resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");

function between(start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error(`Missing ${start} .. ${end}`);
  return source.slice(from, to);
}

function run(code: string, scope: Record<string, unknown>) {
  const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const names = new Proxy(scope, {
    has: (_target, key) => typeof key === "string" && !(key in globalThis),
    get: (target, key) => (key === Symbol.unscopables ? undefined : key in target ? target[key as string] : () => undefined),
  });
  return new Function("scope", `with (scope) { ${js} }`)(names);
}

type Body = { id: string; width?: number };
type Design = ReturnType<typeof makeDesign>;

function makeDesign() {
  const shapesRef = { current: [{ id: "a" }, { id: "b" }] as Body[] };
  const historyRef = { current: ["empty", "a", "ab"] };
  const historyIndexRef = { current: 2 };
  const historyJumpRef = { current: 7 };
  const notices: string[] = [];
  const commits: Body[][] = [];
  return {
    shapesRef, historyRef, historyIndexRef, historyJumpRef, notices, commits,
    scope: {
      useCallback: (cb: unknown) => cb,
      shapesRef, historyRef, historyIndexRef, historyJumpRef,
      projectInfoRef: { current: { projectId: "one" } },
      geometryAbortRef: { current: null },
      historyViewStateRef: { current: null },
      projectAssetsRef: { current: [] },
      workspaceSettingsRef: { current: { width: 200, depth: 200, booleanTriangleLimit: 100000 } },
      placementWorkplaneRef: { current: {} },
      iconTagCreateRunRef: { current: 0 },
      qrCodeCreateRunRef: { current: 0 },
      droppedUnderHistory: () => false,
      ontoActivePlate: (list: Body[]) => list,
      canonicalizeShape: (shape: Body) => shape,
      placementPatchForNewShape: () => ({}),
      newShapeOrigin: () => ({ x: 0, y: 0, z: 0 }),
      horizontalPlacementWorkplane: () => ({}),
      wholeOnThePage: (build: () => unknown) => build(),
      getPrinterPlay: () => null,
      chainPinPlay: (p: number) => p,
      displayShapeName: (s: Body) => s.id,
      placeSketchShape: (s: Body) => s,
      referenceImageShape: () => ({ id: "img-1" }),
      createLocalId: () => "img-1",
      dataUrlByteLength: () => 10,
      LARGE_REFERENCE_IMAGE_BYTES: 10_000_000,
      setTopPanel: () => {},
      setIconTagPanelOpen: () => {},
      setQrCodePanelOpen: () => {},
      setProjectAssets: () => {},
      dedupeProjectAssets: (a: unknown[]) => a,
      takeImportSvgSize: () => ({}),
      largeMeshWarningTriangles: () => null,
      offerExactAfterImport: () => {},
      currentShapes: () => shapesRef.current,
      mcpShapeSummary: (s: Body) => s,
      mcpReadSwitches: () => ({}),
      mcpCheckRange: () => {},
      withHoleMode: (s: Body) => s,
      sliceStartSafe: (s: string) => s,
      DEFAULT_SBC_BOARD: "pi", SBC_BOARD_ORDER: ["pi"], MAX_SBC_CLEARANCE: 5, MAX_SBC_REACH: 50, MIN_SBC_UP_REACH: 0, MAX_SBC_UP_REACH: 50, MAX_SBC_BUTTON_REACH: 50,
      DEFAULT_FAN: "40mm", FAN_ORDER: ["40mm"], MAX_FAN_CLEARANCE: 5, MAX_FAN_REACH: 50,
      DEFAULT_STEPPER_MOTOR: "nema17",
      FRENCH_CLEAT_DEFAULTS: {}, FRENCH_CLEAT_LIMITS: {}, FRENCH_CLEAT_PARTS: ["both"], normalizeFrenchCleatSettings: (s: unknown) => s,
      DEFAULT_ENERGY_CHAIN: { size: "10x10", ends: true, windows: false }, ENERGY_CHAIN_SIZES: ["10x10"], MAX_CHAIN_TOTAL_MM: 500, MIN_CHAIN_PIN_PLAY: 0.1, MAX_CHAIN_PIN_PLAY: 1,
      normalizeEnergyChain: (s: unknown) => s, energyChainSpec: () => ({ bendRadius: 18, P: 10 }), energyChainLength: () => 100, linksForLength: () => 10,
      QR_ERROR_CORRECTIONS: ["M"], QR_STYLES: ["code"], qrTextFits: () => true, qrByteLength: () => 5, QR_BYTE_CAPACITY: { M: 100 },
      MIN_QR_WIDTH: 10, MAX_QR_WIDTH: 200, MIN_QR_HEIGHT: 0.4, MAX_QR_HEIGHT: 20, MIN_QR_ENGRAVED_PLATE_THICKNESS: 1, DEFAULT_QR_WIDTH: 30,
      normalizeQrSettings: (s: unknown) => s, qrMatrix: () => [[1]], qrModuleSize: () => 1, qrModuleTooSmall: () => false,
      setNotice: (text: string) => { notices.push(text); },
      commitShapes: (shapes: Body[]) => {
        commits.push(shapes);
        shapesRef.current = shapes;
        historyRef.current = [...historyRef.current.slice(0, historyIndexRef.current + 1), "new"];
        historyIndexRef.current += 1;
        return true;
      },
      t: (key: string) => key,
      tPlural: (_n: number, key: string) => key,
    } as Record<string, unknown>,
  };
}

const doUndo = (d: Design) => { d.historyJumpRef.current += 1; d.historyIndexRef.current -= 1; d.shapesRef.current = d.shapesRef.current.slice(0, 1); };
const doRedo = (d: Design) => { d.historyJumpRef.current += 1; d.historyIndexRef.current += 1; d.shapesRef.current = [{ id: "a" }, { id: "b" }]; };
const redoLeft = (d: Design) => d.historyRef.current.length - 1 - d.historyIndexRef.current;

const cb = (name: string, end: string) => `${between(`const ${name} = useCallback(`, end)}\nreturn ${name};`;

type UiCase = [name: string, code: string, extraScope: (d: Design, meanwhile: (d: Design) => void) => Record<string, unknown>, args: unknown[]];

const uiCases: UiCase[] = [
  ["createIconTag", cb("createIconTag", "/** The icon tag window's OK when it was opened"), (d, m) => ({ iconTagFromSvg: async () => { m(d); return { id: "new" }; } }), [{ name: "star", svg: "<svg/>" }, 20]],
  ["createQrCode", cb("createQrCode", "/** The tool insert window's button:"), (d, m) => ({ qrCodeShape: async () => { m(d); return { id: "new" }; } }), [{ text: "hi" }, 30]],
  ["placeSbcBoard", cb("placeSbcBoard", "placeSbcBoardRef.current = placeSbcBoard;"), (d, m) => ({ sbcBoardShape: async () => { m(d); return { id: "new" }; } }), []],
  ["placeFan", cb("placeFan", "placeFanRef.current = placeFan;"), (d, m) => ({ fanShape: async () => { m(d); return { id: "new" }; } }), []],
  ["placeStepperMotor", cb("placeStepperMotor", "placeStepperMotorRef.current = placeStepperMotor;"), (d, m) => ({ stepperMotorShape: async () => { m(d); return { id: "new" }; } }), []],
  ["placeFrenchCleat", cb("placeFrenchCleat", "placeFrenchCleatRef.current = placeFrenchCleat;"), (d, m) => ({ frenchCleatShape: async () => { m(d); return { id: "new" }; } }), []],
  ["placeEnergyChain", cb("placeEnergyChain", "placeEnergyChainRef.current = placeEnergyChain;"), (d, m) => ({ energyChainShape: async () => { m(d); return { id: "new" }; } }), []],
  ["addReferenceImageFile", cb("addReferenceImageFile", "const [imageCalibration, setImageCalibration] = useState"), (d, m) => ({ prepareImportedImage: async () => { m(d); return { dataUrl: "data:image/png;base64,AA==", width: 10, height: 10 }; } }), [{ name: "pic.png", type: "image/png" }]],
  ["importFiles", cb("importFiles", "importFilesRef.current = importFiles;"), (d, m) => ({
    loadModelImport: async () => ({
      importFailureReason: () => "",
      importFailureSummary: () => "",
      importModelFiles: async () => {
        m(d);
        return { shapes: [{ id: "imp-1" }], assets: [], files: [{ name: "a.stl" }], importedFileNames: ["a.stl"], failures: [], notes: [], mtlOnly: false };
      },
    }),
  }), [[{ name: "a.stl" }]]],
];

type McpCase = [action: string, endAnchor: string, params: Record<string, unknown>, extraScope: (d: Design, meanwhile: (d: Design) => void) => Record<string, unknown>];

const mcpCases: McpCase[] = [
  ["create_qr_code", 'if (command.action === "create_sbc_board") {', { text: "hello" }, (d, m) => ({ qrCodeShape: async () => { m(d); return { id: "new" }; } })],
  ["create_sbc_board", 'if (command.action === "create_fan") {', {}, (d, m) => ({ sbcBoardShape: async () => { m(d); return { id: "new" }; } })],
  ["create_fan", 'if (command.action === "create_stepper_motor") {', {}, (d, m) => ({ fanShape: async () => { m(d); return { id: "new" }; } })],
  ["create_french_cleat", 'if (command.action === "create_energy_chain") {', {}, (d, m) => ({ frenchCleatShape: async () => { m(d); return { id: "new" }; } })],
  ["create_energy_chain", 'if (command.action === "printer_play") {', {}, (d, m) => ({ energyChainShape: async () => { m(d); return { id: "new" }; } })],
];

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  readMyShapeGate = null;
});

describe("Audit gp58-01: async UI creators preserve redo steps when Undo happens while building", () => {
  // A file takes long to read and was asked for: it comes in, as any new body after an Undo does.
  it("a file being imported still comes in after an Undo", async () => {
    const d = makeDesign();
    const [, code, extra, args] = uiCases.find(([name]) => name === "importFiles")!;
    await (run(code, { ...d.scope, ...extra(d, doUndo) }) as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(d.commits).toHaveLength(1);
  });

  it.each(uiCases.filter(([name]) => name !== "importFiles"))("%s drops and keeps redo steps on Undo, and notifies user", async (_name, code, extra, args) => {
    const d = makeDesign();
    const fn = run(code, { ...d.scope, ...extra(d, doUndo) }) as (...a: unknown[]) => Promise<unknown>;
    await fn(...args);
    expect(d.commits).toHaveLength(0);
    expect(redoLeft(d)).toBe(1);
    expect(d.notices).toContain("status.notAddedUndone");
  });

  it.each(uiCases)("%s still commits when Undo + Redo returned to tip (no redo steps lost)", async (_name, code, extra, args) => {
    const d = makeDesign();
    const fn = run(code, { ...d.scope, ...extra(d, (x) => { doUndo(x); doRedo(x); }) }) as (...a: unknown[]) => Promise<unknown>;
    await fn(...args);
    expect(d.commits).toHaveLength(1);
  });
});

describe("Audit gp58-01: async MCP creators preserve redo steps when Undo happens while building", () => {
  it.each(mcpCases)("%s rejects and keeps redo steps on Undo, and commits after Undo + Redo to tip", async (action, endAnchor, params, extra) => {
    const snippet = `return (async () => { ${between(`if (command.action === "${action}") {`, endAnchor)} })();`;

    const dUndo = makeDesign();
    await expect(run(snippet, { ...dUndo.scope, command: { action }, params, ...extra(dUndo, doUndo) })).rejects.toThrow(/changed while creating/i);
    expect(dUndo.commits).toHaveLength(0);
    expect(redoLeft(dUndo)).toBe(1);

    const dTip = makeDesign();
    await expect(run(snippet, { ...dTip.scope, command: { action }, params, ...extra(dTip, (x) => { doUndo(x); doRedo(x); }) })).resolves.toMatchObject({ object: { id: "new" } });
    expect(dTip.commits).toHaveLength(1);
  });
});

describe("Audit gp58-01: useCustomShapes insertMyShape and insertDesignFile preserve redo steps on Undo", () => {
  it("drops insertMyShape and insertDesignFile when Undo leaves redo steps, and commits when back at tip", async () => {
    const sampleShape = canonicalizeShape(sceneShape({ id: "s1", name: "Part", kind: "box", color: "#5f6b76", x: 0, z: 0, elevation: 0, width: 10, depth: 10, height: 10 }));
    const lylBytes = await exportLylProject({
      projectId: "src",
      projectName: "Part",
      createdAt: 1,
      modifiedAt: 2,
      shapes: [sampleShape],
      notes: [],
      history: [],
      historyIndex: 0,
      assets: [],
      attachments: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      placementWorkplane: horizontalPlacementWorkplane(),
    });

    const commits: WorkplaneShape[][] = [];
    const notices: string[] = [];
    const historyRef = { current: ["e0", "e1", "e2"] };
    const historyIndexRef = { current: 2 };
    const historyJumpRef = { current: 1 };
    const hook: { current: ReturnType<typeof useCustomShapes> | null } = { current: null };

    function Harness() {
      hook.current = useCustomShapes({
        sharedProjectsEnabled: false,
        setNotice: (m) => notices.push(m),
        commitShapes: (next) => {
          commits.push(next);
          historyRef.current = [...historyRef.current.slice(0, historyIndexRef.current + 1), "new"];
          historyIndexRef.current += 1;
        },
        setProjectAssets: () => {},
        downloadBlob: async () => {},
        shapesRef: useRef<WorkplaneShape[]>([]),
        selectedIdsRef: useRef<string[]>([]),
        notesRef: useRef<WorkplaneNote[]>([]),
        historyViewStateRef: useRef<unknown>(null),
        historyJumpRef,
        historyIndexRef,
        historyRef,
        projectAssetsRef: useRef<ProjectAsset[]>([]),
        workspaceSettingsRef: useRef(DEFAULT_WORKPLANE_WORKSPACE),
        snapGridRef: useRef(DEFAULT_SNAP_GRID),
        projectInfoRef: useRef<{ projectId: string | null }>({ projectId: "p1" }),
        placementWorkplaneRef: useRef(horizontalPlacementWorkplane()),
      });
      return null;
    }

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root!.render(createElement(Harness)));

    // 1. insertMyShape with Undo during package read -> rejected, 0 commits, redo preserved.
    readMyShapeGate = async () => {
      historyJumpRef.current += 1;
      historyIndexRef.current = 1;
      return lylBytes;
    };
    await expect(hook.current!.insertMyShape("my-1")).rejects.toThrow();
    expect(commits).toHaveLength(0);
    expect(historyRef.current.length - 1 - historyIndexRef.current).toBe(1);

    // 2. insertDesignFile with Undo during file.arrayBuffer() -> returns false, 0 commits, redo preserved.
    historyIndexRef.current = 2;
    const fakeFile = {
      name: "block.lyl",
      arrayBuffer: async () => {
        historyJumpRef.current += 1;
        historyIndexRef.current = 1;
        return lylBytes.buffer.slice(lylBytes.byteOffset, lylBytes.byteOffset + lylBytes.byteLength);
      },
    } as unknown as File;
    const ok = await hook.current!.insertDesignFile(fakeFile);
    expect(ok).toBe(false);
    expect(commits).toHaveLength(0);
    expect(historyRef.current.length - 1 - historyIndexRef.current).toBe(1);

    // 3. Undo + Redo back to tip -> insertDesignFile commits normally.
    historyIndexRef.current = 2;
    const fakeFileTip = {
      name: "block.lyl",
      arrayBuffer: async () => {
        historyJumpRef.current += 1;
        historyIndexRef.current = 1;
        historyJumpRef.current += 1;
        historyIndexRef.current = 2;
        return lylBytes.buffer.slice(lylBytes.byteOffset, lylBytes.byteOffset + lylBytes.byteLength);
      },
    } as unknown as File;
    expect(await hook.current!.insertDesignFile(fakeFileTip)).toBe(true);
    expect(commits).toHaveLength(1);
  });
});
