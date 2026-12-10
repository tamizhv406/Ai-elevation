// Clean-room 2D CAD snapping, constrained wall/vertex/opening moves, and Undo/Redo history helpers (R2.4).
import { findOpeningOverlaps, hasSelfIntersectingPolygon } from "./geometry-engine";
import { facadeLength } from "./model";
import type { Vec2 } from "./polygon";
import type { Opening, Provenance, StructureGeometry, WallSegment } from "./types";

export type GridSnapStep = 0 | 0.05 | 0.1 | 0.25;
export type SnapKind = "endpoint" | "midpoint" | "ortho" | "grid" | "none";

export interface SnapCandidatePoint {
  point: Vec2;
  kind: "endpoint" | "midpoint";
  id?: string;
}

export interface SnapTarget {
  point: Vec2;
  kind: SnapKind;
  label: string | null;
  refId?: string;
  angleDeg?: number;
  lengthM?: number;
}

export const VERTEX_SNAP_RADIUS_M = 0.15;
export const OPENING_EDGE_CLEARANCE_M = 0.1;
export const MIN_WALL_LENGTH_M = 0.25;
const ENDPOINT_MATCH_TOL_M = 0.05;

export function roundM(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function snapToGrid(pt: Vec2, stepM: GridSnapStep): Vec2 {
  if (stepM <= 0) return [roundM(pt[0]), roundM(pt[1])];
  return [
    roundM(Math.round(pt[0] / stepM) * stepM),
    roundM(Math.round(pt[1] / stepM) * stepM),
  ];
}

export function applyOrtho45Lock(
  origin: Vec2,
  target: Vec2,
  gridStep: GridSnapStep = 0,
): { point: Vec2; angleDeg: number; lengthM: number } {
  const dx = target[0] - origin[0];
  const dz = target[1] - origin[1];
  const rawLen = Math.hypot(dx, dz);
  if (rawLen < 1e-6) {
    return { point: [roundM(origin[0]), roundM(origin[1])], angleDeg: 0, lengthM: 0 };
  }
  const theta = Math.atan2(dz, dx);
  const stepRad = Math.PI / 4;
  const snappedTheta = Math.round(theta / stepRad) * stepRad;
  const ux = Math.cos(snappedTheta);
  const uz = Math.sin(snappedTheta);
  let projLen = Math.max(0, dx * ux + dz * uz);
  if (gridStep > 0) {
    projLen = Math.round(projLen / gridStep) * gridStep;
  }
  const rawDeg = Math.round((snappedTheta * 180) / Math.PI);
  const angleDeg = ((rawDeg % 360) + 360) % 360;
  return {
    point: [roundM(origin[0] + ux * projLen), roundM(origin[1] + uz * projLen)],
    angleDeg,
    lengthM: roundM(projLen),
  };
}

export function collectSnapCandidates(
  poly: Vec2[],
  walls: WallSegment[],
  opts?: { excludePolyIdx?: number; excludeWallIds?: string[] },
): SnapCandidatePoint[] {
  const out: SnapCandidatePoint[] = [];
  const exPoly = opts?.excludePolyIdx;
  const exWalls = new Set(opts?.excludeWallIds ?? []);
  const n = poly.length;

  for (let i = 0; i < n; i++) {
    if (i !== exPoly) {
      out.push({ point: [poly[i][0], poly[i][1]], kind: "endpoint", id: `poly_v_${i}` });
    }
    const nxt = (i + 1) % n;
    if (i !== exPoly && nxt !== exPoly) {
      out.push({
        point: [(poly[i][0] + poly[nxt][0]) / 2, (poly[i][1] + poly[nxt][1]) / 2],
        kind: "midpoint",
        id: `poly_m_${i}`,
      });
    }
  }

  for (const w of walls) {
    if (exWalls.has(w.id)) continue;
    out.push({ point: [w.x1, w.z1], kind: "endpoint", id: `${w.id}_1` });
    out.push({ point: [w.x2, w.z2], kind: "endpoint", id: `${w.id}_2` });
    out.push({
      point: [(w.x1 + w.x2) / 2, (w.z1 + w.z2) / 2],
      kind: "midpoint",
      id: `${w.id}_m`,
    });
  }

  return out;
}

export function resolveCadSnap(
  rawPt: Vec2,
  candidates: SnapCandidatePoint[],
  opts: {
    gridStep?: GridSnapStep;
    orthoEnabled?: boolean;
    orthoOrigin?: Vec2 | null;
    vertexSnapRadiusM?: number;
  } = {},
): SnapTarget {
  const radius = opts.vertexSnapRadiusM ?? VERTEX_SNAP_RADIUS_M;
  const gridStep = opts.gridStep ?? 0.1;

  // Prefer endpoints over midpoints within snap radius
  let bestEndpoint: { c: SnapCandidatePoint; d: number } | null = null;
  let bestMidpoint: { c: SnapCandidatePoint; d: number } | null = null;

  for (const c of candidates) {
    const d = Math.hypot(rawPt[0] - c.point[0], rawPt[1] - c.point[1]);
    if (d > radius) continue;
    if (c.kind === "endpoint") {
      if (!bestEndpoint || d < bestEndpoint.d) bestEndpoint = { c, d };
    } else if (!bestMidpoint || d < bestMidpoint.d) {
      bestMidpoint = { c, d };
    }
  }

  const chosen = bestEndpoint?.c ?? bestMidpoint?.c ?? null;
  if (chosen) {
    const pt: Vec2 = [roundM(chosen.point[0]), roundM(chosen.point[1])];
    const origin = opts.orthoOrigin;
    let angleDeg: number | undefined;
    let lengthM: number | undefined;
    if (origin) {
      const dx = pt[0] - origin[0];
      const dz = pt[1] - origin[1];
      lengthM = roundM(Math.hypot(dx, dz));
      angleDeg = ((Math.round((Math.atan2(dz, dx) * 180) / Math.PI) % 360) + 360) % 360;
    }
    return {
      point: pt,
      kind: chosen.kind,
      label: chosen.kind === "endpoint" ? "Endpoint" : "Midpoint",
      refId: chosen.id,
      angleDeg,
      lengthM,
    };
  }

  if (opts.orthoEnabled && opts.orthoOrigin) {
    const locked = applyOrtho45Lock(opts.orthoOrigin, rawPt, gridStep);
    return {
      point: locked.point,
      kind: "ortho",
      label: `${locked.angleDeg}°`,
      angleDeg: locked.angleDeg,
      lengthM: locked.lengthM,
    };
  }

  if (gridStep > 0) {
    const pt = snapToGrid(rawPt, gridStep);
    const origin = opts.orthoOrigin;
    const dx = origin ? pt[0] - origin[0] : 0;
    const dz = origin ? pt[1] - origin[1] : 0;
    return {
      point: pt,
      kind: "grid",
      label: null,
      ...(origin
        ? {
            angleDeg: ((Math.round((Math.atan2(dz, dx) * 180) / Math.PI) % 360) + 360) % 360,
            lengthM: roundM(Math.hypot(dx, dz)),
          }
        : {}),
    };
  }

  const pt: Vec2 = [roundM(rawPt[0]), roundM(rawPt[1])];
  const origin = opts.orthoOrigin;
  const dx = origin ? pt[0] - origin[0] : 0;
  const dz = origin ? pt[1] - origin[1] : 0;
  return {
    point: pt,
    kind: "none",
    label: null,
    ...(origin
      ? {
          angleDeg: ((Math.round((Math.atan2(dz, dx) * 180) / Math.PI) % 360) + 360) % 360,
          lengthM: roundM(Math.hypot(dx, dz)),
        }
      : {}),
  };
}

function orient2d(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segsIntersectProper(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  const o1 = orient2d(a1, a2, b1);
  const o2 = orient2d(a1, a2, b2);
  const o3 = orient2d(b1, b2, a1);
  const o4 = orient2d(b1, b2, a2);
  return o1 * o2 < -1e-6 && o3 * o4 < -1e-6;
}

export function findSelfIntersectingEdges(pts: Vec2[]): Set<number> {
  const offending = new Set<number>();
  const n = pts.length;
  if (n < 4) return offending;
  for (let i = 0; i < n; i++) {
    const a1 = pts[i];
    const a2 = pts[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const b1 = pts[j];
      const b2 = pts[(j + 1) % n];
      if (segsIntersectProper(a1, a2, b1, b2)) {
        offending.add(i);
        offending.add(j);
      }
    }
  }
  return offending;
}

function pointsClose(a: Vec2, b: Vec2, tol = ENDPOINT_MATCH_TOL_M): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
}

function editedWallProvenance(existing?: Provenance, requested: Provenance = "measured"): Provenance {
  if (existing === "user_confirmed" && requested === "user_confirmed") return "user_confirmed";
  return requested;
}

function hasShortPolyEdge(poly: Vec2[], minLen = MIN_WALL_LENGTH_M): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < minLen) return true;
  }
  return false;
}

