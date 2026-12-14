// Pure Canva-style 3D facade drop, smart alignment guides, and 8-handle resize math.
import {
  OPAQUE_ELEMENT_TYPES,
  checkElementClearance,
  clampElementToClearance,
  facadeFrame,
  facadeLength,
  floorBase,
  freeStrips,
  openingRects,
  wallHeight,
  type FacadeRect,
} from "./model";
import type {
  CopilotResponse,
  DesignElement,
  ElementType,
  ElevationDesign,
  Facade,
  MatchedMaterial,
  StructureGeometry,
  StyleTransferResponse,
} from "./types";

export type SymbolCategory =
  | "All"
  | "Shading & Screens"
  | "Frames & Portals"
  | "Cladding & Walls"
  | "Lighting & Decor"
  | "Balcony & Entry"
  | "Site & Utility";

export const SYMBOL_CATEGORIES: SymbolCategory[] = [
  "All",
  "Shading & Screens",
  "Frames & Portals",
  "Cladding & Walls",
  "Lighting & Decor",
  "Balcony & Entry",
  "Site & Utility",
];

export interface SymbolSpec {
  id: string;
  type: ElementType;
  title: string;
  tag: string;
  category: Exclude<SymbolCategory, "All">;
  hint: string;
  defaultSize: { width: number; height: number; depth: number };
  minSize: { width: number; height: number };
  defaultMaterial: string;
  preset?: Partial<DesignElement>;
}

