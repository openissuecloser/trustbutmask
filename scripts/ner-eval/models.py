"""Model runners for the measurement (docs/pii-models.md). Each runner takes a text and returns
spans [{"s", "e", "label", "raw", "score"}] with label PERSON / ADDRESS (other labels dropped), or
with run.py --kinds the kinds of KIND_MAP and X_<label>.

Kinds:
  onnx   token classification in ONNX: windows of tokens, argmax per token, BIO/BIOES decoding
  torch  the same with a transformers model (models published as safetensors only)
  gliner GLiNER with the labels "person" and "address" (--kinds: KIND_LABELS)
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
    "gliner": ("gliner", "onnx/model_quint8.onnx"),
    "tamarillo": ("onnx", "onnx/model_quantized.onnx"),
    "hikma": ("onnx", "onnx/int8/model_quantized.onnx"),
    "bardsai": ("onnx", "onnx/model_quantized.onnx"),
    "gravitee": ("onnx", "model.quant.onnx"),
    "gliner-multi": ("gliner", ""),
    "thaki-ko": ("torch", ""),
    "seongyeon-ko": ("torch", ""),
    "kpfbert-kdpii": ("torch", ""),
    "llm-redact": ("onnx", "model_int8.onnx"),
    "ax-ko": ("onnx", "model_fp16.onnx"),
    "mozilla": ("onnx", "onnx/model_quantized.onnx"),
    "piily": ("onnx", "onnx/model_int8.onnx"),
    "openmed-ml": ("torch", ""),
    "privaite": ("onnx", "onnx/model_int8.onnx"),
    "sentinel": ("torch", ""),
    "cbx-secrets": ("head", ""),  # encoder + one linear head, labels in secrets_config.json
    "openmed-msc": ("torch", ""),
    "openmed-sc-small": ("torch", ""),
    "kavach": ("gen", ""),
    "kiji": ("onnx", "model_quantized.onnx"),  # labels in label_mappings.json; its CRF layer is not applied (argmax)
}

# A model label (without its B-/I-/E-/S- prefix) to PERSON or ADDRESS. Matched on the upper-cased
# label. Components of a name or an address (first name, street, city) are merged afterwards.
PERSON_RE = re.compile(r"^(?:PER|PERSON|PS|PS_NAME|NAME|FULL_?NAME|PRIVATE_PERSON|FIRST_?NAME|LAST_?NAME|GIVEN_?NAME|SURNAME|MIDDLE_?NAME|GIVENNAME\d?|PERSON_NAME|이름|성명)$")
ADDRESS_RE = re.compile(r"^(?:ADDRESS|ADDR|PRIVATE_ADDRESS|STREET(?:_?ADDRESS)?|STREET_?NAME|BUILDING_?(?:NUM(?:BER)?|NAME)?|CITY|STATE|SECONDARY_?ADDRESS|COUNTY|주소|LC_ADDRESS|AD|ADDRESS_\w+)$")
PREFIX_RE = re.compile(r"^([BIESUL])[-_](.+)$")


# run.py --kinds: the kinds other than names and addresses (kinds.py). A model label maps to one
# of them; any other label that is not a name or an address is kept as X_<label>, so a value the
# model flagged under another name (a customer number as ID_NUMBER) still shows. ID is the
# numbers an organization gives a person (customer, employee, patient record); PLATE is the plate
# only. Case, insurance and policy numbers and a VIN stay X_: P3 holds no gold for them.
KINDS = False
KIND_MAP = {
    "SECRET": ("PASSWORD_SECRET", "PASSWORD", "PASS", "PASSWD", "SECRET", "AUTH_SECRET", "API_KEY", "APIKEY", "AUTH_TOKEN", "ACCESS_TOKEN", "TOKEN", "PRIVATE_KEY", "PIN", "DATABASE_URI", "CREDENTIAL", "CREDENTIALS",
               "API_KEY_OTHER", "API_KEY_TOKEN", "CLOUD_ACCESS_KEY", "CODE_HOST_TOKEN", "IM_BOT_TOKEN", "SESSION_TOKEN", "PIN_OR_CODE", "SECRET_IN_CONTEXT", "SECURITYTOKEN",
               "JWT_TOKEN", "SESSION_SECRET", "WEBHOOK_SECRET", "DATABASE_CREDENTIAL", "CLOUD_CREDENTIAL", "CERTIFICATE_SECRET", "ENCRYPTION_KEY", "GENERIC_SECRET"),
    "HANDLE": ("USERNAME", "USER_NAME", "PERSONAL_HANDLE", "CONTACT_HANDLE", "PERSON_ALIAS", "NICKNAME", "HANDLE", "USER_ID", "ONLINE_ID", "ACCOUNT_NAME", "PS_ID", "PS_NICKNAME"),
    "PLATE": ("LICENSE_PLATE", "VEHICLE_ID", "VEHICLE_IDENTIFIER", "US_LICENSE_PLATE", "VEHICLE_PLATE", "VEHICLE_NUMBER", "KR_VEHICLE_PLATE", "PLATE_NUM", "QT_PLATE_NUMBER", "LICENSEPLATENUM"),
    "BIRTH": ("DATE_OF_BIRTH", "DOB", "DATEOFBIRTH", "BIRTH_DATE", "BIRTHDATE", "DT_BIRTH"),
    "AGE": ("AGE", "QT_AGE"),
    "ID": ("CUSTOMER_ID", "EMPLOYEE_ID", "MEDICAL_ID", "MEDICAL_RECORD_NUMBER", "ACCOUNT_ID", "ACCOUNT_IDENTIFIER", "PERSON_IDENTIFIER",
           "MEDICAL_RECORD_ID", "STUDENT_ID", "EMPLOYEE_STUDENT_ID", "HEALTH_ID", "MEMBER_ID", "ID_IN_CONTEXT", "GENERIC_ID", "RECORD_ID", "SUBSCRIBER_ID", "UNIQUE_ID"),
}
KIND_OF = {raw: kind for kind, raws in KIND_MAP.items() for raw in raws}


def canon(raw):
    u = raw.upper()
    if KINDS:
        if u in KIND_OF:
            return KIND_OF[u]
        return None if PERSON_RE.match(u) or ADDRESS_RE.match(u) else "X_" + u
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
        # over a comma ("..., 101동 1203호"). The other kinds join like a name (a plate "12가 3456").
        joiner = r"[\s,-]*" if sp["label"] == "ADDRESS" else r"[ \t]?"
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
    lm = folder / "label_mappings.json"  # kiji: one head per task
    if lm.exists():
        return {int(k): v for k, v in json.loads(lm.read_text())["pii"]["id2label"].items()}
    for fname, key in (("tags.json", "tags"), ("oznake.json", "oznake"), ("secrets_config.json", "tags")):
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


class HeadRunner(TorchRunner):
    """An encoder saved as backbone.* with one linear head.* (cbx-secrets): built from config.json
    and the weights, with no code from the model's repository."""

    def __init__(self, name, threads=4, window=512, overlap=64):
        import torch
        from safetensors.torch import load_file
        from transformers import AutoConfig, AutoModel, AutoTokenizer

        torch.set_num_threads(threads)
        folder = MODELS_DIR / name
        self.torch = torch
        self.hf = AutoTokenizer.from_pretrained(folder)
        state = load_file(str(folder / "model.safetensors"))
        self.backbone = AutoModel.from_config(AutoConfig.from_pretrained(folder)).eval()
        missing, unexpected = self.backbone.load_state_dict({k[9:]: v for k, v in state.items() if k.startswith("backbone.")}, strict=False)
        if unexpected or [k for k in missing if "rotary" not in k]:
            raise SystemExit(f"{name}: weights do not match ({len(missing)} missing, {len(unexpected)} unexpected)")
        self.head = torch.nn.Linear(state["head.weight"].shape[1], state["head.weight"].shape[0])
        self.head.load_state_dict({"weight": state["head.weight"], "bias": state["head.bias"]})
        self.labels = labels_of(folder)
        both = self.hf("a", add_special_tokens=True)["input_ids"]
        mid = self.hf("a", add_special_tokens=False)["input_ids"]
        k = both.index(mid[0]) if mid and mid[0] in both else 0
        specials = (both[:k], both[k + len(mid):])
        self.win = Windowed(None, window - len(specials[0]) - len(specials[1]), overlap, specials)
        self.win.encode = self.encode

    def run(self, ids):
        with self.torch.no_grad():
            t = self.torch.tensor([ids])
            h = self.backbone(input_ids=t, attention_mask=self.torch.ones_like(t)).last_hidden_state
            return self.head(h)[0].float().numpy()


