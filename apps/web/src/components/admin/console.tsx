"use client";

import { describeAction, formatDate, formatDateTime, timeAgo, type Issue, type Plan, type User } from "@aes/shared";
import { Activity, AlertTriangle, Briefcase, Cpu, FolderKanban, LifeBuoy, Pencil, Plus, RotateCw, Search, Users, XCircle } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  Badge, Button, Card, Checkbox, EmptyState, ErrorState, Field, IconButton, Input, Modal, PageHeader, Pagination, Select, Skeleton, StatCard, Tabs, Textarea, useToast,
} from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAsync, useDebounced } from "@/lib/hooks";
import { errorMessage } from "@/lib/utils";

type Section = "overview" | "users" | "projects" | "jobs" | "plans" | "issues" | "activity";
const JOB_TONE = { queued: "neutral", running: "info", succeeded: "success", failed: "danger", cancelled: "neutral" } as const;

export function AdminConsole() {
  const { user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const section = (params.get("tab") as Section) || "overview";
  if (user?.role !== "admin") return <EmptyState title="Administrators only" description="You do not have access to this page." />;
  const go = (t: Section) => router.replace(t === "overview" ? "/admin" : `/admin?tab=${t}`, { scroll: false });
  return (
    <div>
      <PageHeader title="Administration" description="Accounts, plans, background jobs, reports and the audit log." />
      <div className="mb-5">
        <Tabs value={section} onChange={go} tabs={[
          { value: "overview", label: "Overview" }, { value: "users", label: "Users" }, { value: "projects", label: "Projects" }, { value: "jobs", label: "Jobs" },
          { value: "plans", label: "Plans" }, { value: "issues", label: "Reports" }, { value: "activity", label: "Audit log" },
        ]} />
      </div>
      {section === "overview" && <Overview go={go} />}
      {section === "users" && <UsersAdmin />}
      {section === "projects" && <ProjectsAdmin />}
      {section === "jobs" && <JobsAdmin />}
      {section === "plans" && <PlansAdmin />}
      {section === "issues" && <IssuesAdmin />}
      {section === "activity" && <ActivityAdmin />}
    </div>
  );
}

function Overview({ go }: { go: (s: Section) => void }) {
  const { data, error, loading, reload } = useAsync(() => api.admin.stats(), []);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-40" />;
  const totalUsers = Object.values(data.users).reduce((a, b) => a + b, 0);
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button className="text-left" onClick={() => go("users")}><StatCard label="Users" value={totalUsers} hint={Object.entries(data.users).map(([r, n]) => `${n} ${r}${n === 1 ? "" : "s"}`).join(" · ")} icon={<Users className="size-5" />} /></button>
        <button className="text-left" onClick={() => go("projects")}><StatCard label="Projects" value={data.projects} hint={`${data.elevations} elevation designs`} icon={<FolderKanban className="size-5" />} /></button>
        <button className="text-left" onClick={() => go("jobs")}><StatCard label="Jobs (last 7 days)" value={data.jobs_last_7_days} hint={Object.entries(data.jobs).map(([s, n]) => `${n} ${s}`).join(" · ") || "none"} icon={<Cpu className="size-5" />} /></button>
        <button className="text-left" onClick={() => go("issues")}><StatCard label="Open reports" value={data.open_issues} icon={<LifeBuoy className="size-5" />} /></button>
      </div>
      {(data.jobs.failed ?? 0) > 0 && (
        <Card><p className="flex items-center gap-2 text-sm"><AlertTriangle className="size-4 text-danger" />{data.jobs.failed} job(s) failed. <button className="font-medium text-bronze underline" onClick={() => go("jobs")}>Review jobs</button></p></Card>
      )}
    </div>
  );
}

