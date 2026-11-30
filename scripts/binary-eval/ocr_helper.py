# binary-eval engine helper in Python: RapidOCR (PP-OCR models on ONNX Runtime) for images and
# PDFium (pypdfium2) for PDF text and page rendering. Runs as a long-lived process like
# vision.swift: one JSON request per stdin line, one JSON reply per stdout line, models loaded once.
#   request: {"id":1,"mode":"paddle5-ko"|"paddle6"|"pdfium-text"|"pdfium-ocr","path":"..."}
#   reply:   {"id":1,"text":"...","ms":12.3} or {"id":1,"error":"..."}
# OCR rows are built as in vision.swift: boxes whose vertical centres are close form one row,
# joined with a tab left to right.
# Set up by hand (measurement only, not a project dependency):
#   uv venv --python 3.12 .cache/binary-eval/py
#   VIRTUAL_ENV=.cache/binary-eval/py uv pip install pypdfium2 rapidocr onnxruntime
# The first use of each model downloads it (RapidOCR checks its SHA-256).

import json
import os
import sys
import time

# ONNX Runtime's usage telemetry off before the library loads, as inspector/inspector.py does.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"

import numpy as np

_engines = {}


def ocr_engine(name):
    if name not in _engines:
        import onnxruntime

        onnxruntime.disable_telemetry_events()
        from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR

        common = {"Global.use_cls": False, "Global.log_level": "error"}
        if name == "paddle5-ko":
            params = {**common, "Det.ocr_version": OCRVersion.PPOCRV5, "Det.model_type": ModelType.SERVER,
                      "Rec.ocr_version": OCRVersion.PPOCRV5, "Rec.lang_type": LangRec.KOREAN, "Rec.model_type": ModelType.MOBILE}
        elif name == "paddle6":
            params = {**common, "Det.ocr_version": OCRVersion.PPOCRV6, "Det.model_type": ModelType.MEDIUM,
                      "Rec.ocr_version": OCRVersion.PPOCRV6, "Rec.model_type": ModelType.MEDIUM}
        else:
            raise ValueError("unknown OCR engine")
        _engines[name] = RapidOCR(params=params)
    return _engines[name]


def rows(boxes, txts):
    items = []
    for box, txt in zip(boxes, txts):
        ys = [p[1] for p in box]
        xs = [p[0] for p in box]
        items.append(((min(ys) + max(ys)) / 2, max(ys) - min(ys), min(xs), txt, max(xs)))
    items.sort(key=lambda it: it[0])
    out = []
    for it in items:
        if out and abs(out[-1][-1][0] - it[0]) < min(out[-1][-1][1], it[1]) * 0.5:
            out[-1].append(it)
        else:
            out.append([it])
    return "\n".join(join_row(sorted(r, key=lambda it: it[2])) for r in out)


def join_row(row):
    # Pieces of one row are always joined with a tab. Joining narrow gaps with a space was tried
    # and measured worse: in a spreadsheet the narrow columns (id, name) merged, the row no longer
    # lined up with its header, and table.ts lost the keyed columns. The cost is a tab inside a
    # value an engine split in two (a codename with a space), which the scoring ignores.
    return "\t".join(it[3] for it in row)


def ocr(name, image):
    res = ocr_engine(name)(image)
    if res.boxes is None or res.txts is None:
        return ""
    return rows(res.boxes.tolist(), list(res.txts))


def pdf_pages(path):
    import pypdfium2 as pdfium

    return pdfium.PdfDocument(path)


def handle(req):
    mode, path = req["mode"], req["path"]
    if mode in ("paddle5-ko", "paddle6"):
        from PIL import Image

        with Image.open(path) as im:
            return ocr(mode, np.array(im.convert("RGB")))
    if mode == "pdfium-text":
        doc = pdf_pages(path)
        return "\n\f\n".join(page.get_textpage().get_text_bounded() for page in doc)
    if mode == "pdfium-ocr":
        doc = pdf_pages(path)
        return "\n\f\n".join(ocr("paddle5-ko", np.array(page.render(scale=2).to_pil().convert("RGB"))) for page in doc)
    raise ValueError("unknown mode")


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