function updateConnectedWallsForPointMove(
  walls: WallSegment[],
  floorIndex: number,
  moves: { from: Vec2; to: Vec2 }[],
  requestedProv: Provenance,
): WallSegment[] {
  return walls.map((w) => {
    if (w.floor !== floorIndex) return w;
    let x1 = w.x1;
    let z1 = w.z1;
    let x2 = w.x2;
    let z2 = w.z2;
    let changed = false;
    for (const m of moves) {
      if (pointsClose([x1, z1], m.from)) {
        x1 = m.to[0];
        z1 = m.to[1];
        changed = true;
      }
      if (pointsClose([x2, z2], m.from)) {
        x2 = m.to[0];
        z2 = m.to[1];
        changed = true;
      }
    }
    if (!changed) return w;
    return {
      ...w,
      x1: roundM(x1),
      z1: roundM(z1),
      x2: roundM(x2),
      z2: roundM(z2),
      provenance: editedWallProvenance(w.provenance, requestedProv),
      verification_status: requestedProv === "user_confirmed" ? "confirmed" : (w.verification_status ?? "confirmed"),
    };
  });
}

export interface CadEditResult {
  valid: boolean;
  reason?: "self_intersection" | "degenerate_edge" | "invalid_length";
  offendingEdges: number[];
  polygon: Vec2[];
  walls: WallSegment[];
}