export const SYMBOL_SPECS: SymbolSpec[] = [
  // Shading & Screens
  {
    id: "vertical_fins",
    type: "vertical_fins",
    title: "Vertical fins",
    tag: "Wood Louvers",
    category: "Shading & Screens",
    hint: "Vertical timber or metal sun-breaker fins in mounting rails",
    defaultSize: { width: 1.5, height: 2.6, depth: 0.25 },
    minSize: { width: 0.25, height: 0.25 },
    defaultMaterial: "metal_bronze_anodised",
    preset: { count: 6, spacing_m: 0.25, rotation_deg: 0 },
  },
  {
    id: "horizontal_louvers",
    type: "horizontal_louvers",
    title: "Horizontal louvres",
    tag: "Sun Louvers",
    category: "Shading & Screens",
    hint: "Framed horizontal slat screen reducing direct solar glare",
    defaultSize: { width: 1.5, height: 1.2, depth: 0.14 },
    minSize: { width: 0.25, height: 0.25 },
    defaultMaterial: "cladding_wpc_teak",
    preset: { count: 8, spacing_m: 0.16 },
  },
  {
    id: "jaali_screen",
    type: "jaali_screen",
    title: "Jaali screen",
    tag: "Carved Lattice",
    category: "Shading & Screens",
    hint: "Perforated architectural jaali screen casting crisp shadow",
    defaultSize: { width: 1.2, height: 2.4, depth: 0.12 },
    minSize: { width: 0.25, height: 0.25 },
    defaultMaterial: "tile_terracotta_jaali",
    preset: { lattice_density: 1.0, frame_thickness: 0.08 },
  },
  {
    id: "cnc_screen",
    type: "cnc_screen",
    title: "CNC Laser-Cut Metal Screen",
    tag: "Laser Filigree",
    category: "Shading & Screens",
    hint: "Framed matte-black or bronze perforated CNC screen with standoffs",
    defaultSize: { width: 1.4, height: 2.4, depth: 0.12 },
    minSize: { width: 0.25, height: 0.25 },
    defaultMaterial: "metal_decorative_screen",
    preset: { lattice_density: 1.0, frame_thickness: 0.05 },
  },
  {
    id: "sloped_chajja",
    type: "sloped_chajja",
    title: "Sloped Rain Chajja Hood",
    tag: "Pitched Sun/Rain Hood",
    category: "Shading & Screens",
    hint: "Angled architectural window/door rain hood with side cheek fins",
    defaultSize: { width: 1.8, height: 0.34, depth: 0.65 },
    minSize: { width: 0.25, height: 0.25 },
    defaultMaterial: "concrete_exposed",
  },
  {
    id: "pergola",
    type: "pergola",
    title: "Pergola",
    tag: "Roof Trellis",
    category: "Shading & Screens",
    hint: "Cantilevered terrace timber/steel pergola beam assembly",
    defaultSize: { width: 3.0, height: 2.4, depth: 2.4 },
    minSize: { width: 0.5, height: 0.5 },
    defaultMaterial: "wood_teak",
    preset: { count: 8, bracket_style: "cantilever" },
  },

  // Frames & Portals
  {
    id: "frame_box",
    type: "frame_box",
    title: "Box frame",
    tag: "Window Chajja",
    category: "Frames & Portals",
    hint: "Mitred 3D concrete/stone portal surround with shadow reveal",
    defaultSize: { width: 2.0, height: 1.8, depth: 0.35 },
    minSize: { width: 0.3, height: 0.3 },
    defaultMaterial: "metal_bronze_anodised",
    preset: { frame_thickness: 0.14, variant: "portal" },
  },
  {
    id: "arched_portal",
    type: "arched_portal",
    title: "Arched Entry Portal",
    tag: "Keystone Arch",
    category: "Frames & Portals",
    hint: "Curved architectural arch surround with recessed reveal and keystone",
    defaultSize: { width: 1.9, height: 2.6, depth: 0.38 },
    minSize: { width: 0.6, height: 0.8 },
    defaultMaterial: "stone_sandstone_beige",
    preset: { variant: "portal" },
  },
  {
    id: "band",
    type: "band",
    title: "Floor band",
    tag: "Slab Band",
    category: "Frames & Portals",
    hint: "Horizontal floor-line stringcourse trim accent",
    defaultSize: { width: 2.4, height: 0.25, depth: 0.08 },
    minSize: { width: 0.25, height: 0.20 },
    defaultMaterial: "stone_kota_grey",
  },
  {
    id: "cornice",
    type: "cornice",
    title: "Cornice",
    tag: "Roof Cornice",
    category: "Frames & Portals",
    hint: "Projecting roofline crown trim sharpening horizon silhouette",
    defaultSize: { width: 3.2, height: 0.25, depth: 0.3 },
    minSize: { width: 0.4, height: 0.20 },
    defaultMaterial: "concrete_white_precast",
  },

  // Cladding & Walls
  {
    id: "cladding_panel",
    type: "cladding_panel",
    title: "Cladding panel",
    tag: "Stone Cladding",
    category: "Cladding & Walls",
    hint: "Layered stone/tile wall cladding panel with reveal frame",
    defaultSize: { width: 1.0, height: 2.6, depth: 0.1 },
    minSize: { width: 0.25, height: 0.25 },
    defaultMaterial: "stone_slate_stack",
    preset: { surface_treatment: "recessed" },
  },
  {
    id: "feature_wall",
    type: "feature_wall",
    title: "Feature wall",
    tag: "Fluted Wall",
    category: "Cladding & Walls",
    hint: "Ribbed or slotted architectural stone/WPC accent wall bay",
    defaultSize: { width: 1.2, height: 2.6, depth: 0.14 },
    minSize: { width: 0.25, height: 0.25 },
    defaultMaterial: "panel_fluted_charcoal",
    preset: { surface_treatment: "ribbed" },
  },
  {
    id: "pilaster",
    type: "pilaster",
    title: "Pilaster",
    tag: "Corner Pier",
    category: "Cladding & Walls",
    hint: "Vertical corner pilaster anchoring elevation massing",
    defaultSize: { width: 0.35, height: 2.8, depth: 0.14 },
    minSize: { width: 0.25, height: 0.25 },
    defaultMaterial: "stone_cladding_ashlar",
  },
  {
    id: "corner_pilaster",
    type: "corner_pilaster",
    title: "Stone Corner Pilaster",
    tag: "Quoin Column",
    category: "Cladding & Walls",
    hint: "Vertical grooved stone corner quoin column with base & cap moldings",
    defaultSize: { width: 0.42, height: 2.8, depth: 0.18 },
    minSize: { width: 0.25, height: 0.5 },
    defaultMaterial: "stone_cladding_ashlar",
  },
  {
    id: "green_wall",
    type: "green_wall",
    title: "Vertical Garden Panel",
    tag: "Living Wall",
    category: "Cladding & Walls",
    hint: "Framed modular living-wall planter grid with layered botanical relief",
    defaultSize: { width: 1.4, height: 2.2, depth: 0.16 },
    minSize: { width: 0.35, height: 0.35 },
    defaultMaterial: "paint_sage",
    preset: { frame_thickness: 0.055 },
  },

  // Lighting & Decor
  {
    id: "exterior_light",
    type: "exterior_light",
    title: "Exterior sconce / light",
    tag: "Wall Light",
    category: "Lighting & Decor",
    hint: "Compact architectural exterior accent fixture",
    defaultSize: { width: 0.22, height: 0.36, depth: 0.12 },
    minSize: { width: 0.2, height: 0.2 },
    defaultMaterial: "metal_black_ms",
  },
  {
    id: "wall_sconce",
    type: "wall_sconce",
    title: "Up/Down Wall Washer Sconce",
    tag: "3000K Up/Down",
    category: "Lighting & Decor",
    hint: "Dual-cone warm 3000K wall washer illuminated in Golden Hour & Dusk",
    defaultSize: { width: 0.24, height: 0.42, depth: 0.14 },
    minSize: { width: 0.2, height: 0.2 },
    defaultMaterial: "metal_bronze_anodised",
  },
  {
    id: "nameplate_plaque",
    type: "nameplate_plaque",
    title: "House Nameplate",
    tag: "Backlit Address",
    category: "Lighting & Decor",
    hint: "Brushed bronze & slate architectural nameplate with warm backlit halo",
    defaultSize: { width: 0.56, height: 0.3, depth: 0.08 },
    minSize: { width: 0.2, height: 0.2 },
    defaultMaterial: "metal_black_ms",
  },

  // Balcony & Entry
  {
    id: "canopy",
    type: "canopy",
    title: "Canopy / chajja",
    tag: "Entry Portico",
    category: "Balcony & Entry",
    hint: "Double-fascia canopy with recessed soffit & downlight nodes",
    defaultSize: { width: 2.0, height: 0.25, depth: 0.9 },
    minSize: { width: 0.4, height: 0.2 },
    defaultMaterial: "cladding_acp_charcoal",
    preset: { bracket_style: "cantilever" },
  },
  {
    id: "parapet_decor",
    type: "parapet_decor",
    title: "Parapet screen / coping",
    tag: "Glass / Rail",
    category: "Balcony & Entry",
    hint: "Top parapet louver or coping railing crown accent",
    defaultSize: { width: 2.6, height: 0.55, depth: 0.14 },
    minSize: { width: 0.4, height: 0.25 },
    defaultMaterial: "metal_black_ms",
    preset: { count: 10 },
  },
  {
    id: "planter_box",
    type: "planter_box",
    title: "Planter box",
    tag: "Window Planter",
    category: "Balcony & Entry",
    hint: "Projecting masonry/timber sill trough with coping rim & foliage mounds",
    defaultSize: { width: 1.4, height: 0.45, depth: 0.38 },
    minSize: { width: 0.25, height: 0.25 },
    defaultMaterial: "stone_sandstone_beige",
  },
  {
    id: "balcony_planter",
    type: "planter_box",
    title: "Balcony Planter Box",
    tag: "Balcony Trough",
    category: "Balcony & Entry",
    hint: "Wide balcony/terrace planter trough with coping collar & lush greenery",
    defaultSize: { width: 1.8, height: 0.52, depth: 0.44 },
    minSize: { width: 0.3, height: 0.25 },
    defaultMaterial: "cladding_wpc_teak",
    preset: { variant: "balcony" },
  },
  {
    id: "balcony_planter_greens",
    type: "balcony_planter_greens",
    title: "Balcony Planter Box with Greens",
    tag: "Foliage Trough",
    category: "Balcony & Entry",
    hint: "Deep balcony trough with coping stone collar and layered tropical greens",
    defaultSize: { width: 1.9, height: 0.56, depth: 0.44 },
    minSize: { width: 0.4, height: 0.28 },
    defaultMaterial: "cladding_wpc_teak_fluted",
  },

  // Site & Utility
  {
    id: "compound_wall_gate",
    type: "compound_wall_gate",
    title: "Compound Wall & Sliding Main Gate",
    tag: "Boundary & Gate",
    category: "Site & Utility",
    hint: "Stone-clad boundary compound wall with MS/wood slatted sliding main gate",
    defaultSize: { width: 4.5, height: 1.45, depth: 0.48 },
    minSize: { width: 1.8, height: 0.9 },
    defaultMaterial: "stone_flame_granite",
  },
  {
    id: "parking_pergola",
    type: "parking_pergola",
    title: "Car Parking Pergola Shed",
    tag: "Carport Canopy",
    category: "Site & Utility",
    hint: "Cantilevered steel and fluted-teak car parking shed with rain skylight",
    defaultSize: { width: 3.4, height: 2.55, depth: 2.6 },
    minSize: { width: 1.8, height: 2.0 },
    defaultMaterial: "cladding_wpc_teak_fluted",
    preset: { count: 7, bracket_style: "cantilever" },
  },
  {
    id: "rooftop_solar_array",
    type: "rooftop_solar_array",
    title: "Rooftop Solar Panel Array",
    tag: "Solar PV",
    category: "Site & Utility",
    hint: "Tilted rooftop solar photovoltaic panel array on anodised aluminium rails",
    defaultSize: { width: 3.2, height: 0.75, depth: 1.6 },
    minSize: { width: 1.0, height: 0.4 },
    defaultMaterial: "metal_black_ms",
    preset: { count: 6 },
  },
  {
    id: "water_tank_screen",
    type: "water_tank_screen",
    title: "Concealed Water Tank Louver Box",
    tag: "Rooftop Utility",
    category: "Site & Utility",
    hint: "Ventilated louvered architectural screen concealing overhead water tank",
    defaultSize: { width: 1.8, height: 1.45, depth: 1.35 },
    minSize: { width: 0.8, height: 0.7 },
    defaultMaterial: "cladding_wpc_teak_fluted",
    preset: { count: 8 },
  },
  {
    id: "ac_louver_screen",
    type: "ac_louver_screen",
    title: "AC Outdoor Unit Louver Screen",
    tag: "Ventilated Cover",
    category: "Site & Utility",
    hint: "Powder-coated matte architectural louvered enclosure hiding AC condenser unit",
    defaultSize: { width: 1.05, height: 0.85, depth: 0.42 },
    minSize: { width: 0.6, height: 0.45 },
    defaultMaterial: "cladding_charcoal_ribbed",
    preset: { count: 6 },
  },
  {
    id: "gate_pillar_lamp",
    type: "gate_pillar_lamp",
    title: "Gate Pillar Lamp & House Nameplate",
    tag: "Entry Pillar Light",
    category: "Lighting & Decor",
    hint: "Compound gate pillar fixture combining warm 3000K top lantern and backlit nameplate",
    defaultSize: { width: 0.48, height: 0.68, depth: 0.18 },
    minSize: { width: 0.28, height: 0.35 },
    defaultMaterial: "metal_bronze_anodised",
  },
];

