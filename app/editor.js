'use strict';
const formats = createFormats(createTiff, loadLibRaw);
function processorURL(raw) {
  return URL.createObjectURL(
    new Blob(
      [
        '(',
        panoramaWorker.toString(),
        ')(',
        createAlignment.toString(),
        ',',
        createRenderer.toString(),
        ',',
        createFormats.toString(),
        ',',
        createTiff.toString(),
        ',',
        raw ? loadLibRaw.toString() : 'null',
        ',',
        createFuller.toString(),
        ',',
        createScanner.toString(),
        ',',
        createProjection.toString(),
        ');',
      ],
      { type: 'text/javascript' }
    )
  );
}
const workerURL = processorURL(false);
let rawWorkerURL;
function makeWorker(raw) {
  return new Worker(raw ? (rawWorkerURL ??= processorURL(true)) : workerURL);
}
const { defaults, beginMove } = createRenderer(createAlignment(), createFuller, createProjection);
const initial = () => ({ ...defaults, crop: null });
let files = [],
  worker,
  job = '',
  settings = initial(),
  history = [],
  future = [];
let canArrange = false;
let result = null,
  region = null,
  objectURLs = [],
  revision = 0,
  pending = false,
  scheduled = 0;
let activeSlider = null,
  lastGood,
  toastTimer,
  downloadName;
let movement = null;
const viewport = createViewport((selection) => {
  enableControls(true);
  if (selection !== undefined) {
    change({ ...settings, crop: selection }, false);
    viewport.fit();
    region = viewport.update(result, settings.crop);
    lastGood = settings;
  }
}, startMove);

