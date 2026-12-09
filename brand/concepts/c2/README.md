# The veil · concept 02

A graphite textile with a cyan selvedge hangs in front of a cut-metal price ribbon. The first wick breaks the two exposed coral stop planes. The ribbon is diffused through the weave until it reaches the lower, concealed stop; the seam opens around the crossing, stamps the Shroud mark in cyan, then closes.

The 10.7-second sequence starts at 0.96 s so there is already a trace on screen. Review at 0.96 s (intact), 2.4 s (hunt), 7.05 s (proof), and 9.2 s (resealed) at `/?concept=2`. The same artwork is staged to the right on desktop and beneath the copy in portrait.

`app/public/concepts/c2/veil.webp` is the transparent 0.96 s frame, shared by reduced motion, Save-Data, and the WebGL fallback. To regenerate it, use the development page to import `createVeil` from `/src/landing/concepts/c2/veil.ts`. At device scale factor 1, create a renderer with an off-DOM canvas and `mobile = false`, call `resize(1180, 1000)` and `draw(.96)`, and read `canvas.toDataURL('image/png')` in the same task before disposing. Encode to WebP preserving alpha; the landing gradient and copy are not baked in.
