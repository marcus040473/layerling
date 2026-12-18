/**
 * Corrugated sheets and steel sections (Discussion #2824): long parts of one cross-section for model buildings, bridges,
 * halls and cranes, from their measures in millimetres. One kind of shape holds both families, so a sheet and a beam
 * are set, saved and read by an AI the same way:
 * - sheets, for roofs and siding: sinusoidal corrugation, trapezoidal (R-panel), ribbed panel and standing seam;
 * - sections, for frames: H (wide flange), I (narrow flange), channel (U), angle (L), T, Z, a square or rectangular
 *   hollow section and a round one (a tube).
 *
 * The part lies along x as it prints, its length the box's width; the cross-section stands in the box's depth (z,
 * across) and height (y, up). Each section lies the way it prints without supports where it can: an I or H on a flange,
 * a channel open upwards, an angle on one leg, a T on its flange (upside down, as a ⊥), a Z on its lower flange. A sheet
 * lies flat with its corrugations running along its length. The box follows the settings (steelProfileNaturalSize); a
 * box drawn larger only stretches the part.
 *
 * This module only does the arithmetic; the body is built by steelProfileGeometry.ts.
 */

export type SteelProfileSheetType = "sine" | "trapezoid" | "rib" | "standingSeam";
export type SteelProfileSectionType = "h" | "i" | "channel" | "angle" | "tee" | "zed" | "rhs" | "chs";
export type SteelProfileType = SteelProfileSheetType | SteelProfileSectionType;

export const STEEL_PROFILE_SHEET_TYPES: readonly SteelProfileSheetType[] = ["sine", "trapezoid", "rib", "standingSeam"];
export const STEEL_PROFILE_SECTION_TYPES: readonly SteelProfileSectionType[] = ["h", "i", "channel", "angle", "tee", "zed", "rhs", "chs"];
export const STEEL_PROFILE_TYPES: readonly SteelProfileType[] = [...STEEL_PROFILE_SHEET_TYPES, ...STEEL_PROFILE_SECTION_TYPES];

/** The I-beam the library's beam tile starts with: 60 mm long, 4 mm high, 2.4 mm wide, printable at H0. */
export const STEEL_PROFILE_DEFAULTS = {
  steelType: "i" as SteelProfileType,
  steelLength: 60,
  steelWidth: 2.4,
  steelHeight: 4,
  steelThickness: 0.5,
  steelFlange: 0.6,
  steelPitch: 4,
};

export type SteelProfileSettings = typeof STEEL_PROFILE_DEFAULTS;
export type SteelProfileFields = Partial<SteelProfileSettings>;
export type SteelProfileNumberKey = Exclude<keyof SteelProfileSettings, "steelType">;

/** The setting names, in the order the panel shows them. */
export const STEEL_PROFILE_KEYS = Object.keys(STEEL_PROFILE_DEFAULTS) as (keyof SteelProfileSettings)[];

/** What each number may be. The pitch's least value keeps a wide sheet from turning into many thousand corrugations. */
export const STEEL_PROFILE_LIMITS: Record<SteelProfileNumberKey, { min: number; max: number }> = {
  steelLength: { min: 0.5, max: 2000 },
  steelWidth: { min: 0.2, max: 1000 },
  steelHeight: { min: 0.1, max: 1000 },
  steelThickness: { min: 0.05, max: 100 },
  steelFlange: { min: 0.05, max: 100 },
  steelPitch: { min: 0.5, max: 500 },
};

/**
 * Each type's own start: the cross-section's width, height, thicknesses and pitch, picked when the type is chosen. The
 * sections are sized for H0 (1:87) but thick enough to print with a 0.4 mm nozzle; the sheets are a 40 mm wide panel.
 */
