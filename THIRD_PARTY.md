# Licenses and credits

The [MIT license](LICENSE) covers original Pano source code, documentation and icons. The components below retain their own licenses.

## RAW decoder

`app/libraw.js` bundles [LibRaw-Wasm 1.6.0](https://github.com/ybouane/LibRaw-Wasm/tree/v1.6.0) with adapted JavaScript bindings. [Notices and licenses](app/RAW-NOTICES.txt) cover the wrapper, LibRaw, its DCB, FBDD and X3F components, Little CMS and Emscripten. This software is based in part on the work of the Independent JPEG Group.

LibRaw is distributed under CDDL 1.0. The corresponding [LibRaw 0.22.1 source](https://github.com/LibRaw/LibRaw/tree/0.22.1), [Little CMS 2.19.1 source](https://github.com/mm2/Little-CMS/tree/lcms2.19.1) and [binding source](https://github.com/ybouane/LibRaw-Wasm/tree/v1.6.0) are available under their respective licenses.

## Desktop runtime

The desktop apps bundle [Electron](https://github.com/electron/electron) and Chromium. Keep `LICENSE.electron.txt` and `LICENSES.chromium.html` with the app. On Windows they are beside `Pano.exe`. On macOS they are in `Pano.app/Contents/Resources`.

[electron-builder](https://www.electron.build/) packages the apps and uses [NSIS](https://nsis.sourceforge.io/License) to make the Windows installer.
