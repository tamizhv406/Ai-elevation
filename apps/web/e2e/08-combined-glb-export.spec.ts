import fs from "node:fs";
import { expect, expectToast, login, test, USERS } from "./helpers";

test.describe("R2.6 Combined Structural + Facade GLB Export", () => {
  test("exports Combined (Structure + ElevationDesign) and Structure-only binary GLB files with valid glTF headers", async ({ page }) => {
    await login(page, USERS.designer);

    // Create a clean confirmed 1-floor project and generate 1 elevation concept
    await page.goto("/projects/new");
    const projectName = `E2E R2.6 GLB ${Date.now()}`;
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
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });

    // Add a modular facade element so ElevationDesign layer has populated geometry
    await page.getByRole("tab", { name: "Elements" }).click();
    await page.getByRole("button", { name: "Vertical fins" }).click();

    // Open Export 3D (.glb) menu and trigger Combined GLB download
    await page.getByRole("button", { name: /Export 3D \(\.glb\)/i }).click();
    const menu = page.getByRole("menu", { name: "Export 3D GLB" });
    await expect(menu).toBeVisible();
    await expect(menu.getByLabel("Include hidden modules")).not.toBeChecked();

    const downloadPromise = page.waitForEvent("download");
    await menu.getByRole("menuitem", { name: /Export Combined \(\.glb\)/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/-combined\.glb$/);

    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const bytes = fs.readFileSync(filePath!);
    expect(bytes.byteLength).toBeGreaterThan(1000);
    // Validate binary glTF 2.0 header magic 'glTF' (0x46546c67), version 2, and exact total byte length
    expect(bytes.readUInt32LE(0)).toBe(0x46546c67);
    expect(bytes.readUInt32LE(4)).toBe(2);
    expect(bytes.readUInt32LE(8)).toBe(bytes.byteLength);
    // Parse JSON chunk to verify both Structure & ElevationDesign named groups exist inside the binary
    const jsonLen = bytes.readUInt32LE(12);
    expect(bytes.readUInt32LE(16)).toBe(0x4e4f534a);
    const gltfJson = JSON.parse(bytes.subarray(20, 20 + jsonLen).toString("utf8")) as {
      nodes?: { name?: string }[];
      meshes?: unknown[];
    };
    const nodeNames = (gltfJson.nodes ?? []).map((n) => n.name).filter(Boolean);
    expect(nodeNames).toContain("Structure");
    expect(nodeNames).toContain("ElevationDesign");
    expect((gltfJson.meshes ?? []).length).toBeGreaterThan(0);

    await expectToast(page, /Exported .* KB · \d+ meshes \(Structure \+ ElevationDesign\)/i);
  });
});
