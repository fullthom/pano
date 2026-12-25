'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../app/alignment')();
const createProjection = require('../app/projections');
const renderer = require('../app/render')(engine);
const { defaults, layout, geometry, beginMove, render } = renderer;
const { sin, cos, PI, abs } = Math;
const kinds = [
  'spherical',
  'cylindrical',
  'mercator',
  'miller',
  'architectural',
  'planar',
  'panini',
  'biplane',
  'triplane',
  'fisheye',
  'circular',
  'equisolid',
  'stereographic',
  'planet',
  'orthographic',
  'thoby',
  'lambert',
  'sinusoidal',
  'albers',
  'hammer',
];
const unit = (v) => v.map((k) => k / Math.hypot(...v));
const direction = (lon, lat) => [cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon)];
function near(a, b, epsilon = 1e-9) {
  assert.equal(a.length, b.length);
  a.forEach((v, i) => assert.ok(abs(v - b[i]) < epsilon, a + ' vs ' + b));
}
const identity = engine.rotation(0, 0, 0);
const frame = { width: 164, height: 120, data: new Uint8ClampedArray(164 * 120 * 4).fill(127) };
const cameras = [0, 1, 2, 3].map((n) => engine.rotation(0, n * PI / 2, 0));
cameras.push(engine.rotation(PI / 2, 0, 0), engine.rotation(-PI / 2, 0, 0));
const globe = { cameras, focal: 0.34, gains: cameras.map(() => 1) };
const sources = cameras.map(() => frame);

test('inverse rays reproduce known directions for both sweep axes and Panini compressions', () => {
  for (const projection of kinds) {
    for (const vertical of [false, true]) {
      for (const panini of projection === 'panini' ? [0, 60, 100, 170, 200] : [100]) {
        const map = createProjection({ ...defaults, projection, panini }, vertical);
        for (const lon of [-1.17, -PI / 4, -0.4, 0, 0.31, PI / 4, 1.16]) {
          for (const lat of [-0.7, 0, 0.12, 0.67]) {
            const v = direction(lon, lat);
            if (vertical) [v[0], v[1]] = [v[1], v[0]];
            const p = map.project(...v);
            if (vertical) p.reverse();
            const out = [];
            assert.ok(map.ray(...p, out), projection);
            near(unit(out), v);
          }
        }
      }
    }
  }
});

test('equal-area maps have the spherical area element away from cuts', () => {
  for (const projection of ['hammer', 'lambert', 'albers', 'sinusoidal', 'equisolid']) {
    const map = createProjection({ ...defaults, projection }, false);
    const at = (u, v) => map.project(...direction(u, v));
    for (const lon of [-2.5, -0.3, 0.75, 1.5]) {
      for (const lat of [-1.3, 0, 1.11]) {
        const h = 0.00001;
        const a = at(lon + h, lat), b = at(lon - h, lat), c = at(lon, lat + h), d = at(lon, lat - h);
        const area = ((a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0])) / (4 * h * h);
        near([area], [cos(lat)], 1e-7);
      }
    }
  }
});

test('fisheye radii, Panini endpoints, panel joins and circular mask', () => {
  const map = (projection, panini = 100) => createProjection({ ...defaults, projection, panini }, false);
  const a = PI / 3, v = direction(a, 0);
  near(map('fisheye').project(...v), [a, 0]);
  near(map('equisolid').project(...v), [1, 0]);
  near(map('thoby').project(...v), [1.47 * sin(0.713 * a), 0]);
  near(map('panini', 0).project(...v), [Math.sqrt(3), 0]);
  near(map('panini').project(...v), [2 / Math.sqrt(3), 0]);
  assert.ok(!map('circular').ray(1.2, 1.2, []));
  for (const [projection, lon] of [['biplane', 0], ['triplane', -PI / 4], ['triplane', PI / 4]]) {
    near(
      map(projection).project(...direction(lon - 1e-12, 0.6)),
      map(projection).project(...direction(lon + 1e-12, 0.6)),
    );
  }
  assert.throws(() => map('missing'), /Unknown projection/);
});

test('extra fisheye bend preserves rays, the hemisphere rim and full-sphere coverage', () => {
  for (const projection of ['fisheye', 'circular']) {
    for (const bend of [0, 50, 100]) {
      const settings = { ...defaults, projection, bend, edges: 'transparent' };
      const plan = layout(globe, sources, settings);
      const edge = projection === 'circular' ? PI / 2 : PI;
      const r = plan.map.fisheyeRadius;
      near([plan.sx, plan.sy], [2 * r, 2 * r]);
      if (!bend) assert.equal(r, edge);
      else assert.ok(r < edge);
      const ray = [];
      assert.ok(plan.map.ray(r, 0, ray));
      near(ray, direction(edge, 0));
      assert.ok(!plan.map.ray(r + 1e-6, 0, ray));
      for (const angle of [0, 0.42, 0.88, edge - 0.01]) {
        const v = direction(angle, 0.22);
        const p = plan.map.project(...v);
        assert.ok(plan.map.ray(...p, ray));
        near(ray, v);
      }
      const out = render(sources, plan, settings);
      assert.equal(out.data[3], 0);
      const row = Math.floor(out.height / 2);
      for (let x = 0; x < out.width; x++)
        assert.equal(out.data[4 * (row * out.width + x) + 3], 255);
    }
  }
});

