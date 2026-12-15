"use client";
/* eslint-disable react-hooks/immutability -- three.js cameras/controls are imperative, mutable objects; they are only mutated in effects and event handlers. */

import {
  ELEMENT_LABEL,
  INTERIOR_FALLBACK_MATERIALS,
  INTERIOR_SYMBOL_BY_ID,
  ZONE_LABEL,
  applyResizeHandleDrag,
  clampElementToClearance,
  facadeFrame,
  facadeLength,
  kelvinToHex,
  neutralDesign,
  resolveSiteBounds,
  wallHeight,
  worldPointToFacadeCoords,
  type DesignElement,
  type ElevationDesign,
  type Facade,
  type FacadeHitCoords,
  type FacadeRect,
  type HomeScene,
  type InteriorDesign,
  type InteriorSymbolSpec,
  type Material,
  type ResizeHandle,
  type SiteBounds,
  type SnapGuideLine,
  type StructureGeometry,
  type StudioViewMode,
} from "@aes/shared";
import { Line, OrbitControls, OrthographicCamera, PerspectiveCamera } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { SSAOPass } from "three/examples/jsm/postprocessing/SSAOPass.js";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { ElevationFacadePreview2D } from "@/components/elevation/facade-preview-2d";
import { useLatest } from "@/lib/hooks";
import { exportThreeSceneToGlb, type GlbExportResult } from "./glb-exporter";
import { buildDecorationSubgroup, buildInteriorSubgroup, buildStructureSubgroup, lookup } from "./scene-builder";
import { cameraPose, CanvasErrorBoundary, Dimension, TextLabel, type ViewPreset } from "./viewer-shared";

export type { ViewPreset };

export type LightingMood = "daylight" | "golden" | "dusk";

export interface LightingState {
  azimuth: number; // degrees, 0 = from the front
  elevation: number; // degrees above horizon
  intensity: number;
  ambient: number;
  night: boolean;
  mood?: LightingMood;
}

export const DEFAULT_LIGHTING: LightingState = { azimuth: 38, elevation: 46, intensity: 2.3, ambient: 0.6, night: false, mood: "daylight" };

export const LIGHTING_MOODS: Record<LightingMood, {
  label: string;
  state: LightingState;
  sky: string;
  keyColor: string;
  hemiSky: string;
  hemiGround: string;
  rimColor: string;
  rimIntensity: number;
}> = {
  daylight: {
    label: "Daylight",
    state: { azimuth: 38, elevation: 46, intensity: 2.3, ambient: 0.6, night: false, mood: "daylight" },
    sky: "#eef1f4",
    keyColor: "#fff8ee",
    hemiSky: "#ffffff",
    hemiGround: "#d6c8b4",
    rimColor: "#dbe7f8",
    rimIntensity: 0.52,
  },
  golden: {
    label: "Golden Hour",
    state: { azimuth: 62, elevation: 18, intensity: 2.75, ambient: 0.45, night: false, mood: "golden" },
    sky: "#f4ece0",
    keyColor: "#ffd093",
    hemiSky: "#ffe6c7",
    hemiGround: "#c7ad8d",
    rimColor: "#a8c2ea",
    rimIntensity: 0.55,
  },
  dusk: {
    label: "Dusk",
    state: { azimuth: 70, elevation: 12, intensity: 0.52, ambient: 0.28, night: true, mood: "dusk" },
    sky: "#172030",
    keyColor: "#8ea9db",
    hemiSky: "#3e4e72",
    hemiGround: "#111620",
    rimColor: "#6384bf",
    rimIntensity: 0.48,
  },
};

export interface DragPreviewState {
  element: DesignElement;
  status: "clear" | "snapped_clear" | "blocked";
  guides: SnapGuideLine[];
  reason?: string;
}

export interface GizmoHudState {
  x: number;
  y: number;
  text: string;
  invalid: boolean;
  warning?: string;
}

export interface ConditioningMapsCapture {
  snapshotDataUrl: string;
  depthImageBase64: string | null;
  normalImageBase64: string | null;
}

const INITIAL_CAMERA_POS: [number, number, number] = [20, 15, 20];

export interface InteriorDragPreviewState {
  symbol: InteriorSymbolSpec;
  x_m: number;
  z_m: number;
  floor: number;
  valid: boolean;
}

export interface ViewerHandle {
  setView: (v: ViewPreset) => void;
  reset: () => void;
  capture: (scale?: number) => Promise<Blob>;
  captureConditioningMaps: () => Promise<ConditioningMapsCapture>;
  exportGlb: (homeScene?: HomeScene, filename?: string) => Promise<GlbExportResult>;
  raycastFacade: (clientX: number, clientY: number) => FacadeHitCoords | null;
  raycastInteriorFloor: (clientX: number, clientY: number, floorY: number) => { x_m: number; z_m: number } | null;
}

export interface ViewerProps {
  /** Called once the scene has rendered and capture() can be used, and with false when it unmounts. */
  onReadyChange?: (ready: boolean) => void;
  /** Called when WebGL fails to initialize and the 2D fallback view is shown. */
  onFallbackChange?: (fallback: boolean) => void;
  geometry: StructureGeometry;
  design: ElevationDesign;
  materials: Material[];
  view?: ViewPreset;
  ortho?: boolean;
  lighting?: LightingState;
  showDimensions?: boolean;
  wireframe?: boolean;
  explodeFloors?: number;
  showStructural?: boolean;
  hiddenFloors?: number[];
  enablePmrem?: boolean;
  enableSsao?: boolean;
  selectedElementId?: string | null;
  onSelectElement?: (id: string | null) => void;
  enableZonePicking?: boolean;
  violationElementIds?: string[];
  className?: string;
  interactive?: boolean;
  showMoodBar?: boolean;
  showGroundGrid?: boolean;
  onLightingChange?: (lighting: LightingState) => void;
  dragPreview?: DragPreviewState | null;
  settlingElementId?: string | null;
  onPreviewDesignElement?: (el: DesignElement) => void;
  onCommitDesignElement?: (baseline: ElevationDesign, finalEl: DesignElement, rescued?: boolean) => void;
  onRevertDesignElement?: (baseline: ElevationDesign) => void;
  floatingToolbar?: ReactNode;
  onElementContextMenu?: (elementId: string, clientX: number, clientY: number) => void;
  onCameraInteractStart?: () => void;
  trashDropZoneRef?: React.RefObject<HTMLDivElement | null>;
  onMoveDragStateChange?: (state: { elementId: string; overTrash: boolean } | null) => void;
  onDropToTrash?: (baseline: ElevationDesign, el: DesignElement) => void;
  viewMode?: StudioViewMode;
  interiorDesign?: InteriorDesign | null;
  interiorFloorFilter?: number | "all";
  selectedInteriorElementId?: string | null;
  onSelectInteriorElement?: (id: string | null) => void;
  onSelectInteriorRoom?: (roomId: string | null) => void;
  interiorDragPreview?: InteriorDragPreviewState | null;
}

interface HoverTip {
  id: string;
  label: string;
  x: number;
  y: number;
  meshUuid: string;
}

