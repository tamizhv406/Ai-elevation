import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe.configure({ mode: "serial" });

test("admin dashboard: overview stats link to each section", async ({ page }) => {
  await login(page, USERS.admin);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Administration" }).click();
  await expect(page.getByRole("heading", { name: "Administration", level: 1 })).toBeVisible();
  for (const label of ["Users", "Projects", "Jobs (last 7 days)", "Open reports"]) {
    await expect(page.getByRole("main").getByText(label, { exact: true }).first()).toBeVisible();
  }
  await page.getByRole("button", { name: /Open reports/ }).click();
  await expect(page.getByRole("tab", { name: "Reports" })).toHaveAttribute("aria-selected", "true");
});

test("admin: users, projects, jobs, plans, reports and audit log", async ({ page }) => {
  await login(page, USERS.admin);
  await page.goto("/admin");

  // Users: search, filter, edit a user's plan limit.
  await page.getByRole("tab", { name: "Users" }).click();
  await page.getByLabel("Search users").fill("designer@demo");
  await expect(page.getByRole("button", { name: "Edit Asha Menon" })).toBeVisible();
  await page.getByLabel("Role filter").selectOption("designer");
  await page.getByRole("button", { name: "Edit Asha Menon" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Asha Menon" });
  await edit.getByLabel("Monthly generation limit override").fill("250");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expectToast(page, /updated|saved/i);

  // Projects (metadata only) and jobs.
  await page.getByRole("tab", { name: "Projects" }).click();
  await page.getByLabel("Search projects").fill("Kumar");
  await expect(page.getByText("E2E Kumar Residence").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Jobs" }).click();
  await page.getByLabel("Status filter").selectOption({ index: 1 });
  await page.getByRole("button", { name: "Refresh" }).click();

  // Plans: create one, then edit it.
  await page.getByRole("tab", { name: "Plans" }).click();
  await page.getByRole("button", { name: "New plan" }).click();
  const plan = page.getByRole("dialog");
  const planCode = `e2e_${Date.now() % 100000}`;
  await plan.getByLabel("Name").fill("E2E Agency");
  await plan.getByLabel("Code").fill(planCode);
  await expect(plan.getByLabel("Code")).toHaveValue(planCode);
  await plan.getByLabel("Monthly generations").fill("500");
  await plan.getByLabel("Max active projects").fill("100");
  await plan.getByLabel("Price per month (in cents)").fill("4900");
  await plan.getByRole("button", { name: /Save|Create/ }).click();
  await expectToast(page, /plan/i);
  await page.getByRole("button", { name: "Edit E2E Agency" }).click();
  await page.getByRole("dialog").getByLabel("Monthly generations").fill("600");
  await page.getByRole("dialog").getByRole("button", { name: /Save/ }).click();
  await expectToast(page, /plan/i);

  // Reports: respond to the designer's support report.
  await page.getByRole("tab", { name: "Reports" }).click();
  await page.getByRole("tab", { name: "All" }).click();
  await page.getByRole("button", { name: "Respond" }).first().click();
  const respond = page.getByRole("dialog", { name: "Respond to report" });
  await respond.getByLabel("Status").selectOption("resolved");
  await respond.getByLabel("Reply to the reporter").fill("Yes — choose the rear elevation when exporting.");
  await respond.getByRole("button", { name: "Save" }).click();
  await expectToast(page, /updated|saved/i);

  // Audit log with a filter.
  await page.getByRole("tab", { name: "Audit log" }).click();
  const rows = page.getByRole("main").getByRole("row");
  await expect(rows.nth(1)).toBeVisible();
  await page.getByLabel("Filter by action").fill("auth.login");
  await expect(rows.nth(1)).toBeVisible();
  await page.getByLabel("Filter by action").fill("no.such.action");
  await expect(page.getByText("No matching events")).toBeVisible();
});

test("admin can add a material in the Material Studio", async ({ page }) => {
  await login(page, USERS.admin);
  await page.goto("/materials");
  await page.getByRole("button", { name: "Add material" }).click();
  const form = page.getByRole("dialog", { name: "Add material" });
  await form.getByRole("button", { name: "Add material" }).click();
  await expect(form.getByText("3–60 lowercase letters, digits or underscores")).toBeVisible();
  await form.getByLabel("Name").fill("E2E Sage Lime Wash");
  await form.getByLabel("Code").fill(`paint_e2e_sage_${Date.now() % 100000}`);
  await form.getByLabel("Texture pattern").selectOption({ index: 2 });
  await form.getByRole("button", { name: "Add material" }).click();
  await expectToast(page, "Material added");
  await page.getByLabel("Search materials").fill("E2E Sage");
  await expect(page.getByRole("button", { name: /^E2E Sage Lime Wash/ })).toBeVisible();
  await page.getByRole("button", { name: /^Edit E2E Sage Lime Wash$/ }).click();
  await page.getByRole("dialog").getByLabel(/Active/).uncheck();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expectToast(page, "Material updated");
  await expect(page.getByText("Inactive").filter({ visible: true })).toBeVisible();
});

test("non-admins are refused the admin console", async ({ page }) => {
  await login(page, USERS.designer);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Administration" })).toHaveCount(0);
  await page.goto("/admin");
  await expect(page.getByText("Administrators only")).toBeVisible();
});
