// Reads a .glb/.gltf and turns it into the flat arrays the renderer needs. Everything stays in this tab.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { computeMorphedAttributes, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBVH, MeshBVHUniformStruct, SAH, CENTER } from 'three-mesh-bvh';

export const MAT = 16; // vec4s per material
const oct = (x, y, z) => {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1; let u = x / s, v = y / s;
  if (z < 0) { const t = u; u = (1 - Math.abs(v)) * (t < 0 ? -1 : 1); v = (1 - Math.abs(t)) * (v < 0 ? -1 : 1); }
  const q = a => Math.round(Math.max(-1, Math.min(1, a)) * 32767) & 65535; return (q(u) | q(v) << 16) >>> 0;
};

// Width and height from the first bytes of a PNG, JPEG or WebP, without unpacking the picture.
function measure(b) {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (o, n) => String.fromCharCode(...b.subarray(o, o + n));
  if (d.getUint32(0) === 0x89504e47) return [d.getUint32(16), d.getUint32(20)];
  if (tag(8, 4) === 'WEBP') { const k = tag(12, 4); if (k === 'VP8X') return [1 + (d.getUint32(24, true) & 0xffffff), 1 + (d.getUint32(27, true) & 0xffffff)]; if (k === 'VP8L') { const v = d.getUint32(21, true); return [1 + (v & 0x3fff), 1 + (v >> 14 & 0x3fff)]; } return [d.getUint16(26, true) & 0x3fff, d.getUint16(28, true) & 0x3fff]; }
  if (d.getUint16(0) === 0xffd8) for (let i = 2; i + 9 < b.length;) { const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [d.getUint16(i + 7), d.getUint16(i + 5)]; i += 2 + d.getUint16(i + 2); }
  return [2048, 2048];
}
// Keeps every image packed until it is needed. Unpacking them all at once can run a laptop out of memory.
const packedImages = parser => {
  const seen = {};
  parser.loadTextureImage = (_, si) => seen[si] ||= (async () => {
    const im = parser.json.images[si]; let bytes;
    if (im.bufferView !== undefined) bytes = new Uint8Array(await parser.getDependency('bufferView', im.bufferView));
    else if (/^data:/.test(im.uri || '')) bytes = new Uint8Array(await (await fetch(im.uri)).arrayBuffer());
    else throw new Error('fetch: external image');
    const [width, height] = measure(bytes), t = new THREE.Texture({ width, height, blob: new Blob([bytes]) }); t.flipY = false; return t;
  })();
  return { name: 'packed-images' };
};

