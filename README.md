# Pano

Pano 1.0.0 stitches overlapping photos into panoramas on Windows 11 and macOS. It handles horizontal sweeps, vertical sequences and multiple rows. Your photos stay on your computer. Once built, Pano runs offline.

## Install

Choose your download from [Pano releases](https://github.com/fullthom/pano/releases).

- **Windows 11 (x64)** — Run `Pano-Setup-1.0.0.exe`. Pano opens after installation. Next time, use the Start menu or the desktop shortcut.
- **macOS (Apple Silicon and Intel)** — Extract `Pano-1.0.0-macOS.zip` and drag `Pano.app` into Applications.

Both downloads include Electron and work offline. The Windows installer is unsigned and the Mac app is ad hoc signed without notarization. Your system may warn you or block the first launch.

## Build from source

Install [Node.js 24 with npm](https://nodejs.org/en/download). On Windows, also install [Git](https://git-scm.com/downloads). On macOS, run `xcode-select --install` if you need Git and the Apple command line tools.

Open a terminal in a folder that doesn't already contain a `pano` directory. Paste the block for your system to clone the source, download Electron, build Pano and open it. The first build needs internet access.

### Windows 11 · PowerShell

```powershell
git clone https://github.com/fullthom/pano.git
if ($LASTEXITCODE -eq 0) {
    Set-Location .\pano -ErrorAction Stop
    npm.cmd ci
    if ($LASTEXITCODE -eq 0) { npm.cmd run build:windows }
    if ($LASTEXITCODE -eq 0) { Start-Process .\dist\Pano-Setup-1.0.0.exe }
}
```

### macOS · Terminal

```sh
git clone https://github.com/fullthom/pano.git &&
  cd pano &&
  npm ci &&
  npm run build:mac &&
  open dist/mac-universal/Pano.app
```

To keep the app, drag `dist/mac-universal/Pano.app` into Applications.

## Stitch your first panorama

1. Drop **2–36 photos** into the editor or choose **Scan folder**. Aim for 30–50% overlap between neighboring shots.
2. Start with **Auto** layout and **Spherical** projection. For a regular grid, select the row and column counts. Enable **Zigzag** if you reversed direction between rows.
3. Drag the preview to rotate the panorama. To reposition one photo, drag its thumbnail onto the preview. **Shift-drag** pans the view without changing the export.
4. Choose **Auto crop** to trim gaps or **Keep transparent** to preserve them in PNG or TIFF. **Export** saves JPEG, PNG, 16-bit TIFF or 16-bit linear DNG.

The [user guide](docs/guide.md) covers all 22 projections, [Dymaxion fold lines](docs/guide.md#dymaxion-fuller), folder scans, RAW support and keyboard shortcuts.

## Development

Run these commands in the cloned folder after `npm ci`. Use `npm.cmd` in Windows PowerShell.

| Command | Result |
| --- | --- |
| `npm start` | Opens Pano in Electron. |
| `npm test` | Tests stitching, projections and image formats using generated photos. |
| `npm run test:desktop` | Tests importing, stitching and saving in Electron. |
| `npm run build:windows` | Creates the Windows x64 installer in `dist/`. |
| `npm run build:mac` | Creates the universal Mac app and its ZIP in `dist/` on macOS. |

Builds stay local. For a release, attach the installer and Mac ZIP to the matching GitHub release. Keep `dist/` out of Git.

For UI tests with Python 3.13, run these commands in a virtual environment.

```sh
python -m pip install playwright Pillow
python -m playwright install chromium
python tests/editor.py
```

## License

Pano’s original code is available under the [MIT License](LICENSE). See [third-party licenses and credits](THIRD_PARTY.md) for bundled components.
