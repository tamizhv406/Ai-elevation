"use client";

import { describeAction, timeAgo } from "@aes/shared";
import { CheckCircle2, Clock, FolderKanban, Layers, Plus, Users } from "lucide-react";
import Link from "next/link";
import { ButtonLink, Card, EmptyState, ErrorState, PageHeader, PageSkeleton, SectionTitle, StatCard } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAsync } from "@/lib/hooks";
import { ProjectCard } from "./project-card";

export function DashboardView() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useAsync(() => api.dashboard(), []);
  if (loading && !data) return <PageSkeleton />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const s = data.stats;
  const customer = user?.role === "customer";
  return (
    <div>
      <PageHeader
        title={customer ? `Welcome, ${user?.full_name.split(" ")[0]}` : "Studio overview"}
        description={customer ? "Projects your designer has shared with you." : "Your projects, customers and design activity."}
        actions={!customer && <ButtonLink href="/projects/new" variant="accent" icon={<Plus className="size-4" />}>New project</ButtonLink>}
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={customer ? "Your projects" : "Total projects"} value={s.total_projects} hint={`${s.active_projects} active`} icon={<FolderKanban className="size-5" />} />
        <StatCard label="Completed / approved" value={s.completed_projects} icon={<CheckCircle2 className="size-5" />} />
        {customer ? (
          <StatCard label="Awaiting your decision" value={s.awaiting_decision} icon={<Clock className="size-5" />} />
        ) : (
          <StatCard label="Customers" value={s.total_customers} icon={<Users className="size-5" />} />
        )}
        <StatCard label={customer ? "Design options" : "Generated elevations"} value={s.generated_elevations} hint={!customer && s.awaiting_decision ? `${s.awaiting_decision} awaiting customer decision` : undefined} icon={<Layers className="size-5" />} />
      </div>
      <div className="mt-8 grid gap-6 xl:grid-cols-[1fr_360px]">
        <section>
          <SectionTitle title="Recent projects" action={<Link href="/projects" className="text-[13px] font-medium text-bronze hover:underline">View all</Link>} />
          {data.recent_projects.length === 0 ? (
            <EmptyState icon={<FolderKanban className="size-8" />} title={customer ? "No projects shared yet" : "No projects yet"}
              description={customer ? "When your designer shares a project, it will appear here." : "Create your first project to upload a building and generate elevation concepts."}
              action={!customer && <ButtonLink href="/projects/new" icon={<Plus className="size-4" />}>Create project</ButtonLink>} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
              {data.recent_projects.map((p) => <ProjectCard key={p.id} p={p} />)}
            </div>
          )}
        </section>
        <section>
          <SectionTitle title="Recent activity" />
          <Card padded={false}>
            {data.recent_activity.length === 0 ? (
              <p className="p-5 text-sm text-charcoal-500">No activity yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {data.recent_activity.map((a) => (
                  <li key={a.id} className="px-5 py-3 text-sm">
                    {a.project_id ? (
                      <Link href={`/projects/${a.project_id}`} className="hover:text-bronze"><b className="font-medium">{a.actor_name}</b> {describeAction(a.action)}</Link>
                    ) : (
                      <span><b className="font-medium">{a.actor_name}</b> {describeAction(a.action)}</span>
                    )}
                    <p className="mt-0.5 text-xs text-charcoal-300">{timeAgo(a.created_at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      </div>
    </div>
  );
}
