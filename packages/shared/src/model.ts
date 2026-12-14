// Pure-TypeScript parametric scene builder (no three.js dependency) shared by web and mobile renderers.
//
// World frame (Y-up, metres): footprint centred on the origin, X along the front facade, front facade at z = +depth/2.
// Facade-local coordinates: x from the facade's left edge as seen from outside, y = height above ground.

import type { BalconyStyle, DesignElement, ElevationDesign, Facade, Opening, ParapetStyle, Pillar, Porch, Roof, Staircase, StructureGeometry, Zone } from "./types";
import {
  classifyEdgeFacade,
  extrudePolygonPrism,
  isAxisAlignedRectangle,
  normalizePolygon,
  orientedBoxTriangles,
  type Vec2,
} from "./polygon";

export type Vec3 = [number, number, number];

export interface BoxPart {
  kind: "box";
  center: Vec3;
  size: Vec3; // world-aligned extents
  material: string; // material code
  color?: string; // per-part hex override (e.g. edited element tint)
  rotationY?: number; // Y-axis rotation in radians
  zone?: Zone; // colour override key
  role: string; // wall, glass, frame, slab, element:<type>, ...
  facade?: Facade;
  elementId?: string;
  floorIndex?: number;
  category?: "structural" | "opening" | "decoration";
}

export interface MeshPart {
  kind: "mesh";
  positions: number[]; // flat xyz triangles (non-indexed)
  material: string;
  color?: string;
  zone?: Zone;
  role: string;
  elementId?: string;
  floorIndex?: number;
  category?: "structural" | "opening" | "decoration";
}

export type Part = BoxPart | MeshPart;

export interface LightSpec {
  type: "spot" | "strip";
  position: Vec3;
  target: Vec3;
  colorK: number;
  intensity: number;
}

export interface SiteBounds {
  siteWidth: number;
  siteDepth: number;
  leftSetback: number;
  rightSetback: number;
  frontSetback: number;
  rearSetback: number;
}

export function resolveSiteBounds(g: StructureGeometry): SiteBounds | null {
  const rawW =
    (typeof g.site_width === "number" && g.site_width > 0 ? g.site_width : null) ??
    (typeof g.blueprint_specs?.site_width_m === "number" && g.blueprint_specs.site_width_m > 0
      ? g.blueprint_specs.site_width_m
      : null);
  const rawD =
    (typeof g.site_depth === "number" && g.site_depth > 0 ? g.site_depth : null) ??
    (typeof g.blueprint_specs?.site_depth_m === "number" && g.blueprint_specs.site_depth_m > 0
      ? g.blueprint_specs.site_depth_m
      : null);
  if (rawW === null && rawD === null) return null;
  const siteWidth = Math.max(g.width, rawW ?? g.width);
  const siteDepth = Math.max(g.depth, rawD ?? g.depth);
  const side = Math.max(0, Math.round(((siteWidth - g.width) / 2) * 1000) / 1000);
  const fb = Math.max(0, Math.round(((siteDepth - g.depth) / 2) * 1000) / 1000);
  return {
    siteWidth,
    siteDepth,
    leftSetback: side,
    rightSetback: side,
    frontSetback: fb,
    rearSetback: fb,
  };
}

export interface SceneModel {
  parts: Part[];
  lights: LightSpec[];
  bounds: { min: Vec3; max: Vec3 };
  dimensions: { width: number; depth: number; wallHeight: number; totalHeight: number };
  site?: SiteBounds | null;
}

export const WALL_THICKNESS = 0.23;
const SLAB = 0.15;

/** Neutral design used to preview a structure before any elevation exists. */
export const NEUTRAL_ZONES: Record<Zone, string> = {
  walls_primary: "paint_warm_white", walls_secondary: "paint_cool_grey", accent: "paint_charcoal", plinth: "concrete_exposed",
  parapet: "paint_warm_white", window_frames: "metal_black_ms", glass: "glass_clear", railing: "metal_black_ms",
  roof: "roof_slate_grey", door: "wood_teak", trim: "paint_cool_grey",
};

export function neutralDesign(): ElevationDesign {
  return {
    schema_version: 1, style: "neutral", variant_seed: 0, palette: {}, zones: { ...NEUTRAL_ZONES }, elements: [],
    balcony_style: "metal", lighting: { facade_uplights: false, cove_lighting: false, color_temperature_k: 3000, intensity: 1 },
    budget: "standard", rationale: "",
  };
}

export function facadeLength(g: StructureGeometry, f: Facade): number {
  return f === "front" || f === "rear" ? g.width : g.depth;
}

export function floorBase(g: StructureGeometry, index: number): number {
  let y = g.plinth_height;
  for (let i = 0; i < index; i++) y += g.floors[i].height;
  return y;
}

export function wallHeight(g: StructureGeometry): number {
  return floorBase(g, g.floors.length);
}

interface Frame {
  origin: Vec3; // world point of facade-local (x=0, y=0) on the outer wall surface
  u: Vec3; // unit vector along facade x
  n: Vec3; // outward normal
}

export function facadeFrame(g: StructureGeometry, f: Facade): Frame {
  const W = g.width / 2;
  const D = g.depth / 2;
  switch (f) {
    case "front":
      return { origin: [-W, 0, D], u: [1, 0, 0], n: [0, 0, 1] };
    case "rear":
      return { origin: [W, 0, -D], u: [-1, 0, 0], n: [0, 0, -1] };
    case "left":
      return { origin: [-W, 0, -D], u: [0, 0, 1], n: [-1, 0, 0] };
    case "right":
      return { origin: [W, 0, D], u: [0, 0, -1], n: [1, 0, 0] };
  }
}

/** Box in facade-local coordinates: x..x+w along the facade, y..y+h vertical, from offset to offset+d along the normal. */
function facadeBox(fr: Frame, x: number, w: number, y: number, h: number, offset: number, d: number): { center: Vec3; size: Vec3 } {
  const cu = x + w / 2;
  const cn = offset + d / 2;
  const center: Vec3 = [
    fr.origin[0] + fr.u[0] * cu + fr.n[0] * cn,
    y + h / 2,
    fr.origin[2] + fr.u[2] * cu + fr.n[2] * cn,
  ];
  const alongX = Math.abs(fr.u[0]) > 0.5;
  const size: Vec3 = alongX ? [w, h, d] : [d, h, w];
  return { center, size };
}

interface Rect { x: number; w: number; y: number; h: number }

/** Subtract opening rectangles from a wall rectangle, producing non-overlapping wall pieces. */
export function subtractRects(wall: Rect, holes: Rect[]): Rect[] {
  const hs = holes
    .map((h) => ({ x: Math.max(wall.x, h.x), w: 0, y: Math.max(wall.y, h.y), h: 0, x2: Math.min(wall.x + wall.w, h.x + h.w), y2: Math.min(wall.y + wall.h, h.y + h.h) }))
    .filter((h) => h.x2 > h.x + 1e-6 && h.y2 > h.y + 1e-6);
  // Vertical slab decomposition along x using all hole edges.
  const xs = Array.from(new Set([wall.x, wall.x + wall.w, ...hs.flatMap((h) => [h.x, h.x2])])).sort((a, b) => a - b);
  const out: Rect[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const a = xs[i];
    const b = xs[i + 1];
    if (b - a < 1e-6) continue;
    const mid = (a + b) / 2;
    const cover = hs.filter((h) => h.x < mid && h.x2 > mid).sort((p, q) => p.y - q.y);
    let y = wall.y;
    for (const h of cover) {
      if (h.y > y + 1e-6) out.push({ x: a, w: b - a, y, h: h.y - y });
      y = Math.max(y, h.y2);
    }
    if (wall.y + wall.h > y + 1e-6) out.push({ x: a, w: b - a, y, h: wall.y + wall.h - y });
  }
  // Merge horizontally adjacent pieces with identical vertical extent to reduce part count.
  out.sort((p, q) => p.y - q.y || p.h - q.h || p.x - q.x);
  const merged: Rect[] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.y - r.y) < 1e-6 && Math.abs(last.h - r.h) < 1e-6 && Math.abs(last.x + last.w - r.x) < 1e-6) last.w += r.w;
    else merged.push({ ...r });
  }
  return merged;
}

function tri(out: number[], a: Vec3, b: Vec3, c: Vec3) {
  out.push(...a, ...b, ...c);
}
function quad(out: number[], a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
  tri(out, a, b, c);
  tri(out, a, c, d);
}

function resolveEffectiveRoof(g: StructureGeometry, design: ElevationDesign): Roof {
  const ro = design.roof_override;
  const pc = design.parapet_config;
  const profile = ro?.profile ?? g.roof.type;
  return {
    type: profile,
    pitch_deg: profile === "flat" ? 0 : (ro?.pitch_deg ?? (g.roof.pitch_deg > 0 ? g.roof.pitch_deg : 22)),
    overhang: ro?.overhang_m ?? g.roof.overhang,
    parapet_height: pc?.height_m ?? g.roof.parapet_height,
  };
}

function parapetSegmentParts(
  parts: Part[],
  fr: Frame,
  len: number,
  yBase: number,
  ph: number,
  style: ParapetStyle,
  parapetMat: string,
  copingMat: string,
  glassMat: string,
  copingCap: boolean,
  facade: Facade,
  category: "structural" | "decoration",
  elementId?: string,
) {
  const t = 0.15;
  const pushBox = (x: number, w: number, y: number, h: number, off: number, d: number, material: string, zone: Zone, role: string) =>
    pushOrientedBox(parts, fr, x, w, y, h, off, d, { material, zone, role, facade, category, ...(elementId ? { elementId } : {}) });

  if (style === "glass_railing") {
    const curbH = Math.min(0.18, ph * 0.25);
    pushBox(0, len, yBase, curbH, -t, t, parapetMat, "parapet", "parapet");
    if (ph > curbH + 0.05) {
      pushBox(0.04, Math.max(0.1, len - 0.08), yBase + curbH, ph - curbH - 0.05, -0.04, 0.03, glassMat, "glass", "parapet");
      pushBox(0, len, yBase + ph - 0.05, 0.05, -0.07, 0.07, copingMat, "trim", "parapet");
    }
    return;
  }

  if (style === "louvered") {
    const curbH = Math.min(0.2, ph * 0.28);
    pushBox(0, len, yBase, curbH, -t, t, parapetMat, "parapet", "parapet");
    const postCount = Math.max(2, Math.round(len / 1.4) + 1);
    for (let i = 0; i < postCount; i++) {
      const px = (i * Math.max(0.05, len - 0.08)) / Math.max(1, postCount - 1);
      pushBox(px, 0.08, yBase + curbH, Math.max(0.1, ph - curbH), -t + 0.02, t - 0.04, copingMat, "trim", "parapet");
    }
    const blades = Math.max(2, Math.round((ph - curbH) / 0.16));
    for (let b = 0; b < blades; b++) {
      const by = yBase + curbH + ((b + 0.5) * Math.max(0.1, ph - curbH - 0.06)) / blades;
      pushBox(0, len, by, 0.04, -t + 0.03, t - 0.06, copingMat, "parapet", "parapet");
    }
    if (copingCap) pushBox(0, len, yBase + ph - 0.05, 0.05, -t - 0.02, t + 0.04, copingMat, "trim", "parapet");
    return;
  }

  if (style === "perforated") {
    const curbH = Math.min(0.18, ph * 0.25);
    pushBox(0, len, yBase, curbH, -t, t, parapetMat, "parapet", "parapet");
    const bodyH = Math.max(0.1, ph - curbH - (copingCap ? 0.06 : 0));
    const cols = Math.max(3, Math.round(len / 0.32));
    const postW = 0.05;
    for (let c = 0; c <= cols; c++) {
      const px = (c * Math.max(0.05, len - postW)) / cols;
      pushBox(px, postW, yBase + curbH, bodyH, -t + 0.02, t - 0.04, parapetMat, "parapet", "parapet");
    }
    pushBox(0, len, yBase + curbH + bodyH * 0.48, 0.045, -t + 0.02, t - 0.04, parapetMat, "parapet", "parapet");
    if (copingCap) pushBox(0, len, yBase + ph - 0.06, 0.06, -t - 0.02, t + 0.04, copingMat, "trim", "parapet");
    return;
  }

  if (style === "stepped" && facade === "front" && len > 2.0) {
    const midW = len * 0.48;
    const sideW = (len - midW) / 2;
    const stepH = Math.min(1.5, ph + 0.35);
    pushBox(0, sideW, yBase, ph, -t, t, parapetMat, "parapet", "parapet");
    pushBox(sideW, midW, yBase, stepH, -t - 0.03, t + 0.03, parapetMat, "parapet", "parapet");
    pushBox(sideW + midW, sideW, yBase, ph, -t, t, parapetMat, "parapet", "parapet");
    if (copingCap) {
      pushBox(0, sideW, yBase + ph, 0.06, -t - 0.02, t + 0.04, copingMat, "trim", "parapet");
      pushBox(sideW, midW, yBase + stepH, 0.07, -t - 0.05, t + 0.07, copingMat, "trim", "parapet");
      pushBox(sideW + midW, sideW, yBase + ph, 0.06, -t - 0.02, t + 0.04, copingMat, "trim", "parapet");
    }
    return;
  }

  // solid default
  pushBox(0, len, yBase, ph, -t, t, parapetMat, "parapet", "parapet");
  if (copingCap) {
    pushBox(0, len, yBase + ph, 0.06, -t - 0.02, t + 0.04, copingMat, "trim", "parapet");
  }
}

