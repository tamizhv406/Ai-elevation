"use client";

import { ZONE_LABEL, formatDate, slugStyle, wallHeight, type Elevation, type Zone } from "@aes/shared";
import { CheckCircle2, ChevronLeft, ChevronRight, Download, Expand, Layers, MessageSquare, Minimize2, PencilRuler, Presentation } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMaterials, useProject } from "@/components/project/context";
import { ProjectThumb } from "@/components/project/project-card";
import type { ViewPreset } from "@/components/three/building-viewer";
import { LazyViewer } from "@/components/three/viewer-lazy";
import {
  Badge, Button, Card, Checkbox, ElevationStatusBadge, EmptyState, ErrorState, IconButton, Notice, Skeleton, useToast,
} from "@/components/ui";
import { api } from "@/lib/api";
import { useAsync, useLatest } from "@/lib/hooks";
import { cn, downloadUrl, errorMessage } from "@/lib/utils";
import { DecisionDialog, type DecisionKind } from "./decision";

const SHOWN_ZONES: Zone[] = ["walls_primary", "walls_secondary", "accent", "plinth", "window_frames", "railing", "roof", "door"];
const VIEWS: { v: ViewPreset; label: string }[] = [
  { v: "perspective", label: "3D" }, { v: "front", label: "Front" }, { v: "back", label: "Rear" }, { v: "left", label: "Left" }, { v: "right", label: "Right" },
];
const BUDGET_LABEL: Record<string, string> = { budget: "Budget-friendly", standard: "Standard", premium: "Premium", luxury: "Luxury" };

