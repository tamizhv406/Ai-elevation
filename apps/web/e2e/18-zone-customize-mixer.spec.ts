import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("Zone Customize tab and Style Mixer", () => {
  test("designer can preview and apply zone presets, undo, and mix another design", async ({ page }) => {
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
    await page.getByRole("link", { name: /Open in 3D Studio/i }).first().click();
    await expect(page).toHaveURL(/\/elevations\/[^/?#]+/);

    // Inspector tabs must wrap cleanly with zero horizontal clipping even with Customize tab added
    const inspectorTabs = page.getByRole("tablist", { name: "Studio inspector tabs" });
    await expect(inspectorTabs).toBeVisible();
    await expect(inspectorTabs.getByRole("tab", { name: "Advisor" })).toBeVisible();
    await expect(inspectorTabs.getByRole("tab", { name: "Customize" })).toBeVisible();
    const overflow = await inspectorTabs.evaluate((el) => el.scrollWidth > el.clientWidth + 2);
    expect(overflow).toBe(false);

    // Open Customize tab -> pick Roof zone -> preview -> Apply -> Undo
    await inspectorTabs.getByRole("tab", { name: "Customize" }).click();
    const panel = page.getByTestId("customize-zone-panel");
    await expect(panel).toBeVisible({ timeout: 15_000 });

    const zoneTablist = panel.getByRole("tablist", { name: "Architecture zones" });
    await expect(zoneTablist.getByRole("tab", { name: "Ground Floor" })).toBeVisible();
    await expect(zoneTablist.getByRole("tab", { name: "Balcony" })).toBeVisible();
    await zoneTablist.getByRole("tab", { name: "Roof" }).click();

    const mangaloreCard = panel.getByTestId("zone-option-roof_mangalore_gable");
    await expect(mangaloreCard).toBeVisible();
    await mangaloreCard.click();
    await expect(panel.getByText(/Previewing:.*Sloped Mangalore Terracotta Gable/)).toBeVisible();

    await panel.getByRole("button", { name: /^Apply$/ }).click();
    await expectToast(page, /Applied Sloped Mangalore Terracotta Gable/);

    // Undo restores previous version cleanly
    await panel.getByRole("button", { name: /^Undo$/ }).click();
    await expectToast(page, /Reverted last zone change/);

    // Mix with another design flow
    await panel.getByRole("button", { name: /Mix with another design/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Donor design")).toBeVisible();

    const compareGroup = dialog.getByRole("group", { name: "Before and After preview toggle" });
    await compareGroup.getByRole("button", { name: "Before" }).click();
    await compareGroup.getByRole("button", { name: "After" }).click();

    await dialog.getByRole("button", { name: /Save as new version/i }).click();
    await expect(page.getByText(/Mixed zones from|Saved v/i).first()).toBeVisible({ timeout: 15_000 });

    expect(serverErrors).toEqual([]);
  });
});
