const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../../..');
const output = path.join(root, 'evidence/video');
const manifestPath = path.resolve(process.env.CC_EVIDENCE_DEPLOYMENT_MANIFEST ?? path.join(root, 'deployments/testnet-groth16-bls381-verifier.json'));
const prefix = process.env.CC_EVIDENCE_PREFIX ?? 'bls-verifier-testnet';
const evidenceId = process.env.CC_EVIDENCE_ID ?? (prefix === 'bls-verifier-testnet' ? 'E-VIDEO-BLS-TESTNET-01' : `E-VIDEO-${prefix.toUpperCase()}`);
if (path.dirname(manifestPath) !== path.join(root, 'deployments') || !['testnet-groth16-bls381-verifier.json', 'testnet-groth16-bls381-poseidon2-verifier.json'].includes(path.basename(manifestPath))) {
  throw new Error('Evidence manifest must be an approved CCC Testnet verifier manifest in deployments/');
}
if (!/^[a-z0-9-]+$/.test(prefix)) throw new Error('Evidence prefix may contain lowercase ASCII letters, digits and hyphens only');
const deployment = JSON.parse(require('node:fs').readFileSync(manifestPath, 'utf8'));
if (deployment.product !== 'clearing-confidential' || deployment.network !== 'stellar-testnet' || deployment.protocolVersionObserved !== 30) {
  throw new Error('Deployment manifest is not the expected independent CCC Testnet record');
}
const contractId = deployment.contractId;
const records = [
  { label: 'Valid proof', hash: deployment.validVerification.transactionHash, expected: deployment.validVerification.returnedTrue },
  { label: 'Altered proof point', hash: deployment.invalidProofRejection.transactionHash, expected: false },
  { label: 'Altered public statement', hash: deployment.invalidStatementRejection.transactionHash, expected: false },
];

function sha256(file) { return crypto.createHash('sha256').update(file).digest('hex'); }
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const observations = [];
  for (const item of records) {
    const response = spawnSync('curl', ['--fail', '--silent', '--show-error', '--max-time', '20', `https://horizon-testnet.stellar.org/transactions/${item.hash}`], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    if (response.status !== 0) throw new Error(`Horizon lookup failed for ${item.label}: ${response.stderr}`);
    const tx = JSON.parse(response.stdout);
    if (Boolean(tx.successful) !== item.expected) throw new Error(`Unexpected Testnet status for ${item.label}`);
    observations.push({ label: item.label, hash: item.hash, ledger: tx.ledger, successful: tx.successful, created_at: tx.created_at });
  }

  const cards = observations.map((item) => `
    <article class="card ${item.successful ? 'ok' : 'rejected'}">
      <div class="row"><strong>${escapeHtml(item.label)}</strong><span>${item.successful ? 'SUCCESS' : 'REJECTED'}</span></div>
      <p>Testnet ledger ${escapeHtml(item.ledger)}</p>
      <code>${escapeHtml(item.hash)}</code>
    </article>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>CCC BLS12-381 Testnet verifier evidence</title>
    <style>
      *{box-sizing:border-box}body{margin:0;background:#0b1320;color:#f4f7fb;font:22px/1.35 Inter,Arial,sans-serif}
      main{width:1500px;margin:38px auto}.eyebrow{color:#7dd3fc;text-transform:uppercase;letter-spacing:.16em;font-size:17px}
      h1{font-size:50px;line-height:1.08;margin:13px 0 6px}.sub{font-size:21px;color:#b5c2d3;margin:0 0 27px}
      .facts{display:flex;gap:18px;margin-bottom:24px}.fact{background:#172336;border:1px solid #33445d;border-radius:12px;padding:13px 18px;color:#c8d6e6}
      .fact b{color:white}.cards{display:grid;gap:10px}.card{background:#121e2f;border:1px solid #34445b;border-left:7px solid #52d29b;border-radius:12px;padding:12px 18px}
      .card.rejected{border-left-color:#fb7185}.row{display:flex;justify-content:space-between;align-items:center;font-size:24px}.row span{font-size:17px;letter-spacing:.1em;color:#52d29b}.rejected .row span{color:#fb7185}
      p{margin:4px 0;color:#b5c2d3;font-size:17px}code{font-size:14px;color:#d5e4f7;word-break:break-all}
      footer{margin-top:19px;color:#9bacbf;font-size:16px}.pill{display:inline-block;border:1px solid #3b506c;border-radius:99px;padding:3px 9px;margin-right:8px;color:#b9cee5}
    </style></head><body><main>
      <div class="eyebrow">Clearing Confidential · Cryptography lab</div>
      <h1>Groth16 / BLS12-381</h1>
      <p class="sub">Public Stellar Testnet transaction records for a fixed synthetic statement</p>
      <section class="facts"><div class="fact"><b>Network</b><br>Stellar Testnet · Protocol 30</div><div class="fact"><b>Verifier</b><br>${escapeHtml(contractId)}</div><div class="fact"><b>Witness</b><br>Synthetic only</div></section>
      <section class="cards">${cards}</section>
      <footer><span class="pill">No asset transfer</span><span class="pill">Stateless verifier</span><span class="pill">No private witness shown</span><br>Deployment source commit: ${escapeHtml(deployment.sourceCommit ?? 'historical manifest')}. A valid proof call succeeded; altered proof and statement calls were rejected by the contract.</footer>
    </main></body></html>`;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, recordVideo: { dir: output, size: { width: 1920, height: 1080 } } });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(9000);
  const video = page.video();
  await context.close();
  const tempVideo = await video.path();
  const originalPath = path.join(output, `${prefix}-original.webm`);
  await fs.rename(tempVideo, originalPath);
  await browser.close();

  const captionPath = path.join(output, `${prefix}-captions.vtt`);
  await fs.writeFile(captionPath, `WEBVTT\n\n00:00:00.000 --> 00:00:09.000\nSynthetic proof. Stateless verifier. No asset transfer.\n\n`);
  const sanitizedPath = path.join(output, `${prefix}-sanitized.mp4`);
  const ffmpeg = spawnSync('ffmpeg', ['-y', '-i', originalPath, '-vf', `subtitles=${captionPath}:force_style=FontSize=18\\,Outline=2\\,Shadow=0\\,Alignment=2\\,MarginV=20`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', sanitizedPath], { encoding: 'utf8' });
  if (ffmpeg.status !== 0) throw new Error(`ffmpeg caption render failed: ${ffmpeg.stderr}`);

  const original = await fs.readFile(originalPath);
  const sanitized = await fs.readFile(sanitizedPath);
  const captions = await fs.readFile(captionPath);
  const manifest = {
    evidence_id: evidenceId,
    recorded_at_utc: new Date().toISOString(),
    verifier_deployment_commit: deployment.sourceCommit ?? 'historical manifest without source commit',
    capture_driver_sha256: sha256(await fs.readFile(__filename)),
    capture: { tool: 'Playwright Chromium recordVideo', resolution: '1920x1080', duration_seconds: 9, source: 'live public Horizon Testnet transaction records', records: observations },
    scope_note: 'This video shows live ledger outcomes for the fixed synthetic statement and stateless verifier. It is not confidential clearing or asset settlement. No secrets or private witnesses are shown.',
    artifacts: {
      original: { path: path.basename(originalPath), sha256: sha256(original) },
      sanitized: { path: path.basename(sanitizedPath), sha256: sha256(sanitized) },
      captions: { path: path.basename(captionPath), sha256: sha256(captions) },
    },
  };
  await fs.writeFile(path.join(output, `${prefix}-recording.json`), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
