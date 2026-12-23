# packshot

**A studio product photo from a 3D model. One command, no Blender, no graphics card.**

![A plain 3D file of a shoe becomes a studio product photo, then turns around](media/hero.gif)

```bash
npx github:ayu2310/packshot shoe.glb
```

That writes `shoe.png`. Or **[open the page](https://ayu2310.github.io/packshot/)**, drop your file on it and press *Save photo*. Your file never leaves your computer.

![Nine products photographed with no settings changed](media/wall.jpg)

Every picture above is one public model, one command, **no settings changed**.

Works with 3D printing files too. `npx github:ayu2310/packshot boat.stl --paint "#e8571c"`:

![An STL file photographed in three colours](media/print.jpg)

## What it does for you

You have a 3D file from Blender, a CAD program, a 3D printing site, an AI 3D generator or your coding agent, and you need a picture of it that looks like a product photo.

- Frames the product and places the lights by itself
- Follows real light: soft shadows, reflections between parts, glass, metal, fabric
- White, grey, dark or sand backdrop, or any colour, or transparent **with the shadow kept**
- Takes `.glb`, `.stl`, `.3mf`, `.obj` and `.ply`
- Turntable video with `--spin`

## How long it takes

Measured on a plain laptop (Ryzen 5 4500U, **no graphics card**, 8 GB memory), Chrome, time to make the photo:

| What | Size | Time |
|---|---|---|
| Shoe, or boombox | 1600 × 1200 | 18 s |
| Shoe | 1200 × 900 | 11 s |
| Shoe, with no graphics chip at all | 640 × 480 | 30 s |
| Turntable video, 96 frames | 720 × 540 | 2 min 35 s |

Add a few seconds for the browser to start. On the page, a first rough picture shows after about 3 s and it follows your mouse while you turn the product.

## Use it from an AI agent

Your agent can take the photo, look at it, and fix the angle itself:

```bash
npx skills add ayu2310/packshot
```

Works with Claude Code, Codex, Cursor and others that read skill files. Or just tell your agent about the command above.

## Options

```
-o <name.png>       choose the name of the picture (an existing one is replaced)
--look <name>       white, grey, dark, sand          --turn <degrees>   turn the product
--color <#rrggbb>   your own backdrop colour         --tilt <degrees>   camera height
--transparent       no backdrop, keep the shadow     --size <WxH>       picture size
--paint <#rrggbb>   colour an .stl or .obj           --samples <n>      finer light, slower
--spin              turntable video (.mp4)
```

Link to any model on the web: `https://ayu2310.github.io/packshot/?model=https://…/model.glb` (the site hosting the file must allow it; GitHub raw files do).

## What it cannot do yet

- No `.step`, `.fbx` or `.blend`: export those as `.glb` first. A `.gltf` must have everything inside one file. No KTX2 textures.
- `.obj` files lose their separate texture files. Use `.glb` to keep materials.
- It does not change your materials. A grey model gives a grey photo.
- One product on a clean backdrop. No rooms, props or scenes.
- Glass bends and tints light, but does not throw bright light patterns on the floor.
- Animated models are photographed in their starting pose.
- The page needs WebGPU: a current Chrome or Edge, Safari 26, or Firefox on Windows. The command needs Node 18.3+ and Chrome, Edge or Chromium. Every change is tested on Windows and Linux with Chrome; other browsers are not tested yet.

## How it works

A small path tracer written for exactly one job, a product on a paper backdrop, running on the graphics chip through WebGPU ([`src/tracer.wgsl.js`](src/tracer.wgsl.js), about 300 lines). It works in slices of under a tenth of a second, so a weak laptop chip is not overloaded. [Open Image Denoise](https://www.openimagedenoise.org/) then removes the grain. The command starts your own browser out of sight, on your own computer, and closes it again.

Build it yourself: `npm install && npm run make`. Test it: `npm test`.

## Credits

Built on [three.js](https://threejs.org), [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh), [oidn-webgpu](https://github.com/pissang/oidn-webgpu), Intel Open Image Denoise and [mp4-muxer](https://github.com/Vanilagy/mp4-muxer). Licences: [THIRD_PARTY.md](THIRD_PARTY.md).

Models from the [Khronos sample collection](https://github.com/KhronosGroup/glTF-Sample-Assets): shoe © Shopify and sofa © Wayfair and watch © Darmstadt Graphics Group (all [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)); boombox, chair, toy car, bottle, camera and corset are CC0. The boat is [3DBenchy](https://3dbenchy.com), CC0. Logos on the models belong to their owners.

MIT licence.