function roofParts(g: StructureGeometry, top: number, parts: Part[], design?: ElevationDesign): number {
  const r = design ? resolveEffectiveRoof(g, design) : g.roof;
  const ro = design?.roof_override;
  const pc = design?.parapet_config;
  const hasRoofDeco = Boolean(ro || pc);
  const roofCat: "structural" | "decoration" = ro ? "decoration" : "structural";
  const parapetCat: "structural" | "decoration" = pc ? "decoration" : "structural";
  const roofMat = ro?.roof_material ?? "roof_slate_grey";
  const fasciaMat = ro?.fascia_material ?? "paint_cool_grey";
  const parapetMat = design?.zones.parapet ?? "paint_warm_white";
  const copingMat = pc?.coping_material ?? design?.zones.trim ?? "paint_cool_grey";
  const glassMat = design?.zones.glass ?? "glass_clear";
  const W = g.width / 2;
  const D = g.depth / 2;
  const o = r.overhang;

  // Always keep structural ceiling/roof slab sealed inside Structure
  if (r.type === "flat") {
    parts.push({ kind: "box", center: [0, top + SLAB / 2, 0], size: [g.width, SLAB, g.depth], material: "concrete_exposed", zone: "roof", role: "roof_slab", category: "structural" });
    if (ro?.soffit_material) {
      parts.push({ kind: "box", center: [0, top - 0.015, 0], size: [g.width - 0.04, 0.02, g.depth - 0.04], material: ro.soffit_material, zone: "trim", role: "roof_fascia", category: "decoration", elementId: "zone:roof" });
    }
    if (ro?.ridge_trim !== false && ro?.fascia_material) {
      const ft = 0.04;
      const fy = top + SLAB / 2;
      parts.push({ kind: "box", center: [0, fy, D + ft / 2], size: [g.width + 2 * ft, SLAB, ft], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "front", category: "decoration", elementId: "zone:roof" });
      parts.push({ kind: "box", center: [0, fy, -D - ft / 2], size: [g.width + 2 * ft, SLAB, ft], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "rear", category: "decoration", elementId: "zone:roof" });
      parts.push({ kind: "box", center: [-W - ft / 2, fy, 0], size: [ft, SLAB, g.depth], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "left", category: "decoration", elementId: "zone:roof" });
      parts.push({ kind: "box", center: [W + ft / 2, fy, 0], size: [ft, SLAB, g.depth], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "right", category: "decoration", elementId: "zone:roof" });
    }
    const ph = r.parapet_height;
    if (ph > 0) {
      const pStyle: ParapetStyle = pc?.style ?? "solid";
      const copingCap = Boolean(pc?.coping_cap);
      const yBase = top + SLAB;
      if (hasRoofDeco || pc) {
        const facades: Facade[] = ["front", "rear", "left", "right"];
        for (const fac of facades) {
          const fr = facadeFrame(g, fac);
          const len = facadeLength(g, fac);
          parapetSegmentParts(parts, fr, len, yBase, ph, pStyle, parapetMat, copingMat, glassMat, copingCap, fac, parapetCat, pc ? "zone:parapet" : undefined);
        }
      } else {
        const t = 0.15;
        const y = top + SLAB + ph / 2;
        const mat = "paint_warm_white";
        parts.push({ kind: "box", center: [0, y, D - t / 2], size: [g.width, ph, t], material: mat, zone: "parapet", role: "parapet", facade: "front", category: "structural" });
        parts.push({ kind: "box", center: [0, y, -D + t / 2], size: [g.width, ph, t], material: mat, zone: "parapet", role: "parapet", facade: "rear", category: "structural" });
        parts.push({ kind: "box", center: [-W + t / 2, y, 0], size: [t, ph, g.depth - 2 * t], material: mat, zone: "parapet", role: "parapet", facade: "left", category: "structural" });
        parts.push({ kind: "box", center: [W - t / 2, y, 0], size: [t, ph, g.depth - 2 * t], material: mat, zone: "parapet", role: "parapet", facade: "right", category: "structural" });
      }
    }
    return top + SLAB + ph;
  }
  const pitch = (r.pitch_deg * Math.PI) / 180;
  const pos: number[] = [];
  const x0 = -W - o, x1 = W + o, z0 = -D - o, z1 = D + o;
  const y0 = top;
  // Flat structural ceiling soffit slab beneath sloped roof trusses (always structural)
  parts.push({ kind: "box", center: [0, y0 - 0.01, 0], size: [g.width - 0.02, 0.08, g.depth - 0.02], material: "concrete_exposed", zone: "roof", role: "roof_slab", category: "structural" });
  if (ro?.soffit_material && o > 0.05) {
    parts.push({ kind: "box", center: [0, y0 - 0.04, 0], size: [g.width + 2 * o, 0.03, g.depth + 2 * o], material: ro.soffit_material, zone: "trim", role: "roof_fascia", category: "decoration", elementId: "zone:roof" });
  }
  const roofElId = ro ? "zone:roof" : undefined;
  if (r.type === "gable") {
    const rise = (D + o) * Math.tan(pitch);
    const yr = y0 + rise;
    quad(pos, [x0, y0, z1], [x1, y0, z1], [x1, yr, 0], [x0, yr, 0]);
    quad(pos, [x1, y0, z0], [x0, y0, z0], [x0, yr, 0], [x1, yr, 0]);
    parts.push({ kind: "mesh", positions: pos, material: roofMat, zone: "roof", role: "roof", category: roofCat, ...(roofElId ? { elementId: roofElId } : {}) });
    const gw: number[] = [];
    tri(gw, [-W, y0, D], [-W, y0 + D * Math.tan(pitch), 0], [-W, y0, -D]);
    tri(gw, [W, y0, -D], [W, y0 + D * Math.tan(pitch), 0], [W, y0, D]);
    parts.push({ kind: "mesh", positions: gw, material: "paint_warm_white", zone: "walls_primary", role: "gable_wall", category: roofCat, ...(roofElId ? { elementId: roofElId } : {}) });
    if (ro?.ridge_trim !== false && ro) {
      parts.push({ kind: "box", center: [0, yr + 0.03, 0], size: [g.width + 2 * o + 0.08, 0.08, 0.16], material: fasciaMat, zone: "trim", role: "roof_fascia", category: "decoration", elementId: "zone:roof" });
      parts.push({ kind: "box", center: [0, y0, z1], size: [g.width + 2 * o + 0.06, 0.1, 0.05], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "front", category: "decoration", elementId: "zone:roof" });
      parts.push({ kind: "box", center: [0, y0, z0], size: [g.width + 2 * o + 0.06, 0.1, 0.05], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "rear", category: "decoration", elementId: "zone:roof" });
    }
    return yr;
  }
  if (r.type === "hip") {
    const rise = Math.min(W + o, D + o) * Math.tan(pitch);
    const yr = y0 + rise;
    const inset = Math.min(W + o, D + o);
    const rx0 = Math.min(0, x0 + inset), rx1 = Math.max(0, x1 - inset);
    const rz0 = Math.min(0, z0 + inset), rz1 = Math.max(0, z1 - inset);
    quad(pos, [x0, y0, z1], [x1, y0, z1], [rx1, yr, rz1], [rx0, yr, rz1]);
    quad(pos, [x1, y0, z0], [x0, y0, z0], [rx0, yr, rz0], [rx1, yr, rz0]);
    quad(pos, [x1, y0, z1], [x1, y0, z0], [rx1, yr, rz0], [rx1, yr, rz1]);
    quad(pos, [x0, y0, z0], [x0, y0, z1], [rx0, yr, rz1], [rx0, yr, rz0]);
    parts.push({ kind: "mesh", positions: pos, material: roofMat, zone: "roof", role: "roof", category: roofCat, ...(roofElId ? { elementId: roofElId } : {}) });
    if (ro?.ridge_trim !== false && ro) {
      parts.push({ kind: "box", center: [0, y0, z1], size: [g.width + 2 * o + 0.04, 0.1, 0.05], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "front", category: "decoration", elementId: "zone:roof" });
      parts.push({ kind: "box", center: [0, y0, z0], size: [g.width + 2 * o + 0.04, 0.1, 0.05], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "rear", category: "decoration", elementId: "zone:roof" });
      parts.push({ kind: "box", center: [x0, y0, 0], size: [0.05, 0.1, g.depth + 2 * o + 0.04], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "left", category: "decoration", elementId: "zone:roof" });
      parts.push({ kind: "box", center: [x1, y0, 0], size: [0.05, 0.1, g.depth + 2 * o + 0.04], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "right", category: "decoration", elementId: "zone:roof" });
    }
    return yr;
  }
  // shed: slopes down towards the front
  const rise = (g.depth + 2 * o) * Math.tan(pitch);
  quad(pos, [x0, y0, z1], [x1, y0, z1], [x1, y0 + rise, z0], [x0, y0 + rise, z0]);
  parts.push({ kind: "mesh", positions: pos, material: roofMat, zone: "roof", role: "roof", category: roofCat, ...(roofElId ? { elementId: roofElId } : {}) });
  const sw: number[] = [];
  tri(sw, [-W, y0, D], [-W, y0 + rise * (g.depth / (g.depth + 2 * o)), -D], [-W, y0, -D]);
  tri(sw, [W, y0, -D], [W, y0 + rise * (g.depth / (g.depth + 2 * o)), -D], [W, y0, D]);
  quad(sw, [W, y0, -D], [-W, y0, -D], [-W, y0 + rise * (g.depth / (g.depth + 2 * o)), -D], [W, y0 + rise * (g.depth / (g.depth + 2 * o)), -D]);
  parts.push({ kind: "mesh", positions: sw, material: "paint_warm_white", zone: "walls_primary", role: "shed_wall", category: roofCat, ...(roofElId ? { elementId: roofElId } : {}) });
  if (ro?.ridge_trim !== false && ro) {
    parts.push({ kind: "box", center: [0, y0, z1], size: [g.width + 2 * o + 0.04, 0.1, 0.05], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "front", category: "decoration", elementId: "zone:roof" });
    parts.push({ kind: "box", center: [0, y0 + rise, z0], size: [g.width + 2 * o + 0.04, 0.1, 0.05], material: fasciaMat, zone: "trim", role: "roof_fascia", facade: "rear", category: "decoration", elementId: "zone:roof" });
  }
  return y0 + rise;
}

function railing(parts: Part[], fr: Frame, x: number, w: number, y: number, depth: number, style: BalconyStyle, railMat: string, wallMat: string, offStart = 0, elementId?: string) {
  const h = 1.05;
  const t = 0.05;
  if (style === "glass" || style === "jaali" || style === "solid") {
    const mat = style === "solid" ? wallMat : railMat;
    const zone: Zone = style === "solid" ? "walls_primary" : "railing";
    const thick = style === "solid" ? 0.12 : 0.03;
    parts.push({ kind: "box", ...facadeBox(fr, x, w, y, h, offStart + depth - thick, thick), material: mat, zone, role: "railing", elementId });
    for (const sx of [x, x + w - thick]) {
      const sb = facadeBox(fr, sx, thick, y, h, offStart, depth);
      parts.push({ kind: "box", ...sb, material: mat, zone, role: "railing", elementId });
    }
    if (style === "glass") parts.push({ kind: "box", ...facadeBox(fr, x, w, y + h, 0.05, offStart + depth - 0.06, 0.06), material: "metal_ss_brushed", zone: "trim", role: "handrail", elementId });
    return;
  }
  parts.push({ kind: "box", ...facadeBox(fr, x, w, y + h - t, t, offStart + depth - t, t), material: railMat, zone: "railing", role: "handrail", elementId });
  const n = Math.max(2, Math.round(w / 0.15));
  for (let i = 0; i <= n; i++) {
    const bx = x + (i * (w - 0.025)) / n;
    parts.push({ kind: "box", ...facadeBox(fr, bx, 0.025, y, h, offStart + depth - 0.04, 0.025), material: railMat, zone: "railing", role: "baluster", elementId });
  }
}

