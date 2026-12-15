"use client";

import {
  ELEMENT_LABEL, INTERIOR_FALLBACK_MATERIALS, INTERIOR_SYMBOL_BY_ID, ZONE_LABEL, ZONES, applyCopilotKeep, buildDraftElementFromSpec, centerElementOnWall, checkDesign,
  checkElementClearance, checkFurnitureDoorwayClearance, clampElementToClearance, clampFurnitureInsideBuilding, clearFacadeUnlockedElements, commitDesignBaseline, computeDropPlacement,
  createDesignHistory, deleteUnlockedElement, duplicateElementIntoClearStrip, facadeLength, findRoomAtPoint, findSymbolSpec, floorBase,
  formatDateTime, pushDesignHistory, pushRecentCopilotPrompt, redoDesignHistory, slugStyle, structureToHomeScene,
  styleTransferToPreviewProposal, undoDesignHistory, wallHeight,
  type ClimateZone, type Comment, type CopilotBudgetTier, type CopilotCreativityLevel, type CopilotFacadeScope, type CopilotIntentSource, type CopilotLightingMood,
  type DesignElement, type DesignHistoryState, type DesignIntent, type DropPlacementResult, type ElementType, type ElevationDesign,
  type ElevationDetail, type ExtendedPreviewProposal, type Facade, type FacingDirection, type InteriorDesign, type InteriorElement, type InteriorSymbolSpec,
  type Material, type ParapetConfig, type ParapetStyle, type RoofOverride, type RoofType, type StudioViewMode, type StyleTransferResponse, type SymbolSpec, type Zone,
} from "@aes/shared";
import {
  AlignCenter, Armchair, Box, Camera, Check, CheckCircle2, ChevronDown, Compass, Copy, Download, Eye, EyeOff, Grid3x3, Heart,
  History, Home, ImageDown, Layers, Loader2, Lock, Maximize2, MessageSquare, Minimize2, Moon, Palette, Plus, Redo2, RefreshCw,
  RotateCcw, RotateCw, Save, ShieldCheck, Sparkles, Sun, Trash2, Undo2, Unlock, Wand2, X,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMaterials, useProject } from "@/components/project/context";
import {
  DEFAULT_LIGHTING, LIGHTING_MOODS, type DragPreviewState, type InteriorDragPreviewState, type LightingMood, type LightingState, type ViewerHandle, type ViewPreset,
} from "@/components/three/building-viewer";
import {
  exportElevationToDxf,
  exportElevationToObj,
  exportElevationToStl,
  exportElevationToSvg,
  type CadView,
} from "@/components/three/cad-exporter";
import { exportElevationToGlb, type GlbExportMode } from "@/components/three/glb-exporter";
import { getCachedInteriorSymbolThumbnail, getCachedSymbolThumbnail, render2DSymbolFallback } from "@/components/three/symbol-thumbnail";
import { LazyViewer } from "@/components/three/viewer-lazy";
import {
  Badge, Button, Checkbox, ConfirmDialog, ElevationStatusBadge, ErrorState, Field, IconButton, Input, Modal, Notice, PageSkeleton, Select, useToast,
} from "@/components/ui";
import { api } from "@/lib/api";
import { useAsync, useRafThrottled } from "@/lib/hooks";
import { cn, downloadBlob, downloadUrl, errorMessage } from "@/lib/utils";
import { CommentThread } from "./comments";
import { CopilotBar } from "./copilot-bar";
import { CustomizeZonePanel } from "./customize-zone-panel";
import { DecisionDialog, type DecisionKind } from "./decision";
import { FacadeAdvisorPanel } from "./facade-advisor";
import { renderFacade2DSnapshotDataUrl } from "./facade-preview-2d";
import { InteriorStudioPanel, type InteriorFurnishPreset } from "./interior-studio-panel";
import { MixDesignModal } from "./mix-design-modal";
import { PhotorealStudioModal } from "./photoreal-studio";
import { SimpleModePanel, type SimpleMakeoverPreset } from "./simple-mode-panel";
import { StyleTransferModal } from "./style-transfer-panel";
import { ArchitecturalSymbolPicker } from "./symbol-picker";

type PanelTab = "materials" | "customize" | "elements" | "roof" | "advisor" | "settings" | "versions" | "feedback" | "info";
const VIEWS: { v: ViewPreset; label: string }[] = [
  { v: "perspective", label: "3D" }, { v: "front", label: "Front" }, { v: "back", label: "Rear" }, { v: "left", label: "Left" }, { v: "right", label: "Right" }, { v: "top", label: "Top" },
];
const ZONE_CATEGORIES: Record<Zone, string[]> = {
  walls_primary: ["paint", "texture", "stone", "concrete", "cladding", "tile"],
  walls_secondary: ["paint", "texture", "stone", "concrete", "cladding", "tile"],
  accent: ["paint", "texture", "stone", "wood", "metal", "cladding", "concrete"],
  plinth: ["stone", "concrete", "tile", "paint"],
  parapet: ["paint", "texture", "stone", "concrete", "cladding"],
  window_frames: ["metal", "wood"],
  glass: ["glass"],
  railing: ["metal", "glass", "tile"],
  roof: ["roofing", "concrete"],
  door: ["wood", "metal"],
  trim: ["paint", "stone", "metal", "wood", "concrete"],
};
const COLOUR_PRESETS: { name: string; palette: Partial<Record<Zone, string>> }[] = [
  { name: "Warm Timber & Limestone", palette: { walls_primary: "#F4F1EA", walls_secondary: "#D9CDB7", accent: "#8B5A2B", parapet: "#F4F1EA", window_frames: "#1E1F22", railing: "#BFD6E0", plinth: "#8C9196" } },
  { name: "Modern Monochrome & Teak", palette: { walls_primary: "#B9BDC2", walls_secondary: "#33373D", accent: "#9A6A3E", parapet: "#2E3238", window_frames: "#1E1F22", railing: "#BFD6E0", plinth: "#26282B" } },
  { name: "Terracotta & Sandstone", palette: { walls_primary: "#EFE6D2", walls_secondary: "#CDB48E", accent: "#B5603F", parapet: "#CDB48E", window_frames: "#8B5A2B", railing: "#2E3238", plinth: "#B0603A" } },
  { name: "Nordic Birch & Brushed Steel", palette: { walls_primary: "#FFFFFF", walls_secondary: "#E4E2DD", accent: "#B48A5E", parapet: "#FFFFFF", window_frames: "#B9BCC0", railing: "#DCE6EB", plinth: "#8C9196" } },
  { name: "Charcoal Industrial", palette: { walls_primary: "#9A9A96", walls_secondary: "#2E3238", accent: "#8A4B2A", parapet: "#1E1F22", window_frames: "#1E1F22", railing: "#1E1F22", plinth: "#26282B" } },
  { name: "Ivory & Champagne Brass", palette: { walls_primary: "#EFE6D2", walls_secondary: "#EEEBE6", accent: "#8C6239", parapet: "#D9CDB7", window_frames: "#8C6239", railing: "#BFD6E0", plinth: "#26282B" } },
];
const PALETTE_SLOTS: { key: Zone; label: string }[] = [
  { key: "walls_primary", label: "Primary" },
  { key: "walls_secondary", label: "Secondary" },
  { key: "accent", label: "Accent / Cladding" },
  { key: "parapet", label: "Parapet" },
  { key: "window_frames", label: "Window frame" },
  { key: "railing", label: "Railing" },
  { key: "plinth", label: "Base / Plinth" },
];
const QUICK_PAINT_SWATCHES: { label: string; zone: Zone; hex: string }[] = [
  { label: "Warm Ivory walls", zone: "walls_primary", hex: "#F4F1EA" },
  { label: "Crisp White walls", zone: "walls_primary", hex: "#FFFFFF" },
  { label: "Sandstone walls", zone: "walls_primary", hex: "#D9CDB7" },
  { label: "Terracotta accent", zone: "accent", hex: "#B5603F" },
  { label: "Teak Wood accent", zone: "accent", hex: "#8B5A2B" },
  { label: "Charcoal Slate accent", zone: "accent", hex: "#2E3238" },
];

let elementSeq = 0;
const newElementId = () => `el${Date.now().toString(36)}${(elementSeq++).toString(36)}`;

function useHistory(initial: ElevationDesign) {
  const [stack, setStack] = useState<DesignHistoryState>(() => createDesignHistory(initial));
  const set = useCallback((fn: (d: ElevationDesign) => ElevationDesign) => setStack((s) => pushDesignHistory(s, fn)), []);
  const preview = useCallback(
    (fn: (d: ElevationDesign) => ElevationDesign) =>
      setStack((s) => ({ ...s, present: fn(structuredClone(s.present)) })),
    [],
  );
  const commitFrom = useCallback((baseline: ElevationDesign) => {
    setStack((s) => commitDesignBaseline(s, baseline));
  }, []);
  const applyAndCommitFrom = useCallback((baseline: ElevationDesign, fn: (d: ElevationDesign) => ElevationDesign) => {
    setStack((s) => commitDesignBaseline(s, baseline, fn));
  }, []);
  const undo = useCallback(() => setStack((s) => undoDesignHistory(s)), []);
  const redo = useCallback(() => setStack((s) => redoDesignHistory(s)), []);
  const apply = useCallback((fn: (s: DesignHistoryState) => DesignHistoryState) => setStack(fn), []);
  const reset = useCallback((d: ElevationDesign) => setStack(createDesignHistory(d)), []);
  return {
    design: stack.present,
    set,
    preview,
    commitFrom,
    applyAndCommitFrom,
    undo,
    redo,
    apply,
    reset,
    canUndo: stack.past.length > 0,
    canRedo: stack.future.length > 0,
    dirty: stack.past.length > 0,
  };
}

function MaterialPicker({ zone, facadeScope, design, materials, onPick, onColor, readOnly, highlighted }: {
  zone: Zone; facadeScope: "all" | Facade; design: ElevationDesign; materials: Material[];
  onPick: (code: string | null) => void; onColor: (hex: string | null) => void; readOnly: boolean; highlighted?: boolean;
}) {
  const activeCode = facadeScope === "all" ? design.zones[zone] : (design.facade_zones?.[facadeScope]?.[zone] ?? design.zones[zone]);
  const isFacadeOverride = facadeScope !== "all" && Boolean(design.facade_zones?.[facadeScope]?.[zone]);
  const current = materials.find((m) => m.code === activeCode);
  const options = materials.filter((m) => ZONE_CATEGORIES[zone].includes(m.category));
  const override = design.palette?.[zone];
  return (
    <div data-zone={zone} className={cn("rounded-xl border p-3 transition-colors", highlighted ? "border-bronze bg-beige-100/40" : "border-line")}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="text-[13px] font-medium">{ZONE_LABEL[zone]}</p>
            {isFacadeOverride && <span className="rounded bg-beige-100 px-1.5 py-0.5 text-[10px] font-normal text-bronze">{facadeScope}</span>}
          </div>
          <p className="truncate text-xs text-charcoal-500">
            {current?.name ?? activeCode}{current?.texture && current.texture !== "none" ? ` · ${current.texture.replace("_", " ")}` : ""}{override ? " · tinted" : ""}
          </p>
        </div>
        <span className="size-7 shrink-0 rounded-lg border border-line" style={{ background: override ?? current?.color_hex }} />
      </div>
      {!readOnly && (
        <>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {options.map((m) => (
              <button key={m.code} type="button" title={`${m.name} (${m.category}, ${m.cost_tier})`} aria-label={m.name} aria-pressed={m.code === activeCode} onClick={() => onPick(m.code)}
                className={cn("size-6 rounded-md border transition-transform hover:scale-110", m.code === activeCode ? "border-charcoal ring-2 ring-bronze/50" : "border-line")}
                style={{ background: m.color_hex }} />
            ))}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-charcoal-500">Tint
              <input type="color" aria-label={`${ZONE_LABEL[zone]} custom colour`} value={override ?? current?.color_hex ?? "#cccccc"} onChange={(e) => onColor(e.target.value)} className="h-6 w-8 cursor-pointer rounded border border-line" />
            </label>
            {override && <button type="button" className="text-bronze hover:underline" onClick={() => onColor(null)}>Reset colour</button>}
            {isFacadeOverride && <button type="button" className="text-charcoal-500 hover:underline" onClick={() => onPick(null)}>Use global</button>}
          </div>
        </>
      )}
    </div>
  );
}