export function movePolygonVertexAndWalls(
  poly: Vec2[],
  walls: WallSegment[],
  floorIndex: number,
  vertexIdx: number,
  nextPt: Vec2,
  requestedProv: Provenance = "measured",
): CadEditResult {
  if (vertexIdx < 0 || vertexIdx >= poly.length) {
    return { valid: false, reason: "degenerate_edge", offendingEdges: [], polygon: poly, walls };
  }
  const oldPt = poly[vertexIdx];
  const clampedPt: Vec2 = [roundM(nextPt[0]), roundM(nextPt[1])];
  const nextPoly = poly.map((v, i) => (i === vertexIdx ? clampedPt : ([v[0], v[1]] as Vec2)));
  const offending = Array.from(findSelfIntersectingEdges(nextPoly));
  if (offending.length > 0 || hasSelfIntersectingPolygon(nextPoly)) {
    return { valid: false, reason: "self_intersection", offendingEdges: offending, polygon: nextPoly, walls };
  }
  if (hasShortPolyEdge(nextPoly)) {
    return { valid: false, reason: "degenerate_edge", offendingEdges: [], polygon: poly, walls };
  }
  const nextWalls = updateConnectedWallsForPointMove(walls, floorIndex, [{ from: oldPt, to: clampedPt }], requestedProv);
  return { valid: true, offendingEdges: [], polygon: nextPoly, walls: nextWalls };
}

function lineIntersect(p1: Vec2, d1: Vec2, p2: Vec2, d2: Vec2): Vec2 | null {
  const cross = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(cross) < 0.12) return null;
  const dx = p2[0] - p1[0];
  const dz = p2[1] - p1[1];
  const t = (dx * d2[1] - dz * d2[0]) / cross;
  return [roundM(p1[0] + t * d1[0]), roundM(p1[1] + t * d1[1])];
}

export function findPolygonEdgeForWall(poly: Vec2[], wall: WallSegment): number {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (
      (pointsClose(a, [wall.x1, wall.z1], 0.15) && pointsClose(b, [wall.x2, wall.z2], 0.15)) ||
      (pointsClose(a, [wall.x2, wall.z2], 0.15) && pointsClose(b, [wall.x1, wall.z1], 0.15))
    ) {
      return i;
    }
  }
  return -1;
}