const roundM = (n: number) => Math.round(n * 1000) / 1000;

export function findSymbolSpec(idOrType: string): SymbolSpec {
  return SYMBOL_SPECS.find((s) => s.id === idOrType || s.type === idOrType) ?? SYMBOL_SPECS[0];
}

export function minElementBounds(type: ElementType): { width: number; height: number } {
  const spec = SYMBOL_SPECS.find((s) => s.type === type);
  return spec?.minSize ?? { width: 0.25, height: 0.25 };
}

export interface FacadeHitCoords {
  facade: Facade;
  xM: number;
  yM: number;
  floorIndex: number;
}

export function worldPointToFacadeCoords(
  g: StructureGeometry,
  facade: Facade,
  worldPt: [number, number, number],
): FacadeHitCoords {
  const fr = facadeFrame(g, facade);
  const L = facadeLength(g, facade);
  const u = (worldPt[0] - fr.origin[0]) * fr.u[0] + (worldPt[2] - fr.origin[2]) * fr.u[2];
  const xM = roundM(Math.max(0, Math.min(L, u)));
  const yM = roundM(Math.max(0, worldPt[1]));
  let floorIndex = 0;
  for (let i = 0; i < g.floors.length; i++) {
    if (yM >= floorBase(g, i) - 0.08) floorIndex = g.floors[i].index;
  }
  return { facade, xM, yM, floorIndex };
}

