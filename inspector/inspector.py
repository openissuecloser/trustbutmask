# The text inside images and PDFs, for the proxy to run its detector over (src/inspect.ts).
# A separate process so the proxy keeps no dependencies: OCR is PP-OCRv5 (Korean recognition;
# mobile detection for images, server for PDF pages) on ONNX Runtime through RapidOCR, PDFs go through PDFium (pypdfium2): the text
# layer, and every page rendered and read like an image (scans, fonts without a ToUnicode map), with
# form fields drawn; then what a PDF carries outside its page content (form field values, comment
# notes, link targets, bookmarks, scripts, attached text files).
# QR codes in every picture read (an image, a rendered page) are decoded by OpenCV's QRCodeDetector:
# a two-factor setup screen holds otpauth://…?secret=… in one.
# The choice and its measurements: npm run binary-eval (scripts/binary-eval/).
#
# One JSON request per stdin line, one JSON reply per stdout line, in order:
#   {"id":1,"type":"image/png","data":"<base64>"} -> {"id":1,"text":"...","spans":[[0,5,x0,y0,x1,y1],...],"qr":["..."]}   (qr only when one decoded)
#     spans (images only): where each line piece of the upright reading sits in the text (start and end
#     in UTF-16 code units, as JavaScript counts) and in the stored picture (its box, in pixels), for the
#     proxy to cover the pieces holding a value (src/redact.ts, inspector/redact.py). Text without a
#     span (a turned reading) has no place the proxy may cover; an image with an EXIF turn has no spans at all.
#   {"id":2,"type":"application/pdf","data":"<base64>","meta":true}   (the document information and XMP too)
#                                                 or {"id":1,"error":"<code>"}
#   {"id":0,"ping":true}                          -> {"id":0,"ready":true}   (models loaded)
# Error codes: bad-request, unsupported-type, unreadable, too-large, animated, encrypted,
# too-many-pages, attachment (a PDF with an attached file that is not text or too large, or with media), models-missing (also answers the ping), unavailable (a package missing, or an
# OpenCV without the QR calls used: set up again; or a sandbox that does not block what it must,
# sandbox_problem; or OCR that does not read its check line, warm_up; also answers the ping), internal. The file's bytes never leave this process and nothing is written to disk.
# The proxy runs it in a sandbox (src/sandbox.ts): no network, no writes, no reads in the home folder.
#
# Set up with npm run inspector-setup (a venv with inspector/requirements.txt, hashes checked).

import base64
import io
import json
import logging
import os
import socket
import sys
import warnings

# ONNX Runtime's 1DS telemetry (usage events to Microsoft, a device ID file in the home folder):
# off before the library loads, which is when it starts; disable_telemetry_events() below as well.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"
# Sizes are checked by hand (read_image); Pillow's own warning would only fill the proxy log.
warnings.filterwarnings("ignore", message=".*decompression bomb")
# pypdfium2 logs, for every XFA form, advice to build PDFium from source with V8: outside the
# hash-pinned packages, and nothing this process needs (XFA packets are read as XML).
logging.getLogger("pypdfium2").setLevel(logging.ERROR)

def _max_pages():
    raw = os.environ.get("TRUSTBUTMASK_INSPECT_MAX_PAGES", "")
    return int(raw) if raw.isdigit() and int(raw) > 0 else 20


MAX_PAGES = _max_pages()
MAX_PIXELS = 40_000_000  # an image larger than this is refused, not shrunk (shrinking loses small text)
IMAGE_FORMATS = ["PNG", "JPEG", "GIF", "WEBP"]  # Pillow's names for the API's image types
RENDER_SCALE = 2.0  # PDF pages at 144 dpi, as measured
MIN_SCALE = 1.0  # a page that only fits under 72 dpi is refused: body text would be too small to read
# Dashes PP-OCR reads in place of a hyphen: "-" read as an en dash split card, phone and ID numbers
# in the measurements. Only the text handed to the detector changes, so normalising is free.
DASHES = str.maketrans({c: "-" for c in "‐‑‒–—―−﹘﹣－"})


class Refused(Exception):
    """A file this process will not read; the code goes back to the proxy as the reason."""


_ocr = {}

# Which text detection model finds the lines, by what is being read (docs/binary-inspect.md).
# Images: the mobile model, six times faster than the server one and better on the measurements
# (81% blocked against 77%). PDF pages: the server one, since the mobile model joins narrow
# neighbouring table headers ("id name") into one piece, every column after it then lines up with
# the wrong header and values found by their column name drop (PDF 69% against 78%).
IMAGE_DET = "mobile"
PAGE_DET = "server"


def ocr_engine(det):
    if det not in _ocr:
        import onnxruntime

        # ONNX Runtime's usage events (and the device ID file they need) off before any session.
        onnxruntime.disable_telemetry_events()
        from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR
        from rapidocr.utils.download_file import DownloadFileException

        try:
            engine = RapidOCR(params={
                "Global.use_cls": False,
                "Global.log_level": "error",
                # Every line comes back with its score: read_lines drops those under KEEP_SCORE
                # itself, as RapidOCR would, and the rest tell how the picture is turned.
                "Global.text_score": 0.0,
                "Det.ocr_version": OCRVersion.PPOCRV5,
                "Det.model_type": ModelType.SERVER if det == "server" else ModelType.MOBILE,
                "Rec.ocr_version": OCRVersion.PPOCRV5,
                "Rec.lang_type": LangRec.KOREAN,
                "Rec.model_type": ModelType.MOBILE,
            })
            # RapidOCR loads each model on first use, not when made: loaded here so a missing one
            # is told apart (private loaders, the version is pinned).
            engine._load_det_model()
            engine._load_rec_model()
        except (DownloadFileException, FileNotFoundError) as e:
            # A model not downloaded yet (set up before it was used): the proxy blocks downloads
            # while running, so only npm run inspector-setup can fetch it. Other failures (a broken
            # model, ONNX Runtime) stay "internal": setting up again would not be the fix.
            raise models_missing(det, e)
        _ocr[det] = engine
    return _ocr[det]


def u16(s):
    """The length of a string as JavaScript counts it (UTF-16 code units)."""
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


def rows(boxes, txts, spans=None):
    """
    Pieces whose vertical centres are close form a row, joined left to right with a tab: the
    detector reads tabs as table cells (src/table.ts). Joining narrow gaps with a space measured
    worse: narrow columns merged and rows no longer lined up with their header.
    spans, when given, gets [start, end, x0, y0, x1, y1] for each piece: where it sits in the text
    returned (UTF-16 code units) and its box's bounds.
    """
    items = []
    for box, txt in zip(boxes, txts):
        ys = [p[1] for p in box]
        xs = [p[0] for p in box]
        items.append(((min(ys) + max(ys)) / 2, max(ys) - min(ys), min(xs), txt, (min(xs), min(ys), max(xs), max(ys))))
    items.sort(key=lambda it: it[0])
    out = []
    for it in items:
        # Against the row's latest piece, so a slightly slanted row stays one row.
        if out and abs(out[-1][-1][0] - it[0]) < min(out[-1][-1][1], it[1]) * 0.5:
            out[-1].append(it)
        else:
            out.append([it])
    parts, at = [], 0
    for i, r in enumerate(out):
        for j, it in enumerate(sorted(r, key=lambda it: it[2])):
            sep = "\t" if j else "\n" if i else ""
            parts.append(sep + it[3])
            at += len(sep)
            n = u16(it[3])
            if spans is not None and n:
                spans.append([at, at + n, *(round(float(v), 1) for v in it[4])])
            at += n
    return "".join(parts)


_qr = []


def qr_texts(raw):
    """
    A code's bytes as text: UTF-8 when they are (ECI or not, what generators write). Otherwise
    every reading that decodes, each judged on its own: a Korean generator's CP949, a Kanji mode
    code's Shift-JIS (as CP932, with the NEC and IBM characters Windows and Japanese generators
    write: ①, №, ㈱), and ISO-8859-1, the byte mode's own default. OpenCV does not say reliably
    which one a code meant, and one picked wrongly can eat the character after a byte it misreads.
    Bytes that happen to be valid UTF-8 are read as UTF-8 only (a Kanji code of two characters or
    so may be, now and then a short CP949 one).
    """
    b = bytes(raw)
    try:
        return [b.decode("utf-8")]
    except UnicodeDecodeError:
        pass
    out = []
    for enc in ("cp949", "cp932", "latin-1"):
        try:
            t = b.decode(enc)
        except UnicodeDecodeError:
            continue
        if t not in out:
            out.append(t)
    return out