export const STEEL_PROFILE_TYPE_DEFAULTS: Record<SteelProfileType, Omit<SteelProfileSettings, "steelType" | "steelLength">> = {
  sine: { steelWidth: 40, steelHeight: 1.2, steelThickness: 0.5, steelFlange: 0.6, steelPitch: 3 },
  trapezoid: { steelWidth: 40, steelHeight: 1.6, steelThickness: 0.5, steelFlange: 0.6, steelPitch: 8 },
  rib: { steelWidth: 40, steelHeight: 1.4, steelThickness: 0.5, steelFlange: 0.6, steelPitch: 10 },
  standingSeam: { steelWidth: 40, steelHeight: 1.6, steelThickness: 0.5, steelFlange: 0.6, steelPitch: 6 },
  h: { steelWidth: 4, steelHeight: 4, steelThickness: 0.5, steelFlange: 0.6, steelPitch: 4 },
  i: { steelWidth: 2.4, steelHeight: 4, steelThickness: 0.5, steelFlange: 0.6, steelPitch: 4 },
  channel: { steelWidth: 4, steelHeight: 2, steelThickness: 0.5, steelFlange: 0.6, steelPitch: 4 },
  angle: { steelWidth: 3, steelHeight: 3, steelThickness: 0.6, steelFlange: 0.6, steelPitch: 4 },
  tee: { steelWidth: 3, steelHeight: 3, steelThickness: 0.5, steelFlange: 0.6, steelPitch: 4 },
  zed: { steelWidth: 4, steelHeight: 4, steelThickness: 0.5, steelFlange: 0.6, steelPitch: 4 },
  rhs: { steelWidth: 3, steelHeight: 3, steelThickness: 0.6, steelFlange: 0.6, steelPitch: 4 },
  chs: { steelWidth: 3, steelHeight: 3, steelThickness: 0.6, steelFlange: 0.6, steelPitch: 4 },
};

/** The sheet the library's corrugated sheet tile starts with: a sinusoidal panel, 60 x 40 mm. */
export const STEEL_PROFILE_SHEET_DEFAULTS: SteelProfileSettings = { steelType: "sine", steelLength: 60, ...STEEL_PROFILE_TYPE_DEFAULTS.sine };

/** The library's tiles: the beams (the kind's own entry) and the corrugated sheets. */
export const STEEL_PROFILE_LIBRARY_ENTRIES = ["steelProfile", "steelProfile-sheet"] as const;

/** A part thinner than one line of a 0.4 mm nozzle does not print well: the panel warns. */
export const STEEL_PROFILE_THIN = 0.4;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const EPS = 1e-9;

export function isSteelProfileSheet(type: SteelProfileType): type is SteelProfileSheetType {
  return (STEEL_PROFILE_SHEET_TYPES as readonly string[]).includes(type);
}

/** Which of the panel's numbers a type uses: the flange only where a section has one, the pitch only for a sheet. */
export function steelProfileUsesKey(type: SteelProfileType, key: SteelProfileNumberKey): boolean {
  if (key === "steelPitch") return isSteelProfileSheet(type);
  if (key === "steelFlange") return ["h", "i", "channel", "tee", "zed"].includes(type);
  // A round tube is as high as it is wide: its diameter is the width.
  if (key === "steelHeight") return type !== "chs";
  return true;
}

/** One number brought within its limits; anything that is no number gives the default. */
export function normalizeSteelProfileNumber(key: SteelProfileNumberKey, value: unknown): number {
  const fallback = STEEL_PROFILE_DEFAULTS[key];
  if (!finite(value)) return fallback;
  const { min, max } = STEEL_PROFILE_LIMITS[key];
  return Math.min(max, Math.max(min, value));
}

export function normalizeSteelProfileType(value: unknown): SteelProfileType {
  return STEEL_PROFILE_TYPES.includes(value as SteelProfileType) ? (value as SteelProfileType) : STEEL_PROFILE_DEFAULTS.steelType;
}

/** Every setting of the part, each within its limits. A number not given is the type's own start. */
export function steelProfileSettings(fields: SteelProfileFields): SteelProfileSettings {
  const steelType = normalizeSteelProfileType(fields.steelType);
  const start = { ...STEEL_PROFILE_DEFAULTS, ...STEEL_PROFILE_TYPE_DEFAULTS[steelType], steelType };
  const out = { ...start };
  for (const key of STEEL_PROFILE_KEYS) {
    if (key === "steelType") continue;
    out[key] = finite(fields[key]) ? normalizeSteelProfileNumber(key, fields[key]) : start[key];
  }
  return out;
}

