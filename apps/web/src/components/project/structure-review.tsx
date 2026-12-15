"use client";

import {
  buildParametricModel, FACADES, formatDateTime, formatMetres, neutralDesign, validateHomeScene, validateParametricGeometry, wallHeight, type Balcony, type BuildingInput,
  type DimensionSourceType, type DimensionUnit, type Facade, type Floor, type Opening, type OpeningSubtype,
  type OpeningType, type Pillar, type Porch, type Provenance, type Staircase, type StructureGeometry,
  type StructureVersion, type VerificationStatus,
} from "@aes/shared";
import {
  AlertTriangle, Box, CheckCircle2, Download, Eye, History, Lock, Maximize2, Minimize2, Plus, RefreshCw, RotateCcw,
  Ruler, Save, Sparkles, Trash2, Wand2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_LIGHTING, type ViewPreset, type ViewerHandle } from "@/components/three/building-viewer";
import { LazyViewer } from "@/components/three/viewer-lazy";
import {
  Badge, Button, ButtonLink, Card, Checkbox, ConfirmDialog, EmptyState, ErrorState, Field, IconButton, Input,
  Modal, Notice, PageSkeleton, ProvenanceBadge, SectionTitle, Select, Textarea, useToast,
} from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useAsync, useRafThrottled } from "@/lib/hooks";
import { cn, errorMessage } from "@/lib/utils";
import { useMaterials, useProject } from "./context";
import { FloorplanWorkbench } from "./floorplan-workbench";
import { PhotoDetectionOverlay } from "./photo-detection-overlay";