const cap = (s?: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

function facadeYaw(facade: Facade): number {
  switch (facade) {
    case "front":
      return 0;
    case "right":
      return Math.PI / 2;
    case "rear":
      return Math.PI;
    case "left":
      return -Math.PI / 2;
  }
}

function facadePointWorld(
  g: StructureGeometry,
  facade: Facade,
  u: number,
  y: number,
  nOff = 0.04,
): [number, number, number] {
  const fr = facadeFrame(g, facade);
  return [
    fr.origin[0] + fr.u[0] * u + fr.n[0] * nOff,
    y,
    fr.origin[2] + fr.u[2] * u + fr.n[2] * nOff,
  ];
}

function resolvePickable(
  userData: Record<string, unknown>,
  enableZonePicking: boolean,
): { id: string; label: string } | null {
  const elementId = typeof userData.elementId === "string" ? userData.elementId : undefined;
  const role = typeof userData.role === "string" ? userData.role : "";
  const facade = typeof userData.facade === "string" ? userData.facade : undefined;
  const zone = typeof userData.zone === "string" ? userData.zone : undefined;

  if (elementId) {
    if (elementId === "zone:roof") {
      return { id: elementId, label: "Roof · Profile & Trim" };
    }
    if (elementId === "zone:parapet") {
      return { id: elementId, label: "Roof · Parapet" };
    }
    if (role.startsWith("interior:")) {
      const symId = role.slice("interior:".length) as keyof typeof INTERIOR_SYMBOL_BY_ID;
      return { id: elementId, label: INTERIOR_SYMBOL_BY_ID[symId]?.label ?? symId };
    }
    if (elementId.startsWith("room:")) {
      return { id: elementId, label: "Room Style (Wall & Floor)" };
    }
    if (role.startsWith("element:")) {
      const elType = role.slice("element:".length);
      return { id: elementId, label: `${facade ? `${cap(facade)} · ` : ""}${ELEMENT_LABEL[elType] ?? elType}` };
    }
    return { id: elementId, label: `${facade ? `${cap(facade)} · ` : ""}${role.replace(/_/g, " ") || elementId}` };
  }

  if (!enableZonePicking) return null;

  if (role === "roof" || role === "roof_slab" || role === "roof_fascia" || role === "gable_wall" || role === "shed_wall") {
    return { id: "zone:roof", label: "Roof · Profile & Trim" };
  }
  if (role === "parapet") {
    return { id: "zone:parapet", label: "Roof · Parapet" };
  }
  if ((role === "wall" || role === "interior_wall") && facade && zone) {
    return { id: `surface:${facade}:${zone}`, label: `${cap(facade)} · ${ZONE_LABEL[zone] ?? "Wall"}` };
  }
  return null;
}

const HANDLE_CURSORS: Record<ResizeHandle, string> = {
  move: "move",
  w: "ew-resize",
  e: "ew-resize",
  n: "ns-resize",
  s: "ns-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
};

function SmartGuideLines({
  geometry,
  facade,
  guides,
  topHeight,
  proudOff = 0.06,
}: {
  geometry: StructureGeometry;
  facade: Facade;
  guides: SnapGuideLine[];
  topHeight: number;
  proudOff?: number;
}) {
  if (!guides.length) return null;
  const L = facadeLength(geometry, facade);
  return (
    <group userData={{ helper: true }}>
      {guides.map((gd, idx) => {
        const pts: [[number, number, number], [number, number, number]] =
          gd.axis === "x"
            ? [
                facadePointWorld(geometry, facade, gd.coordM, geometry.plinth_height, proudOff),
                facadePointWorld(geometry, facade, gd.coordM, topHeight, proudOff),
              ]
            : [
                facadePointWorld(geometry, facade, 0, gd.coordM, proudOff),
                facadePointWorld(geometry, facade, L, gd.coordM, proudOff),
              ];
        return (
          <Line
            key={`${gd.axis}-${gd.coordM}-${idx}`}
            points={pts}
            color="#10B981"
            lineWidth={1.6}
            dashed
            dashSize={0.18}
            gapSize={0.1}
          />
        );
      })}
    </group>
  );
}

function InteriorDragPreviewOverlay({
  geometry,
  preview,
}: {
  geometry: StructureGeometry;
  preview: InteriorDragPreviewState;
}) {
  let y0 = geometry.plinth_height ?? 0.45;
  for (const fl of geometry.floors) {
    if (fl.index === preview.floor) break;
    y0 += fl.height || 3.1;
  }
  const color = preview.valid ? "#10B981" : "#DC2626";
  const w = Math.max(0.25, preview.symbol.width);
  const d = Math.max(0.25, preview.symbol.depth);
  const h = Math.max(0.08, preview.symbol.height);
  return (
    <group userData={{ helper: true }}>
      <mesh position={[preview.x_m, y0 + h / 2, preview.z_m]} userData={{ helper: true }}>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial color={color} transparent opacity={0.42} depthWrite={false} />
      </mesh>
      <mesh position={[preview.x_m, y0 + 0.02, preview.z_m]} rotation={[-Math.PI / 2, 0, 0]} userData={{ helper: true }}>
        <planeGeometry args={[w + 0.14, d + 0.14]} />
        <meshBasicMaterial color={color} transparent opacity={0.32} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
    </group>
  );
}

function DragPreviewOverlay({
  geometry,
  preview,
  materials,
  topHeight,
}: {
  geometry: StructureGeometry;
  preview: DragPreviewState;
  materials: ReturnType<typeof lookup>;
  topHeight: number;
}) {
  const previewSubgroup = useMemo(() => {
    const d: ElevationDesign = {
      ...neutralDesign(),
      elements: [{ ...preview.element, visible: true }],
    };
    const sub = buildDecorationSubgroup(geometry, d, materials, {});
    const color = preview.status === "blocked" ? "#DC2626" : "#10B981";
    const opacity = preview.status === "blocked" ? 0.6 : 0.55;
    sub.group.traverse((o) => {
      o.userData.helper = true;
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        const mat = new THREE.MeshStandardMaterial({
          color,
          emissive: new THREE.Color(color),
          emissiveIntensity: 0.35,
          transparent: true,
          opacity,
          depthWrite: false,
          roughness: 0.4,
        });
        m.material = mat;
        m.castShadow = false;
        m.receiveShadow = false;
      }
    });
    return sub;
  }, [geometry, preview.element, preview.status, materials]);

  useEffect(() => () => previewSubgroup.dispose(), [previewSubgroup]);

  const el = preview.element;
  const off = Math.max(0.05, el.depth + 0.04);
  const framePts = useMemo<[number, number, number][]>(
    () => [
      facadePointWorld(geometry, el.facade, el.x, el.y, off),
      facadePointWorld(geometry, el.facade, el.x + el.width, el.y, off),
      facadePointWorld(geometry, el.facade, el.x + el.width, el.y + el.height, off),
      facadePointWorld(geometry, el.facade, el.x, el.y + el.height, off),
      facadePointWorld(geometry, el.facade, el.x, el.y, off),
    ],
    [geometry, el.facade, el.x, el.width, el.y, el.height, off],
  );

  return (
    <group userData={{ helper: true }}>
      <primitive object={previewSubgroup.group} />
      <Line points={framePts} color={preview.status === "blocked" ? "#DC2626" : "#10B981"} lineWidth={2} />
      <SmartGuideLines geometry={geometry} facade={el.facade} guides={preview.guides} topHeight={topHeight} />
    </group>
  );
}

