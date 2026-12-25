function createFormats(createTiff, loadLibRaw) {
  const tiff = createTiff();
  const rawExtensions =
    'dng cr2 cr3 crw nef nrw arw srf sr2 raf orf rw2 pef srw kdc dcr erf mrw mos mef raw rwl 3fr iiq x3f'.split(
      ' '
    );
  const extension = (file) => file.name.split('.').pop().toLowerCase();
  const isRaw = (file) => rawExtensions.includes(extension(file));
  const isDeep = (file) => isRaw(file) || /\.tiff?$/i.test(file.name) || file.type === 'image/tiff';
  let library;
  async function camera(bytes, limit) {
    library ??= await loadLibRaw();
    const raw = new library.LibRaw();
    const options = { outputBps: 16, outputColor: 1, useCameraWb: 1, noAutoBright: 1, gamm: [1, 1] };
    try {
      raw.open(bytes, options);
      const { width, height } = raw.metadata();
      if (width * height > 100000000) throw Error('Camera image exceeds 100 megapixels.');
      // Half-size demosaicing is substantially cheaper when a full-size
      // render would immediately be reduced by a factor of two or more.
      const half = Math.max(width, height) >= 2 * limit;
      if (half) raw.open(bytes, { ...options, halfSize: 1 });
      const image = raw.imageData();
      if (image.bits !== 16 || image.colors !== 3) throw Error('Unsupported camera color layout.');
      return {
        ...image,
        linear: true,
        original: half ? { width, height } : { width: image.width, height: image.height },
      };
    } finally {
      raw.delete();
    }
  }

  // TIFF samples are sRGB, camera samples and linear DNGs are scene-linear.
  // Convert with full 16-bit lookup tables. Only alignment proxies use 8 bits.
  const tables = new Map();
  function transfer(fromLinear, toLinear, sourceDepth, preview) {
    const key = [fromLinear, toLinear, sourceDepth, preview].join('/');
    if (tables.has(key)) return tables.get(key);
    const max = sourceDepth === 2 ? 65535 : 255;
    const lut = new Uint16Array(max + 1);
    for (let i = 0; i <= max; i++) {
      let x = i / max;
      if (fromLinear !== toLinear)
        x = toLinear
          ? x <= 0.04045
            ? x / 12.92
            : ((x + 0.055) / 1.055) ** 2.4
          : x <= 0.0031308
            ? 12.92 * x
            : 1.055 * x ** (1 / 2.4) - 0.055;
      lut[i] = Math.round(x * (preview ? 255 : 65535));
    }
    tables.set(key, lut);
    return lut;
  }
  function convert(image, limit, preview = false, linear = false) {
    const { width: w, height: h, data: src, colors = 4 } = image;
    const ratio = Math.min(1, limit / Math.max(w, h));
    const width = Math.round(w * ratio),
      height = Math.round(h * ratio);
    if (width < 2 || height < 2) throw Error('Photo is too small.');
    if (
      !preview &&
      ratio === 1 &&
      colors === 4 &&
      src instanceof Uint16Array &&
      !!image.linear === linear
    )
      return image;
    const lut = transfer(!!image.linear, linear, src.BYTES_PER_ELEMENT, preview);
    const data = preview
      ? new Uint8ClampedArray(width * height * 4)
      : new Uint16Array(width * height * 4);
    const opaque = preview ? 255 : 65535;
    if (ratio === 1) {
      for (let p = 0, k = 0; p < data.length; p += 4, k += colors) {
        data[p] = lut[src[k]];
        data[p + 1] = lut[src[k + 1]];
        data[p + 2] = lut[src[k + 2]];
        data[p + 3] = opaque;
      }
    } else {
      // Average source footprints to preserve fine detail in reduced previews.
      for (let y = 0, p = 0; y < height; y++) {
        const top = Math.round((y * h) / height),
          end = Math.round(((y + 1) * h) / height);
        for (let x = 0; x < width; x++, p += 4) {
          const left = Math.round((x * w) / width),
            right = Math.round(((x + 1) * w) / width);
          let r = 0,
            g = 0,
            b = 0;
          for (let j = top; j < end; j++) {
            let k = (j * w + left) * colors;
            for (let i = left; i < right; i++, k += colors) {
              r += src[k];
              g += src[k + 1];
              b += src[k + 2];
            }
          }
          const count = (right - left) * (end - top);
          data[p] = lut[Math.round(r / count)];
          data[p + 1] = lut[Math.round(g / count)];
          data[p + 2] = lut[Math.round(b / count)];
          data[p + 3] = opaque;
        }
      }
    }
    return { width, height, data, linear };
  }

  async function read(file, limit, preview, linear) {
    try {
      const buffer = await file.arrayBuffer();
      const dng = extension(file) === 'dng';
      let image;
      if (!isRaw(file) || dng) image = await tiff.decode(buffer, dng);
      if (!image) image = await camera(new Uint8Array(buffer), limit);
      const original = image.original || { width: image.width, height: image.height };
      return { ...convert(image, limit, preview, linear), name: file.name, original };
    } catch (error) {
      const reason = isRaw(file)
        ? 'Check the camera model and compression, or try a 16-bit RGB TIFF.'
        : error instanceof RangeError
          ? 'Check that the TIFF is complete.'
          : error.message;
      throw Error('Cannot open “' + file.name + '”. ' + reason);
    }
  }
  return { isRaw, isDeep, read, convert, encode: tiff.encode, rawExtensions };
}
if (typeof module !== 'undefined') module.exports = createFormats;