def qr_decode(gray):
    """
    The QR codes in a greyscale picture, as bytes turned into text here (qr_texts): OpenCV's own
    str conversion raises on a code that is not UTF-8 (a Kanji mode code) and loses every other
    code in the picture with it. Every code (detectAndDecodeBytesMulti), or, should that fail
    with an error, the one the single decoder finds. An error from both passes the picture's codes
    over (the caller logs it). Memory running out is raised as MemoryError: the file fails, as it
    would anywhere else. An OpenCV without these calls (an older one in another venv) is a setup
    problem, raised as ImportError: the file fails as with a package missing, rather than every
    picture passing with its codes unread.
    """
    import cv2

    try:
        if not _qr:
            # OpenCV's own warnings (an ECI it does not support) would fill the proxy log per picture.
            cv2.utils.logging.setLogLevel(cv2.utils.logging.LOG_LEVEL_ERROR)
            _qr.append(cv2.QRCodeDetector())
        detector = _qr[0]
        multi_call, single_call = detector.detectAndDecodeBytesMulti, detector.detectAndDecodeBytes
    except AttributeError as e:
        raise ImportError(f"this OpenCV cannot decode QR codes as bytes: {e}") from e

    def run(multi):
        try:
            if multi:
                ok, raws, _, _ = multi_call(gray)
                return [t for r in raws for t in qr_texts(r)] if ok else []
            return qr_texts(single_call(gray)[0])
        except cv2.error as e:
            # OpenCV reports its own allocation failures, and C++'s bad_alloc, as cv2.error.
            if getattr(e, "code", None) == cv2.Error.StsNoMem or "Insufficient memory" in str(e) or "bad_alloc" in str(e):
                raise MemoryError() from e
            raise

    try:
        return run(True)
    except cv2.error:
        return run(False)


def qr_codes(arr, found):
    """
    The content of each QR code in an RGB picture, added to found (once each, in order). Read as is
    and inverted (light modules on a dark background: a dark theme, a terminal, maybe next to a
    plain code in the same screenshot). A code that does not decode is passed over, and so is an
    error decoding: the file is still judged by its text, as before QR codes were read. Not a
    missing package (ImportError: set up again) nor memory running out, which fail the file as any
    error does. No QR code goes to the log, only the error's type. About 20 ms on a screenshot
    without one (docs/binary-inspect.md).
    """
    import cv2

    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
    for g in (gray, 255 - gray):
        try:
            texts = [t for t in qr_decode(g) if t]
        except (ImportError, MemoryError):
            raise
        except Exception as e:
            print(f"inspector: QR codes passed over: {type(e).__name__}", file=sys.stderr, flush=True)
            continue
        for t in texts:
            if t not in found:
                found.append(t)


KEEP_SCORE = 0.5  # lines read with a lower score are left out of the text (RapidOCR's own default)


class Reading:
    """
    What OCR made of a picture: the text of the lines kept (scored KEEP_SCORE or more), laid out
    in rows; their boxes (None when none was kept) and mean score; and the boxes and mean score
    of every line read, kept or not (None when none was read at all).
    """

    def __init__(self, text="", boxes=None, score=0.0, all_boxes=None, all_score=0.0):
        self.text, self.boxes, self.score = text, boxes, score
        self.spans = []  # rows(): where each line kept sits in text and in the picture
        self.all_boxes, self.all_score = all_boxes, all_score


def read_lines(arr, det):
    """The Reading of an RGB array."""
    import numpy as np

    res = ocr_engine(det)(arr)
    boxes, txts = getattr(res, "boxes", None), getattr(res, "txts", None)
    scores = getattr(res, "scores", None)
    if boxes is None or txts is None or scores is None or not len(boxes):
        return Reading()
    scores = np.asarray(scores, dtype=float)
    out = Reading(all_boxes=boxes, all_score=float(scores.mean()))
    keep = scores >= KEEP_SCORE
    if keep.any():
        out.boxes, out.score = boxes[keep], float(scores[keep].mean())
        # DASHES maps one character to one: the spans still line up.
        out.text = rows(boxes[keep].tolist(), [t for t, k in zip(txts, keep) if k], out.spans).translate(DASHES)
    return out


# Turned text: the lines OCR finds tell how a picture is turned, and a turned reading is added,
# never put in place of the plain one. Measurements and limits: docs/binary-inspect.md "회전".
TALL = 1.5  # a line box taller than this times its width runs up or down the picture
TURNED_SHARE = 0.5  # of the lines' length: more in tall lines than this, read turned a quarter
# Between these, the lines read are asked again as every line found: those read as nothing are
# dropped, and short square ones (line numbers) read well whichever way the picture is turned.
CHECK_LOW, CHECK_HIGH = 0.3, 0.7
# Small sideways text: the mobile detector cuts its lines into short pieces that are hardly tall,
# but they read poorly. Every line read scoring below LOW_SCORE on average, with tall lines over
# LOW_TALL of their length, is read turned a quarter too (upright photos that read poorly have
# next to no tall lines).
LOW_SCORE, LOW_TALL = 0.75, 0.1
# A half turn by how well the lines read (the mean recognition score): upside-down text reads
# poorly. Below SURE_UPSIDE it is read turned a half; from SURE_UPRIGHT not; between, or when
# fewer than MIN_VOTE_LINES lines were read, the orientation classifier votes.
SURE_UPSIDE, SURE_UPRIGHT = 0.85, 0.95
UPSIDE_SHARE = 0.4  # of the lines the classifier calls upside down: from this, read turned a half
MIN_VOTE_LINES = 3  # fewer lines read than this, the vote is over every line found
MAX_VOTE_LINES = 64  # lines the classifier looks at, enough for a vote