export function moveWallSegmentParallel(
  poly: Vec2[],
  walls: WallSegment[],
  floorIndex: number,
  target: { kind: "poly_edge"; edgeIdx: number } | { kind: "wall"; wallId: string },
  deltaNormalM: number,
  requestedProv: Provenance = "measured",
): CadEditResult {
  let edgeIdx = target.kind === "poly_edge" ? target.edgeIdx : -1;
  if (target.kind === "wall") {
    const wall = walls.find((w) => w.id === target.wallId);
    if (!wall) return { valid: false, reason: "degenerate_edge", offendingEdges: [], polygon: poly, walls };
    if (wall.kind === "exterior") {
      edgeIdx = findPolygonEdgeForWall(poly, wall);
    }
    if (edgeIdx < 0) {
      // Interior wall (or standalone wall) shifted parallel to its normal
      const dx = wall.x2 - wall.x1;
      const dz = wall.z2 - wall.z1;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) return { valid: false, reason: "degenerate_edge", offendingEdges: [], polygon: poly, walls };
      const u: Vec2 = [dx / len, dz / len];
      const n: Vec2 = [-dz / len, dx / len];
      const oldA: Vec2 = [wall.x1, wall.z1];
      const oldB: Vec2 = [wall.x2, wall.z2];
      const shiftA: Vec2 = [roundM(oldA[0] + n[0] * deltaNormalM), roundM(oldA[1] + n[1] * deltaNormalM)];
      const shiftB: Vec2 = [roundM(oldB[0] + n[0] * deltaNormalM), roundM(oldB[1] + n[1] * deltaNormalM)];
      const nextWalls = walls.map((w) => {
        if (w.floor !== floorIndex) return w;
        if (w.id === wall.id) {
          return {
            ...w,
            x1: shiftA[0],
            z1: shiftA[1],
            x2: shiftB[0],
            z2: shiftB[1],
            provenance: editedWallProvenance(w.provenance, requestedProv),
            verification_status: requestedProv === "user_confirmed" ? "confirmed" : (w.verification_status ?? "confirmed"),
          };
        }
        // Stretch/trim connected interior walls attached to A or B along their own axis
        let x1 = w.x1;
        let z1 = w.z1;
        let x2 = w.x2;
        let z2 = w.z2;
        let changed = false;
        const wdx = w.x2 - w.x1;
        const wdz = w.z2 - w.z1;
        const wlen = Math.hypot(wdx, wdz);
        const wu: Vec2 = wlen > 1e-4 ? [wdx / wlen, wdz / wlen] : [1, 0];
        if (pointsClose([x1, z1], oldA)) {
          const hit = lineIntersect(shiftA, u, [x1, z1], wu);
          x1 = hit ? hit[0] : shiftA[0];
          z1 = hit ? hit[1] : shiftA[1];
          changed = true;
        } else if (pointsClose([x1, z1], oldB)) {
          const hit = lineIntersect(shiftB, u, [x1, z1], wu);
          x1 = hit ? hit[0] : shiftB[0];
          z1 = hit ? hit[1] : shiftB[1];
          changed = true;
        }
        if (pointsClose([x2, z2], oldA)) {
          const hit = lineIntersect(shiftA, u, [x2, z2], wu);
          x2 = hit ? hit[0] : shiftA[0];
          z2 = hit ? hit[1] : shiftA[1];
          changed = true;
        } else if (pointsClose([x2, z2], oldB)) {
          const hit = lineIntersect(shiftB, u, [x2, z2], wu);
          x2 = hit ? hit[0] : shiftB[0];
          z2 = hit ? hit[1] : shiftB[1];
          changed = true;
        }
        if (!changed) return w;
        return {
          ...w,
          x1: roundM(x1),
          z1: roundM(z1),
          x2: roundM(x2),
          z2: roundM(z2),
          provenance: editedWallProvenance(w.provenance, requestedProv),
        };
      });
      return { valid: true, offendingEdges: [], polygon: poly, walls: nextWalls };
    }
  }

  const N = poly.length;
  if (edgeIdx < 0 || edgeIdx >= N || N < 3) {
    return { valid: false, reason: "degenerate_edge", offendingEdges: [], polygon: poly, walls };
  }
  const idxA = edgeIdx;
  const idxB = (edgeIdx + 1) % N;
  const idxPrev = (edgeIdx - 1 + N) % N;
  const idxNext = (edgeIdx + 2) % N;
  const A = poly[idxA];
  const B = poly[idxB];
  const prev = poly[idxPrev];
  const next = poly[idxNext];
  const dx = B[0] - A[0];
  const dz = B[1] - A[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return { valid: false, reason: "degenerate_edge", offendingEdges: [], polygon: poly, walls };
  const u: Vec2 = [dx / len, dz / len];
  const nVec: Vec2 = [-dz / len, dx / len];
  const shiftA: Vec2 = [roundM(A[0] + nVec[0] * deltaNormalM), roundM(A[1] + nVec[1] * deltaNormalM)];
  const shiftB: Vec2 = [roundM(B[0] + nVec[0] * deltaNormalM), roundM(B[1] + nVec[1] * deltaNormalM)];

  const prevLen = Math.hypot(A[0] - prev[0], A[1] - prev[1]);
  const prevDir: Vec2 = prevLen > 1e-4 ? [(A[0] - prev[0]) / prevLen, (A[1] - prev[1]) / prevLen] : nVec;
  const nextLen = Math.hypot(next[0] - B[0], next[1] - B[1]);
  const nextDir: Vec2 = nextLen > 1e-4 ? [(next[0] - B[0]) / nextLen, (next[1] - B[1]) / nextLen] : nVec;

  const newA = lineIntersect(shiftA, u, prev, prevDir) ?? shiftA;
  const newB = lineIntersect(shiftB, u, next, nextDir) ?? shiftB;

  const nextPoly = poly.map((v, i) => (i === idxA ? newA : i === idxB ? newB : ([v[0], v[1]] as Vec2)));
  const offending = Array.from(findSelfIntersectingEdges(nextPoly));
  if (offending.length > 0 || hasSelfIntersectingPolygon(nextPoly)) {
    return { valid: false, reason: "self_intersection", offendingEdges: offending, polygon: nextPoly, walls };
  }
  if (hasShortPolyEdge(nextPoly)) {
    return { valid: false, reason: "degenerate_edge", offendingEdges: [], polygon: poly, walls };
  }
  const nextWalls = updateConnectedWallsForPointMove(
    walls,
    floorIndex,
    [
      { from: A, to: newA },
      { from: B, to: newB },
    ],
    requestedProv,
  );
  return { valid: true, offendingEdges: [], polygon: nextPoly, walls: nextWalls };
}