test('cube faces point along the six axes, share edges and have square pixels', () => {
  const plan = layout(globe, sources, { ...defaults, projection: 'cubemap' });
  assert.equal(plan.width * 3, plan.height * 4);
  const at = (x, y) => {
    const v = [];
    assert.ok(plan.map.ray(x, y, v));
    return v;
  };
  near(at(1, 3), [-1, 0, 0]);
  near(at(3, 3), [0, 0, 1]);
  near(at(5, 3), [1, 0, 0]);
  near(at(7, 3), [0, 0, -1]);
  near(at(3, 1), [0, -1, 0]);
  near(at(3, 5), [0, 1, 0]);
  for (const t of [2.01, 2.5, 3.7, 3.99]) {
    near(at(t, 2), at(t, 2 - 1e-12));
    near(at(t, 4), at(t, 4 - 1e-12));
    for (const x of [2, 4, 6]) near(at(x, t), at(x - 1e-12, t));
  }
  assert.equal(plan.map.ray(0.5, 1, []), false);
});

test('poles and wrap seams remain covered for a full sphere', () => {
  for (
    const projection of [
      'spherical',
      'lambert',
      'miller',
      'architectural',
      'hammer',
      'sinusoidal',
      'albers',
      'fisheye',
      'equisolid',
      'cubemap',
    ]
  ) {
    const settings = { ...defaults, projection, edges: 'transparent' };
    const plan = layout(globe, sources, settings);
    if (projection === 'spherical') near([plan.sx, plan.sy], [2 * PI, PI]);
    if (projection === 'sinusoidal') near([plan.sx, plan.sy], [2 * PI, PI]);
    if (projection === 'hammer') near([plan.sx, plan.sy], [4 * Math.SQRT2, 2 * Math.SQRT2]);
    const out = render(sources, plan, settings);
    for (let y = 0; y < out.height; y++) {
      for (let x = 0; x < out.width; x++) {
        const valid = plan.map.ray(
          plan.left + (x + .5) * plan.sx / out.width,
          plan.top + (y + .5) * plan.sy / out.height,
          [],
        );
        assert.equal(out.data[4 * (y * out.width + x) + 3], valid ? 255 : 0, projection);
      }
    }
  }
});

test('Fuller folds meet continuously, including the four sloped edges of each strip', () => {
  for (const vertical of [false, true]) {
    const net = require('../app/fuller')(0.2, vertical, engine.apply);
    const point = (x, y) => {
      const p = [];
      assert.ok(net.ray(x * net.edge, y * net.altitude, p));
      return unit(p);
    };
    for (let i = 0; i < 5; i++) {
      for (let t = 0.05; t < 1; t += 0.05) {
        const e = 1e-10;
        near(point(i + t, 1 - e), point(i + t, 1 + e));
        near(point(i + 0.5 + t, 2 - e), point(i + 0.5 + t, 2 + e));
        near(point(i + 1 - t / 2 - e, 1 + t), point(i + 1 - t / 2 + e, 1 + t));
        if (i) near(point(i + t / 2 - e, 1 + t), point(i + t / 2 + e, 1 + t));
      }
    }
  }
});

test('a drag carries the picked ray exactly to the drop point, globally or per photo', () => {
  for (const projection of [...kinds, 'dymaxion', 'cubemap']) {
    const settings = { ...defaults, projection, edges: 'transparent', roll: 4, tilt: 2, fullNet: true, bend: 70 };
    const cal = { cameras: [identity, engine.rotation(0, 0.22, 0)], focal: 1, gains: [1, 1] };
    const sizes = [frame, frame];
    const first = layout(cal, sizes, settings);
    const rect = { x: 0, y: 0, width: first.width, height: first.height };
    function local(plan, i, x, y) {
      const v = [];
      assert.ok(plan.map.ray(plan.left + x * plan.sx, plan.top + y * plan.sy, v), projection);
      return unit(engine.apply(plan.lenses[i].matrix, v));
    }
    for (const index of [-1, 1]) {
      const move = beginMove(settings, geometry(first), rect, index, .44, .53);
      const next = move(.49, .51);
      const last = layout(cal, sizes, next);
      near(local(first, 1, .44, .53), local(last, 1, .49, .51));
      if (index === 1) near(first.lenses[0].matrix, last.lenses[0].matrix);
      else near(local(first, 0, .44, .53), local(last, 0, .49, .51));
      assert.deepEqual([last.width, last.height], [first.width, first.height]);
    }
  }
});
