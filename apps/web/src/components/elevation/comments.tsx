"use client";

import { timeAgo, type Comment } from "@aes/shared";
import { CheckCircle2, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge, Button, IconButton, Textarea, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, errorMessage } from "@/lib/utils";

export function CommentThread({ projectId, elevationId, comments, onChanged, showDesignName }: {
  projectId: string; elevationId?: string; comments: Comment[]; onChanged: () => void; showDesignName?: (id: string | null) => string | null;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  async function post() {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await api.comments.create(projectId, { body: body.trim(), elevation_id: elevationId ?? null, kind: "comment" });
      setBody("");
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {comments.length === 0 ? <p className="text-sm text-charcoal-500">No comments yet. Start the conversation below.</p> : (
        <ul className="space-y-3">
          {comments.map((c) => {
            const mine = c.author_id === user?.id;
            return (
              <li key={c.id} className={cn("rounded-xl border p-3 text-[13px]", c.kind === "modification_request" ? "border-warning/30 bg-warning/5" : "border-line", mine && c.kind === "comment" && "bg-mist/60")}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{c.author_name} <span className="font-normal capitalize text-charcoal-300">· {c.author_role}</span></p>
                    <p className="text-xs text-charcoal-300">{timeAgo(c.created_at)}{showDesignName?.(c.elevation_id) ? ` · on ${showDesignName(c.elevation_id)}` : ""}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {c.kind === "modification_request" && <Badge tone={c.status === "open" ? "warning" : "success"}>{c.status === "open" ? "Change requested" : "Addressed"}</Badge>}
                    {c.kind === "comment" && c.status === "resolved" && <Badge tone="success">Resolved</Badge>}
                    {c.status === "open" && (user?.role !== "customer" || mine) && (
                      <IconButton label="Mark resolved" className="size-7" onClick={() => api.comments.resolve(c.id).then(onChanged).catch((e) => toast.error(errorMessage(e)))}><CheckCircle2 className="size-3.5" /></IconButton>
                    )}
                    {mine && <IconButton label="Delete comment" className="size-7" onClick={() => api.comments.remove(c.id).then(onChanged).catch((e) => toast.error(errorMessage(e)))}><Trash2 className="size-3.5" /></IconButton>}
                  </div>
                </div>
                <p className="mt-2 whitespace-pre-line text-charcoal-700">{c.body}</p>
              </li>
            );
          })}
        </ul>
      )}
      <div className="space-y-2">
        <Textarea aria-label="Write a comment" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a comment…" className="min-h-[70px]"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void post(); }} />
        <div className="flex justify-end"><Button size="sm" loading={busy} disabled={!body.trim()} onClick={post}>Post comment</Button></div>
      </div>
    </div>
  );
}