function elementParts(g: StructureGeometry, el: DesignElement, parts: Part[], lights: LightSpec[], design: ElevationDesign) {
  const fr = facadeFrame(g, el.facade);
  const rotY = el.rotation_deg ? (el.rotation_deg * Math.PI) / 180 : undefined;
  const base = {
    material: el.material,
    ...(el.color ? { color: el.color } : {}),
    ...(rotY ? { rotationY: rotY } : {}),
    role: `element:${el.type}`,
    facade: el.facade,
    elementId: el.id,
    category: "decoration",
  } as const;
  const push = (x: number, w: number, y: number, h: number, off: number, d: number, extra?: { material?: string; color?: string; rotationY?: number }) =>
    parts.push({ kind: "box", ...facadeBox(fr, x, w, y, h, off, d), ...base, ...extra });
  switch (el.type) {
    case "vertical_fins": {
      const n = el.spacing_m && el.spacing_m >= 0.06
        ? Math.max(2, Math.min(60, Math.floor(el.width / el.spacing_m) + 1))
        : Math.max(2, el.count ?? 5);
      const t = Math.min(0.08, Math.max(0.036, el.width / (n * 4.2)));
      const standoff = 0.03;
      const finDepth = Math.max(0.08, el.depth - standoff);
      for (let i = 0; i < n; i++) push(el.x + (i * (el.width - t)) / (n - 1), t, el.y + 0.04, Math.max(0.2, el.height - 0.08), standoff, finDepth);
      // Slim perimeter subframe rails attaching fins crisply to wall
      push(el.x - 0.02, el.width + 0.04, el.y, 0.045, 0, Math.max(0.08, el.depth * 0.72), { material: design.zones.trim, rotationY: 0 });
      push(el.x - 0.02, el.width + 0.04, el.y + el.height - 0.045, 0.045, 0, Math.max(0.08, el.depth * 0.72), { material: design.zones.trim, rotationY: 0 });
      break;
    }
    case "horizontal_louvers": {
      const n = el.spacing_m && el.spacing_m >= 0.05
        ? Math.max(2, Math.min(60, Math.floor(el.height / el.spacing_m) + 1))
        : Math.max(2, el.count ?? 6);
      const t = 0.042;
      for (let i = 0; i < n; i++) push(el.x, el.width, el.y + (i * (el.height - t)) / (n - 1), t, 0.02, Math.max(0.06, el.depth - 0.02));
      push(el.x - 0.04, 0.045, el.y, el.height, 0, el.depth * 0.95, { material: design.zones.trim });
      push(el.x + el.width, 0.045, el.y, el.height, 0, el.depth * 0.95, { material: design.zones.trim });
      push(el.x - 0.04, el.width + 0.085, el.y + el.height - 0.045, 0.045, 0, el.depth, { material: design.zones.trim });
      push(el.x - 0.04, el.width + 0.085, el.y, 0.045, 0, el.depth, { material: design.zones.trim });
      break;
    }
    case "frame_box": {
      const isPortal = el.variant === "portal" || el.depth >= 0.45;
      const t = el.frame_thickness && el.frame_thickness >= 0.04
        ? Math.min(0.4, el.frame_thickness)
        : (isPortal ? Math.min(0.22, Math.max(0.14, el.width * 0.08)) : 0.12);
      const topD = el.variant === "stepped" ? Math.min(1.6, el.depth * 1.35) : el.depth;
      push(el.x, el.width, el.y + el.height - t, t, 0, topD);
      push(el.x, el.width, el.y, t, 0, isPortal ? el.depth * 0.85 : el.depth);
      push(el.x, t, el.y, el.height, 0, el.depth);
      push(el.x + el.width - t, t, el.y, el.height, 0, el.depth);
      // Recessed dark inner shadow reveal + projecting drip trim nose on chajja head
      const rt = 0.032;
      push(el.x + t, el.width - 2 * t, el.y + el.height - t - rt, rt, 0, Math.max(0.06, el.depth * 0.65), { material: design.zones.window_frames });
      push(el.x + t, rt, el.y + t, el.height - 2 * t, 0, Math.max(0.06, el.depth * 0.65), { material: design.zones.window_frames });
      push(el.x + el.width - t - rt, rt, el.y + t, el.height - 2 * t, 0, Math.max(0.06, el.depth * 0.65), { material: design.zones.window_frames });
      push(el.x - 0.02, el.width + 0.04, el.y + el.height - 0.035, 0.035, Math.max(0.02, topD - 0.04), 0.045, { material: design.zones.trim });
      break;
    }
    case "cladding_panel": {
      const treatment = el.surface_treatment ?? el.variant;
      if (treatment === "flush") {
        push(el.x, el.width, el.y, el.height, 0, Math.max(0.04, el.depth));
      } else if (treatment === "slotted") {
        push(el.x, el.width, el.y, el.height, 0, Math.max(0.04, el.depth * 0.45), { material: design.zones.walls_secondary });
        const ribs = Math.max(4, el.count ?? Math.round(el.width / 0.18));
        const rw = Math.min(0.06, (el.width / ribs) * 0.45);
        for (let i = 0; i < ribs; i++) {
          push(el.x + (i * (el.width - rw)) / Math.max(1, ribs - 1), rw, el.y, el.height, Math.max(0.04, el.depth * 0.45), Math.max(0.04, el.depth * 0.55));
        }
      } else if (treatment === "recessed") {
        const ft = el.frame_thickness ?? 0.1;
        push(el.x + ft, Math.max(0.1, el.width - 2 * ft), el.y + ft, Math.max(0.1, el.height - 2 * ft), 0, Math.max(0.04, el.depth * 0.45));
        push(el.x, el.width, el.y + el.height - ft, ft, 0, el.depth, { material: design.zones.trim });
        push(el.x, el.width, el.y, ft, 0, el.depth, { material: design.zones.trim });
        push(el.x, ft, el.y, el.height, 0, el.depth, { material: design.zones.trim });
        push(el.x + el.width - ft, ft, el.y, el.height, 0, el.depth, { material: design.zones.trim });
      } else if (treatment === "ribbed") {
        push(el.x, el.width, el.y, el.height, 0, Math.max(0.04, el.depth * 0.6));
        const ribs = Math.max(3, el.count ?? Math.round(el.width / 0.24));
        for (let i = 0; i < ribs; i++) {
          push(el.x + 0.04 + (i * Math.max(0.05, el.width - 0.12)) / Math.max(1, ribs - 1), 0.045, el.y, el.height, Math.max(0.04, el.depth * 0.6), Math.max(0.04, el.depth * 0.4), { material: design.zones.accent });
        }
      } else {
        // Two-stepped architectural panel with perimeter shadow gap reveal
        const backD = Math.max(0.04, el.depth * 0.5);
        push(el.x, el.width, el.y, el.height, 0, backD, { material: design.zones.trim });
        if (el.width > 0.25 && el.height > 0.25) {
          push(el.x + 0.06, el.width - 0.12, el.y + 0.06, el.height - 0.12, backD, Math.max(0.04, el.depth - backD));
        }
      }
      break;
    }
    case "jaali_screen": {
      const ft = el.frame_thickness && el.frame_thickness >= 0.03
        ? Math.min(0.25, el.frame_thickness)
        : Math.min(0.1, Math.min(el.width, el.height) * 0.12);
      const density = Math.max(0.4, Math.min(2.2, el.lattice_density ?? 1.0));
      // Outer structural frame
      push(el.x, el.width, el.y + el.height - ft, ft, 0, el.depth, { material: design.zones.trim });
      push(el.x, el.width, el.y, ft, 0, el.depth, { material: design.zones.trim });
      push(el.x, ft, el.y, el.height, 0, el.depth, { material: design.zones.trim });
      push(el.x + el.width - ft, ft, el.y, el.height, 0, el.depth, { material: design.zones.trim });
      // True 3D perforated lattice mullions letting sunlight pass through
      const innerW = Math.max(0.1, el.width - 2 * ft);
      const innerH = Math.max(0.1, el.height - 2 * ft);
      const cols = Math.min(20, Math.max(3, Math.round((innerW / 0.22) * density)));
      const rows = Math.min(22, Math.max(3, Math.round((innerH / 0.24) * density)));
      const mw = 0.032;
      const latOff = Math.max(0.01, el.depth * 0.25);
      const latD = Math.max(0.03, el.depth * 0.55);
      for (let c = 1; c < cols; c++) {
        push(el.x + ft + (c * innerW) / cols - mw / 2, mw, el.y + ft, innerH, latOff, latD);
      }
      for (let r = 1; r < rows; r++) {
        push(el.x + ft, innerW, el.y + ft + (r * innerH) / rows - mw / 2, mw, latOff, latD);
      }
      break;
    }
    case "pergola": {
      // Sits on the roof; cantilevered overhang projects forward when variant !== "flush"
      const forward = el.variant === "cantilevered" ? Math.min(0.55, el.depth * 0.24) : 0.15;
      const inward = -(el.depth - forward);
      const post = 0.14;
      const yb = el.y + SLAB;
      for (const px of [el.x, el.x + el.width - post]) {
        push(px, post, yb, el.height, -post, post);
        push(px, post, yb, el.height, inward + 0.05, post);
      }
      push(el.x - 0.08, el.width + 0.16, yb + el.height - 0.16, 0.16, forward - 0.18, 0.18);
      push(el.x, el.width, yb + el.height - 0.16, 0.16, inward + 0.05, post);
      const n = Math.max(2, Math.min(40, el.count ?? Math.round(el.width / 0.32)));
      for (let i = 0; i <= n; i++) push(el.x + (i * (el.width - 0.06)) / n, 0.06, yb + el.height, 0.11, inward + 0.05, el.depth - 0.05);
      if (el.bracket_style === "gusset") {
        for (const bx of [el.x + 0.02, el.x + el.width - 0.12]) {
          push(bx, 0.1, yb + el.height - 0.42, 0.26, -0.02, 0.24, { material: design.zones.trim });
        }
      }
      break;
    }
    case "canopy": {
      const capH = Math.max(0.1, el.height);
      const upperH = capH * 0.56;
      const soffitH = Math.max(0.035, capH * 0.28);
      // Primary fascia beam + recessed warm timber/metal soffit lining + projecting drip edge
      push(el.x, el.width, el.y + soffitH, upperH, 0, el.depth);
      push(el.x + 0.06, Math.max(0.2, el.width - 0.12), el.y, soffitH, 0.02, Math.max(0.14, el.depth - 0.08), { material: design.zones.accent });
      push(el.x - 0.04, el.width + 0.08, el.y + capH - 0.045, 0.055, Math.max(0.02, el.depth - 0.06), 0.08, { material: design.zones.trim });
      if (el.variant === "double") {
        push(el.x + 0.08, Math.max(0.2, el.width - 0.16), el.y + capH, Math.max(0.05, capH * 0.4), 0, Math.max(0.2, el.depth * 0.72), { material: design.zones.trim });
      }
      if ((el.count ?? 0) >= 3) {
        const slats = Math.min(24, el.count!);
        for (let i = 0; i < slats; i++) {
          push(el.x + (i * Math.max(0.04, el.width - 0.04)) / Math.max(1, slats - 1), 0.04, el.y + capH, 0.05, 0.04, Math.max(0.08, el.depth - 0.08), { material: design.zones.accent });
        }
      }
      if (el.bracket_style !== "none") {
        // Architectural paired bracket gussets
        const off = Math.max(0.04, el.depth * 0.52);
        for (const bx of [el.x + 0.06, el.x + el.width - 0.13]) {
          push(bx, 0.07, el.y - 0.18, 0.18, 0, off, { material: design.zones.window_frames });
        }
      }
      if (el.variant === "portico" && el.y >= 2.0) {
        // Slim twin steel/timber portico posts down to plinth level
        const postS = 0.09;
        const postOff = Math.max(0.2, el.depth - postS - 0.06);
        const yBot = g.plinth_height;
        const postH = Math.max(0.4, el.y - yBot);
        for (const px of [el.x + 0.06, el.x + el.width - postS - 0.06]) {
          push(px, postS, yBot + 0.06, Math.max(0.3, postH - 0.06), postOff, postS, { material: design.zones.window_frames });
          push(px - 0.03, postS + 0.06, yBot, 0.06, postOff - 0.03, postS + 0.06, { material: design.zones.trim });
        }
      }
      // Always register soffit downlights (automatically illuminated in Dusk/night mode or when cove lighting is on)
      const lightCount = el.width >= 2.0 ? 2 : 1;
      for (let li = 0; li < lightCount; li++) {
        const lx = el.x + ((li + 0.5) * el.width) / lightCount;
        const c = facadeBox(fr, lx, 0.01, el.y - 0.02, 0.01, el.depth * 0.52, 0.01).center;
        lights.push({ type: "spot", position: c, target: [c[0], 0, c[2]], colorK: design.lighting.color_temperature_k, intensity: (design.lighting.cove_lighting ? 1.1 : 0.75) * design.lighting.intensity });
      }
      break;
    }
    case "planter_box": {
      const boxH = Math.max(0.18, el.height * 0.56);
      const rimH = Math.min(0.06, Math.max(0.035, el.height * 0.12));
      const plantH = Math.max(0.12, el.height - boxH);
      // Planter trough body + proud coping rim collar + recessed soil liner
      push(el.x, el.width, el.y, boxH, 0, el.depth);
      push(el.x - 0.03, el.width + 0.06, el.y + boxH - rimH, rimH, -0.01, el.depth + 0.04, { material: design.zones.trim });
      push(el.x + 0.03, Math.max(0.1, el.width - 0.06), el.y + boxH - 0.02, 0.03, 0.02, Math.max(0.06, el.depth - 0.04), {
        material: "paint_charcoal",
        color: "#3A2E25",
      });
      // Sculpted staggered architectural foliage mounds
      const mounds = Math.max(2, Math.min(8, Math.round(el.width / 0.36)));
      const mw = Math.max(0.14, (el.width - 0.08) / mounds);
      for (let i = 0; i < mounds; i++) {
        const mx = el.x + 0.04 + i * mw;
        const mh = plantH * (i % 2 === 0 ? 1.0 : 0.78);
        const md = Math.max(0.08, (el.depth - 0.08) * (i % 2 === 0 ? 0.92 : 0.74));
        push(mx + 0.015, Math.max(0.08, mw - 0.03), el.y + boxH, mh, 0.035, md, {
          material: "paint_sage",
          color: i % 2 === 0 ? "#3B663E" : "#4E7A4D",
        });
      }
      // Wall-mounting gusset brackets when suspended at window sill / balcony height
      if (el.y > g.plinth_height + 0.2 && el.width >= 0.5) {
        for (const bx of [el.x + 0.08, el.x + el.width - 0.14]) {
          push(bx, 0.06, el.y - 0.14, 0.14, 0, Math.max(0.08, el.depth * 0.65), { material: design.zones.window_frames });
        }
      }
      break;
    }
    case "arched_portal": {
      const jambW = Math.min(0.24, Math.max(0.13, el.width * 0.1));
      const archR = Math.min(el.width * 0.5, Math.max(0.32, el.height * 0.34));
      const springY = el.y + Math.max(0.3, el.height - archR);
      const innerR = Math.max(0.15, archR - jambW);
      const outerR = archR;
      const cx = el.x + el.width / 2;
      // Left and right molded plinth bases + jamb pilasters + necking impost caps
      push(el.x - 0.02, jambW + 0.04, el.y, 0.18, 0, el.depth + 0.03, { material: design.zones.trim });
      push(el.x + el.width - jambW - 0.02, jambW + 0.04, el.y, 0.18, 0, el.depth + 0.03, { material: design.zones.trim });
      const shaftH = Math.max(0.15, springY - el.y - 0.24);
      push(el.x, jambW, el.y + 0.18, shaftH, 0, el.depth);
      push(el.x + el.width - jambW, jambW, el.y + 0.18, shaftH, 0, el.depth);
      push(el.x - 0.025, jambW + 0.05, springY - 0.07, 0.07, 0, el.depth + 0.035, { material: design.zones.trim });
      push(el.x + el.width - jambW - 0.025, jambW + 0.05, springY - 0.07, 0.07, 0, el.depth + 0.035, { material: design.zones.trim });
      // Recessed dark jamb shadow reveal liner
      push(el.x + jambW, 0.03, el.y, Math.max(0.2, springY - el.y), 0, Math.max(0.06, el.depth * 0.65), { material: design.zones.window_frames });
      push(el.x + el.width - jambW - 0.03, 0.03, el.y, Math.max(0.2, springY - el.y), 0, Math.max(0.06, el.depth * 0.65), { material: design.zones.window_frames });
      // Curved multi-voussoir arch ring + proud architectural keystone
      const segs = 10;
      const archPos: number[] = [];
      const pt = (u: number, y: number, nOff: number): Vec3 => [
        fr.origin[0] + fr.u[0] * u + fr.n[0] * nOff,
        y,
        fr.origin[2] + fr.u[2] * u + fr.n[2] * nOff,
      ];
      for (let i = 0; i < segs; i++) {
        const a0 = Math.PI - (i / segs) * Math.PI;
        const a1 = Math.PI - ((i + 1) / segs) * Math.PI;
        const ox0 = cx + Math.cos(a0) * outerR, oy0 = springY + Math.sin(a0) * outerR;
        const ox1 = cx + Math.cos(a1) * outerR, oy1 = springY + Math.sin(a1) * outerR;
        const ix0 = cx + Math.cos(a0) * innerR, iy0 = springY + Math.sin(a0) * innerR;
        const ix1 = cx + Math.cos(a1) * innerR, iy1 = springY + Math.sin(a1) * innerR;
        // Front face, back face, outer extrados, inner intrados
        quad(archPos, pt(ix0, iy0, el.depth), pt(ix1, iy1, el.depth), pt(ox1, oy1, el.depth), pt(ox0, oy0, el.depth));
        quad(archPos, pt(ox0, oy0, 0), pt(ox1, oy1, 0), pt(ix1, iy1, 0), pt(ix0, iy0, 0));
        quad(archPos, pt(ox0, oy0, el.depth), pt(ox1, oy1, el.depth), pt(ox1, oy1, 0), pt(ox0, oy0, 0));
        quad(archPos, pt(ix0, iy0, 0), pt(ix1, iy1, 0), pt(ix1, iy1, el.depth), pt(ix0, iy0, el.depth));
      }
      parts.push({ kind: "mesh", positions: archPos, ...base, role: `element:${el.type}`, zone: "trim" });
      // Proud central keystone block at apex
      push(cx - jambW * 0.48, jambW * 0.96, springY + innerR - 0.02, (outerR - innerR) + 0.08, 0, el.depth + 0.045, { material: design.zones.trim });
      break;
    }
    case "wall_sconce": {
      const bodyW = Math.max(0.1, el.width * 0.65);
      const bx = el.x + (el.width - bodyW) / 2;
      const warm = kelvinToHex(design.lighting.color_temperature_k);
      // Wall mounting backplate + extruded sconce housing + warm up/down aperture lenses + glow cones
      push(el.x, el.width, el.y + el.height * 0.18, el.height * 0.64, 0, Math.max(0.025, el.depth * 0.25), { material: design.zones.trim });
      push(bx, bodyW, el.y + 0.04, Math.max(0.12, el.height - 0.08), Math.max(0.02, el.depth * 0.25), Math.max(0.06, el.depth * 0.75));
      push(bx + 0.015, Math.max(0.05, bodyW - 0.03), el.y + el.height - 0.05, 0.025, el.depth * 0.3, Math.max(0.04, el.depth * 0.65), {
        material: "paint_warm_white",
        color: warm,
      });
      push(bx + 0.015, Math.max(0.05, bodyW - 0.03), el.y + 0.025, 0.025, el.depth * 0.3, Math.max(0.04, el.depth * 0.65), {
        material: "paint_warm_white",
        color: warm,
      });
      const cx = el.x + el.width / 2;
      const posUp = facadeBox(fr, cx, 0.01, el.y + el.height, 0.01, el.depth * 0.7, 0.01).center;
      const tgtUp = facadeBox(fr, cx, 0.01, el.y + el.height + 1.6, 0.01, 0.06, 0.01).center;
      const posDn = facadeBox(fr, cx, 0.01, el.y, 0.01, el.depth * 0.7, 0.01).center;
      const tgtDn = facadeBox(fr, cx, 0.01, Math.max(0.05, el.y - 1.6), 0.01, 0.06, 0.01).center;
      lights.push({ type: "spot", position: posUp, target: tgtUp, colorK: design.lighting.color_temperature_k, intensity: 1.05 * design.lighting.intensity });
      lights.push({ type: "spot", position: posDn, target: tgtDn, colorK: design.lighting.color_temperature_k, intensity: 1.15 * design.lighting.intensity });
      break;
    }
    case "cnc_screen": {
      const ft = el.frame_thickness && el.frame_thickness >= 0.025 ? Math.min(0.14, el.frame_thickness) : 0.045;
      const standoff = Math.max(0.04, el.depth * 0.55);
      const panelT = Math.max(0.02, el.depth - standoff);
      // 4 standoff wall mounting brackets
      for (const sx of [el.x + ft * 0.5, el.x + el.width - ft * 1.5]) {
        for (const sy of [el.y + ft * 0.5, el.y + el.height - ft * 1.5]) {
          push(sx, ft, sy, ft, 0, standoff, { material: design.zones.window_frames });
        }
      }
      // Outer crisp steel perimeter frame
      push(el.x, el.width, el.y + el.height - ft, ft, standoff, panelT, { material: design.zones.trim });
      push(el.x, el.width, el.y, ft, standoff, panelT, { material: design.zones.trim });
      push(el.x, ft, el.y, el.height, standoff, panelT, { material: design.zones.trim });
      push(el.x + el.width - ft, ft, el.y, el.height, standoff, panelT, { material: design.zones.trim });
      // Geometric laser-cut filigree diamond + vertical/horizontal fretwork ribs
      const innerW = Math.max(0.1, el.width - 2 * ft);
      const innerH = Math.max(0.1, el.height - 2 * ft);
      const density = Math.max(0.5, Math.min(2.0, el.lattice_density ?? 1.0));
      const cols = Math.min(12, Math.max(2, Math.round((innerW / 0.28) * density)));
      const rows = Math.min(14, Math.max(2, Math.round((innerH / 0.3) * density)));
      const pt = (u: number, y: number, nOff: number): Vec3 => [
        fr.origin[0] + fr.u[0] * u + fr.n[0] * nOff,
        y,
        fr.origin[2] + fr.u[2] * u + fr.n[2] * nOff,
      ];
      const diagPos: number[] = [];
      const bar = 0.018;
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          const x0 = el.x + ft + (c * innerW) / cols;
          const x1 = el.x + ft + ((c + 1) * innerW) / cols;
          const y0 = el.y + ft + (r * innerH) / rows;
          const y1 = el.y + ft + ((r + 1) * innerH) / rows;
          const mx = (x0 + x1) / 2;
          const my = (y0 + y1) / 2;
          const nFront = standoff + panelT;
          // Diamond inner ring strokes
          const pts: [number, number, number, number][] = [
            [mx, y1 - bar, x1 - bar, my],
            [x1 - bar, my, mx, y0 + bar],
            [mx, y0 + bar, x0 + bar, my],
            [x0 + bar, my, mx, y1 - bar],
          ];
          for (const [ax, ay, bx, by] of pts) {
            const dx = bx - ax, dy = by - ay;
            const len = Math.max(0.02, Math.hypot(dx, dy));
            const px = (-dy / len) * bar;
            const py = (dx / len) * bar;
            quad(diagPos, pt(ax - px, ay - py, nFront), pt(bx - px, by - py, nFront), pt(bx + px, by + py, nFront), pt(ax + px, ay + py, nFront));
            quad(diagPos, pt(ax + px, ay + py, standoff), pt(bx + px, by + py, standoff), pt(bx - px, by - py, standoff), pt(ax - px, ay - py, standoff));
          }
        }
      }
      parts.push({ kind: "mesh", positions: diagPos, ...base, role: `element:${el.type}` });
      break;
    }
    case "sloped_chajja": {
      const pitchDrop = Math.min(Math.max(0.1, el.height * 0.55), 0.34);
      const roofT = Math.max(0.055, Math.min(0.11, el.height * 0.28));
      const topY = el.y + el.height;
      const frontTopY = Math.max(el.y + roofT, topY - pitchDrop);
      const pt = (u: number, y: number, nOff: number): Vec3 => [
        fr.origin[0] + fr.u[0] * u + fr.n[0] * nOff,
        y,
        fr.origin[2] + fr.u[2] * u + fr.n[2] * nOff,
      ];
      // Sloped rain hood slab + left/right triangular cheek fins
      const chajjaPos: number[] = [];
      const xL = el.x, xR = el.x + el.width;
      // Top sloped face, bottom sloped soffit, front fascia edge
      quad(chajjaPos, pt(xL, topY, 0), pt(xR, topY, 0), pt(xR, frontTopY, el.depth), pt(xL, frontTopY, el.depth));
      quad(chajjaPos, pt(xL, frontTopY - roofT, el.depth), pt(xR, frontTopY - roofT, el.depth), pt(xR, topY - roofT, 0), pt(xL, topY - roofT, 0));
      quad(chajjaPos, pt(xL, frontTopY - roofT, el.depth), pt(xL, frontTopY, el.depth), pt(xR, frontTopY, el.depth), pt(xR, frontTopY - roofT, el.depth));
      // Left & right tapered cheek fins
      const ct = 0.05;
      const finDrop = Math.max(0.16, el.height * 0.85);
      quad(chajjaPos, pt(xL, topY, 0), pt(xL, frontTopY, el.depth), pt(xL, frontTopY - roofT, el.depth), pt(xL, Math.max(el.y, topY - finDrop), 0));
      quad(chajjaPos, pt(xR, topY, 0), pt(xR, Math.max(el.y, topY - finDrop), 0), pt(xR, frontTopY - roofT, el.depth), pt(xR, frontTopY, el.depth));
      parts.push({ kind: "mesh", positions: chajjaPos, ...base, role: `element:${el.type}` });
      // Wall flashing strip + crisp drip nose along front eave
      push(el.x - 0.02, el.width + 0.04, topY - 0.02, 0.045, 0, 0.035, { material: design.zones.trim });
      push(el.x, ct, Math.max(el.y, topY - finDrop), finDrop * 0.55, 0, el.depth * 0.45, { material: design.zones.trim });
      push(el.x + el.width - ct, ct, Math.max(el.y, topY - finDrop), finDrop * 0.55, 0, el.depth * 0.45, { material: design.zones.trim });
      break;
    }
    case "corner_pilaster": {
      const plinthH = Math.min(0.28, el.height * 0.12);
      const capH = Math.min(0.2, el.height * 0.09);
      const shaftH = Math.max(0.2, el.height - plinthH - capH);
      push(el.x - 0.025, el.width + 0.05, el.y, plinthH, 0, el.depth + 0.035, { material: design.zones.trim });
      push(el.x - 0.025, el.width + 0.05, el.y + plinthH + shaftH, capH, 0, el.depth + 0.035, { material: design.zones.trim });
      // Alternating proud/recessed ashlar stone quoin courses
      const courses = Math.max(4, Math.min(18, Math.round(shaftH / 0.32)));
      const courseH = shaftH / courses;
      const gap = 0.016;
      for (let c = 0; c < courses; c++) {
        const cy = el.y + plinthH + c * courseH;
        const proud = c % 2 === 0;
        const cw = proud ? el.width + 0.03 : el.width;
        const cx = proud ? el.x - 0.015 : el.x;
        const cd = proud ? el.depth : Math.max(0.04, el.depth * 0.76);
        push(cx, cw, cy, Math.max(0.05, courseH - gap), 0, cd);
      }
      break;
    }
    case "green_wall": {
      const ft = el.frame_thickness && el.frame_thickness >= 0.03 ? Math.min(0.14, el.frame_thickness) : 0.055;
      // Anodized perimeter drip-tray planter frame + dark waterproof membrane liner
      push(el.x, el.width, el.y + el.height - ft, ft, 0, el.depth, { material: design.zones.window_frames });
      push(el.x, el.width, el.y, ft, 0, el.depth, { material: design.zones.window_frames });
      push(el.x, ft, el.y, el.height, 0, el.depth, { material: design.zones.window_frames });
      push(el.x + el.width - ft, ft, el.y, el.height, 0, el.depth, { material: design.zones.window_frames });
      const innerW = Math.max(0.12, el.width - 2 * ft);
      const innerH = Math.max(0.12, el.height - 2 * ft);
      push(el.x + ft, innerW, el.y + ft, innerH, 0, Math.max(0.02, el.depth * 0.35), { material: "paint_charcoal", color: "#222A22" });
      // Modular living-wall planter grid cushions with alternating botanical relief
      const cols = Math.min(10, Math.max(2, Math.round(innerW / 0.32)));
      const rows = Math.min(12, Math.max(2, Math.round(innerH / 0.32)));
      const cellW = innerW / cols;
      const cellH = innerH / rows;
      const greens = ["#38613C", "#48744A", "#2E5233", "#568352"];
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          const depthVar = ((c + r) % 2 === 0 ? 0.62 : 0.48) * el.depth;
          push(
            el.x + ft + c * cellW + 0.015,
            Math.max(0.06, cellW - 0.03),
            el.y + ft + r * cellH + 0.015,
            Math.max(0.06, cellH - 0.03),
            Math.max(0.02, el.depth * 0.35),
            Math.max(0.03, depthVar),
            { material: "paint_sage", color: greens[(c * 3 + r) % greens.length] },
          );
        }
      }
      break;
    }
    case "nameplate_plaque": {
      const warm = kelvinToHex(design.lighting.color_temperature_k);
      const haloD = Math.max(0.015, el.depth * 0.25);
      const plateD = Math.max(0.03, el.depth * 0.75);
      // Warm amber backlight halo plate + bevelled plaque face + 4 metallic corner pins + address inlay strips
      push(el.x - 0.018, el.width + 0.036, el.y - 0.018, el.height + 0.036, 0, haloD, {
        material: "paint_warm_white",
        color: warm,
      });
      push(el.x, el.width, el.y, el.height, haloD, plateD);
      const barW = Math.max(0.08, el.width * 0.68);
      const barX = el.x + (el.width - barW) / 2;
      push(barX, barW, el.y + el.height * 0.56, Math.max(0.022, el.height * 0.14), haloD + plateD, 0.014, { material: design.zones.trim });
      push(barX + barW * 0.12, barW * 0.76, el.y + el.height * 0.28, Math.max(0.016, el.height * 0.09), haloD + plateD, 0.012, { material: design.zones.trim });
      for (const sx of [el.x + 0.025, el.x + el.width - 0.045]) {
        for (const sy of [el.y + 0.025, el.y + el.height - 0.045]) {
          push(sx, 0.02, sy, 0.02, haloD + plateD, 0.016, { material: "metal_ss_brushed" });
        }
      }
      const c = facadeBox(fr, el.x + el.width / 2, 0.01, el.y + el.height / 2, 0.01, haloD + plateD + 0.04, 0.01).center;
      const tgt = facadeBox(fr, el.x + el.width / 2, 0.01, el.y + el.height / 2, 0.01, 0.01, 0.01).center;
      lights.push({ type: "spot", position: c, target: tgt, colorK: design.lighting.color_temperature_k, intensity: 0.75 * design.lighting.intensity });
      break;
    }
    case "exterior_light": {
      push(el.x, el.width, el.y, el.height, 0, el.depth);
      push(el.x + el.width * 0.15, Math.max(0.04, el.width * 0.7), el.y + el.height * 0.15, Math.max(0.04, el.height * 0.7), el.depth, 0.02, {
        material: "paint_warm_white",
        color: kelvinToHex(design.lighting.color_temperature_k),
      });
      const c = facadeBox(fr, el.x + el.width / 2, 0.01, el.y + el.height / 2, 0.01, el.depth + 0.06, 0.01).center;
      const tgt = facadeBox(fr, el.x + el.width / 2, 0.01, Math.max(0.1, el.y - 1.5), 0.01, 0.05, 0.01).center;
      lights.push({ type: "spot", position: c, target: tgt, colorK: design.lighting.color_temperature_k, intensity: 1.2 * design.lighting.intensity });
      break;
    }
    case "feature_wall": {
      const treatment = el.surface_treatment ?? el.variant;
      push(el.x, el.width, el.y, el.height, 0, treatment === "flush" ? el.depth : el.depth * 0.78);
      if (treatment !== "flush") {
        const border = 0.08;
        push(el.x - 0.03, el.width + 0.06, el.y + el.height - border, border, 0, el.depth, { material: design.zones.trim });
        push(el.x - 0.03, el.width + 0.06, el.y, border, 0, el.depth, { material: design.zones.trim });
      }
      if ((treatment === "ribbed" || treatment === "slotted") && el.width >= 0.6) {
        const ribCount = Math.max(3, el.count ?? Math.round(el.width / 0.26));
        for (let i = 0; i < ribCount; i++) {
          push(el.x + 0.06 + (i * (el.width - 0.16)) / Math.max(1, ribCount - 1), 0.045, el.y + 0.08, el.height - 0.16, el.depth * 0.78, Math.max(0.04, el.depth * 0.25), {
            material: design.zones.accent,
          });
        }
      }
      break;
    }
    case "parapet_decor": {
      if (el.variant === "stepped") {
        // Bold architectural stepped solid crown massing changing roofline silhouette
        push(el.x, el.width, el.y, el.height, -0.06, el.depth);
        push(el.x - 0.06, el.width + 0.12, el.y + el.height - 0.1, 0.1, -0.08, el.depth + 0.14, { material: design.zones.trim });
      } else if (el.variant === "louvered") {
        const posts = Math.max(2, Math.round(el.width / 0.9) + 1);
        for (let i = 0; i < posts; i++) {
          push(el.x + (i * Math.max(0.05, el.width - 0.06)) / Math.max(1, posts - 1), 0.06, el.y, el.height, -0.02, el.depth * 0.9, { material: design.zones.trim });
        }
        const blades = Math.max(3, el.count ?? 4);
        for (let b = 0; b < blades; b++) {
          push(el.x, el.width, el.y + 0.08 + (b * (el.height - 0.14)) / Math.max(1, blades - 1), 0.04, 0, el.depth);
        }
      } else {
        const copingH = Math.min(0.09, el.height * 0.25);
        const railCount = Math.max(2, el.count ?? Math.round(el.width / 0.25));
        push(el.x, el.width, el.y + el.height - copingH, copingH, -0.02, el.depth + 0.04);
        const rw = 0.045;
        for (let i = 0; i < railCount; i++) {
          push(el.x + (i * Math.max(0.04, el.width - rw)) / Math.max(1, railCount - 1), rw, el.y, el.height - copingH, 0, el.depth * 0.8);
        }
      }
      break;
    }
    case "compound_wall_gate": {
      const pierW = Math.min(0.45, Math.max(0.28, el.width * 0.09));
      const gateW = Math.max(0.8, el.width * 0.48);
      const wallL = Math.max(0.25, (el.width - gateW - 2 * pierW) * 0.5);
      const wallD = Math.min(0.32, Math.max(0.2, el.depth * 0.72));
      const offsetOut = 0.08;
      // Left & right masonry compound wall bays + top stone coping
      push(el.x, wallL, el.y, el.height * 0.88, offsetOut, wallD);
      push(el.x - 0.03, wallL + 0.06, el.y + el.height * 0.88, 0.07, offsetOut - 0.02, wallD + 0.04, { material: design.zones.trim });
      const rightStart = el.x + wallL + 2 * pierW + gateW;
      if (wallL > 0.2) {
        push(rightStart, wallL, el.y, el.height * 0.88, offsetOut, wallD);
        push(rightStart - 0.03, wallL + 0.06, el.y + el.height * 0.88, 0.07, offsetOut - 0.02, wallD + 0.04, { material: design.zones.trim });
      }
      // Twin gate pillars + caps
      const pxL = el.x + wallL;
      const pxR = pxL + pierW + gateW;
      for (const px of [pxL, pxR]) {
        push(px, pierW, el.y, el.height, offsetOut - 0.02, el.depth, { material: design.zones.walls_secondary });
        push(px - 0.03, pierW + 0.06, el.y + el.height, 0.08, offsetOut - 0.05, el.depth + 0.06, { material: design.zones.trim });
      }
      // Sliding gate steel perimeter rails + vertical WPC/MS infill slats
      const gx = pxL + pierW;
      const gOff = offsetOut + 0.06;
      push(gx, gateW, el.y + 0.08, 0.06, gOff, 0.06, { material: design.zones.window_frames });
      push(gx, gateW, el.y + el.height * 0.82, 0.06, gOff, 0.06, { material: design.zones.window_frames });
      const slatCount = Math.max(4, Math.min(18, Math.round(gateW / 0.18)));
      for (let i = 0; i < slatCount; i++) {
        const sx = gx + 0.05 + (i * Math.max(0.05, gateW - 0.14)) / Math.max(1, slatCount - 1);
        push(sx, 0.045, el.y + 0.12, el.height * 0.72, gOff, 0.045, { material: design.zones.accent });
      }
      break;
    }
    case "parking_pergola": {
      const post = 0.13;
      const beamH = 0.16;
      const yTop = el.y + el.height;
      // Front corner support posts + base plates + projecting steel/timber pergola roof rafters
      for (const px of [el.x + 0.04, el.x + el.width - post - 0.04]) {
        push(px, post, el.y + 0.06, Math.max(0.4, el.height - 0.06), el.depth - post - 0.06, post, { material: design.zones.window_frames });
        push(px - 0.03, post + 0.06, el.y, 0.06, el.depth - post - 0.09, post + 0.06, { material: design.zones.trim });
      }
      push(el.x, el.width, yTop - beamH, beamH, el.depth - 0.2, 0.18, { material: design.zones.window_frames });
      push(el.x, el.width, yTop - beamH, beamH, 0.02, 0.14, { material: design.zones.trim });
      const rafters = Math.max(3, Math.min(14, el.count ?? 7));
      for (let i = 0; i < rafters; i++) {
        const rx = el.x + 0.06 + (i * Math.max(0.06, el.width - 0.18)) / Math.max(1, rafters - 1);
        push(rx, 0.06, yTop, 0.09, 0.04, Math.max(0.2, el.depth - 0.08));
      }
      push(el.x + 0.04, Math.max(0.2, el.width - 0.08), yTop + 0.09, 0.03, 0.06, Math.max(0.2, el.depth - 0.12), {
        material: design.zones.glass,
      });
      break;
    }
    case "rooftop_solar_array": {
      // Dark photovoltaic panel modules on tilted aluminum mounting rails
      const panels = Math.max(2, Math.min(10, el.count ?? 6));
      const pw = Math.max(0.32, (el.width - (panels - 1) * 0.05) / panels);
      push(el.x, el.width, el.y + 0.02, 0.06, -el.depth * 0.2, el.depth * 0.85, { material: "metal_aluminium_brushed" });
      for (let i = 0; i < panels; i++) {
        const px = el.x + i * (pw + 0.05);
        push(px + pw * 0.2, 0.045, el.y + 0.06, Math.max(0.15, el.height * 0.65), -el.depth * 0.55, 0.05, { material: "metal_aluminium_brushed" });
        push(px, pw, el.y + Math.max(0.12, el.height * 0.35), 0.045, -el.depth * 0.72, Math.max(0.3, el.depth * 0.75), {
          material: "paint_charcoal",
          color: "#1B2538",
        });
        push(px, pw, el.y + Math.max(0.16, el.height * 0.39), 0.015, -el.depth * 0.72, 0.035, { material: "metal_ss_brushed" });
      }
      break;
    }
    case "water_tank_screen": {
      const post = 0.09;
      for (const px of [el.x, el.x + el.width - post]) {
        push(px, post, el.y, el.height, -el.depth + post, post, { material: design.zones.trim });
        push(px, post, el.y, el.height, -post, post, { material: design.zones.trim });
      }
      push(el.x - 0.04, el.width + 0.08, el.y + el.height - 0.08, 0.08, -el.depth - 0.04, el.depth + 0.08, { material: design.zones.trim });
      const slats = Math.max(4, Math.min(14, el.count ?? 8));
      for (let i = 0; i < slats; i++) {
        const sy = el.y + 0.08 + (i * Math.max(0.1, el.height - 0.22)) / Math.max(1, slats - 1);
        push(el.x + post, Math.max(0.1, el.width - 2 * post), sy, 0.045, -0.05, 0.05);
      }
      break;
    }
    case "ac_louver_screen": {
      const ft = 0.045;
      push(el.x, el.width, el.y, ft, 0, el.depth, { material: design.zones.window_frames });
      push(el.x, el.width, el.y + el.height - ft, ft, 0, el.depth, { material: design.zones.window_frames });
      push(el.x, ft, el.y, el.height, 0, el.depth, { material: design.zones.window_frames });
      push(el.x + el.width - ft, ft, el.y, el.height, 0, el.depth, { material: design.zones.window_frames });
      // Concealed dark condenser core + crisp front airflow slats
      push(el.x + ft, Math.max(0.1, el.width - 2 * ft), el.y + ft, Math.max(0.1, el.height - 2 * ft), 0.02, Math.max(0.06, el.depth * 0.55), {
        material: "paint_charcoal",
        color: "#22262A",
      });
      const blades = Math.max(4, Math.min(12, el.count ?? 6));
      for (let i = 0; i < blades; i++) {
        const by = el.y + ft + 0.04 + (i * Math.max(0.06, el.height - 2 * ft - 0.1)) / Math.max(1, blades - 1);
        push(el.x + ft, Math.max(0.1, el.width - 2 * ft), by, 0.036, Math.max(0.08, el.depth - 0.06), 0.055);
      }
      break;
    }
    case "balcony_planter_greens": {
      const boxH = Math.max(0.2, el.height * 0.54);
      const rimH = 0.05;
      const plantH = Math.max(0.14, el.height - boxH);
      push(el.x, el.width, el.y, boxH, 0, el.depth);
      push(el.x - 0.03, el.width + 0.06, el.y + boxH - rimH, rimH, -0.01, el.depth + 0.04, { material: design.zones.trim });
      const tufts = Math.max(3, Math.min(10, Math.round(el.width / 0.32)));
      const tw = Math.max(0.14, (el.width - 0.08) / tufts);
      for (let i = 0; i < tufts; i++) {
        push(el.x + 0.04 + i * tw + 0.01, Math.max(0.08, tw - 0.02), el.y + boxH, plantH * (i % 2 === 0 ? 1.0 : 0.8), 0.03, Math.max(0.1, el.depth * 0.85), {
          material: "paint_sage",
          color: i % 2 === 0 ? "#35653B" : "#4E824B",
        });
      }
      break;
    }
    case "gate_pillar_lamp": {
      const warm = kelvinToHex(design.lighting.color_temperature_k);
      const plateH = el.height * 0.42;
      // Backlit house nameplate lower block + warm pillar top lantern cage
      push(el.x, el.width, el.y, plateH, 0, Math.max(0.04, el.depth * 0.5), { material: "paint_charcoal" });
      push(el.x + 0.05, Math.max(0.08, el.width - 0.1), el.y + plateH * 0.48, 0.04, Math.max(0.04, el.depth * 0.5), 0.02, { material: design.zones.trim });
      const lampW = Math.max(0.16, el.width * 0.56);
      const lampX = el.x + (el.width - lampW) / 2;
      const lampY = el.y + plateH + 0.06;
      const lampH = Math.max(0.18, el.height - plateH - 0.08);
      push(lampX, lampW, lampY, 0.04, 0, el.depth, { material: design.zones.trim });
      push(lampX + 0.025, Math.max(0.08, lampW - 0.05), lampY + 0.04, Math.max(0.1, lampH - 0.08), 0.02, Math.max(0.06, el.depth * 0.78), {
        material: "paint_warm_white",
        color: warm,
      });
      push(lampX - 0.02, lampW + 0.04, lampY + lampH - 0.045, 0.045, -0.01, el.depth + 0.02, { material: design.zones.trim });
      const pos = facadeBox(fr, el.x + el.width / 2, 0.01, lampY + lampH * 0.5, 0.01, el.depth + 0.05, 0.01).center;
      const tgt = facadeBox(fr, el.x + el.width / 2, 0.01, Math.max(0.05, el.y - 0.6), 0.01, 0.04, 0.01).center;
      lights.push({ type: "spot", position: pos, target: tgt, colorK: design.lighting.color_temperature_k, intensity: 1.15 * design.lighting.intensity });
      break;
    }
    default:
      push(el.x, el.width, el.y, el.height, 0, el.depth);
  }
}

