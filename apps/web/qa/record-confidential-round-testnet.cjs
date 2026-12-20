const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../../..');
const output = path.join(root, 'evidence/video');
const deploymentPath = path.join(root, 'deployments/testnet-confidential-round.json');
const deployment = JSON.parse(require('node:fs').readFileSync(deploymentPath, 'utf8'));
if (deployment.product !== 'clearing-confidential' || deployment.network !== 'stellar-testnet') {
  throw new Error('Deployment manifest is not the independent CCC Testnet record');
}
const round = deployment.round_history.at(-1);
if (!round || round.evidence_kind !== 'encrypted-synthetic-obligations' || round.accepted_count !== 2) {
  throw new Error('Latest round does not contain the expected encrypted synthetic-obligation evidence');
}

function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function curlJson(url) {
  const response = spawnSync('curl', ['--fail', '--silent', '--show-error', '--max-time', '30', url], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (response.status !== 0) throw new Error(`Public Horizon lookup failed: ${response.stderr}`);
  return JSON.parse(response.stdout);
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const receipts = [];
  for (const [call, details] of Object.entries(round.transactions)) {
    for (const [field, value] of Object.entries(details)) {
      if (!field.endsWith('tx_hash') || typeof value !== 'string') continue;
      const tx = curlJson(`https://horizon-testnet.stellar.org/transactions/${value}`);
      if (!tx.successful || tx.source_account !== deployment.relayer_public_key
        || Number(tx.ledger) !== Number(details[field.replace(/tx_hash$/, 'ledger')])) {
        throw new Error(`Horizon receipt mismatch for ${call}.${field}`);
      }
      receipts.push({ label: `${call.replaceAll('_', ' ')} ${field.replace(/_tx_hash$/, '').replaceAll('_', ' ')}`.trim(), hash: value, ledger: tx.ledger, fee_charged_stroops: tx.fee_charged, successful: tx.successful });
    }
  }
  if (receipts.length !== 6) throw new Error(`Expected six confirmed calls; found ${receipts.length}`);

  const cards = receipts.map((item) => `
    <article class="card ok"><div class="row"><strong>${escapeHtml(item.label)}</strong><span>CONFIRMED</span></div>
      <p>Ledger ${escapeHtml(item.ledger)} · fee ${escapeHtml(item.fee_charged_stroops)} stroops</p><code>${escapeHtml(item.hash)}</code></article>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>CCC confidential inventory round evidence</title><style>
    *{box-sizing:border-box}body{margin:0;background:#0b1320;color:#f4f7fb;font:22px/1.35 Inter,Arial,sans-serif}main{width:1530px;margin:35px auto}
    .eyebrow{color:#7dd3fc;text-transform:uppercase;letter-spacing:.16em;font-size:16px}h1{font-size:46px;line-height:1.08;margin:10px 0 5px}.sub{font-size:19px;color:#b5c2d3;margin:0 0 18px}
    .facts{display:flex;gap:14px;margin-bottom:15px}.fact{background:#172336;border:1px solid #33445d;border-radius:12px;padding:10px 15px;color:#c8d6e6;font-size:17px}.fact b{color:white}
    .cards{display:grid;grid-template-columns:1fr 1fr;gap:9px}.card{background:#121e2f;border:1px solid #34445b;border-left:6px solid #52d29b;border-radius:10px;padding:10px 14px}.row{display:flex;justify-content:space-between;align-items:center;font-size:20px}.row span{font-size:14px;letter-spacing:.1em;color:#52d29b}
    p{margin:3px 0;color:#b5c2d3;font-size:15px}code{font-size:12px;color:#d5e4f7;word-break:break-all}footer{margin-top:13px;color:#9bacbf;font-size:14px}.pill{display:inline-block;border:1px solid #3b506c;border-radius:99px;padding:3px 9px;margin:0 6px 5px 0;color:#b9cee5}
    .sim{color:#fbbf24}.alert{background:#2a2113;border:1px solid #70531b;border-radius:8px;padding:8px 12px;margin-top:8px}
  </style></head><body><main>
    <div class="eyebrow">Clearing Confidential · Protocol lab · Testnet</div>
    <h1>Accepted encrypted obligation inventory</h1>
    <p class="sub">Public ledger evidence for synthetic obligations. Commercial amounts and invoice fields are not displayed.</p>
    <section class="facts"><div class="fact"><b>Network</b><br>Stellar Testnet · protocol ${escapeHtml(deployment.protocol_version_observed)}</div>
      <div class="fact"><b>Participants</b><br>${round.participant_public_keys.length} independently keyed Testnet accounts</div>
      <div class="fact"><b>Accepted entries</b><br>${round.accepted_count} encrypted synthetic records</div>
      <div class="fact"><b>Round</b><br>${escapeHtml(round.round_id.slice(0, 16))}…</div></section>
    <section class="cards">${cards}</section>
    <div class="alert"><span class="sim">Simulation rejections only:</span> wrong root (16), duplicate registration (10), and stale acceptance (12). These were not submitted transactions.</div>
    <footer><span class="pill">Only commitment and ciphertext hashes recorded</span><span class="pill">No clearing proof</span><span class="pill">No asset transfer</span><span class="pill">No real funds</span><span class="pill">Operator saw synthetic values in memory</span><br>Encrypted payloads and temporary recipient keys were not persisted. This inventory seal is not an optimality proof or financial settlement receipt.</footer>
  </main></body></html>`;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, recordVideo: { dir: output, size: { width: 1920, height: 1080 } } });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(10_000);
  const video = page.video();
  await context.close();
  const originalPath = path.join(output, 'confidential-round-testnet-original.webm');
  await fs.rename(await video.path(), originalPath);
  await browser.close();

  const captionPath = path.join(output, 'confidential-round-testnet-captions.vtt');
  await fs.writeFile(captionPath, 'WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nThree Testnet participants sealed an encrypted synthetic obligation inventory.\n\n00:00:04.000 --> 00:00:08.000\nHorizon confirms six transactions. Amounts and encrypted payloads are not shown.\n\n00:00:08.000 --> 00:00:10.000\nRejected calls were simulations only. No proof or asset settlement occurred.\n');
  const sanitizedPath = path.join(output, 'confidential-round-testnet-sanitized.mp4');
  const ffmpeg = spawnSync('ffmpeg', ['-y', '-i', originalPath, '-vf', `subtitles=${captionPath}:force_style=FontSize=18\\,Outline=2\\,Shadow=0\\,Alignment=2\\,MarginV=20`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', sanitizedPath], { encoding: 'utf8' });
  if (ffmpeg.status !== 0) throw new Error(`Caption rendering failed: ${ffmpeg.stderr}`);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', sanitizedPath], { encoding: 'utf8' });
  if (probe.status !== 0 || probe.stdout.trim() !== '1920x1080') throw new Error('Sanitized recording is not 1920x1080');

  const original = await fs.readFile(originalPath);
  const sanitized = await fs.readFile(sanitizedPath);
  const captions = await fs.readFile(captionPath);
  const evidence = {
    evidence_id: 'E-VIDEO-CONFIDENTIAL-ROUND-TESTNET-01',
    recorded_at_utc: new Date().toISOString(),
    network: 'stellar-testnet',
    contract_id: deployment.contract_id,
    wasm_sha256: deployment.wasm_sha256,
    round_id: round.round_id,
    transactions: receipts,
    rejected_simulations: [
      { case: 'wrong inventory root', contract_error: 16, submitted: false },
      { case: 'duplicate obligation registration', contract_error: 10, submitted: false },
      { case: 'stale acceptance version', contract_error: 12, submitted: false },
    ],
    capture: { tool: 'Playwright Chromium recordVideo; Horizon fetched by curl', resolution: '1920x1080', duration_seconds: 10, source: 'public Horizon Testnet receipts plus recorded manifest' },
    scope_note: 'This shows a sealed inventory of synthetic encrypted obligations. The single operator saw synthetic plaintext during the test. No ZK clearing proof, operator-private computation, token transfer or settlement occurred. No secrets or real financial data were recorded.',
    artifacts: {
      original: { path: path.basename(originalPath), sha256: sha256(original) },
      sanitized: { path: path.basename(sanitizedPath), sha256: sha256(sanitized) },
      captions: { path: path.basename(captionPath), sha256: sha256(captions) },
      driver: { path: path.relative(root, __filename), sha256: sha256(await fs.readFile(__filename)) },
    },
  };
  await fs.writeFile(path.join(output, 'confidential-round-testnet-recording.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
