"""End-to-end tests for the offline UI. Run with Python, Playwright and Pillow."""

import argparse
import base64
import io
import re
import shutil
import struct
import tempfile
from pathlib import Path

from PIL import Image, ImageStat
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def dimensions(page):
    return tuple(map(int, re.findall(r"\d+", page.locator("#dimensions").inner_text())))


def ready(page):
    expect(page.locator("#export")).to_be_enabled(timeout=30000)


def export(page, name, fmt, scale="1"):
    ready(page)
    w, h = dimensions(page)
    page.click("#export")
    page.fill("#filename", name)
    if page.is_enabled("#format"):
        page.select_option("#format", "image/" + fmt.lower())
    else:
        assert fmt == "PNG"
    page.select_option("#scale", scale)
    with page.expect_download(timeout=90000) as download:
        page.click("#exportForm button[type=submit]")
    result = download.value
    assert result.suggested_filename == name + (".png" if fmt == "PNG" else ".jpg")
    image = Image.open(result.path())
    assert image.format == fmt
    assert image.size == (int(w * float(scale) + 0.5), int(h * float(scale) + 0.5))
    assert ImageStat.Stat(image.resize((200, 100))).stddev[0] > 15
    print(result.suggested_filename, image.size)
    return image


def import_test(page, tmp):
    expect(page.locator("#empty")).to_be_visible()
    expect(page.locator("#count")).to_have_text("0")
    expect(page.locator("#export")).to_be_disabled()
    expect(page.locator("#name")).to_have_text("Untitled panorama")
    fixture = (ROOT / "tests" / "photos.js").read_text(encoding="utf-8")
    images = page.evaluate("() => {\n" + fixture + "\nreturn testPhotos(); }")
    shots = []
    for i, data in enumerate(images):
        path = tmp / f"view{i}.jpg"
        path.write_bytes(base64.b64decode(data))
        shots.append(path)
    with page.expect_file_chooser() as picker:
        page.click("#choose")
    picker.value.set_files(shots)
    ready(page)
    return shots