def models_missing(what, e):
    """A model RapidOCR could not load: only npm run inspector-setup fetches models (the proxy blocks downloads)."""
    print(f"inspector: OCR model ({what}) could not be loaded: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
    return Refused("models-missing")


_lines = []


def find_lines(arr):
    """
    The line boxes of a picture without reading them (None when there are none). RapidOCR drops a
    line it read as empty, and upside-down or sideways text often reads as nothing. Its own engine
    (the mobile detector, set up without recognition): RapidOCR keeps options given per call.
    """
    if not _lines:
        import onnxruntime
        from rapidocr import ModelType, OCRVersion, RapidOCR
        from rapidocr.utils.download_file import DownloadFileException

        onnxruntime.disable_telemetry_events()
        try:
            engine = RapidOCR(params={
                "Global.use_cls": False,
                "Global.use_rec": False,
                "Global.log_level": "error",
                "Det.ocr_version": OCRVersion.PPOCRV5,
                "Det.model_type": ModelType.MOBILE,
            })
            engine._load_det_model()  # RapidOCR loads a model on first use: a missing one shows here
        except (DownloadFileException, FileNotFoundError) as e:
            raise models_missing("lines", e)
        _lines.append(engine)
    boxes = getattr(_lines[0](arr), "boxes", None)
    return boxes if boxes is not None and len(boxes) else None


def tall_share(boxes):
    """
    The share of the lines' length in lines running up or down. By length, not by count: a column
    of line numbers is many short boxes, nearly square, that a sideways editor screenshot reads as
    upright digits and that would otherwise outvote its few long lines.
    """
    import numpy as np

    w = np.linalg.norm(boxes[:, 1] - boxes[:, 0], axis=1)
    h = np.linalg.norm(boxes[:, 3] - boxes[:, 0], axis=1)
    long = np.maximum(w, h)
    total = float(long.sum())
    return float(long[h > TALL * w].sum()) / total if total else 0.0


def upside_share(arr, boxes, det):
    """
    Of a picture's lines, the share the orientation classifier (PP-OCR's 0/180 model, shipped in
    the RapidOCR wheel) reads as upside down. Asked only when the reading score leaves it open: the
    model is trained on Chinese and calls many upright Korean lines upside down. RapidOCR's own
    per-line turning (use_cls) lost text on upright screenshots in the measurements.
    """
    from rapidocr.utils.download_file import DownloadFileException

    engine = ocr_engine(det)
    crops = engine.crop_text_regions(arr, boxes[:MAX_VOTE_LINES])
    try:
        # A private loader of RapidOCR (the version is pinned): it fills in the engine settings and
        # the model folder the classifier needs, as RapidOCR does for use_cls.
        classifier = engine._load_cls_model()
    except (DownloadFileException, FileNotFoundError) as e:
        raise models_missing("orientation", e)
    res = classifier(crops).cls_res
    return sum(1 for label, _ in res if label == "180") / len(res) if res else 0.0


def ocr_rgb(rgb, det, qr, turn=True, spans=None):
    """
    The text of a picture, read as it is and, when its lines say so (and turn is set), turned:
    a quarter when most of the lines' length runs up or down (a photo or scan without its turn
    recorded) or when every line read scores low and some run up or down, and a half when the
    lines read poorly enough to be upside down.
    spans, when given, gets the upright reading's (rows()): it comes first in the text returned.
    """
    import numpy as np

    arr = np.array(rgb)
    qr_codes(arr, qr)
    reading = read_lines(arr, det)
    text, boxes, score = reading.text, reading.boxes, reading.score
    if spans is not None:
        spans.extend(reading.spans)
    if not turn:
        return text
    # asked: the detector-only engine already ran on this picture (found is then its lines, or the
    # lines read at any score when it found none)
    found, asked = None, False
    if boxes is None:
        # No line kept: every line the detector finds (those read as nothing included), not only
        # the lines read at a low score, which are a skewed sample of a turned picture.
        found, asked = find_lines(arr), True
        if found is None:
            found = reading.all_boxes
    lines = boxes if boxes is not None else found
    if lines is None:
        return text
    share = tall_share(lines)
    if not asked and CHECK_LOW < share < CHECK_HIGH:
        found, asked = find_lines(arr), True
        share = share if found is None else tall_share(found)
    # Counter-clockwise turns lines running down upright and lines running up upside down: both the
    # quarter and its half turn are read. RapidOCR reads lines running up once already (it turns
    # tall lines itself).
    def quarter():
        return [read_lines(np.ascontiguousarray(np.rot90(arr, k)), det).text for k in (1, 3)]

    if share > TURNED_SHARE:
        # Most lines run up or down: sideways, so no half-turn vote (sideways pictures are rare).
        return "\n".join(t for t in [text, *quarter()] if t)
    out = [text]
    if reading.all_boxes is not None and reading.all_score < LOW_SCORE and tall_share(reading.all_boxes) > LOW_TALL:
        # Poorly read with some lines running up or down: maybe small sideways text, maybe upside
        # down. The quarter turns are read and the half turn is still decided below.
        out += quarter()
    if boxes is None:
        half = True  # lines found, none read: upside down more likely than not
    elif score < SURE_UPSIDE:
        half = True
    elif len(boxes) < MIN_VOTE_LINES:
        # A line or two read well (line numbers, a symbol) say nothing of the rest: every line
        # found votes, whatever their score.
        found = found if asked else find_lines(arr)
        half = upside_share(arr, boxes if found is None else found, det) >= UPSIDE_SHARE
    elif score < SURE_UPRIGHT:
        half = upside_share(arr, boxes, det) >= UPSIDE_SHARE
    else:
        half = False
    if half:
        out.append(read_lines(np.ascontiguousarray(arr[::-1, ::-1]), det).text)
    return "\n".join(t for t in out if t)


def ocr(image, qr, det=IMAGE_DET, turn=True, spans=None):
    """
    The text of a picture; the QR codes in it go into qr. turn=False reads it only as it is.
    Transparent pixels hold any colour (often black), and a viewer shows them over its own
    background: dropping alpha can turn dark text into dark on dark. An image with transparency is
    read over white and over black, so text (and a code) of either shade shows on one of them.
    spans, when given, gets the upright readings' (ocr_rgb), placed in the text returned.
    """
    from PIL import Image

    has_alpha = image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info
    if not has_alpha:
        return ocr_rgb(image.convert("RGB"), det, qr, turn, spans)
    rgba = image.convert("RGBA")
    # Screenshots are often RGBA with every pixel opaque: one reading is enough then.
    if rgba.getchannel("A").getextrema()[0] == 255:
        return ocr_rgb(rgba.convert("RGB"), det, qr, turn, spans)
    out, at = [], 0
    for bg in ((255, 255, 255, 255), (0, 0, 0, 255)):
        part = [] if spans is not None else None
        out.append(ocr_rgb(Image.alpha_composite(Image.new("RGBA", rgba.size, bg), rgba).convert("RGB"), det, qr, turn, part))
        if spans is not None:
            spans.extend([s + at, e + at, *box] for s, e, *box in part)
        at += u16(out[-1]) + 1
    return "\n".join(out)


CHECK_LINE, CHECK_DIGITS = "warm up 0123", "0123"


def warm_up():
    """
    Loads every model and runs it once: ONNX Runtime sets up on the first run, ten seconds or so.
    The first ping (npm run inspector-setup) is also what downloads them, and a setup without one
    fails here rather than on the first file: both detection models with recognition, the
    detection-only engine, the recognition-only engine (the text layer's spot check), the
    orientation classifier and the QR detector.
    False when either detector with recognition does not read the digits of a large, plain line:
    an engine that reads nothing (an ONNX Runtime that computes zeros on this CPU, a Python outside
    the pinned packages) would otherwise pass every picture as holding no text. Only the digits,
    spaces dropped: a healthy engine reads them on any machine (it may join "up0123").
    """
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont

    im = Image.new("RGB", (260, 72), "white")
    ImageDraw.Draw(im).text((12, 24), CHECK_LINE, fill="black", font=ImageFont.load_default(size=24))
    arr = np.array(im)
    read = True
    for det in (IMAGE_DET, PAGE_DET):
        read = CHECK_DIGITS in "".join(ocr(im, [], det).split()) and read
        boxes = find_lines(arr)
        if boxes is not None:
            upside_share(arr, boxes, det)
    crop_engine()(arr)
    return read


def read_image(data, qr, placed=None):
    """
    The text of an image. placed (a dict), when given, gets "spans" (ocr) for a picture stored as
    it is shown, and nothing for one with an EXIF turn: its boxes are not where the viewer shows them.
    """
    from PIL import Image

    # Pillow only refuses above twice its limit, and only warns between: the size is checked here.
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        # Only the formats the API takes (a camera JPEG still opens as MPO): any other format Pillow
        # knows would be read, an EPS by running Ghostscript, with no time limit, and left running
        # after the proxy kills this process.
        im = Image.open(io.BytesIO(data), formats=IMAGE_FORMATS)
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
        # A camera JPEG with extra pictures (MPO: a preview, a depth map) is shown as its first one.
        # Any other image with more frames is refused rather than half inspected.
        if getattr(im, "n_frames", 1) > 1 and im.format != "MPO":
            raise Refused("animated")
        im = eight_bit(im)
        # Phone photos are stored sideways with an EXIF orientation the viewer (and the API)
        # applies. Read as shown, and as stored too: whether the tag reaches the API depends on
        # where it sits in the file (src/binmeta.ts keeps the ones a decoder reads).
        orientation = im.getexif().get(0x0112, 1)
        if orientation in (2, 3, 4, 5, 6, 7, 8):
            from PIL import ImageOps

            # The as-stored reading is sideways by nature: not turned again (that would read the
            # shown orientation twice more). No spans: the picture shown is not the one stored.
            return ocr(ImageOps.exif_transpose(im), qr) + "\n" + ocr(im, qr, turn=False)
        spans = None if placed is None else []
        text = ocr(im, qr, spans=spans)
        if placed is not None:
            placed["spans"] = spans
        return text


def eight_bit(im):
    """
    16-bit and 32-bit greyscale scaled to 8 bits: converting them to RGB clips everything above
    255 to white, and dark grey text on white vanishes.
    """
    if im.mode not in ("I", "F") and not im.mode.startswith("I;16"):
        return im
    import numpy as np
    from PIL import Image

    a = np.asarray(im, dtype=np.float64)
    if im.mode.startswith("I;16"):
        lo, hi = 0.0, 65535.0
    else:
        lo, hi = float(a.min()), float(a.max())
    if hi <= lo:
        return Image.new("L", im.size, 255)
    out = Image.fromarray(((a - lo) * (255.0 / (hi - lo))).clip(0, 255).astype(np.uint8), "L")
    out.info = im.info
    return out


# What a PDF carries outside its page content is read in full or the file is refused: a string, an
# attached file or all of it together above these sizes. They keep this process's copies and the
# reply (one line to the proxy) bounded; PDFium itself still inflates a compressed stream (up to a
# gigabyte) before its size is known, and a file that runs it out of memory fails as crashed.
MAX_STRING = 16 * 1024 * 1024  # bytes, one string PDFium hands over (UTF-16: 8 million characters)
MAX_ATTACHMENT = 8 * 1024 * 1024  # bytes, one attached file
MAX_EXTRA = 8_000_000  # characters, everything outside the pages (src/inspect.ts maxReply)
MAX_BOOKMARKS = 100_000
_control = []  # compiled on first use: control characters that make an attachment not text


class Extras:
    """The text a PDF carries outside its pages, one string after another, within MAX_EXTRA."""

    def __init__(self):
        self.parts, self.size = [], 0

    def add(self, text):
        if not text:
            return
        self.size += len(text)
        if self.size > MAX_EXTRA:
            raise Refused("too-large")
        self.parts.append(text)


def _raw(getter, *args, wide):
    """
    The bytes a PDFium getter fills in, called as getter(..., buffer, its size in bytes) after a first
    call that returns the size it needs (a closing NUL included, two bytes of it for UTF-16).
    """
    import ctypes

    import pypdfium2.raw as raw

    n = getter(*args, None, 0)
    if n > MAX_STRING:
        raise Refused("too-large")
    end = 2 if wide else 1
    if n <= end:
        return b""
    buf = ctypes.create_string_buffer(n)
    # A second answer other than the first leaves the buffer as it was (empty): not read, not blank.
    if getter(*args, ctypes.cast(buf, ctypes.POINTER(raw.FPDF_WCHAR)) if wide else buf, n) != n:
        raise Refused("unreadable")
    return buf.raw[: n - end]


def _wide(getter, *args):
    """A UTF-16LE string from PDFium; a NUL inside it (a PDF string may hold one) becomes a space."""
    return _raw(getter, *args, wide=True).decode("utf-16-le", "replace").replace("\0", " ")


def _uri(data):
    """A URI as PDFium gives it (the PDF string's bytes): UTF-16 with its mark, else UTF-8, else Latin-1."""
    import codecs

    if data.startswith((codecs.BOM_UTF16_BE, codecs.BOM_UTF16_LE)):
        text = data.decode("utf-16", "replace")
    else:
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            text = data.decode("latin-1")
    return text.replace("\0", " ")


def _path(data):
    """
    A file path as PDFium gives it: UTF-8, but of the PDF string's bytes taken one by one as
    characters, a UTF-16 string (with its mark) or a UTF-8 one included. Those bytes are taken back
    and read as what they are; a path PDFium did decode (beyond Latin-1) stays as it came.

    On macOS PDFium writes a path's slash bytes as colons (the old Mac separator) before any
    decoding, which also changes UTF-16 characters holding a 0x2F byte: the path is given with the
    bytes put back too, and for a web address in a launch action with its "scheme://" restored
    (once with the other colons kept, for a login in it, once with them as slashes).
    """
    import re

    text = data.decode("utf-8", "replace")
    try:
        raw_bytes = text.encode("latin-1")
    except UnicodeEncodeError:
        # Decoded by PDFium already: its colons can only be taken back as characters.
        plain, slashed = text.replace("\0", " "), text.replace("\0", " ").replace(":", "/")
        colons = ":" in text
    else:
        # By the bytes: a UTF-16 character holding a 0x2F byte shows no colon once decoded.
        plain, slashed = _uri(raw_bytes), _uri(raw_bytes.replace(b":", b"/"))
        colons = b":" in raw_bytes
    if sys.platform != "darwin" or not colons:
        return plain
    # A UTF-16 path with characters holding both a 0x2F and a 0x3A byte comes out right in
    # neither form: which colon bytes were slashes is lost inside PDFium.
    out = [plain]
    scheme = re.match(r"([A-Za-z][A-Za-z0-9+.-]*)///", slashed)
    if scheme:
        out.append(f"{scheme.group(1)}://{slashed[scheme.end():]}")
        out.append(re.sub(r"^([A-Za-z][A-Za-z0-9+.-]*):::", r"\1://", plain))
    else:
        out.append(slashed)
    return "\n".join(out)


def action_target(doc, action, extras):
    """Where an action goes: a web address, or a file."""
    import pypdfium2.raw as raw

    if not action:
        return
    kind = raw.FPDFAction_GetType(action)
    if kind == raw.PDFACTION_URI:
        extras.add(_uri(_raw(raw.FPDFAction_GetURIPath, doc, action, wide=False)))
    elif kind in (raw.PDFACTION_REMOTEGOTO, raw.PDFACTION_LAUNCH, raw.PDFACTION_EMBEDDEDGOTO):
        extras.add(_path(_raw(raw.FPDFAction_GetFilePath, action, wide=False)))


def attachment_text(data):
    """
    The text of a file attached to a PDF, or None when it is not text: UTF-8 (or UTF-16 with its
    byte order mark) without control characters other than white space and the escape that starts a
    colour code. Not guessed from other encodings: a file that is not plainly text (a CP949 CSV
    included) is not read.
    """
    import codecs
    import re

    if not _control:
        _control.append(re.compile("[\x00-\x08\x0b\x0e-\x1a\x1c-\x1f]"))
    try:
        if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
            text = data.decode("utf-16")
        else:
            text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None
    return None if _control[0].search(text) else text


def read_attachment(att, extras):
    """
    An attached file, whether the document lists it or a comment attaches it: its name and text.
    One that is not text, too large, or whose data PDFium cannot hand over is refused: it would go
    out unread. Its description (the file specification's /Desc) PDFium does not hand over.
    """
    import ctypes

    import pypdfium2.raw as raw

    extras.add(_wide(raw.FPDFAttachment_GetName, att))
    n = ctypes.c_ulong()
    if not raw.FPDFAttachment_GetFile(att, None, 0, ctypes.byref(n)) or n.value > MAX_ATTACHMENT:
        raise Refused("attachment")
    if n.value == 0:
        return
    buf, got = (ctypes.c_char * n.value)(), ctypes.c_ulong()
    if not raw.FPDFAttachment_GetFile(att, buf, n.value, ctypes.byref(got)) or got.value > n.value:
        raise Refused("attachment")
    text = attachment_text(bytes(buf)[: got.value])
    if text is None:
        raise Refused("attachment")
    extras.add(text)


# Strings read on every kind of annotation: a comment's note, its rich-text form (what Acrobat
# shows), its subject, and the text a redaction mark prints.
ANNOT_KEYS = (b"Contents", b"RC", b"Subj", b"OverlayText")
# PDFium's FPDF_ANNOT_AACTION_KEY_STROKE, _FORMAT, _VALIDATE and _CALCULATE.
FIELD_EVENTS = (12, 13, 14, 15)
# Annotations that carry media of their own: PDFium's sound, movie, screen, 3D and rich media.
MEDIA = frozenset((18, 19, 21, 25, 26))


def widget_strings(annot, extras):
    """
    A widget's own /T and /V as they stand in the file. Its parent fields' are not reachable:
    PDFium links only to annotations, and a parent field is not one (FPDFAnnot_GetLinkedAnnot
    gives nothing), so a field with no type whose value sits only on its parent goes unread.
    """
    import pypdfium2.raw as raw

    for key in (b"T", b"V"):
        if raw.FPDFAnnot_HasKey(annot, key):
            extras.add(_wide(raw.FPDFAnnot_GetStringValue, annot, key))


def page_extras(doc, page, extras):
    """
    The text of a page that is not drawn from its content: form field values (as "name: value", so
    a field named for an account number names its value), their tooltips and the choices a list
    offers, comment notes and authors, files attached by a comment, and where links and the page's
    own open and close actions go. They travel with the file whether a viewer shows them or not.
    """
    import ctypes

    import pypdfium2.raw as raw

    form = doc.formenv.raw if doc.formenv else None
    for i in range(raw.FPDFPage_GetAnnotCount(page)):
        annot = raw.FPDFPage_GetAnnot(page, i)
        if not annot:
            continue
        try:
            sub = raw.FPDFAnnot_GetSubtype(annot)
            if sub in MEDIA:
                # Sound, video, 3D: data of its own that is not text, read no more than an
                # attached file that is not text.
                raise Refused("attachment")
            if sub == raw.FPDF_ANNOT_WIDGET and form is not None:
                # By the form: a field's name and value may sit on its parent, not on the widget.
                name = _wide(raw.FPDFAnnot_GetFormFieldName, form, annot)
                value = _wide(raw.FPDFAnnot_GetFormFieldValue, form, annot)
                extras.add(f"{name}: {value}" if name and value else value)
                extras.add(_wide(raw.FPDFAnnot_GetFormFieldAlternateName, form, annot))
                extras.add(_wide(raw.FPDFAnnot_GetFormFieldExportValue, form, annot))
                for k in range(max(0, raw.FPDFAnnot_GetOptionCount(form, annot))):
                    extras.add(_wide(raw.FPDFAnnot_GetOptionLabel, form, annot, k))
                # The scripts a field runs on typing, formatting, checking and calculating.
                for event in FIELD_EVENTS:
                    extras.add(_wide(raw.FPDFAnnot_GetFormAdditionalActionJavaScript, form, annot, event))
            if sub == raw.FPDF_ANNOT_WIDGET:
                # The name and value on the widget as they stand in the file, besides what the
                # form makes of them: a widget the form does not take for a field (no field type
                # anywhere), or a value on a kid the form does not look at.
                widget_strings(annot, extras)
            elif sub != raw.FPDF_ANNOT_WIDGET and raw.FPDFAnnot_HasKey(annot, b"T"):
                # A comment's author.
                extras.add(_wide(raw.FPDFAnnot_GetStringValue, annot, b"T"))
            for key in ANNOT_KEYS:
                if raw.FPDFAnnot_HasKey(annot, key):
                    extras.add(_wide(raw.FPDFAnnot_GetStringValue, annot, key))
            if sub == raw.FPDF_ANNOT_FILEATTACHMENT:
                att = raw.FPDFAnnot_GetFileAttachment(annot)
                if not att:
                    raise Refused("attachment")
                read_attachment(att, extras)
        finally:
            raw.FPDFPage_CloseAnnot(annot)
    pos, link = ctypes.c_int(0), raw.FPDF_LINK()
    while raw.FPDFLink_Enumerate(page, ctypes.byref(pos), ctypes.byref(link)):
        action_target(doc, raw.FPDFLink_GetAction(link), extras)
    for event in (raw.FPDFPAGE_AACTION_OPEN, raw.FPDFPAGE_AACTION_CLOSE):
        action_target(doc, raw.FPDF_GetPageAAction(page, event), extras)


XFA_RE = {}  # compiled on first use


def xfa_picture(text):
    """
    Whether XFA XML holds a picture's data: an element named image (or img) or declaring an image
    content type, whose content is base64 of some length (line breaks and character references
    such as &#xD; allowed). An image field that is empty, or that links to a file, holds none.
    """
    import re

    if "element" not in XFA_RE:
        XFA_RE["element"] = re.compile(r"<([\w.:-]+)\b([^>]*)>([^<]{64,})<")
        XFA_RE["type"] = re.compile(r"contentType\s*=\s*[\"']image/", re.I)
        XFA_RE["ref"] = re.compile(r"&#x?[0-9A-Fa-f]+;|\s")
        XFA_RE["base64"] = re.compile(r"[A-Za-z0-9+/]{64,}={0,2}")
    # Base64 wrapped in CDATA is the same picture. An attribute value holding ">" ends the tag early
    # for this pattern: valid XML, but not what Designer writes.
    for m in XFA_RE["element"].finditer(text.replace("<![CDATA[", "").replace("]]>", "")):
        name = m.group(1).rsplit(":", 1)[-1].lower()
        if name not in ("image", "img") and not XFA_RE["type"].search(m.group(2)):
            continue
        if XFA_RE["base64"].fullmatch(XFA_RE["ref"].sub("", m.group(3))):
            return True
    return False


def xfa_text(data, drawn):
    """
    An XFA packet's XML as text for the detector: by its byte order mark (UTF-16) or as UTF-8,
    without processing instructions. Every LiveCycle Designer form starts with
    <?xfa generator="AdobeLiveCycleDesignerES_V<version>" ...?>, whose four-part
    version the detector takes for an IP address. A picture held in the XML (an image field's
    value, an image the layout draws) is base64 nobody reads; a form made only in XFA (drawn
    False) shows nothing this PDFium draws, so such a packet is refused like an attached file that
    is not text. A hybrid form's pages are drawn and read, its pictures with them.
    """
    import codecs
    import re

    if "pi" not in XFA_RE:
        XFA_RE["pi"] = re.compile(r"<\?.*?\?>", re.S)
    if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        text = data.decode("utf-16", "replace")
    else:
        text = data.decode("utf-8", "replace")
    if not drawn and xfa_picture(text):
        raise Refused("attachment")
    return XFA_RE["pi"].sub(" ", text).replace("\0", " ")


# The document information and XMP metadata, read only when the proxy asks (src/proxy.ts: a PDF
# that metadata cleanup, src/binmeta.ts, left as it is, which then goes with them). A cleaned file's
# are blanked before it goes, and reading them anyway would refuse files over values that never leave.
INFO_KEYS = (b"Title", b"Author", b"Subject", b"Keywords", b"Creator", b"Producer", b"CreationDate", b"ModDate", b"Trapped")
MAX_NAMES = 100_000  # distinct names outside streams: real files have a few thousand
MAX_INFLATE = 64 * 1024 * 1024  # bytes, object and metadata streams decoded together
META_RE = {}  # compiled on first use


def _meta_re():
    import re

    if not META_RE:
        delim = rb"\x00\t\n\x0c\r ()<>\[\]{}/%"
        META_RE["name"] = re.compile(rb"/([^" + delim + rb"]+)")
        META_RE["hex"] = re.compile(rb"#([0-9A-Fa-f]{2})")
        # The keyword after whitespace or ">>": not the end of a name such as /Upstream, nor endstream.
        META_RE["stream"] = re.compile(rb"(?<=[\x00\t\n\x0c\r >])stream(?:\r\n|\n|\r)")
        # Between tokens: whitespace and comments, as readers (and src/pdfmeta.ts GAP) skip them.
        gap = rb"(?:[\x00\t\n\x0c\r ]|%[^\r\n]*[\r\n])"
        # Object numbers of at most 10 digits, not inside a longer run: a try that starts mid-run
        # fails at once (a run of digits before "obj" otherwise cost the square of the window per
        # candidate), and an oversized number never reaches int() or the arrays.
        num = rb"(?<![0-9])([0-9]{1,10})(?![0-9])"
        gen = rb"(?<![0-9])[0-9]{1,10}(?![0-9])"
        META_RE["header"] = re.compile(num + gap + rb"+" + gen + gap + rb"+$")
        META_RE["target"] = re.compile(rb"/Metadata" + gap + rb"*" + num + gap + rb"+" + gen + gap + rb"+R")
        META_RE["objstm"] = re.compile(rb"/Type\s*/ObjStm(?![^" + delim + rb"])")
        META_RE["metadata"] = re.compile(rb"/(?:Type\s*/Metadata|Subtype\s*/XML)(?![^" + delim + rb"])")
        # An XMP value that is an identifier and nothing else: an Adobe document or instance ID
        # (xmp.did:…, uuid:…, adobe:docid:photoshop:…) anywhere; a bare UUID or 32 hex digits with a
        # letter only as an ID field (_id_field). Photoshop lists hundreds of its ancestors' IDs,
        # whose digit runs the detector took for phone and card numbers and keys on 23 of 652 real
        # PDFs; a value of digits alone stays, and so does a UUID under another name (a token).
        META_RE["id"] = re.compile(
            r"(?i)(?<=[>\"'])\s*(?:(?P<scheme>(?:xmp\.[a-z]id|uuid|adobe:docid:[a-z]+):[0-9a-f-]+)"
            r"|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|(?=[0-9]*[a-f])[0-9a-f]{32})\s*(?=[<\"'])"
        )
    return META_RE


def _id_field(text, at):
    """
    Whether the XMP value starting at `at` (just after ">" or a quote) is an identifier field: an
    attribute or element whose name ends in ID (xmpMM:InstanceID, stRef:documentID), or a list item
    (rdf:li, as photoshop:DocumentAncestors holds them). Looked at by hand over a few characters
    back: a pattern for it would backtrack over long runs of name characters.
    """
    if text[at - 1] == ">":
        lt = text.rfind("<", max(0, at - 256), at)
        tag = text[lt + 1 : at - 1].split(None, 1) if lt >= 0 else []
        name = tag[0] if tag else ""
    else:
        i, stop = at - 2, max(-1, at - 66)
        while i > stop and text[i] in " \t\r\n":
            i -= 1
        if i <= stop or text[i] != "=":
            return False
        i -= 1
        while i > stop and text[i] in " \t\r\n":
            i -= 1
        end = i + 1
        while i > stop and (text[i].isalnum() or text[i] in "_.:-"):
            i -= 1
        name = text[i + 1 : end]
    if name.startswith("/"):  # text after a closing tag
        return False
    local = name.rsplit(":", 1)[-1].lower()
    if any(word in local for word in ("secret", "token", "key", "pass")):  # client_secret_id: a secret
        return False
    return local.endswith("id") or local == "li"


def xmp_text(data):
    """An XMP stream as text without identifiers: UTF-16 with no byte order mark loses its NULs."""
    import codecs

    if not data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)) and data.count(b"\0") * 4 > len(data):
        data = data.replace(b"\0", b"")
    text = xfa_text(data, True)
    return _meta_re()["id"].sub(lambda m: "" if m.group("scheme") or _id_field(text, m.start()) else m.group(0), text)


