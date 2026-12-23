const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../../..');
const dir = path.join(root, 'evidence/video');
const temp = path.resolve(root, '..', '.cc-proof-work', 'recordings');
const stem = 'selective-disclosure-local-v1';
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const stamp = (s) => { const n = Math.max(0, Math.floor(s * 1000)); return `${String(Math.floor(n/3600000)).padStart(2,'0')}:${String(Math.floor(n/60000)%60).padStart(2,'0')}:${String(Math.floor(n/1000)%60).padStart(2,'0')}.${String(n%1000).padStart(3,'0')}`; };
function command(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', timeout: 60000, ...options });
  if (r.status !== 0) throw new Error(`${cmd} exited ${r.status}: ${(r.stderr || '').slice(-1000)}`);
  return r.stdout;
}
async function main() {
  if (command('git', ['status','--porcelain']).trim()) throw new Error('Recording requires a clean source checkout');
  const commit = command('git', ['rev-parse','HEAD']).trim();
  await fs.mkdir(dir,{recursive:true}); await fs.mkdir(temp,{recursive:true,mode:0o700});
  for (const suffix of ['original.webm','sanitized.mp4','captions.vtt','recording.json']) {
    try { await fs.access(path.join(dir,`${stem}-${suffix}`)); throw new Error(`Refusing to overwrite ${suffix}`); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:1920,height:1080},recordVideo:{dir:temp,size:{width:1920,height:1080}}});
  const page = await context.newPage(); const started = Date.now(); const events = [];
  const show = async (stage, message) => { events.push({stage,at:(Date.now()-started)/1000}); await page.evaluate(({stage,message})=>{document.querySelector('#stage').textContent=stage;document.querySelector('#message').textContent=message;},{stage,message}); };
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>body{background:#0b1320;color:#f4f7fb;font:30px Arial;margin:0}main{width:1500px;margin:110px auto}.tag{font-size:20px;letter-spacing:.15em;color:#84ccff}h1{font-size:64px}.card{background:#18263a;border:1px solid #42566e;border-radius:16px;padding:35px}#stage{font-size:40px;color:#64dfab}#message{line-height:1.5}.note{font-size:24px;color:#ffdf9a}</style></head><body><main><div class="tag">CLEARING CONFIDENTIAL · LOCAL RESEARCH</div><h1>Selective disclosure checks</h1><div class="card"><div id="stage">Preparing</div><p id="message"></p></div><p class="note">Synthetic data only. Local off-chain checks; owner identity, current ledger and key custody must be independently authenticated. No clearing proof or settlement.</p></main></body></html>');
  const video = page.video();
  try {
    await show('Checking privacy package','Running the actual local tests for owner consent, recipient binding, encrypted disclosure and rejection paths.');
    await page.waitForTimeout(2000);
    const env = { ...process.env, FORCE_COLOR:'0', CI:'1' };
    const privacy = command('pnpm',['--filter','@clearing-confidential/privacy-core','test'],{env});
    if (!/pass 16\b/.test(privacy) || !/fail 0\b/.test(privacy)) throw new Error('Unexpected privacy test summary');
    await show('Checking Node SDK','Privacy package: 16 tests passed. Running the SDK tests, including a synthetic encrypted disclosure round-trip.');
    await page.waitForTimeout(2000);
    const sdk = command('pnpm',['--filter','@clearing-confidential/sdk','test'],{env});
    if (!/Tests\s+9 passed/.test(sdk)) throw new Error('Unexpected SDK test summary');
    await show('Local checks passed','Privacy package: 16 passed. SDK: 9 passed. These results do not authenticate real participants or prove on-chain settlement.');
    await page.waitForTimeout(4000);
    await context.close(); await browser.close();
    const original=path.join(dir,`${stem}-original.webm`); await fs.rename(await video.path(),original);
    const duration=Number(command('ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',original]).trim());
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid video duration');
    const captions=path.join(dir,`${stem}-captions.vtt`);
    await fs.writeFile(captions,`WEBVTT\n\n${stamp(events[0].at)} --> ${stamp(events[1].at)}\nRunning local synthetic consent and encryption tests.\n\n${stamp(events[1].at)} --> ${stamp(events[2].at)}\nRunning SDK disclosure integration tests.\n\n${stamp(events[2].at)} --> ${stamp(duration)}\nOff-chain research only; no authenticated participant identities or settlement.\n`);
    const sanitized=path.join(dir,`${stem}-sanitized.mp4`);
    command('ffmpeg',['-y','-i',original,'-vf',`subtitles=${captions}:force_style=FontSize=18\\,Outline=2\\,Shadow=0\\,Alignment=2\\,MarginV=20`,'-c:v','libx264','-preset','fast','-crf','21','-pix_fmt','yuv420p','-an',sanitized]);
    const artifacts={}; for (const [name,p] of Object.entries({original,sanitized,captions})) artifacts[name]={path:path.relative(root,p),sha256:sha(await fs.readFile(p))};
    const result={evidence_id:'E-VIDEO-SELECTIVE-DISCLOSURE-LOCAL-V1',recorded_at_utc:new Date().toISOString(),source_commit:commit,duration_seconds:duration,
      tests:{privacy_passed:16,sdk_passed:9},events,artifacts,driver:{path:path.relative(root,__filename),sha256:sha(await fs.readFile(__filename))},
      scope:'Synthetic local tests only; no independently authenticated identity, private computation, on-chain proof or settlement.'};
    await fs.writeFile(path.join(dir,`${stem}-recording.json`),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify(result));
  } catch(e) { await context.close().catch(()=>{}); await browser.close().catch(()=>{}); throw e; }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
