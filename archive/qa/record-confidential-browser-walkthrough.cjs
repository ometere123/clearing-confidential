const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const base = process.env.BASE_URL || 'http://localhost:3100';
const output = process.env.OUTPUT_DIR || path.resolve('evidence/video');

async function main() {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    recordVideo: { dir: output, size: { width: 1920, height: 1080 } },
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.goto(`${base}/lab/confidential-commitment`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Commitment demonstration' }).waitFor();
  await page.waitForTimeout(2200);
  await page.getByRole('button', { name: 'Create local commitment' }).click();
  await page.getByText('Generated in this page').waitFor();
  await page.waitForTimeout(4500);
  await page.goto(`${base}/proof/latest`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500);
  const video = page.video();
  await context.close();
  const temporaryPath = await video.path();
  const destination = path.join(output, 'ui-research-walkthrough-original.webm');
  await fs.rename(temporaryPath, destination);
  await browser.close();
  if (consoleErrors.length) throw new Error(`Browser errors: ${consoleErrors.join('; ')}`);
  process.stdout.write(`${destination}\n`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
