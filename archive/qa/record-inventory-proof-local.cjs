const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../../..');
const out = path.join(root, 'evidence/video');
const fixtureName = 'fixtures-video-v2';
const outputFixture = path.join(root, 'experiments/ultrahonk/inventory-link', fixtureName);
const stem = 'inventory-link-local-proof-v2';
// Keep the recorder's in-progress file outside Git so it cannot make the
// proof runner's clean-source check fail. Move the finished recording below.
const recordingDir = path.resolve(root, '..', '.cc-proof-work', 'recordings');
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const t = (seconds) => { const millis = Math.max(0, Math.floor(seconds * 1000)); const h = Math.floor(millis / 3600000); const m = Math.floor(millis / 60000) % 60; const s = Math.floor(millis / 1000) % 60; const ms = millis % 1000; return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(ms).padStart(3,'0')}`; };
async function run(args, env, onChunk) {
  return await new Promise((resolve, reject) => {
    const child = spawn('pnpm', args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore','pipe','pipe'] });
    let stdout=''; let stderr='';
    child.stdout.on('data', (data) => { const text=data.toString(); stdout+=text; onChunk?.(text); });
    child.stderr.on('data', (data) => { stderr+=data.toString(); });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`Process failed with exit code ${code}; ${stderr.slice(-1500)}`)));
  });
}
async function main() {
  await fs.mkdir(out,{recursive:true});
  await fs.mkdir(recordingDir,{recursive:true,mode:0o700});
  for (const p of [outputFixture, ...['original.webm','sanitized.mp4','captions.vtt','recording.json'].map(s=>path.join(out,`${stem}-${s}`))]) {
    try { await fs.access(p); throw new Error(`Refusing to overwrite ${p}`); } catch(e) { if(e.code!=='ENOENT') throw e; }
  }
  const browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1,recordVideo:{dir:recordingDir,size:{width:1920,height:1080}}});
  const page=await context.newPage(); const start=Date.now(); const events=[];
  const update=async (stage,message)=>{ events.push({stage,at:(Date.now()-start)/1000}); await page.evaluate(({stage,message})=>{document.querySelector('#stage').textContent=stage;document.querySelector('#message').textContent=message;},{stage,message}); };
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>body{background:#0b1320;color:#f4f7fb;font:30px Arial,sans-serif;margin:0}main{width:1500px;margin:105px auto}.tag{font-size:20px;letter-spacing:.15em;color:#84ccff}h1{font-size:66px;margin:18px 0}.card{background:#18263a;border:1px solid #42566e;border-radius:16px;padding:35px;margin:25px 0}#stage{color:#64dfab;font-size:40px}#message{color:#dce8f2;font-size:28px;line-height:1.5}.note{color:#ffdf9a;font-size:24px;line-height:1.5}</style></head><body><main><div class="tag">CLEARING CONFIDENTIAL · LOCAL RESEARCH</div><h1>Bounded inventory proof</h1><div class="card"><div id="stage">Preparing</div><p id="message">The recording will run proof generation and public verification on synthetic inputs.</p></div><p class="note">Fixed three-party / two-obligation research circuit. One local prover sees the synthetic witness. This does not authenticate on-chain state or authorize settlement.</p></main></body></html>`);
  const video=page.video();
  try {
    await update('Generating proof','Compiling the committed circuit, checking synthetic inventory roots and producing a full-ZK proof locally.');
    const raw=await run(['exec','tsx','experiments/ultrahonk/scripts/inventory-link.mts','--prove'], {CC_INVENTORY_FIXTURE_NAME:fixtureName,CC_INVENTORY_TEST_SEED:'7',NODE_OPTIONS:'--max-old-space-size=8192'}, (chunk)=>{ if(chunk.includes('Generated proof')) void update('Proof generated','The local prover has produced the public proof. Verification is in progress.'); });
    const lines=raw.trim().split('\n'); const result=JSON.parse(lines.at(-1));
    if(result.status!=='local_zk_proof_verified' || result.source_dirty!==false) throw new Error('Proof run did not report a clean successful source checkpoint');
    await update('Verifying public artifacts','A fresh process is checking the proof and an altered public input without loading the witness.');
    const verifyRaw=await run(['exec','tsx','experiments/ultrahonk/scripts/inventory-verify.mts'],{CC_INVENTORY_FIXTURE_NAME:fixtureName});
    const verify=JSON.parse(verifyRaw.trim().split('\n').at(-1));
    if(verify.status!=='verified' || !verify.altered_public_input_rejected || verify.witness_loaded!==false) throw new Error('Independent process verification failed');
    await update('Verified locally',`Proof: ${result.proof_bytes} bytes · Generation: ${result.proof_generation_ms} ms · Verification: ${result.verification_ms} ms. Altered public input rejected.`);
    await page.waitForTimeout(4000);
    await context.close(); await browser.close();
    const original=path.join(out,`${stem}-original.webm`); await fs.rename(await video.path(),original);
    const wallElapsed=(Date.now()-start)/1000;
    const probe=spawnSync('ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',original],{encoding:'utf8'});
    const duration=Number(probe.stdout.trim());
    if(probe.status!==0 || !Number.isFinite(duration) || duration<=0) throw new Error('Could not determine the recorded video duration');
    const captions=path.join(out,`${stem}-captions.vtt`);
    const first=events.find(e=>e.stage==='Generating proof')?.at ?? 0;
    const verification=events.find(e=>e.stage==='Verifying public artifacts')?.at ?? duration-5;
    const complete=events.find(e=>e.stage==='Verified locally')?.at ?? duration-4;
    await fs.writeFile(captions,`WEBVTT\n\n${t(first)} --> ${t(verification)}\nA single local prover generates a proof for a bounded synthetic inventory.\n\n${t(verification)} --> ${t(complete)}\nA fresh process verifies public proof artifacts and rejects an altered public input.\n\n${t(complete)} --> ${t(duration)}\nFixed research fixture only; no authenticated Stellar settlement or operator privacy.\n`);
    const sanitized=path.join(out,`${stem}-sanitized.mp4`);
    const ffmpeg=spawnSync('ffmpeg',['-y','-i',original,'-vf',`subtitles=${captions}:force_style=FontSize=18\\,Outline=2\\,Shadow=0\\,Alignment=2\\,MarginV=20`,'-c:v','libx264','-preset','fast','-crf','21','-pix_fmt','yuv420p','-an',sanitized],{encoding:'utf8'});
    if(ffmpeg.status!==0) throw new Error(`Caption render failed: ${ffmpeg.stderr.slice(-1000)}`);
    const artifacts={}; for(const [name,p] of Object.entries({original,sanitized,captions})) artifacts[name]={path:path.relative(root,p),sha256:hash(await fs.readFile(p))};
    const record={evidence_id:'E-VIDEO-INVENTORY-LINK-LOCAL-V1',recorded_at_utc:new Date().toISOString(),source_commit:result.source_commit,fixture_name:fixtureName,proof_sha256:result.proof_sha256,verification_key_sha256:result.verification_key_sha256,recorded_duration_seconds:duration,wall_elapsed_seconds:wallElapsed,events,artifacts,driver:{path:path.relative(root,__filename),sha256:hash(await fs.readFile(__filename))},scope:'Synthetic fixed-shape local proof generation and public verification. One process sees the complete witness; no live inventory authentication, confidential transfer, Soroban verifier or settlement.'};
    await fs.writeFile(path.join(out,`${stem}-recording.json`),JSON.stringify(record,null,2)+'\n');
    process.stdout.write(JSON.stringify(record,null,2)+'\n');
  } catch(e) { await context.close().catch(()=>{}); await browser.close().catch(()=>{}); throw e; }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
