import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("Natural-Language AI Design Copilot (Prompt-to-3D Elevation)", () => {
  test("generates 3D elevation proposal from prompt, supports Hold-to-Compare, Keep Changes, Ctrl+Z Undo, quick chip & save/reload persistence", async ({ page }) => {
    await login(page, USERS.designer);

    // 1. Create a 1-floor project, confirm structure, generate 1 elevation, and open 3D Studio
    await page.goto("/projects/new");
    const projectName = `E2E AI Copilot ${Date.now()}`;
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

    const copilotBar = page.getByTestId("ai-copilot-bar");
    await expect(copilotBar).toBeVisible();

    // 2. Type natural-language prompt and click Generate
    const promptBox = copilotBar.getByLabel("AI Design Copilot prompt");
    await promptBox.fill("Kerala tropical front elevation with teak wood louvers, warm dusk lights and glass railing");
    await copilotBar.getByRole("button", { name: "Generate" }).click();

    // 3. Verify AI Proposal Card & change pills appear
    const proposalCard = page.getByTestId("ai-proposal-card");
    await expect(proposalCard).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("ai-proposal-changes")).toContainText(/Tropical|Wood|Glass|Dusk/i);
    // Dusk mood pill activated live
    await expect(page.getByRole("group", { name: "Lighting mood" }).getByRole("button", { name: "Dusk" })).toHaveAttribute("aria-pressed", "true");

    // 4. Test Hold to Compare (Before)
    const compareBtn = proposalCard.getByRole("button", { name: "Hold to Compare (Before)" });
    await compareBtn.dispatchEvent("pointerdown");
    await expect(proposalCard.getByText("Showing Before")).toBeVisible();
    await compareBtn.dispatchEvent("pointerup");
    await expect(proposalCard.getByText("Showing Before")).toHaveCount(0);

    // 5. Click Keep Changes -> commits 1 atomic Undo step
    await proposalCard.getByRole("button", { name: "Keep Changes" }).click();
    await expect(proposalCard).toHaveCount(0);
    await expectToast(page, /AI design applied/i);
    await expect(page.getByRole("button", { name: "Undo (Ctrl+Z)" })).toBeEnabled();
    await page.getByRole("tab", { name: "Elements" }).click();
    await expect(page.getByRole("button", { name: /Vertical fins/i }).first()).toBeVisible();

    // 6. Ctrl+Z reverts the entire AI pass cleanly in 1 step
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("button", { name: "Undo (Ctrl+Z)" })).toBeDisabled();

    // 7. Click quick chip "Indian Jaali & Sandstone" -> Keep Changes -> Save version -> Reload
    await copilotBar.getByRole("button", { name: "Indian Jaali & Sandstone" }).click();
    await expect(proposalCard).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("ai-proposal-changes")).toContainText(/Traditional Indian|Jaali/i);
    await proposalCard.getByRole("button", { name: "Keep Changes" }).click();
    await expect(proposalCard).toHaveCount(0);

    await page.getByRole("button", { name: "Save version" }).click();
    const saveDialog = page.getByRole("dialog", { name: "Save new version" });
    await expect(saveDialog).toBeVisible();
    await saveDialog.getByLabel("What changed?").fill("E2E AI Copilot Indian Jaali & Sandstone");
    await saveDialog.getByRole("button", { name: "Save version" }).click();
    await expectToast(page, /Saved version \d+/);

    await page.reload();
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    await page.getByRole("tab", { name: "Elements" }).click();
    await expect(page.getByRole("button", { name: /Jaali screen/i }).first()).toBeVisible();
  });
});
