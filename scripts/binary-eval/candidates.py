# binary-eval helper for OCR engines tried beside the one the proxy ships (docs/binary-inspect.md
# "다른 엔진 다시 비교", set up as "다시 재기" there tells). They run only when named with
# --engine. The same protocol as ocr_helper.py: one JSON request per stdin line, one JSON
# reply per stdout line, models loaded once.
#   request: {"id":1,"mode":"<engine>","path":"..."}
#   reply:   {"id":1,"text":"...","ms":12.3} or {"id":1,"error":"..."}
# Every engine's lines go through what inspector/inspector.py does to PP-OCR's, so the scores can be
# set beside the shipped engine's: lines scored under 0.5 are dropped (where the engine gives a
# score), boxes on one row are joined with a tab left to right, and the dashes read in place of a
# hyphen become "-". scripts/binary-eval/engines.ts adds the tidied text (tidyOcr) as it does for the
# inspector engine.
#
# argv[1] is the folder that holds each engine's models (.cache/binary-eval/cand/models). Each
# engine runs in its own venv, as its packages pin different versions; engines.ts starts this file
# once per venv and asks it only for the modes that venv can serve. Set up by hand (measurement
# only, none of this is a project dependency); the commands are in docs/binary-inspect.md.
#   paddle5-ko-m          .cache/binary-eval/py: PP-OCRv5 mobile detection + Korean PP-OCRv5
#                         recognition, what the proxy reads images with (without its quarter-turn
#                         reading and transparency handling)
#   ko6-small, ko6-tiny   the same detection + a Korean recognizer fine-tuned from PP-OCRv6
#                         (models/ko6-small, models/ko6-tiny: model.onnx and inference.yml)
#   v6-medium             PP-OCRv6 medium detection + recognition (no Korean)
#   myna                  cand/myna: myna-ocr, models/myna
#   indra                 cand/indra: indra-ocr without its math reader, models/indra
#   pleias                cand/pleias: the pleias_ocr package and onnx/ folder of its model
#                         repository, models/pleias
#   ocria                 cand/liteparse: LiteParse with OCRia-nano, models/ocria
#   easyocr               cand/easyocr: EasyOCR, Korean + English, models/easyocr
#   glm-ocr               cand/mlx: GLM-OCR (a 0.9B vision-language model) on mlx-vlm, Apple
#                         silicon only, models/glm-ocr. It gives text without boxes, taken as is.
#   paddlevl              cand/mlx: PaddleOCR-VL (a 0.9B vision-language model) on mlx-vlm, Apple
#                         silicon only, models/paddlevl, asked for plain text ("OCR:"), taken as is
#   paddlevl-spot         the same model asked for text with boxes ("Spotting:"), joined into rows
#                         as the others; it gives no scores. Default pixel budget, without the
#                         larger budget and 2x upscaling the model card advises for it
# torch (easyocr) and Metal (glm-ocr, paddlevl) do not start inside the Claude Code sandbox.
# An image is decoded with Pillow to RGB first; an engine that only takes a path gets it as a PNG in
# a temporary file (the time includes writing it).

import json
import os
import re
import sys
import tempfile
import time

# ONNX Runtime's usage telemetry off before the library loads, as inspector/inspector.py does.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"

MODELS = os.path.abspath(sys.argv[1])
DASHES = str.maketrans({c: "-" for c in "‐‑‒–—―−﹘﹣－"})
KEEP_SCORE = 0.5
THREADS = 4

_engines = {}


def rows(items):
    """(x0, y0, x1, y1, text) boxes as text: as ocr_helper.py's rows."""
    its = sorted((((y0 + y1) / 2, y1 - y0, x0, txt) for x0, y0, x1, y1, txt in items), key=lambda it: it[0])
    out = []
    for it in its:
        if out and abs(out[-1][-1][0] - it[0]) < min(out[-1][-1][1], it[1]) * 0.5:
            out[-1].append(it)
        else:
            out.append([it])
    return "\n".join("\t".join(it[3] for it in sorted(r, key=lambda it: it[2])) for r in out)


