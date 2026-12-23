import { build } from 'esbuild'; import fs from 'node:fs';
for (const f of fs.readdirSync('docs')) if (f !== 'samples') fs.rmSync('docs/' + f, { recursive: true, force: true }); // the example models live in docs/samples
const r = await build({ entryPoints: ['src/engine.js', 'src/page.js'].filter(f => fs.existsSync(f)), bundle: true, splitting: true, format: 'esm', minify: true, outdir: 'docs', target: 'es2022', metafile: true });
fs.cpSync('node_modules/three/examples/jsm/libs/draco/gltf', 'docs/draco', { recursive: true }); fs.copyFileSync('assets/denoise.tza', 'docs/denoise.tza');
fs.writeFileSync('docs/.nojekyll', ''); fs.copyFileSync('assets/denoise-LICENSE.txt', 'docs/denoise-LICENSE.txt');
for (const f of fs.readdirSync('src')) if (/\.(html|css)$/.test(f)) fs.copyFileSync('src/' + f, 'docs/' + f);
console.log(Object.entries(r.metafile.outputs).map(([k, v]) => k + ' ' + (v.bytes / 1024 | 0) + 'k').join(', '));