function pillarParts(parts: Part[], fr: Frame, x: number, w: number, y: number, h: number, offset: number, d: number, style: Pillar["style"], mat: string, trimMat: string, elementId?: string) {
  const baseH = Math.min(0.22, h * 0.1);
  const capH = Math.min(0.16, h * 0.08);
  const shaftH = Math.max(0.1, h - baseH - capH);
  parts.push({ kind: "box", ...facadeBox(fr, x - 0.03, w + 0.06, y, baseH, offset - 0.03, d + 0.06), material: trimMat, zone: "trim", role: "pillar_base", elementId });
  parts.push({ kind: "box", ...facadeBox(fr, x - 0.03, w + 0.06, y + baseH + shaftH, capH, offset - 0.03, d + 0.06), material: trimMat, zone: "trim", role: "pillar_cap", elementId });
  if (style === "round") {
    const c = facadeBox(fr, x, w, y + baseH, shaftH, offset, d).center;
    const rx = w / 2, rz = d / 2, y0 = y + baseH, y1 = y0 + shaftH;
    const pos: number[] = [];
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const p0x = c[0] + Math.cos(a0) * rx, p0z = c[2] + Math.sin(a0) * rz;
      const p1x = c[0] + Math.cos(a1) * rx, p1z = c[2] + Math.sin(a1) * rz;
      quad(pos, [p0x, y0, p0z], [p1x, y0, p1z], [p1x, y1, p1z], [p0x, y1, p0z]);
    }
    parts.push({ kind: "mesh", positions: pos, material: mat, zone: "walls_primary", role: "pillar", elementId });
  } else {
    // Handles both square and rectangular columns with independent width & depth
    parts.push({ kind: "box", ...facadeBox(fr, x, w, y + baseH, shaftH, offset, d), material: mat, zone: "walls_primary", role: "pillar", elementId });
  }
}

