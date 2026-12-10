"use client";

import { ApiError, BUILDING_TYPE_LABEL, BUILDING_TYPES, type Customer, type Project, type ProjectInput } from "@aes/shared";
import { Plus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, ButtonLink, Card, EmptyState, Field, Input, Notice, PageHeader, SectionTitle, Select, Textarea, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAsync } from "@/lib/hooks";
import { errorMessage } from "@/lib/utils";
import { useProject } from "./context";
import { CustomerFormModal } from "./customer-form";

type FormState = Record<keyof ProjectInput, string>;

const empty: FormState = {
  name: "", customer_id: "", location: "", building_type: "residential", floors: "2", plot_width: "", plot_depth: "",
  building_width: "", building_depth: "", description: "",
};

function toForm(p: Project): FormState {
  const s = (v: number | string | null) => (v === null || v === undefined ? "" : String(v));
  return {
    name: p.name, customer_id: s(p.customer_id), location: s(p.location), building_type: p.building_type, floors: String(p.floors),
    plot_width: s(p.plot_width), plot_depth: s(p.plot_depth), building_width: s(p.building_width), building_depth: s(p.building_depth),
    description: s(p.description),
  };
}

function validate(f: FormState): Record<string, string> {
  const e: Record<string, string> = {};
  if (f.name.trim().length < 2) e.name = "Enter a project name";
  const floors = Number(f.floors);
  if (!Number.isInteger(floors) || floors < 1 || floors > 60) e.floors = "1–60 floors";
  const num = (k: keyof FormState, min: number, max: number) => {
    if (!f[k]) return;
    const v = Number(f[k]);
    if (!Number.isFinite(v) || v <= min || v > max) e[k] = `Enter a value between ${min} and ${max} m`;
  };
  num("plot_width", 0, 1000);
  num("plot_depth", 0, 1000);
  num("building_width", 2, 200);
  num("building_depth", 2, 200);
  if (!e.building_width && f.plot_width && f.building_width && Number(f.building_width) > Number(f.plot_width)) e.building_width = "Cannot exceed plot width";
  if (!e.building_depth && f.plot_depth && f.building_depth && Number(f.building_depth) > Number(f.plot_depth)) e.building_depth = "Cannot exceed plot depth";
  return e;
}

function toPayload(f: FormState): ProjectInput {
  const n = (v: string) => (v === "" ? null : Number(v));
  return {
    name: f.name.trim(), customer_id: f.customer_id || null, location: f.location.trim() || null,
    building_type: f.building_type as ProjectInput["building_type"], floors: Number(f.floors),
    plot_width: n(f.plot_width), plot_depth: n(f.plot_depth), building_width: n(f.building_width), building_depth: n(f.building_depth),
    description: f.description.trim() || null,
  };
}

