#!/usr/bin/env node
// packshot model.glb  ->  model.png       Uses the Chrome or Edge you already have. Nothing is uploaded.
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { randomBytes } from 'node:crypto'; import { fileURLToPath } from 'node:url'; import { parseArgs } from 'node:util';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs'), LOOKS = ['white', 'grey', 'dark', 'sand'];
const HELP = `packshot: a studio product photo from a 3D model

  packshot model.glb                    model.png, 1600 x 1200, white backdrop
  packshot model.glb -o hero.png        choose the name
  packshot a.glb b.stl c.3mf            one photo each

  --look <name>       ${LOOKS.join(', ')}                        (default white)
  --color <#rrggbb>   your own backdrop colour
  --paint <#rrggbb>   colour the product, for files without colours (.stl, .obj)
  --transparent       no backdrop, keep the shadow
  --turn <degrees>    turn the product                     (default -30)
  --tilt <degrees>    camera height, 0 = level, 80 = above (default 14)
  --size <WxH>        picture size                         (default 1600x1200)
  --samples <n>       more = finer light, slower           (default 40)
  --spin              a turntable video (.mp4) instead of a photo
  --json              print the result as JSON

Needs Chrome, Edge or Chromium. Set CHROME_PATH if it is not found.`;
const die = (m, c = 1) => { console.error('packshot: ' + m); process.exit(c); };

