import { Studio, LOOKS, Unsupported } from './studio.js';
const $ = q => document.querySelector(q), studio = window.studio = new Studio({ assets: './' }), canvas = $('#photo'), ctx = canvas.getContext('2d');
const SAMPLES = [
  { id: 'shoe', name: 'Shoe', dot: '#1580ad', look: 'white', credit: 'Shoe model: Shopify, CC BY 4.0' },
  { id: 'watch', name: 'Watch', dot: '#c9a24a', look: 'dark', credit: 'Watch model: Darmstadt Graphics Group, CC BY 4.0' },
  { id: 'chair', name: 'Chair', dot: '#f0552f', yaw: -32, tilt: 12, look: 'sand', credit: 'Chair model: Wayfair, CC0' },
  { id: 'boat', file: 'boat.stl', name: 'Print (.stl)', dot: '#e8571c', yaw: 28, tilt: 18, look: 'white', credit: '3DBenchy, CC0' },
  { id: 'boombox', name: 'Boombox', dot: '#33373c', look: 'grey', credit: 'Boombox model: Microsoft, CC0' },
];
const SHAPES = { wide: ['Wide', 4 / 3], square: ['Square', 1], tall: ['Tall', 4 / 5], banner: ['Banner', 16 / 9] };
const S = { look: 'white', paper: null, shape: 'wide', yaw: -30, tilt: 14, cut: false, name: 'photo', ready: false, final: null };
let job = null, busy = Promise.resolve();

const say = (t, bad) => { $('#status').textContent = t; $('#status').className = bad ? 'bad' : ''; };
const bar = f => { $('#bar').hidden = f == null; $('#bar i').style.width = (f || 0) * 100 + '%'; };
const size = long => { const a = SHAPES[S.shape][1], w = a >= 1 ? long : long * a, h = a >= 1 ? long / a : long; return { width: Math.round(w / 8) * 8, height: Math.round(h / 8) * 8 }; };
const show = im => { if (canvas.width !== im.width || canvas.height !== im.height) { canvas.width = im.width; canvas.height = im.height; } canvas.style.setProperty('--a', SHAPES[S.shape][1]); ctx.putImageData(im, 0, 0); canvas.classList.toggle('clear', S.cut); };
const view = () => ({ look: S.look, paper: S.paper, yaw: S.yaw, tilt: S.tilt, transparent: S.cut });
const actions = on => { $('#save').disabled = $('#spin').disabled = !on; };

// Only one picture is ever being made. A newer request stops the older one within a tenth of a second.
function run(work) {
  job?.abort(); const c = job = new AbortController(), prev = busy;
  return busy = (async () => { await prev.catch(() => {}); if (c.signal.aborted) return; try { await work(c.signal); } catch (e) { if (e.name !== 'AbortError') { console.error(e); bar(null); say(e.message, true); } } })();
}
let dragging = false;
const photograph = () => run(async signal => {
  if (!S.ready) return; S.final = null; actions(false); const v = view();
  if (dragging) { show((await studio.shoot({ ...v, transparent: false, ...size(440), samples: 2, bounces: 3, denoise: 'fast', signal })).image); return; }
  show((await studio.shoot({ ...v, transparent: false, ...size(640), samples: 4, denoise: 'fast', signal })).image);
  const t = performance.now(), r = await studio.shoot({ ...v, ...size(studio.cpu ? 1200 : 1600), samples: 40, signal, onProgress: p => { if (p.stage === 'light') { bar(p.done / p.of * .85); say('Taking the photo'); } if (p.stage === 'clean') { bar(.9); say('Cleaning up the grain'); } if (p.stage === 'retry') say('Low on graphics memory, trying again'); } });
  show(r.image); S.final = r.image; bar(null); say(`${r.image.width} × ${r.image.height}, taken in ${Math.max(1, Math.round((performance.now() - t) / 1000))} s${r.smaller ? '. Smaller than usual: this computer is low on memory' : ''}`); actions(true);
});

const open = (get, name, extra = {}) => run(async signal => {
  S.ready = false; S.final = null; actions(false); bar(null); say('Opening ' + name); $('#credit').textContent = extra.credit || '';
  const data = await get(); if (signal.aborted) return; const info = await studio.load(data);
  Object.assign(S, { ready: true, name: name.replace(/\.[^.]+$/, ''), yaw: extra.yaw ?? -30, tilt: extra.tilt ?? 14 }); if (extra.look) pick('look', extra.look); $('#paints').hidden = !info.bare; setTimeout(photograph);
});
const openFile = f => { if (!f) return; for (const i of document.querySelectorAll('[name=sample]')) i.checked = false; open(() => f.arrayBuffer(), f.name); };