function porchParts(parts: Part[], g: StructureGeometry, p: Porch, wallMat: string, trimMat: string, plinthMat: string, roofMat: string) {
  const fr = facadeFrame(g, p.facade);
  const ph = g.plinth_height;
  const h = p.height ?? g.floors[0].height;
  const roofY = ph + h;
  if (ph > 0.05) {
    parts.push({ kind: "box", ...facadeBox(fr, p.x, p.width, 0, ph, 0, p.depth), material: plinthMat, zone: "plinth", role: "porch_plinth", facade: p.facade, elementId: p.id });
  }
  if (p.has_steps && ph > 0.12) {
    const steps = Math.min(4, Math.max(2, Math.round(ph / 0.16)));
    const sw = Math.min(p.width * 0.7, 2.4);
    const sx = p.x + (p.width - sw) / 2;
    const stepD = 0.3;
    for (let i = 0; i < steps; i++) {
      const sh = ph * ((steps - i) / steps);
      parts.push({ kind: "box", ...facadeBox(fr, sx, sw, 0, sh, p.depth + i * stepD, stepD), material: plinthMat, zone: "plinth", role: "porch_step", facade: p.facade, elementId: p.id });
    }
  }
  const slabT = 0.18;
  parts.push({ kind: "box", ...facadeBox(fr, p.x - 0.1, p.width + 0.2, roofY - slabT, slabT, 0, p.depth + 0.15), material: trimMat, zone: "trim", role: "porch_roof", facade: p.facade, elementId: p.id });
  if (p.roof_type === "sloped") {
    const rise = Math.min(1.1, p.depth * 0.45);
    const bFront = facadeBox(fr, p.x - 0.12, p.width + 0.24, roofY, 0.08, p.depth + 0.18, 0.01).center;
    const bBack = facadeBox(fr, p.x - 0.12, p.width + 0.24, roofY + rise, 0.08, 0, 0.01).center;
    const alongX = Math.abs(fr.u[0]) > 0.5;
    const hw = (p.width + 0.24) / 2;
    const pos: number[] = [];
    if (alongX) {
      const s = fr.u[0];
      quad(pos, [bFront[0] - s * hw, roofY, bFront[2]], [bFront[0] + s * hw, roofY, bFront[2]], [bBack[0] + s * hw, roofY + rise, bBack[2]], [bBack[0] - s * hw, roofY + rise, bBack[2]]);
    } else {
      const s = fr.u[2];
      quad(pos, [bFront[0], roofY, bFront[2] - s * hw], [bFront[0], roofY, bFront[2] + s * hw], [bBack[0], roofY + rise, bBack[2] + s * hw], [bBack[0], roofY + rise, bBack[2] - s * hw]);
    }
    parts.push({ kind: "mesh", positions: pos, material: roofMat, zone: "roof", role: "porch_slope", elementId: p.id });
  }
  const n = p.pillar_count;
  if (n > 0) {
    const pw = 0.3, pd = 0.3;
    const colH = roofY - slabT - ph;
    for (let i = 0; i < n; i++) {
      const px = n === 1 ? p.x + p.width / 2 - pw / 2 : p.x + 0.08 + (i * (p.width - pw - 0.16)) / (n - 1);
      pillarParts(parts, fr, px, pw, ph, colH, p.depth - pd - 0.05, pd, "square", wallMat, trimMat, p.id);
    }
  }
}

