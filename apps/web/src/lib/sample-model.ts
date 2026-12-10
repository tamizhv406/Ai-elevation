import type { ElevationDesign, StructureGeometry } from "@aes/shared";

/**
 * Illustrative two-storey building used only by the Material Studio preview when no real design is chosen.
 * It is labelled as a sample in the UI and is never saved or shown as project data.
 */
export const SAMPLE_GEOMETRY: StructureGeometry = {
  units: "m",
  width: 9,
  depth: 12,
  plinth_height: 0.45,
  floors: [{ index: 0, height: 3.1, label: "Ground" }, { index: 1, height: 3.0, label: "First" }],
  roof: { type: "flat", pitch_deg: 25, overhang: 0.4, parapet_height: 1.0 },
  openings: [
    { id: "s_d1", facade: "front", floor: 0, type: "door", x: 1.0, width: 1.2, sill: 0, height: 2.1, provenance: "user_confirmed" },
    { id: "s_w1", facade: "front", floor: 0, type: "window", x: 4.2, width: 2.4, sill: 0.9, height: 1.5, provenance: "user_confirmed" },
    { id: "s_w2", facade: "front", floor: 1, type: "window", x: 1.0, width: 1.5, sill: 0.9, height: 1.4, provenance: "user_confirmed" },
    { id: "s_w3", facade: "front", floor: 1, type: "window", x: 4.2, width: 2.4, sill: 0.3, height: 2.1, provenance: "user_confirmed" },
    { id: "s_w4", facade: "left", floor: 0, type: "window", x: 4.0, width: 1.5, sill: 0.9, height: 1.4, provenance: "user_confirmed" },
    { id: "s_w5", facade: "right", floor: 1, type: "window", x: 5.0, width: 1.5, sill: 0.9, height: 1.4, provenance: "user_confirmed" },
  ],
  balconies: [{ id: "s_b1", facade: "front", floor: 1, x: 3.9, width: 3.0, depth: 1.2, provenance: "user_confirmed" }],
  staircase: null,
  provenance: { width: "user_confirmed", depth: "user_confirmed", floor_height: "user_confirmed" },
};

export const SAMPLE_DESIGN: ElevationDesign = {
  schema_version: 1,
  style: "contemporary",
  variant_seed: 1,
  palette: {},
  zones: {
    walls_primary: "paint_warm_white",
    walls_secondary: "paint_cool_grey",
    accent: "stone_sandstone_beige",
    plinth: "stone_kota_grey",
    parapet: "paint_warm_white",
    window_frames: "metal_black_ms",
    glass: "glass_tinted_grey",
    railing: "glass_clear",
    roof: "concrete_exposed",
    door: "wood_teak",
    trim: "paint_charcoal",
  },
  elements: [
    { id: "s_e1", type: "cladding_panel", facade: "front", x: 7.2, width: 1.5, y: 0.45, height: 6.1, depth: 0.08, material: "stone_slate_stack" },
  ],
  balcony_style: "glass",
  lighting: { facade_uplights: false, cove_lighting: false, color_temperature_k: 3000, intensity: 1 },
  budget: "standard",
  rationale: "Sample building for previewing materials.",
};
