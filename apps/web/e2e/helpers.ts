import { test as base, expect, type Page } from "@playwright/test";
import path from "node:path";

export const PASSWORD = "Elevation123";
export const USERS = {
  designer: "designer@demo.example.com",
  customer: "customer@demo.example.com",
  admin: "admin@demo.example.com",
} as const;
export const FIXTURES = path.join(__dirname, ".tmp");
export const fixture = (name: string) => path.join(FIXTURES, name);

/** Console noise that is not an application error (GPU fallback notices, React dev hints, expected 4xx resource logs). */
const IGNORED = [
  /Failed to load resource/i, // 4xx responses the UI handles (e.g. /auth/me before sign-in); 5xx are caught separately
  /WebGL|GPU stall|SwiftShader|GroupMarkerNotSet|software rendering/i,
  /Download the React DevTools/i,
  /\[Fast Refresh\]|\[HMR\]/i,
  /_next\/hmr|_next\/webpack-hmr/i, // dev-server hot reload socket, not part of the app
  /THREE\.WebGLRenderer: Context Lost/i,
];

/**
 * `page` fixture that fails the test on uncaught exceptions, console errors and any 5xx API response.
 * Tests that deliberately cause an error can call `allowErrors(page, /pattern/)`.
 */
export const test = base.extend<{ page: Page }>({
  // Playwright passes the fixture value through this callback (named "use" in its docs; renamed for the React hooks lint rule).
  page: async ({ page }, provide) => {
    const problems: string[] = [];
    const allowed: RegExp[] = [];
    (page as Page & { __allow?: RegExp[] }).__allow = allowed;
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const t = m.text();
      if (IGNORED.some((r) => r.test(t)) || allowed.some((r) => r.test(t))) return;
      problems.push(`console.error: ${t.slice(0, 300)}`);
    });
    page.on("response", (r) => {
      if (r.status() >= 500 && r.url().includes("/api/")) problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`);
    });
    await provide(page);
    expect(problems, "browser errors during the test").toEqual([]);
  },
});
export { expect };

export function allowErrors(page: Page, pattern: RegExp) {
  (page as Page & { __allow?: RegExp[] }).__allow?.push(pattern);
}

export async function login(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.locator('header button[aria-haspopup="menu"]')).toBeVisible();
}

export async function logout(page: Page) {
  await page.locator('header button[aria-haspopup="menu"]').click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
}

/** Waits for a toast containing `text` (success/info toasts use role=status, errors role=alert). */
export async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.locator("[role=status],[role=alert]").filter({ hasText: text }).first()).toBeVisible();
}

/** The project created by the designer flow; later specs look it up by name. */
export const PROJECT_NAME = "E2E Kumar Residence";
export const CUSTOMER_NAME = "Ravi Kumar";

export async function projectIdByName(page: Page, name = PROJECT_NAME): Promise<string> {
  const r = await page.request.get(`/api/projects?q=${encodeURIComponent(name)}`);
  expect(r.ok()).toBeTruthy();
  const body = (await r.json()) as { items: { id: string; name: string }[] };
  const p = body.items.find((x) => x.name === name);
  if (!p) throw new Error(`project ${name} not found`);
  return p.id;
}
