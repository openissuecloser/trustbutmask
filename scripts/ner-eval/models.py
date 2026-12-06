"""Model runners for the measurement (docs/pii-models.md). Each runner takes a text and returns
spans [{"s", "e", "label", "raw", "score"}] with label PERSON / ADDRESS (other labels dropped).

Kinds:
  onnx   token classification in ONNX: windows of tokens, argmax per token, BIO/BIOES decoding
  torch  the same with a transformers model (models published as safetensors only)
  gliner GLiNER with the labels "person" and "address"
"""
import json
import re
from pathlib import Path

import numpy as np

MODELS_DIR = Path(__file__).resolve().parents[2] / ".cache" / "ner-eval" / "models"

# name -> (kind, model file under the model folder)
SPECS = {
    "veil": ("onnx", "model.int8.onnx"),
    "veil-small": ("onnx", "model.fp32.onnx"),
    "atonlee": ("onnx", "onnx/model_int8.onnx"),
    "locon": ("onnx", "model_int8w8.onnx"),
    "cheez": ("onnx", "onnx/model_quantized.onnx"),
    "pii-tracer": ("onnx", "pii-tracer/model_int8.onnx"),
    "opf": ("onnx", "onnx/model_q4.onnx"),
    "bccard": ("onnx", "model_quantized.onnx"),
    "horizon": ("onnx", "onnx/model_quantized.onnx"),
    "newmean": ("onnx", "onnx/model_q4.onnx"),
    "nym-small": ("onnx", "int8/model_int8.onnx"),
    "nym": ("onnx", "int8/model_int8.onnx"),
    "horizon-base": ("onnx", "onnx/model_quantized.onnx"),
    "yalen": ("onnx", "model_quantized.onnx"),
    "bastion": ("onnx", "onnx/model_quantized.onnx"),
    "e5-ko": ("torch", ""),
    "e5-ko-int8": ("onnx", "onnx/model_int8.onnx"),  # e5-ko exported to ONNX and quantized here (not published)
    "pf-ko": ("torch", ""),
    "xlmr-enko": ("torch", ""),
    "openmed-ko": ("torch", ""),
    "gliner": ("gliner", ""),
}

# A model label (without its B-/I-/E-/S- prefix) to PERSON or ADDRESS. Matched on the upper-cased
# label. Components of a name or an address (first name, street, city) are merged afterwards.
PERSON_RE = re.compile(r"^(?:PER|PERSON|PS|PS_NAME|NAME|FULL_?NAME|PRIVATE_PERSON|FIRST_?NAME|LAST_?NAME|GIVEN_?NAME|SURNAME|MIDDLE_?NAME|GIVENNAME\d?|PERSON_NAME|이름|성명)$")
ADDRESS_RE = re.compile(r"^(?:ADDRESS|ADDR|PRIVATE_ADDRESS|STREET(?:_?ADDRESS)?|STREET_?NAME|BUILDING_?(?:NUM(?:BER)?|NAME)?|CITY|STATE|SECONDARY_?ADDRESS|COUNTY|주소|LC_ADDRESS|AD|ADDRESS_\w+)$")
PREFIX_RE = re.compile(r"^([BIESUL])[-_](.+)$")


def canon(raw):
    u = raw.upper()
    if PERSON_RE.match(u):
        return "PERSON"
    if ADDRESS_RE.match(u):
        return "ADDRESS"
    return None


def split_tag(tag):
    m = PREFIX_RE.match(tag)
    if m:
        return m.group(1), m.group(2)
    return ("O", None) if tag in ("O", "o", "") else ("I", tag)


# run.py --no-merge turns joining off: KDPII marks a place and an address next to it as two spans,
# and the published veil figures score them apart.
MERGE = True


def merge(spans, text):
    """Join spans of the same label that only a space, comma or hyphen separates (first + last name,
    the parts of an address), then drop whitespace at the edges."""
    out = []
    for sp in sorted(spans, key=lambda x: x["s"]):
        if not MERGE:
            out.append(dict(sp))
            continue
        # A name joins over spaces only ("Sarah Hayes, Yejin Choi" are two people); an address also
        # over a comma ("..., 101동 1203호").
        joiner = r"[ \t]?" if sp["label"] == "PERSON" else r"[\s,-]*"
        if out and out[-1]["label"] == sp["label"] and sp["s"] - out[-1]["e"] <= 2 and re.fullmatch(joiner, text[out[-1]["e"]:sp["s"]]):
            prev = out[-1]
            prev["score"] = min(prev["score"], sp["score"])
            prev["e"] = max(prev["e"], sp["e"])
            prev["raw"] = prev["raw"] if prev["raw"] == sp["raw"] else prev["raw"] + "+" + sp["raw"]
            continue
        out.append(dict(sp))
    for sp in out:
        while sp["s"] < sp["e"] and text[sp["s"]].isspace():
            sp["s"] += 1
        while sp["e"] > sp["s"] and text[sp["e"] - 1].isspace():
            sp["e"] -= 1
    return [sp for sp in out if sp["e"] > sp["s"]]


