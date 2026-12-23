// The automatic studio: frames the product, lights it, photographs it.
import { TRACE, DEVELOP, SMOOTH } from './tracer.wgsl.js';
import { readModel, MAT } from './model.js';

// key, strip, rim = brightness of the three soft boxes; room = light from everywhere else; gloss = mirror image in the floor.
export const LOOKS = {
  white: { name: 'White', paper: '#ffffff', edge: '#ffffff', key: 7.4, strip: 6, rim: 7, room: .8, gloss: 0, exposure: 1.1 },
  grey: { name: 'Grey', paper: '#c9ccd0', edge: '#8d9196', key: 11, strip: 13, rim: 11, room: .28, gloss: 0, exposure: 1.1 },
  dark: { name: 'Dark', paper: '#26282d', edge: '#08090b', key: 8, strip: 18, rim: 20, room: .05, gloss: 1, exposure: 1.15 },
  sand: { name: 'Sand', paper: '#e9d3bb', edge: '#c9a98a', key: 10, strip: 11, rim: 9, room: .34, gloss: 0, exposure: 1.1 },
};
const lin = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); };
const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = a => Math.hypot(...a), norm = a => { const l = len(a); return a.map(v => v / l); };
const wait = ms => new Promise(r => setTimeout(r, ms));

export class Unsupported extends Error {}

export class Studio {
  constructor({ assets = './' } = {}) { this.assets = assets; this.view = { yaw: -30, tilt: 14, look: 'white', paper: null, margin: .08 }; this.rowsPerJob = 48; this.diet = 0; }

