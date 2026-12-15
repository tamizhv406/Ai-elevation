import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("2,000+ recipe library, preference filters, Like/Dislike & My Templates", () => {
  test("displays 2,000+ catalog, filters gallery, records feedback, saves template and applies across project", async ({ page }) => {
    const serverErrors: string[] = [];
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

    // 1. Recipe catalog banner reflects expanded 2,000+ count & style packs
    await expect(page.getByText(/2,?\d{3}\s+unique composition recipes/)).toBeVisible({ timeout: 15_000 });

    // 2. Filter bar & Like/Dislike buttons
    const filterBar = page.getByLabel("Gallery filters");
    await expect(filterBar).toBeVisible();
    await expect(filterBar.getByLabel("Sort concepts")).toBeVisible();

    const firstLikeBtn = page.getByRole("button", { name: "Like design" }).first();
    await expect(firstLikeBtn).toBeVisible();
    await firstLikeBtn.click();
    await expectToast(page, /Preference noted \(Liked\)/);

    // 3. Open 3D Studio -> Save as my template
    await page.getByRole("link", { name: /Open in 3D Studio/i }).first().click();
    await expect(page).toHaveURL(/\/elevations\/[^/?#]+/);

    await page.getByRole("button", { name: "Save as my template" }).click();
    const saveDialog = page.getByRole("dialog");
    await expect(saveDialog).toBeVisible();
    const tplName = `E2E Villa Template ${Date.now()}`;
    await saveDialog.getByLabel("Template name").fill(tplName);
    await saveDialog.getByRole("button", { name: "Save template" }).click();
    await expectToast(page, new RegExp(`Saved template “${tplName}”`));

    // 4. Return to Elevations -> My templates tab -> Apply to project cleanly
    await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Elevations" }).click();
    await page.getByRole("tab", { name: /My templates/ }).click();
    const templatesPanel = page.getByTestId("my-templates-panel");
    await expect(templatesPanel).toBeVisible();
    await expect(templatesPanel.getByText(tplName)).toBeVisible({ timeout: 15_000 });

    await templatesPanel.getByRole("button", { name: "Apply to project" }).first().click();
    await expect(templatesPanel.getByText(new RegExp(`Applied “${tplName}”`))).toBeVisible({ timeout: 15_000 });

    expect(serverErrors).toEqual([]);
  });
});