function toast(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  show('toast', true);
  toastTimer = setTimeout(() => show('toast', false), 4500);
}
function enableControls(ready) {
  $('scan').disabled = !!job || (!ready && !!result);
  $('settings').disabled = !ready;
  $('layout').disabled = $('snake').disabled =
    job !== 'load' && (!!job || !canArrange || (!ready && !!result));
  $('crop').disabled = !ready || pending || !!scheduled;
  $('export').disabled = !ready || pending || !!scheduled;
  $('moveTarget').disabled = $('reframe').disabled = !ready || pending || !!scheduled;
  for (const item of all('.shot')) item.draggable = ready && !pending && !scheduled;
  $('reset').disabled = !ready;
  $('undo').disabled = !ready || !history.length;
  $('redo').disabled = !ready || !future.length;
}
function busy(type, label = '') {
  job = type;
  show('busy', !!job);
  $('operation').textContent = label;
  $('progress').value = 0;
  if (job) show('toast', false);
  enableControls(!!result && !job);
  for (const node of [$('import'), $('clear'), $('project'), ...all('#photos button')])
    node.disabled = !!job;
  $('viewport').inert = !!job;
}
function refreshSettings() {
  for (const node of all('[data-projection]'))
    pressed(node, node.dataset.projection === settings.projection);
  for (const [key, update] of Object.entries(ranges)) update(settings[key]);
  $('projection').value = settings.projection;
  $('axis').value = settings.axis;
  $('fullNet').checked = settings.fullNet;
  show('netRow', settings.projection === 'dymaxion');
  show('paniniRow', settings.projection === 'panini');
  show('bendRow', ['fisheye', 'circular'].includes(settings.projection));
  show('axisRow', !['cubemap', 'planar', 'stereographic', 'planet', 'orthographic', 'fisheye', 'circular', 'equisolid', 'thoby'].includes(settings.projection));
  show('reframe', !!settings.frame);
  show('resetMoves', !!(settings.pose || settings.offsets));
  $('exposure').checked = settings.exposure;
  for (const radio of all('[name=edges]')) radio.checked = radio.value === settings.edges;
}
function empty(title, detail) {
  show('empty', true);
  show('retry', files.length >= 2);
  $('messageTitle').textContent = title;
  $('message').textContent = detail;
  $('choose').querySelector('span').textContent = files.length ? 'Add photos' : 'Choose photos';
}
function gridSettings() {
  const columns = Number($('layout').value);
  return columns ? { columns, snake: $('snake').checked } : null;
}
function syncLayout() {
  const grid = gridSettings();
  show('snakeRow', grid && grid.columns > 1 && grid.columns < files.length);
}
function setupLayout() {
  show('layoutTools', files.length >= 2);
  const menu = $('layout');
  menu.replaceChildren(new Option('Auto', '0'));
  $('snake').checked = false;
  for (let rows = 1; rows <= files.length; rows++) {
    if (files.length % rows) continue;
    const cols = files.length / rows;
    menu.add(
      new Option(
        rows + (rows === 1 ? ' row' : ' rows') + ' × ' + cols + (cols === 1 ? ' col' : ' cols'),
        String(cols)
      )
    );
  }
  syncLayout();
}
function arrange() {
  syncLayout();
  // A known layout can be selected even during the first automatic pass.
  if (job === 'load') {
    load(files, $('name').textContent, true);
    return;
  }
  if (!canArrange || job) return;
  clearTimeout(scheduled);
  scheduled = 0;
  pending = false;
  revision++;
  settings = { ...settings, crop: null };
  history = [];
  future = [];
  result = region = null;
  clearStage();
  busy('arrange', 'Matching photos');
  worker.postMessage({ type: 'arrange', grid: gridSettings(), settings, id: revision });
}
$('layout').onchange = $('snake').onchange = arrange;
function filmstrip() {
  for (const url of objectURLs) URL.revokeObjectURL(url);
  objectURLs = [];
  const strip = $('photos');
  strip.replaceChildren();
  const target = $('moveTarget');
  target.options.length = 2;
  target.value = '-1';
  $('count').textContent = files.length;
  show('clear', !!files.length);
  files.forEach((file, i) => {
    const item = document.createElement('div');
    item.className = 'shot';
    item.title = file.name + ' · Select to move this photo or drag it onto the panorama';
    target.add(new Option('Move photo ' + (i + 1), String(i)));
    item.onclick = (e) => {
      if (!e.target.closest('button') && !target.disabled)
        selectTarget(target.value === String(i) ? '-1' : String(i));
    };
    item.ondragstart = (e) => {
      if (!item.draggable) return e.preventDefault();
      e.dataTransfer.setData('application/x-pano-photo', String(i));
      e.dataTransfer.effectAllowed = 'move';
    };
    const image = new Image();
    image.alt = file.name;
    image.draggable = false;
    if (!formats.isDeep(file)) {
      image.src = URL.createObjectURL(file);
      objectURLs.push(image.src);
    } else image.hidden = true;
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = i + 1;
    const remove = document.createElement('button');
    remove.title = 'Remove ' + file.name;
    remove.setAttribute('aria-label', remove.title);
    remove.innerHTML = icon('x');
    remove.onclick = () => load(files.filter((_, j) => i !== j), $('name').textContent);
    item.append(image, badge, remove);
    strip.append(item);
  });
  const add = document.createElement('button');
  add.id = 'add';
  add.innerHTML = icon('plus') + 'Add photos';
  add.title = 'Add photos';
  add.onclick = choose;
  strip.append(add);
}
function clearStage() {
  viewport.clear();
  for (const id of ['viewport', 'tools', 'zoomTools', 'empty']) show(id, false);
}
function load(next, title = 'Untitled panorama', preserve = false) {
  movement = null;
  worker?.terminate();
  canArrange = false;
  clearTimeout(scheduled);
  pending = false;
  scheduled = 0;
  revision++;
  result = region = null;
  files = next;
  $('name').textContent = files.length ? title : 'Untitled panorama';
  if (!preserve) {
    setupLayout();
    settings = initial();
    history = [];
    future = [];
  }
  refreshSettings();
  clearStage();
  filmstrip();
  busy('');
  if (files.length < 2) {
    empty(
      files.length ? 'Add another photo' : 'Drop overlapping photos here',
      'Choose a horizontal sweep, a vertical sweep or several rows. Pano finds the overlaps automatically.'
    );
    if (!files.length || !formats.isDeep(files[0])) return;
  } else busy('load', 'Reading photos');
  worker = makeWorker(files.some(formats.isRaw));
  worker.onmessage = ({ data: m }) => {
    if (m.type === 'draft') {
      if (!movement || movement.id !== m.id) return;
      if (m.raster) viewport.draft(m.raster);
      movement.busy = false;
      sendDraft();
    } else if (m.type === 'progress') {
      $('operation').textContent = m.label;
      $('progress').value = m.value;
    } else if (m.type === 'thumbnail') {
      const image = all('.shot img')[m.i];
      image.src = URL.createObjectURL(m.blob);
      objectURLs.push(image.src);
      image.hidden = false;
    } else if (m.type === 'preview' || m.type === 'error') {
      pending = false;
      if (m.id !== revision && m.job !== 'export') {
        sendPreview();
        return;
      }
      if (m.type === 'error') {
        canArrange = m.canArrange;
        failure(m.message);
        return;
      }
      result = m;
      canArrange = true;
      $('arrangement').textContent = m.arrangement;
      lastGood = settings;
      show('viewport', true);
      show('tools', true);
      show('zoomTools', true);
      $('aligned').textContent = files.length + ' photos aligned';
      $('aligned').title = m.matches + ' matching details';
      region = viewport.update(m, settings.crop);
      busy('');
    } else if (m.type === 'export') {
      busy('');
      const link = document.createElement('a');
      link.download = downloadName;
      link.href = URL.createObjectURL(m.blob);
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }
  };
  worker.onerror = () => {
    canArrange = false;
    result = null;
    failure('The image processor stopped. Try fewer or smaller photos.');
  };
  if (files.length === 1) worker.postMessage({ type: 'thumbnail', file: files[0], id: revision });
  else worker.postMessage({ type: 'load', files, grid: gridSettings(), settings, id: revision });
}
function failure(message) {
  pending = false;
  busy('');
  if (result) {
    if (history.at(-1) === lastGood) history.pop();
    settings = lastGood;
    refreshSettings();
    enableControls(true);
    toast(message);
  } else {
    clearStage();
    empty('Couldn’t stitch these photos', message);
  }
}
function isPhoto(f) {
  return (
    formats.isDeep(f) ||
    /\.(jpe?g|png|webp|avif|bmp)$/i.test(f.name) ||
    /^image\/(jpeg|png|webp|avif|bmp)$/.test(f.type)
  );
}
initFolderScan(isPhoto, makeWorker, load);
function importPhotos(selected) {
  if (!selected.length || job) return;
  const supported = selected.filter(isPhoto);
  if (supported.length !== selected.length) {
    toast('Choose JPEG, PNG, WebP, BMP, AVIF, TIFF, DNG or camera RAW photos.');
    return;
  }
  const next = [...files];
  for (const file of supported) {
    if (
      !next.some(
        (f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified
      )
    )
      next.push(file);
  }
  if (next.length > 36) {
    toast('Choose up to 36 photos per panorama.');
    return;
  }
  if (next.length === files.length) {
    toast('Those photos are already included.');
    return;
  }
  load(next, $('name').textContent);
}
function choose() {
  if (!job) $('files').click();
}
$('files').accept += ',' + formats.rawExtensions.map((ext) => '.' + ext).join(',');
$('files').onchange = (e) => {
  importPhotos(Array.from(e.target.files));
  e.target.value = '';
};
$('import').onclick = $('choose').onclick = choose;
$('clear').onclick = $('new').onclick = () => load([]);
$('retry').onclick = () => load(files, $('name').textContent, true);
$('stop').onclick = () => {
  if (job === 'export') {
    load(files, $('name').textContent, true);
    return;
  }
  worker.terminate();
  canArrange = false;
  busy('');
  empty('Stitching canceled', 'Retry with these photos or change the selection below.');
};
$('project').onclick = () => {
  show('projectMenu', $('projectMenu').hidden);
  $('project').setAttribute('aria-expanded', String(!$('projectMenu').hidden));
};
document.addEventListener('click', (e) => {
  if (!$('project').contains(e.target)) {
    show('projectMenu', false);
    $('project').setAttribute('aria-expanded', 'false');
  }
});
$('rename').onclick = () => {
  $('projectName').value = $('name').textContent;
  $('renameDialog').showModal();
  $('projectName').select();
};
$('renameForm').onsubmit = (e) => {
  e.preventDefault();
  $('name').textContent = $('projectName').value.trim() || 'Untitled panorama';
  $('renameDialog').close();
};
for (const close of all('.close')) close.onclick = () => close.closest('dialog').close();
document.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!job && !document.querySelector('dialog[open]') && e.dataTransfer.types.includes('Files'))
    show('drop', true);
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) show('drop', false);
});
document.addEventListener('drop', (e) => {
  e.preventDefault();
  show('drop', false);
  if (document.querySelector('dialog[open]')) return;
  const item = e.dataTransfer.getData('application/x-pano-photo');
  if (item && files[Number(item)] && !$('moveTarget').disabled) {
    const r = $('picture').getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
      selectTarget(item);
      startMove(null, null)?.(x, y, true);
    }
  } else importPhotos(Array.from(e.dataTransfer.files));
});
function selectTarget(value) {
  $('moveTarget').value = value;
  all('.shot').forEach((item, i) => item.classList.toggle('selected', value === String(i)));
}
$('moveTarget').onchange = (e) => selectTarget(e.target.value);

