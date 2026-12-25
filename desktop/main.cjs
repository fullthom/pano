'use strict';
const { app, BrowserWindow, Menu, session, dialog } = require('electron');
const path = require('node:path');

app.setName('Pano');
if (process.platform === 'win32') app.setAppUserModelId('studio.pano.stitcher');

function createWindow() {
  const window = new BrowserWindow({
    title: 'Pano',
    width: 1400,
    height: 900,
    minWidth: 860,
    minHeight: 630,
    backgroundColor: '#131518',
    icon: path.join(__dirname, 'icon.png'),
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  window.loadFile(path.join(__dirname, '..', 'index.html'));
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      : null
  );
  const local = session.defaultSession;
  const formats = new Map(
    Object.entries({ jpg: 'JPEG', png: 'PNG', tif: 'TIFF', tiff: 'TIFF', dng: 'DNG' })
  );
  local.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  local.on('will-download', (event, item) => {
    const filename = item.getFilename();
    const ext = path.extname(filename).slice(1).toLowerCase();
    if (!item.getURL().startsWith('blob:') || !formats.has(ext)) {
      event.preventDefault();
      return;
    }
    item.setSaveDialogOptions({
      title: 'Save panorama',
      defaultPath: path.join(app.getPath('pictures'), path.basename(filename)),
      filters: [{ name: formats.get(ext), extensions: [ext] }],
    });
    item.once('done', (_event, state) => {
      if (state === 'interrupted')
        dialog.showErrorBox(
          'Export interrupted',
          'Could not write the panorama. Check available space and try another folder.'
        );
    });
  });
  createWindow();
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
