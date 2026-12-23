// The studio without the page around it, for the command-line tool.
import { Studio, LOOKS } from './studio.js';
const studio = new Studio({ assets: './' }), png = async im => { const c = new OffscreenCanvas(im.width, im.height); c.getContext('2d').putImageData(im, 0, 0); return c.convertToBlob({ type: 'image/png' }); };
const BAD = /not a 3D file|is damaged|nothing to photograph|KTX2|points to other files|million triangles|broken coordinates/;
const tell = (kind, body = '', head = {}) => fetch('./tell/' + kind, { method: 'POST', body, headers: head });
const b64 = async b => { const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
window.api = { looks: LOOKS, studio, load: async url => studio.load(await (await fetch(url)).arrayBuffer()), shoot: async o => { const { image, ...r } = await studio.shoot(o); return { ...r, png: await b64(await png(image)) }; }, spin: async o => b64(await studio.spin(o)) };
if (location.hash === '#job') (async () => {
  try {
    const jobs = await (await fetch('./job')).json();
    try { await studio.init(); } catch (e) { return void await tell('nogpu', e.message); }
    await tell('ready', studio.cpu ? 'cpu' : 'gpu');
    for (const [i, j] of jobs.entries()) {
      studio.colour = j.paint; let info; try { info = await studio.load(await (await fetch('./model/' + i)).arrayBuffer()); } catch (e) { if (!BAD.test(e?.message)) throw e; await tell('bad/' + i, e.message); continue; } // one bad file does not stop the others
      const o = { ...j, ...(studio.cpu && !j.samples ? { samples: 24 } : {}) };
      if (j.spin) { const v = await studio.spin({ ...o, onFrame: (a, n) => tell('progress', JSON.stringify([i, a / n])) }); await tell('done/' + i, v); continue; }
      let last = 0; const r = await studio.shoot({ ...o, onProgress: p => { if (p.stage === 'light' && performance.now() - last > 400) { last = performance.now(); tell('progress', JSON.stringify([i, p.done / p.of * .9])); } } });
      await tell('done/' + i, await png(r.image), { 'x-info': JSON.stringify({ width: r.image.width, height: r.image.height, triangles: info.triangles, painted: !!info.bare, seconds: +(r.ms / 1000).toFixed(1), ...(r.smaller ? { smaller: true } : {}) }) });
    }
    await tell('end');
  } catch (e) { await tell('fail', String(e?.message || e)); }
})();