export interface SmartSnapTarget {
  axis: "x" | "y";
  coordM: number;
  label: string;
}

export interface SnapGuideLine {
  axis: "x" | "y";
  coordM: number;
  label: string;
}

export function computeSmartSnapTargets(
  g: StructureGeometry,
  design: ElevationDesign,
  facade: Facade,
  excludeElementId?: string,
): { xs: SmartSnapTarget[]; ys: SmartSnapTarget[] } {
  const L = facadeLength(g, facade);
  const xs: SmartSnapTarget[] = [{ axis: "x", coordM: roundM(L / 2), label: "Centerline" }];
  const ys: SmartSnapTarget[] = [
    { axis: "y", coordM: roundM(g.plinth_height), label: "Plinth" },
    { axis: "y", coordM: roundM(wallHeight(g)), label: "Roof slab" },
  ];

  for (const fl of g.floors) {
    ys.push({ axis: "y", coordM: roundM(floorBase(g, fl.index)), label: fl.index === 0 ? "Ground slab" : `Floor ${fl.index}` });
  }

  for (const o of g.openings) {
    if (o.facade !== facade) continue;
    xs.push({ axis: "x", coordM: roundM(o.x), label: `${o.type} jamb` });
    xs.push({ axis: "x", coordM: roundM(o.x + o.width), label: `${o.type} jamb` });
    const base = floorBase(g, o.floor);
    ys.push({ axis: "y", coordM: roundM(base + o.sill), label: `${o.type} sill` });
    ys.push({ axis: "y", coordM: roundM(base + o.sill + o.height), label: `${o.type} lintel` });
  }

  for (const el of design.elements) {
    if (el.facade !== facade || el.visible === false || el.id === excludeElementId) continue;
    xs.push({ axis: "x", coordM: roundM(el.x), label: "Element align" });
    xs.push({ axis: "x", coordM: roundM(el.x + el.width), label: "Element align" });
    ys.push({ axis: "y", coordM: roundM(el.y), label: "Element align" });
    ys.push({ axis: "y", coordM: roundM(el.y + el.height), label: "Element align" });
  }

  return { xs, ys };
}

function snapCoordToTargets(
  rawCoord: number,
  targets: SmartSnapTarget[],
  thresholdM: number,
  gridStepM: number,
): { value: number; guide: SnapGuideLine | null } {
  let best: SmartSnapTarget | null = null;
  let bestDist = thresholdM + 1e-6;
  for (const t of targets) {
    const d = Math.abs(rawCoord - t.coordM);
    if (d <= thresholdM && d < bestDist) {
      bestDist = d;
      best = t;
    }
  }
  if (best) {
    return { value: best.coordM, guide: { axis: best.axis, coordM: best.coordM, label: best.label } };
  }
  if (gridStepM > 0) {
    return { value: roundM(Math.round(rawCoord / gridStepM) * gridStepM), guide: null };
  }
  return { value: roundM(rawCoord), guide: null };
}

function snapSpanOrigin(
  rawOrigin: number,
  span: number,
  targets: SmartSnapTarget[],
  thresholdM: number,
  gridStepM: number,
): { origin: number; guide: SnapGuideLine | null } {
  const lead = snapCoordToTargets(rawOrigin, targets, thresholdM, 0);
  const trail = snapCoordToTargets(rawOrigin + span, targets, thresholdM, 0);
  const center = snapCoordToTargets(rawOrigin + span / 2, targets.filter((t) => t.label === "Centerline"), thresholdM, 0);
  const candidates: { origin: number; dist: number; guide: SnapGuideLine }[] = [];
  if (lead.guide) candidates.push({ origin: lead.value, dist: Math.abs(lead.value - rawOrigin), guide: lead.guide });
  if (trail.guide) candidates.push({ origin: trail.value - span, dist: Math.abs(trail.value - (rawOrigin + span)), guide: trail.guide });
  if (center.guide) candidates.push({ origin: center.value - span / 2, dist: Math.abs(center.value - (rawOrigin + span / 2)), guide: center.guide });
  if (candidates.length) {
    candidates.sort((a, b) => a.dist - b.dist);
    return { origin: roundM(candidates[0].origin), guide: candidates[0].guide };
  }
  if (gridStepM > 0) {
    return { origin: roundM(Math.round(rawOrigin / gridStepM) * gridStepM), guide: null };
  }
  return { origin: roundM(rawOrigin), guide: null };
}