export function resizeWallAlongAxis(
  poly: Vec2[],
  walls: WallSegment[],
  floorIndex: number,
  target: { kind: "poly_edge"; edgeIdx: number } | { kind: "wall"; wallId: string },
  newLengthM: number,
  requestedProv: Provenance = "measured",
): CadEditResult {
  if (!Number.isFinite(newLengthM) || newLengthM < MIN_WALL_LENGTH_M) {
    return { valid: false, reason: "invalid_length", offendingEdges: [], polygon: poly, walls };
  }
  let edgeIdx = target.kind === "poly_edge" ? target.edgeIdx : -1;
  if (target.kind === "wall") {
    const wall = walls.find((w) => w.id === target.wallId);
    if (!wall) return { valid: false, reason: "invalid_length", offendingEdges: [], polygon: poly, walls };
    if (wall.kind === "exterior") {
      edgeIdx = findPolygonEdgeForWall(poly, wall);
    }
    if (edgeIdx < 0) {
      const dx = wall.x2 - wall.x1;
      const dz = wall.z2 - wall.z1;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) return { valid: false, reason: "invalid_length", offendingEdges: [], polygon: poly, walls };
      const u: Vec2 = [dx / len, dz / len];
      const oldB: Vec2 = [wall.x2, wall.z2];
      const newB: Vec2 = [roundM(wall.x1 + u[0] * newLengthM), roundM(wall.z1 + u[1] * newLengthM)];
      const nextWalls = updateConnectedWallsForPointMove(walls, floorIndex, [{ from: oldB, to: newB }], requestedProv);
      return { valid: true, offendingEdges: [], polygon: poly, walls: nextWalls };
    }
  }

  const N = poly.length;
  if (edgeIdx < 0 || edgeIdx >= N || N < 3) {
    return { valid: false, reason: "invalid_length", offendingEdges: [], polygon: poly, walls };
  }
  const idxA = edgeIdx;
  const idxB = (edgeIdx + 1) % N;
  const idxC = (edgeIdx + 2) % N;
  const idxD = (edgeIdx + 3) % N;
  const A = poly[idxA];
  const B = poly[idxB];
  const C = poly[idxC];
  const D = poly[idxD];

  const dx = B[0] - A[0];
  const dz = B[1] - A[1];
  const L = Math.hypot(dx, dz);
  if (L < 1e-4) return { valid: false, reason: "invalid_length", offendingEdges: [], polygon: poly, walls };
  const u: Vec2 = [dx / L, dz / L];
  const delta: Vec2 = [u[0] * (newLengthM - L), u[1] * (newLengthM - L)];
  const newB: Vec2 = [roundM(B[0] + delta[0]), roundM(B[1] + delta[1])];

  // Preserve orthogonal corner B->C when B->C is perpendicular to A->B and C->D is parallel to A->B
  const bcLen = Math.hypot(C[0] - B[0], C[1] - B[1]);
  const cdLen = Math.hypot(D[0] - C[0], D[1] - C[1]);
  const uBC: Vec2 = bcLen > 1e-4 ? [(C[0] - B[0]) / bcLen, (C[1] - B[1]) / bcLen] : [0, 0];
  const uCD: Vec2 = cdLen > 1e-4 ? [(D[0] - C[0]) / cdLen, (D[1] - C[1]) / cdLen] : [0, 0];
  const perpBC = N >= 4 && bcLen > 1e-4 && Math.abs(u[0] * uBC[0] + u[1] * uBC[1]) < 0.05;
  const parallelCD = N >= 4 && cdLen > 1e-4 && Math.abs(u[0] * uCD[1] - u[1] * uCD[0]) < 0.05;
  const shiftC = perpBC && parallelCD && idxC !== idxA;
  const newC: Vec2 | null = shiftC ? [roundM(C[0] + delta[0]), roundM(C[1] + delta[1])] : null;

  const nextPoly = poly.map((v, i) => {
    if (i === idxB) return newB;
    if (newC && i === idxC) return newC;
    return [v[0], v[1]] as Vec2;
  });

  const offending = Array.from(findSelfIntersectingEdges(nextPoly));
  if (offending.length > 0 || hasSelfIntersectingPolygon(nextPoly)) {
    return { valid: false, reason: "self_intersection", offendingEdges: offending, polygon: nextPoly, walls };
  }
  if (hasShortPolyEdge(nextPoly)) {
    return { valid: false, reason: "degenerate_edge", offendingEdges: [], polygon: poly, walls };
  }

  const moves: { from: Vec2; to: Vec2 }[] = [{ from: B, to: newB }];
  if (newC) moves.push({ from: C, to: newC });
  const nextWalls = updateConnectedWallsForPointMove(walls, floorIndex, moves, requestedProv);
  return { valid: true, offendingEdges: [], polygon: nextPoly, walls: nextWalls };
}