function sendDraft() {
  if (!movement || movement.busy || !movement.latest) return;
  worker.postMessage({ type: 'preview', draft: true, id: movement.id, settings: movement.latest });
  movement.busy = true;
  movement.latest = null;
}
function startMove(x, y) {
  if (!result || job || pending || scheduled || $('moveTarget').disabled) return;
  const move = beginMove(settings, result.geometry, region, Number($('moveTarget').value), x, y);
  if (!move) {
    toast('Start on a face of the projection.');
    return;
  }
  const session = (movement = { id: ++revision });
  return (u, v, done) => {
    if (session !== movement || session.id !== revision) return;
    const next = u === null || (x !== null && Math.hypot(u - x, v - y) < 0.002) ? null : move(u, v);
    if (!done) {
      session.latest = next;
      sendDraft();
      return;
    }
    movement = null;
    // Keep the previous full-quality image available even if the new
    // position falls outside the chosen projection's valid field.
    viewport.update(result, settings.crop);
    if (!next) return;
    if (!settings.frame)
      toast('Frame fixed with transparent edges. Fit content shows all moved photos.');
    change(next);
  };
}
$('reframe').onclick = () => change({ ...settings, frame: null, crop: null, fullNet: false });
$('resetMoves').onclick = () => {
  selectTarget('-1');
  change({ ...settings, pose: null, offsets: null, frame: null, crop: null });
};

