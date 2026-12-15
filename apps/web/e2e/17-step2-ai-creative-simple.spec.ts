import { expect, expectToast, fixture, login, test, USERS } from "./helpers";

test.describe("Step 2: Tap-to-Fix Photo Overlay, Bold Architectural Copilot, Indian Symbols & Simple Mode", () => {
  test("photo overlay editing & structure re-sync, Simple Mode 1-tap makeover, Bold Copilot & Indian exterior symbols", async ({ page }) => {
    const serverErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on("response", (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error" && /Error creating WebGL context/i.test(msg.text())) {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await login(page, USERS.designer);

    // 1. Open Chennai showcase villa -> Building Inputs -> upload a building photo -> test Tap-to-Fix Photo Overlay
    await page.goto("/projects");
    await page.getByLabel("Search projects").fill("Chennai");
    await expect(page).toHaveURL(/q=Chennai/);
    await page.getByRole("link", { name: /Suresh 2-BHK Modern Villa — Chennai/ }).first().click();
    await expect(page).toHaveURL(/\/projects\/[^/]+/);

    await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Building inputs" }).click();
    await expect(page).toHaveURL(/\/inputs/);

    await page.getByRole("button", { name: /Max 20 MB per file/i }).locator("input[type=file]").setInputFiles(fixture("front.jpg"));
    await expectToast(page, /uploaded/i);

    const overlay = page.getByTestId("photo-detection-overlay");
    await expect(overlay).toBeVisible({ timeout: 20_000 });
    await expect(overlay.getByTestId("photo-engine-badge")).toContainText(/OpenCV v6|SegFormer-B0/i);
    await expect(overlay.getByTestId("photo-confidence-badge")).toContainText(/Confidence: (High|Medium|Low) · about ±\d+%/);
    await expect(overlay.getByText("Depth (front to back): not available from this photo")).toBeVisible();
    await overlay.getByLabel("Scale reference type").selectOption("facade_width");
    await overlay.getByLabel("Real size in metres").fill("10.5");
    await overlay.getByRole("button", { name: "Recalculate" }).click();
    await expect(overlay.getByTestId("photo-live-dimensions")).toContainText("10.5 m");
    await overlay.getByRole("button", { name: "+ Add Window" }).click();
    await overlay.getByRole("button", { name: "+ Add Door" }).click();
    await overlay.getByRole("button", { name: "Re-Sync 3D Structure" }).click();
    await expectToast(page, /Re-synced 3D structure/i);

    // 1b. Surface Photo & Structure Editing button on /structure top toolbar
    await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Structure" }).click();
    await expect(page).toHaveURL(/\/structure/);
    const editBoxesBtn = page.getByRole("button", { name: "Edit Photo Boxes (Tap-to-Fix)" });
    await expect(editBoxesBtn).toBeVisible();
    await editBoxesBtn.click();
    await expect(page.getByRole("dialog").getByTestId("photo-detection-overlay")).toBeVisible();
    await page.keyboard.press("Escape");

    // 2. Navigate to 3D Studio on Chennai Villa -> Simple Mode 1-tap makeover & Pro Studio undo preservation
    await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Elevations" }).click();
    await page.getByRole("link", { name: /Open in 3D Studio/i }).click();
    await expect(page).toHaveURL(/\/elevations\/[^/?#]+/);

    // Main Quick-Edit Dock visible above 3D canvas in both modes
    const quickDock = page.getByTestId("main-quick-edit-dock");
    await expect(quickDock).toBeVisible();
    await quickDock.getByRole("button", { name: "Terracotta accent" }).click();
    await quickDock.getByRole("button", { name: "Quick atmosphere: Golden Hour" }).click();
    await expect(quickDock.getByRole("button", { name: "Quick atmosphere: Golden Hour" })).toHaveAttribute("aria-pressed", "true");
    await quickDock.getByRole("button", { name: /Toggle roof profile/i }).click();

    const modeToggle = page.getByTestId("studio-mode-toggle");
    await expect(modeToggle).toBeVisible();
    await modeToggle.getByRole("button", { name: "Simple Mode" }).click();
    await expect(quickDock).toBeVisible();

    const simplePanel = page.getByTestId("simple-mode-panel");
    await expect(simplePanel).toBeVisible();
    await simplePanel.getByTestId("simple-preset-chettinad_heritage").click();
    await expectToast(page, /Chettinad Heritage/i);

    // Quick dock + Add Design focuses Symbol Picker and auto-switches to Pro Studio + Elements
    await quickDock.getByRole("button", { name: "+ Add Design" }).click();
    await expect(page.getByRole("button", { name: "Save version" })).toBeEnabled();

    // 3. Bold Architectural Copilot mode + Cantilevered Timber Villa chip
    const copilotBar = page.getByTestId("ai-copilot-bar");
    await copilotBar.getByRole("button", { name: "Bold Architectural" }).click();
    await copilotBar.getByRole("button", { name: "Cantilevered Timber Villa" }).click();
    await expect(copilotBar.getByTestId("ai-proposal-card")).toBeVisible({ timeout: 15_000 });
    await expect(copilotBar.getByText("Studio AI · Instant")).toBeVisible();
    await copilotBar.getByRole("button", { name: "Keep Changes" }).click();

    // 4. Verify expanded Indian exterior symbols + Contextual Edit Bar on selection
    await page.getByRole("tab", { name: "Elements" }).click();
    const picker = page.getByTestId("architectural-symbol-picker");
    await picker.getByLabel("Search architectural symbols").fill("Solar");
    const solarBtn = picker.locator('[data-symbol-id="rooftop_solar_array"]');
    await expect(solarBtn).toBeVisible();
    await solarBtn.click();
    await expect(page.locator("ul").getByText("Rooftop Solar Panel Array").first()).toBeVisible();

    const ctxBar = page.getByTestId("contextual-edit-bar");
    await expect(ctxBar).toBeVisible();
    await ctxBar.getByRole("button", { name: "Context rotate right 15 degrees" }).click();
    await ctxBar.getByRole("button", { name: "Context lock element" }).click();
    await expect(ctxBar.getByRole("button", { name: "Context remove item" })).toBeDisabled();

    expect(serverErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