def _filter(d):
    """How a stream with this dictionary is decoded here: "plain", "flate", or None (any other filter)."""
    if b"/Filter" not in d:
        return "plain"
    return "flate" if b"/FlateDecode" in d and b"/DecodeParms" not in d else None


def _decoded(view, how, start, end, budget):
    """A stream's data, up to one byte past budget; None when it is not zlib after all."""
    if how == "plain":
        return bytes(view[start : min(end, start + budget + 1)])
    return _inflate(view, start, end, budget)


XMP_MARKS = (b"<?xpacket", b"xmpmeta", b"xapmeta", b"<rdf:RDF")


def meta_streams(data):
    """
    The decoded data of the object streams and of the metadata streams (/Type /Metadata, /Subtype
    /XML, or a stream some /Metadata entry points to: a catalog's need not be typed), unfiltered or
    FlateDecode, found in the raw bytes; and the bytes outside every stream. A stream this cannot
    decode (encrypted, another filter) is skipped: what it holds is not read. Not a stream whose
    text mentions XMP: page content about XMP read as metadata took coordinates for phone numbers.
    An untyped stream /Metadata names (or one whose object header was not found, when any is
    named) must also start like XMP: an image resource named Metadata is no metadata stream.
    One pass over the file, each stream's data from its keyword to the next endstream, its
    dictionary after the last object header within 64KB before (of its last 64 "obj"), then the
    untyped streams /Metadata names, kept by position only: a file of many streams, or of many
    /Type /Metadata with no stream after, costs no more than its length.
    """
    from array import array

    r = _meta_re()
    view = memoryview(data)
    # Plain arrays, not an object per stream: a file of tiny streams holds hundreds of thousands.
    objstms, metas, total, outside, at = [], [], 0, bytearray(), 0
    untyped = {"num": array("q"), "flate": array("b"), "start": array("q"), "end": array("q")}

    def take(into, how, start, end):
        nonlocal total
        chunk = _decoded(view, how, start, end, MAX_INFLATE - total)
        if chunk is None:
            return
        total += len(chunk)
        if total > MAX_INFLATE:
            raise Refused("too-large")
        into.append(chunk)

    for s in r["stream"].finditer(data):
        if s.start() < at:
            continue
        outside += view[at : s.start()]
        outside += b"\n"
        d, num = data[max(at, s.start() - 65536) : s.start()], None
        k = len(d)
        for _ in range(64):
            k = d.rfind(b"obj", 0, k)
            if k < 0:
                break
            h = r["header"].search(d, max(0, k - 256), k)
            if h:
                # An endobj after it: the header of an earlier object, this stream has none.
                d, num = d[k + 3 :], int(h.group(1))
                if b"endobj" in d:
                    num = None
                break
        d = r["hex"].sub(lambda h: bytes([int(h.group(1), 16)]), d)
        end = data.find(b"endstream", s.end())
        body_end = len(data) if end < 0 else end
        at = len(data) if end < 0 else end + 9
        how = _filter(d)
        if how is None:
            continue
        if r["objstm"].search(d):
            take(objstms, how, s.end(), body_end)
        elif r["metadata"].search(d):
            take(metas, how, s.end(), body_end)
        else:
            for key, value in (("num", -1 if num is None else num), ("flate", how == "flate"), ("start", s.end()), ("end", body_end)):
                untyped[key].append(value)
    outside += view[at:]
    outside = bytes(outside)
    unescape = lambda t: r["hex"].sub(lambda h: bytes([int(h.group(1), 16)]), t) if b"#" in t else t
    targets = {int(m.group(1)) for t in [outside, *objstms] for m in r["target"].finditer(unescape(t))}
    for num, flate, start, end in zip(untyped["num"], untyped["flate"], untyped["start"], untyped["end"]):
        how = "flate" if flate else "plain"
        if (num in targets or (num < 0 and targets)) and _starts_like_xmp(view, how, start, end):
            take(metas, how, start, end)
    return objstms, metas, outside