export function openingHostLength(geometry: StructureGeometry, opening: Opening): number {
  if (opening.wall_id) {
    const w = (geometry.walls ?? []).find((x) => x.id === opening.wall_id);
    if (w && w.kind === "interior") {
      return Math.max(0.4, Math.hypot(w.x2 - w.x1, w.z2 - w.z1));
    }
  }
  return facadeLength(geometry, opening.facade);
}

export function clampOpeningX(
  rawX: number,
  openingWidth: number,
  wallLength: number,
  clearanceM = OPENING_EDGE_CLEARANCE_M,
): number {
  const maxSpan = Math.max(0, wallLength - openingWidth);
  const minX = wallLength >= openingWidth + 2 * clearanceM ? clearanceM : Math.min(clearanceM, maxSpan / 2);
  const maxX = Math.max(minX, wallLength - openingWidth - minX);
  return roundM(Math.max(minX, Math.min(maxX, rawX)));
}

export function moveOpeningAlongHostWall(
  geometry: StructureGeometry,
  openingId: string,
  rawX: number,
  opts: { gridStep?: GridSnapStep; clearanceM?: number } = {},
): {
  opening: Opening | null;
  clampedX: number;
  wallLength: number;
  overlappingIds: string[];
} {
  const orig = geometry.openings.find((o) => o.id === openingId);
  if (!orig) return { opening: null, clampedX: 0, wallLength: 0, overlappingIds: [] };
  const wallLength = openingHostLength(geometry, orig);
  const step = opts.gridStep ?? 0;
  const snappedX = step > 0 ? Math.round(rawX / step) * step : rawX;
  const clampedX = clampOpeningX(snappedX, orig.width, wallLength, opts.clearanceM ?? OPENING_EDGE_CLEARANCE_M);
  const candidate: Opening = { ...orig, x: clampedX };
  const overlaps = findOpeningOverlaps(geometry.openings, candidate);
  return {
    opening: candidate,
    clampedX,
    wallLength,
    overlappingIds: overlaps.map((o) => o.id),
  };
}