function staircaseParts(
  parts: Part[],
  g: StructureGeometry,
  sc: Staircase,
  z: Record<Zone, string>,
  wh: number,
  yOf: (idx: number) => number,
  activeFloors?: number[],
): number {
  let maxTop = wh;
  const activeSet = new Set(activeFloors ?? g.floors.map((f) => f.index));
  if (activeSet.size === 0) return maxTop;
  const isExternal = sc.external || sc.position === "external_side";
  const shape = sc.shape ?? "straight";
  const eid = "staircase";

  if (isExternal) {
    const fr = facadeFrame(g, "right");
    const runLen = Math.min(g.depth - 0.4, sc.depth);
    const sx = Math.max(0.2, (g.depth - runLen) / 2);
    for (let fl = 0; fl < g.floors.length; fl++) {
      if (!activeSet.has(fl)) continue;
      const y0 = yOf(fl);
      const fh = g.floors[fl].height;
      const steps = Math.max(6, Math.round(fh / 0.22));
      if (shape === "u_shaped") {
        const half = Math.max(3, Math.floor(steps / 2));
        const hw = sc.width * 0.48;
        const flightLen = Math.max(0.8, runLen - 0.9);
        const tread = flightLen / half;
        const riser = (fh * 0.5) / half;
        for (let i = 0; i < half; i++) {
          parts.push({ kind: "box", ...facadeBox(fr, sx + i * tread, tread + 0.02, y0 + i * riser, riser, 0, hw), material: z.trim, zone: "trim", role: "stair_step", facade: "right", floorIndex: fl, category: "structural", elementId: eid });
        }
        parts.push({ kind: "box", ...facadeBox(fr, sx + flightLen, 0.9, y0 + fh * 0.5 - SLAB, SLAB, 0, sc.width), material: z.trim, zone: "trim", role: "stair_landing", facade: "right", floorIndex: fl, category: "structural", elementId: eid });
        for (let i = 0; i < half; i++) {
          parts.push({ kind: "box", ...facadeBox(fr, sx + flightLen - (i + 1) * tread, tread + 0.02, y0 + fh * 0.5 + i * riser, riser, sc.width - hw, hw), material: z.trim, zone: "trim", role: "stair_step", facade: "right", floorIndex: fl, category: "structural", elementId: eid });
        }
        parts.push({ kind: "box", ...facadeBox(fr, Math.max(0, sx - 0.8), 0.8, y0 + fh - SLAB, SLAB, sc.width - hw, hw), material: z.trim, zone: "trim", role: "stair_landing", facade: "right", floorIndex: fl, category: "structural", elementId: eid });
      } else {
        const tread = runLen / steps;
        const riser = fh / steps;
        const dir = fl % 2 === 0 ? 1 : -1;
        for (let i = 0; i < steps; i++) {
          const stepX = dir > 0 ? sx + i * tread : sx + runLen - (i + 1) * tread;
          parts.push({ kind: "box", ...facadeBox(fr, stepX, tread + 0.02, y0 + i * riser, riser, 0, sc.width), material: z.trim, zone: "trim", role: "stair_step", facade: "right", floorIndex: fl, category: "structural", elementId: eid });
        }
        const lx = dir > 0 ? sx + runLen : sx - 0.9;
        parts.push({ kind: "box", ...facadeBox(fr, Math.max(0, lx), 0.9, y0 + fh - SLAB, SLAB, 0, sc.width), material: z.trim, zone: "trim", role: "stair_landing", facade: "right", floorIndex: fl, category: "structural", elementId: eid });
        parts.push({ kind: "box", ...facadeBox(fr, sx, runLen, y0 + fh * 0.5 + 0.9, 0.05, sc.width - 0.05, 0.05), material: z.railing, zone: "railing", role: "stair_rail", facade: "right", floorIndex: fl, category: "structural", elementId: eid });
      }
    }
  } else {
    // Internal multi-floor staircase inside building world coords (X, Z) supporting straight, L-shaped & U-shaped
    const W = g.width / 2;
    const D = g.depth / 2;
    const sw = Math.min(sc.width, g.width * 0.45);
    const sd = Math.min(sc.depth, g.depth * 0.45);
    let cx = 0;
    let cz = 0;
    if (sc.x != null && sc.z != null) {
      cx = sc.x - W + sw / 2;
      cz = sc.z - D + sd / 2;
    } else {
      if (sc.position.includes("left")) cx = -W + sw / 2 + 0.45;
      else if (sc.position.includes("right")) cx = W - sw / 2 - 0.45;
      if (sc.position.includes("front")) cz = D - sd / 2 - 0.45;
      else if (sc.position.includes("rear")) cz = -D + sd / 2 + 0.45;
    }
    const minZ = cz - sd / 2;
    const minX = cx - sw / 2;
    for (let fl = 0; fl < g.floors.length; fl++) {
      if (!activeSet.has(fl)) continue;
      const y0 = yOf(fl);
      const fh = g.floors[fl].height;
      const totalSteps = Math.max(6, Math.round(fh / 0.22));
      if (shape === "u_shaped") {
        const half = Math.max(3, Math.floor(totalSteps / 2));
        const midLandD = Math.min(1.0, sd * 0.3);
        const flightD = Math.max(0.8, sd - midLandD);
        const tread = flightD / half;
        const riser = (fh * 0.5) / half;
        const fw = sw * 0.46;
        for (let i = 0; i < half; i++) {
          parts.push({ kind: "box", center: [minX + fw / 2, y0 + (i + 0.5) * riser, minZ + (i + 0.5) * tread], size: [fw, riser, tread + 0.02], material: z.trim, zone: "trim", role: "stair_step", floorIndex: fl, category: "structural", elementId: eid });
        }
        parts.push({ kind: "box", center: [cx, y0 + fh * 0.5 - SLAB / 2, minZ + flightD + midLandD / 2], size: [sw, SLAB, midLandD], material: z.trim, zone: "trim", role: "stair_landing", floorIndex: fl, category: "structural", elementId: eid });
        for (let i = 0; i < half; i++) {
          parts.push({ kind: "box", center: [minX + sw - fw / 2, y0 + fh * 0.5 + (i + 0.5) * riser, minZ + flightD - (i + 0.5) * tread], size: [fw, riser, tread + 0.02], material: z.trim, zone: "trim", role: "stair_step", floorIndex: fl, category: "structural", elementId: eid });
        }
        parts.push({ kind: "box", center: [cx, y0 + fh * 0.5 + 0.9, minZ + sd * 0.5], size: [0.04, 0.05, flightD], material: z.railing, zone: "railing", role: "stair_rail", floorIndex: fl, category: "structural", elementId: eid });
      } else if (shape === "l_shaped") {
        const half = Math.max(3, Math.floor(totalSteps / 2));
        const landS = Math.min(sw * 0.48, sd * 0.4, 1.0);
        const f1Len = Math.max(0.8, sd - landS);
        const f2Len = Math.max(0.8, sw - landS);
        const r1 = (fh * 0.5) / half;
        const t1 = f1Len / half;
        const t2 = f2Len / half;
        for (let i = 0; i < half; i++) {
          parts.push({ kind: "box", center: [minX + landS / 2, y0 + (i + 0.5) * r1, minZ + (i + 0.5) * t1], size: [landS, r1, t1 + 0.02], material: z.trim, zone: "trim", role: "stair_step", floorIndex: fl, category: "structural", elementId: eid });
        }
        parts.push({ kind: "box", center: [minX + landS / 2, y0 + fh * 0.5 - SLAB / 2, minZ + f1Len + landS / 2], size: [landS, SLAB, landS], material: z.trim, zone: "trim", role: "stair_landing", floorIndex: fl, category: "structural", elementId: eid });
        for (let i = 0; i < half; i++) {
          parts.push({ kind: "box", center: [minX + landS + (i + 0.5) * t2, y0 + fh * 0.5 + (i + 0.5) * r1, minZ + f1Len + landS / 2], size: [t2 + 0.02, r1, landS], material: z.trim, zone: "trim", role: "stair_step", floorIndex: fl, category: "structural", elementId: eid });
        }
      } else {
        const flightD = Math.max(1.0, sd - 0.8);
        const tread = flightD / totalSteps;
        const riser = fh / totalSteps;
        for (let i = 0; i < totalSteps; i++) {
          parts.push({ kind: "box", center: [cx, y0 + (i + 0.5) * riser, minZ + (i + 0.5) * tread], size: [sw, riser, tread + 0.02], material: z.trim, zone: "trim", role: "stair_step", floorIndex: fl, category: "structural", elementId: eid });
        }
        parts.push({ kind: "box", center: [cx, y0 + fh - SLAB / 2, minZ + flightD + 0.4], size: [sw, SLAB, 0.8], material: z.trim, zone: "trim", role: "stair_landing", floorIndex: fl, category: "structural", elementId: eid });
      }
    }
  }

  // Rooftop headroom / mumty cabin (shown on flat roofs when enabled)
  if (sc.has_headroom !== false && g.roof.type === "flat") {
    const mw = Math.min(sc.width + 0.6, g.width * 0.45);
    const md = Math.min(sc.depth, g.depth * 0.45);
    const mh = 2.4;
    const base = wh + SLAB;
    const W = g.width / 2, D = g.depth / 2;
    let cx = 0, cz = 0;
    if (sc.x != null && sc.z != null) {
      cx = sc.x - W + mw / 2;
      cz = sc.z - D + md / 2;
    } else {
      if (sc.position.includes("left")) cx = -W + mw / 2 + 0.35;
      else if (sc.position.includes("right")) cx = W - mw / 2 - 0.35;
      if (sc.position.includes("front")) cz = D - md / 2 - 0.35;
      else if (sc.position.includes("rear")) cz = -D + md / 2 + 0.35;
      if (sc.position === "external_side") cx = W - mw / 2 - 0.2;
    }
    parts.push({ kind: "box", center: [cx, base + mh / 2, cz], size: [mw, mh, md], material: z.walls_primary, zone: "walls_primary", role: "stair_headroom", elementId: eid });
    parts.push({ kind: "box", center: [cx, base + mh + 0.08, cz], size: [mw + 0.24, 0.16, md + 0.24], material: z.roof, zone: "roof", role: "stair_headroom_roof", elementId: eid });
    parts.push({ kind: "box", center: [cx, base + 1.05, cz + md / 2 + 0.02], size: [Math.min(0.95, mw * 0.5), 2.0, 0.05], material: z.door, zone: "door", role: "door", elementId: eid });
    maxTop = Math.max(maxTop, base + mh + 0.16);
  }
  return maxTop;
}

function pushOrientedBox(
  parts: Part[],
  fr: Frame,
  x: number,
  w: number,
  y: number,
  h: number,
  off: number,
  d: number,
  meta: { material: string; zone?: Zone; role: string; facade?: Facade; elementId?: string; floorIndex?: number; category?: "structural" | "opening" | "decoration" },
) {
  if (Math.abs(fr.u[0]) > 0.999 || Math.abs(fr.u[2]) > 0.999) {
    parts.push({ kind: "box", ...facadeBox(fr, x, w, y, h, off, d), ...meta });
  } else {
    parts.push({
      kind: "mesh",
      positions: orientedBoxTriangles(fr.origin, fr.u, fr.n, x, w, y, h, off, d),
      material: meta.material,
      zone: meta.zone,
      role: meta.role,
      elementId: meta.elementId,
      floorIndex: meta.floorIndex,
      category: meta.category,
    });
  }
}

function floorPlanPolygon(g: StructureGeometry, floorIndex: number): Vec2[] {
  const fl = g.floors[floorIndex];
  if (fl?.footprint_polygon && fl.footprint_polygon.length >= 3) return fl.footprint_polygon;
  if (g.footprint_polygon && g.footprint_polygon.length >= 3) return g.footprint_polygon;
  return [[0, 0], [g.width, 0], [g.width, g.depth], [0, g.depth]];
}

function edgeFrames(polyPlan: Vec2[], W: number, D: number) {
  const worldPoly = normalizePolygon(polyPlan.map(([x, z]) => [x - W / 2, z - D / 2]));
  return worldPoly.map((a, i) => {
    const b = worldPoly[(i + 1) % worldPoly.length];
    const planA: Vec2 = [a[0] + W / 2, a[1] + D / 2];
    const planB: Vec2 = [b[0] + W / 2, b[1] + D / 2];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.max(1e-4, Math.hypot(dx, dz));
    const u: Vec3 = [dx / len, 0, dz / len];
    const n: Vec3 = [-dz / len, 0, dx / len];
    return {
      edgeId: `edge_${i}`,
      a: planA,
      b: planB,
      length: len,
      facade: classifyEdgeFacade(n),
      fr: { origin: [a[0], 0, a[1]] as Vec3, u, n },
    };
  });
}

function polygonalRoofParts(g: StructureGeometry, topPolyPlan: Vec2[], courtyardsWorld: Vec2[][], top: number, parts: Part[], design?: ElevationDesign): number {
  const r = design ? resolveEffectiveRoof(g, design) : g.roof;
  const ro = design?.roof_override;
  const pc = design?.parapet_config;
  const roofCat: "structural" | "decoration" = ro ? "decoration" : "structural";
  const parapetCat: "structural" | "decoration" = pc ? "decoration" : "structural";
  const roofMat = ro?.roof_material ?? "roof_slate_grey";
  const parapetMat = design?.zones.parapet ?? "paint_warm_white";
  const copingMat = pc?.coping_material ?? design?.zones.trim ?? "paint_cool_grey";
  const glassMat = design?.zones.glass ?? "glass_clear";
  const W = g.width;
  const D = g.depth;
  const worldPoly = normalizePolygon(topPolyPlan.map(([x, z]) => [x - W / 2, z - D / 2]));
  if (r.type === "flat") {
    parts.push({
      kind: "mesh",
      positions: extrudePolygonPrism(worldPoly, courtyardsWorld, top, SLAB),
      material: "concrete_exposed",
      zone: "roof",
      role: "roof_slab",
      category: "structural",
    });
    const ph = r.parapet_height;
    if (ph > 0) {
      const pStyle: ParapetStyle = pc?.style ?? "solid";
      const copingCap = Boolean(pc?.coping_cap);
      for (const e of edgeFrames(topPolyPlan, W, D)) {
        if (pc) {
          parapetSegmentParts(parts, e.fr, e.length, top + SLAB, ph, pStyle, parapetMat, copingMat, glassMat, copingCap, e.facade, parapetCat, "zone:parapet");
        } else {
          const t = 0.15;
          pushOrientedBox(parts, e.fr, 0, e.length, top + SLAB, ph, -t, t, {
            material: "paint_warm_white", zone: "parapet", role: "parapet", facade: e.facade, category: "structural",
          });
        }
      }
    }
    return top + SLAB + ph;
  }
  const pitch = (r.pitch_deg * Math.PI) / 180;
  const o = r.overhang;
  const edges = edgeFrames(topPolyPlan, W, D);
  const cx = worldPoly.reduce((s, p) => s + p[0], 0) / worldPoly.length;
  const cz = worldPoly.reduce((s, p) => s + p[1], 0) / worldPoly.length;
  const halfSpan = Math.min(W, D) * 0.45 + o;
  const rise = Math.max(0.4, halfSpan * Math.tan(pitch));
  const apex: Vec3 = [cx, top + rise, cz];
  const pos: number[] = [];
  for (const e of edges) {
    const a: Vec3 = [e.fr.origin[0] + e.fr.n[0] * o, top, e.fr.origin[2] + e.fr.n[2] * o];
    const b: Vec3 = [
      e.fr.origin[0] + e.fr.u[0] * e.length + e.fr.n[0] * o,
      top,
      e.fr.origin[2] + e.fr.u[2] * e.length + e.fr.n[2] * o,
    ];
    tri(pos, a, b, apex);
  }
  parts.push({
    kind: "mesh",
    positions: extrudePolygonPrism(worldPoly, courtyardsWorld, top - 0.04, 0.06),
    material: "concrete_exposed",
    zone: "roof",
    role: "roof_slab",
    category: "structural",
  });
  parts.push({ kind: "mesh", positions: pos, material: roofMat, zone: "roof", role: "roof", category: roofCat, ...(ro ? { elementId: "zone:roof" } : {}) });
  return top + rise;
}

export interface SceneOptions {
  explodeFloors?: number; // vertical m gap between floors for exploded inspection
  showStructural?: boolean; // toggle balconies, porches, pillars, staircases, beams
  hiddenFloors?: number[]; // optional floor indices hidden in 3D viewer
  includeHidden?: boolean; // include facade elements marked visible === false (e.g. optional GLB export)
}

/** Build the renderable scene for a structure + design. */
function exteriorOpeningAssemblyParts(
  parts: Part[],
  fr: Frame,
  ox: number,
  ow: number,
  oy: number,
  oh: number,
  wt: number,
  o: Opening,
  f: Facade,
  frameMat: string,
  trimMat: string,
  doorMat: string,
  glassMat: string,
  plinthMat: string,
) {
  const ft = 0.055;
  const fd = Math.min(wt + 0.02, 0.11);
  const off = -wt * 0.55 - fd * 0.5;
  const common = { facade: f, floorIndex: o.floor, category: "opening" as const, elementId: o.id };
  const push = (
    x: number,
    w: number,
    y: number,
    h: number,
    offVal: number,
    d: number,
    material: string,
    zone: Zone,
    role: string,
  ) => pushOrientedBox(parts, fr, x, w, y, h, offVal, d, { material, zone, role, ...common });

  // Outer perimeter recessed frame
  push(ox, ow, oy + oh - ft, ft, off, fd, frameMat, "window_frames", "frame");
  push(ox, ft, oy, oh, off, fd, frameMat, "window_frames", "frame");
  push(ox + ow - ft, ft, oy, oh, off, fd, frameMat, "window_frames", "frame");

  if (o.type === "door" || o.type === "garage") {
    const leafW = Math.max(0.2, ow - 2 * ft);
    const leafH = Math.max(0.4, oh - ft);
    const leafOff = -wt * 0.52;
    // Recessed paneled timber door leaf + outer stiles/rails relief
    push(ox + ft, leafW, oy, leafH, leafOff, 0.04, doorMat, "door", "door");
    if (o.type === "door" && leafW > 0.45 && leafH > 1.2) {
      const stile = Math.min(0.11, leafW * 0.16);
      push(ox + ft, stile, oy, leafH, leafOff + 0.025, 0.022, doorMat, "door", "door");
      push(ox + ow - ft - stile, stile, oy, leafH, leafOff + 0.025, 0.022, doorMat, "door", "door");
      push(ox + ft + stile, leafW - 2 * stile, oy + leafH * 0.48, 0.08, leafOff + 0.025, 0.022, doorMat, "door", "door");
      // Vertical metallic pull handle on lock stile
      const onRight = !o.swing_direction?.includes("left");
      const hx = onRight ? ox + ow - ft - stile * 0.7 : ox + ft + stile * 0.4;
      push(hx, 0.024, oy + 0.85, 0.42, leafOff + 0.048, 0.028, "metal_ss_brushed", "trim", "door_handle");
    }
    // Overhang drip lintel above door head + entry threshold stone step at floor 0
    push(ox - 0.03, ow + 0.06, oy + oh, 0.042, -0.02, 0.065, trimMat, "trim", "lintel");
    if (o.floor === 0 && o.sill <= 0.05) {
      push(ox - 0.08, ow + 0.16, Math.max(0.01, oy - 0.055), 0.055, 0, 0.2, plinthMat, "plinth", "threshold");
    }
    return;
  }

  // Bottom sill inside frame + projecting architectural stone sill & upper lintel drip edge
  push(ox, ow, oy, ft, off, fd, frameMat, "window_frames", "frame");
  push(ox - 0.035, ow + 0.07, oy - 0.04, 0.045, -0.03, 0.07, trimMat, "trim", "window_sill");
  push(ox - 0.03, ow + 0.06, oy + oh, 0.038, -0.025, 0.06, trimMat, "trim", "lintel");

  // Dark interior backing plane deep inside the reveal so windows show real interior cavity depth
  const iw = Math.max(0.1, ow - 2 * ft);
  const ih = Math.max(0.1, oh - 2 * ft);
  push(ox + ft, iw, oy + ft, ih, -wt * 0.78, 0.014, "paint_charcoal", "window_frames", "window_backing");
  // Physically reflective glazing recessed inside the wall reveal
  push(ox + ft, iw, oy + ft, ih, -wt * 0.52, 0.02, glassMat, "glass", "glass");

  // Crisp inner sash mullions
  if (o.type === "window" || o.type === "opening") {
    const mullion = 0.036;
    const mOff = -wt * 0.56;
    if (ow > 2.1) {
      push(ox + ow / 3 - mullion / 2, mullion, oy + ft, ih, mOff, 0.05, frameMat, "window_frames", "frame");
      push(ox + (2 * ow) / 3 - mullion / 2, mullion, oy + ft, ih, mOff, 0.05, frameMat, "window_frames", "frame");
    } else if (ow > 1.05) {
      push(ox + ow / 2 - mullion / 2, mullion, oy + ft, ih, mOff, 0.05, frameMat, "window_frames", "frame");
    }
    if (oh >= 1.5) {
      push(ox + ft, iw, oy + oh * 0.68, mullion, mOff, 0.05, frameMat, "window_frames", "frame");
    }
  }
}

