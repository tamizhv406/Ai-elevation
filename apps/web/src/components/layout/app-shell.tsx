"use client";

import type { Role } from "@aes/shared";
import {
  Bell, Building2, ChevronDown, FolderKanban, LayoutDashboard, LifeBuoy, LogOut, Menu, Palette, Settings, Shield, Users, X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Notice, Spinner, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useInterval } from "@/lib/hooks";
import { cn, errorMessage } from "@/lib/utils";
import { Logo } from "./logo";

interface NavItem { href: string; label: string; icon: typeof LayoutDashboard; roles: Role[] }

const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["designer", "customer", "admin"] },
  { href: "/exterior", label: "Exterior Studio", icon: Building2, roles: ["designer", "admin"] },
  { href: "/projects", label: "Projects", icon: FolderKanban, roles: ["designer", "customer", "admin"] },
  { href: "/customers", label: "Customers", icon: Users, roles: ["designer", "admin"] },
  { href: "/materials", label: "Material Studio", icon: Palette, roles: ["designer", "admin"] },
  { href: "/admin", label: "Administration", icon: Shield, roles: ["admin"] },
  { href: "/notifications", label: "Notifications", icon: Bell, roles: ["designer", "customer", "admin"] },
  { href: "/settings", label: "Settings", icon: Settings, roles: ["designer", "customer", "admin"] },
  { href: "/support", label: "Support", icon: LifeBuoy, roles: ["designer", "customer", "admin"] },
];

function NavLinks({ role, onNavigate, unread }: { role: Role; onNavigate?: () => void; unread: number }) {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {NAV.filter((n) => n.roles.includes(role)).map((n) => {
        const active = path === n.href || path.startsWith(`${n.href}/`);
        const label = role === "customer" && n.href === "/projects" ? "My projects" : n.label;
        return (
          <Link key={n.href} href={n.href} onClick={onNavigate} aria-current={active ? "page" : undefined}
            className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
              active ? "bg-white/10 font-medium text-white" : "text-white/65 hover:bg-white/5 hover:text-white")}>
            <n.icon className="size-[18px]" />
            <span className="flex-1">{label}</span>
            {n.href === "/notifications" && unread > 0 && <span className="rounded-full bg-bronze px-1.5 text-[11px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  if (!user) return null;
  const initials = user.full_name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu" className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-mist">
        <span className="flex size-8 items-center justify-center rounded-full bg-beige text-xs font-semibold text-charcoal">{initials}</span>
        <span className="hidden text-left sm:block">
          <span className="block text-[13px] font-medium leading-tight text-charcoal">{user.full_name}</span>
          <span className="block text-[11px] capitalize leading-tight text-charcoal-500">{user.role}</span>
        </span>
        <ChevronDown className="size-4 text-charcoal-500" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-56 rounded-xl border border-line bg-white p-1.5 shadow-[var(--shadow-pop)]">
          <div className="border-b border-line px-3 py-2 text-xs text-charcoal-500">{user.email}</div>
          <Link role="menuitem" href="/settings" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-mist"><Settings className="size-4" /> Settings</Link>
          <button role="menuitem" onClick={() => void logout()} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-danger hover:bg-mist"><LogOut className="size-4" /> Sign out</button>
        </div>
      )}
    </div>
  );
}

