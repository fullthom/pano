# Pano user guide

[Installation](../README.md#install) · [Position photos](#position-the-panorama-or-a-single-photo) · [Projections](#projection-choices) · [Folder scans](#find-panoramas-in-a-folder) · [Keyboard shortcuts](#keyboard-shortcuts)

## Stitch photos

1. **Import photos** or drop 2–36 overlapping shots onto the empty editor. Later imports add to your photos. Hover over a thumbnail to remove it.
2. **Choose a layout.** Leave Auto selected for horizontal, vertical, mixed, or shuffled photos. For a regular set, choose the row and column counts beside Source photos. The grid uses the numbered thumbnails in row order. Enable Zigzag when you reversed direction between rows. For example, in a two-row zigzag the last shot in row one sits directly above or below the first shot in row two. You can select the layout during the initial match. Switching layouts clears a manual crop.
3. **Choose a projection.** Start with Spherical. Use the menu above the eight shortcuts for all 22 choices. Changing projection keeps the alignment and clears the manual crop. If the scene is too wide for a projection, Pano keeps the last valid preview.
4. **Choose how to handle the edges.** Auto crop trims to a covered rectangle. Expand & fill mirrors nearby pixels, which can repeat objects on wide borders. Keep transparent preserves gaps for PNG or TIFF. Use the crop button above the image to trim further.
5. **Export** a JPEG, PNG, 16-bit TIFF or 16-bit linear DNG. Choose a name, size and JPEG quality if applicable. Save before closing the window or clearing the set.

To try a new set, choose **Clear all**. Use the menu beside the project name to rename it or start a new panorama.

### Position the panorama or a single photo

- Drag the preview with **Move panorama** selected to rotate the entire scene. A point picked on a projection face follows the pointer across folds. Release on a valid face to apply the move. Press **Escape** during a drag to cancel.
- Click a thumbnail or choose **Move photo** and a number from the menu by the zoom controls. Drag in the preview to adjust that photo alone. You can also drag a thumbnail onto the panorama to place the center of the photo there. Individual moves can break the alignment of landmarks in overlaps.
- A move keeps the current frame and switches to transparent edges so you can see any gaps. **Fit content** recalculates the frame. **Reset image positions** removes manual rotations. Undo and Redo work one drag at a time. Export includes the new positions.
- **Shift-drag** or select **Pan view** to inspect a zoomed preview without changing the export.

## Projection choices

**Axis** follows the detected sweep by default. Choose **Vertical · Transverse** to turn the projection axis through 90° while keeping the photos upright. The setting has no effect on a radial projection.

| Goal | Projections |
| --- | --- |
| Wide sweeps | Spherical (equirectangular), Cylindrical, Mercator, Miller cylindrical or Architectural. Architectural compresses the ground more than the sky. |
| Straight lines | Planar (rectilinear) keeps lines straight. Panini (Vedutismo) trades edge stretching for curvature. Set Compression to 0% for rectilinear or 100% for standard Panini. Biplane and Triplane use two or three joined perspective panels. |
| Fisheye views | Equidistant, Circular (180°), Equisolid (Lambert azimuthal equal area), Stereographic, Orthographic and Thoby. Little planet looks down using Stereographic. For a complete ring, use photos covering the horizon in every direction. |
| Equal-area maps | Lambert cylindrical, Sinusoidal, Albers conic (20° and 50° north standard parallels) or Hammer–Aitoff. |
| Faceted views | Dymaxion or Cube cross. The cube opens with left, front, right and back faces in one row and the top and bottom faces attached to the front. Keep stretch at 100% for square cube faces. |

Planar and Orthographic require the scene to fit in the front hemisphere. Cylindrical and Mercator cannot show the poles. Select Spherical to see the widest field. The projections describe the output geometry. Input photos should be taken with a conventional rectilinear lens.

### Fisheye

Choose **Fisheye** for a view that fits your photos. **Extra bend** starts at 0% for a standard equidistant projection. Try 60% on a narrow sweep to make the curve easier to see. Keep transparent shows the curved edges. Auto crop trims them away.

**Circular fisheye · 180°** in the menu uses the same control in a fixed 180° circle. A short sweep covers only part of that circle. To fill it, include photos to the sides, above and below.

### Dymaxion (Fuller)

Choose **Dymaxion (Fuller)** to unfold the view onto the triangular faces of an icosahedron. Pano arranges the faces in a strip along your sweep. This layout differs from the continental cut pattern of the original world map. A full sphere covers 20 triangles. An ordinary sweep may occupy just a few faces and look close to rectangular.

Turn on **Full net** to see all 20 faces and move the scene across them. Checkerboard areas have no source coverage. At a cut, adjacent parts of the scene appear on separate triangles. Press **G** to toggle the fold lines. These guides stay out of exports.

Dymaxion, Cube cross, both Fisheye modes and Little planet all start with **Keep transparent**. PNG and TIFF preserve the outline. Use **Auto crop** or **Expand & fill** for a rectangular export. When you leave this group of projections, Pano restores your previous edge setting.

## Layout choices

The menu updates whenever you add or remove photos. It offers Auto and every rectangle that uses all your photos. **Rows come first.** For a missing shot or a partial row, use Auto and make sure all photos connect through overlaps.

| Photos | Choices |
| --- | --- |
| 4 | Auto, 1 × 4, 2 × 2, 4 × 1 |
| 6 | Auto, 1 × 6, 2 × 3, 3 × 2, 6 × 1 |
| 12 | Auto, 1 × 12, 2 × 6, 3 × 4, 4 × 3, 6 × 2, 12 × 1 |

## Find panoramas in a folder

1. Click **Scan folder** and choose a directory. Pano checks each subfolder separately, skips files and folders whose names start with a dot and ignores unsupported formats. Scanning reads files without moving or modifying them.
2. Review the suggested groups. Expand a filename range to see every file. Cancel or close the scan to return to the current panorama.
3. Save any edits before choosing **Open group**. This replaces the current set and starts alignment. Click **Scan folder** again to revisit results. **Clear results** discards the list.

The scanner compares shared image details and fits camera movement. It skips near-duplicates. To keep large scans practical, it checks up to eight candidates among the preceding 35 photos in natural filename order. A group contains at most 36 files. Widely separated filenames, moving subjects or textureless skies can cause missed or incorrect matches. Use **Import photos** to select a set directly.

## RAW, TIFF and color depth

- For camera RAW, drop the original files into Pano. The built-in decoder processes supported DNG, CR2, CR3, NEF, ARW, RAF, ORF, RW2 and other files locally using camera white balance. Coverage varies by camera and compression. For unsupported files, develop to a 16-bit sRGB TIFF first.
- TIFF input supports classic 8-bit and 16-bit unsigned RGB or grayscale files, strips or tiles, with no compression, LZW, ZIP or PackBits. Pano reads the first image and assumes sRGB. Convert wide-gamut TIFFs to sRGB first. BigTIFF, CMYK and floating-point TIFF are unsupported.
- Pano matches and previews using reduced 8-bit copies. Exports read RAW and TIFF originals again and keep 16-bit samples through warping and blending for TIFF and DNG. The other input formats use the 8-bit image decoder. Exporting those to a 16-bit format cannot recover missing source detail.
- TIFF saves uncompressed 16-bit sRGB, with an optional alpha channel. DNG saves uncompressed, demosaiced 16-bit linear RGB. The panorama has already been white balanced and stitched. Keep the original camera files for sensor-level edits. Choose Auto crop or Expand & fill to enable DNG.

## Best results

- Turn the camera from one spot, keep the same lens and zoom, and overlap neighboring frames by about 30–50%. Include recognizable stationary details in each overlap.
- Use opaque input photos. Alongside RAW, DNG and TIFF, Pano accepts JPEG, PNG, WebP, BMP and AVIF. Convert HEIC first.
- If alignment fails, remove unrelated images or add a photo that bridges the gap. Moving subjects, close objects viewed from different positions, repeated patterns, and large featureless areas can produce seams or prevent a match.
- For a grid, overlap adjacent shots both sideways and vertically. The editor targets ordinary panorama sweeps. It does not create interactive 360° tours. It limits the output canvas to 48 megapixels and 16,000 pixels per side. Above 96 megapixels of combined input, export reduces source resolution to manage memory.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl or Cmd + O | Import photos |
| Ctrl or Cmd + S | Export |
| Ctrl or Cmd + Z | Undo an adjustment |
| Ctrl or Cmd + Shift + Z | Redo |
| G, C, F | Grid, crop, large preview |
| +, −, 0 | Zoom in, zoom out, fit |
| Escape | Cancel the current operation or exit large preview |