function UsersAdmin() {
  const toast = useToast();
  const { user: me } = useAuth();
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [page, setPage] = useState(1);
  const dq = useDebounced(q, 300);
  const list = useAsync(() => api.admin.users({ q: dq || undefined, role: role || undefined, page, page_size: 25 }), [dq, role, page]);
  const plans = useAsync(() => api.admin.plans(), []);
  const [editing, setEditing] = useState<User | null>(null);

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative w-full max-w-xs"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-charcoal-300" /><Input aria-label="Search users" placeholder="Name or email" className="pl-9" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        <Select aria-label="Role filter" className="w-40" value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}><option value="">All roles</option><option value="designer">Designers</option><option value="customer">Customers</option><option value="admin">Admins</option></Select>
      </div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data ? <Skeleton className="h-64" /> : list.data.items.length === 0 ? <EmptyState title="No users found" /> : (
        <Card padded={false}>
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="border-b border-line text-left text-xs text-charcoal-500"><th className="px-5 py-3 font-medium">User</th><th className="font-medium">Role</th><th className="font-medium">Plan / usage</th><th className="font-medium">Status</th><th className="font-medium">Last sign-in</th><th /></tr></thead>
              <tbody>
                {list.data.items.map((u) => (
                  <tr key={u.id} className="border-b border-line last:border-0">
                    <td className="px-5 py-3"><p className="font-medium">{u.full_name}</p><p className="text-xs text-charcoal-500">{u.email}</p></td>
                    <td className="capitalize">{u.role}</td>
                    <td className="text-[13px]">{u.usage ? <>{u.usage.plan_name} <span className="text-charcoal-500">· {u.usage.generations_used}/{u.usage.generation_limit} gen.</span></> : "—"}</td>
                    <td><div className="flex flex-wrap gap-1">{u.is_active ? <Badge tone="success">Active</Badge> : <Badge tone="danger">Disabled</Badge>}{!u.email_verified && <Badge tone="warning">Unverified</Badge>}{u.usage && u.usage.status !== "active" && <Badge tone="warning">{u.usage.status}</Badge>}</div></td>
                    <td className="text-[13px] text-charcoal-500">{u.last_login_at ? timeAgo(u.last_login_at) : "Never"}</td>
                    <td className="pr-3 text-right">{u.id !== me?.id && <IconButton label={`Edit ${u.full_name}`} onClick={() => setEditing(u)}><Pencil className="size-4" /></IconButton>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-line px-5 py-3"><Pagination page={page} pageSize={list.data.page_size} total={list.data.total} onChange={setPage} /></div>
        </Card>
      )}
      {editing && <UserEditModal u={editing} plans={plans.data ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast.success("User updated"); void list.reload(); }} />}
    </div>
  );
}

