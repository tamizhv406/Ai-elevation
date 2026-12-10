import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("R2.5 Modular Facade & Roof/Parapet Studio", () => {
  test("edits modular facade elements, roof profile & parapet style with live 3D, Undo/Redo, visibility toggle & reload persistence", async ({ page }) => {
    await login(page, USERS.designer);

    // Create a clean confirmed 1-floor project and generate 1 elevation concept
    await page.goto("/projects/new");
    const projectName = `E2E R2.5 Facade ${Date.now()}`;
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

    // Open the generated elevation studio
    await page.getByRole("link", { name: /Open in 3D Studio/i }).click();
    await expect(page).toHaveURL(/\/elevations\/[^/?#]+/);
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const urlMatch = page.url().match(/\/elevations\/([^/?#]+)/);
    expect(urlMatch).not.toBeNull();
    const elevationId = urlMatch![1];

    // 1. Switch to Roof & Parapet Studio tab and configure gable roof + louvered parapet
    await page.getByRole("tab", { name: "Roof & Parapet" }).click();
    const roofGroup = page.getByRole("group", { name: "Roof profile" });
    await expect(roofGroup).toBeVisible();
    await roofGroup.getByRole("button", { name: "gable" }).click();
    await page.getByLabel("Roof pitch degrees").fill("28");
    await page.getByLabel("Roof overhang metres").fill("0.8");
    await page.locator("#roof_mat_sel").selectOption("roof_clay_mangalore");
    await page.locator("#parapet_style_sel").selectOption("louvered");
    await page.getByLabel("Parapet height metres").fill("0.95");
    await expect(page.locator("canvas").first()).toBeVisible();

    // 2. Switch to Elements tab, add Vertical fins, adjust rotation, toggle visibility & Undo/Redo
    await page.getByRole("tab", { name: "Elements" }).click();
    await page.getByRole("button", { name: "Vertical fins" }).click();
    await expect(page.locator("#el_rot_slider")).toBeVisible();
    await page.locator("#el_rot_slider").fill("30");

    // Eye visibility toggle preserves element in list while hiding/showing in 3D
    const hideBtn = page.getByRole("button", { name: "Hide Vertical fins" }).first();
    await expect(hideBtn).toBeVisible();
    await hideBtn.click();
    const showBtn = page.getByRole("button", { name: "Show Vertical fins" }).first();
    await expect(showBtn).toBeVisible();
    await showBtn.click();

    // Undo / Redo checks
    await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
    await expect(showBtn).toBeVisible();
    await page.getByRole("button", { name: "Redo (Ctrl+Shift+Z)" }).click();
    await expect(page.getByRole("button", { name: "Hide Vertical fins" }).first()).toBeVisible();

    // 3. Save a new ElevationVersion and verify reload persistence
    await page.getByRole("button", { name: "Save version" }).click();
    const dialog = page.getByRole("dialog", { name: "Save new version" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("What changed?").fill("E2E R2.5 gable roof, louvered parapet, vertical fins");
    await dialog.getByRole("button", { name: "Save version" }).click();
    await expectToast(page, /Saved version \d+/);

    await page.reload();
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("tab", { name: "Details" }).click();
    await expect(page.getByText(/gable \(28°\)/)).toBeVisible();
    await expect(page.getByText(/louvered \(0\.95 m\)/)).toBeVisible();

    // 4. Verify backend HomeScene separation: sealed Structure roof.type stays flat while ElevationDesign has gable override
    const res = await page.request.get(`/api/elevations/${elevationId}/home-scene`);
    expect(res.ok()).toBeTruthy();
    const scene = await res.json();
    expect(scene.schema_version).toBe("1.0");
    expect(scene.roof.type).toBe("flat");
    expect(scene.elevation_design?.roof_override?.profile).toBe("gable");
    expect(scene.elevation_design?.parapet_config?.style).toBe("louvered");
  });
});