function sendPreview() {
  clearTimeout(scheduled);
  scheduled = 0;
  if (!result || pending) return;
  pending = true;
  worker.postMessage({ type: 'preview', id: revision, settings });
}
function requestPreview() {
  revision++;
  clearTimeout(scheduled);
  scheduled = setTimeout(sendPreview, 35);
  enableControls(true);
}
function change(next, render = true, merge = false) {
  if (!merge) {
    history.push(settings);
    if (history.length > 80) history.shift();
  }
  settings = next;
  future = [];
  refreshSettings();
  if (render) requestPreview();
  else enableControls(true);
}
$('undo').onclick = () => {
  future.push(settings);
  settings = history.pop();
  refreshSettings();
  requestPreview();
};
$('redo').onclick = () => {
  history.push(settings);
  settings = future.pop();
  refreshSettings();
  requestPreview();
};
$('reset').onclick = () => {
  selectTarget('-1');
  change(initial());
  viewport.fit();
};
function chooseProjection(projection) {
  if (projection === settings.projection) return;
  const next = { ...settings, projection, frame: null, crop: null, fullNet: false };
  const shaped = (name) => ['dymaxion', 'cubemap', 'fisheye', 'circular', 'planet'].includes(name);
  show('toast', false);
  if (shaped(projection)) {
    if (!shaped(settings.projection)) next.previousEdges = settings.edges;
    next.edges = 'transparent';
    if (projection === 'dymaxion')
      toast('Press G for fold lines. Full net shows all 20 faces.');
  } else if (shaped(settings.projection)) {
    next.edges = settings.previousEdges;
    delete next.previousEdges;
  }
  change(next);
}
for (const node of all('[data-projection]'))
  node.onclick = () => chooseProjection(node.dataset.projection);
