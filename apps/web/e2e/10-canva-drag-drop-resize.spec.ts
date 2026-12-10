import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("Canva Drag & Drop, Direct 3D Resize & Expanded Symbol Library", () => {
  test("filters/searches symbols, drags onto 3D facade with floating ghost, resizes via 3D handle, undoes with Ctrl+Z, saves & persists", async ({ page }) => {
    await login(page, USERS.designer);

    // 1. Create confirmed 1-floor house & generate 1 elevation
    await page.goto("/projects/new");
    const projectName = `E2E Canva DnD ${Date.now()}`;
    await page.getByLabel("Project name").fill(projectName);
    await page.getByLabel("Number of floors").fill("1");
    await page.getByLabel("Building front width").fill("8");
    await page.getByLabel("Building depth").fill("10");
    await page.getByRole("button", { name: "Create project" }).click();
    await expectToast(page, "Project created");

    await page.getByRole("link", { name: "Structure" }).first().click();
    await page.getByRole("button", { name: "Start from project dimensions" }).click();
    await page.getByRole("button", { name: "Confirm all floor heights" }).click();
    await page.getByRole("button", { name: "Confirm structure" }).first().click();
    await expectToast(page, /Structure v\d+ confirmed/);

    await page.getByRole("link", { name: "Generate elevations" }).first().click();
    await page.getByRole("button", { name: "Generate concepts" }).first().click();
    const genDialog = page.getByRole("dialog", { name: "Generate elevation concepts" });
    await expect(genDialog).toBeVisible();
    await genDialog.locator("#g_count").selectOption("1");
    await genDialog.getByRole("button", { name: /Generate 1 concept/i }).click();
    await expectToast(page, /concepts? generated/i);

    await page.getByRole("link", { name: /Open in 3D Studio/i }).click();
    await expect(page).toHaveURL(/\/elevations\/[^/?#]+/);
    const canvas = page.locator("canvas").first();
    await expect(canvas).toBeVisible({ timeout: 30_000 });

    // 2. Switch camera cleanly to Front view so the front facade faces us directly
    await page.getByRole("button", { name: "Front", exact: true }).click();
    await page.waitForTimeout(480);

    // 3. Elements tab -> Category filter + Search -> Find Arched Entry Portal
    await page.getByRole("tab", { name: "Elements" }).click();
    await expect(page.getByLabel("How to edit facade elements")).toContainText("Hold Shift to keep its proportions");
    const picker = page.getByTestId("architectural-symbol-picker");
    await expect(picker).toBeVisible();

    await picker.getByRole("button", { name: "Frames & Portals" }).click();
    await picker.getByLabel("Search architectural symbols").fill("Arched");
    const archBtn = picker.locator('[data-symbol-id="arched_portal"]');
    await expect(archBtn).toBeVisible();
    await archBtn.scrollIntoViewIfNeeded();

    const cardBox = await archBtn.boundingBox();
    const canvasBox = await canvas.boundingBox();
    expect(cardBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();

    // 4. Perform real pointer drag & drop from symbol card onto 3D building facade
    const startX = cardBox!.x + cardBox!.width / 2;
    const startY = cardBox!.y + cardBox!.height / 2;
    const dropX = canvasBox!.x + canvasBox!.width * 0.5;
    const dropY = canvasBox!.y + canvasBox!.height * 0.5;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    // Move > 5px to initiate active drag mode
    await page.mouse.move(startX - 18, startY, { steps: 4 });
    const ghost = page.getByTestId("symbol-drag-ghost");
    await expect(ghost).toBeVisible();
    // Drag onto center of 3D front facade
    await page.mouse.move(dropX, dropY, { steps: 14 });
    await expect(page.getByTestId("symbol-drag-ghost-status")).toContainText(/Front/i);
    await page.mouse.up();
    await expect(ghost).toHaveCount(0);

    // Inspector should immediately open for the dropped Arched Entry Portal
    const widthInput = page.locator("#el_width");
    await expect(widthInput).toBeVisible();
    const origWidth = parseFloat(await widthInput.inputValue());
    expect(origWidth).toBeGreaterThan(0.5);

    // 5. Locate projected 3D 'e' (right) handle and drag outward to resize width live
    const eastHandle = page.locator('[data-testid="gizmo-handles-meta"] [data-gizmo-handle="e"]');
    await expect
      .poll(async () => Number((await eastHandle.getAttribute("data-client-x")) ?? "0"), { timeout: 5_000 })
      .toBeGreaterThan(0);

    const hx = Number(await eastHandle.getAttribute("data-client-x"));
    const hy = Number(await eastHandle.getAttribute("data-client-y"));

    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx + 52, hy, { steps: 10 });
    await expect(page.getByTestId("gizmo-live-hud")).toBeVisible();
    await page.mouse.up();

    const resizedWidth = parseFloat(await widthInput.inputValue());
    expect(resizedWidth).toBeGreaterThan(origWidth + 0.1);

    // 6. Ctrl+Z single-step Undo restores exact pre-resize width
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("Control+z");
    await expect.poll(async () => parseFloat(await widthInput.inputValue())).toBeCloseTo(origWidth, 2);

    // Redo restores resized width before saving
    await page.getByRole("button", { name: "Redo (Ctrl+Shift+Z)" }).click();
    await expect.poll(async () => parseFloat(await widthInput.inputValue())).toBeCloseTo(resizedWidth, 2);

    // 7. Save version, reload page & verify persistence
    await page.getByRole("button", { name: "Save version" }).click();
    const dialog = page.getByRole("dialog", { name: "Save new version" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("What changed?").fill("E2E Canva DnD Arched Portal + 3D Resize");
    await dialog.getByRole("button", { name: "Save version" }).click();
    await expectToast(page, /Saved version \d+/);

    await page.reload();
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    await page.getByRole("tab", { name: "Elements" }).click();
    const portalItem = page.getByRole("button", { name: /Arched Entry Portal/i }).first();
    await expect(portalItem).toBeVisible();
    await portalItem.click();
    await expect(widthInput).toHaveValue(String(resizedWidth));
  });
});