def decode(tags, probs, offsets, text):
    """Token tags (BIO/BIOES/IO) with char offsets to spans of PERSON / ADDRESS."""
    spans, cur = [], None
    for tag, p, (s, e) in zip(tags, probs, offsets):
        if e <= s:
            continue
        pre, ent = split_tag(tag)
        lab = canon(ent) if ent else None
        if lab is None:
            if cur:
                spans.append(cur)
            cur = None
            continue
        start_new = pre in ("B", "S", "U") or cur is None or cur["raw"] != ent
        if start_new:
            if cur:
                spans.append(cur)
            cur = {"s": s, "e": e, "label": lab, "raw": ent, "score": float(p)}
        else:
            cur["e"] = e
            cur["score"] = min(cur["score"], float(p))
        if pre in ("E", "S", "U", "L"):
            spans.append(cur)
            cur = None
    if cur:
        spans.append(cur)
    return merge(spans, text)


def viterbi(probs, labels):
    """Best tag path under BIOES rules (O/E/S may be followed by O/B/S; B/I by I/E of the same
    entity; a path starts with O/B/S and ends with O/E/S). The OpenAI Privacy Filter family decodes
    this way (its calibration biases are all zero)."""
    k = probs.shape[1]
    parts = [split_tag(labels[i]) for i in range(k)]
    closed = np.array([p[0] in ("O", "E", "S") for p in parts])
    opens = np.array([p[0] in ("O", "B", "S") for p in parts])
    trans = np.full((k, k), -np.inf)
    for a, (pa, ea) in enumerate(parts):
        for b, (pb, eb) in enumerate(parts):
            if closed[a] and opens[b]:
                trans[a, b] = 0
            elif pa in ("B", "I") and pb in ("I", "E") and ea == eb:
                trans[a, b] = 0
    logp = np.log(np.clip(probs, 1e-12, 1))
    dp = np.where(opens, logp[0], -np.inf)
    back = np.zeros((len(probs), k), dtype=np.int32)
    for t in range(1, len(probs)):
        cand = dp[:, None] + trans
        back[t] = cand.argmax(0)
        dp = cand.max(0) + logp[t]
    dp = np.where(closed, dp, -np.inf)
    path = [int(dp.argmax())]
    for t in range(len(probs) - 1, 0, -1):
        path.append(int(back[t, path[-1]]))
    return path[::-1]


def tags_from(probs, labels):
    """Tag ids per token: Viterbi for BIOES label sets, argmax otherwise."""
    if any(v.startswith(("E-", "S-")) for v in labels.values()):
        path = viterbi(probs, labels)
    else:
        path = [int(i) for i in probs.argmax(-1)]
    return path, [float(probs[t, i]) for t, i in enumerate(path)]


def labels_of(folder):
    cfg = folder / "config.json"
    if cfg.exists():
        c = json.loads(cfg.read_text())
        if "id2label" in c:
            return {int(k): v for k, v in c["id2label"].items()}
    for fname, key in (("tags.json", "tags"), ("oznake.json", "oznake")):
        f = folder / fname
        if f.exists():
            t = json.loads(f.read_text())
            return dict(enumerate(t[key] if isinstance(t, dict) else t))
    raise SystemExit(f"no labels in {folder}")


def softmax(x):
    x = x - x.max(-1, keepdims=True)
    e = np.exp(x)
    return e / e.sum(-1, keepdims=True)


class Windowed:
    """Shared windowing: encode the whole text once, run windows of `size` tokens overlapping by
    `overlap`, keep for each token the prediction of the window where it sits farthest from an edge."""

    def __init__(self, tokenizer, size, overlap, specials):
        self.tok, self.size, self.overlap = tokenizer, size, overlap
        self.cls, self.sep = specials

    def windows(self, n):
        step = self.size - self.overlap
        starts = list(range(0, max(1, n - self.overlap), step)) or [0]
        return [(a, min(n, a + self.size)) for a in starts]

    def predict(self, text, run):
        """Per token: the probability row of the window where the token sits farthest from an edge."""
        ids, offsets = self.encode(text)
        n = len(ids)
        if n == 0:
            return None
        rows, margins = [None] * n, [-1] * n
        for a, b in self.windows(n):
            logits = run(self.cls + ids[a:b] + self.sep)
            pr = softmax(logits[len(self.cls): len(self.cls) + (b - a)])
            for i in range(b - a):
                j = a + i
                margin = min(i, b - a - 1 - i) if (a > 0 or b < n) else n
                if margin > margins[j]:
                    rows[j], margins[j] = pr[i], margin
        return np.stack(rows), offsets

    def encode(self, text):
        enc = self.tok.encode(text, add_special_tokens=False)
        return list(enc.ids), list(enc.offsets)