function overlappingOpeningRects(g: StructureGeometry, el: DesignElement): FacadeRect[] {
  const rects = openingRects(g, el.facade);
  return rects.filter(
    (r) => el.x < r.x + r.w - 1e-6 && r.x < el.x + el.width - 1e-6 && el.y < r.y + r.h - 1e-6 && r.y < el.y + el.height - 1e-6,
  );
}

export type DropClearanceStatus = "clear" | "snapped_clear" | "blocked";

export interface DropPlacementResult {
  status: DropClearanceStatus;
  element: DesignElement;
  rawElement: DesignElement;
  guides: SnapGuideLine[];
  reason?: string;
}

export function buildDraftElementFromSpec(
  spec: SymbolSpec,
  design: ElevationDesign,
  facade: Facade,
  x: number,
  y: number,
  floorIndex: number | null,
  id: string,
): DesignElement {
  return {
    id,
    type: spec.type,
    facade,
    floor: floorIndex,
    visible: true,
    x: roundM(x),
    width: spec.defaultSize.width,
    y: roundM(y),
    height: spec.defaultSize.height,
    depth: spec.defaultSize.depth,
    material: spec.defaultMaterial || design.zones.accent,
    ...(spec.preset ?? {}),
  };
}

export function computeDropPlacement(
  g: StructureGeometry,
  design: ElevationDesign,
  specOrType: SymbolSpec | string,
  hit: FacadeHitCoords,
  opts: {
    id?: string;
    disableGridSnap?: boolean;
    gridStep?: number;
    magneticThresholdM?: number;
    maxRescueShiftM?: number;
  } = {},
): DropPlacementResult {
  const spec = typeof specOrType === "string" ? findSymbolSpec(specOrType) : specOrType;
  const L = facadeLength(g, hit.facade);
  const parapetH = design.parapet_config?.height_m ?? g.roof.parapet_height;
  const maxY = wallHeight(g) + parapetH + 3;
  const w = Math.min(spec.defaultSize.width, Math.max(spec.minSize.width, L - 0.1));
  const h = Math.min(spec.defaultSize.height, Math.max(spec.minSize.height, maxY - 0.1));
  const gridStep = opts.disableGridSnap ? 0 : (opts.gridStep ?? 0.1);
  const threshold = opts.magneticThresholdM ?? 0.15;
  const targets = computeSmartSnapTargets(g, design, hit.facade);

  const rawX = Math.max(0, Math.min(L - w, hit.xM - w / 2));
  const rawY = Math.max(0, Math.min(maxY - h, hit.yM - h / 2));

  const sx = snapSpanOrigin(rawX, w, targets.xs, threshold, gridStep);
  const sy = snapSpanOrigin(rawY, h, targets.ys, threshold, gridStep);
  const clampedX = roundM(Math.max(0, Math.min(L - w, sx.origin)));
  const clampedY = roundM(Math.max(0, Math.min(maxY - h, sy.origin)));

  const guides: SnapGuideLine[] = [];
  if (sx.guide) guides.push(sx.guide);
  if (sy.guide) guides.push(sy.guide);

  const rawEl = {
    ...buildDraftElementFromSpec(spec, design, hit.facade, clampedX, clampedY, hit.floorIndex, opts.id ?? "drop_preview"),
    width: roundM(w),
    height: roundM(h),
  };

  const check = checkElementClearance(g, rawEl);
  if (check.valid) {
    return { status: "clear", element: rawEl, rawElement: rawEl, guides };
  }

  // Try clamping to a valid free strip
  const maxRescue = opts.maxRescueShiftM ?? 0.5;
  const rescued = clampElementToClearance(g, rawEl);
  const rescuedCheck = checkElementClearance(g, rescued);
  const shift = Math.abs(rescued.x - rawEl.x);
  if (rescuedCheck.valid && rescued.width >= spec.minSize.width && (shift <= maxRescue + 0.05 || check.nearestFreeStrip)) {
    return {
      status: "snapped_clear",
      element: rescued,
      rawElement: rawEl,
      guides,
      reason: "Overlaps opening · will snap clear",
    };
  }

  return {
    status: "blocked",
    element: rawEl,
    rawElement: rawEl,
    guides,
    reason: check.reason ?? "No clearance",
  };
}

export type ResizeHandle = "move" | "w" | "e" | "n" | "s" | "nw" | "ne" | "sw" | "se";

export interface ResizeHandleResult {
  element: DesignElement;
  clearance: { valid: boolean; reason?: string; nearestFreeStrip?: [number, number] | null };
  guides: SnapGuideLine[];
  overlappingOpenings: FacadeRect[];
}

