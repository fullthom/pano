// Generate two rows of perspective views of a textured sphere. A fixed seed
// makes the overlaps reproducible without storing photographs in the project.
function testPhotos() {
  const canvas = document.createElement('canvas');
  const w = (canvas.width = 720);
  const h = (canvas.height = 360);
  const ctx = canvas.getContext('2d');
  const frame = ctx.createImageData(w, h);
  let seed = 573;
  const texture = Uint8Array.from({ length: 512 * 256 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 24;
  });
  const photos = [];
  const focal = 800;
  for (const pitch of [-0.13, 0.13]) {
    for (const yaw of [-0.52, 0, 0.52]) {
      for (let y = 0, p = 0; y < h; y++) {
        const v = y + 0.5 - h / 2;
        const up = v * Math.cos(pitch) + focal * Math.sin(pitch);
        const z = focal * Math.cos(pitch) - v * Math.sin(pitch);
        for (let x = 0; x < w; x++) {
          const u = x + 0.5 - w / 2;
          const col = Math.floor(256 + 160 * (yaw + Math.atan2(u, z)));
          const row = Math.floor(128 + 160 * Math.atan2(up, Math.hypot(u, z)));
          const shade = texture[row * 512 + col];
          frame.data[p++] = shade;
          frame.data[p++] = shade;
          frame.data[p++] = shade;
          frame.data[p++] = 255;
        }
      }
      ctx.putImageData(frame, 0, 0);
      photos.push(canvas.toDataURL('image/jpeg', 0.95).split(',')[1]);
    }
  }
  return photos;
}
