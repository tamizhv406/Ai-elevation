"use client";

import { formatDateTime } from "@aes/shared";
import { LifeBuoy, Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, SectionTitle, Select, Skeleton, Textarea, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/hooks";
import { errorMessage } from "@/lib/utils";

const STATUS_TONE = { open: "warning", in_progress: "info", resolved: "success" } as const;

export function SupportPage() {
  const toast = useToast();
  const mine = useAsync(() => api.issues.mine(), []);
  const projects = useAsync(() => api.projects.list({ page_size: 100 }), []);
  const [f, setF] = useState({ subject: "", body: "", project_id: "" });
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (f.subject.trim().length < 3 || f.body.trim().length < 10) return toast.error("Add a subject and at least a short description");
    setBusy(true);
    try {
      await api.issues.create({ subject: f.subject.trim(), body: f.body.trim(), project_id: f.project_id || undefined });
      setF({ subject: "", body: "", project_id: "" });
      toast.success("Report sent to the administrators");
      await mine.reload();
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  }

  return (
    <div className="max-w-4xl">
      <PageHeader title="Support" description="Report a problem or ask a question. Administrators see reports in the admin console." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <SectionTitle title="New report" />
          <form onSubmit={submit} className="space-y-4">
            <Field label="Subject" htmlFor="is_sub" required><Input id="is_sub" maxLength={200} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
            <Field label="Related project" htmlFor="is_proj"><Select id="is_proj" value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}><option value="">None</option>{projects.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
            <Field label="Description" htmlFor="is_body" required hint="What happened, and what you expected"><Textarea id="is_body" maxLength={5000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
            <div className="flex justify-end"><Button type="submit" icon={<Send className="size-4" />} loading={busy}>Send report</Button></div>
          </form>
        </Card>
        <Card>
          <SectionTitle title="Your reports" />
          {mine.loading && !mine.data ? <Skeleton className="h-32" /> : !mine.data?.length ? <EmptyState icon={<LifeBuoy className="size-7" />} title="No reports yet" /> : (
            <ul className="space-y-3">
              {mine.data.map((i) => (
                <li key={i.id} className="rounded-xl border border-line p-3 text-[13px]">
                  <div className="flex items-start justify-between gap-2"><p className="font-medium">{i.subject}</p><Badge tone={STATUS_TONE[i.status]}>{i.status.replace("_", " ")}</Badge></div>
                  <p className="mt-1 whitespace-pre-line text-charcoal-500">{i.body}</p>
                  {i.admin_note && <p className="mt-2 rounded-lg bg-mist p-2"><b className="font-medium">Admin reply:</b> {i.admin_note}</p>}
                  <p className="mt-1.5 text-xs text-charcoal-300">{formatDateTime(i.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
