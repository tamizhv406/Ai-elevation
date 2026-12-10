// Pure TypeScript 2D polygon geometry, hole bridging, ear-clipping triangulation,
// and 3D prism / oriented-box mesh helpers for irregular building footprints.

import type { Facade } from "./types";

export type Vec2 = [number, number];
type Vec3 = [number, number, number];

export function signedArea(pts: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % pts.length];
    a += x1 * z2 - x2 * z1;
  }
  return a * 0.5;
}

export function polygonArea(pts: Vec2[]): number {
  return Math.abs(signedArea(pts));
}

export function polygonPerimeter(pts: Vec2[]): number {
  let p = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % pts.length];
    p += Math.hypot(x2 - x1, z2 - z1);
  }
  return p;
}

/** Remove duplicate/collinear vertices and enforce CW winding in (X, +Z) so outward normal is (-dz, dx). */
export function normalizePolygon(pts: Vec2[]): Vec2[] {
  const dedup: Vec2[] = [];
  for (const p of pts) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-4) {
      dedup.push([p[0], p[1]]);
    }
  }
  if (dedup.length > 2 && Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) < 1e-4) {
    dedup.pop();
  }
  if (dedup.length < 3) return dedup;
  // Remove collinear middle points
  const cleaned: Vec2[] = [];
  for (let i = 0; i < dedup.length; i++) {
    const a = dedup[(i - 1 + dedup.length) % dedup.length];
    const b = dedup[i];
    const c = dedup[(i + 1) % dedup.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) > 1e-5) cleaned.push(b);
  }
  const out = cleaned.length >= 3 ? cleaned : dedup;
  // In (X, +Z) plan coords where front edge moves +X at z=D -> [0,D] to [W,D] to [W,0] to [0,0],
  // signedArea is negative. Reversing positive-area loops keeps outward normal = (-dz/L, dx/L).
  return signedArea(out) > 0 ? [...out].reverse() : out;
}

export function isAxisAlignedRectangle(pts: Vec2[] | undefined, width: number, depth: number): boolean {
  if (!pts || pts.length < 3) return true;
  const clean = normalizePolygon(pts);
  if (clean.length !== 4) return false;
  const xs = clean.map((p) => p[0]);
  const zs = clean.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  if (Math.abs(maxX - minX - width) > 0.05 || Math.abs(maxZ - minZ - depth) > 0.05) return false;
  return clean.every(([x, z]) => (Math.abs(x - minX) < 0.05 || Math.abs(x - maxX) < 0.05) && (Math.abs(z - minZ) < 0.05 || Math.abs(z - maxZ) < 0.05));
}

function pointInTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const s1 = (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
  const s2 = (p[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (p[1] - c[1]);
  const s3 = (p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1]);
  const hasNeg = s1 < -1e-7 || s2 < -1e-7 || s3 < -1e-7;
  const hasPos = s1 > 1e-7 || s2 > 1e-7 || s3 > 1e-7;
  return !(hasNeg && hasPos);
}

/** Merge internal courtyard holes into the outer ring using standard rightmost-vertex visibility bridges. */
function bridgeHoles(outer: Vec2[], holes: Vec2[][]): Vec2[] {
  let ring = [...outer];
  const validHoles = holes
    .map((h) => {
      const n = normalizePolygon(h);
      // Opposite winding to outer so bridge splice doesn't self-twist
      return n.length >= 3 ? [...n].reverse() : [];
    })
    .filter((h) => h.length >= 3)
    .sort((a, b) => Math.max(...b.map((p) => p[0])) - Math.max(...a.map((p) => p[0])));

  for (const hole of validHoles) {
    let hxIdx = 0;
    for (let i = 1; i < hole.length; i++) {
      if (hole[i][0] > hole[hxIdx][0]) hxIdx = i;
    }
    const hx = hole[hxIdx];
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const rx = ring[i];
      const d = Math.hypot(rx[0] - hx[0], rx[1] - hx[1]);
      if (d < bestDist && rx[0] >= hx[0] - 1e-5) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (!Number.isFinite(bestDist)) {
      for (let i = 0; i < ring.length; i++) {
        const d = Math.hypot(ring[i][0] - hx[0], ring[i][1] - hx[1]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
    }
    const rotatedHole = [...hole.slice(hxIdx), ...hole.slice(0, hxIdx), hole[hxIdx]];
    ring = [...ring.slice(0, bestIdx + 1), ...rotatedHole, ring[bestIdx], ...ring.slice(bestIdx + 1)];
  }
  return ring;
}

/** Ear-clipping triangulation for arbitrary simple concave polygons (returns triangle vertex triplets). */
export function triangulatePolygon(outer: Vec2[], holes: Vec2[][] = []): [Vec2, Vec2, Vec2][] {
  const normOuter = normalizePolygon(outer);
  if (normOuter.length < 3) return [];
  // Ear clipping in CCW standard math space (flip z -> -z so outer is CCW positive area)
  const ringXZ = holes.length ? bridgeHoles(normOuter, holes) : normOuter;
  const pts: { p: Vec2; idx: number }[] = ringXZ.map((p, idx) => ({ p: [p[0], -p[1]], idx }));
  const orig = ringXZ;
  const tris: [Vec2, Vec2, Vec2][] = [];
  let guard = pts.length * pts.length + 10;
  while (pts.length > 3 && guard-- > 0) {
    let clipped = false;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n];
      const b = pts[i];
      const c = pts[(i + 1) % n];
      const cross = (b.p[0] - a.p[0]) * (c.p[1] - a.p[1]) - (b.p[1] - a.p[1]) * (c.p[0] - a.p[0]);
      if (cross <= 1e-7) continue; // reflex or collinear
      let contains = false;
      for (let j = 0; j < n; j++) {
        if (j === (i - 1 + n) % n || j === i || j === (i + 1) % n) continue;
        if (pointInTriangle(pts[j].p, a.p, b.p, c.p)) {
          contains = true;
          break;
        }
      }
      if (!contains) {
        tris.push([orig[a.idx], orig[b.idx], orig[c.idx]]);
        pts.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (pts.length === 3) {
    tris.push([orig[pts[0].idx], orig[pts[1].idx], orig[pts[2].idx]]);
  }
  return tris;
}

/** Extrude a footprint polygon (+ optional courtyard holes) from world y0 to y0 + height into flat XYZ triangles. */
export function extrudePolygonPrism(
  outerWorld: Vec2[],
  holesWorld: Vec2[][] | undefined,
  y0: number,
  height: number,
): number[] {
  const norm = normalizePolygon(outerWorld);
  if (norm.length < 3 || height <= 0) return [];
  const y1 = y0 + height;
  const tris = triangulatePolygon(norm, holesWorld);
  const pos: number[] = [];
  const pushTri = (a: Vec3, b: Vec3, c: Vec3) => pos.push(...a, ...b, ...c);
  for (const [a, b, c] of tris) {
    // Top cap (+Y outward)
    pushTri([a[0], y1, a[1]], [c[0], y1, c[1]], [b[0], y1, b[1]]);
    // Bottom cap (-Y outward)
    pushTri([a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y0, c[1]]);
  }
  const addWallLoop = (loop: Vec2[], flip: boolean) => {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      if (!flip) {
        pushTri([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]]);
        pushTri([a[0], y0, a[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]);
      } else {
        pushTri([b[0], y0, b[1]], [a[0], y0, a[1]], [a[0], y1, a[1]]);
        pushTri([b[0], y0, b[1]], [a[0], y1, a[1]], [b[0], y1, b[1]]);
      }
    }
  };
  addWallLoop(norm, false);
  for (const hole of holesWorld ?? []) {
    const nh = normalizePolygon(hole);
    if (nh.length >= 3) addWallLoop(nh, true);
  }
  return pos;
}

/** Build flat XYZ triangles for an oriented rectangular box in edge-local coordinates (u along edge, n outward). */
export function orientedBoxTriangles(
  origin: Vec3,
  u: Vec3,
  n: Vec3,
  x: number,
  w: number,
  y: number,
  h: number,
  offset: number,
  d: number,
): number[] {
  const pt = (lu: number, ly: number, ln: number): Vec3 => [
    origin[0] + u[0] * lu + n[0] * ln,
    origin[1] + ly,
    origin[2] + u[2] * lu + n[2] * ln,
  ];
  const x0 = x, x1 = x + w, y0 = y, y1 = y + h, o0 = offset, o1 = offset + d;
  const p000 = pt(x0, y0, o0), p100 = pt(x1, y0, o0), p110 = pt(x1, y1, o0), p010 = pt(x0, y1, o0);
  const p001 = pt(x0, y0, o1), p101 = pt(x1, y0, o1), p111 = pt(x1, y1, o1), p011 = pt(x0, y1, o1);
  const out: number[] = [];
  const q = (a: Vec3, b: Vec3, c: Vec3, dd: Vec3) => out.push(...a, ...b, ...c, ...a, ...c, ...dd);
  q(p001, p101, p111, p011); // outer (+n)
  q(p100, p000, p010, p110); // inner (-n)
  q(p011, p111, p110, p010); // top (+y)
  q(p000, p100, p101, p001); // bottom (-y)
  q(p101, p100, p110, p111); // +u end
  q(p000, p001, p011, p010); // -u end
  return out;
}

export function classifyEdgeFacade(n: Vec3): Facade {
  if (Math.abs(n[2]) >= Math.abs(n[0])) return n[2] >= 0 ? "front" : "rear";
  return n[0] >= 0 ? "right" : "left";
}
