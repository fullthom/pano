'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../app/alignment')();
const renderer = require('../app/render')(engine);
const projections = ['spherical', 'cylindrical', 'mercator', 'planar', 'stereographic', 'orthographic'];
const { defaults, layout, render, preview, rectangle, fill } = renderer;

function texture(w, h, seed = 300) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const v = seed >>> 24;
    data.set([v, v, v, 255], i * 4);
  }
  return { width: w, height: h, data };
}
function slice(frame, x, width) {
  const height = frame.height,
    data = new Uint8ClampedArray(width * height * 4);
  for (let k = 0; k < height; k++) {
    const p = 4 * (k * frame.width + x);
    data.set(frame.data.subarray(p, p + 4 * width), 4 * k * width);
  }
  return { width, height, data };
}
const field = texture(1200, 320);
const frames = [700, 0, 350].map((x) => slice(field, x, 500));

test('overlap graph orders shuffled crops, even when the end frames do not intersect', () => {
  const cal = engine.align(frames);
  assert.ok(cal.matches > 50);
  const plan = layout(cal, frames, defaults);
  assert.ok(Math.abs(plan.width - 1200) <= 1, plan.width);
  assert.ok(Math.abs(plan.height - 320) <= 1, plan.height);
  const centers = cal.cameras.map((m) => Math.atan2(m[2], m[8]) * cal.focal * 500);
  [350, -350, 0].forEach((x, i) => assert.ok(Math.abs(centers[i] - x) < 0.2, centers[i]));
  const out = preview(frames, plan, defaults);
  assert.ok(out.region.width >= 1195 && out.region.height >= 317);
  const pano = render(frames, plan, defaults, out.region);
  assert.equal(pano.holes, false);
});

test('near-flat narrow overlaps retain their measured displacement', () => {
  const scene = texture(1300, 300, 201);
  const rows = [0, 400, 800].map((x) => slice(scene, x, 500));
  const cal = engine.align(rows);
  const plan = layout(cal, rows, defaults);
  assert.ok(Math.abs(plan.width - 1300) <= 1, plan.width);
});

test('fails clearly for one, featureless, unrelated, or disconnected images', () => {
  assert.throws(() => engine.align([frames[0]]), /at least two/);
  const blank = texture(420, 300);
  blank.data.fill(0);
  assert.throws(() => engine.align([blank, blank]), /overlap/);
  const other = { ...texture(500, 320, 99), name: 'unrelated.jpg' };
  assert.throws(() => engine.align([frames[0], other]), /overlap/);
  assert.throws(() => engine.align([...frames, other]), /unrelated.jpg/);
});

test('spherical and cylindrical projections, tilt, roll, vertical stretch and blend work at export resolution', () => {
  const lenses = {
    focal: 0.8,
    cameras: [engine.rotation(0, -0.3, 0), engine.rotation(0, 0.3, 0)],
    gains: [1, 1.15],
  };
  const sources = frames.slice(0, 2);
  const sphere = layout(lenses, sources, defaults);
  const cylinder = layout(lenses, sources, { ...defaults, projection: 'cylindrical' });
  assert.ok(cylinder.height > sphere.height);
  const warped = { ...defaults, roll: 5, tilt: 10, stretch: 115 };
  const plan = layout(lenses, sources, warped);
  assert.ok(plan.height > sphere.height);
  const { region } = preview(sources, plan, warped);
  const opaque = render(sources, plan, warped, region);
  assert.equal(opaque.holes, false);
  const split = render(sources, plan, { ...warped, blend: 0 }, region);
  assert.notDeepEqual(opaque.data, split.data);
  const native = layout(lenses, sources, { ...warped, exposure: false });
  assert.ok(native.lenses.every((l) => l.gain === 1));
  const reduced = render(sources, plan, warped, region, 0.5);
  assert.equal(reduced.width, Math.round(opaque.width / 2));
  const transparent = render(sources, plan, { ...warped, edges: 'transparent' });
  assert.ok(transparent.holes);
  const expanded = render(sources, plan, { ...warped, edges: 'fill' });
  for (let i = 3; i < expanded.data.length; i += 4) assert.equal(expanded.data[i], 255);
});

test('crop finds the largest covered rectangle, including internal gaps', () => {
  const rows = ['001100', '011111', '011111', '011101', '001100'];
  const data = Uint8ClampedArray.from(
    rows
      .join('')
      .split('')
      .flatMap((c) => [8, 4, 6, 255 * Number(c)])
  );
  assert.deepEqual(rectangle(data, 6, 5), { x: 1, y: 1, width: 5, height: 2 });
});

