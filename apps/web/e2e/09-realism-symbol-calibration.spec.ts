import { expect, expectToast, fixture, login, test, USERS } from "./helpers";

test.describe("Architectural 3D Realism, Visual Symbol Picker & Calibration UX", () => {
  test("switches lighting moods cleanly, places symbols from Architectural Front Symbols, and disables two-point calibration until two points are set", async ({ page }) => {
    await login(page, USERS.designer);

    // 1. Create a fresh 1-floor project, confirm structure, and generate 1 elevation concept
    await page.goto("/projects/new");
    const projectName = `E2E Realism ${Date.now()}`;
    await page.getByLabel("Project name").fill(projectName);
    await page.getByLabel("Number of floors").fill("1");
    await page.getByLabel("Building front width").fill("8");
    await page.getByLabel("Building depth").fill("10");
    await page.getByRole("button", { name: "Create project" }).click();
    await expectToast(page, "Project created");
    await expect(page).toHaveURL(/\/projects\/(?!new)[^/?#]+/);

    const projectUrl = page.url();
    const projectId = projectUrl.split("/projects/")[1].split(/[/?#]/)[0];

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

    // 2. Open Elevation Studio -> verify Daylight / Golden Hour / Dusk lighting moods
    await page.getByRole("link", { name: /Open in 3D Studio/i }).click();
    await expect(page).toHaveURL(/\/elevations\/[^/?#]+/);
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });

    const moodBar = page.getByRole("group", { name: "Lighting mood" });
    await expect(moodBar).toBeVisible();
    await moodBar.getByRole("button", { name: "Golden Hour" }).click();
    await expect(moodBar.getByRole("button", { name: "Golden Hour" })).toHaveAttribute("aria-pressed", "true");
    await moodBar.getByRole("button", { name: "Dusk" }).click();
    await expect(moodBar.getByRole("button", { name: "Dusk" })).toHaveAttribute("aria-pressed", "true");
    await moodBar.getByRole("button", { name: "Daylight" }).click();
    await expect(moodBar.getByRole("button", { name: "Daylight" })).toHaveAttribute("aria-pressed", "true");

    // 3. Elements tab -> Visual Architectural Front Symbols grid placement + Undo
    await page.getByRole("tab", { name: "Elements" }).click();
    await expect(page.getByText("Architectural Front Symbols")).toBeVisible();
    await page.getByRole("button", { name: "Vertical fins" }).click();
    await expect(page.locator("#el_rot_slider")).toBeVisible();

    await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
    await expect(page.locator("#el_rot_slider")).toHaveCount(0);

    // 4. Upload a 2D floor plan and verify two-point calibration stays disabled until two points are picked
    await page.goto(`/projects/${projectId}/inputs`);
    const card = (title: string) =>
      page
        .locator("div")
        .filter({ has: page.getByText(title, { exact: true }) })
        .filter({ has: page.locator("input[type=file]") })
        .last();
    await card("2D floor plans").locator("input[type=file]").setInputFiles(fixture("plan.png"));
    await expect(page.getByText("Analysed", { exact: true }).filter({ visible: true })).toHaveCount(1, { timeout: 60_000 });

    await page.goto(`/projects/${projectId}/structure`);
    const editNewBtn = page.getByRole("button", { name: "Edit as new version" });
    await expect(editNewBtn).toBeVisible();
    await editNewBtn.click();
    await page.getByRole("toolbar", { name: "2D footprint tools" }).getByRole("button", { name: "Calibrate scale" }).click();

    const applyTwoPtBtn = page.getByRole("button", { name: "Apply two-point calibration" });
    await expect(applyTwoPtBtn).toBeDisabled();
    await expect(page.getByTestId("two-point-calibration-hint")).toBeVisible();
  });
});
