import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("Canva-Style Visual Image Previews for Architectural Symbols", () => {
  test("renders crisp symbol image thumbnails in Grid/List views, filters cleanly, shows preview image in drag ghost & drops onto 3D facade", async ({ page }) => {
    await login(page, USERS.designer);

    // 1. Create confirmed 1-floor house & generate 1 elevation
    await page.goto("/projects/new");
    const projectName = `E2E Visual Symbols ${Date.now()}`;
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

    // Switch to Front view cleanly for drop test later
    await page.getByRole("button", { name: "Front", exact: true }).click();
    await page.waitForTimeout(450);

    // 2. Open Elements tab and assert all 22 visual symbol thumbnails load with naturalWidth > 0
    await page.getByRole("tab", { name: "Elements" }).click();
    const picker = page.getByTestId("architectural-symbol-picker");
    await expect(picker).toBeVisible();

    const imgs = picker.locator("img");
    await expect(imgs).toHaveCount(22, { timeout: 15_000 });
    await expect
      .poll(async () => {
        return imgs.evaluateAll((els) => els.every((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0));
      }, { timeout: 15_000 })
      .toBe(true);

    // 3. Test Grid / List view toggle
    await picker.getByRole("button", { name: "List view" }).click();
    await expect(picker.getByRole("button", { name: "List view" })).toHaveAttribute("aria-pressed", "true");
    await expect(picker.locator("img").first()).toBeVisible();

    await picker.getByRole("button", { name: "Grid view" }).click();
    await expect(picker.getByRole("button", { name: "Grid view" })).toHaveAttribute("aria-pressed", "true");

    // 4. Filter by Frames & Portals -> initiate pointer drag & verify drag ghost displays preview <img> -> drop on facade
    await picker.getByRole("button", { name: "Frames & Portals" }).click();
    const archBtn = picker.locator('[data-symbol-id="arched_portal"]');
    await expect(archBtn).toBeVisible();
    await archBtn.scrollIntoViewIfNeeded();

    const cardBox = await archBtn.boundingBox();
    const canvasBox = await canvas.boundingBox();
    expect(cardBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();

    const startX = cardBox!.x + cardBox!.width / 2;
    const startY = cardBox!.y + cardBox!.height / 2;
    const dropX = canvasBox!.x + canvasBox!.width * 0.5;
    const dropY = canvasBox!.y + canvasBox!.height * 0.5;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 20, startY, { steps: 4 });

    const ghost = page.getByTestId("symbol-drag-ghost");
    await expect(ghost).toBeVisible();
    const ghostImg = ghost.locator("img");
    await expect(ghostImg).toBeVisible();
    expect(await ghostImg.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

    await page.mouse.move(dropX, dropY, { steps: 14 });
    await expect(page.getByTestId("symbol-drag-ghost-status")).toContainText(/Front/i);
    await page.mouse.up();
    await expect(ghost).toHaveCount(0);

    await expect(page.locator("#el_width")).toBeVisible();
  });
});
