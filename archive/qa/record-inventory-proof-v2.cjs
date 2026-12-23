#!/usr/bin/env node
// Records a real local proof generation followed by fresh-process public verification.
// The browser page displays only public artifact metadata and verifier outcomes.
const { chromium } = require('@playwright/test');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const execFileAsync = promisify(execFile);

const root = path.resolve(__dirname, '../../..');
const runToken = process.env.CC_VIDEO_RUN_TOKEN ?? new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
if (!/^\d{14}$/.test(runToken)) throw new Error('CC_VIDEO_RUN_TOKEN must be a 14-digit UTC timestamp');
const fixtureName = `fixtures-partial-cycle-unique-v2-video-${runToken}`;
const fixtureDir = path.join(root, 'experiments/ultrahonk/inventory-link', fixtureName);
const outDir = path.join(root, 'evidence/video');
const base = `ultrahonk-partial-cycle-unique-v2-${runToken}`;
const sourceVideo = path.join(outDir, `${base}-original.webm`);
const publicationVideo = path.join(outDir, `${base}-sanitized.mp4`);
const captions = path.join(outDir, `${base}.srt`);
const metadataPath = path.join(outDir, `${base}-capture.json`);
mkdirSync(outDir, { recursive: true });
if (require('node:fs').existsSync(fixtureDir)) throw new Error(`Refusing to overwrite ${fixtureName}`);