function SelectionGizmo3D({
  geometry,
  design,
  el,
  handleDomRefs,
  trashDropZoneRef,
  onCursorChange,
  onDraggingChange,
  onMoveDragStateChange,
  onDropToTrash,
  onHudChange,
  onGuidesChange,
  onPreviewElement,
  onCommitElement,
  onRevertElement,
  onElementContextMenu,
}: {
  geometry: StructureGeometry;
  design: ElevationDesign;
  el: DesignElement;
  handleDomRefs: React.MutableRefObject<Partial<Record<ResizeHandle, HTMLSpanElement | null>>>;
  trashDropZoneRef?: React.RefObject<HTMLDivElement | null>;
  onCursorChange: (c: string | null) => void;
  onDraggingChange: (dragging: boolean) => void;
  onMoveDragStateChange?: (state: { elementId: string; overTrash: boolean } | null) => void;
  onDropToTrash?: (baseline: ElevationDesign, el: DesignElement) => void;
  onHudChange: (hud: GizmoHudState | null) => void;
  onGuidesChange: (guides: SnapGuideLine[]) => void;
  onPreviewElement: (el: DesignElement) => void;
  onCommitElement: (baseline: ElevationDesign, finalEl: DesignElement, rescued?: boolean) => void;
  onRevertElement: (baseline: ElevationDesign) => void;
  onElementContextMenu?: (elementId: string, clientX: number, clientY: number) => void;
}) {
  const { camera, gl } = useThree();
  const handleGroupRefs = useRef<Partial<Record<ResizeHandle, THREE.Group | null>>>({});
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [overlaps, setOverlaps] = useState<FacadeRect[]>([]);
  const isLocked = Boolean(el.locked);

  const fr = useMemo(() => facadeFrame(geometry, el.facade), [geometry, el.facade]);
  const yaw = facadeYaw(el.facade);
  const proudOff = Math.max(0.06, el.depth + 0.045);

  const handlePositions = useMemo<Record<Exclude<ResizeHandle, "move">, [number, number, number]>>(() => {
    const xL = el.x;
    const xM = el.x + el.width / 2;
    const xR = el.x + el.width;
    const yB = el.y;
    const yM = el.y + el.height / 2;
    const yT = el.y + el.height;
    return {
      nw: facadePointWorld(geometry, el.facade, xL, yT, proudOff),
      n: facadePointWorld(geometry, el.facade, xM, yT, proudOff),
      ne: facadePointWorld(geometry, el.facade, xR, yT, proudOff),
      e: facadePointWorld(geometry, el.facade, xR, yM, proudOff),
      se: facadePointWorld(geometry, el.facade, xR, yB, proudOff),
      s: facadePointWorld(geometry, el.facade, xM, yB, proudOff),
      sw: facadePointWorld(geometry, el.facade, xL, yB, proudOff),
      w: facadePointWorld(geometry, el.facade, xL, yM, proudOff),
    };
  }, [geometry, el.facade, el.x, el.width, el.y, el.height, proudOff]);

  const moveCenter = useMemo(
    () => facadePointWorld(geometry, el.facade, el.x + el.width / 2, el.y + el.height / 2, proudOff - 0.008),
    [geometry, el.facade, el.x, el.width, el.y, el.height, proudOff],
  );

  const framePoints = useMemo<[number, number, number][]>(
    () => [
      handlePositions.sw,
      handlePositions.se,
      handlePositions.ne,
      handlePositions.nw,
      handlePositions.sw,
    ],
    [handlePositions],
  );

  useEffect(() => () => dragCleanupRef.current?.(), []);

  // Scale gizmo handles smoothly with camera distance & project screen coords for accessibility/pointer helpers.
  const tmpVec = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    if (isLocked) return;
    const rect = gl.domElement.getBoundingClientRect();
    const allPts: [ResizeHandle, [number, number, number]][] = [
      ["move", moveCenter],
      ...(Object.entries(handlePositions) as [Exclude<ResizeHandle, "move">, [number, number, number]][]),
    ];
    for (const [k, pos] of allPts) {
      tmpVec.set(pos[0], pos[1], pos[2]);
      if (k !== "move") {
        const grp = handleGroupRefs.current[k];
        if (grp) {
          const dist = camera.position.distanceTo(tmpVec);
          const s = Math.max(0.11, Math.min(0.36, dist * 0.018));
          grp.scale.set(s, s, s);
        }
      }
      const domNode = handleDomRefs.current[k];
      if (domNode && rect.width > 0 && rect.height > 0) {
        tmpVec.project(camera);
        const cx = rect.left + ((tmpVec.x + 1) / 2) * rect.width;
        const cy = rect.top + ((1 - tmpVec.y) / 2) * rect.height;
        domNode.dataset.clientX = cx.toFixed(1);
        domNode.dataset.clientY = cy.toFixed(1);
      }
    }
  });

  const beginDrag = (handle: ResizeHandle, ev: ThreeEvent<PointerEvent>) => {
    if (isLocked) return;
    if (ev.nativeEvent.button !== 0) return;
    ev.stopPropagation();
    dragCleanupRef.current?.();

    const baseline = structuredClone(design);
    const origEl = { ...el };
    const nVec = new THREE.Vector3(...fr.n);
    const uVec = new THREE.Vector3(...fr.u);
    const planePt = new THREE.Vector3(...moveCenter);
    const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(nVec, planePt);
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const hitAtClient = (clientX: number, clientY: number): THREE.Vector3 | null => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const out = new THREE.Vector3();
      return raycaster.ray.intersectPlane(dragPlane, out);
    };

    const isInsideTrash = (clientX: number, clientY: number): boolean => {
      if (handle !== "move") return false;
      const r = trashDropZoneRef?.current?.getBoundingClientRect();
      if (!r || r.width <= 0 || r.height <= 0) return false;
      return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    };

    const startHit = hitAtClient(ev.nativeEvent.clientX, ev.nativeEvent.clientY) ?? ev.point.clone();
    let latestRes = applyResizeHandleDrag(geometry, baseline, origEl, handle, 0, 0);
    let lastValidEl: DesignElement | null = latestRes.clearance.valid ? latestRes.element : null;
    let rafId: number | null = null;
    let pendingEvent: PointerEvent | null = null;
    let lastOverTrash = false;

    onDraggingChange(true);
    if (handle === "move") onMoveDragStateChange?.({ elementId: origEl.id, overTrash: false });
    onCursorChange(HANDLE_CURSORS[handle]);
    document.body.style.cursor = HANDLE_CURSORS[handle];

    const processMove = (mev: PointerEvent) => {
      const overTrash = isInsideTrash(mev.clientX, mev.clientY);
      if (handle === "move" && overTrash !== lastOverTrash) {
        lastOverTrash = overTrash;
        onMoveDragStateChange?.({ elementId: origEl.id, overTrash });
      }

      const curHit = hitAtClient(mev.clientX, mev.clientY);
      if (!curHit) return;
      const delta = curHit.clone().sub(startHit);
      const deltaU = delta.dot(uVec);
      const deltaY = delta.y;

      const res = applyResizeHandleDrag(geometry, baseline, origEl, handle, deltaU, deltaY, {
        aspectLock: mev.shiftKey,
        disableGridSnap: mev.altKey,
      });
      latestRes = res;
      if (res.clearance.valid) lastValidEl = res.element;
      setOverlaps(overTrash ? [] : res.overlappingOpenings);
      onGuidesChange(overTrash ? [] : res.guides);

      if (overTrash) {
        onHudChange(null);
      } else {
        const rect = gl.domElement.getBoundingClientRect();
        onHudChange({
          x: mev.clientX - rect.left + 14,
          y: mev.clientY - rect.top - 32,
          text:
            handle === "move"
              ? `X ${res.element.x.toFixed(2)} m · Y ${res.element.y.toFixed(2)} m`
              : `W ${res.element.width.toFixed(2)} m × H ${res.element.height.toFixed(2)} m`,
          invalid: !res.clearance.valid,
          warning: res.clearance.reason,
        });
      }
      onPreviewElement(res.element);
    };

    const onMove = (mev: PointerEvent) => {
      pendingEvent = mev;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (pendingEvent) processMove(pendingEvent);
      });
    };

    const finishDrag = (cancelled: boolean, upEv?: PointerEvent) => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
      const droppedInTrash =
        !cancelled &&
        handle === "move" &&
        ((upEv ? isInsideTrash(upEv.clientX, upEv.clientY) : false) || lastOverTrash);
      if (handle === "move") onMoveDragStateChange?.(null);
      onDraggingChange(false);
      onCursorChange(null);
      document.body.style.cursor = "";
      onHudChange(null);
      onGuidesChange([]);
      setOverlaps([]);

      if (cancelled) {
        onRevertElement(baseline);
        return;
      }
      if (droppedInTrash && onDropToTrash) {
        onDropToTrash(baseline, origEl);
        return;
      }
      if (latestRes.clearance.valid) {
        onCommitElement(baseline, latestRes.element, false);
        return;
      }
      const rescued = clampElementToClearance(geometry, latestRes.element);
      const rescuedRes = applyResizeHandleDrag(geometry, baseline, rescued, "move", 0, 0);
      if (rescuedRes.clearance.valid) {
        onCommitElement(baseline, rescued, true);
      } else {
        onCommitElement(baseline, lastValidEl ?? origEl, false);
      }
    };

    const onUp = (uev: PointerEvent) => finishDrag(false, uev);
    const onCancel = () => finishDrag(true);
    const onKeyDown = (kev: KeyboardEvent) => {
      if (kev.key === "Escape") {
        kev.preventDefault();
        finishDrag(true);
      }
    };
    const cleanup = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      if (handle === "move") onMoveDragStateChange?.(null);
      document.body.style.cursor = "";
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onCancel, { passive: true });
    window.addEventListener("keydown", onKeyDown);
  };

  const corners: ("nw" | "ne" | "sw" | "se")[] = ["nw", "ne", "sw", "se"];
  const horizEdges: ("n" | "s")[] = ["n", "s"];
  const vertEdges: ("w" | "e")[] = ["w", "e"];

  return (
    <group userData={{ helper: true }}>
      <Line points={framePoints} color={overlaps.length ? "#DC2626" : isLocked ? "#64748B" : "#A67C52"} lineWidth={2.2} />

      {!isLocked && (
        <>
          {/* Direct interior move plane */}
          <mesh
            position={moveCenter}
            rotation={[0, yaw, 0]}
            userData={{ helper: true, gizmoHandle: "move" }}
            onPointerOver={(e) => {
              e.stopPropagation();
              onCursorChange("move");
            }}
            onPointerOut={() => onCursorChange(null)}
            onPointerDown={(e) => beginDrag("move", e)}
            onContextMenu={(e) => {
              if (e.delta > 4) return;
              e.nativeEvent.preventDefault();
              e.stopPropagation();
              onElementContextMenu?.(el.id, e.nativeEvent.clientX, e.nativeEvent.clientY);
            }}
          >
            <planeGeometry args={[Math.max(0.15, el.width), Math.max(0.15, el.height)]} />
            <meshBasicMaterial color={overlaps.length ? "#DC2626" : "#A67C52"} transparent opacity={0.08} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>

      {/* Corner circular handles (nw, ne, sw, se) */}
      {corners.map((h) => (
        <group
          key={h}
          ref={(node) => {
            handleGroupRefs.current[h] = node;
          }}
          position={handlePositions[h]}
          rotation={[0, yaw, 0]}
          userData={{ helper: true, gizmoHandle: h }}
        >
          {/* Bronze rim */}
          <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.005]} userData={{ helper: true, gizmoHandle: h }}>
            <cylinderGeometry args={[0.58, 0.58, 0.14, 18]} />
            <meshBasicMaterial color="#A67C52" />
          </mesh>
          {/* White center */}
          <mesh
            rotation={[Math.PI / 2, 0, 0]}
            position={[0, 0, 0.02]}
            userData={{ helper: true, gizmoHandle: h }}
            onPointerOver={(e) => {
              e.stopPropagation();
              onCursorChange(HANDLE_CURSORS[h]);
            }}
            onPointerOut={() => onCursorChange(null)}
            onPointerDown={(e) => beginDrag(h, e)}
          >
            <cylinderGeometry args={[0.42, 0.42, 0.16, 18]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
        </group>
      ))}

      {/* Horizontal edge pill handles (n, s) */}
      {horizEdges.map((h) => (
        <group
          key={h}
          ref={(node) => {
            handleGroupRefs.current[h] = node;
          }}
          position={handlePositions[h]}
          rotation={[0, yaw, 0]}
          userData={{ helper: true, gizmoHandle: h }}
        >
          <mesh position={[0, 0, 0.005]} userData={{ helper: true, gizmoHandle: h }}>
            <boxGeometry args={[1.18, 0.46, 0.14]} />
            <meshBasicMaterial color="#A67C52" />
          </mesh>
          <mesh
            position={[0, 0, 0.02]}
            userData={{ helper: true, gizmoHandle: h }}
            onPointerOver={(e) => {
              e.stopPropagation();
              onCursorChange(HANDLE_CURSORS[h]);
            }}
            onPointerOut={() => onCursorChange(null)}
            onPointerDown={(e) => beginDrag(h, e)}
          >
            <boxGeometry args={[0.96, 0.3, 0.16]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
        </group>
      ))}

      {/* Vertical edge pill handles (w, e) */}
      {vertEdges.map((h) => (
        <group
          key={h}
          ref={(node) => {
            handleGroupRefs.current[h] = node;
          }}
          position={handlePositions[h]}
          rotation={[0, yaw, 0]}
          userData={{ helper: true, gizmoHandle: h }}
        >
          <mesh position={[0, 0, 0.005]} userData={{ helper: true, gizmoHandle: h }}>
            <boxGeometry args={[0.46, 1.18, 0.14]} />
            <meshBasicMaterial color="#A67C52" />
          </mesh>
          <mesh
            position={[0, 0, 0.02]}
            userData={{ helper: true, gizmoHandle: h }}
            onPointerOver={(e) => {
              e.stopPropagation();
              onCursorChange(HANDLE_CURSORS[h]);
            }}
            onPointerOut={() => onCursorChange(null)}
            onPointerDown={(e) => beginDrag(h, e)}
          >
            <boxGeometry args={[0.3, 0.96, 0.16]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
        </group>
      ))}
        </>
      )}

      {/* Highlight conflicting openings in red if resize hits a door/window */}
      {overlaps.map((ov, idx) => (
        <Line
          key={`ov-${idx}`}
          points={[
            facadePointWorld(geometry, el.facade, ov.x, ov.y, 0.05),
            facadePointWorld(geometry, el.facade, ov.x + ov.w, ov.y, 0.05),
            facadePointWorld(geometry, el.facade, ov.x + ov.w, ov.y + ov.h, 0.05),
            facadePointWorld(geometry, el.facade, ov.x, ov.y + ov.h, 0.05),
            facadePointWorld(geometry, el.facade, ov.x, ov.y, 0.05),
          ]}
          color="#DC2626"
          lineWidth={2.5}
        />
      ))}
    </group>
  );
}