class GenRunner:
    """A generative extractor (Kavach): the prompt of its model card, word windows of the card's
    defaults (120 words, 25 overlapping), greedy decoding, a JSON array of {label, text} back. Each
    value is located again in its window (every occurrence, so a short value such as an age also
    marks the same digits elsewhere in the window); a value not found is counted in `unlocatable`
    (the model wrote something that is not in the text; run.py keeps it in meta.json)."""

    WINDOW, OVERLAP = 120, 25

    def __init__(self, name, threads=4):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        torch.set_num_threads(threads)
        folder = MODELS_DIR / name
        self.torch = torch
        self.tok = AutoTokenizer.from_pretrained(folder)
        self.model = AutoModelForCausalLM.from_pretrained(folder, dtype=torch.float32).eval()
        cfg = json.loads((folder / "pii_config.json").read_text())
        labels = cfg.get("labels") or cfg.get("LABELS")
        if not labels:
            raise SystemExit(f"{name}: no labels in pii_config.json")
        self.instruction = (
            "Extract all personal data (PII/PHI/PCI) from the text.\n"
            "Labels: " + ", ".join(labels) + "\n"
            'Return ONLY a JSON array of objects {"label": ..., "text": ...}. Copy each value EXACTLY as it appears in the '
            "text (same characters, spacing and spelling; for spoken values copy from the first to the last spoken token). "
            "List each distinct (label, value) pair once, in order of first appearance. "
            "If the text contains no personal data, return []."
        )
        self.unlocatable = 0

    def windows(self, text):
        words = [m.span() for m in re.finditer(r"\S+", text)]
        if len(words) <= self.WINDOW:
            yield 0, len(text)
            return
        i = 0
        while i < len(words):
            j = min(len(words), i + self.WINDOW)
            yield words[i][0], words[j - 1][1]
            if j == len(words):
                break
            i = j - self.OVERLAP

    def generate(self, chunk):
        msgs = [{"role": "user", "content": f"{self.instruction}\n\nText:\n<<<\n{chunk}\n>>>"}]
        prompt = self.tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
        ids = self.tok(prompt, return_tensors="pt", add_special_tokens=False)
        with self.torch.no_grad():
            out = self.model.generate(**ids, max_new_tokens=768, do_sample=False)
        raw = self.tok.decode(out[0][ids["input_ids"].shape[1]:], skip_special_tokens=True)
        try:
            items = json.loads(raw[raw.find("["): raw.rfind("]") + 1])
        except ValueError:
            return []
        return [x for x in items if isinstance(x, dict) and isinstance(x.get("text"), str) and isinstance(x.get("label"), str)]

    def __call__(self, text):
        spans = []
        for a, b in self.windows(text):
            chunk = text[a:b]
            for item in self.generate(chunk):
                lab = canon(item["label"])
                v = item["text"]
                if not lab or not v.strip():
                    continue
                at = chunk.find(v)
                if at < 0:
                    self.unlocatable += 1
                while at >= 0:
                    spans.append({"s": a + at, "e": a + at + len(v), "label": lab, "raw": item["label"], "score": 1.0})
                    at = chunk.find(v, at + 1)
        uniq = {(sp["s"], sp["e"], sp["label"]): sp for sp in spans}
        return merge(list(uniq.values()), text)