function UserEditModal({ u, plans, onClose, onSaved }: { u: User; plans: Plan[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [role, setRole] = useState<string>(u.role);
  const [active, setActive] = useState(u.is_active);
  const [plan, setPlan] = useState(u.usage?.plan ?? "");
  const [status, setStatus] = useState(u.usage?.status ?? "active");
  const [override, setOverride] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await api.admin.updateUser(u.id, {
        role: role !== u.role ? role : undefined, is_active: active !== u.is_active ? active : undefined,
        plan_code: u.usage && plan && plan !== u.usage.plan ? plan : undefined,
        subscription_status: u.usage && status !== u.usage.status ? status : undefined,
        generation_limit_override: override === "" ? undefined : Number(override),
      });
      onSaved();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={`Edit ${u.full_name}`} description={u.email}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save changes</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Role" htmlFor="au_role" hint="Changing the role signs the user out"><Select id="au_role" value={role} onChange={(e) => setRole(e.target.value)}><option value="designer">Designer</option><option value="customer">Customer</option><option value="admin">Admin</option></Select></Field>
        <div className="flex items-end pb-2"><Checkbox label="Account active" checked={active} onChange={setActive} /></div>
        {u.usage && (
          <>
            <Field label="Plan" htmlFor="au_plan"><Select id="au_plan" value={plan} onChange={(e) => setPlan(e.target.value)}>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</Select></Field>
            <Field label="Subscription status" htmlFor="au_status"><Select id="au_status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="active">Active</option><option value="suspended">Suspended</option><option value="cancelled">Cancelled</option></Select></Field>
            <Field label="Monthly generation limit override" htmlFor="au_ovr" hint={`Current limit: ${u.usage.generation_limit}. Enter 0 to remove the override.`}><Input id="au_ovr" type="number" min={0} value={override} onChange={(e) => setOverride(e.target.value)} placeholder="Unchanged" /></Field>
          </>
        )}
      </div>
    </Modal>
  );
}

function ProjectsAdmin() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const dq = useDebounced(q, 300);
  const list = useAsync(() => api.admin.projects({ q: dq || undefined, page, page_size: 25 }), [dq, page]);
  return (
    <div>
      <div className="relative mb-4 max-w-xs"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-charcoal-300" /><Input aria-label="Search projects" placeholder="Project name" className="pl-9" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data ? <Skeleton className="h-64" /> : list.data.items.length === 0 ? <EmptyState icon={<Briefcase className="size-7" />} title="No projects" /> : (
        <Card padded={false}>
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line text-left text-xs text-charcoal-500"><th className="px-5 py-3 font-medium">Project</th><th className="font-medium">Designer</th><th className="font-medium">Customer</th><th className="font-medium">Status</th><th className="pr-5 font-medium">Updated</th></tr></thead>
            <tbody>{list.data.items.map((p) => (
              <tr key={p.id} className="border-b border-line last:border-0"><td className="px-5 py-3 font-medium">{p.name} <span className="font-normal text-charcoal-300">· {p.floors} fl.</span></td><td>{p.designer}</td><td>{p.customer ?? "—"}</td><td className="capitalize">{p.status.replace("_", " ")}</td><td className="pr-5 text-charcoal-500">{formatDate(p.updated_at)}</td></tr>
            ))}</tbody>
          </table>
          <div className="border-t border-line px-5 py-3"><Pagination page={page} pageSize={list.data.page_size} total={list.data.total} onChange={setPage} /></div>
        </Card>
      )}
      <p className="mt-3 text-xs text-charcoal-300">Project contents and customer files stay private to their designer; administrators see metadata only.</p>
    </div>
  );
}

function JobsAdmin() {
  const toast = useToast();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const list = useAsync(() => api.admin.jobs({ status: status || undefined, page, page_size: 25 }), [status, page]);
  const [open, setOpen] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast.success(ok); await list.reload(); } catch (e) { toast.error(errorMessage(e)); } };
  return (
    <div>
      <div className="mb-4 flex gap-3">
        <Select aria-label="Status filter" className="w-44" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{Object.keys(JOB_TONE).map((s) => <option key={s} value={s}>{s}</option>)}</Select>
        <Button variant="secondary" icon={<RotateCw className="size-4" />} onClick={list.reload}>Refresh</Button>
      </div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data ? <Skeleton className="h-64" /> : list.data.items.length === 0 ? <EmptyState icon={<Cpu className="size-7" />} title="No jobs" /> : (
        <Card padded={false}>
          <ul className="divide-y divide-line">
            {list.data.items.map((j) => (
              <li key={j.id} className="px-5 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button className="flex min-w-0 items-center gap-2 text-left" onClick={() => setOpen(open === j.id ? null : j.id)}>
                    <Badge tone={JOB_TONE[j.status]}>{j.status}</Badge><span className="font-medium">{j.kind.replace(/_/g, " ")}</span>
                    <span className="text-xs text-charcoal-300">{formatDateTime(j.created_at)} · attempt {j.attempts}{j.status === "running" ? ` · ${Math.round(j.progress * 100)}%` : ""}</span>
                  </button>
                  <div className="flex gap-1">
                    {(j.status === "failed" || j.status === "cancelled") && <Button size="sm" variant="secondary" icon={<RotateCw className="size-3.5" />} onClick={() => act(() => api.jobs.retry(j.id), "Job requeued")}>Retry</Button>}
                    {(j.status === "queued" || j.status === "running") && <Button size="sm" variant="ghost" icon={<XCircle className="size-3.5" />} onClick={() => act(() => api.jobs.cancel(j.id), "Job cancelled")}>Cancel</Button>}
                  </div>
                </div>
                {j.error && <p className="mt-1.5 text-[13px] text-danger">{j.error}</p>}
                {open === j.id && <pre className="scroll-thin mt-2 max-h-60 overflow-auto rounded-lg bg-mist p-3 text-xs">{JSON.stringify({ params: j.params, result: j.result, project_id: j.project_id }, null, 2)}</pre>}
              </li>
            ))}
          </ul>
          <div className="border-t border-line px-5 py-3"><Pagination page={page} pageSize={list.data.page_size} total={list.data.total} onChange={setPage} /></div>
        </Card>
      )}
    </div>
  );
}