export function projectPlanPointToOpeningX(
  geometry: StructureGeometry,
  opening: Opening,
  planPt: Vec2,
  grabOffsetM = opening.width / 2,
): number {
  if (opening.wall_id) {
    const w = (geometry.walls ?? []).find((x) => x.id === opening.wall_id && x.kind === "interior");
    if (w) {
      const dx = w.x2 - w.x1;
      const dz = w.z2 - w.z1;
      const len = Math.max(0.4, Math.hypot(dx, dz));
      const t = ((planPt[0] - w.x1) * dx + (planPt[1] - w.z1) * dz) / (len * len);
      return t * len - grabOffsetM;
    }
  }
  const W = geometry.width;
  const D = geometry.depth;
  if (opening.facade === "front") return planPt[0] - grabOffsetM;
  if (opening.facade === "rear") return W - planPt[0] - grabOffsetM;
  if (opening.facade === "left") return planPt[1] - grabOffsetM;
  return D - planPt[1] - grabOffsetM;
}

export function syncGeometryWithPolygonEdit(
  geometry: StructureGeometry,
  floorIndex: number,
  nextPoly: Vec2[],
  nextWalls: WallSegment[],
): StructureGeometry {
  const next = structuredClone(geometry);
  if (floorIndex === 0 || !next.floors[floorIndex]?.footprint_polygon?.length) {
    next.footprint_polygon = nextPoly;
  }
  if (next.floors[floorIndex]) {
    next.floors[floorIndex].footprint_polygon = nextPoly;
  }
  next.walls = nextWalls;
  next.provenance.footprint = "user_confirmed";
  if (nextWalls !== geometry.walls) {
    next.provenance.walls = "user_confirmed";
  }

  // When Floor 0 polygon bounds expand/contract, keep width/depth & openings consistent
  if (floorIndex === 0 && nextPoly.length >= 3) {
    const xs = nextPoly.map((p) => p[0]);
    const zs = nextPoly.map((p) => p[1]);
    const polyW = roundM(Math.max(...xs) - Math.min(...xs));
    const polyD = roundM(Math.max(...zs) - Math.min(...zs));
    if (polyW >= 2 && polyD >= 2 && (Math.abs(polyW - next.width) > 1e-3 || Math.abs(polyD - next.depth) > 1e-3)) {
      if (Math.abs(polyW - next.width) > 1e-3) {
        next.width = polyW;
        next.width_known = true;
        next.provenance.width = "user_confirmed";
      }
      if (Math.abs(polyD - next.depth) > 1e-3) {
        next.depth = polyD;
        next.depth_known = true;
        next.provenance.depth = "user_confirmed";
      }
      // Keep exterior openings cleanly inside resized facade spans
      next.openings = next.openings.map((o) => {
        if (o.wall_id) {
          const hw = next.walls?.find((w) => w.id === o.wall_id && w.kind === "interior");
          if (hw) {
            const hl = Math.max(0.4, Math.hypot(hw.x2 - hw.x1, hw.z2 - hw.z1));
            if (o.x + o.width > hl) {
              return { ...o, x: clampOpeningX(o.x, Math.min(o.width, Math.max(0.3, hl - 0.2)), hl) };
            }
            return o;
          }
        }
        const flen = o.facade === "front" || o.facade === "rear" ? next.width : next.depth;
        if (o.x + o.width > flen - 0.05) {
          const wClamped = Math.min(o.width, Math.max(0.3, flen - 0.2));
          return { ...o, width: roundM(wClamped), x: clampOpeningX(o.x, wClamped, flen) };
        }
        return o;
      });
    }
  }
  return next;
}

// Pure Undo/Redo state stack helpers
export interface CadHistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

export function createCadHistory<T>(initial: T): CadHistoryState<T> {
  return { past: [], present: initial, future: [] };
}

export function pushCadHistory<T>(state: CadHistoryState<T>, next: T, maxDepth = 50): CadHistoryState<T> {
  return {
    past: [...state.past.slice(-(maxDepth - 1)), state.present],
    present: next,
    future: [],
  };
}

export function undoCadHistory<T>(state: CadHistoryState<T>): CadHistoryState<T> {
  if (!state.past.length) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoCadHistory<T>(state: CadHistoryState<T>): CadHistoryState<T> {
  if (!state.future.length) return state;
  const next = state.future[0];
  return {
    past: [...state.past, state.present],
    present: next,
    future: state.future.slice(1),
  };
}
