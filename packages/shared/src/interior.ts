// Pure-TypeScript Interior 3D catalog, room finishes, and multi-part 3D furniture geometry builders
// shared by Web (Three.js R3F + thumbnail studio) and Mobile (expo-gl ModelViewer).

import type { BoxPart, Part } from "./model";
import type {
  InteriorDesign,
  InteriorElement,
  InteriorRoom,
  InteriorSymbolCategory,
  InteriorSymbolId,
  InteriorSymbolSpec,
  Material,
  StructureGeometry,
} from "./types";

export const INTERIOR_CATEGORIES: InteriorSymbolCategory[] = [
  "Living & Seating",
  "Bedroom & Storage",
  "Kitchen & Dining",
  "Bath & Utility",
  "Lighting & Decor",
];

export const INTERIOR_SYMBOL_SPECS: InteriorSymbolSpec[] = [
  { id: "sofa_l_shape", label: "L-Shape Sectional Sofa", category: "Living & Seating", width: 2.4, depth: 1.65, height: 0.82, default_material: "int_fabric_linen_beige", floor_hugging: true, ceiling_mounted: false, description: "4-seater upholstered L-sectional with chaise lounge" },
  { id: "coffee_table", label: "Solid Wood Coffee Table", category: "Living & Seating", width: 1.1, depth: 0.65, height: 0.42, default_material: "int_wood_sheesham", floor_hugging: true, ceiling_mounted: false, description: "Low centre coffee table with lower magazine shelf" },
  { id: "tv_unit_console", label: "TV Media Console Unit", category: "Living & Seating", width: 1.8, depth: 0.42, height: 1.35, default_material: "int_wood_teak_veneer", floor_hugging: true, ceiling_mounted: false, description: "Media credenza with mounted widescreen TV" },
  { id: "shoe_rack_entry", label: "Foyer Shoe Rack Bench", category: "Living & Seating", width: 1.0, depth: 0.36, height: 0.85, default_material: "int_wood_teak_veneer", floor_hugging: true, ceiling_mounted: false, description: "Slatted entry shoe cabinet with cushioned bench top" },
  { id: "bed_queen", label: "Queen Platform Bed", category: "Bedroom & Storage", width: 1.65, depth: 2.1, height: 1.05, default_material: "int_wood_sheesham", floor_hugging: true, ceiling_mounted: false, description: "Queen wooden bed frame with headboard & mattress" },
  { id: "bed_king", label: "King Master Bed", category: "Bedroom & Storage", width: 1.95, depth: 2.15, height: 1.1, default_material: "int_wood_teak_veneer", floor_hugging: true, ceiling_mounted: false, description: "King-size master bed with flanking side tables" },
  { id: "wardrobe_sliding", label: "Sliding Door Wardrobe", category: "Bedroom & Storage", width: 1.8, depth: 0.62, height: 2.15, default_material: "int_paint_ivory_silk", floor_hugging: true, ceiling_mounted: false, description: "Full-height sliding wardrobe with warm teak trims" },
  { id: "study_desk_chair", label: "Study Desk & Chair", category: "Bedroom & Storage", width: 1.25, depth: 0.75, height: 0.82, default_material: "int_wood_sheesham", floor_hugging: true, ceiling_mounted: false, description: "Home work desk paired with ergonomic chair" },
  { id: "bookshelf_tall", label: "Tall Open Bookshelf", category: "Bedroom & Storage", width: 1.0, depth: 0.36, height: 1.95, default_material: "int_wood_sheesham", floor_hugging: true, ceiling_mounted: false, description: "5-tier vertical timber book cabinet" },
  { id: "dining_table_4", label: "4-Seater Dining Set", category: "Kitchen & Dining", width: 1.35, depth: 1.15, height: 0.78, default_material: "int_wood_sheesham", floor_hugging: true, ceiling_mounted: false, description: "Compact 4-chair family dining table" },
  { id: "dining_table_6", label: "6-Seater Marble Dining", category: "Kitchen & Dining", width: 1.85, depth: 1.25, height: 0.78, default_material: "int_floor_italian_marble", floor_hugging: true, ceiling_mounted: false, description: "6-seater dining table with marble top & chairs" },
  { id: "kitchen_counter_l", label: "Modular L-Kitchen Counter", category: "Kitchen & Dining", width: 2.4, depth: 1.8, height: 0.9, default_material: "int_counter_granite", floor_hugging: true, ceiling_mounted: false, description: "L-shaped granite countertop kitchen with sink & cabinets" },
  { id: "bathroom_vanity_wc", label: "Bath Vanity & WC Suite", category: "Bath & Utility", width: 1.5, depth: 0.75, height: 0.85, default_material: "int_ceramic_white", floor_hugging: true, ceiling_mounted: false, description: "Compact ceramic WC + under-counter vanity cabinet" },
  { id: "wash_basin_mirror", label: "Wash Basin & Mirror", category: "Bath & Utility", width: 0.85, depth: 0.48, height: 1.65, default_material: "int_ceramic_white", floor_hugging: true, ceiling_mounted: false, description: "Wash basin pedestal with framed vanity mirror" },
  { id: "staircase_wooden", label: "Open Wooden Staircase", category: "Bath & Utility", width: 1.1, depth: 2.6, height: 2.75, default_material: "int_floor_teak_parquet", floor_hugging: true, ceiling_mounted: false, description: "Interior timber tread staircase with sleek black handrail" },
  { id: "pooja_mandap_unit", label: "Teak Pooja Mandap", category: "Lighting & Decor", width: 0.95, depth: 0.52, height: 1.85, default_material: "int_wood_teak_veneer", floor_hugging: true, ceiling_mounted: false, description: "Traditional carved Indian pooja mandap with brass bell" },
  { id: "indoor_planter_ficus", label: "Indoor Ficus Planter", category: "Lighting & Decor", width: 0.48, depth: 0.48, height: 1.25, default_material: "int_paint_warm_terracotta", floor_hugging: true, ceiling_mounted: false, description: "Ceramic pot with lush indoor leafy ficus" },
  { id: "ceiling_fan_modern", label: "BLDC Ceiling Fan", category: "Lighting & Decor", width: 1.2, depth: 1.2, height: 0.35, default_material: "int_wood_teak_veneer", floor_hugging: false, ceiling_mounted: true, description: "3-blade wooden finish ceiling fan" },
  { id: "chandelier_warm", label: "Warm Brass Chandelier", category: "Lighting & Decor", width: 0.85, depth: 0.85, height: 0.55, default_material: "int_metal_brass_satin", floor_hugging: false, ceiling_mounted: true, description: "Cluster globe brass pendant chandelier" },
  { id: "rug_woven_area", label: "Woven Dhurrie Area Rug", category: "Lighting & Decor", width: 2.2, depth: 1.5, height: 0.025, default_material: "int_fabric_velvet_teal", floor_hugging: true, ceiling_mounted: false, description: "Handloom woven patterned area carpet" },
];

