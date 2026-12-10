"use client";

import { BUILDING_TYPE_LABEL, formatDate, formatMetres, type Approval } from "@aes/shared";
import { Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { ButtonLink, Card, ElevationStatusBadge, SectionTitle, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { useProject } from "./context";
import { ProjectThumb } from "./project-card";

export function ProjectOverview() {
  const { project: p, canEdit } = useProject();
  const structure = useAsync(() => api.structures.get(p.id), [p.id, p.updated_at]);
  const approvals = useAsync(() => api.approvals.list(p.id), [p.id]);
  const elevations = useAsync(() => api.elevations.list(p.id), [p.id]);
  const confirmed = !!structure.data?.latest_confirmed_id;
  const base = `/projects/${p.id}`;

  const steps = canEdit
    ? [
        { label: "Add building inputs", done: p.input_count > 0, href: `${base}/inputs`, cta: "Upload plans, photos or a 3D model" },
        { label: "Review & confirm structure", done: confirmed, href: `${base}/structure`, cta: "Check measurements and confirm" },
        { label: "Generate elevations", done: p.elevation_count > 0, href: `${base}/elevations`, cta: "Create design concepts" },
        { label: "Share with customer", done: p.shared_with_customer, href: `${base}/elevations`, cta: p.customer_id ? "Share designs for review" : "Assign a customer first" },
        { label: "Customer approval", done: !!p.approved_elevation_id, href: `${base}/discussion`, cta: "Waiting for the customer's decision" },
      ]
    : [];
  const next = steps.find((s) => !s.done);
  const approved = elevations.data?.find((e) => e.id === p.approved_elevation_id);

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        {canEdit && (
          <Card>
            <SectionTitle title="Workflow" description={next ? `Next: ${next.cta}` : "All steps complete."} action={next && <ButtonLink href={next.href} size="sm" icon={<ChevronRight className="size-4" />}>Continue</ButtonLink>} />
            <ol className="grid gap-2 sm:grid-cols-5">
              {steps.map((s, i) => (
                <li key={s.label}>
                  <Link href={s.href} className={cn("flex h-full flex-col gap-2 rounded-xl border p-3 text-[13px] transition-colors hover:border-charcoal-300", s.done ? "border-success/30 bg-success/5" : s === next ? "border-bronze bg-beige-100/50" : "border-line")}>
                    <span className={cn("flex size-6 items-center justify-center rounded-full text-xs font-semibold", s.done ? "bg-success text-white" : "bg-mist text-charcoal-500")}>
                      {s.done ? <Check className="size-3.5" /> : i + 1}
                    </span>
                    <span className="font-medium text-charcoal">{s.label}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </Card>
        )}
        {approved ? (
          <Card padded={false} className="overflow-hidden">
            <div className="grid sm:grid-cols-[1.2fr_1fr]">
              <ProjectThumb versionId={approved.current_version?.id ?? null} className="aspect-[4/3] w-full sm:aspect-auto sm:h-full" />
              <div className="p-5">
                <ElevationStatusBadge status="approved" />
                <h3 className="mt-2 font-display text-xl">{approved.name}</h3>
                <p className="mt-1 text-sm text-charcoal-500">Approved concept · version {approved.current_version?.version_number}</p>
                <ButtonLink href={`${base}/elevations/${approved.id}`} className="mt-4" size="sm" variant="secondary">Open in 3D</ButtonLink>
              </div>
            </div>
          </Card>
        ) : (
          !canEdit && (
            <Card>
              <SectionTitle title="Design options" description="Explore the elevation concepts prepared for your building." />
              <ButtonLink href={`${base}/elevations`}>View design options</ButtonLink>
            </Card>
          )
        )}
        <Card>
          <SectionTitle title="Customer decisions" />
          {approvals.loading ? <Skeleton className="h-16" /> : !approvals.data?.length ? (
            <p className="text-sm text-charcoal-500">No approvals or rejections yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {approvals.data.map((a: Approval) => (
                <li key={a.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                  <div>
                    <Link href={`${base}/elevations/${a.elevation_id}`} className="font-medium hover:text-bronze">{a.elevation_name}</Link>
                    {a.note && <p className="mt-0.5 text-charcoal-500">“{a.note}”</p>}
                    <p className="mt-0.5 text-xs text-charcoal-300">{a.by} · {formatDate(a.created_at)}</p>
                  </div>
                  <ElevationStatusBadge status={a.decision} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="space-y-6">
        <Card>
          <SectionTitle title="Project details" />
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            {[
              ["Building type", BUILDING_TYPE_LABEL[p.building_type]],
              ["Floors", String(p.floors)],
              ["Plot", p.plot_width && p.plot_depth ? `${p.plot_width} × ${p.plot_depth} m` : "—"],
              ["Front width", formatMetres(p.building_width)],
              ["Depth", formatMetres(p.building_depth)],
              ["Created", formatDate(p.created_at)],
            ].map(([k, v]) => (
              <div key={k}><dt className="text-xs text-charcoal-500">{k}</dt><dd className="mt-0.5 font-medium text-charcoal">{v}</dd></div>
            ))}
          </dl>
          {p.description && <p className="mt-4 whitespace-pre-line border-t border-line pt-4 text-sm text-charcoal-700">{p.description}</p>}
        </Card>
        <Card>
          <SectionTitle title="Structure" action={<Link href={`${base}/structure`} className="text-[13px] font-medium text-bronze hover:underline">Open</Link>} />
          {structure.loading ? <Skeleton className="h-12" /> : structure.data?.current ? (
            <div className="text-sm">
              <p>Version {structure.data.current.version_number} · <span className={confirmed ? "text-success" : "text-warning"}>{structure.data.current.status === "confirmed" ? "Confirmed" : "Draft — needs review"}</span></p>
              <p className="mt-1 text-charcoal-500">{structure.data.current.geometry.width} × {structure.data.current.geometry.depth} m · {structure.data.current.geometry.floors.length} floors · {structure.data.current.geometry.openings.length} openings</p>
            </div>
          ) : <p className="text-sm text-charcoal-500">No structure yet.</p>}
        </Card>
      </div>
    </div>
  );
}
