"use client";

import { formatBytes, timeAgo, type BuildingInput, type DimensionUnit, type InputKind, type StructureGeometry } from "@aes/shared";
import { AlertTriangle, Box, CheckCircle2, Download, Eye, FileImage, FileText, Loader2, RefreshCw, Ruler, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { LazyImportedModelViewer } from "@/components/three/viewer-lazy";
import {
  Badge, Button, ButtonLink, Card, ConfirmDialog, Dropzone, EmptyState, ErrorState, Field, IconButton, Input, Modal, Notice, ProgressBar, SectionTitle, Select, Skeleton, useToast,
} from "@/components/ui";
import { api } from "@/lib/api";
import { useAsync, useInterval } from "@/lib/hooks";
import { uploadWithProgress } from "@/lib/upload";
import { downloadUrl, errorMessage } from "@/lib/utils";
import { useProject } from "./context";
import { FloorplanWorkbench } from "./floorplan-workbench";
import { PhotoDetectionOverlay } from "./photo-detection-overlay";

interface KindSpec {
  kind: InputKind;
  title: string;
  description: string;
  accept: string;
  exts: string[];
  maxMb: number;
  views: { value: string; label: string }[];
  icon: typeof FileText;
}

const KINDS: KindSpec[] = [
  {
    kind: "floor_plan", title: "2D floor plans", icon: FileText, maxMb: 50,
    description: "PDF (select any page per floor), JPG or PNG. Supports calibration & irregular footprints.",
    accept: ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png", exts: ["pdf", "jpg", "jpeg", "png"],
    views: [
      { value: "basement", label: "Basement" },
      { value: "ground_floor", label: "Ground floor" },
      { value: "first_floor", label: "First floor" },
      { value: "second_floor", label: "Second floor" },
      { value: "third_floor", label: "Third floor" },
      { value: "roof", label: "Roof plan" },
      { value: "site", label: "Site plan" },
      { value: "other", label: "Other" },
    ],
  },
  {
    kind: "photo", title: "Building photographs", icon: FileImage, maxMb: 20,
    description: "JPG or PNG. Classify viewing direction for accurate multi-view reconstruction.",
    accept: ".jpg,.jpeg,.png,image/jpeg,image/png", exts: ["jpg", "jpeg", "png"],
    views: [
      { value: "front", label: "Front elevation" },
      { value: "rear", label: "Rear elevation" },
      { value: "left", label: "Left-side elevation" },
      { value: "right", label: "Right-side elevation" },
      { value: "front_left_perspective", label: "Front-left perspective" },
      { value: "front_right_perspective", label: "Front-right perspective" },
      { value: "interior", label: "Interior structural photo" },
      { value: "other", label: "Other" },
    ],
  },
  {
    kind: "model3d", title: "3D / CAD models", icon: Box, maxMb: 50,
    description: "GLB, glTF (2.0), OBJ or STL. DWG, IFC, SKP and RVT need to be exported to one of these first.",
    accept: ".glb,.gltf,.obj,.stl", exts: ["glb", "gltf", "obj", "stl"],
    views: [{ value: "full_model", label: "Full building" }, { value: "other", label: "Other" }],
  },
];

interface Pending { id: string; name: string; progress: number; error?: string }

function StatusBadge({ s }: { s: BuildingInput["status"] }) {
  if (s === "analyzed") return <Badge tone="success"><CheckCircle2 className="size-3" />Analysed</Badge>;
  if (s === "failed") return <Badge tone="danger"><AlertTriangle className="size-3" />Analysis failed</Badge>;
  return <Badge tone="info"><Loader2 className="size-3 animate-spin" />Analysing</Badge>;
}

function ScaleBadge({ input }: { input: BuildingInput }) {
  if (input.kind !== "floor_plan" || input.status !== "analyzed") return null;
  const cal = (input.analysis as { calibration?: unknown } | null)?.calibration || input.floor_plan?.latest_calibration;
  const findings = input.analysis?.findings as { scale_status?: string; wall_iou?: number; segmentation_source?: string } | undefined;
  const st = input.floor_plan?.scale_status ?? findings?.scale_status;
  const wallIou = findings?.wall_iou;
  const segLabel = findings?.segmentation_source?.startsWith("neural") ? "Neural UNet" : (findings?.segmentation_source ? "OpenCV Geometric" : null);
  return (
    <>
      {cal || st === "calibrated" ? <Badge tone="success">Calibrated</Badge> : st === "relative_to_width" ? <Badge tone="info">Scaled to project width</Badge> : <Badge tone="warning">Uncalibrated</Badge>}
      {typeof wallIou === "number" && (
        <Badge tone={wallIou >= 0.5 ? "info" : "warning"} title={segLabel ? `Extracted via ${segLabel}` : undefined}>
          Wall fit {Math.round(wallIou * 100)}%{segLabel ? ` · ${segLabel}` : ""}
        </Badge>
      )}
    </>
  );
}

function AnalysisDetails({
  input,
  overlayExpanded,
  onTogglePhotoOverlay,
  onOpenWorkbench,
}: {
  input: BuildingInput;
  overlayExpanded?: boolean;
  onTogglePhotoOverlay?: () => void;
  onOpenWorkbench: (mode: "calibrate" | "footprint" | "openings") => void;
}) {
  const a = input.analysis;
  if (input.status === "failed") return <p className="text-[13px] text-danger">{input.error}</p>;
  if (!a?.summary) return null;
  const f = (a.findings ?? {}) as Record<string, unknown> & {
    width?: { value: number | string; provenance: string };
    depth?: { value: number | string; provenance: string };
    height?: { value: number | string; provenance: string };
    floor_count?: { value: number | string; provenance: string };
    plan_pixels?: { image_width?: number; image_height?: number };
    footprint?: { is_rectangular?: boolean; polygon_norm?: unknown[] };
  };
  const vals = (["width", "depth", "height", "floor_count"] as const).filter((k) => f[k]);
  const isIrregular = input.kind === "floor_plan" && f.footprint && f.footprint.is_rectangular === false;
  const uncalibrated = input.kind === "floor_plan" && !f.width && input.floor_plan?.scale_status !== "calibrated";
  return (
    <div className="space-y-2 text-[13px]">
      <p className="text-charcoal-700">{a.summary}</p>
      {vals.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {vals.map((k) => {
            const v = f[k]!;
            return (
              <span key={k} className="rounded-lg bg-mist px-2 py-1">
                {k.replace("_", " ")}: <b>{typeof v.value === "number" ? (k === "floor_count" ? v.value : `${v.value} m`) : v.value}</b>{" "}
                <span className={v.provenance === "inferred" ? "text-warning" : "text-info"}>({v.provenance.replace("_", " ")})</span>
              </span>
            );
          })}
        </div>
      )}
      {a.warnings?.map((w, i) => <p key={i} className="flex gap-1.5 text-warning"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{w}</p>)}
      {input.kind === "floor_plan" && input.status === "analyzed" && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" variant={uncalibrated ? "primary" : "secondary"} icon={<Ruler className="size-3.5" />} onClick={() => onOpenWorkbench("calibrate")}>
            {uncalibrated ? "Calibrate Floor Plan" : "Recalibrate Scale"}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onOpenWorkbench("footprint")}>
            {isIrregular ? "Review Building Footprint" : "Edit Footprint"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onOpenWorkbench("openings")}>Verify Openings</Button>
        </div>
      )}
      {input.kind === "photo" && input.status === "analyzed" && onTogglePhotoOverlay && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button size="sm" variant={overlayExpanded ? "primary" : "secondary"} icon={<Eye className="size-3.5" />} onClick={onTogglePhotoOverlay}>
            {overlayExpanded ? "Hide Tap-to-Fix Overlay" : "Tap-to-Fix Photo Overlay"}
          </Button>
          <Badge tone={String(f.analysis_engine ?? a.method ?? "").includes("segformer") ? "success" : "info"}>
            {String(f.analysis_engine ?? a.method ?? "").includes("segformer")
              ? "Engine: SegFormer-B0 + Line Grid"
              : "Engine: Line-Grid + Occlusion OpenCV v6"}
          </Badge>
        </div>
      )}
    </div>
  );
}