/**
 * The settings a library tile starts with: the beam tile as saved in the defaults, the sheet tile a sheet. A sheet
 * saved as the kind's default is kept for the sheet tile; a section saved there gives the sheet tile the sinusoidal
 * panel instead, and the other way round, so neither tile turns into the other.
 */
export function steelProfileEntrySettings(assetId: string, customization: SteelProfileFields = {}): SteelProfileSettings {
  const savedType = customization.steelType === undefined ? undefined : normalizeSteelProfileType(customization.steelType);
  const wantSheet = assetId === "steelProfile-sheet";
  if (savedType !== undefined && isSteelProfileSheet(savedType) === wantSheet) return steelProfileSettings(customization);
  return steelProfileSettings(wantSheet ? STEEL_PROFILE_SHEET_DEFAULTS : { steelLength: customization.steelLength });
}

/**
 * A change of type: the length stays, the cross-section takes the new type's own start, so choosing H after I gives a
 * wide-flange beam rather than the same outline under another name.
 */
export function steelProfileTypeChange(type: SteelProfileType): SteelProfileFields {
  return { steelType: type, ...STEEL_PROFILE_TYPE_DEFAULTS[type] };
}

export type SteelProfileWarning = "thin" | "thick";

/** A point of the cross-section: z across, y up. */
export type SteelProfilePoint = { z: number; y: number };

export type SteelProfileLayout = {
  settings: SteelProfileSettings;
  /** The outline, counter-clockwise seen from +x (z to the right, y up), its lowest point at y = 0 and centred across. */
  outline: SteelProfilePoint[];
  /** The hole of a hollow section, clockwise; empty for every other type. */
  hole: SteelProfilePoint[];
  /** The box: the length, the cross-section's width (z) and height (y). */
  length: number;
  width: number;
  height: number;
  /** The thicknesses as built: a thickness too large for the cross-section is held back so the part keeps its shape. */
  thickness: number;
  flange: number;
  warnings: SteelProfileWarning[];
};

const ROUND_SEGMENTS = 48;

/** The signed area of an outline, positive when it turns counter-clockwise (z towards y). */
function signedArea(points: SteelProfilePoint[]) {
  let twice = 0;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    twice += p.z * q.y - q.z * p.y;
  }
  return twice / 2;
}

function counterClockwise(points: SteelProfilePoint[]) {
  return signedArea(points) < 0 ? [...points].reverse() : points;
}

function rectangle(z0: number, z1: number, y0: number, y1: number): SteelProfilePoint[] {
  return [{ z: z0, y: y0 }, { z: z1, y: y0 }, { z: z1, y: y1 }, { z: z0, y: y1 }];
}

function circle(radius: number, clockwise: boolean): SteelProfilePoint[] {
  const points: SteelProfilePoint[] = [];
  for (let i = 0; i < ROUND_SEGMENTS; i += 1) {
    const angle = ((clockwise ? -i : i) / ROUND_SEGMENTS) * Math.PI * 2;
    points.push({ z: radius * Math.cos(angle), y: radius + radius * Math.sin(angle) });
  }
  return points;
}

/**
 * The centre line of a corrugation over one pitch, as (u, y) corners with u from 0 to 1 and y from 0 (the valley) to 1
 * (the crest). The crest lies in the middle of each pitch, so a sheet as wide as whole pitches ends in a valley on both
 * sides and the next sheet overlaps it.
 */