def editor_test(page):
    ready(page)
    expect(page.locator("#aligned")).to_have_text("6 photos aligned")
    expect(page.locator("#arrangement")).to_have_text("Multi-row")
    original = dimensions(page)
    check_layout(page, 6, [6, 3, 2, 1])
    assert 1500 < original[0] < 1570 and 490 < original[1] < 535
    sizes = {original}
    for projection in (
        "mercator",
        "planar",
        "stereographic",
        "orthographic",
        "spherical",
    ):
        button = page.locator(f"[data-projection={projection}]")
        button.click()
        ready(page)
        expect(button).to_have_attribute("aria-pressed", "true")
        sizes.add(dimensions(page))
    assert len(sizes) == 5 and dimensions(page) == original
    page.select_option("#layout", "3")
    ready(page)
    expect(page.locator("#snakeRow")).to_be_visible()
    assert abs(dimensions(page)[0] - original[0]) < 10
    page.select_option("#layout", "0")
    ready(page)
    page.click("#toggleGrid")
    expect(page.locator("#grid")).to_be_visible()
    page.keyboard.press("g")
    expect(page.locator("#grid")).to_be_hidden()
    page.click("#plus")
    expect(page.locator("#stage")).to_have_class(re.compile("zoomed"))
    page.click("#fit")
    page.click("#focus")
    expect(page.locator("aside")).to_be_hidden()
    page.keyboard.press("Escape")
    expect(page.locator("aside")).to_be_visible()
    page.click("[data-projection=cylindrical]")
    ready(page)
    assert dimensions(page)[1] > original[1]
    page.click("#undo")
    ready(page)
    assert dimensions(page) == original
    page.click("#redo")
    ready(page)
    assert dimensions(page)[1] > original[1]
    page.locator("#roll").press("Home")
    page.locator("#tilt").press("ArrowRight")
    page.locator("#stretch").press("End")
    page.locator("#blend").press("End")
    page.click("label:has(#exposure)")
    page.click("text=Keep transparent")
    raw = export(page, "Transparent", "PNG", "0.5").convert("RGBA")
    assert raw.getchannel("A").getextrema() == (0, 255)
    page.click("#export")
    assert page.locator("#format option[value='image/x-adobe-dng']").evaluate(
        "opt => opt.disabled"
    )
    page.select_option("#format", "image/tiff")
    with page.expect_download() as download:
        page.click("#exportForm button[type=submit]")
    with Image.open(download.value.path()) as transparent:
        assert transparent.size == raw.size
        assert transparent.tag_v2[258] == (16, 16, 16, 16)
        assert transparent.getchannel("A").getextrema() == (0, 255)
    page.click("text=Expand & fill")
    filled = export(page, "Filled", "PNG", "0.5").convert("RGBA")
    assert filled.size == raw.size
    assert filled.getchannel("A").getextrema() == (255, 255)
    # Moving the bottom right corner leaves the top left fixed. Its mirror
    # fill should be identical to the same pixels before the manual trim.
    page.click("#crop")
    r = page.locator("#picture").bounding_box()
    page.mouse.move(r["x"] + r["width"] - 2, r["y"] + r["height"] - 2)
    page.mouse.down()
    page.mouse.move(r["x"] + r["width"] * 0.7, r["y"] + r["height"] * 0.7)
    page.mouse.up()
    page.click("#applyCrop")
    trimmed = export(page, "Trim", "PNG", "0.5").convert("RGBA")
    assert trimmed.width < filled.width
    assert trimmed.tobytes() == filled.crop((0, 0, *trimmed.size)).tobytes()
    page.click("#reset")
    ready(page)
    assert dimensions(page) == original
    page.click("#crop")
    r = page.locator("#picture").bounding_box()
    page.mouse.move(r["x"] + 2, r["y"] + 2)
    page.mouse.down()
    page.mouse.move(r["x"] + 120, r["y"] + 40)
    page.mouse.up()
    page.click("#applyCrop")
    assert dimensions(page)[0] < original[0] and dimensions(page)[1] < original[1]
    export(page, "Cropped", "JPEG")
    page.click("#undo")
    ready(page)
    assert dimensions(page) == original


def failure_test(page):
    page.click("#clear")
    expect(page.locator("#empty")).to_be_visible()
    blank = io.BytesIO()
    Image.new("RGB", (460, 360), "blue").save(blank, format="PNG")
    shots = [
        dict(name=f"blank{i}.png", mimeType="image/png", buffer=blank.getvalue())
        for i in range(2)
    ]
    page.set_input_files("#files", shots[:1])
    expect(page.locator("#messageTitle")).to_have_text("Add another photo")
    page.set_input_files("#files", shots[1:])
    expect(page.locator("#message")).to_contain_text("No reliable overlap")
    expect(page.locator("#export")).to_be_disabled()
    page.click("#clear")
    page.set_input_files(
        "#files",
        [shots[0], dict(name="damaged.jpg", mimeType="image/jpeg", buffer=b"oops")],
    )
    expect(page.locator("#message")).to_contain_text("damaged.jpg")
    page.locator(".shot").last.hover()
    page.locator(".shot button").last.click()
    expect(page.locator("#count")).to_have_text("1")
    page.click("#clear")
    expect(page.locator("#empty")).to_be_visible()
    expect(page.locator("#count")).to_have_text("0")


