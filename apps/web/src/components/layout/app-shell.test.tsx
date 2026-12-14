import type { User } from "@aes/shared";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const authState: { user: User | null; loading: boolean } = {
  user: null,
  loading: true,
};

let currentPath = "/dashboard";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: { href: string; children: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => currentPath,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: authState.user,
    loading: authState.loading,
    logout: vi.fn(),
    refresh: vi.fn(),
    login: vi.fn(),
    setUser: vi.fn(),
  }),
}));

import { ToastProvider } from "@/components/ui";
import { AppShell } from "./app-shell";

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "u1",
    email: "designer@studio.com",
    full_name: "Asha Rao",
    phone: null,
    company: "Rao Studio",
    role: "designer",
    is_active: true,
    email_verified: true,
    created_at: "2026-01-01T00:00:00Z",
    last_login_at: null,
    usage: {
      plan: "free",
      plan_name: "Free",
      status: "active",
      generation_limit: 20,
      generations_used: 3,
      max_projects: 5,
      projects_used: 2,
      period_start: "2026-01-01T00:00:00Z",
    },
    ...overrides,
  };
}

function renderShell(childText = "Protected Workspace Body"): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <AppShell>
        <div data-testid="protected-content">{childText}</div>
      </AppShell>
    </ToastProvider>,
  );
}

describe("AppShell", () => {
  beforeEach(() => {
    currentPath = "/dashboard";
    authState.user = null;
    authState.loading = true;
  });

  it("gates protected children on ready while auth is loading", () => {
    authState.loading = true;
    authState.user = null;
    const html = renderShell("Sensitive Data");
    expect(html).toContain('aria-label="Loading your workspace"');
    expect(html).not.toContain("Sensitive Data");
    expect(html).not.toContain("Please verify your email address");
  });

  it("gates protected children when auth resolves with no signed-in user", () => {
    authState.loading = false;
    authState.user = null;
    const html = renderShell("Sensitive Data");
    expect(html).toContain('aria-label="Loading your workspace"');
    expect(html).not.toContain("Sensitive Data");
  });

  it("renders children, designer nav, usage bar, verify banner, and mobile drawer ARIA hooks when ready", () => {
    authState.loading = false;
    authState.user = makeUser({ email_verified: false });
    const html = renderShell("Studio Dashboard Content");

    expect(html).toContain("Studio Dashboard Content");
    expect(html).toContain("Please verify your email address");
    expect(html).toContain("designer@studio.com");
    expect(html).toContain("3 / 20 generations this period");
    expect(html).toContain('href="/exterior"');
    expect(html).toContain('href="/customers"');
    expect(html).toContain('href="/materials"');
    expect(html).not.toContain('href="/admin"');
    expect(html).toContain('aria-controls="mobile-nav-drawer"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-current="page"');
  });

  it("filters designer/admin links for customers and shows Administration for admins", () => {
    authState.loading = false;
    authState.user = makeUser({ role: "customer", email_verified: true, usage: undefined });
    const customerHtml = renderShell("Customer Portal");
    expect(customerHtml).toContain("Customer Portal");
    expect(customerHtml).toContain("My projects");
    expect(customerHtml).not.toContain("Exterior Studio");
    expect(customerHtml).not.toContain("Customers");
    expect(customerHtml).not.toContain("New project");
    expect(customerHtml).not.toContain("Please verify your email address");

    currentPath = "/admin";
    authState.user = makeUser({ role: "admin", email_verified: true });
    const adminHtml = renderShell("Admin Console");
    expect(adminHtml).toContain("Admin Console");
    expect(adminHtml).toContain("Administration");
    expect(adminHtml).toContain('href="/admin"');
  });
});