  async init() {
    if (!navigator.gpu) throw new Unsupported('This browser cannot do it yet: it has no WebGPU. Use a current Chrome, Edge or Safari 26, or Firefox on Windows.');
    const ad = await navigator.gpu.requestAdapter(); if (!ad) throw new Unsupported('This browser has WebGPU but found no graphics chip it can use. Check that hardware acceleration is switched on.');
    this.cpu = /swiftshader|llvmpipe|basic render/i.test([ad.info?.vendor, ad.info?.architecture, ad.info?.device, ad.info?.description].join(' ')); // no graphics chip: the processor does the work
    const f = ['shader-f16', 'subgroups', 'timestamp-query'].filter(x => ad.features.has(x)), l = ad.limits;
    const d = this.device = await ad.requestDevice({ requiredFeatures: f, requiredLimits: { maxStorageBufferBindingSize: l.maxStorageBufferBindingSize, maxBufferSize: l.maxBufferSize, maxComputeWorkgroupStorageSize: l.maxComputeWorkgroupStorageSize, maxComputeInvocationsPerWorkgroup: l.maxComputeInvocationsPerWorkgroup, maxComputeWorkgroupSizeX: l.maxComputeWorkgroupSizeX, maxStorageBuffersPerShaderStage: l.maxStorageBuffersPerShaderStage } });
    this.lost = null; d.lost.then(i => { if (i.reason !== 'destroyed') this.lost = i.message || 'unknown reason'; });
    this.gpuErrors = []; d.addEventListener('uncapturederror', e => this.gpuErrors.push(e.error.message));
    const mk = code => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code }), entryPoint: 'main' } });
    [this.trace, this.develop] = await Promise.all([mk(TRACE), mk(DEVELOP)]);
    this.uni = d.createBuffer({ size: 512, usage: 72 }); this.dev = d.createBuffer({ size: 64, usage: 72 });
    this.sampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
  }

  buffer(data) { const b = this.device.createBuffer({ size: Math.max(data.byteLength, 16), usage: 140 }); this.device.queue.writeBuffer(b, 0, data); return b; }

  async load(buffer) {
    this.source = new Blob([buffer]);
    for (;;) try { return await this.open(buffer); } catch (e) { if (this.diet > 1 || !/allocat|memory/i.test(e.message)) throw e; this.diet++; await this.restart(true); buffer = await this.source.arrayBuffer(); }
  }
  async open(buffer) {
    if (!this.device) await this.init();
    const lean = (navigator.deviceMemory || 4) <= 8, m = await readModel(buffer, { draco: this.assets + 'draco/', maxTriangles: lean ? 3e6 : 8e6 });
    this.unload(); this.model = m;
    // All images share one stack of equal squares. Size is chosen so the stack fits an ordinary laptop.
    const n = m.textures.length, big = Math.max(1, ...m.textures.map(t => Math.max(t.image.width, t.image.height))), room = (lean ? 128 : 512) * 2 ** 20 / 4 ** this.diet;
    let S = Math.min(4096, 2 ** Math.round(Math.log2(big))); while (S > 256 && n * S * S * 5.34 > room) S /= 2; if (!n) S = 4;
    const levels = Math.log2(S) + 1, t = this.tex = this.device.createTexture({ size: [S, S, Math.max(n, 1)], format: 'rgba8unorm', mipLevelCount: levels, usage: 22, viewFormats: ['rgba8unorm-srgb'] });
    for (let i = 0; i < n; i++) {
      let src = m.textures[i].image.blob, own = false;
      for (let l = 0; l < levels; l++) {
        const s = S >> l; if (src.width !== s || src.height !== s) { const b = await createImageBitmap(src, { resizeWidth: s, resizeHeight: s, resizeQuality: l ? 'medium' : 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); if (own) src.close(); src = b; own = true; }
        this.device.queue.copyExternalImageToTexture({ source: src }, { texture: t, mipLevel: l, origin: [0, 0, i], premultipliedAlpha: false }, [s, s]);
      }
      if (own) src.close(); m.textures[i].image = null;
    }
    for (let i = 0; i < m.parts; i++) m.materials[i * MAT * 4 + 27] = n ? S : 0;
    this.geo = [m.nodes, m.corners, m.verts, m.materials].map(a => this.buffer(a)); m.nodes = m.corners = m.verts = null;
    const srgb = t.createView({ format: 'rgba8unorm-srgb', dimension: '2d-array', usage: 4 }), data = t.createView({ dimension: '2d-array' });
    this.textures = [srgb, data]; this.textureSize = n ? S : 0; await this.device.queue.onSubmittedWorkDone();
    if (this.colour) this.paint(this.colour);
    return { triangles: m.triangles, materials: m.parts, bare: m.bare, images: n, textureSize: this.textureSize };
  }
  // Gives a colour to files that have none of their own (3D printing and CAD files).
  paint(hex) { this.colour = hex; if (!this.model?.bare || !hex) return; const M = this.model.materials; for (let i = 0; i < this.model.parts; i++) M.set(lin(hex), i * MAT * 4); this.device.queue.writeBuffer(this.geo[3], 0, M); }
  // Ran out of graphics memory, or the chip was reset: start it again and put the model back.
  async restart(empty) {
    try { this.net?.dispose(); } catch {} this.net = null; this.smoother = this.spare = null; try { this.device?.destroy(); } catch {}
    this.geo = this.tex = this.device = null; await wait(600); await this.init(); if (!empty) await this.load(await this.source.arrayBuffer());
  }
  unload() { this.geo?.forEach(b => b.destroy()); this.tex?.destroy(); this.geo = this.tex = null; }

  // Smallest distance at which the whole product fits, centred in the picture.
  frame(aspect, steady) {
    const { yaw, tilt, margin } = this.view, a = yaw * Math.PI / 180, e = tilt * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), ty = Math.tan(12 * Math.PI / 180), tx = ty * aspect, k = 1 - margin * 2;
    const back = [0, Math.sin(e), Math.cos(e)], right = [1, 0, 0], up = cross(back, right);
    const spun = steady ? this.model.points.flatMap(([x, y, z]) => { const r = Math.hypot(x, z); return [0, 45, 90, 135, 180, 225, 270, 315].map(d => [r * Math.cos(d * Math.PI / 180), y, r * Math.sin(d * Math.PI / 180)]); }) : this.model.points;
    const P = spun.map(([x, y, z]) => { const q = [c * x + s * z, y, -s * x + c * z]; return [dot(q, right), dot(q, up), dot(q, back)]; });
    const fit = (i, t) => { let hi = -1e9, lo = -1e9; for (const p of P) { hi = Math.max(hi, p[i] + p[2] * t * k); lo = Math.max(lo, -p[i] + p[2] * t * k); } return [(hi - lo) / 2, (hi + lo) / 2 / (t * k)]; };
    const [x, dx] = fit(0, tx), [y, dy] = fit(1, ty), d = Math.max(dx, dy), eye = [0, 1, 2].map(i => right[i] * x + up[i] * y + back[i] * d);
    return { eye, right: right.map(v => v * tx), up: up.map(v => v * ty), fwd: back.map(v => -v), turn: [c, s], px: 2 * ty };
  }

  uniforms(w, h, n, y0, y1, bounces, gloss) {
    const L = LOOKS[this.view.look], F = this.camera, buf = new ArrayBuffer(512), u = new Uint32Array(buf), f = new Float32Array(buf), paper = lin(this.view.paper || L.paper);
    const boxes = [[[-3.9, 5.0, 3.0], 2.5, 1.9, L.key, [1, .985, .96]], [[4.9, 2.3, 1.2], .5, 2.4, L.strip, [.97, .985, 1]], [[.8, 5.0, -4.4], 2.6, .75, L.rim, [1, 1, 1]]];
    u.set([w, h, y0, y1, n, 7, bounces, boxes.length]); f.set([...F.eye, 0, ...F.right, 0, ...F.up, 0, ...F.fwd, F.px / h, F.turn[0], F.turn[1], L.room, gloss ? L.gloss : 0, ...paper.map(v => Math.min(v, .82)), 0], 8);
    boxes.forEach(([p, hw, hh, e, tint], i) => {
      const nrm = norm(sub([0, .8, 0], p)), r = norm(cross([0, 1, 0], nrm)), up = cross(nrm, r);
      f.set([...p, 4 * hw * hh, ...r.map(v => v * hw), 0, ...up.map(v => v * hh), 0, ...nrm, 0, ...tint.map(v => v * e), 0], 32 + i * 20);
    });
    return buf;
  }

  check() { if (this.lost) throw new Error('The graphics chip stopped (' + this.lost.slice(0, 90) + '). Close other heavy tabs or choose a smaller picture.'); if (this.gpuErrors.length) throw new Error('Graphics error: ' + this.gpuErrors[0].slice(0, 200)); }

  async shoot(o = {}) {
    for (let go = 0; ; go++) {
      try { const r = await this.expose(o); if (go > 2) r.smaller = true; return r; } catch (e) {
        if (e.name === 'AbortError' || go > 2 || !(this.lost || this.gpuErrors.length || /memory|allocat|GPU|graphics|device|Instance/i.test(e.name + ' ' + e.message))) throw e;
        o.onProgress?.({ stage: 'retry' }); if (go) this.diet = 2; await this.restart(); if (go > 1) o = { ...o, width: Math.round((o.width || 1600) * .3) * 2, height: Math.round((o.height || 1200) * .3) * 2 }; // smaller only as the last resort, and we say so
      }
    }
  }
  // Renders in short jobs so the screen stays alive and Windows never thinks the graphics chip has hung.
  async expose({ width = 1600, height = 1200, samples = 32, bounces = 4, transparent = false, denoise = true, steady = false, onProgress, signal, ...view } = {}) {
    Object.assign(this.view, view); const d = this.device, N = width * height, t0 = performance.now(), stop = () => { if (signal?.aborted) throw new DOMException('Stopped', 'AbortError'); this.check(); };
    this.camera = this.frame(width / height, steady);
    const film = d.createBuffer({ size: N * 32, usage: 128 }), out = [1, 2].map(() => d.createBuffer({ size: N * 16, usage: 140 }));
    const bind = (pipe, list) => d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: list.map((r, binding) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r })) });
    const tg = bind(this.trace, [this.uni, ...this.geo, film, ...this.textures, this.sampler, ...out]);
    const go = (pipe, group, x, y) => { const e = d.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, group); p.dispatchWorkgroups(Math.ceil(x / 8), Math.ceil(y / 8)); p.end(); d.queue.submit([e.finish()]); };
    try {
      let first = 0;
      for (let n = 0; n < samples; n++) {
        for (let y = 0; y < height;) {
          stop(); const rows = Math.min(this.rowsPerJob, height - y); d.queue.writeBuffer(this.uni, 0, this.uniforms(width, height, n, y, y + rows, bounces, !transparent));
          const a = performance.now(); go(this.trace, tg, width, rows); await d.queue.onSubmittedWorkDone(); const ms = performance.now() - a;
          this.rowsPerJob = Math.max(8, Math.min(2048, Math.round(this.rowsPerJob * Math.min(2, Math.max(.3, 90 / Math.max(ms, 4))) / 8) * 8)); y += rows;
        }
        if (!n) first = performance.now() - t0; onProgress?.({ stage: 'light', done: n + 1, of: samples, ms: performance.now() - t0 });
      }
      const traced = performance.now() - t0, L = LOOKS[this.view.look], layers = [];
      const shots = (transparent ? [1, 2] : [0]).map(mode => {
        const col = d.createBuffer({ size: N * 16, usage: 140 }); out.push(col);
        const b = new ArrayBuffer(64), f = new Float32Array(b); new Uint32Array(b).set([width, height, mode, samples]); f.set([...lin(this.view.paper || L.paper), 0, ...lin(this.view.paper || L.edge), 0, L.exposure, 1, 0, 0], 4); d.queue.writeBuffer(this.dev, 0, b);
        go(this.develop, bind(this.develop, [this.dev, film, col, out[0], out[1]]), width, height); return col;
      });
      await d.queue.onSubmittedWorkDone(); film.destroy(); stop(); // give the memory back before the cleaner needs it
      for (const col of shots) {
        let src = col; if (denoise) { onProgress?.({ stage: 'clean' }); src = await this.clean(width, height, [col, out[0], out[1]], stop, samples, denoise === 'fast'); }
        layers.push(await this.read(src, N * 16)); stop();
      }
      const white = !transparent && lin(this.view.paper || L.paper).every(v => v > .999);
      return { image: this.encode(layers, width, height, white), ms: performance.now() - t0, first, traced };
    } finally { film.destroy(); out.forEach(b => b.destroy()); }
  }
  // One full turn as an MP4, encoded in the browser.
  async spin({ seconds = 4, fps = 24, samples = 12, onFrame, signal, ...o } = {}) {
    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer'), n = Math.round(seconds * fps), start = o.yaw ?? this.view.yaw, width = o.width & ~1, height = o.height & ~1; let codec, kind;
    for (const [c, k] of [['avc1.640028', 'avc'], ['avc1.42E028', 'avc'], ['vp09.00.40.08', 'vp9']]) if (globalThis.VideoEncoder && (await VideoEncoder.isConfigSupported({ codec: c, width, height, framerate: fps, bitrate: 8e6 })).supported) { codec = c; kind = k; break; }
    if (!codec) throw new Error('This browser cannot save video. Current Chrome and Edge can.');
    const target = new ArrayBufferTarget(), mux = new Muxer({ target, video: { codec: kind, width, height, frameRate: fps }, fastStart: 'in-memory' }); let bad = null;
    const enc = new VideoEncoder({ output: (c, m) => mux.addVideoChunk(c, m), error: e => bad = e }); enc.configure({ codec, width, height, framerate: fps, bitrate: 8e6 });
    const cv = new OffscreenCanvas(width, height), cx = cv.getContext('2d');
    try {
      for (let i = 0; i < n; i++) {
        const { image } = await this.shoot({ ...o, width, height, samples, transparent: false, steady: true, yaw: start + 360 * i / n, signal }); if (bad) throw bad;
        if (image.width === width) cx.putImageData(image, 0, 0); else cx.drawImage(await createImageBitmap(image), 0, 0, width, height);
        const f = new VideoFrame(cv, { timestamp: i * 1e6 / fps, duration: 1e6 / fps }); enc.encode(f, { keyFrame: i % 48 === 0 }); f.close(); onFrame?.(i + 1, n, image);
      }
      await enc.flush(); mux.finalize(); return new Blob([target.buffer], { type: 'video/mp4' });
    } finally { if (enc.state !== 'closed') enc.close(); this.view.yaw = start; }
  }
  async clean(width, height, [c, a, n], stop, passes, fast) {
    if (this.cpu || fast) return this.smooth(width, height, c, a, n, passes);
    if (!this.net) { const { loadDenoiser } = await import('oidn-webgpu'); this.net = await loadDenoiser(this.assets + 'denoise.tza', { device: this.device, hdr: true, targetSubmitMs: 60 }); }
    const im = data => ({ data, width, height }), gone = this.device.lost.then(() => { stop(); throw new Error('The graphics chip stopped.'); });
    return (await Promise.race([this.net.denoise({ color: im(c), albedo: im(a), normal: im(n) }), gone])).output.data;
  }
  async smooth(width, height, c, a, n, passes) {
    const d = this.device; this.smoother ||= d.createComputePipeline({ layout: 'auto', compute: { module: d.createShaderModule({ code: SMOOTH }), entryPoint: 'main' } });
    this.spare?.destroy(); const spare = this.spare = d.createBuffer({ size: width * height * 16, usage: 140 }); let from = c, to = spare;
    for (const step of [1, 2, 4, 8]) {
      const u = d.createBuffer({ size: 32, usage: 72 }), b = new ArrayBuffer(32); new Uint32Array(b).set([width, height]); new Int32Array(b)[2] = step; new Float32Array(b)[4] = 2.2 / Math.sqrt(passes) / Math.sqrt(step); d.queue.writeBuffer(u, 0, b);
      const e = d.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(this.smoother); p.setBindGroup(0, d.createBindGroup({ layout: this.smoother.getBindGroupLayout(0), entries: [u, from, a, n, to].map((buffer, binding) => ({ binding, resource: { buffer } })) })); p.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8)); p.end(); d.queue.submit([e.finish()]); [from, to] = [to, from];
    }
    return from;
  }
  async read(src, size) { const d = this.device, b = d.createBuffer({ size, usage: 9 }), e = d.createCommandEncoder(); e.copyBufferToBuffer(src, 0, b, 0, size); d.queue.submit([e.finish()]); await b.mapAsync(1); const r = new Float32Array(b.getMappedRange().slice(0)); b.destroy(); return r; }
  encode([A, B], w, h, white) {
    // A white backdrop must be exactly 255, or shop pages show a box around the photo. Only near-white is moved, so product colours stay.
    const lift = v => white && v > .86 ? .86 + (v - .86) * 1.38 : v;
    const o = new Uint8ClampedArray(w * h * 4), s = v => 255 * (v <= .0031308 ? 12.92 * Math.max(v, 0) : 1.055 * Math.min(v, 1) ** (1 / 2.4) - .055);
    for (let i = 0; i < o.length; i += 4) {
      const g = ((i * 2654435761 >>> 0) / 4294967296 - .5) * .9; // a trace of grain so smooth backdrops do not show bands
      if (!B) { for (let k = 0; k < 3; k++) { const v = s(lift(A[i + k])); o[i + k] = v > 254.4 ? 255 : v + g; } o[i + 3] = 255; continue; }
      const al = Math.max(0, Math.min(1, (1 - (A[i] - B[i] + A[i + 1] - B[i + 1] + A[i + 2] - B[i + 2]) / 3) * 1.012 - .008)); if (al < .004) continue; for (let k = 0; k < 3; k++) o[i + k] = s(B[i + k] / al) + g; o[i + 3] = al * 255;
    }
    return new ImageData(o, w, h);
  }
}