const pageMarkup = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;background:#0b1220;color:#e7edf6;font:24px/1.45 ui-sans-serif,system-ui,-apple-system,Segoe UI,Arial,sans-serif}
main{height:100vh;padding:66px 86px;display:flex;flex-direction:column;gap:35px;background:radial-gradient(ellipse at 80% 10%,#14284a 0%,#0b1220 46%)}
.brand{display:flex;align-items:center;gap:16px;color:#b9d3f6;font-size:20px;letter-spacing:.12em;text-transform:uppercase}.mark{width:26px;height:26px;border:2px solid #71a7ff;border-radius:8px;transform:rotate(45deg)}
h1{font-size:50px;line-height:1.12;margin:4px 0 0;max-width:1200px;letter-spacing:-.025em}.sub{font-size:25px;color:#a8b7cc;max-width:1300px}
.status{border:1px solid #2b3d57;background:#111e30;border-radius:18px;padding:27px 31px;display:flex;gap:22px;align-items:center;min-height:108px}.dot{height:16px;width:16px;border-radius:50%;background:#e5ac53;box-shadow:0 0 18px #e5ac5380}.status.ok .dot{background:#4ed09c;box-shadow:0 0 18px #4ed09c80}.label{font-size:26px;font-weight:650}.detail{font-size:18px;color:#9fb0c5;margin-top:6px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}.card{border:1px solid #263a55;background:#101b2b;border-radius:16px;padding:22px 25px;min-height:114px}.k{font-size:15px;color:#92a8c4;letter-spacing:.13em;text-transform:uppercase}.v{font-size:25px;margin-top:7px;font-weight:600}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:17px;color:#c5d7f1;overflow-wrap:anywhere}
.note{margin-top:auto;border-top:1px solid #22324a;padding-top:19px;color:#94a6bc;font-size:17px;display:flex;justify-content:space-between}.badge{color:#f1c783;background:#332914;border:1px solid #604a1c;padding:7px 13px;border-radius:999px;font-size:14px;letter-spacing:.08em;text-transform:uppercase}
</style></head><body><main>
<div class="brand"><span class="mark"></span> Clearing Confidential · Cryptographic Lab</div>
<div><h1>Accepted inventory to canonical net output</h1><div class="sub">Bounded three-edge cycle · UltraHonk full-ZK experiment · public fixture only</div></div>
<div id="status" class="status"><span class="dot"></span><div><div id="label" class="label">Preparing proof generation</div><div id="detail" class="detail">Synthetic inputs remain in the local prover process.</div></div></div>
<div class="grid">
<div class="card"><div class="k">Relation</div><div class="v">partial-cycle-unique-v2</div></div>
<div class="card"><div class="k">Scope</div><div class="v">3 participants · 3 accepted records</div></div>
<div class="card"><div class="k">Proof</div><div id="proof" class="v">Generation in progress</div></div>
<div class="card"><div class="k">Public statement</div><div id="statement" class="v">98 fields · roots + net transfers</div></div>
</div>
<div class="note"><span>No invoice discharge values are displayed. No Testnet call or settlement is performed.</span><span class="badge">Experimental · not operator-private</span></div>
</main></body></html>`;

function run(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (part) => { stdout += part; });
    child.stderr.on('data', (part) => { stderr += part; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`proof command failed with exit ${code}; stderr_bytes=${Buffer.byteLength(stderr)}`));
      const line = stdout.trim().split('\n').at(-1);
      try { resolve(JSON.parse(line)); } catch { reject(new Error('proof command did not emit a parseable result')); }
    });
  });
}

async function setState(page, { label, detail, ok = false, proof, statement }) {
  await page.evaluate(({ label, detail, ok, proof, statement }) => {
    document.querySelector('#label').textContent = label;
    document.querySelector('#detail').textContent = detail;
    document.querySelector('#status').classList.toggle('ok', ok);
    if (proof) document.querySelector('#proof').textContent = proof;
    if (statement) document.querySelector('#statement').textContent = statement;
  }, { label, detail, ok, proof, statement });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, recordVideo: { dir: outDir, size: { width: 1920, height: 1080 } } });
  const page = await context.newPage();
  const video = page.video();
  await page.setContent(pageMarkup, { waitUntil: 'load' });
  const recordingStart = Date.now();
  await page.waitForTimeout(1500);
  const env = { ...process.env, CC_INVENTORY_RELATION: 'partial-cycle-unique-v2', CC_INVENTORY_TEST_SEED: '0', CC_INVENTORY_FIXTURE_NAME: fixtureName };
  const started = new Date().toISOString();
  const proofResult = await run(['exec', 'tsx', 'experiments/ultrahonk/scripts/inventory-link.mts', '--prove'], env);
  const generationFinishedMs = Date.now() - recordingStart;
  if (proofResult.status !== 'local_zk_proof_verified' || proofResult.relation !== 'partial-cycle-unique-v2') throw new Error('Generated proof did not pass its in-process verifier');
  await setState(page, { label: 'Proof generated and locally verified', detail: `Full-ZK proof · ${proofResult.proof_generation_ms} ms proving · synthetic witness stayed with local prover`, ok: true, proof: `${proofResult.proof_bytes} bytes · ${proofResult.circuit_sizes[0]} ACIR gates`, statement: `${proofResult.public_inputs} public fields · 2 net transfer values` });
  await page.waitForTimeout(1700);
  const verificationStartedMs = Date.now() - recordingStart;
  await setState(page, { label: 'Starting fresh public-only verification', detail: 'The verifier process receives proof, verification key and public inputs only.', ok: false });
  const verifyResult = await run(['exec', 'tsx', 'experiments/ultrahonk/scripts/inventory-verify.mts'], env);
  const verificationFinishedMs = Date.now() - recordingStart;
  if (verifyResult.status !== 'verified' || verifyResult.witness_loaded !== false || verifyResult.altered_public_input_rejected !== true) throw new Error('Fresh public-only verification failed');
  await setState(page, { label: 'Fresh-process proof verification passed', detail: 'Witness not loaded · altered public statement rejected · no chain transaction submitted', ok: true, proof: `${proofResult.proof_bytes} bytes · ${proofResult.proof_sha256.slice(0, 20)}…`, statement: `${proofResult.public_inputs} public fields · output is public` });
  await page.waitForTimeout(6000);
  await context.close();
  await browser.close();
  const recordingEndedMs = Date.now() - recordingStart;
  const recordedPath = await video.path();
  renameSync(recordedPath, sourceVideo);
  const durationResult = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', sourceVideo]);
  const videoDurationMs = Math.floor(Number(JSON.parse(durationResult.stdout).format.duration) * 1000);
  const stamp = (ms) => {
    const total = Math.max(0, Math.floor(ms));
    const hours = Math.floor(total / 3600000);
    const minutes = Math.floor(total / 60000) % 60;
    const seconds = Math.floor(total / 1000) % 60;
    const milli = total % 1000;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(milli).padStart(3, '0')}`;
  };
  const cue = (n, from, to, text) => `${n}\n${stamp(from)} --> ${stamp(to)}\n${text}\n`;
  const srt = [
    cue(1, 0, 7500, 'Clearing Confidential · experimental accepted-inventory proof relation V2'),
    cue(2, 7500, generationFinishedMs, 'Full-ZK proof generation runs locally. The synthetic witness stays with this prover and is not shown in the recording.'),
    cue(3, generationFinishedMs, verificationStartedMs, 'Proof generated. The statement binds inventory roots and public net transfers; individual discharges are not public fields.'),
    cue(4, verificationStartedMs, verificationFinishedMs, 'A separate process checks public proof artifacts and rejects a changed public statement.'),
    cue(5, verificationFinishedMs, Math.min(recordingEndedMs, videoDurationMs), 'No live chain state, operator privacy, Soroban verification or asset settlement is demonstrated.'),
  ].join('\n');
  writeFileSync(captions, srt);
  await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', sourceVideo, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level:v', '4.2', '-movflags', '+faststart', publicationVideo]);
  const sourceBytes = readFileSync(sourceVideo);
  const publicationBytes = readFileSync(publicationVideo);
  const publicFixture = JSON.parse(readFileSync(path.join(fixtureDir, 'result.json'), 'utf8'));
  const metadata = {
    title: 'UltraHonk partial-cycle unique-optimum V2 proof generation and public verification',
    started_at: started,
    source_commit: proofResult.source_commit,
    source_dirty_at_capture: proofResult.source_dirty,
    fixture: fixtureName,
    relation: proofResult.relation,
    proof_generation: { status: proofResult.status, proof_bytes: proofResult.proof_bytes, proof_sha256: proofResult.proof_sha256, public_inputs: proofResult.public_inputs, verification_key_sha256: proofResult.verification_key_sha256, duration_ms: proofResult.proof_generation_ms },
    fresh_verification: { status: verifyResult.status, witness_loaded: verifyResult.witness_loaded, altered_public_input_rejected: verifyResult.altered_public_input_rejected },
    timeline_ms: { generation_finished: generationFinishedMs, verification_started: verificationStartedMs, verification_finished: verificationFinishedMs, recording_ended: recordingEndedMs },
    canonical_fixture: { discharges: [4, 3, 2], weighted_discharge: 17, total_discharge: 9, cash_movement: 2, public_net_transfers: [1, 1] },
    privacy_scope: 'synthetic witness private to one local prover; no operator-private claim; public inputs are roots and net transfers; no live chain state or settlement',
    video: { original: path.basename(sourceVideo), original_sha256: createHash('sha256').update(sourceBytes).digest('hex'), original_bytes: sourceBytes.length, publication_copy: path.basename(publicationVideo), publication_sha256: createHash('sha256').update(publicationBytes).digest('hex'), publication_bytes: publicationBytes.length, captions: path.basename(captions), resolution: '1920x1080', duration_ms: videoDurationMs, caption_source: 'sanitized public-only verification narrative' },
    source_result_fixture_hash: publicFixture.proof_sha256,
  };
  writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`);
  const dimensions = await execFileAsync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name', '-of', 'json', publicationVideo]);
  const stream = JSON.parse(dimensions.stdout).streams[0];
  if (stream.width !== 1920 || stream.height !== 1080 || stream.codec_name !== 'h264') throw new Error(`Unexpected publication video format ${JSON.stringify(stream)}`);
  process.stdout.write(`${JSON.stringify({ status: 'recorded_and_checked', metadata: metadataPath, stream })}\n`);
})().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
