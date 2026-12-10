"use client";

import { formatDate, PROJECT_STATUS_LABEL, type Customer } from "@aes/shared";
import { Mail, Pencil, Plus, Search, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { CustomerFormModal } from "@/components/project/customer-form";
import {
  Badge, Button, ButtonLink, Card, ConfirmDialog, EmptyState, ErrorState, Input, PageHeader, PageSkeleton, Pagination, ProjectStatusBadge, SectionTitle, Skeleton, useToast,
} from "@/components/ui";
import { api } from "@/lib/api";
import { useAsync, useDebounced } from "@/lib/hooks";
import { errorMessage } from "@/lib/utils";

function PortalBadge({ c }: { c: Customer }) {
  if (c.portal_activated) return <Badge tone="success">Portal active</Badge>;
  if (c.has_portal_access) return <Badge tone="warning">Invited</Badge>;
  return <Badge>No portal access</Badge>;
}

export function CustomersList() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q, 300);
  const list = useAsync(() => api.customers.list({ q: dq || undefined, page, page_size: 20 }), [dq, page]);

  return (
    <div>
      <PageHeader title="Customers" description="House owners you design for. Invite them to the customer portal to review and approve designs."
        actions={<Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New customer</Button>} />
      <div className="relative mb-4 max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-charcoal-300" />
        <Input aria-label="Search customers" placeholder="Search by name, email or phone" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="pl-9" />
      </div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Skeleton className="h-64" /> : !list.data?.items.length ? (
        <EmptyState icon={<Users className="size-8" />} title={dq ? "No matching customers" : "No customers yet"} description={dq ? undefined : "Add a customer, then link them to a project."}
          action={!dq && <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New customer</Button>} />
      ) : (
        <Card padded={false}>
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="border-b border-line text-left text-xs text-charcoal-500"><th className="px-5 py-3 font-medium">Name</th><th className="font-medium">Contact</th><th className="font-medium">Projects</th><th className="font-medium">Portal</th><th className="pr-5 font-medium">Added</th></tr></thead>
              <tbody>
                {list.data.items.map((c) => (
                  <tr key={c.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-mist/50" onClick={() => router.push(`/customers/${c.id}`)}>
                    <td className="px-5 py-3"><Link href={`/customers/${c.id}`} className="font-medium hover:text-bronze" onClick={(e) => e.stopPropagation()}>{c.full_name}</Link></td>
                    <td className="text-charcoal-500"><p>{c.email}</p>{c.phone && <p className="text-xs">{c.phone}</p>}</td>
                    <td>{c.project_count}</td>
                    <td><PortalBadge c={c} /></td>
                    <td className="pr-5 text-charcoal-500">{formatDate(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-line px-5 py-3"><Pagination page={page} pageSize={list.data.page_size} total={list.data.total} onChange={setPage} /></div>
        </Card>
      )}
      <CustomerFormModal open={creating} onClose={() => setCreating(false)} onSaved={(c) => { setCreating(false); router.push(`/customers/${c.id}`); }} />
    </div>
  );
}

export function CustomerDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const h = useAsync(() => api.customers.history(id), [id]);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  if (h.loading && !h.data) return <PageSkeleton />;
  if (h.error || !h.data) return <ErrorState error={h.error} onRetry={h.reload} />;
  const { customer: c, projects, decisions } = h.data;

  return (
    <div>
      <PageHeader back={{ href: "/customers", label: "Customers" }} title={c.full_name} description={<span className="flex flex-wrap items-center gap-2">{c.email}{c.phone ? ` · ${c.phone}` : ""} <PortalBadge c={c} /></span>}
        actions={<>
          {!c.portal_activated && (
            <Button variant="secondary" icon={<Mail className="size-4" />} loading={busy === "invite"} onClick={async () => {
              setBusy("invite");
              try { const r = await api.customers.invite(c.id); toast.success(r.message); await h.reload(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
            }}>{c.has_portal_access ? "Resend invitation" : "Invite to portal"}</Button>
          )}
          <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Edit</Button>
          <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => setDeleting(true)}>Delete</Button>
        </>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card>
            <SectionTitle title={`Projects (${projects.length})`} action={<ButtonLink size="sm" variant="secondary" href={`/projects/new?customer=${c.id}`} icon={<Plus className="size-4" />}>New project</ButtonLink>} />
            {projects.length === 0 ? <p className="text-sm text-charcoal-500">No projects for this customer yet.</p> : (
              <ul className="divide-y divide-line">
                {projects.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                    <div className="min-w-0"><Link href={`/projects/${p.id}`} className="font-medium hover:text-bronze">{p.name}</Link><p className="text-xs text-charcoal-500">{p.location ?? "—"} · {p.floors} floor{p.floors === 1 ? "" : "s"} · updated {formatDate(p.updated_at)}</p></div>
                    <ProjectStatusBadge status={p.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <SectionTitle title="Design decisions" />
            {decisions.length === 0 ? <p className="text-sm text-charcoal-500">No approvals or rejections yet.</p> : (
              <ul className="divide-y divide-line text-sm">
                {decisions.map((d) => (
                  <li key={d.id} className="flex items-start justify-between gap-3 py-3">
                    <div><p><Badge tone={d.decision === "approved" ? "success" : "danger"}>{d.decision === "approved" ? "Approved" : "Rejected"}</Badge> <span className="ml-1">{d.elevation_name ?? "design"}</span></p>{d.note && <p className="mt-1 text-charcoal-500">“{d.note}”</p>}</div>
                    <span className="shrink-0 text-xs text-charcoal-300">{formatDate(d.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card>
          <SectionTitle title="Details" />
          <dl className="space-y-3 text-sm">
            <div><dt className="text-xs text-charcoal-500">Address</dt><dd className="whitespace-pre-line">{c.address || "—"}</dd></div>
            <div><dt className="text-xs text-charcoal-500">Notes</dt><dd className="whitespace-pre-line">{c.notes || "—"}</dd></div>
            <div><dt className="text-xs text-charcoal-500">Customer since</dt><dd>{formatDate(c.created_at)}</dd></div>
            <div><dt className="text-xs text-charcoal-500">Project statuses</dt><dd>{projects.length ? [...new Set(projects.map((p) => PROJECT_STATUS_LABEL[p.status]))].join(", ") : "—"}</dd></div>
          </dl>
        </Card>
      </div>
      <CustomerFormModal open={editing} existing={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void h.reload(); }} />
      <ConfirmDialog open={deleting} onClose={() => setDeleting(false)} danger title="Delete customer?" confirmLabel="Delete" loading={busy === "del"}
        message={projects.length ? "This customer still has projects. Reassign or delete those projects first." : `${c.full_name} will be removed. Their portal account (if any) will lose access.`}
        onConfirm={async () => {
          setBusy("del");
          try { await api.customers.remove(c.id); toast.success("Customer deleted"); router.push("/customers"); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); setDeleting(false); }
        }} />
    </div>
  );
}
