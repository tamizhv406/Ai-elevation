// Canonical HomeScene JSON v1.0 schema, validation, migration, and StructureGeometry adapters (R2.2).
// Separates verified structural components from exterior elevation decoration and never promotes
// AI/image estimates into DESIGNER_CONFIRMED measurements.

import { polygonArea } from "./polygon";
import type {
  DimensionMeta,
  DimensionSourceType,
  DimensionUnit,
  ElevationDesign,
  Facade,
  OpeningSubtype,
  OpeningType,
  Provenance,
  RoofType,
  StructureGeometry,
  VerificationStatus,
  WallSegment,
} from "./types";

export const HOMESCENE_SCHEMA_VERSION = "1.0";
export type MeasurementSource = "USER_ENTERED" | "AI_INFERRED" | "IMAGE_DERIVED" | "DESIGNER_CONFIRMED";

export interface MeasuredValue {
  value: number | null;
  unit: DimensionUnit;
  source: MeasurementSource;
  confidence?: number | null;
  verification_status: VerificationStatus | "unverified";
  note?: string | null;
}

export interface HomeSceneFloor {
  id: string;
  index: number;
  label: string;
  elevation_m: number;
  height: MeasuredValue;
  slab_id: string | null;
  footprint_polygon: [number, number][];
  visible: boolean;
  plan_verified: boolean;
  verification_status: VerificationStatus;
  source_input_id?: string | null;
}

export interface HomeSceneWall {
  id: string;
  floor_id: string;
  floor_index: number;
  kind: "exterior" | "interior" | "projection";
  start: [number, number];
  end: [number, number];
  length_m: number;
  thickness: MeasuredValue;
  height: MeasuredValue;
  source: MeasurementSource;
  confidence?: number | null;
  verification_status: VerificationStatus;
  material_code: string;
}

export interface HomeSceneOpening {
  id: string;
  floor_id: string;
  floor_index: number;
  wall_id?: string | null;
  facade: Facade;
  type: OpeningType;
  subtype?: OpeningSubtype | null;
  x_m: number;
  width: MeasuredValue;
  sill_m: number;
  height: MeasuredValue;
  height_known: boolean;
  swing_direction?: string | null;
  source: MeasurementSource;
  confidence?: number | null;
  verification_status: VerificationStatus;
}

export interface HomeSceneColumn {
  id: string;
  floor_id: string;
  floor_index: number;
  facade: Facade;
  x_m: number;
  offset_m: number;
  width_m: number;
  depth_m: number;
  height_m: number;
  style: "square" | "rectangular" | "round";
  align_floors: boolean;
  source: MeasurementSource;
  verification_status: VerificationStatus;
}

export interface HomeSceneBeam {
  id: string;
  floor_id: string;
  floor_index: number;
  kind: "perimeter_tie" | "transfer" | "porch_lintel";
  start: [number, number];
  end: [number, number];
  elevation_m: number;
  width_m: number;
  depth_m: number;
  material_code: string;
}

export interface HomeSceneSlab {
  id: string;
  floor_id: string;
  floor_index: number;
  elevation_m: number;
  thickness_m: number;
  polygon: [number, number][];
  holes: [number, number][][];
  material_code: string;
}

export interface HomeSceneStaircase {
  id: string;
  position: string;
  shape: "straight" | "l_shaped" | "u_shaped";
  width_m: number;
  depth_m: number;
  x_m?: number | null;
  z_m?: number | null;
  external: boolean;
  has_headroom: boolean;
  source: MeasurementSource;
  verification_status: VerificationStatus;
}

export interface HomeSceneBalcony {
  id: string;
  floor_id: string;
  floor_index: number;
  facade: Facade;
  x_m: number;
  width_m: number;
  depth_m: number;
  kind: "projected" | "recessed";
  has_supports: boolean;
  source: MeasurementSource;
  verification_status: VerificationStatus;
}