def projection_test(page):
    initial = dimensions(page)
    sizes = page.locator("[data-projection]").evaluate_all(
        "buttons => buttons.map(b => [b.offsetWidth, b.offsetHeight])"
    )
    assert len(sizes) == 8
    assert all(abs(w - sizes[0][0]) <= 1 and h == sizes[0][1] for w, h in sizes)
    page.click("[data-projection=fisheye]")
    ready(page)
    expect(page.locator("#projection")).to_have_value("fisheye")
    expect(page.locator("input[value=transparent]")).to_be_checked()
    expect(page.locator("#bend")).to_have_value("0")
    equidistant = dimensions(page)
    assert equidistant != initial
    page.locator("#bend").press("End")
    ready(page)
    assert dimensions(page)[0] < equidistant[0]
    curved = export(page, "Fisheye", "PNG").convert("RGBA")
    assert curved.getpixel((0, 0))[3] == 0
    assert curved.getpixel((curved.width // 2, curved.height // 2))[3] == 255
    page.click("#undo")
    ready(page)
    assert dimensions(page) == equidistant
    page.select_option("#projection", "spherical")
    ready(page)
    expect(page.locator("#bend")).to_be_hidden()
    expect(page.locator("input[value=crop]")).to_be_checked()
    assert dimensions(page) == initial
    page.click("[data-projection=dymaxion]")
    ready(page)
    expect(page.locator("input[value=transparent]")).to_be_checked()
    page.keyboard.press("g")
    expect(page.locator("#grid.facets path")).to_be_visible()
    image = export(page, "Folds", "PNG")
    assert image.getchannel("A").getextrema() == (0, 255)
    page.keyboard.press("g")
    plain = export(page, "Clean", "PNG")
    assert image.tobytes() == plain.tobytes()
    page.click("text=Auto crop")
    ready(page)
    deep_export(page, True)
    page.click("[data-projection=spherical]")
    ready(page)
    assert dimensions(page) == initial
    expect(page.locator("#grid svg")).to_have_count(0)


def move_test(page):
    page.click("#reset")
    ready(page)
    original = dimensions(page)
    page.click("text=Keep transparent")
    ready(page)
    before = export(page, "Before", "PNG")
    rect = page.locator("#picture").bounding_box()

    def drag(dx, dy):
        x = rect["x"] + rect["width"] * 0.5
        y = rect["y"] + rect["height"] * 0.5
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=6)
        page.mouse.up()
        ready(page)

    drag(65, 14)
    expect(page.locator("#reframe")).to_be_visible()
    moved = export(page, "Moved", "PNG")
    assert moved.size == before.size
    assert moved.getpixel((30, moved.height // 2))[3] == 0
    assert before.getpixel((30, before.height // 2))[3] == 255
    page.click("#undo")
    restored = export(page, "Undo", "PNG")
    assert restored.tobytes() == before.tobytes()
    page.locator(".shot").first.click()
    expect(page.locator("#moveTarget")).to_have_value("0")
    drag(25, 5)
    shifted = export(page, "One", "PNG")
    assert shifted.tobytes() != moved.tobytes()
    assert shifted.tobytes() != before.tobytes()
    # Moving the upper left photo leaves the opposite end untouched.
    box = (before.width - 300, 0, before.width, before.height)
    assert shifted.crop(box).tobytes() == before.crop(box).tobytes()
    page.click("#reframe")
    ready(page)
    expect(page.locator("#reframe")).to_be_hidden()
    page.click("#resetMoves")
    ready(page)
    page.locator(".shot").last.drag_to(
        page.locator("#panorama"), target_position={"x": 250, "y": 120}
    )
    ready(page)
    expect(page.locator("#moveTarget")).to_have_value("5")
    expect(page.locator("#reframe")).to_be_visible()
    page.click("#resetMoves")
    ready(page)
    page.select_option("#moveTarget", "pan")
    drag(35, 8)
    expect(page.locator("#reframe")).to_be_hidden()
    page.click("#reset")
    page.select_option("#moveTarget", "-1")
    ready(page)
    assert dimensions(page) == original


def all_projections_test(page):
    modes = page.locator("#projection option").evaluate_all(
        "opts => opts.map(o => o.value)"
    )
    assert len(set(modes)) == 22
    for mode in modes:
        page.select_option("#projection", mode)
        ready(page)
        expect(page.locator("#projection")).to_have_value(mode)
        w, h = dimensions(page)
        assert w > 100 and h > 100 and w * h <= 48_000_000
        if mode == "panini":
            page.locator("#panini").press("Home")
            ready(page)
            assert dimensions(page) != (w, h)
        if mode == "dymaxion":
            page.click("#netRow")
            ready(page)
            expect(page.locator("#grid.facets path")).to_be_visible()
            width, height = dimensions(page)
            assert width > w and height > h
            assert abs(width / height - 11 / (3 * 3**0.5)) < 0.01
            rect = page.locator("#picture").bounding_box()
            x, y = rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2
            page.mouse.move(x, y)
            page.mouse.down()
            page.mouse.move(x + 70, y + 10, steps=5)
            page.mouse.up()
            ready(page)
            expect(page.locator("#reframe")).to_be_visible()
            assert dimensions(page) == (width, height)
            page.click("#undo")
            ready(page)
            page.click("#toggleGrid")
        if mode == "cubemap":
            assert w * 3 == h * 4
    page.select_option("#projection", "mercator")
    ready(page)
    horizontal = dimensions(page)
    page.select_option("#axis", "vertical")
    ready(page)
    assert dimensions(page) != horizontal
    page.click("#reset")
    ready(page)


def scan_test(page, tmp, shots):
    initial = dimensions(page)
    folder = tmp / "camera"
    second = folder / "day two"
    second.mkdir(parents=True)
    for shot in shots:
        shutil.copyfile(shot, folder / shot.name)
    for i in (0, 1, 2):
        shutil.copyfile(folder / f"view{i}.jpg", second / f"frame{i}.jpg")
    shutil.copyfile(folder / "view0.jpg", folder / "view0b.jpg")
    (folder / "damaged.jpg").write_bytes(b"broken")
    (folder / "notes.txt").write_text("ignored")
    before = {p: p.stat().st_mtime_ns for p in folder.rglob("*")}
    with page.expect_file_chooser() as picker:
        page.click("#scan")
    picker.value.set_files(str(folder))
    expect(page.locator("#groups section")).to_have_count(2, timeout=30000)
    expect(page.locator("#scanSummary")).to_contain_text("11 photos checked")
    expect(page.locator("#scanSummary")).to_contain_text("1 unreadable")
    expect(page.locator("#scanSummary")).to_contain_text("1 similar shot")
    assert page.locator("#groups strong").all_text_contents() == [
        "Multi-row · 6 photos",
        "Horizontal · 3 photos",
    ]
    page.keyboard.press("Escape")
    assert dimensions(page) == initial
    page.click("#scan")
    page.locator("#groups button").last.click()
    ready(page)
    expect(page.locator("#count")).to_have_text("3")
    expect(page.locator("#arrangement")).to_have_text("Horizontal")
    page.click("#scan")
    page.click("#forgetScan")
    expect(page.locator("#groups section")).to_have_count(0)
    page.set_input_files("#folder", str(folder))
    page.click("#stopScan")
    expect(page.locator("#scanDialog")).to_be_hidden()
    expect(page.locator("#count")).to_have_text("3")
    assert {p: p.stat().st_mtime_ns for p in folder.rglob("*")} == before
    empty = tmp / "empty"
    empty.mkdir()
    (empty / "notes.txt").write_text("no photos")
    page.set_input_files("#folder", str(empty))
    expect(page.locator("#scanTitle")).to_have_text("No groups found")
    page.keyboard.press("Escape")


def multirow_test(page, shots):
    for sequence in ([5, 1, 3, 2, 0, 4], [0, 1, 2, 5, 4, 3]):
        if page.is_visible("#clear"):
            page.click("#clear")
        page.set_input_files("#files", [shots[i] for i in sequence])
        ready(page)
        expect(page.locator("#arrangement")).to_have_text("Multi-row")
        if sequence[0] == 0:
            page.select_option("#layout", "3")
            page.check("#snake")
            ready(page)
        width, height = dimensions(page)
        assert 1500 < width < 1570 and 490 < height < 535
    export(page, "Grid", "JPEG")


def check_layout(page, count, columns):
    options = page.locator("#layout option")
    assert options.evaluate_all("opts => opts.map(o => Number(o.value))") == [
        0,
        *columns,
    ]
    labels = options.all_text_contents()
    assert labels[0] == "Auto"
    for text, cols in zip(labels[1:], columns):
        assert list(map(int, re.findall(r"\d+", text))) == [count // cols, cols]


def deep_export(page, dng):
    ready(page)
    w, h = dimensions(page)
    page.click("#export")
    page.select_option("#format", "image/x-adobe-dng" if dng else "image/tiff")
    page.fill("#filename", "Precision.jpg")
    page.select_option("#scale", "1")
    with page.expect_download(timeout=30000) as download:
        page.click("#exportForm button[type=submit]")
    saved = download.value
    assert saved.suggested_filename == ("Precision.dng" if dng else "Precision.tif")
    buf = saved.path().read_bytes()
    assert buf[:4] == b"II*\x00"
    offset = struct.unpack_from("<I", buf, 4)[0]
    count = struct.unpack_from("<H", buf, offset)[0]
    tags = {}
    for i in range(count):
        tag, kind, length, value = struct.unpack_from("<HHII", buf, offset + 2 + 12 * i)
        tags[tag] = value
    assert (tags[256], tags[257]) == (w, h)
    assert struct.unpack_from("<3H", buf, tags[258]) == (16, 16, 16)
    assert tags[262] == (34892 if dng else 2)
    assert tags[279] == w * h * 6 and len(buf) == tags[273] + tags[279]
    if dng:
        assert tags[50706] == 0x0401 and 50721 in tags
    else:
        # The fixture has a 5/65535 channel difference. Even a single
        # 8-bit intermediate would destroy this across most of the photo.
        pixels = [
            struct.unpack_from("<3H", buf, tags[273] + i * 6)
            for i in range(0, w * h, 1009)
        ]
        assert sum(g - r == 5 for r, g, b in pixels) > len(pixels) * 0.99
    print(saved.suggested_filename, (w, h))


def precision_test(page):
    for rows, cols, choices in [(2, 2, [4, 2, 1]), (3, 4, [12, 6, 4, 3, 2, 1])]:
        page.click("#clear")
        # Overlapping 16-bit frames, each smaller than the alignment proxy limit.
        page.evaluate(
            """([rows,cols])=>{
          const {encode}=createTiff();
          const dt=new DataTransfer();
          const w=400,h=360,W=w+240*(cols-1),H=h+200*(rows-1);
          let seed=1234;
          const field=Uint16Array.from({length:W*H},()=>{
            seed=(Math.imul(1664525,seed)+1013904223)>>>0;
            return 1024+((seed>>>16)%63000);
          });
          for(let row=0;row<rows;row++) for(let col=0;col<cols;col++) {
            const data=new Uint16Array(w*h*4);
            for(let y=0;y<h;y++) for(let x=0;x<w;x++){
              const r=field[(y+200*row)*W+x+240*col];
              data.set([r,r+5,r,65535],4*(y*w+x));
            }
            const frame={width:w,height:h,data};
            const blob=encode(frame,{x:0,y:0,width:w,height:h});
            dt.items.add(new File([blob],row+'-'+col+'.tif',{type:'image/tiff'}));
          }
          const input=document.getElementById('files');
          input.files=dt.files;
          input.dispatchEvent(new Event('change'));
        }""",
            [rows, cols],
        )
        check_layout(page, rows * cols, choices)
        ready(page)
        expect(page.locator("#arrangement")).to_have_text("Multi-row")
        page.select_option("#layout", str(cols))
        ready(page)
        expect(page.locator("#snakeRow")).to_be_visible()
        assert page.locator(".shot img").evaluate_all(
            "imgs=>imgs.every(i=>i.naturalWidth>0)"
        )
        w, h = dimensions(page)
        assert abs(w - (400 + (cols - 1) * 240)) < 5
        assert abs(h - (360 + (rows - 1) * 200)) < 5
        page.click("label:has(#exposure)")
        deep_export(page, False)
        deep_export(page, True)


def camera_test(page):
    page.click("#clear")
    fixture = (ROOT / "tests" / "camera.js").read_text()
    for index in range(2):
        page.evaluate(
            "index => {\n"
            + fixture
            + """
          const dt=new DataTransfer();
          dt.items.add(cameraPair()[index]);
          const input=document.getElementById('files');
          input.files=dt.files;
          input.dispatchEvent(new Event('change'));
        }""",
            index,
        )
        if index == 0:
            expect(page.locator("#messageTitle")).to_have_text("Add another photo")
            expect(page.locator(".shot img")).to_be_visible()
    ready(page)
    expect(page.locator("#arrangement")).to_have_text("Horizontal")
    w, h = dimensions(page)
    assert abs(w - 1000) <= 4 and abs(h - 400) <= 4
    deep_export(page, True)


def vertical_test(page, folder):
    for reverse in (True, False):
        page.click("#clear")
        page.set_input_files("#files", sorted(folder.glob("*.jpg"), reverse=reverse))
        ready(page)
        expect(page.locator("#arrangement")).to_have_text("Vertical")
        w, h = dimensions(page)
        assert 470 < w < 540 and 1350 < h < 1420
        if reverse:
            page.click("[data-projection=cylindrical]")
        result = export(page, "Vertical", "PNG")
        assert result.height > 2 * result.width


def boat_test(page, folder, output):
    # The harbor set has uneven exposure, a moving camera and water.
    paths = [folder / f"boat{i}.jpg" for i in [3, 6, 5, 1, 4, 2]]
    page.click("#clear")
    page.set_input_files("#files", paths)
    expect(page.locator("#aligned")).to_have_text("6 photos aligned", timeout=30000)
    ready(page)
    image = export(page, "Harbor", "JPEG")
    assert 10500 < image.width < 10950 and 2150 < image.height < 2350
    small = image.resize((1200, 240)).convert("L")
    # Real shadows can be black. Look for empty corners at the output boundary.
    for x in (0, small.width - 10):
        for y in (0, small.height - 10):
            assert ImageStat.Stat(small.crop((x, y, x + 10, y + 10))).mean[0] > 12
    if output:
        shutil.copyfile(image.filename, output)
    page.click("[data-projection=cylindrical]")
    page.click("text=Expand & fill")
    wider = export(page, "Cylinder", "PNG", "0.25")
    assert wider.height > image.height / 4


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--page", type=Path, default=ROOT / "index.html")
    parser.add_argument("--single-process", action="store_true")
    parser.add_argument("--vertical", type=Path)
    parser.add_argument(
        "--boats", type=Path, help="Existing folder of boat1.jpg through boat6.jpg"
    )
    parser.add_argument(
        "--output", type=Path, help="Optional path to keep a copy of the real panorama"
    )
    args = parser.parse_args()
    errors = []
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        flags = ["--single-process", "--in-process-gpu"] if args.single_process else []
        browser = pw.chromium.launch(args=flags)
        page = browser.new_page(
            viewport={"width": 1280, "height": 800}, accept_downloads=True
        )
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on(
            "request",
            lambda req: errors.append(req.url) if req.url.startswith("http") else None,
        )
        page.goto(args.page.resolve().as_uri())
        shots = import_test(page, Path(tmp))
        editor_test(page)
        projection_test(page)
        move_test(page)
        all_projections_test(page)
        scan_test(page, Path(tmp), shots)
        failure_test(page)
        multirow_test(page, shots)
        precision_test(page)
        camera_test(page)
        if args.vertical:
            vertical_test(page, args.vertical)
        if args.boats:
            boat_test(page, args.boats, args.output)
        browser.close()
    assert not errors, errors
    print("All editor checks passed.")


if __name__ == "__main__":
    main()
