import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("R2.4 Interactive 2D-to-3D Live CAD Editor", () => {
  test("edits wall dimension pill, adds/inspects/drags opening, verifies live 3D & Undo/Redo, saves and persists across reload", async ({ page }) => {
    await login(page, USERS.designer);

    // Create a clean project for CAD editing
    await page.goto("/projects/new");
    const projectName = `E2E R2.4 CAD ${Date.now()}`;
    await page.getByLabel("Project name").fill(projectName);
    await page.getByLabel("Number of floors").fill("1");
    await page.getByLabel("Building front width").fill("8");
    await page.getByLabel("Building depth").fill("10");
    await page.getByRole("button", { name: "Create project" }).click();
    await expectToast(page, "Project created");

    // Navigate to Structure workspace and initialize from project dimensions
    await page.getByRole("link", { name: "Structure" }).first().click();
    await page.getByRole("button", { name: "Start from project dimensions" }).click();

    // Verify 2D CAD canvas & 3D HomeScene canvas are both live
    await expect(page.getByText(/HomeScene v1\.0 · Ready/)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("80.00 m²")).toBeVisible();

    // 1. Click-to-edit wall dimension pill: resize front edge from 8 m to 10.5 m
    await page.getByTestId("dim-pill-0").click();
    const dimInput = page.getByLabel("Edit wall length");
    await expect(dimInput).toBeVisible();
    await dimInput.fill("10.5");
    await dimInput.press("Enter");

    // Live metric summary and 3D bounding update immediately without reload
    await expect(page.getByText("10.5 × 10 m", { exact: true })).toBeVisible();
    await expect(page.getByText("105.00 m²")).toBeVisible();

    // 2. Test Undo / Redo keyboard & button integrity
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("80.00 m²")).toBeVisible();
    await page.getByRole("button", { name: "Redo" }).click();
    await expect(page.getByText("105.00 m²")).toBeVisible();

    // 3. Add a door on the front wall and customize via Opening Quick-Inspector
    await page.getByRole("toolbar", { name: "2D footprint tools" }).getByRole("button", { name: "Add opening" }).click();
    await page.getByLabel("New opening type").selectOption("door");
    const svg = page.locator("svg").filter({ has: page.getByTestId("dim-pill-0") });
    await svg.scrollIntoViewIfNeeded();
    const box = await svg.boundingBox();
    expect(box).not.toBeNull();
    // Click near front (bottom) left-of-center of the footprint (avoiding center pill)
    await svg.click({ position: { x: box!.width * 0.35, y: box!.height * 0.92 } });

    const inspector = page.getByTestId("opening-quick-inspector");
    await expect(inspector).toBeVisible();
    await inspector.getByLabel("Opening width").fill("1.2");
    await inspector.getByLabel("Opening swing direction").selectOption("inward_right");

    // 4. Drag the opening horizontally along the front wall in Move pt mode
    await page.getByRole("toolbar", { name: "2D footprint tools" }).getByRole("button", { name: "Move pt" }).click();
    const openingLine = page.locator("[data-testid^='cad-opening-'] line").first();
    await openingLine.scrollIntoViewIfNeeded();
    const opBox = await openingLine.boundingBox();
    expect(opBox).not.toBeNull();
    const startX = opBox!.x + opBox!.width / 2;
    const startY = opBox!.y + opBox!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 80, startY, { steps: 6 });
    await page.mouse.up();
    const opBoxAfter = await openingLine.boundingBox();
    expect(opBoxAfter).not.toBeNull();
    expect(opBoxAfter!.x).toBeGreaterThan(opBox!.x + 20);

    // 5. Save draft version and reload page to verify persistence
    await page.getByRole("button", { name: "Save changes" }).click();
    await expectToast(page, /Saved as draft v2/i);

    await page.reload();
    await expect(page.getByText("10.5 × 10 m", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("105.00 m²")).toBeVisible();
    await expect(page.getByText(/Openings \(1\)/)).toBeVisible();
    await expect(page.getByText(/inward right/i)).toBeVisible();
  });
});
