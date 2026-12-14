import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("Live QA polish: showcase seed, WebGL budget, modal footer, Studio AI badge & layout", () => {
  test("demo designer sees seeded showcase projects, <= 1 WebGL canvas on /elevations, non-overlapping badges, Studio AI · Instant & 8 visible tabs", async ({ page }) => {
    const serverErrors: string[] = [];
    page.on("response", (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    await login(page, USERS.designer);

    // 1. Dashboard & Projects list show the seeded Indian showcase projects
    await page.goto("/projects");

    // Filter dropdowns sit side-by-side on desktop
    const statusBox = await page.getByLabel("Filter by status").boundingBox();
    const sortBox = await page.getByLabel("Sort projects").boundingBox();
    expect(statusBox && sortBox).toBeTruthy();
    expect(Math.abs(statusBox!.y - sortBox!.y)).toBeLessThan(10);

    await page.getByLabel("Search projects").fill("Kochi");
    await expect(page).toHaveURL(/q=Kochi/);
    const kochiLink = page.getByRole("link", { name: /Kochi Tropical Duplex — G\+1/ }).first();
    await expect(kochiLink).toBeVisible();

    await page.getByLabel("Search projects").fill("Chennai");
    await expect(page).toHaveURL(/q=Chennai/);
    const chennaiLink = page.getByRole("link", { name: /Suresh 2-BHK Modern Villa — Chennai/ }).first();
    await expect(chennaiLink).toBeVisible();

    // 2. Open Chennai Villa Elevations -> assert <= 1 WebGL canvas & 6 lightweight 2D card previews
    await chennaiLink.click();
    await expect(page).toHaveURL(/\/projects\/[^/]+/);
    await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Elevations" }).click();
    await expect(page.getByRole("checkbox", { name: "Compare" })).toHaveCount(6);
    await expect(page.getByTestId("elevation-card-2d-preview")).toHaveCount(6);
    const canvasCount = await page.locator("canvas").count();
    expect(canvasCount).toBeLessThanOrEqual(1);

    // Check first card badges do not overlap
    const firstCardHeader = page.locator('[data-testid="elevation-card-2d-preview"]').first().locator("..").locator("..");
    const badges = firstCardHeader.locator("span.rounded-full");
    const badgeCount = await badges.count();
    if (badgeCount >= 2) {
      const b0 = await badges.nth(0).boundingBox();
      const b1 = await badges.nth(1).boundingBox();
      if (b0 && b1 && Math.abs(b0.y - b1.y) < 10) {
        expect(b0.x + b0.width).toBeLessThanOrEqual(b1.x + 1);
      }
    }

    // 3. Open 3D Studio -> verify all 8 right-panel tabs readable, Photoreal Render enabled, and Studio AI · Instant badge
    await page.getByRole("link", { name: /Open in 3D Studio/i }).click();
    await expect(page).toHaveURL(/\/elevations\/[^/?#]+/);
    const inspectorTabs = page.getByRole("tablist", { name: "Studio inspector tabs" });
    await expect(inspectorTabs).toBeVisible();
    await expect(inspectorTabs.getByRole("tab", { name: "Advisor" })).toBeVisible();
    const hasHorizOverflow = await inspectorTabs.evaluate((el) => el.scrollWidth > el.clientWidth + 2);
    expect(hasHorizOverflow).toBe(false);

    const photorealBtn = page.getByRole("button", { name: "Photoreal Render" });
    await expect(photorealBtn).toBeEnabled({ timeout: 20_000 });

    const copilotBar = page.getByTestId("ai-copilot-bar");
    await copilotBar.getByRole("button", { name: "Kerala Tropical" }).click();
    const proposalCard = page.getByTestId("ai-proposal-card");
    await expect(proposalCard).toBeVisible({ timeout: 15_000 });
    await expect(proposalCard.getByText("Studio AI · Instant")).toBeVisible();
    await proposalCard.getByRole("button", { name: "Discard" }).click();

    // 4. Open Kochi Tropical Duplex (no customer assigned) -> verify both Share with customer buttons match disabled state
    await page.goto("/projects");
    await page.getByLabel("Search projects").fill("Kochi");
    await expect(page).toHaveURL(/q=Kochi/);
    await page.getByRole("link", { name: /Kochi Tropical Duplex — G\+1/ }).first().click();
    await expect(page).toHaveURL(/\/projects\/[^/]+/);
    await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Elevations" }).click();
    await page.getByRole("link", { name: /Edit in 3D/i }).first().click();
    const shareButtons = page.getByRole("button", { name: "Share with customer" });
    await expect(shareButtons).toHaveCount(2);
    await expect(shareButtons.nth(0)).toBeDisabled();
    await expect(shareButtons.nth(1)).toBeDisabled();

    // 5. Create a preliminary (unconfirmed) structure project and verify Generate concepts modal checkbox is visible without scrolling
    await page.goto("/projects/new");
    await page.getByLabel("Project name").fill(`E2E Prelim Modal ${Date.now()}`);
    await page.getByLabel("Number of floors").fill("1");
    await page.getByLabel("Building front width").fill("9");
    await page.getByLabel("Building depth").fill("10");
    await page.getByRole("button", { name: "Create project" }).click();
    await expectToast(page, "Project created");

    await page.getByRole("link", { name: "Structure" }).first().click();
    await page.getByRole("button", { name: "Start from project dimensions" }).click();
    await expect(page.getByRole("row", { name: /Front width/ })).toBeVisible();
    await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: "Elevations" }).click();

    await page.getByRole("button", { name: "Generate concepts" }).first().click();
    const genDialog = page.getByRole("dialog", { name: "Generate elevation concepts" });
    await expect(genDialog).toBeVisible();
    const prelimBar = genDialog.getByTestId("preliminary-confirmation-bar");
    await expect(prelimBar).toBeVisible();
    const barBox = await prelimBar.boundingBox();
    const vp = page.viewportSize()!;
    expect(barBox).not.toBeNull();
    expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(vp.height);

    const genBtn = genDialog.getByRole("button", { name: /Generate 6 concepts/i });
    await expect(genBtn).toBeDisabled();
    await expect(genDialog.getByTestId("generate-disabled-hint")).toBeVisible();
    await prelimBar.getByRole("checkbox").check();
    await expect(genBtn).toBeEnabled();

    expect(serverErrors).toEqual([]);
  });
});
