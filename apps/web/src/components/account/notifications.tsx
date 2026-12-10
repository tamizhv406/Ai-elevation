"use client";

import { timeAgo } from "@aes/shared";
import { Bell, CheckCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, EmptyState, ErrorState, PageHeader, Pagination, Skeleton, Tabs, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/hooks";
import { cn, errorMessage } from "@/lib/utils";

export function NotificationsPage() {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const list = useAsync(() => api.notifications.list({ page, page_size: 25, unread: filter === "unread" ? true : undefined }), [page, filter]);
  const markRead = (id: string) => api.notifications.read(id).then(() => list.reload()).catch(() => {});

  return (
    <div>
      <PageHeader title="Notifications" actions={<Button variant="secondary" icon={<CheckCheck className="size-4" />} onClick={async () => {
        try { const r = await api.notifications.readAll(); toast.success(r.updated ? `Marked ${r.updated} as read` : "Everything is already read"); await list.reload(); window.dispatchEvent(new Event("aes:notifications")); } catch (e) { toast.error(errorMessage(e)); }
      }}>Mark all as read</Button>} />
      <div className="mb-4"><Tabs value={filter} onChange={(v) => { setFilter(v); setPage(1); }} tabs={[{ value: "all", label: "All" }, { value: "unread", label: "Unread" }]} /></div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Skeleton className="h-64" /> : !list.data?.items.length ? (
        <EmptyState icon={<Bell className="size-8" />} title={filter === "unread" ? "No unread notifications" : "No notifications yet"} description="You will be notified about shared designs, comments, modification requests and approvals." />
      ) : (
        <Card padded={false}>
          <ul className="divide-y divide-line">
            {list.data.items.map((n) => {
              const inner = (
                <div className="flex items-start gap-3">
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-bronze")} aria-label={n.read_at ? undefined : "Unread"} />
                  <div className="min-w-0 flex-1"><p className={cn("text-sm", !n.read_at && "font-semibold")}>{n.title}</p><p className="mt-0.5 text-[13px] text-charcoal-500">{n.body}</p></div>
                  <span className="shrink-0 text-xs text-charcoal-300">{timeAgo(n.created_at)}</span>
                </div>
              );
              return (
                <li key={n.id} className="px-5 py-3.5 hover:bg-mist/40">
                  {n.link ? <Link href={n.link} onClick={() => !n.read_at && void markRead(n.id)} className="block">{inner}</Link>
                    : <button className="block w-full text-left" onClick={() => !n.read_at && void markRead(n.id)}>{inner}</button>}
                </li>
              );
            })}
          </ul>
          <div className="border-t border-line px-5 py-3"><Pagination page={page} pageSize={list.data.page_size} total={list.data.total} onChange={setPage} /></div>
        </Card>
      )}
    </div>
  );
}