const UNIT_TO_M: Record<DimensionUnit, number> = { m: 1, cm: 0.01, mm: 0.001 };

export function InputsStudio() {
  const { project, reload: reloadProject, canEdit } = useProject();
  const toast = useToast();
  const inputs = useAsync(() => (canEdit ? api.uploads.list(project.id) : Promise.resolve([])), [project.id, canEdit]);
  const structure = useAsync(() => api.structures.get(project.id), [project.id]);
  const [views, setViews] = useState<Record<InputKind, string>>({ floor_plan: "ground_floor", photo: "front", model3d: "full_model" });
  const [frontEdge, setFrontEdge] = useState("bottom");
  const [pageNumber, setPageNumber] = useState(1);
  const [pending, setPending] = useState<Pending[]>([]);
  const [preview, setPreview] = useState<{ input: BuildingInput; overlay: boolean } | null>(null);
  const [workbench, setWorkbench] = useState<{ input: BuildingInput; mode: "calibrate" | "footprint" | "openings" } | null>(null);
  const [workbenchGeom, setWorkbenchGeom] = useState<StructureGeometry | null>(null);
  const [expandedPhotoId, setExpandedPhotoId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<BuildingInput | null>(null);
  const [dimModalOpen, setDimModalOpen] = useState(false);
  const [dimUnit, setDimUnit] = useState<DimensionUnit>("m");
  const [dimW, setDimW] = useState(project.building_width ? String(project.building_width) : "");
  const [dimD, setDimD] = useState(project.building_depth ? String(project.building_depth) : "");
  const [dimBusy, setDimBusy] = useState(false);

  function openWorkbench(input: BuildingInput, mode: "calibrate" | "footprint" | "openings") {
    const curGeom = structure.data?.current?.geometry;
    setWorkbenchGeom(curGeom ? structuredClone(curGeom) : null);
    setWorkbench({ input, mode });
  }
  const analysing = inputs.data?.some((i) => i.status === "uploaded" || i.status === "analyzing");
  useInterval(() => void inputs.reload(), 2000, !!analysing);

  async function handleFiles(spec: KindSpec, files: File[]) {
    for (const file of files) {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const id = `${Date.now()}-${file.name}`;
      if (!spec.exts.includes(ext)) {
        toast.error(`${file.name}: unsupported file type. Allowed: ${spec.exts.join(", ")}`);
        continue;
      }
      if (file.size > spec.maxMb * 1024 * 1024) {
        toast.error(`${file.name}: larger than ${spec.maxMb} MB`);
        continue;
      }
      setPending((p) => [...p, { id, name: file.name, progress: 0 }]);
      try {
        await uploadWithProgress(project.id, file, spec.kind, views[spec.kind], (pr) => setPending((p) => p.map((x) => (x.id === id ? { ...x, progress: pr } : x))), frontEdge, pageNumber);
        setPending((p) => p.filter((x) => x.id !== id));
        toast.success(`${file.name} uploaded — analysing`);
        await inputs.reload();
        void reloadProject();
      } catch (e) {
        setPending((p) => p.map((x) => (x.id === id ? { ...x, error: errorMessage(e) } : x)));
      }
    }
  }

  async function saveConfirmedDimensions() {
    const mult = UNIT_TO_M[dimUnit];
    const wM = dimW ? Number(dimW) * mult : undefined;
    const dM = dimD ? Number(dimD) * mult : undefined;
    if (wM !== undefined && (wM <= 2 || wM > 200)) return toast.error("Front width must be between 2 m and 200 m");
    if (dM !== undefined && (dM <= 2 || dM > 200)) return toast.error("Building depth must be between 2 m and 200 m");
    setDimBusy(true);
    try {
      await api.projects.update(project.id, {
        ...(wM !== undefined ? { building_width: +wM.toFixed(3) } : {}),
        ...(dM !== undefined ? { building_depth: +dM.toFixed(3) } : {}),
      });
      toast.success("Measured building dimensions saved");
      setDimModalOpen(false);
      await reloadProject();
      await inputs.reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDimBusy(false);
    }
  }

  const byKind = (k: InputKind) => inputs.data?.filter((i) => i.kind === k) ?? [];
  const analysedCount = inputs.data?.filter((i) => i.status === "analyzed").length ?? 0;
  const firstPlan = byKind("floor_plan").find((p) => p.status === "analyzed");
  const missingPrompts: string[] = [];
  if (!project.building_width) missingPrompts.push("front building width");
  if (!project.building_depth) missingPrompts.push("building depth");
  const photoViews = new Set(byKind("photo").map((i) => i.view));
  if (inputs.data && inputs.data.length > 0 && byKind("floor_plan").length === 0 && byKind("model3d").length === 0 && photoViews.size <= 1) {
    missingPrompts.push("side/rear views or a floor plan");
  }

  if (!canEdit) {
    return (
      <EmptyState icon={<FileText className="size-8" />} title="Building inputs are managed by your designer"
        description="Plans, photographs and models are kept private to the design team. You can review the confirmed structure and the design options."
        action={<ButtonLink href={`/projects/${project.id}`} variant="secondary">Back to the project</ButtonLink>} />
    );
  }

  return (
    <div className="space-y-6">
      <Notice title="How analysis works">
        Upload floor plans per floor (including multi-page PDFs), building photographs by viewing direction, and optional 3D models.
        Calibrate floor plans with two points or verified drawing scale, confirm irregular polygon footprints, and never guess hidden dimensions.
        <div className="mt-2">
          <Button size="sm" variant="secondary" icon={<Ruler className="size-3.5" />} onClick={() => setDimModalOpen(true)}>Enter known dimensions</Button>
        </div>
      </Notice>
      {missingPrompts.length > 0 && (
        <Notice tone="warning" title="Additional building information needed">
          Missing {missingPrompts.join(", ")}. Upload missing views, calibrate a floor plan, or enter measured dimensions on the{" "}
          <Link href={`/projects/${project.id}/structure`} className="font-medium text-bronze underline">structure verification screen</Link>.
          <div className="mt-2 flex flex-wrap gap-2">
            {firstPlan && <Button size="sm" variant="secondary" onClick={() => openWorkbench(firstPlan, "calibrate")}>Calibrate Floor Plan</Button>}
            <Button size="sm" variant="secondary" onClick={() => setDimModalOpen(true)}>Enter dimensions</Button>
          </div>
        </Notice>
      )}
      {pending.length > 0 && (
        <Card>
          <SectionTitle title="Uploading" />
          <ul className="space-y-3">
            {pending.map((p) => (
              <li key={p.id} className="text-sm">
                <div className="flex items-center justify-between gap-3"><span className="truncate">{p.name}</span>
                  {p.error ? <button className="text-xs text-charcoal-500 hover:text-charcoal" onClick={() => setPending((x) => x.filter((y) => y.id !== p.id))}>Dismiss</button> : <span className="text-xs text-charcoal-500">{Math.round(p.progress * 100)}%</span>}
                </div>
                {p.error ? <p className="mt-1 text-[13px] text-danger">{p.error}</p> : <ProgressBar value={p.progress} className="mt-1.5" />}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        {KINDS.map((spec) => (
          <Card key={spec.kind}>
            <div className="mb-3 flex items-center gap-2"><spec.icon className="size-4 text-bronze" /><h2 className="text-[15px] font-semibold">{spec.title}</h2></div>
            <p className="mb-3 text-[13px] text-charcoal-500">{spec.description}</p>
            <div className="mb-3 grid min-w-0 grid-cols-1 gap-2">
              <Select aria-label={`${spec.title} view`} value={views[spec.kind]} onChange={(e) => setViews({ ...views, [spec.kind]: e.target.value })} className="min-w-0 pl-2.5 pr-7 text-[13px]">
                {spec.views.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
              </Select>
              {spec.kind === "floor_plan" && (
                <>
                  <Select aria-label="Which edge of the drawing is the street front" value={frontEdge} onChange={(e) => setFrontEdge(e.target.value)} className="min-w-0 pl-2.5 pr-7 text-[13px]">
                    <option value="bottom">Front facade at bottom of drawing</option>
                    <option value="top">Front facade at top</option>
                    <option value="left">Front facade on left</option>
                    <option value="right">Front facade on right</option>
                  </Select>
                  <div className="flex items-center gap-2 text-xs text-charcoal-500">
                    <span>PDF page #</span>
                    <Input aria-label="PDF page number" type="number" min={1} max={100} value={pageNumber} onChange={(e) => setPageNumber(Math.max(1, Number(e.target.value)))} className="h-8 w-20 text-xs" />
                  </div>
                </>
              )}
            </div>
            <Dropzone accept={spec.accept} onFiles={(f) => void handleFiles(spec, f)} hint={`Max ${spec.maxMb} MB per file`} />
          </Card>
        ))}
      </div>

      {inputs.error ? <ErrorState error={inputs.error} onRetry={inputs.reload} /> : inputs.loading && !inputs.data ? <Skeleton className="h-40" /> : inputs.data?.length === 0 ? (
        <EmptyState title="No files yet" description="Upload at least one plan, photo or model, or skip straight to the structure screen and enter dimensions manually."
          action={<ButtonLink href={`/projects/${project.id}/structure`} variant="secondary">Enter dimensions manually</ButtonLink>} />
      ) : (
        <>
          {KINDS.map((spec) => byKind(spec.kind).length > 0 && (
            <Card key={spec.kind} padded={false}>
              <div className="border-b border-line px-5 py-3 text-sm font-semibold">{spec.title} <span className="font-normal text-charcoal-500">({byKind(spec.kind).length})</span></div>
              <ul className="divide-y divide-line">
                {byKind(spec.kind).map((i) => {
                  const resPx = (i.analysis?.findings as { plan_pixels?: { image_width?: number; image_height?: number }; image_size?: { width?: number; height?: number } } | undefined);
                  const wPx = resPx?.plan_pixels?.image_width ?? resPx?.image_size?.width ?? i.floor_plan?.image_width ?? i.photograph?.resolution_width;
                  const hPx = resPx?.plan_pixels?.image_height ?? resPx?.image_size?.height ?? i.floor_plan?.image_height ?? i.photograph?.resolution_height;
                  return (
                    <li key={i.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-medium">{i.original_filename}</span>
                          <StatusBadge s={i.status} />
                          <ScaleBadge input={i} />
                          <Badge>{spec.views.find((v) => v.value === i.view)?.label ?? i.view}</Badge>
                          {i.floor_plan && i.floor_plan.total_pages > 1 && <Badge>Page {i.floor_plan.page_number}/{i.floor_plan.total_pages}</Badge>}
                        </div>
                        <p className="text-xs text-charcoal-400">
                          {i.file_format.toUpperCase()} · {formatBytes(i.size_bytes)}
                          {wPx && hPx ? ` · ${wPx}×${hPx} px` : ""} · {timeAgo(i.created_at)}
                        </p>
                        {i.kind === "photo" && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                            <span className="text-charcoal-500">Viewing direction:</span>
                            <Select aria-label={`Reclassify ${i.original_filename}`} value={i.view} className="h-7 w-52 text-xs"
                              onChange={async (e) => {
                                try {
                                  await api.uploads.update(i.id, { view: e.target.value, reanalyze: true });
                                  toast.success("Photograph classification updated");
                                  await inputs.reload();
                                } catch (err) { toast.error(errorMessage(err)); }
                              }}>
                              {spec.views.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                            </Select>
                          </div>
                        )}
                        {i.kind === "floor_plan" && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                            <span className="text-charcoal-500">Floor:</span>
                            <Select aria-label={`Assign floor for ${i.original_filename}`} value={i.view} className="h-7 w-36 text-xs"
                              onChange={async (e) => {
                                const floorMap: Record<string, number> = { basement: 0, ground_floor: 0, first_floor: 1, second_floor: 2, third_floor: 3 };
                                try {
                                  await api.uploads.update(i.id, { view: e.target.value, assigned_floor: floorMap[e.target.value] ?? 0, reanalyze: true });
                                  toast.success("Floor assignment updated");
                                  await inputs.reload();
                                } catch (err) { toast.error(errorMessage(err)); }
                              }}>
                              {spec.views.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                            </Select>
                            {i.file_format === "pdf" && (i.floor_plan?.total_pages ?? 1) > 1 && (
                              <>
                                <span className="text-charcoal-500">PDF Page:</span>
                                <Select aria-label={`Select PDF page for ${i.original_filename}`} value={String(i.floor_plan?.page_number ?? 1)} className="h-7 w-24 text-xs"
                                  onChange={async (e) => {
                                    try {
                                      await api.uploads.update(i.id, { page_number: Number(e.target.value), reanalyze: true });
                                      toast.success(`Switched to PDF page ${e.target.value}`);
                                      await inputs.reload();
                                    } catch (err) { toast.error(errorMessage(err)); }
                                  }}>
                                  {Array.from({ length: i.floor_plan!.total_pages }, (_, idx) => (
                                    <option key={idx + 1} value={String(idx + 1)}>Page {idx + 1}</option>
                                  ))}
                                </Select>
                              </>
                            )}
                          </div>
                        )}
                        <AnalysisDetails
                          input={i}
                          overlayExpanded={expandedPhotoId === i.id || (i.kind === "photo" && i.status === "analyzed" && expandedPhotoId === null && byKind("photo")[0]?.id === i.id)}
                          onTogglePhotoOverlay={() => setExpandedPhotoId((cur) => (cur === i.id ? "" : i.id))}
                          onOpenWorkbench={(m) => openWorkbench(i, m)}
                        />
                        {i.kind === "photo" && i.status === "analyzed" && (expandedPhotoId === i.id || (expandedPhotoId === null && byKind("photo")[0]?.id === i.id)) && (
                          <div className="pt-2">
                            <PhotoDetectionOverlay
                              key={`${i.id}-${i.analysis?.overlay_key ?? ""}-${(i.analysis?.findings?.overlay_boxes ?? []).length}`}
                              input={i}
                              imageUrl={api.uploads.fileUrl(i.id)}
                              onUploadSidePhoto={() => {
                                setViews((cur) => ({ ...cur, photo: "left" }));
                                window.scrollTo({ top: 0, behavior: "smooth" });
                                toast.info("Upload a left or right side photograph using the Photographs card above");
                              }}
                              onEnterDepth={() => {
                                setDimModalOpen(true);
                                setTimeout(() => document.getElementById("in_d")?.focus(), 80);
                              }}
                              onSynced={() => {
                                void inputs.reload();
                                void structure.reload();
                                void reloadProject();
                              }}
                            />
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {(i.file_format === "jpg" || i.file_format === "png" || i.file_format === "pdf") && i.kind !== "model3d" && (
                          <IconButton label="Preview" onClick={() => setPreview({ input: i, overlay: false })}><Eye className="size-4" /></IconButton>
                        )}
                        {i.kind === "model3d" && <IconButton label="Preview 3D model" onClick={() => setPreview({ input: i, overlay: false })}><Box className="size-4" /></IconButton>}
                        {i.analysis?.overlay_key && <IconButton label="Show detection overlay" onClick={() => setPreview({ input: i, overlay: true })}><FileImage className="size-4" /></IconButton>}
                        <IconButton label="Download original" onClick={() => downloadUrl(api.uploads.fileUrl(i.id), i.original_filename).catch((e) => toast.error(errorMessage(e)))}><Download className="size-4" /></IconButton>
                        <IconButton label="Re-run analysis" onClick={async () => {
                          try {
                            await api.uploads.reanalyze(i.id, i.kind === "floor_plan" ? frontEdge : undefined, i.floor_plan?.page_number);
                            toast.info("Analysis queued");
                            await inputs.reload();
                          } catch (e) { toast.error(errorMessage(e)); }
                        }}><RefreshCw className="size-4" /></IconButton>
                        <IconButton label="Delete file" onClick={() => setToDelete(i)}><Trash2 className="size-4" /></IconButton>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
          <div className="flex justify-end">
            <ButtonLink href={`/projects/${project.id}/structure`}>{analysedCount ? "Review & verify structure" : "Continue to structure"}</ButtonLink>
          </div>
        </>
      )}

      <Modal open={!!workbench} onClose={() => { setWorkbench(null); setWorkbenchGeom(null); }} size="xl" title={`Floor plan workbench — ${workbench?.input.original_filename ?? ""}`}
        description={workbench?.mode === "calibrate" || !workbenchGeom
          ? "Calibrate real-world scale using two points or verified drawing scale."
          : "Calibrate real-world scale, refine the detected footprint polygon, or inspect opening markers."}>
        {workbench && (
          <div className="space-y-3">
            {workbench.mode !== "calibrate" && !workbenchGeom && (
              <Notice tone="info" title="Calibrate scale here or open Structure Review">
                Create an initial structure on the{" "}
                <Link href={`/projects/${project.id}/structure`} className="font-medium text-bronze underline">Structure Review</Link>{" "}
                screen to edit footprint walls and openings, or calibrate the floor plan scale below first.
              </Notice>
            )}
            <FloorplanWorkbench
              key={`${workbench.input.id}-${workbench.mode}-${workbenchGeom ? "geom" : "cal"}`}
              input={workbench.input}
              geometry={workbenchGeom ?? undefined}
              initialMode={workbench.mode}
              calibrateOnly={workbench.mode === "calibrate" || !workbenchGeom}
              onGeometryChange={workbench.mode !== "calibrate" && workbenchGeom ? (next) => setWorkbenchGeom(next) : undefined}
              onSaveChanges={workbench.mode !== "calibrate" && workbenchGeom ? async () => {
                await api.structures.save(project.id, workbenchGeom, false, "Updated from Building Inputs");
                toast.success("Structure geometry saved");
                await structure.reload();
                void reloadProject();
              } : undefined}
              onUpdated={(updated) => {
                if (updated) setWorkbench((prev) => (prev ? { ...prev, input: updated } : null));
                void inputs.reload();
                void structure.reload();
                void reloadProject();
              }}
            />
          </div>
        )}
      </Modal>

      <Modal open={dimModalOpen} onClose={() => setDimModalOpen(false)} size="md" title="Confirm building dimensions"
        description="Enter known site or drawing measurements with accurate unit conversion (10 m = 1000 cm = 10000 mm)."
        footer={<><Button variant="secondary" onClick={() => setDimModalOpen(false)}>Cancel</Button><Button loading={dimBusy} onClick={() => void saveConfirmedDimensions()}>Save dimensions</Button></>}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Unit" htmlFor="in_unit">
            <Select id="in_unit" value={dimUnit} onChange={(e) => setDimUnit(e.target.value as DimensionUnit)}>
              <option value="m">Metres (m)</option>
              <option value="cm">Centimetres (cm)</option>
              <option value="mm">Millimetres (mm)</option>
            </Select>
          </Field>
          <Field label={`Front width (${dimUnit})`} htmlFor="in_w"><Input id="in_w" type="number" step="any" min={0} value={dimW} onChange={(e) => setDimW(e.target.value)} /></Field>
          <Field label={`Depth (${dimUnit})`} htmlFor="in_d"><Input id="in_d" type="number" step="any" min={0} value={dimD} onChange={(e) => setDimD(e.target.value)} /></Field>
        </div>
      </Modal>

      <Modal open={!!preview} onClose={() => setPreview(null)} size="xl" title={preview?.overlay ? "Detection overlay" : preview?.input.original_filename ?? ""}
        description={preview?.overlay ? "Blue/Bronze: detected outline & courtyard boundaries · Green: interior walls · Red: candidate openings." : preview?.input.kind === "model3d" ? "Interactive preview of the uploaded 3D model. Bounding dimensions are imported as structure measurements." : undefined}>
        {preview && (
          preview.input.kind === "model3d" && !preview.overlay ? (
            <LazyImportedModelViewer url={api.uploads.fileUrl(preview.input.id)} format={preview.input.file_format} />
          ) : preview.input.kind === "photo" ? (
            <PhotoDetectionOverlay
              input={preview.input}
              imageUrl={api.uploads.fileUrl(preview.input.id)}
              onUploadSidePhoto={() => {
                setPreview(null);
                setViews((cur) => ({ ...cur, photo: "left" }));
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              onEnterDepth={() => {
                setPreview(null);
                setDimModalOpen(true);
                setTimeout(() => document.getElementById("in_d")?.focus(), 80);
              }}
              onSynced={() => {
                void inputs.reload();
                void structure.reload();
                void reloadProject();
              }}
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt={preview.input.original_filename}
              className="mx-auto max-h-[70vh] rounded-lg"
              src={
                preview.overlay
                  ? api.uploads.overlayUrl(preview.input.id)
                  : preview.input.file_format === "pdf"
                    ? api.uploads.pdfPageUrl(preview.input.id, preview.input.floor_plan?.page_number ?? 1)
                    : api.uploads.fileUrl(preview.input.id)
              }
            />
          )
        )}
      </Modal>
      <ConfirmDialog open={!!toDelete} onClose={() => setToDelete(null)} danger title="Delete file?" confirmLabel="Delete"
        message={<>“{toDelete?.original_filename}” will be removed. Structures already created from it are not changed.</>}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await api.uploads.remove(toDelete.id);
            toast.success("File deleted");
            setToDelete(null);
            await inputs.reload();
            void reloadProject();
          } catch (e) { toast.error(errorMessage(e)); }
        }} />
      <p className="text-xs text-charcoal-500">Files are stored privately and are only accessible to you. Customers never see uploaded source files. <Link className="underline" href="/support">Questions?</Link></p>
    </div>
  );
}