// 3D printing and CAD files: shape only. They are told apart by their first bytes, not by their name.
async function readShape(buffer) {
  const u = new Uint8Array(buffer), head = new TextDecoder().decode(u.subarray(0, 1024)), size = u.length >= 84 ? 84 + new DataView(buffer).getUint32(80, true) * 50 : 0; let root, up = true;
  if (size === u.length || /^\s*solid[\s\S]*facet/.test(head)) root = (await import('three/examples/jsm/loaders/STLLoader.js')).STLLoader;
  else if (/^ply\s/.test(head)) root = (await import('three/examples/jsm/loaders/PLYLoader.js')).PLYLoader;
  else if (u[0] === 0x50 && u[1] === 0x4b) root = (await import('three/examples/jsm/loaders/3MFLoader.js')).ThreeMFLoader;
  else if (/^(v|o|g|#|mtllib|vn)\s/m.test(head) && !head.includes('{')) { root = (await import('three/examples/jsm/loaders/OBJLoader.js')).OBJLoader; up = false; }
  else return null;
  let o; try { o = new root().parse(up ? buffer : new TextDecoder().decode(u)); } catch (e) { console.warn(e); throw new Error('This 3D file is damaged or uses something that is not supported yet.'); }
  if (o.isBufferGeometry) o = new THREE.Mesh(o, new THREE.MeshStandardMaterial({ vertexColors: !!o.attributes.color }));
  const plain = new THREE.MeshStandardMaterial({ roughness: .55 });
  o.traverse(m => {
    if (!m.isMesh) return; const n = m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count, own = m.geometry.attributes.color;
    if (n < 2.4e6 && (up || !m.geometry.attributes.normal)) { m.geometry.deleteAttribute('normal'); m.geometry = toCreasedNormals(m.geometry, .6); } // smooth curves, crisp edges
    if (root.name !== 'ThreeMFLoader' || !m.material?.color || Array.isArray(m.material)) m.material = own ? new THREE.MeshStandardMaterial({ roughness: .55, vertexColors: true }) : plain;
  });
  const g = new THREE.Group(); g.add(o); if (up) o.rotation.x = -Math.PI / 2; return { scene: g, bare: true }; // these formats have Z up
}

export async function readModel(buffer, { draco, maxTriangles = 3e6 } = {}) {
  let gltf = await readShape(buffer);
  if (!gltf) try { gltf = await new GLTFLoader().register(packedImages).setMeshoptDecoder(MeshoptDecoder).setDRACOLoader(new DRACOLoader().setDecoderPath(draco)).parseAsync(buffer, ''); } catch (e) {
    const m = String(e?.message || e);
    if (/KTX2/i.test(m)) throw new Error('This file uses KTX2 textures, which are not supported yet. Export it with PNG, JPEG or WebP textures.');
    if (/buffer|load|fetch/i.test(m) && !/magic|JSON/i.test(m)) throw new Error('This .gltf points to other files. Export it as a single .glb file instead.');
    console.warn(e); throw new Error('This is not a 3D file packshot can read. It takes .glb, .stl, .3mf, .obj and .ply.' + (/JSON|magic|header|Invalid typed/i.test(m) ? '' : ' (' + m.slice(0, 120) + ')'));
  }
  const root = gltf.scene || gltf.scenes[0]; root.updateMatrixWorld(true);

  const jobs = []; let tris = 0;
  root.traverseVisible(o => {
    if (!o.isMesh) return;
    let g = o.geometry; if (!g.attributes.position) return;
    if (o.isSkinnedMesh || o.morphTargetInfluences?.some(w => w)) {
      if (o.isSkinnedMesh) o.skeleton.update();
      const m = computeMorphedAttributes(o); g = g.clone(); g.setAttribute('position', m.morphedPositionAttribute); if (m.morphedNormalAttribute) g.setAttribute('normal', m.morphedNormalAttribute);
    }
    if (!g.attributes.normal) { g = g.clone(); g.computeVertexNormals(); }
    const count = g.index ? g.index.count : g.attributes.position.count;
    const parts = Array.isArray(o.material) ? g.groups.map(k => [k.start, Math.min(k.count, count - k.start), o.material[k.materialIndex]]) : [[0, count, o.material]];
    const places = []; if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { const m = new THREE.Matrix4(); o.getMatrixAt(i, m); places.push(m.premultiply(o.matrixWorld)); } else places.push(o.matrixWorld);
    for (const place of places) for (const [start, n, mat] of parts) if (n >= 3) { jobs.push({ g, start, n: n - n % 3, mat, place }); tris += Math.floor(n / 3); }
  });
  if (!tris) throw new Error('There is nothing to photograph in this file: it has no surfaces.');
  if (tris > maxTriangles) throw new Error(`This model has ${(tris / 1e6).toFixed(1)} million triangles; the limit on this device is ${maxTriangles / 1e6} million. Reduce it and try again.`);

  const pos = new Float32Array(tris * 9), vert = new Uint32Array(tris * 12), vf = new Float32Array(vert.buffer), tm = new Uint16Array(tris), mats = new Map();
  const v = new THREE.Vector3(), nm = new THREE.Matrix3(); let t = 0;
  for (const { g, start, n, mat, place } of jobs) {
    if (!mats.has(mat)) mats.set(mat, mats.size);
    const id = mats.get(mat), P = g.attributes.position, N = g.attributes.normal, C = mat.vertexColors ? g.attributes.color : null, X = g.index;
    const T = (mat.map?.channel === 1 && g.attributes.uv1) || g.attributes.uv; nm.getNormalMatrix(place);
    const flip = place.determinant() < 0;
    for (let i = 0; i < n; i += 3, t++) {
      tm[t] = id;
      for (let k = 0; k < 3; k++) {
        const c = flip ? (3 - k) % 3 : k, j = X ? X.getX(start + i + c) : start + i + c, o = t * 12 + k * 4;
        v.fromBufferAttribute(P, j).applyMatrix4(place); pos[t * 9 + k * 3] = v.x; pos[t * 9 + k * 3 + 1] = v.y; pos[t * 9 + k * 3 + 2] = v.z;
        v.fromBufferAttribute(N, j).applyMatrix3(nm).normalize(); vert[o] = oct(v.x, v.y, v.z);
        if (T) { vf[o + 1] = T.getX(j); vf[o + 2] = T.getY(j); }
        const q = a => Math.max(0, Math.min(255, Math.round(a * 255)));
        vert[o + 3] = C ? (q(C.getX(j)) | q(C.getY(j)) << 8 | q(C.getZ(j)) << 16 | (C.itemSize > 3 ? q(C.getW(j)) : 255) << 24) >>> 0 : 0xffffffff;
      }
    }
  }
  // Stand it on the paper: 2 units on its longest side, centred, lowest point at zero.
  const lo = [1e30, 1e30, 1e30], hi = [-1e30, -1e30, -1e30];
  for (let i = 0; i < pos.length; i++) { const a = i % 3; if (pos[i] < lo[a]) lo[a] = pos[i]; if (pos[i] > hi[a]) hi[a] = pos[i]; }
  const size = hi.map((h, i) => h - lo[i]), scale = 2 / Math.max(...size, 1e-9), off = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2];
  if (!Number.isFinite(scale)) throw new Error('This file has broken coordinates and cannot be drawn.');
  for (let i = 0; i < pos.length; i++) pos[i] = (pos[i] - off[i % 3]) * scale;

  const tex = []; // unique images, each with its place in the texture stack
  const slot = (m, kind) => {
    if (!m || !m.image) return [1, 0, 0, -1, 0, 1, 0, 0];
    const key = m.source.uuid + kind; let i = tex.findIndex(x => x.key === key); if (i < 0) { i = tex.length; tex.push({ key, image: m.image }); }
    m.updateMatrix(); const e = m.matrix.elements; return [e[0], e[3], e[6], i, e[1], e[4], e[7], 0];
  };
  const M = new Float32Array(mats.size * MAT * 4);
  for (const [m, id] of mats) {
    const c = m.color || { r: 1, g: 1, b: 1 }, e = m.emissive || { r: 0, g: 0, b: 0 }, ei = m.emissiveIntensity ?? 1, sh = m.sheen ? m.sheenColor : { r: 0, g: 0, b: 0 }, unlit = m.isMeshBasicMaterial;
    const vol = m.thickness > 0, ad = (m.attenuationDistance ?? Infinity) * scale, ac = m.attenuationColor || { r: 1, g: 1, b: 1 }, fog = k => vol && Number.isFinite(ad) ? -Math.log(Math.max(k, 1e-3)) / ad : 0;
    M.set([
      c.r, c.g, c.b, m.opacity ?? 1,
      unlit ? 0 : m.metalness ?? 0, unlit ? 1 : m.roughness ?? 1, m.transmission || 0, m.ior || 1.5,
      e.r * ei, e.g * ei, e.b * ei, m.clearcoat || 0,
      sh.r * (m.sheen || 0), sh.g * (m.sheen || 0), sh.b * (m.sheen || 0), m.sheenRoughness || 0,
      m.clearcoatRoughness || 0, m.normalScale?.x ?? 1, m.alphaTest || .5, m.alphaTest > 0 ? 1 : m.transparent ? 2 : 0,
      fog(ac.r), fog(ac.g), fog(ac.b), 0,
      m.specularIntensity ?? 1, vol ? 1 : 0, 0, 0,
      0, 0, 0, 0,
      ...slot(m.map, 's'), ...slot(m.roughnessMap || m.metalnessMap, 'd'), ...slot(m.normalMap, 'd'), ...slot(m.emissiveMap, 's'),
    ], id * MAT * 4);
  }

  // The search tree that finds what each ray hits.
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const ix = new Uint32Array(tris * 3); for (let i = 0; i < ix.length; i++) ix[i] = i; geo.setIndex(new THREE.BufferAttribute(ix, 1));
  const flat = new MeshBVHUniformStruct(); flat.updateFrom(new MeshBVH(geo, { strategy: tris > 4e5 ? CENTER : SAH, maxLeafSize: 4 }));
  const bb = flat.bvhBounds.image, cc = flat.bvhContents.image, bs = bb.data.length / (bb.width * bb.height), cs = cc.data.length / (cc.width * cc.height), count = Math.floor(cc.data.length / cs);
  const nodes = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) { nodes[8 * i + k] = bb.data[2 * bs * i + k]; nodes[8 * i + 4 + k] = bb.data[bs * (2 * i + 1) + k]; }
    const x = cc.data[cs * i], y = cc.data[cs * i + 1], leaf = x >= 65536; nodes[8 * i + 3] = leaf ? x & 65535 : 0; nodes[8 * i + 7] = leaf ? y : i + y;
  }
  const corners = new Float32Array(tris * 12), verts = new Uint32Array(tris * 12);
  for (let i = 0; i < tris; i++) {
    const s = ix[i * 3] / 3 | 0, r = ix[i * 3] % 3, P = k => s * 9 + ((r + k) % 3) * 3, a = P(0), b = P(1), c = P(2), o = i * 12, id = tm[s], m = id * MAT * 4;
    for (let k = 0; k < 3; k++) { corners[o + k] = pos[a + k]; corners[o + 4 + k] = pos[b + k] - pos[a + k]; corners[o + 8 + k] = pos[c + k] - pos[a + k]; verts.set(vert.subarray(s * 12 + ((r + k) % 3) * 4, s * 12 + ((r + k) % 3) * 4 + 4), o + k * 4); }
    corners[o + 3] = id; corners[o + 7] = Math.max(M[m + 6] * (1 - M[m + 4]), M[m + 19] === 2 ? 1 - M[m + 3] : 0);
  }
  // A few thousand points are enough to frame the picture tightly.
  const step = Math.max(1, Math.floor(tris * 3 / 9000)), pts = []; for (let i = 0; i < tris * 3; i += step) pts.push([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) { let b = 0; for (let i = 1; i < tris * 3; i++) if (s * pos[i * 3 + a] > s * pos[b * 3 + a]) b = i; pts.push([pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]]); }
  return { nodes, corners, verts, materials: M, textures: tex, points: pts, triangles: tris, parts: mats.size, size, bare: !!gltf.bare && ![...mats.keys()].some(m => m.vertexColors) };
}
