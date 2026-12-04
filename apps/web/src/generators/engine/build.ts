import type { Manifold, ManifoldToplevel } from "manifold-3d";
import { addLabel } from "@/generators/mixins/labelSlot";
import { addMagnets, magnetNote } from "@/generators/mixins/magnetPockets";
import { box, unionAll } from "@/generators/engine/primitives";
import { hasErrors, validate, type Bed, type Issue } from "@/generators/engine/validate";
import { partById } from "@/generators/index";
import { mountById } from "@/generators/mounts";
import { SKADIS_BOARD, SKADIS_PITCH_Y, SKADIS_PITCH_Z, SKADIS_SLOT_HEIGHT, SKADIS_SLOT_WIDTH, SKADIS_STAGGER, skadisClipWidth, skadisFit } from "@/generators/mounts/skadis";
import type { MountPoint } from "@/generators/mounts/types";
import type { BuildContext, Message, ParamValues, PrintHint } from "@/generators/types";

/*
 * Building a part: check the values, build the holder, add the label and the magnets, put the wall's clips on its back
 * and join it all into one body. Then the body is turned the way it is shown (as it hangs on the wall, or as it lies
 * on the bed) and handed over in the scene's frame, which has y up: a part's (x, y, z) becomes (y, z, x), a turn and
 * not a mirror. Everything made on the way is freed at the end, whatever happens.
 */

export type WallPartView = "wand" | "druck";

export type WallPartRequest = {
  partId: string;
  values: ParamValues;
  quality: "entwurf" | "fein";
  view: WallPartView;
  bed?: Bed;
};

/** Triangles as flat lists: three numbers per corner, three corners per triangle. */
export type IndexedMesh = { vertices: number[]; indices: number[] };

export type WallPartResult =
  | {
      ok: true;
      /** The part, in the scene's frame: centred over the origin, standing on y = 0 (the board too, in the wall view). */
      mesh: IndexedMesh;
      /** A piece of the board behind the part in the wall view, with slots where the clips go; null otherwise. */
      board: IndexedMesh | null;
      /** The part's size in the scene's frame, clips included. */
      size: { x: number; y: number; z: number };
      triangles: number;
      /** mm³ */
      volume: number;
      issues: Issue[];
      printHint: PrintHint;
      /** Further notes for the print, such as where to pause for magnets. */
      notes: Message[];
    }
  | { ok: false; issues: Issue[] };

/** How far the slot's lower round end lies under the bottom of a clip resting in it. */
export function slotDrop(fit: number): number {
  const radius = SKADIS_SLOT_WIDTH / 2;
  const half = skadisClipWidth(fit) / 2;
  return radius - Math.sqrt(Math.max(0, radius * radius - half * half));
}

/**
 * A piece of the board around the part, with its slots: they line up with the clips, every column 20 mm apart, each
 * column's slots 40 mm apart, every other column shifted by 20 mm. It only shows how the part hangs.
 */
function boardBehind(ctx: BuildContext, points: readonly MountPoint[], area: { width: number; height: number }, p: ParamValues): Manifold | null {
  const anchor = points.find((point) => point.role === "clip");
  if (!anchor) return null;
  const { Manifold } = ctx.manifold;
  const drop = slotDrop(skadisFit(p));
  const staggered = p.stagger !== "keiner";
  const low = Math.min(0, ...points.map((point) => point.z)) - 25;
  const high = area.height + 25;
  const y0 = -25;
  const y1 = area.width + 25;
  const board = box(ctx, -SKADIS_BOARD, y0, low, -0.05, y1, high);
  const radius = SKADIS_SLOT_WIDTH / 2;
  const slots: Manifold[] = [];
  const firstColumn = Math.ceil((y0 + radius + 2 - anchor.y) / SKADIS_PITCH_Y);
  const lastColumn = Math.floor((y1 - radius - 2 - anchor.y) / SKADIS_PITCH_Y);
  for (let j = firstColumn; j <= lastColumn; j += 1) {
    const y = anchor.y + j * SKADIS_PITCH_Y;
    const shift = staggered && Math.abs(j) % 2 === 1 ? -SKADIS_STAGGER : 0;
    const base = anchor.z - drop + shift;
    const firstRow = Math.ceil((low + 2 - base) / SKADIS_PITCH_Z);
    const lastRow = Math.floor((high - 2 - SKADIS_SLOT_HEIGHT - base) / SKADIS_PITCH_Z);
    for (let k = firstRow; k <= lastRow; k += 1) {
      const bottom = base + k * SKADIS_PITCH_Z;
      const end = (z: number) => {
        const made = ctx.keep(Manifold.cylinder(SKADIS_BOARD + 2, radius, radius, 16));
        const turned = ctx.keep(made.rotate([0, 90, 0]));
        return ctx.keep(turned.translate([-SKADIS_BOARD - 1, y, z]));
      };
      slots.push(ctx.keep(Manifold.hull([end(bottom + radius), end(bottom + SKADIS_SLOT_HEIGHT - radius)])));
    }
  }
  return slots.length ? ctx.keep(board.subtract(unionAll(ctx, slots))) : board;
}