export const INTERIOR_SYMBOL_BY_ID: Record<InteriorSymbolId, InteriorSymbolSpec> = INTERIOR_SYMBOL_SPECS.reduce(
  (acc, s) => {
    acc[s.id] = s;
    return acc;
  },
  {} as Record<InteriorSymbolId, InteriorSymbolSpec>,
);

type RawInteriorMat = [string, string, string, string, number, number, number, string, number, "budget" | "standard" | "premium" | "luxury", string];

const RAW_INTERIOR_MATS: RawInteriorMat[] = [
  ["int_paint_ivory_silk", "Ivory Silk", "paint", "#F6F1E6", 0.82, 0, 1, "none", 1, "budget", "Washable ivory silk interior paint"],
  ["int_paint_pastel_sage", "Pastel Sage", "paint", "#BFD0BE", 0.84, 0, 1, "none", 1, "budget", "Calming pastel sage interior paint"],
  ["int_paint_warm_terracotta", "Warm Terracotta", "paint", "#C06D4E", 0.86, 0, 1, "plaster", 1, "standard", "Earthy terracotta accent wall paint"],
  ["int_paint_charcoal_slate", "Charcoal Slate", "paint", "#393E46", 0.78, 0.05, 1, "none", 1, "standard", "Deep charcoal slate feature wall paint"],
  ["int_paint_soft_sand", "Soft Sand", "paint", "#E5D8C3", 0.85, 0, 1, "none", 1, "budget", "Warm soft sand matte wall paint"],
  ["int_paint_alabaster", "Alabaster Mist", "paint", "#F3F4F2", 0.85, 0, 1, "none", 1, "budget", "Crisp alabaster paint"],
  ["int_paint_royal_indigo", "Muted Indigo", "paint", "#475870", 0.82, 0, 1, "none", 1, "standard", "Muted indigo study accent"],
  ["int_paint_mustard_ochre", "Warm Haldi Ochre", "paint", "#D4A352", 0.84, 0, 1, "plaster", 1, "standard", "Warm ochre accent plaster"],
  ["int_floor_italian_marble", "Italian Marble", "tile", "#EFECE6", 0.22, 0.05, 1, "marble", 1.2, "luxury", "Veined Italian marble floor"],
  ["int_floor_vitrified_beige", "Vitrified Beige Tile", "tile", "#DED3C0", 0.32, 0.02, 1, "tile", 1, "budget", "Glossy vitrified beige tile"],
  ["int_floor_athangudi", "Athangudi Chettinad Floor Tile", "tile", "#9D4E37", 0.48, 0, 1, "tile", 0.75, "premium", "Handmade Chettinad Athangudi tile"],
  ["int_floor_warm_oak", "Warm Oak Wooden Flooring", "wood", "#C49A6C", 0.52, 0, 1, "wood", 1.1, "premium", "Warm oak wooden flooring"],
  ["int_floor_teak_parquet", "Teak Parquet", "wood", "#8E5D34", 0.48, 0, 1, "wood_slat", 0.9, "luxury", "Interlocking Burma teak parquet"],
  ["int_floor_kota_polished", "Kota Polished Stone", "stone", "#798082", 0.42, 0, 1, "stone", 1.1, "budget", "Honed Kota stone flooring"],
  ["int_floor_terrazzo", "Terrazzo Mosaic", "concrete", "#D8D3CA", 0.45, 0, 1, "stone", 0.8, "standard", "Speckled Indian terrazzo floor"],
  ["int_floor_matte_grey_tile", "Matte Grey Bath Tile", "tile", "#8C9196", 0.68, 0, 1, "tile", 0.9, "standard", "Anti-skid bath tile"],
  ["int_counter_granite", "Granite Countertop", "stone", "#282B30", 0.28, 0.08, 1, "stone", 1.4, "standard", "Black Galaxy granite slab"],
  ["int_wood_sheesham", "Sheesham Timber", "wood", "#7B4E2D", 0.58, 0, 1, "wood", 1, "standard", "Oiled Sheesham wood"],
  ["int_wood_teak_veneer", "Warm Teak Veneer", "wood", "#9B6738", 0.52, 0, 1, "wood", 1, "premium", "Quarter-sawn teak veneer"],
  ["int_fabric_linen_beige", "Linen Beige Upholstery", "cladding", "#DDD3C2", 0.94, 0, 1, "plaster", 2, "standard", "Oatmeal woven linen fabric"],
  ["int_fabric_velvet_teal", "Peacock Teal Woven", "cladding", "#2F666B", 0.92, 0, 1, "plaster", 1.8, "premium", "Deep teal woven upholstery"],
  ["int_fabric_rust_khadi", "Terracotta Khadi Weave", "cladding", "#A8563E", 0.94, 0, 1, "plaster", 1.8, "standard", "Earthy terracotta handloom weave"],
  ["int_metal_brass_satin", "Satin Antique Brass", "metal", "#B8934A", 0.28, 0.88, 1, "none", 1, "luxury", "Brushed antique brass hardware"],
  ["int_ceramic_white", "Glazed Ceramic White", "tile", "#F4F6F7", 0.2, 0.05, 1, "none", 1, "standard", "Glazed sanitaryware ceramic"],
];

