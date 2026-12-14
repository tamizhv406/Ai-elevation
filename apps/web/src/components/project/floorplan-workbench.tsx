"use client";

import {
  clampOpeningX,
  collectSnapCandidates,
  findOpeningOverlaps,
  moveOpeningAlongHostWall,
  movePolygonVertexAndWalls,
  moveWallSegmentParallel,
  openingHostLength,
  projectPlanPointToOpeningX,
  resizeWallAlongAxis,
  resolveCadSnap,
  roundM,
  syncGeometryWithPolygonEdit,
  type BuildingInput,
  type DimensionUnit,
  type Facade,
  type GridSnapStep,
  type Opening,
  type OpeningType,
  type SnapTarget,
  type StructureGeometry,
  type Vec2,
  type WallSegment,
} from "@aes/shared";
import {
  Check, Compass, DoorOpen, Grid, Layers, MousePointer2, Move, Pencil, Plus, Redo2, RotateCcw, Ruler, Save, Square, Trash2, Undo2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Field, Input, Notice, Select, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, errorMessage } from "@/lib/utils";

export type EditorTool =
  | "select"
  | "add_point"
  | "move_point"
  | "delete_point"
  | "draw_wall"
  | "edit_wall"
  | "add_opening"
  | "edit_opening"
  | "delete_opening"
  | "calibrate";

const UNIT_TO_M: Record<DimensionUnit, number> = { m: 1, cm: 0.01, mm: 0.001 };
const UNIT_FROM_M: Record<DimensionUnit, number> = { m: 1, cm: 100, mm: 1000 };

