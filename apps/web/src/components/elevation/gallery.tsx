"use client";

import {
  ZONE_LABEL, slugStyle, type BalconyStyle, type Budget, type Elevation, type GenerationJob, type Material, type StyleInfo, type Zone,
} from "@aes/shared";
import { Check, Columns2, Copy, Download, Heart, Layers, Share2, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useMaterials, useProject } from "@/components/project/context";
import { ProjectThumb } from "@/components/project/project-card";
import type { ViewPreset } from "@/components/three/building-viewer";
import { LazyViewer } from "@/components/three/viewer-lazy";
import {
  Badge, Button, Card, Checkbox, ConfirmDialog, ElevationStatusBadge, EmptyState, ErrorState, Field, IconButton, Modal, Notice, ProgressBar, Select, Skeleton, Tabs, Textarea, useToast,
} from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAsync } from "@/lib/hooks";
import { cn, downloadUrl, errorMessage } from "@/lib/utils";
import { ElevationFacadePreview2D } from "./facade-preview-2d";

const PREVIEW_ZONES: Zone[] = ["walls_primary", "walls_secondary", "accent"];

function Swatches({ e, materials }: { e: Elevation; materials: Material[] | undefined }) {
  const z = e.current_version?.design.zones;
  if (!z || !materials) return null;
  return (
    <div className="flex -space-x-1.5">
      {PREVIEW_ZONES.map((k) => {
        const m = materials.find((x) => x.code === z[k]);
        return <span key={k} title={`${ZONE_LABEL[k]}: ${m?.name ?? z[k]}`} className="size-5 rounded-full border-2 border-white" style={{ background: e.current_version?.design.palette?.[k] ?? m?.color_hex ?? "#ccc" }} />;
      })}
    </div>
  );
}