export const INTERIOR_FALLBACK_MATERIALS: Material[] = RAW_INTERIOR_MATS.map(
  ([code, name, category, color_hex, roughness, metalness, opacity, texture, texture_scale, cost_tier, description]) => ({
    id: code,
    code,
    name,
    category,
    color_hex,
    roughness,
    metalness,
    opacity,
    texture,
    texture_scale,
    cost_tier,
    description,
    is_active: true,
  }),
);

function floorBaseY(g: StructureGeometry, floorIdx: number): number {
  let y = g.plinth_height ?? 0.45;
  for (let i = 0; i < g.floors.length; i += 1) {
    const fl = g.floors[i];
    if (fl.index === floorIdx) return y;
    y += fl.height || 3.1;
  }
  return y;
}

function floorClearHeight(g: StructureGeometry, floorIdx: number): number {
  const fl = g.floors.find((f) => f.index === floorIdx);
  return fl?.height ?? 3.1;
}

function rotateXZ(lx: number, lz: number, rotRad: number): [number, number] {
  const c = Math.cos(rotRad);
  const s = Math.sin(rotRad);
  return [lx * c - lz * s, lx * s + lz * c];
}

export function buildInteriorFurnitureParts(
  el: InteriorElement,
  floorBaseElevationY: number,
  floorHeight: number,
): BoxPart[] {
  const parts: BoxPart[] = [];
  const spec = INTERIOR_SYMBOL_BY_ID[el.symbol_id];
  const mat = el.material ?? spec?.default_material ?? "int_wood_sheesham";
  const rotRad = ((el.rotation_deg ?? 0) * Math.PI) / 180;
  const w = Math.max(0.15, el.width);
  const d = Math.max(0.15, el.depth);
  const h = Math.max(0.02, el.height);
  const y0 = spec?.ceiling_mounted ? floorBaseElevationY + Math.max(1.8, floorHeight - 0.15) - h : floorBaseElevationY;

  const push = (
    lx: number,
    ly: number,
    lz: number,
    sx: number,
    sy: number,
    sz: number,
    m: string = mat,
    colorOverride?: string,
  ) => {
    const [wx, wz] = rotateXZ(lx, lz, rotRad);
    parts.push({
      kind: "box",
      center: [el.x_m + wx, y0 + ly, el.z_m + wz],
      size: [Math.max(0.02, sx), Math.max(0.015, sy), Math.max(0.02, sz)],
      material: m,
      ...(colorOverride ? { color: colorOverride } : {}),
      rotationY: -rotRad,
      role: `interior:${el.symbol_id}`,
      elementId: el.id,
      floorIndex: el.floor,
      category: "decoration",
    });
  };

  switch (el.symbol_id) {
    case "sofa_l_shape": {
      const seatH = h * 0.48;
      // Main 3-seat base + chaise arm
      push(0, seatH * 0.5 + 0.06, -d * 0.22, w, seatH, d * 0.52, mat, el.color ?? undefined);
      push(-w * 0.30, seatH * 0.5 + 0.06, d * 0.20, w * 0.38, seatH, d * 0.56, mat, el.color ?? undefined);
      // Backrest & armrest
      push(0, h * 0.62, -d * 0.43, w, h * 0.68, d * 0.14, mat, el.color ?? undefined);
      push(-w * 0.45, h * 0.45, 0, 0.14, h * 0.55, d * 0.92, mat, el.color ?? undefined);
      push(w * 0.45, h * 0.45, -d * 0.22, 0.14, h * 0.55, d * 0.52, mat, el.color ?? undefined);
      // Accent throw cushions
      push(-w * 0.22, seatH + 0.14, -d * 0.28, 0.32, 0.24, 0.12, "int_fabric_velvet_teal");
      push(w * 0.16, seatH + 0.14, -d * 0.28, 0.32, 0.24, 0.12, "int_fabric_rust_khadi");
      break;
    }
    case "coffee_table": {
      push(0, h - 0.03, 0, w, 0.06, d, mat, el.color ?? undefined);
      push(0, h * 0.35, 0, w * 0.85, 0.03, d * 0.78, mat, el.color ?? undefined);
      for (const sx of [-w * 0.42, w * 0.42]) {
        for (const sz of [-d * 0.38, d * 0.38]) {
          push(sx, h * 0.48, sz, 0.06, h * 0.92, 0.06, "metal_black_ms");
        }
      }
      break;
    }
    case "tv_unit_console": {
      const credH = Math.min(0.55, h * 0.42);
      push(0, credH * 0.5 + 0.06, 0, w, credH, d, mat, el.color ?? undefined);
      push(0, Math.max(credH + 0.42, h * 0.72), -d * 0.18, w * 0.74, h * 0.48, 0.06, "metal_black_ms");
      push(0, Math.max(credH + 0.42, h * 0.72), -d * 0.14, w * 0.69, h * 0.42, 0.02, "int_paint_charcoal_slate");
      break;
    }
    case "shoe_rack_entry": {
      push(0, h * 0.42, 0, w, h * 0.76, d, mat, el.color ?? undefined);
      push(0, h * 0.84, 0, w * 0.96, 0.08, d * 0.94, "int_fabric_linen_beige");
      break;
    }
    case "bed_queen":
    case "bed_king": {
      const bedH = Math.min(0.46, h * 0.44);
      // Timber base + mattress
      push(0, 0.14, 0, w, 0.22, d, mat, el.color ?? undefined);
      push(0, bedH * 0.5 + 0.14, 0.04, w * 0.94, bedH * 0.72, d * 0.90, "int_paint_ivory_silk");
      // Quilted blanket runner + pillows
      push(0, bedH + 0.04, d * 0.20, w * 0.95, 0.04, d * 0.48, "int_fabric_velvet_teal");
      push(-w * 0.23, bedH + 0.06, -d * 0.30, w * 0.34, 0.11, 0.36, "int_paint_alabaster");
      push(w * 0.23, bedH + 0.06, -d * 0.30, w * 0.34, 0.11, 0.36, "int_paint_alabaster");
      // Tall headboard
      push(0, h * 0.52, -d * 0.46, w, h * 0.95, 0.10, mat, el.color ?? undefined);
      if (el.symbol_id === "bed_king") {
        push(-w * 0.56, 0.26, -d * 0.36, 0.38, 0.48, 0.38, mat);
        push(w * 0.56, 0.26, -d * 0.36, 0.38, 0.48, 0.38, mat);
      }
      break;
    }
    case "wardrobe_sliding": {
      push(0, h * 0.5, 0, w, h, d, mat, el.color ?? undefined);
      // Center vertical trim & teak handles
      push(0, h * 0.5, d * 0.505, 0.04, h * 0.96, 0.025, "int_wood_teak_veneer");
      push(-0.08, h * 0.48, d * 0.51, 0.03, 0.35, 0.03, "int_metal_brass_satin");
      push(0.08, h * 0.48, d * 0.51, 0.03, 0.35, 0.03, "int_metal_brass_satin");
      break;
    }
    case "study_desk_chair": {
      push(0, h * 0.92, -d * 0.16, w, 0.05, d * 0.58, mat, el.color ?? undefined);
      push(-w * 0.44, h * 0.46, -d * 0.16, 0.06, h * 0.90, d * 0.52, "metal_black_ms");
      push(w * 0.44, h * 0.46, -d * 0.16, 0.06, h * 0.90, d * 0.52, "metal_black_ms");
      // Chair
      push(0, 0.24, d * 0.26, 0.46, 0.44, 0.46, "int_fabric_velvet_teal");
      push(0, 0.62, d * 0.44, 0.44, 0.42, 0.08, "int_fabric_velvet_teal");
      break;
    }
    case "bookshelf_tall": {
      push(-w * 0.46, h * 0.5, 0, 0.05, h, d, mat, el.color ?? undefined);
      push(w * 0.46, h * 0.5, 0, 0.05, h, d, mat, el.color ?? undefined);
      push(0, h * 0.5, -d * 0.46, w, h, 0.03, mat, el.color ?? undefined);
      for (let s = 0; s < 5; s += 1) {
        const sy = 0.14 + (s * (h - 0.24)) / 4;
        push(0, sy, 0, w * 0.94, 0.04, d * 0.92, mat, el.color ?? undefined);
        if (s < 4) push(-w * 0.18 + s * 0.08, sy + 0.14, 0.02, 0.28, 0.22, d * 0.6, s % 2 === 0 ? "int_paint_royal_indigo" : "int_paint_warm_terracotta");
      }
      break;
    }
    case "dining_table_4":
    case "dining_table_6": {
      const topH = h;
      push(0, topH - 0.035, 0, w, 0.07, d * 0.64, mat, el.color ?? undefined);
      for (const sx of [-w * 0.42, w * 0.42]) {
        for (const sz of [-d * 0.25, d * 0.25]) {
          push(sx, (topH - 0.05) * 0.5, sz, 0.07, topH - 0.05, 0.07, "int_wood_sheesham");
        }
      }
      const cols = el.symbol_id === "dining_table_6" ? [-w * 0.30, 0, w * 0.30] : [-w * 0.24, w * 0.24];
      for (const cx of cols) {
        for (const side of [-1, 1]) {
          push(cx, 0.23, side * (d * 0.38), 0.38, 0.44, 0.38, "int_fabric_linen_beige");
          push(cx, 0.58, side * (d * 0.49), 0.38, 0.36, 0.06, "int_wood_sheesham");
        }
      }
      break;
    }
    case "kitchen_counter_l": {
      const baseH = h - 0.06;
      push(0, baseH * 0.5, -d * 0.34, w, baseH, d * 0.32, "int_wood_teak_veneer");
      push(0, h - 0.03, -d * 0.34, w + 0.02, 0.06, d * 0.34, mat, el.color ?? undefined);
      // Return L wing
      push(-w * 0.34, baseH * 0.5, d * 0.16, w * 0.32, baseH, d * 0.68, "int_wood_teak_veneer");
      push(-w * 0.34, h - 0.03, d * 0.16, w * 0.34, 0.06, d * 0.70, mat, el.color ?? undefined);
      // Stainless sink & upper wall cabinet
      push(w * 0.20, h + 0.02, -d * 0.34, 0.55, 0.04, 0.40, "metal_ss_brushed");
      push(0, h + 0.95, -d * 0.40, w * 0.85, 0.62, 0.32, "int_paint_ivory_silk");
      break;
    }
    case "bathroom_vanity_wc": {
      // Vanity cabinet + basin
      push(-w * 0.24, h * 0.46, 0, w * 0.46, h * 0.85, d * 0.86, "int_wood_teak_veneer");
      push(-w * 0.24, h * 0.92, 0, 0.45, 0.10, 0.38, mat, el.color ?? undefined);
      // Ceramic WC bowl + cistern
      push(w * 0.26, 0.22, 0.08, 0.40, 0.42, 0.52, mat, el.color ?? undefined);
      push(w * 0.26, 0.60, -0.18, 0.42, 0.38, 0.20, mat, el.color ?? undefined);
      break;
    }
    case "wash_basin_mirror": {
      push(0, 0.42, 0.04, w * 0.62, 0.78, d * 0.85, "int_wood_sheesham");
      push(0, 0.85, 0.04, w * 0.56, 0.12, d * 0.78, mat, el.color ?? undefined);
      push(0, h * 0.74, -d * 0.38, w * 0.85, h * 0.44, 0.04, "int_metal_brass_satin");
      push(0, h * 0.74, -d * 0.35, w * 0.76, h * 0.38, 0.02, "glass_clear");
      break;
    }
    case "staircase_wooden": {
      const steps = 9;
      for (let i = 0; i < steps; i += 1) {
        const sy = ((i + 0.5) * h) / steps;
        const sz = -d * 0.5 + ((i + 0.5) * d) / steps;
        push(0, sy, sz, w * 0.94, 0.07, (d / steps) * 1.05, mat, el.color ?? undefined);
      }
      push(-w * 0.46, h * 0.52, 0, 0.05, 0.06, d, "metal_black_ms");
      push(w * 0.46, h * 0.52, 0, 0.05, 0.06, d, "metal_black_ms");
      break;
    }
    case "pooja_mandap_unit": {
      push(0, 0.28, 0, w, 0.54, d, mat, el.color ?? undefined);
      push(-w * 0.44, h * 0.58, d * 0.40, 0.08, h * 0.56, 0.08, mat);
      push(w * 0.44, h * 0.58, d * 0.40, 0.08, h * 0.56, 0.08, mat);
      push(0, h * 0.58, -d * 0.42, w, h * 0.56, 0.06, mat);
      // Canopy shikhara + hanging brass bell
      push(0, h * 0.90, 0, w * 1.05, 0.16, d * 1.05, "int_metal_brass_satin");
      push(0, h * 0.72, 0.05, 0.10, 0.16, 0.10, "int_metal_brass_satin");
      break;
    }
    case "indoor_planter_ficus": {
      push(0, 0.22, 0, w * 0.65, 0.44, d * 0.65, mat, el.color ?? undefined);
      push(0, 0.56, 0, 0.07, 0.42, 0.07, "int_wood_sheesham");
      push(0, h * 0.76, 0, w * 0.92, h * 0.42, d * 0.92, "int_paint_pastel_sage");
      push(0.06, h * 0.88, -0.05, w * 0.64, h * 0.28, d * 0.64, "paint_sage");
      break;
    }
    case "ceiling_fan_modern": {
      push(0, h * 0.65, 0, 0.06, h * 0.7, 0.06, "int_metal_brass_satin");
      push(0, h * 0.25, 0, 0.22, 0.12, 0.22, "metal_black_ms");
      push(0, h * 0.25, 0, w, 0.03, 0.14, mat, el.color ?? undefined);
      push(0, h * 0.25, 0, 0.14, 0.03, d, mat, el.color ?? undefined);
      break;
    }
    case "chandelier_warm": {
      push(0, h * 0.65, 0, 0.04, h * 0.7, 0.04, mat, el.color ?? undefined);
      push(0, h * 0.24, 0, w * 0.82, 0.05, d * 0.82, mat, el.color ?? undefined);
      for (const [bx, bz] of [[-0.25, 0], [0.25, 0], [0, -0.25], [0, 0.25]]) {
        push(bx * w, h * 0.12, bz * d, 0.14, 0.16, 0.14, "int_paint_ivory_silk", "#FFF2CC");
      }
      break;
    }
    case "rug_woven_area": {
      push(0, h * 0.5, 0, w, h, d, mat, el.color ?? undefined);
      push(0, h + 0.004, 0, w * 0.86, 0.008, d * 0.82, "int_paint_soft_sand");
      break;
    }
  }
  return parts;
}

