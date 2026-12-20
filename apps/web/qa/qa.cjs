let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const fs = require("fs");
const pathUtil = require("path");
const QA_DIR = __dirname;
const base = process.env.BASE || "http://localhost:3100";
const upstreamBase = process.env.UPSTREAM_BASE;
const widths = [390, 768, 1024, 1440];
const pages = ["/", "/demo", "/lab", "/lab/confidential-commitment", "/proof/latest", "/developers", "/docs", "/app", "/app/confidential"];
const visualRoutes = new Set(["/", "/demo", "/lab", "/developers", "/docs"]);
(async () => {
  const b = await chromium.launch();
  const problems = [];
  for (const w of widths) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    for (const path of pages) {
      const p = await ctx.newPage();
      const errs = [];
      p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
      p.on("pageerror", (e) => errs.push("pageerror: " + e.message));
      await p.goto(base + path, { waitUntil: path === "/app" ? "domcontentloaded" : "networkidle" }); if (path === "/app") await p.waitForTimeout(2500);
      if (path === "/app/confidential") await p.waitForSelector("text=No confidential clearing round is available yet.");
      if (path === "/lab/confidential-commitment") {
        await p.getByRole("button", { name: "Create local commitment" }).click();
        await p.getByText("Generated in this page").waitFor();
        const digest = await p.locator("code.mono").first().textContent();
        if (!/^[0-9a-f]{64}$/.test(digest?.trim() ?? "")) problems.push(`${w} ${path}: commitment digest malformed`);
        await p.getByRole("button", { name: "Clear local values" }).click();
        await p.getByText("Waiting for synthetic input").waitFor();
      }
      if (path === "/app" || path === "/app/confidential") {
        const group = p.getByRole("group", { name: "Clearing mode" });
        await group.waitFor();
        const expected = path === "/app" ? "Standard" : "Confidential";
        if (await group.getByRole("link", { name: expected, exact: true }).getAttribute("aria-current") !== "page") problems.push(`${w} ${path}: incorrect active mode`);
      }
      if (path === "/app") {
        await p.getByRole("link", { name: "Confidential", exact: true }).click();
        await p.waitForURL(/\/app\/confidential$/);
        await p.getByText("No confidential clearing round is available yet.").waitFor();
        await p.getByRole("link", { name: "Standard", exact: true }).click();
        await p.waitForURL(/\/app$/);
      }
      if (path === "/" || path === "/demo") await p.waitForSelector("text=independently verified", { timeout: 15000 }).catch(() => problems.push(`${w} ${path}: verified chip missing`));
      await p.waitForTimeout(400);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 1) problems.push(`${w} ${path}: horizontal overflow ${over}px`);
      const real = errs.filter((e) => !/\/v1\/(config|session)/.test(e) && !/Failed to load resource/.test(e));
      if (real.length) problems.push(`${w} ${path}: console errors ${JSON.stringify(real).slice(0, 300)}`);
      const name = path === "/" ? "home" : path.slice(1).replace(/\//g, "-");
      const screenshot = await p.screenshot({ path: pathUtil.join(QA_DIR, `${name}-${w}.png`), fullPage: false });
      if (visualRoutes.has(path)) {
        let baseline;
        if (upstreamBase) {
          const reference = await ctx.newPage();
          await reference.goto(upstreamBase + path, { waitUntil: "networkidle" });
          if (path === "/" || path === "/demo") await reference.waitForSelector("text=independently verified", { timeout: 15000 });
          await reference.waitForTimeout(400);
          baseline = (await reference.screenshot({ fullPage: false })).toString("base64");
          await reference.close();
        } else {
          const routeKey = path === "/" ? "home" : path.slice(1).replace(/\//g, "-");
          baseline = fs.readFileSync(pathUtil.join(QA_DIR, `baselines/upstream-main-${routeKey}-${w}.png`)).toString("base64");
        }
        const visual = await p.evaluate(async ({ baseline, current, width, height }) => {
          const decode = (data) => new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = `data:image/png;base64,${data}`; });
          const [a, b] = await Promise.all([decode(baseline), decode(current)]);
          if (a.width !== width || b.width !== width || a.height !== height || b.height !== height) return { error: `size ${a.width}x${a.height} vs ${b.width}x${b.height}` };
          const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
          const ctx = canvas.getContext("2d", { willReadFrequently: true }); if (!ctx) return { error: "canvas unavailable" };
          const pixels = [];
          for (const image of [a, b]) { ctx.clearRect(0, 0, width, height); ctx.drawImage(image, 0, 0); pixels.push(ctx.getImageData(0, 90, width, height - 90).data); }
          let changed = 0, total = 0;
          for (let i = 0; i < pixels[0].length; i += 4) {
            const d = Math.max(Math.abs(pixels[0][i] - pixels[1][i]), Math.abs(pixels[0][i + 1] - pixels[1][i + 1]), Math.abs(pixels[0][i + 2] - pixels[1][i + 2]));
            total += Math.abs(pixels[0][i] - pixels[1][i]) + Math.abs(pixels[0][i + 1] - pixels[1][i + 1]) + Math.abs(pixels[0][i + 2] - pixels[1][i + 2]);
            if (d > 28) changed++;
          }
          const pixelsCompared = width * (height - 90);
          return { changedRatio: changed / pixelsCompared, meanChannelDelta: total / (pixelsCompared * 3) };
        }, { baseline, current: screenshot.toString("base64"), width: w, height: 900 });
        if (visual.error || visual.changedRatio > 0.025 || visual.meanChannelDelta > 4) problems.push(`${w} ${path}: upstream visual diff ${JSON.stringify(visual)}`);
      }
      await p.close();
    }
    await ctx.close();
  }
  await b.close();
  if (problems.length) { console.error("PROBLEMS:\n" + problems.join("\n")); process.exit(1); }
  console.log(`QA OK: no overflow or console errors; mode and commitment flows passed; upstream visual parity passed on 5 routes x 4 widths${upstreamBase ? " using same-runner upstream rendering" : " using pinned upstream screenshots"}`);
})().catch((e) => { console.error(e); process.exit(1); });