def _starts_like_xmp(view, how, start, end):
    peek = _decoded(view, how, start, end, 1024)
    return peek is not None and any(mark in peek.replace(b"\0", b"") for mark in XMP_MARKS)


def _inflate(view, start, end, budget):
    """
    A zlib stream in view[start:end], fed in pieces (one call on the whole rest would copy it as
    unused data), up to one byte past budget; None when it is not zlib (encrypted, say).
    """
    import zlib

    z, out, size = zlib.decompressobj(), [], 0
    for pos in range(start, end, 1 << 16):
        try:
            piece = z.decompress(view[pos : min(end, pos + (1 << 16))], budget - size + 1)
        except zlib.error:
            return None
        out.append(piece)
        size += len(piece)
        if size > budget or z.eof:
            break
    return b"".join(out)


def _key_name(key):
    try:
        return key.decode("utf-8")
    except UnicodeDecodeError:
        return key.decode("latin-1")


def doc_meta(doc, data, extras):
    """
    The document information as "key: value" lines, then each metadata stream as XML. PDFium reads
    a key's string or name value (from an object stream or an encrypted file as well; nothing for an
    array or a dictionary) but cannot list the keys: every name outside streams and inside object
    streams is asked for besides the standard ones.
    """
    import pypdfium2.raw as raw

    r = _meta_re()
    objstms, metas, outside = meta_streams(data)
    names = set()
    for t in [outside, *objstms]:
        for m in r["name"].finditer(t):
            names.add(r["hex"].sub(lambda h: bytes([int(h.group(1), 16)]), m.group(1)))
            if len(names) > MAX_NAMES:
                raise Refused("too-large")
    for key in INFO_KEYS + tuple(sorted(names.difference(INFO_KEYS))):
        value = _wide(raw.FPDF_GetMetaText, doc, key)
        if value.strip():
            extras.add(f"{_key_name(key)}: {value}")
    for meta in metas:
        extras.add(xmp_text(meta))


