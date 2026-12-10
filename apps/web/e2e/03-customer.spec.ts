import { allowErrors, expect, expectToast, login, PROJECT_NAME, projectIdByName, test, USERS } from "./helpers";

// Runs after the designer spec: the project and two designs have been shared with the demo customer.
test.describe.configure({ mode: "serial" });

test("customer dashboard and notifications", async ({ page }) => {
  await login(page, USERS.customer);
  await expect(page.getByRole("heading", { name: "Welcome, Ravi", level: 1 })).toBeVisible();
  await expect(page.getByRole("main").getByText("Your projects", { exact: true })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Customers" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Material Studio" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "My projects" })).toBeVisible();

  await page.getByRole("link", { name: /^Notifications, \d+ unread$/ }).click();
  await expect(page.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();
  await expect(page.getByText(/shared/i).first()).toBeVisible();
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.locator("header").getByRole("link", { name: "Notifications", exact: true })).toBeVisible(); // no unread count
});

test("customer sees only shared content and cannot reach designer tools", async ({ page }) => {
  allowErrors(page, /403/);
  await login(page, USERS.customer);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My projects" }).click();
  // Wait for the projects page: the dashboard (kept mounted but hidden by the router) lists the same project.
  await expect(page.getByRole("heading", { name: "My projects", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: new RegExp(PROJECT_NAME) }).filter({ visible: true }).click();
  const tabs = page.getByRole("navigation", { name: "Project sections" });
  await expect(tabs.getByRole("link", { name: "Building inputs" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Share with customer" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More actions" })).toHaveCount(0);

  await tabs.getByRole("link", { name: "Structure" }).click();
  await expect(page.getByRole("button", { name: "Confirm structure" })).toHaveCount(0);

  await tabs.getByRole("link", { name: "Design options" }).click();
  await expect(page.getByRole("checkbox", { name: "Compare" })).toHaveCount(2); // only the two shared designs
  await expect(page.getByRole("button", { name: "Generate concepts" })).toHaveCount(0);

  // Compare the two shared designs.
  const boxes = page.getByRole("checkbox", { name: "Compare" });
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole("button", { name: "Compare (2)" }).click();
  await expect(page.locator("canvas:not([aria-hidden])").filter({ visible: true })).toHaveCount(2, { timeout: 60_000 });

  // Designer-only pages refuse access when opened by URL.
  const id = await projectIdByName(page);
  await page.goto(`/projects/${id}/inputs`);
  await expect(page.getByText("Building inputs are managed by your designer")).toBeVisible();
  await expect(page.locator("input[type=file]").filter({ visible: true })).toHaveCount(0);
  await page.goto("/projects/new");
  await expect(page.getByText("Only designers can create or edit projects")).toBeVisible();
  await page.goto(`/projects/${id}/edit`);
  await expect(page.getByText("Only designers can create or edit projects")).toBeVisible();
  await page.goto(`/projects/${id}`);

  await tabs.getByRole("link", { name: "Discussion" }).click();
  await page.getByLabel("Write a comment").fill("Thank you, these look great. Is the stone locally available?");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("Is the stone locally available?")).toBeVisible();
});

test("customer presentation: request changes on a design", async ({ page }) => {
  await login(page, USERS.customer);
  const id = await projectIdByName(page);
  await page.goto(`/projects/${id}/presentation`);
  await expect(page.getByText("Option 1 of 2")).toBeVisible();
  await expect(page.getByLabel("Show only designs the customer can see")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve this design" })).toBeVisible();

  await page.getByRole("button", { name: "Request changes" }).click();
  const dialog = page.getByRole("dialog", { name: "Request changes" });
  const send = dialog.getByRole("button", { name: "Send request" });
  await expect(send).toBeDisabled();
  await dialog.getByLabel(/Requested changes/).fill("Please use a warmer stone on the ground floor.");
  await send.click();
  await expectToast(page, "Modification request sent to your designer");
  await expect(page.getByText("Changes requested").first()).toBeVisible();

  // Rejecting the other option asks for confirmation and can be cancelled.
  await page.getByRole("button", { name: "Next design" }).click();
  await page.getByRole("button", { name: "Reject" }).click();
  await page.getByRole("dialog", { name: "Reject this design?" }).getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("designer updates the design and marks the request as resolved", async ({ page }) => {
  await login(page, USERS.designer);
  await expect(page.getByRole("link", { name: /^Notifications, \d+ unread$/ })).toBeVisible();
  const id = await projectIdByName(page);
  const list = (await (await page.request.get(`/api/projects/${id}/elevations`)).json()) as { id: string; status: string }[];
  const target = list.find((e) => e.status === "changes_requested")!;
  await page.goto(`/projects/${id}/elevations/${target.id}`);
  await expect(page.getByRole("tab", { name: /Feedback/ })).toContainText("1");

  const picker = page.locator("div.rounded-xl").filter({ has: page.getByText("Ground-floor walls", { exact: true }) }).first();
  await picker.locator("button[aria-pressed=false]").first().click();
  await page.getByRole("button", { name: "Save version" }).click();
  const save = page.getByRole("dialog", { name: "Save new version" });
  await save.getByLabel("What changed?").fill("Warmer stone on the ground floor");
  await save.getByLabel("Resolves customer request").selectOption({ index: 1 });
  await save.getByRole("button", { name: "Save version" }).click();
  await expectToast(page, /Saved version/);
  await expect(page.getByRole("tab", { name: /Feedback/ })).not.toContainText("1");
});

test("customer approves the updated design; the project becomes approved", async ({ page }) => {
  allowErrors(page, /409/);
  await login(page, USERS.customer);
  const id = await projectIdByName(page);
  await page.goto(`/projects/${id}/presentation`);
  // Select the design the designer just updated (version 2 or later).
  const list = (await (await page.request.get(`/api/projects/${id}/elevations`)).json()) as { name: string; current_version: { version_number: number } }[];
  const updated = list.find((e) => e.current_version.version_number >= 2)!;
  await page.getByRole("tab", { name: updated.name }).click();
  await expect(page.getByRole("heading", { name: updated.name, level: 3 })).toBeVisible();
  await page.getByRole("button", { name: "Approve this design" }).click();
  await page.getByRole("dialog", { name: "Approve this design?" }).getByRole("button", { name: "Approve" }).click();
  await expectToast(page, /Design approved/);
  await expect(page.getByText("You approved this design")).toBeVisible();
  await expect(page.locator("main").getByText("Approved", { exact: true }).first()).toBeVisible();

  // A second approval in the same project is refused by the server and explained.
  await page.getByRole("button", { name: "Next design" }).click();
  await page.getByRole("button", { name: "Approve this design" }).click();
  await page.getByRole("dialog", { name: "Approve this design?" }).getByRole("button", { name: "Approve" }).click();
  await expectToast(page, /already approved/);
});
