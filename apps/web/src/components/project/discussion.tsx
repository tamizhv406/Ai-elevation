"use client";

import { describeAction, formatDateTime } from "@aes/shared";
import { Activity } from "lucide-react";
import { CommentThread } from "@/components/elevation/comments";
import { Card, EmptyState, ErrorState, SectionTitle, Select, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/hooks";
import { useState } from "react";
import { useProject } from "./context";

export function Discussion() {
  const { project } = useProject();
  const [filter, setFilter] = useState("");
  const comments = useAsync(() => api.comments.list(project.id), [project.id]);
  const els = useAsync(() => api.elevations.list(project.id), [project.id]);
  const name = (id: string | null) => (id ? els.data?.find((e) => e.id === id)?.name ?? "a design" : null);
  if (comments.error) return <ErrorState error={comments.error} onRetry={comments.reload} />;
  const list = (comments.data ?? []).filter((c) => !filter || (filter === "general" ? !c.elevation_id : filter === "requests" ? c.kind === "modification_request" : c.elevation_id === filter));
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <Card>
        <SectionTitle title="Project discussion" description="General comments and feedback on individual designs." action={
          <Select aria-label="Filter comments" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-9 w-52 text-[13px]">
            <option value="">All comments</option>
            <option value="general">General only</option>
            <option value="requests">Modification requests</option>
            {els.data?.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Select>
        } />
        {comments.loading && !comments.data ? <Skeleton className="h-40" /> : (
          <CommentThread projectId={project.id} elevationId={filter && filter !== "general" && filter !== "requests" ? filter : undefined} comments={list} onChanged={comments.reload} showDesignName={name} />
        )}
      </Card>
      <Card>
        <SectionTitle title="Open requests" />
        {(comments.data ?? []).filter((c) => c.kind === "modification_request" && c.status === "open").length === 0 ? (
          <p className="text-sm text-charcoal-500">No open modification requests.</p>
        ) : (
          <ul className="space-y-2 text-[13px]">
            {(comments.data ?? []).filter((c) => c.kind === "modification_request" && c.status === "open").map((c) => (
              <li key={c.id} className="rounded-lg bg-warning/5 p-2.5"><p className="font-medium">{name(c.elevation_id)}</p><p className="mt-0.5 text-charcoal-700">{c.body}</p></li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function ProjectActivity() {
  const { project } = useProject();
  const { data, error, loading, reload } = useAsync(() => api.projects.activity(project.id), [project.id]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Skeleton className="h-64" />;
  if (!data?.length) return <EmptyState icon={<Activity className="size-8" />} title="No activity yet" />;
  return (
    <Card padded={false}>
      <ol className="divide-y divide-line">
        {data.map((a) => (
          <li key={a.id} className="flex items-start justify-between gap-4 px-5 py-3 text-sm">
            <p><b className="font-medium">{a.actor_name}</b> {describeAction(a.action)}{typeof a.details?.summary === "string" ? ` — “${a.details.summary}”` : ""}</p>
            <span className="shrink-0 text-xs text-charcoal-300">{formatDateTime(a.created_at)}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
