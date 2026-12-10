// Parametric Building Geometry Engine & Quantitative Structural Validator (R2.3).
// Provides deterministic metric sanity checks, opening collision checks, self-intersecting
// polygon guards, and verified vs inferred vs unknown provenance metrics.

import { structureToHomeScene, type HomeScene } from "./home-scene";
import { buildScene, facadeLength, neutralDesign, wallHeight, type SceneModel, type SceneOptions } from "./model";
import { polygonArea, polygonPerimeter, type Vec2 } from "./polygon";
import type { ElevationDesign, Opening, Provenance, StructureGeometry } from "./types";

export interface GeometryIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  elementId?: string;
}

export interface GeometryMetrics {
  footprintAreaM2: number;
  perimeterM: number;
  totalFloorHeightM: number;
  constructedHeightM: number;
  exteriorWallGrossAreaM2: number;
  openingAreaM2: number;
  netWallAreaM2: number;
  windowToWallRatio: number;
  totalVolumeM3: number;
  verifiedCount: number;
  inferredCount: number;
  unknownCount: number;
  constructedFloors: number[];
  unverifiedFloors: number[];
}

export interface GeometryValidationResult {
  valid: boolean;
  issues: GeometryIssue[];
  metrics: GeometryMetrics;
}

function orient2d(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsIntersectProper(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  const o1 = orient2d(a1, a2, b1);
  const o2 = orient2d(a1, a2, b2);
  const o3 = orient2d(b1, b2, a1);
  const o4 = orient2d(b1, b2, a2);
  return o1 * o2 < -1e-6 && o3 * o4 < -1e-6;
}

export function hasSelfIntersectingPolygon(pts: Vec2[]): boolean {
  const n = pts.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a1 = pts[i];
    const a2 = pts[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent wraparound vertices share endpoint
      const b1 = pts[j];
      const b2 = pts[(j + 1) % n];
      if (segmentsIntersectProper(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

function isVerifiedProv(p?: Provenance): boolean {
  return p === "user_confirmed" || p === "measured" || p === "model_import";
}

export function openingsOverlap(a: Opening, b: Opening, toleranceM = 0.02): boolean {
  if (a.floor !== b.floor) return false;
  if ((a.wall_id ?? a.facade) !== (b.wall_id ?? b.facade)) return false;
  const overlapX = a.x < b.x + b.width - toleranceM && b.x < a.x + a.width - toleranceM;
  const overlapY = a.sill < b.sill + b.height - toleranceM && b.sill < a.sill + a.height - toleranceM;
  return overlapX && overlapY;
}

export function findOpeningOverlaps(openings: Opening[], candidate: Opening, toleranceM = 0.02): Opening[] {
  return openings.filter((other) => other.id !== candidate.id && openingsOverlap(candidate, other, toleranceM));
}

export function getOverlappingOpeningPairs(openings: Opening[], toleranceM = 0.02): [Opening, Opening][] {
  const opGroups = new Map<string, Opening[]>();
  for (const o of openings) {
    const gk = `${o.floor}|${o.wall_id ?? o.facade}`;
    const list = opGroups.get(gk) ?? [];
    list.push(o);
    opGroups.set(gk, list);
  }
  const pairs: [Opening, Opening][] = [];
  for (const list of opGroups.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (openingsOverlap(list[i], list[j], toleranceM)) {
          pairs.push([list[i], list[j]]);
        }
      }
    }
  }
  return pairs;
}

export function validateParametricGeometry(g: StructureGeometry): GeometryValidationResult {
  const issues: GeometryIssue[] = [];
  const wt = g.wall_thickness ?? 0.23;

  if (g.width_known !== false && !(g.width >= 2 && g.width <= 200)) {
    issues.push({ severity: "error", code: "invalid_width", message: `Width (${g.width} m) must be between 2 and 200 m.` });
  }
  if (g.depth_known !== false && !(g.depth >= 2 && g.depth <= 200)) {
    issues.push({ severity: "error", code: "invalid_depth", message: `Depth (${g.depth} m) must be between 2 and 200 m.` });
  }
  if (!(wt >= 0.08 && wt <= 1.2)) {
    issues.push({ severity: "error", code: "invalid_wall_thickness", message: `Wall thickness (${wt} m) must be between 0.08 and 1.2 m.` });
  }
  if (!g.floors.length) {
    issues.push({ severity: "error", code: "missing_floors", message: "At least one floor is required." });
  }

  g.floors.forEach((fl, expectedIdx) => {
    if (fl.index !== expectedIdx) {
      issues.push({ severity: "error", code: "non_contiguous_floor_index", message: `Floor index ${fl.index} expected ${expectedIdx}.` });
    }
    if (!(fl.height > 1.8 && fl.height <= 12)) {
      issues.push({ severity: "error", code: "invalid_floor_height", message: `Floor ${fl.index} height (${fl.height} m) must be within 1.8–12 m.` });
    }
  });

  const outerPoly: Vec2[] = g.footprint_polygon?.length
    ? g.footprint_polygon
    : [[0, g.depth], [g.width, g.depth], [g.width, 0], [0, 0]];
  const holeArea = (g.courtyards ?? []).reduce((acc, c) => acc + polygonArea(c), 0);
  const rawArea = polygonArea(outerPoly);
  const footprintAreaM2 = Math.max(0, Math.round((rawArea - holeArea) * 1000) / 1000);
  const perimeterM = Math.round(polygonPerimeter(outerPoly) * 1000) / 1000;

  if (g.footprint_polygon?.length) {
    if (g.footprint_polygon.length < 3) {
      issues.push({ severity: "error", code: "invalid_footprint", message: "Footprint polygon must have at least 3 vertices." });
    } else if (hasSelfIntersectingPolygon(g.footprint_polygon)) {
      issues.push({ severity: "error", code: "self_intersecting_footprint", message: "Footprint polygon edges self-intersect." });
    } else if (footprintAreaM2 < 1.0) {
      issues.push({ severity: "error", code: "degenerate_footprint", message: `Net footprint area (${footprintAreaM2} m²) is too small.` });
    }
  }

  // Walls sanity
  const wallsById = new Map<string, (NonNullable<StructureGeometry["walls"]>)[number]>();
  for (const w of g.walls ?? []) {
    wallsById.set(w.id, w);
    const len = Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
    if (len < 0.05) {
      issues.push({ severity: "warning", code: "degenerate_wall", message: `Wall ${w.id} is shorter than 5 cm.`, elementId: w.id });
    }
    if (w.floor < 0 || w.floor >= g.floors.length) {
      issues.push({ severity: "error", code: "wall_invalid_floor", message: `Wall ${w.id} references non-existent floor ${w.floor}.`, elementId: w.id });
    }
  }

  // Opening containment and pairwise collision check per (floor, facade, wall_id)
  let openingAreaM2 = 0;
  for (const o of g.openings) {
    openingAreaM2 += o.width * o.height;
    if (o.floor < 0 || o.floor >= g.floors.length) {
      issues.push({ severity: "error", code: "opening_invalid_floor", message: `Opening ${o.id} references invalid floor ${o.floor}.`, elementId: o.id });
      continue;
    }
    const fl = g.floors[o.floor];
    const wseg = o.wall_id ? wallsById.get(o.wall_id) : undefined;
    const hostLen = wseg ? Math.max(facadeLength(g, o.facade), Math.hypot(wseg.x2 - wseg.x1, wseg.z2 - wseg.z1)) : facadeLength(g, o.facade);
    if (o.x < -1e-4 || o.x + o.width > hostLen + 1e-4) {
      issues.push({ severity: "error", code: "opening_out_of_bounds", message: `Opening ${o.id} extends beyond ${o.facade} length (${hostLen.toFixed(2)} m).`, elementId: o.id });
    }
    if (o.sill + o.height > fl.height + 1e-4) {
      issues.push({ severity: "error", code: "opening_exceeds_floor_height", message: `Opening ${o.id} (${(o.sill + o.height).toFixed(2)} m) exceeds floor ${fl.index} height (${fl.height.toFixed(2)} m).`, elementId: o.id });
    }
  }
  for (const [a, b] of getOverlappingOpeningPairs(g.openings)) {
    issues.push({
      severity: "warning",
      code: "overlapping_openings",
      message: `Openings ${a.id} and ${b.id} overlap on ${a.facade} (Floor ${a.floor}).`,
      elementId: a.id,
    });
  }

  for (const b of g.balconies) {
    if (b.floor < 1 || b.floor >= g.floors.length) {
      issues.push({ severity: "error", code: "balcony_invalid_floor", message: `Balcony ${b.id} must be placed on an upper floor.`, elementId: b.id });
    }
    if (b.x < -1e-4 || b.x + b.width > facadeLength(g, b.facade) + 1e-4) {
      issues.push({ severity: "error", code: "balcony_out_of_bounds", message: `Balcony ${b.id} extends beyond ${b.facade} facade.`, elementId: b.id });
    }
  }

  for (const p of g.pillars ?? []) {
    if (p.floor < 0 || p.floor >= g.floors.length) {
      issues.push({ severity: "error", code: "pillar_invalid_floor", message: `Column ${p.id} references invalid floor ${p.floor}.`, elementId: p.id });
    }
    if (p.x < -1e-4 || p.x + p.width > facadeLength(g, p.facade) + 1e-4) {
      issues.push({ severity: "error", code: "pillar_out_of_bounds", message: `Column ${p.id} extends beyond ${p.facade} facade.`, elementId: p.id });
    }
  }

  if (g.roof.type !== "flat" && g.roof.pitch_deg <= 0) {
    issues.push({ severity: "warning", code: "sloped_roof_zero_pitch", message: `${g.roof.type} roof has 0° pitch; raise pitch above 0° for drainage slope.` });
  }

  const constructedFloorsList = g.floors.filter(
    (fl) =>
      fl.index === 0 ||
      fl.plan_verified !== false ||
      Boolean(fl.footprint_polygon?.length) ||
      g.openings.some((o) => o.floor === fl.index) ||
      (g.walls ?? []).some((w) => w.floor === fl.index) ||
      g.balconies.some((b) => b.floor === fl.index),
  );
  const constructedIndices = constructedFloorsList.map((f) => f.index);
  const unverifiedIndices = g.floors.filter((f) => !constructedIndices.includes(f.index)).map((f) => f.index);
  const constructedWallSpan = constructedFloorsList.reduce((acc, f) => acc + f.height, 0);
  const constructedHeightM = Math.round((g.plinth_height + constructedWallSpan) * 1000) / 1000;
  const totalFloorHeightM = Math.round(wallHeight(g) * 1000) / 1000;
  const exteriorWallGrossAreaM2 = Math.round(perimeterM * constructedWallSpan * 1000) / 1000;
  const extOpeningArea = g.openings
    .filter((o) => constructedIndices.includes(o.floor))
    .reduce((acc, o) => acc + o.width * o.height, 0);
  const netWallAreaM2 = Math.max(0, Math.round((exteriorWallGrossAreaM2 - extOpeningArea) * 1000) / 1000);
  const windowArea = g.openings
    .filter((o) => constructedIndices.includes(o.floor) && (o.type === "window" || o.type === "ventilator" || o.type === "opening"))
    .reduce((acc, o) => acc + o.width * o.height, 0);
  const windowToWallRatio = exteriorWallGrossAreaM2 > 0 ? Math.round((windowArea / exteriorWallGrossAreaM2) * 1000) / 1000 : 0;
  const totalVolumeM3 = Math.round(footprintAreaM2 * constructedHeightM * 1000) / 1000;

  let verifiedCount = 0;
  let inferredCount = 0;
  let unknownCount = 0;
  const tally = (known: boolean, prov?: Provenance) => {
    if (!known) unknownCount += 1;
    else if (isVerifiedProv(prov)) verifiedCount += 1;
    else inferredCount += 1;
  };
  tally(g.width_known !== false, g.provenance?.width);
  tally(g.depth_known !== false, g.provenance?.depth);
  g.floors.forEach((f) => tally(f.plan_verified !== false, g.provenance?.[`floor_${f.index}_height`] ?? g.provenance?.floor_height));
  g.openings.forEach((o) => tally(o.height_known !== false && o.verification_status !== "unknown", o.provenance));

  return {
    valid: issues.every((i) => i.severity !== "error"),
    issues,
    metrics: {
      footprintAreaM2,
      perimeterM,
      totalFloorHeightM,
      constructedHeightM,
      exteriorWallGrossAreaM2,
      openingAreaM2: Math.round(openingAreaM2 * 1000) / 1000,
      netWallAreaM2,
      windowToWallRatio,
      totalVolumeM3,
      verifiedCount,
      inferredCount,
      unknownCount,
      constructedFloors: constructedIndices,
      unverifiedFloors: unverifiedIndices,
    },
  };
}

export function buildParametricModel(
  g: StructureGeometry,
  design: ElevationDesign = neutralDesign(),
  opts: SceneOptions = {},
  meta?: { projectId?: string; projectName?: string; versionId?: string; versionNumber?: number; status?: string; hasFloorPlan?: boolean },
): { scene: SceneModel; homeScene: HomeScene; validation: GeometryValidationResult } {
  const validation = validateParametricGeometry(g);
  const homeScene = structureToHomeScene(g, meta);
  const scene = buildScene(g, design, opts);
  return { scene, homeScene, validation };
}
