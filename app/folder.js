// Keep the current editor worker alive while the folder is inspected.
// The file handles and thumbnails are local to this window.
function initFolderScan(isPhoto, makeWorker, openGroup) {
  const dialog = $('scanDialog'),
    input = $('folder'),
    list = $('groups');
  const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const urls = [];
  let task;
  function clear() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls.length = 0;
    list.replaceChildren();
  }
  function stop() {
    task?.terminate();
    task = null;
  }
  function status(scanning, title, summary, hint) {
    $('scanTitle').textContent = title;
    $('scanSummary').textContent = summary;
    $('scanHint').textContent = hint;
    show('scanProgress', scanning);
    show('stopScan', scanning);
    show('chooseFolder', !scanning);
    show('forgetScan', !!list.childElementCount);
  }
  function card(group, i, entries) {
    const photos = group.indices.map((k) => entries[k].file);
    const row = document.createElement('section');
    const label = document.createElement('strong');
    label.textContent = group.arrangement + ' · ' + photos.length + ' photos';
    const path = document.createElement('p');
    path.textContent = entries[group.indices[0]].path;
    const strip = document.createElement('div');
    strip.className = 'contact';
    group.images.forEach((blob, j) => {
      const image = new Image();
      image.src = URL.createObjectURL(blob);
      urls.push(image.src);
      image.alt = image.title = photos[j].name;
      strip.append(image);
    });
    const files = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = photos[0].name + ' … ' + photos.at(-1).name;
    const names = document.createElement('p');
    names.textContent = photos.map((f) => f.name).join(' · ');
    files.append(summary, names);
    const open = document.createElement('button');
    open.className = 'primary';
    open.textContent = 'Open group';
    open.onclick = () => {
      dialog.close();
      openGroup(photos, 'Panorama ' + (i + 1));
    };
    row.append(label, open, path, strip, files);
    return row;
  }
  function scan(selected) {
    stop();
    clear();
    const entries = [];
    for (const file of selected) {
      const relative = file.webkitRelativePath || file.name;
      if (!isPhoto(file) || relative.split('/').some((s) => s.startsWith('.'))) continue;
      entries.push({ file, path: relative.slice(0, relative.lastIndexOf('/') + 1) });
    }
    entries.sort((a, b) => order.compare(a.path, b.path) || order.compare(a.file.name, b.file.name));
    const name = entries[0]?.path.split('/')[0] || 'Selected folder';
    if (!dialog.open) dialog.showModal();
    if (entries.length < 2) {
      status(
        false,
        'No groups found',
        'Fewer than two supported photos.',
        'Choose a folder with overlapping shots.'
      );
      return;
    }
    status(
      true,
      'Scanning ' + name,
      'Looking for overlapping photos…',
      'Photos stay on this device. Each subfolder is checked separately.'
    );
    $('scanProgress').value = 0;
    task = makeWorker(entries.some((e) => formats.isRaw(e.file)));
    const current = task;
    function failed() {
      if (task !== current) return;
      stop();
      status(
        false,
        'Scan interrupted',
        'Could not finish checking this folder.',
        'Try scanning a smaller subfolder.'
      );
    }
    task.onerror = failed;
    task.onmessage = ({ data: m }) => {
      if (current !== task) return;
      if (m.type === 'progress') {
        $('scanSummary').textContent = m.label;
        $('scanProgress').value = m.value;
        return;
      }
      if (m.type !== 'groups') return failed();
      stop();
      const count = m.groups.length;
      m.groups.forEach((group, i) => list.append(card(group, i, entries)));
      const info = [name, entries.length + ' photos checked'];
      if (m.unreadable) info.push(m.unreadable + ' unreadable');
      if (m.duplicates)
        info.push(
          m.duplicates + (m.duplicates === 1 ? ' similar shot skipped' : ' similar shots skipped')
        );
      status(
        false,
        count === 1 ? '1 possible panorama' : count + ' possible panoramas',
        info.join(' · '),
        count
          ? 'Opening a group replaces the current set. Save any edits first. Return to Scan folder to see these results.'
          : 'No reliable overlaps found. If you know which shots belong together, use Import photos.'
      );
    };
    task.postMessage({ type: 'scan', entries });
  }
  input.onchange = () => {
    const selection = Array.from(input.files);
    input.value = '';
    if (selection.length) scan(selection);
  };
  $('scan').onclick = () => (list.childElementCount ? dialog.showModal() : input.click());
  $('chooseFolder').onclick = () => input.click();
  $('stopScan').onclick = () => {
    stop();
    dialog.close();
  };
  $('forgetScan').onclick = () => {
    clear();
    dialog.close();
  };
  dialog.onclose = stop;
}
