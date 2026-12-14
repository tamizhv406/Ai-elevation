"use client";

import {
  ELEVATION_STATUS_LABEL, PROJECT_STATUS_LABEL, PROVENANCE_HELP, PROVENANCE_LABEL,
  type ElevationStatus, type ProjectStatus, type Provenance,
} from "@aes/shared";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, Loader2, UploadCloud, X, XCircle } from "lucide-react";
import Link from "next/link";
import {
  createContext, forwardRef, useCallback, useContext, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from "react";
import { useLatest } from "@/lib/hooks";
import { cn } from "@/lib/utils";

// ------------------------------------------------------------------ Button
type Variant = "primary" | "secondary" | "ghost" | "danger" | "accent";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-charcoal text-white hover:bg-charcoal-700 disabled:bg-charcoal-300",
  accent: "bg-bronze text-white hover:bg-bronze-600 disabled:opacity-60",
  secondary: "bg-white text-charcoal border border-line hover:bg-mist disabled:opacity-60",
  ghost: "text-charcoal-500 hover:bg-mist hover:text-charcoal disabled:opacity-50",
  danger: "bg-danger text-white hover:brightness-95 disabled:opacity-60",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, icon, className, children, disabled, type = "button", ...rest }, ref,
) {
  const sizes = { sm: "h-8 px-3 text-[13px] gap-1.5", md: "h-10 px-4 text-sm gap-2", lg: "h-11 px-5 text-[15px] gap-2" };
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn("inline-flex items-center justify-center rounded-lg font-medium transition-colors disabled:cursor-not-allowed whitespace-nowrap", VARIANTS[variant], sizes[size], className)}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function ButtonLink({ href, variant = "primary", size = "md", icon, children, className }: { href: string; variant?: Variant; size?: "sm" | "md"; icon?: ReactNode; children: ReactNode; className?: string }) {
  const sizes = { sm: "h-8 px-3 text-[13px] gap-1.5", md: "h-10 px-4 text-sm gap-2" };
  return (
    <Link href={href} className={cn("inline-flex items-center justify-center rounded-lg font-medium transition-colors", VARIANTS[variant], sizes[size], className)}>
      {icon}
      {children}
    </Link>
  );
}

export function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} className={cn("inline-flex size-9 items-center justify-center rounded-lg text-charcoal-500 hover:bg-mist hover:text-charcoal disabled:opacity-40", className)} {...rest}>
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ Form fields
export function Field({ label, error, hint, children, htmlFor, required }: { label: string; error?: string; hint?: string; children: ReactNode; htmlFor?: string; required?: boolean }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-charcoal">
        {label}
        {required && <span className="text-bronze"> *</span>}
      </label>
      {children}
      {error ? <p className="text-xs text-danger" role="alert">{error}</p> : hint ? <p className="text-xs text-charcoal-500">{hint}</p> : null}
    </div>
  );
}