function isSoftwareWebGL(gl: THREE.WebGLRenderer): boolean {
  try {
    const ctx = gl.getContext();
    const dbg = ctx.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(
      dbg ? ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER) ?? "",
    );
    return /swiftshader|llvmpipe|softpipe|mesa offscreen|software/i.test(renderer);
  } catch {
    return false;
  }
}

function PmremEnvironment({ enabled, night }: { enabled: boolean; night: boolean }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    if (!enabled) {
      scene.environment = null;
      return;
    }
    let pmrem: THREE.PMREMGenerator | null = null;
    let envScene: RoomEnvironment | null = null;
    let rt: THREE.WebGLRenderTarget | null = null;
    try {
      pmrem = new THREE.PMREMGenerator(gl);
      pmrem.compileEquirectangularShader();
      envScene = new RoomEnvironment();
      rt = pmrem.fromScene(envScene, 0.04);
      scene.environment = rt.texture;
      scene.environmentIntensity = night ? 0.28 : 0.6;
    } catch {
      scene.environment = null;
    }
    return () => {
      if (scene.environment === rt?.texture) {
        scene.environment = null;
      }
      rt?.dispose();
      envScene?.dispose();
      pmrem?.dispose();
    };
  }, [enabled, night, gl, scene]);
  return null;
}

function SsaoPostProcessor({ onUnsupported }: { onUnsupported?: () => void }) {
  const { gl, scene, camera, size } = useThree();
  const composerRef = useRef<EffectComposer | null>(null);
  const ssaoRef = useRef<SSAOPass | null>(null);

  useEffect(() => {
    if (isSoftwareWebGL(gl)) {
      onUnsupported?.();
      return;
    }
    let composer: EffectComposer | null = null;
    let ssaoPass: SSAOPass | null = null;
    let renderPass: RenderPass | null = null;
    let outputPass: OutputPass | null = null;
    try {
      const w = Math.max(1, size.width);
      const h = Math.max(1, size.height);
      composer = new EffectComposer(gl);
      renderPass = new RenderPass(scene, camera);
      ssaoPass = new SSAOPass(scene, camera, w, h);
      ssaoPass.kernelRadius = 0.65;
      ssaoPass.minDistance = 0.002;
      ssaoPass.maxDistance = 0.14;
      ssaoPass.output = SSAOPass.OUTPUT.Default;
      outputPass = new OutputPass();
      composer.addPass(renderPass);
      composer.addPass(ssaoPass);
      composer.addPass(outputPass);
      composerRef.current = composer;
      ssaoRef.current = ssaoPass;
    } catch {
      composer?.dispose();
      composerRef.current = null;
      ssaoRef.current = null;
      onUnsupported?.();
    }
    return () => {
      composerRef.current = null;
      ssaoRef.current = null;
      ssaoPass?.dispose();
      outputPass?.dispose();
      composer?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, scene, camera]);

  useEffect(() => {
    if (!composerRef.current) return;
    const w = Math.max(1, size.width);
    const h = Math.max(1, size.height);
    composerRef.current.setPixelRatio(gl.getPixelRatio());
    composerRef.current.setSize(w, h);
    ssaoRef.current?.setSize(w, h);
  }, [gl, size.width, size.height]);

  useFrame(() => {
    const composer = composerRef.current;
    if (!composer) {
      gl.render(scene, camera);
      return;
    }
    try {
      composer.render();
    } catch {
      gl.render(scene, camera);
    }
  }, 1);

  return null;
}

function SitePlotOverlay({
  site,
  buildingW,
  buildingD,
  night,
}: {
  site: SiteBounds;
  buildingW: number;
  buildingD: number;
  night: boolean;
}) {
  const sw = site.siteWidth / 2;
  const sd = site.siteDepth / 2;
  const bw = buildingW / 2;
  const bd = buildingD / 2;
  const lineColor = night ? "#d9a86c" : "#8B5A2B";
  const setbackColor = night ? "#60a5fa" : "#2563EB";
  const yB = 0.025;
  const yS = 0.03;

  const perimeter = useMemo<[number, number, number][]>(
    () => [
      [-sw, yB, sd],
      [sw, yB, sd],
      [sw, yB, -sd],
      [-sw, yB, -sd],
      [-sw, yB, sd],
    ],
    [sw, sd],
  );

  return (
    <group name="SitePlotOverlay" userData={{ helper: true, category: "site", site }}>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.002, 0]} receiveShadow userData={{ helper: true }}>
        <planeGeometry args={[site.siteWidth, site.siteDepth]} />
        <meshStandardMaterial
          color={night ? "#202a38" : "#dfd9cc"}
          roughness={0.95}
          transparent
          opacity={0.35}
          depthWrite={false}
        />
      </mesh>
      <Line points={perimeter} color={lineColor} lineWidth={1.8} dashed dashSize={0.35} gapSize={0.18} />
      <TextLabel position={[-sw + 1.5, 0.25, sd + 0.35]} text={`Plot ${site.siteWidth.toFixed(1)} × ${site.siteDepth.toFixed(1)} m`} height={0.36} />
      {site.frontSetback > 0.05 && (
        <>
          <Line points={[[0, yS, bd], [0, yS, sd]]} color={setbackColor} lineWidth={1.4} dashed dashSize={0.2} gapSize={0.12} />
          <TextLabel position={[0, 0.22, (bd + sd) / 2]} text={`Front ${site.frontSetback.toFixed(2)} m`} height={0.32} />
        </>
      )}
      {site.rearSetback > 0.05 && (
        <>
          <Line points={[[0, yS, -bd], [0, yS, -sd]]} color={setbackColor} lineWidth={1.4} dashed dashSize={0.2} gapSize={0.12} />
          <TextLabel position={[0, 0.22, -(bd + sd) / 2]} text={`Rear ${site.rearSetback.toFixed(2)} m`} height={0.32} />
        </>
      )}
      {site.leftSetback > 0.05 && (
        <>
          <Line points={[[-bw, yS, 0], [-sw, yS, 0]]} color={setbackColor} lineWidth={1.4} dashed dashSize={0.2} gapSize={0.12} />
          <TextLabel position={[-(bw + sw) / 2, 0.22, 0]} text={`Left ${site.leftSetback.toFixed(2)} m`} height={0.32} />
        </>
      )}
      {site.rightSetback > 0.05 && (
        <>
          <Line points={[[bw, yS, 0], [sw, yS, 0]]} color={setbackColor} lineWidth={1.4} dashed dashSize={0.2} gapSize={0.12} />
          <TextLabel position={[(bw + sw) / 2, 0.22, 0]} text={`Right ${site.rightSetback.toFixed(2)} m`} height={0.32} />
        </>
      )}
    </group>
  );
}

