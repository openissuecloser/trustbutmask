# Covers boxes of an image in black and returns it as a PNG (config inspectBinary "redact": src/redact.ts
# says which boxes, from the pieces of OCR text holding a value). A process of its own for each image,
# with Pillow only, no OCR model: inspector.py stays up across files, and one that a file turned
# hostile could otherwise send out a picture kept from an earlier file. Same sandbox as inspector.py
# (src/sandbox.ts): no network, no writes, no reads in the home folder.
#
# One JSON request on stdin, one JSON reply on stdout (ASCII), then it exits:
#   {"type":"image/png","data":"<base64>","rects":[[x0,y0,x1,y1],...]} -> {"data":"<base64 PNG>"}
#                                                                       or {"error":"<code>"}
# Error codes: bad-request, unreadable, too-large, animated, turned (an EXIF turn: the boxes are in
# the stored picture, the API shows it turned), unavailable (a package missing, or a sandbox that does
# not block what it must), internal. Opened as inspector.py opens an image (read_image): the formats
# the API takes, the same size limit, a camera JPEG's first picture. Nothing of the file is kept but
# its pixels and its ICC colour profile (kept by the metadata cleanup too, src/binmeta.ts).

import base64
import importlib.util
import io
import json
import math
import os
import sys
import warnings

warnings.filterwarnings("ignore", message=".*decompression bomb")
# inspector.py's limits, start-up check and reply, loaded by path as shadow.py does: putting inspector/
# on sys.path would let a file there shadow a standard module.
_spec = importlib.util.spec_from_file_location("trustbutmask_inspector", os.path.join(os.path.dirname(os.path.abspath(__file__)), "inspector.py"))
_inspector = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_inspector)  # stdlib only at its top level
reply, sandbox_problem, Refused = _inspector.reply, _inspector.sandbox_problem, _inspector.Refused

MAX_RECTS = 100_000


def request(line):
    """The image's bytes and the boxes asked for, or Refused("bad-request")."""
    try:
        req = json.loads(line)
        kind, data, rects = req["type"], req["data"], req["rects"]
    except Exception:
        raise Refused("bad-request")
    if kind not in _inspector.IMAGE_TYPES or not isinstance(data, str) or not isinstance(rects, list) or len(rects) > MAX_RECTS:
        raise Refused("bad-request")
    for r in rects:
        if not isinstance(r, list) or len(r) != 4 or not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in r):
            raise Refused("bad-request")
    try:
        raw = base64.b64decode(data, validate=True)
    except Exception:
        raise Refused("bad-request")
    return raw, rects


def open_image(raw):
    """The picture as inspector.py read_image opens it, in a mode PNG keeps (L, RGB or RGBA)."""
    from PIL import Image

    Image.MAX_IMAGE_PIXELS = _inspector.MAX_PIXELS
    try:
        im = Image.open(io.BytesIO(raw), formats=_inspector.IMAGE_FORMATS)
        if im.size[0] * im.size[1] > _inspector.MAX_PIXELS:
            raise Refused("too-large")
        im.load()
    except Refused:
        raise
    except Image.DecompressionBombError:
        raise Refused("too-large")
    except Exception:
        raise Refused("unreadable")
    if getattr(im, "n_frames", 1) > 1 and im.format != "MPO":
        raise Refused("animated")
    if im.getexif().get(0x0112, 1) in (2, 3, 4, 5, 6, 7, 8):
        raise Refused("turned")
    icc = im.info.get("icc_profile")
    im = _inspector.eight_bit(im)
    has_alpha = im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info
    out = im.convert("RGBA" if has_alpha else "L" if im.mode in ("1", "L") else "RGB")
    return out, icc if fits(icc, out.mode) else None


def fits(icc, mode):
    """
    Whether a colour profile is one PNG may carry for the mode written: its colour space (bytes 16-19
    of the header) RGB for colour, GRAY for grey. A CMYK photo's profile on the RGB PNG it becomes
    would tell a viewer to read the colours wrongly: dropped, as a palette image's grey one is.
    """
    if not icc or len(icc) < 20:
        return False
    return icc[16:20] == (b"GRAY" if mode == "L" else b"RGB ")


def paint(im, rects):
    """Each rect filled black (opaque), widened to whole pixels and cut to the picture."""
    from PIL import ImageDraw

    w, h = im.size
    black = 0 if im.mode == "L" else (0, 0, 0, 255) if im.mode == "RGBA" else (0, 0, 0)
    draw = ImageDraw.Draw(im)
    for x0, y0, x1, y1 in rects:
        left, top = max(0, math.floor(x0)), max(0, math.floor(y0))
        right, bottom = min(w, math.ceil(x1)), min(h, math.ceil(y1))
        if right > left and bottom > top:
            draw.rectangle((left, top, right - 1, bottom - 1), fill=black)


def png(im, icc):
    """The PNG bytes: the pixels and the colour profile only, the same bytes for the same input."""
    # The PNG writer takes some of info (a profile, dpi, text) unless told otherwise: none of it goes.
    im.info = {}
    buf = io.BytesIO()
    im.save(buf, "PNG", **({"icc_profile": icc} if icc else {}))
    return buf.getvalue()


def main():
    problem = sandbox_problem()
    if problem:
        print(f"redact: the sandbox does not block {problem}: no file is read", file=sys.stderr, flush=True)
        reply({"error": "unavailable"})
        sys.exit(3)
    try:
        raw, rects = request(sys.stdin.readline())
        im, icc = open_image(raw)
        paint(im, rects)
        reply({"data": base64.b64encode(png(im, icc)).decode("ascii")})
    except Refused as e:
        reply({"error": str(e)})
    except ImportError as e:
        print(f"redact: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
        reply({"error": "unavailable"})
    except Exception as e:
        # By name only, as inspector.py: a message can quote what the file holds.
        print(f"redact: {type(e).__name__}", file=sys.stderr, flush=True)
        reply({"error": "internal"})


if __name__ == "__main__":
    main()