function options(box, name, list, on) {
  for (const [id, label, style] of list) { const l = document.createElement('label'); l.className = 'opt'; l.innerHTML = '<input type="radio"><i></i>'; const i = l.firstChild; i.name = name; i.value = id; l.children[1].style.cssText = style; l.append(label); i.onchange = () => on(id); $(box).append(l); }
}
const pick = (name, id) => { S[name] = id; if (name === 'look') S.paper = null; const i = document.querySelector(`[name=${name}][value=${id}]`); if (i) i.checked = true; };
options('#samples', 'sample', SAMPLES.map(s => [s.id, s.name, `background:${s.dot}`]), id => { const s = SAMPLES.find(x => x.id === id); open(async () => (await fetch(`./samples/${s.file || id + '.glb'}`)).arrayBuffer(), s.name, s); });
options('#looks', 'look', Object.entries(LOOKS).map(([k, l]) => [k, l.name, `background:linear-gradient(${l.paper},${l.edge})`]), id => { pick('look', id); photograph(); });
const PAINTS = { light: ['Light', '#d9d9d6'], black: ['Black', '#1d1e20'], orange: ['Orange', '#e8571c'], blue: ['Blue', '#1f63b5'], green: ['Green', '#2f8f4e'], yellow: ['Yellow', '#e9b71a'] };
options('#paints', 'paint', Object.entries(PAINTS).map(([k, [n, c]]) => [k, n, `background:${c}`]), id => { studio.paint(PAINTS[id][1]); photograph(); }); studio.colour = PAINTS.orange[1]; document.querySelector('[value=orange]').checked = true;
{ const l = document.createElement('label'); l.className = 'opt any'; l.innerHTML = '<input type="color" value="#7fb6a6" aria-label="Your own backdrop colour"><i style="background:conic-gradient(#f04a23,#f2c230,#3aa76d,#2f7de0,#a04fd0,#f04a23)"></i>Any colour'; l.firstChild.oninput = e => { document.querySelectorAll('[name=look]').forEach(i => i.checked = false); const n = parseInt(e.target.value.slice(1), 16), b = (n >> 16) * .3 + (n >> 8 & 255) * .59 + (n & 255) * .11; S.look = b < 70 ? 'dark' : 'sand'; S.paper = e.target.value; l.children[1].style.background = e.target.value; photograph(); }; $('#looks').append(l); }
options('#shapes', 'shape', Object.entries(SHAPES).map(([k, [n, a]]) => [k, n, `aspect-ratio:${a}`]), id => { pick('shape', id); photograph(); });
pick('shape', 'wide'); pick('look', 'white');
$('#cut').onchange = e => { S.cut = e.target.checked; photograph(); };
$('#file').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };

// Turning: drag, or arrow keys.
let from = null; const turn = (dx, dy) => { S.yaw += dx; S.tilt = Math.max(-2, Math.min(80, S.tilt + dy)); photograph(); };
canvas.onpointerdown = e => { if (!S.ready) return; canvas.setPointerCapture(e.pointerId); from = [e.clientX, e.clientY]; };
canvas.onpointermove = e => { if (!from) return; const dx = e.clientX - from[0], dy = e.clientY - from[1]; if (!dragging && Math.hypot(dx, dy) < 4) return; dragging = true; from = [e.clientX, e.clientY]; S.yaw += dx * .45; S.tilt = Math.max(-2, Math.min(80, S.tilt + dy * .3)); if (!canvas.wait) { canvas.wait = true; busy.then(() => { canvas.wait = false; if (dragging) photograph(); }); } };
canvas.onpointerup = canvas.onpointercancel = () => { from = null; if (dragging) { dragging = false; photograph(); } };
canvas.onkeydown = e => { const k = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key]; if (k && S.ready) { e.preventDefault(); turn(...k); } };

for (const t of ['dragenter', 'dragover']) addEventListener(t, e => { e.preventDefault(); $('#hover').hidden = false; });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('#hover').hidden = true; });
addEventListener('drop', e => { e.preventDefault(); $('#hover').hidden = true; openFile(e.dataTransfer.files[0]); });

const give = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); };
$('#save').onclick = () => S.final && canvas.toBlob(b => give(b, S.name + '.png'));
$('#spin').onclick = () => {
  if ($('#spin').dataset.on) { job?.abort(); return; }
  const b = $('#spin'), was = S.final;
  run(async signal => {
    b.dataset.on = 1; b.textContent = 'Stop'; b.disabled = false; $('#save').disabled = true; const t = performance.now();
    try { const blob = await studio.spin({ ...view(), ...size(960), signal, onFrame: (i, n, im) => { show(im); bar(i / n); const left = (performance.now() - t) / i * (n - i) / 1000; say(`Filming, ${left > 90 ? Math.round(left / 60) + ' min' : Math.ceil(left / 5) * 5 + ' s'} left`); } }); give(blob, S.name + '-turntable.mp4'); say('Video saved'); }
    finally { delete b.dataset.on; b.textContent = 'Save turntable video'; bar(null); if (was) { S.final = was; show(was); actions(true); if (signal.aborted) say('Stopped'); } }
  });
};

// Start: ?model=<address of a .glb> opens that file, otherwise the first example.
(async () => {
  try { await studio.init(); } catch (e) { say(e instanceof Unsupported ? e.message : 'The graphics chip could not be started. ' + e.message, true); $('aside').inert = true; $('aside').style.opacity = .4; return; }
  const u = new URLSearchParams(location.search).get('model');
  if (u) open(async () => { let r; try { r = await fetch(u); } catch { throw new Error('That site does not let its files be opened from here. Download the model and drop it on this page.'); } if (!r.ok) throw new Error('Could not download that model (' + r.status + ').'); return r.arrayBuffer(); }, u.split('/').pop().split('?')[0] || 'model.glb');
  else { const i = document.querySelector('[name=sample]'); i.checked = true; i.onchange(); }
})();