function Scene({
  props,
  handleRef,
  handleDomRefs,
  toolbarHostRef,
  onHoverChange,
  onCursorChange,
  onHudChange,
}: {
  props: ViewerProps;
  handleRef: Ref<ViewerHandle>;
  handleDomRefs: React.MutableRefObject<Partial<Record<ResizeHandle, HTMLSpanElement | null>>>;
  toolbarHostRef: React.RefObject<HTMLDivElement | null>;
  onHoverChange: (tip: HoverTip | null) => void;
  onCursorChange: (c: string | null) => void;
  onHudChange: (hud: GizmoHudState | null) => void;
}) {
  const {
    geometry,
    design,
    materials,
    view = "perspective",
    ortho = false,
    lighting = DEFAULT_LIGHTING,
    showDimensions,
    wireframe = false,
    explodeFloors = 0,
    showStructural = true,
    hiddenFloors,
    selectedElementId,
    onSelectElement,
    enableZonePicking = false,
    violationElementIds = [],
    dragPreview,
    settlingElementId,
    onPreviewDesignElement,
    onCommitDesignElement,
    onRevertDesignElement,
    onElementContextMenu,
    onCameraInteractStart,
    trashDropZoneRef,
    onMoveDragStateChange,
    onDropToTrash,
    viewMode = "outside",
    interiorDesign = null,
    interiorFloorFilter = "all",
    selectedInteriorElementId = null,
    onSelectInteriorElement,
    onSelectInteriorRoom,
    interiorDragPreview = null,
  } = props;
  const { gl, scene, camera, size: viewport } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);
  const mats = useMemo(() => lookup([...INTERIOR_FALLBACK_MATERIALS, ...materials]), [materials]);
  const readyRef = useLatest(props.onReadyChange);
  const [hoveredTip, setHoveredTip] = useState<HoverTip | null>(null);
  const [gizmoDragging, setGizmoDragging] = useState(false);
  const [moveDragState, setMoveDragState] = useState<{ elementId: string; overTrash: boolean } | null>(null);
  const [gizmoGuides, setGizmoGuides] = useState<SnapGuideLine[]>([]);

  useEffect(() => {
    const notify = readyRef.current;
    const raf = requestAnimationFrame(() => notify?.(true));
    return () => {
      cancelAnimationFrame(raf);
      notify?.(false);
    };
  }, [readyRef]);

  const hasRoofOverride = Boolean(design.roof_override);
  const roofOverrideProfile = design.roof_override?.profile;
  const hasParapetConfig = Boolean(design.parapet_config);
  const terraceStyle = design.parapet_config?.terrace_railing_style;
  const terraceMat = design.parapet_config?.terrace_railing_material;

  const effectiveHiddenFloors = useMemo(() => {
    if (viewMode === "inside" && typeof interiorFloorFilter === "number") {
      const hidden = new Set(hiddenFloors ?? []);
      for (const fl of geometry.floors) {
        if (fl.index > interiorFloorFilter) hidden.add(fl.index);
      }
      return Array.from(hidden);
    }
    return hiddenFloors;
  }, [viewMode, interiorFloorFilter, hiddenFloors, geometry.floors]);

  // Sealed Structure subgroup — does NOT rebuild when modular elements, pitch, overhang, or parapet style scrub!
  const isNightOrDusk = Boolean(lighting.night || lighting.mood === "dusk");
  const structureBuilt = useMemo(() => {
    const shellDesign: ElevationDesign = {
      ...design,
      elements: [],
      lighting: { ...design.lighting, facade_uplights: false, cove_lighting: false },
    };
    return buildStructureSubgroup(geometry, shellDesign, mats, { wireframe, explodeFloors, showStructural, hiddenFloors: effectiveHiddenFloors, night: isNightOrDusk });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    geometry,
    design.zones,
    design.facade_zones,
    design.palette,
    design.balcony_style,
    terraceStyle,
    terraceMat,
    hasRoofOverride,
    roofOverrideProfile,
    hasParapetConfig,
    mats,
    wireframe,
    explodeFloors,
    showStructural,
    effectiveHiddenFloors,
    isNightOrDusk,
  ]);
  useEffect(() => () => structureBuilt.dispose(), [structureBuilt]);

  // Independent ElevationDesign subgroup — updates live at rAF speed without touching Structure meshes!
  const decoBuilt = useMemo(
    () => buildDecorationSubgroup(geometry, design, mats, { wireframe, explodeFloors, showStructural, hiddenFloors: effectiveHiddenFloors, night: isNightOrDusk }),
    [geometry, design, mats, wireframe, explodeFloors, showStructural, effectiveHiddenFloors, isNightOrDusk],
  );
  useEffect(() => () => decoBuilt.dispose(), [decoBuilt]);

  // Isolated InteriorDesign subgroup (room finishes & 20 modular interior symbols)
  const interiorBuilt = useMemo(
    () =>
      buildInteriorSubgroup(geometry, interiorDesign, mats, {
        wireframe,
        night: isNightOrDusk,
        visibleFloorMax: viewMode === "inside" && typeof interiorFloorFilter === "number" ? interiorFloorFilter : null,
      }),
    [geometry, interiorDesign, mats, wireframe, isNightOrDusk, viewMode, interiorFloorFilter],
  );
  useEffect(() => () => interiorBuilt.dispose(), [interiorBuilt]);

  // 180 ms settle scale micro-animation on freshly dropped element meshes
  const settleTimerRef = useRef<{ id: string; elapsed: number } | null>(null);
  useEffect(() => {
    if (settlingElementId) {
      settleTimerRef.current = { id: settlingElementId, elapsed: 0 };
    } else {
      settleTimerRef.current = null;
    }
  }, [settlingElementId]);

  const rootGroup = useMemo(() => {
    const g = new THREE.Group();
    g.name = "HomeScene";
    return g;
  }, []);

  useLayoutEffect(() => {
    rootGroup.clear();
    rootGroup.userData = { schemaVersion: "1.0", units: "m", width: geometry.width, depth: geometry.depth };
    rootGroup.add(structureBuilt.group);
    rootGroup.add(decoBuilt.group);
    interiorBuilt.group.visible = viewMode === "inside";
    rootGroup.add(interiorBuilt.group);
  }, [rootGroup, structureBuilt, decoBuilt, interiorBuilt, viewMode, geometry.width, geometry.depth]);

  // Non-destructive Dollhouse Cutaway when Inside mode is active: hides roof & upper exterior caps, makes front wall translucent
  useEffect(() => {
    if (viewMode !== "inside") return;
    const savedVis: [THREE.Object3D, boolean][] = [];
    const savedMats: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    const roofRoles = new Set(["roof", "roof_slab", "roof_fascia", "parapet", "gable_wall", "shed_wall"]);

    const hideObj = (o: THREE.Object3D) => {
      savedVis.push([o, o.visible]);
      o.visible = false;
    };

    const roofGroup = structureBuilt.group.getObjectByName("Roof");
    if (roofGroup) hideObj(roofGroup);

    const processGroup = (grp: THREE.Group) => {
      grp.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const role = String(m.userData.role ?? "");
        const eid = String(m.userData.elementId ?? "");
        const flIdx = typeof m.userData.floorIndex === "number" ? m.userData.floorIndex : null;
        if (
          roofRoles.has(role) ||
          eid === "zone:roof" ||
          eid === "zone:parapet" ||
          role === "element:rooftop_solar_array" ||
          role === "element:water_tank_louver" ||
          (typeof interiorFloorFilter === "number" && flIdx !== null && flIdx > interiorFloorFilter)
        ) {
          hideObj(m);
          return;
        }
        if (m.userData.facade === "front") {
          const base = m.material as THREE.MeshStandardMaterial;
          if (base && typeof base.clone === "function") {
            const ghost = base.clone();
            ghost.transparent = true;
            ghost.opacity = 0.14;
            ghost.depthWrite = false;
            savedMats.push([m, m.material]);
            m.material = ghost;
          }
        }
      });
    };
    processGroup(structureBuilt.group);
    processGroup(decoBuilt.group);

    return () => {
      savedVis.forEach(([o, prevVis]) => {
        o.visible = prevVis;
      });
      savedMats.forEach(([m, origMat]) => {
        const cloned = m.material as THREE.Material;
        cloned.dispose();
        m.material = origMat;
      });
    };
  }, [viewMode, interiorFloorFilter, structureBuilt, decoBuilt]);

  // Highlight selected, violating (free_strips overlap), dimmed (drag-to-trash), and hovered meshes cleanly.
  const violationKey = violationElementIds.join("|");
  const dimmedId = moveDragState?.overTrash ? moveDragState.elementId : null;
  useEffect(() => {
    const violationSet = new Set(violationKey ? violationKey.split("|") : []);
    const [surfPrefix, surfFac, surfZone] = selectedElementId?.startsWith("surface:") ? selectedElementId.split(":") : [];
    const originals: [THREE.Mesh, THREE.Material][] = [];
    rootGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const eid = m.userData.elementId as string | undefined;
      const isDimmed = Boolean(eid && eid === dimmedId);
      const isViolating = Boolean(eid && violationSet.has(eid));
      const isSelected = Boolean(
        (eid && eid === selectedElementId) ||
          (eid && eid === selectedInteriorElementId) ||
          (surfPrefix === "surface" && m.userData.facade === surfFac && m.userData.zone === surfZone),
      );
      const isHovered = Boolean(hoveredTip && (m.uuid === hoveredTip.meshUuid || (eid && eid === hoveredTip.id)));
      if (!isDimmed && !isViolating && !isSelected && !isHovered) return;
      const baseMat = m.material as THREE.MeshStandardMaterial;
      if (!baseMat || typeof baseMat.clone !== "function") return;
      const mat = baseMat.clone();
      if (isDimmed) {
        mat.transparent = true;
        mat.opacity = Math.min(mat.opacity, 0.35);
        mat.depthWrite = false;
        mat.emissive = new THREE.Color("#DC2626");
        mat.emissiveIntensity = 0.25;
      } else if (isViolating) {
        mat.emissive = new THREE.Color("#DC2626");
        mat.emissiveIntensity = 0.55;
      } else if (isSelected) {
        mat.emissive = new THREE.Color("#A67C52");
        mat.emissiveIntensity = 0.45;
      } else {
        mat.emissive = new THREE.Color("#D97706");
        mat.emissiveIntensity = 0.25;
      }
      originals.push([m, baseMat]);
      m.material = mat;
    });
    return () =>
      originals.forEach(([m, orig]) => {
        (m.material as THREE.Material).dispose();
        m.material = orig;
      });
  }, [rootGroup, structureBuilt, decoBuilt, interiorBuilt, selectedElementId, selectedInteriorElementId, hoveredTip, violationKey, dimmedId]);

  const box = useMemo(() => {
    const b = decoBuilt.model.bounds;
    return new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max));
  }, [decoBuilt]);
  const bsize = useMemo(() => box.getSize(new THREE.Vector3()), [box]);
  const center = useMemo(() => box.getCenter(new THREE.Vector3()), [box]);
  const bsizeRef = useLatest(bsize);
  const centerRef = useLatest(center);
  const interactiveRef = useLatest(props.interactive);

  const camAnimRef = useRef<{
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTgt: THREE.Vector3;
    toTgt: THREE.Vector3;
    elapsed: number;
    duration: number;
  } | null>(null);
  const firstCameraSync = useRef(true);

  const applyViewImmediate = useCallback(
    (v: ViewPreset) => {
      const curSize = bsizeRef.current;
      const curCenter = centerRef.current;
      const pose = cameraPose(v, curSize, curCenter);
      camAnimRef.current = null;
      camera.position.copy(pose.position);
      camera.up.set(0, 1, 0);
      if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
        const oc = camera as THREE.OrthographicCamera;
        const span = Math.max(curSize.x, curSize.y, curSize.z) * 1.35 + 2;
        oc.zoom = Math.min(viewport.width, viewport.height) / span;
        oc.updateProjectionMatrix();
      }
      controls.current?.target.copy(pose.target);
      camera.lookAt(pose.target);
      controls.current?.update();
    },
    [bsizeRef, centerRef, camera, viewport.width, viewport.height],
  );

  const applyView = useCallback(
    (v: ViewPreset) => {
      if (firstCameraSync.current || interactiveRef.current === false) {
        applyViewImmediate(v);
        return;
      }
      const curSize = bsizeRef.current;
      const curCenter = centerRef.current;
      const pose = cameraPose(v, curSize, curCenter);
      camera.up.set(0, 1, 0);
      if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
        const oc = camera as THREE.OrthographicCamera;
        const span = Math.max(curSize.x, curSize.y, curSize.z) * 1.35 + 2;
        oc.zoom = Math.min(viewport.width, viewport.height) / span;
        oc.updateProjectionMatrix();
      }
      const curTarget = controls.current?.target.clone() ?? curCenter.clone();
      camAnimRef.current = {
        fromPos: camera.position.clone(),
        toPos: pose.position.clone(),
        fromTgt: curTarget,
        toTgt: pose.target.clone(),
        elapsed: 0,
        duration: 0.35,
      };
    },
    [applyViewImmediate, bsizeRef, centerRef, interactiveRef, camera, viewport.width, viewport.height],
  );

  const selectedDesignElAny = useMemo(
    () => (selectedElementId ? design.elements.find((el) => el.id === selectedElementId) ?? null : null),
    [selectedElementId, design.elements],
  );
  const selectedDesignEl = selectedDesignElAny && selectedDesignElAny.visible !== false ? selectedDesignElAny : null;

  const toolbarVec = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => {
    const host = toolbarHostRef.current;
    if (!host) return;
    if (!selectedDesignElAny || gizmoDragging || dragPreview || moveDragState || props.interactive === false) {
      host.style.opacity = "0";
      host.style.pointerEvents = "none";
    }
  }, [toolbarHostRef, selectedDesignElAny, gizmoDragging, dragPreview, moveDragState, props.interactive]);

  useFrame((_, delta) => {
    const anim = camAnimRef.current;
    if (anim) {
      anim.elapsed = Math.min(anim.duration, anim.elapsed + Math.min(delta, 0.05));
      const p = anim.elapsed / anim.duration;
      const ease = 1 - Math.pow(1 - p, 3);
      camera.position.lerpVectors(anim.fromPos, anim.toPos, ease);
      if (controls.current) {
        controls.current.target.lerpVectors(anim.fromTgt, anim.toTgt, ease);
        controls.current.update();
      } else {
        const look = new THREE.Vector3().lerpVectors(anim.fromTgt, anim.toTgt, ease);
        camera.lookAt(look);
      }
      if (p >= 1) camAnimRef.current = null;
    }

    const settle = settleTimerRef.current;
    if (settle) {
      settle.elapsed = Math.min(0.18, settle.elapsed + Math.min(delta, 0.05));
      const p = settle.elapsed / 0.18;
      const ease = 1 - Math.pow(1 - p, 3);
      const s = 0.92 + 0.08 * ease;
      decoBuilt.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.userData?.elementId === settle.id && m.position.lengthSq() > 1e-4) {
          m.scale.set(s, s, s);
        }
      });
      if (p >= 1) {
        decoBuilt.group.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh && m.userData?.elementId === settle.id) m.scale.set(1, 1, 1);
        });
        settleTimerRef.current = null;
      }
    }

    const host = toolbarHostRef.current;
    if (host && selectedDesignElAny && !gizmoDragging && !dragPreview && !moveDragState && props.interactive !== false) {
      const topWorld = facadePointWorld(
        geometry,
        selectedDesignElAny.facade,
        selectedDesignElAny.x + selectedDesignElAny.width / 2,
        selectedDesignElAny.y + selectedDesignElAny.height,
        Math.max(0.06, selectedDesignElAny.depth / 2 + 0.04),
      );
      toolbarVec.set(topWorld[0], topWorld[1], topWorld[2]).project(camera);
      if (toolbarVec.z >= -1 && toolbarVec.z <= 1 && viewport.width > 0 && viewport.height > 0) {
        const rawX = ((toolbarVec.x + 1) / 2) * viewport.width;
        const rawY = ((1 - toolbarVec.y) / 2) * viewport.height;
        const tw = host.offsetWidth || 168;
        const th = host.offsetHeight || 40;
        const pad = 12;
        const left = Math.max(pad, Math.min(Math.max(pad, viewport.width - tw - pad), rawX - tw / 2));
        const top = Math.max(pad, Math.min(Math.max(pad, viewport.height - th - pad), rawY - th - 14));
        host.style.left = `${Math.round(left)}px`;
        host.style.top = `${Math.round(top)}px`;
        host.style.opacity = "1";
        host.style.pointerEvents = "auto";
      } else {
        host.style.opacity = "0";
        host.style.pointerEvents = "none";
      }
    }
  });

  const prevViewModeRef = useRef<StudioViewMode>(viewMode);
  useEffect(() => {
    if (viewMode === "inside") {
      if (interactiveRef.current === false) return;
      const curSize = bsizeRef.current;
      const curCenter = centerRef.current;
      const span = Math.max(curSize.x, curSize.z, 6);
      const targetFloor = typeof interiorFloorFilter === "number" ? interiorFloorFilter : Math.max(0, geometry.floors.length - 1);
      let fy = geometry.plinth_height ?? 0.45;
      for (const fl of geometry.floors) {
        if (fl.index === targetFloor) break;
        fy += fl.height || 3.1;
      }
      const targetPos = new THREE.Vector3(
        curCenter.x + span * 0.36,
        fy + span * 0.85,
        curCenter.z + span * 0.72,
      );
      const lookTgt = new THREE.Vector3(curCenter.x, fy + 1.1, curCenter.z);
      camAnimRef.current = {
        fromPos: camera.position.clone(),
        toPos: targetPos,
        fromTgt: controls.current?.target.clone() ?? curCenter.clone(),
        toTgt: lookTgt,
        elapsed: 0,
        duration: 0.4,
      };
      prevViewModeRef.current = "inside";
    } else if (prevViewModeRef.current === "inside") {
      prevViewModeRef.current = "outside";
      applyView(view);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, interiorFloorFilter]);

  useEffect(() => {
    if (firstCameraSync.current) {
      firstCameraSync.current = false;
      applyViewImmediate(view);
      return;
    }
    if (viewMode === "outside") {
      applyView(view);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, ortho]);

  const geometryRef = useLatest(geometry);
  const designRef = useLatest(design);

  const captureQueue = useRef<Promise<unknown>>(Promise.resolve());
  useImperativeHandle(handleRef, () => ({
    setView: applyView,
    reset: () => applyView("perspective"),
    capture: (scale = 1) => {
      const run = async (): Promise<Blob> => {
        if (camAnimRef.current) {
          camera.position.copy(camAnimRef.current.toPos);
          controls.current?.target.copy(camAnimRef.current.toTgt);
          controls.current?.update();
          camAnimRef.current = null;
        }
        const prev = gl.getPixelRatio();
        const helpers: THREE.Object3D[] = [];
        scene.traverse((o) => o.userData.helper && o.visible && helpers.push(o));
        let url: string;
        try {
          helpers.forEach((h) => (h.visible = false));
          gl.setPixelRatio(Math.min(4, window.devicePixelRatio * scale));
          gl.render(scene, camera);
          url = gl.domElement.toDataURL("image/png");
        } finally {
          gl.setPixelRatio(prev);
          helpers.forEach((h) => (h.visible = true));
          gl.render(scene, camera);
        }
        if (!url.startsWith("data:image/png")) throw new Error("Could not capture the 3D view");
        return (await fetch(url)).blob();
      };
      const next = captureQueue.current.then(run, run);
      captureQueue.current = next.catch(() => undefined);
      return next;
    },
    captureConditioningMaps: () => {
      const run = async (): Promise<ConditioningMapsCapture> => {
        if (camAnimRef.current) {
          camera.position.copy(camAnimRef.current.toPos);
          controls.current?.target.copy(camAnimRef.current.toTgt);
          controls.current?.update();
          camAnimRef.current = null;
        }
        const prev = gl.getPixelRatio();
        const prevBg = scene.background;
        const prevOverride = scene.overrideMaterial;
        const helpers: THREE.Object3D[] = [];
        scene.traverse((o) => o.userData.helper && o.visible && helpers.push(o));
        let snapshotDataUrl = "";
        let normalImageBase64: string | null = null;
        let depthImageBase64: string | null = null;
        const normalMat = new THREE.MeshNormalMaterial();
        const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking });
        try {
          helpers.forEach((h) => (h.visible = false));
          gl.setPixelRatio(Math.min(2, window.devicePixelRatio));
          gl.render(scene, camera);
          snapshotDataUrl = gl.domElement.toDataURL("image/png");
          if (!snapshotDataUrl.startsWith("data:image/png")) {
            throw new Error("Could not capture the 3D view");
          }
          try {
            scene.overrideMaterial = normalMat;
            gl.render(scene, camera);
            const nUrl = gl.domElement.toDataURL("image/png");
            if (nUrl.startsWith("data:image/png")) normalImageBase64 = nUrl;
          } catch {
            normalImageBase64 = null;
          }
          try {
            scene.overrideMaterial = depthMat;
            scene.background = new THREE.Color("#ffffff");
            gl.render(scene, camera);
            const dUrl = gl.domElement.toDataURL("image/png");
            if (dUrl.startsWith("data:image/png")) depthImageBase64 = dUrl;
          } catch {
            depthImageBase64 = null;
          }
        } finally {
          scene.overrideMaterial = prevOverride;
          scene.background = prevBg;
          normalMat.dispose();
          depthMat.dispose();
          gl.setPixelRatio(prev);
          helpers.forEach((h) => (h.visible = true));
          gl.render(scene, camera);
        }
        return { snapshotDataUrl, depthImageBase64, normalImageBase64 };
      };
      const next = captureQueue.current.then(run, run);
      captureQueue.current = next.catch(() => undefined);
      return next;
    },
    exportGlb: (homeScene?: HomeScene, filename?: string) =>
      exportThreeSceneToGlb(rootGroup, { homeScene, filename, includeDecoration: true }),
    raycastFacade: (clientX: number, clientY: number): FacadeHitCoords | null => {
      const rect = gl.domElement.getBoundingClientRect();
      if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
        return null;
      }
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, camera);
      const gCur = geometryRef.current;
      const dCur = designRef.current;
      const maxH = wallHeight(gCur) + (dCur.parapet_config?.height_m ?? gCur.roof.parapet_height) + 2.5;

      let bestDist = Infinity;
      let bestHit: FacadeHitCoords | null = null;
      const plane = new THREE.Plane();
      const pt = new THREE.Vector3();
      const nVec = new THREE.Vector3();
      const uVec = new THREE.Vector3();
      const org = new THREE.Vector3();

      for (const fac of ["front", "rear", "left", "right"] as Facade[]) {
        const fr = facadeFrame(gCur, fac);
        const L = facadeLength(gCur, fac);
        nVec.set(...fr.n);
        uVec.set(...fr.u);
        org.set(...fr.origin);
        plane.setFromNormalAndCoplanarPoint(nVec, org);
        if (!raycaster.ray.intersectPlane(plane, pt)) continue;

        // Ignore back-facing facade planes relative to camera position/ray
        const toCam = camera.position.clone().sub(pt);
        if (toCam.dot(nVec) <= 0) continue;

        const uCoord = pt.clone().sub(org).dot(uVec);
        if (uCoord < -0.25 || uCoord > L + 0.25) continue;
        if (pt.y < -0.1 || pt.y > maxH) continue;

        const dist = pt.distanceTo(camera.position);
        if (dist < bestDist) {
          bestDist = dist;
          bestHit = worldPointToFacadeCoords(gCur, fac, [pt.x, pt.y, pt.z]);
        }
      }
      return bestHit;
    },
    raycastInteriorFloor: (clientX: number, clientY: number, floorY: number): { x_m: number; z_m: number } | null => {
      const rect = gl.domElement.getBoundingClientRect();
      if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
        return null;
      }
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, camera);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -floorY);
      const hit = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(plane, hit)) return null;
      return { x_m: Number(hit.x.toFixed(3)), z_m: Number(hit.z.toFixed(3)) };
    },
  }));

  const sun = useMemo(() => {
    const az = (lighting.azimuth * Math.PI) / 180;
    const el = (lighting.elevation * Math.PI) / 180;
    const r = Math.max(bsize.x, bsize.z) * 2 + 10;
    return new THREE.Vector3(Math.sin(az) * Math.cos(el) * r, Math.sin(el) * r, Math.cos(az) * Math.cos(el) * r);
  }, [lighting.azimuth, lighting.elevation, bsize.x, bsize.z]);

  const activeMood: LightingMood = lighting.mood ?? (lighting.night ? "dusk" : "daylight");
  const moodSpec = LIGHTING_MOODS[activeMood];
  const night = Boolean(lighting.night || activeMood === "dusk");
  const W = geometry.width / 2;
  const D = geometry.depth / 2;
  const H = decoBuilt.model.dimensions.wallHeight;
  const topHeight = wallHeight(geometry) + (design.parapet_config?.height_m ?? geometry.roof.parapet_height) + 1.5;
  const shadowSpan = Math.max(bsize.x, bsize.z) * 1.2 + 6;
  const canPick = Boolean(onSelectElement || enableZonePicking);
  const rimPos: [number, number, number] = [-sun.x * 0.72, Math.max(7, sun.y * 0.65), -sun.z * 0.72];

  const canGizmo = Boolean(
    selectedDesignEl &&
      !dragPreview &&
      props.interactive !== false &&
      onPreviewDesignElement &&
      onCommitDesignElement &&
      onRevertDesignElement,
  );
  const controlsPaused = Boolean(dragPreview || gizmoDragging || props.interactive === false);

  const siteBounds = useMemo(() => resolveSiteBounds(geometry), [geometry]);
  const [ssaoUnsupported, setSsaoUnsupported] = useState(false);
  const ssaoActive = Boolean(props.enableSsao && !ssaoUnsupported && props.interactive !== false);
  const pmremActive = props.enablePmrem !== false;

  return (
    <>
      <color attach="background" args={[moodSpec.sky]} />
      <fog attach="fog" args={[moodSpec.sky, 55, 210]} />
      <PmremEnvironment enabled={pmremActive} night={night} />
      {ssaoActive && <SsaoPostProcessor onUnsupported={() => setSsaoUnsupported(true)} />}
      <hemisphereLight args={[moodSpec.hemiSky, moodSpec.hemiGround, night ? 0.34 : lighting.ambient]} />
      <directionalLight
        position={sun.toArray()}
        intensity={night ? 0.45 : lighting.intensity}
        color={moodSpec.keyColor}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.025}
        shadow-camera-left={-shadowSpan}
        shadow-camera-right={shadowSpan}
        shadow-camera-top={shadowSpan}
        shadow-camera-bottom={-shadowSpan}
        shadow-camera-near={0.5}
        shadow-camera-far={shadowSpan * 4}
      />
      <directionalLight position={rimPos} intensity={moodSpec.rimIntensity} color={moodSpec.rimColor} />
      {decoBuilt.model.lights.slice(0, 10).map((l, i) => (
        <spotLight
          key={i}
          position={l.position}
          color={kelvinToHex(l.colorK)}
          intensity={(night ? 28 : 2.5) * l.intensity}
          angle={0.58}
          penumbra={0.78}
          distance={H * 2 + 5}
          onUpdate={(s) => {
            s.target.position.set(...l.target);
            s.target.updateMatrixWorld();
          }}
        />
      ))}
      <primitive
        object={rootGroup}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => {
          if (!canPick || props.interactive === false || gizmoDragging) return;
          e.stopPropagation();
          const picked = resolvePickable((e.object.userData ?? {}) as Record<string, unknown>, enableZonePicking);
          if (!picked) {
            if (hoveredTip) {
              setHoveredTip(null);
              onHoverChange(null);
            }
            return;
          }
          const rect = gl.domElement.getBoundingClientRect();
          const tip: HoverTip = {
            id: picked.id,
            label: picked.label,
            x: e.nativeEvent.clientX - rect.left,
            y: e.nativeEvent.clientY - rect.top,
            meshUuid: e.object.uuid,
          };
          setHoveredTip(tip);
          onHoverChange(tip);
        }}
        onPointerOut={() => {
          if (hoveredTip) {
            setHoveredTip(null);
            onHoverChange(null);
          }
        }}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          if (e.delta > 4 || gizmoDragging) return;
          e.stopPropagation();
          const ud = (e.object.userData ?? {}) as Record<string, unknown>;
          const role = typeof ud.role === "string" ? ud.role : "";
          const eid = typeof ud.elementId === "string" ? ud.elementId : null;
          if (viewMode === "inside" && eid) {
            if (role.startsWith("interior:")) {
              onSelectInteriorElement?.(eid);
              return;
            }
            if (eid.startsWith("room:")) {
              onSelectInteriorElement?.(null);
              onSelectInteriorRoom?.(eid.slice("room:".length));
              return;
            }
          }
          if (!onSelectElement) return;
          const picked = resolvePickable(ud, enableZonePicking);
          onSelectElement(picked?.id ?? null);
        }}
        onContextMenu={(e: ThreeEvent<MouseEvent>) => {
          if (props.interactive === false || gizmoDragging || e.delta > 4) return;
          const eid = typeof e.object.userData?.elementId === "string" ? e.object.userData.elementId : null;
          if (!eid || !design.elements.some((el) => el.id === eid)) return;
          e.nativeEvent.preventDefault();
          e.stopPropagation();
          onSelectElement?.(eid);
          onElementContextMenu?.(eid, e.nativeEvent.clientX, e.nativeEvent.clientY);
        }}
        onPointerMissed={() => {
          if (!gizmoDragging) onSelectElement?.(null);
        }}
      />

      {dragPreview && <DragPreviewOverlay geometry={geometry} preview={dragPreview} materials={mats} topHeight={topHeight} />}
      {interiorDragPreview && <InteriorDragPreviewOverlay geometry={geometry} preview={interiorDragPreview} />}

      {canGizmo && selectedDesignEl && (
        <SelectionGizmo3D
          geometry={geometry}
          design={design}
          el={selectedDesignEl}
          handleDomRefs={handleDomRefs}
          trashDropZoneRef={trashDropZoneRef}
          onCursorChange={onCursorChange}
          onDraggingChange={setGizmoDragging}
          onMoveDragStateChange={(st) => {
            setMoveDragState(st);
            onMoveDragStateChange?.(st);
          }}
          onDropToTrash={onDropToTrash}
          onHudChange={onHudChange}
          onGuidesChange={setGizmoGuides}
          onPreviewElement={onPreviewDesignElement!}
          onCommitElement={onCommitDesignElement!}
          onRevertElement={onRevertDesignElement!}
          onElementContextMenu={onElementContextMenu}
        />
      )}

      {selectedDesignEl && gizmoGuides.length > 0 && (
        <SmartGuideLines geometry={geometry} facade={selectedDesignEl.facade} guides={gizmoGuides} topHeight={topHeight} />
      )}

      {/* Context ground apron + subtle walkway + optional architectural grid (outside HomeScene GLB hierarchy) */}
      <group userData={{ helper: false }}>
        <mesh rotation-x={-Math.PI / 2} position={[0, -0.003, 0]} receiveShadow>
          <circleGeometry args={[Math.max(60, shadowSpan * 3), 64]} />
          <meshStandardMaterial color={night ? "#1c222e" : "#e6e3db"} roughness={0.96} />
        </mesh>
        <mesh rotation-x={-Math.PI / 2} position={[0, -0.001, 0]} receiveShadow>
          <planeGeometry args={[geometry.width + 2.8, geometry.depth + 2.8]} />
          <meshStandardMaterial color={night ? "#2a3241" : "#d4d0c6"} roughness={0.88} />
        </mesh>
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.0005, D + 1.85]} receiveShadow>
          <planeGeometry args={[Math.min(2.6, geometry.width * 0.4), 1.3]} />
          <meshStandardMaterial color={night ? "#364053" : "#c7c2b6"} roughness={0.86} />
        </mesh>
      </group>
      {props.showGroundGrid !== false && props.interactive !== false && (
        <gridHelper
          args={[Math.ceil(Math.max(geometry.width, geometry.depth) + 18), Math.ceil(Math.max(geometry.width, geometry.depth) + 18), night ? "#334155" : "#c8c4bb", night ? "#232c3d" : "#dad6ce"]}
          position={[0, 0.001, 0]}
          userData={{ helper: true }}
        />
      )}
      {siteBounds && (
        <SitePlotOverlay site={siteBounds} buildingW={geometry.width} buildingD={geometry.depth} night={night} />
      )}
      {showDimensions && (
        <group userData={{ helper: true }}>
          <Dimension from={[-W, 0.02, D]} to={[W, 0.02, D]} label={`${geometry.width.toFixed(2)} m`} offset={[0, 0, 1.4]} />
          <Dimension from={[W, 0.02, D]} to={[W, 0.02, -D]} label={`${geometry.depth.toFixed(2)} m`} offset={[1.4, 0, 0]} />
          <Dimension from={[-W, 0, D]} to={[-W, H, D]} label={`${H.toFixed(2)} m`} offset={[-1.4, 0, 0]} />
        </group>
      )}
      <OrbitControls
        ref={controls}
        makeDefault
        enableDamping
        dampingFactor={0.12}
        maxPolarAngle={Math.PI / 2 - 0.02}
        minDistance={3}
        maxDistance={250}
        enabled={!controlsPaused}
        onStart={() => onCameraInteractStart?.()}
      />
    </>
  );
}

