import type { Page } from "@playwright/test";
import { expect, login, projectIdByName, test, USERS } from "./helpers";

// Runs on a phone viewport (Pixel 7) after the desktop specs created the data.

async function checkPage(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("h1, h2").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("Loading your workspace")).toHaveCount(0);
  await page.waitForTimeout(400); // let async content settle before measuring
  const report = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const unnamedButtons = [...document.querySelectorAll("button, [role=button], a[href]")]
      .filter(visible)
      .filter((el) => !(el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent?.trim() || el.querySelector("img[alt]:not([alt=''])")))
      .map((el) => el.outerHTML.slice(0, 120));
    const imagesWithoutAlt = [...document.querySelectorAll("img")].filter(visible).filter((i) => !i.hasAttribute("alt")).map((i) => i.outerHTML.slice(0, 120));
    return { overflow, unnamedButtons, imagesWithoutAlt };
  });
  expect(report.overflow, `${path} overflows horizontally by ${report.overflow}px`).toBeLessThanOrEqual(1);
  expect(report.unnamedButtons, `${path} has controls without an accessible name`).toEqual([]);
  expect(report.imagesWithoutAlt, `${path} has images without alt text`).toEqual([]);
}

test("auth pages fit a phone screen", async ({ page }) => {
  for (const path of ["/login", "/register", "/forgot-password", "/reset-password?token=x"]) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(1);
  }
});

test("designer: every page fits a phone screen and the mobile menu works", async ({ page }) => {
  await login(page, USERS.designer);
  const id = await projectIdByName(page);
  const els = (await (await page.request.get(`/api/projects/${id}/elevations`)).json()) as { id: string }[];
  const customers = (await (await page.request.get("/api/customers")).json()) as { items: { id: string }[] };

  // Mobile navigation drawer.
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Customers" }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(page.getByRole("button", { name: "Close menu" })).toHaveCount(0); // drawer closes on navigation

  const paths = [
    "/dashboard", "/exterior", "/projects", "/projects/new", "/customers", `/customers/${customers.items[0].id}`, "/materials",
    "/notifications", "/settings", "/support",
    `/projects/${id}`, `/projects/${id}/inputs`, `/projects/${id}/structure`, `/projects/${id}/elevations`,
    `/projects/${id}/elevations/${els[0].id}`, `/projects/${id}/compare?ids=${els[0].id},${els[1].id}`,
    `/projects/${id}/presentation`, `/projects/${id}/discussion`, `/projects/${id}/activity`, `/projects/${id}/edit`,
  ];
  for (const p of paths) await checkPage(page, p);
});

test("customer: portal pages fit a phone screen", async ({ page }) => {
  await login(page, USERS.customer);
  const id = await projectIdByName(page);
  for (const p of ["/dashboard", "/projects", `/projects/${id}`, `/projects/${id}/elevations`, `/projects/${id}/presentation`,
    `/projects/${id}/discussion`, "/notifications", "/settings"]) {
    await checkPage(page, p);
  }
});

test("admin: console fits a phone screen", async ({ page }) => {
  await login(page, USERS.admin);
  await checkPage(page, "/admin");
  for (const tab of ["Users", "Projects", "Jobs", "Plans", "Reports", "Audit log"]) {
    await page.getByRole("tab", { name: tab }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `admin ${tab}`).toBeLessThanOrEqual(1);
  }
});
