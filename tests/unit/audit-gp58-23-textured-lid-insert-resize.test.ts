import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  bodyIsLeft,
  drawerRefusal,
  hollowBoxHasFollowingParts,
  leaveBody,
  partsLaidOver,
  partsOverlayKeepingBody,
  partsRemadeNote,
  resizedBox,
  settleRefusedDrawer,
  texturedResizePlan,
  withResizedDrawersRebuilt,
  type PartsRemade,
} from "@/lib/drawerRebuild";
import { buildGroupedShapeFromSelection, groupedShape } from "@/lib/editorBooleans";
import { editorHistoryEntry, projectShapesFingerprint } from "@/lib/editorHistory";
import { boundsForShapes, getManifoldRuntime, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { edgeTreatmentAppliedFrame } from "@/lib/edgeTreatmentHistory";
import { combineAbortSignals } from "@/lib/hollowCallOff";
import { t, tPlural } from "@/lib/i18n";
import {
  drawerLidFacts,
  lidBodyUnderTexture,
  lidBodyUp,
  lidGroupBox,
  lidGroupColours,
  lidGroupFlattened,
  lidGroupOwnParts,
  lidGroupWithBoxMetadata,
  lidPartsOnBox,
  lidPlaceAgain,
  lidsAllOnTop,
  lidsOf,
} from "@/lib/lidGroup";
import {
  LID_DEFAULTS,
  groupedWithMagnets,
  lidForShapes,
  lidIsBayonet,
  lidSlides,
  normalizeLidOptions,
  type LidOptions,
} from "@/lib/lidTool";
import { createLocalId } from "@/lib/localIds";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { splitShapeFromWorldPositions } from "@/lib/modelSplit";
import { shellDividerCount, shellDrawerMustFit } from "@/lib/shellGridLimits";
import { SHELL_INSERT_LID_ROOM, SHELL_INSERT_RULE } from "@/lib/shellInsert";
import { shellInsertForShapes, shellInsertLaid, shellInsertRule } from "@/lib/shellInsertShapes";
import { keepDefaultName } from "@/lib/shapeCatalog";
import { bodyLocked } from "@/lib/shapeLock";
import { carryPreservedShapeMetadata } from "@/lib/shapeMetadataCarry";
import { DEFAULT_SURFACE_TEXTURE } from "@/lib/surfaceTexture";
import {
  looseBricksBundle,
  shapeUnderSurfaceTexture,
  surfaceTextureGoldShape,
  surfaceTextureInput,
  surfaceTextureResultShape,
  textureSurfacePositions,
  updatedSurfaceFillForRebuild,
} from "@/lib/surfaceTextureShape";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { formatLengthWithUnit, lengthDisplayUnit } from "@/lib/measurementUnits";
import { canonicalizeShape, shapeDepth, shapeWidth, shellNeedingRebuild, shellRebuildEntry } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { editorPiece, editorSource } from "./editorPiece";

const editorText = () => readFileSync(path.resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");

function transpile(snippet: string) {
  return ts.transpileModule(snippet, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}

const crackGoldSettings = {
  ...DEFAULT_SURFACE_TEXTURE,
  pattern: "cracks" as const,
  direction: "inward" as const,
  crackGold: true,
  crackStyle: "crack" as const,
  crackStart: "anywhere" as const,
  crackLines: 8,
  crackLength: 95,
  crackWidth: 2,
  depth: 0.8,
  detail: "coarse" as const,
};

function makeSolidBox(id: string, width = 60, depth = 50, height = 32, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color: "#3b82f6",
    x: 0,
    z: 0,
    elevation: 0,
    size: Math.max(width, depth),
    width,
    depth,
    height,
    rotation: 0,
    ...extra,
  } as WorkplaneShape);
}

/** Real watertight hollowed box built with Manifold, carrying a valid shell `edgeTreatmentHistory` entry. */
async function makeRealHollowBox(
  id: string,
  width = 60,
  depth = 50,
  height = 32,
  wall = 2.4,
  dividers?: Record<string, unknown>,
  extra: Partial<WorkplaneShape> = {},
): Promise<WorkplaneShape> {
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  const runtime = await getManifoldRuntime();
  const solid = runtime.Manifold.cube([width, height, depth], true)
    .translate([0, height / 2, 0])
    .subtract(runtime.Manifold.cube([width - wall * 2, height, depth - wall * 2], true).translate([0, height / 2 + wall + 0.0004, 0]));
  const mesh = solid.getMesh();
  const positions = Array.from(mesh.triVerts).flatMap((corner) =>
    Array.from(mesh.vertProperties.slice(corner * mesh.numProp, corner * mesh.numProp + 3)),
  );
  const before = makeSolidBox(id, width, depth, height, extra);
  const hollowMesh = splitShapeFromWorldPositions(before, positions, id, before.name)!;
  const feature = {
    kind: "shell" as const,
    amount: wall,
    edgeCount: 0,
    openings: "top" as const,
    ...(dividers ? { shellDividers: dividers } : {}),
  };
  return canonicalizeShape({
    ...hollowMesh,
    ...extra,
    edgeTreatments: [feature],
    edgeTreatmentHistory: [
      {
        id: `${id}-shell`,
        createdAt: 1,
        feature,
        before,
        appliedFrame: edgeTreatmentAppliedFrame(hollowMesh),
      },
    ],
  } as WorkplaneShape);
}

/** Applies cracks+gold surface texture to a body using the real surfaceTexture pipeline. */
function makeCrackedAndGold(body: WorkplaneShape, previous: WorkplaneShape = body) {
  const outcome = textureSurfacePositions(surfaceTextureInput(body), crackGoldSettings);
  expect(outcome.fill && outcome.fill.length >= 9).toBe(true);
  const textured = surfaceTextureResultShape(body, previous, outcome, crackGoldSettings, [], `${body.name} – Pattern`)!;
  const gold = surfaceTextureGoldShape(textured, outcome.fill!, `${textured.name} – Gold`)!;
  return { textured, gold, fill: outcome.fill! };
}

/** Builds a real body-changing lid + lid-group around `body` using `lidForShapes` and `groupedWithMagnets`. */
async function makeRealBodyLidGroup(body: WorkplaneShape, lidOpts: Partial<LidOptions>) {
  const options = normalizeLidOptions(lidOpts);
  const res = await lidForShapes([body], options);
  expect(res.lid, res.error).not.toBeNull();
  const posts = [
    ...(res.magnets?.posts ?? []),
    ...(res.hinge ? [res.hinge.knuckles] : []),
    ...(res.latch ? [res.latch.body] : []),
    ...(res.gasket?.rim ? [res.gasket.rim] : []),
  ];
  const pockets = [
    ...(res.magnets?.pockets ?? []),
    ...(res.hinge?.cuts ? [res.hinge.cuts] : []),
    ...(res.clickBumps ? [res.clickBumps.dimples] : []),
    ...(res.handle?.notch ? [res.handle.notch] : []),
    ...(res.gasket ? [res.gasket.groove] : []),
  ];
  const grouped = await groupedWithMagnets(
    [body],
    { posts, pockets },
    async (parts) => buildGroupedShapeFromSelection(parts, 250_000),
  );
  expect(grouped.group).not.toBeNull();
  const lidGroup = canonicalizeShape(
    lidGroupWithBoxMetadata(body, { ...grouped.group!, id: body.id, groupOperation: "group", name: body.name }),
  );
  const loose = [
    ...(res.hinge?.pin ? [res.hinge.pin] : []),
    ...(res.hinge?.plugs ? [res.hinge.plugs] : []),
    ...(res.latch?.clips ? [res.latch.clips] : []),
    ...(res.gasket ? [res.gasket.ring] : []),
  ];
  const lid = canonicalizeShape({
    ...res.lid!,
    lidFor: { body: lidGroup.id, options, parts: loose.map((part) => part.id), up: lidBodyUp(lidGroup) },
  });
  return { lidGroup, lid, loose, res };
}

/** Runs the editor's real textured-resize `useEffect` slice from `LayerlingEditor.tsx`. */
function compileTexturedResizeEffect(deps: Record<string, unknown>) {
  const src = editorText();
  const start = src.indexOf("/**\n   * A textured hollow body that has been resized:");
  const end = src.indexOf('/**\n   * "Fit the body to the neck"', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const effectBody = src.slice(start, end);
  const code = transpile(`let runEffect;\nconst useEffect = (fn) => { runEffect = fn; };\n${effectBody}\nreturn () => runEffect();`);
  const keys = Object.keys(deps);
  const values = keys.map((k) => deps[k]);
  return new Function(...keys, code)(...values) as () => void;
}

describe("Audit gp58-23: first lid (makeLid) on textured hollow box with loose insert", () => {
  it("remakes loose tray on deep plain lid (!changesBody) and on locked textured box", async () => {
    const hollow = await makeRealHollowBox("box-1", 60, 50, 32, 2.4, { x: 0, z: 0, insert: true, insertPlay: 0.25 });
    const trayMade = await shellInsertForShapes(hollow, hollow, { name: "Tray", plain: true, play: 0.25, wall: 1.2, lidRoom: SHELL_INSERT_LID_ROOM, rule: SHELL_INSERT_RULE });
    if ("error" in trayMade) throw new Error(trayMade.error);
    const oldTray = canonicalizeShape({ ...shellInsertLaid(trayMade.insert, boundsForShapes([hollow])), id: "tray-1", insertFor: { body: "box-1", rule: SHELL_INSERT_RULE } });
    const { textured } = makeCrackedAndGold(hollow);

    for (const locked of [false, true]) {
      const box = locked ? { ...textured, locked: true } : textured;
      const shapesRef = { current: [box, oldTray] };
      const committed: WorkplaneShape[][] = [];
      const notices: string[] = [];

      const withInsertRemade = editorPiece<
        (list: WorkplaneShape[], body: WorkplaneShape, how?: { clear?: boolean; stillWanted?: () => boolean; signal?: AbortSignal }) => Promise<{ shapes: WorkplaneShape[]; insert: string | null; insertFailed: string | null; insertPlain: boolean; insertHeld: boolean }>
      >(
        editorSource("const withInsertRemade = useCallback(", "/**\n   * A lid for the selection (#1009)"),
        () => ({
          shapeUnderSurfaceTexture,
          shellRebuildEntry,
          shellDividerCount,
          bodyLocked,
          displayShapeName: (s: WorkplaneShape) => s.name,
          t,
          dividedTwin: async () => null,
          shellInsertForShapes,
          shellInsertRule,
          shellDrawerMustFit,
          lidPartsOnBox,
          drawerLidFacts,
          lidsOf,
          normalizeLidOptions,
          SHELL_DIVIDER_THICKNESS: 1.2,
          SHELL_INSERT_LID_ROOM,
          DEFAULT_SHELL_SHELF_HEIGHT: 4,
          boundsForShapes,
          shellInsertLaid,
          canonicalizeShape,
          carryPreservedShapeMetadata,
          lidPlaceAgain,
          shapeWidth,
          shapeDepth,
        }),
        "withInsertRemade",
      )();

      const makeLid = editorPiece<
        (given?: Partial<Record<keyof LidOptions, unknown>>, only?: readonly WorkplaneShape[]) => Promise<{ ok: boolean; message?: string; id?: string }>
      >(
        editorSource("const makeLid = useCallback(", "const withLidsRemade = useCallback("),
        () => ({
          selectedShapes: [box],
          shapesRef,
          projectInfoRef: { current: { projectId: "p1" } },
          workspaceSettingsRef: { current: DEFAULT_WORKPLANE_WORKSPACE },
          geometryAbortRef: { current: null },
          combineAbortSignals,
          historyJumpRef: { current: 0 },
          commitRefusalRef: { current: null },
          rebuildStretchedGroupRef: { current: null },
          toolbarShapeAssets: [],
          setNotice: (m: string) => notices.push(m),
          t,
          tPlural,
          isNonSolidShape: () => false,
          lidHingedBefore: () => false,
          normalizeLidOptions,
          lidDefaults: () => LID_DEFAULTS,
          getPrinterPlay: () => 0.2,
          lidSlides,
          lidIsBayonet,
          bodyLocked,
          bodyLockRefusalMessage: () => "locked",
          projectShapesFingerprint,
          lidSetToPlateMiddle: () => ({ dx: 0, dz: 0 }),
          lidSetMoved: (list: WorkplaneShape[]) => list,
          lidTargetsWithoutCorners: async (targets: WorkplaneShape[]) => ({ targets }),
          lidGeometryTargets: async (targets: WorkplaneShape[]) => targets,
          lidForShapesOffThread: async (targets: WorkplaneShape[], opts: LidOptions) => lidForShapes(targets, opts),
          magnetsMeetGridCells: () => false,
          exactLid: async () => null,
          lengthDisplayUnit,
          formatLengthWithUnit,
          numberLocale: () => "en-US",
          lidBodyUp,
          lidBodyUnderTexture,
          LID_DEFAULTS,
          withInsertRemade,
          partsRemadeNote,
          commitShapes: (next: WorkplaneShape[]) => {
            committed.push(next);
            shapesRef.current = next;
            return true;
          },
          shellRebuildEntry,
          shellDrawerMustFit,
          lidSetOnBox: () => false,
        }),
        "makeLid",
      )();

      // Deep plug lid (depth 9 > default 4) must shorten the loose tray even when the box is textured (and even when locked).
      const result = await makeLid({ type: "plug", depth: 9, centreOnPlate: false }, [box]);
      expect(result.ok, result.message).toBe(true);
      expect(committed).toHaveLength(1);
      const remadeTray = committed[0].find((s) => s.id === "tray-1")!;
      expect(remadeTray).toBeDefined();
      expect(remadeTray.height).toBeLessThan(oldTray.height - 3);
      expect(remadeTray.insertFor?.body).toBe("box-1");
    }

    // Locked loose insert on textured hollow box must stay untouched and report lock refusal.
    const lockedTray: WorkplaneShape = { ...oldTray, locked: true };
    const lockedRef = { current: [textured, lockedTray] };
    const lockedCommitted: WorkplaneShape[][] = [];
    const lockedNotices: string[] = [];
    const withInsertRemadeLocked = editorPiece<
      (list: WorkplaneShape[], body: WorkplaneShape, how?: { clear?: boolean; stillWanted?: () => boolean; signal?: AbortSignal }) => Promise<{ shapes: WorkplaneShape[]; insert: string | null; insertFailed: string | null; insertPlain: boolean; insertHeld: boolean }>
    >(
      editorSource("const withInsertRemade = useCallback(", "/**\n   * A lid for the selection (#1009)"),
      () => ({
        shapeUnderSurfaceTexture, shellRebuildEntry, shellDividerCount, bodyLocked,
        displayShapeName: (s: WorkplaneShape) => s.name, t, dividedTwin: async () => null,
        shellInsertForShapes, shellInsertRule, shellDrawerMustFit, lidPartsOnBox, drawerLidFacts, lidsOf, normalizeLidOptions,
        SHELL_DIVIDER_THICKNESS: 1.2, SHELL_INSERT_LID_ROOM, DEFAULT_SHELL_SHELF_HEIGHT: 4, boundsForShapes, shellInsertLaid,
        canonicalizeShape, carryPreservedShapeMetadata, lidPlaceAgain, shapeWidth, shapeDepth,
      }),
      "withInsertRemade",
    )();
    const makeLidLocked = editorPiece<
      (given?: Partial<Record<keyof LidOptions, unknown>>, only?: readonly WorkplaneShape[]) => Promise<{ ok: boolean; insertNotMade?: string }>
    >(
      editorSource("const makeLid = useCallback(", "const withLidsRemade = useCallback("),
      () => ({
        selectedShapes: [textured], shapesRef: lockedRef, projectInfoRef: { current: { projectId: "p1" } },
        workspaceSettingsRef: { current: DEFAULT_WORKPLANE_WORKSPACE }, geometryAbortRef: { current: null }, combineAbortSignals,
        historyJumpRef: { current: 0 }, commitRefusalRef: { current: null }, rebuildStretchedGroupRef: { current: null },
        toolbarShapeAssets: [], setNotice: (m: string) => lockedNotices.push(m), t, tPlural,
        isNonSolidShape: () => false, lidHingedBefore: () => false, normalizeLidOptions, lidDefaults: () => LID_DEFAULTS,
        getPrinterPlay: () => 0.2, lidSlides, lidIsBayonet, bodyLocked, bodyLockRefusalMessage: () => "locked",
        projectShapesFingerprint, lidSetToPlateMiddle: () => ({ dx: 0, dz: 0 }), lidSetMoved: (list: WorkplaneShape[]) => list,
        lidTargetsWithoutCorners: async (targets: WorkplaneShape[]) => ({ targets }),
        lidGeometryTargets: async (targets: WorkplaneShape[]) => targets,
        lidForShapesOffThread: async (targets: WorkplaneShape[], opts: LidOptions) => lidForShapes(targets, opts),
        magnetsMeetGridCells: () => false, exactLid: async () => null, lengthDisplayUnit, formatLengthWithUnit,
        numberLocale: () => "en-US", lidBodyUp, lidBodyUnderTexture, LID_DEFAULTS, withInsertRemade: withInsertRemadeLocked,
        partsRemadeNote, commitShapes: (next: WorkplaneShape[]) => { lockedCommitted.push(next); lockedRef.current = next; return true; },
        shellRebuildEntry, shellDrawerMustFit, lidSetOnBox: () => false,
      }),
      "makeLid",
    )();
    const lockedRes = await makeLidLocked({ type: "plug", depth: 9, centreOnPlate: false }, [textured]);
    expect(lockedRes.ok).toBe(true);
    expect(lockedRes.insertNotMade).toContain(t("status.objectLocked"));
    expect(lockedCommitted[0].find((s) => s.id === "tray-1")?.height).toBe(oldTray.height);
  });

  it("remakes loose tray on body-changing lid (magnets with posts) and recognizes textured box in lidPartsOnBox", async () => {
    const hollow = await makeRealHollowBox("box-m", 60, 50, 32, 2.0, { x: 0, z: 0, insert: true, insertPlay: 0.25 });
    const trayMade = await shellInsertForShapes(hollow, hollow, { name: "Tray", plain: true, play: 0.25, wall: 1.2, lidRoom: SHELL_INSERT_LID_ROOM, rule: SHELL_INSERT_RULE });
    if ("error" in trayMade) throw new Error(trayMade.error);
    const oldTray = canonicalizeShape({ ...shellInsertLaid(trayMade.insert, boundsForShapes([hollow])), id: "tray-m", insertFor: { body: "box-m", rule: SHELL_INSERT_RULE } });
    const { textured } = makeCrackedAndGold(hollow);

    // Also verify lidPartsOnBox finds lid hardware on a lid-group whose box child is textured.
    const hingeLid = await makeRealBodyLidGroup(textured, { type: "plug", hinge: true, hingeSide: "back" });
    const hw = lidPartsOnBox(hingeLid.lidGroup, [hingeLid.lidGroup, hingeLid.lid, ...hingeLid.loose]);
    expect(hw.length).toBeGreaterThan(0);

    // Run makeLid with magnets (posts in thin corners) + deep lip on textured hollow box with loose tray.
    const shapesRef = { current: [textured, oldTray] };
    const committed: WorkplaneShape[][] = [];
    const withInsertRemade = editorPiece<
      (list: WorkplaneShape[], body: WorkplaneShape, how?: { clear?: boolean; stillWanted?: () => boolean; signal?: AbortSignal }) => Promise<{ shapes: WorkplaneShape[]; insert: string | null; insertFailed: string | null; insertPlain: boolean; insertHeld: boolean }>
    >(
      editorSource("const withInsertRemade = useCallback(", "/**\n   * A lid for the selection (#1009)"),
      () => ({
        shapeUnderSurfaceTexture,
        shellRebuildEntry,
        shellDividerCount,
        bodyLocked,
        displayShapeName: (s: WorkplaneShape) => s.name,
        t,
        dividedTwin: async () => null,
        shellInsertForShapes,
        shellInsertRule,
        shellDrawerMustFit,
        lidPartsOnBox,
        drawerLidFacts,
        lidsOf,
        normalizeLidOptions,
        SHELL_DIVIDER_THICKNESS: 1.2,
        SHELL_INSERT_LID_ROOM,
        DEFAULT_SHELL_SHELF_HEIGHT: 4,
        boundsForShapes,
        shellInsertLaid,
        canonicalizeShape,
        carryPreservedShapeMetadata,
        lidPlaceAgain,
        shapeWidth,
        shapeDepth,
      }),
      "withInsertRemade",
    )();

    const makeLid = editorPiece<
      (given?: Partial<Record<keyof LidOptions, unknown>>, only?: readonly WorkplaneShape[]) => Promise<{ ok: boolean; message?: string; bodyId?: string }>
    >(
      editorSource("const makeLid = useCallback(", "const withLidsRemade = useCallback("),
      () => ({
        selectedShapes: [textured],
        shapesRef,
        projectInfoRef: { current: { projectId: "p1" } },
        workspaceSettingsRef: { current: DEFAULT_WORKPLANE_WORKSPACE },
        geometryAbortRef: { current: null },
        combineAbortSignals,
        historyJumpRef: { current: 0 },
        commitRefusalRef: { current: null },
        rebuildStretchedGroupRef: { current: null },
        toolbarShapeAssets: [],
        setNotice: () => undefined,
        t,
        tPlural,
        isNonSolidShape: () => false,
        lidHingedBefore: () => false,
        normalizeLidOptions,
        lidDefaults: () => LID_DEFAULTS,
        getPrinterPlay: () => 0.2,
        lidSlides,
        lidIsBayonet,
        bodyLocked,
        bodyLockRefusalMessage: () => "locked",
        projectShapesFingerprint,
        lidSetToPlateMiddle: () => ({ dx: 0, dz: 0 }),
        lidSetMoved: (list: WorkplaneShape[]) => list,
        lidTargetsWithoutCorners: async (targets: WorkplaneShape[]) => ({ targets }),
        lidGeometryTargets: async (targets: WorkplaneShape[]) => targets,
        lidForShapesOffThread: async (targets: WorkplaneShape[], opts: LidOptions) => lidForShapes(targets, opts),
        magnetsMeetGridCells: () => false,
        shapeWidth,
        shapeDepth,
        exactLid: async () => null,
        lengthDisplayUnit,
        formatLengthWithUnit,
        numberLocale: () => "en-US",
        lidBodyUp,
        lidBodyUnderTexture,
        LID_DEFAULTS,
        withInsertRemade,
        partsRemadeNote,
        groupedWithMagnets,
        buildGroupedShapeOffThread: async (parts: WorkplaneShape[]) => buildGroupedShapeFromSelection(parts, 250_000),
        keepDefaultName,
        canonicalizeShape,
        lidGroupWithBoxMetadata,
        withClosedHolesNote: (m: string) => m,
        lidSetOnBox: () => false,
        shellRebuildEntry,
        shellDrawerMustFit,
        commitShapes: (next: WorkplaneShape[]) => {
          committed.push(next);
          shapesRef.current = next;
          return true;
        },
      }),
      "makeLid",
    )();

    const result = await makeLid({ type: "plug", depth: 8, thickness: 3.2, magnets: true, magnetDiameter: 6, magnetThickness: 2, centreOnPlate: false }, [textured]);
    expect(result.ok, result.message).toBe(true);
    expect(result.bodyId).toBeDefined();
    expect(committed).toHaveLength(1);
    const remadeTray = committed[0].find((s) => s.id === "tray-m")!;
    expect(remadeTray.insertFor?.body).toBe(result.bodyId);
    expect(remadeTray.height).toBeLessThan(oldTray.height - 2.5);
  });
});

describe("Audit gp58-23: resizing textured hollow boxes with body-changing lids and crack gold", () => {
  it("Ordering 1 (Hollow -> Lid(clickBumps / hinge / magnets) -> Cracks+Gold -> Resize): re-hollows, remakes lid, re-textures, and resizes gold in one undo step", async () => {
    for (const [label, opts] of [
      ["clickBumps", { type: "plug", clickBumps: true } as Partial<LidOptions>],
      ["hinge", { type: "plug", hinge: true, hingeSide: "back" } as Partial<LidOptions>],
      ["magnets", { type: "plug", thickness: 3.2, magnets: true, magnetDiameter: 6, magnetThickness: 2 } as Partial<LidOptions>],
    ] as const) {
      const hollow = await makeRealHollowBox(`ord1-${label}`, 60, 50, 32, 2.4);
      const { lidGroup, lid, loose } = await makeRealBodyLidGroup(hollow, opts);
      const { textured, gold } = makeCrackedAndGold(lidGroup);
      const oldGoldWidth = shapeWidth(gold);
      const oldLidWidth = shapeWidth(lid);

      // Unresized: plan must be null.
      expect(texturedResizePlan(textured, [textured, gold, lid, ...loose])).toBeNull();

      // Resize width from ~60 -> 90 mm.
      const resized = canonicalizeShape({ ...textured, width: 90, size: 90 });
      const scene = [resized, gold, lid, ...loose];
      const plan = texturedResizePlan(resized, scene);
      expect(plan?.kind, label).toBe("lidGroupUnderTexture");
      if (!plan || plan.kind !== "lidGroupUnderTexture") throw new Error("expected lidGroupUnderTexture");
      expect(plan.hollows).toBe(true);
      expect(shapeWidth(plan.box!)).toBeGreaterThan(80);

      // Run the editor's real textured resize effect!
      const shapesRef = { current: scene };
      const timers: Array<() => void> = [];
      let replaceCalls = 0;
      const notices: string[] = [];

      const run = compileTexturedResizeEffect({
        window: { setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; }, clearTimeout: () => undefined },
        historyViewState: null,
        projectInteractionActive: false,
        edgeModifier: null,
        shellTool: null,
        deleteFaceTool: null,
        lidTool: null,
        openGroups: [],
        shellRebuildBusyRef: { current: false },
        textureRebuildBusyRef: { current: false },
        textureRebuildAbortRef: { current: null },
        geometryAbortRef: { current: null },
        surfaceTextureAbortRef: { current: null },
        combineAbortSignals,
        shapes: shapesRef.current,
        shapesRef,
        bodyLocked,
        madeToKeepOrNull: (_s: unknown, fn: () => unknown) => fn(),
        texturedResizePlan,
        bodyIsLeft,
        rebuildLeftRef: { current: new Map() },
        projectInfoRef: { current: { projectId: "p1" } },
        historyJumpRef: { current: 0 },
        projectShapesFingerprint,
        rehollowedShape: async (box: WorkplaneShape) => makeRealHollowBox(box.id, shapeWidth(box), shapeDepth(box), box.height, 2.4),
        surfaceTexturedAgain: async (remadeBox: WorkplaneShape, staleBody: WorkplaneShape) => {
          const outcome = textureSurfacePositions(surfaceTextureInput(remadeBox), crackGoldSettings);
          const body = surfaceTextureResultShape(remadeBox, staleBody, outcome, crackGoldSettings, [], `${remadeBox.name} – Pattern`)!;
          return { body, ...(outcome.fill ? { fill: outcome.fill } : {}) };
        },
        updatedSurfaceFillForRebuild,
        displayShapeName: (s: WorkplaneShape) => s.name,
        canonicalizeShape,
        hollowBoxHasFollowingParts,
        partsOverlayKeepingBody,
        withPartsRemade: async (before: WorkplaneShape[], box: WorkplaneShape): Promise<PartsRemade> => {
          const remade = await makeRealBodyLidGroup(box, opts);
          const nextLid: WorkplaneShape = { ...remade.lid, id: lid.id, lidFor: { ...remade.lid.lidFor!, body: box.id } };
          const nextShapes = [
            ...before.filter((s) => !loose.some((p) => p.id === s.id)).map((s) => (s.id === box.id ? remade.lidGroup : s.id === lid.id ? nextLid : s)),
            ...remade.loose,
          ];
          return { shapes: nextShapes, remade: 1, failed: null, insert: null, insertFailed: null };
        },
        editorClosedRef: { current: false },
        drawerRefusal,
        settleRefusedDrawer,
        drawerRebuildEditorRef: { current: { rebuiltNote: () => "rebuilt" } },
        replaceRebuiltShape: (id: string, _fp: string, body: WorkplaneShape, overlay?: { before: WorkplaneShape[]; after: WorkplaneShape[] }) => {
          replaceCalls += 1;
          let next = shapesRef.current.map((s) => (s.id === id ? canonicalizeShape(keepDefaultName(s, body)) : s));
          if (overlay) next = partsLaidOver(next, overlay.before, overlay.after);
          shapesRef.current = next;
          return true;
        },
        setNotice: (m: string) => notices.push(m),
        partsRemadeNote,
        changedMeanwhile: () => false,
        workerStopped: () => false,
        t,
        tPlural,
        localizedError: (m: string) => m,
        leaveBody,
        setTextureRebuildRound: () => undefined,
        shellRebuildRound: 0,
        textureRebuildRound: 0,
        isProgramLoadError: () => false,
        localizedThrownError: (e: unknown) => String(e),
      });

      run();
      expect(timers).toHaveLength(1);
      timers[0]();
      await new Promise((r) => setTimeout(r, 80));

      expect(replaceCalls, label).toBe(1);
      const afterBox = shapesRef.current.find((s) => s.id === textured.id)!;
      const afterLid = shapesRef.current.find((s) => s.id === lid.id)!;
      const afterGold = shapesRef.current.find((s) => s.id === gold.id)!;
      expect(afterBox.surfaceTexture?.pattern).toBe("cracks");
      expect(shapeWidth(afterBox), label).toBeGreaterThan(85);
      expect(shapeWidth(afterLid), label).toBeGreaterThan(oldLidWidth + 20);
      expect(shapeWidth(afterGold), label).toBeGreaterThan(oldGoldWidth + 5);
      expect(afterGold.importedMesh?.positions).not.toEqual(gold.importedMesh?.positions);
      expect(afterGold.surfaceFillOf).toBe(afterBox.id);
      expect(notices).toEqual([t("status.lidGroupResized")]);
      // Stable after rebuild: no further rebuild needed until resized again.
      expect(texturedResizePlan(afterBox, shapesRef.current)).toBeNull();
    }
  });

  it("Ordering 2 (Hollow -> Cracks+Gold -> Lid(clickBumps / hinge / magnets) -> Resize): re-hollows, re-textures box, remakes lid/group, resizes gold in one step, and supports a 2nd resize", async () => {
    for (const [label, opts] of [
      ["clickBumps", { type: "plug", clickBumps: true } as Partial<LidOptions>],
      ["hinge", { type: "plug", hinge: true, hingeSide: "back" } as Partial<LidOptions>],
      ["magnets", { type: "plug", thickness: 3.2, magnets: true, magnetDiameter: 6, magnetThickness: 2 } as Partial<LidOptions>],
    ] as const) {
      const hollow = await makeRealHollowBox(`ord2-${label}`, 60, 50, 32, 2.4);
      const { textured, gold: rawGold } = makeCrackedAndGold(hollow);
      const { lidGroup, lid, loose } = await makeRealBodyLidGroup(textured, opts);
      // makeLid relinks surfaceFillOf to lidGroup.id
      const gold: WorkplaneShape = { ...rawGold, surfaceFillOf: lidGroup.id };
      const oldGoldWidth = shapeWidth(gold);
      const oldLidWidth = shapeWidth(lid);

      // Unresized: plan must be null.
      expect(texturedResizePlan(lidGroup, [lidGroup, gold, lid, ...loose])).toBeNull();

      // Resize group width by +30 mm.
      const resized = canonicalizeShape({ ...lidGroup, width: shapeWidth(lidGroup) + 30, size: shapeWidth(lidGroup) + 30 });
      const scene = [resized, gold, lid, ...loose];
      const plan = texturedResizePlan(resized, scene);
      expect(plan?.kind, label).toBe("texturedInLidGroup");
      if (!plan || plan.kind !== "texturedInLidGroup") throw new Error("expected texturedInLidGroup");
      expect(plan.hollows).toBe(true);
      expect(shapeWidth(plan.under!)).toBeGreaterThan(80);

      const shapesRef = { current: scene };
      const timers: Array<() => void> = [];
      let replaceCalls = 0;

      const run = compileTexturedResizeEffect({
        window: { setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; }, clearTimeout: () => undefined },
        historyViewState: null,
        projectInteractionActive: false,
        edgeModifier: null,
        shellTool: null,
        deleteFaceTool: null,
        lidTool: null,
        openGroups: [],
        shellRebuildBusyRef: { current: false },
        textureRebuildBusyRef: { current: false },
        textureRebuildAbortRef: { current: null },
        geometryAbortRef: { current: null },
        surfaceTextureAbortRef: { current: null },
        combineAbortSignals,
        shapes: shapesRef.current,
        shapesRef,
        bodyLocked,
        madeToKeepOrNull: (_s: unknown, fn: () => unknown) => fn(),
        texturedResizePlan,
        bodyIsLeft,
        rebuildLeftRef: { current: new Map() },
        projectInfoRef: { current: { projectId: "p1" } },
        historyJumpRef: { current: 0 },
        projectShapesFingerprint,
        rehollowedShape: async (box: WorkplaneShape) => makeRealHollowBox(box.id, shapeWidth(box), shapeDepth(box), box.height, 2.4),
        surfaceTexturedAgain: async (remadeBox: WorkplaneShape, staleBody: WorkplaneShape) => {
          const outcome = textureSurfacePositions(surfaceTextureInput(remadeBox), crackGoldSettings);
          const body = surfaceTextureResultShape(remadeBox, staleBody, outcome, crackGoldSettings, [], `${remadeBox.name} – Pattern`)!;
          return { body, ...(outcome.fill ? { fill: outcome.fill } : {}) };
        },
        updatedSurfaceFillForRebuild,
        displayShapeName: (s: WorkplaneShape) => s.name,
        canonicalizeShape,
        hollowBoxHasFollowingParts,
        partsOverlayKeepingBody,
        withPartsRemade: async (before: WorkplaneShape[], texturedBox: WorkplaneShape): Promise<PartsRemade> => {
          const remade = await makeRealBodyLidGroup(texturedBox, opts);
          const nextLid: WorkplaneShape = { ...remade.lid, id: lid.id, lidFor: { ...remade.lid.lidFor!, body: texturedBox.id } };
          const nextShapes = [
            ...before.filter((s) => !loose.some((p) => p.id === s.id)).map((s) => (s.id === texturedBox.id ? remade.lidGroup : s.id === lid.id ? nextLid : s)),
            ...remade.loose,
          ];
          return { shapes: nextShapes, remade: 1, failed: null, insert: null, insertFailed: null };
        },
        editorClosedRef: { current: false },
        drawerRefusal,
        settleRefusedDrawer,
        drawerRebuildEditorRef: { current: { rebuiltNote: () => "rebuilt" } },
        replaceRebuiltShape: (id: string, _fp: string, body: WorkplaneShape, overlay?: { before: WorkplaneShape[]; after: WorkplaneShape[] }) => {
          replaceCalls += 1;
          let next = shapesRef.current.map((s) => (s.id === id ? canonicalizeShape(keepDefaultName(s, body)) : s));
          if (overlay) next = partsLaidOver(next, overlay.before, overlay.after);
          shapesRef.current = next;
          return true;
        },
        setNotice: () => undefined,
        partsRemadeNote,
        changedMeanwhile: () => false,
        workerStopped: () => false,
        t,
        tPlural,
        localizedError: (m: string) => m,
        leaveBody,
        setTextureRebuildRound: () => undefined,
        shellRebuildRound: 0,
        textureRebuildRound: 0,
        isProgramLoadError: () => false,
        localizedThrownError: (e: unknown) => String(e),
      });

      run();
      expect(timers).toHaveLength(1);
      timers[0]();
      await new Promise((r) => setTimeout(r, 80));

      expect(replaceCalls, label).toBe(1);
      const afterGroup = shapesRef.current.find((s) => s.id === lidGroup.id)!;
      const afterLid = shapesRef.current.find((s) => s.id === lid.id)!;
      const afterGold = shapesRef.current.find((s) => s.id === gold.id)!;
      // Structure preserved: lidGroup still wraps the textured box child (smooth lid hardware stays smooth).
      expect(afterGroup.surfaceTexture).toBeUndefined();
      expect(afterGroup.groupedShapes?.some((c) => c.surfaceTexture?.pattern === "cracks")).toBe(true);
      expect(shapeWidth(afterGroup), label).toBeGreaterThan(85);
      expect(shapeWidth(afterLid), label).toBeGreaterThan(oldLidWidth + 20);
      expect(shapeWidth(afterGold), label).toBeGreaterThan(oldGoldWidth + 5);
      expect(afterGold.importedMesh?.positions).not.toEqual(gold.importedMesh?.positions);
      expect(afterGold.surfaceFillOf).toBe(afterGroup.id);
      // Stable after rebuild, and a 2nd resize is recognized again!
      expect(texturedResizePlan(afterGroup, shapesRef.current)).toBeNull();
      const resizedTwice = canonicalizeShape({ ...afterGroup, width: shapeWidth(afterGroup) + 20, size: shapeWidth(afterGroup) + 20 });
      expect(texturedResizePlan(resizedTwice, [resizedTwice, afterGold, afterLid])?.kind).toBe("texturedInLidGroup");
    }
  });

  it("aborts immediately on Undo (textureRebuildAbortRef), Dashboard bounce, and design switch without hanging or leaving errors", async () => {
    const hollow = await makeRealHollowBox("ord1-abort", 60, 50, 32, 2.4);
    const { lidGroup, lid } = await makeRealBodyLidGroup(hollow, { type: "plug", clickBumps: true });
    const { textured } = makeCrackedAndGold(lidGroup);
    const resized = canonicalizeShape({ ...textured, width: 90, size: 90 });

    for (const trigger of ["undo", "dashboard", "designSwitch"] as const) {
      const shapesRef = { current: [resized, lid] };
      const textureRebuildBusyRef = { current: false };
      const textureRebuildAbortRef = { current: null as AbortController | null };
      const surfaceTextureAbortRef = { current: new AbortController() };
      const geometryAbortRef = { current: new AbortController() };
      const projectInfoRef = { current: { projectId: "p1" } };
      const historyJumpRef = { current: 0 };
      const notices: string[] = [];
      let replaceCalls = 0;
      let capturedSignal: AbortSignal | undefined;
      const timers: Array<() => void> = [];

      const run = compileTexturedResizeEffect({
        window: { setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; }, clearTimeout: () => undefined },
        historyViewState: null,
        projectInteractionActive: false,
        edgeModifier: null,
        shellTool: null,
        deleteFaceTool: null,
        lidTool: null,
        openGroups: [],
        shellRebuildBusyRef: { current: false },
        textureRebuildBusyRef,
        textureRebuildAbortRef,
        geometryAbortRef,
        surfaceTextureAbortRef,
        combineAbortSignals,
        shapes: shapesRef.current,
        shapesRef,
        bodyLocked,
        madeToKeepOrNull: (_s: unknown, fn: () => unknown) => fn(),
        texturedResizePlan,
        bodyIsLeft,
        rebuildLeftRef: { current: new Map() },
        projectInfoRef,
        historyJumpRef,
        projectShapesFingerprint,
        rehollowedShape: async (box: WorkplaneShape) => box,
        surfaceTexturedAgain: async () => null,
        updatedSurfaceFillForRebuild,
        displayShapeName: (s: WorkplaneShape) => s.name,
        canonicalizeShape,
        hollowBoxHasFollowingParts,
        partsOverlayKeepingBody,
        withPartsRemade: (_before: WorkplaneShape[], _box: WorkplaneShape, how?: { signal?: AbortSignal }) => {
          capturedSignal = how?.signal;
          return new Promise((_resolve, reject) => {
            how?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
          });
        },
        editorClosedRef: { current: false },
        drawerRefusal,
        settleRefusedDrawer,
        drawerRebuildEditorRef: { current: { rebuiltNote: () => "rebuilt" } },
        replaceRebuiltShape: () => {
          replaceCalls += 1;
          return true;
        },
        setNotice: (m: string) => notices.push(m),
        partsRemadeNote,
        changedMeanwhile: () => false,
        workerStopped: () => false,
        t,
        tPlural,
        localizedError: (m: string) => m,
        leaveBody,
        setTextureRebuildRound: () => undefined,
        shellRebuildRound: 0,
        textureRebuildRound: 0,
        isProgramLoadError: () => false,
        localizedThrownError: (e: unknown) => String(e),
      });

      run();
      expect(timers).toHaveLength(1);
      timers[0]();
      await new Promise((r) => setTimeout(r, 15));
      expect(textureRebuildBusyRef.current).toBe(true);

      if (trigger === "undo") {
        historyJumpRef.current += 1;
        textureRebuildAbortRef.current?.abort();
      } else if (trigger === "dashboard") {
        surfaceTextureAbortRef.current.abort();
      } else {
        projectInfoRef.current.projectId = "p2";
        geometryAbortRef.current.abort();
      }

      await new Promise((r) => setTimeout(r, 30));
      expect(capturedSignal?.aborted, trigger).toBe(true);
      expect(textureRebuildBusyRef.current, trigger).toBe(false);
      expect(textureRebuildAbortRef.current, trigger).toBeNull();
      expect(replaceCalls, trigger).toBe(0);
      expect(notices, trigger).toEqual([]);
    }

    // Verify applyHistoryIndex actually aborts textureRebuildAbortRef in LayerlingEditor.tsx
    const historyBlock = editorSource("const applyHistoryIndex = useCallback(", "const undo = useCallback(");
    expect(historyBlock).toContain("textureRebuildAbortRef.current?.abort()");
  });

  it("handles unusual cases: locked box, rotated box, own part in group, outer group, multiple lids, MCP fitted drawer, .lyl round-trip, inches, and 28 languages", async () => {
    const hollow = await makeRealHollowBox("edge-box", 60, 50, 32, 2.4);
    const { lidGroup, lid } = await makeRealBodyLidGroup(hollow, { type: "plug", clickBumps: true });
    const { textured, gold } = makeCrackedAndGold(lidGroup);
    const resized = canonicalizeShape({ ...textured, width: 90, size: 90 });

    // 1. Multiple lids:
    // 1a. One body-changing lid + one plain lid on top -> safe (rebuilds both).
    const plainLid = makeSolidBox("plain-lid", 60, 50, 6, { x: 90, lidFor: { body: textured.id, options: normalizeLidOptions({ type: "cap" }), parts: [], up: [0, 1, 0] } });
    expect(texturedResizePlan(resized, [resized, gold, lid, plainLid])?.kind).toBe("lidGroupUnderTexture");

    // 1b. Two body-changing lids on top -> unsafe (stays scaled + notifies once).
    const secondBodyLid = makeSolidBox("lid-2", 60, 50, 6, { x: 140, lidFor: { body: textured.id, options: normalizeLidOptions({ type: "plug", magnets: true }), parts: [], up: [0, 1, 0] } });
    expect(texturedResizePlan(resized, [resized, gold, lid, secondBodyLid])).toEqual({ kind: "unsafe" });

    // 1c. Lid on opposite end (upside down) -> unsafe.
    const bottomLid = makeSolidBox("bottom-lid", 60, 50, 6, { x: 90, lidFor: { body: textured.id, options: normalizeLidOptions({ type: "plug", clickBumps: true }), parts: [], up: [0, -1, 0] } });
    expect(texturedResizePlan(resized, [resized, gold, lid, bottomLid])).toEqual({ kind: "unsafe" });

    // 2. Nested inside an outer user group -> unsafe.
    const extra = makeSolidBox("extra", 20, 20, 10, { x: 55 });
    const outerGroup = canonicalizeShape({ ...groupedShape([textured, extra])!, id: "outer-1", groupOperation: "group" });
    const stretchedOuter = canonicalizeShape({ ...outerGroup, width: shapeWidth(outerGroup) + 30, size: shapeWidth(outerGroup) + 30 });
    expect(texturedResizePlan(stretchedOuter, [stretchedOuter, gold, lid])).toEqual({ kind: "unsafe" });

    // 3. Unsafe plan triggers notice ONCE and leaves body untouched.
    const leftMap = new Map<string, string | null>();
    const notices: string[] = [];
    const timers: Array<() => void> = [];
    const runUnsafe = compileTexturedResizeEffect({
      window: { setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; }, clearTimeout: () => undefined },
      historyViewState: null, projectInteractionActive: false, edgeModifier: null, shellTool: null, deleteFaceTool: null, lidTool: null, openGroups: [],
      shellRebuildBusyRef: { current: false }, textureRebuildBusyRef: { current: false }, textureRebuildAbortRef: { current: null },
      geometryAbortRef: { current: null }, surfaceTextureAbortRef: { current: null }, combineAbortSignals,
      shapes: [resized, gold, lid, bottomLid], shapesRef: { current: [resized, gold, lid, bottomLid] },
      bodyLocked, madeToKeepOrNull: (_s: unknown, fn: () => unknown) => fn(), texturedResizePlan, bodyIsLeft, rebuildLeftRef: { current: leftMap },
      projectInfoRef: { current: { projectId: "p1" } }, historyJumpRef: { current: 0 }, projectShapesFingerprint,
      rehollowedShape: async () => null, surfaceTexturedAgain: async () => null, updatedSurfaceFillForRebuild, displayShapeName: (s: WorkplaneShape) => s.name,
      canonicalizeShape, hollowBoxHasFollowingParts, partsOverlayKeepingBody, withPartsRemade: async () => ({ shapes: [], remade: 0, failed: null, insert: null, insertFailed: null }),
      editorClosedRef: { current: false }, drawerRefusal, settleRefusedDrawer, drawerRebuildEditorRef: { current: { rebuiltNote: () => "" } },
      replaceRebuiltShape: () => false, setNotice: (m: string) => notices.push(m), partsRemadeNote, changedMeanwhile: () => false, workerStopped: () => false,
      t, tPlural, localizedError: (m: string) => m, leaveBody, setTextureRebuildRound: () => undefined, shellRebuildRound: 0, textureRebuildRound: 0,
      isProgramLoadError: () => false, localizedThrownError: (e: unknown) => String(e),
    });
    runUnsafe();
    expect(timers).toHaveLength(1);
    timers[0]();
    expect(notices).toEqual([t("status.texturedLidGroupNotRebuilt")]);
    expect(bodyIsLeft(leftMap, resized, [resized, gold, lid, bottomLid])).toBe(true);

    // 4. Rotated textured lid-group (90° around Y): still plans cleanly!
    const rotated = canonicalizeShape({ ...textured, rotation: 90, width: 90, size: 90 });
    expect(texturedResizePlan(rotated, [rotated, gold, lid])?.kind).toBe("lidGroupUnderTexture");

    // 5. Own part (handle) inside Ordering 2 lid-group: lidGroupBox & lidGroupOwnParts identify textured box and keep handle!
    const hollow2 = await makeRealHollowBox("edge-box-2", 60, 50, 32, 2.4);
    const { textured: texturedHollow } = makeCrackedAndGold(hollow2);
    const ord2 = await makeRealBodyLidGroup(texturedHollow, { type: "plug", clickBumps: true });
    const handle = makeSolidBox("handle", 8, 12, 6, { x: shapeWidth(texturedHollow) / 2 + 3, elevation: 12 });
    const withHandle = canonicalizeShape({
      ...groupedShape([...ord2.lidGroup.groupedShapes!, handle])!,
      id: ord2.lidGroup.id,
      groupOperation: "group",
    });
    const isBox = lidGroupBox(withHandle);
    expect(withHandle.groupedShapes!.filter(isBox)).toHaveLength(1);
    expect(lidGroupOwnParts(withHandle, isBox).parts).toHaveLength(1);

    // 6. MCP withResizedDrawersRebuilt on Ordering 2 with fitted drawer (mustFit):
    //    - resize + lock in one call refuses cleanly
    //    - unlocked resize validates rehollow + remakeParts without replacing textured group (so editor re-textures)
    const drawerHollow = await makeRealHollowBox("drawer-box", 80, 60, 40, 2.4, { x: 0, z: 0, insert: true, insertRails: "under" });
    const { textured: texturedDrawer } = makeCrackedAndGold(drawerHollow);
    const drawerLid = await makeRealBodyLidGroup(texturedDrawer, { type: "plug", clickBumps: true });
    const resizedDrawer = canonicalizeShape({ ...drawerLid.lidGroup, width: shapeWidth(drawerLid.lidGroup) + 20, size: shapeWidth(drawerLid.lidGroup) + 20 });
    expect(resizedBox(resizedDrawer, [resizedDrawer, drawerLid.lid])?.mustFit).toBe(true);

    const mcpEditor = {
      shapes: () => [drawerLid.lidGroup, drawerLid.lid],
      closed: () => false,
      rehollow: async (b: WorkplaneShape) => makeRealHollowBox(b.id, shapeWidth(b), shapeDepth(b), b.height, 2.4, { x: 0, z: 0, insert: true, insertRails: "under" }),
      remakeParts: async (list: WorkplaneShape[]): Promise<PartsRemade> => ({ shapes: list, remade: 1, failed: null, insert: "remade", insertFailed: null }),
    };
    await expect(withResizedDrawersRebuilt(mcpEditor, [{ ...resizedDrawer, locked: true }, drawerLid.lid]))
      .rejects.toThrow(/textured box with a fitted drawer/i);
    const mcpNext = await withResizedDrawersRebuilt(mcpEditor, [resizedDrawer, drawerLid.lid]);
    expect(mcpNext[0]).toBe(resizedDrawer);

    // 7. .lyl save/load round-trip preserves both Ordering 1 and Ordering 2 (no false rebuild on load; rebuilds on resize!).
    const sceneToSave = [textured, gold, lid, ord2.lidGroup, { ...ord2.lid, id: "ord2-lid" }];
    const archive = await exportLylProject({
      projectId: "gp58-23",
      projectName: "Textured Lids",
      createdAt: 1_700_000_000_000,
      modifiedAt: 1_700_000_000_000,
      shapes: sceneToSave,
      history: [editorHistoryEntry(sceneToSave, [])],
      historyIndex: 0,
      assets: [],
      workspace: { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Imperial", scale: "1:1 (inches)" },
      snapGrid: 1,
      placementElevation: 0,
    } as unknown as Parameters<typeof exportLylProject>[0]);
    const restored = await importLylProject(archive);
    const rOrd1 = restored.shapes.find((s) => s.id === textured.id)!;
    const rOrd2 = restored.shapes.find((s) => s.id === ord2.lidGroup.id)!;
    expect(texturedResizePlan(rOrd1, restored.shapes)).toBeNull();
    expect(texturedResizePlan(rOrd2, restored.shapes)).toBeNull();
    const rOrd1Resized = canonicalizeShape({ ...rOrd1, width: shapeWidth(rOrd1) + 25.4, size: shapeWidth(rOrd1) + 25.4 });
    const rOrd2Resized = canonicalizeShape({ ...rOrd2, width: shapeWidth(rOrd2) + 25.4, size: shapeWidth(rOrd2) + 25.4 });
    expect(texturedResizePlan(rOrd1Resized, restored.shapes.map((s) => (s.id === rOrd1.id ? rOrd1Resized : s)))?.kind).toBe("lidGroupUnderTexture");
    expect(texturedResizePlan(rOrd2Resized, restored.shapes.map((s) => (s.id === rOrd2.id ? rOrd2Resized : s)))?.kind).toBe("texturedInLidGroup");

    // 8. Inches formatting works on lid messages / workspace settings.
    const inchWs = { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Imperial" as const, scale: "1:1 (inches)" as const };
    expect(formatLengthWithUnit(25.4, inchWs)).toMatch(/1(\.0)? in/);

    // 9. All 28 message files carry a non-empty `status.texturedLidGroupNotRebuilt` string.
    const libDir = path.resolve("apps/web/src/lib");
    const msgFiles = readdirSync(libDir).filter((f) => /^messages\..+\.ts$/.test(f));
    expect(msgFiles).toHaveLength(28);
    for (const file of msgFiles) {
      const content = readFileSync(path.join(libDir, file), "utf8");
      const m = content.match(/"status\.texturedLidGroupNotRebuilt":\s*"([^"]+)"/);
      expect(m?.[1]?.trim().length ?? 0, file).toBeGreaterThan(20);
    }

    // 10. Loose bricks edited inside Ordering 2 -> unsafe (never silently overwrites edited bricks).
    const bricksSettings = { ...DEFAULT_SURFACE_TEXTURE, pattern: "bricks" as const, direction: "outward" as const, patternPart: true, brickLoose: true };
    const bricksBundle = await looseBricksBundle(
      hollow,
      [{ center: [30, 10, 0], u: [0, 0, 1], v: [0, 1, 0], n: [1, 0, 0], size: [10, 5, 2], outline: null }],
      bricksSettings,
      { color: "#b45309", name: "Brick" },
      null,
      async () => makeSolidBox("extruded", 10, 2, 5),
    );
    expect(bricksBundle).not.toBeNull();
    const movedBrick = {
      ...bricksBundle!,
      groupedShapes: bricksBundle!.groupedShapes!.map((c, i) => (i === 1 ? { ...c, x: c.x + 5 } : c)),
    };
    const bricksLidGroup = canonicalizeShape({ ...groupedShape([movedBrick, makeSolidBox(createLocalId("b-click-dimples"), 4, 4, 4, { hole: true })])!, id: "bg-1", groupOperation: "group" });
    const stretchedBricksGroup = canonicalizeShape({ ...bricksLidGroup, width: shapeWidth(bricksLidGroup) + 20, size: shapeWidth(bricksLidGroup) + 20 });
    const bricksLid = makeSolidBox("bg-lid", 60, 50, 6, { x: 90, lidFor: { body: "bg-1", options: normalizeLidOptions({ type: "plug", clickBumps: true }), parts: [], up: [0, 1, 0] } });
    expect(texturedResizePlan(stretchedBricksGroup, [stretchedBricksGroup, bricksLid])).toEqual({ kind: "unsafe" });

    // 11. Failure guards on Ordering 1 & Ordering 2: locked lid leaves body untouched with lidNotRemade; null surfaceTexturedAgain leaves body untouched with texturedLidGroupNotRebuilt.
    for (const mode of ["lockedLid", "textureNull"] as const) {
      const failNotices: string[] = [];
      const failTimers: Array<() => void> = [];
      let failReplaced = 0;
      const runFail = compileTexturedResizeEffect({
        window: { setTimeout: (fn: () => void) => { failTimers.push(fn); return failTimers.length; }, clearTimeout: () => undefined },
        historyViewState: null, projectInteractionActive: false, edgeModifier: null, shellTool: null, deleteFaceTool: null, lidTool: null, openGroups: [],
        shellRebuildBusyRef: { current: false }, textureRebuildBusyRef: { current: false }, textureRebuildAbortRef: { current: null },
        geometryAbortRef: { current: null }, surfaceTextureAbortRef: { current: null }, combineAbortSignals,
        shapes: [resized, gold, lid], shapesRef: { current: [resized, gold, lid] },
        bodyLocked, madeToKeepOrNull: (_s: unknown, fn: () => unknown) => fn(), texturedResizePlan, bodyIsLeft, rebuildLeftRef: { current: new Map() },
        projectInfoRef: { current: { projectId: "p1" } }, historyJumpRef: { current: 0 }, projectShapesFingerprint,
        rehollowedShape: async (box: WorkplaneShape) => box,
        surfaceTexturedAgain: async () => null,
        updatedSurfaceFillForRebuild, displayShapeName: (s: WorkplaneShape) => s.name,
        canonicalizeShape, hollowBoxHasFollowingParts, partsOverlayKeepingBody,
        withPartsRemade: async (before: WorkplaneShape[]): Promise<PartsRemade> => (
          mode === "lockedLid"
            ? { shapes: before, remade: 0, failed: t("status.objectLocked"), insert: null, insertFailed: null }
            : { shapes: before, remade: 1, failed: null, insert: null, insertFailed: null }
        ),
        editorClosedRef: { current: false }, drawerRefusal, settleRefusedDrawer, drawerRebuildEditorRef: { current: { rebuiltNote: () => "" } },
        replaceRebuiltShape: () => { failReplaced += 1; return true; },
        setNotice: (m: string) => failNotices.push(m), partsRemadeNote, changedMeanwhile: () => false, workerStopped: () => false,
        t, tPlural, localizedError: (m: string) => m, leaveBody, setTextureRebuildRound: () => undefined, shellRebuildRound: 0, textureRebuildRound: 0,
        isProgramLoadError: () => false, localizedThrownError: (e: unknown) => String(e),
      });
      runFail();
      expect(failTimers).toHaveLength(1);
      failTimers[0]();
      await new Promise((r) => setTimeout(r, 30));
      expect(failReplaced, mode).toBe(0);
      expect(failNotices, mode).toEqual([
        mode === "lockedLid" ? t("status.lidNotRemade", { reason: t("status.objectLocked") }) : t("status.texturedLidGroupNotRebuilt"),
      ]);
    }
  });
});