function ElementEditor({
  el,
  g,
  design,
  materials,
  onChange,
  onPreview,
  onCommitSlider,
  onDuplicate,
  onToggleLock,
  onDelete,
  onSnapClearance,
}: {
  el: DesignElement;
  g: ElevationDetail["structure"]["geometry"];
  design: ElevationDesign;
  materials: Material[];
  onChange: (p: Partial<DesignElement>) => void;
  onPreview: (p: Partial<DesignElement>) => void;
  onCommitSlider: (baseline: ElevationDesign) => void;
  onDuplicate: () => void;
  onToggleLock: () => void;
  onDelete: () => void;
  onSnapClearance: () => void;
}) {
  const baselineRef = useRef<ElevationDesign | null>(null);
  const clearance = checkElementClearance(g, el);
  const maxFacLen = facadeLength(g, el.facade);
  const isLocked = Boolean(el.locked);

  const num = (k: keyof DesignElement, label: string, step = 0.05) => (
    <Field label={label} htmlFor={`el_${k}`}>
      <Input
        id={`el_${k}`}
        type="number"
        step={step}
        disabled={isLocked}
        value={(el[k] as number | undefined) ?? 0}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v)) onChange({ [k]: Math.round(v * 1000) / 1000 });
        }}
        className="h-9"
      />
    </Field>
  );

  const sliderField = (
    id: string,
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    unit: string,
    patchFn: (val: number) => Partial<DesignElement>,
  ) => (
    <label htmlFor={id} className="col-span-2 block text-xs text-charcoal-600">
      <div className="flex items-center justify-between">
        <span>{label}</span>
        <b className="font-medium text-charcoal">{value}{unit}</b>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        disabled={isLocked}
        value={value}
        onPointerDown={() => {
          if (isLocked) return;
          baselineRef.current = structuredClone(design);
        }}
        onChange={(e) => onPreview(patchFn(Number(e.target.value)))}
        onPointerUp={() => {
          if (baselineRef.current) {
            onCommitSlider(baselineRef.current);
            baselineRef.current = null;
          }
        }}
        onBlur={() => {
          if (baselineRef.current) {
            onCommitSlider(baselineRef.current);
            baselineRef.current = null;
          }
        }}
        className="mt-1 w-full accent-bronze disabled:opacity-50"
      />
    </label>
  );

  const isLouver =
    el.type === "vertical_fins" ||
    el.type === "horizontal_louvers" ||
    el.type === "water_tank_screen" ||
    el.type === "ac_louver_screen";
  const isCladding = el.type === "cladding_panel" || el.type === "feature_wall";
  const isCanopy = el.type === "canopy" || el.type === "pergola";
  const isJaali = el.type === "jaali_screen" || el.type === "cnc_screen";
  const isFrame = el.type === "frame_box" || el.type === "arched_portal";
  const isGreen = el.type === "green_wall";

  return (
    <div className={cn("space-y-3 rounded-xl border p-3", !clearance.valid && el.visible !== false ? "border-danger bg-danger/5" : "border-bronze/40 bg-beige-100/30")}>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[13px] font-semibold">
          {ELEMENT_LABEL[el.type] ?? el.type} <span className="font-normal text-charcoal-500">({el.id})</span>
        </p>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton
            label={isLocked ? "Unlock element" : "Lock element"}
            onClick={onToggleLock}
            className={cn("size-7", isLocked && "bg-amber-100 text-amber-800 hover:bg-amber-200")}
          >
            {isLocked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </IconButton>
          <IconButton label="Duplicate element" onClick={onDuplicate} className="size-7">
            <Copy className="size-3.5" />
          </IconButton>
          <IconButton
            label={el.visible === false ? "Show element" : "Hide element"}
            onClick={() => onChange({ visible: el.visible === false })}
            className="size-7"
          >
            {el.visible === false ? <EyeOff className="size-3.5 text-charcoal-400" /> : <Eye className="size-3.5" />}
          </IconButton>
          <IconButton
            label="Remove element"
            disabled={isLocked}
            title={isLocked ? "Element is locked — unlock to delete" : "Delete element (Del)"}
            onClick={onDelete}
            className="size-7 hover:bg-red-50 hover:text-[#DC2626]"
          >
            <Trash2 className="size-3.5" />
          </IconButton>
        </div>
      </div>

      {isLocked && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
          <span className="flex items-center gap-1.5 font-medium">
            <Lock className="size-3 shrink-0" aria-hidden="true" />
            Locked — move, resize &amp; delete disabled
          </span>
          <button type="button" onClick={onToggleLock} className="font-semibold text-bronze hover:underline">
            Unlock
          </button>
        </div>
      )}

      {!clearance.valid && el.visible !== false && (
        <Notice tone="danger" title="Opening clearance violation">
          <p className="text-xs">{clearance.reason}</p>
          {clearance.nearestFreeStrip && !isLocked && (
            <Button size="sm" variant="secondary" className="mt-1.5" onClick={onSnapClearance}>
              Clamp to free strip ({clearance.nearestFreeStrip[0].toFixed(2)}–{clearance.nearestFreeStrip[1].toFixed(2)} m)
            </Button>
          )}
        </Notice>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Field label="Facade" htmlFor="el_facade">
          <Select
            id="el_facade"
            className="h-9"
            disabled={isLocked}
            value={el.facade}
            onChange={(e) => {
              const f = e.target.value as Facade;
              onChange({ facade: f, x: Math.min(el.x, Math.max(0, facadeLength(g, f) - el.width)) });
            }}
          >
            {(["front", "rear", "left", "right"] as Facade[]).map((f) => (
              <option key={f}>{f}</option>
            ))}
          </Select>
        </Field>
        <Field label="Floor" htmlFor="el_floor">
          <Select
            id="el_floor"
            className="h-9"
            disabled={isLocked}
            value={el.floor === null || el.floor === undefined ? "" : String(el.floor)}
            onChange={(e) => onChange({ floor: e.target.value === "" ? null : Number(e.target.value) })}
          >
            <option value="">All / span</option>
            {g.floors.map((fl) => (
              <option key={fl.index} value={fl.index}>
                {fl.index === 0 ? "Ground (0)" : `Floor ${fl.index}`}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Material" htmlFor="el_mat">
          <Select id="el_mat" className="h-9" disabled={isLocked} value={el.material} onChange={(e) => onChange({ material: e.target.value })}>
            {materials.map((m) => (
              <option key={m.code} value={m.code}>
                {m.name}
              </option>
            ))}
          </Select>
        </Field>
        {num("width", "Width (m)")}
        {sliderField("el_x_slider", "Offset x (m)", el.x, 0, Math.max(0.1, +(maxFacLen - el.width).toFixed(2)), 0.05, " m", (v) => ({ x: v }))}
        {num("y", "Height above ground (m)")}
        {num("height", "Element height (m)")}
        {sliderField("el_depth_slider", "Projection depth (m)", el.depth, 0.04, isCanopy ? 3.5 : 1.5, 0.02, " m", (v) => ({ depth: v }))}

        {isLouver && (
          <>
            {sliderField("el_rot_slider", "Rotation", el.rotation_deg ?? 0, 0, 90, 5, "°", (v) => ({ rotation_deg: v }))}
            {sliderField("el_spacing_slider", "Fin spacing", el.spacing_m ?? 0.25, 0.08, 0.6, 0.02, " m", (v) => ({ spacing_m: v }))}
            {num("count", "Fin count", 1)}
          </>
        )}

        {isJaali && (
          <>
            {sliderField("el_lattice_slider", "Lattice density", el.lattice_density ?? 1.0, 0.4, 2.2, 0.1, "×", (v) => ({ lattice_density: v }))}
            {sliderField("el_frame_t_slider", "Frame thickness", el.frame_thickness ?? 0.08, 0.04, 0.22, 0.01, " m", (v) => ({ frame_thickness: v }))}
          </>
        )}

        {isCanopy && (
          <>
            <Field label="Bracket style" htmlFor="el_bracket">
              <Select
                id="el_bracket"
                className="h-9"
                disabled={isLocked}
                value={el.bracket_style ?? "cantilever"}
                onChange={(e) => onChange({ bracket_style: e.target.value as DesignElement["bracket_style"] })}
              >
                <option value="cantilever">Cantilever</option>
                <option value="gusset">Gusset brackets</option>
                <option value="minimal">Minimal</option>
                <option value="none">None</option>
              </Select>
            </Field>
            {num("count", "Slat count", 1)}
          </>
        )}

        {isCladding && (
          <Field label="Surface treatment" htmlFor="el_treatment">
            <Select
              id="el_treatment"
              className="h-9"
              disabled={isLocked}
              value={el.surface_treatment ?? (el.variant as DesignElement["surface_treatment"]) ?? "recessed"}
              onChange={(e) => {
                const val = e.target.value as DesignElement["surface_treatment"];
                onChange({ surface_treatment: val, variant: val ?? undefined });
              }}
            >
              <option value="flush">Flush</option>
              <option value="slotted">Slotted</option>
              <option value="recessed">Recessed</option>
              <option value="ribbed">Ribbed</option>
            </Select>
          </Field>
        )}

        {isFrame && (
          <>
            <Field label="Surround variant" htmlFor="el_variant">
              <Select
                id="el_variant"
                className="h-9"
                disabled={isLocked}
                value={el.variant ?? "portal"}
                onChange={(e) => onChange({ variant: e.target.value })}
              >
                <option value="portal">Portal</option>
                <option value="stepped">Stepped</option>
                <option value="default">Standard</option>
              </Select>
            </Field>
            {sliderField("el_surround_t", "Frame thickness", el.frame_thickness ?? 0.14, 0.06, 0.3, 0.01, " m", (v) => ({ frame_thickness: v }))}
          </>
        )}

        {isGreen && sliderField("el_green_t", "Frame thickness", el.frame_thickness ?? 0.055, 0.03, 0.14, 0.005, " m", (v) => ({ frame_thickness: v }))}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs">
        <label className="flex items-center gap-1.5 text-charcoal-600">
          Element colour
          <input
            type="color"
            aria-label="Element custom colour"
            disabled={isLocked}
            value={el.color ?? materials.find((m) => m.code === el.material)?.color_hex ?? "#8B5A2B"}
            onChange={(e) => onChange({ color: e.target.value })}
            className="h-7 w-9 cursor-pointer rounded border border-line disabled:cursor-not-allowed disabled:opacity-50"
          />
        </label>
        {el.color && !isLocked && (
          <button type="button" onClick={() => onChange({ color: null })} className="text-bronze hover:underline">
            Reset colour
          </button>
        )}
      </div>

      <div className="border-t border-line/70 pt-2.5">
        <Button
          variant="secondary"
          size="sm"
          disabled={isLocked}
          title={isLocked ? "Element is locked — unlock to delete" : "Delete element (Del)"}
          onClick={onDelete}
          icon={<Trash2 className="size-3.5" />}
          className="w-full border-[#DC2626]/40 text-[#DC2626] hover:border-[#DC2626] hover:bg-red-50 disabled:opacity-50"
        >
          Delete Element
        </Button>
      </div>
    </div>
  );
}

export function Workspace() {
  const { eid } = useParams<{ eid: string }>();
  const { data, error, loading, reload } = useAsync(() => api.elevations.get(eid), [eid]);
  const materials = useMaterials();
  if ((loading && !data) || !materials) return <PageSkeleton />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  return <WorkspaceInner key={data.elevation.id} detail={data} materials={materials} reload={reload} />;
}

function WorkspaceInner({ detail, materials, reload }: { detail: ElevationDetail; materials: Material[]; reload: () => Promise<void> }) {
  const { project, canEdit, reload: reloadProject } = useProject();
  const router = useRouter();
  const toast = useToast();
  const e = detail.elevation;
  const g = detail.structure.geometry;
  const initial = e.current_version!.design;
  const h = useHistory(initial);
  const { reset: resetHistory } = h;
  const viewer = useRef<ViewerHandle>(null);
  const [viewerReady, setViewerReady] = useState(false);
  const [viewerFallback, setViewerFallback] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const sideScrollRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ViewPreset>("perspective");
  const [facadeScope, setFacadeScope] = useState<"all" | Facade>("all");
  const [elementFacadeFilter, setElementFacadeFilter] = useState<"all" | Facade>("all");
  const [elementFloorFilter, setElementFloorFilter] = useState<string>("all");
  const [ortho, setOrtho] = useState(false);
  const [dims, setDims] = useState(false);
  const [lighting, setLighting] = useState<LightingState>(DEFAULT_LIGHTING);
  const [lightPanel, setLightPanel] = useState(false);
  const [tab, setTab] = useState<PanelTab>(canEdit ? "materials" : "info");
  const [studioMode, setStudioMode] = useState<"simple" | "pro">("pro");
  const [selected, setSelected] = useState<string | null>(null);
  const [viewingVersion, setViewingVersion] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const [resolves, setResolves] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [glbMenuOpen, setGlbMenuOpen] = useState(false);
  const [includeHiddenGlb, setIncludeHiddenGlb] = useState(false);
  const glbMenuRef = useRef<HTMLDivElement>(null);
  const [decision, setDecision] = useState<DecisionKind | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const ai = useAsync(() => (canEdit ? api.elevations.aiStatus() : Promise.resolve(null)), [canEdit]);
  const siblings = useAsync(() => api.elevations.list(project.id), [project.id]);
  const roofBaselineRef = useRef<ElevationDesign | null>(null);
  const [draggingSpec, setDraggingSpec] = useState<SymbolSpec | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreviewState | null>(null);
  const [dragHud, setDragHud] = useState<{ tone: "neutral" | "clear" | "warn" | "blocked"; text: string }>({
    tone: "neutral",
    text: "Drag onto building facade",
  });
  const [settlingElementId, setSettlingElementId] = useState<string | null>(null);
  const ghostElRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const settleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trashDropZoneRef = useRef<HTMLDivElement>(null);
  const [moveDragState, setMoveDragState] = useState<{ elementId: string; overTrash: boolean } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ elementId: string; x: number; y: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [copilotPrompt, setCopilotPrompt] = useState("");
  const [copilotScope, setCopilotScope] = useState<CopilotFacadeScope>("front");
  const [copilotBudget, setCopilotBudget] = useState<CopilotBudgetTier>(initial.budget ?? "standard");
  const [copilotCreativity, setCopilotCreativity] = useState<CopilotCreativityLevel>("balanced");
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [copilotParsing, setCopilotParsing] = useState(false);
  const [parsedIntentState, setParsedIntentState] = useState<{ intent: DesignIntent; source: CopilotIntentSource } | null>(null);
  const [recentPrompts, setRecentPrompts] = useState<string[]>([]);
  const [copilotPreview, setCopilotPreview] = useState<{
    baselineDesign: ElevationDesign;
    baselineLighting: LightingState;
    proposal: ExtendedPreviewProposal;
    comparingBefore: boolean;
  } | null>(null);
  const [styleTransferOpen, setStyleTransferOpen] = useState(false);
  const [zonePreviewDesign, setZonePreviewDesign] = useState<ElevationDesign | null>(null);
  const [zoneScope, setZoneScope] = useState<"front" | "all">("front");
  const [zoneUndoVersionId, setZoneUndoVersionId] = useState<string | null>(null);
  const [mixOpen, setMixOpen] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [templateName, setTemplateName] = useState(() => `${e.name} Template`);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [advisorFacing, setAdvisorFacing] = useState<FacingDirection>("East");
  const [advisorClimate, setAdvisorClimate] = useState<ClimateZone>("hot_humid");
  const [photorealOpen, setPhotorealOpen] = useState(false);
  const [photorealSnapshot, setPhotorealSnapshot] = useState<string | null>(null);
  const [photorealDepthMap, setPhotorealDepthMap] = useState<string | null>(null);
  const [photorealNormalMap, setPhotorealNormalMap] = useState<string | null>(null);
  const [photorealCapturing, setPhotorealCapturing] = useState(false);
  const [viewMode, setViewMode] = useState<StudioViewMode>("outside");
  const [interiorFloorFilter, setInteriorFloorFilter] = useState<number | "all">("all");
  const [interiorHistory, setInteriorHistory] = useState<{
    past: InteriorDesign[];
    present: InteriorDesign | null;
    future: InteriorDesign[];
    dirty: boolean;
  }>({ past: [], present: null, future: [], dirty: false });
  const [interiorLoading, setInteriorLoading] = useState(false);
  const [interiorSaving, setInteriorSaving] = useState(false);
  const [interiorFurnishing, setInteriorFurnishing] = useState<string | null>(null);
  const [selectedInteriorElId, setSelectedInteriorElId] = useState<string | null>(null);
  const [selectedInteriorRoomId, setSelectedInteriorRoomId] = useState<string | null>(null);
  const [draggingInteriorSpec, setDraggingInteriorSpec] = useState<InteriorSymbolSpec | null>(null);
  const [interiorDragPreview, setInteriorDragPreview] = useState<InteriorDragPreviewState | null>(null);
  const [interiorDragHud, setInteriorDragHud] = useState<{ tone: "neutral" | "clear" | "blocked"; text: string }>({
    tone: "neutral",
    text: "Drag onto room floor",
  });
  const interiorGhostRef = useRef<HTMLDivElement>(null);
  const interiorDragCleanupRef = useRef<(() => void) | null>(null);
  const [pendingDiscard, setPendingDiscard] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  const currentVersionId = e.current_version?.id ?? null;
  const syncedVersionRef = useRef<string | null>(currentVersionId);
  useEffect(() => {
    if (syncedVersionRef.current !== currentVersionId) {
      syncedVersionRef.current = currentVersionId;
      resetHistory(initial);
      setViewingVersion(null);
      setCopilotPreview(null);
      setZonePreviewDesign(null);
      void api.comments.list(project.id, e.id).then(setComments).catch(() => {});
    }
  }, [currentVersionId, initial, resetHistory, project.id, e.id]);

  useEffect(() => {
    if (!h.dirty) return;
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [h.dirty]);

  const shownDesign = useMemo(() => {
    if (viewingVersion) return detail.versions.find((v) => v.id === viewingVersion)?.design ?? h.design;
    if (zonePreviewDesign) return zonePreviewDesign;
    if (copilotPreview) {
      return copilotPreview.comparingBefore ? copilotPreview.baselineDesign : copilotPreview.proposal.proposed_design;
    }
    return h.design;
  }, [viewingVersion, detail.versions, zonePreviewDesign, copilotPreview, h.design]);
  const rafDesign = useRafThrottled(shownDesign);
  const problems = useMemo(() => checkDesign(g, h.design), [g, h.design]);
  const elementClearances = useMemo(
    () => new Map(h.design.elements.map((el) => [el.id, checkElementClearance(g, el)])),
    [g, h.design.elements],
  );
  const violationElementIds = useMemo(
    () => h.design.elements.filter((el) => el.visible !== false && elementClearances.get(el.id)?.valid === false).map((el) => el.id),
    [h.design.elements, elementClearances],
  );

  const readOnly = !canEdit || !!viewingVersion;
  const openRequests = comments.filter((c) => c.kind === "modification_request" && c.status === "open");
  const selectedEl = h.design.elements.find((x) => x.id === selected);
  const interiorDesign = interiorHistory.present;
  const selectedInteriorEl = interiorDesign?.elements.find((x) => x.id === selectedInteriorElId) ?? null;

  useEffect(() => {
    let active = true;
    void api.interiors
      .get(project.id, detail.structure.id)
      .then((res) => {
        if (!active) return;
        setInteriorHistory({ past: [], present: res, future: [], dirty: false });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [project.id, detail.structure.id]);

  const mutateInterior = useCallback((fn: (draft: InteriorDesign) => InteriorDesign) => {
    setInteriorHistory((cur) => {
      if (!cur.present) return cur;
      const next = fn(structuredClone(cur.present));
      return {
        past: [...cur.past.slice(-39), cur.present],
        present: next,
        future: [],
        dirty: true,
      };
    });
  }, []);

  const undoInterior = useCallback(() => {
    setInteriorHistory((cur) => {
      if (cur.past.length === 0 || !cur.present) return cur;
      const prev = cur.past[cur.past.length - 1];
      return {
        past: cur.past.slice(0, -1),
        present: prev,
        future: [cur.present, ...cur.future],
        dirty: cur.past.length > 1,
      };
    });
  }, []);

  const redoInterior = useCallback(() => {
    setInteriorHistory((cur) => {
      if (cur.future.length === 0 || !cur.present) return cur;
      const [next, ...rest] = cur.future;
      return {
        past: [...cur.past, cur.present],
        present: next,
        future: rest,
        dirty: true,
      };
    });
  }, []);

  const switchViewMode = useCallback(
    (nextMode: StudioViewMode) => {
      setViewMode(nextMode);
      setContextMenu(null);
      if (nextMode === "inside") {
        setSelected(null);
        if (!interiorHistory.present && !interiorLoading) {
          setInteriorLoading(true);
          void api.interiors
            .get(project.id, detail.structure.id)
            .then((res) => {
              setInteriorHistory({ past: [], present: res, future: [], dirty: false });
            })
            .catch((err) => toast.error(errorMessage(err)))
            .finally(() => setInteriorLoading(false));
        }
      } else {
        setSelectedInteriorElId(null);
        setInteriorDragPreview(null);
      }
    },
    [interiorHistory.present, interiorLoading, project.id, detail.structure.id, toast],
  );

  const saveInterior = useCallback(async () => {
    if (!interiorDesign || readOnly || interiorSaving) return;
    setInteriorSaving(true);
    try {
      const saved = await api.interiors.save(project.id, {
        structure_version_id: detail.structure.id,
        rooms: interiorDesign.rooms,
        elements: interiorDesign.elements,
      });
      setInteriorHistory({ past: [], present: saved, future: [], dirty: false });
      toast.success("Saved interior design");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setInteriorSaving(false);
    }
  }, [interiorDesign, readOnly, interiorSaving, project.id, detail.structure.id, toast]);

  const runAiFurnish = useCallback(
    async (preset: InteriorFurnishPreset) => {
      if (readOnly || interiorFurnishing) return;
      setInteriorFurnishing(preset);
      try {
        const res = await api.interiors.aiFurnish(project.id, preset, detail.structure.id);
        setInteriorHistory((cur) => ({
          past: cur.present ? [...cur.past.slice(-39), cur.present] : cur.past,
          present: res.interior,
          future: [],
          dirty: false,
        }));
        setSelectedInteriorElId(null);
        toast.success(res.summary || `Applied ${preset} interior layout`);
      } catch (err) {
        toast.error(errorMessage(err));
      } finally {
        setInteriorFurnishing(null);
      }
    },
    [readOnly, interiorFurnishing, project.id, detail.structure.id, toast],
  );

  const deleteInteriorElement = useCallback(
    (id: string) => {
      if (readOnly || !interiorDesign) return;
      const target = interiorDesign.elements.find((x) => x.id === id);
      if (target?.locked) {
        toast.error("Unlock this furniture item before deleting");
        return;
      }
      mutateInterior((d) => {
        d.elements = d.elements.filter((x) => x.id !== id);
        return d;
      });
      if (selectedInteriorElId === id) setSelectedInteriorElId(null);
    },
    [readOnly, interiorDesign, mutateInterior, selectedInteriorElId, toast],
  );

  const duplicateInteriorElement = useCallback(
    (id: string) => {
      if (readOnly || !interiorDesign) return;
      const src = interiorDesign.elements.find((x) => x.id === id);
      if (!src) return;
      const nextId = `int_${Math.random().toString(36).slice(2, 10)}`;
      const clamped = clampFurnitureInsideBuilding(
        { ...structuredClone(src), id: nextId, x_m: src.x_m + 0.6, z_m: src.z_m + 0.4, locked: false },
        g,
      );
      const clearance = checkFurnitureDoorwayClearance(clamped, g);
      if (!clearance.ok) {
        toast.error(clearance.reason ?? "Too close to doorway for duplicate");
        return;
      }
      const room = findRoomAtPoint(interiorDesign.rooms, src.floor, clamped.x_m, clamped.z_m);
      mutateInterior((d) => {
        d.elements.push({ ...clamped, room_id: room?.id ?? src.room_id });
        return d;
      });
      setSelectedInteriorElId(nextId);
    },
    [readOnly, interiorDesign, g, mutateInterior, toast],
  );

  const clickAddInteriorSymbol = useCallback(
    (spec: InteriorSymbolSpec) => {
      if (readOnly || !interiorDesign) return;
      const targetFloor =
        interiorFloorFilter === "all" ? (g.floors[0]?.index ?? 0) : interiorFloorFilter;
      const floorRooms = interiorDesign.rooms.filter((r) => r.floor === targetFloor);
      const activeRoom =
        floorRooms.find((r) => r.id === selectedInteriorRoomId) ??
        floorRooms[0] ??
        interiorDesign.rooms[0];
      const baseX = activeRoom ? activeRoom.x + activeRoom.width / 2 : 0;
      const baseZ = activeRoom ? activeRoom.z + activeRoom.depth / 2 : 0;
      const existingCount = interiorDesign.elements.filter(
        (el) => el.floor === (activeRoom?.floor ?? targetFloor),
      ).length;
      const candidates: [number, number][] = [
        [baseX + ((existingCount % 3) - 1) * 0.55, baseZ + (Math.floor(existingCount / 3) % 2) * 0.5],
        [baseX, baseZ],
        [baseX - 0.8, baseZ - 0.6],
        [baseX + 0.8, baseZ + 0.6],
      ];
      const nextId = `int_${Math.random().toString(36).slice(2, 10)}`;
      const useFloor = activeRoom?.floor ?? targetFloor;
      let chosen: InteriorElement | null = null;
      let lastReason = "Doorway clearance blocked";
      for (const [cx, cz] of candidates) {
        const clamped = clampFurnitureInsideBuilding(
          {
            id: nextId,
            symbol_id: spec.id,
            room_id: activeRoom?.id ?? null,
            floor: useFloor,
            x_m: cx,
            z_m: cz,
            width: spec.width,
            depth: spec.depth,
            height: spec.height,
            rotation_deg: 0,
            material: spec.default_material,
            locked: false,
            visible: true,
          },
          g,
        );
        const clear = checkFurnitureDoorwayClearance(clamped, g);
        if (clear.ok) {
          chosen = clamped;
          break;
        }
        if (clear.reason) lastReason = clear.reason;
      }
      if (!chosen) {
        toast.error(lastReason);
        return;
      }
      const room = findRoomAtPoint(interiorDesign.rooms, useFloor, chosen.x_m, chosen.z_m);
      mutateInterior((d) => {
        d.elements.push({ ...chosen, room_id: room?.id ?? activeRoom?.id ?? null });
        return d;
      });
      setSelectedInteriorElId(nextId);
      if (room) setSelectedInteriorRoomId(room.id);
      toast.success(`Placed ${spec.label}`);
    },
    [readOnly, interiorDesign, interiorFloorFilter, g, selectedInteriorRoomId, mutateInterior, toast],
  );

  const startInteriorSymbolDrag = useCallback(
    (spec: InteriorSymbolSpec, initialX: number, initialY: number) => {
      if (readOnly || !interiorDesign) return;
      interiorDragCleanupRef.current?.();
      setDraggingInteriorSpec(spec);
      setInteriorDragPreview(null);
      setInteriorDragHud({ tone: "neutral", text: "Drag onto room floor" });
      document.body.style.cursor = "grabbing";

      const targetFloor =
        interiorFloorFilter === "all" ? (g.floors[0]?.index ?? 0) : interiorFloorFilter;
      const floorY = floorBase(g, targetFloor);
      let latestHit: InteriorDragPreviewState | null = null;
      let latestReason: string | undefined;
      let rafId: number | null = null;
      let lastX = initialX;
      let lastY = initialY;

      const updateGhost = (cx: number, cy: number) => {
        if (interiorGhostRef.current) {
          interiorGhostRef.current.style.transform = `translate3d(${cx + 14}px, ${cy + 14}px, 0) rotate(-2deg)`;
        }
      };
      requestAnimationFrame(() => updateGhost(initialX, initialY));

      const evaluate = (cx: number, cy: number) => {
        updateGhost(cx, cy);
        const hit = viewer.current?.raycastInteriorFloor(cx, cy, floorY) ?? null;
        if (!hit) {
          latestHit = null;
          setInteriorDragPreview(null);
          setInteriorDragHud({ tone: "neutral", text: "Drag onto room floor" });
          return;
        }
        const clamped = clampFurnitureInsideBuilding(
          {
            id: "preview",
            symbol_id: spec.id,
            room_id: null,
            floor: targetFloor,
            x_m: hit.x_m,
            z_m: hit.z_m,
            width: spec.width,
            depth: spec.depth,
            height: spec.height,
            rotation_deg: 0,
            material: spec.default_material,
          },
          g,
        );
        const clear = checkFurnitureDoorwayClearance(clamped, g);
        latestReason = clear.reason;
        latestHit = {
          symbol: spec,
          floor: targetFloor,
          x_m: clamped.x_m,
          z_m: clamped.z_m,
          valid: clear.ok,
        };
        setInteriorDragPreview(latestHit);
        setInteriorDragHud(
          clear.ok
            ? {
                tone: "clear",
                text: `F${targetFloor} · X ${clamped.x_m.toFixed(2)} m, Z ${clamped.z_m.toFixed(2)} m`,
              }
            : {
                tone: "blocked",
                text: clear.reason ?? "Blocked by doorway",
              },
        );
      };

      const onMove = (mev: PointerEvent) => {
        lastX = mev.clientX;
        lastY = mev.clientY;
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          evaluate(lastX, lastY);
        });
      };

      const endDrag = (commit: boolean, upEv?: PointerEvent) => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (commit && upEv) evaluate(upEv.clientX, upEv.clientY);
        cleanup();
        setDraggingInteriorSpec(null);
        setInteriorDragPreview(null);

        if (!commit || !latestHit) return;
        if (!latestHit.valid) {
          toast.error(latestReason ?? "Cannot block a doorway");
          return;
        }
        const nextId = `int_${Math.random().toString(36).slice(2, 10)}`;
        const room = findRoomAtPoint(
          interiorDesign.rooms,
          latestHit.floor,
          latestHit.x_m,
          latestHit.z_m,
        );
        mutateInterior((d) => {
          d.elements.push({
            id: nextId,
            symbol_id: spec.id,
            room_id: room?.id ?? null,
            floor: latestHit!.floor,
            x_m: latestHit!.x_m,
            z_m: latestHit!.z_m,
            width: spec.width,
            depth: spec.depth,
            height: spec.height,
            rotation_deg: 0,
            material: spec.default_material,
            locked: false,
            visible: true,
          });
          return d;
        });
        setSelectedInteriorElId(nextId);
        if (room) setSelectedInteriorRoomId(room.id);
        toast.success(`Placed ${spec.label}`);
      };

      const onUp = (ev: PointerEvent) => endDrag(true, ev);
      const onCancel = () => endDrag(false);
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          endDrag(false);
        }
      };
      const cleanup = () => {
        if (rafId !== null) cancelAnimationFrame(rafId);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKey);
        if (interiorDragCleanupRef.current === cleanup) interiorDragCleanupRef.current = null;
        document.body.style.cursor = "";
      };

      interiorDragCleanupRef.current = cleanup;
      window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("pointerup", onUp, { passive: true });
      window.addEventListener("pointercancel", onCancel, { passive: true });
      window.addEventListener("keydown", onKey);
      evaluate(initialX, initialY);
    },
    [readOnly, interiorDesign, interiorFloorFilter, g, mutateInterior, toast],
  );

  const loadComments = useCallback(() => api.comments.list(project.id, e.id).then(setComments).catch(() => {}), [project.id, e.id]);
  useEffect(() => { void loadComments(); }, [loadComments]);

  const mapCopilotMood = (m: CopilotLightingMood): LightingMood => (m === "golden_hour" ? "golden" : m);

  const runCopilot = useCallback(
    async (overridePrompt?: string, confirmedIntent?: DesignIntent) => {
      if (readOnly || copilotLoading) return;
      const text = (overridePrompt ?? copilotPrompt).trim();
      if (text.length < 3) return;
      setCopilotLoading(true);
      const baselineDesign = structuredClone(copilotPreview?.baselineDesign ?? h.design);
      const baselineLighting = copilotPreview?.baselineLighting ?? lighting;
      try {
        const res = await api.elevations.copilot(e.id, {
          prompt: text,
          current_design: baselineDesign,
          facade_scope: copilotScope,
          budget: copilotBudget,
          budget_tier: copilotBudget,
          creativity_level: copilotCreativity,
          confirmed_intent: confirmedIntent,
        });
        setParsedIntentState(null);
        setRecentPrompts((prev) => pushRecentCopilotPrompt(prev, text));
        setCopilotPreview({
          baselineDesign,
          baselineLighting,
          proposal: res,
          comparingBefore: false,
        });
        if (res.lighting_mood) {
          setLighting(LIGHTING_MOODS[mapCopilotMood(res.lighting_mood)].state);
        } else {
          setLighting(baselineLighting);
        }
        setContextMenu(null);
      } catch (err) {
        toast.error(errorMessage(err));
      } finally {
        setCopilotLoading(false);
      }
    },
    [readOnly, copilotLoading, copilotPrompt, copilotPreview, h.design, lighting, e.id, copilotScope, copilotBudget, copilotCreativity, toast],
  );

  const parseCopilotOnly = useCallback(async () => {
    if (readOnly || copilotParsing || copilotPrompt.trim().length < 3) return;
    setCopilotParsing(true);
    try {
      const parsed = await api.elevations.parseCopilotIntent(e.id, {
        prompt: copilotPrompt.trim(),
        facade_scope: copilotScope,
        budget_tier: copilotBudget,
      });
      setParsedIntentState({ intent: parsed.understood_intent, source: parsed.intent_source });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCopilotParsing(false);
    }
  }, [readOnly, copilotParsing, copilotPrompt, e.id, copilotScope, copilotBudget, toast]);

  const keepCopilot = useCallback(() => {
    if (!copilotPreview) return;
    const { proposal } = copilotPreview;
    h.apply((s) => applyCopilotKeep(s, proposal));
    if (selected && !proposal.proposed_design.elements.some((el) => el.id === selected)) {
      setSelected(null);
    }
    setCopilotPreview(null);
    toast.success(
      proposal.source === "style_transfer"
        ? "Style DNA applied · Ctrl+Z to undo"
        : "AI design applied · Ctrl+Z to undo",
    );
  }, [copilotPreview, h, selected, toast]);

  const applyStyleTransferPreview = useCallback(
    (res: StyleTransferResponse) => {
      if (readOnly) return;
      const baselineDesign = structuredClone(copilotPreview?.baselineDesign ?? h.design);
      const baselineLighting = copilotPreview?.baselineLighting ?? lighting;
      const proposal = styleTransferToPreviewProposal(res);
      setCopilotPreview({
        baselineDesign,
        baselineLighting,
        proposal,
        comparingBefore: false,
      });
      if (res.lighting_mood) {
        setLighting(LIGHTING_MOODS[mapCopilotMood(res.lighting_mood)].state);
      }
      setContextMenu(null);
    },
    [readOnly, copilotPreview, h.design, lighting],
  );

  const discardCopilot = useCallback(() => {
    if (!copilotPreview) return;
    setLighting(copilotPreview.baselineLighting);
    setCopilotPreview(null);
  }, [copilotPreview]);

  const captureCleanMaps = useCallback(async (): Promise<{
    snapshotDataUrl: string;
    depthImageBase64: string | null;
    normalImageBase64: string | null;
  } | null> => {
    if (viewerFallback || !viewer.current || !viewerReady) {
      if (viewerFallback) {
        const fallbackUrl = await renderFacade2DSnapshotDataUrl(g, shownDesign, materials, view, lighting);
        if (fallbackUrl) {
          setPhotorealSnapshot(fallbackUrl);
          setPhotorealDepthMap(null);
          setPhotorealNormalMap(null);
          return { snapshotDataUrl: fallbackUrl, depthImageBase64: null, normalImageBase64: null };
        }
      }
      toast.error("The 3D view is still loading — try again in a moment");
      return null;
    }
    const prevSelected = selected;
    if (prevSelected) {
      setSelected(null);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    try {
      const maps = await viewer.current.captureConditioningMaps();
      setPhotorealSnapshot(maps.snapshotDataUrl);
      setPhotorealDepthMap(maps.depthImageBase64);
      setPhotorealNormalMap(maps.normalImageBase64);
      return maps;
    } catch (err) {
      toast.error(errorMessage(err));
      return null;
    } finally {
      if (prevSelected) setSelected(prevSelected);
    }
  }, [viewerFallback, viewerReady, selected, toast, g, shownDesign, materials, view, lighting]);

  const captureCleanSnapshotDataUrl = useCallback(async (): Promise<string | null> => {
    const maps = await captureCleanMaps();
    return maps?.snapshotDataUrl ?? null;
  }, [captureCleanMaps]);

  const openPhotorealStudio = useCallback(async () => {
    if (photorealCapturing) return;
    setPhotorealCapturing(true);
    try {
      const url = await captureCleanSnapshotDataUrl();
      if (url) setPhotorealOpen(true);
    } finally {
      setPhotorealCapturing(false);
    }
  }, [photorealCapturing, captureCleanSnapshotDataUrl]);

  const triggerSettle = useCallback((id: string) => {
    setSettlingElementId(id);
    if (settleTimeoutRef.current) clearTimeout(settleTimeoutRef.current);
    settleTimeoutRef.current = setTimeout(() => {
      setSettlingElementId((cur) => (cur === id ? null : cur));
    }, 220);
  }, []);

  const duplicateElement = useCallback(
    (elementId: string) => {
      if (readOnly) return;
      const nextId = newElementId();
      const check = duplicateElementIntoClearStrip(g, h.design, elementId, nextId);
      if (!check.duplicated) {
        toast.error(check.reason ?? "No clear facade strip available for duplicate");
        return;
      }
      h.set((d) => duplicateElementIntoClearStrip(g, d, elementId, nextId).design);
      setSelected(nextId);
      setTab("elements");
      setContextMenu(null);
      triggerSettle(nextId);
    },
    [readOnly, g, h, toast, triggerSettle],
  );

  const toggleElementVisible = useCallback(
    (elementId: string) => {
      if (readOnly) return;
      h.set((d) => {
        const target = d.elements.find((x) => x.id === elementId);
        if (target) target.visible = target.visible === false;
        return d;
      });
      setContextMenu(null);
    },
    [readOnly, h],
  );

  const toggleElementLock = useCallback(
    (elementId: string) => {
      if (readOnly) return;
      h.set((d) => {
        const target = d.elements.find((x) => x.id === elementId);
        if (target) target.locked = !target.locked;
        return d;
      });
      setContextMenu(null);
    },
    [readOnly, h],
  );

  const centerElement = useCallback(
    (elementId: string) => {
      if (readOnly) return;
      const target = h.design.elements.find((x) => x.id === elementId);
      if (!target) return;
      if (target.locked) {
        toast.info("Element is locked — unlock to move");
        setContextMenu(null);
        return;
      }
      const res = centerElementOnWall(g, target);
      if (!res.valid) {
        toast.error(res.reason ?? "No clearance near wall center");
        setContextMenu(null);
        return;
      }
      h.set((d) => {
        const idx = d.elements.findIndex((x) => x.id === elementId);
        if (idx >= 0) d.elements[idx] = res.element;
        return d;
      });
      setContextMenu(null);
      triggerSettle(elementId);
    },
    [readOnly, g, h, toast, triggerSettle],
  );

  const deleteElement = useCallback(
    (elementId: string) => {
      if (readOnly) return;
      const target = h.design.elements.find((x) => x.id === elementId);
      if (!target) return;
      if (target.locked) {
        toast.info("Element is locked — unlock to delete");
        setContextMenu(null);
        return;
      }
      h.set((d) => deleteUnlockedElement(d, elementId).design);
      setSelected((cur) => (cur === elementId ? null : cur));
      setContextMenu(null);
      const label = ELEMENT_LABEL[target.type] ?? target.type;
      toast.success(`Deleted ${label}`, {
        action: { label: "Undo", onClick: () => h.undo() },
        durationMs: 6000,
      });
    },
    [readOnly, h, toast],
  );

  const dropElementToTrash = useCallback(
    (baseline: ElevationDesign, origEl: DesignElement) => {
      if (readOnly) return;
      if (origEl.locked) {
        h.preview(() => structuredClone(baseline));
        toast.info("Element is locked — unlock to delete");
        return;
      }
      h.applyAndCommitFrom(baseline, (d) => deleteUnlockedElement(d, origEl.id).design);
      setSelected((cur) => (cur === origEl.id ? null : cur));
      setContextMenu(null);
      const label = ELEMENT_LABEL[origEl.type] ?? origEl.type;
      toast.success(`Deleted ${label}`, {
        action: { label: "Undo", onClick: () => h.undo() },
        durationMs: 6000,
      });
    },
    [readOnly, h, toast],
  );

  const clearCurrentFacade = useCallback(() => {
    if (readOnly) return;
    const preview = clearFacadeUnlockedElements(h.design, elementFacadeFilter);
    if (preview.removed.length === 0) {
      if (preview.skippedLockedCount > 0) {
        toast.info("All matching elements are locked — unlock to clear");
      }
      setClearConfirmOpen(false);
      return;
    }
    const removedIds = new Set(preview.removed.map((x) => x.id));
    h.set((d) => clearFacadeUnlockedElements(d, elementFacadeFilter).design);
    setSelected((cur) => (cur && removedIds.has(cur) ? null : cur));
    setClearConfirmOpen(false);
    setContextMenu(null);
    const count = preview.removed.length;
    const scopeLabel = elementFacadeFilter === "all" ? "all facades" : elementFacadeFilter;
    toast.success(`Cleared ${count} element${count === 1 ? "" : "s"} on ${scopeLabel}`, {
      action: { label: "Undo", onClick: () => h.undo() },
      durationMs: 6000,
    });
  }, [readOnly, h, elementFacadeFilter, toast]);

  // Close right-click context menu when clicking outside.
  useEffect(() => {
    if (!contextMenu) return;
    const onOutside = (ev: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(ev.target as Node)) {
        setContextMenu(null);
      }
    };
    window.addEventListener("pointerdown", onOutside, true);
    return () => window.removeEventListener("pointerdown", onOutside, true);
  }, [contextMenu]);

  // Keyboard shortcuts: Delete/Backspace, Ctrl+D, Escape, Undo/Redo (input-safe).
  useEffect(() => {
    if (readOnly) return;
    const onKey = (ev: KeyboardEvent) => {
      const targetEl = ev.target as HTMLElement | null;
      if (targetEl?.closest("input,textarea,select,[contenteditable='true'],[contenteditable='']") || targetEl?.isContentEditable) return;

      const keyLower = ev.key.toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && keyLower === "z") {
        ev.preventDefault();
        setContextMenu(null);
        if (ev.shiftKey) {
          if (viewMode === "inside") redoInterior();
          else h.redo();
        } else {
          if (viewMode === "inside") undoInterior();
          else h.undo();
        }
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && keyLower === "y") {
        ev.preventDefault();
        setContextMenu(null);
        if (viewMode === "inside") redoInterior();
        else h.redo();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && keyLower === "d") {
        if (viewMode === "inside" && selectedInteriorEl) {
          ev.preventDefault();
          duplicateInteriorElement(selectedInteriorEl.id);
        } else if (selectedEl) {
          ev.preventDefault();
          duplicateElement(selectedEl.id);
        }
        return;
      }
      if (ev.key === "Delete" || ev.key === "Backspace") {
        if (viewMode === "inside" && selectedInteriorEl) {
          ev.preventDefault();
          deleteInteriorElement(selectedInteriorEl.id);
        } else if (selectedEl) {
          ev.preventDefault();
          deleteElement(selectedEl.id);
        }
        return;
      }
      if (ev.key === "Escape") {
        if (contextMenu) {
          ev.preventDefault();
          setContextMenu(null);
        } else if (copilotPreview) {
          ev.preventDefault();
          discardCopilot();
        } else if (clearConfirmOpen) {
          ev.preventDefault();
          setClearConfirmOpen(false);
        } else if (selectedInteriorElId) {
          ev.preventDefault();
          setSelectedInteriorElId(null);
        } else if (selected && !draggingSpec) {
          ev.preventDefault();
          setSelected(null);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readOnly, viewMode, h, undoInterior, redoInterior, selectedEl, selectedInteriorEl, selectedInteriorElId, selected, contextMenu, copilotPreview, discardCopilot, clearConfirmOpen, draggingSpec, duplicateElement, deleteElement, duplicateInteriorElement, deleteInteriorElement]);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Create a thumbnail automatically for versions that do not have one yet.
  useEffect(() => {
    if (!canEdit || e.current_version?.has_snapshot) return;
    const t = setTimeout(async () => {
      try {
        const blob = await viewer.current?.capture(1);
        if (blob) await api.elevations.uploadSnapshot(e.current_version!.id, blob);
      } catch { /* thumbnail is best-effort */ }
    }, 2500);
    return () => clearTimeout(t);
  }, [canEdit, e.current_version]);

  async function save() {
    if (problems.length) return toast.error("Resolve the design problems first");
    setBusy("save");
    try {
      const v = await api.elevations.saveVersion(e.id, h.design, summary.trim(), resolves || undefined);
      try {
        const blob = await viewer.current?.capture(1);
        if (blob) await api.elevations.uploadSnapshot(v.id, blob);
      } catch { /* non-fatal */ }
      setSaveOpen(false);
      setSummary("");
      setResolves("");
      await reload();
      await loadComments();
      toast.success(`Saved version ${v.version_number}`);
      void reloadProject();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function exportImage(scale: number) {
    if (!viewer.current || !viewerReady) return toast.error("The 3D view is still loading — try again in a moment");
    setBusy(`img${scale}`);
    try {
      const blob = await viewer.current.capture(scale);
      downloadBlob(blob, `${e.name.replace(/[^\w-]+/g, "_")}_v${e.current_version?.version_number}_${view}${scale > 1 ? `@${scale}x` : ""}.png`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function aiRender() {
    setBusy("ai");
    try {
      const cur = e.current_version!;
      if (!cur.has_snapshot) {
        const blob = await viewer.current!.capture(1);
        await api.elevations.uploadSnapshot(cur.id, blob);
      }
      const job = await api.elevations.conceptRender(cur.id);
      toast.info("AI concept render started — this can take up to a minute");
      const done = await api.jobs.wait(job.id);
      if (done.status === "succeeded") { toast.success("AI concept preview ready"); await reload(); }
      else toast.error(done.error ?? "Rendering failed");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    if (!glbMenuOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      if (glbMenuRef.current && !glbMenuRef.current.contains(ev.target as Node)) setGlbMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [glbMenuOpen]);

  const act = async (k: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(k);
    try { await fn(); toast.success(ok); await reload(); void reloadProject(); } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(null); }
  };

  async function exportAllViews() {
    if (!viewer.current || !viewerReady) return toast.error("The 3D view is still loading — try again in a moment");
    setBusy("allviews");
    const prevView = view;
    try {
      for (const { v, label } of VIEWS.filter((x) => x.v !== "top")) {
        viewer.current.setView(v);
        await new Promise((r) => setTimeout(r, 120));
        const blob = await viewer.current.capture(1);
        downloadBlob(blob, `${e.name.replace(/[^\w-]+/g, "_")}_v${e.current_version?.version_number}_${label.toLowerCase()}.png`);
      }
      toast.success("Exported Perspective, Front, Rear, Left & Right views");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      viewer.current.setView(prevView);
      setBusy(null);
    }
  }

  async function exportGlb(mode: GlbExportMode) {
    if (busy === "glb") return;
    setBusy("glb");
    try {
      const shownVer = viewingVersion
        ? detail.versions.find((v) => v.id === viewingVersion)?.version_number
        : e.current_version?.version_number;
      const hs = structureToHomeScene(
        g,
        {
          projectId: project.id,
          projectName: project.name,
          versionId: detail.structure.id,
          versionNumber: detail.structure.version_number,
        },
        mode === "combined" ? shownDesign : null,
      );
      const res = await exportElevationToGlb({
        homeScene: hs,
        geometry: g,
        design: shownDesign,
        materials,
        mode,
        includeHidden: includeHiddenGlb,
        projectName: project.name,
        elevationName: e.name,
        versionNumber: shownVer ?? detail.structure.version_number,
      });
      downloadBlob(res.blob, res.filename);
      setGlbMenuOpen(false);
      toast.success(
        `Exported ${(res.summary.byteLength / 1024).toFixed(1)} KB · ${res.summary.meshCount} meshes (${mode === "combined" ? "Structure + ElevationDesign" : "Structure only"})`,
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function exportCadFormat(format: "obj" | "stl" | "dxf" | "dxf-3d" | "svg-elevation" | "svg-section") {
    if (busy === "cad") return;
    setBusy("cad");
    try {
      const shownVer = viewingVersion
        ? detail.versions.find((v) => v.id === viewingVersion)?.version_number
        : e.current_version?.version_number;
      const hs = structureToHomeScene(
        g,
        {
          projectId: project.id,
          projectName: project.name,
          versionId: detail.structure.id,
          versionNumber: detail.structure.version_number,
        },
        shownDesign,
      );
      const baseOpts = {
        homeScene: hs,
        geometry: g,
        design: shownDesign,
        materials,
        mode: "combined" as const,
        includeHidden: includeHiddenGlb,
        projectName: project.name,
        elevationName: e.name,
        versionNumber: shownVer ?? detail.structure.version_number,
      };
      const activeCadView: CadView =
        view === "back" ? "rear" : view === "left" || view === "right" || view === "top" ? view : "front";
      const result =
        format === "obj"
          ? exportElevationToObj(baseOpts)
          : format === "stl"
            ? exportElevationToStl(baseOpts)
            : format === "dxf"
              ? exportElevationToDxf({ ...baseOpts, view: activeCadView })
              : format === "dxf-3d"
                ? exportElevationToDxf({ ...baseOpts, view: "3d" })
                : format === "svg-section"
                  ? exportElevationToSvg({ ...baseOpts, view: "section" })
                  : exportElevationToSvg({ ...baseOpts, view: activeCadView });

      const blobUrl = URL.createObjectURL(result.blob);
      try {
        await downloadUrl(blobUrl, result.filename);
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
      setGlbMenuOpen(false);
      toast.success(`Exported ${result.filename}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function duplicateDesign() {
    setBusy("dup");
    try {
      const copy = await api.elevations.duplicate(e.id);
      toast.success(`Duplicated as “${copy.name}”`);
      router.push(`/projects/${project.id}/elevations/${copy.id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (settleTimeoutRef.current) clearTimeout(settleTimeoutRef.current);
      document.body.style.cursor = "";
    };
  }, []);

  const addElement = (typeOrSpec: ElementType | SymbolSpec) => {
    const spec = typeof typeOrSpec === "string" ? findSymbolSpec(typeOrSpec) : typeOrSpec;
    const targetFacade: Facade = elementFacadeFilter === "all" ? "front" : elementFacadeFilter;
    const L = facadeLength(g, targetFacade);
    const top = wallHeight(g);
    const chosenFloor = elementFloorFilter !== "all" ? Number(elementFloorFilter) : (g.floors.length > 1 ? 1 : 0);
    const y0 = floorBase(g, Math.min(chosenFloor, g.floors.length - 1));
    const defaults: Partial<Record<ElementType, Partial<DesignElement>>> = {
      vertical_fins: { x: L * 0.1, width: 1.5, y: y0, height: Math.max(1.2, top - y0), depth: 0.25, count: 6, spacing_m: 0.25, rotation_deg: 0, material: "metal_bronze_anodised" },
      horizontal_louvers: { x: L * 0.1, width: 1.5, y: y0 + 0.9, height: 1.2, depth: 0.14, count: 8, spacing_m: 0.16, material: "cladding_wpc_teak" },
      cladding_panel: { x: 0.2, width: 0.8, y: g.plinth_height, height: top - g.plinth_height, depth: 0.08, surface_treatment: "recessed", material: "stone_slate_stack" },
      feature_wall: { x: 0.2, width: 1.0, y: g.plinth_height, height: top - g.plinth_height, depth: 0.14, surface_treatment: "ribbed", material: "panel_fluted_charcoal" },
      frame_box: { x: L * 0.3, width: 2, y: y0 + 0.6, height: 1.8, depth: 0.35, frame_thickness: 0.14, material: h.design.zones.accent },
      arched_portal: { x: Math.max(0.2, L * 0.3), width: spec.defaultSize.width, y: g.plinth_height, height: spec.defaultSize.height, depth: spec.defaultSize.depth, variant: "portal", material: spec.defaultMaterial },
      canopy: { x: L * 0.35, width: 2, y: g.plinth_height + 2.4, height: 0.12, depth: 0.9, bracket_style: "cantilever", material: h.design.zones.trim },
      jaali_screen: { x: 0.3, width: 1.2, y: y0, height: Math.max(1.2, top - y0), depth: 0.12, lattice_density: 1.0, frame_thickness: 0.08, material: "tile_terracotta_jaali" },
      cnc_screen: { x: 0.3, width: spec.defaultSize.width, y: y0, height: Math.max(1.2, top - y0), depth: 0.12, lattice_density: 1.0, frame_thickness: 0.05, material: spec.defaultMaterial },
      sloped_chajja: { x: L * 0.28, width: spec.defaultSize.width, y: y0 + 2.1, height: spec.defaultSize.height, depth: spec.defaultSize.depth, material: h.design.zones.trim },
      pilaster: { x: 0, width: 0.35, y: g.plinth_height, height: top - g.plinth_height, depth: 0.12, material: h.design.zones.trim },
      corner_pilaster: { x: 0, width: spec.defaultSize.width, y: g.plinth_height, height: top - g.plinth_height, depth: spec.defaultSize.depth, material: spec.defaultMaterial },
      green_wall: { x: 0.3, width: spec.defaultSize.width, y: g.plinth_height + 0.2, height: Math.min(spec.defaultSize.height, Math.max(0.6, top - g.plinth_height - 0.3)), depth: spec.defaultSize.depth, frame_thickness: 0.055, material: spec.defaultMaterial },
      band: { x: 0, width: L, y: y0 - 0.2, height: 0.2, depth: 0.06, material: h.design.zones.accent },
      cornice: { x: 0, width: L, y: top + (g.roof.type === "flat" ? g.roof.parapet_height : 0) - 0.22, height: 0.22, depth: 0.3, material: h.design.zones.trim },
      pergola: { x: 0.3, width: Math.min(3, L - 0.6), y: top, height: 2.4, depth: 2.6, count: 8, bracket_style: "cantilever", material: "wood_teak" },
      planter_box: { x: 0.3, width: spec.defaultSize.width, y: g.plinth_height, height: spec.defaultSize.height, depth: spec.defaultSize.depth, material: spec.id === "balcony_planter" ? spec.defaultMaterial : h.design.zones.plinth },
      exterior_light: { x: 0.4, width: 0.16, y: g.plinth_height + 1.8, height: 0.34, depth: 0.1, material: h.design.zones.window_frames },
      wall_sconce: { x: 0.5, width: spec.defaultSize.width, y: g.plinth_height + 1.75, height: spec.defaultSize.height, depth: spec.defaultSize.depth, material: spec.defaultMaterial },
      nameplate_plaque: { x: 0.5, width: spec.defaultSize.width, y: g.plinth_height + 1.4, height: spec.defaultSize.height, depth: spec.defaultSize.depth, material: spec.defaultMaterial },
      parapet_decor: { x: 0.4, width: Math.max(1.2, L - 0.8), y: top + (g.roof.parapet_height ?? 0.9) - 0.05, height: 0.55, depth: 0.14, count: 10, material: h.design.zones.accent },
      compound_wall_gate: { x: 0, width: Math.min(spec.defaultSize.width, L), y: 0, height: spec.defaultSize.height, depth: spec.defaultSize.depth, material: spec.defaultMaterial },
      parking_pergola: { x: 0.2, width: Math.min(spec.defaultSize.width, L - 0.4), y: g.plinth_height, height: spec.defaultSize.height, depth: spec.defaultSize.depth, count: 7, bracket_style: "cantilever", material: spec.defaultMaterial },
      rooftop_solar_array: { x: Math.max(0.2, (L - Math.min(spec.defaultSize.width, L - 0.4)) / 2), width: Math.min(spec.defaultSize.width, L - 0.4), y: top + (g.roof.parapet_height ?? 0.9), height: spec.defaultSize.height, depth: spec.defaultSize.depth, count: 6, material: spec.defaultMaterial },
      water_tank_screen: { x: Math.max(0.2, L - Math.min(spec.defaultSize.width, L - 0.4) - 0.3), width: Math.min(spec.defaultSize.width, L - 0.4), y: top, height: spec.defaultSize.height, depth: spec.defaultSize.depth, count: 8, material: spec.defaultMaterial },
      ac_louver_screen: { x: 0.35, width: spec.defaultSize.width, y: y0 + 1.4, height: spec.defaultSize.height, depth: spec.defaultSize.depth, count: 6, material: spec.defaultMaterial },
      balcony_planter_greens: { x: Math.max(0.2, L * 0.22), width: Math.min(spec.defaultSize.width, L * 0.55), y: y0 + 0.05, height: spec.defaultSize.height, depth: spec.defaultSize.depth, material: spec.defaultMaterial },
      gate_pillar_lamp: { x: 0.4, width: spec.defaultSize.width, y: g.plinth_height + 1.15, height: spec.defaultSize.height, depth: spec.defaultSize.depth, material: spec.defaultMaterial },
    };
    const id = newElementId();
    const baseDraft = buildDraftElementFromSpec(spec, h.design, targetFacade, 0.2, y0, elementFloorFilter === "all" ? null : Number(elementFloorFilter), id);
    const draftEl: DesignElement = {
      ...baseDraft,
      ...(defaults[spec.type] ?? {}),
      ...(spec.preset ?? {}),
      id,
      facade: targetFacade,
      floor: elementFloorFilter === "all" ? null : Number(elementFloorFilter),
      visible: true,
    };
    const safeEl = clampElementToClearance(g, draftEl);
    h.set((d) => {
      d.elements.push(safeEl);
      return d;
    });
    setSelected(id);
    setTab("elements");
  };

  const startSymbolDrag = (spec: SymbolSpec, initialX: number, initialY: number) => {
    if (readOnly) return;
    dragCleanupRef.current?.();
    setDraggingSpec(spec);
    setDragPreview(null);
    setDragHud({ tone: "neutral", text: "Drag onto building facade" });
    document.body.style.cursor = "grabbing";

    const capFac = (f: string) => f.charAt(0).toUpperCase() + f.slice(1);
    let latestPlacement: DropPlacementResult | null = null;
    let rafId: number | null = null;
    let lastClientX = initialX;
    let lastClientY = initialY;
    let lastAlt = false;

    const updateGhostPos = (cx: number, cy: number) => {
      if (ghostElRef.current) {
        ghostElRef.current.style.transform = `translate3d(${cx + 14}px, ${cy + 14}px, 0) rotate(-2deg)`;
      }
    };
    requestAnimationFrame(() => updateGhostPos(initialX, initialY));

    const evaluateHit = (cx: number, cy: number, altKey: boolean) => {
      updateGhostPos(cx, cy);
      const hit = viewer.current?.raycastFacade(cx, cy) ?? null;
      if (!hit) {
        latestPlacement = null;
        setDragPreview(null);
        setDragHud({ tone: "neutral", text: "Drag onto building facade" });
        return;
      }
      const res = computeDropPlacement(g, h.design, spec, hit, {
        id: "drag_preview",
        disableGridSnap: altKey,
      });
      latestPlacement = res;
      setDragPreview({
        element: res.element,
        status: res.status,
        guides: res.guides,
        reason: res.reason,
      });
      if (res.status === "clear") {
        setDragHud({
          tone: "clear",
          text: `${capFac(res.element.facade)} · X ${res.element.x.toFixed(2)} m, Y ${res.element.y.toFixed(2)} m`,
        });
      } else if (res.status === "snapped_clear") {
        setDragHud({
          tone: "warn",
          text: "Overlaps opening · will snap clear",
        });
      } else {
        setDragHud({
          tone: "blocked",
          text: "No clearance",
        });
      }
    };

    const onMove = (mev: PointerEvent) => {
      lastClientX = mev.clientX;
      lastClientY = mev.clientY;
      lastAlt = mev.altKey;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        evaluateHit(lastClientX, lastClientY, lastAlt);
      });
    };

    const endDrag = (commit: boolean, upEv?: PointerEvent) => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (commit && upEv) {
        evaluateHit(upEv.clientX, upEv.clientY, upEv.altKey);
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;

      document.body.style.cursor = "";
      setDraggingSpec(null);
      setDragPreview(null);

      if (!commit || !latestPlacement) return;
      if (latestPlacement.status === "blocked") {
        toast.error("No clearance for this symbol here");
        return;
      }
      const placedId = newElementId();
      const committed: DesignElement = { ...latestPlacement.element, id: placedId };
      h.set((d) => {
        d.elements.push(committed);
        return d;
      });
      setSelected(placedId);
      setTab("elements");
      triggerSettle(placedId);
      if (latestPlacement.status === "snapped_clear") {
        toast.info("Snapped clear of window opening");
      }
    };

    const onUp = (ev: PointerEvent) => endDrag(true, ev);
    const onCancel = () => endDrag(false);
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        endDrag(false);
      }
    };
    const cleanup = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.cursor = "";
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onCancel, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    evaluateHit(initialX, initialY, false);
  };

  const handle3DSelect = (id: string | null) => {
    setContextMenu(null);
    setSelected(id);
    if (!id) return;
    if (id === "zone:roof" || id === "zone:parapet") {
      setTab("roof");
      sideScrollRef.current?.scrollTo({ top: id === "zone:parapet" ? 260 : 0, behavior: "smooth" });
      return;
    }
    if (id.startsWith("surface:")) {
      const [, fac, zone] = id.split(":");
      if (fac === "front" || fac === "rear" || fac === "left" || fac === "right") {
        setFacadeScope(fac);
      }
      setTab("materials");
      setTimeout(() => {
        const node = sideScrollRef.current?.querySelector(`[data-zone="${zone}"]`);
        node?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 40);
      return;
    }
    setTab("elements");
    sideScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const effRoofProfile: RoofType = shownDesign.roof_override?.profile ?? g.roof.type;
  const effPitch = shownDesign.roof_override?.pitch_deg ?? (g.roof.pitch_deg > 0 ? g.roof.pitch_deg : 22);
  const effOverhang = shownDesign.roof_override?.overhang_m ?? g.roof.overhang;
  const effParapetStyle: ParapetStyle = shownDesign.parapet_config?.style ?? "solid";
  const effParapetHeight = shownDesign.parapet_config?.height_m ?? g.roof.parapet_height;
  const effCopingCap = shownDesign.parapet_config?.coping_cap ?? true;

  const updateRoofOverride = (patch: Partial<RoofOverride>, mode: "set" | "preview" = "set") => {
    const fn = (d: ElevationDesign) => {
      d.roof_override = {
        profile: effRoofProfile,
        pitch_deg: effPitch,
        overhang_m: effOverhang,
        ridge_trim: true,
        ...(d.roof_override ?? {}),
        ...patch,
      };
      return d;
    };
    if (mode === "preview") h.preview(fn);
    else h.set(fn);
  };

  const updateParapetConfig = (patch: Partial<ParapetConfig>, mode: "set" | "preview" = "set") => {
    const fn = (d: ElevationDesign) => {
      d.parapet_config = {
        style: effParapetStyle,
        height_m: effParapetHeight,
        coping_cap: effCopingCap,
        ...(d.parapet_config ?? {}),
        ...patch,
      };
      if (patch.terrace_railing_style) {
        d.balcony_style = patch.terrace_railing_style;
      }
      return d;
    };
    if (mode === "preview") h.preview(fn);
    else h.set(fn);
  };

  const roofMats = materials.filter((m) => ["roofing", "concrete", "metal"].includes(m.category));
  const trimMats = materials.filter((m) => ["metal", "wood", "stone", "paint", "concrete"].includes(m.category));
  const railMats = materials.filter((m) => ["glass", "metal", "tile", "wood"].includes(m.category));

  const filteredElements = h.design.elements.filter((el) => {
    if (elementFacadeFilter !== "all" && el.facade !== elementFacadeFilter) return false;
    if (elementFloorFilter !== "all" && el.floor !== Number(elementFloorFilter)) return false;
    return true;
  });

  const facadeElements = h.design.elements.filter((el) => elementFacadeFilter === "all" || el.facade === elementFacadeFilter);
  const clearableFacadeCount = facadeElements.filter((el) => !el.locked).length;
  const lockedFacadeCount = facadeElements.length - clearableFacadeCount;
  const facadeCapLabel = elementFacadeFilter === "all" ? "Facade" : elementFacadeFilter.charAt(0).toUpperCase() + elementFacadeFilter.slice(1);

  const floatingToolbar = !readOnly && !copilotPreview && selectedEl ? (
    <div
      key={selectedEl.id}
      data-testid="floating-3d-toolbar"
      role="toolbar"
      aria-label={`${ELEMENT_LABEL[selectedEl.type] ?? selectedEl.type} quick actions`}
      onPointerDown={(ev) => ev.stopPropagation()}
      className="animate-canva-pop flex items-center gap-0.5 rounded-full border border-beige/70 bg-white/95 px-1.5 py-1 shadow-[0_8px_28px_rgba(34,45,61,0.16)] backdrop-blur-md"
    >
      {selectedEl.locked && (
        <span
          data-testid="floating-toolbar-lock-badge"
          className="mr-0.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
        >
          <Lock className="size-2.5" aria-hidden="true" />
          Locked
        </span>
      )}
      <button
        type="button"
        title="Duplicate (Ctrl+D)"
        aria-label="Duplicate element (Ctrl+D)"
        onClick={() => duplicateElement(selectedEl.id)}
        className="inline-flex size-7 items-center justify-center rounded-full text-charcoal-600 transition-colors hover:bg-mist hover:text-charcoal"
      >
        <Copy className="size-3.5" />
      </button>
      <button
        type="button"
        title={selectedEl.visible === false ? "Show element" : "Hide element"}
        aria-label={selectedEl.visible === false ? "Show element" : "Hide element"}
        onClick={() => toggleElementVisible(selectedEl.id)}
        className="inline-flex size-7 items-center justify-center rounded-full text-charcoal-600 transition-colors hover:bg-mist hover:text-charcoal"
      >
        {selectedEl.visible === false ? <EyeOff className="size-3.5 text-charcoal-400" /> : <Eye className="size-3.5" />}
      </button>
      <button
        type="button"
        title={selectedEl.locked ? "Unlock element" : "Lock element"}
        aria-label={selectedEl.locked ? "Unlock element" : "Lock element"}
        onClick={() => toggleElementLock(selectedEl.id)}
        className={cn(
          "inline-flex size-7 items-center justify-center rounded-full transition-colors",
          selectedEl.locked
            ? "bg-amber-100/80 text-amber-800 hover:bg-amber-200/80"
            : "text-charcoal-600 hover:bg-mist hover:text-charcoal",
        )}
      >
        {selectedEl.locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
      </button>
      <div aria-hidden className="mx-0.5 h-4 w-px bg-line" />
      <button
        type="button"
        title={selectedEl.locked ? "Element is locked — unlock to delete" : "Delete element (Del)"}
        aria-label="Quick delete (Del)"
        disabled={Boolean(selectedEl.locked)}
        onClick={() => deleteElement(selectedEl.id)}
        className="inline-flex size-7 items-center justify-center rounded-full text-charcoal-500 transition-colors hover:bg-red-50 hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-charcoal-500"
      >
        <Trash2 className="size-3.5" />
      </button>
    </div>
  ) : null;

  const ctxEl = contextMenu ? h.design.elements.find((x) => x.id === contextMenu.elementId) ?? null : null;

  const panelTabs: { v: PanelTab; label: string; icon: typeof Palette }[] = [
    { v: "materials", label: "Materials", icon: Palette },
    ...(canEdit ? [{ v: "customize" as const, label: "Customize", icon: Wand2 }] : []),
    ...(canEdit ? [{ v: "elements" as const, label: "Elements", icon: Box }] : []),
    ...(canEdit ? [{ v: "roof" as const, label: "Roof & Parapet", icon: Home }] : []),
    ...(canEdit ? [{ v: "advisor" as const, label: "Advisor", icon: Compass }] : []),
    ...(canEdit ? [{ v: "settings" as const, label: "Lighting & balconies", icon: Sun }] : []),
    { v: "versions", label: "Versions", icon: History },
    { v: "feedback", label: "Feedback", icon: MessageSquare },
    { v: "info", label: "Details", icon: Layers },
  ];

  const selectedSurfaceZone = selected?.startsWith("surface:") ? (selected.split(":")[2] as Zone) : null;
  const activeQuickMood: LightingMood | null =
    (["daylight", "golden", "dusk"] as LightingMood[]).find(
      (m) =>
        LIGHTING_MOODS[m].state.night === lighting.night &&
        Math.abs(LIGHTING_MOODS[m].state.elevation - lighting.elevation) <= 2 &&
        Math.abs(LIGHTING_MOODS[m].state.azimuth - lighting.azimuth) <= 4,
    ) ?? null;

  const openAddDesignPicker = () => {
    setStudioMode("pro");
    setTab("elements");
    setTimeout(() => {
      const picker = document.querySelector<HTMLElement>('[data-testid="architectural-symbol-picker"]');
      picker?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      picker?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    }, 60);
  };

  const openMoreColors = () => {
    setStudioMode("pro");
    setTab("materials");
    sideScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const toggleQuickRoof = () => {
    if (readOnly) return;
    if (effRoofProfile === "flat") {
      h.set((d) => {
        d.roof_override = {
          profile: "gable",
          pitch_deg: effPitch > 8 ? effPitch : 24,
          overhang_m: effOverhang > 0.2 ? effOverhang : 0.45,
          ridge_trim: true,
        };
        const clayRoof = materials.find((m) => m.category === "roofing" && /terracotta|mangalore|clay/i.test(m.name));
        if (clayRoof) d.zones.roof = clayRoof.code;
        return d;
      });
    } else {
      updateRoofOverride({ profile: "flat", pitch_deg: 0 });
    }
  };

  const rotateSelectedEl = (deltaDeg: number) => {
    if (readOnly || !selectedEl || selectedEl.locked) return;
    h.set((d) => {
      const target = d.elements.find((x) => x.id === selectedEl.id);
      if (!target || target.locked) return d;
      const raw = Math.round(((target.rotation_deg ?? 0) + deltaDeg) * 10) / 10;
      target.rotation_deg = raw > 180 ? raw - 360 : raw < -180 ? raw + 360 : raw;
      return d;
    });
  };

  const resizeSelectedEl = (deltaM: number) => {
    if (readOnly || !selectedEl || selectedEl.locked) return;
    h.set((d) => {
      const target = d.elements.find((x) => x.id === selectedEl.id);
      if (!target || target.locked) return d;
      const nextW = Math.round(Math.max(0.25, Math.min(facadeLength(g, target.facade) * 0.8, target.width + deltaM)) * 100) / 100;
      const nextH = Math.round(Math.max(0.2, Math.min(wallHeight(g), target.height + deltaM * 0.8)) * 100) / 100;
      const clamped = clampElementToClearance(g, { ...target, width: nextW, height: nextH });
      Object.assign(target, clamped);
      return d;
    });
  };

  const contextualZoneMats = selectedSurfaceZone
    ? materials.filter((m) => (ZONE_CATEGORIES[selectedSurfaceZone] ?? []).includes(m.category)).slice(0, 5)
    : [];
  const contextualElementMats = selectedEl
    ? materials.filter((m) => ["wood", "stone", "metal", "cladding", "glass", "paint"].includes(m.category)).slice(0, 4)
    : [];

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[224px_minmax(0,1fr)_356px]">
        {/* LEFT PANEL: Style & Colour Configuration + Constraints & Export */}
        <aside className="space-y-3 rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)] xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-charcoal-400">Style & composition</p>
            <p className="mt-1 text-sm font-medium">{slugStyle(e.style)}</p>
            {shownDesign.concept_title && <p className="text-xs text-charcoal-500">{shownDesign.concept_title}</p>}
          </div>

          <div className="rounded-lg bg-mist p-2.5 text-xs">
            <p className="flex items-center gap-1 font-medium text-charcoal">
              <ShieldCheck className="size-3.5 text-success" />
              Sealed structure v{detail.structure.version_number}
            </p>
            <p className="mt-0.5 text-charcoal-500">{g.width} × {g.depth} m · {g.floors.length} floor(s) · {g.openings.length} openings</p>
          </div>

          {!readOnly && (
            <div className="space-y-2 border-t border-line pt-3">
              <p className="text-xs font-semibold text-charcoal-600">Colour palette presets</p>
              <div className="space-y-1.5">
                {COLOUR_PRESETS.map((pr) => (
                  <button key={pr.name} type="button" onClick={() => h.set((d) => { d.palette = { ...(d.palette ?? {}), ...pr.palette }; return d; })}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-line px-2 py-1.5 text-left text-[11px] hover:border-bronze">
                    <span className="truncate font-medium">{pr.name}</span>
                    <span className="flex -space-x-1">
                      {(["walls_primary", "walls_secondary", "accent"] as Zone[]).map((zk) => (
                        <span key={zk} className="size-3.5 rounded-full border border-white" style={{ background: pr.palette[zk] }} />
                      ))}
                    </span>
                  </button>
                ))}
              </div>
              <p className="pt-1 text-xs font-semibold text-charcoal-600">7-zone colour editor</p>
              <div className="grid grid-cols-1 gap-1.5">
                {PALETTE_SLOTS.map(({ key, label }) => {
                  const m = materials.find((x) => x.code === shownDesign.zones[key]);
                  const hex = shownDesign.palette?.[key] ?? m?.color_hex ?? "#cccccc";
                  return (
                    <label key={key} className="flex items-center justify-between rounded-md border border-line px-2 py-1 text-[11px]">
                      <span className="text-charcoal-600">{label}</span>
                      <input type="color" aria-label={`Palette ${label}`} value={hex}
                        onChange={(ev) => h.set((d) => { d.palette = { ...(d.palette ?? {}), [key]: ev.target.value }; return d; })}
                        className="h-5 w-7 cursor-pointer rounded border border-line" />
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {canEdit && (
            <div className="space-y-1.5 border-t border-line pt-3">
              <Button size="sm" variant="secondary" className="w-full justify-start" icon={<RefreshCw className="size-3.5" />} loading={busy === "regen"}
                onClick={() => {
                  const run = () => void act("regen", () => api.elevations.regenerate(e.id), "Regenerated architectural variation");
                  if (h.dirty) {
                    setPendingDiscard({
                      title: "Discard unsaved changes?",
                      message: "You have unsaved design edits. Regenerating a new variant will replace the current workspace state.",
                      confirmLabel: "Regenerate anyway",
                      onConfirm: run,
                    });
                  } else {
                    run();
                  }
                }}>Regenerate variant</Button>
              <Button size="sm" variant="secondary" className="w-full justify-start" icon={<Copy className="size-3.5" />} loading={busy === "dup"}
                onClick={duplicateDesign}>Duplicate design</Button>
              <Button size="sm" variant="secondary" className="w-full justify-start" icon={<Sparkles className="size-3.5" />}
                onClick={() => {
                  setTemplateName(`${e.name} Template`);
                  setTemplateModalOpen(true);
                }}>Save as my template</Button>
            </div>
          )}

          {(canEdit || project.allow_customer_downloads) && (
            <div className="space-y-1.5 border-t border-line pt-3">
              <p className="text-xs font-semibold text-charcoal-600">Professional exports</p>
              <Button size="sm" variant="ghost" className="w-full justify-start" icon={<Camera className="size-3.5" />} loading={busy === "allviews"}
                onClick={exportAllViews}>Export all 5 view PNGs</Button>
              <Button size="sm" variant="ghost" className="w-full justify-start rounded-[var(--radius-btn)] text-xs font-medium text-charcoal-600" icon={<Download className="size-3.5" />} loading={busy === "schedule"}
                onClick={() => void act("schedule", () => downloadUrl(api.elevations.scheduleUrl(e.id), `${e.name.replace(/[^\w-]+/g, "_")}_schedule.json`), "Schedule downloaded")}>
                Download schedule (JSON)
              </Button>
              <Button size="sm" variant="ghost" className="w-full justify-start rounded-[var(--radius-btn)] text-xs font-medium text-charcoal-600" icon={<Download className="size-3.5" />} loading={busy === "pdf"}
                onClick={() => void act("pdf", () => downloadUrl(api.projects.exportPdfUrl(project.id, [e.id]), `${e.name.replace(/[^\w-]+/g, "_")}_presentation.pdf`), "Presentation PDF downloaded")}>
                Presentation PDF
              </Button>
              <Button size="sm" variant="ghost" className="w-full justify-start rounded-[var(--radius-btn)] text-xs font-medium text-charcoal-600" icon={<Download className="size-3.5" />} loading={busy === "cad"}
                onClick={() => void exportCadFormat("svg-elevation")}>
                2D Elevation (SVG)
              </Button>
              <Button size="sm" variant="ghost" className="w-full justify-start rounded-[var(--radius-btn)] text-xs font-medium text-charcoal-600" icon={<Download className="size-3.5" />} loading={busy === "cad"}
                onClick={() => void exportCadFormat("svg-section")}>
                2D Cross-Section (SVG)
              </Button>
              <Button size="sm" variant="ghost" className="w-full justify-start rounded-[var(--radius-btn)] text-xs font-medium text-charcoal-600" icon={<Download className="size-3.5" />} loading={busy === "cad"}
                onClick={() => void exportCadFormat("dxf")}>
                2D CAD Drawing (DXF)
              </Button>
            </div>
          )}
        </aside>

        {/* CENTRE: Large Interactive 3D Elevation Preview */}
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-xl">{e.name}</h2>
                <ElevationStatusBadge status={e.status} />
                {e.shared && canEdit && <Badge tone="bronze">Visible to customer</Badge>}
                {viewingVersion && <Badge tone="info">Viewing v{detail.versions.find((v) => v.id === viewingVersion)?.version_number}</Badge>}
              </div>
              <p className="text-xs text-charcoal-500">{slugStyle(e.style)} · version {e.current_version?.version_number} · built on structure v{detail.structure.version_number}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <IconButton label={e.is_favorite ? "Remove favourite" : "Add to favourites"} onClick={() => act("fav", () => api.elevations.favorite(e.id), e.is_favorite ? "Removed from favourites" : "Added to favourites")}>
                <Heart className={cn("size-4", e.is_favorite && "fill-danger text-danger")} />
              </IconButton>
              <div
                role="group"
                aria-label="Outside or Inside studio view"
                data-testid="studio-view-mode-toggle"
                className="flex rounded-lg border border-bronze/30 bg-beige-100/50 p-0.5 text-xs"
              >
                {(
                  [
                    { v: "outside", label: "Outside (Exterior)" },
                    { v: "inside", label: "Inside (Interior)" },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.v}
                    type="button"
                    aria-pressed={viewMode === mode.v}
                    data-testid={`studio-view-${mode.v}`}
                    onClick={() => switchViewMode(mode.v)}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-medium transition-colors",
                      viewMode === mode.v ? "bg-white text-charcoal shadow-xs" : "text-charcoal-600 hover:text-charcoal",
                    )}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              {canEdit && (
                <div
                  role="group"
                  aria-label="Studio workspace mode"
                  data-testid="studio-mode-toggle"
                  className="flex rounded-lg border border-bronze/25 bg-beige-100/40 p-0.5 text-xs"
                >
                  {(
                    [
                      { v: "simple", label: "Simple Mode" },
                      { v: "pro", label: "Pro Studio" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.v}
                      type="button"
                      aria-pressed={studioMode === m.v}
                      onClick={() => setStudioMode(m.v)}
                      className={cn(
                        "rounded-md px-2.5 py-1 font-medium transition-colors",
                        studioMode === m.v ? "bg-white text-charcoal shadow-xs" : "text-charcoal-600 hover:text-charcoal",
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
              {canEdit && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={photorealCapturing}
                  disabled={(!viewerReady && !viewerFallback) || photorealCapturing}
                  title={
                    !viewerReady && !viewerFallback
                      ? "Waiting for 3D viewport to finish loading"
                      : viewerFallback
                        ? "Render photoreal preview from 2D architectural fallback"
                        : "Render photorealistic view from current 3D angle"
                  }
                  icon={<Sparkles className="size-3.5 text-bronze" />}
                  onClick={() => void openPhotorealStudio()}
                >
                  Photoreal Render
                </Button>
              )}
              {(canEdit || project.allow_customer_downloads) && (
                <div ref={glbMenuRef} className="relative">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={busy === "glb" ? <Loader2 className="size-3.5 animate-spin" /> : <Box className="size-3.5" />}
                    disabled={busy === "glb"}
                    aria-expanded={glbMenuOpen}
                    aria-haspopup="menu"
                    onClick={() => setGlbMenuOpen((open) => !open)}
                  >
                    {busy === "glb" ? "Exporting GLB..." : "Export 3D (.glb)"}
                    <ChevronDown className="ml-1 size-3.5 opacity-70" />
                  </Button>
                  {glbMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Export 3D GLB"
                      className="absolute left-0 z-30 mt-1.5 w-64 rounded-xl border border-line bg-white p-2 text-xs shadow-[var(--shadow-pop)] sm:left-auto sm:right-0"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        disabled={busy === "glb"}
                        onClick={() => void exportGlb("combined")}
                        className="flex w-full items-start justify-between rounded-lg px-2.5 py-2 text-left hover:bg-mist disabled:opacity-50"
                      >
                        <span>
                          <span className="block font-medium text-charcoal">Export Combined (.glb)</span>
                          <span className="text-[11px] text-charcoal-500">Structure + visible ElevationDesign layers</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={busy === "glb"}
                        onClick={() => void exportGlb("structure")}
                        className="flex w-full items-start justify-between rounded-lg px-2.5 py-2 text-left hover:bg-mist disabled:opacity-50"
                      >
                        <span>
                          <span className="block font-medium text-charcoal">Export Structure Only (.glb)</span>
                          <span className="text-[11px] text-charcoal-500">Sealed structural shell only</span>
                        </span>
                      </button>
                      <div className="mt-1 border-t border-line pt-1.5">
                        <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-charcoal-400">
                          Multi-Format &amp; 2D CAD
                        </p>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy === "cad"}
                          onClick={() => void exportCadFormat("obj")}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-mist disabled:opacity-50"
                        >
                          <span className="font-medium text-charcoal">Export Wavefront (.obj)</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy === "cad"}
                          onClick={() => void exportCadFormat("stl")}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-mist disabled:opacity-50"
                        >
                          <span className="font-medium text-charcoal">Export Binary STL (.stl)</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy === "cad"}
                          onClick={() => void exportCadFormat("dxf")}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-mist disabled:opacity-50"
                        >
                          <span className="font-medium text-charcoal">Export 2D CAD (.dxf)</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy === "cad"}
                          onClick={() => void exportCadFormat("dxf-3d")}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-mist disabled:opacity-50"
                        >
                          <span className="font-medium text-charcoal">Export 3D CAD (.dxf)</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy === "cad"}
                          onClick={() => void exportCadFormat("svg-elevation")}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-mist disabled:opacity-50"
                        >
                          <span className="font-medium text-charcoal">2D Elevation (.svg)</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy === "cad"}
                          onClick={() => void exportCadFormat("svg-section")}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-mist disabled:opacity-50"
                        >
                          <span className="font-medium text-charcoal">2D Cross-Section (.svg)</span>
                        </button>
                      </div>
                      <div className="mt-1 border-t border-line px-2 py-2">
                        <Checkbox
                          label="Include hidden modules"
                          checked={includeHiddenGlb}
                          onChange={setIncludeHiddenGlb}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
              {canEdit ? (
                <>
                  {!e.shared && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busy === "share"}
                      disabled={!project.customer_id}
                      title={project.customer_id ? "Share this design option with the customer" : "Assign a customer first"}
                      onClick={() => act("share", () => api.elevations.share(e.id), "Shared with the customer")}
                    >
                      Share with customer
                    </Button>
                  )}
                  {(e.status === "approved" || e.status === "rejected") && <Button size="sm" variant="secondary" loading={busy === "reopen"} onClick={() => act("reopen", () => api.elevations.reopen(e.id), "Design reopened")}>Reopen</Button>}
                  <Button size="sm" icon={<Save className="size-4" />} disabled={!h.dirty || !!viewingVersion} onClick={() => setSaveOpen(true)}>Save version</Button>
                </>
              ) : (
                e.status !== "approved" && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setDecision("modification")}>Request changes</Button>
                    <Button size="sm" variant="secondary" onClick={() => setDecision("rejected")}>Reject</Button>
                    <Button size="sm" variant="accent" icon={<CheckCircle2 className="size-4" />} onClick={() => setDecision("approved")}>Approve design</Button>
                  </>
                )
              )}
            </div>
          </div>

          {!readOnly && viewMode === "outside" && (
            <CopilotBar
              prompt={copilotPrompt}
              onPromptChange={setCopilotPrompt}
              scope={copilotScope}
              onScopeChange={setCopilotScope}
              budgetTier={copilotBudget}
              onBudgetTierChange={setCopilotBudget}
              creativityLevel={copilotCreativity}
              onCreativityLevelChange={setCopilotCreativity}
              loading={copilotLoading}
              parsing={copilotParsing}
              parsedIntentState={parsedIntentState}
              recentPrompts={recentPrompts}
              preview={
                copilotPreview
                  ? { proposal: copilotPreview.proposal, comparingBefore: copilotPreview.comparingBefore }
                  : null
              }
              onGenerate={(p) => void runCopilot(p)}
              onParseIntent={() => void parseCopilotOnly()}
              onGenerateWithIntent={(confirmed) => void runCopilot(copilotPrompt, confirmed)}
              onOpenStyleTransfer={() => setStyleTransferOpen(true)}
              onCompareChange={(comparing) => {
                setCopilotPreview((cur) => {
                  if (!cur) return cur;
                  if (comparing) {
                    setLighting(cur.baselineLighting);
                  } else if (cur.proposal.lighting_mood) {
                    setLighting(LIGHTING_MOODS[mapCopilotMood(cur.proposal.lighting_mood)].state);
                  }
                  return { ...cur, comparingBefore: comparing };
                });
              }}
              onKeep={keepCopilot}
              onDiscard={discardCopilot}
            />
          )}

          {!viewingVersion && viewMode === "outside" && (
            <div
              data-testid="main-quick-edit-dock"
              className="flex flex-wrap items-center justify-between gap-1.5 rounded-[var(--radius-card)] border border-line bg-white px-2.5 py-1.5 shadow-[var(--shadow-card)]"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {!readOnly && (
                  <>
                    <div className="flex items-center gap-1" role="group" aria-label="Quick wall and accent colours">
                      <span className="text-[11px] font-semibold text-charcoal-500">Paint:</span>
                      {QUICK_PAINT_SWATCHES.map((sw) => {
                        const curHex = shownDesign.palette?.[sw.zone];
                        const active = curHex?.toLowerCase() === sw.hex.toLowerCase();
                        return (
                          <button
                            key={sw.label}
                            type="button"
                            title={sw.label}
                            aria-label={sw.label}
                            aria-pressed={active}
                            onClick={() =>
                              h.set((d) => {
                                d.palette = { ...(d.palette ?? {}), [sw.zone]: sw.hex };
                                return d;
                              })
                            }
                            className={cn(
                              "size-4 rounded-full border transition-transform hover:scale-110",
                              active ? "border-charcoal ring-2 ring-bronze/50" : "border-line",
                            )}
                            style={{ background: sw.hex }}
                          />
                        );
                      })}
                      <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" onClick={openMoreColors}>
                        More Colors
                      </Button>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-6 px-2 text-[11px]"
                      icon={<Plus className="size-3 text-bronze" />}
                      onClick={openAddDesignPicker}
                    >
                      + Add Design
                    </Button>
                  </>
                )}
                <div className="flex items-center gap-0.5 rounded-lg bg-mist p-0.5" role="group" aria-label="Quick scene atmosphere">
                  {(["daylight", "golden", "dusk"] as LightingMood[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-label={`Quick atmosphere: ${LIGHTING_MOODS[m].label}`}
                      aria-pressed={activeQuickMood === m}
                      onClick={() => setLighting(LIGHTING_MOODS[m].state)}
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors",
                        activeQuickMood === m ? "bg-white text-charcoal shadow-xs" : "text-charcoal-600 hover:text-charcoal",
                      )}
                    >
                      {LIGHTING_MOODS[m].label}
                    </button>
                  ))}
                </div>
                {!readOnly && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-6 px-2 text-[11px]"
                    aria-label="Toggle roof profile (Flat Parapet / Sloped Roof)"
                    onClick={toggleQuickRoof}
                    icon={<Home className="size-3 text-bronze" />}
                  >
                    {effRoofProfile === "flat" ? "Flat Parapet" : "Sloped Roof"}
                  </Button>
                )}
              </div>

              {canEdit && !viewingVersion && (
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    aria-label="Quick dock undo"
                    disabled={!h.canUndo}
                    onClick={h.undo}
                    icon={<Undo2 className="size-3" />}
                  >
                    Undo
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    aria-label="Quick dock redo"
                    disabled={!h.canRedo}
                    onClick={h.redo}
                    icon={<Redo2 className="size-3" />}
                  >
                    Redo
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-6 px-2 text-[11px]"
                    aria-label="Quick dock photoreal"
                    loading={photorealCapturing}
                    disabled={(!viewerReady && !viewerFallback) || photorealCapturing}
                    onClick={() => void openPhotorealStudio()}
                    icon={<Sparkles className="size-3 text-bronze" />}
                  >
                    Photoreal
                  </Button>
                  <Button
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    aria-label="Quick dock save"
                    disabled={!h.dirty}
                    onClick={() => setSaveOpen(true)}
                    icon={<Save className="size-3" />}
                  >
                    Save
                  </Button>
                </div>
              )}
            </div>
          )}

          {!viewingVersion && viewMode === "inside" && (
            <div
              data-testid="main-quick-edit-dock"
              className="flex flex-wrap items-center justify-between gap-1.5 rounded-[var(--radius-card)] border border-line bg-white px-2.5 py-1.5 shadow-[var(--shadow-card)]"
            >
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-charcoal">
                  <Armchair className="size-3.5 text-bronze" />
                  Inside Dollhouse Cutaway
                </span>
                <div className="flex items-center gap-1 rounded-lg bg-mist p-0.5" data-testid="interior-floor-selector">
                  <button
                    type="button"
                    aria-pressed={interiorFloorFilter === "all"}
                    onClick={() => setInteriorFloorFilter("all")}
                    className={cn(
                      "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                      interiorFloorFilter === "all" ? "bg-white text-charcoal shadow-xs" : "text-charcoal-600 hover:text-charcoal",
                    )}
                  >
                    All Floors
                  </button>
                  {g.floors.map((fl) => (
                    <button
                      key={fl.index}
                      type="button"
                      aria-pressed={interiorFloorFilter === fl.index}
                      onClick={() => setInteriorFloorFilter(fl.index)}
                      className={cn(
                        "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                        interiorFloorFilter === fl.index ? "bg-white text-charcoal shadow-xs" : "text-charcoal-600 hover:text-charcoal",
                      )}
                    >
                      {fl.index === 0 ? "Ground Floor" : `Floor ${fl.index}`}
                    </button>
                  ))}
                </div>
              </div>
              {canEdit && (
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    aria-label="Quick dock undo interior"
                    disabled={interiorHistory.past.length === 0}
                    onClick={undoInterior}
                    icon={<Undo2 className="size-3" />}
                  >
                    Undo
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    aria-label="Quick dock redo interior"
                    disabled={interiorHistory.future.length === 0}
                    onClick={redoInterior}
                    icon={<Redo2 className="size-3" />}
                  >
                    Redo
                  </Button>
                  <Button
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    aria-label="Quick dock save interior"
                    loading={interiorSaving}
                    disabled={!interiorHistory.dirty || interiorSaving}
                    onClick={() => void saveInterior()}
                    icon={<Save className="size-3" />}
                  >
                    Save Interior
                  </Button>
                </div>
              )}
            </div>
          )}

          <div ref={frame} className={cn("relative overflow-hidden rounded-[var(--radius-card)] border border-line bg-mist", fullscreen ? "h-screen rounded-none" : "h-[56vh] min-h-[420px]")}>
            <LazyViewer
              ref={viewer}
              onReadyChange={setViewerReady}
              onFallbackChange={setViewerFallback}
              geometry={g}
              design={rafDesign}
              materials={materials}
              view={view}
              ortho={ortho}
              lighting={lighting}
              onLightingChange={setLighting}
              showMoodBar={!viewingVersion}
              showDimensions={dims}
              viewMode={viewMode}
              interiorDesign={interiorDesign}
              interiorFloorFilter={interiorFloorFilter}
              selectedInteriorElementId={readOnly || viewMode !== "inside" ? null : selectedInteriorElId}
              onSelectInteriorElement={
                readOnly || viewMode !== "inside"
                  ? undefined
                  : (id) => {
                      setSelectedInteriorElId(id);
                      setSelected(null);
                    }
              }
              onSelectInteriorRoom={
                viewMode === "inside" ? (rid) => setSelectedInteriorRoomId(rid) : undefined
              }
              interiorDragPreview={viewMode === "inside" ? interiorDragPreview : null}
              enableZonePicking={!readOnly && !copilotPreview && viewMode === "outside"}
              violationElementIds={violationElementIds}
              selectedElementId={readOnly || copilotPreview || viewMode !== "outside" ? null : selected}
              onSelectElement={readOnly || viewMode !== "outside" ? undefined : handle3DSelect}
              dragPreview={viewMode === "outside" ? dragPreview : null}
              settlingElementId={settlingElementId}
              onPreviewDesignElement={
                readOnly
                  ? undefined
                  : (updatedEl) =>
                      h.preview((d) => {
                        const idx = d.elements.findIndex((x) => x.id === updatedEl.id);
                        if (idx >= 0) d.elements[idx] = updatedEl;
                        return d;
                      })
              }
              onCommitDesignElement={
                readOnly
                  ? undefined
                  : (baseline, finalEl, rescued) => {
                      h.applyAndCommitFrom(baseline, (d) => {
                        const idx = d.elements.findIndex((x) => x.id === finalEl.id);
                        if (idx >= 0) d.elements[idx] = finalEl;
                        return d;
                      });
                      if (rescued) toast.info("Snapped clear of window opening");
                    }
              }
              onRevertDesignElement={
                readOnly
                  ? undefined
                  : (baseline) => h.preview(() => structuredClone(baseline))
              }
              floatingToolbar={floatingToolbar}
              onElementContextMenu={
                readOnly
                  ? undefined
                  : (elementId, clientX, clientY) => {
                      setSelected(elementId);
                      setTab("elements");
                      setContextMenu({ elementId, x: clientX, y: clientY });
                    }
              }
              onCameraInteractStart={() => setContextMenu(null)}
              trashDropZoneRef={trashDropZoneRef}
              onMoveDragStateChange={setMoveDragState}
              onDropToTrash={readOnly ? undefined : dropElementToTrash}
            />
            {!readOnly && (
              <div
                ref={trashDropZoneRef}
                data-testid="trash-drop-zone"
                className={cn(
                  "pointer-events-none absolute bottom-4 left-1/2 z-30 -translate-x-1/2 transition-all duration-200 ease-out",
                  moveDragState ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0",
                )}
              >
                <div
                  className={cn(
                    "flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold shadow-lg backdrop-blur-md transition-all duration-150",
                    moveDragState?.overTrash
                      ? "scale-[1.06] border-[#DC2626] bg-[#DC2626] text-white"
                      : "border-line bg-white/95 text-charcoal-700",
                  )}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                  <span>{moveDragState?.overTrash ? "Release to delete" : "Drop here to delete"}</span>
                </div>
              </div>
            )}
            {/* toolbar */}
            <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start justify-between gap-2">
              <div className="pointer-events-auto flex flex-wrap gap-1 rounded-xl border border-line bg-white/95 p-1 shadow-sm backdrop-blur">
                {VIEWS.map((x) => (
                  <button key={x.v} type="button" onClick={() => { setView(x.v); viewer.current?.setView(x.v); }} aria-pressed={view === x.v}
                    className={cn("rounded-lg px-2 py-1 text-xs font-medium", view === x.v ? "bg-charcoal text-white" : "text-charcoal-500 hover:bg-mist")}>{x.label}</button>
                ))}
              </div>
              <div className="pointer-events-auto flex gap-1 rounded-xl border border-line bg-white/95 p-1 shadow-sm backdrop-blur">
                <IconButton label={ortho ? "Perspective projection" : "Orthographic projection"} onClick={() => setOrtho(!ortho)} className={cn("size-7", ortho && "bg-mist text-charcoal")}><Grid3x3 className="size-4" /></IconButton>
                <IconButton label="Toggle dimensions" onClick={() => setDims(!dims)} className={cn("size-7", dims && "bg-mist text-charcoal")}><Eye className="size-4" /></IconButton>
                <IconButton label="Lighting" onClick={() => setLightPanel(!lightPanel)} className={cn("size-7", lightPanel && "bg-mist text-charcoal")}>{lighting.night ? <Moon className="size-4" /> : <Sun className="size-4" />}</IconButton>
                <IconButton label="Reset camera" onClick={() => { setView("perspective"); viewer.current?.reset(); }} className="size-7"><RotateCcw className="size-4" /></IconButton>
                <IconButton label={fullscreen ? "Exit fullscreen" : "Fullscreen"} className="size-7"
                  onClick={() => (document.fullscreenElement ? document.exitFullscreen() : frame.current?.requestFullscreen?.())}>{fullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}</IconButton>
              </div>
            </div>
            {lightPanel && (
              <div className="absolute right-3 top-14 w-64 space-y-3 rounded-xl border border-line bg-white p-4 text-xs shadow-[var(--shadow-pop)]">
                <div className="flex items-center justify-between"><p className="text-[13px] font-semibold">Lighting</p><IconButton label="Close lighting" className="size-7" onClick={() => setLightPanel(false)}><X className="size-3.5" /></IconButton></div>
                <Checkbox label="Night view (shows facade lighting)" checked={lighting.night} onChange={(night) => setLighting({ ...lighting, night })} />
                {([["azimuth", "Sun direction", 0, 360, 1], ["elevation", "Sun height", 5, 85, 1], ["intensity", "Sun intensity", 0, 5, 0.1], ["ambient", "Ambient", 0, 1.5, 0.05]] as const).map(([k, label, min, max, step]) => (
                  <label key={k} className="block">{label}
                    <input type="range" min={min} max={max} step={step} value={lighting[k]} onChange={(ev) => setLighting({ ...lighting, [k]: Number(ev.target.value) })} className="mt-1 w-full accent-bronze" />
                  </label>
                ))}
                <Button size="sm" variant="ghost" onClick={() => setLighting(DEFAULT_LIGHTING)}>Reset lighting</Button>
              </div>
            )}
            <div className="absolute bottom-3 left-3 flex gap-1 rounded-xl border border-line bg-white/95 p-1 shadow-sm backdrop-blur">
              {canEdit && !viewingVersion && (
                <>
                  <IconButton label="Undo (Ctrl+Z)" disabled={!h.canUndo} onClick={h.undo} className="size-8"><Undo2 className="size-4" /></IconButton>
                  <IconButton label="Redo (Ctrl+Shift+Z)" disabled={!h.canRedo} onClick={h.redo} className="size-8"><Redo2 className="size-4" /></IconButton>
                </>
              )}
              {(canEdit || project.allow_customer_downloads) && (
                <>
                  <IconButton label="Export image" disabled={!viewerReady || busy?.startsWith("img")} onClick={() => exportImage(1)} className="size-8"><Camera className="size-4" /></IconButton>
                  <IconButton label="Export high-resolution image (3x)" disabled={!viewerReady || busy?.startsWith("img")} onClick={() => exportImage(3)} className="size-8"><ImageDown className="size-4" /></IconButton>
                </>
              )}
            </div>
            {viewingVersion && (
              <div className="absolute bottom-3 right-3"><Button size="sm" onClick={() => setViewingVersion(null)}>Back to current version</Button></div>
            )}
            {!readOnly && viewMode === "outside" && !copilotPreview && !moveDragState && (selectedEl || selectedSurfaceZone) && (
              <div
                data-testid="contextual-edit-bar"
                role="toolbar"
                aria-label={selectedEl ? "Selected element quick controls" : "Selected surface quick controls"}
                onPointerDown={(ev) => ev.stopPropagation()}
                className="animate-canva-pop absolute bottom-14 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl border border-line bg-white/95 px-2.5 py-1.5 text-xs shadow-[0_8px_28px_rgba(34,45,61,0.16)] backdrop-blur-md sm:bottom-3"
              >
                {selectedEl ? (
                  <>
                    <span className="max-w-[140px] truncate px-1 font-semibold text-charcoal">
                      {ELEMENT_LABEL[selectedEl.type] ?? selectedEl.type} · F{selectedEl.floor ?? 0}
                    </span>
                    <div aria-hidden className="h-4 w-px bg-line" />
                    <button
                      type="button"
                      title="Rotate -15°"
                      aria-label="Context rotate left 15 degrees"
                      disabled={Boolean(selectedEl.locked)}
                      onClick={() => rotateSelectedEl(-15)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-charcoal-700 hover:bg-mist disabled:opacity-40"
                    >
                      <RotateCcw className="size-3.5" />
                      <span>-15°</span>
                    </button>
                    <button
                      type="button"
                      title="Rotate +15°"
                      aria-label="Context rotate right 15 degrees"
                      disabled={Boolean(selectedEl.locked)}
                      onClick={() => rotateSelectedEl(15)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-charcoal-700 hover:bg-mist disabled:opacity-40"
                    >
                      <RotateCw className="size-3.5" />
                      <span>+15°</span>
                    </button>
                    <button
                      type="button"
                      title="Shrink (-0.2m)"
                      aria-label="Context shrink element"
                      disabled={Boolean(selectedEl.locked)}
                      onClick={() => resizeSelectedEl(-0.2)}
                      className="inline-flex h-7 items-center rounded-lg px-2 font-semibold text-charcoal-700 hover:bg-mist disabled:opacity-40"
                    >
                      -Size
                    </button>
                    <button
                      type="button"
                      title="Enlarge (+0.2m)"
                      aria-label="Context enlarge element"
                      disabled={Boolean(selectedEl.locked)}
                      onClick={() => resizeSelectedEl(0.2)}
                      className="inline-flex h-7 items-center rounded-lg px-2 font-semibold text-charcoal-700 hover:bg-mist disabled:opacity-40"
                    >
                      +Size
                    </button>
                    <div aria-hidden className="h-4 w-px bg-line" />
                    <button
                      type="button"
                      title="Duplicate"
                      aria-label="Context duplicate element"
                      onClick={() => duplicateElement(selectedEl.id)}
                      className="inline-flex size-7 items-center justify-center rounded-lg text-charcoal-600 hover:bg-mist"
                    >
                      <Copy className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      title={selectedEl.visible === false ? "Show" : "Hide"}
                      aria-label={selectedEl.visible === false ? "Context show element" : "Context hide element"}
                      onClick={() => toggleElementVisible(selectedEl.id)}
                      className="inline-flex size-7 items-center justify-center rounded-lg text-charcoal-600 hover:bg-mist"
                    >
                      {selectedEl.visible === false ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </button>
                    <button
                      type="button"
                      title={selectedEl.locked ? "Unlock" : "Lock"}
                      aria-label={selectedEl.locked ? "Context unlock element" : "Context lock element"}
                      onClick={() => toggleElementLock(selectedEl.id)}
                      className={cn(
                        "inline-flex size-7 items-center justify-center rounded-lg",
                        selectedEl.locked ? "bg-amber-100 text-amber-800" : "text-charcoal-600 hover:bg-mist",
                      )}
                    >
                      {selectedEl.locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
                    </button>
                    {contextualElementMats.length > 0 && (
                      <div className="flex items-center gap-1 pl-0.5">
                        {contextualElementMats.map((m) => (
                          <button
                            key={m.code}
                            type="button"
                            disabled={Boolean(selectedEl.locked)}
                            title={m.name}
                            aria-label={`Apply ${m.name} to element`}
                            onClick={() =>
                              h.set((d) => {
                                const target = d.elements.find((x) => x.id === selectedEl.id);
                                if (target && !target.locked) {
                                  target.material = m.code;
                                  delete target.color;
                                }
                                return d;
                              })
                            }
                            className={cn(
                              "size-4 rounded-full border transition-transform hover:scale-110 disabled:opacity-40",
                              selectedEl.material === m.code ? "border-charcoal ring-1 ring-bronze" : "border-line",
                            )}
                            style={{ background: m.color_hex }}
                          />
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      title={selectedEl.locked ? "Unlock to remove" : "Remove item"}
                      aria-label="Context remove item"
                      disabled={Boolean(selectedEl.locked)}
                      onClick={() => deleteElement(selectedEl.id)}
                      className="inline-flex size-7 items-center justify-center rounded-lg text-charcoal-500 hover:bg-red-50 hover:text-[#DC2626] disabled:opacity-40"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </>
                ) : selectedSurfaceZone ? (
                  <>
                    <span className="px-1 font-semibold text-charcoal">
                      {ZONE_LABEL[selectedSurfaceZone]}
                    </span>
                    <div aria-hidden className="h-4 w-px bg-line" />
                    {contextualZoneMats.map((m) => (
                      <button
                        key={m.code}
                        type="button"
                        title={m.name}
                        aria-label={`Apply ${m.name} to ${ZONE_LABEL[selectedSurfaceZone]}`}
                        onClick={() =>
                          h.set((d) => {
                            d.zones[selectedSurfaceZone] = m.code;
                            if (d.palette) delete d.palette[selectedSurfaceZone];
                            return d;
                          })
                        }
                        className={cn(
                          "size-5 rounded-full border transition-transform hover:scale-110",
                          shownDesign.zones[selectedSurfaceZone] === m.code ? "border-charcoal ring-2 ring-bronze/50" : "border-line",
                        )}
                        style={{ background: m.color_hex }}
                      />
                    ))}
                    <label className="flex items-center gap-1 pl-1 text-[11px] text-charcoal-600">
                      <span>Tint</span>
                      <input
                        type="color"
                        aria-label={`Quick tint ${ZONE_LABEL[selectedSurfaceZone]}`}
                        value={shownDesign.palette?.[selectedSurfaceZone] ?? materials.find((m) => m.code === shownDesign.zones[selectedSurfaceZone])?.color_hex ?? "#F4F1EA"}
                        onChange={(ev) =>
                          h.set((d) => {
                            d.palette = { ...(d.palette ?? {}), [selectedSurfaceZone]: ev.target.value };
                            return d;
                          })
                        }
                        className="h-5 w-6 cursor-pointer rounded border border-line"
                      />
                    </label>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={openMoreColors}>
                      All Materials
                    </Button>
                  </>
                ) : null}
              </div>
            )}
            {!readOnly && viewMode === "inside" && selectedInteriorEl && (
              <div
                data-testid="interior-contextual-edit-bar"
                role="toolbar"
                aria-label="Selected furniture quick controls"
                onPointerDown={(ev) => ev.stopPropagation()}
                className="animate-canva-pop absolute bottom-14 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl border border-line bg-white/95 px-2.5 py-1.5 text-xs shadow-[0_8px_28px_rgba(34,45,61,0.16)] backdrop-blur-md sm:bottom-3"
              >
                <span className="max-w-[140px] truncate px-1 font-semibold text-charcoal">
                  {INTERIOR_SYMBOL_BY_ID[selectedInteriorEl.symbol_id]?.label ?? selectedInteriorEl.symbol_id} · F{selectedInteriorEl.floor}
                </span>
                <div aria-hidden className="h-4 w-px bg-line" />
                {([-45, 45, 90] as const).map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    disabled={Boolean(selectedInteriorEl.locked)}
                    onClick={() =>
                      mutateInterior((d) => {
                        const target = d.elements.find((x) => x.id === selectedInteriorEl.id);
                        if (target && !target.locked) {
                          target.rotation_deg = (target.rotation_deg + deg + 360) % 360;
                        }
                        return d;
                      })
                    }
                    className="rounded-lg px-2 py-1 text-[11px] font-medium text-charcoal-700 hover:bg-mist disabled:opacity-40"
                  >
                    {deg > 0 ? `+${deg}°` : `${deg}°`}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={Boolean(selectedInteriorEl.locked)}
                  aria-label="Shrink furniture"
                  onClick={() =>
                    mutateInterior((d) => {
                      const target = d.elements.find((x) => x.id === selectedInteriorEl.id);
                      if (target && !target.locked) {
                        target.width = Math.max(0.3, Math.round(target.width * 0.9 * 100) / 100);
                        target.depth = Math.max(0.3, Math.round(target.depth * 0.9 * 100) / 100);
                      }
                      return d;
                    })
                  }
                  className="rounded-lg px-2 py-1 text-[11px] font-medium text-charcoal-700 hover:bg-mist disabled:opacity-40"
                >
                  -Size
                </button>
                <button
                  type="button"
                  disabled={Boolean(selectedInteriorEl.locked)}
                  aria-label="Enlarge furniture"
                  onClick={() =>
                    mutateInterior((d) => {
                      const target = d.elements.find((x) => x.id === selectedInteriorEl.id);
                      if (target && !target.locked) {
                        target.width = Math.min(4.5, Math.round(target.width * 1.1 * 100) / 100);
                        target.depth = Math.min(4.5, Math.round(target.depth * 1.1 * 100) / 100);
                      }
                      return d;
                    })
                  }
                  className="rounded-lg px-2 py-1 text-[11px] font-medium text-charcoal-700 hover:bg-mist disabled:opacity-40"
                >
                  +Size
                </button>
                <button
                  type="button"
                  aria-label="Duplicate furniture"
                  onClick={() => duplicateInteriorElement(selectedInteriorEl.id)}
                  className="inline-flex size-7 items-center justify-center rounded-lg text-charcoal-600 hover:bg-mist"
                >
                  <Copy className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={selectedInteriorEl.locked ? "Unlock furniture item" : "Lock furniture item"}
                  onClick={() =>
                    mutateInterior((d) => {
                      const target = d.elements.find((x) => x.id === selectedInteriorEl.id);
                      if (target) target.locked = !target.locked;
                      return d;
                    })
                  }
                  className={cn(
                    "inline-flex size-7 items-center justify-center rounded-lg",
                    selectedInteriorEl.locked ? "bg-amber-100 text-amber-800" : "text-charcoal-600 hover:bg-mist",
                  )}
                >
                  {selectedInteriorEl.locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
                </button>
                {INTERIOR_FALLBACK_MATERIALS.filter((m) => ["wood", "stone", "paint"].includes(m.category))
                  .slice(0, 4)
                  .map((m) => (
                    <button
                      key={m.code}
                      type="button"
                      disabled={Boolean(selectedInteriorEl.locked)}
                      title={m.name}
                      aria-label={`Apply ${m.name} to furniture`}
                      onClick={() =>
                        mutateInterior((d) => {
                          const target = d.elements.find((x) => x.id === selectedInteriorEl.id);
                          if (target && !target.locked) {
                            target.material = m.code;
                            delete target.color;
                          }
                          return d;
                        })
                      }
                      className={cn(
                        "size-4 rounded-full border transition-transform hover:scale-110 disabled:opacity-40",
                        selectedInteriorEl.material === m.code ? "border-charcoal ring-1 ring-bronze" : "border-line",
                      )}
                      style={{ background: m.color_hex }}
                    />
                  ))}
                <button
                  type="button"
                  aria-label="Remove furniture item"
                  disabled={Boolean(selectedInteriorEl.locked)}
                  onClick={() => deleteInteriorElement(selectedInteriorEl.id)}
                  className="inline-flex size-7 items-center justify-center rounded-lg text-charcoal-500 hover:bg-red-50 hover:text-[#DC2626] disabled:opacity-40"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            )}
          </div>
          {problems.length > 0 && !readOnly && (
            <Notice tone="danger" title="This design breaks structural rules and cannot be saved"><ul className="list-disc pl-4">{problems.slice(0, 5).map((p) => <li key={p}>{p}</li>)}</ul></Notice>
          )}
          {e.structure_outdated && canEdit && (
            <Notice tone="warning" title="A newer structure version was confirmed">
              This design still uses structure v{detail.structure.version_number}. Moving it to the latest structure is an explicit change you approve.
              <div className="mt-2"><Button size="sm" variant="secondary" loading={busy === "rebase"} onClick={() => act("rebase", () => api.elevations.rebase(e.id), "Design moved to the latest structure")}>Move to latest structure</Button></div>
            </Notice>
          )}
          {!e.structure_outdated && e.requires_review && canEdit && (
            <Notice tone="warning" title="Structure has unconfirmed CAD edits (needs review)">
              Draft structural changes were saved after structure v{detail.structure.version_number}. Confirm the updated structure when ready, then review or rebase this elevation.
            </Notice>
          )}
          {shownDesign.structural_review_notes && shownDesign.structural_review_notes.length > 0 && (
            <Notice tone="info" title="Architectural projection review">
              <ul className="list-disc pl-4">{shownDesign.structural_review_notes.map((n, idx) => <li key={idx}>{n}</li>)}</ul>
            </Notice>
          )}
          <p className="text-xs text-charcoal-500">Concept design for visualisation. Not an architect-approved construction document.</p>
        </div>

        {/* side panel */}
        <aside className="min-w-0 rounded-[var(--radius-card)] border border-line bg-white shadow-[var(--shadow-card)] xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:self-start xl:overflow-hidden">
          {viewMode === "inside" ? (
            <div ref={sideScrollRef} className="scroll-thin overflow-y-auto xl:max-h-[calc(100vh-6.5rem)]">
              {interiorDesign ? (
                <InteriorStudioPanel
                  interior={interiorDesign}
                  materials={materials}
                  readOnly={readOnly}
                  dirty={interiorHistory.dirty}
                  saving={interiorSaving}
                  furnishingPreset={interiorFurnishing}
                  selectedRoomId={selectedInteriorRoomId}
                  selectedElementId={selectedInteriorElId}
                  onSelectRoom={setSelectedInteriorRoomId}
                  onSelectElement={setSelectedInteriorElId}
                  onUpdateRoomFinish={(roomId, patch) => {
                    if (readOnly) return;
                    mutateInterior((d) => {
                      const rm = d.rooms.find((x) => x.id === roomId);
                      if (rm) Object.assign(rm, patch);
                      return d;
                    });
                  }}
                  onBeginDragSymbol={startInteriorSymbolDrag}
                  onClickAddSymbol={clickAddInteriorSymbol}
                  onUpdateElement={(elId, patch) => {
                    if (readOnly) return;
                    mutateInterior((d) => {
                      const target = d.elements.find((x) => x.id === elId);
                      if (target) Object.assign(target, patch);
                      return d;
                    });
                  }}
                  onDeleteElement={deleteInteriorElement}
                  onAiFurnish={(preset) => void runAiFurnish(preset)}
                  onSaveInterior={() => void saveInterior()}
                />
              ) : (
                <div className="p-6 text-center text-xs text-charcoal-500">
                  {interiorLoading ? "Loading interior layout…" : "Preparing rooms for inside studio…"}
                </div>
              )}
            </div>
          ) : studioMode === "simple" && !readOnly ? (
            <div ref={sideScrollRef} className="scroll-thin overflow-y-auto xl:max-h-[calc(100vh-6.5rem)]">
              <SimpleModePanel
                design={shownDesign}
                materials={materials}
                photorealDisabled={(!viewerReady && !viewerFallback) || photorealCapturing}
                photorealLoading={photorealCapturing}
                onApplyPreset={(preset: SimpleMakeoverPreset) => {
                  const knownCodes = new Set(materials.map((m) => m.code));
                  h.set((d) => {
                    d.style = preset.style;
                    d.balcony_style = preset.balconyStyle;
                    for (const [zk, code] of Object.entries(preset.zones)) {
                      if (code && (knownCodes.size === 0 || knownCodes.has(code))) {
                        d.zones[zk as Zone] = code;
                      }
                    }
                    d.palette = {};
                    d.lighting.color_temperature_k = preset.colorTempK;
                    d.lighting.facade_uplights = preset.lightingMood !== "daylight";
                    d.lighting.cove_lighting = preset.lightingMood !== "daylight";
                    return d;
                  });
                  setLighting(LIGHTING_MOODS[preset.lightingMood].state);
                  toast.success(`Applied ${preset.label} makeover · Ctrl+Z to undo`);
                }}
                onPickMaterial={(zone, code) =>
                  h.set((d) => {
                    d.zones[zone] = code;
                    if (d.palette) delete d.palette[zone];
                    return d;
                  })
                }
                onTintZone={(zone, hex) =>
                  h.set((d) => {
                    d.palette = { ...(d.palette ?? {}) };
                    if (hex) d.palette[zone] = hex;
                    else delete d.palette[zone];
                    return d;
                  })
                }
                onRunCopilotPrompt={() => {
                  const boldPrompt =
                    "Cantilevered timber villa with warm white stucco, charcoal ribbed cladding, fluted WPC teak and dusk glow";
                  setCopilotCreativity("bold");
                  setCopilotPrompt(boldPrompt);
                  void runCopilot(boldPrompt);
                }}
                onOpenPhotoreal={() => void openPhotorealStudio()}
                onSwitchToPro={() => setStudioMode("pro")}
              />
            </div>
          ) : (
            <>
              <div role="tablist" aria-label="Studio inspector tabs" className="flex flex-wrap gap-1 border-b border-line p-2">
                {panelTabs.map((t) => (
                  <button key={t.v} role="tab" aria-selected={tab === t.v} onClick={() => setTab(t.v)} title={t.label}
                    className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-[11.5px] font-medium transition-colors", tab === t.v ? "bg-beige-100 text-charcoal ring-1 ring-bronze/35" : "text-charcoal-500 hover:bg-mist hover:text-charcoal")}>
                    <t.icon className="size-3.5 shrink-0" />{t.label}
                    {t.v === "feedback" && openRequests.length > 0 && <span className="rounded-full bg-warning px-1.5 text-[10px] text-white">{openRequests.length}</span>}
                  </button>
                ))}
              </div>
              <div ref={sideScrollRef} className="scroll-thin space-y-3 overflow-y-auto p-4 xl:max-h-[calc(100vh-11.5rem)]">
            {tab === "customize" && canEdit && (
              <CustomizeZonePanel
                elevationId={e.id}
                design={h.design}
                materials={materials}
                readOnly={readOnly}
                facadeScope={zoneScope}
                onFacadeScopeChange={setZoneScope}
                canUndoApplied={Boolean(zoneUndoVersionId)}
                isPreviewActive={Boolean(zonePreviewDesign)}
                currentVersionId={currentVersionId}
                onPreviewDesign={setZonePreviewDesign}
                onAppliedVersion={(_saved, prevId) => {
                  setZoneUndoVersionId(prevId);
                  void reload();
                  void siblings.reload();
                }}
                onUndo={async () => {
                  if (!zoneUndoVersionId) return;
                  try {
                    await api.elevations.restore(e.id, zoneUndoVersionId);
                    setZoneUndoVersionId(null);
                    setZonePreviewDesign(null);
                    toast.info("Reverted last zone change");
                    void reload();
                    void siblings.reload();
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                }}
                canMix={(siblings.data ?? []).filter((s) => s.id !== e.id && s.current_version?.design).length > 0}
                onOpenMixer={() => setMixOpen(true)}
              />
            )}

            {tab === "materials" && (
              <>
                <div className="flex items-center justify-between gap-2 rounded-lg bg-mist px-2.5 py-2 text-xs">
                  <span className="font-medium text-charcoal-600">Apply to facade</span>
                  <select aria-label="Surface facade scope" value={facadeScope} onChange={(ev) => setFacadeScope(ev.target.value as "all" | Facade)}
                    className="h-7 rounded-md border border-line bg-white px-2 text-xs font-medium">
                    <option value="all">All facades</option>
                    <option value="front">Front facade only</option>
                    <option value="rear">Rear facade only</option>
                    <option value="left">Left facade only</option>
                    <option value="right">Right facade only</option>
                  </select>
                </div>
                {ZONES.map((z) => (
                  <MaterialPicker key={`${facadeScope}-${z}`} zone={z} facadeScope={facadeScope} design={shownDesign} materials={materials} readOnly={readOnly}
                    highlighted={selectedSurfaceZone === z}
                    onPick={(code) => h.set((d) => {
                      if (facadeScope === "all") {
                        if (code) d.zones[z] = code;
                      } else {
                        d.facade_zones = { ...(d.facade_zones ?? {}) };
                        const fz = { ...(d.facade_zones[facadeScope] ?? {}) };
                        if (code) fz[z] = code;
                        else delete fz[z];
                        d.facade_zones[facadeScope] = fz;
                      }
                      if (d.palette) delete d.palette[z];
                      return d;
                    })}
                    onColor={(hex) => h.set((d) => { d.palette = { ...(d.palette ?? {}) }; if (hex) d.palette[z] = hex; else delete d.palette[z]; return d; })} />
                ))}
              </>
            )}

            {tab === "elements" && canEdit && (
              <>
                <div className="rounded-lg border border-info/20 bg-info/5 p-3 text-xs leading-relaxed text-charcoal-600" aria-label="How to edit facade elements">
                  <p className="font-semibold text-charcoal">Quick start</p>
                  <ol className="mt-1 list-inside list-decimal space-y-0.5">
                    <li>Search or choose a symbol, then drag it onto the building. Tap a symbol to add it near the facade.</li>
                    <li>Select it; drag its centre to move, or drag any corner/edge handle to resize.</li>
                    <li>Hold Shift to keep its proportions. Red warnings mean it conflicts with a window or door.</li>
                  </ol>
                  <p className="mt-1">Use Undo if you do not like a change. Save version when you are ready.</p>
                </div>
                {selectedEl && !viewingVersion && (
                  <ElementEditor
                    el={selectedEl}
                    g={g}
                    design={h.design}
                    materials={materials}
                    onChange={(p) => h.set((d) => {
                      const target = d.elements.find((x) => x.id === selectedEl.id);
                      if (target) Object.assign(target, p);
                      return d;
                    })}
                    onPreview={(p) => h.preview((d) => {
                      const target = d.elements.find((x) => x.id === selectedEl.id);
                      if (target) Object.assign(target, p);
                      return d;
                    })}
                    onCommitSlider={(base) => h.commitFrom(base)}
                    onDuplicate={() => duplicateElement(selectedEl.id)}
                    onToggleLock={() => toggleElementLock(selectedEl.id)}
                    onSnapClearance={() => h.set((d) => {
                      const idx = d.elements.findIndex((x) => x.id === selectedEl.id);
                      if (idx >= 0) d.elements[idx] = clampElementToClearance(g, d.elements[idx]);
                      return d;
                    })}
                    onDelete={() => deleteElement(selectedEl.id)}
                  />
                )}
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-mist p-2 text-xs">
                  <select aria-label="Filter elements by facade" value={elementFacadeFilter} onChange={(ev) => { setElementFacadeFilter(ev.target.value as "all" | Facade); setClearConfirmOpen(false); }}
                    className="h-7 rounded border border-line bg-white px-1.5 text-xs">
                    <option value="all">All facades</option>
                    <option value="front">Front</option>
                    <option value="rear">Rear</option>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                  <select aria-label="Filter elements by floor" value={elementFloorFilter} onChange={(ev) => setElementFloorFilter(ev.target.value)}
                    className="h-7 rounded border border-line bg-white px-1.5 text-xs">
                    <option value="all">All floors</option>
                    {g.floors.map((fl) => (
                      <option key={fl.index} value={String(fl.index)}>{fl.index === 0 ? "Ground" : `Floor ${fl.index}`}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <div className="relative mb-2 flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-charcoal-500">Modular facade elements ({filteredElements.length}/{h.design.elements.length})</p>
                    {!viewingVersion && facadeElements.length > 0 && (
                      <button
                        type="button"
                        data-testid="clear-facade-btn"
                        disabled={clearableFacadeCount === 0}
                        title={clearableFacadeCount === 0 ? "All elements on this facade are locked" : `Clear unlocked elements on ${facadeCapLabel}`}
                        onClick={() => setClearConfirmOpen((o) => !o)}
                        className="rounded-md border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-[#DC2626] transition-colors hover:border-[#DC2626]/50 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-white"
                      >
                        Clear {facadeCapLabel} ({clearableFacadeCount})
                      </button>
                    )}
                    {clearConfirmOpen && !viewingVersion && (
                      <div
                        data-testid="clear-facade-popover"
                        className="absolute right-0 top-7 z-30 w-64 rounded-xl border border-line bg-white p-3 text-xs shadow-[var(--shadow-pop)]"
                      >
                        <p className="font-medium text-charcoal">
                          Clear {clearableFacadeCount} element{clearableFacadeCount === 1 ? "" : "s"} on {elementFacadeFilter === "all" ? "all facades" : facadeCapLabel}?
                        </p>
                        {lockedFacadeCount > 0 && (
                          <p className="mt-0.5 text-[11px] text-charcoal-500">{lockedFacadeCount} locked element{lockedFacadeCount === 1 ? "" : "s"} will stay protected.</p>
                        )}
                        <div className="mt-2.5 flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setClearConfirmOpen(false)}
                            className="rounded-md border border-line px-2.5 py-1 text-[11px] font-medium text-charcoal-600 hover:bg-mist"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={clearCurrentFacade}
                            className="rounded-md bg-[#DC2626] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  <ul className="space-y-1">
                    {filteredElements.map((el) => {
                      const invalid = el.visible !== false && elementClearances.get(el.id)?.valid === false;
                      const label = ELEMENT_LABEL[el.type] ?? el.type;
                      return (
                        <li key={el.id} className={cn("flex items-center gap-0.5 rounded-lg pr-1", el.id === selected ? "bg-beige-100" : "hover:bg-mist")}>
                          <button type="button" onClick={() => setSelected(el.id === selected ? null : el.id)}
                            className="flex min-w-0 flex-1 items-center justify-between px-2.5 py-2 text-left text-[13px]">
                            <span className={cn("flex min-w-0 items-center gap-1 truncate", el.visible === false && "text-charcoal-400 line-through")}>
                              {el.locked && <Lock className="size-3 shrink-0 text-amber-700" aria-hidden="true" />}
                              <span className="truncate">{label}</span>
                              <span className="shrink-0 text-charcoal-500">· {el.facade}</span>
                              {invalid && <span className="ml-1 shrink-0 rounded bg-danger/15 px-1 text-[10px] font-semibold text-danger">Overlap</span>}
                            </span>
                            <span className="ml-1.5 shrink-0 text-[11px] text-charcoal-500">{el.width.toFixed(1)}×{el.height.toFixed(1)}m</span>
                          </button>
                          {!viewingVersion && (
                            <div className="flex shrink-0 items-center">
                              <button
                                type="button"
                                aria-label={el.locked ? `Unlock ${label}` : `Lock ${label}`}
                                title={el.locked ? "Unlock element" : "Lock element"}
                                onClick={() => toggleElementLock(el.id)}
                                className={cn(
                                  "rounded p-1 text-charcoal-500 hover:bg-white hover:text-charcoal",
                                  el.locked && "text-amber-700",
                                )}
                              >
                                {el.locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
                              </button>
                              <button
                                type="button"
                                aria-label={el.visible === false ? `Show ${label}` : `Hide ${label}`}
                                title={el.visible === false ? "Show element" : "Hide element"}
                                onClick={() => toggleElementVisible(el.id)}
                                className="rounded p-1 text-charcoal-500 hover:bg-white hover:text-charcoal"
                              >
                                {el.visible === false ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                              </button>
                              <button
                                type="button"
                                aria-label={`Duplicate ${label}`}
                                title="Duplicate element"
                                onClick={() => duplicateElement(el.id)}
                                className="rounded p-1 text-charcoal-500 hover:bg-white hover:text-charcoal"
                              >
                                <Copy className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete ${label}`}
                                title={el.locked ? "Element is locked — unlock to delete" : "Delete element"}
                                disabled={Boolean(el.locked)}
                                onClick={() => deleteElement(el.id)}
                                className="rounded p-1 text-charcoal-500 hover:bg-red-50 hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-charcoal-500"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
                {!viewingVersion && (
                  <ArchitecturalSymbolPicker
                    targetFacade={elementFacadeFilter === "all" ? "front" : elementFacadeFilter}
                    draggingSpecId={draggingSpec?.id ?? null}
                    materials={materials}
                    design={shownDesign}
                    onAdd={addElement}
                    onStartDrag={startSymbolDrag}
                  />
                )}
              </>
            )}

            {tab === "roof" && canEdit && (
              <div className="space-y-4">
                <Notice tone="info" title="Sealed structural slab">
                  Structural roof slab and wall geometry remain read-only. Controls below style the ElevationDesign roof, parapet, and terrace layer only.
                </Notice>

                <div className={cn("space-y-3 rounded-xl border p-3", selected === "zone:roof" ? "border-bronze bg-beige-100/30" : "border-line")}>
                  <div className="flex items-center justify-between">
                    <p className="text-[13px] font-semibold">Roof Profile & Geometry</p>
                    {shownDesign.roof_override && !readOnly && (
                      <button type="button" onClick={() => h.set((d) => { delete d.roof_override; return d; })} className="text-xs text-bronze hover:underline">
                        Reset roof
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Roof profile">
                    {(["flat", "gable", "hip", "shed"] as RoofType[]).map((prof) => (
                      <button
                        key={prof}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={effRoofProfile === prof}
                        onClick={() => updateRoofOverride({ profile: prof, pitch_deg: prof === "flat" ? 0 : Math.max(5, effPitch || 22) })}
                        className={cn(
                          "rounded-lg border px-2 py-1.5 text-xs font-medium capitalize transition-colors",
                          effRoofProfile === prof ? "border-charcoal bg-charcoal text-white" : "border-line bg-white text-charcoal-700 hover:bg-mist",
                        )}
                      >
                        {prof}
                      </button>
                    ))}
                  </div>

                  {effRoofProfile !== "flat" && (
                    <label htmlFor="roof_pitch_slider" className="block text-xs text-charcoal-600">
                      <div className="flex justify-between">
                        <span>Roof pitch</span>
                        <b>{effPitch}°</b>
                      </div>
                      <input
                        id="roof_pitch_slider"
                        aria-label="Roof pitch degrees"
                        type="range"
                        min={5}
                        max={40}
                        step={1}
                        disabled={readOnly}
                        value={Math.min(40, Math.max(5, effPitch))}
                        onPointerDown={() => { roofBaselineRef.current = structuredClone(h.design); }}
                        onChange={(ev) => updateRoofOverride({ pitch_deg: Number(ev.target.value) }, "preview")}
                        onPointerUp={() => { if (roofBaselineRef.current) { h.commitFrom(roofBaselineRef.current); roofBaselineRef.current = null; } }}
                        className="mt-1 w-full accent-bronze"
                      />
                    </label>
                  )}

                  <label htmlFor="roof_overhang_slider" className="block text-xs text-charcoal-600">
                    <div className="flex justify-between">
                      <span>Eave overhang</span>
                      <b>{effOverhang.toFixed(2)} m</b>
                    </div>
                    <input
                      id="roof_overhang_slider"
                      aria-label="Roof overhang metres"
                      type="range"
                      min={0.2}
                      max={1.2}
                      step={0.05}
                      disabled={readOnly}
                      value={Math.min(1.2, Math.max(0.2, effOverhang))}
                      onPointerDown={() => { roofBaselineRef.current = structuredClone(h.design); }}
                      onChange={(ev) => updateRoofOverride({ overhang_m: Number(ev.target.value) }, "preview")}
                      onPointerUp={() => { if (roofBaselineRef.current) { h.commitFrom(roofBaselineRef.current); roofBaselineRef.current = null; } }}
                      className="mt-1 w-full accent-bronze"
                    />
                  </label>

                  <Checkbox
                    label="Ridge & fascia trim"
                    disabled={readOnly}
                    checked={shownDesign.roof_override?.ridge_trim !== false}
                    onChange={(v) => updateRoofOverride({ ridge_trim: v })}
                  />

                  <Field label="Roof material" htmlFor="roof_mat_sel">
                    <Select
                      id="roof_mat_sel"
                      disabled={readOnly}
                      value={shownDesign.roof_override?.roof_material ?? shownDesign.zones.roof}
                      onChange={(ev) => updateRoofOverride({ roof_material: ev.target.value })}
                    >
                      {roofMats.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                    </Select>
                  </Field>

                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Fascia trim" htmlFor="roof_fascia_sel">
                      <Select
                        id="roof_fascia_sel"
                        disabled={readOnly}
                        value={shownDesign.roof_override?.fascia_material ?? shownDesign.zones.trim}
                        onChange={(ev) => updateRoofOverride({ fascia_material: ev.target.value })}
                      >
                        {trimMats.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                      </Select>
                    </Field>
                    <Field label="Soffit lining" htmlFor="roof_soffit_sel">
                      <Select
                        id="roof_soffit_sel"
                        disabled={readOnly}
                        value={shownDesign.roof_override?.soffit_material ?? ""}
                        onChange={(ev) => updateRoofOverride({ soffit_material: ev.target.value || null })}
                      >
                        <option value="">Structural concrete</option>
                        {trimMats.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                      </Select>
                    </Field>
                  </div>
                </div>

                <div className={cn("space-y-3 rounded-xl border p-3", selected === "zone:parapet" ? "border-bronze bg-beige-100/30" : "border-line")}>
                  <div className="flex items-center justify-between">
                    <p className="text-[13px] font-semibold">Parapet & Terrace Railing</p>
                    {shownDesign.parapet_config && !readOnly && (
                      <button type="button" onClick={() => h.set((d) => { delete d.parapet_config; return d; })} className="text-xs text-bronze hover:underline">
                        Reset parapet
                      </button>
                    )}
                  </div>

                  <Field label="Parapet style" htmlFor="parapet_style_sel">
                    <Select
                      id="parapet_style_sel"
                      disabled={readOnly}
                      value={effParapetStyle}
                      onChange={(ev) => updateParapetConfig({ style: ev.target.value as ParapetStyle })}
                    >
                      <option value="solid">Solid wall</option>
                      <option value="stepped">Stepped architectural crown</option>
                      <option value="louvered">Louvered rail</option>
                      <option value="glass_railing">Glass terrace railing</option>
                      <option value="perforated">Perforated jaali</option>
                    </Select>
                  </Field>

                  <label htmlFor="parapet_height_slider" className="block text-xs text-charcoal-600">
                    <div className="flex justify-between">
                      <span>Parapet height</span>
                      <b>{effParapetHeight.toFixed(2)} m</b>
                    </div>
                    <input
                      id="parapet_height_slider"
                      aria-label="Parapet height metres"
                      type="range"
                      min={0.3}
                      max={1.2}
                      step={0.05}
                      disabled={readOnly}
                      value={Math.min(1.2, Math.max(0.3, effParapetHeight))}
                      onPointerDown={() => { roofBaselineRef.current = structuredClone(h.design); }}
                      onChange={(ev) => updateParapetConfig({ height_m: Number(ev.target.value) }, "preview")}
                      onPointerUp={() => { if (roofBaselineRef.current) { h.commitFrom(roofBaselineRef.current); roofBaselineRef.current = null; } }}
                      className="mt-1 w-full accent-bronze"
                    />
                  </label>

                  <Checkbox
                    label="Coping cap"
                    disabled={readOnly}
                    checked={effCopingCap}
                    onChange={(v) => updateParapetConfig({ coping_cap: v })}
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Coping material" htmlFor="coping_mat_sel">
                      <Select
                        id="coping_mat_sel"
                        disabled={readOnly}
                        value={shownDesign.parapet_config?.coping_material ?? shownDesign.zones.trim}
                        onChange={(ev) => updateParapetConfig({ coping_material: ev.target.value })}
                      >
                        {trimMats.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                      </Select>
                    </Field>
                    <Field label="Terrace railing" htmlFor="terrace_rail_style">
                      <Select
                        id="terrace_rail_style"
                        disabled={readOnly}
                        value={shownDesign.parapet_config?.terrace_railing_style ?? shownDesign.balcony_style}
                        onChange={(ev) => updateParapetConfig({ terrace_railing_style: ev.target.value as ElevationDesign["balcony_style"] })}
                      >
                        <option value="glass">Glass</option>
                        <option value="metal">Metal balusters</option>
                        <option value="solid">Solid parapet</option>
                        <option value="jaali">Jaali screen</option>
                      </Select>
                    </Field>
                  </div>

                  <Field label="Railing material" htmlFor="terrace_rail_mat">
                    <Select
                      id="terrace_rail_mat"
                      disabled={readOnly}
                      value={shownDesign.parapet_config?.terrace_railing_material ?? shownDesign.zones.railing}
                      onChange={(ev) => updateParapetConfig({ terrace_railing_material: ev.target.value })}
                    >
                      {railMats.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                    </Select>
                  </Field>
                </div>
              </div>
            )}

            {tab === "advisor" && canEdit && (
              <FacadeAdvisorPanel
                elevationId={e.id}
                design={shownDesign}
                geometry={g}
                facing={advisorFacing}
                onFacingChange={setAdvisorFacing}
                climate={advisorClimate}
                onClimateChange={setAdvisorClimate}
                copilotLoading={copilotLoading}
                onApplyFix={(quickPrompt) => {
                  setCopilotPrompt(quickPrompt);
                  void runCopilot(quickPrompt);
                }}
              />
            )}

            {tab === "settings" && canEdit && (
              <div className="space-y-4">
                <Field label="Balcony railing" htmlFor="ws_bal">
                  <Select id="ws_bal" disabled={readOnly} value={shownDesign.balcony_style} onChange={(ev) => h.set((d) => { d.balcony_style = ev.target.value as ElevationDesign["balcony_style"]; return d; })}>
                    <option value="glass">Glass</option><option value="metal">Metal balusters</option><option value="solid">Solid parapet</option><option value="jaali">Jaali screen</option>
                  </Select>
                </Field>
                <Field label="Budget category" htmlFor="ws_budget">
                  <Select id="ws_budget" disabled={readOnly} value={shownDesign.budget} onChange={(ev) => h.set((d) => { d.budget = ev.target.value as ElevationDesign["budget"]; return d; })}>
                    <option value="budget">Budget</option><option value="standard">Standard</option><option value="premium">Premium</option><option value="luxury">Luxury</option>
                  </Select>
                </Field>
                <div className="space-y-2 rounded-xl border border-line p-3">
                  <p className="text-[13px] font-medium">Facade lighting</p>
                  <Checkbox label="Uplights along the front" disabled={readOnly} checked={shownDesign.lighting.facade_uplights} onChange={(v) => h.set((d) => { d.lighting.facade_uplights = v; return d; })} />
                  <Checkbox label="Cove lights under canopies" disabled={readOnly} checked={shownDesign.lighting.cove_lighting} onChange={(v) => h.set((d) => { d.lighting.cove_lighting = v; return d; })} />
                  <label className="block text-xs text-charcoal-500">Colour temperature: {shownDesign.lighting.color_temperature_k} K
                    <input type="range" min={2200} max={6500} step={100} disabled={readOnly} value={shownDesign.lighting.color_temperature_k} onChange={(ev) => h.set((d) => { d.lighting.color_temperature_k = Number(ev.target.value); return d; })} className="mt-1 w-full accent-bronze" />
                  </label>
                  <label className="block text-xs text-charcoal-500">Intensity
                    <input type="range" min={0} max={3} step={0.1} disabled={readOnly} value={shownDesign.lighting.intensity} onChange={(ev) => h.set((d) => { d.lighting.intensity = Number(ev.target.value); return d; })} className="mt-1 w-full accent-bronze" />
                  </label>
                  <p className="text-xs text-charcoal-500">Switch the viewer to night view to preview lighting.</p>
                </div>
                <div className="space-y-2 rounded-xl border border-line p-3">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium"><Sparkles className="size-4 text-bronze" />AI photoreal concept</p>
                  <p className="text-xs text-charcoal-500">Renders the current 3D view through an image model that keeps the building&apos;s outline and openings. The result is a concept preview image, not an editable model.</p>
                  {ai.data?.available ? (
                    <Button size="sm" variant="accent" loading={busy === "ai"} disabled={h.dirty} title={h.dirty ? "Save your changes first" : undefined} onClick={aiRender}>Render concept preview</Button>
                  ) : (
                    <p className="rounded-lg bg-mist px-3 py-2 text-xs text-charcoal-500">{ai.data?.reason ?? "Checking availability…"}</p>
                  )}
                </div>
              </div>
            )}

            {tab === "versions" && (
              <ul className="space-y-2">
                {detail.versions.map((v) => {
                  const change = detail.changes.find((c) => c.to_version_id === v.id);
                  const isCurrent = v.id === e.current_version?.id;
                  return (
                    <li key={v.id} className={cn("rounded-xl border p-3", isCurrent ? "border-bronze/50 bg-beige-100/30" : "border-line")}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[13px] font-medium">Version {v.version_number} {isCurrent && <Badge tone="bronze">Current</Badge>}</p>
                        <span className="text-xs text-charcoal-500">{formatDateTime(v.created_at)}</span>
                      </div>
                      <p className="mt-1 text-xs text-charcoal-500">{v.change_summary ?? "—"}</p>
                      {change && (Object.keys(change.diff.zones).length > 0 || change.diff.other.length > 0 || change.diff.elements_added.length > 0 || change.diff.elements_changed.length > 0) && (
                        <p className="mt-1 text-xs text-charcoal-400">
                          Changed:{" "}
                          {[
                            ...Object.keys(change.diff.zones).map((z) => ZONE_LABEL[z] ?? z),
                            ...change.diff.other.map((k) => k.replace("_", " ")),
                            ...(change.diff.elements_added.length ? [`+${change.diff.elements_added.length} module(s)`] : []),
                            ...(change.diff.elements_changed.length ? [`${change.diff.elements_changed.length} edited`] : []),
                          ].join(", ")}
                        </p>
                      )}
                      {v.has_concept && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <a href={api.elevations.conceptUrl(v.id)} target="_blank" rel="noreferrer"><img src={api.elevations.conceptUrl(v.id)} alt="AI concept preview" className="mt-2 rounded-lg" /><span className="text-[11px] text-charcoal-500">AI concept preview — illustrative only</span></a>
                      )}
                      <div className="mt-2 flex gap-2">
                        {!isCurrent && <Button size="sm" variant="ghost" onClick={() => setViewingVersion(viewingVersion === v.id ? null : v.id)}>{viewingVersion === v.id ? "Hide" : "View"}</Button>}
                        {!isCurrent && canEdit && (
                          <Button size="sm" variant="ghost" loading={busy === `restore${v.id}`} onClick={() => {
                            const run = () => void act(`restore${v.id}`, () => api.elevations.restore(e.id, v.id), `Restored version ${v.version_number}`);
                            if (h.dirty) {
                              setPendingDiscard({
                                title: "Discard unsaved changes?",
                                message: `You have unsaved edits. Restoring version ${v.version_number} will replace your current unsaved changes.`,
                                confirmLabel: `Restore v${v.version_number}`,
                                onConfirm: run,
                              });
                            } else {
                              run();
                            }
                          }}>Restore</Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {tab === "feedback" && <CommentThread projectId={project.id} elevationId={e.id} comments={comments} onChanged={loadComments} />}

            {tab === "info" && (
              <div className="space-y-4 text-[13px]">
                {shownDesign.rationale && <div><p className="mb-1 text-xs font-medium text-charcoal-500">Design intent</p><p className="text-charcoal-700">{shownDesign.rationale}</p></div>}
                <dl className="grid grid-cols-2 gap-3">
                  <div><dt className="text-xs text-charcoal-500">Style</dt><dd className="font-medium">{slugStyle(e.style)}</dd></div>
                  <div><dt className="text-xs text-charcoal-500">Budget</dt><dd className="font-medium capitalize">{shownDesign.budget}</dd></div>
                  <div><dt className="text-xs text-charcoal-500">Footprint</dt><dd className="font-medium">{g.width} × {g.depth} m</dd></div>
                  <div><dt className="text-xs text-charcoal-500">Floors</dt><dd className="font-medium">{g.floors.length}</dd></div>
                  <div><dt className="text-xs text-charcoal-500">Roof profile</dt><dd className="font-medium capitalize">{effRoofProfile}{effRoofProfile !== "flat" ? ` (${effPitch}°)` : ""}</dd></div>
                  <div><dt className="text-xs text-charcoal-500">Parapet</dt><dd className="font-medium capitalize">{effParapetStyle.replace("_", " ")} ({effParapetHeight.toFixed(2)} m)</dd></div>
                  <div><dt className="text-xs text-charcoal-500">Facade elements</dt><dd className="font-medium">{shownDesign.elements.length}</dd></div>
                  <div><dt className="text-xs text-charcoal-500">Balconies</dt><dd className="font-medium capitalize">{g.balconies.length} · {shownDesign.balcony_style}</dd></div>
                </dl>
                <div>
                  <p className="mb-1 text-xs font-medium text-charcoal-500">Material schedule</p>
                  <ul className="divide-y divide-line rounded-xl border border-line">
                    {ZONES.map((z) => {
                      const m = materials.find((x) => x.code === shownDesign.zones[z]);
                      return <li key={z} className="flex items-center justify-between gap-2 px-3 py-2"><span className="text-charcoal-500">{ZONE_LABEL[z]}</span><span className="flex items-center gap-2 text-right"><span className="truncate">{m?.name}</span><span className="size-3.5 rounded" style={{ background: shownDesign.palette?.[z] ?? m?.color_hex }} /></span></li>;
                    })}
                  </ul>
                </div>
              </div>
            )}
              </div>
            </>
          )}
        </aside>

        <Modal open={saveOpen} onClose={() => setSaveOpen(false)} title="Save new version" description="Versions are kept so you and your customer can compare and restore."
          footer={<><Button variant="secondary" onClick={() => setSaveOpen(false)}>Cancel</Button><Button loading={busy === "save"} disabled={summary.trim().length < 2} onClick={save} icon={<Check className="size-4" />}>Save version</Button></>}>
          <div className="space-y-4">
            <Field label="What changed?" htmlFor="sv_sum" required><Input id="sv_sum" value={summary} onChange={(ev) => setSummary(ev.target.value)} placeholder="e.g. Gable clay roof and bronze louver screen" /></Field>
            {openRequests.length > 0 && (
              <Field label="Resolves customer request" htmlFor="sv_res" hint="The customer is notified that their request was addressed">
                <Select id="sv_res" value={resolves} onChange={(ev) => setResolves(ev.target.value)}>
                  <option value="">None</option>
                  {openRequests.map((c) => <option key={c.id} value={c.id}>{c.body.slice(0, 80)}</option>)}
                </Select>
              </Field>
            )}
            {e.status === "approved" && <Notice tone="warning">This design was approved. Saving a new version sends it back to the customer for a fresh decision.</Notice>}
          </div>
        </Modal>

        {decision && (
          <DecisionDialog key={decision} elevation={e} projectId={project.id} kind={decision} onClose={() => setDecision(null)}
            onDone={async () => { await reload(); void reloadProject(); }} />
        )}

        {canEdit && styleTransferOpen && (
          <StyleTransferModal
            open={styleTransferOpen}
            onClose={() => setStyleTransferOpen(false)}
            elevationId={e.id}
            currentDesign={copilotPreview?.baselineDesign ?? h.design}
            defaultScope={copilotScope}
            onExtracted={applyStyleTransferPreview}
          />
        )}

        {canEdit && photorealOpen && (
          <PhotorealStudioModal
            open={photorealOpen}
            onClose={() => setPhotorealOpen(false)}
            elevationId={e.id}
            elevationName={e.name}
            projectName={project.name}
            initialMood={
              lighting.mood === "golden"
                ? "golden_hour"
                : lighting.night || lighting.mood === "dusk"
                  ? "dusk"
                  : "daylight"
            }
            sourceDataUrl={photorealSnapshot}
            depthImageBase64={photorealDepthMap}
            normalImageBase64={photorealNormalMap}
            onRecapture={captureCleanSnapshotDataUrl}
            onRecaptureMaps={captureCleanMaps}
          />
        )}
      </div>

      {/* BOTTOM VARIATIONS STRIP */}
      {siblings.data && siblings.data.length > 1 && (
        <div className="rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-charcoal-500">Generated variations on {project.name} ({siblings.data.length})</p>
            <div className="flex gap-2">
              <Link
                href={`/projects/${project.id}/compare?ids=${siblings.data.slice(0, 6).map((x) => x.id).join(",")}`}
                onClick={(ev) => {
                  if (!h.dirty) return;
                  ev.preventDefault();
                  const href = `/projects/${project.id}/compare?ids=${siblings.data!.slice(0, 6).map((x) => x.id).join(",")}`;
                  setPendingDiscard({
                    title: "Leave with unsaved changes?",
                    message: "You have unsaved edits in the 3D workspace. Leave without saving?",
                    confirmLabel: "Leave page",
                    onConfirm: () => router.push(href),
                  });
                }}
                className="text-xs font-medium text-bronze hover:underline"
              >
                Compare variations ({Math.min(6, siblings.data.length)}) →
              </Link>
              <Link
                href={`/projects/${project.id}/elevations`}
                onClick={(ev) => {
                  if (!h.dirty) return;
                  ev.preventDefault();
                  const href = `/projects/${project.id}/elevations`;
                  setPendingDiscard({
                    title: "Leave with unsaved changes?",
                    message: "You have unsaved edits in the 3D workspace. Leave without saving?",
                    confirmLabel: "Leave page",
                    onConfirm: () => router.push(href),
                  });
                }}
                className="text-xs text-charcoal-500 hover:underline"
              >All designs</Link>
            </div>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {siblings.data.map((svItem) => (
              <Link
                key={svItem.id}
                href={`/projects/${project.id}/elevations/${svItem.id}`}
                onClick={(ev) => {
                  if (!h.dirty || svItem.id === e.id) return;
                  ev.preventDefault();
                  const href = `/projects/${project.id}/elevations/${svItem.id}`;
                  setPendingDiscard({
                    title: "Switch design with unsaved changes?",
                    message: `You have unsaved edits on “${e.name}”. Switch to “${svItem.name}” without saving?`,
                    confirmLabel: "Switch design",
                    onConfirm: () => router.push(href),
                  });
                }}
                className={cn("w-48 shrink-0 rounded-xl border p-2.5 text-left transition-colors",
                  svItem.id === e.id ? "border-bronze bg-beige-100/50" : "border-line hover:border-charcoal-300")}>
                <p className="truncate text-xs font-medium text-charcoal">{svItem.name}</p>
                <p className="mt-0.5 text-[11px] text-charcoal-500">{slugStyle(svItem.style)} · {svItem.current_version?.design.elements.length ?? 0} elements</p>
              </Link>
            ))}
          </div>
        </div>
      )}

      {draggingInteriorSpec && typeof document !== "undefined" && createPortal(
        <div
          ref={interiorGhostRef}
          data-testid="interior-symbol-drag-ghost"
          className="pointer-events-none fixed left-0 top-0 z-50 w-56 rounded-xl border border-bronze/60 bg-white/95 p-2.5 shadow-xl backdrop-blur-sm will-change-transform"
          style={{ transform: "translate3d(-9999px, -9999px, 0) rotate(-2deg)" }}
        >
          <div className="flex items-center gap-2.5">
            <div className="h-11 w-14 shrink-0 overflow-hidden rounded-lg border border-line/70 bg-gradient-to-b from-[#FAF7F1] to-[#EDE5D6]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={getCachedInteriorSymbolThumbnail(draggingInteriorSpec) ?? ""}
                alt={draggingInteriorSpec.label}
                className="h-full w-full object-contain"
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-charcoal">{draggingInteriorSpec.label}</p>
              <span
                className={cn(
                  "mt-0.5 inline-block max-w-full truncate rounded px-1.5 py-0.5 text-[10px] font-medium",
                  interiorDragHud.tone === "clear" && "bg-emerald-50 text-emerald-700",
                  interiorDragHud.tone === "blocked" && "bg-red-50 text-[#DC2626]",
                  interiorDragHud.tone === "neutral" && "bg-mist text-charcoal-600",
                )}
              >
                {interiorDragHud.text}
              </span>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {draggingSpec && typeof document !== "undefined" && createPortal(
        <div
          ref={ghostElRef}
          data-testid="symbol-drag-ghost"
          className="pointer-events-none fixed left-0 top-0 z-50 w-56 rounded-xl border border-bronze/60 bg-white/95 p-2.5 shadow-xl backdrop-blur-sm will-change-transform"
          style={{ transform: "translate3d(-9999px, -9999px, 0) rotate(-2deg)" }}
        >
          <div className="flex items-center gap-2.5">
            <div className="h-11 w-14 shrink-0 overflow-hidden rounded-lg border border-line/70 bg-gradient-to-b from-[#F4F1EA] to-[#E8E2D6]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={
                  getCachedSymbolThumbnail(draggingSpec) ??
                  render2DSymbolFallback(
                    draggingSpec,
                    materials.find((m) => m.code === draggingSpec.defaultMaterial)?.color_hex,
                  )
                }
                alt={draggingSpec.title}
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-charcoal">{draggingSpec.title}</p>
              <p className="text-[10px] text-charcoal-500">
                {draggingSpec.defaultSize.width.toFixed(2)} × {draggingSpec.defaultSize.height.toFixed(2)} m
              </p>
            </div>
          </div>
          <div
            data-testid="symbol-drag-ghost-status"
            className={cn(
              "mt-2 rounded-md px-2 py-1 text-[11px] font-medium",
              dragHud.tone === "clear" && "bg-emerald-50 text-emerald-700",
              dragHud.tone === "warn" && "bg-amber-50 text-amber-800",
              dragHud.tone === "blocked" && "bg-red-50 text-danger",
              dragHud.tone === "neutral" && "bg-mist text-charcoal-600",
            )}
          >
            {dragHud.text}
          </div>
        </div>,
        document.body,
      )}

      {contextMenu && ctxEl && !readOnly && typeof document !== "undefined" && createPortal(
        <div
          ref={contextMenuRef}
          role="menu"
          data-testid="element-context-menu"
          aria-label={`${ELEMENT_LABEL[ctxEl.type] ?? ctxEl.type} context menu`}
          onContextMenu={(ev) => ev.preventDefault()}
          className="animate-canva-pop fixed z-[70] w-52 rounded-xl border border-line bg-white/98 p-1.5 text-xs shadow-[var(--shadow-pop)] backdrop-blur-md"
          style={{
            left: Math.max(8, Math.min(window.innerWidth - 216, contextMenu.x)),
            top: Math.max(8, Math.min(window.innerHeight - 230, contextMenu.y)),
          }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => duplicateElement(ctxEl.id)}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-charcoal hover:bg-mist"
          >
            <span className="flex items-center gap-2"><Copy className="size-3.5 text-charcoal-500" />Duplicate</span>
            <span className="text-[10px] text-charcoal-400">Ctrl+D</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={Boolean(ctxEl.locked)}
            onClick={() => centerElement(ctxEl.id)}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-charcoal hover:bg-mist disabled:cursor-not-allowed disabled:opacity-45"
          >
            <AlignCenter className="size-3.5 text-charcoal-500" />Center on Wall
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => toggleElementVisible(ctxEl.id)}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-charcoal hover:bg-mist"
          >
            {ctxEl.visible === false ? <Eye className="size-3.5 text-charcoal-500" /> : <EyeOff className="size-3.5 text-charcoal-500" />}
            {ctxEl.visible === false ? "Show Element" : "Hide Element"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => toggleElementLock(ctxEl.id)}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-charcoal hover:bg-mist"
          >
            {ctxEl.locked ? <Unlock className="size-3.5 text-amber-700" /> : <Lock className="size-3.5 text-charcoal-500" />}
            {ctxEl.locked ? "Unlock Element" : "Lock Element"}
          </button>
          <div className="my-1 border-t border-line" />
          <button
            type="button"
            role="menuitem"
            disabled={Boolean(ctxEl.locked)}
            title={ctxEl.locked ? "Element is locked — unlock to delete" : "Delete Element"}
            onClick={() => deleteElement(ctxEl.id)}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-[#DC2626] hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
          >
            <span className="flex items-center gap-2"><Trash2 className="size-3.5" />Delete Element</span>
            <span className="text-[10px] opacity-75">Del</span>
          </button>
        </div>,
        document.body,
      )}

      <ConfirmDialog
        open={!!pendingDiscard}
        onClose={() => setPendingDiscard(null)}
        danger
        title={pendingDiscard?.title ?? "Discard unsaved changes?"}
        confirmLabel={pendingDiscard?.confirmLabel ?? "Continue"}
        message={pendingDiscard?.message ?? "You have unsaved changes."}
        onConfirm={() => {
          const fn = pendingDiscard?.onConfirm;
          setPendingDiscard(null);
          fn?.();
        }}
      />

      <MixDesignModal
        open={mixOpen}
        onClose={() => setMixOpen(false)}
        baseElevation={e}
        baseDesign={h.design}
        siblings={siblings.data ?? []}
        geometry={g}
        materials={materials}
        onPreviewDesign={setZonePreviewDesign}
        onSavedVersion={() => {
          setZoneUndoVersionId(currentVersionId);
          setZonePreviewDesign(null);
          void reload();
          void siblings.reload();
        }}
      />

      <Modal
        open={templateModalOpen}
        onClose={() => !savingTemplate && setTemplateModalOpen(false)}
        title="Save as my template"
        description="Store materials, style choices, and proportional element placements to re-fit cleanly onto any future project plot."
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setTemplateModalOpen(false)} disabled={savingTemplate}>Cancel</Button>
            <Button
              variant="accent"
              loading={savingTemplate}
              disabled={templateName.trim().length < 2}
              onClick={async () => {
                setSavingTemplate(true);
                try {
                  const tpl = await api.elevations.saveAsTemplate(e.id, templateName.trim());
                  toast.success(`Saved template “${tpl.name}”`);
                  setTemplateModalOpen(false);
                } catch (err) {
                  toast.error(errorMessage(err));
                } finally {
                  setSavingTemplate(false);
                }
              }}
            >
              Save template
            </Button>
          </div>
        }
      >
        <Field label="Template name" htmlFor="tpl_name">
          <Input
            id="tpl_name"
            value={templateName}
            onChange={(ev) => setTemplateName(ev.target.value)}
            placeholder="e.g. Chettinad Villa Finishes"
          />
        </Field>
      </Modal>
    </div>
  );
}
