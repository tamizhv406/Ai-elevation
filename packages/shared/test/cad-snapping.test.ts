import { describe, expect, it } from "vitest";
import {
  applyOrtho45Lock,
  clampOpeningX,
  collectSnapCandidates,
  createCadHistory,
  moveOpeningAlongHostWall,
  movePolygonVertexAndWalls,
  moveWallSegmentParallel,
  pushCadHistory,
  redoCadHistory,
  resizeWallAlongAxis,
  resolveCadSnap,
  snapToGrid,
  undoCadHistory,
} from "../src/cad-snapping";
import { structureToHomeScene } from "../src/home-scene";
import { house } from "./fixtures";

describe("2D CAD Snapping & Interactive Geometry Engine (R2.4)", () => {
  it("snaps cleanly to 0.05 m, 0.10 m, and 0.25 m metric grids", () => {
    expect(snapToGrid([3.124, 4.876], 0.05)).toEqual([3.1, 4.9]);
    expect(snapToGrid([3.14, 4.86], 0.1)).toEqual([3.1, 4.9]);
    expect(snapToGrid([3.14, 4.86], 0.25)).toEqual([3.25, 4.75]);
    expect(snapToGrid([3.1234, 4.8766], 0)).toEqual([3.123, 4.877]);
  });

  it("snaps to endpoints and midpoints within 0.15 m and prioritizes endpoints", () => {
    const poly: [number, number][] = [
      [0, 0],
      [8, 0],
      [8, 10],
      [0, 10],
    ];
    const candidates = collectSnapCandidates(poly, [
      { id: "iw_1", floor: 0, kind: "interior", x1: 4, z1: 0, x2: 4, z2: 10, thickness: 0.15, provenance: "inferred" },
    ]);

    // Within 0.15 m of corner (8, 0)
    const endSnap = resolveCadSnap([7.91, 0.08], candidates, { gridStep: 0.1 });
    expect(endSnap.kind).toBe("endpoint");
    expect(endSnap.label).toBe("Endpoint");
    expect(endSnap.point).toEqual([8, 0]);

    // Within 0.15 m of interior wall midpoint (4, 5)
    const midSnap = resolveCadSnap([4.06, 4.92], candidates, { gridStep: 0.1 });
    expect(midSnap.kind).toBe("midpoint");
    expect(midSnap.label).toBe("Midpoint");
    expect(midSnap.point).toEqual([4, 5]);

    // Outside 0.15 m falls back to grid snap
    const gridSnap = resolveCadSnap([2.33, 2.77], candidates, { gridStep: 0.25 });
    expect(gridSnap.kind).toBe("grid");
    expect(gridSnap.point).toEqual([2.25, 2.75]);
  });

  it("locks wall drawing/dragging to 45-degree increments with ortho lock", () => {
    const diag = applyOrtho45Lock([2, 2], [5.1, 4.9], 0.05);
    expect(diag.angleDeg).toBe(45);
    expect(diag.point[0]).toBeCloseTo(diag.point[1], 2);

    const vert = resolveCadSnap([2.18, 6.22], [], {
      gridStep: 0.1,
      orthoEnabled: true,
      orthoOrigin: [2, 2],
    });
    expect(vert.kind).toBe("ortho");
    expect(vert.angleDeg).toBe(90);
    expect(vert.point).toEqual([2, 6.2]);
  });

  it("moves connected wall endpoints on vertex drag and blocks self-intersecting drops", () => {
    const poly: [number, number][] = [
      [0, 0],
      [8, 0],
      [8, 10],
      [0, 10],
    ];
    const walls = [
      { id: "ew_1", floor: 0, kind: "exterior" as const, x1: 0, z1: 0, x2: 8, z2: 0, thickness: 0.23, provenance: "inferred" as const },
      { id: "ew_2", floor: 0, kind: "exterior" as const, x1: 8, z1: 0, x2: 8, z2: 10, thickness: 0.23, provenance: "inferred" as const },
      { id: "iw_untouched", floor: 0, kind: "interior" as const, x1: 0, z1: 5, x2: 4, z2: 5, thickness: 0.15, provenance: "inferred" as const },
    ];

    const validMove = movePolygonVertexAndWalls(poly, walls, 0, 1, [9.5, 0], "measured");
    expect(validMove.valid).toBe(true);
    expect(validMove.polygon[1]).toEqual([9.5, 0]);
    expect(validMove.walls.find((w) => w.id === "ew_1")?.x2).toBe(9.5);
    expect(validMove.walls.find((w) => w.id === "ew_2")?.x1).toBe(9.5);
    expect(validMove.walls.find((w) => w.id === "ew_1")?.provenance).toBe("measured");
    // Untouched wall retains original inferred provenance
    expect(validMove.walls.find((w) => w.id === "iw_untouched")?.provenance).toBe("inferred");

    // Self-intersecting drag (pulling vertex 1 across opposite edge 2->3) is blocked
    const invalidMove = movePolygonVertexAndWalls(poly, walls, 0, 1, [2, 14], "measured");
    expect(invalidMove.valid).toBe(false);
    expect(invalidMove.reason).toBe("self_intersection");
    expect(invalidMove.offendingEdges.length).toBeGreaterThanOrEqual(2);
  });

  it("shifts wall segments parallel to normal and resizes along axis cleanly", () => {
    const poly: [number, number][] = [
      [0, 0],
      [8, 0],
      [8, 10],
      [0, 10],
    ];
    // Edge 1 goes (8,0)->(8,10), normal [-1, 0]; deltaNormalM = -1.5 shifts +1.5 m along +X
    const shifted = moveWallSegmentParallel(poly, [], 0, { kind: "poly_edge", edgeIdx: 1 }, -1.5, "measured");
    expect(shifted.valid).toBe(true);
    expect(shifted.polygon[1]).toEqual([9.5, 0]);
    expect(shifted.polygon[2]).toEqual([9.5, 10]);

    const resized = resizeWallAlongAxis(poly, [], 0, { kind: "poly_edge", edgeIdx: 0 }, 11.2, "measured");
    expect(resized.valid).toBe(true);
    expect(resized.polygon[1]).toEqual([11.2, 0]);
    expect(resized.polygon[2]).toEqual([11.2, 10]);
  });

  it("clamps opening axis drag within [0.10 m, wallLength - width - 0.10 m] and rejects overlaps", () => {
    expect(clampOpeningX(-1.5, 1.2, 8.0)).toBe(0.1);
    expect(clampOpeningX(7.5, 1.2, 8.0)).toBe(6.7);

    const g = house({
      width: 9,
      depth: 10,
      openings: [
        { id: "d1", facade: "front", floor: 0, type: "door", x: 1.0, width: 1.0, sill: 0, height: 2.1, provenance: "inferred", height_known: false },
        { id: "w1", facade: "front", floor: 0, type: "window", x: 4.5, width: 1.5, sill: 0.9, height: 1.2, provenance: "inferred", height_known: false },
      ],
    });

    // Dragging w1 onto d1 triggers overlap guard
    const clash = moveOpeningAlongHostWall(g, "w1", 1.3);
    expect(clash.overlappingIds).toEqual(["d1"]);

    // Dragging w1 into valid region clears overlap and clamps cleanly
    const ok = moveOpeningAlongHostWall(g, "w1", 9.0);
    expect(ok.overlappingIds).toEqual([]);
    expect(ok.clampedX).toBe(7.4); // 9.0 - 1.5 - 0.10

    // Moving an unverified-height opening keeps height_known=false -> height remains unknown in HomeScene
    const hs = structureToHomeScene({
      ...g,
      openings: [
        { ...g.openings[0], x: 2.0, provenance: "measured", verification_status: "needs_review" },
        g.openings[1],
      ],
    });
    const movedDoor = hs.openings.find((o) => o.id === "d1")!;
    const untouchedWin = hs.openings.find((o) => o.id === "w1")!;
    expect(movedDoor.source).toBe("USER_ENTERED");
    expect(movedDoor.height_known).toBe(false);
    expect(movedDoor.height.value).toBeNull();
    expect(movedDoor.height.verification_status).toBe("unknown");
    expect(untouchedWin.source).toBe("AI_INFERRED");
  });

  it("maintains Undo/Redo history integrity across completed moves", () => {
    const s0 = createCadHistory({ x: 1 });
    const s1 = pushCadHistory(s0, { x: 2 });
    const s2 = pushCadHistory(s1, { x: 3 });

    const u1 = undoCadHistory(s2);
    expect(u1.present).toEqual({ x: 2 });
    expect(u1.future).toEqual([{ x: 3 }]);

    const u2 = undoCadHistory(u1);
    expect(u2.present).toEqual({ x: 1 });
    expect(undoCadHistory(u2).present).toEqual({ x: 1 }); // floor clamp

    const r1 = redoCadHistory(u2);
    expect(r1.present).toEqual({ x: 2 });

    // New edit after undo clears redo branch
    const branch = pushCadHistory(r1, { x: 99 });
    expect(branch.future).toEqual([]);
    expect(branch.present).toEqual({ x: 99 });
  });
});