const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 10)}`;
const facadeLen = (g: StructureGeometry, f: Facade) => (f === "front" || f === "rear" ? g.width : g.depth);
const UNIT_FACTOR: Record<DimensionUnit, number> = { m: 1, cm: 100, mm: 1000 };

type RebuildStage = "idle" | "validating" | "processing" | "generating" | "saving" | "completed" | "failed";

const SUBTYPES: { value: OpeningSubtype; label: string }[] = [
  { value: "main_entrance_door", label: "Main entrance door" },
  { value: "internal_door", label: "Internal door" },
  { value: "sliding_door", label: "Sliding door" },
  { value: "single_window", label: "Single window" },
  { value: "double_window", label: "Double window" },
  { value: "sliding_window", label: "Sliding window" },
  { value: "ventilation_opening", label: "Ventilation" },
  { value: "balcony_opening", label: "Balcony opening" },
  { value: "large_facade_opening", label: "Large facade opening" },
];

function StatusPill({ s }: { s?: VerificationStatus | "unverified" }) {
  if (s === "confirmed") return <Badge tone="success">Confirmed</Badge>;
  if (s === "detected") return <Badge tone="info">Detected</Badge>;
  if (s === "unknown" || s === "unverified") return <Badge tone="danger">{s === "unknown" ? "Unknown" : "Unverified"}</Badge>;
  if (s === "needs_review") return <Badge tone="warning">Needs review</Badge>;
  return <Badge tone="warning">Inferred</Badge>;
}

function normSource(s?: DimensionSourceType, prov?: Provenance): DimensionSourceType {
  if (s === "drawing") return "floor_plan";
  if (s === "estimated") return "ai_inferred";
  if (s) return s;
  if (prov === "user_confirmed") return "user_entered";
  if (prov === "measured" || prov === "model_import") return "measured";
  return "ai_inferred";
}

function clientErrors(g: StructureGeometry): string[] {
  const e: string[] = [];
  if (g.width_known !== false && !(g.width > 2 && g.width <= 200)) e.push("Width must be between 2 and 200 m");
  if (g.depth_known !== false && !(g.depth > 2 && g.depth <= 200)) e.push("Depth must be between 2 and 200 m");
  g.floors.forEach((f) => !(f.height > 1.8 && f.height <= 12) && e.push(`Floor ${f.index} height must be 1.8–12 m`));
  g.openings.forEach((o, i) => {
    const n = `Opening ${i + 1} (${o.facade}, floor ${o.floor})`;
    if (o.floor >= g.floors.length) e.push(`${n}: floor does not exist`);
    else if (o.sill + o.height > g.floors[o.floor].height + 1e-6) e.push(`${n}: taller than the floor`);
    if (o.x < 0 || o.x + o.width > facadeLen(g, o.facade) + 1e-6) e.push(`${n}: extends beyond the facade (${facadeLen(g, o.facade).toFixed(2)} m)`);
    if (o.width <= 0.2 || o.height <= 0.2) e.push(`${n}: too small`);
  });
  g.balconies.forEach((b, i) => {
    if (b.floor < 1 || b.floor >= g.floors.length) e.push(`Balcony ${i + 1}: must be on an upper floor`);
    if (b.x < 0 || b.x + b.width > facadeLen(g, b.facade) + 1e-6) e.push(`Balcony ${i + 1}: extends beyond the facade`);
  });
  (g.pillars ?? []).forEach((p, i) => {
    if (p.floor >= g.floors.length) e.push(`Pillar ${i + 1}: floor does not exist`);
    if (p.x < 0 || p.x + p.width > facadeLen(g, p.facade) + 1e-6) e.push(`Pillar ${i + 1}: extends beyond the facade`);
  });
  (g.porches ?? []).forEach((pr, i) => {
    if (pr.x < 0 || pr.x + pr.width > facadeLen(g, pr.facade) + 1e-6) e.push(`Porch ${i + 1}: extends beyond the facade`);
  });
  return e;
}

function NumberCell({ value, onChange, step = 0.05, min = 0, placeholder, label, className }: {
  value: number | null; onChange: (v: number) => void; step?: number; min?: number; placeholder?: string; label: string; className?: string;
}) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const [prev, setPrev] = useState<number | null>(value);
  if (value !== prev) {
    setPrev(value);
    if (value === null) setText("");
    else if (parseFloat(text) !== value) setText(String(value));
  }
  return (
    <input aria-label={label} type="number" step={step} min={min} placeholder={placeholder} value={text}
      onChange={(e) => { setText(e.target.value); const v = parseFloat(e.target.value); if (Number.isFinite(v)) onChange(Math.round(v * 1000) / 1000); }}
      className={cn("h-8 w-20 rounded-md border border-line bg-white px-2 text-[13px] focus:border-bronze focus:outline-none", className)} />
  );
}

function ScalarRow({
  label, valueM, isKnown = true, dimUnit, provenance, sourceType, onChangeM, onConfirm, onSourceChange, readOnly, stepM = 0.05,
}: {
  label: string; valueM: number; isKnown?: boolean; dimUnit: DimensionUnit; provenance?: Provenance; sourceType?: DimensionSourceType;
  onChangeM: (v: number) => void; onConfirm: (c: boolean) => void; onSourceChange?: (s: DimensionSourceType) => void; readOnly?: boolean; stepM?: number;
}) {
  const mult = UNIT_FACTOR[dimUnit];
  const displayVal = isKnown ? Math.round(valueM * mult * 1000) / 1000 : null;
  const step = Math.round(stepM * mult * 1000) / 1000;
  const resolvedSource = isKnown ? normSource(sourceType, provenance) : "unknown";
  const verStatus = provenance === "user_confirmed" || provenance === "measured" || provenance === "model_import"
    ? "confirmed"
    : !isKnown
      ? "unknown"
      : "needs_review";

  return (
    <tr className="border-b border-line last:border-0">
      <td className="py-2 pr-1.5 text-[13px] font-medium text-charcoal">{label}</td>
      <td className="py-2 pr-1.5">
        {readOnly ? (
          <span className="text-sm font-medium">{displayVal !== null ? `${displayVal} ${dimUnit}` : "Unknown"}</span>
        ) : (
          <span className="inline-flex items-center gap-1">
            <NumberCell label={label} value={displayVal} placeholder="Unknown" className="w-14"
              onChange={(v) => onChangeM(Math.round((v / mult) * 1000) / 1000)} step={step} />
            <span className="text-[11px] text-charcoal-500">{dimUnit}</span>
          </span>
        )}
      </td>
      <td className="py-2 pr-1">
        {!readOnly && onSourceChange ? (
          <select aria-label={`${label} source`} className="h-7 w-[84px] rounded-md border border-line bg-white px-1 text-[11px]"
            value={resolvedSource}
            onChange={(e) => onSourceChange(e.target.value as DimensionSourceType)}>
            <option value="measured">Measured</option>
            <option value="floor_plan">Floor plan</option>
            <option value="user_entered">User entered</option>
            <option value="ai_inferred">AI inferred</option>
            <option value="unknown">Unknown</option>
          </select>
        ) : <span className="text-xs capitalize text-charcoal-600">{resolvedSource.replace("_", " ")}</span>}
      </td>
      <td className="py-2 pr-1 whitespace-nowrap"><StatusPill s={verStatus} /></td>
      <td className="py-2 text-right">{!readOnly && <Checkbox label={<span className="sr-only">Confirmed</span>} checked={provenance === "user_confirmed"} onChange={onConfirm} />}</td>
    </tr>
  );
}

export function StructureReview() {
  const { project, canEdit, reload: reloadProject } = useProject();
  const router = useRouter();
  const toast = useToast();
  const materials = useMaterials();
  const summary = useAsync(() => api.structures.get(project.id), [project.id]);
  const inputs = useAsync(() => (canEdit ? api.uploads.list(project.id) : Promise.resolve([])), [project.id, canEdit]);

  const [versionId, setVersionId] = useState<string | null>(null);
  const [version, setVersion] = useState<StructureVersion | null>(null);
  const [g, setG] = useState<StructureGeometry | null>(null);
  const [past, setPast] = useState<StructureGeometry[]>([]);
  const [future, setFuture] = useState<StructureGeometry[]>([]);
  const [notes, setNotes] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<string[]>([]);

  // Section B & C state
  const [selectedFloor, setSelectedFloor] = useState(0);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);
  const [photoPreview, setPhotoPreview] = useState<{ input: BuildingInput; overlay: boolean } | null>(null);
  const [dimUnit, setDimUnit] = useState<DimensionUnit>("m");
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);

  // Section E 3D Preview state
  const [view, setView] = useState<ViewPreset>("perspective");
  const [ortho, setOrtho] = useState(false);
  const [showDims, setShowDims] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [explodeFloors, setExplodeFloors] = useState(false);
  const [showStructural, setShowStructural] = useState(true);
  const [cameraSeed, setCameraSeed] = useState(0);
  const [fullscreen3D, setFullscreen3D] = useState(false);
  const [hiddenFloors, setHiddenFloors] = useState<number[]>([]);
  const [glbFeedback, setGlbFeedback] = useState<{ state: "idle" | "exporting" | "success" | "error"; message?: string }>({ state: "idle" });
  const threeViewerRef = useRef<ViewerHandle>(null);

  // Part 3 & 4 dialogs
  const [rebuildModalOpen, setRebuildModalOpen] = useState(false);
  const [rebuildStage, setRebuildStage] = useState<RebuildStage>("idle");
  const [rebuildError, setRebuildError] = useState<string | null>(null);
  const [prelimPromptMissing, setPrelimPromptMissing] = useState<string[] | null>(null);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [confirmResetFromPlan, setConfirmResetFromPlan] = useState(false);
  const [pendingVersionId, setPendingVersionId] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const dimsRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const openingsRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);

  const [seen, setSeen] = useState<typeof summary.data>(undefined);
  if (summary.data !== seen) {
    setSeen(summary.data);
    const cur = summary.data?.current;
    if (cur && (!versionId || versionId === cur.id)) {
      setVersion(cur);
      setVersionId(cur.id);
      setG(structuredClone(cur.geometry));
      setPast([]);
      setFuture([]);
      setDirty(false);
    }
  }

  async function loadVersion(id: string) {
    try {
      const v = await api.structures.version(id);
      setVersion(v);
      setVersionId(id);
      setG(structuredClone(v.geometry));
      setPast([]);
      setFuture([]);
      setDirty(false);
      setServerErrors([]);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  const design = useMemo(() => neutralDesign(), []);
  const rafG = useRafThrottled(g);
  const errors = useMemo(() => (g ? clientErrors(g) : []), [g]);
  const paramValidation = useMemo(() => (g ? validateParametricGeometry(g) : null), [g]);
  const liveParametric = useMemo(() => {
    if (!rafG || !version) return null;
    const hasFp = (inputs.data ?? []).some((i) => i.kind === "floor_plan" && i.status === "analyzed");
    return buildParametricModel(
      rafG,
      design,
      { explodeFloors: explodeFloors ? 1.2 : 0, showStructural, hiddenFloors },
      {
        projectId: project.id,
        projectName: project.name,
        versionId: version.id,
        versionNumber: version.version_number,
        status: version.status,
        hasFloorPlan: hasFp,
      },
    );
  }, [rafG, version, design, explodeFloors, showStructural, hiddenFloors, inputs.data, project.id, project.name]);
  const liveHomeScene = liveParametric?.homeScene ?? null;
  const homeSceneErrors = useMemo(() => (liveHomeScene ? validateHomeScene(liveHomeScene) : []), [liveHomeScene]);

  if (summary.loading && !summary.data) return <PageSkeleton />;
  if (summary.error) return <ErrorState error={summary.error} onRetry={summary.reload} />;

  if (!summary.data?.current || !g || !version) {
    return canEdit ? (
      <EmptyState icon={<Ruler className="size-8" />} title="No structure yet"
        description="Analyse uploaded floor plans and photographs, or start from project dimensions to enter the 2D/3D verification workspace."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <ButtonLink href={`/projects/${project.id}/inputs`} variant="secondary">Upload inputs</ButtonLink>
            <Button loading={busy === "create"} onClick={async () => {
              setBusy("create");
              try { await api.structures.fromProject(project.id); await summary.reload(); void reloadProject(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
            }}>Start from project dimensions</Button>
          </div>
        } />
    ) : <EmptyState title="The structure has not been confirmed yet" description="Your designer is still preparing the building model." />;
  }

  const locked = !canEdit || version.status === "confirmed";
  const applyGeometry = (next: StructureGeometry, opts?: { recordHistory?: boolean; baseline?: StructureGeometry }) => {
    if (opts?.recordHistory !== false) {
      const base = opts?.baseline ?? g;
      setPast((p) => [...p.slice(-49), base]);
      setFuture([]);
    }
    setG(next);
    setDirty(true);
    setServerErrors([]);
  };
  const update = (fn: (draft: StructureGeometry) => void) => {
    const next = structuredClone(g);
    fn(next);
    applyGeometry(next);
  };
  const undo = () => {
    if (!past.length) return;
    const prev = past[past.length - 1];
    setFuture((f) => [g, ...f]);
    setPast((p) => p.slice(0, -1));
    setG(prev);
    setDirty(true);
  };
  const redo = () => {
    if (!future.length) return;
    const next = future[0];
    setPast((p) => [...p, g]);
    setFuture((f) => f.slice(1));
    setG(next);
    setDirty(true);
  };

  const setProv = (key: string, confirmed: boolean, original?: Provenance) =>
    update((d) => { d.provenance[key] = confirmed ? "user_confirmed" : (original ?? version.geometry.provenance[key] ?? "inferred"); });

  const setDimSource = (key: "width" | "depth" | "site_width" | "site_depth" | "plinth_height" | "wall_thickness", src: DimensionSourceType) =>
    update((d) => {
      const curVal =
        key === "wall_thickness" ? (d.wall_thickness ?? 0.23)
          : key === "site_width" ? (d.site_width ?? null)
            : key === "site_depth" ? (d.site_depth ?? null)
              : (d[key] ?? null);
      (d.dimension_meta ??= {})[key] = {
        value: curVal,
        unit: dimUnit,
        entered_value: null,
        source_type: src,
        status: src === "unknown" ? "unverified" : (src === "measured" || src === "user_entered") ? "confirmed" : "needs_review",
      };
      if (key === "width") d.width_known = src !== "unknown";
      if (key === "depth") d.depth_known = src !== "unknown";
      if (key === "site_width") d.site_width_known = src !== "unknown";
      if (key === "site_depth") d.site_depth_known = src !== "unknown";
      if (src === "measured" || src === "user_entered") d.provenance[key] = "user_confirmed";
      else d.provenance[key] = "inferred";
      if (d.width_known !== false && d.depth_known !== false) d.has_3d_model = true;
    });

  const changeScalar = (key: "width" | "depth" | "site_width" | "site_depth" | "plinth_height", v: number) =>
    update((d) => {
      d[key] = v;
      d.provenance[key] = "user_confirmed";
      if (key === "width") d.width_known = true;
      if (key === "depth") d.depth_known = true;
      if (key === "site_width") d.site_width_known = true;
      if (key === "site_depth") d.site_depth_known = true;
      if (d.width_known !== false && d.depth_known !== false) d.has_3d_model = true;
      (d.dimension_meta ??= {})[key] = { value: v, unit: "m", entered_value: v, source_type: "user_entered", status: "confirmed" };
    });

  const floorProv = (i: number) => g.provenance[`floor_${i}_height`] ?? g.provenance.floor_height;
  const allFloorsConfirmed = g.floors.every((f) => floorProv(f.index) === "user_confirmed");
  const isConfirmedKey = (k?: Provenance) => k === "user_confirmed" || k === "measured" || k === "model_import";
  const widthConfirmed = isConfirmedKey(g.provenance.width) && g.width_known !== false;
  const depthConfirmed = isConfirmedKey(g.provenance.depth) && g.depth_known !== false;
  const heightsConfirmed = isConfirmedKey(g.provenance.floor_height) || allFloorsConfirmed;
  const footprintConfirmed = !g.footprint_polygon?.length || g.provenance.footprint === "user_confirmed";
  const unverifiedOpeningsCount = g.openings.filter((o) => o.provenance !== "user_confirmed" && (o.height_known === false || o.verification_status === "needs_review" || o.verification_status === "unknown")).length;
  const unverifiedUpperFloors = g.floors.filter(
    (fl) => fl.index > 0 && fl.plan_verified === false && !(fl.footprint_polygon?.length) && !g.openings.some((o) => o.floor === fl.index),
  );
  const constructedFloors = g.floors.filter(
    (fl) => fl.index === 0 || fl.plan_verified !== false || Boolean(fl.footprint_polygon?.length) || g.openings.some((o) => o.floor === fl.index) || (g.walls ?? []).some((w_i) => w_i.floor === fl.index) || g.balconies.some((b) => b.floor === fl.index),
  );
  const constructedHeightM = +(g.plinth_height + constructedFloors.reduce((a, f) => a + f.height, 0)).toFixed(3);
  const hasModelReady = (g.has_3d_model !== false && g.width_known !== false && g.depth_known !== false) || Boolean(g.preliminary);

  async function save(confirm: boolean) {
    if (errors.length) return toast.error("Fix the highlighted problems first");
    setBusy(confirm ? "confirm" : "save");
    try {
      const geometry = structuredClone(g!);
      if (allFloorsConfirmed) geometry.provenance.floor_height = "user_confirmed";
      geometry.width_known = true;
      geometry.depth_known = true;
      geometry.has_3d_model = true;
      const v = dirty || version!.status === "confirmed" || !confirm
        ? await api.structures.save(project.id, geometry, confirm, notes || undefined)
        : await api.structures.confirm(version!.id);
      toast.success(confirm ? `Structure v${v.version_number} confirmed` : `Saved as draft v${v.version_number}`);
      setVersionId(v.id);
      setDirty(false);
      setNotes("");
      await summary.reload();
      void reloadProject();
    } catch (e) {
      if (e instanceof ApiError) setServerErrors((e.details.errors as string[]) ?? (e.details.missing ? (e.details.missing as string[]).map((m) => `${m} needs confirmation`) : [e.message]));
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function executeRebuild3D(acceptPreliminary = false, preserveManualEdits = true) {
    setRebuildModalOpen(true);
    setRebuildError(null);
    setPrelimPromptMissing(null);
    setRebuildStage("validating");
    try {
      // Save current unconfirmed edits first so server validation uses live dimensions/polygon when preserving manual edits
      if (preserveManualEdits && dirty && !locked) {
        setRebuildStage("saving");
        await api.structures.save(project.id, g!, false, "Auto-saved before Rebuild 3D");
      }
      setRebuildStage("processing");
      setRebuildStage("generating");
      const rebuilt = await api.structures.rebuild3d(project.id, { accept_preliminary: acceptPreliminary, preserve_manual_edits: preserveManualEdits });
      setRebuildStage("completed");
      setVersion(rebuilt);
      setVersionId(rebuilt.id);
      setG(structuredClone(rebuilt.geometry));
      setDirty(false);
      await summary.reload();
      void reloadProject();
      toast.success(`3D structure v${rebuilt.version_number} built successfully`);
    } catch (e) {
      if (e instanceof ApiError && e.code === "incomplete_dimensions") {
        setRebuildStage("idle");
        setPrelimPromptMissing((e.details.missing as string[]) ?? ["Front width / Depth"]);
        return;
      }
      setRebuildStage("failed");
      setRebuildError(errorMessage(e));
    }
  }

  const updOpening = (id: string, patch: Partial<Opening>) => update((d) => {
    const o = d.openings.find((x) => x.id === id)!;
    Object.assign(o, patch, { provenance: "user_confirmed", verification_status: "confirmed" });
  });
  const updBalcony = (id: string, patch: Partial<Balcony>) => update((d) => {
    const b = d.balconies.find((x) => x.id === id)!;
    Object.assign(b, patch, { provenance: "user_confirmed", verification_status: "confirmed" });
  });
  const updPillar = (id: string, patch: Partial<Pillar>) => update((d) => {
    const p = (d.pillars ??= []).find((x) => x.id === id)!;
    Object.assign(p, patch, { provenance: "user_confirmed", verification_status: "confirmed" });
  });
  const updPorch = (id: string, patch: Partial<Porch>) => update((d) => {
    const pr = (d.porches ??= []).find((x) => x.id === id)!;
    Object.assign(pr, patch, { provenance: "user_confirmed", verification_status: "confirmed" });
  });
  const updStair = (patch: Partial<Staircase>) => update((d) => {
    d.staircase = { ...(d.staircase ?? { position: "rear_left", width: 1.2, depth: 3.0, external: false, has_headroom: true, provenance: "user_confirmed" }), ...patch, provenance: "user_confirmed", verification_status: "confirmed" };
  });

  const floorPlans = inputs.data?.filter((i) => i.kind === "floor_plan" && i.status === "analyzed") ?? [];
  const photos = inputs.data?.filter((i) => i.kind === "photo") ?? [];
  const floorMatchedPlan = floorPlans.find((fp) => (fp.floor_plan?.assigned_floor ?? (fp.view === "first_floor" ? 1 : fp.view === "second_floor" ? 2 : 0)) === selectedFloor);
  const activePlan = floorPlans.find((fp) => fp.id === activePlanId) ?? floorMatchedPlan ?? floorPlans[0] ?? null;

  const isHistorical = summary.data.versions.length > 0 && version.id !== summary.data.current.id;
  const doorsCount = g.openings.filter((o) => o.type === "door" || o.type === "garage").length;
  const windowsCount = g.openings.filter((o) => o.type !== "door" && o.type !== "garage").length;
  const totalCols = (g.pillars?.length ?? 0) + (g.porches?.reduce((s, p) => s + p.pillar_count, 0) ?? 0);
  const extWallsCount = (g.walls ?? []).filter((w) => w.kind === "exterior").length || (g.footprint_polygon?.length || 4);
  const intWallsCount = (g.walls ?? []).filter((w) => w.kind !== "exterior").length;

  const jumpToSection = (target: "dims" | "editor" | "openings" | "viewer") => {
    const map = { dims: dimsRef, editor: editorRef, openings: openingsRef, viewer: viewerRef };
    map[target].current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const CHECKLIST: { label: string; status: string; ok: boolean; target: "dims" | "editor" | "openings" | "viewer" }[] = [
    {
      label: "Building width",
      status: widthConfirmed ? "Confirmed" : g.width_known === false ? "Unknown" : "Needs confirmation",
      ok: widthConfirmed,
      target: "dims",
    },
    {
      label: "Building depth",
      status: depthConfirmed ? "Confirmed" : g.depth_known === false ? "Unknown" : "Needs confirmation",
      ok: depthConfirmed,
      target: "dims",
    },
    {
      label: "Floor heights",
      status: heightsConfirmed ? "Confirmed" : "Needs confirmation",
      ok: heightsConfirmed,
      target: "dims",
    },
    {
      label: "Footprint",
      status: footprintConfirmed ? "Confirmed" : "Needs review",
      ok: footprintConfirmed,
      target: "editor",
    },
    {
      label: "Openings",
      status: unverifiedOpeningsCount === 0 ? "Confirmed" : `Needs review (${unverifiedOpeningsCount})`,
      ok: unverifiedOpeningsCount === 0,
      target: "openings",
    },
    {
      label: "3D model",
      status: hasModelReady ? (g.preliminary ? "Preliminary" : "Generated") : "Not generated",
      ok: hasModelReady && !g.preliminary,
      target: "viewer",
    },
  ];

  const REVIEW_VIEWS: { v: ViewPreset; label: string }[] = [
    { v: "perspective", label: "3D" }, { v: "front", label: "Front" }, { v: "back", label: "Rear" },
    { v: "left", label: "Left" }, { v: "right", label: "Right" }, { v: "top", label: "Top" },
  ];

  const verifiedOverall = widthConfirmed && depthConfirmed && heightsConfirmed && footprintConfirmed;

  return (
    <div className="space-y-5">
      {/* SECTION A – STRUCTURE VERIFICATION HEADER */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">{project.name} · Structure v{version.version_number}</h2>
              {version.status === "confirmed" ? (
                <Badge tone="success"><Lock className="size-3" />Confirmed</Badge>
              ) : (
                <Badge tone="warning">Draft</Badge>
              )}
              {verifiedOverall ? (
                <Badge tone="success">Dimensionally verified</Badge>
              ) : g.preliminary ? (
                <Badge tone="warning">Preliminary estimate</Badge>
              ) : (
                <Badge tone="danger">Incomplete / needs confirmation</Badge>
              )}
            </div>
            <p className="text-xs text-charcoal-500">
              Source: {version.source.replace("_", " ")} · Last updated {formatDateTime(version.created_at)}
              {inputs.data ? ` · ${inputs.data.filter((i) => i.status === "analyzed").length}/${inputs.data.length} inputs analysed` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {summary.data.versions.length > 1 && (
              <Select
                aria-label="Structure version"
                value={versionId ?? ""}
                onChange={(e) => {
                  const nextId = e.target.value;
                  if (dirty) setPendingVersionId(nextId);
                  else void loadVersion(nextId);
                }}
                className="h-9 w-44 text-[13px]"
              >
                {summary.data.versions.map((v) => <option key={v.id} value={v.id}>v{v.version_number} — {v.status}</option>)}
              </Select>
            )}
            {isHistorical && canEdit && (
              <Button size="sm" variant="secondary" icon={<History className="size-3.5" />} onClick={() => setConfirmRestoreId(version.id)}>
                Restore v{version.version_number}
              </Button>
            )}
            {canEdit && (
              <>
                {photos.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Eye className="size-3.5 text-bronze" />}
                    onClick={() => {
                      const target = photos.find((p) => p.status === "analyzed") ?? photos[0];
                      if (target) setPhotoPreview({ input: target, overlay: false });
                    }}
                  >
                    Edit Photo Boxes (Tap-to-Fix)
                  </Button>
                )}
                <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" />} onClick={() => void executeRebuild3D(false, true)}>
                  Rebuild 3D
                </Button>
                <Button size="sm" variant="ghost" title="Discard stale manual edits and reconstruct fresh from uploaded blueprint inputs" onClick={() => setConfirmResetFromPlan(true)}>
                  Reset from plan
                </Button>
              </>
            )}
            {!locked && (
              <>
                <Button size="sm" variant="secondary" icon={<Save className="size-3.5" />} loading={busy === "save"} disabled={!dirty} onClick={() => void save(false)}>Save structure</Button>
                <Button size="sm" icon={<Sparkles className="size-3.5" />} loading={busy === "confirm"} disabled={errors.length > 0} onClick={() => void save(true)}>Confirm structure</Button>
              </>
            )}
            {version.status === "confirmed" && canEdit && (
              <>
                <Button size="sm" variant="secondary" onClick={() => { setVersion({ ...version, status: "draft" }); setDirty(true); }}>Edit as new version</Button>
                <ButtonLink href={`/projects/${project.id}/elevations`} size="sm">Generate elevations</ButtonLink>
              </>
            )}
          </div>
        </div>

        {/* Dynamic verification checklist */}
        <div className="mt-4 grid grid-cols-2 gap-2 border-t border-line pt-3 sm:grid-cols-3 lg:grid-cols-6">
          {CHECKLIST.map((item) => (
            <button key={item.label} type="button" onClick={() => jumpToSection(item.target)}
              className={cn(
                "flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors hover:border-bronze",
                item.ok ? "border-emerald-200 bg-emerald-50/50" : "border-amber-200 bg-amber-50/50",
              )}>
              <span className="text-[11px] font-medium text-charcoal-500">{item.label}</span>
              <span className={cn("mt-0.5 text-xs font-semibold", item.ok ? "text-emerald-700" : "text-amber-800")}>{item.status}</span>
            </button>
          ))}
        </div>

        {unverifiedUpperFloors.length > 0 && (
          <div className="mt-3">
            <Notice tone="warning" title={`Floor ${unverifiedUpperFloors.map((f) => f.index).join(", ")} plan unavailable`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Ground floor blueprint covers Floor 0 only. Upper floor walls are omitted instead of fabricating an empty shell until you upload a Floor {unverifiedUpperFloors[0].index} plan or convert to a 1-floor model.
                </span>
                <div className="flex flex-wrap gap-2">
                  <ButtonLink href={`/projects/${project.id}/inputs`} size="sm" variant="secondary">Upload Floor {unverifiedUpperFloors[0].index} Plan</ButtonLink>
                  {!locked && (
                    <Button size="sm" variant="ghost" onClick={() => update((d) => {
                      d.floors = d.floors.filter((fl) => fl.index === 0);
                      d.walls = (d.walls ?? []).filter((w) => w.floor === 0);
                      d.openings = d.openings.filter((o) => o.floor === 0);
                      d.balconies = d.balconies.filter((b) => b.floor === 0);
                      d.provenance.floor_count = "user_confirmed";
                      setSelectedFloor(0);
                    })}>
                      Convert to 1 floor
                    </Button>
                  )}
                </div>
              </div>
            </Notice>
          </div>
        )}
      </Card>

      {/* CORE 3-COLUMN WORKSPACE: LEFT (Inputs/Floors) | CENTER (2D Editor + 3D Preview) | RIGHT (Properties) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[210px_minmax(0,1fr)_minmax(415px,0.96fr)]">
        {/* SECTION B – BUILDING INPUTS AND FLOOR NAVIGATION */}
        <div className="min-w-0 space-y-4">
          <Card>
            <SectionTitle title="Floors" description="Select floor to edit." />
            <div className="space-y-1.5" role="group" aria-label="Floor selector">
              {g.floors.map((fl) => (
                <button key={fl.index} type="button" onClick={() => {
                  setSelectedFloor(fl.index);
                  const fp = floorPlans.find((p) => (p.floor_plan?.assigned_floor ?? 0) === fl.index);
                  if (fp) setActivePlanId(fp.id);
                }}
                  className={cn(
                    "flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition-colors",
                    selectedFloor === fl.index ? "border-bronze bg-beige-100/70 font-semibold" : "border-line hover:border-charcoal-300",
                  )}>
                  <span>
                    {fl.label || (fl.index === 0 ? "Ground floor" : `Floor ${fl.index}`)}
                    {fl.index > 0 && fl.plan_verified === false && (
                      <span className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-medium text-amber-800">Plan missing</span>
                    )}
                  </span>
                  <span className="text-[11px] text-charcoal-500">{fl.height} m</span>
                </button>
              ))}
            </div>
            {!locked && (
              <div className="mt-2.5 flex gap-1.5">
                <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} disabled={g.floors.length >= 60}
                  onClick={() => update((d) => { d.floors.push({ index: d.floors.length, height: d.floors[d.floors.length - 1].height, label: `Floor ${d.floors.length}` }); d.provenance.floor_count = "user_confirmed"; })}>Add floor</Button>
                <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} disabled={g.floors.length <= 1}
                  onClick={() => update((d) => { const top = d.floors.length - 1; d.floors.pop(); if (selectedFloor >= d.floors.length) setSelectedFloor(d.floors.length - 1); d.openings = d.openings.filter((o) => o.floor < top); d.balconies = d.balconies.filter((b) => b.floor < top); d.provenance.floor_count = "user_confirmed"; })}>Remove</Button>
              </div>
            )}
          </Card>

          <Card>
            <SectionTitle title="Floor plans" action={<ButtonLink href={`/projects/${project.id}/inputs`} size="sm" variant="ghost">Manage</ButtonLink>} />
            {floorPlans.length === 0 ? (
              <p className="text-xs text-charcoal-500">No analysed floor plan yet. Upload a PDF/PNG plan or trace manually in the 2D editor.</p>
            ) : (
              <div className="space-y-1.5">
                {floorPlans.map((fp) => (
                  <button key={fp.id} type="button" onClick={() => {
                    setActivePlanId(fp.id);
                    if (fp.floor_plan?.assigned_floor !== undefined && fp.floor_plan.assigned_floor < g.floors.length) {
                      setSelectedFloor(fp.floor_plan.assigned_floor);
                    }
                  }}
                    className={cn("w-full rounded-lg border px-2.5 py-2 text-left text-xs", activePlan?.id === fp.id ? "border-bronze bg-beige-100/60" : "border-line hover:border-charcoal-300")}>
                    <div className="flex items-center justify-between gap-1 font-medium">
                      <span className="truncate">{fp.original_filename}</span>
                      <Badge tone={fp.floor_plan?.scale_status === "calibrated" ? "success" : "warning"}>
                        {fp.floor_plan?.scale_status === "calibrated" ? "Scaled" : "Px"}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-[11px] text-charcoal-500">{fp.view.replace(/_/g, " ")}</p>
                  </button>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <SectionTitle title={`Photographs (${photos.length})`} action={<ButtonLink href={`/projects/${project.id}/inputs`} size="sm" variant="ghost">Upload</ButtonLink>} />
            {photos.length === 0 ? (
              <p className="text-xs text-charcoal-500">No active photographs uploaded yet. Upload front/rear/side photos in Building inputs.</p>
            ) : (
              <div className="space-y-2">
                {photos.map((ph) => (
                  <div key={ph.id} className="overflow-hidden rounded-lg border border-line bg-white">
                    <button type="button" onClick={() => setPhotoPreview({ input: ph, overlay: false })} className="relative block h-24 w-full bg-mist">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img alt={ph.original_filename} src={api.uploads.fileUrl(ph.id)} className="size-full object-cover" />
                      <span className="absolute bottom-1 right-1 inline-flex items-center gap-1 rounded bg-charcoal/75 px-1.5 py-0.5 text-[10px] text-white"><Eye className="size-3" />Inspect</span>
                    </button>
                    <div className="space-y-1.5 p-2 text-xs">
                      <p className="truncate font-medium">{ph.original_filename}</p>
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        {canEdit ? (
                          <select aria-label={`${ph.original_filename} facade view`} className="h-6 max-w-[120px] rounded border border-line bg-white px-1 text-[11px]"
                            value={ph.view}
                            onChange={async (e) => {
                              try {
                                await api.uploads.update(ph.id, { view: e.target.value, reanalyze: true });
                                toast.success(`Assigned photograph to ${e.target.value.replace(/_/g, " ")}`);
                                await inputs.reload();
                              } catch (err) { toast.error(errorMessage(err)); }
                            }}>
                            <option value="front">Front</option>
                            <option value="rear">Rear</option>
                            <option value="left">Left side</option>
                            <option value="right">Right side</option>
                            <option value="front_left_perspective">Front-left perspective</option>
                            <option value="front_right_perspective">Front-right perspective</option>
                            <option value="interior">Interior</option>
                            <option value="other">Other</option>
                          </select>
                        ) : <Badge>{ph.view.replace(/_/g, " ")}</Badge>}
                        <Badge tone={ph.status === "analyzed" ? "success" : "danger"}>{ph.status}</Badge>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* CENTER COLUMN: SECTION C (2D FOOTPRINT EDITOR) + SECTION E (3D BUILDING PREVIEW) */}
        <div className="min-w-0 space-y-5">
          <div ref={editorRef}>
            <Card>
              <SectionTitle title="Interactive 2D footprint & wall editor"
                description="Trace irregular L/U/polygon walls, place openings, or calibrate pixel scale against your uploaded floor plan." />
              <FloorplanWorkbench
                key={`${activePlan?.id ?? "grid"}-${selectedFloor}`}
                input={activePlan}
                geometry={g}
                floorIndex={selectedFloor}
                dimUnit={dimUnit}
                readOnly={locked}
                canUndo={past.length > 0}
                canRedo={future.length > 0}
                selectedEntityId={selectedEntityId}
                onSelectEntity={setSelectedEntityId}
                onUndo={undo}
                onRedo={redo}
                onReset={() => { setG(structuredClone(version.geometry)); setPast([]); setFuture([]); setDirty(false); setServerErrors([]); }}
                onSaveChanges={() => void save(false)}
                onGeometryChange={applyGeometry}
                onUpdated={() => { void inputs.reload(); void summary.reload(); void reloadProject(); }}
              />
              {version.elevation_count > 0 && dirty && (
                <div className="mt-3">
                  <Notice tone="info" title="Generated elevations preserved">
                    Saving structural edits creates a new structure version and flags existing elevations as needing review without deleting or mutating them.
                  </Notice>
                </div>
              )}
            </Card>
          </div>

          {/* SECTION E – ACTUAL INTERACTIVE 3D BUILDING PREVIEW */}
          <div ref={viewerRef}>
            <Card padded={false} className={cn("overflow-hidden", fullscreen3D && "fixed inset-4 z-50 flex flex-col bg-white shadow-2xl")}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Box className="size-4 text-bronze" />
                  <span className="font-medium">Interactive 3D structural model</span>
                  <Badge tone={hasModelReady && homeSceneErrors.length === 0 ? "success" : "warning"}>
                    {liveHomeScene ? `HomeScene v${liveHomeScene.schema_version} · ${hasModelReady && homeSceneErrors.length === 0 ? "Ready" : "Pending"}` : "Pending"}
                  </Badge>
                  {dirty && <Badge tone="warning">Unsaved changes</Badge>}
                  {g.preliminary && <Badge tone="warning">Preliminary estimate</Badge>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex gap-0.5 rounded-lg bg-mist p-0.5" role="group" aria-label="Structure camera view">
                    {REVIEW_VIEWS.map((x) => (
                      <button key={x.v} type="button" aria-pressed={view === x.v} onClick={() => setView(x.v)}
                        className={cn("rounded-md px-2 py-1 text-xs font-medium", view === x.v ? "bg-charcoal text-white" : "text-charcoal-500 hover:text-charcoal")}>{x.label}</button>
                    ))}
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Download className="size-3.5" />}
                    disabled={!hasModelReady || glbFeedback.state === "exporting"}
                    loading={glbFeedback.state === "exporting"}
                    onClick={async () => {
                      if (!threeViewerRef.current || !liveHomeScene) {
                        const msg = "3D scene is still initializing; wait a moment and retry.";
                        setGlbFeedback({ state: "error", message: msg });
                        toast.error(msg);
                        return;
                      }
                      setGlbFeedback({ state: "exporting" });
                      try {
                        const res = await threeViewerRef.current.exportGlb(liveHomeScene);
                        const url = URL.createObjectURL(res.blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = res.filename;
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                        const kb = (res.summary.byteLength / 1024).toFixed(1);
                        const msg = `Exported ${res.filename} (${kb} KB, ${res.summary.meshCount} meshes)`;
                        setGlbFeedback({ state: "success", message: msg });
                        toast.success(msg);
                      } catch (err) {
                        const msg = errorMessage(err);
                        setGlbFeedback({ state: "error", message: msg });
                        toast.error(msg);
                      }
                    }}
                  >
                    Export GLB
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => { setView("perspective"); setHiddenFloors([]); setCameraSeed((s) => s + 1); }} title="Reset camera">Reset</Button>
                  <Button size="sm" variant="ghost" onClick={() => setFullscreen3D((f) => !f)} title={fullscreen3D ? "Exit fullscreen" : "Fullscreen"}>
                    {fullscreen3D ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4 border-b border-line bg-mist/40 px-4 py-1.5 text-xs">
                <Checkbox label="Dimensions" checked={showDims} onChange={setShowDims} />
                <Checkbox label="Ortho" checked={ortho} onChange={setOrtho} />
                <Checkbox label="Wireframe" checked={wireframe} onChange={setWireframe} />
                <Checkbox label="Split floors" checked={explodeFloors} onChange={setExplodeFloors} />
                <Checkbox label="Structural elements" checked={showStructural} onChange={setShowStructural} />
                {g.floors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 border-l border-line pl-3" role="group" aria-label="Floor visibility">
                    <span className="text-[11px] font-medium text-charcoal-500">Floors:</span>
                    {g.floors.map((fl) => {
                      const shown = !hiddenFloors.includes(fl.index);
                      return (
                        <button
                          key={fl.index}
                          type="button"
                          aria-pressed={shown}
                          onClick={() =>
                            setHiddenFloors((prev) => (prev.includes(fl.index) ? prev.filter((i) => i !== fl.index) : [...prev, fl.index]))
                          }
                          className={cn(
                            "rounded border px-1.5 py-0.5 text-[11px] font-medium",
                            shown ? "border-bronze bg-bronze/10 text-charcoal" : "border-line bg-white text-charcoal-400 line-through",
                          )}
                        >
                          {fl.index === 0 ? "G" : `F${fl.index}`}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {glbFeedback.state !== "idle" && glbFeedback.message && (
                <div className={cn("border-b border-line px-4 py-1.5 text-xs", glbFeedback.state === "error" ? "bg-danger/10 text-danger" : "bg-success/10 text-success")}>
                  {glbFeedback.message}
                </div>
              )}
              <div className={cn("relative", fullscreen3D ? "flex-1 min-h-[480px]" : "h-[430px]")}>
                {!hasModelReady ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 bg-mist/40 p-6 text-center">
                    <AlertTriangle className="size-9 text-warning" />
                    <div>
                      <p className="font-semibold text-charcoal">3D model awaiting confirmed dimensions</p>
                      <p className="mt-1 max-w-md text-xs text-charcoal-500">
                        Front building width or depth is currently unknown. Enter dimensions on the right panel, calibrate your floor plan, or click Rebuild 3D to generate the model.
                      </p>
                    </div>
                    {canEdit && <Button size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => void executeRebuild3D(false)}>Rebuild 3D</Button>}
                  </div>
                ) : materials ? (
                  <LazyViewer
                    ref={threeViewerRef}
                    key={cameraSeed}
                    geometry={rafG ?? g}
                    design={design}
                    materials={materials}
                    view={view}
                    ortho={ortho}
                    showDimensions={showDims}
                    wireframe={wireframe}
                    explodeFloors={explodeFloors ? 1.2 : 0}
                    showStructural={showStructural}
                    hiddenFloors={hiddenFloors}
                    selectedElementId={selectedEntityId}
                    onSelectElement={setSelectedEntityId}
                    lighting={DEFAULT_LIGHTING}
                  />
                ) : null}
              </div>
              <div className="grid grid-cols-2 divide-x divide-line border-t border-line text-center text-[13px] sm:grid-cols-4">
                <div className="py-2"><p className="text-charcoal-500">Footprint bounding</p><p className="font-medium">{g.width_known === false ? "Unknown" : `${g.width} × ${g.depth} m`}</p></div>
                <div className="py-2"><p className="text-charcoal-500">Total wall height</p><p className="font-medium">{formatMetres(constructedHeightM)}{constructedHeightM < wallHeight(g) - 0.05 ? " (built)" : ""}</p></div>
                <div className="py-2"><p className="text-charcoal-500">Scene v{version.version_number} · Walls</p><p className="font-medium">{intWallsCount} / {extWallsCount}</p></div>
                <div className="py-2"><p className="text-charcoal-500">Openings · Structural</p><p className="font-medium">{g.openings.length} · {liveHomeScene ? `${liveHomeScene.beams.length}B/${liveHomeScene.columns.length}C` : "—"}</p></div>
              </div>
            </Card>
          </div>
        </div>

        {/* SECTION D – DIMENSIONS AND STRUCTURAL PROPERTIES PANEL */}
        <div ref={dimsRef} className="min-w-0 space-y-4">
          <Card>
            <SectionTitle title="Main dimensions"
              description="Consistent unit conversion (10 m = 1000 cm = 10000 mm)."
              action={
                <Select aria-label="Display unit" className="h-8 w-24 text-xs" value={dimUnit} onChange={(e) => setDimUnit(e.target.value as DimensionUnit)}>
                  <option value="m">Metres</option>
                  <option value="cm">cm</option>
                  <option value="mm">mm</option>
                </Select>
              } />
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-line text-left text-[11px] font-medium text-charcoal-400">
                    <th className="py-1 pr-1.5">Dimension</th>
                    <th className="py-1 pr-1.5">Value</th>
                    <th className="py-1 pr-1">Source</th>
                    <th className="py-1 pr-1">Status</th>
                    <th className="py-1 text-right">Confirm</th>
                  </tr>
                </thead>
                <tbody>
                  <ScalarRow label="Site width" valueM={g.site_width ?? 0} isKnown={g.site_width_known === true && g.site_width !== null && g.site_width !== undefined} dimUnit={dimUnit}
                    provenance={g.provenance.site_width ?? "inferred"} sourceType={g.dimension_meta?.site_width?.source_type} readOnly={locked}
                    onChangeM={(v) => changeScalar("site_width", v)} onConfirm={(c) => setProv("site_width", c)}
                    onSourceChange={(s) => setDimSource("site_width", s)} />
                  <ScalarRow label="Site depth" valueM={g.site_depth ?? 0} isKnown={g.site_depth_known === true && g.site_depth !== null && g.site_depth !== undefined} dimUnit={dimUnit}
                    provenance={g.provenance.site_depth ?? "inferred"} sourceType={g.dimension_meta?.site_depth?.source_type} readOnly={locked}
                    onChangeM={(v) => changeScalar("site_depth", v)} onConfirm={(c) => setProv("site_depth", c)}
                    onSourceChange={(s) => setDimSource("site_depth", s)} />
                  <ScalarRow label="Front width" valueM={g.width} isKnown={g.width_known !== false} dimUnit={dimUnit}
                    provenance={g.provenance.width} sourceType={g.dimension_meta?.width?.source_type} readOnly={locked}
                    onChangeM={(v) => changeScalar("width", v)} onConfirm={(c) => setProv("width", c)}
                    onSourceChange={(s) => setDimSource("width", s)} />
                  <ScalarRow label="Depth" valueM={g.depth} isKnown={g.depth_known !== false} dimUnit={dimUnit}
                    provenance={g.provenance.depth} sourceType={g.dimension_meta?.depth?.source_type} readOnly={locked}
                    onChangeM={(v) => changeScalar("depth", v)} onConfirm={(c) => setProv("depth", c)}
                    onSourceChange={(s) => setDimSource("depth", s)} />
                  <tr className="border-b border-line">
                    <td className="py-2 pr-1.5 text-[13px] text-charcoal-500">Total height</td>
                    <td className="py-2 pr-1.5 text-sm font-medium">
                      {Math.round(constructedHeightM * UNIT_FACTOR[dimUnit] * 100) / 100} {dimUnit}
                      {unverifiedUpperFloors.length > 0 && <span className="block text-[10px] font-normal text-charcoal-400">Built G-floor ({Math.round(wallHeight(g) * UNIT_FACTOR[dimUnit] * 100) / 100} {dimUnit} w/ F{unverifiedUpperFloors[0].index})</span>}
                    </td>
                    <td className="py-2 pr-1 text-xs text-charcoal-400">Computed</td>
                    <td className="py-2 pr-1"><StatusPill s={heightsConfirmed ? "confirmed" : "needs_review"} /></td>
                    <td />
                  </tr>
                  <ScalarRow label="Plinth height" valueM={g.plinth_height} dimUnit={dimUnit}
                    provenance={g.provenance.plinth_height} sourceType={g.dimension_meta?.plinth_height?.source_type} readOnly={locked}
                    onChangeM={(v) => changeScalar("plinth_height", v)} onConfirm={(c) => setProv("plinth_height", c)}
                    onSourceChange={(s) => setDimSource("plinth_height", s)} />
                  <ScalarRow label="Wall thickness" valueM={g.wall_thickness ?? 0.23} dimUnit={dimUnit}
                    provenance={g.provenance.wall_thickness ?? "inferred"} sourceType={g.dimension_meta?.wall_thickness?.source_type} stepM={0.01} readOnly={locked}
                    onChangeM={(v) => update((d) => { d.wall_thickness = Math.max(0.08, Math.min(1.2, v)); d.provenance.wall_thickness = "user_confirmed"; })}
                    onConfirm={(c) => setProv("wall_thickness", c)} onSourceChange={(s) => setDimSource("wall_thickness", s)} />
                  {g.floors.map((f: Floor) => (
                    <ScalarRow key={f.index} label={`${f.index === 0 ? "Ground floor" : `Floor ${f.index}`} height`}
                      valueM={f.height} dimUnit={dimUnit} provenance={floorProv(f.index)} readOnly={locked}
                      onChangeM={(v) => update((d) => { d.floors[f.index].height = v; d.provenance[`floor_${f.index}_height`] = "user_confirmed"; })}
                      onConfirm={(c) => update((d) => { d.provenance[`floor_${f.index}_height`] = c ? "user_confirmed" : "inferred"; if (!c) d.provenance.floor_height = "inferred"; })} />
                  ))}
                </tbody>
              </table>
            </div>
            {!locked && !allFloorsConfirmed && (
              <div className="mt-3">
                <Button size="sm" variant="ghost" icon={<CheckCircle2 className="size-4" />}
                  onClick={() => update((d) => d.floors.forEach((f) => { d.provenance[`floor_${f.index}_height`] = "user_confirmed"; }))}>
                  Confirm all floor heights
                </Button>
              </div>
            )}
          </Card>

          <Card>
            <SectionTitle title="Structural elements summary" />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-mist px-3 py-2"><span className="text-charcoal-500">Floors:</span> <b>{g.floors.length}</b></div>
              <div className="rounded-lg bg-mist px-3 py-2"><span className="text-charcoal-500">Walls:</span> <b>{extWallsCount + intWallsCount}</b></div>
              <div className="rounded-lg bg-mist px-3 py-2"><span className="text-charcoal-500">Doors:</span> <b>{doorsCount}</b></div>
              <div className="rounded-lg bg-mist px-3 py-2"><span className="text-charcoal-500">Windows:</span> <b>{windowsCount}</b></div>
              <div className="rounded-lg bg-mist px-3 py-2"><span className="text-charcoal-500">Columns / Pillars:</span> <b>{totalCols}</b></div>
              <div className="rounded-lg bg-mist px-3 py-2"><span className="text-charcoal-500">Balconies:</span> <b>{g.balconies.length}</b></div>
              <div className="col-span-2 rounded-lg bg-mist px-3 py-2"><span className="text-charcoal-500">Staircase:</span> <b>{g.staircase ? `${g.staircase.shape ?? "straight"} · ${g.staircase.position.replace("_", " ")} (${g.staircase.width}×${g.staircase.depth} m)` : "None"}</b></div>
            </div>
            {version.validation?.checks && (
              <p className="mt-2 text-[11px] text-charcoal-500">
                Validation tolerance: ±{version.validation.tolerance_m} m
                {version.validation.checks.discrepancy_m !== undefined ? ` · Footprint delta: ${String(version.validation.checks.discrepancy_m)} m` : ""}
              </p>
            )}
            {paramValidation && (
              <div className="mt-2 space-y-1 text-[11px] text-charcoal-600">
                <p>
                  Footprint: <b>{paramValidation.metrics.footprintAreaM2.toFixed(2)} m²</b> · Net wall:{" "}
                  <b>{paramValidation.metrics.netWallAreaM2.toFixed(1)} m²</b> · WWR:{" "}
                  <b>{Math.round(paramValidation.metrics.windowToWallRatio * 100)}%</b>
                </p>
                <p className="text-charcoal-500">
                  Measurements: {paramValidation.metrics.verifiedCount} confirmed · {paramValidation.metrics.inferredCount} inferred ·{" "}
                  {paramValidation.metrics.unknownCount} unknown
                </p>
              </div>
            )}
          </Card>

          {(() => {
            const bp = version.validation?.checks?.blueprint_comparison as Record<string, unknown> | undefined;
            if (!bp) return null;
            const rows: { item: string; blueprint: string; model3d: string; match: boolean }[] = [
              {
                item: "Site bounds",
                blueprint: bp.site_bounds_text ? String(bp.site_bounds_text) : (bp.site_width_m ? `${bp.site_width_m} × ${bp.site_depth_m} m` : "—"),
                model3d: g.site_width && g.site_depth ? `${g.site_width} × ${g.site_depth} m` : "Unset",
                match: Boolean(g.site_width && g.site_depth),
              },
              {
                item: "Footprint (W×D×H)",
                blueprint: bp.site_width_m ? `${bp.site_width_m} × ${bp.site_depth_m} m` : "—",
                model3d: `${g.width} × ${g.depth} × ${Number(bp.building_height_m ?? constructedHeightM).toFixed(2)} m`,
                match: !bp.site_width_m || (Math.abs(Number(bp.site_width_m) - g.width) < 0.25 && Math.abs(Number(bp.site_depth_m) - g.depth) < 0.25),
              },
              {
                item: "Walls (CAD / axes)",
                blueprint: bp.specified_walls != null ? `${bp.specified_walls} CAD segments` : "—",
                model3d: `${extWallsCount + intWallsCount} walls (${intWallsCount} interior)`,
                match: (extWallsCount + intWallsCount) > 0,
              },
              {
                item: "Rooms",
                blueprint: bp.specified_rooms != null ? `${bp.specified_rooms}` : "—",
                model3d: bp.detected_rooms != null ? `~${bp.detected_rooms} enclosed zones` : "—",
                match: bp.specified_rooms != null && bp.detected_rooms != null && Math.abs(Number(bp.specified_rooms) - Number(bp.detected_rooms)) <= 1,
              },
              {
                item: "Doors",
                blueprint: bp.specified_doors != null ? `${bp.specified_doors}` : "—",
                model3d: `${doorsCount}`,
                match: bp.specified_doors != null ? Number(bp.specified_doors) === doorsCount : doorsCount > 0,
              },
              {
                item: "Windows",
                blueprint: bp.specified_windows != null ? `${bp.specified_windows}` : "—",
                model3d: `${windowsCount}`,
                match: bp.specified_windows != null ? Number(bp.specified_windows) === windowsCount : windowsCount > 0,
              },
              {
                item: "Floors verified",
                blueprint: bp.sheet ? `Sheet ${bp.sheet}` : `${floorPlans.length} plan sheet(s)`,
                model3d: unverifiedUpperFloors.length > 0 ? `${g.floors.length - unverifiedUpperFloors.length}/${g.floors.length} (${unverifiedUpperFloors.map((u) => `F${u.index}`).join(",")} missing)` : `${g.floors.length}/${g.floors.length}`,
                match: unverifiedUpperFloors.length === 0,
              },
            ];
            return (
              <Card>
                <SectionTitle
                  title="Blueprint-to-3D validation"
                  description={bp.project_title ? `${String(bp.project_title)}${bp.drawing_scale ? ` · Scale ${bp.drawing_scale}` : ""}` : "Compare uploaded drawing specs against 3D model geometry."}
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-line text-left text-[11px] font-medium text-charcoal-400">
                        <th className="py-1 pr-2">Element</th>
                        <th className="py-1 pr-2">Blueprint</th>
                        <th className="py-1 pr-2">3D Model</th>
                        <th className="py-1 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.item} className="border-b border-line last:border-0">
                          <td className="py-1.5 pr-2 font-medium text-charcoal">{r.item}</td>
                          <td className="py-1.5 pr-2 text-charcoal-600">{r.blueprint}</td>
                          <td className="py-1.5 pr-2 font-medium text-charcoal">{r.model3d}</td>
                          <td className="py-1.5 text-right">
                            <StatusPill s={r.match ? "confirmed" : "needs_review"} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {Boolean(bp.scale_discrepancy_note) && (
                  <p className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900">
                    {String(bp.scale_discrepancy_note)}
                  </p>
                )}
              </Card>
            );
          })()}

          <Card>
            <SectionTitle title="Roof" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Type" htmlFor="roof_type">
                <Select id="roof_type" disabled={locked} value={g.roof.type} onChange={(e) => update((d) => { d.roof.type = e.target.value as StructureGeometry["roof"]["type"]; })}>
                  <option value="flat">Flat</option><option value="gable">Gable</option><option value="hip">Hip</option><option value="shed">Shed</option>
                </Select>
              </Field>
              {g.roof.type === "flat" ? (
                <Field label="Parapet (m)" htmlFor="parapet"><Input id="parapet" disabled={locked} type="number" step={0.05} min={0} max={2.5} value={g.roof.parapet_height} onChange={(e) => update((d) => { d.roof.parapet_height = Number(e.target.value); })} /></Field>
              ) : (
                <>
                  <Field label="Pitch (°)" htmlFor="pitch"><Input id="pitch" disabled={locked} type="number" step={1} min={5} max={60} value={g.roof.pitch_deg} onChange={(e) => update((d) => { d.roof.pitch_deg = Number(e.target.value); })} /></Field>
                  <Field label="Overhang (m)" htmlFor="overhang"><Input id="overhang" disabled={locked} type="number" step={0.05} min={0} max={2} value={g.roof.overhang} onChange={(e) => update((d) => { d.roof.overhang = Number(e.target.value); })} /></Field>
                </>
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* DETAILED STRUCTURAL ELEMENT TABLES */}
      <div ref={openingsRef} className="grid gap-5 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <SectionTitle title={`Openings (${g.openings.length})`} description="Verify opening types, heights (marked Unknown if inferred only from a 2D plan), and coordinates."
            action={!locked && (
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" icon={<Wand2 className="size-4" />} loading={busy === "suggest"}
                  onClick={async () => {
                    setBusy("suggest");
                    try {
                      const r = await api.structures.suggestOpenings(project.id);
                      update((d) => { d.openings = [...d.openings, ...r.openings.filter((o) => !d.openings.some((x) => x.facade === o.facade && x.floor === o.floor && o.x < x.x + x.width && x.x < o.x + o.width))]; });
                      toast.info(r.note);
                    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
                  }}>Suggest layout</Button>
                <Button size="sm" icon={<Plus className="size-4" />} onClick={() => update((d) => { d.openings.push({ id: uid("op"), facade: "front", floor: selectedFloor, type: "window", subtype: "single_window", x: 0.5, width: 1.2, sill: 0.9, height: 1.2, height_known: true, verification_status: "confirmed", provenance: "user_confirmed" }); })}>Add</Button>
              </div>
            )} />
          {g.openings.length === 0 ? <p className="text-sm text-charcoal-500">No openings. Use Suggest layout or Add opening in the 2D editor.</p> : (
            <div className="scroll-thin -mx-1 overflow-x-auto">
              <table className="w-full min-w-[780px] text-[13px]">
                <thead><tr className="text-left text-xs text-charcoal-500"><th className="px-1 py-1.5 font-medium">Facade</th><th className="px-1 font-medium">Floor</th><th className="px-1 font-medium">Type / Subtype</th><th className="px-1 font-medium">x (m)</th><th className="px-1 font-medium">W (m)</th><th className="px-1 font-medium">Sill</th><th className="px-1 font-medium">H (m)</th><th className="px-1 font-medium">Status</th><th /></tr></thead>
                <tbody>
                  {[...g.openings].sort((a, b) => FACADES.indexOf(a.facade) - FACADES.indexOf(b.facade) || a.floor - b.floor || a.x - b.x).map((o) => (
                    <tr key={o.id} onClick={() => setSelectedEntityId(o.id)} className={cn("cursor-pointer border-t border-line transition-colors", selectedEntityId === o.id && "bg-beige-100/80")}>
                      <td className="px-1 py-1.5">
                        <div className="flex items-center gap-1">
                          <select aria-label="Facade" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={o.facade} onChange={(e) => updOpening(o.id, { facade: e.target.value as Facade })}>{FACADES.map((f) => <option key={f}>{f}</option>)}</select>
                          {o.wall_id && <span className="rounded bg-mist px-1 text-[10px] text-charcoal-500">{o.wall_id}</span>}
                        </div>
                      </td>
                      <td className="px-1"><select aria-label="Floor" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={o.floor} onChange={(e) => updOpening(o.id, { floor: Number(e.target.value) })}>{g.floors.map((f) => <option key={f.index} value={f.index}>{f.index === 0 ? "G" : f.index}</option>)}</select></td>
                      <td className="flex flex-wrap items-center gap-1 px-1 py-1.5">
                        <select aria-label="Type" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={o.type} onChange={(e) => updOpening(o.id, { type: e.target.value as OpeningType, ...(e.target.value === "door" || e.target.value === "garage" ? { sill: 0 } : {}) })}>{["window", "door", "garage", "ventilator", "opening"].map((t) => <option key={t}>{t}</option>)}</select>
                        <select aria-label="Opening subtype" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1 text-xs" value={o.subtype ?? ""} onChange={(e) => updOpening(o.id, { subtype: (e.target.value || undefined) as OpeningSubtype | undefined })}>
                          <option value="">Default</option>
                          {SUBTYPES.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
                        </select>
                        {o.type === "door" && o.swing_direction && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700" title="Door swing direction">
                            {o.swing_direction.replace("_", " ")}
                          </span>
                        )}
                      </td>
                      {(["x", "width", "sill", "height"] as const).map((k) => (
                        <td key={k} className="px-1">
                          {locked ? o[k] : <NumberCell label={k} value={o[k]} onChange={(v) => updOpening(o.id, k === "height" ? { height: v, height_known: true } : { [k]: v })} className="w-16" />}
                          {k === "height" && o.height_known === false && <span className="ml-1 text-[10px] text-warning">Unknown</span>}
                        </td>
                      ))}
                      <td className="px-1"><StatusPill s={o.verification_status ?? (o.provenance === "user_confirmed" ? "confirmed" : "inferred")} /></td>
                      <td className="px-1 text-right">{!locked && <IconButton label="Remove opening" onClick={() => update((d) => { d.openings = d.openings.filter((x) => x.id !== o.id); })}><Trash2 className="size-4" /></IconButton>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <SectionTitle title={`Balconies (${g.balconies.length})`} action={!locked && g.floors.length > 1 && (
            <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => update((d) => { d.balconies.push({ id: uid("bal"), facade: "front", floor: 1, x: 1, width: Math.min(3, d.width - 2), depth: 1.2, provenance: "user_confirmed" }); })}>Add balcony</Button>
          )} />
          {g.balconies.length === 0 ? <p className="text-sm text-charcoal-500">No balconies.</p> : (
            <table className="w-full text-[13px]">
              <thead><tr className="text-left text-xs text-charcoal-500"><th className="py-1.5 font-medium">Facade</th><th className="font-medium">Floor</th><th className="font-medium">x</th><th className="font-medium">Width</th><th className="font-medium">Projection</th><th className="font-medium">Kind</th><th /></tr></thead>
              <tbody>
                {g.balconies.map((b) => (
                  <tr key={b.id} className="border-t border-line">
                    <td className="py-1.5"><select aria-label="Facade" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={b.facade} onChange={(e) => updBalcony(b.id, { facade: e.target.value as Facade })}>{FACADES.map((f) => <option key={f}>{f}</option>)}</select></td>
                    <td><select aria-label="Floor" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={b.floor} onChange={(e) => updBalcony(b.id, { floor: Number(e.target.value) })}>{g.floors.filter((f) => f.index > 0).map((f) => <option key={f.index} value={f.index}>{f.index}</option>)}</select></td>
                    {(["x", "width", "depth"] as const).map((k) => <td key={k}>{locked ? b[k] : <NumberCell label={k} value={b[k]} onChange={(v) => updBalcony(b.id, { [k]: v })} className="w-16" />}</td>)}
                    <td><select aria-label="Balcony kind" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1 text-xs" value={b.kind ?? "projected"} onChange={(e) => updBalcony(b.id, { kind: e.target.value as "projected" | "recessed" })}><option value="projected">Projected</option><option value="recessed">Recessed</option></select></td>
                    <td className="text-right">{!locked && <IconButton label="Remove balcony" onClick={() => update((d) => { d.balconies = d.balconies.filter((x) => x.id !== b.id); })}><Trash2 className="size-4" /></IconButton>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card>
          <SectionTitle title={`Porches (${(g.porches ?? []).length})`} action={!locked && (
            <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => update((d) => { (d.porches ??= []).push({ id: uid("por"), facade: "front", x: Math.max(0, d.width * 0.25), width: Math.min(3.2, d.width * 0.5), depth: 1.8, roof_type: "flat", pillar_count: 2, has_steps: true, provenance: "user_confirmed" }); })}>Add porch</Button>
          )} />
          {(g.porches ?? []).length === 0 ? <p className="text-sm text-charcoal-500">No porches.</p> : (
            <div className="scroll-thin -mx-1 overflow-x-auto">
              <table className="w-full min-w-[540px] text-[13px]">
                <thead><tr className="text-left text-xs text-charcoal-500"><th className="px-1 py-1.5 font-medium">Facade</th><th className="px-1 font-medium">x</th><th className="px-1 font-medium">Width</th><th className="px-1 font-medium">Depth</th><th className="px-1 font-medium">Roof</th><th className="px-1 font-medium">Pillars</th><th className="px-1 font-medium">Steps</th><th /></tr></thead>
                <tbody>
                  {(g.porches ?? []).map((pr) => (
                    <tr key={pr.id} className="border-t border-line">
                      <td className="px-1 py-1.5"><select aria-label="Porch facade" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={pr.facade} onChange={(e) => updPorch(pr.id, { facade: e.target.value as Facade })}>{FACADES.map((f) => <option key={f}>{f}</option>)}</select></td>
                      {(["x", "width", "depth"] as const).map((k) => <td key={k} className="px-1">{locked ? pr[k] : <NumberCell label={`Porch ${k}`} value={pr[k]} onChange={(v) => updPorch(pr.id, { [k]: v })} className="w-16" />}</td>)}
                      <td className="px-1"><select aria-label="Porch roof" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={pr.roof_type} onChange={(e) => updPorch(pr.id, { roof_type: e.target.value as Porch["roof_type"] })}><option value="flat">Flat</option><option value="sloped">Sloped</option></select></td>
                      <td className="px-1">{locked ? pr.pillar_count : <NumberCell label="Porch pillars" value={pr.pillar_count} step={1} min={0} onChange={(v) => updPorch(pr.id, { pillar_count: Math.max(0, Math.min(8, Math.round(v))) })} className="w-14" />}</td>
                      <td className="px-1"><Checkbox label="" checked={pr.has_steps} disabled={locked} onChange={(v) => updPorch(pr.id, { has_steps: v })} /></td>
                      <td className="px-1 text-right">{!locked && <IconButton label="Remove porch" onClick={() => update((d) => { d.porches = (d.porches ?? []).filter((x) => x.id !== pr.id); })}><Trash2 className="size-4" /></IconButton>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <SectionTitle title={`Pillars (${(g.pillars ?? []).length})`} action={!locked && (
            <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => update((d) => { (d.pillars ??= []).push({ id: uid("pil"), facade: "front", floor: selectedFloor, x: 0.4, width: 0.35, depth: 0.35, offset: 0.25, style: "square", provenance: "user_confirmed" }); })}>Add pillar</Button>
          )} />
          {(g.pillars ?? []).length === 0 ? <p className="text-sm text-charcoal-500">No standalone pillars.</p> : (
            <div className="scroll-thin -mx-1 overflow-x-auto">
              <table className="w-full min-w-[540px] text-[13px]">
                <thead><tr className="text-left text-xs text-charcoal-500"><th className="px-1 py-1.5 font-medium">Facade</th><th className="px-1 font-medium">Floor</th><th className="px-1 font-medium">x</th><th className="px-1 font-medium">W</th><th className="px-1 font-medium">D</th><th className="px-1 font-medium">Offset</th><th className="px-1 font-medium">Style</th><th /></tr></thead>
                <tbody>
                  {(g.pillars ?? []).map((p) => (
                    <tr key={p.id} className="border-t border-line">
                      <td className="px-1 py-1.5"><select aria-label="Pillar facade" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={p.facade} onChange={(e) => updPillar(p.id, { facade: e.target.value as Facade })}>{FACADES.map((f) => <option key={f}>{f}</option>)}</select></td>
                      <td className="px-1"><select aria-label="Pillar floor" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={p.floor} onChange={(e) => updPillar(p.id, { floor: Number(e.target.value) })}>{g.floors.map((f) => <option key={f.index} value={f.index}>{f.index === 0 ? "G" : f.index}</option>)}</select></td>
                      {(["x", "width", "depth", "offset"] as const).map((k) => <td key={k} className="px-1">{locked ? p[k] : <NumberCell label={`Pillar ${k}`} value={p[k]} onChange={(v) => updPillar(p.id, k === "width" && p.style !== "rectangular" ? { width: v, depth: v } : { [k]: v })} className="w-14" />}</td>)}
                      <td className="px-1"><select aria-label="Pillar style" disabled={locked} className="h-8 rounded-md border border-line bg-white px-1" value={p.style} onChange={(e) => updPillar(p.id, { style: e.target.value as Pillar["style"] })}><option value="square">Square</option><option value="rectangular">Rect</option><option value="round">Round</option></select></td>
                      <td className="px-1 text-right">{!locked && <IconButton label="Remove pillar" onClick={() => update((d) => { d.pillars = (d.pillars ?? []).filter((x) => x.id !== p.id); })}><Trash2 className="size-4" /></IconButton>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <SectionTitle title="Staircase" action={!locked && (g.staircase
            ? <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => update((d) => { d.staircase = null; })}>Remove</Button>
            : <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => updStair({ position: "rear_left", width: 1.2, depth: 3.0, external: false, has_headroom: true })}>Add staircase</Button>
          )} />
          {!g.staircase ? <p className="text-sm text-charcoal-500">No staircase configured.</p> : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Position" htmlFor="st_pos">
                <Select id="st_pos" disabled={locked} value={g.staircase.position} onChange={(e) => updStair({ position: e.target.value as Staircase["position"], external: e.target.value === "external_side" })}>
                  <option value="front_left">Front left</option><option value="front_right">Front right</option>
                  <option value="rear_left">Rear left</option><option value="rear_right">Rear right</option>
                  <option value="center">Center</option><option value="external_side">External side</option>
                </Select>
              </Field>
              <Field label="Shape" htmlFor="st_shape">
                <Select id="st_shape" disabled={locked} value={g.staircase.shape ?? "straight"} onChange={(e) => updStair({ shape: e.target.value as Staircase["shape"] })}>
                  <option value="straight">Straight</option><option value="l_shaped">L-shaped</option><option value="u_shaped">U-shaped</option>
                </Select>
              </Field>
              <Field label="Width (m)" htmlFor="st_w"><Input id="st_w" type="number" step={0.1} min={0.7} max={5} disabled={locked} value={g.staircase.width} onChange={(e) => updStair({ width: Number(e.target.value) })} /></Field>
              <Field label="Run / depth (m)" htmlFor="st_d"><Input id="st_d" type="number" step={0.1} min={1.2} max={10} disabled={locked} value={g.staircase.depth} onChange={(e) => updStair({ depth: Number(e.target.value) })} /></Field>
              <div className="flex flex-wrap items-center gap-4 sm:col-span-2 lg:col-span-4">
                <Checkbox label="Exterior stepped stairs" disabled={locked} checked={!!g.staircase.external || g.staircase.position === "external_side"} onChange={(v) => updStair({ external: v })} />
                <Checkbox label="Rooftop stairwell headroom" disabled={locked} checked={g.staircase.has_headroom !== false} onChange={(v) => updStair({ has_headroom: v })} />
                <ProvenanceBadge value={g.staircase.provenance} />
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* VERSION SAVE & CONFIRMATION NOTES */}
      {!locked && (
        <Card className="space-y-4">
          {(errors.length > 0 || serverErrors.length > 0) && (
            <Notice tone="danger" title="Please fix before saving"><ul className="list-disc pl-4">{[...errors, ...serverErrors].slice(0, 8).map((e) => <li key={e}>{e}</li>)}</ul></Notice>
          )}
          <Field label="Version note" htmlFor="vnote" hint="Optional — e.g. “checked against site survey”"><Textarea id="vnote" value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-[60px]" /></Field>
          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="ghost" icon={<RotateCcw className="size-4" />} disabled={!dirty} onClick={() => { setG(structuredClone(version.geometry)); setPast([]); setFuture([]); setDirty(false); setServerErrors([]); }}>Reset edits</Button>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" loading={busy === "save"} disabled={!dirty} onClick={() => void save(false)}>Save draft</Button>
              <Button icon={<Sparkles className="size-4" />} loading={busy === "confirm"} disabled={errors.length > 0} onClick={() => void save(true)}>Confirm structure</Button>
            </div>
          </div>
        </Card>
      )}

      {/* Photograph Lightbox Modal */}
      <Modal open={!!photoPreview} onClose={() => setPhotoPreview(null)} size="xl"
        title={photoPreview ? `${photoPreview.input.original_filename} (${photoPreview.input.view.replace(/_/g, " ")})` : ""}
        description="Tap any box to move, resize, reclassify or remove false positives, then click Re-Sync 3D Structure.">
        {photoPreview && (
          <div className="space-y-3">
            {photoPreview.input.status === "analyzed" ? (
              <PhotoDetectionOverlay
                input={photoPreview.input}
                imageUrl={api.uploads.fileUrl(photoPreview.input.id)}
                readOnly={!canEdit}
                onUploadSidePhoto={() => {
                  setPhotoPreview(null);
                  router.push(`/projects/${project.id}/inputs`);
                }}
                onEnterDepth={() => {
                  setPhotoPreview(null);
                  jumpToSection("dims");
                }}
                onSynced={(res) => {
                  setPhotoPreview({ input: res.input, overlay: false });
                  if (res.structure_version) {
                    setVersion(res.structure_version);
                    setVersionId(res.structure_version.id);
                    setG(structuredClone(res.structure_version.geometry));
                    setPast([]);
                    setFuture([]);
                    setDirty(false);
                  }
                  void inputs.reload();
                  void summary.reload();
                  void reloadProject();
                }}
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img alt={photoPreview.input.original_filename} className="mx-auto max-h-[70vh] rounded-lg"
                src={api.uploads.fileUrl(photoPreview.input.id)} />
            )}
          </div>
        )}
      </Modal>

      {/* Rebuild 3D Processing Modal */}
      <Modal open={rebuildModalOpen} onClose={() => setRebuildModalOpen(false)} size="md" title="Rebuild 3D Structure Model">
        <div className="space-y-4 text-sm">
          {prelimPromptMissing ? (
            <>
              <Notice tone="warning" title="Missing confirmed dimensions">
                {prelimPromptMissing.join(" and ")} remain unconfirmed or unknown. You can cancel and enter exact measurements in the Dimensions panel or calibrate a floor plan, or proceed with explicitly marked preliminary estimates.
              </Notice>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => { setRebuildModalOpen(false); dimsRef.current?.scrollIntoView({ behavior: "smooth" }); }}>Enter dimensions</Button>
                <Button onClick={() => void executeRebuild3D(true)}>Proceed with preliminary estimates</Button>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              {(["validating", "processing", "generating", "saving", "completed"] as const).map((st) => {
                const order = ["validating", "processing", "generating", "saving", "completed"];
                const curIdx = order.indexOf(rebuildStage);
                const stIdx = order.indexOf(st);
                const done = rebuildStage === "completed" || curIdx > stIdx;
                const active = rebuildStage === st;
                return (
                  <div key={st} className="flex items-center justify-between rounded-lg border border-line px-3 py-2">
                    <span className="capitalize">{st === "generating" ? "Generating 3D geometry" : st}</span>
                    {done ? <Badge tone="success">Done</Badge> : active ? <Badge tone="info">In progress</Badge> : <Badge>Pending</Badge>}
                  </div>
                );
              })}
              {rebuildStage === "failed" && <Notice tone="danger" title="Rebuild failed">{rebuildError}</Notice>}
              {(rebuildStage === "completed" || rebuildStage === "failed") && (
                <div className="flex justify-end pt-2"><Button onClick={() => setRebuildModalOpen(false)}>Close</Button></div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Restore Structure Version Confirm Dialog */}
      <ConfirmDialog
        open={!!confirmRestoreId}
        onClose={() => setConfirmRestoreId(null)}
        title={`Restore structure v${version.version_number}?`}
        confirmLabel="Restore as new version"
        message="This creates a new draft version matching the selected historical snapshot without deleting or mutating existing versions."
        onConfirm={async () => {
          if (!confirmRestoreId) return;
          try {
            const restored = await api.structures.restore(project.id, confirmRestoreId);
            toast.success(`Restored as draft v${restored.version_number}`);
            setConfirmRestoreId(null);
            setVersionId(restored.id);
            await summary.reload();
            void reloadProject();
          } catch (e) { toast.error(errorMessage(e)); }
        }}
      />

      {/* Reset from plan Confirm Dialog */}
      <ConfirmDialog
        open={confirmResetFromPlan}
        onClose={() => setConfirmResetFromPlan(false)}
        danger
        title="Reset structure from uploaded plan?"
        confirmLabel="Reset from plan"
        message="This will discard any manual dimension, footprint, wall, and opening edits and reconstruct the structure fresh from your uploaded floor plan inputs."
        onConfirm={() => {
          setConfirmResetFromPlan(false);
          void executeRebuild3D(true, false);
        }}
      />

      {/* Discard unsaved edits on version switch */}
      <ConfirmDialog
        open={!!pendingVersionId}
        onClose={() => setPendingVersionId(null)}
        danger
        title="Discard unsaved changes?"
        confirmLabel="Discard and switch"
        message="You have unsaved structural edits. Switching to another version will discard them."
        onConfirm={() => {
          const nextId = pendingVersionId;
          setPendingVersionId(null);
          if (nextId) void loadVersion(nextId);
        }}
      />
    </div>
  );
}