function VerifyBanner() {
  const { user } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!user || user.email_verified) return null;
  return (
    <div className="mb-5">
      <Notice tone="warning" title="Please verify your email address">
        <span>We sent a link to {user.email}. </span>
        <button className="font-medium text-bronze underline-offset-2 hover:underline disabled:opacity-50" disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await api.auth.resendVerification();
              toast.success(r.message);
              if (r.dev_token) router.push(`/verify-email?token=${encodeURIComponent(r.dev_token)}`);
            } catch (e) {
              toast.error(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}>Resend link</button>
      </Notice>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const path = usePathname();
  // The mobile drawer belongs to the page it was opened on, so navigating closes it.
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawer = drawerPath === path;
  const setDrawer = (open: boolean) => setDrawerPath(open ? path : null);
  const [unread, setUnread] = useState(0);
  const drawerRef = useRef<HTMLDivElement>(null);
  const openMenuBtnRef = useRef<HTMLButtonElement>(null);
  const wasDrawerOpenRef = useRef(false);

  useEffect(() => {
    if (drawer) {
      wasDrawerOpenRef.current = true;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") setDrawerPath(null);
      };
      document.addEventListener("keydown", onKeyDown);
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const focusTimer = setTimeout(() => {
        drawerRef.current?.querySelector<HTMLElement>("a, button")?.focus();
      }, 30);
      return () => {
        clearTimeout(focusTimer);
        document.removeEventListener("keydown", onKeyDown);
        document.body.style.overflow = prevOverflow;
      };
    }
    if (wasDrawerOpenRef.current) {
      wasDrawerOpenRef.current = false;
      openMenuBtnRef.current?.focus();
    }
  }, [drawer]);

  useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [loading, user, router, path]);

  const signedIn = !!user;
  const pollUnread = useCallback(() => {
    if (signedIn) api.notifications.unreadCount().then((r) => setUnread(r.count)).catch(() => {});
  }, [signedIn]);
  useEffect(pollUnread, [pollUnread, path]);
  useInterval(pollUnread, 30_000, signedIn);
  useEffect(() => {
    window.addEventListener("aes:notifications", pollUnread);
    return () => window.removeEventListener("aes:notifications", pollUnread);
  }, [pollUnread]);

  // Gate protected page content on confirmed authentication so unauthenticated renders don't mount or fetch.
  const ready = !loading && !!user;

  const sidebar = (
    <div className="flex h-full flex-col bg-charcoal px-4 py-5">
      <div className="px-2"><Logo light href="/dashboard" /></div>
      <div className="mt-8 flex-1">{user && <NavLinks role={user.role} unread={unread} onNavigate={() => setDrawer(false)} />}</div>
      {user?.usage && (
        <div className="rounded-xl bg-white/5 p-3 text-xs text-white/70">
          <div className="flex items-center justify-between">
            <span className="font-medium text-white">{user.usage.plan_name} plan</span>
            <Building2 className="size-3.5" />
          </div>
          <p className="mt-1.5">{user.usage.generations_used} / {user.usage.generation_limit} generations this period</p>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-beige" style={{ width: `${Math.min(100, (user.usage.generations_used / Math.max(1, user.usage.generation_limit)) * 100)}%` }} />
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="sticky top-0 hidden h-screen lg:block">{sidebar}</aside>
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-charcoal/50" onClick={() => setDrawer(false)} />
          <div
            ref={drawerRef}
            id="mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="absolute inset-y-0 left-0 w-[270px]"
          >
            {sidebar}
            <button aria-label="Close menu" onClick={() => setDrawer(false)} className="absolute right-3 top-5 text-white/70 hover:text-white"><X className="size-5" /></button>
          </div>
        </div>
      )}
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-line bg-warm/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2">
            <button
              ref={openMenuBtnRef}
              className="rounded-lg p-2 text-charcoal-500 hover:bg-mist lg:hidden"
              aria-label="Open menu"
              aria-expanded={drawer}
              aria-controls="mobile-nav-drawer"
              onClick={() => setDrawer(true)}
            >
              <Menu className="size-5" />
            </button>
            <div className="lg:hidden"><Logo href="/dashboard" /></div>
          </div>
          <div className="flex items-center gap-1">
            {user && user.role !== "customer" && (
              <Link href="/projects/new" className="hidden sm:block"><Button size="sm" variant="accent">New project</Button></Link>
            )}
            {user && <Link href="/notifications" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} className="relative rounded-lg p-2 text-charcoal-500 hover:bg-mist hover:text-charcoal">
              <Bell className="size-5" />
              {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-bronze" />}
            </Link>}
            <UserMenu />
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {!ready ? (
            <div className="flex min-h-[50vh] items-center justify-center"><Spinner label="Loading your workspace" /></div>
          ) : (
            <>
              <VerifyBanner />
              {children}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
