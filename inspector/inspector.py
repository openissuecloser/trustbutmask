# The text inside images and PDFs, for the proxy to run its detector over (src/inspect.ts).
# A separate process so the proxy keeps no dependencies: OCR is PP-OCRv5 (Korean recognition,
# server detection) on ONNX Runtime through RapidOCR, PDFs go through PDFium (pypdfium2): the text
# layer, and every page rendered and read like an image (scans, fonts without a ToUnicode map).
# The choice and its measurements: npm run binary-eval (scripts/binary-eval/).
#
# One JSON request per stdin line, one JSON reply per stdout line, in order:
#   {"id":1,"type":"image/png","data":"<base64>"} -> {"id":1,"text":"..."}
#                                                 or {"id":1,"error":"<code>"}
#   {"id":0,"ping":true}                          -> {"id":0,"ready":true}   (models loaded)
# Error codes: bad-request, unsupported-type, unreadable, too-large, animated, encrypted,
# too-many-pages, internal. The file's bytes never leave this process and nothing is written to disk.
#
# Set up with npm run inspector-setup (a venv with inspector/requirements.txt, hashes checked).

import base64
import io
import json
import os
import sys
import warnings

# ONNX Runtime's 1DS telemetry (usage events to Microsoft, a device ID file in the home folder):
# off before the library loads, which is when it starts; disable_telemetry_events() below as well.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"
# Sizes are checked by hand (read_image); Pillow's own warning would only fill the proxy log.
warnings.filterwarnings("ignore", message=".*decompression bomb")

def _max_pages():
    raw = os.environ.get("TRUSTBUTMASK_INSPECT_MAX_PAGES", "")
    return int(raw) if raw.isdigit() and int(raw) > 0 else 20


MAX_PAGES = _max_pages()
MAX_PIXELS = 40_000_000  # an image larger than this is refused, not shrunk (shrinking loses small text)
RENDER_SCALE = 2.0  # PDF pages at 144 dpi, as measured
MIN_SCALE = 1.0  # a page that only fits under 72 dpi is refused: body text would be too small to read
# Dashes PP-OCR reads in place of a hyphen: "-" read as an en dash split card, phone and ID numbers
# in the measurements. Only the text handed to the detector changes, so normalising is free.
DASHES = str.maketrans({c: "-" for c in "‐‑‒–—―−﹘﹣－"})


class Refused(Exception):
    """A file this process will not read; the code goes back to the proxy as the reason."""


_ocr = None


def ocr_engine():
    global _ocr
    if _ocr is None:
        import onnxruntime

        # ONNX Runtime's usage events (and the device ID file they need) off before any session.
        onnxruntime.disable_telemetry_events()
        from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR

        _ocr = RapidOCR(params={
            "Global.use_cls": False,
            "Global.log_level": "error",
            "Det.ocr_version": OCRVersion.PPOCRV5,
            "Det.model_type": ModelType.SERVER,
            "Rec.ocr_version": OCRVersion.PPOCRV5,
            "Rec.lang_type": LangRec.KOREAN,
            "Rec.model_type": ModelType.MOBILE,
        })
    return _ocr


def rows(boxes, txts):
    """
    Pieces whose vertical centres are close form a row, joined left to right with a tab: the
    detector reads tabs as table cells (src/table.ts). Joining narrow gaps with a space measured
    worse: narrow columns merged and rows no longer lined up with their header.
    """
    items = []
    for box, txt in zip(boxes, txts):
        ys = [p[1] for p in box]
        xs = [p[0] for p in box]
        items.append(((min(ys) + max(ys)) / 2, max(ys) - min(ys), min(xs), txt))
    items.sort(key=lambda it: it[0])
    out = []
    for it in items:
        # Against the row's latest piece, so a slightly slanted row stays one row.
        if out and abs(out[-1][-1][0] - it[0]) < min(out[-1][-1][1], it[1]) * 0.5:
            out[-1].append(it)
        else:
            out.append([it])
    return "\n".join("\t".join(it[3] for it in sorted(r, key=lambda it: it[2])) for r in out)