export function buildScene(g: StructureGeometry, design: ElevationDesign = neutralDesign(), opts: SceneOptions = {}): SceneModel {
  const parts: Part[] = [];
  const lights: LightSpec[] = [];
  const z = design.zones;
  const matFor = (zone: Zone, facade?: Facade) => (facade ? design.facade_zones?.[facade]?.[zone] : undefined) ?? z[zone];
  const W = g.width;
  const D = g.depth;
  const explode = Math.max(0, opts.explodeFloors ?? 0);
  const showStruct = opts.showStructural !== false;
  const hiddenSet = new Set(opts.hiddenFloors ?? []);
  const isFloorVisible = (idx: number) => !hiddenSet.has(idx);
  const yOf = (floorIdx: number) => floorBase(g, floorIdx) + floorIdx * explode;
  const roofShift = explode > 0 ? g.floors.length * explode : 0;
  const wh = wallHeight(g) + roofShift;
  const wt = g.wall_thickness ?? WALL_THICKNESS;
  const courtyardsWorld: Vec2[][] = (g.courtyards ?? []).map((c) => normalizePolygon(c.map(([x, zz]) => [x - W / 2, zz - D / 2])));
  const basePoly = floorPlanPolygon(g, 0);
  const basePolyWorld = normalizePolygon(basePoly.map(([x, zz]) => [x - W / 2, zz - D / 2]));
  const baseIsRect = isAxisAlignedRectangle(basePoly, W, D) && courtyardsWorld.length === 0;

  // Foundation footing apron (ground contact at y = 0..0.06 m) + Plinth masonry
  const foundationH = g.plinth_height > 0.08 ? 0.06 : Math.max(0.06, g.plinth_height || 0.06);
  if (baseIsRect) {
    parts.push({ kind: "box", center: [0, foundationH / 2, 0], size: [W + 0.34, foundationH, D + 0.34], material: "concrete_exposed", zone: "plinth", role: "foundation", category: "structural" });
    if (g.plinth_height > foundationH + 0.01) {
      const plinthBodyH = g.plinth_height - foundationH;
      parts.push({ kind: "box", center: [0, foundationH + plinthBodyH / 2, 0], size: [W + 0.1, plinthBodyH, D + 0.1], material: z.plinth, zone: "plinth", role: "plinth", category: "structural" });
    }
  } else {
    parts.push({ kind: "mesh", positions: extrudePolygonPrism(basePolyWorld, courtyardsWorld, 0, foundationH), material: "concrete_exposed", zone: "plinth", role: "foundation", category: "structural" });
    if (g.plinth_height > foundationH + 0.01) {
      parts.push({ kind: "mesh", positions: extrudePolygonPrism(basePolyWorld, courtyardsWorld, foundationH, g.plinth_height - foundationH), material: z.plinth, zone: "plinth", role: "plinth", category: "structural" });
    }
  }

  const extWalls = (g.walls ?? []).filter((w_i) => w_i.kind === "exterior");
  const extWallIds = new Set(extWalls.map((w_i) => w_i.id));
  const isExteriorOpening = (o: (typeof g.openings)[number]) => !o.wall_id || extWallIds.has(o.wall_id);
  const matchExtWallId = (flIdx: number, ax: number, az: number, bx: number, bz: number): string | undefined => {
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    let best: string | undefined;
    let bestD = 0.6;
    for (const w_i of extWalls) {
      if (w_i.floor !== flIdx) continue;
      const wmx = (w_i.x1 + w_i.x2) / 2;
      const wmz = (w_i.z1 + w_i.z2) / 2;
      const dist = Math.hypot(wmx - mx, wmz - mz);
      if (dist < bestD) {
        bestD = dist;
        best = w_i.id;
      }
    }
    return best;
  };
  const facadeExtEndpoints = (f: Facade): [number, number, number, number] => {
    if (f === "front") return [0, D, W, D];
    if (f === "rear") return [W, 0, 0, 0];
    if (f === "left") return [0, 0, 0, D];
    return [W, D, W, 0];
  };

  const isFloorConstructed = (fl: StructureGeometry["floors"][number]) =>
    fl.index === 0
    || fl.plan_verified !== false
    || Boolean(fl.footprint_polygon && fl.footprint_polygon.length >= 3)
    || g.openings.some((o) => o.floor === fl.index)
    || (g.walls ?? []).some((w_i) => w_i.floor === fl.index)
    || (g.balconies ?? []).some((b) => b.floor === fl.index);
  const constructedFloors = g.floors.filter(isFloorConstructed);
  const topConstructedFloor = constructedFloors[constructedFloors.length - 1] ?? g.floors[0];
  const constructedRoofShift = explode > 0 ? constructedFloors.length * explode : 0;
  const constructedWh = (constructedFloors.length === g.floors.length
    ? wallHeight(g)
    : (topConstructedFloor ? floorBase(g, topConstructedFloor.index) + topConstructedFloor.height : wallHeight(g))
  ) + constructedRoofShift;

  // Per-floor exterior walls (supports uniform rectangle OR irregular / stepped per-floor footprints)
  const anyFloorIrregular = constructedFloors.some((fl) => !isAxisAlignedRectangle(floorPlanPolygon(g, fl.index), W, D)) || courtyardsWorld.length > 0;
  if (!anyFloorIrregular) {
    const facades: Facade[] = ["front", "rear", "left", "right"];
    for (const f of facades) {
      const fr = facadeFrame(g, f);
      const L = facadeLength(g, f);
      const inset = f === "left" || f === "right" ? wt : 0;
      const [fx1, fz1, fx2, fz2] = facadeExtEndpoints(f);
      for (const fl of constructedFloors) {
        if (!isFloorVisible(fl.index)) continue;
        const y0 = yOf(fl.index);
        const wallEid = matchExtWallId(fl.index, fx1, fz1, fx2, fz2);
        const holes = g.openings
          .filter((o) => o.facade === f && o.floor === fl.index && isExteriorOpening(o))
          .map((o) => ({ x: o.x, w: o.width, y: y0 + o.sill, h: o.height }));
        const pieces = subtractRects({ x: inset, w: L - 2 * inset, y: y0, h: fl.height }, holes);
        const zone: Zone = fl.index === 0 && constructedFloors.length > 1 ? "walls_secondary" : "walls_primary";
        for (const p of pieces) {
          parts.push({ kind: "box", ...facadeBox(fr, p.x, p.w, p.y, p.h, -wt, wt), material: matFor(zone, f), zone, role: "wall", facade: f, floorIndex: fl.index, category: "structural", ...(wallEid ? { elementId: wallEid } : {}) });
        }
        if (showStruct && fl.height > 1.0) {
          const beamPieces = subtractRects({ x: inset, w: L - 2 * inset, y: y0 + fl.height - 0.1, h: 0.1 }, holes);
          for (const bp of beamPieces) {
            parts.push({ kind: "box", ...facadeBox(fr, bp.x, bp.w, bp.y, bp.h, -(wt - 0.03), wt - 0.06), material: "concrete_exposed", role: "beam", facade: f, floorIndex: fl.index, category: "structural" });
          }
        }
      }
      for (const o of g.openings.filter((op) => op.facade === f && isExteriorOpening(op) && op.floor <= (topConstructedFloor?.index ?? 0) && isFloorVisible(op.floor))) {
        exteriorOpeningAssemblyParts(
          parts, fr, o.x, o.width, yOf(o.floor) + o.sill, o.height, wt, o, f,
          matFor("window_frames", f), matFor("trim", f), matFor("door", f), matFor("glass", f), matFor("plinth", f),
        );
      }
      for (const fl of constructedFloors) {
        if (fl.index === 0 || !isFloorVisible(fl.index)) continue;
        const y = yOf(fl.index);
        parts.push({ kind: "box", ...facadeBox(fr, 0, L, y - SLAB / 2, SLAB, 0, 0.02), material: matFor("trim", f), zone: "trim", role: "slab_edge", facade: f, floorIndex: fl.index, category: "structural" });
      }
    }
    for (const fl of constructedFloors) {
      if (!isFloorVisible(fl.index)) continue;
      if (fl.index === 0) {
        parts.push({ kind: "box", center: [0, Math.max(0.02, yOf(0) - SLAB / 2), 0], size: [W - 0.02, Math.min(SLAB, Math.max(0.04, yOf(0))), D - 0.02], material: "concrete_exposed", role: "slab", floorIndex: 0, category: "structural" });
        continue;
      }
      parts.push({ kind: "box", center: [0, yOf(fl.index) - SLAB / 2, 0], size: [W - 0.02, SLAB, D - 0.02], material: "concrete_exposed", role: "slab", floorIndex: fl.index, category: "structural" });
    }
  } else {
    for (const fl of constructedFloors) {
      if (!isFloorVisible(fl.index)) continue;
      const y0 = yOf(fl.index);
      const flPoly = floorPlanPolygon(g, fl.index);
      const flEdges = edgeFrames(flPoly, W, D);
      const zone: Zone = fl.index === 0 && constructedFloors.length > 1 ? "walls_secondary" : "walls_primary";

      // Assign floor openings to matching perimeter edges (either wall_id match or facade spatial match)
      const edgeHoles = new Map<string, { x: number; w: number; y: number; h: number; orig: (typeof g.openings)[number] }[]>();
      for (const e of flEdges) edgeHoles.set(e.edgeId, []);
      for (const o of g.openings.filter((op) => op.floor === fl.index && isExteriorOpening(op))) {
        const candidates = flEdges.filter((e) => e.facade === o.facade);
        const chosen =
          (o.wall_id ? flEdges.find((e) => matchExtWallId(fl.index, e.a[0], e.a[1], e.b[0], e.b[1]) === o.wall_id) : undefined) ??
          candidates.find((e) => {
            if (o.facade === "front") return o.x >= Math.min(e.a[0], e.b[0]) - 0.25 && o.x + o.width <= Math.max(e.a[0], e.b[0]) + 0.25;
            if (o.facade === "rear") return W - (o.x + o.width) >= Math.min(e.a[0], e.b[0]) - 0.25 && W - o.x <= Math.max(e.a[0], e.b[0]) + 0.25;
            if (o.facade === "left") return o.x >= Math.min(e.a[1], e.b[1]) - 0.25 && o.x + o.width <= Math.max(e.a[1], e.b[1]) + 0.25;
            return D - (o.x + o.width) >= Math.min(e.a[1], e.b[1]) - 0.25 && D - o.x <= Math.max(e.a[1], e.b[1]) + 0.25;
          }) ?? candidates.sort((p, q) => q.length - p.length)[0] ?? flEdges[0];
        if (!chosen) continue;
        let lx = o.x;
        if (o.facade === "front") lx = o.x - Math.min(chosen.a[0], chosen.b[0]);
        else if (o.facade === "rear") lx = Math.max(chosen.a[0], chosen.b[0]) - (W - o.x);
        else if (o.facade === "left") lx = o.x - Math.min(chosen.a[1], chosen.b[1]);
        else if (o.facade === "right") lx = Math.max(chosen.a[1], chosen.b[1]) - (D - o.x);
        const ow = Math.min(o.width, Math.max(0.25, chosen.length - 0.1));
        const clampedX = Math.max(0.05, Math.min(chosen.length - ow - 0.05, lx));
        if (clampedX >= 0 && clampedX + ow <= chosen.length + 1e-4) {
          edgeHoles.get(chosen.edgeId)!.push({ x: clampedX, w: ow, y: y0 + o.sill, h: o.height, orig: o });
        }
      }

      for (const e of flEdges) {
        const holes = edgeHoles.get(e.edgeId)!;
        const wallEid = matchExtWallId(fl.index, e.a[0], e.a[1], e.b[0], e.b[1]);
        const pieces = subtractRects(
          { x: 0, w: e.length, y: y0, h: fl.height },
          holes.map(({ x, w, y, h }) => ({ x, w, y, h })),
        );
        for (const p of pieces) {
          pushOrientedBox(parts, e.fr, p.x, p.w, p.y, p.h, -wt, wt, { material: matFor(zone, e.facade), zone, role: "wall", facade: e.facade, floorIndex: fl.index, category: "structural", ...(wallEid ? { elementId: wallEid } : {}) });
        }
        if (showStruct && fl.height > 1.0) {
          const beamPieces = subtractRects({ x: 0, w: e.length, y: y0 + fl.height - 0.1, h: 0.1 }, holes.map(({ x, w, y, h }) => ({ x, w, y, h })));
          for (const bp of beamPieces) {
            pushOrientedBox(parts, e.fr, bp.x, bp.w, bp.y, bp.h, -(wt - 0.03), wt - 0.06, { material: "concrete_exposed", role: "beam", facade: e.facade, floorIndex: fl.index, category: "structural" });
          }
        }
        for (const h of holes) {
          exteriorOpeningAssemblyParts(
            parts, e.fr, h.x, h.w, h.y, h.h, wt, h.orig, e.facade,
            matFor("window_frames", e.facade), matFor("trim", e.facade), matFor("door", e.facade), matFor("glass", e.facade), matFor("plinth", e.facade),
          );
        }
      }
      // Render courtyard perimeter walls if courtyards exist
      for (const cw of courtyardsWorld) {
        for (let i = 0; i < cw.length; i++) {
          const a = cw[i], b = cw[(i + 1) % cw.length];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const len = Math.max(1e-4, Math.hypot(dx, dz));
          const u: Vec3 = [dx / len, 0, dz / len];
          const n: Vec3 = [dz / len, 0, -dx / len];
          pushOrientedBox(parts, { origin: [a[0], 0, a[1]], u, n }, 0, len, y0, fl.height, 0, wt, {
            material: z[zone], zone, role: "courtyard_wall", floorIndex: fl.index, category: "structural",
          });
        }
      }
      if (fl.index > 0) {
        const flPolyWorld = normalizePolygon(flPoly.map(([px, pz]) => [px - W / 2, pz - D / 2]));
        parts.push({
          kind: "mesh",
          positions: extrudePolygonPrism(flPolyWorld, courtyardsWorld, y0 - SLAB, SLAB),
          material: "concrete_exposed",
          role: "slab",
          floorIndex: fl.index,
          category: "structural",
        });
      }
    }
  }

  // Explicit interior and projection walls (from floor plans / designer edits)
  for (const wseg of g.walls ?? []) {
    if (wseg.kind === "exterior") continue;
    if (!isFloorVisible(wseg.floor)) continue;
    const fl = g.floors[wseg.floor];
    if (!fl) continue;
    const y0 = yOf(wseg.floor);
    const whSeg = wseg.height ?? fl.height;
    const ax = wseg.x1 - W / 2, az = wseg.z1 - D / 2;
    const bx = wseg.x2 - W / 2, bz = wseg.z2 - D / 2;
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) continue;
    const u: Vec3 = [dx / len, 0, dz / len];
    const n: Vec3 = [-dz / len, 0, dx / len];
    const fr: Frame = { origin: [ax, 0, az], u, n };
    const holes = g.openings
      .filter((o) => o.wall_id === wseg.id && o.floor === wseg.floor)
      .map((o) => ({ x: Math.min(o.x, len - 0.1), w: Math.min(o.width, len), y: y0 + o.sill, h: o.height }));
    const pieces = subtractRects({ x: 0, w: len, y: y0, h: whSeg }, holes);
    for (const p of pieces) {
      pushOrientedBox(parts, fr, p.x, p.w, p.y, p.h, -wseg.thickness / 2, wseg.thickness, {
        material: z.walls_primary, zone: "walls_primary", role: wseg.kind === "interior" ? "interior_wall" : "wall", floorIndex: wseg.floor, category: "structural", elementId: wseg.id,
      });
    }
    for (const o of g.openings.filter((op) => op.wall_id === wseg.id && op.floor === wseg.floor)) {
      const y = y0 + o.sill;
      const ox = Math.min(o.x, len - 0.2);
      const ow = Math.min(o.width, len);
      const ft = 0.05;
      pushOrientedBox(parts, fr, ox, ow, y + o.height - ft, ft, -0.04, 0.08, { material: z.window_frames, zone: "window_frames", role: "frame", floorIndex: o.floor, category: "opening", elementId: o.id });
      if (o.type === "door" || o.type === "garage") {
        pushOrientedBox(parts, fr, ox, ow, y, o.height - ft, -0.025, 0.05, {
          material: z.door, zone: "door", role: "door", floorIndex: o.floor, category: "opening", elementId: o.id,
        });
      } else {
        pushOrientedBox(parts, fr, ox, ow, y, ft, -0.04, 0.08, { material: z.window_frames, zone: "window_frames", role: "frame", floorIndex: o.floor, category: "opening", elementId: o.id });
        pushOrientedBox(parts, fr, ox + ft, Math.max(0.1, ow - 2 * ft), y + ft, Math.max(0.1, o.height - 2 * ft), -0.01, 0.02, { material: z.glass, zone: "glass", role: "glass", floorIndex: o.floor, category: "opening", elementId: o.id });
      }
    }
  }

  // Structural elements (balconies, porches, pillars)
  if (showStruct) {
    for (const b of g.balconies) {
      if (!isFloorVisible(b.floor)) continue;
      const fr = facadeFrame(g, b.facade);
      const y = yOf(b.floor);
      const isRecessed = b.kind === "recessed";
      const offStart = isRecessed ? -b.depth : 0;
      parts.push({ kind: "box", ...facadeBox(fr, b.x, b.width, y - SLAB, SLAB, offStart, b.depth), material: z.trim, zone: "trim", role: "balcony_slab", facade: b.facade, floorIndex: b.floor, category: "structural", elementId: b.id });
      const railStyle = design.parapet_config?.terrace_railing_style ?? design.balcony_style;
      const railMat = design.parapet_config?.terrace_railing_material ?? z.railing;
      railing(parts, fr, b.x, b.width, y, b.depth, railStyle, railMat, z.walls_primary, offStart, b.id);
      if (b.has_supports && !isRecessed) {
        const supH = y - SLAB - g.plinth_height;
        if (supH > 0.4) {
          for (const px of [b.x + 0.08, b.x + b.width - 0.33]) {
            pillarParts(parts, fr, px, 0.25, g.plinth_height, supH, b.depth - 0.3, 0.25, "square", z.walls_primary, z.trim, b.id);
          }
        }
      }
    }

    for (const p of g.porches ?? []) {
      if (!isFloorVisible(0)) continue;
      porchParts(parts, g, p, z.walls_primary, z.trim, z.plinth, z.roof);
    }

    for (const p of g.pillars ?? []) {
      const fr = facadeFrame(g, p.facade);
      const targetFloors = p.align_floors ? g.floors.filter((f) => f.index >= p.floor) : [g.floors[p.floor]].filter(Boolean);
      for (const flItem of targetFloors) {
        if (!isFloorVisible(flItem.index)) continue;
        const y = yOf(flItem.index);
        const h = (!p.align_floors && p.height) ? p.height : flItem.height;
        pillarParts(parts, fr, p.x, p.width, y, h, p.offset, p.depth, p.style, z.walls_primary, z.trim, p.id);
      }
    }
  }

  // Design elements (respect visibility toggle unless includeHidden is requested)
  for (const el of design.elements) {
    if (opts.includeHidden || el.visible !== false) elementParts(g, el, parts, lights, design);
  }

  const topPoly = floorPlanPolygon(g, topConstructedFloor ? topConstructedFloor.index : g.floors.length - 1);
  const topIsRect = isAxisAlignedRectangle(topPoly, W, D) && courtyardsWorld.length === 0;
  let top = topIsRect ? roofParts(g, constructedWh, parts, design) : polygonalRoofParts(g, topPoly, courtyardsWorld, constructedWh, parts, design);
  if (showStruct && g.staircase) {
    top = Math.max(top, staircaseParts(parts, g, g.staircase, z, constructedWh, yOf, constructedFloors.filter((cf) => isFloorVisible(cf.index)).map((cf) => cf.index)));
  }
  // Apply zone + per-facade materials to default roof/parapet parts unless explicitly overridden in ElevationDesign.
  for (const p of parts) {
    if (p.role === "roof" && design.roof_override?.roof_material) continue;
    if (p.role === "parapet") {
      if (p.zone === "trim" && design.parapet_config?.coping_material) continue;
      if (
        (design.parapet_config?.style === "glass_railing" || design.parapet_config?.terrace_railing_material) &&
        (p.zone === "glass" || p.zone === "trim")
      ) {
        continue;
      }
    }
    if (p.role === "roof" || p.role === "parapet" || p.role === "gable_wall" || p.role === "shed_wall") {
      p.material = matFor(p.zone as Zone, p.kind === "box" ? p.facade : undefined);
    }
  }

  if (design.lighting.facade_uplights) {
    const fr = facadeFrame(g, "front");
    const n = Math.max(2, Math.round(g.width / 3));
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) * g.width) / n;
      const pos = facadeBox(fr, x, 0.01, 0.05, 0.01, 0.4, 0.01).center;
      const tgt = facadeBox(fr, x, 0.01, wh, 0.01, 0, 0.01).center;
      lights.push({ type: "spot", position: pos, target: tgt, colorK: design.lighting.color_temperature_k, intensity: design.lighting.intensity });
    }
  }

  const maxOut = Math.max(
    0.5,
    design.roof_override?.overhang_m ?? g.roof.overhang,
    ...g.balconies.map((b) => b.depth),
    ...(g.porches ?? []).map((p) => p.depth + (p.has_steps ? 1.2 : 0.2)),
    ...(g.pillars ?? []).map((p) => p.offset + p.depth),
    ...(g.staircase?.external || g.staircase?.position === "external_side" ? [g.staircase.width + 0.2] : []),
    ...design.elements.filter((e) => opts.includeHidden || e.visible !== false).map((e) => e.depth),
  );
  return {
    parts,
    lights,
    bounds: { min: [-W / 2 - maxOut, 0, -D / 2 - maxOut], max: [W / 2 + maxOut, top, D / 2 + maxOut] },
    dimensions: { width: W, depth: D, wallHeight: constructedWh, totalHeight: top },
    site: resolveSiteBounds(g),
  };
}

