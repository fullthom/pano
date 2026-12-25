// Run inside Electron on a desktop host. Exercise the actual main process,
// renderer, blob worker, export form, and the OS download integration.
const { app, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pano-smoke-'));
app.setPath('userData', tmp);
const fail = (error) => {
  console.error(error);
  app.exit(1);
};

async function save(web, mime, ext) {
  const file = path.join(tmp, 'panorama.' + ext);
  const done = new Promise((resolve, reject) => {
    web.session.once('will-download', (_event, item) => {
      item.setSavePath(file);
      item.once('done', (_e, state) => {
        if (state === 'completed') resolve(item.getFilename());
        else reject(Error('Download ' + state));
      });
    });
  });
  await web.executeJavaScript(
    `
    document.getElementById('export').click();
    document.getElementById('format').value=${JSON.stringify(mime)};
    document.getElementById('exportForm').requestSubmit();
  `,
    true
  );
  assert.equal(path.extname(await done), '.' + ext);
  let size;
  if (ext === 'jpg') {
    size = nativeImage.createFromPath(file).getSize();
  } else {
    const data = fs.readFileSync(file);
    const frame = await require('../app/tiff')().decode(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.length),
      ext === 'dng'
    );
    assert.ok(frame.data instanceof Uint16Array);
    assert.equal(frame.linear, ext === 'dng');
    size = frame;
  }
  const { width, height } = size;
  assert.ok(width > 1500 && width < 1570 && height > 490 && height < 535);
  fs.unlinkSync(file);
  console.log('Electron exported', mime, width, height);
}
async function importPhotos(web) {
  const fixture = fs.readFileSync(path.join(__dirname, 'photos.js'), 'utf8');
  await web.executeJavaScript(`
    (() => {
      ${fixture}
      const input = document.getElementById('files');
      const files = new DataTransfer();
      for (const [i, encoded] of testPhotos().entries()) {
        const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
        files.items.add(new File([bytes], 'view' + i + '.jpg', { type: 'image/jpeg' }));
      }
      input.files = files.files;
      input.dispatchEvent(new Event('change'));
    })();
  `);
}
setTimeout(() => fail('Timed out waiting for the panorama exports'), 90000);
app.once('browser-window-created', (_, window) => {
  const web = window.webContents;
  web.once('render-process-gone', (_e, info) => fail(info.reason));
  web.once('did-fail-load', (_e, _code, message) => fail(message));
  web.once('did-finish-load', async () => {
    try {
      assert.equal(await web.executeJavaScript('document.getElementById("count").textContent'), '0');
      await importPhotos(web);
      while (!(await web.executeJavaScript('document.getElementById("export").disabled === false')))
        await new Promise((resolve) => setTimeout(resolve, 100));
      const layout = await web.executeJavaScript('document.getElementById("arrangement").textContent');
      assert.equal(layout, 'Multi-row');
      await save(web, 'image/jpeg', 'jpg');
      await save(web, 'image/tiff', 'tif');
      await save(web, 'image/x-adobe-dng', 'dng');
      app.exit(0);
    } catch (error) {
      fail(error);
    }
  });
});
require('../desktop/main.cjs');
