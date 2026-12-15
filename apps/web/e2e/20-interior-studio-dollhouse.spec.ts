import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("Inside / Interior 3D Studio dollhouse mode", () => {
  test("designer can toggle Outside <-> Inside, filter floors, customize room finishes, add & rotate furniture, and save", async ({ page }) => {
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    await login(page, USERS.designer);
    await page.goto("/projects");
    await page.getByLabel("Search projects").fill("Chennai");
    const chennaiLink = page.getByRole("link", { name: /Suresh 2-BHK Modern Villa — Chennai/ }).first();
    await expect(chennaiLink).toBeVisible();
    await chennaiLink.click();

    await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Elevations" }).click();
    await page.getByRole("link", { name: /Open in 3D Studio/i }).first().click();
    await expect(page).toHaveURL(/\/elevations\/[^/?#]+/);

    const viewToggle = page.getByTestId("studio-view-mode-toggle");
    await expect(viewToggle).toBeVisible();
    await viewToggle.getByTestId("studio-view-inside").click();

    const panel = page.getByTestId("interior-studio-panel");
    await expect(panel).toBeVisible({ timeout: 15_000 });

    const floorSelector = page.getByTestId("interior-floor-selector");
    await expect(floorSelector).toBeVisible();
    await floorSelector.getByRole("button", { name: "Ground Floor" }).click();
    await floorSelector.getByRole("button", { name: "All Floors" }).click();

    // Update flooring swatch in active room
    const athangudi = panel.getByTestId("floor-swatch-int_floor_athangudi");
    await expect(athangudi).toBeVisible();
    await athangudi.click();

    // Place a furniture symbol into the room and verify contextual toolbar
    const sofaCard = panel.getByTestId("interior-symbol-sofa_l_shape");
    await expect(sofaCard).toBeVisible();
    await sofaCard.click();

    const ctxBar = page.getByTestId("interior-contextual-edit-bar");
    await expect(ctxBar).toBeVisible();
    await ctxBar.getByRole("button", { name: "+90°" }).click();

    // Save interior design
    const saveBtn = panel.getByTestId("save-interior-btn");
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();
    await expectToast(page, /Saved interior design/);

    // AI Furnish All Rooms preset
    const furnishBtn = panel.getByTestId("ai-furnish-warm-modern-indian");
    await expect(furnishBtn).toBeVisible();
    await furnishBtn.click();
    await expect(page.getByText(/Furnished .* with Warm Modern Indian|Warm Modern Indian/i).first()).toBeVisible({ timeout: 15_000 });

    // Switch back to Outside without losing exterior dock
    await viewToggle.getByTestId("studio-view-outside").click();
    await expect(page.getByRole("button", { name: /\+ Add Design/i })).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
  });
});