export function buildInteriorParts(
  g: StructureGeometry,
  interior: InteriorDesign | null | undefined,
): Part[] {
  if (!interior) return [];
  const parts: Part[] = [];
  const rooms = interior.rooms ?? [];
  const elements = interior.elements ?? [];

  for (const rm of rooms) {
    const yFloor = floorBaseY(g, rm.floor);
    const flH = floorClearHeight(g, rm.floor);
    const cx = rm.x + rm.width / 2;
    const cz = rm.z + rm.depth / 2;
    // Room flooring inlay sits crisply just above structural slab
    parts.push({
      kind: "box",
      center: [cx, yFloor + 0.014, cz],
      size: [Math.max(0.4, rm.width - 0.06), 0.024, Math.max(0.4, rm.depth - 0.06)],
      material: rm.flooring || "int_floor_vitrified_beige",
      role: "interior_floor",
      elementId: `room:${rm.id}`,
      floorIndex: rm.floor,
      category: "decoration",
    });

    // Room wall paint wainscot/liner along rear & left interior edges + low divider curb
    const paintH = Math.max(1.2, flH - 0.18);
    const linerY = yFloor + paintH / 2 + 0.02;
    const t = 0.04;
    parts.push({
      kind: "box",
      center: [cx, linerY, rm.z + t / 2 + 0.03],
      size: [Math.max(0.4, rm.width - 0.12), paintH, t],
      material: rm.wall_paint || "int_paint_ivory_silk",
      role: "interior_wall_paint",
      elementId: `room:${rm.id}`,
      floorIndex: rm.floor,
      category: "decoration",
    });
    parts.push({
      kind: "box",
      center: [rm.x + t / 2 + 0.03, linerY, cz],
      size: [t, paintH, Math.max(0.4, rm.depth - 0.12)],
      material: rm.wall_paint || "int_paint_ivory_silk",
      role: "interior_wall_paint",
      elementId: `room:${rm.id}`,
      floorIndex: rm.floor,
      category: "decoration",
    });
  }

  for (const el of elements) {
    if (el.visible === false) continue;
    const yFloor = floorBaseY(g, el.floor);
    const flH = floorClearHeight(g, el.floor);
    parts.push(...buildInteriorFurnitureParts(el, yFloor, flH));
  }
  return parts;
}

