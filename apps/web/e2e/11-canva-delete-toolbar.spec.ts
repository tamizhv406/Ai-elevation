import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("Canva Delete, Floating 3D Mini-Toolbar, Lock & Clear Facade", () => {
  test("displays floating 3D toolbar, duplicates, protects locked elements on Delete, deletes unlocked with Undo toast, clears facade & persists", async ({ page }) => {
    await login(page, USERS.designer);

    // 1. Create a 1-floor project, confirm structure, generate 1 elevation, and open 3D Studio
    await page.goto("/projects/new");
    const projectName = `E2E Canva Toolbar ${Date.now()}`;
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

    // Frame Front view cleanly so projected 3D toolbar stays inside viewport
    await page.getByRole("button", { name: "Front", exact: true }).click();
    await page.waitForTimeout(450);

    // 2. Place & select Vertical fins from Architectural Front Symbols
    await page.getByRole("tab", { name: "Elements" }).click();
    const picker = page.getByTestId("architectural-symbol-picker");
    await expect(picker).toBeVisible();

    const headerCounter = page.getByText(/^Modular facade elements \(\d+\/\d+\)$/);
    const readCount = async () => {
      const txt = await headerCounter.textContent();
      const match = txt?.match(/\((\d+)\/(\d+)\)/);
      return match ? Number(match[1]) : 0;
    };
    const countBeforePlace = await readCount();

    await picker.getByRole("button", { name: "Vertical fins" }).click();
    await expect.poll(readCount).toBe(countBeforePlace + 1);

    // 3. Verify Floating 3D Mini-Toolbar appears directly over selected element
    const toolbar = page.getByTestId("floating-3d-toolbar");
    await expect(toolbar).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("gizmo-handles-meta")).toHaveCount(1);

    // 4. Click Duplicate on floating toolbar -> element count increases by 1
    await toolbar.getByRole("button", { name: "Duplicate element (Ctrl+D)" }).click();
    await expect.poll(readCount).toBe(countBeforePlace + 2);

    // 5. Click Lock on floating toolbar and press Delete -> locked element is NOT deleted
    await toolbar.getByRole("button", { name: "Lock element" }).click();
    await expect(page.getByTestId("floating-toolbar-lock-badge")).toBeVisible();
    await expect(page.getByTestId("gizmo-handles-meta")).toHaveCount(0);

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("Delete");
    await expectToast(page, /Element is locked/i);
    expect(await readCount()).toBe(countBeforePlace + 2);

    // 6. Click Unlock and press Delete -> element is deleted & Undo toast appears
    await toolbar.getByRole("button", { name: "Unlock element" }).click();
    await expect(page.getByTestId("floating-toolbar-lock-badge")).toHaveCount(0);
    await expect(page.getByTestId("gizmo-handles-meta")).toHaveCount(1);

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("Delete");
    await expect.poll(readCount).toBe(countBeforePlace + 1);

    const undoToast = page.locator("[role=status]").filter({ hasText: /Deleted/i }).first();
    await expect(undoToast).toBeVisible();
    await undoToast.getByRole("button", { name: "Undo" }).click();
    await expect.poll(readCount).toBe(countBeforePlace + 2);

    // 6b. Test Right-Click Context Menu & Escape dismissal, then Drag-to-Trash + Undo
    const finRow = page.getByRole("button", { name: /Vertical fins · front/i }).first();
    await finRow.click();
    await canvas.scrollIntoViewIfNeeded();
    const moveHandle = page.locator('[data-testid="gizmo-handles-meta"] [data-gizmo-handle="move"]');
    await expect
      .poll(async () => Number((await moveHandle.getAttribute("data-client-x")) ?? "0"), { timeout: 5_000 })
      .toBeGreaterThan(0);
    const mx = Number(await moveHandle.getAttribute("data-client-x"));
    const my = Number(await moveHandle.getAttribute("data-client-y"));

    await page.mouse.click(mx, my, { button: "right" });
    const ctxMenu = page.getByTestId("element-context-menu");
    await expect(ctxMenu).toBeVisible();
    await expect(ctxMenu.getByRole("menuitem", { name: "Center on Wall" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(ctxMenu).toHaveCount(0);

    // Element stays selected after Escape closes the context menu; drag move handle into bottom Trash Drop Zone
    const dmx = mx;
    const dmy = my;

    await page.mouse.move(dmx, dmy);
    await page.mouse.down();
    await page.mouse.move(dmx, dmy + 24, { steps: 4 });
    const trashZone = page.getByTestId("trash-drop-zone");
    await expect(trashZone).toContainText("Drop here to delete");
    const trashBox = await trashZone.boundingBox();
    expect(trashBox).not.toBeNull();
    await page.mouse.move(trashBox!.x + trashBox!.width / 2, trashBox!.y + trashBox!.height / 2, { steps: 10 });
    await expect(trashZone).toContainText("Release to delete");
    await page.mouse.up();
    await expect.poll(readCount).toBe(countBeforePlace + 1);
    const trashUndoToast = page.locator("[role=status]").filter({ hasText: /Deleted/i }).first();
    await expect(trashUndoToast).toBeVisible();
    await trashUndoToast.getByRole("button", { name: "Undo" }).click();
    await expect.poll(readCount).toBe(countBeforePlace + 2);

    // 7. Test Clear Facade scoped to Front -> inline confirmation -> 1-step Undo restores all
    await page.getByLabel("Filter elements by facade").selectOption("front");
    const frontCountBeforeClear = await readCount();
    expect(frontCountBeforeClear).toBeGreaterThanOrEqual(2);

    await page.getByTestId("clear-facade-btn").click();
    const popover = page.getByTestId("clear-facade-popover");
    await expect(popover).toBeVisible();
    await popover.getByRole("button", { name: "Clear", exact: true }).click();
    await expect.poll(readCount).toBe(0);

    // Undo restores all cleared front elements at once
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("Control+z");
    await expect.poll(readCount).toBe(frontCountBeforeClear);

    // 8. Save version, reload & verify persistence with zero console/WebGL errors
    await page.getByRole("button", { name: "Save version" }).click();
    const saveDialog = page.getByRole("dialog", { name: "Save new version" });
    await expect(saveDialog).toBeVisible();
    await saveDialog.getByLabel("What changed?").fill("E2E Canva toolbar, duplicate, lock & clear facade");
    await saveDialog.getByRole("button", { name: "Save version" }).click();
    await expectToast(page, /Saved version \d+/);

    await page.reload();
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    await page.getByRole("tab", { name: "Elements" }).click();
    await page.getByLabel("Filter elements by facade").selectOption("front");
    await expect.poll(readCount).toBe(frontCountBeforeClear);
  });
});
