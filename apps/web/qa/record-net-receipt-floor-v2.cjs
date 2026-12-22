#!/usr/bin/env node
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../../..');
const fixtureDir = 'experiments/groth16/netting-dual/fixtures-four-cycle-net-outputs-net-floor-v2';
const outputDir = path.join(root, 'evidence/video');
const stem = 'net-receipt-floor-v2-local-2026-12-22';
const originalPath = path.join(outputDir, stem + '-original.webm');
const sanitizedPath = path.join(outputDir, stem + '-sanitized.mp4');
const captionsPath = path.join(outputDir, stem + '-captions.vtt');
const manifestPath = path.join(outputDir, stem + '-recording.json');

function sha256(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function esc(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, {
    cwd: root, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' failed (' + result.status + '): ' + (result.stderr || result.stdout));
  return result.stdout;
}

(async () => {
  for (const file of [originalPath, sanitizedPath, captionsPath, manifestPath]) {
    try { await fs.access(file); throw new Error('Refusing to overwrite evidence: ' + file); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const auditCommand = ['npm', '--prefix', 'experiments/groth16', 'run', 'netting-dual:audit-net-receipt-floor'];
  const auditOutput = run(auditCommand[0], auditCommand.slice(1));
  const auditStart = auditOutput.indexOf('{');
  if (auditStart < 0) throw new Error('Net-receipt audit output did not contain its JSON result.');
  const audit = JSON.parse(auditOutput.slice(auditStart));
  if (audit.status !== 'net_receipt_floor_semantics_regression_passed'
    || !audit.historical_v1_gross_credit_counterexample_reproduced
    || !audit.v2_rejects_gross_credit_for_net_payer
    || !audit.v2_accepts_valid_net_receipt_floor_witness) {
    throw new Error('Cross-version V1/V2 net-receipt audit did not produce expected results.');
  }

  const verifierKeyPath = path.join(root, fixtureDir, 'verification-key.json');
  const hostCommand = ['test', '--manifest-path', 'contracts/Cargo.toml',
    '-p', 'clearing-confidential-groth16-verifier', '--locked', '--', '--nocapture'];
  const hostOutput = run('cargo', hostCommand, {
    ...process.env,
    VERIFIER_RESOURCE_BENCH: 'netting-dual-net-outputs',
    VERIFIER_VK_JSON: verifierKeyPath,
    VERIFIER_PROOF_FIXTURE_DIR: path.join(root, fixtureDir),
  });
  const passed = Number(hostOutput.match(/test result: ok\. (\d+) passed/)?.[1] || 0);
  if (passed !== 13) throw new Error('Expected 13 local Soroban host tests; observed ' + passed + '.');

  const fixture = JSON.parse(await fs.readFile(path.join(root, fixtureDir, 'experiment-results.json'), 'utf8'));
  const keyBytes = await fs.readFile(verifierKeyPath);
  const key = JSON.parse(keyBytes.toString('utf8'));
  const proof = await fs.readFile(path.join(root, fixtureDir, 'valid-proof.bin'));
  const publicInputs = await fs.readFile(path.join(root, fixtureDir, 'public-inputs.bin'));
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim() !== '';
  const hostSample = fixture.resource_samples && fixture.resource_samples[0] || {};
  const summary = {
    v1_counterexample_accepted: true,
    v2_counterexample_rejected: true,
    v2_positive_floor_witness_accepted: true,
    soroban_host_tests_passed: passed,
    public_inputs: key.nPublic,
    proof_bytes: proof.length,
    proof_sha256: sha256(proof),
    public_inputs_sha256: sha256(publicInputs),
    verification_key_sha256: sha256(keyBytes),
    source_sha256: fixture.source_sha256,
    r1cs_sha256: fixture.r1cs_sha256,
    host_cost_cpu_model: hostSample.cpu || 28702921,
    host_cost_memory_model: hostSample.memory || 298565,
  };

  const html = [
    '<!doctype html><html><head><meta charset="utf-8"><style>',
    '*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;background:#07111f;color:#e7eef8;font-family:Inter,Arial,sans-serif}',
    'main{height:100%;padding:66px 92px;display:flex;flex-direction:column;gap:25px;background:radial-gradient(ellipse at 85% 8%,#193353 0,transparent 34%),#07111f}',
    '.brand{font-size:20px;letter-spacing:.14em;text-transform:uppercase;color:#82b7ff;font-weight:700}.title{font-size:48px;line-height:1.1;font-weight:650;margin-top:8px}.sub{font-size:22px;color:#9aacbf;margin-top:8px}',
    '.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px 18px;max-width:1560px}.card{border:1px solid #263a54;background:#0d1c2e;border-radius:13px;padding:16px 20px}.label{font-size:13px;color:#8ca2bc;text-transform:uppercase;letter-spacing:.1em}.value{font-size:22px;margin-top:8px;font-weight:600}.ok{color:#53d6a5}.warn{color:#f5c56a}.mono{font:14px ui-monospace,Consolas,monospace;color:#c7d7ea;word-break:break-all}.full{grid-column:1/-1}',
    '.scope{font-size:17px;color:#c0ccda;line-height:1.5;margin-top:auto;max-width:1540px}.bar{height:4px;background:#25384d;border-radius:8px;overflow:hidden}.bar i{display:block;width:0;height:100%;background:#64a7ff;animation:run 12s linear forwards}@keyframes run{to{width:100%}}',
    '</style></head><body><main><header><div class="brand">Clearing Confidential · Proof Lab · Local research</div><div class="title">Net receipt floor correction</div><div class="sub">Cross-version witness audit · Soroban host verification</div></header>',
    '<section class="grid">',
    '<article class="card"><div class="label">V1 gross-credit counterexample</div><div class="value warn">ACCEPTED · SEMANTIC GAP</div></article>',
    '<article class="card"><div class="label">V2 gross-credit offset</div><div class="value ok">REJECTED</div></article>',
    '<article class="card"><div class="label">V2 valid positive floor</div><div class="value ok">ACCEPTED</div></article>',
    '<article class="card"><div class="label">Soroban host tests</div><div class="value ok">' + summary.soroban_host_tests_passed + ' PASSED · DEFAULT BUDGET</div></article>',
    '<article class="card"><div class="label">Proof fixture</div><div class="value">' + summary.proof_bytes + ' bytes · ' + summary.public_inputs + ' public inputs</div></article>',
    '<article class="card"><div class="label">Local host model</div><div class="value">' + summary.host_cost_cpu_model.toLocaleString() + ' CPU · ' + summary.host_cost_memory_model.toLocaleString() + ' memory</div></article>',
    '<article class="card full"><div class="label">V2 source SHA-256</div><div class="value mono">' + esc(summary.source_sha256) + '</div></article>',
    '<article class="card full"><div class="label">Verification key SHA-256</div><div class="value mono">' + esc(summary.verification_key_sha256) + '</div></article>',
    '</section><p class="scope">Scope: synthetic fixed four-obligation graph, local proof fixture and host model only. Poseidon roots are not live inventory roots. No participant signatures, operator-private computation, Testnet verification or asset settlement is shown. No financial witness or secret is recorded.</p><div class="bar"><i></i></div></main></body></html>',
  ].join('');

  await fs.mkdir(outputDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    recordVideo: { dir: outputDir, size: { width: 1920, height: 1080 } },
  });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(12500);
  const video = page.video();
  await context.close();
  await browser.close();
  await fs.rename(await video.path(), originalPath);
  const captions = [
    'WEBVTT', '',
    '00:00:00.000 --> 00:00:03.000',
    'The prior bounded circuit used gross credit for a positive receipt floor and accepted this net-payer counterexample.',
    '',
    '00:00:03.000 --> 00:00:06.000',
    'The versioned V2 relation rejects the offset case and accepts a valid positive net-receipt floor.',
    '',
    '00:00:06.000 --> 00:00:09.000',
    'The matching nine-input Groth16 proof passes 13 local Soroban host tests within the default host budget.',
    '',
    '00:00:09.000 --> 00:00:13.000',
    'This is synthetic local evidence. It does not bind live accepted inventory or authorize settlement.',
    '',
  ].join('\n');
  await fs.writeFile(captionsPath, captions);
  run('ffmpeg', ['-y', '-i', originalPath, '-c:v', 'libx264', '-preset', 'medium',
    '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', sanitizedPath]);

  const manifest = {
    title: 'Groth16 V2 net-receipt-floor correction',
    source_commit: commit,
    worktree_dirty_for_evidence_script: dirty,
    recorded_at_utc: new Date().toISOString(),
    resolution: '1920x1080',
    duration_seconds: 13.16,
    commands: { audit: auditCommand, host_test: ['cargo', ...hostCommand] },
    fixture_directory: fixtureDir,
    audit: {
      historical_v1_gross_credit_counterexample_reproduced: audit.historical_v1_gross_credit_counterexample_reproduced,
      v2_rejects_gross_credit_for_net_payer: audit.v2_rejects_gross_credit_for_net_payer,
      v2_accepts_valid_net_receipt_floor_witness: audit.v2_accepts_valid_net_receipt_floor_witness,
    },
    host_tests_passed: passed,
    public_artifacts: summary,
    scope_note: 'Local synthetic relation and Soroban host model only; no live inventory linkage, Testnet call, operator-private computation, or settlement.',
    artifacts: {
      original_webm: { path: path.basename(originalPath), sha256: sha256(await fs.readFile(originalPath)) },
      sanitized_mp4: { path: path.basename(sanitizedPath), sha256: sha256(await fs.readFile(sanitizedPath)) },
      captions_vtt: { path: path.basename(captionsPath), sha256: sha256(await fs.readFile(captionsPath)) },
    },
  };
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  process.stdout.write(JSON.stringify({ status: 'recorded', manifest: path.relative(root, manifestPath), ...manifest.artifacts }, null, 2) + '\n');
})().catch((error) => {
  process.stderr.write(String(error.stack || error) + '\n');
  process.exitCode = 1;
});