export interface HomeScenePorch {
  id: string;
  facade: Facade;
  x_m: number;
  width_m: number;
  depth_m: number;
  height_m?: number | null;
  roof_type: "flat" | "sloped";
  pillar_count: number;
  has_steps: boolean;
  source: MeasurementSource;
  verification_status: VerificationStatus;
}

export interface HomeSceneParapet {
  id: string;
  facade: Facade | "perimeter";
  height_m: number;
  thickness_m: number;
  material_code: string;
}

export interface HomeScene {
  schema_version: string;
  units: "m";
  project: {
    project_id?: string | null;
    project_name?: string;
    structure_version_id?: string | null;
    version_number?: number | null;
    status?: string;
    building_type?: string;
    generated_at?: string;
  };
  building: {
    floor_count: number;
    constructed_floor_count: number;
    width: MeasuredValue;
    depth: MeasuredValue;
    total_height: MeasuredValue;
    site_width?: MeasuredValue | null;
    site_depth?: MeasuredValue | null;
    wall_thickness: MeasuredValue;
    footprint_area_m2: number;
    scale_calibrated: boolean;
    preliminary: boolean;
    has_3d_model: boolean;
    validation_status: VerificationStatus;
  };
  footprint: {
    outer_polygon: [number, number][];
    holes: [number, number][][];
    is_rectangular: boolean;
    verification_status: VerificationStatus;
    source: MeasurementSource;
  };
  foundation: {
    id: string;
    plinth_height: MeasuredValue;
    footing_depth_m: number;
    material_code: string;
  };
  floors: HomeSceneFloor[];
  walls: HomeSceneWall[];
  openings: HomeSceneOpening[];
  columns: HomeSceneColumn[];
  beams: HomeSceneBeam[];
  slabs: HomeSceneSlab[];
  staircases: HomeSceneStaircase[];
  balconies: HomeSceneBalcony[];
  porches: HomeScenePorch[];
  roof: {
    id: string;
    type: RoofType;
    pitch_deg: number;
    overhang_m: number;
    parapet_height_m: number;
    elevation_m: number;
    material_code: string;
  };
  parapets: HomeSceneParapet[];
  materials: { code: string; role: string; color_hex?: string | null }[];
  groups: {
    structural_ids: string[];
    opening_ids: string[];
    decoration_ids: string[];
  };
  elevation_design?: ElevationDesign | null;
  r21_analysis?: {
    segmentation_source?: string | null;
    wall_iou?: number | null;
    wall_precision?: number | null;
    wall_recall?: number | null;
    orientation_deg?: number;
    confidence_summary?: Record<string, unknown>;
    polygon_counts?: Record<string, number>;
    warnings?: string[];
  } | null;
}

function mapSource(prov?: Provenance, srcType?: DimensionSourceType, hasFloorPlan = false): MeasurementSource {
  if (prov === "user_confirmed") return "DESIGNER_CONFIRMED";
  if (srcType === "user_entered" || prov === "measured") return "USER_ENTERED";
  if (prov === "model_import" || srcType === "floor_plan" || srcType === "drawing" || hasFloorPlan) return "IMAGE_DERIVED";
  return "AI_INFERRED";
}

function statusFromProv(prov?: Provenance, known = true): VerificationStatus {
  if (!known) return "unknown";
  if (prov === "user_confirmed" || prov === "measured" || prov === "model_import") return "confirmed";
  return prov === "inferred" ? "needs_review" : "inferred";
}

function rectPoly(w: number, d: number): [number, number][] {
  return [[0, d], [w, d], [w, 0], [0, 0]];
}

function uniqId(prefix: string, candidate: string | undefined, seen: Set<string>): string {
  const base = candidate || prefix;
  let id = base;
  let n = 1;
  while (seen.has(id)) {
    n += 1;
    id = `${base}_${n}`;
  }
  seen.add(id);
  return id;
}