const inputCls = "w-full rounded-lg border border-line bg-white px-3 text-sm text-charcoal placeholder:text-charcoal-500 focus:border-bronze focus:outline-none focus:ring-2 focus:ring-bronze/20 disabled:bg-mist";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input({ className, invalid, ...rest }, ref) {
  return <input ref={ref} aria-invalid={invalid || undefined} className={cn(inputCls, "h-10", invalid && "border-danger", className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea({ className, invalid, ...rest }, ref) {
  return <textarea ref={ref} aria-invalid={invalid || undefined} className={cn(inputCls, "py-2 min-h-[88px]", invalid && "border-danger", className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={cn(inputCls, "h-10 pr-8", className)} {...rest}>
      {children}
    </select>
  );
});

export function Checkbox({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-charcoal select-none">
      <input type="checkbox" className="size-4 rounded border-line accent-bronze" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

// ------------------------------------------------------------------ Containers
export function Card({ children, className, padded = true }: { children: ReactNode; className?: string; padded?: boolean }) {
  return <div className={cn("rounded-[var(--radius-card)] border border-line bg-white shadow-[var(--shadow-card)]", padded && "p-5", className)}>{children}</div>;
}

export function SectionTitle({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <div>
        <h2 className="text-[15px] font-semibold text-charcoal">{title}</h2>
        {description && <p className="mt-0.5 text-[13px] text-charcoal-500">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function PageHeader({ title, description, actions, back }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-6">
      {back && (
        <Link href={back.href} className="mb-2 inline-flex items-center gap-1 text-[13px] text-charcoal-500 hover:text-charcoal">
          <ChevronLeft className="size-4" /> {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-[28px] leading-tight text-charcoal">{title}</h1>
          {description && <div className="mt-1 text-sm text-charcoal-500">{description}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Badges
const TONES = {
  neutral: "bg-mist text-charcoal-500",
  success: "bg-success/10 text-success",
  warning: "bg-warning/10 text-warning",
  danger: "bg-danger/10 text-danger",
  info: "bg-info/10 text-info",
  bronze: "bg-beige-100 text-bronze-600",
};
export type Tone = keyof typeof TONES;

export function Badge({ children, tone = "neutral", title, className, "data-testid": testId }: { children: ReactNode; tone?: Tone; title?: string; className?: string; "data-testid"?: string }) {
  return <span data-testid={testId} title={title} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap", TONES[tone], className)}>{children}</span>;
}

const PROV_TONE: Record<Provenance, Tone> = { user_confirmed: "success", measured: "info", model_import: "info", inferred: "warning" };
export function ProvenanceBadge({ value }: { value: Provenance | null | undefined }) {
  if (!value) return <Badge tone="danger">Missing</Badge>;
  return <Badge tone={PROV_TONE[value]} title={PROVENANCE_HELP[value]}>{PROVENANCE_LABEL[value]}</Badge>;
}

const PROJECT_TONE: Record<ProjectStatus, Tone> = { draft: "neutral", structure_review: "warning", designing: "info", shared: "bronze", approved: "success", completed: "success", archived: "neutral" };
export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return <Badge tone={PROJECT_TONE[status]}>{PROJECT_STATUS_LABEL[status]}</Badge>;
}

const ELEV_TONE: Record<ElevationStatus, Tone> = { draft: "neutral", shared: "bronze", changes_requested: "warning", approved: "success", rejected: "danger" };
export function ElevationStatusBadge({ status }: { status: ElevationStatus }) {
  return <Badge tone={ELEV_TONE[status]}>{ELEVATION_STATUS_LABEL[status]}</Badge>;
}

// ------------------------------------------------------------------ Feedback states
export function Spinner({ className, label = "Loading" }: { className?: string; label?: string }) {
  return <Loader2 className={cn("size-5 animate-spin text-charcoal-500", className)} aria-label={label} role="status" />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton rounded-lg", className)} aria-hidden />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-4 w-96" />
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-dashed border-line bg-white/60 px-6 py-12 text-center">
      {icon && <div className="mb-3 text-charcoal-500">{icon}</div>}
      <p className="font-medium text-charcoal">{title}</p>
      {description && <p className="mt-1 max-w-md text-sm text-charcoal-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof Error ? error.message : "Something went wrong";
  return (
    <div role="alert" className="flex flex-col items-center rounded-[var(--radius-card)] border border-danger/20 bg-danger/5 px-6 py-10 text-center">
      <XCircle className="mb-2 size-6 text-danger" />
      <p className="font-medium text-charcoal">Could not load this content</p>
      <p className="mt-1 text-sm text-charcoal-500">{msg}</p>
      {onRetry && <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warning" | "success" | "danger"; title?: string; children: ReactNode }) {
  const Icon = tone === "warning" || tone === "danger" ? AlertTriangle : tone === "success" ? CheckCircle2 : Info;
  const cls = { info: "border-info/20 bg-info/5", warning: "border-warning/25 bg-warning/5", success: "border-success/20 bg-success/5", danger: "border-danger/20 bg-danger/5" }[tone];
  const icls = { info: "text-info", warning: "text-warning", success: "text-success", danger: "text-danger" }[tone];
  return (
    <div className={cn("flex gap-3 rounded-xl border px-4 py-3 text-sm", cls)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", icls)} />
      <div className="min-w-0 text-charcoal-700">
        {title && <p className="font-medium text-charcoal">{title}</p>}
        <div className={cn(title && "mt-0.5")}>{children}</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Modal
export function Modal({ open, onClose, title, description, children, footer, size = "md" }: { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; size?: "sm" | "md" | "lg" | "xl" }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  // Parents usually pass an inline onClose; keep the latest one without re-running the open/focus effect on every render.
  const closeRef = useLatest(onClose);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    setTimeout(() => ref.current?.querySelector<HTMLElement>("input,select,textarea,button:not([aria-label='Close'])")?.focus(), 30);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
  }, [open, closeRef]);
  if (!open) return null;
  const w = { sm: "max-w-md", md: "max-w-lg", lg: "max-w-2xl", xl: "max-w-4xl" }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-charcoal/40 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} className={cn("flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-[var(--shadow-pop)] sm:rounded-2xl", w)}>
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div>
            <h2 id={id} className="text-base font-semibold text-charcoal">{title}</h2>
            {description && <p className="mt-0.5 text-[13px] text-charcoal-500">{description}</p>}
          </div>
          <IconButton label="Close" onClick={onClose}><X className="size-4" /></IconButton>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex shrink-0 justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, onClose, onConfirm, title, message, confirmLabel = "Confirm", danger, loading }: { open: boolean; onClose: () => void; onConfirm: () => void; title: string; message: ReactNode; confirmLabel?: string; danger?: boolean; loading?: boolean }) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm" footer={
      <>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
      </>
    }>
      <div className="text-sm text-charcoal-700">{message}</div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Tabs & pagination
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="tablist" className="scroll-thin flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line">
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={cn("relative whitespace-nowrap border-b-2 px-3 py-2 text-sm leading-5 transition-colors", value === t.value ? "border-bronze font-medium text-charcoal" : "border-transparent text-charcoal-500 hover:text-charcoal")}>
          {t.label}
          {t.count !== undefined && <span className="ml-1.5 rounded-full bg-mist px-1.5 text-[11px] text-charcoal-500">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="mt-4 flex items-center justify-between text-sm text-charcoal-500" aria-label="Pagination">
      <span>{(page - 1) * pageSize + 1}–{Math.min(total, page * pageSize)} of {total}</span>
      <div className="flex items-center gap-1">
        <IconButton label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft className="size-4" /></IconButton>
        <span className="px-2">Page {page} of {pages}</span>
        <IconButton label="Next page" disabled={page >= pages} onClick={() => onChange(page + 1)}><ChevronRight className="size-4" /></IconButton>
      </div>
    </nav>
  );
}

export function StatCard({ label, value, hint, icon }: { label: string; value: ReactNode; hint?: string; icon?: ReactNode }) {
  return (
    <Card className="flex items-start justify-between">
      <div>
        <p className="text-[13px] text-charcoal-500">{label}</p>
        <p className="mt-1.5 font-display text-3xl text-charcoal">{value}</p>
        {hint && <p className="mt-1 text-xs text-charcoal-500">{hint}</p>}
      </div>
      {icon && <div className="rounded-lg bg-beige-100 p-2 text-bronze">{icon}</div>}
    </Card>
  );
}

// ------------------------------------------------------------------ Toasts
type ToastKind = "success" | "error" | "info";
export interface ToastAction {
  label: string;
  onClick: () => void;
}
export interface ToastOptions {
  action?: ToastAction;
  durationMs?: number;
}
interface ToastItem { id: number; kind: ToastKind; message: string; action?: ToastAction }
const ToastCtx = createContext<{ push: (kind: ToastKind, message: string, opts?: ToastOptions) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  const push = useCallback((kind: ToastKind, message: string, opts?: ToastOptions) => {
    const duration = opts?.durationMs ?? (kind === "error" ? 7000 : opts?.action ? 6000 : 4000);
    setItems((x) => {
      const existing = x.find((t) => t.kind === kind && t.message === message);
      if (existing) {
        if (!opts?.action) return x;
        const oldTimer = timers.current.get(existing.id);
        if (oldTimer) clearTimeout(oldTimer);
        timers.current.set(
          existing.id,
          setTimeout(() => {
            timers.current.delete(existing.id);
            setItems((cur) => cur.filter((t) => t.id !== existing.id));
          }, duration),
        );
        return x.map((t) => (t.id === existing.id ? { ...t, action: opts.action } : t));
      }
      const id = ++counter.current;
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id);
          setItems((cur) => cur.filter((t) => t.id !== id));
        }, duration),
      );
      return [...x.slice(-3), { id, kind, message, action: opts?.action }];
    });
  }, []);
  return (
    <ToastCtx.Provider value={{ push }}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(92vw,400px)] flex-col gap-2" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} role={t.kind === "error" ? "alert" : "status"} className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-line bg-white px-4 py-3 text-sm shadow-[var(--shadow-pop)]">
            {t.kind === "success" ? <CheckCircle2 className="size-4 shrink-0 text-success" /> : t.kind === "error" ? <XCircle className="size-4 shrink-0 text-danger" /> : <Info className="size-4 shrink-0 text-info" />}
            <p className="flex-1 text-charcoal-700">{t.message}</p>
            {t.action && (
              <>
                <span aria-hidden className="text-charcoal-500">·</span>
                <button
                  type="button"
                  onClick={() => {
                    const tm = timers.current.get(t.id);
                    if (tm) {
                      clearTimeout(tm);
                      timers.current.delete(t.id);
                    }
                    t.action?.onClick();
                    setItems((x) => x.filter((i) => i.id !== t.id));
                  }}
                  className="shrink-0 rounded-md border border-bronze/35 bg-beige-100/70 px-2 py-0.5 text-xs font-semibold text-bronze transition-colors hover:bg-beige-100 hover:text-charcoal"
                >
                  {t.action.label}
                </button>
              </>
            )}
            <button aria-label="Dismiss" className="text-charcoal-500 hover:text-charcoal" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))}><X className="size-4" /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastCtx);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return {
    success: (m: string, opts?: ToastOptions) => ctx.push("success", m, opts),
    error: (m: string, opts?: ToastOptions) => ctx.push("error", m, opts),
    info: (m: string, opts?: ToastOptions) => ctx.push("info", m, opts),
  };
}

// ------------------------------------------------------------------ Dropzone
export function Dropzone({ accept, onFiles, disabled, hint, multiple = true }: { accept: string; onFiles: (files: File[]) => void; disabled?: boolean; hint?: string; multiple?: boolean }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-disabled={disabled}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !disabled && input.current?.click()}
      onClick={() => !disabled && input.current?.click()}
      onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!disabled) onFiles(Array.from(e.dataTransfer.files));
      }}
      className={cn("flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors",
        over ? "border-bronze bg-beige-100/60" : "border-line bg-warm hover:border-charcoal-300", disabled && "cursor-not-allowed opacity-60")}
    >
      <UploadCloud className="mb-2 size-7 text-charcoal-500" />
      <p className="text-sm font-medium text-charcoal">Drag files here or <span className="text-bronze underline-offset-2 hover:underline">browse</span></p>
      {hint && <p className="mt-1 text-xs text-charcoal-500">{hint}</p>}
      <input ref={input} type="file" accept={accept} multiple={multiple} className="hidden" onChange={(e) => { onFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
    </div>
  );
}

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-mist", className)} role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-bronze transition-[width]" style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
    </div>
  );
}