export function applyResizeHandleDrag(
  g: StructureGeometry,
  design: ElevationDesign,
  orig: DesignElement,
  handle: ResizeHandle,
  deltaU: number,
  deltaY: number,
  opts: {
    gridStep?: number;
    magneticThresholdM?: number;
    aspectLock?: boolean;
    disableGridSnap?: boolean;
  } = {},
): ResizeHandleResult {
  const L = facadeLength(g, orig.facade);
  const parapetH = design.parapet_config?.height_m ?? g.roof.parapet_height;
  const maxY = wallHeight(g) + parapetH + 3;
  const minB = minElementBounds(orig.type);
  const gridStep = opts.disableGridSnap ? 0 : (opts.gridStep ?? 0.1);
  const threshold = opts.magneticThresholdM ?? 0.15;
  const targets = computeSmartSnapTargets(g, design, orig.facade, orig.id);
  const guides: SnapGuideLine[] = [];

  let x = orig.x;
  let y = orig.y;
  let w = orig.width;
  let h = orig.height;

  if (handle === "move") {
    const sx = snapSpanOrigin(orig.x + deltaU, orig.width, targets.xs, threshold, gridStep);
    const sy = snapSpanOrigin(orig.y + deltaY, orig.height, targets.ys, threshold, gridStep);
    if (sx.guide) guides.push(sx.guide);
    if (sy.guide) guides.push(sy.guide);
    x = roundM(Math.max(0, Math.min(Math.max(0, L - orig.width), sx.origin)));
    y = roundM(Math.max(0, Math.min(Math.max(0, maxY - orig.height), sy.origin)));
  } else {
    const origL = orig.x;
    const origR = orig.x + orig.width;
    const origB = orig.y;
    const origT = orig.y + orig.height;

    const hasW = handle.includes("w");
    const hasE = handle.includes("e");
    const hasS = handle.includes("s");
    const hasN = handle.includes("n");

    let nextL = origL;
    let nextR = origR;
    let nextB = origB;
    let nextT = origT;

    if (hasW) {
      const snapped = snapCoordToTargets(origL + deltaU, targets.xs, threshold, gridStep);
      if (snapped.guide) guides.push(snapped.guide);
      nextL = Math.max(0, Math.min(origR - minB.width, snapped.value));
    } else if (hasE) {
      const snapped = snapCoordToTargets(origR + deltaU, targets.xs, threshold, gridStep);
      if (snapped.guide) guides.push(snapped.guide);
      nextR = Math.min(L, Math.max(origL + minB.width, snapped.value));
    }

    if (hasS) {
      const snapped = snapCoordToTargets(origB + deltaY, targets.ys, threshold, gridStep);
      if (snapped.guide) guides.push(snapped.guide);
      nextB = Math.max(0, Math.min(origT - minB.height, snapped.value));
    } else if (hasN) {
      const snapped = snapCoordToTargets(origT + deltaY, targets.ys, threshold, gridStep);
      if (snapped.guide) guides.push(snapped.guide);
      nextT = Math.min(maxY, Math.max(origB + minB.height, snapped.value));
    }

    w = roundM(nextR - nextL);
    h = roundM(nextT - nextB);
    x = roundM(nextL);
    y = roundM(nextB);

    // Optional corner Shift aspect-ratio lock keeping the opposite corner anchored cleanly
    if (opts.aspectLock && (hasW || hasE) && (hasN || hasS)) {
      const ratio = orig.width / Math.max(1e-4, orig.height);
      const anchorX = hasW ? origR : origL;
      const anchorY = hasS ? origT : origB;
      const maxAvailW = hasW ? anchorX : L - anchorX;
      const maxAvailH = hasS ? anchorY : maxY - anchorY;
      const wByH = h * ratio;
      let targetW = Math.abs(w - orig.width) / orig.width >= Math.abs(h - orig.height) / orig.height ? w : wByH;
      const minWForRatio = Math.max(minB.width, minB.height * ratio);
      const maxWForRatio = Math.min(maxAvailW, maxAvailH * ratio);
      targetW = Math.max(minWForRatio, Math.min(Math.max(minWForRatio, maxWForRatio), targetW));
      const targetH = targetW / ratio;
      w = roundM(targetW);
      h = roundM(targetH);
      x = roundM(hasW ? anchorX - w : anchorX);
      y = roundM(hasS ? anchorY - h : anchorY);
    }
  }

  const candidate: DesignElement = {
    ...orig,
    x: roundM(Math.max(0, Math.min(L - w, x))),
    y: roundM(Math.max(0, Math.min(maxY - h, y))),
    width: roundM(Math.max(minB.width, Math.min(L, w))),
    height: roundM(Math.max(minB.height, Math.min(maxY, h))),
  };
  const clearance = checkElementClearance(g, candidate);
  const overlappingOpenings = clearance.valid ? [] : overlappingOpeningRects(g, candidate);
  return { element: candidate, clearance, guides, overlappingOpenings };
}

// ------------------------------------------------------------------ Canva element actions & 1-step history

export interface DesignHistoryState {
  past: ElevationDesign[];
  present: ElevationDesign;
  future: ElevationDesign[];
}

export function createDesignHistory(initial: ElevationDesign): DesignHistoryState {
  return { past: [], present: structuredClone(initial), future: [] };
}

export function pushDesignHistory(
  state: DesignHistoryState,
  fn: (d: ElevationDesign) => ElevationDesign,
): DesignHistoryState {
  const next = fn(structuredClone(state.present));
  if (JSON.stringify(state.present) === JSON.stringify(next)) {
    return state;
  }
  return {
    past: [...state.past.slice(-49), state.present],
    present: next,
    future: [],
  };
}