test('fill preserves covered pixels including true black and handles empty outer rows', () => {
  const data = new Uint8ClampedArray(4 * 7 * 7);
  data.set([0, 0, 0, 255], 4 * 24);
  data.set([50, 20, 40, 255], 4 * 25);
  fill(data, 7, 7);
  for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 255);
  assert.deepEqual([...data.slice(4 * 24, 4 * 26)], [0, 0, 0, 255, 50, 20, 40, 255]);
});

test('large outputs respect the memory and canvas bounds', () => {
  const cal = {
    focal: 1.2,
    cameras: [engine.rotation(0, -0.55, 0), engine.rotation(0, 0.55, 0)],
    gains: [1, 1],
  };
  const plan = layout(
    cal,
    [
      { width: 30000, height: 20000 },
      { width: 30000, height: 20000 },
    ],
    defaults
  );
  assert.ok(plan.limited);
  assert.ok(plan.width * plan.height <= 48000000 && Math.max(plan.width, plan.height) <= 16000);
});

function cut(frame, x, y, width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let v = 0; v < height; v++) {
    const p = 4 * ((y + v) * frame.width + x);
    data.set(frame.data.subarray(p, p + width * 4), v * width * 4);
  }
  return { data, width, height };
}

test('upward and downward sweeps keep the top photo at the top in all projections', () => {
  const scene = texture(300, 1000, 94);
  for (const order of [
    [600, 300, 0],
    [0, 300, 600],
  ]) {
    const shots = order.map((y) => cut(scene, 0, y, 300, 400));
    const cal = engine.align(shots);
    assert.equal(cal.arrangement, 'Vertical');
    assert.ok(cal.cameras[order.indexOf(0)][5] < cal.cameras[order.indexOf(600)][5]);
    for (const projection of projections) {
      const config = { ...defaults, projection };
      const plan = layout(cal, shots, config);
      assert.ok(plan.vertical && Math.abs(plan.height - 1000) <= 1);
      const { region } = preview(shots, plan, config);
      const out = render(shots, plan, config, region);
      assert.ok(out.height >= 996 && out.width >= 296 && !out.holes);
    }
  }
});

test('shuffled and zigzag multi-row photos preserve all six positions', () => {
  const scene = texture(880, 560, 61);
  for (const [order, grid] of [
    [[2, 4, 0, 5, 1, 3], null],
    [[0, 1, 2, 3, 4, 5], { columns: 3, snake: false }],
    [[0, 1, 2, 5, 4, 3], { columns: 3, snake: true }],
  ]) {
    const shots = order.map((i) => cut(scene, (i % 3) * 240, Math.floor(i / 3) * 200, 400, 360));
    const cal = engine.align(shots, undefined, grid);
    assert.equal(cal.arrangement, 'Multi-row');
    cal.cameras.forEach((m, k) => {
      const index = order[k];
      assert.ok(Math.abs(m[2] * cal.focal * 400 - ((index % 3) - 1) * 240) < 0.5);
      assert.ok(Math.abs(m[5] * cal.focal * 400 - (Math.floor(index / 3) - 0.5) * 200) < 0.5);
    });
    const plan = layout(cal, shots, defaults);
    const { region } = preview(shots, plan, defaults);
    assert.ok(region.width >= 876 && region.height >= 556);
    assert.equal(render(shots, plan, defaults, region).holes, false);
  }
  assert.equal(engine.comparisons(36, { columns: 6 }).length, 60);
  assert.throws(() => engine.comparisons(5, { columns: 2 }), /same number/);
});

test('culling off-screen cameras preserves every pixel of a cropped, warped frame', () => {
  const sources = Array.from({ length: 6 }, (_, i) => texture(240, 160, 345 + i));
  for (const vertical of [true, false]) {
    const cal = {
      focal: 0.85,
      vertical,
      gains: sources.map(() => 1),
      cameras: sources.map((_, i) =>
        engine.rotation(
          (vertical ? 0.55 : 0.24) * (0.5 - i / 5) * 3,
          (vertical ? 0.32 : 0.73) * ((i % 3) - 1),
          i * 0.025
        )
      ),
    };
    for (const projection of projections) {
      const config = { ...defaults, projection, roll: 7, tilt: 4, stretch: 113, edges: 'transparent' };
      const plan = layout(cal, sources, config);
      const crop = { x: 17, y: 15, width: plan.width - 40, height: plan.height - 20 };
      const accelerated = render(sources, plan, config, crop, 0.75);
      for (const lens of plan.lenses) lens.bounds = [0, 0, 1, 1];
      const full = render(sources, plan, config, crop, 0.75);
      assert.equal(Buffer.compare(Buffer.from(accelerated.data), Buffer.from(full.data)), 0);
    }
  }
});