/** The flat lists of a body, moved and taken into the scene's frame. */
function sceneMesh(body: Manifold, offset: readonly [number, number, number]): IndexedMesh {
  const mesh = body.getMesh();
  const stride = mesh.numProp;
  const count = mesh.vertProperties.length / stride;
  const vertices = new Array<number>(count * 3);
  for (let i = 0; i < count; i += 1) {
    const x = mesh.vertProperties[i * stride] + offset[0];
    const y = mesh.vertProperties[i * stride + 1] + offset[1];
    const z = mesh.vertProperties[i * stride + 2] + offset[2];
    vertices[i * 3] = y;
    vertices[i * 3 + 1] = z;
    vertices[i * 3 + 2] = x;
  }
  return { vertices, indices: Array.from(mesh.triVerts) };
}

/** Checks the values and builds the part; never throws for bad values, it answers with the issues instead. */
export function buildWallPart(runtime: ManifoldToplevel, request: WallPartRequest): WallPartResult {
  const part = partById(request.partId);
  if (!part) return { ok: false, issues: [{ severity: "fehler", message: { key: "wallGen.rule.noBody" }, fields: [] }] };
  const mount = mountById("skadis");
  const values = request.values;
  const issues = validate(part, mount, values, { bed: request.bed });
  if (hasErrors(issues)) return { ok: false, issues };
  const made: { delete: () => void }[] = [];
  const ctx: BuildContext = {
    manifold: runtime,
    mount,
    fit: skadisFit(values),
    quality: request.quality,
    keep: (object) => {
      made.push(object);
      return object;
    },
  };
  try {
    let body = part.build(values, ctx);
    body = addLabel(ctx, part, body, values);
    body = addMagnets(ctx, part, body, values);
    const area = part.mountArea(values);
    const points = part.ownMount ? [] : mount.layout(area, values);
    const clips = points.map((point) => ctx.keep(mount.clip(point.role, values, ctx).translate([0, point.y, point.z])));
    body = unionAll(ctx, [body, ...clips]);
    const volume = body.volume();
    if (body.status() !== "NoError" || body.isEmpty() || !(volume > 1e-3)) {
      return { ok: false, issues: [...issues, { severity: "fehler", message: { key: "wallGen.rule.noBody" }, fields: [] }] };
    }
    const printHint = part.printHint(values);
    let board: Manifold | null = null;
    if (request.view === "wand") board = boardBehind(ctx, points, area, values);
    else if (printHint.orientation === "side") body = ctx.keep(body.rotate([90, 0, 0]));
    const bounds = body.boundingBox();
    const lowest = board ? Math.min(bounds.min[2], board.boundingBox().min[2]) : bounds.min[2];
    const offset: [number, number, number] = [-(bounds.min[0] + bounds.max[0]) / 2, -(bounds.min[1] + bounds.max[1]) / 2, -lowest];
    const note = magnetNote(part, values);
    return {
      ok: true,
      mesh: sceneMesh(body, offset),
      board: board ? sceneMesh(board, offset) : null,
      size: { x: bounds.max[1] - bounds.min[1], y: bounds.max[2] - bounds.min[2], z: bounds.max[0] - bounds.min[0] },
      triangles: body.numTri(),
      volume,
      issues,
      printHint,
      notes: [printHint.note, note].filter((entry): entry is Message => Boolean(entry)),
    };
  } finally {
    for (const object of made) {
      try {
        object.delete();
      } catch {
        // Already freed: nothing more to do.
      }
    }
  }
}