export function commitDesignBaseline(
  state: DesignHistoryState,
  baseline: ElevationDesign,
  fn?: (d: ElevationDesign) => ElevationDesign,
): DesignHistoryState {
  const next = fn ? fn(structuredClone(state.present)) : state.present;
  if (JSON.stringify(baseline) === JSON.stringify(next)) {
    return { ...state, present: next };
  }
  return {
    past: [...state.past.slice(-49), baseline],
    present: next,
    future: [],
  };
}

export function undoDesignHistory(state: DesignHistoryState): DesignHistoryState {
  if (!state.past.length) return state;
  return {
    past: state.past.slice(0, -1),
    present: state.past[state.past.length - 1],
    future: [state.present, ...state.future],
  };
}

export function redoDesignHistory(state: DesignHistoryState): DesignHistoryState {
  if (!state.future.length) return state;
  return {
    past: [...state.past, state.present],
    present: state.future[0],
    future: state.future.slice(1),
  };
}

export function duplicateElementIntoClearStrip(
  g: StructureGeometry,
  design: ElevationDesign,
  elementId: string,
  newId: string,
): { design: ElevationDesign; duplicated: DesignElement | null; reason?: string } {
  const orig = design.elements.find((e) => e.id === elementId);
  if (!orig) return { design, duplicated: null, reason: "Element not found" };

  const L = facadeLength(g, orig.facade);
  const w = Math.min(orig.width, L);
  const cloneBase: DesignElement = {
    ...structuredClone(orig),
    id: newId,
    locked: false,
    width: roundM(w),
  };

  const isClear = (cand: DesignElement) =>
    cand.x >= -1e-4 && cand.x + cand.width <= L + 1e-3 && checkElementClearance(g, cand).valid;

  const overlapsOrig = (cx: number, cw: number) =>
    cx < orig.x + orig.width - 0.05 && orig.x < cx + cw - 0.05;

  // 1. Try +width + 0.15 m to the right
  const rightX = roundM(orig.x + orig.width + 0.15);
  if (rightX + w <= L + 1e-3) {
    const cand = { ...cloneBase, x: rightX };
    if (isClear(cand)) {
      return {
        design: { ...design, elements: [...design.elements, cand] },
        duplicated: cand,
      };
    }
  }

  // 2. Try -width - 0.15 m to the left
  const leftX = roundM(orig.x - w - 0.15);
  if (leftX >= -1e-4) {
    const cand = { ...cloneBase, x: Math.max(0, leftX) };
    if (isClear(cand)) {
      return {
        design: { ...design, elements: [...design.elements, cand] },
        duplicated: cand,
      };
    }
  }

  // 3. Search nearest clear free_strips on the same facade
  const strips = freeStrips(g, orig.facade, orig.y, orig.y + orig.height, 0.15, 0.25);
  const candidates: { el: DesignElement; dist: number; overlaps: boolean }[] = [];
  const origMid = orig.x + orig.width / 2;

  const pushSlot = (cx: number, cw: number) => {
    const cand: DesignElement = { ...cloneBase, x: roundM(cx), width: roundM(cw) };
    if (!isClear(cand)) return;
    const mid = cand.x + cand.width / 2;
    candidates.push({
      el: cand,
      dist: Math.abs(mid - origMid),
      overlaps: overlapsOrig(cand.x, cand.width),
    });
  };

  for (const [sa, sb] of strips) {
    if (sb - sa >= w - 1e-4) {
      const rStart = Math.max(sa, orig.x + orig.width + 0.15);
      if (sb - rStart >= w - 1e-4) pushSlot(rStart, w);
      const lEnd = Math.min(sb, orig.x - 0.15);
      if (lEnd - sa >= w - 1e-4) pushSlot(lEnd - w, w);
      pushSlot(sa, w);
      pushSlot(Math.max(sa, sb - w), w);
    }
  }

  if (!OPAQUE_ELEMENT_TYPES.has(orig.type)) {
    const stepShift = roundM(Math.max(0, Math.min(L - w, orig.x + 0.25)));
    pushSlot(stepShift, w);
    const stepLeft = roundM(Math.max(0, orig.x - 0.25));
    pushSlot(stepLeft, w);
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => Number(a.overlaps) - Number(b.overlaps) || a.dist - b.dist);
    const chosen = candidates[0].el;
    return {
      design: { ...design, elements: [...design.elements, chosen] },
      duplicated: chosen,
    };
  }

  // 4. Fallback: fit inside widest clear strip if available
  const minB = minElementBounds(orig.type);
  const widest = [...strips].sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
  if (widest && widest[1] - widest[0] >= minB.width) {
    const fitW = roundM(Math.min(w, widest[1] - widest[0]));
    const cand: DesignElement = { ...cloneBase, x: roundM(widest[0]), width: fitW };
    if (isClear(cand)) {
      return {
        design: { ...design, elements: [...design.elements, cand] },
        duplicated: cand,
      };
    }
  }

  const clamped = clampElementToClearance(g, {
    ...cloneBase,
    x: roundM(Math.max(0, Math.min(L - w, orig.x + 0.15))),
  });
  if (isClear(clamped)) {
    return {
      design: { ...design, elements: [...design.elements, clamped] },
      duplicated: clamped,
    };
  }

  return { design, duplicated: null, reason: "No clear facade strip available for duplicate" };
}