$('projection').onchange = (e) => chooseProjection(e.target.value);
$('axis').onchange = (e) => change({ ...settings, axis: e.target.value, frame: null, crop: null });
$('fullNet').onchange = (e) => {
  const fullNet = e.target.checked;
  if (fullNet && $('grid').hidden) $('toggleGrid').click();
  change({ ...settings, fullNet, frame: null, crop: null, edges: 'transparent' });
};
for (const key of Object.keys(ranges)) {
  function adjust(value, merge) {
    const next = { ...settings, [key]: value };
    if (key === 'panini' || key === 'bend') {
      next.frame = null;
      next.crop = null;
    }
    change(next, true, merge);
  }
  $(key).oninput = () => {
    adjust(Number($(key).value), activeSlider === key);
    activeSlider = key;
  };
  $(key).onchange = () => {
    activeSlider = null;
  };
  $(key).ondblclick = () => adjust(defaults[key], false);
}
$('exposure').onchange = () => change({ ...settings, exposure: $('exposure').checked });
for (const r of all('[name=edges]'))
  r.onchange = () => change({ ...settings, edges: r.value, crop: null, frame: null });
$('crop').onclick = () => {
  if (pending || scheduled || job) return;
  enableControls(false);
  viewport.startCrop(settings.crop);
};

const extensions = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/tiff': '.tif',
  'image/x-adobe-dng': '.dng',
};
function exportSummary() {
  const scale = Number($('scale').value);
  const width = Math.max(1, Math.round(region.width * scale)),
    height = Math.max(1, Math.round(region.height * scale));
  show('qualityRow', $('format').value === 'image/jpeg');
  const mime = $('format').value;
  const deep = mime === 'image/tiff' || mime === 'image/x-adobe-dng';
  const bytes = width * height * (settings.edges === 'transparent' ? 8 : 6);
  $('formatNote').textContent =
    mime === 'image/x-adobe-dng'
      ? '16-bit linear RGB from the stitched image. Original sensor data is not included.'
      : mime === 'image/tiff'
        ? 'Uncompressed 16-bit sRGB' +
          (settings.edges === 'transparent' ? ' with transparency' : '') +
          '.'
        : settings.edges === 'transparent'
          ? 'PNG and TIFF preserve transparent edges.'
          : '';
  show('formatNote', !!$('formatNote').textContent);
  $('outputSize').textContent =
    width +
    ' × ' +
    height +
    ' px  ·  ' +
    ((width * height) / 1000000).toFixed(1) +
    ' MP' +
    (deep ? ' · ~' + (bytes / 1000000).toFixed(1) + ' MB' : '') +
    (result.limited ? ' · Resolution limited' : '');
}
$('scale').onchange = $('format').onchange = exportSummary;
$('export').onclick = () => {
  $('filename').value = $('name').textContent;
  for (const option of $('format').options)
    option.disabled =
      settings.edges === 'transparent' && !['image/png', 'image/tiff'].includes(option.value);
  if ($('format').selectedOptions[0].disabled) $('format').value = 'image/png';
  const canvas = $('panorama'),
    proof = $('proof');
  proof.width = canvas.width;
  proof.height = canvas.height;
  proof.getContext('2d').drawImage(canvas, 0, 0);
  exportSummary();
  $('exportDialog').showModal();
};
$('exportForm').onsubmit = (e) => {
  e.preventDefault();
  const mime = $('format').value;
  const base = $('filename')
    .value.trim()
    .replace(/\.(jpe?g|png|tiff?|dng)$/i, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[. ]+$/, '');
  downloadName = (base || 'Panorama') + extensions[mime];
  $('exportDialog').close();
  busy('export', 'Preparing export');
  worker.postMessage({
    type: 'export',
    mime,
    region,
    settings,
    quality: Number($('quality').value) / 100,
    scale: Number($('scale').value),
  });
};

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const key = e.key.toLowerCase(),
    cmd = e.ctrlKey || e.metaKey;
  if (key === 'escape') {
    if (movement) {
      movement = null;
      viewport.update(result, settings.crop);
    } else if (!$('projectMenu').hidden) $('project').click();
    else if (job) $('stop').click();
    else if (!$('cropTools').hidden) $('cancelCrop').click();
    else if (document.body.classList.contains('focus')) $('focus').click();
    return;
  }
  if (job || !$('cropTools').hidden || movement) return;
  const action = cmd
    ? { o: 'import', s: 'export', z: e.shiftKey ? 'redo' : 'undo', y: 'redo' }[key]
    : { g: 'toggleGrid', f: 'focus', c: 'crop', 0: 'fit', '+': 'plus', '=': 'plus', '-': 'minus' }[key];
  if (action && (result || action === 'import')) {
    e.preventDefault();
    $(action).click();
  }
});
load([]);
