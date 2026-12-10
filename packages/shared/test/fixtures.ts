import type { StructureGeometry } from "../src/types";

export function house(overrides: Partial<StructureGeometry> = {}): StructureGeometry {
  return {
    width: 9, depth: 12, plinth_height: 0.45,
    floors: [{ index: 0, height: 3.1, label: "Ground" }, { index: 1, height: 3.0, label: "First" }],
    roof: { type: "flat", pitch_deg: 25, overhang: 0.4, parapet_height: 1.0 },
    openings: [
      { id: "d1", facade: "front", floor: 0, type: "door", x: 1.0, width: 1.2, sill: 0, height: 2.1, provenance: "user_confirmed" },
      { id: "w1", facade: "front", floor: 0, type: "window", x: 4.0, width: 1.8, sill: 0.9, height: 1.4, provenance: "user_confirmed" },
      { id: "w2", facade: "front", floor: 1, type: "window", x: 4.0, width: 1.8, sill: 0.9, height: 1.4, provenance: "user_confirmed" },
      { id: "w3", facade: "left", floor: 1, type: "window", x: 3.0, width: 1.2, sill: 0.9, height: 1.2, provenance: "inferred" },
    ],
    balconies: [{ id: "b1", facade: "front", floor: 1, x: 3.5, width: 3, depth: 1.2, provenance: "user_confirmed" }],
    staircase: null,
    provenance: { width: "user_confirmed", depth: "user_confirmed", floor_height: "user_confirmed" },
    ...overrides,
  } as StructureGeometry;
}