function corrugationCorners(type: Exclude<SteelProfileSheetType, "standingSeam">): { u: number; y: number }[] {
  if (type === "sine") {
    const steps = 16;
    return Array.from({ length: steps + 1 }, (_, i) => ({ u: i / steps, y: (1 - Math.cos((2 * Math.PI * i) / steps)) / 2 }));
  }
  if (type === "trapezoid") {
    // An R-panel: a wide flat pan and one trapezoidal rib, its crest a fifth of the pitch.
    return [{ u: 0, y: 0 }, { u: 0.28, y: 0 }, { u: 0.4, y: 1 }, { u: 0.6, y: 1 }, { u: 0.72, y: 0 }, { u: 1, y: 0 }];
  }
  // A ribbed panel: a narrow, steep main rib and two low stiffening ribs in the pan on either side of it.
  const minor = 0.2;
  return [
    { u: 0, y: 0 }, { u: 0.14, y: 0 }, { u: 0.17, y: minor }, { u: 0.2, y: minor }, { u: 0.23, y: 0 },
    { u: 0.38, y: 0 }, { u: 0.44, y: 1 }, { u: 0.56, y: 1 }, { u: 0.62, y: 0 },
    { u: 0.77, y: 0 }, { u: 0.8, y: minor }, { u: 0.83, y: minor }, { u: 0.86, y: 0 }, { u: 1, y: 0 },
  ];
}

/** The most corners a sheet's centre line gets; a wider sheet of fine corrugations takes fewer per pitch. */
const MAX_SHEET_CORNERS = 4000;

/** The centre line across the sheet, from its left edge (z = -width / 2) to its right, the valley at y = 0. */
function corrugationLine(type: Exclude<SteelProfileSheetType, "standingSeam">, width: number, pitch: number, amplitude: number): SteelProfilePoint[] {
  let corners = corrugationCorners(type);
  const pitches = Math.ceil(width / pitch - EPS);
  if (type === "sine" && pitches * 16 > MAX_SHEET_CORNERS) {
    const steps = Math.max(4, Math.floor(MAX_SHEET_CORNERS / pitches));
    corners = Array.from({ length: steps + 1 }, (_, i) => ({ u: i / steps, y: (1 - Math.cos((2 * Math.PI * i) / steps)) / 2 }));
  }
  const left = -width / 2;
  const at = (z: number) => {
    const u = (((z - left) / pitch) % 1 + 1) % 1;
    for (let i = 1; i < corners.length; i += 1) {
      if (u <= corners[i].u + EPS) {
        const a = corners[i - 1];
        const b = corners[i];
        const t = b.u - a.u > EPS ? (u - a.u) / (b.u - a.u) : 0;
        return a.y + (b.y - a.y) * t;
      }
    }
    return corners[corners.length - 1].y;
  };
  const gap = pitch / 40;
  const line: SteelProfilePoint[] = [{ z: left, y: at(left) * amplitude }];
  for (let k = 0; k < pitches; k += 1) {
    for (const corner of corners) {
      const z = left + (k + corner.u) * pitch;
      // A corner a hair from the previous one or from the right edge is left out: a sliver of a segment would fold the
      // thickened sheet over itself there.
      if (z <= line[line.length - 1].z + gap || z >= width / 2 - gap) continue;
      line.push({ z, y: corner.y * amplitude });
    }
  }
  line.push({ z: width / 2, y: at(width / 2) * amplitude });
  return line;
}

/**
 * The centre line thickened by `thickness`, half to each side, measured square to the line (mitred at each corner, the
 * mitre held at twice the half-thickness so a sharp corner does not spike). The ends are cut square to the line.
 */
function thickenLine(line: SteelProfilePoint[], thickness: number): SteelProfilePoint[] {
  const half = thickness / 2;
  const normals = line.slice(1).map((point, i) => {
    const dz = point.z - line[i].z;
    const dy = point.y - line[i].y;
    const length = Math.hypot(dz, dy) || 1;
    return { z: -dy / length, y: dz / length };
  });
  const offsets = line.map((_, i) => {
    // The ends are cut upright, so the sheet is exactly as wide as asked: the offset runs straight up and down, as far as
    // the end's segment needs to keep its thickness (exactly half the thickness where the end lies flat in a valley).
    if (i === 0 || i === line.length - 1) {
      const n = normals[i === 0 ? 0 : normals.length - 1];
      return { z: 0, y: half / Math.max(0.5, Math.abs(n.y)) };
    }
    const a = normals[Math.max(0, i - 1)];
    const b = normals[Math.min(normals.length - 1, i)];
    let z = a.z + b.z;
    let y = a.y + b.y;
    const length = Math.hypot(z, y) || 1;
    z /= length;
    y /= length;
    const cos = Math.max(0.5, z * b.z + y * b.y);
    return { z: (z * half) / cos, y: (y * half) / cos };
  });
  const top = line.map((point, i) => ({ z: point.z + offsets[i].z, y: point.y + offsets[i].y }));
  const bottom = line.map((point, i) => ({ z: point.z - offsets[i].z, y: point.y - offsets[i].y }));
  return [...bottom, ...top.reverse()];
}

