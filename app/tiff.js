// Classic TIFF strips and tiles. Stay outside canvas to retain integer precision.
function createTiff() {
  const types = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8 };
  function requireValid(condition) {
    if (!condition) throw Error('Damaged or incomplete TIFF data.');
  }
  function directory(buffer) {
    const view = new DataView(buffer);
    const little = view.getUint16(0) === 0x4949;
    const short = (p) => view.getUint16(p, little);
    const long = (p) => view.getUint32(p, little);
    requireValid((little || short(0) === 0x4d4d) && short(2) === 42);
    const start = long(4),
      count = short(start);
    requireValid(start + 6 + 12 * count <= buffer.byteLength);
    const tags = new Map();
    for (let i = 0; i < count; i++) {
      const p = start + 2 + 12 * i;
      tags.set(short(p), p + 2);
    }
    function values(tag, maxCount = 8) {
      const p = tags.get(tag);
      if (!p) return [];
      const type = short(p),
        n = long(p + 2),
        bytes = types[type] * n;
      requireValid(type >= 1 && type <= 4 && n <= maxCount);
      const offset = bytes > 4 ? long(p + 6) : p + 6;
      requireValid(offset + bytes <= view.byteLength);
      if (type === 2)
        return new TextDecoder().decode(new Uint8Array(buffer, offset, n)).replace(/\0+$/, '');
      if (type === 1) return new Uint8Array(buffer, offset, n);
      const result = new Uint32Array(n);
      for (let k = 0; k < n; k++) result[k] = type === 3 ? short(offset + 2 * k) : long(offset + 4 * k);
      return result;
    }
    const get = (tag, fallback) => values(tag)[0] ?? fallback;
    return { little, get, values };
  }

  // TIFF uses MSB-first LZW with an early code-width change.
  function lzw(src, size) {
    const out = new Uint8Array(size);
    const prefix = new Uint16Array(4096),
      suffix = new Uint8Array(4096),
      stack = new Uint8Array(4097);
    let bits = 9,
      next = 258,
      prev = -1,
      first = 0,
      bit = 0,
      p = 0;
    while (p < size && bit + bits <= src.length * 8) {
      const j = bit >>> 3;
      const code =
        (((src[j] << 16) | (src[j + 1] << 8) | src[j + 2]) >>> (24 - (bit & 7) - bits)) &
        ((1 << bits) - 1);
      bit += bits;
      if (code === 257) break;
      if (code === 256) {
        bits = 9;
        next = 258;
        prev = -1;
        continue;
      }
      let k = code,
        n = 0;
      if (k === next && prev >= 0) {
        stack[n++] = first;
        k = prev;
      }
      requireValid(k < next);
      while (k >= 258) {
        stack[n++] = suffix[k];
        k = prefix[k];
      }
      stack[n++] = first = k;
      requireValid(p + n <= size);
      while (n) out[p++] = stack[--n];
      if (prev >= 0 && next < 4096) {
        prefix[next] = prev;
        suffix[next++] = first;
        if (next === (1 << bits) - 1 && bits < 12) bits++;
      }
      prev = code;
    }
    requireValid(p === size);
    return out;
  }

  async function unpack(bytes, compression, size) {
    if (compression === 1) {
      requireValid(bytes.length >= size);
      return bytes.subarray(0, size);
    }
    if (compression === 5) return lzw(bytes, size);
    const out = new Uint8Array(size);
    let p = 0;
    if (compression === 32773) {
      for (let i = 0; i < bytes.length && p < size; ) {
        const code = bytes[i++];
        if (code === 128) continue;
        const n = code < 128 ? code + 1 : 257 - code;
        requireValid(p + n <= size && i + (code < 128 ? n : 1) <= bytes.length);
        if (code < 128) {
          out.set(bytes.subarray(i, i + n), p);
          i += n;
        } else out.fill(bytes[i++], p, p + n);
        p += n;
      }
    } else if (compression === 8 || compression === 32946) {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
      for await (const chunk of stream) {
        requireValid(p + chunk.length <= size);
        out.set(chunk, p);
        p += chunk.length;
      }
    } else throw Error('Use an uncompressed, LZW, ZIP or PackBits TIFF.');
    requireValid(p === size);
    return out;
  }

  async function decode(buffer, dng = false) {
    const { little, get, values } = directory(buffer);
    const photo = get(262);
    // Other DNGs may have a reduced-resolution JPEG in the first directory.
    // Leave their color matrices, black levels and demosaicing to LibRaw.
    const linear = photo === 34892 && values(50708, 128) === 'Pano Linear sRGB';
    if (dng && !linear) return null;
    const w = get(256),
      h = get(257),
      samples = get(277, 1),
      bits = values(258);
    const grey = photo === 0 || photo === 1;
    const depth = bits[0];
    if (
      (!grey && photo !== 2 && !linear) ||
      ![8, 16].includes(depth) ||
      bits.some((b) => b !== depth) ||
      values(339).some((t) => t !== 1) ||
      !(grey ? [1, 2] : [3, 4]).includes(samples)
    )
      throw Error('Choose an 8-bit or 16-bit RGB or grayscale TIFF.');
    const orientation = get(274, 1),
      transposed = orientation >= 5;
    const width = transposed ? h : w,
      height = transposed ? w : h;
    const tiled = !!get(322),
      tw = tiled ? get(322) : w,
      th = tiled ? get(323) : Math.min(h, get(278, h));
    const compression = get(259, 1),
      prediction = get(317, 1),
      planar = get(284, 1) === 2;
    const stride = planar ? 1 : samples,
      cols = Math.ceil(w / tw),
      rows = Math.ceil(h / th);
    const count = cols * rows * (planar ? samples : 1);
    requireValid(w > 0 && h > 0 && tw > 0 && th > 0 && orientation >= 1 && orientation <= 8);
    if (w * h > 120000000 || tw * th > 120000000 || count > 2000000)
      throw Error('TIFF exceeds the supported photo or tile size.');
    if (prediction !== 1 && prediction !== 2) throw Error('Unsupported TIFF predictor.');
    const offsets = values(tiled ? 324 : 273, count),
      lengths = values(tiled ? 325 : 279, count);
    requireValid(offsets.length === count && lengths.length === count);
    for (let i = 0; i < count; i++)
      requireValid(lengths[i] > 0 && offsets[i] + lengths[i] <= buffer.byteLength);
    if (compression === 1) requireValid(w * h * samples * (depth / 8) <= buffer.byteLength);
    const data = new Uint16Array(width * height * 4);
    const flipX = [2, 3, 6, 7].includes(orientation),
      flipY = [3, 4, 7, 8].includes(orientation);
    const stepX = (transposed ? (flipY ? -width : width) : flipX ? -1 : 1) * 4;
    const stepY = (transposed ? (flipX ? -1 : 1) : flipY ? -width : width) * 4;
    const origin = 4 * ((flipX ? width - 1 : 0) + (flipY ? height - 1 : 0) * width);
    const mask = depth === 8 ? 255 : 65535,
      multiplier = depth === 8 ? 257 : 1;
    for (let i = 0; i < count; i++) {
      const plane = Math.floor(i / (rows * cols));
      const x0 = (i % cols) * tw,
        y0 = (Math.floor(i / cols) % rows) * th;
      const endX = Math.min(w, x0 + tw),
        endY = Math.min(h, y0 + th);
      const size = tw * (tiled ? th : endY - y0) * stride * (depth / 8);
      const bytes = await unpack(new Uint8Array(buffer, offsets[i], lengths[i]), compression, size);
      // Common contiguous RGB16 strips can go straight through typed views
      // without byte swapping, per-sample branching or predictor state.
      if (
        !tiled &&
        stride === 3 &&
        depth === 16 &&
        little &&
        orientation === 1 &&
        prediction === 1 &&
        !(bytes.byteOffset % 2)
      ) {
        const rgb = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
        for (let k = 0, p = y0 * w * 4; k < rgb.length; k += 3, p += 4) {
          data[p] = rgb[k];
          data[p + 1] = rgb[k + 1];
          data[p + 2] = rgb[k + 2];
          data[p + 3] = 65535;
        }
        continue;
      }
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
      const previous = new Uint16Array(stride);
      for (let y = y0; y < endY; y++) {
        let p = origin + y * stepY + x0 * stepX,
          k = (y - y0) * tw * stride;
        previous.fill(0);
        for (let x = x0; x < endX; x++, p += stepX) {
          for (let c = 0; c < stride; c++, k++) {
            let value = depth === 8 ? bytes[k] : view.getUint16(2 * k, little);
            if (prediction === 2) value = previous[c] = (value + previous[c]) & mask;
            const channel = plane + c;
            if (grey && channel === 0) {
              data[p] = data[p + 1] = data[p + 2] = (photo === 0 ? mask - value : value) * multiplier;
            } else data[p + (grey ? 3 : channel)] = value * multiplier;
          }
          if (samples === (grey ? 1 : 3)) data[p + 3] = 65535;
        }
      }
    }
    return { width, height, data, linear };
  }

  function header(width, height, dng, alpha) {
    // Single uncompressed RGB strip. Values longer than four bytes follow the IFD.
    const samples = alpha ? 4 : 3;
    const tags = [
      [254, 4, [0]],
      [256, 4, [width]],
      [257, 4, [height]],
      [258, 3, Array(samples).fill(16)],
      [259, 3, [1]],
      [262, 3, [dng ? 34892 : 2]],
      [273, 4, [0]],
      [274, 3, [1]],
      [277, 3, [samples]],
      [278, 4, [height]],
      [279, 4, [width * height * samples * 2]],
      [282, 5, [72, 1]],
      [283, 5, [72, 1]],
      [284, 3, [1]],
      [296, 3, [2]],
      [305, 2, 'Pano'],
    ];
    if (alpha) tags.push([338, 3, [2]]);
    if (dng) {
      const xyzToRGB = [
        3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259,
        1.0572252,
      ];
      tags.push(
        [50706, 1, [1, 4, 0, 0]],
        [50707, 1, [1, 1, 0, 0]],
        [50708, 2, 'Pano Linear sRGB'],
        [50714, 3, [0, 0, 0]],
        [50717, 4, [65535, 65535, 65535]],
        [50718, 5, [1, 1, 1, 1]],
        [50719, 4, [0, 0]],
        [50720, 4, [width, height]],
        [50721, 10, xyzToRGB.flatMap((x) => [Math.round(x * 10000000), 10000000])],
        [50728, 5, [1, 1, 1, 1, 1, 1]],
        [50778, 3, [21]]
      );
    }
    const bytes = new Uint8Array(1024),
      view = new DataView(bytes.buffer);
    const short = (p, n) => view.setUint16(p, n, true);
    const long = (p, n) => view.setUint32(p, n, true);
    short(0, 0x4949);
    short(2, 42);
    long(4, 8);
    short(8, tags.length);
    let offset = 14 + tags.length * 12;
    for (let i = 0; i < tags.length; i++) {
      const [tag, type, value] = tags[i],
        p = 10 + i * 12;
      const numbers = type === 2 ? new TextEncoder().encode(value + '\0') : value;
      const unit = Math.min(4, types[type]),
        size = numbers.length * unit;
      short(p, tag);
      short(p + 2, type);
      long(p + 4, size / types[type]);
      let dst = p + 8;
      if (size > 4) {
        dst = offset;
        long(p + 8, offset);
        offset += (size + 1) & ~1;
      }
      for (const n of numbers) {
        if (unit === 1) bytes[dst] = n;
        else if (unit === 2) short(dst, n);
        else long(dst, n);
        dst += unit;
      }
    }
    long(10 + tags.findIndex((t) => t[0] === 273) * 12 + 8, offset);
    return bytes.subarray(0, offset);
  }
  function encode(frame, box, dng = false, alpha = false) {
    const { width, height, x, y } = box;
    const { data } = frame;
    requireValid(
      data instanceof Uint16Array &&
        !(alpha && dng) &&
        x >= 0 &&
        y >= 0 &&
        x + width <= frame.width &&
        y + height <= frame.height
    );
    const chunks = [header(width, height, dng, alpha)];
    // Supported desktop CPUs are little-endian. Blob copies each chunk, so
    // reuse the staging strip instead of holding a second full RGB raster.
    const stride = width * (alpha ? 4 : 3);
    const strip = new Uint16Array(stride * 64);
    for (let row = 0; row < height; row += 64) {
      let dest = 0;
      for (let j = row; j < Math.min(row + 64, height); j++) {
        let p = ((j + y) * frame.width + x) * 4;
        for (let end = p + width * 4; p < end; p += 4) {
          strip[dest++] = data[p];
          strip[dest++] = data[p + 1];
          strip[dest++] = data[p + 2];
          if (alpha) strip[dest++] = data[p + 3];
        }
      }
      chunks.push(new Blob([strip.subarray(0, dest)]));
    }
    return new Blob(chunks, { type: dng ? 'image/x-adobe-dng' : 'image/tiff' });
  }
  return { decode, encode };
}
if (typeof module !== 'undefined') module.exports = createTiff;