let a; try { a = parseArgs({ allowPositionals: true, options: { out: { type: 'string', short: 'o' }, look: { type: 'string', default: 'white' }, color: { type: 'string' }, paint: { type: 'string' }, transparent: { type: 'boolean' }, turn: { type: 'string', default: '-30' }, tilt: { type: 'string', default: '14' }, size: { type: 'string' }, samples: { type: 'string' }, spin: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } }, args: process.argv.slice(2).map((x, i, l) => /^-\d/.test(l[i + 1] || '') && /^--(turn|tilt)$/.test(x) ? x + '=' + l[i + 1] : x).filter((x, i, l) => !(/^-\d/.test(x) && /^--(turn|tilt)=/.test(l[i - 1] || ''))) }); } catch (e) { die(e.message + '\nTry: packshot --help'); }
const o = a.values, files = a.positionals;
if (o.version) { console.log(JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'package.json'))).version); process.exit(0); }
if (o.help || !files.length) { console.log(HELP); process.exit(o.help ? 0 : 1); }
if (!LOOKS.includes(o.look)) die(`--look must be one of: ${LOOKS.join(', ')}`);
for (const k of ['color', 'paint']) if (o[k] && !/^#?[0-9a-f]{6}$/i.test(o[k])) die(`--${k} must look like #ffcc00`);
const size = (o.size || (o.spin ? '960x720' : '1600x1200')).match(/^(\d+)x(\d+)$/); if (!size || +size[1] < 64 || +size[2] < 64 || +size[1] * +size[2] > 17e6) die('--size must look like 1600x1200 (up to 4096x4096)');
for (const k of ['turn', 'tilt', 'samples']) if (o[k] !== undefined && !Number.isFinite(+o[k])) die(`--${k} must be a number`);
if (o.out && files.length > 1) die('-o works with one model at a time');
const ext = o.spin ? '.mp4' : '.png', jobs = files.map(f => {
  if (!fs.existsSync(f)) die(`cannot find ${f}` + (/\.(png|jpe?g|mp4)$/i.test(f) ? '. To choose the name of the picture, use -o' : '')); if (fs.statSync(f).isDirectory()) die(`${f} is a folder. Give me the model files in it.`); if (!/\.(glb|gltf|stl|3mf|obj|ply)$/i.test(f)) die(`${path.basename(f)}: packshot takes .glb, .stl, .3mf, .obj and .ply. Export your model as .glb to keep its colours and materials.`);
  return { file: path.resolve(f), out: path.resolve(o.out || f.replace(/\.[^.]+$/, '') + ext), opt: { look: o.look, paper: o.color ? '#' + o.color.replace('#', '') : null, paint: o.paint ? '#' + o.paint.replace('#', '') : null, transparent: !!o.transparent, yaw: +o.turn, tilt: Math.max(-2, Math.min(89, +o.tilt)), width: +size[1], height: +size[2], spin: !!o.spin, ...(o.samples ? { samples: Math.min(4000, Math.max(1, Math.round(+o.samples))) } : o.spin ? {} : { samples: undefined }) } };
});

// Nothing the user has may be overwritten by accident.
if (o.out && path.extname(o.out).toLowerCase() !== ext) die(`-o must end in ${ext}`);
for (const [i, j] of jobs.entries()) {
  if (fs.existsSync(j.out) && fs.statSync(j.out).isDirectory()) die(`${j.out} is a folder`);
  if (jobs.some((k, n) => n < i && k.out.toLowerCase() === j.out.toLowerCase())) die(`two models would both be saved as ${path.basename(j.out)}. Do them one at a time with -o`);
}

function browser() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const w = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean), list = process.platform === 'win32' ? ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'Chromium\\Application\\chrome.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'].flatMap(p => w.map(d => path.join(d, p)))
    : process.platform === 'darwin' ? ['Google Chrome', 'Microsoft Edge', 'Chromium', 'Brave Browser'].map(n => `/Applications/${n}.app/Contents/MacOS/${n}`)
    : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'].flatMap(n => (process.env.PATH || '').split(':').map(d => path.join(d, n)));
  return list.find(p => fs.existsSync(p)) || die('needs Chrome, Edge or Chromium. Install one, or set CHROME_PATH to its location.');
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };
// One attempt with one browser. mode: 'gpu' or 'cpu' (no graphics chip: the processor does the work).
function attempt(exe, mode, left) {
  return new Promise(resolve => {
    const key = randomBytes(12).toString('hex'), home = fs.mkdtempSync(path.join(os.tmpdir(), 'packshot-browser-')); let child, timer, over = false, slow = mode === 'cpu';
    const unix = process.platform !== 'win32', stop = () => { try { unix ? process.kill(-child.pid, 'SIGKILL') : child.kill(); } catch { child.kill(); } }; // on Mac and Linux the browser's helpers are stopped with it
    const end = async r => {
      if (over) return; over = true; clearTimeout(timer); srv.closeAllConnections?.(); srv.close();
      if (child?.pid && child.exitCode === null) { const gone = new Promise(f => child.once('exit', f)); stop(); await Promise.race([gone, new Promise(f => setTimeout(f, 3000))]); }
      for (let n = 0; n < 8; n++) try { fs.rmSync(home, { recursive: true, force: true }); await new Promise(f => setTimeout(f, 60)); if (!fs.existsSync(home)) break; } catch { await new Promise(f => setTimeout(f, 250)); } // Windows lets go of the files a moment later
      resolve(r);
    };
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => end({ error: 'the browser stopped answering' }), slow ? 300e3 : 90e3); };
    const srv = http.createServer((q, s) => {
      let u = ''; try { u = decodeURIComponent(q.url.split('?')[0]); } catch {} if (!u.startsWith(`/${key}/`)) { s.writeHead(404); return s.end(); } alive(); const p = u.slice(key.length + 2);
      if (q.method === 'POST' && p.startsWith('tell/')) {
        const chunks = []; q.on('data', c => chunks.push(c)); q.on('end', () => {
          s.end(); const body = Buffer.concat(chunks), [, kind, n] = p.split('/');
          if (kind === 'nogpu') return end({ nogpu: true }); if (kind === 'ready') { slow ||= body.toString() === 'cpu'; if (slow && !o.json) console.error('No graphics chip found, using the processor. This is slower.'); }
          if (kind === 'fail') return end({ error: body.toString() }); if (kind === 'end') return end({ ok: true });
          if (kind === 'progress' && process.stderr.isTTY && !o.json) { const [i, f] = JSON.parse(body); process.stderr.write(`\r${path.basename(left[i].file)}  ${Math.round(f * 100)}%  `); }
          if (kind === 'bad') { left[+n].bad = body.toString(); return; }
          if (kind === 'done') { const j = left[+n]; try { fs.mkdirSync(path.dirname(j.out), { recursive: true }); fs.writeFileSync(j.out, body); } catch (e) { j.bad = `cannot write ${j.out} (${e.code || e.message})`; return; } j.done = { model: j.file, file: j.out, bytes: body.length, ...JSON.parse(q.headers['x-info'] || '{}') }; if (!o.json) { if (process.stderr.isTTY) process.stderr.write('\r' + ' '.repeat(50) + '\r'); console.log(j.out + (j.done.seconds ? `  (${j.done.width} x ${j.done.height}, ${j.done.seconds} s)` : '')); if (o.paint && j.done.painted === false) console.error('Note: --paint was not used, because this file has its own colours.'); if (j.done.smaller && !o.json) console.error(`Note: this picture is smaller than you asked for because the computer ran out of memory. Close some programs and run it again.`); } }
        }); return;
      }
      if (p === 'job') { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify(left.map(j => j.opt))); }
      const f = /^model\/\d+$/.test(p) ? left[+p.slice(6)]?.file : path.join(ROOT, path.normalize(p)); if (!f || (!p.startsWith('model/') && !f.startsWith(ROOT + path.sep))) { s.writeHead(404); return s.end(); }
      fs.readFile(f, (e, d) => { s.writeHead(e ? 404 : 200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); s.end(d); });
    });
    srv.listen(0, '127.0.0.1', () => {
      const args = ['--headless=new', `--user-data-dir=${home}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-breakpad', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'];
      if (process.platform === 'linux') args.push('--enable-unsafe-webgpu', '--disable-dev-shm-usage', ...(mode === 'gpu' ? ['--enable-features=Vulkan'] : []), ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []));
      if (mode === 'cpu') args.push('--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', ...(process.platform === 'linux' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--disable-gpu'])); // Linux finds no adapter with --disable-gpu
      child = spawn(exe, [...args, `http://127.0.0.1:${srv.address().port}/${key}/engine.html#job`], { stdio: 'ignore', windowsHide: true, detached: unix });
      child.on('error', e => end({ error: `could not start ${exe}: ${e.message}` })); child.on('exit', () => setTimeout(() => end({ error: 'the browser closed early' }), 1500)); alive();
    });
    for (const g of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(g, async () => { await end({ error: 'stopped' }); process.exit(130); });
  });
}