test('grid changes reuse matches and balance exposure around overlapping rows', () => {
  const scene = texture(620, 540, 982);
  const ratios = [1, 0.78, 0.88, 0.73];
  const shots = ratios.map((gain, i) => {
    const tile = cut(scene, (i % 2) * 240, Math.floor(i / 2) * 200, 380, 340);
    for (let p = 0; p < tile.data.length; p += 4) {
      for (let c = 0; c < 3; c++) tile.data[p + c] *= gain;
    }
    return tile;
  });
  const cache = new Map(),
    sets = shots.map(engine.features);
  const grid = engine.connect(shots, sets, () => {}, { columns: 2 }, cache);
  assert.equal(cache.size, 4);
  const auto = engine.connect(shots, sets, () => {}, null, cache);
  const size = cache.size;
  engine.connect(shots, sets, () => {}, { columns: 2 }, cache);
  assert.equal(cache.size, size);
  for (const cal of [grid, auto]) {
    const adjusted = cal.gains.map((gain, i) => gain * ratios[i]);
    assert.ok(Math.max(...adjusted) - Math.min(...adjusted) < 0.04);
  }
});

test('six projection shapes and inverse sampling match analytic camera rays', () => {
  const width = 400,
    height = 320,
    focal = 0.75;
  const source = texture(width, height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      source.data[i] = Math.round(x / 2);
      source.data[i + 1] = Math.round(y / 2);
    }
  const cal = { focal, gains: [1], cameras: [engine.rotation(0, 0, 0)] };
  const theta = Math.atan(0.5 / focal),
    phi = Math.atan(0.4 / focal);
  const spans = {
    spherical: [theta, phi],
    cylindrical: [theta, Math.tan(phi)],
    mercator: [theta, Math.asinh(Math.tan(phi))],
    planar: [Math.tan(theta), Math.tan(phi)],
    stereographic: [2 * Math.tan(theta / 2), 2 * Math.tan(phi / 2)],
    orthographic: [Math.sin(theta), Math.sin(phi)],
  };
  for (const projection of projections) {
    const config = { ...defaults, projection };
    const plan = layout(cal, [source], config);
    const [dx, dy] = spans[projection];
    assert.ok(Math.abs(plan.sx - 2 * dx) < 1e-9, projection);
    assert.ok(Math.abs(plan.sy - 2 * dy) < 1e-9, projection);
    const output = render([source], plan, config);
    // Forward-project a point away from both axes, then verify the
    // renderer sampled the intended source location.
    const x = 0.42,
      y = -0.33,
      len = Math.hypot(x, y, 1);
    const lon = Math.atan(x),
      lat = Math.asin(y / len);
    const [u, v] = {
      spherical: [lon, lat],
      cylindrical: [lon, Math.tan(lat)],
      mercator: [lon, Math.atanh(Math.sin(lat))],
      planar: [x, y],
      stereographic: [(2 * x) / (1 + len), (2 * y) / (1 + len)],
      orthographic: [x / len, y / len],
    }[projection];
    const p =
      4 *
      (Math.floor((v / plan.sy + 0.5) * plan.height) * plan.width +
        Math.floor((u / plan.sx + 0.5) * plan.width));
    assert.ok(Math.abs(output.data[p] - (width / 2 + x * width * focal) / 2) < 1.5, projection);
    assert.ok(Math.abs(output.data[p + 1] - (height / 2 + y * width * focal) / 2) < 1.5, projection);
  }
});

test('projections with finite fields stop before the horizon singularity', () => {
  const wide = {
    focal: 0.7,
    gains: [1, 1],
    cameras: [engine.rotation(0, -1.3, 0), engine.rotation(0, 1.3, 0)],
  };
  for (const projection of ['planar', 'orthographic']) {
    assert.throws(() => layout(wide, frames.slice(0, 2), { ...defaults, projection }), /horizon/);
  }
  assert.ok(layout(wide, frames.slice(0, 2), { ...defaults, projection: 'stereographic' }).width > 0);
});

