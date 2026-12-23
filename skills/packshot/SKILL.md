---
name: packshot
description: Turn a 3D model file (.glb, .stl, .3mf, .obj, .ply) into a realistic studio product photo or a turntable video with one command. Use when someone wants a product shot, hero image, packshot, thumbnail, listing picture or turntable of a 3D model or 3D print file, or when you have just made a 3D model and want to show how it really looks. No Blender and no graphics card needed.
---

# packshot

Makes a photo of a 3D file with real light and shadow, using the Chrome or Edge already installed. Nothing is uploaded.

```bash
npx -y github:ayu2310/packshot model.glb -o photo.png
```

It frames and lights the product by itself. **Look at the picture before you hand it over**, then change only what is wrong:

| What you see | Add |
|---|---|
| We are looking at its back or side | `--turn 150` (degrees; the default is -30) |
| The interesting part is on top | `--tilt 35` (0 = level, 80 = from above) |
| Dark product looks heavy on white, or it is glass, metal or jewellery | `--look dark` or `--look grey` |
| An `.stl` or `.obj` should have another colour | `--paint "#e8571c"` |
| The backdrop must match a brand colour | `--color "#ffcc00"` |
| It goes on top of another design | `--transparent` (the shadow is kept) |
| A tall or wide space to fill | `--size 1200x1500` |
| Someone wants to see all sides | `--spin` (writes an .mp4, takes minutes, so make a photo first) |

Several models at once: `packshot a.glb b.glb`. Add `--json` to get the paths, sizes and times back as data.

## Good to know

- Prefer `.glb`: it is the only one of these that keeps textures, metal and glass. From Blender: File, Export, glTF 2.0, format "glTF Binary". Convert STEP, FBX and .blend to `.glb` first.
- It photographs the materials that are in the file. A `.glb` with no materials comes out plain: set colours, metalness and roughness in the model, not here.
- The model stands on the floor by its lowest point. `.glb` and `.obj` have Y up; `.stl`, `.3mf` and `.ply` have Z up. If it lies on its side, rotate it in the source file.
- On a machine with no graphics chip it uses the processor. Start with `--size 800x600`.
- If it says it needs a browser, set `CHROME_PATH` to a Chrome, Edge or Chromium program.
