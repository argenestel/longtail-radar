# The Clearing · concept 5

A warm graphite chamber houses three public orders and one opaque, frosted private stop. A narrow coral wick fractures the public panes without reaching the private one. Later, a slower price ribbon reaches the stop: the frost clears from bottom to top, revealing the cyan Shroud seal. As the camera returns, a light shutter closes briefly so the room resets without the shards visibly rewinding. The portrait camera reframes the same stage below the hero copy.

## Render

From the repo root, with the app's dependencies installed and `playwright-core` available:

```sh
PLAYWRIGHT_CORE=/absolute/path/to/playwright-core node brand/concepts/c5/render.mjs
```

`render.mjs` serves only the offline stage and the local Three.js package, captures lossless frames through Chromium/SwiftShader, then uses FFmpeg to write the films and posters under `app/public/concepts/c5/` and the two-row `contact-sheet.jpg` here. The default render is 12 seconds at 24 fps. Nothing from the stage is shipped in the runtime JS.

- `--preview` renders selected moments to the frame directory without encoding.
- `--landscape` or `--portrait` selects one camera; `--encode-only` reuses rendered frames.
- `FRAMES` sets the frame directory (otherwise `shroud-c5-frames` under the OS temp directory). Existing frames are reused; pass `--overwrite` or use a fresh frame directory after editing the stage.
- `CHROMIUM`, `FFMPEG`, and `WORKERS` override the default tools or worker count.

The capture includes the 12-second endpoint and compares it byte-for-byte to frame zero. The encoder omits the duplicate endpoint so the first frame is not held twice on each repeat.
