"use client";

import { PROJECT_STATUS_LABEL, type ProjectStatus } from "@aes/shared";
import { FolderKanban, Plus, Ruler, Search, Sparkles, Upload } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button, ButtonLink, EmptyState, ErrorState, Input, PageHeader, Pagination, SectionTitle, Select, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAsync, useDebounced } from "@/lib/hooks";
import { ProjectCard } from "./project-card";

export function ProjectsList({ exteriorStudio = false }: { exteriorStudio?: boolean }) {
  const { user } = useAuth();
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [sort, setSort] = useState(params.get("sort") ?? "-updated_at");
  const [page, setPage] = useState(Number(params.get("page") ?? 1));
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync(() => {
    const sp = new URLSearchParams();
    if (dq) sp.set("q", dq);
    if (status) sp.set("status", status);
    if (sort !== "-updated_at") sp.set("sort", sort);
    if (page > 1) sp.set("page", String(page));
    router.replace(`${pathname}${sp.size ? `?${sp}` : ""}`, { scroll: false });
    return api.projects.list({ q: dq, status, sort, page, page_size: 12 });
  }, [dq, status, sort, page, pathname]);
  const customer = user?.role === "customer";
  const studio = exteriorStudio && !customer;

  return (
    <div>
      <PageHeader
        title={studio ? "Exterior design studio" : customer ? "My projects" : "Projects"}
        description={studio
          ? "Create structure-aware facade concepts from your building plans, photos or 3D model."
          : data ? `${data.total} project${data.total === 1 ? "" : "s"}` : undefined}
        actions={!customer && <ButtonLink href="/projects/new" variant="accent" icon={<Plus className="size-4" />}>{studio ? "New exterior project" : "New project"}</ButtonLink>} />
      {studio && (
        <>
          <ol aria-label="Exterior design workflow" className="mb-7 grid gap-3 sm:grid-cols-3">
            {[
              { icon: Upload, title: "Add building references", body: "Upload a floor plan, facade photos or a 3D model." },
              { icon: Ruler, title: "Review the structure", body: "Check measurements and confirm the geometry before design." },
              { icon: Sparkles, title: "Generate and refine", body: "Create facade options, then compare and edit them in 3D." },
            ].map((step, index) => (
              <li key={step.title} className="rounded-xl border border-line bg-white p-4">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-charcoal">
                  <span className="flex size-7 items-center justify-center rounded-full bg-beige-100 text-bronze">{index + 1}</span>
                  <step.icon className="size-4 text-bronze" aria-hidden="true" />
                  {step.title}
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-charcoal-500">{step.body}</p>
              </li>
            ))}
          </ol>
          <SectionTitle title="Your projects" description={data ? `${data.total} project${data.total === 1 ? "" : "s"}` : undefined} />
        </>
      )}
      <div className="mb-5 flex flex-row flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-charcoal-500" />
          <Input aria-label="Search projects" placeholder="Search by name, location or customer" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="pl-9" />
        </div>
        <div className="flex w-full items-center gap-3 sm:w-auto">
          <div className="min-w-0 flex-1 sm:w-44 sm:flex-none">
            <Select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">All statuses</option>
              {(Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[]).map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}
            </Select>
          </div>
          <div className="min-w-0 flex-1 sm:w-44 sm:flex-none">
            <Select aria-label="Sort projects" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="-updated_at">Recently updated</option>
              <option value="-created_at">Newest first</option>
              <option value="created_at">Oldest first</option>
              <option value="name">Name A–Z</option>
              <option value="-name">Name Z–A</option>
            </Select>
          </div>
        </div>
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-64" />)}</div>
      ) : data && data.items.length === 0 ? (
        <EmptyState icon={<FolderKanban className="size-8" />} title={dq || status ? "No matching projects" : "No projects yet"}
          description={dq || status ? "Try a different search or filter." : customer ? "Your designer has not shared a project with you yet." : "Create a project to get started."}
          action={dq || status
            ? <Button variant="secondary" onClick={() => { setQ(""); setStatus(""); setPage(1); }}>Clear filters</Button>
            : !customer && <ButtonLink href="/projects/new" icon={<Plus className="size-4" />}>Create project</ButtonLink>} />
      ) : data && (
        <>
          <div className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-3 ${loading ? "opacity-60" : ""}`}>{data.items.map((p) => <ProjectCard key={p.id} p={p} />)}</div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onChange={setPage} />
        </>
      )}
    </div>
  );
}
