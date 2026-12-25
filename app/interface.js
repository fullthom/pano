'use strict';
const $ = (id) => document.getElementById(id);
const all = (selector) => Array.from(document.querySelectorAll(selector));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const show = (id, visible) => ($(id).hidden = !visible);
const pressed = (node, value) => node.setAttribute('aria-pressed', String(value));
const icons = {
  folder: 'M2 7V5a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v3M2 7v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-7H6l-4 7',
  down: 'M6 9l6 6 6-6',
  new: 'M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10z M13 3v7h7M9 15h6m-3-3v6',
  pencil: 'M15 5l4 4M4 16L17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1Z',
  images: 'M6 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6zM2 7v10m4-2 4-4 3 3 3-2 6 5M15 9h.01',
  undo: 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 6 6v3',
  redo: 'M15 5l5 5-5 5m5-5H10a6 6 0 0 0-6 6v3',
  addImage:
    'M12 4H5a2 2 0 0 0-2 2v13q0 2 2 2h14q2 0 2-2v-7M3 18l5-5 4 4 3-3 6 6M7 9a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M19 2v7m-3.5-3.5h7',
  export: 'M12 15V3M7 8l5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5',
  download: 'M12 3v12l-5-5m5 5 5-5M4 16v3q0 2 2 2h12q2 0 2-2v-3',
  checkCircle: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  grid: 'M3 3h18v18H3zM9 3v18m6 0V3M3 9h18m0 6H3',
  crop: 'M6 2v14a2 2 0 0 0 2 2h14M2 6h14q2 0 2 2v14',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  fit: 'M3 7V3h4m10 0h4v4m0 10v4h-4m-10 0H3v-4M6 8h12v8H6z',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  x: 'M6 6l12 12M6 18 18 6',
  check: 'M4 12l5 5L20 6',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 14q0 1 1 1h8q1 0 1-1l1-14M10 10v7m4-7v7',
  sliders: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4v6h4V4zM13 14v6h4v-6z',
  reset: 'M3 4v6h6m-6 0a9 9 0 1 1 1.6 8',
  fill: 'M3 9V3h6M3 15v6h6M15 3h6v6m0 6v6h-6M7 12l3 3 6-6',
  transparent: 'M4 4h16v16H4zM4 12h16M12 4v16M5 8l3-3M5 11l6-6m2 11 3-3m-3 6 6-6m-3 6 3-3',
};
const icon = (id) => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + icons[id] + '"/></svg>';
for (const i of all('i[data-icon]')) i.innerHTML = icon(i.dataset.icon);

function slider(parent, id, title, lo, hi, step, unit) {
  const el = document.createElement('div');
  el.className = 'slider';
  el.innerHTML =
    '<div><label for="' +
    id +
    '">' +
    title +
    '</label><output for="' +
    id +
    '"></output></div>' +
    '<input type="range" id="' +
    id +
    '" min="' +
    lo +
    '" max="' +
    hi +
    '" step="' +
    step +
    '">';
  $(parent).append(el);
  const input = $(id);
  const update = (value) => {
    input.value = value;
    input.style.setProperty('--value', (100 * (Number(input.value) - lo)) / (hi - lo) + '%');
    el.querySelector('output').textContent = input.value + unit;
  };
  input.addEventListener('input', () => update(input.value));
  return update;
}
const ranges = {
  panini: slider('paniniRow', 'panini', 'Compression', 0, 200, 1, '%'),
  bend: slider('bendRow', 'bend', 'Extra bend', 0, 100, 1, '%'),
  roll: slider('geometry', 'roll', 'Straighten', -15, 15, 0.1, '°'),
  tilt: slider('geometry', 'tilt', 'Vertical tilt', -25, 25, 0.5, '°'),
  stretch: slider('geometry', 'stretch', 'Vertical stretch', 75, 125, 1, '%'),
  blend: slider('feather', 'blend', 'Feather', 0, 100, 1, '%'),
};
const quality = slider('qualityRow', 'quality', 'JPEG quality', 1, 100, 1, '%');
quality(94);