def ocr_rgb(rgb):
    import numpy as np

    res = ocr_engine()(np.array(rgb))
    if res.boxes is None or res.txts is None:
        return ""
    return rows(res.boxes.tolist(), list(res.txts)).translate(DASHES)


def ocr(image):
    """
    Transparent pixels hold any colour (often black), and a viewer shows them over its own
    background: dropping alpha can turn dark text into dark on dark. An image with transparency is
    read over white and over black, so text of either shade shows on one of them.
    """
    from PIL import Image

    has_alpha = image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info
    if not has_alpha:
        return ocr_rgb(image.convert("RGB"))
    rgba = image.convert("RGBA")
    # Screenshots are often RGBA with every pixel opaque: one reading is enough then.
    if rgba.getchannel("A").getextrema()[0] == 255:
        return ocr_rgb(rgba.convert("RGB"))
    out = []
    for bg in ((255, 255, 255, 255), (0, 0, 0, 255)):
        out.append(ocr_rgb(Image.alpha_composite(Image.new("RGBA", rgba.size, bg), rgba).convert("RGB")))
    return "\n".join(out)


def warm_up():
    """Loads the models and runs them once: ONNX Runtime sets up on the first run, ten seconds or so."""
    from PIL import Image, ImageDraw

    im = Image.new("RGB", (240, 48), "white")
    ImageDraw.Draw(im).text((8, 16), "warm up 0123", fill="black")
    ocr(im)


def read_image(data):
    from PIL import Image

    # Pillow only refuses above twice its limit, and only warns between: the size is checked here.
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        im = Image.open(io.BytesIO(data))
        if im.size[0] * im.size[1] > MAX_PIXELS:
            raise Refused("too-large")
        im.load()
    except Refused:
        raise
    except Image.DecompressionBombError:
        raise Refused("too-large")
    except Exception:
        raise Refused("unreadable")
    with im:
        # Later frames are not read: refused rather than half inspected.
        if getattr(im, "n_frames", 1) > 1:
            raise Refused("animated")
        return ocr(im)


def read_pdf(data):
    import pypdfium2 as pdfium

    try:
        doc = pdfium.PdfDocument(data)
    except pdfium.PdfiumError as e:
        raise Refused("encrypted" if "password" in str(e).lower() else "unreadable")
    try:
        if len(doc) > MAX_PAGES:
            raise Refused("too-many-pages")
        parts = []
        for page in doc:
            parts.append(page.get_textpage().get_text_bounded())
            w, h = page.get_size()
            scale = RENDER_SCALE
            if w * h * scale * scale > MAX_PIXELS:
                scale = (MAX_PIXELS / (w * h)) ** 0.5
                if scale < MIN_SCALE:
                    raise Refused("too-large")
            parts.append(ocr(page.render(scale=scale).to_pil()))
        return "\n\f\n".join(parts)
    finally:
        doc.close()


def handle(req):
    kind = req.get("type")
    try:
        data = base64.b64decode(req["data"], validate=True)
    except Exception:
        raise Refused("bad-request")
    if kind == "application/pdf":
        return read_pdf(data)
    if kind in ("image/png", "image/jpeg", "image/gif", "image/webp"):
        return read_image(data)
    raise Refused("unsupported-type")


def reply(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    for line in sys.stdin:
        try:
            req = json.loads(line)
            rid = req["id"]
        except Exception:
            reply({"id": -1, "error": "bad-request"})
            continue
        try:
            if req.get("ping"):
                warm_up()
                reply({"id": rid, "ready": True})
            else:
                reply({"id": rid, "text": handle(req)})
        except Refused as e:
            reply({"id": rid, "error": str(e)})
        except Exception as e:  # the reason stays in this process's stderr (the proxy log), the code goes back
            print(f"inspector: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            reply({"id": rid, "error": "internal"})


if __name__ == "__main__":
    main()