test('Dymaxion unfolds 20 faces and inverts the arc coordinates including shared folds', () => {
  for (const vertical of [false, true]) {
    const net = require('../app/fuller')(0.3, vertical, engine.apply);
    assert.equal(net.faces.length, 20);
    assert.equal(net.ray(0, 0, []), false);
    const distinct = new Set();
    for (const face of net.faces) {
      for (const vertex of face.vertices) distinct.add(vertex.map((v) => Math.round(v * 1e6)).join());
      for (const p of [
        [1 / 3, 1 / 3, 1 / 3],
        [0.1, 0.2, 0.7],
        [0.25, 0.75, 0],
        [0, 0.2, 0.8],
        [0.5, 0, 0.5],
      ]) {
        const screen = net.project(face, p),
          ray = [];
        assert.ok(net.ray(...screen, ray));
        for (let i = 0; i < 3; i++) {
          const expected = face.vertices.reduce((sum, v, j) => sum + p[j] * v[i], 0);
          assert.ok(Math.abs(ray[i] - expected) < 1e-9);
        }
      }
      const [a, b] = face.vertices;
      const ray = [];
      assert.ok(net.ray(face.x + face.dx / 4, face.y, ray));
      const angle = Math.acos(a.reduce((dot, x, i) => dot + x * ray[i], 0) / Math.hypot(...ray));
      assert.ok(Math.abs(angle - net.edge / 4) < 1e-10);
      assert.ok(Math.abs(Math.hypot(...a.map((x, i) => x - b[i])) - 2 * Math.sin(net.edge / 2)) < 1e-10);
    }
    assert.equal(distinct.size, 12);
  }
});

test('full-sphere Dymaxion covers the unfolded net with no gaps on the folds', () => {
  const cameras = [0, 1, 2, 3].map((j) => engine.rotation(0, (j * Math.PI) / 2, 0));
  cameras.push(engine.rotation(Math.PI / 2, 0, 0), engine.rotation(-Math.PI / 2, 0, 0));
  const sources = cameras.map(() => texture(320, 320));
  const config = { ...defaults, projection: 'dymaxion', edges: 'transparent', highDepth: true };
  const plan = layout({ cameras, focal: 0.45, gains: cameras.map(() => 1) }, sources, config);
  const out = render(sources, plan, config);
  assert.ok(out.holes);
  let count = 0;
  const ray = [];
  for (let y = 0; y < out.height; y++)
    for (let x = 0; x < out.width; x++) {
      const covered = plan.fuller.ray(
        plan.left + ((x + 0.5) * plan.sx) / out.width,
        plan.top + ((y + 0.5) * plan.sy) / out.height,
        ray
      );
      const alpha = out.data[(y * out.width + x) * 4 + 3];
      if (alpha) count++;
      assert.equal(alpha, covered ? 65535 : 0);
    }
  const expected = 10 * plan.fuller.edge * plan.fuller.altitude;
  assert.ok(Math.abs((count / (out.width * out.height)) * plan.sx * plan.sy - expected) < 0.04);
});
test('Dymaxion tile culling works for both sweep axes', () => {
  for (const vertical of [true, false]) {
    const sources = Array.from({ length: 5 }, (_, i) => texture(224, 160, 55 + i));
    const cameras = sources.map((_, i) => engine.rotation(0.35 * (i - 2), 0.825 * (i - 2), 0));
    const config = {
      ...defaults,
      projection: 'dymaxion',
      edges: 'transparent',
      roll: 9,
      tilt: 11,
      stretch: 115,
    };
    const plan = layout(
      { cameras, vertical, focal: 0.64, gains: sources.map(() => 1) },
      sources,
      config
    );
    const image = render(sources, plan, config);
    for (const lens of plan.lenses) lens.bounds = [0, 0, 1, 1];
    assert.deepEqual(image.data, render(sources, plan, config).data);
  }
});

test('folder scan bridges shuffled crops, skips repeats and respects subfolders', () => {
  const scan = require('../app/scanner')(engine);
  const sets = frames.map(engine.features);
  const other = engine.features(texture(500, 320, 999));
  [0, 1, 1, 2].forEach((i, k) => scan.add(k, 'trip/', sets[i]));
  scan.add(4, 'trip/', other);
  scan.add(5, 'trip/other/', sets[2]);
  scan.add(6, 'trip/other/', sets[0]);
  scan.add(7, 'trip/other/', other);
  assert.deepEqual(scan.results(), {
    duplicates: 1,
    groups: [
      { indices: [0, 1, 3], images: [], arrangement: 'Horizontal' },
      { indices: [5, 6], images: [], arrangement: 'Horizontal' },
    ],
  });
});
test('large scans bound candidate comparisons and group size', () => {
  let comparisons = 0;
  const mock = {
    overlap: () => {
      comparisons++;
      return { score: 24, inliers: Array(24).fill({ a: { x: 0, y: 0 }, b: { x: 0.4, y: 0 } }) };
    },
  };
  const scan = require('../app/scanner')(mock);
  const f = { points: Array(10), desc: new Int32Array(80) };
  for (let i = 0; i < 500; i++) scan.add(i, 'trip', f);
  const { groups } = scan.results();
  assert.ok(comparisons < 500 * 8);
  assert.ok(groups.every((g) => g.indices.length <= 36));
  assert.equal(new Set(groups.flatMap((g) => g.indices)).size, 500);
});