function createViewport(onCrop, onMove) {
  const frame = $('viewport'),
    picture = $('picture'),
    box = $('cropBox'),
    canvas = $('panorama');
  let source,
    state,
    crop = null,
    editing = false,
    drag = null;
  let zoom = 0,
    dx = 0,
    dy = 0,
    ratio = 1,
    width = 1,
    height = 1;
  function reflow() {
    if (!source || frame.hidden) return;
    const r = editing ? source.region : state;
    const w = frame.clientWidth,
      h = frame.clientHeight;
    const fit = Math.min((w - 2 * clamp(w * 0.035, 15, 48)) / r.width, Math.max(40, h - 142) / r.height);
    ratio = zoom || fit;
    width = ratio * r.width;
    height = ratio * r.height;
    const mx = Math.max(0, (width - w) / 2 + 50),
      my = Math.max(0, (height - h) / 2 + 76);
    dx = clamp(dx, -mx, mx);
    dy = clamp(dy, -my, my);
    Object.assign(picture.style, {
      width: width + 'px',
      height: height + 'px',
      left: (w - width) / 2 + dx + 'px',
      top: (h - height) / 2 + dy - 8 + 'px',
    });
    $('zoom').textContent = Math.round(100 * ratio) + '%';
    $('stage').classList.toggle('zoomed', zoom > fit);
  }
  function fit() {
    zoom = dx = dy = 0;
    reflow();
  }
  function setZoom(z, x = 0, y = 0) {
    if (editing || drag?.move || !source) return;
    zoom = clamp(z, 0.025, 5);
    dx = x - ((x - dx) * zoom) / ratio;
    dy = y - ((y - dy) * zoom) / ratio;
    reflow();
  }
  function paint() {
    const { view, raster, region } = source;
    const r = editing ? region : state;
    const grid = $('grid');
    grid.replaceChildren();
    grid.classList.toggle('facets', !!source.facets);
    if (source.facets) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', [r.x, r.y, r.width, r.height].join(' '));
      svg.setAttribute('preserveAspectRatio', 'none');
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', source.facets.map((points) => 'M' + points.join('L') + 'Z').join(''));
      path.setAttribute('vector-effect', 'non-scaling-stroke');
      path.setAttribute('stroke-width', '1.25');
      svg.append(path);
      grid.append(svg);
    }
    const sx = view.width / region.width,
      sy = view.height / region.height;
    canvas.width = Math.max(1, Math.round(r.width * sx));
    canvas.height = Math.max(1, Math.round(r.height * sy));
    canvas
      .getContext('2d')
      .putImageData(
        new ImageData(raster.data, raster.width, raster.height),
        -view.x - Math.round((r.x - region.x) * sx),
        -view.y - Math.round((r.y - region.y) * sy)
      );
    reflow();
  }
  function drawBox() {
    Object.assign(box.style, {
      left: crop.x * 100 + '%',
      top: crop.y * 100 + '%',
      width: crop.width * 100 + '%',
      height: crop.height * 100 + '%',
    });
  }
  const entire = () => ({ x: 0, y: 0, width: 1, height: 1 });
  function setCrop(active) {
    editing = active;
    pressed($('crop'), active);
    $('stage').classList.toggle('cropping', active);
    show('cropBox', active);
    show('cropTools', active);
    show('zoomTools', !active);
    show('tools', !active);
    show('grid', !active && $('toggleGrid').getAttribute('aria-pressed') === 'true');
    if (source) {
      fit();
      paint();
    }
  }
  function update(result, selection) {
    source = result;
    const base = result.region,
      c = selection || entire();
    state = {
      x: base.x + Math.round(c.x * base.width),
      y: base.y + Math.round(c.y * base.height),
      width: Math.round(c.width * base.width),
      height: Math.round(c.height * base.height),
    };
    state.width = Math.max(1, Math.min(state.width, base.x + base.width - state.x));
    state.height = Math.max(1, Math.min(state.height, base.y + base.height - state.y));
    paint();
    $('dimensions').textContent = state.width + ' × ' + state.height + ' px';
    return state;
  }
  function startCrop(selection) {
    crop = selection ? { ...selection } : entire();
    setCrop(true);
    drawBox();
  }
  $('clearCrop').onclick = () => {
    crop = entire();
    drawBox();
  };
  $('cancelCrop').onclick = () => {
    setCrop(false);
    onCrop(undefined);
  };
  $('applyCrop').onclick = () => {
    setCrop(false);
    onCrop(crop.width === 1 && crop.height === 1 ? null : crop);
  };
  frame.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const r = frame.getBoundingClientRect();
      setZoom(
        ratio * Math.exp(-clamp(e.deltaY, -200, 200) * 0.002),
        e.clientX - r.x - r.width / 2,
        e.clientY - r.y - r.height / 2
      );
    },
    { passive: false }
  );
  frame.onpointerdown = (e) => {
    if (e.button !== 0 || drag || !source) return;
    const r = picture.getBoundingClientRect();
    if (editing && !picture.contains(e.target)) return;
    drag = { x: e.clientX, y: e.clientY, dx, dy, at: e.target.dataset.at, base: { ...crop } };
    if (!editing && !e.shiftKey && picture.contains(e.target) && $('moveTarget').value !== 'pan') {
      const move = onMove((e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height);
      if (!move) {
        drag = null;
        return;
      }
      drag.move = move;
      drag.rect = r;
    }
    if (editing && !box.contains(e.target)) {
      drag.base = { x: (e.clientX - r.x) / width, y: (e.clientY - r.y) / height, width: 0, height: 0 };
      drag.at = 'new';
    }
    frame.setPointerCapture(e.pointerId);
    if (!editing) $('stage').classList.add('panning');
  };
  frame.onpointermove = (e) => {
    if (!drag) return;
    const x = e.clientX - drag.x,
      y = e.clientY - drag.y;
    if (drag.move) {
      const r = drag.rect;
      drag.move((e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height, false);
      return;
    }
    if (!editing) {
      dx = drag.dx + x;
      dy = drag.dy + y;
      reflow();
      return;
    }
    const { base, at } = drag;
    if (!at) {
      crop.x = clamp(base.x + x / width, 0, 1 - crop.width);
      crop.y = clamp(base.y + y / height, 0, 1 - crop.height);
    } else {
      let l = base.x,
        r = l + base.width,
        t = base.y,
        b = t + base.height;
      if (at === 'new') {
        l = clamp(l + Math.min(0, x / width), 0, 0.95);
        r = clamp(r + Math.max(0, x / width), l + 0.05, 1);
        t = clamp(t + Math.min(0, y / height), 0, 0.95);
        b = clamp(b + Math.max(0, y / height), t + 0.05, 1);
      } else {
        if (at.includes('w')) l = clamp(l + x / width, 0, r - 0.05);
        else r = clamp(r + x / width, l + 0.05, 1);
        if (at.includes('n')) t = clamp(t + y / height, 0, b - 0.05);
        else b = clamp(b + y / height, t + 0.05, 1);
      }
      crop = { x: l, y: t, width: r - l, height: b - t };
    }
    drawBox();
  };
  frame.onpointerup = (e) => {
    if (!drag?.move) return;
    const r = drag.rect;
    drag.move((e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height, true);
    drag = null;
  };
  frame.onlostpointercapture = () => {
    if (drag?.move) drag.move(null, null, true);
    drag = null;
    $('stage').classList.remove('panning');
  };
  $('minus').onclick = () => setZoom(ratio / 1.3);
  $('plus').onclick = () => setZoom(ratio * 1.3);
  $('zoom').onclick = () => setZoom(1);
  $('fit').onclick = fit;
  frame.ondblclick = () => (zoom ? fit() : setZoom(1));
  $('toggleGrid').onclick = () => {
    const active = $('grid').hidden;
    pressed($('toggleGrid'), active);
    show('grid', active);
  };
  $('focus').onclick = () => {
    pressed($('focus'), document.body.classList.toggle('focus'));
    fit();
  };
  new ResizeObserver(reflow).observe(frame);
  return {
    update,
    draft(raster) {
      canvas.width = raster.width;
      canvas.height = raster.height;
      canvas.getContext('2d').putImageData(new ImageData(raster.data, raster.width, raster.height), 0, 0);
    },
    fit,
    startCrop,
    clear() {
      drag = null;
      $('stage').classList.remove('panning');
      source = null;
      setCrop(false);
      if (document.body.classList.contains('focus')) $('focus').click();
      fit();
    },
  };
}