export function migrateHomeScene(raw: Partial<HomeScene> & Record<string, unknown>): HomeScene {
  const copy = structuredClone(raw) as HomeScene;
  copy.schema_version = HOMESCENE_SCHEMA_VERSION;
  copy.units = "m";
  copy.columns ??= [];
  copy.beams ??= [];
  copy.slabs ??= [];
  copy.staircases ??= [];
  copy.balconies ??= [];
  copy.porches ??= [];
  copy.parapets ??= [];
  copy.materials ??= [];
  copy.groups ??= { structural_ids: [], opening_ids: [], decoration_ids: [] };
  return copy;
}

export function validateHomeScene(scene: HomeScene): string[] {
  const errs: string[] = [];
  if (scene.units !== "m") errs.push("HomeScene canonical units must be metres ('m')");
  if (scene.building.width.value !== null && (scene.building.width.value < 2 || scene.building.width.value > 200)) {
    errs.push("building.width must be between 2 and 200 m");
  }
  if (scene.building.depth.value !== null && (scene.building.depth.value < 2 || scene.building.depth.value > 200)) {
    errs.push("building.depth must be between 2 and 200 m");
  }
  if (!scene.floors.length) errs.push("HomeScene must include at least one floor");
  if ((scene.footprint?.outer_polygon?.length ?? 0) < 3) errs.push("Footprint polygon must have at least 3 vertices");
  const seenIds = new Set<string>();
  const register = (id: string) => {
    if (seenIds.has(id)) errs.push(`Duplicate HomeScene object ID: ${id}`);
    seenIds.add(id);
  };
  register(scene.foundation.id);
  scene.floors.forEach((f) => register(f.id));
  scene.slabs.forEach((s) => register(s.id));
  scene.walls.forEach((w) => register(w.id));
  scene.openings.forEach((o) => register(o.id));
  scene.columns.forEach((c) => register(c.id));
  scene.beams.forEach((b) => register(b.id));
  scene.staircases.forEach((s) => register(s.id));
  scene.balconies.forEach((b) => register(b.id));
  scene.porches.forEach((p) => register(p.id));
  register(scene.roof.id);
  scene.parapets.forEach((p) => register(p.id));
  const floorIds = new Set(scene.floors.map((f) => f.id));
  for (const w of scene.walls) {
    if (!floorIds.has(w.floor_id)) errs.push(`Wall ${w.id} references unknown floor ${w.floor_id}`);
  }
  for (const o of scene.openings) {
    if (!floorIds.has(o.floor_id)) errs.push(`Opening ${o.id} references unknown floor ${o.floor_id}`);
  }
  return errs;
}

