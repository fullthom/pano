// A blob worker also works from file:// with no local server or build step.
function panoramaWorker(
  createAlignment,
  createRenderer,
  createFormats,
  createTiff,
  loadLibRaw,
  createFuller,
  createScanner,
  createProjection
) {
  const aligner = createAlignment(),
    formats = createFormats(createTiff, loadLibRaw),
    renderer = createRenderer(aligner, createFuller, createProjection);
  let frames, files, sizes, calibration, descriptors;
  const pairs = new Map();
  const progress = (label, value) => self.postMessage({ type: 'progress', label, value });

  async function read(file, limit, preview = true, linear = false) {
    if (formats.isDeep(file)) return formats.read(file, limit, preview, linear);
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      const original = { width: bitmap.width, height: bitmap.height };
      const ratio = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
      const width = Math.round(bitmap.width * ratio),
        height = Math.round(bitmap.height * ratio);
      if (Math.min(width, height) < 2) throw new Error();
      const surface = new OffscreenCanvas(width, height);
      const ctx = surface.getContext('2d', { willReadFrequently: true, alpha: false });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height).data;
      surface.width = surface.height = 1;
      return { name: file.name, width, height, original, data };
    } catch {
      throw Error('Cannot open “' + file.name + '”. Check the photo or try an RGB TIFF or JPEG.');
    } finally {
      bitmap?.close();
    }
  }

  async function prepare(file) {
    const frame = await read(file, 960);
    return { frame, features: aligner.features(frame) };
  }
  async function makeThumbnail(frame, size) {
    const { width, height, data } = frame;
    const ratio = Math.min(size / width, size / height);
    const bitmap = await createImageBitmap(new ImageData(data, width, height), {
      resizeWidth: Math.max(1, Math.round(ratio * width)),
      resizeHeight: Math.max(1, Math.round(ratio * height)),
      resizeQuality: 'high',
    });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  }
  async function thumbnail(frame, i) {
    const blob = await makeThumbnail(frame, 240);
    self.postMessage({ type: 'thumbnail', i, blob });
  }
  async function scan(entries) {
    const scanner = createScanner(aligner);
    let unreadable = 0;
    for (let i = 0; i < entries.length; i++) {
      const { file, path } = entries[i];
      progress('Checking ' + (i + 1) + ' of ' + entries.length + ' · ' + file.name, i / entries.length);
      let frame;
      try {
        frame = await read(file, 640);
      } catch {
        unreadable++;
        continue;
      }
      // Unmatched thumbnails expire with the scanner's sliding window.
      const photo = scanner.add(i, path, aligner.features(frame));
      if (photo) photo.image = await makeThumbnail(frame, 144);
    }
    const { groups, duplicates } = scanner.results();
    self.postMessage({ type: 'groups', groups, duplicates, unreadable });
  }
  // A bounded pool overlaps JPEG decoding and feature detection. Transfer
  // the pixel buffers back once, then keep the calibration worker hot.
  async function load(m) {
    files = m.files;
    frames = new Array(files.length);
    descriptors = new Array(files.length);
    // Reuse one LibRaw heap, and do not inflate several large TIFFs at once.
    const threads = files.some(formats.isDeep)
      ? 1
      : Math.min(files.length, 3, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
    let next = 0,
      done = 0;
    const pool = [];
    async function consume(child) {
      while (next < files.length) {
        const i = next++;
        const file = files[i];
        let output;
        if (child) {
          output = await new Promise((resolve, reject) => {
            child.onmessage = ({ data }) =>
              data.type === 'error' ? reject(Error(data.message)) : resolve(data);
            child.onerror = (e) => {
              e.preventDefault();
              resolve(null);
            };
            child.postMessage({ type: 'prepare', file });
          });
          if (!output) child = null;
        }
        const { frame, features } = output || (await prepare(file));
        frames[i] = frame;
        descriptors[i] = features;
        if (formats.isDeep(file)) await thumbnail(frame, i);
        progress('Finding details', (++done / files.length) * 0.44);
      }
    }
    try {
      for (let i = 1; i < threads; i++) {
        try {
          pool.push(new Worker(self.location.href));
        } catch {
          break;
        }
      }
      await Promise.all([...pool, null].map(consume));
    } finally {
      for (const child of pool) child.terminate();
    }
    sizes = frames.map((f) => f.original);
    arrange(m);
  }
  function arrange(m) {
    calibration = aligner.connect(
      frames,
      descriptors,
      (label, value) => progress(label, 0.44 + 0.56 * (value - 0.25)),
      m.grid,
      pairs
    );
    progress('Blending overlaps', 0.9);
    preview(m);
  }
  function preview(m) {
    const plan = renderer.layout(calibration, sizes, m.settings);
    const { raster, region, view } = renderer.preview(frames, plan, m.settings, m.draft);
    if (m.draft) {
      self.postMessage({ type: 'draft', id: m.id, raster }, [raster.data.buffer]);
      return;
    }
    const limited =
      plan.limited || sizes.reduce((pixels, s) => pixels + s.width * s.height, 0) > 96000000;
    self.postMessage(
      {
        type: 'preview',
        raster,
        facets: plan.map.guides(plan),
        geometry: renderer.geometry(plan),
        region,
        view,
        limited,
        id: m.id,
        matches: calibration.matches,
        arrangement: calibration.arrangement,
      },
      [raster.data.buffer]
    );
  }
  async function save(m) {
    const dng = m.mime === 'image/x-adobe-dng';
    const highDepth = dng || m.mime === 'image/tiff';
    // Exposure gains are estimated on display-encoded alignment proxies.
    const model = dng ? { ...calibration, gains: calibration.gains.map((g) => g ** 2.2) } : calibration;
    const plan = renderer.layout(model, sizes, m.settings);
    const total = sizes.reduce((a, s) => a + s.width * s.height, 0);
    const ratio = Math.min(1, Math.sqrt(96000000 / total), m.scale);
    const inputs = [];
    for (let i = 0; i < files.length; i++) {
      progress('Reading full-size photos', (i / files.length) * 0.3);
      const limit = Math.ceil(Math.max(sizes[i].width, sizes[i].height) * ratio);
      const deep = formats.isDeep(files[i]);
      let frame =
        !deep && limit <= Math.max(frames[i].width, frames[i].height)
          ? frames[i]
          : await read(files[i], limit, false, dng);
      if (dng && !deep) frame = formats.convert(frame, limit, false, true);
      inputs.push(frame);
    }
    // Fill edges before a custom crop, just as in the preview. A corner
    // selection can depend entirely on pixels outside the selection.
    const fillFirst = m.settings.edges === 'fill' && m.settings.crop;
    const result = renderer.render(
      inputs,
      plan,
      { ...m.settings, highDepth },
      fillFirst ? null : m.region,
      m.scale,
      (value) => progress('Rendering panorama', 0.3 + 0.6 * value)
    );
    // At a subpixel boundary a preview mask can miss a sliver of empty
    // space. Keep the promised dimensions without leaving black pinholes.
    if (result.holes && m.settings.edges === 'crop')
      renderer.fill(result.data, result.width, result.height);
    inputs.length = 0;
    progress('Encoding ' + (dng ? 'DNG' : m.mime.split('/')[1].toUpperCase()), 0.93);
    const width = Math.max(1, Math.round(m.region.width * m.scale)),
      height = Math.max(1, Math.round(m.region.height * m.scale));
    const left = fillFirst ? Math.min(result.width - width, Math.round(m.region.x * m.scale)) : 0;
    const top = fillFirst ? Math.min(result.height - height, Math.round(m.region.y * m.scale)) : 0;
    if (highDepth) {
      const blob = formats.encode(
        result,
        { x: left, y: top, width, height },
        dng,
        m.settings.edges === 'transparent'
      );
      self.postMessage({ type: 'export', blob });
      return;
    }
    const canvas = new OffscreenCanvas(width, height);
    canvas
      .getContext('2d')
      .putImageData(new ImageData(result.data, result.width, result.height), -left, -top);
    const blob = await canvas.convertToBlob({ type: m.mime, quality: m.quality });
    canvas.width = canvas.height = 1;
    self.postMessage({ type: 'export', blob });
  }
  self.onmessage = async ({ data: m }) => {
    try {
      if (m.type === 'scan') {
        await scan(m.entries);
        return;
      }
      if (m.type === 'thumbnail') {
        await thumbnail(await read(m.file, 320), 0);
        self.close();
        return;
      }
      if (m.type === 'prepare') {
        const out = await prepare(m.file);
        const { desc, head, next, key } = out.features;
        self.postMessage(out, [
          out.frame.data.buffer,
          desc.buffer,
          head.buffer,
          next.buffer,
          key.buffer,
        ]);
        return;
      }
      if (m.type === 'load') await load(m);
      if (m.type === 'arrange') arrange(m);
      if (m.type === 'preview') preview(m);
      if (m.type === 'export') await save(m);
    } catch (err) {
      if (m.draft) {
        self.postMessage({ type: 'draft', id: m.id });
        return;
      }
      self.postMessage({
        type: 'error',
        job: m.type,
        id: m.id,
        canArrange: !!sizes,
        message: err.message,
      });
    }
  };
}
