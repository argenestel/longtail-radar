# Shroud hero

From the repository root:

```sh
node brand/hero/render.mjs
```

Requires Node.js, `/usr/bin/chromium`, `/usr/bin/ffmpeg` with `libx264` and `libvpx-vp9`, and `/usr/bin/ffprobe`. The renderer looks for `playwright-core` in `app/node_modules`, then in the project's scratchpad installation. It streams lossless Canvas frames to FFmpeg and writes the three videos and their frame-zero posters to `app/public/hero/` after validation.

`scene.html` is standalone. Add `?play` to preview the loop in Chromium, or `?play&portrait` for the independently staged mobile composition. `window.drawFrame(seconds)` can seek directly without playback state.

The price wick sweeps the coral public stops at about 3.5 s. At 8.62 s, the price reaches the cyan-veiled stop and a pulse and check seal mark its execution. The source closes exactly at 12 s; the videos contain frames 0–359 with no duplicated endpoint. The renderer checks that source frames at 0 and 12 s match byte-for-byte, probes the outputs, and compares decoded first/last luma. `contact-sheet.jpg` samples 12 frames from the desktop MP4. For a quick review without encoding video, append `--preview` to generate desktop and portrait contact sheets from the source.