def rgb(path):
    from PIL import Image

    with Image.open(path) as im:
        return im.convert("RGB")


class as_png:
    """The image as an RGB PNG file, for an engine that reads paths."""

    def __init__(self, path):
        self.image = rgb(path)

    def __enter__(self):
        fd, self.path = tempfile.mkstemp(suffix=".png")
        with os.fdopen(fd, "wb") as f:
            self.image.save(f, format="PNG")
        return self.path

    def __exit__(self, *exc):
        os.unlink(self.path)


def rapid(name):
    import onnxruntime

    onnxruntime.disable_telemetry_events()
    from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR

    params = {"Global.use_cls": False, "Global.log_level": "error", "Global.text_score": 0.0}
    if name == "v6-medium":
        params.update({"Det.ocr_version": OCRVersion.PPOCRV6, "Det.model_type": ModelType.MEDIUM,
                       "Rec.ocr_version": OCRVersion.PPOCRV6, "Rec.model_type": ModelType.MEDIUM})
    else:
        params.update({"Det.ocr_version": OCRVersion.PPOCRV5, "Det.model_type": ModelType.MOBILE,
                       "Rec.ocr_version": OCRVersion.PPOCRV5, "Rec.lang_type": LangRec.KOREAN, "Rec.model_type": ModelType.MOBILE})
        if name != "paddle5-ko-m":
            folder = os.path.join(MODELS, name)
            keys = os.path.join(folder, "keys.txt")
            if not os.path.exists(keys):
                import yaml

                with open(os.path.join(folder, "inference.yml"), encoding="utf-8") as f:
                    chars = yaml.safe_load(f)["PostProcess"]["character_dict"]
                with open(keys, "w", encoding="utf-8") as f:
                    f.write("\n".join(chars) + "\n")
            params.update({"Rec.model_path": os.path.join(folder, "model.onnx"), "Rec.rec_keys_path": keys})
    engine = RapidOCR(params=params)

    def read(path):
        import numpy as np

        res = engine(np.array(rgb(path)))
        if res.boxes is None or res.txts is None:
            return []
        out = []
        for box, txt, score in zip(res.boxes.tolist(), res.txts, res.scores):
            xs, ys = [p[0] for p in box], [p[1] for p in box]
            out.append((min(xs), min(ys), max(xs), max(ys), txt, score))
        return out

    return read


def myna(_name):
    from myna_ocr import Converter

    conv = Converter(os.path.join(MODELS, "myna"), threads=THREADS)

    def read(path):
        with as_png(path) as png:
            return [(*map(float, s.box), s.text, s.conf) for _i, page in conv.convert(png) for s in page.segs]

    return read


def indra(_name):
    os.environ["INDRA_OCR_MODEL_DIR"] = os.path.join(MODELS, "indra")
    import indra_ocr

    conv = indra_ocr.load(threads=THREADS, math=False)

    def read(path):
        with as_png(path) as png:
            return [(*map(float, ln.box), ln.text, ln.conf) for _i, page in conv.convert(png) for ln in page.lines]

    return read


def pleias(_name):
    folder = os.path.join(MODELS, "pleias")
    sys.path.insert(0, folder)
    from pleias_ocr import PleiasOCR

    ocr = PleiasOCR(os.path.join(folder, "onnx"), threads=THREADS, device="cpu")

    def read(path):
        out = []
        with as_png(path) as png:
            for el in ocr.predict_file(png, include_furniture=True)["json"]["elements"]:
                # A table's text is in its cells, any other element's in its lines. No scores.
                for part in el.get("cells") or el.get("lines") or []:
                    if part.get("bbox") and part.get("text"):
                        out.append((*map(float, part["bbox"]), part["text"], None))
        return out

    return read


def ocria(_name):
    os.environ["LITEPARSE_MODEL_DIR"] = os.path.join(MODELS, "ocria")
    from liteparse import LiteParse

    parser = LiteParse(ocr_backend="ocria-nano", output_format="json", quiet=True, keep_headers_footers=True)

    def read(path):
        out = []
        with as_png(path) as png:
            for page in parser.parse(png).pages:
                for it in page.text_items:
                    out.append((it.x, it.y, it.x + it.width, it.y + it.height, it.text, getattr(it, "confidence", None)))
        return out

    return read