export function ProjectForm({ existing, onSaved }: { existing?: Project; onSaved?: () => Promise<void> | void }) {
  const router = useRouter();
  const toast = useToast();
  const presetCustomer = useSearchParams().get("customer") ?? "";
  const [form, setForm] = useState<FormState>(existing ? toForm(existing) : { ...empty, customer_id: presetCustomer });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [newCustomer, setNewCustomer] = useState(false);
  const { user } = useAuth();
  const isCustomer = user?.role === "customer";
  const customers = useAsync(() => (isCustomer ? Promise.resolve(null) : api.customers.list({ page_size: 100, sort: "full_name" })), [isCustomer]);

  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = validate(form);
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    try {
      const payload = toPayload(form);
      const p = existing ? await api.projects.update(existing.id, payload) : await api.projects.create(payload);
      await onSaved?.();
      toast.success(existing ? "Project updated" : "Project created — now add the building inputs");
      router.push(existing ? `/projects/${p.id}` : `/projects/${p.id}/inputs`);
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields);
      toast.error(errorMessage(err));
      setBusy(false);
    }
  }

  if (isCustomer) {
    return <EmptyState title="Only designers can create or edit projects" description="Your designer manages the project details. You can review designs and leave feedback."
      action={<ButtonLink href={existing ? `/projects/${existing.id}` : "/projects"} variant="secondary">{existing ? "Back to the project" : "Your projects"}</ButtonLink>} />;
  }

  const fieldProps = (k: keyof FormState) => ({ id: k, value: form[k], onChange: set(k), invalid: !!errors[k] });

  return (
    <div className="max-w-4xl">
      <PageHeader title={existing ? "Edit project" : "New project"} back={existing ? { href: `/projects/${existing.id}`, label: "Back to project" } : { href: "/projects", label: "Projects" }}
        description={existing ? undefined : "Basic information about the building. Dimensions you enter here are treated as designer-confirmed."} />
      <form onSubmit={submit} className="space-y-6" noValidate>
        <Card>
          <SectionTitle title="Project" />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Project name" htmlFor="name" error={errors.name} required><Input {...fieldProps("name")} placeholder="e.g. Kumar Residence" /></Field></div>
            <Field label="Customer" htmlFor="customer_id" hint="You can assign or change the customer later">
              <div className="flex gap-2">
                <Select id="customer_id" value={form.customer_id} onChange={set("customer_id")} disabled={customers.loading}>
                  <option value="">No customer yet</option>
                  {customers.data?.items.map((c: Customer) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
                </Select>
                <Button variant="secondary" aria-label="Add new customer" onClick={() => setNewCustomer(true)}><Plus className="size-4" /></Button>
              </div>
            </Field>
            <Field label="Project location" htmlFor="location"><Input {...fieldProps("location")} placeholder="City, area" /></Field>
            <Field label="Building type" htmlFor="building_type">
              <Select id="building_type" value={form.building_type} onChange={set("building_type")}>
                {BUILDING_TYPES.map((t) => <option key={t} value={t}>{BUILDING_TYPE_LABEL[t]}</option>)}
              </Select>
            </Field>
            <Field label="Number of floors" htmlFor="floors" error={errors.floors} required hint="Including the ground floor">
              <Input {...fieldProps("floors")} type="number" min={1} max={60} />
            </Field>
            <div className="sm:col-span-2"><Field label="Project description" htmlFor="description"><Textarea {...fieldProps("description")} placeholder="Customer requirements, references, constraints…" /></Field></div>
          </div>
        </Card>
        <Card>
          <SectionTitle title="Dimensions" description="In metres. Leave blank if unknown — you can extract them from plans or a 3D model in the next step." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Plot width" htmlFor="plot_width" error={errors.plot_width}><Input {...fieldProps("plot_width")} type="number" step="0.01" min={0} /></Field>
            <Field label="Plot depth" htmlFor="plot_depth" error={errors.plot_depth}><Input {...fieldProps("plot_depth")} type="number" step="0.01" min={0} /></Field>
            <Field label="Building front width" htmlFor="building_width" error={errors.building_width}><Input {...fieldProps("building_width")} type="number" step="0.01" min={0} /></Field>
            <Field label="Building depth" htmlFor="building_depth" error={errors.building_depth}><Input {...fieldProps("building_depth")} type="number" step="0.01" min={0} /></Field>
          </div>
          <div className="mt-4">
            <Notice>The front width is especially useful: it lets the floor-plan and photo analysis convert proportions into metres.</Notice>
          </div>
        </Card>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => router.back()}>Cancel</Button>
          <Button type="submit" loading={busy}>{existing ? "Save changes" : "Create project"}</Button>
        </div>
      </form>
      <CustomerFormModal open={newCustomer} onClose={() => setNewCustomer(false)} onSaved={async (c) => {
        await customers.reload();
        setForm((f) => ({ ...f, customer_id: c.id }));
      }} />
    </div>
  );
}

/** Edit page inside the project layout: uses the layout's project and refreshes it after saving so the header updates. */
export function EditProject() {
  const { project, reload } = useProject();
  return <ProjectForm key={project.updated_at} existing={project} onSaved={reload} />;
}
