import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("3D-Locked Photorealistic AI Render & Interactive Before/After Slider", () => {
  test("renders photoreal view from 3D camera, slides Before/After comparison, switches to Side-by-Side, downloads PNG & persists history", async ({ page }) => {
    await login(page, USERS.designer);

    // 1. Create a 1-floor project, confirm structure, generate 1 elevation, and open 3D Studio
    await page.goto("/projects/new");
    const projectName = `E2E Photoreal ${Date.now()}`;
    await page.getByLabel("Project name").fill(projectName);
    await page.getByLabel("Number of floors").fill("1");
    await page.getByLabel("Building front width").fill("9");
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

    // 2. Click Photoreal Render button -> Photorealistic Render Studio modal opens
    const photorealBtn = page.getByRole("button", { name: "Photoreal Render" });
    await expect(photorealBtn).toBeEnabled({ timeout: 15_000 });
    await photorealBtn.click();

    const modal = page.getByRole("dialog", { name: "Photorealistic Render Studio" });
    await expect(modal).toBeVisible();

    // 3. Choose Golden Hour + Tropical Garden and click Render Photoreal View
    await modal.getByRole("group", { name: "Photoreal lighting mood" }).getByRole("button", { name: "Golden Hour" }).click();
    await modal.getByRole("group", { name: "Environment backdrop" }).getByRole("button", { name: "Tropical Garden" }).click();
    await modal.getByRole("button", { name: "Render Photoreal View" }).click();
    await expectToast(page, "Photorealistic render ready");

    // 4. Verify Before and After images load with naturalWidth > 0
    const beforeImg = modal.getByTestId("photoreal-before-img");
    const afterImg = modal.getByTestId("photoreal-after-img");
    await expect(beforeImg).toBeVisible();
    await expect(afterImg).toBeVisible();
    await expect.poll(async () => beforeImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    await expect.poll(async () => afterImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

    // 5. Interact with Before/After slider handle and assert aria-valuenow updates
    const handle = modal.getByTestId("photoreal-split-handle");
    await expect(handle).toHaveAttribute("aria-valuenow", "50");
    await handle.focus();
    await page.keyboard.press("ArrowRight");
    await expect(handle).toHaveAttribute("aria-valuenow", "55");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(handle).toHaveAttribute("aria-valuenow", "54");

    const stageBox = await modal.getByTestId("photoreal-split-stage").boundingBox();
    expect(stageBox).not.toBeNull();
    const hBox = await handle.boundingBox();
    expect(hBox).not.toBeNull();
    await page.mouse.move(hBox!.x + hBox!.width / 2, hBox!.y + hBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(stageBox!.x + stageBox!.width * 0.75, hBox!.y + hBox!.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => Number(await handle.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(70);

    // 6. Switch to Side-by-Side mode
    await modal.getByRole("group", { name: "Photoreal view mode" }).getByRole("button", { name: "Side-by-Side" }).click();
    await expect(modal.getByTestId("photoreal-side-by-side")).toBeVisible();

    // 7. Trigger Download PNG
    const dlPromise = page.waitForEvent("download");
    await modal.getByRole("button", { name: "Download PNG" }).click();
    const dl = await dlPromise;
    expect(dl.suggestedFilename()).toMatch(/-photoreal-golden-hour\.png$/);

    // 8. Close & reopen to verify Render History persists
    await modal.getByRole("button", { name: "Close" }).click();
    await expect(modal).toHaveCount(0);

    await photorealBtn.click();
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId("photoreal-history-strip")).toContainText("Render History (1)");
  });
});