def doc_extras(doc, extras):
    """
    The text of a document outside its pages: bookmark titles and where they go, document-level
    named scripts, the reasons signatures give, the XFA form packets (an XFA form's layout and
    filled-in data, as XML: this PDFium cannot draw XFA, and a hybrid form may keep its data only
    there), and the files it lists as attached. The document information and XMP are read
    apart (doc_meta), when the proxy asks.
    """
    import ctypes

    import pypdfium2.raw as raw

    # Every bookmark at any depth, each once (an outline can loop), or the file is refused.
    seen, todo = set(), [raw.FPDFBookmark_GetFirstChild(doc, None)]
    while todo:
        bm = todo.pop()
        key = ctypes.cast(bm, ctypes.c_void_p).value
        if not key or key in seen:
            continue
        seen.add(key)
        if len(seen) > MAX_BOOKMARKS:
            raise Refused("too-large")
        extras.add(_wide(raw.FPDFBookmark_GetTitle, bm))
        action_target(doc, raw.FPDFBookmark_GetAction(bm), extras)
        todo.append(raw.FPDFBookmark_GetNextSibling(doc, bm))
        todo.append(raw.FPDFBookmark_GetFirstChild(doc, bm))
    for i in range(raw.FPDFDoc_GetJavaScriptActionCount(doc)):
        js = raw.FPDFDoc_GetJavaScriptAction(doc, i)
        if not js:
            continue
        try:
            extras.add(_wide(raw.FPDFJavaScriptAction_GetName, js))
            extras.add(_wide(raw.FPDFJavaScriptAction_GetScript, js))
        finally:
            raw.FPDFDoc_CloseJavaScriptAction(js)
    for i in range(raw.FPDF_GetSignatureCount(doc)):
        sig = raw.FPDF_GetSignatureObject(doc, i)
        if sig:
            extras.add(_wide(raw.FPDFSignatureObj_GetReason, sig))
    drawn = doc.get_formtype() != raw.FORMTYPE_XFA_FULL
    for i in range(raw.FPDF_GetXFAPacketCount(doc)):
        n = ctypes.c_ulong()
        if not raw.FPDF_GetXFAPacketContent(doc, i, None, 0, ctypes.byref(n)) or n.value > MAX_STRING:
            raise Refused("too-large" if n.value > MAX_STRING else "unreadable")
        if n.value:
            buf, got = ctypes.create_string_buffer(n.value), ctypes.c_ulong()
            if not raw.FPDF_GetXFAPacketContent(doc, i, buf, n.value, ctypes.byref(got)) or got.value != n.value:
                raise Refused("unreadable")
            extras.add(xfa_text(buf.raw[: got.value], drawn))
    for i in range(raw.FPDFDoc_GetAttachmentCount(doc)):
        att = raw.FPDFDoc_GetAttachment(doc, i)
        if not att:
            raise Refused("attachment")
        read_attachment(att, extras)


def forms(doc):
    """
    A form environment, made before the page count or any page is read: without one PDFium draws no
    form field at all (not even one with its own appearance) and hands over no field value, so a
    filled-in form would pass as blank. pypdfium2 makes none for a document without an AcroForm
    dictionary, whose widgets PDFium still draws and reads once there is one.
    """
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw

    doc.init_forms()
    if not doc.formenv:
        config = raw.FPDF_FORMFILLINFO(version=2)
        handle = raw.FPDFDOC_InitFormFillEnvironment(doc, config)
        if handle:
            doc.formenv = pdfium.PdfFormEnv(handle, config)


# A page's text layer, laid out in rows (tables come out as OCR lays them out), when it says what
# the page shows: the page is then read whole by OCR with the image detector, which is fast but
# runs a table's narrow headers together; the layer's rows keep the table. Otherwise (no layer,
# glyphs it cannot map, a spot check that reads something else) OCR reads it with the page
# detector, as before. OCR always sees the whole page: a layer that names other characters than
# the glyphs drawn costs the table structure on that page at most, never what the page shows.
# Measurements and limits: docs/binary-inspect.md "텍스트 층".
TAB_GAP = 0.4  # a gap wider than this times the characters' height is a table cell (a tab)
FINE = 16  # character boxes in sixteenths of a render pixel (layer_chars)
# The spot check: the SPOT_RUNS runs holding the most of each kind of character (SPOT_MIN of
# them at least), cut from the render and read: most of each kind's readings SPOT_RATIO alike.
SPOT_RUNS, SPOT_MIN, SPOT_RATIO = 3, 3, 0.6


def base_char(ch):
    """A character without its accents and compatibility forms (é e, ① 1, Ａ A), as the recognition model reads it."""
    import unicodedata

    if ch.isascii() or "가" <= ch <= "힣" or "ㄱ" <= ch <= "ㆎ":
        return ch
    base = unicodedata.normalize("NFKD", ch)
    return base[0] if base and not unicodedata.combining(base[0]) else ch


def char_kind(ch):
    """
    Hangul, ASCII letters, digits, other letters or digits (Hanja, kana, Cyrillic, ...) and
    private-use characters, or None (punctuation, spaces), after base_char.
    """
    import unicodedata

    ch = base_char(ch)
    # Conjoining jamo too: circled and halfwidth jamo (㉠, ﾡ, markers in Korean forms) come to them.
    if "가" <= ch <= "힣" or "ㄱ" <= ch <= "ㆎ" or "ᄀ" <= ch <= "ᇿ":
        return "hangul"
    if ch.isascii():
        return "letters" if ch.isalpha() else "digits" if ch.isdigit() else None
    return "other" if ch.isalnum() or unicodedata.category(ch) == "Co" or ch == "\ufffd" else None


_crops = []