def easy(_name):
    import easyocr

    folder = os.path.join(MODELS, "easyocr")
    reader = easyocr.Reader(["ko", "en"], gpu=False, model_storage_directory=folder, user_network_directory=folder, verbose=False)

    def read(path):
        import numpy as np

        out = []
        for box, txt, score in reader.readtext(np.array(rgb(path))):
            xs, ys = [float(p[0]) for p in box], [float(p[1]) for p in box]
            out.append((min(xs), min(ys), max(xs), max(ys), txt, float(score)))
        return out

    return read


def glm(_name):
    from mlx_vlm import generate, load
    from mlx_vlm.prompt_utils import apply_chat_template

    model, processor = load(os.path.join(MODELS, "glm-ocr"))
    prompt = apply_chat_template(processor, model.config, "Text Recognition:", num_images=1)

    def read(path):
        with as_png(path) as png:
            return generate(model, processor, prompt, image=[png], max_tokens=4096, temperature=0.0, verbose=False).text

    return read


_LOC = re.compile(r"<\|LOC_(\d+)\|>")
_SPOT = re.compile(r"((?:(?!<\|LOC_).)*?)((?:<\|LOC_\d+\|>){8})")


_paddlevl_model = []


def paddlevl(name):
    from mlx_vlm import generate, load
    from mlx_vlm.prompt_utils import apply_chat_template

    # Both modes share one copy of the model (about 1 GB).
    if not _paddlevl_model:
        _paddlevl_model.append(load(os.path.join(MODELS, "paddlevl")))
    model, processor = _paddlevl_model[0]
    spot = name == "paddlevl-spot"
    prompt = apply_chat_template(processor, model.config, "Spotting:" if spot else "OCR:", num_images=1)

    def read(path):
        with as_png(path) as png:
            text = generate(model, processor, prompt, image=[png], max_tokens=4096, temperature=0.0, verbose=False).text
        if not spot:
            return text
        # Each text is followed by its four corners as <|LOC_n|> pairs on a 0-1000 scale, one text
        # per line as a rule; texts run together on one line are taken one by one all the same.
        out = []
        for line in text.splitlines():
            for m in _SPOT.finditer(line):
                txt = m.group(1).strip()
                locs = [int(n) for n in _LOC.findall(m.group(2))]
                if not txt:
                    continue
                xs, ys = locs[0::2], locs[1::2]
                out.append((min(xs), min(ys), max(xs), max(ys), txt, None))
        return out

    return read


LOADERS = {"paddle5-ko-m": rapid, "ko6-small": rapid, "ko6-tiny": rapid, "v6-medium": rapid,
           "myna": myna, "indra": indra, "pleias": pleias, "ocria": ocria, "easyocr": easy, "glm-ocr": glm,
           "paddlevl": paddlevl, "paddlevl-spot": paddlevl}


def handle(req):
    mode = req["mode"]
    if mode not in LOADERS:
        raise ValueError("unknown mode")
    if mode not in _engines:
        _engines[mode] = LOADERS[mode](mode)
    lines = _engines[mode](req["path"])
    if isinstance(lines, str):  # an engine without boxes
        return lines.translate(DASHES)
    kept = [it[:5] for it in lines if it[4] and (it[5] is None or it[5] >= KEEP_SCORE)]
    return rows(kept).translate(DASHES)


def main():
    for line in sys.stdin:
        try:
            req = json.loads(line)
        except ValueError:
            print(json.dumps({"id": -1, "error": "bad request"}), flush=True)
            continue
        t0 = time.perf_counter()
        try:
            text = handle(req)
            print(json.dumps({"id": req["id"], "text": text, "ms": (time.perf_counter() - t0) * 1000}), flush=True)
        except Exception as e:  # report and keep serving
            print(json.dumps({"id": req.get("id", -1), "error": f"{type(e).__name__}: {e}"}), flush=True)


if __name__ == "__main__":
    main()
