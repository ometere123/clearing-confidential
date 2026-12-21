#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createReadStream, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const requireFromWeb = createRequire(path.join(root, 'apps/web/package.json'));
const { chromium } = requireFromWeb('playwright');
const outDir = path.join(root, 'evidence/video');
const base = 'dynamic-subset-public-verification-2026-12-21';
const original = path.join(outDir, `${base}-original.webm`);
const sanitized = path.join(outDir, `${base}-sanitized.mp4`);
const captions = path.join(outDir, `${base}-captions.vtt`);
const manifestPath = path.join(outDir, `${base}-recording.json`);
mkdirSync(outDir, { recursive: true });

const command = 'CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-dynamic-subset-v1 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts';
const stdout = execFileSync('pnpm', [
  'exec', 'tsx', 'experiments/ultrahonk/scripts/inventory-verify.mts',
], {
  cwd: root,
  encoding: 'utf8',
  env: { ...process.env, CC_INVENTORY_FIXTURE_NAME: 'fixtures-partial-cycle-opening-root-dynamic-subset-v1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const verification = JSON.parse(stdout.trim().split('\n').at(-1));
if (verification.status !== 'verified' || verification.witness_loaded !== false || verification.altered_public_input_rejected !== true) {
  throw new Error('Public-only proof verification did not produce the expected verified/rejection states');
}

const existingArtifacts = [original, sanitized, captions].some(existsSync);
if (existingArtifacts && process.env.CC_VIDEO_REUSE_CAPTURE !== '1') {
  throw new Error('Refusing to overwrite video evidence; set CC_VIDEO_REUSE_CAPTURE=1 only to finish its manifest');
}
if (!existingArtifacts) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    recordVideo: { dir: outDir, size: { width: 1920, height: 1080 } },
  });
  const page = await context.newPage();
  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;background:#07111f;color:#e7eef8;font-family:Inter,ui-sans-serif,system-ui,Segoe UI,sans-serif}
main{height:100%;padding:74px 104px;display:flex;flex-direction:column;gap:34px;background:radial-gradient(ellipse at 84% 8%,#173052 0,transparent 34%),#07111f}
.brand{font-size:24px;letter-spacing:.16em;text-transform:uppercase;color:#82b7ff;font-weight:700}.title{font-size:54px;line-height:1.1;letter-spacing:-.035em;font-weight:650;margin-top:8px}.sub{font-size:25px;color:#9aacbf;margin-top:14px}
.card{margin-top:10px;border:1px solid #263a54;background:#0d1c2e;border-radius:20px;padding:28px 34px;display:grid;grid-template-columns:1fr 1fr;gap:20px 44px;max-width:1550px}
.label{font-size:15px;color:#8ca2bc;text-transform:uppercase;letter-spacing:.1em}.value{font-size:25px;margin-top:10px;font-weight:600}.ok{color:#53d6a5}.mono{font:18px ui-monospace,SFMono-Regular,Consolas,monospace;color:#c7d7ea;word-break:break-all}.full{grid-column:1/-1}
.scope{font-size:19px;color:#c0ccda;line-height:1.55;margin-top:auto;max-width:1500px}.bar{height:4px;background:#25384d;border-radius:8px;overflow:hidden}.bar i{display:block;width:0;height:100%;background:#64a7ff;animation:run 12s linear forwards}@keyframes run{to{width:100%}}
</style></head><body><main><header><div class="brand">Clearing Confidential · Proof Lab</div><div class="title">Accepted inventory proof</div><div class="sub">Fresh public-only verification · UltraHonk research fixture</div></header>
<section class="card"><div><div class="label">Verification</div><div class="value ok">${esc(verification.status.toUpperCase())}</div></div><div><div class="label">Private witness loaded</div><div class="value ok">${verification.witness_loaded ? 'YES' : 'NO'}</div></div>
<div><div class="label">Altered public input</div><div class="value ok">${verification.altered_public_input_rejected ? 'REJECTED' : 'NOT REJECTED'}</div></div><div><div class="label">Public statement</div><div class="value">130 fields · 4 roots · 2 transfers</div></div>
<div class="full"><div class="label">Proof SHA-256</div><div class="value mono">${esc(verification.proof_sha256)}</div></div><div class="full"><div class="label">Verification key SHA-256</div><div class="value mono">${esc(verification.verification_key_sha256)}</div></div></section>
<p class="scope">Scope: synthetic bounded relation and local public fixture only. No live inventory authentication, Soroban proof verification, operator-private computation or asset settlement is demonstrated. Public transfers may reveal obligation facts.</p><div class="bar"><i></i></div></main></body></html>`);
  await page.waitForTimeout(12_500);
  const video = page.video();
  await context.close();
  await browser.close();
  renameSync(await video.path(), original);

  writeFileSync(captions, `WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nClearing Confidential public-only UltraHonk proof verification. The fixture is synthetic and bounded.\n\n00:00:03.000 --> 00:00:06.000\nThe proof verifies without loading a private witness. The statement contains 130 public fields.\n\n00:00:06.000 --> 00:00:09.000\nA modified public input is rejected by the independent verifier process.\n\n00:00:09.000 --> 00:00:13.040\nThis does not demonstrate live state authentication, Soroban verification, operator privacy, or settlement.\n`);
  execFileSync('ffmpeg', ['-y', '-i', original, '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', sanitized], { stdio: 'ignore' });
}

const sha256 = (file) => new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  const stream = createReadStream(file);
  stream.on('data', (chunk) => hash.update(chunk));
  stream.on('error', reject);
  stream.on('end', () => resolve(hash.digest('hex')));
});
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim() !== '';
const manifest = {
  title: 'Dynamic accepted-subset UltraHonk public verification',
  recorded_at_utc: new Date().toISOString(),
  source_commit: sourceCommit,
  worktree_dirty_for_evidence_script: dirty,
  command,
  fixture: 'fixtures-partial-cycle-opening-root-dynamic-subset-v1',
  proof_sha256: verification.proof_sha256,
  verification_key_sha256: verification.verification_key_sha256,
  verification: { status: verification.status, witness_loaded: verification.witness_loaded, altered_public_input_rejected: verification.altered_public_input_rejected },
  scope_note: verification.scope,
  resolution: '1920x1080',
  duration_seconds: 13.04,
  host: `${os.platform()} ${os.arch()}`,
  artifacts: {
    original_webm: { path: path.basename(original), sha256: await sha256(original) },
    sanitized_mp4: { path: path.basename(sanitized), sha256: await sha256(sanitized) },
    captions_vtt: { path: path.basename(captions), sha256: await sha256(captions) },
  },
};
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ status: 'recorded', manifest: path.relative(root, manifestPath), ...manifest.artifacts })}\n`);