/** A standing-seam panel: flat pans and, in the middle of each pitch, an upright seam twice the sheet thick. */
function standingSeamOutline(width: number, pitch: number, thickness: number, height: number): SteelProfilePoint[] {
  const seam = Math.min(pitch * 0.5, Math.max(2 * thickness, STEEL_PROFILE_THIN));
  const left = -width / 2;
  const right = width / 2;
  const top: SteelProfilePoint[] = [];
  const pitches = Math.ceil(width / pitch - EPS);
  for (let k = 0; k < pitches; k += 1) {
    const middle = left + (k + 0.5) * pitch;
    const z0 = Math.max(left, middle - seam / 2);
    const z1 = Math.min(right, middle + seam / 2);
    if (z1 - z0 <= EPS) continue;
    top.push({ z: z0, y: thickness }, { z: z0, y: height }, { z: z1, y: height }, { z: z1, y: thickness });
  }
  const outline: SteelProfilePoint[] = [{ z: left, y: 0 }, { z: right, y: 0 }, { z: right, y: thickness }];
  for (const point of top.reverse()) outline.push(point);
  outline.push({ z: left, y: thickness });
  // A seam on the very edge of a narrow sheet would put two corners on one spot: they are dropped.
  return outline.filter((point, i) => {
    const prev = outline[(i + outline.length - 1) % outline.length];
    return Math.abs(point.z - prev.z) > EPS || Math.abs(point.y - prev.y) > EPS;
  });
}

/**
 * Everything the part is made of. The cross-section is centred across (z) with its lowest point at y = 0; the part runs
 * along x from -length / 2 to length / 2.
 */