def crop_engine():
    """The recognition model alone, reading a picture as one line (its own engine: RapidOCR keeps options given per call)."""
    if not _crops:
        import onnxruntime
        from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR
        from rapidocr.utils.download_file import DownloadFileException

        onnxruntime.disable_telemetry_events()
        try:
            engine = RapidOCR(params={
                "Global.use_det": False,
                "Global.use_cls": False,
                "Global.log_level": "error",
                "Rec.ocr_version": OCRVersion.PPOCRV5,
                "Rec.lang_type": LangRec.KOREAN,
                "Rec.model_type": ModelType.MOBILE,
            })
            engine._load_rec_model()
        except (DownloadFileException, FileNotFoundError) as e:
            raise models_missing("crops", e)
        _crops.append(engine)
    return _crops[0]


def layer_clean(textpage):
    """Characters, and none PDFium could not map to Unicode (no ToUnicode, an encoding it does not know)."""
    import pypdfium2.raw as raw

    n = raw.FPDFText_CountChars(textpage.raw)
    return n > 0 and not any(raw.FPDFText_HasUnicodeMapError(textpage.raw, i) == 1 for i in range(n))


def layer_chars(page, textpage, width, height):
    """
    The text layer's characters (not those PDFium adds, nor line breaks) with their boxes on a
    width x height render of the page, as (left, top, right, bottom, character): in the render's
    orientation, a rotated page's included.
    """
    import ctypes

    import pypdfium2.raw as raw

    tp = textpage.raw
    rect, dx, dy = raw.FS_RECTF(), ctypes.c_int(), ctypes.c_int()
    out = []
    for i in range(raw.FPDFText_CountChars(tp)):
        cp = raw.FPDFText_GetUnicode(tp, i)
        if raw.FPDFText_IsGenerated(tp, i) == 1 or cp in (0, 0x0A, 0x0D) or cp >= 0x110000:
            continue
        if not raw.FPDFText_GetLooseCharBox(tp, i, ctypes.byref(rect)):
            continue
        # PDFium maps to whole device pixels: mapped on a render FINE times larger and divided back,
        # so the gap between two letters of small text does not round up to a space.
        xs, ys = [], []
        for x, y in ((rect.left, rect.top), (rect.right, rect.bottom)):
            raw.FPDF_PageToDevice(page.raw, 0, 0, width * FINE, height * FINE, 0, x, y, ctypes.byref(dx), ctypes.byref(dy))
            xs.append(dx.value / FINE)
            ys.append(dy.value / FINE)
        if max(ys) > min(ys):
            out.append((min(xs), min(ys), max(xs), max(ys), chr(cp)))
    return out


def layer_rows(chars):
    """
    The characters laid out as rows lays out OCR's pieces: those whose vertical centres are close
    form a row, left to right; a gap wider than TAB_GAP times their height is a tab, a narrower
    one (over a tenth of it) a space. The text layer's own order keeps a table's cells apart.
    """
    items = sorted(((c[1] + c[3]) / 2, c[3] - c[1], c) for c in chars if not c[4].isspace())
    rows = []
    for it in items:
        if rows and abs(rows[-1][-1][0] - it[0]) < min(rows[-1][-1][1], it[1]) * 0.5:
            rows[-1].append(it)
        else:
            rows.append([it])
    lines = []
    for row in rows:
        text, prev = [], None
        for _, h, c in sorted(row, key=lambda it: it[2][0]):
            if prev is not None:
                gap, size = c[0] - prev[0][2], min(prev[1], h)
                text.append("\t" if gap > TAB_GAP * size else " " if gap > 0.1 * size else "")
            text.append(c[4])
            prev = (c, h)
        lines.append("".join(text))
    return "\n".join(lines)


def layer_runs(chars):
    """
    Runs in the text layer's order: characters on one row with no gap between them wider than
    TAB_GAP times their height (a space's width more around a space), each with its text and box.
    """
    runs, cur = [], None
    for c in chars:
        h = c[3] - c[1]
        if cur:
            box = cur["box"]
            same_row = abs((box[1] + box[3]) / 2 - (c[1] + c[3]) / 2) < h * 0.5
            room = TAB_GAP * h + (h if c[4].isspace() or cur["text"][-1].isspace() else 0)
            if same_row and 0 <= c[0] - box[2] < room:
                cur["text"] += c[4]
                cur["box"] = [min(box[0], c[0]), min(box[1], c[1]), max(box[2], c[2]), max(box[3], c[3])]
                continue
        cur = {"text": c[4], "box": list(c[:4])}
        runs.append(cur)
    return runs


def layer_matches(chars, arr):
    """
    Whether the text layer says what the page shows, by a sample of its runs cut from the render
    and read: a ToUnicode map naming other characters than the glyphs drawn passes PDFium's check.
    Each kind of character (char_kind) on its own, the kinds the layer names: a map can be wrong
    for one font only (Hangul broken, Latin fine; digits sent to private-use characters), and fonts
    do not tell them apart (Chrome splits Hangul over a subset font every few syllables). Other
    letters fail (the recognition model reads Korean and Latin only): a page with a run of three
    of them, real Hanja or a map gone wrong, is read with the page detector. A kind that no run on the render holds
    SPOT_MIN of is not checked; False when no kind can be.
    """
    import difflib

    import numpy as np

    H, W = arr.shape[:2]
    # The characters char_kind counts, private-use ones included: dropped, a run whose Hangul the
    # map sent there compares only its Latin part, and passes.
    norm = lambda t: "".join(base_char(ch) for ch in t.translate(DASHES).casefold() if char_kind(ch))
    # Runs on the render only: text placed off the page or outside the crop box is not drawn (the
    # layer reads it, OCR could not), and a run partly off it is not counted either.
    drawn = [r for r in layer_runs(chars) if r["box"][0] >= 0 and r["box"][1] >= 0 and r["box"][2] <= W and r["box"][3] <= H]
    totals, sample = {}, []
    for r in drawn:
        r["kinds"] = {}
        for ch in r["text"]:
            kind = char_kind(ch)
            if kind:
                r["kinds"][kind] = r["kinds"].get(kind, 0) + 1
                totals[kind] = totals.get(kind, 0) + 1
    for kind, total in totals.items():
        if total < SPOT_MIN:
            continue
        # The runs holding the most of that kind: a short run's crop reads unreliably.
        long = sorted((r for r in drawn if r["kinds"].get(kind, 0) >= SPOT_MIN), key=lambda r: -r["kinds"][kind])
        # Scattered (page and list numbers, short abbreviations in Korean documents): left
        # unchecked. A map gone wrong for them costs this page's table structure at most.
        if long:
            sample.append((kind, long[:SPOT_RUNS]))
    if not sample:
        return False
    engine, read = crop_engine(), {}

    def alike(r, kind):
        """The run's characters of that kind against those read in its crop (each run read once)."""
        if id(r) not in read:
            x0, y0 = (int(v) for v in r["box"][:2])
            x1, y1 = (int(v) + 1 for v in r["box"][2:])
            # A pixel round the run: the loose box already spans the line's height, and a wider
            # margin takes in parts of the lines above and below (a quarter of the height made
            # small grey text read as nothing on real pages).
            crop = np.ascontiguousarray(arr[max(0, y0 - 1):min(H, y1 + 1), max(0, x0 - 1):min(W, x1 + 1)])
            txts = getattr(engine(crop), "txts", None) if crop.shape[0] > 1 and crop.shape[1] > 1 else None
            read[id(r)] = "".join(txts or ())
        only = lambda t: "".join(ch for ch in norm(t) if char_kind(ch) == kind)
        return difflib.SequenceMatcher(None, only(r["text"]), only(read[id(r)])).ratio() >= SPOT_RATIO

    # Most of each kind's runs alike (a run can read poorly for its look alone); a map gone wrong
    # for a kind reads nothing alike in any of them. Compared kind by kind: a line mostly Latin
    # would pass on its Latin letters with its Hangul sent elsewhere by the map.
    return all(sum(alike(r, kind) for r in runs) * 2 > len(runs) for kind, runs in sample)


def layer_text(page, textpage, image):
    """The text layer laid out in rows when it can be trusted for the page (image: its render), else None."""
    import numpy as np

    if not layer_clean(textpage):
        return None
    arr = np.asarray(image.convert("RGB"))
    chars = layer_chars(page, textpage, arr.shape[1], arr.shape[0])
    return layer_rows(chars) if chars and layer_matches(chars, arr) else None


# Pictures (scans, screenshots) covering this share of a page or more are read with the page
# detector even when the layer is trusted: the layer's rows keep the layer's own tables, not a
# table in a picture, and the image detector runs its narrow headers together (a scan with a
# stamp line of text lost its account and insurance numbers). Logos and icons stay under it.
PICTURE_SHARE = 0.05


