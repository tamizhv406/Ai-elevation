"use client";

import { ZONE_LABEL, generateTexture, TEXTURE_PATTERNS, type ElevationDesign, type Material, type Zone } from "@aes/shared";
import { Pencil, Plus, RotateCcw, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Badge, Button, Card, Checkbox, EmptyState, ErrorState, Field, IconButton, Input, Modal, PageHeader, Select, Skeleton, Tabs, Textarea, useToast,
} from "@/components/ui";
import { LazyViewer } from "@/components/three/viewer-lazy";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAsync } from "@/lib/hooks";
import { SAMPLE_DESIGN, SAMPLE_GEOMETRY } from "@/lib/sample-model";
import { cn, errorMessage } from "@/lib/utils";

const CATEGORIES = ["paint", "texture", "stone", "wood", "glass", "metal", "concrete", "tile", "cladding", "roofing"] as const;
const CAT_LABEL: Record<string, string> = { paint: "Paints", texture: "Textures", stone: "Stone", wood: "Wood", glass: "Glass", metal: "Metal", concrete: "Concrete", tile: "Tiles", cladding: "Cladding", roofing: "Roofing" };

/** Renders the same procedural texture the 3D viewer uses, so the swatch matches what designs show. */
export function TextureSwatch({ m, className }: { m: Pick<Material, "texture" | "color_hex" | "metalness" | "opacity">; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const t = m.texture !== "none" ? generateTexture(m.texture, m.color_hex, 64) : null;
    if (t) {
      const img = ctx.createImageData(t.size, t.size);
      img.data.set(t.data);
      c.width = c.height = t.size;
      ctx.putImageData(img, 0, 0);
    } else {
      c.width = c.height = 8;
      ctx.fillStyle = m.color_hex;
      ctx.fillRect(0, 0, 8, 8);
    }
  }, [m.texture, m.color_hex]);
  return (
    <div className={cn("relative overflow-hidden bg-[repeating-conic-gradient(#e5e7eb_0_25%,#fff_0_50%)] bg-[length:12px_12px]", className)}>
      <canvas ref={ref} className="size-full [image-rendering:auto]" style={{ opacity: m.opacity }} aria-hidden />
      {m.metalness > 0.5 && <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/40 via-transparent to-black/20" />}
    </div>
  );
}

type FormState = Omit<Material, "id">;
const BLANK: FormState = { code: "", name: "", category: "paint", color_hex: "#d8c7ae", roughness: 0.85, metalness: 0, opacity: 1, texture: "none", texture_scale: 1, cost_tier: "standard", description: "", is_active: true };