export function clampFurnitureInsideBuilding(
  el: InteriorElement,
  g: StructureGeometry,
): InteriorElement {
  const hw = Math.max(1.0, (g.width || 10) / 2 - 0.25);
  const hd = Math.max(1.0, (g.depth || 10) / 2 - 0.25);
  const rot = ((el.rotation_deg ?? 0) * Math.PI) / 180;
  const bw = Math.abs(el.width * Math.cos(rot)) + Math.abs(el.depth * Math.sin(rot));
  const bd = Math.abs(el.width * Math.sin(rot)) + Math.abs(el.depth * Math.cos(rot));
  const minX = -hw + bw / 2;
  const maxX = hw - bw / 2;
  const minZ = -hd + bd / 2;
  const maxZ = hd - bd / 2;
  return {
    ...el,
    x_m: Number((minX <= maxX ? Math.max(minX, Math.min(maxX, el.x_m)) : 0).toFixed(3)),
    z_m: Number((minZ <= maxZ ? Math.max(minZ, Math.min(maxZ, el.z_m)) : 0).toFixed(3)),
  };
}

export function findRoomAtPoint(rooms: InteriorRoom[], floor: number, xM: number, zM: number): InteriorRoom | null {
  return (
    rooms.find(
      (r) =>
        r.floor === floor &&
        xM >= r.x &&
        xM <= r.x + r.width &&
        zM >= r.z &&
        zM <= r.z + r.depth,
    ) ??
    rooms.find((r) => r.floor === floor) ??
    null
  );
}