def picture_share(page):
    """
    The share of the page's crop box (what renders) that pictures cover: image objects, form
    XObjects holding one, and annotations whose appearance holds one (a stamp: their rectangle),
    by their bounds in user space clipped to the box. Overlaps count twice, which only errs towards
    the page detector. Not counted: an image inside a pattern fill or a Type3 glyph.
    """
    import ctypes

    import pypdfium2.raw as raw

    cl, cb, cr, ct = page.get_cropbox()
    box = (cr - cl) * (ct - cb)
    if box <= 0:
        return 0.0
    left, bottom, right, top = (ctypes.c_float() for _ in range(4))

    def holds_picture(count, get, holder):
        for i in range(count(holder)):
            child = get(holder, i)
            kind = raw.FPDFPageObj_GetType(child)
            if kind == raw.FPDF_PAGEOBJ_IMAGE or (kind == raw.FPDF_PAGEOBJ_FORM and holds_picture(raw.FPDFFormObj_CountObjects, raw.FPDFFormObj_GetObject, child)):
                return True
        return False

    def covered(l, b, r, t):
        return max(0.0, min(cr, r) - max(cl, l)) * max(0.0, min(ct, t) - max(cb, b))

    area = 0.0
    for i in range(raw.FPDFPage_CountObjects(page.raw)):
        obj = raw.FPDFPage_GetObject(page.raw, i)
        kind = raw.FPDFPageObj_GetType(obj)
        if kind != raw.FPDF_PAGEOBJ_IMAGE and not (kind == raw.FPDF_PAGEOBJ_FORM and holds_picture(raw.FPDFFormObj_CountObjects, raw.FPDFFormObj_GetObject, obj)):
            continue
        if not raw.FPDFPageObj_GetBounds(obj, ctypes.byref(left), ctypes.byref(bottom), ctypes.byref(right), ctypes.byref(top)):
            return 1.0  # bounds unknown: as if it covered the page
        area += covered(left.value, bottom.value, right.value, top.value)
    rect = raw.FS_RECTF()
    for i in range(raw.FPDFPage_GetAnnotCount(page.raw)):
        annot = raw.FPDFPage_GetAnnot(page.raw, i)
        if not annot:
            continue
        try:
            if holds_picture(raw.FPDFAnnot_GetObjectCount, raw.FPDFAnnot_GetObject, annot) and raw.FPDFAnnot_GetRect(annot, ctypes.byref(rect)):
                area += covered(min(rect.left, rect.right), min(rect.bottom, rect.top), max(rect.left, rect.right), max(rect.bottom, rect.top))
        finally:
            raw.FPDFPage_CloseAnnot(annot)
    return area / box


def read_pdf(data, qr, meta=False):
    import pypdfium2 as pdfium

    try:
        doc = pdfium.PdfDocument(data)
    except pdfium.PdfiumError as e:
        # PDFium's codes: 4 a password is needed, 5 an encryption it does not support.
        encrypted = getattr(e, "err_code", None) in (4, 5) or "password" in str(e).lower()
        raise Refused("encrypted" if encrypted else "unreadable")
    try:
        forms(doc)
        if len(doc) > MAX_PAGES:
            raise Refused("too-many-pages")
        parts, extras = [], Extras()
        # First, so an attachment that cannot be read refuses the file before any page is read.
        doc_extras(doc, extras)
        if meta:
            doc_meta(doc, data, extras)
        for page in doc:
            # The whole text layer, not just what falls inside the crop box: text placed outside it
            # is not shown (nor in the render below) but stays in the file that goes out.
            textpage = page.get_textpage()
            parts.append(textpage.get_text_range())
            page_extras(doc, page, extras)
            w, h = page.get_size()
            scale = RENDER_SCALE
            if w * h * scale * scale > MAX_PIXELS:
                scale = (MAX_PIXELS / (w * h)) ** 0.5
                if scale < MIN_SCALE:
                    raise Refused("too-large")
            image = page.render(scale=scale).to_pil()
            rows = layer_text(page, textpage, image)
            if rows is not None:
                parts.append(rows)
            fast = rows is not None and picture_share(page) < PICTURE_SHARE
            parts.append(ocr(image, qr, IMAGE_DET if fast else PAGE_DET))
        # After the pages, each on lines of its own: a field's or a note's text stays apart from page text.
        parts.append("\n".join(extras.parts))
        return "\n\f\n".join(parts)
    finally:
        doc.close()


IMAGE_TYPES = ("image/png", "image/jpeg", "image/gif", "image/webp")


def file_request(req):
    """
    The type, bytes and meta flag of a file request. Checked before the OCR check (warm_up), which
    loads every model: data that is not base64, or a type this reads neither as an image nor as a
    PDF, is refused without them.
    """
    try:
        data = base64.b64decode(req["data"], validate=True)
    except Exception:
        raise Refused("bad-request")
    kind = req.get("type")
    if kind != "application/pdf" and kind not in IMAGE_TYPES:
        raise Refused("unsupported-type")
    return kind, data, req.get("meta") is True


def handle(file):
    """
    The reply for one file (file_request): its text, for an image where its upright reading's pieces
    sit (spans), and the QR codes decoded in it when there are any.
    """
    kind, data, meta = file
    qr = []
    if kind == "application/pdf":
        out = {"text": read_pdf(data, qr, meta)}
    else:
        placed = {}
        out = {"text": read_image(data, qr, placed), **placed}
    if qr:
        out["qr"] = qr
    return out


def sandbox_problem():
    """
    What the sandbox (src/sandbox.ts) should block but does not, checked before any file is read:
    "network" (a connection to the proxy's own port, or a route out), "write" (a new file in the venv or the home
    folder), "read" (TRUSTBUTMASK_SANDBOX_PROBE, a JSON list: the repository's package.json and the
    folders with secrets, the vault's among them), or None. Only when started by the
    proxy (TRUSTBUTMASK_SANDBOX=1); npm run inspector-setup starts it outside one to fetch the models.
    """
    env = os.environ
    if env.get("TRUSTBUTMASK_SANDBOX") != "1":
        return None
    port, probe = env.get("TRUSTBUTMASK_SANDBOX_PORT", ""), env.get("TRUSTBUTMASK_SANDBOX_PROBE", "")
    if not port.isdigit() or not probe:
        return "config"
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(2)
    try:
        s.connect(("127.0.0.1", int(port)))
        return "network"
    except OSError:
        pass
    finally:
        s.close()
    # A route out: connecting a UDP socket sends nothing, it only picks the route (none in the
    # sandbox). The address is TEST-NET-1 (RFC 5737), built from its bytes.
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect((socket.inet_ntoa(bytes([192, 0, 2, 1])), 9))
        return "network"
    except OSError:
        pass
    finally:
        s.close()
    for folder in (sys.prefix, env.get("HOME", "")):
        if not folder:
            continue
        path = os.path.join(folder, f".trustbutmask-sandbox-check-{os.getpid()}")
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except OSError:
            continue
        os.close(fd)
        try:
            os.unlink(path)
        except OSError:
            pass
        return "write"
    try:
        probes = json.loads(probe)
    except ValueError:
        return "config"
    if not isinstance(probes, list) or not probes or not all(isinstance(p, str) for p in probes):
        return "config"
    for path in probes:
        # A folder listed, a file opened: either must fail (denied, or not there inside).
        try:
            if os.path.isdir(path):
                os.listdir(path)
            else:
                open(path, "rb").close()
            return "read"
        except OSError:
            pass
    return None


def reply(obj):
    # ASCII only: stdout is written in the locale's encoding (EUC-KR, Latin-1 under some setups),
    # and the proxy reads UTF-8. Escaped, Korean text arrives intact whatever the locale.
    sys.stdout.write(json.dumps(obj, ensure_ascii=True) + "\n")
    sys.stdout.flush()


def main():
    problem = sandbox_problem()
    if problem:
        print(f"inspector: the sandbox does not block {problem}: no file is read", file=sys.stderr, flush=True)
    # Whether the models are loaded and read the check line (warm_up): before the first answer,
    # ping or file, since the proxy sends a file to a process started again without a ping.
    checked = False
    for line in sys.stdin:
        try:
            req = json.loads(line)
            rid = req["id"]
        except Exception:
            reply({"id": -1, "error": "bad-request"})
            continue
        if problem:
            # As for a package missing: the proxy counts files as failed and starts it again later.
            reply({"id": rid, "error": "unavailable"})
            sys.exit(3)
        try:
            file = None if req.get("ping") else file_request(req)
            if not checked:
                if not warm_up():
                    # As for a package missing: the proxy counts files as failed and starts it
                    # again later, and npm run inspector-setup shows this line.
                    print("inspector: OCR did not read its check line: no file is read", file=sys.stderr, flush=True)
                    reply({"id": rid, "error": "unavailable"})
                    sys.exit(3)
                checked = True
            reply({"id": rid, "ready": True} if file is None else {"id": rid, **handle(file)})
        except Refused as e:
            reply({"id": rid, "error": str(e)})
        except ImportError as e:  # a package missing from the venv (a setup cut short): set up again
            print(f"inspector: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            reply({"id": rid, "error": "unavailable"})
            # Exits so the next try is a fresh interpreter: a native module half loaded here (a
            # setup still writing files) cannot be unloaded, and would need a proxy restart.
            sys.exit(3)
        except Exception as e:  # the reason stays in this process's stderr (the proxy log), the code goes back
            # By name only: a message can quote what the file holds (a PDF's keys and strings in a
            # parser's error, text read from it), and the log is pasted into bug reports.
            print(f"inspector: {type(e).__name__}", file=sys.stderr, flush=True)
            reply({"id": rid, "error": "internal"})


if __name__ == "__main__":
    main()