function FallbackBridge({
  onFallbackChange,
  onReadyChange,
  children,
}: {
  onFallbackChange?: (fallback: boolean) => void;
  onReadyChange?: (ready: boolean) => void;
  children: ReactNode;
}) {
  useEffect(() => {
    onFallbackChange?.(true);
    onReadyChange?.(false);
    return () => onFallbackChange?.(false);
  }, [onFallbackChange, onReadyChange]);
  return <>{children}</>;
}

export const BuildingViewer = forwardRef<ViewerHandle, ViewerProps>(function BuildingViewer(props, ref) {
  const ortho = props.ortho ?? false;
  const [hoverTip, setHoverTip] = useState<HoverTip | null>(null);
  const [gizmoCursor, setGizmoCursor] = useState<string | null>(null);
  const [gizmoHud, setGizmoHud] = useState<GizmoHudState | null>(null);
  const [localMood, setLocalMood] = useState<LightingMood | null>(null);
  const [localSsao, setLocalSsao] = useState<boolean>(() => Boolean(props.enableSsao));
  const [webglUnavailable, setWebglUnavailable] = useState(
    () => typeof window !== "undefined" && typeof WebGLRenderingContext === "undefined",
  );
  const [retryKey, setRetryKey] = useState(0);
  const handleDomRefs = useRef<Partial<Record<ResizeHandle, HTMLSpanElement | null>>>({});
  const toolbarHostRef = useRef<HTMLDivElement>(null);

  const selectedElLocked = Boolean(
    props.selectedElementId && props.design.elements.find((el) => el.id === props.selectedElementId)?.locked,
  );

  const effectiveLighting = useMemo<LightingState>(() => {
    if (props.lighting) return props.lighting;
    if (localMood) return LIGHTING_MOODS[localMood].state;
    return DEFAULT_LIGHTING;
  }, [props.lighting, localMood]);

  const activeMood: LightingMood = effectiveLighting.mood ?? (effectiveLighting.night ? "dusk" : "daylight");
  const showMoodBar = props.interactive !== false && props.showMoodBar !== false && !webglUnavailable;

  const chooseMood = (mood: LightingMood) => {
    const next = LIGHTING_MOODS[mood].state;
    if (props.onLightingChange) {
      props.onLightingChange(next);
    } else {
      setLocalMood(mood);
    }
  };

  const { onFallbackChange, onReadyChange } = props;
  useEffect(() => {
    onFallbackChange?.(webglUnavailable);
    if (webglUnavailable) {
      onReadyChange?.(false);
    }
  }, [webglUnavailable, onFallbackChange, onReadyChange]);

  const cursorStyle = gizmoCursor ?? (hoverTip ? "pointer" : undefined);

  const renderFallback2D = (retryFn: () => void) => (
    <div data-testid="webgl-2d-fallback" className="relative h-full w-full overflow-hidden bg-mist">
      <ElevationFacadePreview2D
        geometry={props.geometry}
        design={props.design}
        materials={props.materials}
        view={props.view}
        lighting={effectiveLighting}
        className="h-full w-full"
      />
      <div className="absolute inset-x-3 bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-white/95 px-3 py-2 text-xs shadow-sm backdrop-blur">
        <span className="font-medium text-charcoal">
          3D hardware acceleration unavailable in this browser — showing 2D architectural preview
        </span>
        <button
          type="button"
          onClick={retryFn}
          className="rounded-lg border border-bronze/40 bg-beige-100 px-2.5 py-1 text-xs font-semibold text-charcoal hover:bg-beige"
        >
          Retry 3D
        </button>
      </div>
    </div>
  );

  return (
    <div className={`relative ${props.className ?? "h-full w-full"}`} style={{ cursor: cursorStyle }}>
      {webglUnavailable ? (
        renderFallback2D(() => {
          setWebglUnavailable(false);
          setRetryKey((k) => k + 1);
        })
      ) : (
        <CanvasErrorBoundary
          key={retryKey}
          onRetry={() => {
            setWebglUnavailable(false);
            setRetryKey((k) => k + 1);
          }}
          fallback={(_err, retry) => (
            <FallbackBridge onFallbackChange={props.onFallbackChange} onReadyChange={props.onReadyChange}>
              {renderFallback2D(retry)}
            </FallbackBridge>
          )}
        >
          <Canvas
            shadows={{ type: THREE.PCFShadowMap }}
            dpr={[1, 2]}
            gl={{ preserveDrawingBuffer: true, antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: activeMood === "dusk" ? 1.15 : 1.05 }}
            aria-label="3D building model"
            onCreated={({ gl }) => {
              props.onFallbackChange?.(false);
              gl.domElement.addEventListener(
                "webglcontextlost",
                (ev) => {
                  ev.preventDefault();
                  setWebglUnavailable(true);
                },
                { once: true },
              );
            }}
          >
            {ortho ? (
              <OrthographicCamera makeDefault position={INITIAL_CAMERA_POS} zoom={20} near={-500} far={1000} />
            ) : (
              <PerspectiveCamera makeDefault position={INITIAL_CAMERA_POS} fov={40} near={0.1} far={1000} />
            )}
            <Scene
              key={ortho ? "o" : "p"}
              props={{ ...props, lighting: effectiveLighting, enableSsao: props.enableSsao ?? localSsao }}
              handleRef={ref}
              handleDomRefs={handleDomRefs}
              toolbarHostRef={toolbarHostRef}
              onHoverChange={setHoverTip}
              onCursorChange={setGizmoCursor}
              onHudChange={setGizmoHud}
            />
          </Canvas>
        </CanvasErrorBoundary>
      )}
      {props.floatingToolbar && (
        <div
          ref={toolbarHostRef}
          className="absolute z-20 transition-opacity duration-100"
          style={{ left: -9999, top: -9999, opacity: 0, pointerEvents: "none" }}
        >
          {props.floatingToolbar}
        </div>
      )}
      {props.selectedElementId && props.onCommitDesignElement && !selectedElLocked && (
        <div className="pointer-events-none sr-only" data-testid="gizmo-handles-meta">
          {(["move", "nw", "n", "ne", "e", "se", "s", "sw", "w"] as ResizeHandle[]).map((hk) => (
            <span
              key={hk}
              data-gizmo-handle={hk}
              ref={(node) => {
                handleDomRefs.current[hk] = node;
              }}
            />
          ))}
        </div>
      )}
      {showMoodBar && (
        <div className="absolute bottom-3 right-3 z-10 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1.5">
          {props.enableSsao === undefined && (
            <button
              type="button"
              aria-pressed={localSsao}
              title="Toggle Ambient Occlusion (SSAO) on hardware WebGL"
              onClick={() => setLocalSsao((v) => !v)}
              className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-medium shadow-sm backdrop-blur transition-colors ${
                localSsao
                  ? "border-charcoal bg-charcoal text-white"
                  : "border-line bg-white/95 text-charcoal-600 hover:bg-mist"
              }`}
            >
              SSAO
            </button>
          )}
          <div
            role="group"
            aria-label="Lighting mood"
            className="flex flex-wrap items-center gap-0.5 rounded-xl border border-line bg-white/95 p-1 shadow-sm backdrop-blur"
          >
            {(["daylight", "golden", "dusk"] as LightingMood[]).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={activeMood === m}
                onClick={() => chooseMood(m)}
                className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${activeMood === m ? "bg-charcoal text-white" : "text-charcoal-600 hover:bg-mist"}`}
              >
                {LIGHTING_MOODS[m].label}
              </button>
            ))}
          </div>
        </div>
      )}
      {gizmoHud && (
        <div
          data-testid="gizmo-live-hud"
          className={`pointer-events-none absolute z-20 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white shadow-md backdrop-blur-xs ${gizmoHud.invalid ? "bg-danger/95" : "bg-charcoal/95"}`}
          style={{ left: Math.max(8, gizmoHud.x), top: Math.max(8, gizmoHud.y) }}
        >
          <span>{gizmoHud.text}</span>
          {gizmoHud.invalid && gizmoHud.warning && <span className="ml-1.5 font-normal opacity-90">· Overlaps opening</span>}
        </div>
      )}
      {!gizmoHud && hoverTip && (
        <div
          className="pointer-events-none absolute z-10 rounded-md bg-charcoal/90 px-2 py-1 text-[11px] font-medium text-white shadow-md backdrop-blur-xs"
          style={{ left: Math.max(8, hoverTip.x + 12), top: Math.max(8, hoverTip.y - 28) }}
        >
          {hoverTip.label}
        </div>
      )}
    </div>
  );
});
