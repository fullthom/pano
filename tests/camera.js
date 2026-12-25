// Two overlapping camera mosaics. DNG 1.1, one RGGB sensor plane and
// no embedded preview. The app must demosaic the actual 16-bit samples.
function cameraPair() {
  const width = 640,
    height = 400;
  let seed = 842;
  const field = Uint16Array.from({ length: 250 * 100 }, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return 2000 + ((seed >>> 16) % 48000);
  });
  return [0, 360].map((x0) => {
    const directory = [
      [254, 4, 1, 0],
      [256, 4, 1, width],
      [257, 4, 1, height],
      [258, 3, 1, 16],
      [259, 3, 1, 1],
      [262, 3, 1, 32803],
      [273, 4, 1, 512],
      [274, 3, 1, 1],
      [277, 3, 1, 1],
      [278, 4, 1, height],
      [279, 4, 1, width * height * 2],
      [284, 3, 1, 1],
      [33421, 3, 2, 0x00020002],
      [33422, 1, 4, 0x02010100],
      [50706, 1, 4, 0x0101],
      [50707, 1, 4, 0x0101],
      [50708, 2, 12, 300],
      [50717, 4, 1, 65535],
      [50721, 10, 9, 320],
      [50728, 5, 3, 400],
      [50778, 3, 1, 21],
    ];
    const buffer = new ArrayBuffer(512 + width * height * 2);
    const view = new DataView(buffer);
    view.setUint32(0, 0x002a4949, true);
    view.setUint32(4, 8, true);
    view.setUint16(8, directory.length, true);
    directory.forEach(([tag, type, count, value], i) => {
      const p = 10 + 12 * i;
      view.setUint16(p, tag, true);
      view.setUint16(p + 2, type, true);
      view.setUint32(p + 4, count, true);
      view.setUint32(p + 8, value, true);
    });
    new Uint8Array(buffer, 300, 12).set(new TextEncoder().encode('Test sensor'));
    new Int32Array(buffer, 320, 18).set([
      3240, 1000, -1537, 1000, -499, 1000, -969, 1000, 1876, 1000, 42, 1000, 56, 1000, -204, 1000, 1057,
      1000,
    ]);
    new Uint32Array(buffer, 400, 6).fill(1);
    const plane = new Uint16Array(buffer, 512);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) plane[y * width + x] = field[(y >> 2) * 250 + ((x0 + x) >> 2)];
    return new File([buffer], 'sensor-' + x0 + '.dng', { type: 'image/x-adobe-dng' });
  });
}
