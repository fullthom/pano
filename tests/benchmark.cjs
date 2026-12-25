// Fixed-seed crops allow direct performance comparisons across engine revisions.
const path = require('node:path');
const root = path.resolve(process.argv[2] || 'app');
const engine = require(path.join(root, 'alignment.js'))();
const renderer = require(path.join(root, 'render.js'))(engine);
const { defaults, layout, render } = renderer;
const w = 640,
  h = 480,
  W = 1840,
  H = 1040;
const scene = new Uint8Array(W * H);
let seed = 900;
for (let i = 0; i < scene.length; i++)
  scene[i] = (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
const frames = [2, 11, 4, 9, 0, 6, 3, 8, 7, 5, 10, 1].map((i) => {
  const x = (i % 4) * 400,
    y = Math.floor(i / 4) * 280;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let v = 0; v < h; v++)
    for (let u = 0; u < w; u++) {
      const c = scene[(y + v) * W + x + u],
        p = (v * w + u) * 4;
      data[p] = data[p + 1] = data[p + 2] = c;
      data[p + 3] = 255;
    }
  return { width: w, height: h, data };
});
const measure = (fn) => {
  const times = [];
  let out;
  for (let i = 0; i < 4; i++) {
    const t = performance.now();
    out = fn();
    if (i > 0) times.push(Math.round(performance.now() - t));
  }
  return [out, times.sort((a, b) => a - b)[1]];
};
const [cal, ms] = measure(() => engine.align(frames));
const plan = layout(cal, frames, defaults);
const [image, draw] = measure(() => render(frames, plan, defaults));
if (Math.abs(image.width - W) > 3 || Math.abs(image.height - H) > 3)
  throw Error('Grid bounds incorrect');
console.log({
  width: image.width,
  height: image.height,
  matches: cal.matches,
  alignMs: ms,
  renderMs: draw,
});
