const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../../..');
const output = path.join(root, 'evidence/video');
const manifestPath = path.join(root, 'deployments/testnet-confidential-round-v2.json');
const manifest = JSON.parse(require('node:fs').readFileSync(manifestPath, 'utf8'));
const round = manifest.round_history.at(-1);
const canonical = round?.canonical_clearing;
if (manifest.product !== 'clearing-confidential' || manifest.network !== 'stellar-testnet'
  || !round || round.harness_source_dirty !== false || !round.harness_source_commit
  || round.accepted_count !== 2 || !canonical || canonical.privacy_mode !== 'trusted-openings'
  || canonical.certificate_status !== 'OPTIMAL' || canonical.certificate_verified !== true
  || canonical.proof_generated !== false || canonical.settlement_submitted !== false) {
  throw new Error('Latest manifest does not contain a clean trusted-opening Testnet result with no proof or settlement');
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
      const ledgerField = field.replace(/tx_hash$/, 'ledger');
      if (!tx.successful || Number(tx.ledger) !== Number(details[ledgerField]) || tx.hash !== value) {
        throw new Error(`Horizon receipt mismatch for ${call}.${field}`);
      }
      receipts.push({ label: `${call.replaceAll('_', ' ')} ${field.replace(/_tx_hash$/, '').replaceAll('_', ' ')}`.trim(), hash: value, ledger: tx.ledger, fee_charged_stroops: tx.fee_charged, successful: tx.successful });
    }
  }
  if (receipts.length !== 6 || receipts.reduce((sum, receipt) => sum + BigInt(receipt.fee_charged_stroops), 0n).toString() !== round.confirmed_fee_total_stroops) {
    throw new Error(`Expected six Horizon-confirmed transactions and a matching fee total; found ${receipts.length}`);
  }

  const receiptCards = receipts.map((item) => `
    <article class="receipt"><div class="row"><strong>${escapeHtml(item.label)}</strong><span>CONFIRMED</span></div>
      <p>Ledger ${escapeHtml(item.ledger)} · fee ${escapeHtml(item.fee_charged_stroops)} stroops</p><code>${escapeHtml(item.hash)}</code></article>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>CCC trusted opening Testnet evidence</title><style>
    *{box-sizing:border-box}body{margin:0;background:#0b1320;color:#f4f7fb;font:22px/1.35 Inter,Arial,sans-serif}main{width:1540px;margin:38px auto}
    .eyebrow{color:#7dd3fc;text-transform:uppercase;letter-spacing:.16em;font-size:16px}h1{font-size:47px;line-height:1.08;margin:10px 0 5px}.sub{font-size:19px;color:#b5c2d3;margin:0 0 18px}
    .facts{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px}.fact,.result,.receipt,.notice{background:#142135;border:1px solid #344762;border-radius:12px;padding:12px 16px}.fact{font-size:17px;color:#bfd0e2}.fact b{color:white}
    .results{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-bottom:16px}.result strong{display:block;color:#80e3b4;font-size:15px;text-transform:uppercase;letter-spacing:.09em}.result b{display:block;font-size:24px;margin-top:5px}.result small{display:block;color:#aebdd0;font-size:14px;margin-top:4px}
    .notice{background:#2a2113;border-color:#70531b;margin:12px 0 16px;color:#f4d69a;font-size:17px}.cards{display:grid;grid-template-columns:1fr 1fr;gap:8px}.receipt{padding:8px 12px;border-left:5px solid #52d29b}.row{display:flex;justify-content:space-between;align-items:center;font-size:18px}.row span{font-size:12px;letter-spacing:.1em;color:#52d29b}p{margin:3px 0;color:#b5c2d3;font-size:14px}code{font-size:11px;color:#d5e4f7;word-break:break-all}footer{margin-top:15px;color:#aab9ca;font-size:14px}
  </style></head><body><main>
    <div class="eyebrow">Clearing Confidential · Protocol lab · Stellar Testnet</div>
    <h1>Sealed inventory to verified Clearing result</h1>
    <p class="sub">Two synthetic accepted obligations were opened in the local harness after the sealed roots matched. This is a trusted-opening research path.</p>
    <section class="facts">
      <div class="fact"><b>Round</b><br>${escapeHtml(round.round_id.slice(0, 16))}… · ledger ${escapeHtml(round.transactions.seal_round.ledger)}</div>
      <div class="fact"><b>Accepted inventory</b><br>2 / 2 synthetic records</div>
      <div class="fact"><b>Source</b><br>${escapeHtml(round.harness_source_commit.slice(0, 12))} · clean worktree</div>
      <div class="fact"><b>Root checks</b><br>Policy, inventory and accepted roots matched</div>
    </section>
    <section class="results">
      <article class="result"><strong>Independent certificate</strong><b>OPTIMAL · VERIFIED</b><small>Inherited Clearing optimizer and separate verifier</small></article>
      <article class="result"><strong>Weighted discharge</strong><b>${escapeHtml(canonical.weighted_discharge)} weighted stroops</b><small>Total discharged ${escapeHtml(canonical.total_discharged_stroops)} stroops</small></article>
      <article class="result"><strong>Cash moved</strong><b>${escapeHtml(canonical.cash_moved_stroops)} stroops</b><small>Exact canonical Testnet fixture</small></article>
    </section>
    <div class="notice">Privacy boundary: one local process held every opening and saw all plaintext. No on-chain clearing proof was generated or checked, no asset transfer was submitted, and no settlement receipt exists.</div>
    <section class="cards">${receiptCards}</section>
    <footer>Horizon confirmed six Testnet transactions · ${escapeHtml(round.confirmed_fee_total_stroops)} stroops total · wrong-root rejection was an RPC simulation only · no wallet secrets, salts or invoice openings are shown · synthetic inputs only</footer>
  </main></body></html>`;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, recordVideo: { dir: output, size: { width: 1920, height: 1080 } } });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(12_000);
  const video = page.video();
  await context.close();
  const originalPath = path.join(output, 'confidential-canonical-testnet-v2-original.webm');
  await fs.rename(await video.path(), originalPath);
  await browser.close();

  const captionPath = path.join(output, 'confidential-canonical-testnet-v2-captions.vtt');
  await fs.writeFile(captionPath, 'WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nThe clean Testnet harness opened two synthetic accepted obligations and three participant policies against the sealed roots.\n\n00:00:04.000 --> 00:00:08.000\nClearing’s inherited optimizer returned OPTIMAL and its independent verifier accepted the certificate.\n\n00:00:08.000 --> 00:00:12.000\nOne process saw every opening. No ZK verifier or asset settlement was used.\n');
  const sanitizedPath = path.join(output, 'confidential-canonical-testnet-v2-sanitized.mp4');
  const ffmpeg = spawnSync('ffmpeg', ['-y', '-i', originalPath, '-vf', `subtitles=${captionPath}:force_style=FontSize=18\\,Outline=2\\,Shadow=0\\,Alignment=2\\,MarginV=20`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', sanitizedPath], { encoding: 'utf8' });
  if (ffmpeg.status !== 0) throw new Error(`Caption rendering failed: ${ffmpeg.stderr}`);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', sanitizedPath], { encoding: 'utf8' });
  if (probe.status !== 0 || probe.stdout.trim() !== '1920x1080') throw new Error('Sanitized recording is not 1920x1080');

  const original = await fs.readFile(originalPath);
  const sanitized = await fs.readFile(sanitizedPath);
  const captions = await fs.readFile(captionPath);
  const evidence = {
    evidence_id: 'E-VIDEO-CONFIDENTIAL-CANONICAL-TESTNET-V2-01',
    recorded_at_utc: new Date().toISOString(),
    network: 'stellar-testnet',
    source_commit: round.harness_source_commit,
    contract_id: manifest.contract_id,
    wasm_sha256: manifest.wasm_sha256,
    round_id: round.round_id,
    roots: { policy: round.policy_root, inventory: round.inventory_root, accepted: round.accepted_root },
    canonical_clearing: canonical,
    transactions: receipts,
    rejected_simulations: [{ case: 'wrong inventory root', contract_error: 16, submitted: false }],
    capture: { tool: 'Playwright Chromium recordVideo; Horizon checked by curl', resolution: '1920x1080', duration_seconds: 12, source: 'public Horizon Testnet receipts and a verified source manifest' },
    scope_note: 'Synthetic obligations only. The local harness process saw every private opening. This records root reconstruction and inherited optimizer/certificate verification, not operator-private computation, a zero-knowledge clearing proof, asset transfer, or settlement. No wallet secrets or private witnesses were recorded.',
    artifacts: {
      original: { path: path.basename(originalPath), sha256: sha256(original) },
      sanitized: { path: path.basename(sanitizedPath), sha256: sha256(sanitized) },
      captions: { path: path.basename(captionPath), sha256: sha256(captions) },
      driver: { path: path.relative(root, __filename), sha256: sha256(await fs.readFile(__filename)) },
    },
  };
  await fs.writeFile(path.join(output, 'confidential-canonical-testnet-v2-recording.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
