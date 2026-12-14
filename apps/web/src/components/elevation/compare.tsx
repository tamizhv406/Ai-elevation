"use client";

import { ELEVATION_STATUS_LABEL, ZONE_LABEL, ZONES, slugStyle, type Elevation } from "@aes/shared";
import { Download, Heart, Link2, Link2Off } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { useMaterials, useProject } from "@/components/project/context";
import type { ViewerHandle, ViewPreset } from "@/components/three/building-viewer";
import { LazyViewer } from "@/components/three/viewer-lazy";
import { Badge, Button, Card, ElevationStatusBadge, EmptyState, ErrorState, PageSkeleton, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/hooks";
import { cn, downloadUrl, errorMessage } from "@/lib/utils";

export function CompareView() {
  const { project } = useProject();
  const params = useSearchParams();
  const ids = (params.get("ids") ?? "").split(",").filter(Boolean);
  const materials = useMaterials();
  const els = useAsync(() => (ids.length >= 2 ? api.elevations.compare(ids) : Promise.resolve([] as Elevation[])), [ids.join(",")]);
  const structure = useAsync(() => api.structures.get(project.id), [project.id]);
  const toast = useToast();
  const [view, setView] = useState<ViewPreset>("perspective");
  const [sync, setSync] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const viewers = useRef<(ViewerHandle | null)[]>([]);
  const list = els.data ?? [];
  const details = useDetails(list);

  async function selectPreferred(e: Elevation) {
    try {
      await api.elevations.favorite(e.id);
      toast.success(e.is_favorite ? `Removed “${e.name}” as preferred` : `Marked “${e.name}” as preferred`);
      await els.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function exportComparisonPdf() {
    setExportingPdf(true);
    try {
      await downloadUrl(
        api.projects.exportPdfUrl(project.id, list.map((x) => x.id)),
        `${project.name.replace(/[^\w-]+/g, "_")}_comparison.pdf`,
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExportingPdf(false);
    }
  }

  if (ids.length < 2) return <EmptyState title="Pick at least two designs" description="Select designs to compare from the gallery." action={<Link className="text-bronze underline" href={`/projects/${project.id}/elevations`}>Back to designs</Link>} />;
  if ((els.loading && !els.data) || !materials || structure.loading) return <PageSkeleton />;
  if (els.error) return <ErrorState error={els.error} onRetry={els.reload} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl">Comparing {list.length} designs</h2>
        <div className="flex flex-wrap items-center gap-2">
          {(["perspective", "front", "back", "left", "right"] as ViewPreset[]).map((v) => (
            <Button key={v} size="sm" variant={view === v ? "primary" : "secondary"} onClick={() => { setView(v); if (sync) viewers.current.forEach((x) => x?.setView(v)); }}>
              {v === "perspective" ? "3D" : v === "back" ? "Rear" : v[0].toUpperCase() + v.slice(1)}
            </Button>
          ))}
          <Button size="sm" variant="ghost" icon={sync ? <Link2 className="size-4" /> : <Link2Off className="size-4" />} onClick={() => setSync(!sync)}>{sync ? "Views linked" : "Views independent"}</Button>
          <Button
            size="sm"
            variant="secondary"
            loading={exportingPdf}
            icon={<Download className="size-3.5" />}
            className="rounded-[var(--radius-btn)] px-2.5 text-xs"
            onClick={() => void exportComparisonPdf()}
          >
            Export comparison PDF
          </Button>
        </div>
      </div>
      <div className={cn("grid gap-4", list.length === 2 ? "lg:grid-cols-2" : list.length >= 5 || list.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2 2xl:grid-cols-4")}>
        {list.map((e, i) => {
          const geometry = details[e.id];
          return (
            <Card key={e.id} padded={false} className="overflow-hidden">
              <div className={cn(list.length >= 5 ? "h-[280px]" : "h-[340px]", "bg-mist")}>
                {geometry && e.current_version && <LazyViewer ref={(r) => { viewers.current[i] = r; }} geometry={geometry} design={e.current_version.design} materials={materials} view={sync ? view : undefined} />}
              </div>
              <div className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/projects/${project.id}/elevations/${e.id}`} className="block truncate font-medium hover:text-bronze">{e.name}</Link>
                    <p className="text-xs text-charcoal-500">
                      {e.current_version?.design.design_language ? `${e.current_version.design.design_language} · ` : ""}
                      {slugStyle(e.style)} · v{e.current_version?.version_number} · {e.current_version?.design.budget}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">{e.is_favorite && <Heart className="size-4 fill-danger text-danger" />}<ElevationStatusBadge status={e.status} /></div>
                </div>
                <table className="w-full text-xs">
                  <tbody>
                    {ZONES.slice(0, 6).map((z) => {
                      const code = e.current_version?.design.zones[z];
                      const m = materials.find((x) => x.code === code);
                      const differs = list.some((o) => o.current_version?.design.zones[z] !== code);
                      return (
                        <tr key={z} className="border-t border-line">
                          <td className="py-1.5 text-charcoal-500">{ZONE_LABEL[z]}</td>
                          <td className={cn("py-1.5 text-right", differs && "font-medium text-charcoal")}><span className="inline-flex items-center gap-1.5">{m?.name ?? code}<span className="size-3 rounded" style={{ background: e.current_version?.design.palette?.[z] ?? m?.color_hex }} /></span></td>
                        </tr>
                      );
                    })}
                    <tr className="border-t border-line"><td className="py-1.5 text-charcoal-500">Facade elements</td><td className="py-1.5 text-right">{e.current_version?.design.elements.length}</td></tr>
                    <tr className="border-t border-line">
                      <td className="py-1.5 text-charcoal-500">Entrance framing</td>
                      <td className="py-1.5 text-right">{e.current_version?.design.elements.some((el) => el.type === "canopy") ? "Canopy / porch" : (geometry?.porches?.length ? "Porch structure" : "Flush entry")}</td>
                    </tr>
                    <tr className="border-t border-line"><td className="py-1.5 text-charcoal-500">Balconies</td><td className="py-1.5 text-right capitalize">{e.current_version?.design.balcony_style}</td></tr>
                    <tr className="border-t border-line">
                      <td className="py-1.5 text-charcoal-500">Structure compatibility</td>
                      <td className="py-1.5 text-right">
                        {e.structure_outdated ? (
                          <Badge tone="warning">v{e.structure_version_number} (older)</Badge>
                        ) : e.requires_review ? (
                          <Badge tone="warning">v{e.structure_version_number} (needs review)</Badge>
                        ) : (
                          <Badge tone="success">v{e.structure_version_number} compatible</Badge>
                        )}
                      </td>
                    </tr>
                    <tr className="border-t border-line"><td className="py-1.5 text-charcoal-500">Status</td><td className="py-1.5 text-right">{ELEVATION_STATUS_LABEL[e.status]}</td></tr>
                  </tbody>
                </table>
                <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5">
                  <Button size="sm" variant={e.is_favorite ? "primary" : "secondary"} icon={<Heart className={cn("size-3.5", e.is_favorite && "fill-current")} />} onClick={() => selectPreferred(e)}>
                    {e.is_favorite ? "Preferred" : "Select preferred"}
                  </Button>
                  <Link href={`/projects/${project.id}/elevations/${e.id}`} className="text-xs font-medium text-bronze hover:underline">Open Studio →</Link>
                </div>
              </div>
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-charcoal-500">Bold values differ between the compared designs.</p>
    </div>
  );
}

/** Load the structure geometry each design is built on (designs may use different structure versions). */
function useDetails(list: Elevation[]) {
  const key = list.map((e) => `${e.id}:${e.structure_version_id}`).join(",");
  const { data } = useAsync(async () => {
    const out: Record<string, NonNullable<Awaited<ReturnType<typeof api.structures.version>>>["geometry"]> = {};
    const cache = new Map<string, Awaited<ReturnType<typeof api.structures.version>>>();
    for (const e of list) {
      if (!cache.has(e.structure_version_id)) cache.set(e.structure_version_id, await api.structures.version(e.structure_version_id));
      out[e.id] = cache.get(e.structure_version_id)!.geometry;
    }
    return out;
  }, [key]);
  return data ?? {};
}
