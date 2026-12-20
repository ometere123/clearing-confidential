// Read-only preview acceptance for CSV dates. It exercises the deployed UI
// with mocked session/API responses and a synthetic fixture; it submits no
// wallet authorization and creates no obligation.
const { chromium } = require("playwright");
const { Keypair } = require("@stellar/stellar-sdk");
const { launchBrowser } = require("./browser.cjs");
const { mkdirSync, writeFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join, resolve } = require("node:path");

const base = process.env.BASE;
if (!base || new URL(base).protocol !== "https:") throw new Error("Set BASE to the HTTPS Vercel preview URL");
let release;
const outDir = resolve(process.env.OUT_DIR ?? "evidence/video/2026-12-19");
const name = "preview-csv-due-date";
mkdirSync(outDir, { recursive: true });
const tmpDir = join(outDir, "." + name);
mkdirSync(tmpDir, { recursive: true });

const sessionAddress = Keypair.random().publicKey();
const debtor = Keypair.random().publicKey();
const org = { id: "synthetic-preview-org", name: "Synthetic preview fixture", kind: "business", role: "owner" };
const mockedPaths = [];

(async () => {
  const releaseResponse = await fetch(new URL("/release", base));
  if (!releaseResponse.ok) throw new Error(`Preview release endpoint returned HTTP ${releaseResponse.status}`);
  release = await releaseResponse.json();
  if (!/^[0-9a-f]{40}$/.test(release.git_sha ?? "")) throw new Error("Preview release endpoint returned no valid Git SHA");
  if (process.env.DEPLOYMENT_COMMIT && release.git_sha !== process.env.DEPLOYMENT_COMMIT) throw new Error(`Preview serves ${release.git_sha}, expected ${process.env.DEPLOYMENT_COMMIT}`);
  const browser = await launchBrowser(chromium);
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: tmpDir, size: { width: 1920, height: 1080 } } });
  const page = await context.newPage();
  await page.route("**/v1/**", async (route) => {
    const url = new URL(route.request().url());
    mockedPaths.push(url.pathname);
    let value;
    if (url.pathname === "/v1/config") value = { network: "testnet", passphrase: "Test SDF Network ; September 2015", settlement_asset: { code: "USDC", class: "circle" } };
    else if (url.pathname === "/v1/session") value = { authenticated: true, address: sessionAddress, orgs: [org] };
    else if (url.pathname === "/v1/obligations") value = { obligations: [] };
    else if (url.pathname === "/v1/me/inbox") value = { inbox: [] };
    else if (url.pathname === "/v1/me/invitations") value = { invitations: [] };
    else if (url.pathname === "/v1/me/joint-actions") value = { actions: [] };
    else if (url.pathname === "/v1/me/entity-requests") value = { requests: [] };
    else value = {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(value) });
  });

  try {
    const response = await page.goto(new URL("/app/obligations", base).toString(), { waitUntil: "domcontentloaded" });
    if (!response?.ok()) throw new Error(`Preview page returned HTTP ${response?.status() ?? "no response"}`);
    await page.getByRole("heading", { name: "Obligations" }).waitFor({ timeout: 30000 });
    await page.getByRole("button", { name: "Import CSV" }).click();
    const dialog = page.getByRole("dialog", { name: "Import obligations from CSV" });
    const valid = `ref,debtor,creditor,amount,due\n"inv, ""Q1""",${debtor},${sessionAddress},100000,2028-02-29`;
    await dialog.locator("textarea").fill(valid);
    await dialog.getByRole("button", { name: "Validate" }).click();
    await dialog.getByRole("status").getByText("All 1 rows are valid").waitFor();
    const row = dialog.locator("table tbody tr");
    const rowText = await row.innerText();
    if (!rowText.includes('inv, "Q1"') || !rowText.includes("2028-02-29")) throw new Error("Preview did not preserve the quoted reference and UTC due date");
    const validShown = true;

    await dialog.locator("textarea").fill(`ref,debtor,creditor,amount,due\nbad-date,${debtor},${sessionAddress},100000,2026-02-29`);
    await dialog.getByRole("button", { name: "Validate" }).click();
    await dialog.getByRole("alert").getByText("due must be a valid YYYY-MM-DD date (UTC)").waitFor();
    await page.waitForTimeout(1500);

    const validAgain = `ref,debtor,creditor,amount,due\n"inv, ""Q1""",${debtor},${sessionAddress},100000,2028-02-29`;
    await dialog.locator("textarea").fill(validAgain);
    await dialog.getByRole("button", { name: "Validate" }).click();
    await dialog.getByRole("status").getByText("All 1 rows are valid").waitFor();
    await dialog.locator("table tbody tr").waitFor();
    await page.waitForTimeout(2500);

    await context.close();
    await browser.close();
    const webm = require("node:fs").readdirSync(tmpDir).find((file) => file.endsWith(".webm"));
    if (!webm) throw new Error("Browser did not produce video evidence");
    const video = join(outDir, name + ".mp4");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", join(tmpDir, webm), "-r", "30", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-an", video]);
    require("node:fs").rmSync(tmpDir, { recursive: true, force: true });
    writeFileSync(join(outDir, name + ".json"), JSON.stringify({
      base, network: "preview-ui-only; mocked API; synthetic CSV; no wallet signing or obligation registration",
      deployment_commit: release.git_sha,
      checks: { authenticated_workspace_rendered: true, valid_leap_day_accepted: validShown, quoted_reference_preserved: true, utc_due_date_shown: "2028-02-29", impossible_date_rejected: true, registration_submitted: false },
      mocked_paths: [...new Set(mockedPaths)], resolution: "1920x1080", video: `evidence/video/2026-12-19/${name}.mp4`,
    }, null, 2) + "\n");
    console.log("Preview CSV due-date acceptance passed; no wallet or obligation was used.");
  } catch (error) {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    throw error;
  }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