class OnnxRunner:
    def __init__(self, name, threads=4, window=512, overlap=64):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        folder = MODELS_DIR / name
        path = folder / SPECS[name][1]
        tokfile = path.parent / "tokenizer.json" if (path.parent / "tokenizer.json").exists() else folder / "tokenizer.json"
        self.tok = Tokenizer.from_file(str(tokfile))
        self.tok.no_truncation()
        self.tok.no_padding()
        self.labels = labels_of(path.parent if any((path.parent / f).exists() for f in ("config.json", "oznake.json")) else folder)
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads
        so.inter_op_num_threads = 1
        so.log_severity_level = 3
        self.sess = ort.InferenceSession(str(path), so, providers=["CPUExecutionProvider"])
        self.inputs = [i.name for i in self.sess.get_inputs()]
        both = self.tok.encode("a", add_special_tokens=True).ids
        mid = self.tok.encode("a", add_special_tokens=False).ids
        k = both.index(mid[0]) if mid and mid[0] in both else 0
        specials = (both[:k], both[k + len(mid):])
        cfg = folder / "config.json"
        maxpos = json.loads(cfg.read_text()).get("max_position_embeddings", 512) if cfg.exists() else 512
        size = min(window, maxpos) - len(specials[0]) - len(specials[1]) - (2 if maxpos <= 514 else 0)
        self.win = Windowed(self.tok, size, overlap, specials)

    def run(self, ids):
        arr = np.array([ids], dtype=np.int64)
        feed = {}
        for name in self.inputs:
            if name == "input_ids":
                feed[name] = arr
            elif name == "attention_mask":
                feed[name] = np.ones_like(arr)
            elif name == "token_type_ids":
                feed[name] = np.zeros_like(arr)
            elif name == "position_ids":
                feed[name] = np.arange(arr.shape[1], dtype=np.int64)[None, :]
            else:
                raise SystemExit(f"unknown input {name}")
        return self.sess.run(None, feed)[0][0]

    def __call__(self, text):
        out = self.win.predict(text, self.run)
        if out is None:
            return []
        probs, offsets = out
        path, prob = tags_from(probs, self.labels)
        return decode([self.labels[a] for a in path], prob, offsets, text)


class TorchRunner:
    def __init__(self, name, threads=4, window=512, overlap=64):
        import torch
        from transformers import AutoModelForTokenClassification, AutoTokenizer

        torch.set_num_threads(threads)
        folder = MODELS_DIR / name
        self.torch = torch
        self.hf = AutoTokenizer.from_pretrained(folder)
        self.model = AutoModelForTokenClassification.from_pretrained(folder, trust_remote_code=True).eval()
        self.labels = {int(k): v for k, v in self.model.config.id2label.items()}
        both = self.hf("a", add_special_tokens=True)["input_ids"]
        mid = self.hf("a", add_special_tokens=False)["input_ids"]
        k = both.index(mid[0]) if mid and mid[0] in both else 0
        specials = (both[:k], both[k + len(mid):])
        maxpos = getattr(self.model.config, "max_position_embeddings", 512)
        size = min(window, maxpos) - len(specials[0]) - len(specials[1]) - (2 if maxpos <= 514 else 0)
        self.win = Windowed(None, size, overlap, specials)
        self.win.encode = self.encode

    def encode(self, text):
        enc = self.hf(text, add_special_tokens=False, return_offsets_mapping=True)
        return enc["input_ids"], enc["offset_mapping"]

    def run(self, ids):
        with self.torch.no_grad():
            t = self.torch.tensor([ids])
            return self.model(input_ids=t, attention_mask=self.torch.ones_like(t)).logits[0].float().numpy()

    def __call__(self, text):
        out = self.win.predict(text, self.run)
        if out is None:
            return []
        probs, offsets = out
        path, prob = tags_from(probs, self.labels)
        return decode([self.labels[a] for a in path], prob, offsets, text)


class GlinerRunner:
    LABELS = ["person", "address"]

    def __init__(self, name, threads=4, chunk=1200):
        import torch
        from gliner import GLiNER

        torch.set_num_threads(threads)
        folder = MODELS_DIR / name
        self.model = GLiNER.from_pretrained(str(folder), load_onnx_model=True, onnx_model_file="onnx/model_quint8.onnx", load_tokenizer=True, local_files_only=True)
        self.chunk = chunk

    def __call__(self, text):
        spans = []
        at = 0
        while at < len(text):
            end = min(len(text), at + self.chunk)
            if end < len(text):
                nl = max(text.rfind("\n", at + self.chunk // 2, end), text.rfind(" ", at + self.chunk // 2, end))
                if nl > at:
                    end = nl + 1
            for ent in self.model.predict_entities(text[at:end], self.LABELS, threshold=0.5):
                lab = "PERSON" if ent["label"] == "person" else "ADDRESS"
                spans.append({"s": at + ent["start"], "e": at + ent["end"], "label": lab, "raw": ent["label"], "score": float(ent["score"])})
            at = end
        return merge(spans, text)


def load(name, threads=4):
    kind = SPECS[name][0]
    return {"onnx": OnnxRunner, "torch": TorchRunner, "gliner": GlinerRunner}[kind](name, threads)
