import { allowErrors, CUSTOMER_NAME, expect, expectToast, fixture, login, PROJECT_NAME, projectIdByName, test, USERS } from "./helpers";

// One designer journey, split into ordered steps that share the data they create.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await login(page, USERS.designer);
});

test("dashboard shows real counts and quick actions", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Studio overview", level: 1 })).toBeVisible();
  for (const label of ["Total projects", "Completed / approved", "Customers", "Generated elevations"]) {
    await expect(page.getByRole("main").getByText(label, { exact: true })).toBeVisible();
  }
  await page.getByRole("link", { name: "New project" }).first().click();
  await expect(page.getByRole("heading", { name: "New project", level: 1 })).toBeVisible();
});

test("exterior studio explains the supported design flow and starts a project", async ({ page }) => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Exterior Studio" }).click();
  await expect(page).toHaveURL(/\/exterior$/);
  await expect(page.getByRole("heading", { name: "Exterior design studio", level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Exterior design workflow" })).toContainText("Add building references");
  await expect(page.getByRole("list", { name: "Exterior design workflow" })).toContainText("Review the structure");
  await expect(page.getByRole("list", { name: "Exterior design workflow" })).toContainText("Generate and refine");

  await page.getByRole("link", { name: "New exterior project" }).click();
  await expect(page).toHaveURL(/\/projects\/new$/);
  await expect(page.getByRole("heading", { name: "New project", level: 1 })).toBeVisible();
});

test("customer management: validate, create, view, edit, invite and delete", async ({ page }) => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Customers" }).click();
  await expect(page.getByRole("heading", { name: "Customers", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: CUSTOMER_NAME })).toBeVisible(); // seeded demo customer

  await page.getByRole("button", { name: "New customer" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(dialog.getByText(/enter/i).first()).toBeVisible(); // inline validation
  await dialog.getByLabel("Full name").fill("Anita Desai");
  await dialog.getByLabel("Email").fill(`anita.${Date.now()}@example.com`);
  await dialog.getByLabel("Phone").fill("+91 98450 12345");
  await dialog.getByLabel("Address").fill("12 Lake View Road, Pune");
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expectToast(page, /customer/i);
  await expect(page.getByRole("heading", { name: "Anita Desai", level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("dialog").getByLabel("Notes").fill("Prefers warm stone finishes.");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expectToast(page, /saved|updated/i);

  await page.getByRole("button", { name: "Invite to portal" }).click();
  await expectToast(page, /invit/i);

  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(page.getByRole("link", { name: "Anita Desai" })).toHaveCount(0);

  await page.getByLabel("Search customers").fill("Ravi");
  await expect(page.getByRole("link", { name: CUSTOMER_NAME })).toBeVisible();
});

test("new project: validation and creation for the demo customer", async ({ page }) => {
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("Enter a project name")).toBeVisible();

  await page.getByLabel("Project name").fill(PROJECT_NAME);
  await page.getByLabel("Customer", { exact: true }).selectOption({ label: CUSTOMER_NAME });
  await page.getByLabel("Project location").fill("Bengaluru, Indiranagar");
  await page.getByLabel("Number of floors").fill("2");
  await page.getByLabel("Plot width").fill("8");
  await page.getByLabel("Building front width").fill("9");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("Cannot exceed plot width")).toBeVisible();

  await page.getByLabel("Plot width").fill("12");
  await page.getByLabel("Plot depth").fill("18");
  await page.getByLabel("Building depth").fill("12");
  await page.getByLabel("Project description").fill("Two-storey home; customer wants a contemporary front.");
  await page.getByRole("button", { name: "Create project" }).click();
  await expectToast(page, "Project created");
  await expect(page).toHaveURL(/\/projects\/[^/]+\/inputs$/);
  await expect(page.getByRole("heading", { name: PROJECT_NAME, level: 1 })).toBeVisible();
});

test("building upload studio: rejects unsupported files, uploads plan, photo and 3D model, analyses them", async ({ page }) => {
  allowErrors(page, /4\d\d/);
  const id = await projectIdByName(page);
  await page.goto(`/projects/${id}/inputs`);

  const card = (title: string) => page.locator("div").filter({ has: page.getByText(title, { exact: true }) }).filter({ has: page.locator("input[type=file]") }).last();
  await card("3D / CAD models").locator("input[type=file]").setInputFiles(fixture("drawing.dwg"));
  await expectToast(page, /unsupported file type/);

  await card("2D floor plans").locator("input[type=file]").setInputFiles(fixture("plan.png"));
  await page.getByLabel("Building photographs view").selectOption("front");
  await card("Building photographs").locator("input[type=file]").setInputFiles(fixture("front.jpg"));
  await card("3D / CAD models").locator("input[type=file]").setInputFiles(fixture("house.glb"));

  await expect(page.getByText("Analysed", { exact: true }).filter({ visible: true })).toHaveCount(3, { timeout: 60_000 });
  await page.getByRole("button", { name: "Preview 3D model" }).click();
  const modelDialog = page.getByRole("dialog", { name: "house.glb" });
  await expect(modelDialog.locator("canvas")).toBeVisible({ timeout: 60_000 });
  await expect(modelDialog.getByText(/Bounding box: 9\.00 × 12\.00 × 7\.00 m/)).toBeVisible();
  await modelDialog.getByRole("button", { name: "Front", exact: true }).click();
  await modelDialog.getByRole("button", { name: "Orthographic projection" }).click();
  await modelDialog.getByRole("button", { name: "Perspective projection" }).click();
  await modelDialog.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Show detection overlay" }).first().click();
  await expect(page.getByRole("dialog", { name: "Detection overlay" }).locator("img")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download original" }).first().click();
  expect((await download).suggestedFilename()).toMatch(/\.(png|jpg|glb)$/);

  await page.getByRole("button", { name: "Re-run analysis" }).first().click();
  await expect(page.getByText("Analysed", { exact: true }).filter({ visible: true })).toHaveCount(3, { timeout: 60_000 });
});

test("structure analysis: review provenance, confirm measurements and lock the structure", async ({ page }) => {
  const id = await projectIdByName(page);
  await page.goto(`/projects/${id}/structure`);
  await expect(page.getByRole("row", { name: /Front width/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Front width/ }).getByLabel("Front width source")).toHaveValue(/measured|floor_plan|user_entered|ai_inferred/);
  await expect(page.getByRole("row", { name: /Front width/ }).getByText("Confirmed", { exact: true }).first()).toBeVisible();

  // Width/depth come from the GLB (model_import); floor heights must be confirmed by the designer.
  // Exercise Phase 3.1/3.2: unit conversion (m / cm / mm), interactive CAD toolbar, 3D controls, and confirm.
  await page.getByLabel("Display unit").selectOption("cm");
  await expect(page.getByRole("row", { name: /Front width/ }).getByText("cm", { exact: true })).toBeVisible();
  await page.getByLabel("Display unit").selectOption("m");
  await page.getByRole("toolbar", { name: "2D footprint tools" }).getByRole("button", { name: "Edit opening" }).click();
  await page.getByRole("toolbar", { name: "2D footprint tools" }).getByRole("button", { name: "Calibrate scale" }).click();
  await page.getByRole("toolbar", { name: "2D footprint tools" }).getByRole("button", { name: "Move pt" }).click();
  await page.getByRole("button", { name: "L-shape", exact: true }).click();
  await page.getByRole("button", { name: "Confirm all floor heights" }).click();
  for (const row of ["Front width", "Depth"]) {
    const box = page.getByRole("row", { name: new RegExp(row) }).getByRole("checkbox");
    if (!(await box.isChecked())) await box.check();
  }
  await page.getByRole("button", { name: "Suggest layout" }).click();
  // Cycle structure 3D preview views and visualization toggles
  for (const v of ["Front", "Rear", "Left", "Right", "Top", "3D"]) {
    await page.getByRole("group", { name: "Structure camera view" }).getByRole("button", { name: v, exact: true }).click();
  }
  await page.getByRole("checkbox", { name: "Wireframe" }).check();
  await page.getByRole("checkbox", { name: "Wireframe" }).uncheck();
  await page.getByRole("checkbox", { name: "Split floors" }).check();
  await page.getByRole("button", { name: "Add porch" }).click();
  await page.getByRole("button", { name: "Add pillar" }).click();
  await page.getByRole("button", { name: "Add staircase" }).click();
  await page.getByLabel("Version note").fill("Checked against the GLB survey model");
  await page.getByRole("button", { name: "Confirm structure" }).first().click();
  await expectToast(page, /confirmed/i);
  await expect(page.getByRole("link", { name: "Generate elevations" }).first()).toBeVisible();
});

test("elevation gallery: generate concepts, favourite, share and compare", async ({ page }) => {
  const id = await projectIdByName(page);
  await page.goto(`/projects/${id}/elevations`);
  await page.getByRole("button", { name: "Generate concepts" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Generate elevation concepts" });
  await dialog.getByLabel("Number of concepts").selectOption("3");
  await dialog.getByLabel("Budget category").selectOption("premium");
  await dialog.getByRole("button", { name: "Generate 3 concepts" }).click();
  await expectToast(page, /concepts generated/);
  await expect(page.getByRole("checkbox", { name: "Compare" })).toHaveCount(3);

  await page.getByRole("button", { name: "Add to favourites" }).first().click();
  await expect(page.getByRole("tab", { name: /Favourites/ })).toContainText("1");
  await page.getByRole("tab", { name: /Favourites/ }).click();
  await expect(page.getByRole("checkbox", { name: "Compare" })).toHaveCount(1);
  await page.getByRole("tab", { name: /All/ }).click();

  await page.locator('main button[aria-label="Share with customer"]').first().click();
  await expectToast(page, "Design shared with the customer");

  const boxes = page.getByRole("checkbox", { name: "Compare" });
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole("button", { name: "Compare (2)" }).click();
  await expect(page).toHaveURL(/\/compare\?ids=/);
  await expect(page.locator("canvas:not([aria-hidden])").filter({ visible: true })).toHaveCount(2, { timeout: 60_000 });
});

test("3D workspace: views, lighting, materials, undo/redo, save version, export and versions", async ({ page }) => {
  const id = await projectIdByName(page);
  // Open a design that is not shared yet, directly by URL.
  const list = (await (await page.request.get(`/api/projects/${id}/elevations`)).json()) as { id: string; shared: boolean }[];
  const target = list.find((e) => !e.shared)!;
  await page.goto(`/projects/${id}/elevations/${target.id}`);
  await expect(page.locator("canvas:not([aria-hidden])").filter({ visible: true })).toBeVisible({ timeout: 60_000 });

  for (const v of ["Front", "Left", "Top", "3D"]) await page.getByRole("button", { name: v, exact: true }).click();
  await page.getByRole("button", { name: "Orthographic projection" }).click();
  await page.getByRole("button", { name: "Perspective projection" }).click();
  const canvasBox = await page.locator("canvas:not([aria-hidden])").filter({ visible: true }).boundingBox();
  if (canvasBox) {
    await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(canvasBox.x + canvasBox.width / 2 + 80, canvasBox.y + canvasBox.height / 2 - 30, { steps: 5 });
    await page.mouse.up();
  }
  await page.getByRole("button", { name: "Toggle dimensions" }).click();
  await page.getByRole("button", { name: "Lighting" }).click();
  await page.getByLabel("Night view (shows facade lighting)").check();
  await page.getByRole("button", { name: "Reset lighting" }).click();
  await page.getByRole("button", { name: "Close lighting" }).click();
  await page.getByRole("button", { name: "Reset camera" }).click();

  // Change the main wall material, undo, redo.
  const picker = page.locator("div.rounded-xl").filter({ has: page.getByText("Main walls", { exact: true }) }).first();
  await picker.locator("button[aria-pressed=false]").first().click();
  const undo = page.getByRole("button", { name: "Undo (Ctrl+Z)" });
  await expect(undo).toBeEnabled();
  await undo.click();
  await page.getByRole("button", { name: "Redo (Ctrl+Shift+Z)" }).click();
  await picker.getByLabel("Main walls custom colour").fill("#c9b79c");

  await page.getByRole("button", { name: "Save version" }).click();
  const save = page.getByRole("dialog", { name: "Save new version" });
  await save.getByLabel("What changed?").fill("Warmer main walls");
  await save.getByRole("button", { name: "Save version" }).click();
  await expectToast(page, "Saved version 2");

  const png = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export image", exact: true }).click();
  expect((await png).suggestedFilename()).toMatch(/\.png$/);

  await page.getByRole("tab", { name: "Elements" }).click();
  await page.getByRole("button", { name: /Canopy/ }).first().click();
  await page.getByRole("button", { name: "Delete element" }).click();

  await page.getByRole("tab", { name: "Lighting & balconies" }).click();
  await page.getByLabel("Balcony railing").selectOption("metal");

  await page.getByRole("tab", { name: "Versions" }).click();
  await page.getByRole("button", { name: "Restore" }).first().click();
  const confirmRestore = page.getByRole("dialog", { name: "Discard unsaved changes?" });
  if (await confirmRestore.isVisible({ timeout: 2000 }).catch(() => false)) {
    await confirmRestore.getByRole("button", { name: /Restore v\d+/ }).click();
  }
  await expectToast(page, /restored|version/i);

  await page.getByRole("tab", { name: "Feedback" }).click();
  await page.getByLabel("Write a comment").fill("Internal note: check parapet height on site.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("Internal note: check parapet height on site.")).toBeVisible();

  await page.getByRole("tab", { name: "Details" }).click();
  await expect(page.getByText("Material schedule")).toBeVisible();
  // The workspace's own share button (the project header has one for the whole project, rendered first).
  await page.getByRole("main").getByRole("button", { name: "Share with customer" }).last().click();
  await expectToast(page, "Shared with the customer");
});

test("project: share with the customer, edit details, activity and PDF export", async ({ page }) => {
  const id = await projectIdByName(page);
  await page.goto(`/projects/${id}`);
  await page.getByRole("button", { name: "Share with customer" }).click();
  await expectToast(page, "Shared with customer");
  await expect(page.getByRole("button", { name: "Revoke access" })).toBeVisible();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Edit details" }).click();
  await page.getByLabel("Project location").fill("Bengaluru, HAL 2nd Stage");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expectToast(page, "Project updated");
  await expect(page.getByText("Bengaluru, HAL 2nd Stage")).toBeVisible();

  await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Activity" }).click();
  await expect(page.getByText(/confirmed|generated|shared/i).first()).toBeVisible();

  const pdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PDF" }).click();
  expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/);
});

test("customer presentation (designer preview): customer view filter, navigation, PDF", async ({ page }) => {
  const id = await projectIdByName(page);
  await page.goto(`/projects/${id}/presentation`);
  await expect(page.getByText("Design presentation")).toBeVisible();
  await expect(page.getByText(/Option 1 of 2/)).toBeVisible(); // two designs were shared
  await expect(page.getByText(/not shared yet and are hidden/)).toBeVisible();

  await page.getByLabel("Show only designs the customer can see").uncheck();
  await expect(page.getByText(/Option 1 of 3/)).toBeVisible();
  await page.getByRole("button", { name: "Next design" }).click();
  await expect(page.getByText(/Option 2 of 3/)).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByText(/Option 1 of 3/)).toBeVisible();
  await page.getByRole("tab").nth(2).click();
  await expect(page.getByText(/Option 3 of 3/)).toBeVisible();
  await page.getByRole("button", { name: "Front", exact: true }).click();
  await expect(page.getByText("Materials & colours")).toBeVisible();
  await expect(page.getByText("Building (confirmed)")).toBeVisible();

  const pdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF" }).click();
  expect((await pdf).suggestedFilename()).toMatch(/presentation\.pdf$/);
  await page.getByRole("link", { name: "Open in 3D workspace" }).click();
  await expect(page).toHaveURL(/\/elevations\/[^/]+$/);
});

test("material studio: browse, filter, preview on the sample building and on a real design", async ({ page }) => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Material Studio" }).click();
  await expect(page.getByRole("heading", { name: "Material Studio", level: 1 })).toBeVisible();
  await expect(page.getByText("Sample building — not project data")).toBeVisible();
  await expect(page.locator("canvas:not([aria-hidden])").filter({ visible: true })).toBeVisible({ timeout: 60_000 });

  await page.getByRole("tab", { name: /Stone/ }).click();
  await page.getByLabel("Search materials").fill("sandstone");
  const card = page.getByRole("button", { name: /sandstone/i, pressed: false }).first();
  await card.click();
  await expect(page.getByRole("button", { name: /sandstone/i, pressed: true })).toHaveCount(1);
  await expect(page.getByLabel("Apply to")).toHaveValue("accent");
  await page.getByLabel("Apply to").selectOption("walls_primary");
  await page.getByRole("button", { name: /^Apply .* to main walls$/i }).click();
  await page.getByLabel("Colour").fill("#b08d63");
  await page.getByRole("button", { name: "Material colour" }).click();
  await page.getByRole("button", { name: "Reset preview" }).click();

  await page.getByLabel("Search materials").fill("zzzz-no-match");
  await expect(page.getByText("No materials match")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();

  await page.getByLabel("Preview on").selectOption({ label: PROJECT_NAME });
  const design = page.getByLabel("Design");
  await expect(design.locator("option")).toHaveCount(4); // placeholder + 3 designs
  await design.selectOption({ index: 1 });
  await expect(page.getByText("Sample building — not project data")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "open it in the 3D workspace" })).toBeVisible();
});

test("projects list: search, filter and sort", async ({ page }) => {
  await page.goto("/projects");
  await page.getByLabel("Search projects").fill("Kumar");
  await expect(page.getByRole("link", { name: new RegExp(PROJECT_NAME) })).toBeVisible();
  await page.getByLabel("Search projects").fill("does-not-exist-123");
  await expect(page.getByText("No matching projects")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByLabel("Search projects")).toHaveValue("");
  await page.getByLabel("Filter by status").selectOption({ index: 1 });
  await page.getByLabel("Sort projects").selectOption({ index: 1 });
  await page.getByLabel("Filter by status").selectOption({ index: 0 });
  await expect(page.getByRole("link", { name: new RegExp(PROJECT_NAME) })).toBeVisible();
});

test("settings: profile update, password validation, sign-out-everywhere dialog", async ({ page }) => {
  allowErrors(page, /400/);
  await page.goto("/settings");
  await page.getByLabel("Phone").fill("+91 80 4000 1234");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expectToast(page, /saved|updated/i);

  await page.getByLabel("Current password").fill("wrong-current-1");
  await page.getByLabel("New password", { exact: true }).fill("NewPass2026");
  await page.getByLabel("Confirm new password").fill("Mismatch2026");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText(/do not match/i)).toBeVisible();
  await page.getByLabel("Confirm new password").fill("NewPass2026");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText(/incorrect|current password/i).first()).toBeVisible();

  await page.getByRole("button", { name: "Sign out of all devices" }).click();
  await expect(page.getByRole("dialog", { name: "Sign out everywhere?" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("support: submit a report and see it listed", async ({ page }) => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Support" }).click();
  await expect(page).toHaveURL(/\/support$/);
  await page.getByLabel("Subject").fill("PDF export question");
  await page.getByLabel("Description").fill("Can the PDF include the rear elevation as well?");
  await page.getByRole("button", { name: "Send report" }).click();
  await expectToast(page, /report|sent/i);
  await expect(page.getByText("PDF export question")).toBeVisible();
});
