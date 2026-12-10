"use client";

import { BUILDING_TYPE_LABEL, timeAgo, type Project } from "@aes/shared";
import { Building, Layers } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ProjectStatusBadge } from "@/components/ui";
import { api } from "@/lib/api";

export function ProjectThumb({ versionId, className }: { versionId: string | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!versionId || failed) {
    return (
      <div className={`flex items-center justify-center bg-gradient-to-br from-mist to-beige-100 ${className}`}>
        <Building className="size-10 text-charcoal-300" strokeWidth={1.2} />
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={api.elevations.snapshotUrl(versionId)} alt="Latest design render" onError={() => setFailed(true)} className={`object-cover ${className}`} />;
}

export function ProjectCard({ p }: { p: Project }) {
  return (
    <Link href={`/projects/${p.id}`} className="group overflow-hidden rounded-[var(--radius-card)] border border-line bg-white shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-pop)]">
      <ProjectThumb versionId={p.thumbnail_version_id} className="aspect-[16/9] w-full" />
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="truncate font-medium text-charcoal group-hover:text-bronze">{p.name}</h3>
          <ProjectStatusBadge status={p.status} />
        </div>
        <p className="mt-1 truncate text-[13px] text-charcoal-500">{p.customer_name ?? p.designer_name ?? "No customer"} · {p.location ?? BUILDING_TYPE_LABEL[p.building_type]}</p>
        <div className="mt-3 flex items-center justify-between text-xs text-charcoal-300">
          <span className="inline-flex items-center gap-1"><Layers className="size-3.5" />{p.elevation_count} design{p.elevation_count === 1 ? "" : "s"} · {p.floors} floor{p.floors > 1 ? "s" : ""}</span>
          <span>Updated {timeAgo(p.updated_at)}</span>
        </div>
      </div>
    </Link>
  );
}