function PlansAdmin() {
  const toast = useToast();
  const list = useAsync(() => api.admin.plans(), []);
  const [editing, setEditing] = useState<Plan | "new" | null>(null);

  return (
    <div>
      <div className="mb-4 flex justify-end"><Button icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>New plan</Button></div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data ? <Skeleton className="h-40" /> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.data.map((p) => (
            <Card key={p.id}>
              <div className="flex items-start justify-between"><div><p className="font-semibold">{p.name}</p><p className="text-xs text-charcoal-500">{p.code}</p></div><div className="flex items-center gap-1">{!p.is_active && <Badge tone="warning">Inactive</Badge>}<IconButton label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil className="size-4" /></IconButton></div></div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-[13px]"><div><dt className="text-xs text-charcoal-500">Price / mo</dt><dd className="font-medium">{(p.price_cents / 100).toFixed(2)}</dd></div><div><dt className="text-xs text-charcoal-500">Generations</dt><dd className="font-medium">{p.monthly_generation_limit}</dd></div><div><dt className="text-xs text-charcoal-500">Projects</dt><dd className="font-medium">{p.max_projects}</dd></div></dl>
            </Card>
          ))}
        </div>
      )}
      {editing && <PlanModal key={editing === "new" ? "new" : editing.id} plan={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { toast.success("Plan saved"); setEditing(null); void list.reload(); }} />}
    </div>
  );
}

function PlanModal({ plan, onClose, onSaved }: { plan?: Plan; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Omit<Plan, "id">>(() => plan ? { ...plan } : { code: "", name: "", monthly_generation_limit: 10, max_projects: 3, price_cents: 0, is_active: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (plan) await api.admin.updatePlan(plan.id, f); else await api.admin.createPlan(f);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      toast.error(errorMessage(err));
    } finally { setBusy(false); }
  }
  return (
      <Modal open onClose={onClose} title={plan ? "Edit plan" : "New plan"} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="plan-form" loading={busy}>Save</Button></>}>
        <form id="plan-form" onSubmit={save} className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="pl_name" error={errors.name}><Input id="pl_name" value={f.name} onChange={(e) => setF((p) => ({ ...p, name: e.target.value }))} /></Field>
          <Field label="Code" htmlFor="pl_code" error={errors.code}><Input id="pl_code" disabled={!!plan} value={f.code} onChange={(e) => setF((p) => ({ ...p, code: e.target.value }))} /></Field>
          <Field label="Monthly generations" htmlFor="pl_gen" error={errors.monthly_generation_limit}><Input id="pl_gen" type="number" min={0} value={f.monthly_generation_limit} onChange={(e) => setF((p) => ({ ...p, monthly_generation_limit: Number(e.target.value) }))} /></Field>
          <Field label="Max active projects" htmlFor="pl_proj" error={errors.max_projects}><Input id="pl_proj" type="number" min={0} value={f.max_projects} onChange={(e) => setF((p) => ({ ...p, max_projects: Number(e.target.value) }))} /></Field>
          <Field label="Price per month (in cents)" htmlFor="pl_price" hint="Display only; payments are not integrated"><Input id="pl_price" type="number" min={0} value={f.price_cents} onChange={(e) => setF((p) => ({ ...p, price_cents: Number(e.target.value) }))} /></Field>
          <div className="flex items-end pb-2"><Checkbox label="Active" checked={f.is_active} onChange={(v) => setF((p) => ({ ...p, is_active: v }))} /></div>
        </form>
      </Modal>
  );
}