export function structureToHomeScene(
  g: StructureGeometry,
  meta?: { projectId?: string; projectName?: string; versionId?: string; versionNumber?: number; status?: string; hasFloorPlan?: boolean },
  design?: ElevationDesign | null,
): HomeScene {
  const seen = new Set<string>();
  const prov = g.provenance ?? {};
  const dm = (g.dimension_meta ?? {}) as Record<string, DimensionMeta | undefined>;
  const hasFp = Boolean(meta?.hasFloorPlan);
  const wKnown = g.width_known !== false;
  const dKnown = g.depth_known !== false;
  const wt = g.wall_thickness ?? 0.23;
  const outer = (g.footprint_polygon?.length ? g.footprint_polygon : rectPoly(g.width, g.depth)).map(
    ([x, z]) => [Math.round(x * 1e4) / 1e4, Math.round(z * 1e4) / 1e4] as [number, number],
  );
  const holes = (g.courtyards ?? []).filter((c) => c.length >= 3);
  const area = Math.max(0, Math.round((polygonArea(outer) - holes.reduce((a, h) => a + polygonArea(h), 0)) * 1e3) / 1e3);
  const foundationId = uniqId("foundation_0", undefined, seen);

  const floors: HomeSceneFloor[] = [];
  const slabs: HomeSceneSlab[] = [];
  const beams: HomeSceneBeam[] = [];
  const floorIdByIdx = new Map<number, string>();
  let curElev = g.plinth_height ?? 0.45;
  let constructedCount = 0;

  for (const fl of g.floors) {
    const flId = uniqId(`floor_${fl.index}`, undefined, seen);
    floorIdByIdx.set(fl.index, flId);
    const flPoly = fl.footprint_polygon?.length ? fl.footprint_polygon : outer;
    const slabId = uniqId(`slab_${fl.index}`, undefined, seen);
    const hasContent =
      fl.index === 0 ||
      fl.plan_verified !== false ||
      Boolean(fl.footprint_polygon?.length) ||
      g.openings.some((o) => o.floor === fl.index) ||
      (g.walls ?? []).some((w) => w.floor === fl.index) ||
      g.balconies.some((b) => b.floor === fl.index);
    if (hasContent) constructedCount += 1;

    slabs.push({
      id: slabId,
      floor_id: flId,
      floor_index: fl.index,
      elevation_m: Math.round(curElev * 1e4) / 1e4,
      thickness_m: 0.15,
      polygon: flPoly,
      holes,
      material_code: "concrete_exposed",
    });

    const beamElev = Math.round((curElev + fl.height - 0.25) * 1e4) / 1e4;
    for (let i = 0; i < flPoly.length; i++) {
      const a = flPoly[i];
      const b = flPoly[(i + 1) % flPoly.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.2) continue;
      beams.push({
        id: uniqId(`beam_${fl.index}_${i + 1}`, undefined, seen),
        floor_id: flId,
        floor_index: fl.index,
        kind: "perimeter_tie",
        start: a,
        end: b,
        elevation_m: beamElev,
        width_m: wt,
        depth_m: 0.25,
        material_code: "concrete_exposed",
      });
    }

    const flProv = prov[`floor_${fl.index}_height`] ?? prov.floor_height;
    floors.push({
      id: flId,
      index: fl.index,
      label: fl.label || (fl.index === 0 ? "Ground Floor" : `Floor ${fl.index}`),
      elevation_m: Math.round(curElev * 1e4) / 1e4,
      height: {
        value: Math.round(fl.height * 1e4) / 1e4,
        unit: "m",
        source: mapSource(flProv, undefined, hasFp),
        verification_status: statusFromProv(flProv, true),
      },
      slab_id: slabId,
      footprint_polygon: flPoly,
      visible: hasContent,
      plan_verified: fl.plan_verified !== false,
      verification_status: fl.verification_status ?? statusFromProv(flProv, true),
      source_input_id: fl.source_input_id,
    });
    curElev += fl.height;
  }

  const wallList: WallSegment[] = g.walls?.length
    ? g.walls
    : outer.map((a, i): WallSegment => {
        const b = outer[(i + 1) % outer.length];
        return { id: `ext_wall_0_${i + 1}`, floor: 0, kind: "exterior", x1: a[0], z1: a[1], x2: b[0], z2: b[1], thickness: wt, provenance: prov.footprint ?? "inferred" };
      });
  const walls: HomeSceneWall[] = wallList.map((w, i) => {
    const fi = w.floor ?? 0;
    const flId = floorIdByIdx.get(fi) ?? floors[0].id;
    const fh = g.floors[fi]?.height ?? 3.0;
    const len = Math.max(0.05, Math.hypot(w.x2 - w.x1, w.z2 - w.z1));
    const src = mapSource(w.provenance, undefined, hasFp);
    return {
      id: uniqId(`wall_${i + 1}`, w.id, seen),
      floor_id: flId,
      floor_index: fi,
      kind: w.kind,
      start: [w.x1, w.z1],
      end: [w.x2, w.z2],
      length_m: Math.round(len * 1e4) / 1e4,
      thickness: { value: w.thickness ?? wt, unit: "m", source: src, verification_status: w.verification_status ?? statusFromProv(w.provenance) },
      height: { value: w.height ?? fh, unit: "m", source: src, verification_status: w.verification_status ?? statusFromProv(w.provenance) },
      source: src,
      confidence: w.confidence ?? null,
      verification_status: w.verification_status ?? statusFromProv(w.provenance),
      material_code: "paint_warm_white",
    };
  });

  const openings: HomeSceneOpening[] = g.openings.map((o, i) => {
    const fi = o.floor ?? 0;
    const flId = floorIdByIdx.get(fi) ?? floors[0].id;
    const hKnown = o.height_known !== false;
    const src = mapSource(o.provenance, undefined, hasFp);
    return {
      id: uniqId(`opening_${i + 1}`, o.id, seen),
      floor_id: flId,
      floor_index: fi,
      wall_id: o.wall_id ?? null,
      facade: o.facade,
      type: o.type,
      subtype: o.subtype ?? null,
      x_m: Math.round(o.x * 1e4) / 1e4,
      width: { value: o.width, unit: "m", source: src, confidence: o.confidence ?? null, verification_status: o.verification_status ?? statusFromProv(o.provenance) },
      sill_m: Math.round(o.sill * 1e4) / 1e4,
      height: { value: hKnown ? o.height : null, unit: "m", source: hKnown ? src : "AI_INFERRED", confidence: o.confidence ?? null, verification_status: hKnown ? (o.verification_status ?? statusFromProv(o.provenance)) : "unknown" },
      height_known: hKnown,
      swing_direction: o.swing_direction ?? null,
      source: src,
      confidence: o.confidence ?? null,
      verification_status: o.verification_status ?? statusFromProv(o.provenance),
    };
  });

  const columns: HomeSceneColumn[] = (g.pillars ?? []).map((p, i) => {
    const flId = floorIdByIdx.get(p.floor) ?? floors[0].id;
    return {
      id: uniqId(`col_${i + 1}`, p.id, seen),
      floor_id: flId,
      floor_index: p.floor,
      facade: p.facade,
      x_m: p.x,
      offset_m: p.offset,
      width_m: p.width,
      depth_m: p.depth,
      height_m: p.height ?? g.floors[p.floor]?.height ?? 3.0,
      style: p.style,
      align_floors: Boolean(p.align_floors),
      source: mapSource(p.provenance, undefined, hasFp),
      verification_status: p.verification_status ?? statusFromProv(p.provenance),
    };
  });

  const staircases: HomeSceneStaircase[] = g.staircase
    ? [{
        id: uniqId("staircase_0", undefined, seen),
        position: g.staircase.position,
        shape: g.staircase.shape ?? "straight",
        width_m: g.staircase.width,
        depth_m: g.staircase.depth,
        x_m: g.staircase.x ?? null,
        z_m: g.staircase.z ?? null,
        external: Boolean(g.staircase.external),
        has_headroom: g.staircase.has_headroom !== false,
        source: mapSource(g.staircase.provenance, undefined, hasFp),
        verification_status: g.staircase.verification_status ?? statusFromProv(g.staircase.provenance),
      }]
    : [];

  const balconies: HomeSceneBalcony[] = g.balconies.map((b, i) => ({
    id: uniqId(`balcony_${i + 1}`, b.id, seen),
    floor_id: floorIdByIdx.get(b.floor) ?? floors[floors.length - 1].id,
    floor_index: b.floor,
    facade: b.facade,
    x_m: b.x,
    width_m: b.width,
    depth_m: b.depth,
    kind: b.kind ?? "projected",
    has_supports: Boolean(b.has_supports),
    source: mapSource(b.provenance, undefined, hasFp),
    verification_status: b.verification_status ?? statusFromProv(b.provenance),
  }));

  const porches: HomeScenePorch[] = (g.porches ?? []).map((p, i) => ({
    id: uniqId(`porch_${i + 1}`, p.id, seen),
    facade: p.facade,
    x_m: p.x,
    width_m: p.width,
    depth_m: p.depth,
    height_m: p.height ?? null,
    roof_type: p.roof_type,
    pillar_count: p.pillar_count,
    has_steps: p.has_steps,
    source: mapSource(p.provenance, undefined, hasFp),
    verification_status: p.verification_status ?? statusFromProv(p.provenance),
  }));

  const roofId = uniqId("roof_0", undefined, seen);
  const parapets: HomeSceneParapet[] =
    g.roof.type === "flat" && g.roof.parapet_height > 0
      ? (["front", "rear", "left", "right"] as const).map((fac) => ({
          id: uniqId(`parapet_${fac}`, undefined, seen),
          facade: fac,
          height_m: g.roof.parapet_height,
          thickness_m: 0.15,
          material_code: "paint_warm_white",
        }))
      : [];

  return {
    schema_version: HOMESCENE_SCHEMA_VERSION,
    units: "m",
    project: {
      project_id: meta?.projectId ?? null,
      project_name: meta?.projectName ?? "",
      structure_version_id: meta?.versionId ?? null,
      version_number: meta?.versionNumber ?? null,
      status: meta?.status ?? "draft",
      generated_at: new Date().toISOString(),
    },
    building: {
      floor_count: floors.length,
      constructed_floor_count: Math.max(1, constructedCount),
      width: { value: wKnown ? g.width : null, unit: "m", source: mapSource(prov.width, dm.width?.source_type, hasFp), verification_status: statusFromProv(prov.width, wKnown) },
      depth: { value: dKnown ? g.depth : null, unit: "m", source: mapSource(prov.depth, dm.depth?.source_type, hasFp), verification_status: statusFromProv(prov.depth, dKnown) },
      total_height: { value: Math.round(curElev * 1e4) / 1e4, unit: "m", source: mapSource(prov.floor_height, undefined, hasFp), verification_status: statusFromProv(prov.floor_height) },
      wall_thickness: { value: wt, unit: "m", source: mapSource(prov.wall_thickness, undefined, hasFp), verification_status: statusFromProv(prov.wall_thickness) },
      footprint_area_m2: area,
      scale_calibrated: Boolean(g.scale_calibrated),
      preliminary: Boolean(g.preliminary),
      has_3d_model: g.has_3d_model !== false,
      validation_status: g.validation_status ?? "needs_review",
    },
    footprint: {
      outer_polygon: outer,
      holes,
      is_rectangular: outer.length === 4 && holes.length === 0,
      verification_status: statusFromProv(prov.footprint),
      source: mapSource(prov.footprint, undefined, hasFp),
    },
    foundation: {
      id: foundationId,
      plinth_height: { value: g.plinth_height, unit: "m", source: mapSource(prov.plinth_height, undefined, hasFp), verification_status: statusFromProv(prov.plinth_height) },
      footing_depth_m: 0.3,
      material_code: "concrete_exposed",
    },
    floors,
    walls,
    openings,
    columns,
    beams,
    slabs,
    staircases,
    balconies,
    porches,
    roof: {
      id: roofId,
      type: g.roof.type,
      pitch_deg: g.roof.pitch_deg,
      overhang_m: g.roof.overhang,
      parapet_height_m: g.roof.parapet_height,
      elevation_m: Math.round(curElev * 1e4) / 1e4,
      material_code: "roof_slate_grey",
    },
    parapets,
    materials: [
      { code: "concrete_exposed", role: "foundation_slab_beam", color_hex: "#b7b3ab" },
      { code: "paint_warm_white", role: "walls_exterior_interior", color_hex: "#f2efe9" },
      { code: "paint_cool_grey", role: "trim_slab_edge", color_hex: "#d4d6d8" },
      { code: "metal_black_ms", role: "frames_railing", color_hex: "#2f3338" },
      { code: "glass_clear", role: "glazing", color_hex: "#a8c6d8" },
      { code: "wood_teak", role: "doors", color_hex: "#8c5b3a" },
      { code: "roof_slate_grey", role: "roof", color_hex: "#545961" },
    ],
    groups: {
      structural_ids: [foundationId, roofId, ...slabs.map((s) => s.id), ...walls.map((w) => w.id), ...columns.map((c) => c.id), ...beams.map((b) => b.id), ...staircases.map((s) => s.id), ...balconies.map((b) => b.id), ...porches.map((p) => p.id), ...parapets.map((p) => p.id)],
      opening_ids: openings.map((o) => o.id),
      decoration_ids: design ? design.elements.filter((el) => el.visible !== false).map((el) => el.id) : [],
    },
    ...(design ? { elevation_design: design } : {}),
  };
}
