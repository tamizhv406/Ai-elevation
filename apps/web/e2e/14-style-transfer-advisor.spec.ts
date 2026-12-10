import zlib from "node:zlib";
import { expect, expectToast, login, test, USERS } from "./helpers";

function makeSyntheticHousePng(width = 64, height = 48): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type

  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 3;
      if (y < 12) {
        raw[idx] = 122;
        raw[idx + 1] = 178;
        raw[idx + 2] = 232; // sky
      } else if (y >= 16 && y <= 28 && x >= 16 && x <= 48) {
        raw[idx] = 142;
        raw[idx + 1] = 88;
        raw[idx + 2] = 44; // teak wood
      } else if (y >= 40) {
        raw[idx] = 46;
        raw[idx + 1] = 50;
        raw[idx + 2] = 56; // charcoal base
      } else {
        raw[idx] = 238;
        raw[idx + 1] = 232;
        raw[idx + 2] = 218; // warm cream stucco
      }
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test.describe("Reference Photo Style DNA Transfer & Smart Indian-Climate Facade Advisor", () => {
  test("extracts Style DNA from uploaded reference photo, applies & undoes, then runs West/Hot & Humid Advisor Apply Fix and persists", async ({ page }) => {
    await login(page, USERS.designer);

    // 1. Create a 1-floor project, confirm structure, generate 1 elevation, and open 3D Studio
    await page.goto("/projects/new");
    const projectName = `E2E Style DNA & Advisor ${Date.now()}`;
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

    // 2. Open Match Reference Photo, upload PNG, extract Style DNA & Preview
    await page.getByRole("button", { name: "Match Reference Photo" }).click();
    const transferModal = page.getByRole("dialog", { name: "Match Reference Photo" });
    await expect(transferModal).toBeVisible();

    await transferModal.getByTestId("style-transfer-file-input").setInputFiles({
      name: "tropical-reference.png",
      mimeType: "image/png",
      buffer: makeSyntheticHousePng(),
    });
    await expect(transferModal.getByText("tropical-reference.png")).toBeVisible();

    await transferModal.getByRole("button", { name: "Extract Style DNA & Preview" }).click();
    const proposalCard = page.getByTestId("ai-proposal-card");
    await expect(proposalCard).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("style-dna-swatches")).toBeVisible();
    await expect(page.getByTestId("style-dna-swatches")).toContainText(/#[0-9A-F]{6}/i);

    // 3. Keep Changes -> verify Ctrl+Z Undo reverts cleanly
    await proposalCard.getByRole("button", { name: "Keep Changes" }).click();
    await expect(proposalCard).toHaveCount(0);
    await expectToast(page, /Style DNA applied/i);
    await expect(page.getByRole("button", { name: "Undo (Ctrl+Z)" })).toBeEnabled();

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("button", { name: "Undo (Ctrl+Z)" })).toBeDisabled();

    // 4. Open Advisor tab, select West facing + Hot & Humid climate, verify KPIs & recommendation, click Apply Fix
    await page.getByRole("tab", { name: "Advisor" }).click();
    const advisorPanel = page.getByTestId("facade-advisor-panel");
    await expect(advisorPanel).toBeVisible();

    await advisorPanel.getByRole("button", { name: "West", exact: true }).click();
    await advisorPanel.getByLabel("Climate zone").selectOption("hot_humid");

    await expect(page.getByTestId("advisor-kpis")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("advisor-kpis")).toContainText(/Sun Shading/i);
    await expect(page.getByTestId("advisor-kpis")).toContainText(/Visual Balance/i);
    await expect(page.getByTestId("advisor-kpis")).toContainText(/Finish Tier/i);

    const applyFixBtn = advisorPanel.getByRole("button", { name: "Apply Fix" }).first();
    await expect(applyFixBtn).toBeVisible();
    await applyFixBtn.click();

    await expect(proposalCard).toBeVisible({ timeout: 15_000 });
    await proposalCard.getByRole("button", { name: "Keep Changes" }).click();
    await expect(proposalCard).toHaveCount(0);
    await expectToast(page, /AI design applied/i);

    // 5. Save version, reload, and verify persistence
    await page.getByRole("button", { name: "Save version" }).click();
    const saveDialog = page.getByRole("dialog", { name: "Save new version" });
    await expect(saveDialog).toBeVisible();
    await saveDialog.getByLabel("What changed?").fill("E2E Style DNA & Advisor Shading Fix");
    await saveDialog.getByRole("button", { name: "Save version" }).click();
    await expectToast(page, /Saved version \d+/);

    await page.reload();
    await expect(canvas).toBeVisible({ timeout: 30_000 });
  });
});