function IssuesAdmin() {
  const toast = useToast();
  const [status, setStatus] = useState("open");
  const list = useAsync(() => api.admin.issues({ status: status || undefined }), [status]);
  const [editing, setEditing] = useState<Issue | null>(null);
  const [note, setNote] = useState("");
  const [newStatus, setNewStatus] = useState<Issue["status"]>("in_progress");
  return (
    <div>
      <div className="mb-4"><Tabs value={status} onChange={setStatus} tabs={[{ value: "open", label: "Open" }, { value: "in_progress", label: "In progress" }, { value: "resolved", label: "Resolved" }, { value: "", label: "All" }]} /></div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data ? <Skeleton className="h-40" /> : list.data.length === 0 ? <EmptyState icon={<LifeBuoy className="size-7" />} title="No reports" /> : (
        <div className="space-y-3">
          {list.data.map((i) => (
            <Card key={i.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><p className="font-medium">{i.subject}</p><p className="text-xs text-charcoal-500">{i.reporter} · {i.reporter_email} · {formatDateTime(i.created_at)}</p></div>
                <div className="flex items-center gap-2"><Badge tone={i.status === "resolved" ? "success" : i.status === "open" ? "warning" : "info"}>{i.status.replace("_", " ")}</Badge><Button size="sm" variant="secondary" onClick={() => { setEditing(i); setNote(i.admin_note ?? ""); setNewStatus(i.status === "open" ? "in_progress" : i.status); }}>Respond</Button></div>
              </div>
              <p className="mt-2 whitespace-pre-line text-[13px] text-charcoal-700">{i.body}</p>
              {i.admin_note && <p className="mt-2 rounded-lg bg-mist p-2 text-[13px]"><b className="font-medium">Reply:</b> {i.admin_note}</p>}
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!editing} onClose={() => setEditing(null)} title="Respond to report" description={editing?.subject}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={async () => {
          try { await api.admin.updateIssue(editing!.id, { status: newStatus, admin_note: note.trim() || undefined }); toast.success("Report updated — the reporter was notified"); setEditing(null); await list.reload(); } catch (e) { toast.error(errorMessage(e)); }
        }}>Save</Button></>}>
        <div className="space-y-4">
          <Field label="Status" htmlFor="is_st"><Select id="is_st" value={newStatus} onChange={(e) => setNewStatus(e.target.value as Issue["status"])}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></Select></Field>
          <Field label="Reply to the reporter" htmlFor="is_note"><Textarea id="is_note" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      </Modal>
    </div>
  );
}

function ActivityAdmin() {
  const [action, setAction] = useState("");
  const da = useDebounced(action, 300);
  const list = useAsync(() => api.admin.activity({ limit: 200, action: da || undefined }), [da]);
  return (
    <div>
      <div className="relative mb-4 max-w-xs"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-charcoal-300" /><Input aria-label="Filter by action" placeholder="Action, e.g. auth.login" className="pl-9" value={action} onChange={(e) => setAction(e.target.value)} /></div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data ? <Skeleton className="h-64" /> : list.data.length === 0 ? <EmptyState icon={<Activity className="size-7" />} title="No matching events" /> : (
        <Card padded={false}>
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-line text-left text-xs text-charcoal-500"><th className="px-5 py-2.5 font-medium">When</th><th className="font-medium">Who</th><th className="font-medium">Action</th><th className="font-medium">Entity</th><th className="pr-5 font-medium">IP</th></tr></thead>
            <tbody>{list.data.map((a) => (
              <tr key={a.id} className="border-b border-line last:border-0"><td className="whitespace-nowrap px-5 py-2 text-charcoal-500">{formatDateTime(a.created_at)}</td><td>{a.actor_name}</td><td title={a.action}>{describeAction(a.action)}</td><td className="text-charcoal-500">{a.entity_type}</td><td className="pr-5 text-charcoal-300">{a.ip_address ?? "—"}</td></tr>
            ))}</tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