/** Customer-facing walkthrough of the designs shared on a project, one design per slide. */
export function CustomerPresentation() {
  const { project, canEdit, reload: reloadProject } = useProject();
  const toast = useToast();
  const materials = useMaterials();
  const list = useAsync(() => api.elevations.list(project.id), [project.id]);
  // Designers preview exactly what the customer sees by default; they may include unshared drafts.
  const [customerView, setCustomerView] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [view, setView] = useState<ViewPreset>("perspective");
  const [decision, setDecision] = useState<DecisionKind | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  const slides = useMemo(() => (list.data ?? []).filter((e) => !canEdit || !customerView || e.shared), [list.data, canEdit, customerView]);
  const index = Math.max(0, slides.findIndex((e) => e.id === activeId));
  const active: Elevation | undefined = slides[index];
  const detail = useAsync(() => (active ? api.elevations.get(active.id) : Promise.resolve(null)), [active?.id, active?.current_version?.id]);

  const go = (delta: number) => {
    if (!slides.length) return;
    setActiveId(slides[(index + delta + slides.length) % slides.length].id);
    setView("perspective");
  };
  const goRef = useLatest(go);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.closest("input,textarea,select,[role=dialog]")) return;
      if (ev.key === "ArrowRight") goRef.current(1);
      if (ev.key === "ArrowLeft") goRef.current(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goRef]);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    } catch {
      toast.error("Full-screen mode is not available in this browser");
    }
  };

  const exportPdf = async () => {
    setBusy(true);
    try {
      await downloadUrl(api.projects.exportPdfUrl(project.id, slides.map((e) => e.id)), `${project.name.replace(/[^\w-]+/g, "_")}_presentation.pdf`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const afterDecision = async () => { await list.reload(); await detail.reload(); void reloadProject(); };

  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (list.loading && !list.data) return <div className="grid gap-4 lg:grid-cols-[1fr_360px]"><Skeleton className="h-[60vh]" /><Skeleton className="h-[60vh]" /></div>;

  const g = detail.data?.structure.geometry;
  const design = active?.current_version?.design;
  const canDownload = canEdit || project.allow_customer_downloads;

  return (
    <div ref={root} className={cn(fullscreen && "overflow-y-auto bg-warm p-6")}>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-bronze"><Presentation className="size-3.5" />Design presentation</p>
          <h2 className="mt-1 font-display text-2xl">{project.name}</h2>
          <p className="mt-0.5 text-[13px] text-charcoal-500">
            Prepared by {project.designer_name ?? "your designer"}{project.customer_name ? ` for ${project.customer_name}` : ""} · Updated {formatDate(project.updated_at)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && <Checkbox label={<span className="text-[13px]">Show only designs the customer can see</span>} checked={customerView} onChange={setCustomerView} />}
          {canDownload && slides.length > 0 && <Button variant="secondary" size="sm" icon={<Download className="size-4" />} loading={busy} onClick={exportPdf}>Download PDF</Button>}
          {slides.length > 0 && (
            <Button variant="secondary" size="sm" icon={fullscreen ? <Minimize2 className="size-4" /> : <Expand className="size-4" />} onClick={toggleFullscreen}>
              {fullscreen ? "Exit full screen" : "Present"}
            </Button>
          )}
        </div>
      </div>

      {canEdit && customerView && (list.data?.length ?? 0) > slides.length && (
        <div className="mb-4"><Notice>{(list.data?.length ?? 0) - slides.length} design(s) are not shared yet and are hidden from this customer view. Share them from the gallery or the workspace.</Notice></div>
      )}

      {!active ? (
        <EmptyState icon={<Layers className="size-8" />}
          title={canEdit ? "Nothing to present yet" : "No designs have been shared yet"}
          description={canEdit ? "Share one or more designs with the customer, then use this page to walk them through the options." : "Your designer will share design options here. You will get a notification when they do."}
          action={canEdit && <Link href={`/projects/${project.id}/elevations`}><Button variant="secondary">Go to elevations</Button></Link>} />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0 space-y-3">
              <div className={cn("relative overflow-hidden rounded-[var(--radius-card)] border border-line bg-mist", fullscreen ? "h-[72vh]" : "h-[58vh] min-h-[380px]")}>
                {detail.error ? (
                  <div className="flex h-full items-center justify-center p-6"><ErrorState error={detail.error} onRetry={detail.reload} /></div>
                ) : g && design && materials ? (
                  <LazyViewer geometry={g} design={design} materials={materials} view={view} />
                ) : (
                  <Skeleton className="size-full" />
                )}
                <div className="absolute left-3 top-3 flex gap-1 rounded-lg bg-white/90 p-1 shadow-sm" role="group" aria-label="Camera view">
                  {VIEWS.map((x) => (
                    <button key={x.v} type="button" aria-pressed={view === x.v} onClick={() => setView(x.v)}
                      className={cn("rounded-md px-2.5 py-1 text-xs", view === x.v ? "bg-charcoal text-white" : "text-charcoal-500 hover:bg-mist")}>{x.label}</button>
                  ))}
                </div>
                {slides.length > 1 && (
                  <>
                    <IconButton label="Previous design" onClick={() => go(-1)} className="absolute left-3 top-1/2 -translate-y-1/2 bg-white/90 shadow-sm"><ChevronLeft className="size-5" /></IconButton>
                    <IconButton label="Next design" onClick={() => go(1)} className="absolute right-3 top-1/2 -translate-y-1/2 bg-white/90 shadow-sm"><ChevronRight className="size-5" /></IconButton>
                  </>
                )}
                <span className="absolute bottom-3 right-3 rounded-md bg-charcoal/80 px-2 py-0.5 text-xs text-white" aria-live="polite">Option {index + 1} of {slides.length}</span>
              </div>

              <div className="scroll-thin flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Design options">
                {slides.map((e, i) => (
                  <button key={e.id} type="button" role="tab" aria-selected={i === index} onClick={() => { setActiveId(e.id); setView("perspective"); }}
                    className={cn("w-40 shrink-0 overflow-hidden rounded-xl border bg-white text-left transition-shadow", i === index ? "border-bronze ring-2 ring-bronze/30" : "border-line hover:shadow-[var(--shadow-card)]")}>
                    <ProjectThumb versionId={e.current_version?.has_snapshot ? e.current_version.id : null} className="aspect-[4/3] w-full" />
                    <span className="block truncate px-2.5 pt-1.5 text-[13px] font-medium">{i + 1}. {e.name}</span>
                    <span className="block px-2.5 pb-2 text-[11px] text-charcoal-500">{slugStyle(e.style)}</span>
                  </button>
                ))}
              </div>
            </div>

            <Card className="space-y-5 self-start">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-xl">{active.name}</h3>
                  <ElevationStatusBadge status={active.status} />
                  {canEdit && !active.shared && <Badge tone="warning">Not shared</Badge>}
                </div>
                <p className="mt-1 text-xs text-charcoal-500">
                  {slugStyle(active.style)} · version {active.current_version?.version_number ?? 1}{design ? ` · ${BUDGET_LABEL[design.budget] ?? design.budget}` : ""}
                </p>
                {design?.rationale && <p className="mt-3 text-[13px] leading-relaxed text-charcoal-700">{design.rationale}</p>}
              </div>

              {design && materials && (
                <div>
                  <p className="mb-2 text-xs font-medium uppercase tracking-wider text-charcoal-500">Materials &amp; colours</p>
                  <ul className="space-y-1.5">
                    {SHOWN_ZONES.map((z) => {
                      const m = materials.find((x) => x.code === design.zones[z]);
                      return (
                        <li key={z} className="flex items-center justify-between gap-3 text-[13px]">
                          <span className="text-charcoal-500">{ZONE_LABEL[z]}</span>
                          <span className="inline-flex items-center gap-2 text-right">{m?.name ?? design.zones[z]}<span className="size-3.5 rounded border border-line" style={{ background: design.palette?.[z] ?? m?.color_hex }} /></span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {g && (
                <div>
                  <p className="mb-2 text-xs font-medium uppercase tracking-wider text-charcoal-500">Building (confirmed)</p>
                  <dl className="grid grid-cols-2 gap-2 text-[13px]">
                    <div className="rounded-lg bg-mist px-3 py-2"><dt className="text-[11px] text-charcoal-500">Front width</dt><dd className="font-medium">{g.width.toFixed(2)} m</dd></div>
                    <div className="rounded-lg bg-mist px-3 py-2"><dt className="text-[11px] text-charcoal-500">Depth</dt><dd className="font-medium">{g.depth.toFixed(2)} m</dd></div>
                    <div className="rounded-lg bg-mist px-3 py-2"><dt className="text-[11px] text-charcoal-500">Floors</dt><dd className="font-medium">{g.floors.length}</dd></div>
                    <div className="rounded-lg bg-mist px-3 py-2"><dt className="text-[11px] text-charcoal-500">Wall height</dt><dd className="font-medium">{wallHeight(g).toFixed(2)} m</dd></div>
                  </dl>
                </div>
              )}

              {active.current_version?.has_concept && (
                <figure>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={api.elevations.conceptUrl(active.current_version.id)} alt={`AI concept preview of ${active.name}`} className="w-full rounded-lg border border-line" />
                  <figcaption className="mt-1 text-[11px] text-charcoal-500">AI concept preview — illustrative only, not an exact representation.</figcaption>
                </figure>
              )}

              <div className="space-y-2 border-t border-line pt-4">
                {canEdit ? (
                  <Link href={`/projects/${project.id}/elevations/${active.id}`} className="block"><Button variant="secondary" className="w-full" icon={<PencilRuler className="size-4" />}>Open in 3D workspace</Button></Link>
                ) : active.status === "approved" ? (
                  <Notice tone="success" title="You approved this design">Your designer has been notified and will prepare the next steps.</Notice>
                ) : (
                  <>
                    <Button variant="accent" className="w-full" icon={<CheckCircle2 className="size-4" />} onClick={() => setDecision("approved")}>Approve this design</Button>
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="secondary" onClick={() => setDecision("modification")}>Request changes</Button>
                      <Button variant="secondary" onClick={() => setDecision("rejected")}>Reject</Button>
                    </div>
                  </>
                )}
                <Link href={`/projects/${project.id}/discussion`} className="flex items-center justify-center gap-1.5 pt-1 text-[13px] text-bronze hover:underline"><MessageSquare className="size-3.5" />Open project discussion</Link>
              </div>
            </Card>
          </div>
          <p className="mt-6 text-xs text-charcoal-300">Concept designs for discussion. They are not architect-approved construction documents. Use the arrow keys to move between options.</p>
        </>
      )}

      {decision && active && (
        <DecisionDialog key={decision} elevation={active} projectId={project.id} kind={decision} onClose={() => setDecision(null)} onDone={afterDecision} />
      )}
    </div>
  );
}
