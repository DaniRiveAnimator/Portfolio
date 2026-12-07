# Adding Rive animations and videos

The page is built so it stays smooth with many animations. Anything that
moves should go through the two helpers below rather than its own `new Rive()`
or a bare `<video autoplay>`.

## Rive: `useRive` (src/rive.js)

```jsx
function MyAnimation({ active = true }) {
  const ref = useRef(null);
  useRive(ref, {
    src: "/my-animation.riv",
    artboard: "Main",
    stateMachines: "State Machine 1",
    className: "my-animation-canvas", // style it to fill the wrapper
    active,                           // optional: false pauses it
    onLoad: (rive) => { /* bind view model, set inputs */ },
  });
  return <div ref={ref} className="my-animation" />;
}
```

What it does for you:

- **Loads late.** Nothing is created until the wrapper is within 600px of
  the screen (`loadMargin`).
- **Unloads far away.** Past 1600px (`keepMargin`) the instance and its
  canvas are destroyed, freeing their memory. Coming back is instant: each
  `.riv` is downloaded and parsed once and kept (`loadRiveFile`).
- **One GPU context for all.** Every `useRive` canvas draws through one shared
  WebGL context, so there's no per-animation setup cost and no browser limit
  (about 16 contexts per page) on how many animations there can be.
- **Preload what's further down.** Add a file to the `preloadRiveFiles([...])`
  list in `App` and it's parsed while the page is idle after the hero loads,
  so scrolling never stops to parse it. That call also warms up the shared
  context.
- **Draws only when seen.** It stops completely when it's off screen, when the
  tab is hidden, or when `active` is false.
- **Sharp but not wasteful.** The canvas resolution follows its size, capped
  at 1.5× pixel density (`maxDpr`). On slow devices it drops to 1× for the rest
  of the visit.
- **Frame gate.** Every Rive canvas draws at most 60fps, and at 30fps while
  the page scrolls or on slow devices, so scrolling always gets the CPU first.

Tips for the `.riv` files themselves:

- Keep each file to the artboards the site uses. Delete gallery and test
  artboards, and unused images, fonts and SVG imports, before exporting.
- One artboard with nested artboards (like `eyes.riv`) on one canvas is far
  cheaper than many small canvases.
- Prefer vector shapes over large embedded images. If you need images, export
  them at the size they show on screen.
- Scripts (Luau) run every frame for every path they touch. Cache anything
  that doesn't change between frames, like the tree's turbulence script does.

## Video: `LazyVideo` (src/lazy-video.jsx)

```jsx
<LazyVideo src="/videos/demo.mp4" poster="/videos/demo.webp" className="demo-video" />
```

For decorative looping clips (muted, inline, no controls):

- Nothing downloads until it's near the screen. The poster shows until then.
- It plays only while on screen and the tab is visible.
- Far away, its source is dropped, which frees the video decoder.
- With "reduce motion" turned on, it stays on the poster.

Encoding:

- H.264 MP4, sized to how big the video appears on the page. No 4K for a
  400px box.
- Optionally add WebM/AV1 first through `sources` for smaller files.
- Short loops. Strip the audio track (`ffmpeg -an`).
- Always add a poster: a WebP of the first frame.

```bash
ffmpeg -i in.mov -an -vf "scale=800:-2" -c:v libx264 -crf 26 -preset slow -pix_fmt yuv420p -movflags +faststart out.mp4
ffmpeg -i out.mp4 -frames:v 1 -q:v 80 poster.webp
```