function ElevationCard({ e, materials, geometry, previewView, selected, focused, onFocus, onSelect, onChanged, canEdit }: {
  e: Elevation; materials: Material[] | undefined; geometry: import("@aes/shared").StructureGeometry | null; previewView: ViewPreset; selected: boolean; focused: boolean; onFocus: () => void; onSelect: (v: boolean) => void; onChanged: () => void; canEdit: boolean;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const act = async (k: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(k);
    try { await fn(); if (ok) toast.success(ok); onChanged(); } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(null); }
  };
  const href = `/projects/${e.project_id}/elevations/${e.id}`;
  const design = e.current_version?.design;
  const matLabel = (code?: string) => materials?.find((m) => m.code === code)?.name ?? code;
  const matCombo = design ? [matLabel(design.zones.walls_primary), matLabel(design.zones.walls_secondary), matLabel(design.zones.accent)].filter(Boolean).join(" · ") : null;
  const reviewCount = design?.structural_review_notes?.length ?? 0;

  return (
    <div className={cn("group flex flex-col overflow-hidden rounded-[var(--radius-card)] border bg-white shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-pop)]", selected || focused ? "border-bronze ring-2 ring-bronze/30" : "border-line")}>
      <div className="relative h-52 w-full overflow-hidden bg-mist" onMouseEnter={onFocus}>
        {e.current_version?.has_snapshot ? (
          <Link href={href} className="block h-full w-full"><ProjectThumb versionId={e.current_version.id} className="h-full w-full" /></Link>
        ) : geometry && materials && design ? (
          <Link href={href} className="block h-full w-full" aria-label={`Open ${e.name} in 3D Studio`}>
            <ElevationFacadePreview2D geometry={geometry} design={design} materials={materials} view={previewView} className="h-full w-full" />
          </Link>
        ) : (
          <Link href={href} className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-mist to-beige-100 text-center text-xs text-charcoal-500">
            <Layers className="size-8 text-charcoal-500" strokeWidth={1.3} />
            {geometry ? "Open in 3D studio" : "3D preview"}
          </Link>
        )}
        <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start justify-between gap-1.5">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
            <ElevationStatusBadge status={e.status} />
            {design?.design_language && (
              <Badge tone="bronze" className="max-w-full truncate">
                {design.design_language}
              </Badge>
            )}
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
            {e.structure_outdated ? (
              <Badge tone="warning" title="A newer structure version was confirmed">Older structure</Badge>
            ) : e.requires_review ? (
              <Badge tone="warning" title="Draft structural edits exist ahead of this elevation's structure version">Needs review</Badge>
            ) : (
              <Badge tone="success">Structure compatible</Badge>
            )}
            {reviewCount > 0 && <Badge tone="info" title={design?.structural_review_notes?.join(" ")}>Review noted</Badge>}
          </div>
        </div>
      </div>
      <div className="flex flex-1 flex-col justify-between p-4">
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Link href={href} className="block truncate font-medium hover:text-bronze">{e.name}</Link>
              <p className="mt-0.5 text-xs text-charcoal-500">{slugStyle(e.style)} · v{e.current_version?.version_number ?? 1} · {design?.budget ?? "standard"} · {design?.elements.length ?? 0} elements</p>
            </div>
            <Swatches e={e} materials={materials} />
          </div>
          {matCombo && <p className="truncate text-[11px] font-medium text-charcoal-600">{matCombo}</p>}
          {design?.rationale && <p className="line-clamp-2 text-[11px] leading-relaxed text-charcoal-500">{design.rationale}</p>}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-line pt-2.5">
          <div className="flex items-center gap-2">
            <Checkbox label={<span className="text-xs text-charcoal-500">Compare</span>} checked={selected} onChange={onSelect} />
            <Link href={href} className="text-xs font-medium text-bronze hover:underline">Edit in 3D →</Link>
          </div>
          <div className="flex items-center">
            <IconButton label="Preview in 3D" onClick={onFocus} title="Focus in hero viewer above"><Check className={cn("size-4", focused && "text-bronze")} /></IconButton>
            <IconButton label={e.is_favorite ? "Remove from favourites" : "Add to favourites"} onClick={() => act("fav", () => api.elevations.favorite(e.id))}>
              <Heart className={cn("size-4", e.is_favorite && "fill-danger text-danger")} />
            </IconButton>
            {canEdit && (
              <IconButton label="Duplicate design" disabled={busy === "dup"} onClick={() => act("dup", () => api.elevations.duplicate(e.id), "Design duplicated")} title="Save a copy"><Copy className="size-4" /></IconButton>
            )}
            {canEdit && !e.shared && (
              <IconButton label="Share with customer" disabled={busy === "share"} onClick={() => act("share", () => api.elevations.share(e.id), "Design shared with the customer")}><Share2 className="size-4" /></IconButton>
            )}
            {canEdit && e.status !== "approved" && <IconButton label="Delete design" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" /></IconButton>}
          </div>
        </div>
      </div>
      <ConfirmDialog open={confirmDelete} onClose={() => setConfirmDelete(false)} danger title="Delete design?" confirmLabel="Delete" loading={busy === "del"}
        message={`“${e.name}” and its version history will be removed.`} onConfirm={() => act("del", () => api.elevations.remove(e.id), "Design deleted").then(() => setConfirmDelete(false))} />
    </div>
  );
}

export function GenerateModal({ open, onClose, onDone, styles, materials, isPreliminary }: {
  open: boolean; onClose: () => void; onDone: () => void; styles: StyleInfo[]; materials: Material[] | undefined; isPreliminary?: boolean;
}) {
  const { project } = useProject();
  const { refresh } = useAuth();
  const toast = useToast();
  const [picked, setPicked] = useState<string[]>(["modern"]);
  const [count, setCount] = useState(6);
  const [budget, setBudget] = useState<Budget | "">("");
  const [balcony, setBalcony] = useState<BalconyStyle | "">("");
  const [facade, setFacade] = useState("");
  const [uplights, setUplights] = useState<"" | "on" | "off">("");
  const [mats, setMats] = useState<Partial<Record<Zone, string>>>({});
  const [notes, setNotes] = useState("");
  const [acceptPrelim, setAcceptPrelim] = useState(false);
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    try {
      const j = await api.elevations.generate(project.id, {
        styles: picked, count,
        allow_preliminary: !!isPreliminary && acceptPrelim,
        preferences: {
          budget: budget || undefined, balcony_treatment: balcony || undefined, facade_treatment: facade || undefined,
          lighting: uplights ? { facade_uplights: uplights === "on" } : undefined,
          materials: Object.keys(mats).length ? mats : undefined, notes: notes || undefined,
        },
      });
      setJob(j);
      const done = await api.jobs.wait(j.id, setJob);
      if (done.status === "succeeded") {
        const generated = (done.result?.elevation_ids as string[] | undefined)?.length ?? 0;
        const shortfall = Number(done.result?.shortfall ?? 0);
        if (shortfall > 0) {
          toast.info(`${generated} unique concepts generated. ${shortfall} fewer than requested; no duplicates were added.`);
        } else {
          toast.success(`${generated} unique concepts generated`);
        }
        onDone();
        onClose();
        void refresh();
      } else {
        toast.error(done.error ?? "Generation failed");
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      setJob(null);
    }
  }

  const byCat = (cat: string) => materials?.filter((m) => m.category === cat) ?? [];
  const wallMats = [...byCat("paint"), ...byCat("texture"), ...byCat("stone"), ...byCat("concrete"), ...byCat("cladding")];

  const disabledReason = !picked.length
    ? "Select at least one style above to generate."
    : isPreliminary && !acceptPrelim
      ? "Tick the preliminary confirmation box above to enable generation."
      : null;

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} size="lg" title="Generate elevation concepts"
      description={isPreliminary ? "Preliminary draft mode: designs are marked as unverified estimates until you confirm the structure." : "Each concept is built on the confirmed structure: floors, openings and dimensions stay exactly as confirmed."}
      footer={
        !job && (
          <div className="flex w-full flex-col gap-3">
            {isPreliminary && (
              <div
                data-testid="preliminary-confirmation-bar"
                className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-left"
              >
                <p className="text-xs font-semibold text-amber-950">
                  Structure dimensions are preliminary estimates — tick below to generate draft concepts.
                </p>
                <div className="mt-1.5">
                  <Checkbox
                    label={<span className="text-xs font-medium text-amber-950">I understand these dimensions are preliminary estimates and want to generate draft concepts anyway</span>}
                    checked={acceptPrelim}
                    onChange={setAcceptPrelim}
                  />
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {disabledReason ? (
                <p className="text-xs font-medium text-amber-800" data-testid="generate-disabled-hint">
                  {disabledReason}
                </p>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
                <Button
                  variant="accent"
                  icon={<Sparkles className="size-4" />}
                  loading={busy}
                  disabled={!picked.length || (!!isPreliminary && !acceptPrelim)}
                  title={disabledReason ?? undefined}
                  onClick={start}
                >
                  Generate {count} concept{count === 1 ? "" : "s"}
                </Button>
              </div>
            </div>
          </div>
        )
      }>
      {job ? (
        <div className="space-y-3 py-6 text-center">
          <p className="text-sm font-medium">{job.status === "queued" ? "Waiting for a worker…" : "Generating designs…"}</p>
          <ProgressBar value={job.progress} />
          <p className="text-xs text-charcoal-500">Placing facade elements around your confirmed openings and checking every design against the structure.</p>
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-[13px] font-medium">Styles</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {styles.map((s) => {
                const on = picked.includes(s.key);
                return (
                  <button key={s.key} type="button" aria-pressed={on} onClick={() => setPicked(on ? picked.filter((x) => x !== s.key) : [...picked, s.key])}
                    className={cn("rounded-xl border px-3 py-2.5 text-left text-[13px] transition-colors", on ? "border-bronze bg-beige-100/60 font-medium" : "border-line hover:border-charcoal-300")}>
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Number of concepts" htmlFor="g_count"><Select id="g_count" value={count} onChange={(e) => setCount(Number(e.target.value))}>{[1, 2, 3, 4, 6, 8, 12].map((n) => <option key={n}>{n}</option>)}</Select></Field>
            <Field label="Budget category" htmlFor="g_budget"><Select id="g_budget" value={budget} onChange={(e) => setBudget(e.target.value as Budget)}><option value="">Style default</option><option value="budget">Budget</option><option value="standard">Standard</option><option value="premium">Premium</option><option value="luxury">Luxury</option></Select></Field>
            <Field label="Balcony treatment" htmlFor="g_bal"><Select id="g_bal" value={balcony} onChange={(e) => setBalcony(e.target.value as BalconyStyle)}><option value="">Style default</option><option value="glass">Glass railing</option><option value="metal">Metal railing</option><option value="solid">Solid parapet</option><option value="jaali">Jaali screen</option></Select></Field>
            <Field label="Facade treatment" htmlFor="g_fac"><Select id="g_fac" value={facade} onChange={(e) => setFacade(e.target.value)}><option value="">Style default</option><option value="fins">Vertical fins</option><option value="louvers">Horizontal louvres</option><option value="cladding">Accent cladding</option><option value="feature_wall">Feature wall</option><option value="frames">Box frames</option><option value="jaali">Jaali screens</option><option value="chajja">Chajjas</option><option value="pilasters">Pilasters</option><option value="cornice">Cornice & bands</option><option value="pergola">Terrace pergola</option><option value="planter_box">Planter boxes</option><option value="exterior_light">Exterior lighting</option><option value="parapet_decor">Parapet decorations</option><option value="minimal">Minimal (no elements)</option></Select></Field>
            <Field label="Facade lighting" htmlFor="g_light"><Select id="g_light" value={uplights} onChange={(e) => setUplights(e.target.value as "" | "on" | "off")}><option value="">Style default</option><option value="on">Uplights on</option><option value="off">No uplights</option></Select></Field>
          </div>
          <details className="rounded-xl border border-line p-3">
            <summary className="cursor-pointer text-[13px] font-medium">Preferred materials & colours (optional)</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {(["walls_primary", "walls_secondary", "accent", "window_frames"] as Zone[]).map((z) => (
                <Field key={z} label={ZONE_LABEL[z]} htmlFor={`m_${z}`}>
                  <Select id={`m_${z}`} value={mats[z] ?? ""} onChange={(e) => setMats({ ...mats, [z]: e.target.value || undefined })}>
                    <option value="">Style default</option>
                    {(z === "window_frames" ? [...byCat("metal"), ...byCat("wood")] : z === "accent" ? [...wallMats, ...byCat("wood"), ...byCat("metal")] : wallMats).map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                  </Select>
                </Field>
              ))}
            </div>
          </details>
          <Field label="Design notes" htmlFor="g_notes" hint="Saved with the request for reference"><Textarea id="g_notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-[60px]" placeholder="e.g. customer likes warm stone and teak" /></Field>
          <Notice>The generator is a geometry-aware, rule-based design engine: it places fins, cladding, frames, jaalis and other elements only in wall areas that do not cover your confirmed openings. Photoreal AI renders can be added per design in the 3D workspace when an image provider is configured.</Notice>
        </div>
      )}
    </Modal>
  );
}

export function ElevationGallery() {
  const { project, canEdit, reload: reloadProject } = useProject();
  const router = useRouter();
  const toast = useToast();
  const materials = useMaterials();
  const [tab, setTab] = useState<"all" | "favorites" | "shared" | "approved">("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [previewView, setPreviewView] = useState<ViewPreset>("perspective");
  const [generate, setGenerate] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const list = useAsync(() => api.elevations.list(project.id), [project.id]);
  const structure = useAsync(() => api.structures.get(project.id), [project.id]);
  const styles = useAsync(() => (canEdit ? api.elevations.styles() : Promise.resolve([])), [canEdit]);
  const recipeCatalog = useAsync(() => (canEdit ? api.elevations.recipeCatalog() : Promise.resolve(null)), [canEdit]);
  const confirmedId = structure.data?.latest_confirmed_id;
  const hasDraftModel = Boolean(structure.data?.current?.geometry?.has_3d_model);
  const canGenerate = Boolean(confirmedId || hasDraftModel);

  const filtered = useMemo(() => {
    const items = (list.data ?? []).filter((e) =>
      tab === "all" ? true : tab === "favorites" ? e.is_favorite : tab === "shared" ? e.shared : e.status === "approved");
    return [...items].sort((a, b) => {
      if (Boolean(a.structure_outdated) !== Boolean(b.structure_outdated)) {
        return a.structure_outdated ? 1 : -1;
      }
      return b.created_at.localeCompare(a.created_at);
    });
  }, [list.data, tab]);
  const focused = filtered.find((x) => x.id === focusedId) ?? filtered[0] ?? null;

  const reload = async () => { await list.reload(); void reloadProject(); };

  const exportPdf = async () => {
    setExportingPdf(true);
    try {
      await downloadUrl(
        api.projects.exportPdfUrl(project.id, selected.length >= 2 ? selected : undefined),
        `${project.name.replace(/[^\w-]+/g, "_")}_elevations.pdf`,
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExportingPdf(false);
    }
  };

  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  const confirmedGeometry = confirmedId ? structure.data?.current?.geometry : (hasDraftModel ? structure.data?.current?.geometry : null);

  return (
    <div>
      {canEdit && recipeCatalog.data && (
        <div className="mb-4 flex flex-wrap items-start gap-3 rounded-xl border border-bronze/20 bg-beige-100/40 p-4">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-bronze" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-charcoal">{recipeCatalog.data.total} unique composition recipes</p>
            <p className="mt-1 text-[13px] leading-relaxed text-charcoal-500">
              Explore {recipeCatalog.data.styles} styles, distinct material palettes, facade treatments, balcony options and lighting.
              Each design is checked against this building; unavailable variations are skipped instead of repeated.
            </p>
          </div>
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onChange={setTab} tabs={[
          { value: "all", label: "All", count: list.data?.length },
          { value: "favorites", label: "Favourites", count: list.data?.filter((e) => e.is_favorite).length },
          ...(canEdit ? [{ value: "shared" as const, label: "Shared", count: list.data?.filter((e) => e.shared).length }] : []),
          { value: "approved", label: "Approved", count: list.data?.filter((e) => e.status === "approved").length },
        ]} />
        <div className="flex flex-wrap gap-2">
          {filtered.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              loading={exportingPdf}
              icon={<Download className="size-3.5" />}
              className="h-9 rounded-[var(--radius-btn)] px-3 text-xs"
              onClick={() => void exportPdf()}
            >
              Export PDF
            </Button>
          )}
          {filtered.length >= 2 && (
            <Button variant="ghost" size="sm" onClick={() => router.push(`/projects/${project.id}/compare?ids=${filtered.slice(0, 6).map((x) => x.id).join(",")}`)}>
              Compare all ({Math.min(6, filtered.length)})
            </Button>
          )}
          <Button variant="secondary" icon={<Columns2 className="size-4" />} disabled={selected.length < 2}
            onClick={() => router.push(`/projects/${project.id}/compare?ids=${selected.join(",")}`)}>Compare{selected.length ? ` (${selected.length})` : ""}</Button>
          {canEdit && <Button variant="accent" icon={<Sparkles className="size-4" />} disabled={!canGenerate || !styles.data} title={canGenerate ? undefined : "Build or confirm the structure first"} onClick={() => setGenerate(true)}>Generate concepts</Button>}
        </div>
      </div>
      {canEdit && !structure.loading && !confirmedId && (
        <div className="mb-5"><Notice tone="warning" title={hasDraftModel ? "Preliminary draft structure" : "Structure not confirmed"}>{hasDraftModel ? "Concepts generated before confirming structure are marked as preliminary estimates." : "Build and confirm the structure so elevations match the real building."} <Link href={`/projects/${project.id}/structure`} className="font-medium text-bronze underline">Review the structure</Link>.</Notice></div>
      )}
      {list.loading && !list.data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-72" />)}</div>
      ) : filtered.length === 0 ? (
        <EmptyState icon={<Layers className="size-8" />} title={tab === "all" ? (canEdit ? "No elevation concepts yet" : "No design options shared yet") : "Nothing here"}
          description={tab === "all" ? (canEdit ? "Generate several concepts in different styles, then refine them in the 3D workspace." : "Your designer will share design options here.") : undefined}
          action={canEdit && tab === "all" && canGenerate && <Button variant="accent" icon={<Sparkles className="size-4" />} onClick={() => setGenerate(true)}>Generate concepts</Button>} />
      ) : (
        <>
          {confirmedGeometry && materials && focused?.current_version && (
            <Card padded={false} className="mb-5 overflow-hidden">
              <div className="relative h-[340px] bg-mist">
                <LazyViewer geometry={confirmedGeometry} design={focused.current_version.design} materials={materials} view={previewView} />
                <div className="absolute left-3 top-3 flex gap-1 rounded-xl border border-line bg-white/95 p-1 shadow-sm">
                  {(["perspective", "front", "back", "left", "right"] as ViewPreset[]).map((v) => (
                    <button key={v} type="button" onClick={() => setPreviewView(v)}
                      className={cn("rounded-lg px-2 py-1 text-xs font-medium", previewView === v ? "bg-charcoal text-white" : "text-charcoal-500 hover:bg-mist")}>
                      {v === "perspective" ? "3D" : v === "back" ? "Rear" : v[0].toUpperCase() + v.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5 text-xs">
                <span className="text-charcoal-600">Live 3D preview: <b>{focused.name}</b> ({slugStyle(focused.style)}) · Preserving {confirmedGeometry.width} × {confirmedGeometry.depth} m confirmed structure</span>
                <Link href={`/projects/${project.id}/elevations/${focused.id}`} className="font-medium text-bronze hover:underline">Open in 3D Studio →</Link>
              </div>
            </Card>
          )}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map((e) => (
              <ElevationCard key={e.id} e={e} materials={materials} geometry={confirmedGeometry ?? null} previewView={previewView} canEdit={canEdit}
                focused={focused?.id === e.id} onFocus={() => setFocusedId(e.id)}
                selected={selected.includes(e.id)} onSelect={(v) => setSelected(v ? [...selected, e.id].slice(-6) : selected.filter((x) => x !== e.id))}
                onChanged={reload} />
            ))}
          </div>
        </>
      )}
      {canEdit && styles.data && canGenerate && (
        <GenerateModal open={generate} onClose={() => setGenerate(false)} onDone={reload} styles={styles.data} materials={materials} isPreliminary={!confirmedId} />
      )}
      {!canEdit && list.data && list.data.length > 0 && (
        <p className="mt-6 text-xs text-charcoal-500">Open a design to explore it in 3D, request changes, or approve it. Concept designs are not construction documents.</p>
      )}
    </div>
  );
}
