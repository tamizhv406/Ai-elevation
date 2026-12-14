"use client";

import { BUILDING_TYPE_LABEL } from "@aes/shared";
import { Download, MapPin, MoreHorizontal, Pencil, Share2, Trash2, UserPlus, UserX } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, ConfirmDialog, ErrorState, PageSkeleton, ProjectStatusBadge, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAsync } from "@/lib/hooks";
import { cn, downloadUrl, errorMessage } from "@/lib/utils";
import { ProjectProvider } from "./context";

export function ProjectLayout({ children }: { children: ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const path = usePathname();
  const router = useRouter();
  const { user } = useAuth();
  const toast = useToast();
  const { data: project, error, loading, reload } = useAsync(() => api.projects.get(id), [id]);
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => menuRef.current && !menuRef.current.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  if (loading && !project) return <PageSkeleton />;
  if (error || !project) return <ErrorState error={error} onRetry={reload} />;

  const canEdit = user?.role === "admin" || user?.role === "designer";
  const base = `/projects/${project.id}`;
  const tabs = [
    { href: base, label: "Overview" },
    ...(canEdit ? [{ href: `${base}/inputs`, label: "Building inputs" }] : []),
    { href: `${base}/structure`, label: "Structure" },
    { href: `${base}/elevations`, label: canEdit ? "Elevations" : "Design options" },
    { href: `${base}/presentation`, label: "Presentation" },
    { href: `${base}/discussion`, label: "Discussion" },
    { href: `${base}/activity`, label: "Activity" },
  ];
  const isWorkspace = /\/elevations\/[^/]+$/.test(path) || path.endsWith("/compare");

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    setMenu(false);
    try {
      const r = (await fn()) as { message?: string; dev_token?: string | null } | undefined;
      toast.success(r?.message ?? ok);
      if (r?.dev_token) toast.info("Development mode: the invitation link was written to the backend outbox (storage/outbox).");
      await reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const exportPdf = async () => {
    setBusy("pdf");
    try {
      await downloadUrl(api.projects.exportPdfUrl(project.id), `${project.name.replace(/[^\w-]+/g, "_")}_elevations.pdf`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <ProjectProvider value={{ project, reload, canEdit }}>
      <div className={cn(isWorkspace && "-mt-2")}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <Link href="/projects" className="text-[13px] text-charcoal-500 hover:text-charcoal">Projects</Link>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <h1 className="font-display text-[26px] leading-tight text-charcoal">{project.name}</h1>
              <ProjectStatusBadge status={project.status} />
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-charcoal-500">
              {project.location && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{project.location}</span>}
              <span>{BUILDING_TYPE_LABEL[project.building_type]} · {project.floors} floor{project.floors > 1 ? "s" : ""}</span>
              {canEdit ? <span>Customer: {project.customer_name ?? "not assigned"}</span> : <span>Designer: {project.designer_name}</span>}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {(canEdit || project.allow_customer_downloads) && project.elevation_count > 0 && (
              <Button variant="secondary" size="sm" icon={<Download className="size-4" />} loading={busy === "pdf"} onClick={exportPdf}>Export PDF</Button>
            )}
            {canEdit && (
              <>
                {project.shared_with_customer ? (
                  <Button variant="secondary" size="sm" icon={<UserX className="size-4" />} loading={busy === "unshare"}
                    onClick={() => run("unshare", () => api.projects.unshare(project.id), "Customer access revoked")}>Revoke access</Button>
                ) : (
                  <Button size="sm" icon={<Share2 className="size-4" />} loading={busy === "share"} disabled={!project.customer_id}
                    title={project.customer_id ? "Give the customer access to this project" : "Assign a customer first"}
                    onClick={() => run("share", () => api.projects.share(project.id), "Shared with customer")}>Share with customer</Button>
                )}
                <div ref={menuRef} className="relative">
                  <Button variant="ghost" size="sm" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal className="size-4" /></Button>
                  {menu && (
                    <div role="menu" className="absolute right-0 z-30 mt-1 w-56 rounded-xl border border-line bg-white p-1.5 shadow-[var(--shadow-pop)]">
                      <Link role="menuitem" href={`${base}/edit`} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-mist"><Pencil className="size-4" /> Edit details</Link>
                      {project.customer_id && (
                        <button role="menuitem" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-mist"
                          onClick={() => run("invite", () => api.customers.invite(project.customer_id!), "Invitation sent")}><UserPlus className="size-4" /> Invite customer to portal</button>
                      )}
                      <button role="menuitem" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-danger hover:bg-mist" onClick={() => { setMenu(false); setConfirmDelete(true); }}>
                        <Trash2 className="size-4" /> Delete project
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        <nav className="scroll-thin mt-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line" aria-label="Project sections">
          {tabs.map((t) => {
            const active = t.href === base ? path === base : path.startsWith(t.href);
            return (
              <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined}
                className={cn("whitespace-nowrap border-b-2 px-3 py-2 text-sm leading-5", active ? "border-bronze font-medium text-charcoal" : "border-transparent text-charcoal-500 hover:text-charcoal")}>
                {t.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-6">{children}</div>
      </div>
      <ConfirmDialog open={confirmDelete} onClose={() => setConfirmDelete(false)} danger title="Delete project?" confirmLabel="Delete project" loading={busy === "delete"}
        message={<>“{project.name}” and its designs will be removed from your workspace. This cannot be undone from the app.</>}
        onConfirm={async () => {
          setBusy("delete");
          try {
            await api.projects.remove(project.id);
            toast.success("Project deleted");
            router.replace("/projects");
          } catch (e) {
            toast.error(errorMessage(e));
            setBusy(null);
          }
        }} />
    </ProjectProvider>
  );
}
