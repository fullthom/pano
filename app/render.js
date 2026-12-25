function createRenderer({ rotation, apply, mul, transpose }, createFuller, createProjection) {
  const { min, max, abs, atan2, ceil, floor, round, PI } = Math;
  const rad = PI / 180;
  const identity = rotation(0, 0, 0);
  const defaults = {
    projection: 'spherical',
    axis: 'auto',
    panini: 100,
    bend: 0,
    fullNet: false,
    roll: 0,
    tilt: 0,
    stretch: 100,
    blend: 45,
    exposure: true,
    edges: 'crop',
  };
  function orientation(settings) {
    const pitch = settings.tilt * rad + (settings.projection === 'planet' ? PI / 2 : 0);
    return mul(rotation(pitch, 0, 0), rotation(0, 0, settings.roll * rad));
  }
  function mapping(settings, vertical, center) {
    const fuller = settings.projection === 'dymaxion' ? createFuller(center, vertical, apply) : null;
    return { fuller, map: createProjection(settings, vertical, fuller) };
  }

  // Bound a pinhole camera on the output surface. A pole can lie in the
  // interior of a frame and the antimeridian can split it across both edges.
  function bounds(m, w, h, focal, map, vertical, kind) {
    if (map.cube) return { start: 0, end: 8, low: 0, high: 6 };
    if (kind === 'circular') {
      const r = map.fisheyeRadius;
      return { start: -r, end: r, low: -r, high: r };
    }
    let start = Infinity, end = -Infinity, low = Infinity, high = -Infinity;
    function add([x, y]) {
      start = min(start, x);
      end = max(end, x);
      low = min(low, y);
      high = max(high, y);
    }
    const inside = (x, y, z) => {
      const [a, b, c] = apply(transpose(m), [x, y, z]);
      return c > 0 && abs(a) * focal <= w * c / 2 && abs(b) * focal <= h * c / 2;
    };
    if (map.radial && inside(0, 0, -1)) {
      if (kind !== 'fisheye' && kind !== 'equisolid') {
        throw Error('View crosses the back of this projection. Try Spherical.');
      }
      const r = kind === 'fisheye' ? map.fisheyeRadius : 2;
      return { start: -r, end: r, low: -r, high: r };
    }
    for (let side = 0; side < 4; side++) {
      let previous;
      for (let k = 0; k <= 128; k++) {
        const t = k / 128 - 0.5;
        const u = side < 2 ? t : side === 2 ? -0.5 : 0.5;
        const v = side >= 2 ? t : side === 0 ? -0.5 : 0.5;
        const xyz = apply(m, [u * w, v * h, focal]);
        add(map.project(...xyz));
        if (!map.wrap) continue;
        const a = xyz[vertical ? 1 : 0];
        if (previous && a * previous.a <= 0 && a !== previous.a) {
          const q = a / (a - previous.a);
          const z = xyz[2] + q * (previous.z - xyz[2]);
          if (z < 0) {
            const b = xyz[vertical ? 0 : 1];
            const lat = atan2(b + q * (previous.b - b), -z);
            add(map.geographic(-PI, lat));
            add(map.geographic(PI, lat));
          }
        }
        previous = { a, b: xyz[vertical ? 0 : 1], z: xyz[2] };
      }
    }
    if (!map.radial) {
      // The two sides of the cut can extend farthest from the map center
      // at the equator, between the crossings of the camera's perimeter.
      if (map.wrap && inside(0, 0, -1)) {
        add(map.geographic(-PI, 0));
        add(map.geographic(PI, 0));
      }
      for (const sign of [-1, 1]) {
        if (!inside(vertical ? sign : 0, vertical ? 0 : sign, 0)) continue;
        if (!map.wrap) throw Error('The view includes a pole. Try Spherical.');
        for (let i = -90; i <= 90; i++) add(map.geographic(i * PI / 90, sign * PI / 2));
      }
    }
    if (
      ['cylindrical', 'mercator', 'panini', 'biplane', 'triplane'].includes(kind) &&
      max(abs(low), abs(high)) > 10
    ) {
      throw Error('The view is too close to a pole. Reduce tilt or select Spherical.');
    }
    return { start, end, low, high };
  }

  function layout(calibration, sizes, settings) {
    const { cameras, focal, gains } = calibration;
    const vertical = settings.projection !== 'cubemap' &&
      (settings.axis === 'vertical' || (settings.axis === 'auto' && !!calibration.vertical));
    // Anchor the net to the original camera solution. Re-centering it after
    // a drag would rotate the folds with the images and undo the movement.
    const axis = vertical ? 5 : 2;
    const angles = cameras.map((m) => atan2(m[axis], m[8])).sort((a, b) => a - b);
    let center = 0, gap = 0;
    for (let i = 0; i < angles.length; i++) {
      const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * PI;
      if (next - angles[i] > gap) {
        gap = next - angles[i];
        center = (next + angles[i]) / 2 - PI;
      }
    }
    const { fuller, map } = mapping(settings, vertical, center);
    const transform = mul(orientation(settings), settings.pose || identity);
    const lenses = cameras.map((camera, i) => {
      const m = mul(transform, mul(settings.offsets?.[i] || identity, camera));
      const matrix = transpose(m);
      const { width, height } = sizes[i], long = max(width, height);
      const w = width / long, h = height / long;
      const box = fuller
        ? fuller.bounds(matrix, w, h, focal)
        : bounds(m, w, h, focal, map, vertical, settings.projection);
      return { ...box, matrix, w, h, gain: settings.exposure ? gains[i] : 1 };
    });
    let left = min(...lenses.map((l) => l.start)), right = max(...lenses.map((l) => l.end));
    let top = min(...lenses.map((l) => l.low)), bottom = max(...lenses.map((l) => l.high));
    if (settings.projection === 'planet') {
      const radius = max(abs(left), abs(right), abs(top), abs(bottom));
      left = top = -radius;
      right = bottom = radius;
    }
    if (fuller && settings.fullNet) {
      left = top = 0;
      right = 5.5 * fuller.edge;
      bottom = 3 * fuller.altitude;
    }
    if (settings.frame) {
      const f = settings.frame;
      left = vertical ? f.top : f.left;
      top = vertical ? f.left : f.top;
      right = left + (vertical ? f.sy : f.sx);
      bottom = top + (vertical ? f.sx : f.sy);
    }
    for (const lens of lenses) {
      const a = (lens.start - left) / (right - left), b = (lens.end - left) / (right - left);
      const c = (lens.low - top) / (bottom - top), d = (lens.high - top) / (bottom - top);
      lens.bounds = vertical ? [c, a, d, b] : [a, c, b, d];
    }
    const sx = vertical ? bottom - top : right - left;
    const sy = vertical ? right - left : bottom - top;
    const heightUnits = sy * settings.stretch / 100;
    const native = focal * max(...sizes.map((s) => max(s.width, s.height)));
    const limit = min(16000 / max(sx, heightUnits), Math.sqrt(48000000 / (sx * heightUnits)));
    const scale = min(native, limit);
    let width = floor(sx * scale + 1e-8), height = floor(heightUnits * scale + 1e-8);
    if (map.cube && sx === 8 && sy === 6 && settings.stretch === 100) {
      const side = floor(scale * 2);
      width = 4 * side;
      height = 3 * side;
    }
    if (!Number.isFinite(width + height) || width < 2 || height < 2) {
      throw Error('Could not determine a usable panorama. Try a different set of photos.');
    }
    return {
      vertical,
      center,
      left: vertical ? top : left,
      top: vertical ? left : top,
      sx,
      sy,
      width,
      height,
      focal,
      lenses,
      fuller,
      map,
      limited: native > limit,
    };
  }

  // The UI gets only scalar projection coordinates, never the camera images.
  function geometry({ vertical, center, left, top, sx, sy, width, height, lenses }) {
    const origins = lenses.map(({ matrix }) => matrix.slice(6, 9));
    return { vertical, center, left, top, sx, sy, width, height, origins };
  }

  // Rotate the picked ray to the drop ray on the sphere. Local corrections
  // live in calibration coordinates so they survive later global rotations.
  function beginMove(settings, g, box, index, x, y) {
    const { map } = mapping(settings, g.vertical, g.center);
    const frame = {
      left: g.left + box.x * g.sx / g.width,
      top: g.top + box.y * g.sy / g.height,
      sx: box.width * g.sx / g.width,
      sy: box.height * g.sy / g.height,
    };
    function direction(u, v) {
      const ray = [];
      if (!map.ray(frame.left + u * frame.sx, frame.top + v * frame.sy, ray)) return null;
      const norm = Math.hypot(...ray);
      return ray.map((k) => k / norm);
    }
    const a = x === null ? g.origins[index] : direction(x, y);
    if (!a) return null;
    const base = orientation(settings);
    const axes = index < 0 ? base : mul(base, settings.pose || identity);
    return (u, v) => {
      const b = direction(u, v);
      if (!b) return null;
      const axis = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const s = Math.hypot(...axis);
      if (s < 1e-10) return null;
      const angle = atan2(s, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
      const turn = rotation(...axis.map((k) => k * angle / s));
      const delta = mul(transpose(axes), mul(turn, axes));
      const next = { ...settings, frame, crop: null, edges: 'transparent' };
      if (index < 0) next.pose = mul(delta, settings.pose || identity);
      else {
        next.offsets = { ...settings.offsets };
        next.offsets[index] = mul(delta, next.offsets[index] || identity);
      }
      return next;
    };
  }

  // Largest fully covered axis-aligned rectangle, using a histogram stack.
  function rectangle(data, width, height) {
    const heights = new Int32Array(width + 1),
      stack = new Int32Array(width + 1);
    let box = null,
      area = 0;
    for (let y = 0; y < height; y++) {
      let depth = 0;
      for (let x = 0; x <= width; x++) {
        if (x < width) heights[x] = data[4 * (width * y + x) + 3] ? heights[x] + 1 : 0;
        while (depth && heights[stack[depth - 1]] > heights[x]) {
          const h = heights[stack[--depth]],
            start = depth ? stack[depth - 1] + 1 : 0;
          if ((x - start) * h > area) {
            area = (x - start) * h;
            box = { x: start, y: y + 1 - h, width: x - start, height: h };
          }
        }
        stack[depth++] = x;
      }
    }
    if (!box) throw Error('Empty panorama. Try resetting the adjustments.');
    return box;
  }

  // Mirror pixels outwards along each column or row. Prefer continuing
  // short gaps over reflecting across a long expanse of sky or water.
  function fill(data, w, h) {
    const Packed = data.BYTES_PER_ELEMENT === 2 ? BigUint64Array : Uint32Array;
    const pixels = new Packed(data.buffer, data.byteOffset, w * h);
    const distance = new Uint16Array(w * h).fill(65535);
    function extend(lines, length, stride, step) {
      for (let l = 0; l < lines; l++) {
        const p = l * stride;
        let a = 0,
          b = length - 1;
        while (a < length && distance[p + a * step] !== 0) a++;
        if (a === length) continue;
        while (b > a && distance[p + b * step] !== 0) b--;
        for (const [edge, direction] of [
          [a, -1],
          [b, 1],
        ]) {
          for (let x = edge + direction; x >= 0 && x < length; x += direction) {
            const i = p + x * step,
              d = abs(x - edge);
            if (d >= distance[i]) continue;
            const source = p + (edge - direction * min(d - 1, b - a)) * step;
            pixels[i] = pixels[distance[source] === 0 ? source : p + edge * step];
            distance[i] = d;
          }
        }
      }
    }
    for (let i = 0; i < w * h; i++) if (data[4 * i + 3]) distance[i] = 0;
    extend(w, h, 1, w);
    extend(h, w, w, 1);
    // Propagate into any remaining holes and outside corners.
    for (let pass = 0; pass < 2; pass++) {
      const dir = pass ? -1 : 1;
      for (let i = pass ? w * h - 1 : 0; i >= 0 && i < w * h; i += dir) {
        if (distance[i] !== 65535) continue;
        const other = i - dir * w;
        if (distance[other] < 65535) pixels[i] = pixels[other];
        else if (i % w !== (pass ? w - 1 : 0) && distance[i - dir] < 65535) pixels[i] = pixels[i - dir];
        else continue;
        distance[i] = 65534;
      }
    }
  }

  // Inverse-map pixel centers to avoid forward-warp holes. A power of the
  // distance to each image's edge gives a smoothly adjustable feather.
  function render(frames, plan, settings, region, scale = 1, progress = () => {}) {
    const { lenses, focal, map } = plan;
    const ray = new Float64Array(3);
    const crop = region || { x: 0, y: 0, width: plan.width, height: plan.height };
    const width = max(1, round(crop.width * scale)),
      height = max(1, round(crop.height * scale));
    const high = !!settings.highDepth;
    const maxValue = high ? 65535 : 255;
    const data = high ? new Uint16Array(4 * width * height) : new Uint8ClampedArray(4 * width * height);
    const columns = Float64Array.from({ length: width }, (_, x) =>
      plan.left + ((crop.x + ((x + 0.5) * crop.width) / width) * plan.sx) / plan.width
    );
    const fast = map.cylindrical && !plan.vertical;
    const sn = fast ? columns.map(Math.sin) : null;
    const cs = fast ? columns.map(Math.cos) : null;
    const line = new Float64Array(2);
    const power = 1 + round(9 * (1 - settings.blend / 100) ** 2);
    const textures = frames.map(({ width: w, height: h, data }, i) => ({
      w,
      h,
      data,
      lens: lenses[i],
      gain: lenses[i].gain * (maxValue / (data.BYTES_PER_ELEMENT === 2 ? 65535 : 255)),
      fx: (focal * w) / lenses[i].w,
      fy: (focal * h) / lenses[i].h,
    }));
    // Bin source footprints into tiles. Most pixels of a grid are visible
    // to only one or two cameras, regardless of the total camera count.
    const cols = ceil(width / 32),
      rows = ceil(height / 32);
    const tiles = Array.from({ length: cols * rows }, () => []);
    for (const tex of textures) {
      const [l, t, r, b] = tex.lens.bounds;
      const tileX = (u) => ((u * plan.width - crop.x) * width) / crop.width / 32;
      const tileY = (v) => ((v * plan.height - crop.y) * height) / crop.height / 32;
      const x0 = max(0, floor(tileX(l - 0.002))),
        x1 = min(cols, ceil(tileX(r + 0.002)));
      const y0 = max(0, floor(tileY(t - 0.002))),
        y1 = min(rows, ceil(tileY(b + 0.002)));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) tiles[y * cols + x].push(tex);
    }
    let holes = false;
    for (let y = 0, p = 0; y < height; y++) {
      if (!(y % 64)) progress(y / height);
      const lat = plan.top + ((crop.y + ((y + 0.5) * crop.height) / height) * plan.sy) / plan.height;
      const visible = !fast || map.meridian(lat, line);
      const row = (y >> 5) * cols;
      for (let x = 0; x < width; x++, p += 4) {
        let vx, vy, vz;
        if (fast && visible && abs(columns[x]) <= PI + 1e-10) {
          vx = sn[x] * line[0];
          vy = line[1];
          vz = cs[x] * line[0];
        } else if (map.ray(columns[x], lat, ray)) {
          vx = ray[0];
          vy = ray[1];
          vz = ray[2];
        } else {
          holes = true;
          continue;
        }
        const active = tiles[row + (x >> 5)];
        let r = 0,
          g = 0,
          b = 0,
          total = 0;
        for (let j = 0; j < active.length; j++) {
          const tex = active[j],
            { w, h, lens, data: src } = tex,
            m = lens.matrix;
          const z = m[6] * vx + m[7] * vy + m[8] * vz;
          if (z <= 0) continue;
          const u = ((m[0] * vx + m[1] * vy + m[2] * vz) * tex.fx) / z + w * 0.5;
          if (u < 0 || u >= w) continue;
          const v = ((m[3] * vx + m[4] * vy + m[5] * vz) * tex.fy) / z + h * 0.5;
          if (v < 0 || v >= h) continue;
          const sx = max(0, min(w - 1.00001, u - 0.5)),
            sy = max(0, min(h - 1.00001, v - 0.5));
          const ix = sx | 0,
            iy = sy | 0,
            dx = sx - ix,
            dy = sy - iy;
          const idx = 4 * (iy * w + ix),
            next = idx + w * 4;
          const border = min(u, w - u, v, h - v) / max(w, h);
          let weight = max(1e-8, border);
          for (let t = 1; t < power; t++) weight *= border;
          if (!settings.blend) {
            if (border <= total) continue;
            total = r = g = b = 0;
            weight = border;
          }
          total += weight;
          const gain = weight * tex.gain;
          const a = (1 - dx) * (1 - dy) * gain,
            b1 = dx * (1 - dy) * gain,
            c = (1 - dx) * dy * gain,
            d = dx * dy * gain;
          r += src[idx] * a + src[idx + 4] * b1 + src[next] * c + src[next + 4] * d;
          g += src[idx + 1] * a + src[idx + 5] * b1 + src[next + 1] * c + src[next + 5] * d;
          b += src[idx + 2] * a + src[idx + 6] * b1 + src[next + 2] * c + src[next + 6] * d;
        }
        if (total > 0) {
          if (high) {
            data[p] = min(65535, round(r / total));
            data[p + 1] = min(65535, round(g / total));
            data[p + 2] = min(65535, round(b / total));
          } else {
            data[p] = r / total;
            data[p + 1] = g / total;
            data[p + 2] = b / total;
          }
          data[p + 3] = maxValue;
        } else holes = true;
      }
    }
    if (holes && settings.edges === 'fill') fill(data, width, height);
    return { data, width, height, holes };
  }
  function preview(frames, plan, settings, draft = false) {
    const scale = min(
      1,
      (draft ? 760 : 2200) / max(plan.width, plan.height),
      Math.sqrt(2400000 / (plan.width * plan.height))
    );
    const raster = render(frames, plan, settings, null, scale);
    const { data, width, height } = raster;
    if (raster.holes && !data.some((v, i) => (i & 3) === 3 && v))
      throw Error('No photos in this view. Try a smaller move.');
    const box =
      settings.edges === 'crop' && raster.holes
        ? rectangle(data, width, height)
        : { x: 0, y: 0, width, height };
    const sx = plan.width / width,
      sy = plan.height / height;
    const inset =
      settings.edges === 'crop' && scale < 1 && raster.holes && min(box.width, box.height) > 8 ? 1 : 0;
    const x = ceil((box.x + inset) * sx),
      y = ceil((box.y + inset) * sy);
    const region = {
      x,
      y,
      width: floor((box.x + box.width - inset) * sx + 1e-7) - x,
      height: floor((box.y + box.height - inset) * sy + 1e-7) - y,
    };
    const view = {
      x: box.x + inset,
      y: box.y + inset,
      width: box.width - 2 * inset,
      height: box.height - 2 * inset,
    };
    return { raster, region, view };
  }
  return { defaults, layout, render, preview, rectangle, fill, geometry, beginMove };
}
if (typeof module !== 'undefined')
  module.exports = (engine) => createRenderer(engine, require('./fuller'), require('./projections'));