/** Kelvin to approximate RGB hex (for light colours). */
export function kelvinToHex(k: number): string {
  const t = k / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.47 * Math.log(t) - 161.12;
    b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  } else {
    r = 329.7 * Math.pow(t - 60, -0.1332);
    g = 288.12 * Math.pow(t - 60, -0.0755);
    b = 255;
  }
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

// ------------------------------------------------------------------ client-side design verification
// Mirrors backend app/services/elevation_engine.verify_design so editors get instant feedback.
// The server re-validates every saved version.
export const OPAQUE_ELEMENT_TYPES = new Set([
  "cladding_panel",
  "pilaster",
  "band",
  "feature_wall",
  "corner_pilaster",
  "green_wall",
  "nameplate_plaque",
  "wall_sconce",
  "ac_louver_screen",
  "gate_pillar_lamp",
]);

export interface FacadeRect {
  x: number;
  w: number;
  y: number;
  h: number;
  label?: string;
}

function rectsOverlap(a: FacadeRect, b: FacadeRect): boolean {
  return a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;
}

export function openingRects(g: StructureGeometry, facade: Facade): FacadeRect[] {
  return g.openings
    .filter((o) => o.facade === facade)
    .map((o) => ({ x: o.x, w: o.width, y: floorBase(g, o.floor) + o.sill, h: o.height, label: `${o.type} (floor ${o.floor})` }));
}

export function structuralRects(g: StructureGeometry, facade: Facade): FacadeRect[] {
  const out: FacadeRect[] = [];
  for (const p of g.porches ?? []) {
    if (p.facade === facade) {
      out.push({ x: p.x, w: p.width, y: g.plinth_height, h: p.height ?? g.floors[0]?.height ?? 3.0, label: "porch" });
    }
  }
  for (const pl of g.pillars ?? []) {
    if (pl.facade === facade && pl.offset < 0.35) {
      out.push({ x: pl.x, w: pl.width, y: floorBase(g, pl.floor), h: pl.height ?? g.floors[pl.floor]?.height ?? 3.0, label: "pillar" });
    }
  }
  return out;
}

export function freeStrips(
  g: StructureGeometry,
  facade: Facade,
  y0: number,
  y1: number,
  margin = 0.2,
  minW = 0.6,
): [number, number][] {
  const L = facadeLength(g, facade);
  const blocked: [number, number][] = [];
  for (const r of [...openingRects(g, facade), ...structuralRects(g, facade)]) {
    if (r.y < y1 && y0 < r.y + r.h) {
      blocked.push([Math.max(0, r.x - margin), Math.min(L, r.x + r.w + margin)]);
    }
  }
  for (const b of g.balconies.filter((x) => x.facade === facade)) {
    const by = floorBase(g, b.floor) - 0.2;
    if (by < y1 && y0 < by + 1.3) {
      blocked.push([Math.max(0, b.x - margin), Math.min(L, b.x + b.width + margin)]);
    }
  }
  blocked.sort((a, b) => a[0] - b[0]);
  const strips: [number, number][] = [];
  let cur = 0;
  for (const [a, b] of blocked) {
    if (a > cur) strips.push([cur, a]);
    cur = Math.max(cur, b);
  }
  if (cur < L) strips.push([cur, L]);
  return strips
    .map(([a, b]): [number, number] => [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000])
    .filter(([a, b]) => b - a >= minW);
}

export function checkElementClearance(
  g: StructureGeometry,
  el: DesignElement,
): { valid: boolean; reason?: string; nearestFreeStrip?: [number, number] | null } {
  const L = facadeLength(g, el.facade);
  const maxY = wallHeight(g) + g.roof.parapet_height + 3;
  if (el.width <= 0 || el.height <= 0) return { valid: false, reason: `${el.id}: width and height must be positive` };
  if (el.x < -1e-4 || el.x + el.width > L + 1e-3) {
    return { valid: false, reason: `${el.id}: extends beyond ${el.facade} facade (${L.toFixed(2)} m)` };
  }
  if (el.y < -1e-4 || el.y + el.height > maxY + 1e-3) {
    return { valid: false, reason: `${el.id}: exceeds maximum roof height (${maxY.toFixed(2)} m)` };
  }
  if (OPAQUE_ELEMENT_TYPES.has(el.type)) {
    const r: FacadeRect = { x: el.x, w: el.width, y: el.y, h: el.height };
    const hit = [...openingRects(g, el.facade), ...structuralRects(g, el.facade)].find((b) => rectsOverlap(r, b));
    if (hit) {
      const strips = freeStrips(g, el.facade, el.y, el.y + el.height, 0.15, 0.25);
      const nearest = strips.sort(
        (a, b) => Math.abs((a[0] + a[1]) / 2 - (el.x + el.width / 2)) - Math.abs((b[0] + b[1]) / 2 - (el.x + el.width / 2)),
      )[0] ?? null;
      return {
        valid: false,
        reason: `${el.id}: ${el.type.replace("_", " ")} overlaps protected ${hit.label ?? "opening"}`,
        nearestFreeStrip: nearest,
      };
    }
  }
  return { valid: true };
}

export function clampElementToClearance(g: StructureGeometry, el: DesignElement): DesignElement {
  const L = facadeLength(g, el.facade);
  const clampedW = Math.min(el.width, Math.max(0.2, L));
  let clampedX = Math.max(0, Math.min(L - clampedW, el.x));
  const candidate: DesignElement = { ...el, x: Math.round(clampedX * 1000) / 1000, width: Math.round(clampedW * 1000) / 1000 };
  const check = checkElementClearance(g, candidate);
  if (check.valid || !check.nearestFreeStrip) return candidate;
  const [sa, sb] = check.nearestFreeStrip;
  const span = sb - sa;
  const fitW = Math.min(candidate.width, Math.max(0.2, span));
  clampedX = Math.max(sa, Math.min(sb - fitW, candidate.x));
  return { ...candidate, x: Math.round(clampedX * 1000) / 1000, width: Math.round(fitW * 1000) / 1000 };
}

export function checkDesign(g: StructureGeometry, design: ElevationDesign): string[] {
  const problems: string[] = [];
  const parapetH = design.parapet_config?.height_m ?? g.roof.parapet_height;
  const maxY = wallHeight(g) + parapetH + 3;
  for (const el of design.elements) {
    const L = facadeLength(g, el.facade);
    if (el.x < 0 || el.x + el.width > L + 1e-3) problems.push(`${el.id}: extends beyond the ${el.facade} facade (${L.toFixed(2)} m)`);
    if (el.y + el.height > maxY + 1e-3) problems.push(`${el.id}: taller than the building allows`);
    if (el.width <= 0 || el.height <= 0) problems.push(`${el.id}: size must be positive`);
    if (el.visible === false) continue;
    if (OPAQUE_ELEMENT_TYPES.has(el.type)) {
      const r: FacadeRect = { x: el.x, w: el.width, y: el.y, h: el.height };
      for (const o of openingRects(g, el.facade)) {
        if (rectsOverlap(r, o)) {
          problems.push(`${el.id}: ${el.type.replace("_", " ")} would cover a confirmed ${o.label ?? "opening"}`);
          break;
        }
      }
      for (const s of structuralRects(g, el.facade)) {
        if (rectsOverlap(r, s)) {
          problems.push(`${el.id}: ${el.type.replace("_", " ")} would cover a confirmed ${s.label ?? "structural element"}`);
          break;
        }
      }
    }
  }
  return problems;
}
