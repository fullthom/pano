'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deflateSync } = require('node:zlib');
const createTiff = require('../app/tiff');
const tiff = createTiff();
const formats = require('../app/formats')(createTiff, require('../app/libraw'));
const engine = require('../app/alignment')();
const renderer = require('../app/render')(engine);
function patchTag(buffer, tag, value) {
  const view = new DataView(buffer);
  for (let p = 10; p < 10 + 12 * view.getUint16(8, true); p += 12) {
    if (view.getUint16(p, true) === tag) {
      view.setUint32(p + 8, value, true);
      return;
    }
  }
  assert.fail('Missing tag ' + tag);
}
const box = { x: 0, y: 0, width: 256, height: 180 };
const data = Uint16Array.from({ length: 4 * box.width * box.height }, (_, i) =>
  i % 4 === 3 ? 65535 : (i * 73) % 65536
);
const frame = { ...box, data };

test('TIFF and linear DNG preserve the low bits across strips and manual crops', async () => {
  for (const dng of [false, true]) {
    const blob = tiff.encode(frame, box, dng);
    assert.equal(blob.type, dng ? 'image/x-adobe-dng' : 'image/tiff');
    const out = await tiff.decode(await blob.arrayBuffer(), dng);
    assert.deepEqual(out.data, data);
    assert.equal(out.linear, dng);
    const trim = { x: 23, y: 10, width: 60, height: 140 };
    const cropped = await tiff.decode(await tiff.encode(frame, trim, dng).arrayBuffer(), dng);
    for (let y = 0; y < trim.height; y++) {
      const p = 4 * ((trim.y + y) * box.width + trim.x);
      assert.deepEqual(cropped.data.subarray(y * 240, y * 240 + 240), data.subarray(p, p + 240));
    }
  }
});

test('TIFF orientation, deflate, alpha and corrupt strips', async () => {
  const alpha = data.slice();
  alpha[3] = 17;
  const rgba = await tiff.encode({ ...frame, data: alpha }, box, false, true).arrayBuffer();
  const start = rgba.byteLength - alpha.byteLength;
  const compressed = deflateSync(new Uint8Array(rgba, start));
  const zipped = new Uint8Array(start + compressed.length);
  zipped.set(new Uint8Array(rgba, 0, start));
  zipped.set(compressed, start);
  patchTag(zipped.buffer, 259, 8);
  patchTag(zipped.buffer, 279, compressed.length);
  assert.deepEqual((await tiff.decode(zipped.buffer)).data, alpha);
  patchTag(rgba, 274, 6);
  const rotated = await tiff.decode(rgba);
  assert.equal(rotated.width, box.height);
  assert.equal(rotated.height, box.width);
  assert.deepEqual(rotated.data.slice(4 * (box.height - 1), 4 * box.height), alpha.slice(0, 4));
  await assert.rejects(tiff.decode(rgba.slice(0, -1)), /incomplete/);
  patchTag(rgba, 256, 0xffffffff);
  await assert.rejects(tiff.decode(rgba), /exceeds/);
});

test('LibRaw processes a foreign linear DNG and reports malformed RAW files', async () => {
  const bytes = Buffer.from(await tiff.encode(frame, box, true).arrayBuffer());
  // A different camera model forces the independent LibRaw decoder path.
  bytes.write('Test', bytes.indexOf('Pano Linear sRGB'));
  const file = new File([bytes], 'external.dng');
  const preview = await formats.read(file, 100, true, false);
  const full = await formats.read(file, 256, false, true);
  assert.equal(preview.width, 100);
  assert.equal(preview.original.width, 256);
  assert.ok(preview.data instanceof Uint8ClampedArray);
  assert.ok(full.data instanceof Uint16Array);
  assert.equal(full.width, box.width);
  assert.ok(new Set(full.data).size > 256);
  await assert.rejects(formats.read(new File(['oops'], 'broken.nef'), 960, true, false), /broken.nef/);
});

test('16-bit sources retain fractional detail through projection, mixing, clipping and edge fill', () => {
  const make = (n) => ({
    ...frame,
    data: Uint16Array.from(data, (_, i) => [n, 20000, 62000, 65535][i % 4]),
  });
  const inputs = [make(10001), make(10005)];
  const settings = { ...renderer.defaults, highDepth: true, projection: 'orthographic', edges: 'fill' };
  const cameras = inputs.map(() => engine.rotation(0, 0, 0));
  const plan = renderer.layout({ focal: 0.72, cameras, gains: [1, 1] }, inputs, settings);
  const result = renderer.render(inputs, plan, settings);
  assert.ok(result.holes);
  for (let i = 0; i < result.data.length; i += 4) {
    assert.equal(result.data[i], 10003);
    assert.equal(result.data[i + 3], 65535);
  }
  plan.lenses[0].gain = 2;
  const clipped = renderer.render(inputs, plan, settings, null, 0.5);
  assert.equal(clipped.data[2], 65535);
  const srgb = formats.convert({ ...frame, linear: true }, 256);
  const linear = formats.convert(srgb, 256, false, true);
  assert.ok(linear.data.every((v, i) => Math.abs(v - data[i]) <= 2));
});