export function checkFurnitureDoorwayClearance(
  el: InteriorElement,
  g: StructureGeometry,
): { ok: boolean; reason?: string } {
  const spec = INTERIOR_SYMBOL_BY_ID[el.symbol_id];
  if (spec?.ceiling_mounted || el.symbol_id === "rug_woven_area") return { ok: true };
  const w = Math.max(2, g.width || 10);
  const d = Math.max(2, g.depth || 10);
  const hw = w / 2;
  const hd = d / 2;
  const rot = ((el.rotation_deg ?? 0) * Math.PI) / 180;
  const bw = Math.abs(el.width * Math.cos(rot)) + Math.abs(el.depth * Math.sin(rot));
  const bd = Math.abs(el.width * Math.sin(rot)) + Math.abs(el.depth * Math.cos(rot));
  const ex0 = el.x_m - bw / 2;
  const ex1 = el.x_m + bw / 2;
  const ez0 = el.z_m - bd / 2;
  const ez1 = el.z_m + bd / 2;
  if (ex0 < -hw + 0.12 || ex1 > hw - 0.12 || ez0 < -hd + 0.12 || ez1 > hd - 0.12) {
    return { ok: false, reason: "Furniture extends outside building perimeter" };
  }
  const clearD = 0.85;
  for (const op of g.openings ?? []) {
    if (op.type !== "door" || op.floor !== el.floor) continue;
    let dx0 = 0;
    let dx1 = 0;
    let dz0 = 0;
    let dz1 = 0;
    if (op.facade === "front") {
      dx0 = -hw + op.x;
      dx1 = dx0 + op.width;
      dz0 = hd - 0.25 - clearD;
      dz1 = hd - 0.15;
    } else if (op.facade === "rear") {
      dx0 = hw - op.x - op.width;
      dx1 = dx0 + op.width;
      dz0 = -hd + 0.15;
      dz1 = -hd + 0.25 + clearD;
    } else if (op.facade === "left") {
      dx0 = -hw + 0.15;
      dx1 = -hw + 0.25 + clearD;
      dz0 = -hd + op.x;
      dz1 = dz0 + op.width;
    } else {
      dx0 = hw - 0.25 - clearD;
      dx1 = hw - 0.15;
      dz0 = hd - op.x - op.width;
      dz1 = dz0 + op.width;
    }
    if (ex0 + 0.02 < dx1 && ex1 - 0.02 > dx0 && ez0 + 0.02 < dz1 && ez1 - 0.02 > dz0) {
      return { ok: false, reason: `Keep ${op.facade} doorway entrance clear` };
    }
  }
  return { ok: true };
}