export function steelProfileLayout(fields: SteelProfileFields): SteelProfileLayout {
  const s = steelProfileSettings(fields);
  const warnings: SteelProfileWarning[] = [];
  const type = s.steelType;
  const width = s.steelWidth;
  const height = type === "chs" ? width : s.steelHeight;
  let thickness = s.steelThickness;
  let flange = s.steelFlange;
  let outline: SteelProfilePoint[];
  let hole: SteelProfilePoint[] = [];
  const hold = (value: number, most: number) => {
    if (value > most + EPS) {
      warnings.push("thick");
      return most;
    }
    return value;
  };
  const w = width / 2;
  if (isSteelProfileSheet(type)) {
    // The sheet must stay a sheet: at most half its height thick, so its corrugations still stand out.
    thickness = hold(thickness, Math.max(STEEL_PROFILE_LIMITS.steelThickness.min, height / 2));
    if (type === "standingSeam") {
      outline = standingSeamOutline(width, s.steelPitch, thickness, height);
    } else {
      const line = corrugationLine(type, width, s.steelPitch, height - thickness);
      outline = thickenLine(line, thickness);
      // The mitred corners of the crests and valleys reach a hair past half the thickness: the outline is brought back
      // to the height asked for (a change of well under a percent), its valleys' underside at y = 0.
      const low = Math.min(...outline.map((point) => point.y));
      const high = Math.max(...outline.map((point) => point.y));
      outline = outline.map((point) => ({ z: point.z, y: ((point.y - low) / (high - low)) * height }));
    }
  } else if (type === "h" || type === "i") {
    flange = hold(flange, height * 0.4);
    thickness = hold(thickness, width * 0.8);
    const t = thickness / 2;
    outline = [
      { z: -w, y: 0 }, { z: w, y: 0 }, { z: w, y: flange }, { z: t, y: flange }, { z: t, y: height - flange }, { z: w, y: height - flange },
      { z: w, y: height }, { z: -w, y: height }, { z: -w, y: height - flange }, { z: -t, y: height - flange }, { z: -t, y: flange }, { z: -w, y: flange },
    ];
  } else if (type === "channel") {
    // A U open upwards: the web along the bed, the flanges standing up from its edges.
    flange = hold(flange, width * 0.4);
    thickness = hold(thickness, height * 0.8);
    outline = [
      { z: -w, y: 0 }, { z: w, y: 0 }, { z: w, y: height }, { z: w - flange, y: height }, { z: w - flange, y: thickness },
      { z: -w + flange, y: thickness }, { z: -w + flange, y: height }, { z: -w, y: height },
    ];
  } else if (type === "angle") {
    thickness = hold(thickness, Math.min(width, height) * 0.8);
    outline = [{ z: -w, y: 0 }, { z: w, y: 0 }, { z: w, y: thickness }, { z: -w + thickness, y: thickness }, { z: -w + thickness, y: height }, { z: -w, y: height }];
  } else if (type === "tee") {
    // Upside down, as a ⊥: the flange on the bed, the stem standing up from its middle.
    flange = hold(flange, height * 0.8);
    thickness = hold(thickness, width * 0.8);
    const t = thickness / 2;
    outline = [{ z: -w, y: 0 }, { z: w, y: 0 }, { z: w, y: flange }, { z: t, y: flange }, { z: t, y: height }, { z: -t, y: height }, { z: -t, y: flange }, { z: -w, y: flange }];
  } else if (type === "zed") {
    // The lower flange reaches to the left, the upper one to the right, the web between them in the middle.
    flange = hold(flange, height * 0.4);
    thickness = hold(thickness, width * 0.8);
    const t = thickness / 2;
    outline = [
      { z: -w, y: 0 }, { z: t, y: 0 }, { z: t, y: height - flange }, { z: w, y: height - flange }, { z: w, y: height },
      { z: -t, y: height }, { z: -t, y: flange }, { z: -w, y: flange },
    ];
  } else if (type === "rhs") {
    thickness = hold(thickness, Math.min(width, height) * 0.4);
    outline = rectangle(-w, w, 0, height);
    hole = rectangle(-w + thickness, w - thickness, thickness, height - thickness).reverse();
  } else {
    thickness = hold(thickness, width * 0.4);
    outline = circle(w, false);
    hole = circle(w - thickness, true).map((point) => ({ z: point.z, y: point.y + thickness }));
  }
  const used = [thickness, ...(steelProfileUsesKey(type, "steelFlange") ? [flange] : [])];
  if (used.some((value) => value < STEEL_PROFILE_THIN - EPS)) warnings.push("thin");
  outline = counterClockwise(outline);
  // The lowest point at y = 0 and the box's height what the outline reaches (a thickened sheet may poke past by a hair).
  const lowest = Math.min(...outline.map((point) => point.y));
  const highest = Math.max(...outline.map((point) => point.y));
  if (Math.abs(lowest) > EPS) {
    outline = outline.map((point) => ({ z: point.z, y: point.y - lowest }));
    hole = hole.map((point) => ({ z: point.z, y: point.y - lowest }));
  }
  return {
    settings: s,
    outline,
    hole,
    length: s.steelLength,
    width,
    height: highest - lowest,
    thickness,
    flange,
    warnings: [...new Set(warnings)],
  };
}

/** The box's width (the length), depth (the cross-section's width) and height for these settings. */
export function steelProfileNaturalSize(fields: SteelProfileFields) {
  const layout = steelProfileLayout(fields);
  return { width: layout.length, depth: layout.width, height: layout.height };
}

/** The cross-section's area in mm², for the panel's weight-like summary and the tests. */
export function steelProfileArea(layout: SteelProfileLayout): number {
  return Math.abs(signedArea(layout.outline)) - Math.abs(layout.hole.length ? signedArea(layout.hole) : 0);
}