const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 8)}`;

function toImageNorm(nx: number, nz: number, frontEdge: string): [number, number] {
  if (frontEdge === "top") return [1 - nx, 1 - nz];
  if (frontEdge === "left") return [nz, 1 - nx];
  if (frontEdge === "right") return [1 - nz, nx];
  return [nx, nz];
}

function fromImageNorm(ix: number, iy: number, frontEdge: string): [number, number] {
  if (frontEdge === "top") return [+(1 - ix).toFixed(4), +(1 - iy).toFixed(4)];
  if (frontEdge === "left") return [+(1 - iy).toFixed(4), +ix.toFixed(4)];
  if (frontEdge === "right") return [+iy.toFixed(4), +(1 - ix).toFixed(4)];
  return [+ix.toFixed(4), +iy.toFixed(4)];
}

type DragSession =
  | { kind: "poly_vertex"; idx: number; baseline: StructureGeometry; valid: boolean }
  | { kind: "wall_endpoint"; wallId: string; end: 1 | 2; baseline: StructureGeometry; valid: boolean }
  | {
      kind: "wall_body";
      target: { kind: "poly_edge"; edgeIdx: number } | { kind: "wall"; wallId: string };
      originPlan: Vec2;
      normal: Vec2;
      baseline: StructureGeometry;
      valid: boolean;
    }
  | {
      kind: "opening";
      openingId: string;
      grabOffsetM: number;
      baseline: StructureGeometry;
      valid: boolean;
    };

interface EditingDimState {
  target: { kind: "poly_edge"; edgeIdx: number } | { kind: "wall"; wallId: string };
  svgX: number;
  svgY: number;
  valueStr: string;
}

interface CursorGuideState {
  planPt: Vec2;
  svgPt: [number, number];
  snap: SnapTarget;
  originSvg?: [number, number];
  originPlan?: Vec2;
}

export function FloorplanWorkbench({
  input,
  geometry,
  floorIndex = 0,
  dimUnit = "m",
  initialMode,
  calibrateOnly = false,
  readOnly = false,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onReset,
  onSaveChanges,
  onGeometryChange,
  onUpdated,
  onSelectOpening,
  selectedEntityId,
  onSelectEntity,
}: {
  input?: BuildingInput | null;
  geometry?: StructureGeometry;
  floorIndex?: number;
  dimUnit?: DimensionUnit;
  initialMode?: "calibrate" | "footprint" | "openings";
  calibrateOnly?: boolean;
  readOnly?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onReset?: () => void;
  onSaveChanges?: () => void | Promise<void>;
  onGeometryChange?: (next: StructureGeometry, opts?: { recordHistory?: boolean; baseline?: StructureGeometry }) => void;
  onUpdated?: (updated?: BuildingInput) => void;
  onSelectOpening?: (index: number) => void;
  selectedEntityId?: string | null;
  onSelectEntity?: (id: string | null) => void;
}) {
  const toast = useToast();
  const isCalibrateOnly = Boolean(calibrateOnly || (!geometry && !onGeometryChange && input));
  const canEditCad = !readOnly && !isCalibrateOnly && Boolean(geometry && onGeometryChange);
  const initialTool: EditorTool =
    isCalibrateOnly || initialMode === "calibrate" ? "calibrate" : initialMode === "openings" ? "edit_opening" : "move_point";
  const [tool, setTool] = useState<EditorTool>(initialTool);

  const f = input?.analysis?.findings ?? {};
  const planPx =
    (f.plan_pixels as { x: number; y: number; width: number; height: number; image_width: number; image_height: number } | undefined) ?? {
      x: 60,
      y: 60,
      width: 880,
      height: 880,
      image_width: 1000,
      image_height: 1000,
    };
  const frontEdge = (f.front_edge as string | undefined) ?? "bottom";
  const imgW = planPx.image_width || 1000;
  const imgH = planPx.image_height || 1000;
  const bbox = planPx;
  const fpData = (input?.floor_plan?.detected_footprint ?? (f.footprint as Record<string, unknown> | undefined)) ?? {};
  const rawPolyNorm = fpData.polygon_norm as [number, number][] | undefined;
  const detectedWalls = (input?.floor_plan?.detected_walls ?? (f.walls as Record<string, unknown>[] | undefined) ?? []);
  const detectedDims =
    (input?.floor_plan?.detected_dimensions ??
      (f.detected_dimensions as { text: string; value_m: number; unit: string }[] | undefined) ??
      []);
  const detectedOpenings = (input?.floor_plan?.detected_openings ?? f.openings ?? []) as {
    x_frac: number;
    width_frac: number;
    type: string;
    verification_status?: string;
  }[];
  const pageSizeMm = f.page_size_mm as { width_mm?: number; height_mm?: number } | null | undefined;
  const cal = (input?.analysis as { calibration?: Record<string, unknown> } | undefined)?.calibration ?? input?.floor_plan?.latest_calibration;

  const W = geometry?.width ?? Number(cal?.scaled_width_m ?? 10);
  const D = geometry?.depth ?? Number(cal?.scaled_depth_m ?? 12);

  // Canonical footprint in plan metres [0..W, 0..D]
  const currentPolyM = useMemo<[number, number][]>(() => {
    const flPoly = geometry?.floors[floorIndex]?.footprint_polygon;
    if (flPoly && flPoly.length >= 3) return flPoly;
    if (geometry?.footprint_polygon && geometry.footprint_polygon.length >= 3) return geometry.footprint_polygon;
    if (rawPolyNorm && rawPolyNorm.length >= 3) return rawPolyNorm.map(([nx, nz]) => [+(nx * W).toFixed(3), +(nz * D).toFixed(3)]);
    return [[0, 0], [W, 0], [W, D], [0, D]];
  }, [geometry, floorIndex, rawPolyNorm, W, D]);

  // CAD precision snap & interaction state
  const [gridStep, setGridStep] = useState<GridSnapStep>(0.1);
  const [orthoLock, setOrthoLock] = useState(false);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [dragSession, setDragSession] = useState<DragSession | null>(null);
  const [dragProj, setDragProj] = useState<{ W: number; D: number } | null>(null);
  const [wallDraftStart, setWallDraftStart] = useState<[number, number] | null>(null);
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null);
  const [selectedOpeningId, setSelectedOpeningId] = useState<string | null>(null);
  const [newOpeningType, setNewOpeningType] = useState<OpeningType>("window");

  // Hover, validation, and visual guide states
  const [hoveredEntityId, setHoveredEntityId] = useState<string | null>(null);
  const [hoveredVertexIdx, setHoveredVertexIdx] = useState<number | null>(null);
  const [hoveredDimKey, setHoveredDimKey] = useState<string | null>(null);
  const [cursorGuide, setCursorGuide] = useState<CursorGuideState | null>(null);
  const [invalidPolyPreview, setInvalidPolyPreview] = useState<{ poly: Vec2[]; edges: number[] } | null>(null);
  const [overlapIds, setOverlapIds] = useState<string[]>([]);
  const [cadWarning, setCadWarning] = useState<string | null>(null);
  const [editingDim, setEditingDim] = useState<EditingDimState | null>(null);

  // Calibration state (point1/point2 in full-image norm 0..1)
  const [pt1, setPt1] = useState<{ x: number; y: number } | null>(
    (cal?.point1 as { x: number; y: number } | undefined) ?? null,
  );
  const [pt2, setPt2] = useState<{ x: number; y: number } | null>(
    (cal?.point2 as { x: number; y: number } | undefined) ?? null,
  );
  const [pickingPt, setPickingPt] = useState<1 | 2>(1);
  const [calUnit, setCalUnit] = useState<DimensionUnit>((cal?.input_unit as DimensionUnit | undefined) ?? dimUnit);
  const [realInput, setRealInput] = useState<string>(cal?.real_distance_m ? String(cal.real_distance_m) : String(W));
  const [drawingScale, setDrawingScale] = useState<string>((cal?.drawing_scale_ratio as string | undefined) ?? "1:100");
  const [busy, setBusy] = useState(false);

  const svgRef = useRef<SVGSVGElement>(null);
  const rafRef = useRef<number | null>(null);
  const pendingMoveRef = useRef<{ clientX: number; clientY: number; shiftKey: boolean } | null>(null);
  const latestGeomRef = useRef<StructureGeometry | undefined>(geometry);
  useEffect(() => {
    latestGeomRef.current = geometry;
  }, [geometry]);

  const pageNum = input?.floor_plan?.page_number ?? 1;
  const imageUrl = input
    ? input.file_format === "pdf"
      ? api.uploads.pdfPageUrl(input.id, pageNum)
      : api.uploads.fileUrl(input.id)
    : null;

  const projW = dragProj?.W ?? (imageUrl && cal?.scaled_width_m ? Number(cal.scaled_width_m) : W);
  const projD = dragProj?.D ?? (imageUrl && cal?.scaled_depth_m ? Number(cal.scaled_depth_m) : D);
  const effectiveOrtho = orthoLock || shiftHeld;

  // Global keyboard shortcuts (Undo/Redo, Shift Ortho Lock, Escape cancel)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(true);
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (e.key === "Escape") {
        setEditingDim(null);
        setWallDraftStart(null);
        setCadWarning(null);
        setInvalidPolyPreview(null);
        setOverlapIds([]);
        if (dragSession && onGeometryChange) {
          onGeometryChange(dragSession.baseline, { recordHistory: false });
          setDragSession(null);
          setDragProj(null);
        }
        return;
      }
      if (inInput) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "z") {
        if (canUndo && onUndo) {
          e.preventDefault();
          onUndo();
        }
      } else if ((mod && e.key.toLowerCase() === "y") || (mod && e.shiftKey && e.key.toLowerCase() === "z")) {
        if (canRedo && onRedo) {
          e.preventDefault();
          onRedo();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [canUndo, canRedo, onUndo, onRedo, dragSession, onGeometryChange]);

  const pixelDist = useMemo(() => {
    if (!pt1 || !pt2) return 0;
    return Math.hypot((pt2.x - pt1.x) * imgW, (pt2.y - pt1.y) * imgH);
  }, [pt1, pt2, imgW, imgH]);

  const enteredM = (Number(realInput) || 0) * UNIT_TO_M[calUnit];
  const calcMpp = pixelDist >= 5 && enteredM > 0 ? enteredM / pixelDist : null;
  const frontPx = frontEdge === "bottom" || frontEdge === "top" ? bbox.width : bbox.height;
  const depthPx = frontEdge === "bottom" || frontEdge === "top" ? bbox.height : bbox.width;
  const previewW = calcMpp ? +(frontPx * calcMpp).toFixed(2) : null;
  const previewD = calcMpp ? +(depthPx * calcMpp).toFixed(2) : null;

  function clientToFullNorm(clientX: number, clientY: number): { x: number; y: number } | null {
    const svg = svgRef.current;
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return {
      x: Math.min(1, Math.max(0, (clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (clientY - r.top) / r.height)),
    };
  }

  function fullNormToRawPlanMeters(p: { x: number; y: number }): Vec2 {
    const ix = Math.min(1.35, Math.max(-0.35, (p.x * imgW - bbox.x) / Math.max(1, bbox.width)));
    const iy = Math.min(1.35, Math.max(-0.35, (p.y * imgH - bbox.y) / Math.max(1, bbox.height)));
    const [nx, nz] = fromImageNorm(ix, iy, frontEdge);
    return [roundM(nx * projW), roundM(nz * projD)];
  }

  function planMetersToSvg(px: number, pz: number): [number, number] {
    const [ix, iy] = toImageNorm(px / Math.max(0.1, projW), pz / Math.max(0.1, projD), frontEdge);
    return [bbox.x + ix * bbox.width, bbox.y + iy * bbox.height];
  }

  function commitPolygon(nextPolyM: [number, number][], nextWalls?: WallSegment[]) {
    if (!geometry || !onGeometryChange) return;
    const next = syncGeometryWithPolygonEdit(geometry, floorIndex, nextPolyM, nextWalls ?? geometry.walls ?? []);
    onGeometryChange(next);
  }

  const floorOpenings = useMemo(() => (geometry?.openings ?? []).filter((o) => o.floor === floorIndex), [geometry, floorIndex]);
  const floorWalls = useMemo(() => (geometry?.walls ?? []).filter((w) => w.floor === floorIndex), [geometry, floorIndex]);
  const floorPillars = useMemo(() => (geometry?.pillars ?? []).filter((p) => p.floor === floorIndex), [geometry, floorIndex]);

  function startDrag(session: DragSession) {
    setDragSession(session);
    setDragProj({ W: projW, D: projD });
    setCadWarning(null);
    setInvalidPolyPreview(null);
    setOverlapIds([]);
  }

  function processPointerMove(clientX: number, clientY: number, shiftKey: boolean) {
    const p = clientToFullNorm(clientX, clientY);
    if (!p) return;
    const rawPt = fullNormToRawPlanMeters(p);
    const orthoActive = orthoLock || shiftKey;

    if (!dragSession) {
      if (tool === "draw_wall") {
        const candidates = collectSnapCandidates(currentPolyM, floorWalls);
        const snap = resolveCadSnap(rawPt, candidates, {
          gridStep,
          orthoEnabled: orthoActive,
          orthoOrigin: wallDraftStart,
        });
        setCursorGuide({
          planPt: snap.point,
          svgPt: planMetersToSvg(snap.point[0], snap.point[1]),
          snap,
          ...(wallDraftStart ? { originSvg: planMetersToSvg(wallDraftStart[0], wallDraftStart[1]), originPlan: wallDraftStart } : {}),
        });
      } else if (cursorGuide) {
        setCursorGuide(null);
      }
      return;
    }

    if (readOnly || !onGeometryChange) return;
    const base = dragSession.baseline;
    const basePoly: Vec2[] =
      base.floors[floorIndex]?.footprint_polygon?.length
        ? base.floors[floorIndex].footprint_polygon!
        : base.footprint_polygon?.length
          ? base.footprint_polygon
          : [[0, 0], [base.width, 0], [base.width, base.depth], [0, base.depth]];
    const baseFloorWalls = (base.walls ?? []).filter((w) => w.floor === floorIndex);

    if (dragSession.kind === "poly_vertex") {
      const candidates = collectSnapCandidates(basePoly, baseFloorWalls, { excludePolyIdx: dragSession.idx });
      const prevV = basePoly[(dragSession.idx - 1 + basePoly.length) % basePoly.length];
      const snap = resolveCadSnap(rawPt, candidates, {
        gridStep,
        orthoEnabled: orthoActive,
        orthoOrigin: prevV,
      });
      setCursorGuide({
        planPt: snap.point,
        svgPt: planMetersToSvg(snap.point[0], snap.point[1]),
        snap,
        originSvg: planMetersToSvg(prevV[0], prevV[1]),
        originPlan: prevV,
      });

      const res = movePolygonVertexAndWalls(basePoly, base.walls ?? [], floorIndex, dragSession.idx, snap.point, "measured");
      if (!res.valid) {
        setInvalidPolyPreview({ poly: res.polygon, edges: res.offendingEdges });
        setCadWarning(
          res.reason === "self_intersection"
            ? "Self-intersecting edge detected — release will revert this move."
            : "Wall segment too short (< 0.25 m).",
        );
        setDragSession((s) => (s && s.kind === "poly_vertex" ? { ...s, valid: false } : s));
        return;
      }
      setInvalidPolyPreview(null);
      setCadWarning(null);
      setDragSession((s) => (s && s.kind === "poly_vertex" ? { ...s, valid: true } : s));
      const next = syncGeometryWithPolygonEdit(base, floorIndex, res.polygon, res.walls);
      onGeometryChange(next, { recordHistory: false });
      return;
    }

    if (dragSession.kind === "wall_endpoint") {
      const wall = (base.walls ?? []).find((w) => w.id === dragSession.wallId);
      if (!wall) return;
      const anchor: Vec2 = dragSession.end === 1 ? [wall.x2, wall.z2] : [wall.x1, wall.z1];
      const oldPt: Vec2 = dragSession.end === 1 ? [wall.x1, wall.z1] : [wall.x2, wall.z2];
      const candidates = collectSnapCandidates(basePoly, baseFloorWalls, { excludeWallIds: [wall.id] });
      const snap = resolveCadSnap(rawPt, candidates, {
        gridStep,
        orthoEnabled: orthoActive,
        orthoOrigin: anchor,
      });
      setCursorGuide({
        planPt: snap.point,
        svgPt: planMetersToSvg(snap.point[0], snap.point[1]),
        snap,
        originSvg: planMetersToSvg(anchor[0], anchor[1]),
        originPlan: anchor,
      });
      if (Math.hypot(snap.point[0] - anchor[0], snap.point[1] - anchor[1]) < 0.25) {
        setCadWarning("Wall segment too short (< 0.25 m).");
        setDragSession((s) => (s && s.kind === "wall_endpoint" ? { ...s, valid: false } : s));
        return;
      }
      setCadWarning(null);
      setDragSession((s) => (s && s.kind === "wall_endpoint" ? { ...s, valid: true } : s));
      const next = structuredClone(base);
      next.walls = (next.walls ?? []).map((w) => {
        if (w.floor !== floorIndex) return w;
        const m1 = Math.hypot(w.x1 - oldPt[0], w.z1 - oldPt[1]) <= 0.05;
        const m2 = Math.hypot(w.x2 - oldPt[0], w.z2 - oldPt[1]) <= 0.05;
        if (!m1 && !m2) return w;
        return {
          ...w,
          x1: m1 ? snap.point[0] : w.x1,
          z1: m1 ? snap.point[1] : w.z1,
          x2: m2 ? snap.point[0] : w.x2,
          z2: m2 ? snap.point[1] : w.z2,
          provenance: "measured",
          verification_status: "confirmed",
        };
      });
      next.provenance.walls = "user_confirmed";
      onGeometryChange(next, { recordHistory: false });
      return;
    }

    if (dragSession.kind === "wall_body") {
      const rawDelta =
        (rawPt[0] - dragSession.originPlan[0]) * dragSession.normal[0] +
        (rawPt[1] - dragSession.originPlan[1]) * dragSession.normal[1];
      const snappedDelta = gridStep > 0 ? roundM(Math.round(rawDelta / gridStep) * gridStep) : roundM(rawDelta);
      const res = moveWallSegmentParallel(basePoly, base.walls ?? [], floorIndex, dragSession.target, snappedDelta, "measured");
      setCursorGuide({
        planPt: [roundM(dragSession.originPlan[0] + dragSession.normal[0] * snappedDelta), roundM(dragSession.originPlan[1] + dragSession.normal[1] * snappedDelta)],
        svgPt: planMetersToSvg(dragSession.originPlan[0] + dragSession.normal[0] * snappedDelta, dragSession.originPlan[1] + dragSession.normal[1] * snappedDelta),
        snap: { point: rawPt, kind: "grid", label: `${Math.abs(snappedDelta).toFixed(2)} m offset`, lengthM: Math.abs(snappedDelta) },
      });
      if (!res.valid) {
        setInvalidPolyPreview({ poly: res.polygon, edges: res.offendingEdges });
        setCadWarning(
          res.reason === "self_intersection"
            ? "Wall shift creates a self-intersection — drop will revert."
            : "Adjacent wall cannot shrink below 0.25 m.",
        );
        setDragSession((s) => (s && s.kind === "wall_body" ? { ...s, valid: false } : s));
        return;
      }
      setInvalidPolyPreview(null);
      setCadWarning(null);
      setDragSession((s) => (s && s.kind === "wall_body" ? { ...s, valid: true } : s));
      const next = syncGeometryWithPolygonEdit(base, floorIndex, res.polygon, res.walls);
      onGeometryChange(next, { recordHistory: false });
      return;
    }

    if (dragSession.kind === "opening") {
      const origOp = base.openings.find((o) => o.id === dragSession.openingId);
      if (!origOp) return;
      const projectedX = projectPlanPointToOpeningX(base, origOp, rawPt, dragSession.grabOffsetM);
      const { clampedX, overlappingIds } = moveOpeningAlongHostWall(base, origOp.id, projectedX, { gridStep });
      setOverlapIds(overlappingIds.length ? [origOp.id, ...overlappingIds] : []);
      setCadWarning(overlappingIds.length ? "Opening overlaps another opening on this wall — release will revert." : null);
      setDragSession((s) => (s && s.kind === "opening" ? { ...s, valid: overlappingIds.length === 0 } : s));

      const next = structuredClone(base);
      const target = next.openings.find((o) => o.id === origOp.id);
      if (target) {
        target.x = clampedX;
        target.provenance = origOp.height_known === false ? "measured" : origOp.provenance === "user_confirmed" ? "user_confirmed" : "measured";
        target.verification_status =
          origOp.height_known === false ? (origOp.verification_status === "unknown" ? "unknown" : "needs_review") : "confirmed";
      }
      onGeometryChange(next, { recordHistory: false });
    }
  }

  function handleSvgPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if (readOnly) return;
    if (editingDim) setEditingDim(null);
    const p = clientToFullNorm(e.clientX, e.clientY);
    if (!p) return;

    if (tool === "calibrate") {
      if (pickingPt === 1) {
        setPt1(p);
        setPickingPt(2);
      } else {
        setPt2(p);
        setPickingPt(1);
      }
      return;
    }

    const rawPt = fullNormToRawPlanMeters(p);
    const candidates = collectSnapCandidates(currentPolyM, floorWalls);

    if (tool === "add_point" && geometry && onGeometryChange) {
      const snap = resolveCadSnap(rawPt, candidates, { gridStep });
      const [mx, mz] = snap.point;
      let bestIdx = currentPolyM.length - 1;
      let bestD = Infinity;
      for (let i = 0; i < currentPolyM.length; i++) {
        const a = currentPolyM[i];
        const b = currentPolyM[(i + 1) % currentPolyM.length];
        const midX = (a[0] + b[0]) / 2;
        const midZ = (a[1] + b[1]) / 2;
        const dist = Math.hypot(mx - midX, mz - midZ);
        if (dist < bestD) {
          bestD = dist;
          bestIdx = i;
        }
      }
      commitPolygon([...currentPolyM.slice(0, bestIdx + 1), [mx, mz], ...currentPolyM.slice(bestIdx + 1)]);
      return;
    }

    if (tool === "draw_wall" && geometry && onGeometryChange) {
      const orthoActive = orthoLock || e.shiftKey;
      const snap = resolveCadSnap(rawPt, candidates, {
        gridStep,
        orthoEnabled: orthoActive,
        orthoOrigin: wallDraftStart,
      });
      const [mx, mz] = snap.point;
      if (!wallDraftStart) {
        setWallDraftStart([mx, mz]);
      } else {
        const len = Math.hypot(mx - wallDraftStart[0], mz - wallDraftStart[1]);
        if (len >= 0.3) {
          const next = structuredClone(geometry);
          const newWall: WallSegment = {
            id: uid("iw"),
            floor: floorIndex,
            kind: "interior",
            x1: wallDraftStart[0],
            z1: wallDraftStart[1],
            x2: mx,
            z2: mz,
            thickness: 0.15,
            provenance: "measured",
            verification_status: "confirmed",
          };
          (next.walls ??= []).push(newWall);
          next.provenance.walls = "user_confirmed";
          onGeometryChange(next);
          setSelectedOpeningId(null);
          setSelectedWallId(newWall.id);
          onSelectEntity?.(newWall.id);
        }
        setWallDraftStart(null);
        setCursorGuide(null);
      }
      return;
    }

    if (tool === "add_opening" && geometry && onGeometryChange) {
      const snap = resolveCadSnap(rawPt, [], { gridStep });
      const [mx, mz] = snap.point;
      const distances: { facade: Facade; d: number; x: number }[] = [
        { facade: "front", d: Math.abs(mz - D), x: mx },
        { facade: "rear", d: Math.abs(mz - 0), x: W - mx },
        { facade: "left", d: Math.abs(mx - 0), x: mz },
        { facade: "right", d: Math.abs(mx - W), x: D - mz },
      ];
      distances.sort((a, b) => a.d - b.d);
      const hit = distances[0];
      const fLen = hit.facade === "front" || hit.facade === "rear" ? W : D;
      const ow = newOpeningType === "door" ? 1.0 : 1.2;
      const ox = clampOpeningX(hit.x - ow / 2, ow, fLen);
      const next = structuredClone(geometry);
      const fh = next.floors[floorIndex]?.height ?? 3.1;
      const newOp: Opening = {
        id: uid("op"),
        facade: hit.facade,
        floor: floorIndex,
        type: newOpeningType,
        subtype: newOpeningType === "door" ? (floorIndex === 0 ? "main_entrance_door" : "internal_door") : "single_window",
        x: ox,
        width: ow,
        sill: newOpeningType === "door" ? 0 : 0.9,
        height: Math.min(newOpeningType === "door" ? 2.1 : 1.2, fh - (newOpeningType === "door" ? 0.1 : 1.0)),
        height_known: true,
        provenance: "user_confirmed",
        verification_status: "confirmed",
      };
      if (findOpeningOverlaps(next.openings, newOp).length > 0) {
        toast.error("Cannot place opening here — overlaps an existing opening on this facade.");
        return;
      }
      next.openings.push(newOp);
      onGeometryChange(next);
      setSelectedWallId(null);
      setSelectedOpeningId(newOp.id);
      onSelectEntity?.(newOp.id);
      toast.success(`Added ${newOpeningType} on ${hit.facade} facade`);
      return;
    }

    // Empty background click in select mode clears active selection
    if (tool === "select") {
      setSelectedWallId(null);
      setSelectedOpeningId(null);
      onSelectEntity?.(null);
    }
  }

  function handleSvgPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (readOnly) return;
    pendingMoveRef.current = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const mv = pendingMoveRef.current;
      if (mv) processPointerMove(mv.clientX, mv.clientY, mv.shiftKey);
    });
  }

  function handleSvgPointerUp() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const pending = pendingMoveRef.current;
    pendingMoveRef.current = null;
    if (dragSession && pending) {
      processPointerMove(pending.clientX, pending.clientY, pending.shiftKey);
    }
    if (!dragSession) return;

    const session = dragSession;
    const current = latestGeomRef.current;
    setDragSession(null);
    setDragProj(null);
    setCursorGuide(null);
    setInvalidPolyPreview(null);
    setOverlapIds([]);

    if (!onGeometryChange || !current) return;

    if (!session.valid) {
      onGeometryChange(session.baseline, { recordHistory: false });
      toast.error(
        session.kind === "opening"
          ? "Opening overlap prevented — reverted to previous position."
          : "Invalid wall geometry — move reverted.",
      );
      setCadWarning(null);
      return;
    }

    setCadWarning(null);
    if (JSON.stringify(current) !== JSON.stringify(session.baseline)) {
      onGeometryChange(current, { recordHistory: true, baseline: session.baseline });
    }
  }

  function commitInlineDimension() {
    if (!editingDim || !geometry || !onGeometryChange) return;
    const rawNum = parseFloat(editingDim.valueStr);
    const mult = UNIT_FROM_M[dimUnit];
    const newLenM = roundM(rawNum / mult);
    if (!Number.isFinite(newLenM) || newLenM < 0.3) {
      toast.error(`Wall length must be at least ${(0.3 * mult).toFixed(2)} ${dimUnit}`);
      return;
    }
    const res = resizeWallAlongAxis(currentPolyM, geometry.walls ?? [], floorIndex, editingDim.target, newLenM, "measured");
    if (!res.valid) {
      toast.error(
        res.reason === "self_intersection"
          ? "Resizing to that length causes a self-intersection."
          : "Cannot resize wall to that length.",
      );
      return;
    }
    const next = syncGeometryWithPolygonEdit(geometry, floorIndex, res.polygon, res.walls);
    onGeometryChange(next);
    setEditingDim(null);
  }

  const canApplyTwoPoint = Boolean(pt1 && pt2 && pixelDist >= 5 && enteredM > 0);
  const twoPointReason = !pt1 || !pt2 || pixelDist < 5
    ? "Pick two distinct points on the image to enable two-point calibration."
    : enteredM <= 0
      ? "Enter a positive known distance to enable calibration."
      : null;

  async function applyTwoPointCalibration() {
    if (!input) return;
    if (!canApplyTwoPoint || !pt1 || !pt2) {
      toast.error("Select two distinct points and enter a positive distance");
      return;
    }
    setBusy(true);
    try {
      const updated = await api.uploads.calibrate(input.id, {
        method: "two_point",
        point1: pt1,
        point2: pt2,
        real_distance: Number(realInput),
        input_unit: calUnit,
        apply_to_project: true,
      });
      toast.success(`Scale calibrated: ${updated.floor_plan?.latest_calibration?.scaled_width_m?.toFixed(2)} × ${updated.floor_plan?.latest_calibration?.scaled_depth_m?.toFixed(2)} m`);
      onUpdated?.(updated);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function applyDrawingScale() {
    if (!input) return;
    setBusy(true);
    try {
      const updated = await api.uploads.calibrate(input.id, {
        method: "drawing_scale",
        drawing_scale_ratio: drawingScale,
        apply_to_project: true,
      });
      toast.success(`Drawing scale ${drawingScale} applied`);
      onUpdated?.(updated);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function persistFootprintAndGeometry() {
    setBusy(true);
    try {
      if (input) {
        const polyNorm = currentPolyM.map(([px, pz]) => [+(px / Math.max(0.1, W)).toFixed(4), +(pz / Math.max(0.1, D)).toFixed(4)] as [number, number]);
        await api.uploads.updateFootprint(input.id, { polygon_norm: polyNorm, confirm: true });
      }
      await onSaveChanges?.();
      if (!onSaveChanges && input) {
        await api.structures.rebuild3d(input.project_id, { accept_preliminary: true, preserve_manual_edits: true });
        toast.success("Footprint saved & 3D rebuilt");
        onUpdated?.(input);
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const displayPolyM = invalidPolyPreview?.poly ?? currentPolyM;
  const svgPolyPts = displayPolyM.map(([px, pz]) => planMetersToSvg(px, pz));
  const activeSel = selectedEntityId !== undefined ? selectedEntityId : selectedWallId ?? selectedOpeningId;
  const selectedWall = floorWalls.find((w) => w.id === (activeSel ?? selectedWallId)) ?? null;
  const selectedOpening = floorOpenings.find((o) => o.id === (activeSel ?? selectedOpeningId)) ?? null;
  const mult = UNIT_FROM_M[dimUnit];
  const currentFloorHeight = geometry?.floors[floorIndex]?.height ?? 3.1;

  const updateSelectedOpening = (patch: Partial<Opening>, opts?: { preserveUnverifiedHeight?: boolean }) => {
    if (!geometry || !onGeometryChange || !selectedOpening) return;
    const next = structuredClone(geometry);
    const target = next.openings.find((o) => o.id === selectedOpening.id);
    if (!target) return;
    const hostLen = openingHostLength(next, target);
    const nextWidth = patch.width !== undefined ? Math.max(0.25, Math.min(hostLen - 0.2, roundM(patch.width))) : target.width;
    const nextSill = patch.sill !== undefined ? Math.max(0, Math.min(currentFloorHeight - 0.3, roundM(patch.sill))) : target.sill;
    const nextHeight =
      patch.height !== undefined
        ? Math.max(0.25, Math.min(currentFloorHeight - nextSill, roundM(patch.height)))
        : Math.min(target.height, Math.max(0.25, currentFloorHeight - nextSill));
    const nextX = clampOpeningX(patch.x !== undefined ? patch.x : target.x, nextWidth, hostLen);

    Object.assign(target, patch, { x: nextX, width: nextWidth, sill: nextSill, height: nextHeight });

    if (findOpeningOverlaps(next.openings, target).length > 0) {
      toast.error("Opening change would overlap another opening on this wall.");
      return;
    }

    if (opts?.preserveUnverifiedHeight || target.height_known === false) {
      target.provenance = target.provenance === "user_confirmed" ? "measured" : target.provenance === "inferred" ? "measured" : target.provenance;
      target.verification_status = target.height_known === false ? "unknown" : "needs_review";
    } else {
      target.provenance = "user_confirmed";
      target.verification_status = "confirmed";
    }
    onGeometryChange(next);
  };

  const TOOLS: { id: EditorTool; label: string; icon: typeof MousePointer2; tab?: boolean }[] = isCalibrateOnly
    ? (input ? [{ id: "calibrate" as const, label: "Calibrate scale", icon: Ruler, tab: true }] : [])
    : [
        { id: "select", label: "Select", icon: MousePointer2 },
        { id: "move_point", label: "Move pt", icon: Move },
        { id: "add_point", label: "Add pt", icon: Plus },
        { id: "delete_point", label: "Del pt", icon: Trash2 },
        { id: "draw_wall", label: "Draw wall", icon: Pencil },
        { id: "edit_wall", label: "Edit wall", icon: Square },
        { id: "add_opening", label: "Add opening", icon: DoorOpen },
        { id: "edit_opening", label: "Edit opening", icon: Layers },
        { id: "delete_opening", label: "Del opening", icon: Trash2 },
        ...(input ? [{ id: "calibrate" as const, label: "Calibrate scale", icon: Ruler, tab: true }] : []),
      ];

  const svgCursorClass = dragSession
    ? "cursor-grabbing"
    : tool === "calibrate" || tool === "draw_wall" || tool === "add_point" || tool === "add_opening"
      ? "cursor-crosshair"
      : hoveredDimKey
        ? "cursor-pointer"
        : hoveredEntityId || hoveredVertexIdx !== null
          ? "cursor-grab"
          : "cursor-default";

  const canDragGeometry = canEditCad && (tool === "select" || tool === "move_point" || tool === "edit_wall");
  const canDragOpening = canEditCad && (tool === "select" || tool === "move_point" || tool === "edit_opening");

  return (
    <div className="space-y-3">
      {/* CAD Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-mist/60 p-2">
        <div className="flex flex-wrap gap-1" role="toolbar" aria-label="2D footprint tools">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tool === t.id}
              onClick={() => {
                setTool(t.id);
                setWallDraftStart(null);
                setCursorGuide(null);
              }}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors",
                tool === t.id ? "bg-charcoal text-white" : "bg-white text-charcoal-700 hover:bg-beige-100",
              )}
            >
              <t.icon className="size-3.5" />
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {canEditCad && (
            <>
              <div className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-1.5 py-0.5 text-xs">
                <Grid className="size-3 text-charcoal-500" />
                <select
                  aria-label="Grid snap"
                  value={String(gridStep)}
                  onChange={(e) => setGridStep(Number(e.target.value) as GridSnapStep)}
                  className="bg-transparent text-xs font-medium text-charcoal focus:outline-none"
                >
                  <option value="0.05">0.05 m</option>
                  <option value="0.1">0.10 m</option>
                  <option value="0.25">0.25 m</option>
                  <option value="0">Grid off</option>
                </select>
              </div>
              <button
                type="button"
                aria-pressed={effectiveOrtho}
                title="Lock drawing & dragging to 0° / 45° / 90° increments (or hold Shift)"
                onClick={() => setOrthoLock((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                  effectiveOrtho
                    ? "border-sky-600 bg-sky-600 text-white"
                    : "border-line bg-white text-charcoal-700 hover:bg-beige-100",
                )}
              >
                <Compass className="size-3.5" />
                Ortho 45°
              </button>
            </>
          )}
          {canEditCad && onUndo && (
            <Button
              size="sm"
              variant="ghost"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              icon={<Undo2 className="size-3.5" />}
              disabled={!canUndo}
              onClick={onUndo}
            />
          )}
          {canEditCad && onRedo && (
            <Button
              size="sm"
              variant="ghost"
              aria-label="Redo"
              title="Redo (Ctrl+Y / Cmd+Shift+Z)"
              icon={<Redo2 className="size-3.5" />}
              disabled={!canRedo}
              onClick={onRedo}
            />
          )}
          {canEditCad && onReset && (
            <Button
              size="sm"
              variant="ghost"
              aria-label="Reset 2D edits"
              title="Reset"
              icon={<RotateCcw className="size-3.5" />}
              onClick={onReset}
            />
          )}
          {canEditCad && (
            <Button size="sm" icon={<Save className="size-3.5" />} loading={busy} onClick={() => void persistFootprintAndGeometry()}>
              Save changes
            </Button>
          )}
        </div>
      </div>

      {/* Mode hints & quick shape presets */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-charcoal-600">
        <div className="flex flex-wrap items-center gap-2">
          <span>
            Floor {floorIndex === 0 ? "Ground" : floorIndex} · Polygon: <b>{currentPolyM.length} pts</b> · Scale:{" "}
            {cal ? (
              <Badge tone="success">{Number(cal.meters_per_pixel).toFixed(4)} m/px</Badge>
            ) : geometry ? (
              `${W} × ${D} m`
            ) : (
              <Badge tone="warning">Uncalibrated</Badge>
            )}
          </span>
          {effectiveOrtho && <Badge tone="info">45° Ortho Lock</Badge>}
        </div>
        {canEditCad && geometry && onGeometryChange && (
          <div className="flex flex-wrap items-center gap-1">
            {tool === "add_opening" && (
              <Select
                aria-label="New opening type"
                value={newOpeningType}
                onChange={(e) => setNewOpeningType(e.target.value as OpeningType)}
                className="h-7 w-28 text-xs"
              >
                <option value="window">Window</option>
                <option value="door">Door</option>
                <option value="garage">Garage</option>
              </Select>
            )}
            <span className="text-[11px] text-charcoal-400">Trace preset:</span>
            <button
              type="button"
              onClick={() => commitPolygon([[0, 0], [W, 0], [W, D], [0, D]])}
              className="rounded border border-line bg-white px-1.5 py-0.5 text-[11px] hover:border-bronze"
            >
              Rect
            </button>
            <button
              type="button"
              onClick={() =>
                commitPolygon([
                  [0, 0],
                  [W, 0],
                  [W, +(D * 0.55).toFixed(2)],
                  [+(W * 0.55).toFixed(2), +(D * 0.55).toFixed(2)],
                  [+(W * 0.55).toFixed(2), D],
                  [0, D],
                ])
              }
              className="rounded border border-line bg-white px-1.5 py-0.5 text-[11px] hover:border-bronze"
            >
              L-shape
            </button>
            <button
              type="button"
              onClick={() =>
                commitPolygon([
                  [0, 0],
                  [W, 0],
                  [W, D],
                  [+(W * 0.68).toFixed(2), D],
                  [+(W * 0.68).toFixed(2), +(D * 0.72).toFixed(2)],
                  [+(W * 0.32).toFixed(2), +(D * 0.72).toFixed(2)],
                  [+(W * 0.32).toFixed(2), D],
                  [0, D],
                ])
              }
              className="rounded border border-line bg-white px-1.5 py-0.5 text-[11px] hover:border-bronze"
            >
              U-recess
            </button>
          </div>
        )}
      </div>

      {cadWarning && (
        <Notice tone="warning" title="CAD constraint warning">
          {cadWarning}
        </Notice>
      )}

      {/* Interactive 2D SVG Canvas */}
      <div className="relative overflow-hidden rounded-xl border border-line bg-[#faf8f4]">
        <div className="relative mx-auto w-full select-none" style={{ aspectRatio: `${imgW} / ${imgH}`, maxHeight: 480 }}>
          {imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img alt={input?.original_filename ?? "Floor plan"} src={imageUrl} className="size-full object-contain opacity-85" />
          )}
          <svg
            ref={svgRef}
            viewBox={`0 0 ${imgW} ${imgH}`}
            className={cn("absolute inset-0 size-full touch-none", svgCursorClass)}
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerCancel={handleSvgPointerUp}
          >
            {/* Schematic CAD grid when no raster plan background */}
            {!imageUrl && (
              <g opacity={0.45}>
                {Array.from({ length: 11 }, (_, i) => {
                  const gx = bbox.x + (i / 10) * bbox.width;
                  const gy = bbox.y + (i / 10) * bbox.height;
                  return (
                    <g key={i}>
                      <line x1={gx} y1={bbox.y} x2={gx} y2={bbox.y + bbox.height} stroke="#cbd5e1" strokeWidth={1} />
                      <line x1={bbox.x} y1={gy} x2={bbox.x + bbox.width} y2={gy} stroke="#cbd5e1" strokeWidth={1} />
                    </g>
                  );
                })}
              </g>
            )}

            {/* Footprint polygon & exterior wall boundary */}
            {svgPolyPts.length >= 3 && (
              <polygon
                points={svgPolyPts.map((p) => `${p[0]},${p[1]}`).join(" ")}
                fill={invalidPolyPreview ? "rgba(220, 38, 38, 0.12)" : "rgba(166, 124, 82, 0.14)"}
                stroke={invalidPolyPreview ? "#DC2626" : "#8B5E34"}
                strokeWidth={Math.max(4, imgW * 0.006)}
              />
            )}

            {/* Interactive polygon wall edges (parallel normal drag + hover ring + red offending edge highlights) */}
            {svgPolyPts.length >= 3 &&
              displayPolyM.map((a, idx) => {
                const b = displayPolyM[(idx + 1) % displayPolyM.length];
                const sa = svgPolyPts[idx];
                const sb = svgPolyPts[(idx + 1) % svgPolyPts.length];
                const isOffending = invalidPolyPreview?.edges.includes(idx) ?? false;
                const edgeHoverId = `poly_edge_${idx}`;
                const isHovered = hoveredEntityId === edgeHoverId;
                const segLenM = Math.hypot(b[0] - a[0], b[1] - a[1]);
                return (
                  <g key={edgeHoverId}>
                    {(isHovered || isOffending) && (
                      <line
                        x1={sa[0]}
                        y1={sa[1]}
                        x2={sb[0]}
                        y2={sb[1]}
                        stroke={isOffending ? "#DC2626" : "rgba(217, 119, 6, 0.45)"}
                        strokeWidth={Math.max(11, imgW * 0.013)}
                        strokeLinecap="round"
                      />
                    )}
                    <line
                      x1={sa[0]}
                      y1={sa[1]}
                      x2={sb[0]}
                      y2={sb[1]}
                      stroke="transparent"
                      strokeWidth={Math.max(14, imgW * 0.018)}
                      className={canDragGeometry ? "cursor-grab" : "cursor-default"}
                      onPointerEnter={() => setHoveredEntityId(edgeHoverId)}
                      onPointerLeave={() => setHoveredEntityId((cur) => (cur === edgeHoverId ? null : cur))}
                      onPointerDown={(ev) => {
                        if (!canDragGeometry || !geometry) return;
                        ev.stopPropagation();
                        const p = clientToFullNorm(ev.clientX, ev.clientY);
                        if (!p) return;
                        const originPlan = fullNormToRawPlanMeters(p);
                        const dx = b[0] - a[0];
                        const dz = b[1] - a[1];
                        const len = Math.max(1e-4, Math.hypot(dx, dz));
                        startDrag({
                          kind: "wall_body",
                          target: { kind: "poly_edge", edgeIdx: idx },
                          originPlan,
                          normal: [-dz / len, dx / len],
                          baseline: structuredClone(geometry),
                          valid: true,
                        });
                      }}
                    >
                      <title>{`Perimeter edge ${idx + 1} · ${(segLenM * mult).toFixed(2)} ${dimUnit}`}</title>
                    </line>
                  </g>
                );
              })}

            {/* Selectable & draggable exterior & interior wall segments */}
            {floorWalls.map((w) => {
              const [sx1, sy1] = planMetersToSvg(w.x1, w.z1);
              const [sx2, sy2] = planMetersToSvg(w.x2, w.z2);
              const isExt = w.kind === "exterior";
              const isSel = activeSel === w.id;
              const isHover = hoveredEntityId === w.id;
              const lenM = Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
              return (
                <g key={w.id}>
                  {(isHover || isSel) && (
                    <line
                      x1={sx1}
                      y1={sy1}
                      x2={sx2}
                      y2={sy2}
                      stroke={isSel ? "rgba(220, 38, 38, 0.28)" : "rgba(21, 128, 61, 0.28)"}
                      strokeWidth={Math.max(12, imgW * 0.014)}
                      strokeLinecap="round"
                    />
                  )}
                  <line
                    x1={sx1}
                    y1={sy1}
                    x2={sx2}
                    y2={sy2}
                    stroke={isSel ? "#DC2626" : isExt ? "rgba(139, 94, 52, 0.35)" : "#15803d"}
                    strokeWidth={isSel ? Math.max(6, imgW * 0.008) : Math.max(3, imgW * 0.005)}
                    className={canDragGeometry ? "cursor-grab" : "cursor-pointer"}
                    onPointerEnter={() => setHoveredEntityId(w.id)}
                    onPointerLeave={() => setHoveredEntityId((cur) => (cur === w.id ? null : cur))}
                    onPointerDown={(ev) => {
                      if (tool === "select" || tool === "edit_wall" || tool === "move_point") {
                        ev.stopPropagation();
                        setSelectedOpeningId(null);
                        setSelectedWallId(w.id);
                        onSelectEntity?.(w.id);
                        if (!readOnly && geometry) {
                          const p = clientToFullNorm(ev.clientX, ev.clientY);
                          if (!p) return;
                          const originPlan = fullNormToRawPlanMeters(p);
                          const dx = w.x2 - w.x1;
                          const dz = w.z2 - w.z1;
                          const len = Math.max(1e-4, Math.hypot(dx, dz));
                          startDrag({
                            kind: "wall_body",
                            target: { kind: "wall", wallId: w.id },
                            originPlan,
                            normal: [-dz / len, dx / len],
                            baseline: structuredClone(geometry),
                            valid: true,
                          });
                        }
                      }
                    }}
                  >
                    <title>{`${w.kind} wall ${w.id} · ${(lenM * mult).toFixed(2)} ${dimUnit}`}</title>
                  </line>
                  {/* Draggable endpoints for interior walls */}
                  {!readOnly &&
                    !isExt &&
                    (isSel || isHover || tool === "edit_wall" || tool === "move_point") &&
                    ([
                      [1, sx1, sy1],
                      [2, sx2, sy2],
                    ] as const).map(([end, ex, ey]) => (
                      <circle
                        key={`${w.id}-end-${end}`}
                        cx={ex}
                        cy={ey}
                        r={Math.max(5.5, imgW * 0.007)}
                        fill={isSel ? "#DC2626" : "#15803d"}
                        stroke="#fff"
                        strokeWidth={2}
                        className="cursor-grab"
                        onPointerDown={(ev) => {
                          if (!geometry) return;
                          ev.stopPropagation();
                          setSelectedOpeningId(null);
                          setSelectedWallId(w.id);
                          onSelectEntity?.(w.id);
                          startDrag({
                            kind: "wall_endpoint",
                            wallId: w.id,
                            end,
                            baseline: structuredClone(geometry),
                            valid: true,
                          });
                        }}
                      />
                    ))}
                </g>
              );
            })}

            {/* Un-migrated CV interior lines if no interior walls in geometry.walls */}
            {floorWalls.filter((w) => w.kind !== "exterior").length === 0 &&
              detectedWalls
                .filter((w) => w.kind === "interior")
                .map((w, i) => {
                  const [x1, y1] = toImageNorm(Number(w.x1_norm), Number(w.z1_norm), frontEdge);
                  const [x2, y2] = toImageNorm(Number(w.x2_norm), Number(w.z2_norm), frontEdge);
                  return (
                    <line
                      key={`raw-iw-${i}`}
                      x1={bbox.x + x1 * bbox.width}
                      y1={bbox.y + y1 * bbox.height}
                      x2={bbox.x + x2 * bbox.width}
                      y2={bbox.y + y2 * bbox.height}
                      stroke="#15803d"
                      strokeWidth={3}
                      strokeDasharray="6 4"
                    />
                  );
                })}

            {/* Staircase 2D footprint & tread symbol */}
            {geometry?.staircase &&
              (() => {
                const sc = geometry.staircase;
                const swM = Math.min(W, sc.width);
                const sdM = Math.min(D, sc.depth);
                let sxM = sc.x ?? (W - swM) / 2;
                let szM = sc.z ?? (D - sdM) / 2;
                if (sc.x == null) {
                  if (sc.position.includes("left")) sxM = 0.4;
                  else if (sc.position.includes("right")) sxM = Math.max(0.2, W - swM - 0.4);
                  else if (sc.position === "external_side") sxM = W + 0.1;
                }
                if (sc.z == null) {
                  if (sc.position.includes("front")) szM = Math.max(0.2, D - sdM - 0.4);
                  else if (sc.position.includes("rear")) szM = 0.4;
                }
                const [x0, y0] = planMetersToSvg(sxM, szM);
                const [x1, y1] = planMetersToSvg(sxM + swM, szM + sdM);
                const rx = Math.min(x0, x1);
                const ry = Math.min(y0, y1);
                const rw = Math.max(12, Math.abs(x1 - x0));
                const rh = Math.max(12, Math.abs(y1 - y0));
                const isSel = activeSel === "staircase";
                return (
                  <g
                    className="cursor-pointer"
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      setSelectedWallId(null);
                      setSelectedOpeningId(null);
                      onSelectEntity?.("staircase");
                    }}
                  >
                    <rect x={rx} y={ry} width={rw} height={rh} fill="rgba(166,124,82,0.2)" stroke={isSel ? "#DC2626" : "#78350f"} strokeWidth={isSel ? 3 : 2} />
                    {Array.from({ length: 6 }, (_, i) => {
                      const ty = ry + ((i + 1) / 7) * rh;
                      return <line key={i} x1={rx + 2} y1={ty} x2={rx + rw - 2} y2={ty} stroke="#78350f" strokeWidth={1.5} />;
                    })}
                    <text x={rx + rw / 2} y={ry + rh / 2 + 3} textAnchor="middle" fontSize={9} fontWeight={700} fill="#78350f">
                      STAIR
                    </text>
                  </g>
                );
              })()}

            {/* Column / pillar markers */}
            {floorPillars.map((p) => {
              const px = p.facade === "front" ? p.x : p.facade === "rear" ? W - p.x : p.facade === "left" ? p.offset : W - p.offset;
              const pz = p.facade === "front" ? D + p.offset : p.facade === "rear" ? -p.offset : p.facade === "left" ? p.x : D - p.x;
              const [cx, cy] = planMetersToSvg(px, pz);
              const isSel = activeSel === p.id;
              return p.style === "round" ? (
                <circle
                  key={p.id}
                  cx={cx}
                  cy={cy}
                  r={8}
                  fill={isSel ? "#DC2626" : "#16a34a"}
                  stroke="#fff"
                  strokeWidth={2}
                  className="cursor-pointer"
                  onPointerDown={(ev) => {
                    ev.stopPropagation();
                    onSelectEntity?.(p.id);
                  }}
                />
              ) : (
                <rect
                  key={p.id}
                  x={cx - 7}
                  y={cy - 7}
                  width={p.style === "rectangular" ? 18 : 14}
                  height={14}
                  fill={isSel ? "#DC2626" : "#16a34a"}
                  stroke="#fff"
                  strokeWidth={2}
                  className="cursor-pointer"
                  onPointerDown={(ev) => {
                    ev.stopPropagation();
                    onSelectEntity?.(p.id);
                  }}
                />
              );
            })}

            {/* Door & window markers (axis-constrained drag + overlap guard) */}
            {floorOpenings.map((o, idx) => {
              let sx1 = 0;
              let sy1 = 0;
              let sx2 = 0;
              let sy2 = 0;
              const intWall = o.wall_id ? floorWalls.find((w) => w.id === o.wall_id && w.kind !== "exterior") : undefined;
              if (intWall) {
                const len = Math.max(0.2, Math.hypot(intWall.x2 - intWall.x1, intWall.z2 - intWall.z1));
                const t0 = Math.min(1, Math.max(0, o.x / len));
                const t1 = Math.min(1, Math.max(t0, (o.x + o.width) / len));
                [sx1, sy1] = planMetersToSvg(intWall.x1 + (intWall.x2 - intWall.x1) * t0, intWall.z1 + (intWall.z2 - intWall.z1) * t0);
                [sx2, sy2] = planMetersToSvg(intWall.x1 + (intWall.x2 - intWall.x1) * t1, intWall.z1 + (intWall.z2 - intWall.z1) * t1);
              } else if (o.facade === "front") {
                [sx1, sy1] = planMetersToSvg(o.x, D);
                [sx2, sy2] = planMetersToSvg(o.x + o.width, D);
              } else if (o.facade === "rear") {
                [sx1, sy1] = planMetersToSvg(W - o.x, 0);
                [sx2, sy2] = planMetersToSvg(W - (o.x + o.width), 0);
              } else if (o.facade === "left") {
                [sx1, sy1] = planMetersToSvg(0, o.x);
                [sx2, sy2] = planMetersToSvg(0, o.x + o.width);
              } else {
                [sx1, sy1] = planMetersToSvg(W, D - o.x);
                [sx2, sy2] = planMetersToSvg(W, D - (o.x + o.width));
              }
              const isDoor = o.type === "door" || o.type === "garage";
              const isSel = activeSel === o.id;
              const isHover = hoveredEntityId === o.id;
              const isOverlap = overlapIds.includes(o.id);
              const strokeColor = isOverlap ? "#DC2626" : isSel ? "#DC2626" : isDoor ? "#2563EB" : "#0891B2";
              const segDx = sx2 - sx1;
              const segDy = sy2 - sy1;
              const segL = Math.max(1, Math.hypot(segDx, segDy));
              const ux = segDx / segL;
              const uy = segDy / segL;
              let nx = -uy;
              let ny = ux;
              const bCx = bbox.x + bbox.width / 2;
              const bCy = bbox.y + bbox.height / 2;
              const midSx = (sx1 + sx2) / 2;
              const midSy = (sy1 + sy2) / 2;
              if ((bCx - midSx) * nx + (bCy - midSy) * ny < 0) {
                nx = -nx;
                ny = -ny;
              }
              const sgnN = o.swing_direction?.startsWith("outward") ? -1 : 1;
              const fromEnd = o.swing_direction?.endsWith("right") ?? false;
              const hx = fromEnd ? sx2 : sx1;
              const hy = fromEnd ? sy2 : sy1;
              const tx = fromEnd ? sx1 : sx2;
              const ty = fromEnd ? sy1 : sy2;
              const lx = hx + nx * sgnN * segL;
              const ly = hy + ny * sgnN * segL;
              return (
                <g
                  key={o.id}
                  data-testid={`cad-opening-${o.id}`}
                  className={canDragOpening ? "cursor-grab" : "cursor-pointer"}
                  onPointerEnter={() => setHoveredEntityId(o.id)}
                  onPointerLeave={() => setHoveredEntityId((cur) => (cur === o.id ? null : cur))}
                  onPointerDown={(ev) => {
                    ev.stopPropagation();
                    if (tool === "delete_opening" && geometry && onGeometryChange && !readOnly) {
                      const next = structuredClone(geometry);
                      next.openings = next.openings.filter((x) => x.id !== o.id);
                      onGeometryChange(next);
                      toast.info("Opening removed");
                      return;
                    }
                    setSelectedWallId(null);
                    setSelectedOpeningId(o.id);
                    onSelectEntity?.(o.id);
                    onSelectOpening?.(idx);
                    if (canDragOpening && geometry) {
                      const p = clientToFullNorm(ev.clientX, ev.clientY);
                      if (p) {
                        const rawPt = fullNormToRawPlanMeters(p);
                        const ptrAlong = projectPlanPointToOpeningX(geometry, o, rawPt, 0);
                        const grabOffsetM = ptrAlong - o.x;
                        startDrag({
                          kind: "opening",
                          openingId: o.id,
                          grabOffsetM,
                          baseline: structuredClone(geometry),
                          valid: true,
                        });
                      }
                    }
                  }}
                >
                  {(isHover || isSel || isOverlap) && (
                    <line
                      x1={sx1}
                      y1={sy1}
                      x2={sx2}
                      y2={sy2}
                      stroke={isOverlap ? "rgba(220,38,38,0.45)" : isSel ? "rgba(220,38,38,0.28)" : "rgba(37,99,235,0.25)"}
                      strokeWidth={18}
                      strokeLinecap="round"
                    />
                  )}
                  <line x1={sx1} y1={sy1} x2={sx2} y2={sy2} stroke="transparent" strokeWidth={26} strokeLinecap="round" />
                  <line x1={sx1} y1={sy1} x2={sx2} y2={sy2} stroke={strokeColor} strokeWidth={isSel || isOverlap ? 11 : 7} />
                  {isDoor && o.swing_direction && (
                    <>
                      <line x1={hx} y1={hy} x2={lx} y2={ly} stroke={isSel ? "#DC2626" : "#1D4ED8"} strokeWidth={2.5} />
                      <path
                        d={`M ${lx} ${ly} Q ${lx + (tx - hx) * 0.72} ${ly + (ty - hy) * 0.72} ${tx} ${ty}`}
                        fill="none"
                        stroke={isSel ? "#DC2626" : "#2563EB"}
                        strokeDasharray="4 3"
                        strokeWidth={1.8}
                      />
                    </>
                  )}
                  <title>{`${o.type} · ${o.facade} · x=${o.x.toFixed(2)} m · w=${o.width.toFixed(2)} m`}</title>
                </g>
              );
            })}
            {floorOpenings.length === 0 &&
              detectedOpenings.map((o, i) => {
                const x0 = frontEdge === "bottom" ? bbox.x + o.x_frac * bbox.width : bbox.x + (1 - o.x_frac - o.width_frac) * bbox.width;
                const x1 = x0 + o.width_frac * bbox.width;
                const yy = frontEdge === "top" ? bbox.y : bbox.y + bbox.height;
                return (
                  <line
                    key={`raw-op-${i}`}
                    x1={x0}
                    y1={yy}
                    x2={x1}
                    y2={yy}
                    stroke={o.verification_status === "detected" ? "#2563EB" : "#D97706"}
                    strokeWidth={7}
                  />
                );
              })}

            {/* Corner point handles & midpoint inserters */}
            {canEditCad &&
              svgPolyPts.map((pt, idx) => {
                const nxt = svgPolyPts[(idx + 1) % svgPolyPts.length];
                const mx = (pt[0] + nxt[0]) / 2;
                const my = (pt[1] + nxt[1]) / 2;
                const isDraggingThis = dragSession?.kind === "poly_vertex" && dragSession.idx === idx;
                const isHoverThis = hoveredVertexIdx === idx;
                return (
                  <g key={`vtx-${idx}`}>
                    {(tool === "add_point" || tool === "move_point") && (
                      <circle
                        cx={mx}
                        cy={my}
                        r={Math.max(5.5, imgW * 0.0075)}
                        fill="#ffffff"
                        stroke="#A67C52"
                        strokeWidth={2}
                        className="cursor-pointer"
                        onPointerDown={(ev) => {
                          ev.stopPropagation();
                          const a = currentPolyM[idx];
                          const b = currentPolyM[(idx + 1) % currentPolyM.length];
                          commitPolygon([
                            ...currentPolyM.slice(0, idx + 1),
                            [+((a[0] + b[0]) / 2).toFixed(2), +((a[1] + b[1]) / 2).toFixed(2)],
                            ...currentPolyM.slice(idx + 1),
                          ]);
                        }}
                      >
                        <title>Click to insert corner vertex</title>
                      </circle>
                    )}
                    {isHoverThis && (
                      <circle
                        cx={pt[0]}
                        cy={pt[1]}
                        r={Math.max(13, imgW * 0.017)}
                        fill="rgba(166, 124, 82, 0.2)"
                        stroke="#A67C52"
                        strokeWidth={1.5}
                      />
                    )}
                    <circle
                      cx={pt[0]}
                      cy={pt[1]}
                      r={Math.max(8, imgW * 0.011)}
                      data-testid={`poly-vertex-${idx}`}
                      fill={isDraggingThis ? "#111827" : tool === "delete_point" ? "#DC2626" : "#A67C52"}
                      stroke="#ffffff"
                      strokeWidth={2}
                      className={tool === "delete_point" ? "cursor-pointer" : isDraggingThis ? "cursor-grabbing" : "cursor-grab"}
                      onPointerEnter={() => setHoveredVertexIdx(idx)}
                      onPointerLeave={() => setHoveredVertexIdx((cur) => (cur === idx ? null : cur))}
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        if (tool === "delete_point") {
                          if (currentPolyM.length > 3) commitPolygon(currentPolyM.filter((_, i) => i !== idx));
                          else toast.error("Footprint polygon requires at least 3 corners");
                        } else if (geometry) {
                          startDrag({
                            kind: "poly_vertex",
                            idx,
                            baseline: structuredClone(geometry),
                            valid: true,
                          });
                        }
                      }}
                    >
                      <title>{`Corner ${idx + 1} (${displayPolyM[idx][0].toFixed(2)} m, ${displayPolyM[idx][1].toFixed(2)} m)`}</title>
                    </circle>
                  </g>
                );
              })}

            {/* Click-to-edit dimension annotations (offset outward so handles/openings never occlude pills) */}
            {svgPolyPts.length >= 3 &&
              (() => {
                const polyCx = svgPolyPts.reduce((s, p) => s + p[0], 0) / svgPolyPts.length;
                const polyCy = svgPolyPts.reduce((s, p) => s + p[1], 0) / svgPolyPts.length;
                return displayPolyM.map((a, idx) => {
                  const b = displayPolyM[(idx + 1) % displayPolyM.length];
                  const segLenM = Math.hypot(b[0] - a[0], b[1] - a[1]);
                  const sa = svgPolyPts[idx];
                  const sb = svgPolyPts[(idx + 1) % svgPolyPts.length];
                  const mx = (sa[0] + sb[0]) / 2;
                  const my = (sa[1] + sb[1]) / 2;
                  const slen = Math.max(1, Math.hypot(sb[0] - sa[0], sb[1] - sa[1]));
                  let nx = -(sb[1] - sa[1]) / slen;
                  let ny = (sb[0] - sa[0]) / slen;
                  if ((mx - polyCx) * nx + (my - polyCy) * ny < 0) {
                    nx = -nx;
                    ny = -ny;
                  }
                  const px = Math.min(imgW - 36, Math.max(36, mx + nx * 24));
                  const py = Math.min(imgH - 16, Math.max(16, my + ny * 24));
                  const label = `${Math.round(segLenM * mult * 100) / 100} ${dimUnit}`;
                  const dimKey = `poly-${idx}`;
                  const isDimHover = hoveredDimKey === dimKey;
                  return (
                    <g
                      key={`dim-${idx}`}
                      data-testid={`dim-pill-${idx}`}
                      className={canEditCad ? "cursor-pointer" : "cursor-default"}
                      onPointerEnter={() => setHoveredDimKey(dimKey)}
                      onPointerLeave={() => setHoveredDimKey((cur) => (cur === dimKey ? null : cur))}
                      onPointerDown={(ev) => {
                        if (!canEditCad) return;
                        ev.stopPropagation();
                        setEditingDim({
                          target: { kind: "poly_edge", edgeIdx: idx },
                          svgX: px,
                          svgY: py,
                          valueStr: String(Math.round(segLenM * mult * 100) / 100),
                        });
                      }}
                    >
                      <rect
                        x={px - 31}
                        y={py - 10}
                        width={62}
                        height={19}
                        rx={4}
                        fill={isDimHover ? "#fffbeb" : "rgba(255,255,255,0.95)"}
                        stroke={isDimHover ? "#A67C52" : "#d6d3cd"}
                        strokeWidth={isDimHover ? 1.8 : 1}
                      />
                      <text x={px} y={py + 3} textAnchor="middle" fontSize={11} fontWeight={600} fill="#1f2937">
                        {label}
                      </text>
                      <title>{`Click to edit edge length (${label})`}</title>
                    </g>
                  );
                });
              })()}

            {/* Click-to-edit dimension pills for interior walls */}
            {floorWalls
              .filter((w) => w.kind === "interior")
              .map((w) => {
                const [sx1, sy1] = planMetersToSvg(w.x1, w.z1);
                const [sx2, sy2] = planMetersToSvg(w.x2, w.z2);
                const mx = (sx1 + sx2) / 2;
                const my = (sy1 + sy2) / 2;
                const lenM = Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
                const label = `${Math.round(lenM * mult * 100) / 100} ${dimUnit}`;
                const dimKey = `wall-${w.id}`;
                const isDimHover = hoveredDimKey === dimKey;
                return (
                  <g
                    key={`wdim-${w.id}`}
                    data-testid={`wall-dim-pill-${w.id}`}
                    className={canEditCad ? "cursor-pointer" : "cursor-default"}
                    onPointerEnter={() => setHoveredDimKey(dimKey)}
                    onPointerLeave={() => setHoveredDimKey((cur) => (cur === dimKey ? null : cur))}
                    onPointerDown={(ev) => {
                      if (!canEditCad) return;
                      ev.stopPropagation();
                      setSelectedWallId(w.id);
                      onSelectEntity?.(w.id);
                      setEditingDim({
                        target: { kind: "wall", wallId: w.id },
                        svgX: mx,
                        svgY: my,
                        valueStr: String(Math.round(lenM * mult * 100) / 100),
                      });
                    }}
                  >
                    <rect
                      x={mx - 28}
                      y={my - 9}
                      width={56}
                      height={17}
                      rx={4}
                      fill={isDimHover ? "#ecfdf5" : "rgba(255,255,255,0.94)"}
                      stroke={isDimHover ? "#15803d" : "#bbf7d0"}
                      strokeWidth={1.2}
                    />
                    <text x={mx} y={my + 3} textAnchor="middle" fontSize={10} fontWeight={600} fill="#14532d">
                      {label}
                    </text>
                  </g>
                );
              })}

            {/* Wall drawing start marker + rubber-band line */}
            {wallDraftStart &&
              (() => {
                const [sx, sy] = planMetersToSvg(wallDraftStart[0], wallDraftStart[1]);
                const endSvg = cursorGuide?.svgPt;
                return (
                  <g>
                    {endSvg && (
                      <line
                        x1={sx}
                        y1={sy}
                        x2={endSvg[0]}
                        y2={endSvg[1]}
                        stroke="#15803d"
                        strokeWidth={4}
                        strokeDasharray="6 4"
                      />
                    )}
                    <circle cx={sx} cy={sy} r={7} fill="#DC2626" stroke="#fff" strokeWidth={2} />
                  </g>
                );
              })()}

            {/* Live Ortho / 45° extension lines, snap-target ring, and dimension + angle pill */}
            {cursorGuide && (
              <g pointerEvents="none">
                {effectiveOrtho && cursorGuide.originSvg && (
                  <line
                    x1={cursorGuide.originSvg[0]}
                    y1={cursorGuide.originSvg[1]}
                    x2={cursorGuide.originSvg[0] + (cursorGuide.svgPt[0] - cursorGuide.originSvg[0]) * 1.4}
                    y2={cursorGuide.originSvg[1] + (cursorGuide.svgPt[1] - cursorGuide.originSvg[1]) * 1.4}
                    stroke="#0284c7"
                    strokeWidth={1.5}
                    strokeDasharray="6 4"
                  />
                )}
                {(cursorGuide.snap.kind === "endpoint" || cursorGuide.snap.kind === "midpoint") && (
                  <g>
                    <circle
                      cx={cursorGuide.svgPt[0]}
                      cy={cursorGuide.svgPt[1]}
                      r={12}
                      fill="rgba(245, 158, 11, 0.18)"
                      stroke="#f59e0b"
                      strokeWidth={2.5}
                    />
                    <rect
                      x={cursorGuide.svgPt[0] + 12}
                      y={cursorGuide.svgPt[1] - 24}
                      width={66}
                      height={18}
                      rx={4}
                      fill="#1f2937"
                    />
                    <text x={cursorGuide.svgPt[0] + 45} y={cursorGuide.svgPt[1] - 12} textAnchor="middle" fontSize={10} fontWeight={600} fill="#fef3c7">
                      {cursorGuide.snap.label}
                    </text>
                  </g>
                )}
                {cursorGuide.snap.lengthM !== undefined && cursorGuide.snap.angleDeg !== undefined && (
                  <g>
                    <rect
                      x={Math.min(imgW - 115, cursorGuide.svgPt[0] + 12)}
                      y={Math.max(8, cursorGuide.svgPt[1] + 10)}
                      width={106}
                      height={20}
                      rx={5}
                      fill="rgba(17, 24, 39, 0.9)"
                    />
                    <text
                      x={Math.min(imgW - 62, cursorGuide.svgPt[0] + 65)}
                      y={Math.max(21, cursorGuide.svgPt[1] + 23)}
                      textAnchor="middle"
                      fontSize={10.5}
                      fontWeight={600}
                      fill="#ffffff"
                    >
                      {`${+(cursorGuide.snap.lengthM * mult).toFixed(2)} ${dimUnit} · ${cursorGuide.snap.angleDeg}°`}
                    </text>
                  </g>
                )}
              </g>
            )}

            {/* Two-point calibration line */}
            {tool === "calibrate" && pt1 && pt2 && (
              <g>
                <line x1={pt1.x * imgW} y1={pt1.y * imgH} x2={pt2.x * imgW} y2={pt2.y * imgH} stroke="#DC2626" strokeWidth={3} />
                <circle cx={pt1.x * imgW} cy={pt1.y * imgH} r={9} fill="#DC2626" stroke="#fff" strokeWidth={2} />
                <circle cx={pt2.x * imgW} cy={pt2.y * imgH} r={9} fill="#2563EB" stroke="#fff" strokeWidth={2} />
              </g>
            )}
          </svg>

          {/* Inline Click-to-Edit Wall Length Input */}
          {editingDim && (
            <div
              className="absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-lg border border-bronze bg-white p-1 shadow-lg"
              style={{
                left: `${Math.min(86, Math.max(14, (editingDim.svgX / imgW) * 100))}%`,
                top: `${Math.min(88, Math.max(12, (editingDim.svgY / imgH) * 100))}%`,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <input
                type="number"
                step="any"
                min={0.1}
                autoFocus
                aria-label="Edit wall length"
                value={editingDim.valueStr}
                onChange={(e) => setEditingDim((d) => (d ? { ...d, valueStr: e.target.value } : null))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitInlineDimension();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setEditingDim(null);
                  }
                }}
                className="h-7 w-20 rounded border border-line px-1.5 text-xs font-semibold text-charcoal focus:border-bronze focus:outline-none"
              />
              <span className="text-[11px] font-medium text-charcoal-500">{dimUnit}</span>
              <button
                type="button"
                aria-label="Apply wall length"
                onClick={commitInlineDimension}
                className="rounded bg-charcoal p-1 text-white hover:bg-bronze"
              >
                <Check className="size-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Legend bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-white px-3 py-1.5 text-[11px] text-charcoal-500">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2.5 rounded-sm bg-[#8B5E34]" />
              Exterior footprint
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2.5 rounded-sm bg-[#15803d]" />
              Interior walls
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2.5 rounded-sm bg-[#2563EB]" />
              Doors
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2.5 rounded-sm bg-[#0891B2]" />
              Windows
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2.5 rounded-sm bg-[#16a34a]" />
              Columns
            </span>
          </div>
          <span>{canEditCad ? "Click any dimension label to resize · Shift for 45° lock" : "Click two points along a known wall to calibrate scale"}</span>
        </div>
      </div>

      {/* Selected wall inline inspector */}
      {selectedWall && geometry && onGeometryChange && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white p-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              <b>Wall {selectedWall.id}</b> ({selectedWall.kind}) · length{" "}
              <b>{(Math.hypot(selectedWall.x2 - selectedWall.x1, selectedWall.z2 - selectedWall.z1) * mult).toFixed(2)} {dimUnit}</b>
            </span>
            <select
              aria-label="Wall thickness"
              disabled={readOnly}
              className="rounded border border-line px-1.5 py-1 text-xs"
              value={selectedWall.thickness}
              onChange={(e) => {
                const next = structuredClone(geometry);
                const w = next.walls?.find((x) => x.id === selectedWall.id);
                if (w) {
                  w.thickness = Number(e.target.value);
                  w.provenance = "measured";
                }
                onGeometryChange(next);
              }}
            >
              <option value={0.12}>0.12 m (partition)</option>
              <option value={0.15}>0.15 m (standard)</option>
              <option value={0.23}>0.23 m (masonry)</option>
            </select>
            <Badge tone={selectedWall.provenance === "inferred" ? "warning" : "success"}>
              {selectedWall.provenance === "user_confirmed"
                ? "DESIGNER_CONFIRMED"
                : selectedWall.provenance === "measured"
                  ? "USER_ENTERED"
                  : input
                    ? "IMAGE_DERIVED"
                    : "AI_INFERRED"}
            </Badge>
          </div>
          {!readOnly && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Trash2 className="size-3.5" />}
              onClick={() => {
                const next = structuredClone(geometry);
                next.walls = (next.walls ?? []).filter((x) => x.id !== selectedWall.id);
                setSelectedWallId(null);
                onSelectEntity?.(null);
                onGeometryChange(next);
              }}
            >
              Delete wall
            </Button>
          )}
        </div>
      )}

      {/* Selected opening Quick-Inspector */}
      {selectedOpening && geometry && onGeometryChange && (
        <div className="space-y-2.5 rounded-xl border border-line bg-white p-3 text-xs" data-testid="opening-quick-inspector">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold capitalize text-charcoal">
                {selectedOpening.type} ({selectedOpening.facade}
                {selectedOpening.wall_id ? ` · ${selectedOpening.wall_id}` : ""})
              </span>
              <Badge tone={selectedOpening.provenance === "user_confirmed" ? "success" : selectedOpening.provenance === "measured" ? "info" : "warning"}>
                {selectedOpening.provenance === "user_confirmed"
                  ? "DESIGNER_CONFIRMED"
                  : selectedOpening.provenance === "measured"
                    ? "USER_ENTERED"
                    : input
                      ? "IMAGE_DERIVED"
                      : "AI_INFERRED"}
              </Badge>
              {selectedOpening.height_known === false && <Badge tone="warning">Height unverified</Badge>}
            </div>
            {!readOnly && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Trash2 className="size-3.5" />}
                onClick={() => {
                  const next = structuredClone(geometry);
                  next.openings = next.openings.filter((x) => x.id !== selectedOpening.id);
                  setSelectedOpeningId(null);
                  onSelectEntity?.(null);
                  onGeometryChange(next);
                }}
              >
                Delete opening
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            <Field label={`Width (${dimUnit})`} htmlFor="op_insp_width">
              <Input
                id="op_insp_width"
                aria-label="Opening width"
                type="number"
                step="any"
                min={0.25 * mult}
                disabled={readOnly}
                value={+(selectedOpening.width * mult).toFixed(3)}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val)) updateSelectedOpening({ width: val / mult });
                }}
              />
            </Field>
            <Field label={`Height (${dimUnit})`} htmlFor="op_insp_height">
              <Input
                id="op_insp_height"
                aria-label="Opening height"
                type="number"
                step="any"
                min={0.25 * mult}
                disabled={readOnly}
                value={selectedOpening.height_known === false ? "" : +(selectedOpening.height * mult).toFixed(3)}
                placeholder="Unknown"
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val)) updateSelectedOpening({ height: val / mult, height_known: true });
                }}
              />
            </Field>
            <Field label={`Sill (${dimUnit})`} htmlFor="op_insp_sill">
              <Input
                id="op_insp_sill"
                aria-label="Opening sill height"
                type="number"
                step="any"
                min={0}
                disabled={readOnly}
                value={+(selectedOpening.sill * mult).toFixed(3)}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val)) updateSelectedOpening({ sill: val / mult });
                }}
              />
            </Field>
            <Field label="Swing direction" htmlFor="op_insp_swing">
              <Select
                id="op_insp_swing"
                aria-label="Opening swing direction"
                disabled={readOnly}
                value={selectedOpening.swing_direction ?? ""}
                onChange={(e) =>
                  updateSelectedOpening(
                    { swing_direction: e.target.value || null },
                    { preserveUnverifiedHeight: selectedOpening.height_known === false },
                  )
                }
              >
                <option value="">None / fixed</option>
                <option value="inward_left">Inward · Left</option>
                <option value="inward_right">Inward · Right</option>
                <option value="outward_left">Outward · Left</option>
                <option value="outward_right">Outward · Right</option>
              </Select>
            </Field>
            <div className="flex items-end pb-1.5">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-charcoal">
                <input
                  type="checkbox"
                  aria-label="Height known"
                  disabled={readOnly}
                  checked={selectedOpening.height_known !== false}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    updateSelectedOpening(
                      { height_known: checked },
                      { preserveUnverifiedHeight: !checked },
                    );
                  }}
                  className="size-4 rounded border-line accent-bronze"
                />
                Height known
              </label>
            </div>
          </div>
        </div>
      )}

      {tool === "calibrate" && input && (
        <div className="space-y-3 rounded-xl border border-line bg-white p-4 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">Click two points along a known wall ({pickingPt === 1 ? "next click sets Point A" : "next click sets Point B"}).</p>
            <span className="text-xs text-charcoal-500">
              Pixel distance: <b>{pixelDist.toFixed(1)} px</b>
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Known distance" htmlFor="cal_dist">
              <Input id="cal_dist" type="number" min={0.01} step="any" disabled={readOnly} value={realInput} onChange={(e) => setRealInput(e.target.value)} />
            </Field>
            <Field label="Unit" htmlFor="cal_unit">
              <Select id="cal_unit" disabled={readOnly} value={calUnit} onChange={(e) => setCalUnit(e.target.value as DimensionUnit)}>
                <option value="m">Metres (m)</option>
                <option value="cm">Centimetres (cm)</option>
                <option value="mm">Millimetres (mm)</option>
              </Select>
            </Field>
            <div className="flex flex-col justify-end text-xs text-charcoal-600 sm:col-span-2">
              <p>
                Equivalent: <b>{enteredM.toFixed(3)} m</b> · Scale: <b>{calcMpp ? `${calcMpp.toFixed(5)} m/px` : "—"}</b>
              </p>
              <p>
                Scaled building: <b>{previewW && previewD ? `${previewW} × ${previewD} m` : "—"}</b>
              </p>
            </div>
          </div>
          {!readOnly && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" icon={<Check className="size-3.5" />} loading={busy} disabled={!canApplyTwoPoint} onClick={() => void applyTwoPointCalibration()}>
                  Apply two-point calibration
                </Button>
              <Select aria-label="Drawing scale" className="h-8 w-32 text-xs" value={drawingScale} onChange={(e) => setDrawingScale(e.target.value)}>
                <option value="1:50">1:50</option>
                <option value="1:100">1:100</option>
                <option value="1:200">1:200</option>
              </Select>
              <Button size="sm" variant="secondary" disabled={!pageSizeMm?.width_mm || busy} onClick={() => void applyDrawingScale()}>
                Apply drawing scale
              </Button>
              {!pageSizeMm?.width_mm && <span className="text-xs text-charcoal-400">Drawing scale requires a PDF with verified physical page size.</span>}
              </div>
              {twoPointReason && (
                <p className="text-xs text-charcoal-500" data-testid="two-point-calibration-hint">{twoPointReason}</p>
              )}
            </div>
          )}
          {detectedDims.length > 0 && (
            <div className="border-t border-line pt-2">
              <p className="mb-1.5 text-xs font-medium text-charcoal-500">Detected dimension annotations (click to prefill known distance):</p>
              <div className="flex flex-wrap gap-1.5">
                {detectedDims.slice(0, 10).map((d, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setCalUnit("m");
                      setRealInput(String(d.value_m));
                    }}
                    className="rounded-md border border-line bg-mist px-2 py-0.5 text-xs hover:border-bronze"
                  >
                    {d.text} ({d.value_m} m)
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {!imageUrl && (
        <Notice tone="info">
          No CAD/PDF drawing image loaded for this floor — using live parametric footprint grid. Upload a floor plan in Building inputs or edit corners & walls directly here.
        </Notice>
      )}
    </div>
  );
}