// If an earlier run was killed, its browser folder is still there. Remove ours that are more than a day old.
for (const f of fs.readdirSync(os.tmpdir())) if (/^packshot-browser-[A-Za-z0-9]{6}$/.test(f)) try { const d = path.join(os.tmpdir(), f); if (Date.now() - fs.statSync(d).mtimeMs > 864e5) fs.rmSync(d, { recursive: true, force: true }); } catch {}

const exe = browser(); let mode = process.env.PACKSHOT_CPU ? 'cpu' : 'gpu', why = '';
for (let n = 0; n < 4; n++) {
  const left = jobs.filter(j => !j.done && !j.bad); if (!left.length) { why = ''; break; } const r = await attempt(exe, mode, left); if (r.ok) { why = ''; break; }
  if (r.nogpu) { if (mode === 'cpu') { why = 'this browser cannot draw 3D here. Update Chrome or Edge and try again.'; break; } mode = 'cpu'; continue; }
  why = r.error; if (/cannot save video|could not start|stopped$/.test(why)) break;
}
if (o.json) console.log(JSON.stringify(jobs.map(j => j.done || { model: j.file, error: j.bad || why || 'failed' }), null, 2));
for (const j of jobs) if (j.bad) console.error(`packshot: ${path.basename(j.file)}: ${j.bad}`);
if (why) die(why);
if (jobs.some(j => j.bad)) process.exit(1);
process.exit(0);