function MaterialForm({ onClose, existing, onSaved }: { onClose: () => void; existing?: Material; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<FormState>(() => (existing ? { ...existing, description: existing.description ?? "" } : BLANK));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((x) => ({ ...x, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const fe: Record<string, string> = {};
    if (!/^[a-z0-9_]{3,60}$/.test(f.code)) fe.code = "3–60 lowercase letters, digits or underscores";
    if (f.name.trim().length < 2) fe.name = "Enter a name";
    setErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try {
      const body = { ...f, name: f.name.trim(), description: f.description?.trim() || null };
      if (existing) await api.materials.update(existing.id, body); else await api.materials.create(body);
      toast.success(existing ? "Material updated" : "Material added");
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={existing ? `Edit ${existing.name}` : "Add material"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="mat-form" loading={busy}>{existing ? "Save" : "Add material"}</Button></>}>
      <form id="mat-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-[1fr_140px]">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="m_name" error={errors.name} required><Input id="m_name" value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Code" htmlFor="m_code" error={errors.code} required hint={existing ? "Codes are referenced by saved designs" : undefined}><Input id="m_code" disabled={!!existing} value={f.code} onChange={(e) => set("code", e.target.value)} placeholder="paint_sage_green" /></Field>
          <Field label="Category" htmlFor="m_cat"><Select id="m_cat" value={f.category} onChange={(e) => set("category", e.target.value)}>{CATEGORIES.map((c) => <option key={c} value={c}>{CAT_LABEL[c]}</option>)}</Select></Field>
          <Field label="Cost tier" htmlFor="m_cost"><Select id="m_cost" value={f.cost_tier} onChange={(e) => set("cost_tier", e.target.value)}>{["budget", "standard", "premium", "luxury"].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Base colour" htmlFor="m_col"><div className="flex gap-2"><input type="color" id="m_col" value={f.color_hex} onChange={(e) => set("color_hex", e.target.value)} className="h-10 w-12 cursor-pointer rounded-lg border border-line" /><Input aria-label="Hex colour" value={f.color_hex} onChange={(e) => set("color_hex", e.target.value)} /></div></Field>
          <Field label="Texture pattern" htmlFor="m_tex"><Select id="m_tex" value={f.texture} onChange={(e) => set("texture", e.target.value)}><option value="none">None (solid)</option>{TEXTURE_PATTERNS.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}</Select></Field>
          {([["roughness", "Roughness", 0, 1, 0.05], ["metalness", "Metalness", 0, 1, 0.05], ["opacity", "Opacity", 0.05, 1, 0.05], ["texture_scale", "Texture scale", 0.25, 4, 0.25]] as const).map(([k, label, min, max, step]) => (
            <label key={k} className="text-[13px] font-medium">{label}: <span className="font-normal text-charcoal-500">{f[k]}</span>
              <input type="range" min={min} max={max} step={step} value={f[k]} onChange={(e) => set(k, Number(e.target.value))} className="mt-1 w-full accent-bronze" />
            </label>
          ))}
          <div className="sm:col-span-2"><Field label="Description" htmlFor="m_desc"><Textarea id="m_desc" value={f.description ?? ""} onChange={(e) => set("description", e.target.value)} className="min-h-[60px]" /></Field></div>
          <Checkbox label="Active (available in the Material Studio)" checked={f.is_active} onChange={(v) => set("is_active", v)} />
        </div>
        <div><p className="mb-1.5 text-xs text-charcoal-500">Preview</p><TextureSwatch m={f} className="aspect-square w-full rounded-xl border border-line" /></div>
      </form>
    </Modal>
  );
}

const ZONE_FOR_CATEGORY: Record<string, Zone> = {
  paint: "walls_primary", texture: "walls_primary", stone: "accent", wood: "door", glass: "glass", metal: "window_frames",
  concrete: "walls_secondary", tile: "accent", cladding: "accent", roofing: "roof",
};
const PREVIEW_ZONES: Zone[] = ["walls_primary", "walls_secondary", "accent", "plinth", "parapet", "window_frames", "glass", "railing", "roof", "door", "trim"];

/** Live 3D preview: applies library materials to zones of the sample building or of one of the user's own designs. Nothing is saved. */
function StudioPreview({ selected, materials }: { selected: Material | null; materials: Material[] }) {
  const [projectId, setProjectId] = useState("");
  const [elevationId, setElevationId] = useState("");
  const [zone, setZone] = useState<Zone>("walls_primary");
  const [applied, setApplied] = useState<Partial<Record<Zone, string>>>({});
  const [colors, setColors] = useState<Partial<Record<Zone, string>>>({});
  const [lastSelected, setLastSelected] = useState<string | null>(null);

  // When a different material is picked, move the target zone to the natural one for its category and apply it.
  if (selected && selected.code !== lastSelected) {
    setLastSelected(selected.code);
    const z = ZONE_FOR_CATEGORY[selected.category] ?? zone;
    setZone(z);
    setApplied((a) => ({ ...a, [z]: selected.code }));
    setColors((c) => { const n = { ...c }; delete n[z]; return n; });
  }

  const projects = useAsync(() => api.projects.list({ page_size: 100, sort: "-updated_at" }), []);
  const designs = useAsync(() => (projectId ? api.elevations.list(projectId) : Promise.resolve([])), [projectId]);
  const detail = useAsync(() => (elevationId ? api.elevations.get(elevationId) : Promise.resolve(null)), [elevationId]);

  const usingSample = !elevationId;
  const base = useMemo(() => (usingSample ? { geometry: SAMPLE_GEOMETRY, design: SAMPLE_DESIGN }
    : detail.data?.elevation.current_version ? { geometry: detail.data.structure.geometry, design: detail.data.elevation.current_version.design } : null), [usingSample, detail.data]);
  const design = useMemo<ElevationDesign | null>(() => {
    if (!base) return null;
    const palette = { ...base.design.palette };
    for (const z of Object.keys(applied) as Zone[]) delete palette[z];
    return { ...base.design, zones: { ...base.design.zones, ...applied }, palette: { ...palette, ...colors } };
  }, [base, applied, colors]);

  const zoneMaterial = materials.find((m) => m.code === design?.zones[zone]);
  const changed = Object.keys(applied).length + Object.keys(colors).length;
  const reset = () => { setApplied({}); setColors({}); setLastSelected(selected?.code ?? null); };

  return (
    <Card padded={false} className="overflow-hidden">
      <div className="space-y-3 border-b border-line p-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
          <Field label="Preview on" htmlFor="st_project">
            <Select id="st_project" value={projectId} onChange={(e) => { setProjectId(e.target.value); setElevationId(""); reset(); }}>
              <option value="">Sample building (illustrative)</option>
              {projects.data?.items.filter((p) => p.elevation_count > 0).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          {projectId && (
            <Field label="Design" htmlFor="st_design">
              <Select id="st_design" value={elevationId} disabled={designs.loading} onChange={(e) => { setElevationId(e.target.value); reset(); }}>
                <option value="">{designs.loading ? "Loading…" : "Choose a design"}</option>
                {designs.data?.map((e) => <option key={e.id} value={e.id}>{e.name} (v{e.current_version?.version_number ?? 1})</option>)}
              </Select>
            </Field>
          )}
        </div>
      </div>
      <div className="relative h-[340px] bg-mist">
        {detail.error ? <div className="flex h-full items-center justify-center p-4"><ErrorState error={detail.error} onRetry={detail.reload} /></div>
          : base && design ? <LazyViewer geometry={base.geometry} design={design} materials={materials} />
          : <Skeleton className="size-full" />}
        {usingSample && <span className="absolute left-3 top-3"><Badge tone="info">Sample building — not project data</Badge></span>}
      </div>
      <div className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Apply to" htmlFor="st_zone">
            <Select id="st_zone" value={zone} onChange={(e) => setZone(e.target.value as Zone)}>
              {PREVIEW_ZONES.map((z) => <option key={z} value={z}>{ZONE_LABEL[z]}</option>)}
            </Select>
          </Field>
          <Field label="Colour" htmlFor="st_color">
            <div className="flex items-center gap-2">
              <input id="st_color" type="color" value={colors[zone] ?? zoneMaterial?.color_hex ?? "#cccccc"} className="h-10 w-12 cursor-pointer rounded-lg border border-line"
                onChange={(e) => setColors((c) => ({ ...c, [zone]: e.target.value }))} />
              <Button variant="ghost" size="sm" disabled={!colors[zone]} onClick={() => setColors((c) => { const n = { ...c }; delete n[zone]; return n; })}>Material colour</Button>
            </div>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!selected} onClick={() => selected && setApplied((a) => ({ ...a, [zone]: selected.code }))}>
            {selected ? `Apply ${selected.name} to ${ZONE_LABEL[zone].toLowerCase()}` : "Select a material to apply"}
          </Button>
          <Button size="sm" variant="secondary" icon={<RotateCcw className="size-3.5" />} disabled={!changed} onClick={reset}>Reset preview</Button>
        </div>
        <p className="text-xs text-charcoal-500">
          {ZONE_LABEL[zone]}: <span className="font-medium text-charcoal">{zoneMaterial?.name ?? design?.zones[zone]}</span>. Previews are not saved.
          {elevationId && detail.data && <> To change this design, <Link className="font-medium text-bronze hover:underline" href={`/projects/${detail.data.project.id}/elevations/${elevationId}`}>open it in the 3D workspace</Link>.</>}
        </p>
      </div>
    </Card>
  );
}

export function MaterialStudio() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [cat, setCat] = useState<string>("all");
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Material | null | "new">(null);
  const list = useAsync(() => api.materials.list(isAdmin ? { include_inactive: true } : undefined), [isAdmin]);
  const shown = useMemo(() => (list.data ?? []).filter((m) => (cat === "all" || m.category === cat) && (!q || m.name.toLowerCase().includes(q.toLowerCase()))), [list.data, cat, q]);
  const selected = list.data?.find((m) => m.id === selectedId) ?? null;
  const active = useMemo(() => (list.data ?? []).filter((m) => m.is_active), [list.data]);

  return (
    <div>
      <PageHeader title="Material Studio" description="Browse every finish and preview it in 3D on a sample building or on one of your own designs. Swatches use the same procedural textures as the 3D viewer."
        actions={isAdmin && <Button icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add material</Button>} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <Tabs value={cat} onChange={setCat} tabs={[{ value: "all", label: "All", count: list.data?.length }, ...CATEGORIES.map((c) => ({ value: c, label: CAT_LABEL[c], count: list.data?.filter((m) => m.category === c).length }))]} />
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-charcoal-300" />
              <Input aria-label="Search materials" placeholder="Search materials" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
            </div>
          </div>
          {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Skeleton className="h-64" /> : shown.length === 0 ? (
            <EmptyState title="No materials match" description="Try another category or search term." action={(q || cat !== "all") && <Button variant="secondary" onClick={() => { setQ(""); setCat("all"); }}>Clear filters</Button>} />
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 2xl:grid-cols-4">
              {shown.map((m) => {
                const on = m.id === selectedId;
                return (
                  <Card key={m.id} padded={false} className={cn("relative overflow-hidden transition-shadow", !m.is_active && "opacity-60", on && "ring-2 ring-bronze")}>
                    <button type="button" aria-pressed={on} onClick={() => setSelectedId(m.id)} disabled={!m.is_active}
                      className="block w-full text-left disabled:cursor-not-allowed" title={m.is_active ? `Preview ${m.name}` : "Inactive materials cannot be previewed"}>
                      <TextureSwatch m={m} className="aspect-[4/3] w-full" />
                      <div className="p-3 pr-9">
                        <p className="text-[13px] font-medium leading-snug">{m.name}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1"><Badge>{CAT_LABEL[m.category] ?? m.category}</Badge><Badge tone={m.cost_tier === "luxury" || m.cost_tier === "premium" ? "bronze" : "neutral"}>{m.cost_tier}</Badge>{!m.is_active && <Badge tone="warning">Inactive</Badge>}</div>
                        {m.description && <p className="mt-1.5 line-clamp-2 text-xs text-charcoal-500">{m.description}</p>}
                      </div>
                    </button>
                    {isAdmin && <IconButton label={`Edit ${m.name}`} className="absolute right-2 top-2 size-7 bg-white/90 shadow-sm" onClick={() => setEditing(m)}><Pencil className="size-3.5" /></IconButton>}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
        <div className="space-y-3 xl:sticky xl:top-20 xl:self-start">
          {list.data && <StudioPreview selected={selected} materials={active.length ? list.data : []} />}
          {selected ? (
            <Card className="text-[13px]">
              <div className="flex gap-3">
                <TextureSwatch m={selected} className="size-16 shrink-0 rounded-lg border border-line" />
                <div className="min-w-0">
                  <p className="font-medium">{selected.name}</p>
                  <p className="text-xs text-charcoal-500">{CAT_LABEL[selected.category]} · {selected.cost_tier} · roughness {selected.roughness} · metalness {selected.metalness}{selected.opacity < 1 ? ` · opacity ${selected.opacity}` : ""}</p>
                  {selected.description && <p className="mt-1 text-xs text-charcoal-500">{selected.description}</p>}
                </div>
              </div>
            </Card>
          ) : (
            <p className="text-xs text-charcoal-500">Select a material in the library to preview it.</p>
          )}
        </div>
      </div>
      {isAdmin && editing !== null && (
        <MaterialForm key={editing === "new" ? "new" : editing.id} existing={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void list.reload(); }} />
      )}
    </div>
  );
}