class GlinerRunner:
    # zero-shot label -> kind
    LABELS = {"person": "PERSON", "address": "ADDRESS"}
    KIND_LABELS = {
        "password": "SECRET", "api key": "SECRET", "access token": "SECRET", "secret": "SECRET",
        "username": "HANDLE", "nickname": "HANDLE", "license plate number": "PLATE", "date of birth": "BIRTH",
        "age": "AGE", "customer id": "ID", "employee id": "ID", "patient id": "ID",
    }

    def __init__(self, name, threads=4, chunk=1200):
        import torch
        from gliner import GLiNER

        torch.set_num_threads(threads)
        folder = MODELS_DIR / name
        onnx = SPECS[name][1]
        if onnx:
            self.model = GLiNER.from_pretrained(str(folder), load_onnx_model=True, onnx_model_file=onnx, load_tokenizer=True, local_files_only=True)
        else:  # torch weights; the tokenizer comes from the encoder folder (fetch.py ENCODERS)
            self.model = GLiNER.from_pretrained(str(folder), local_files_only=True)
        self.labels = self.KIND_LABELS if KINDS else self.LABELS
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
            for ent in self.model.predict_entities(text[at:end], list(self.labels), threshold=0.5):
                lab = self.labels[ent["label"]]
                spans.append({"s": at + ent["start"], "e": at + ent["end"], "label": lab, "raw": ent["label"], "score": float(ent["score"])})
            at = end
        return merge(spans, text)


def load(name, threads=4):
    kind = SPECS[name][0]
    return {"onnx": OnnxRunner, "torch": TorchRunner, "gliner": GlinerRunner, "head": HeadRunner, "gen": GenRunner}[kind](name, threads)
