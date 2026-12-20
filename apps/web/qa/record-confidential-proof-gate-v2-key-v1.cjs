const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { chromium } = require('playwright');
const { xdr } = require('@stellar/stellar-sdk');

const root = path.resolve(__dirname, '../../..');
const output = path.join(root, 'evidence/video');
const deployment = JSON.parse(require('node:fs').readFileSync(path.join(root, 'deployments/testnet-confidential-proof-gate-v2-key-v1.json'), 'utf8'));
const inventory = JSON.parse(require('node:fs').readFileSync(path.join(root, 'deployments/testnet-confidential-round-v2.json'), 'utf8'));
const gateRound = deployment.rounds[0];
const replayRound = deployment.rounds[1];
const inventoryRound = inventory.round_history.find((round) => round.round_id === gateRound.source_inventory_round_id);

function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function curlJson(url, body) {
  const args = ['--fail', '--silent', '--show-error', '--max-time', '30'];
  if (body) args.push('--request', 'POST', '--header', 'content-type: application/json', '--data-binary', JSON.stringify(body));
  args.push(url);
  const result = spawnSync('curl', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`Public Stellar endpoint failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

async function main() {
  if (deployment.product !== 'clearing-confidential' || deployment.network !== 'stellar-testnet'
    || deployment.network_passphrase !== 'Test SDF Network ; September 2015'
    || deployment.status !== 'deployed-experimental-proof-authorization-only'
    || gateRound.status !== 'context-bound-candidate-proof-verified'
    || replayRound.status !== 'valid-context-proof-replay-rejected-and-round-cancelled'
    || replayRound.valid_proof_replay_rejected?.contract_error !== 9
    || replayRound.valid_proof_replay_rejected?.submitted !== false
    || !inventoryRound) {
    throw new Error('Experimental proof-gate manifests do not contain the expected CCC Testnet result.');
  }
  const events = [
    ['gate WASM upload', deployment.deployment.upload_tx_hash, deployment.deployment.upload_ledger],
    ['gate deployment', deployment.deployment.deploy_tx_hash, deployment.deployment.deploy_ledger],
    ['participant-authorized gate open', gateRound.gate_open_tx_hash, gateRound.gate_open_ledger],
    ['context-bound proof accepted', gateRound.proof_verified_tx_hash, gateRound.proof_verified_ledger],
    ['same-root replay round opened', replayRound.gate_open_tx_hash, replayRound.gate_open_ledger],
    ['participant-authorized cancellation', replayRound.cancelled_tx_hash, replayRound.cancelled_ledger],
  ];
  const receipts = [];
  for (const [label, hash, expectedLedger] of events) {
    const tx = curlJson(`https://horizon-testnet.stellar.org/transactions/${hash}`);
    if (!tx.successful || Number(tx.ledger) !== Number(expectedLedger)) throw new Error(`Horizon receipt mismatch for ${label}`);
    receipts.push({ label, hash, ledger: tx.ledger, fee_charged_stroops: tx.fee_charged, successful: tx.successful });
  }

  const rpc = curlJson('https://soroban-testnet.stellar.org', {
    jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash: gateRound.proof_verified_tx_hash },
  });
  if (rpc.result?.status !== 'SUCCESS') throw new Error('Soroban RPC does not confirm successful proof-gate invocation.');
  const envelope = xdr.TransactionEnvelope.fromXDR(rpc.result.envelopeXdr, 'base64').toJSON();
  const invoke = envelope.tx.tx.operations[0].body.invoke_host_function;
  const authorizationAddresses = invoke.auth.map((entry) => entry.credentials.address_v2.address).sort();
  const expectedParticipants = [...inventoryRound.participant_public_keys].sort();
  if (JSON.stringify(authorizationAddresses) !== JSON.stringify(expectedParticipants)) {
    throw new Error('Confirmed proof-gate invocation does not contain exactly the inventory participant auth entries.');
  }
  const resources = envelope.tx.tx.ext.v1.resources;
  const resourceBudget = {
    instructions: resources.instructions,
    disk_read_bytes: resources.disk_read_bytes,
    write_bytes: resources.write_bytes,
    read_only_footprint_entries: resources.footprint.read_only.length,
    read_write_footprint_entries: resources.footprint.read_write.length,
  };
  const proofFixture = path.join(root, gateRound.proof_fixture_dir);
  const proofBytes = await fs.readFile(path.join(proofFixture, 'valid-proof.bin'));
  const publicInputs = await fs.readFile(path.join(proofFixture, 'public-inputs.bin'));
  if (sha256(proofBytes) !== gateRound.proof_sha256 || sha256(publicInputs) !== gateRound.public_inputs_sha256) {
    throw new Error('Context-bound public proof artifacts do not match the deployed gate manifest.');
  }
  const feeTotal = receipts.reduce((sum, receipt) => sum + BigInt(receipt.fee_charged_stroops), 0n);

  const cards = receipts.map((item) => `<article class="card ok"><div class="row"><strong>${escapeHtml(item.label)}</strong><span>CONFIRMED</span></div><p>Ledger ${escapeHtml(item.ledger)} · ${escapeHtml(item.fee_charged_stroops)} stroops</p><code>${escapeHtml(item.hash)}</code></article>`).join('');
  const authList = expectedParticipants.map((key) => `<span class="key">${escapeHtml(key.slice(0, 10))}…</span>`).join(' ');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>CCC confidential proof gate Testnet evidence</title><style>
    *{box-sizing:border-box}body{margin:0;background:#0b1320;color:#f4f7fb;font:22px/1.35 Inter,Arial,sans-serif}main{width:1540px;margin:30px auto}.eyebrow{color:#7dd3fc;text-transform:uppercase;letter-spacing:.16em;font-size:16px}h1{font-size:45px;line-height:1.08;margin:10px 0 4px}.sub{font-size:19px;color:#b5c2d3;margin:0 0 15px}.facts{display:flex;gap:12px;margin-bottom:14px}.fact{background:#172336;border:1px solid #33445d;border-radius:10px;padding:10px 14px;color:#c8d6e6;font-size:16px}.fact b{color:white}.cards{display:grid;grid-template-columns:1fr 1fr;gap:8px}.card{background:#121e2f;border:1px solid #34445b;border-left:6px solid #52d29b;border-radius:9px;padding:9px 13px}.row{display:flex;justify-content:space-between;align-items:center;font-size:19px}.row span{font-size:13px;letter-spacing:.1em;color:#52d29b}p{margin:3px 0;color:#b5c2d3;font-size:14px}code{font-size:11px;color:#d5e4f7;word-break:break-all}.states{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}.state{background:#132237;border:1px solid #34445b;border-radius:9px;padding:10px 14px}.good{color:#52d29b}.bad{color:#fb7185}.key{display:inline-block;border:1px solid #40546e;border-radius:20px;padding:4px 9px;color:#c9d8e8;font-size:14px;margin-right:4px}.small{font-size:13px;color:#b5c2d3}.warning{margin-top:12px;padding:10px 14px;border:1px solid #80622b;background:#2b2418;border-radius:9px;color:#f0dfbd;font-size:14px}footer{margin-top:12px;color:#9bacbf;font-size:13px}
  </style></head><body><main><div class="eyebrow">Clearing Confidential · Protocol lab · Stellar Testnet</div><h1>Context-bound proof gate</h1><p class="sub">Live Horizon receipts and confirmed Soroban authorization for synthetic data only</p>
  <section class="facts"><div class="fact"><b>Gate</b><br>${escapeHtml(deployment.contract_id)}</div><div class="fact"><b>Inventory round</b><br>${escapeHtml(gateRound.source_inventory_round_id.slice(0, 20))}…</div><div class="fact"><b>Proof constraints</b><br>${escapeHtml(gateRound.constraint_count)}</div><div class="fact"><b>Gate verifier budget</b><br>${escapeHtml(resourceBudget.instructions)} instructions</div><div class="fact"><b>Confirmed fees</b><br>${escapeHtml(feeTotal.toString())} stroops</div></section>
  <section class="cards">${cards}</section><section class="states"><article class="state"><strong class="good">Context proof accepted · state Verified</strong><p>All 3 inventory participants authorized the exact call. Statement hash ${escapeHtml(gateRound.statement_hash_hex.slice(0, 20))}…; nullifier ${escapeHtml(gateRound.nullifier_hex.slice(0, 20))}…</p><p>Proof: ${escapeHtml(gateRound.proof_sha256)}</p></article><article class="state"><strong class="bad">Same-root replay rejected · error 9</strong><p>RPC simulation only; no transaction submitted. State remained Open with no statement hash or nullifier, then all 3 participants cancelled.</p><p>Replay round ${escapeHtml(replayRound.gate_round_id.slice(0, 20))}…</p></article></section>
  <div class="warning">The three participant accounts authorized the gate call: ${authList}. This test uses synthetic obligations and a local prover that saw the synthetic witness. The candidate proof is not linked to each accepted inventory record; no asset transfer or clearing settlement occurred.</div><footer>Source commit ${escapeHtml(deployment.source_commit)} · exact verification-key hash ${escapeHtml(require('node:fs').readFileSync(path.join(root, 'deployments/testnet-groth16-bls381-proof-gate-v1.json'), 'utf8') && JSON.parse(require('node:fs').readFileSync(path.join(root, 'deployments/testnet-groth16-bls381-proof-gate-v1.json'), 'utf8')).verificationKeySha256)} · no secrets or private witness shown</footer></main></body></html>`;

  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, recordVideo: { dir: output, size: { width: 1920, height: 1080 } } });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(12_000);
  const video = page.video();
  await context.close();
  const originalPath = path.join(output, 'confidential-proof-gate-v2-key-v1-testnet-original.webm');
  await fs.rename(await video.path(), originalPath);
  await browser.close();

  const captionsPath = path.join(output, 'confidential-proof-gate-v2-key-v1-testnet-captions.vtt');
  await fs.writeFile(captionsPath, 'WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nThree Testnet participant authorization entries accepted the context-bound candidate proof.\n\n00:00:04.000 --> 00:00:08.000\nA fresh same-root proof was rejected by simulation with replay error 9; it was not submitted.\n\n00:00:08.000 --> 00:00:12.000\nThe replay round stayed unmodified, then participants cancelled it. No asset settlement occurred.\n');
  const sanitizedPath = path.join(output, 'confidential-proof-gate-v2-key-v1-testnet-sanitized.mp4');
  const ffmpeg = spawnSync('ffmpeg', ['-y', '-i', originalPath, '-vf', `subtitles=${captionsPath}:force_style=FontSize=18\\,Outline=2\\,Shadow=0\\,Alignment=2\\,MarginV=20`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', sanitizedPath], { encoding: 'utf8' });
  if (ffmpeg.status !== 0) throw new Error(`Caption render failed: ${ffmpeg.stderr}`);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', sanitizedPath], { encoding: 'utf8' });
  if (probe.status !== 0 || probe.stdout.trim() !== '1920x1080') throw new Error('Sanitized evidence is not 1920x1080.');
  const [original, sanitized, captions] = await Promise.all([fs.readFile(originalPath), fs.readFile(sanitizedPath), fs.readFile(captionsPath)]);
  const evidence = {
    evidence_id: 'E-VIDEO-CONFIDENTIAL-PROOF-GATE-V2-KEY-V1-01',
    recorded_at_utc: new Date().toISOString(),
    source_commit: deployment.source_commit,
    network: 'stellar-testnet',
    contract_id: deployment.contract_id,
    inventory_round_id: gateRound.source_inventory_round_id,
    gate_round_id: gateRound.gate_round_id,
    replay_round_id: replayRound.gate_round_id,
    valid_proof_sha256: gateRound.proof_sha256,
    authorized_participant_addresses: authorizationAddresses,
    confirmed_transactions: receipts,
    replay_rejection: { contract_error: 9, stage: 'Testnet RPC simulation', submitted: false, state_after_rejection: replayRound.round_state_after_rejection, nullifier_after_rejection: replayRound.nullifier_after_rejection },
    resource_budget: resourceBudget,
    total_confirmed_fees_stroops: feeTotal.toString(),
    capture: { tool: 'Playwright Chromium recordVideo plus live Horizon and Soroban RPC receipts', resolution: '1920x1080', duration_seconds: 12 },
    scope_note: 'Synthetic fixed 3-participant/2-obligation candidate only. The local prover saw the synthetic witness. The relation is not linked to each accepted inventory record, does not establish canonical Clearing optimality, and does not settle assets. Participant wallets were separate Testnet accounts but were operated in one laboratory environment; this is not independent-administration or operator-privacy evidence.',
    artifacts: {
      original: { path: path.basename(originalPath), sha256: sha256(original) },
      sanitized: { path: path.basename(sanitizedPath), sha256: sha256(sanitized) },
      captions: { path: path.basename(captionsPath), sha256: sha256(captions) },
      driver: { path: path.relative(root, __filename), sha256: sha256(await fs.readFile(__filename)) },
    },
  };
  await fs.writeFile(path.join(output, 'confidential-proof-gate-v2-key-v1-testnet-recording.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o644 });
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