export function deleteUnlockedElement(
  design: ElevationDesign,
  elementId: string,
): { design: ElevationDesign; deleted: DesignElement | null; blockedByLock: boolean } {
  const target = design.elements.find((e) => e.id === elementId);
  if (!target) return { design, deleted: null, blockedByLock: false };
  if (target.locked) return { design, deleted: null, blockedByLock: true };
  return {
    design: {
      ...design,
      elements: design.elements.filter((e) => e.id !== elementId),
    },
    deleted: target,
    blockedByLock: false,
  };
}

export function clearFacadeUnlockedElements(
  design: ElevationDesign,
  facade: Facade | "all",
): { design: ElevationDesign; removed: DesignElement[]; skippedLockedCount: number } {
  const kept: DesignElement[] = [];
  const removed: DesignElement[] = [];
  let skippedLockedCount = 0;

  for (const el of design.elements) {
    const matchesFacade = facade === "all" || el.facade === facade;
    if (!matchesFacade) {
      kept.push(el);
      continue;
    }
    if (el.locked) {
      skippedLockedCount += 1;
      kept.push(el);
      continue;
    }
    removed.push(el);
  }

  return {
    design: { ...design, elements: kept },
    removed,
    skippedLockedCount,
  };
}

export function centerElementOnWall(
  g: StructureGeometry,
  el: DesignElement,
): { element: DesignElement; valid: boolean; reason?: string } {
  if (el.locked) {
    return { element: el, valid: false, reason: "Element is locked — unlock to move" };
  }
  const L = facadeLength(g, el.facade);
  const w = Math.min(el.width, L);
  const centerX = roundM(Math.max(0, Math.min(L - w, (L - w) / 2)));
  const candidate: DesignElement = { ...el, x: centerX, width: roundM(w) };
  const check = checkElementClearance(g, candidate);
  if (check.valid) {
    return { element: candidate, valid: true };
  }
  const rescued = clampElementToClearance(g, candidate);
  const rescuedCheck = checkElementClearance(g, rescued);
  if (rescuedCheck.valid) {
    return { element: rescued, valid: true };
  }
  return { element: el, valid: false, reason: check.reason ?? "No clearance near wall center" };
}

export function applyCopilotKeep(
  state: DesignHistoryState,
  proposal: Pick<CopilotResponse, "proposed_design">,
): DesignHistoryState {
  return pushDesignHistory(state, () => structuredClone(proposal.proposed_design));
}

export function applyCopilotDiscard(state: DesignHistoryState): DesignHistoryState {
  return state;
}

export function pushRecentCopilotPrompt(recent: string[], prompt: string, maxItems = 5): string[] {
  const trimmed = prompt.trim();
  if (!trimmed) return recent;
  return [trimmed, ...recent.filter((p) => p !== trimmed)].slice(0, maxItems);
}

// ------------------------------------------------------------------ Photoreal Before/After slider helpers

export type PhotorealViewMode = "split" | "side_by_side" | "photoreal_only";

export function clampSplitPercent(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

export function nudgeSplitPercent(current: number, key: string, shiftKey = false): number {
  const step = shiftKey ? 1 : 5;
  if (key === "ArrowLeft") return clampSplitPercent(current - step);
  if (key === "ArrowRight") return clampSplitPercent(current + step);
  if (key === "Home") return 0;
  if (key === "End") return 100;
  return clampSplitPercent(current);
}

export function formatPhotorealFilename(projectName: string, elevationName: string, mood: string): string {
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "design";
  const m = slug(mood || "daylight");
  return `${slug(projectName)}-${slug(elevationName)}-photoreal-${m}.png`;
}

// ------------------------------------------------------------------ Style DNA & Facade Advisor helpers

export type ExtendedPreviewProposal = CopilotResponse & {
  source?: "copilot" | "style_transfer";
  extracted_palette?: string[];
  matched_materials?: MatchedMaterial[];
  inferred_style?: string;
};

export function styleTransferToPreviewProposal(res: StyleTransferResponse): ExtendedPreviewProposal {
  return {
    proposed_design: res.proposed_design,
    lighting_mood: res.lighting_mood,
    summary: res.summary,
    changes: res.changes,
    warnings: res.warnings,
    engine: res.engine,
    source: "style_transfer",
    extracted_palette: res.extracted_palette,
    matched_materials: res.matched_materials,
    inferred_style: res.inferred_style,
  };
}

export function advisorScoreTone(score: number): "success" | "warning" | "danger" {
  const clamped = Math.max(0, Math.min(100, score));
  if (clamped >= 72) return "success";
  if (clamped >= 50) return "warning";
  return "danger";
}

export function sortAdvisorRecommendations<T extends { severity: "warning" | "tip" | "info" }>(items: T[]): T[] {
  const rank: Record<"warning" | "tip" | "info", number> = { warning: 0, tip: 1, info: 2 };
  return [...items].sort((a, b) => rank[a.severity] - rank[b.severity]);
}
