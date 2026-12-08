# The detection model for shadow mode (docs/model-shadow.md, src/shadow.ts): finds where a text seems to
# hold a person's name, an address or an organization's name (or, for a model set up for them, a
# secret or an internal number), for the proxy to show as candidates after the request has gone out. It
# masks nothing and decides nothing: the proxy filters the spans and the user judges them.
# A token-classification model in ONNX (default: veil-pii-ko-small-3, set up by npm run shadow-setup:
# src/shadow-models.ts), read with ONNX Runtime and the tokenizers package, nothing else. Decoded as
# the measurement did (scripts/ner-eval/models.py): Viterbi over BIOES tags, spans closed at E-/S-,
# spans of one kind joined (a first and last name or the parts of an organization's name over one
# space or tab, the parts of an address over spaces, commas and hyphens, at most 2 characters), the
# lowest token probability as the score.
#
# The model folder (TRUSTBUTMASK_SHADOW_MODEL) holds model.onnx, tokenizer.json and config.json
# (id2label; the tags whose type is one of the kinds kept are kept, anything else is dropped). The
# kinds kept are TRUSTBUTMASK_SHADOW_KINDS, comma-separated (default name,address,org): a second model
# run for secrets and internal numbers keeps secret,id only, the first one's kinds being its own.
#
# One JSON request per stdin line (read as UTF-8 bytes, whatever the locale), one JSON reply per
# stdout line (ASCII), in order:
#   {"id":0,"ping":true}            -> {"id":0,"ready":true}   (model loaded)
#   {"id":1,"text":"..."}           -> {"id":1,"spans":[{"s":3,"e":6,"score":0.98,"kind":"name"}, ...]}
#                                  or {"id":1,"error":"<code>"}
# kind is "name", "address", "org", "secret" or "id". Offsets are in UTF-16 code units, as JavaScript counts. Error codes: bad-request, too-large
# (more than MAX_CHARS), models-missing (also answers the ping), unavailable (a package missing,
# or a sandbox that does not block what it must; also answers the ping), internal.
# The proxy runs it in the same sandbox as inspector.py (src/sandbox.ts, with the model folder
# readable): no network, no writes, no reads in the home folder. The text never leaves this
# process, and nothing of it is logged (errors by name only).

import importlib.util
import json
import math
import os
import re
import sys

os.environ["ORT_DISABLE_TELEMETRY"] = "1"
# inspector.py's start-up check and reply, loaded by path: putting inspector/ on sys.path would let
# a file there shadow a standard module.
_spec = importlib.util.spec_from_file_location("trustbutmask_inspector", os.path.join(os.path.dirname(os.path.abspath(__file__)), "inspector.py"))
_inspector = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_inspector)  # stdlib only at its top level
reply, sandbox_problem = _inspector.reply, _inspector.sandbox_problem

MAX_CHARS = 200_000  # one string; the proxy keeps its own queue budget below this
OVERLAP = 64
PERSON = re.compile(r"^(?:PER|PERSON|PS|PS_NAME|NAME|FULL_?NAME|PRIVATE_PERSON|FIRST_?NAME|LAST_?NAME|GIVEN_?NAME|SURNAME|MIDDLE_?NAME|GIVENNAME\d?|PERSON_NAME|이름|성명)$")
# The measurement's tag names (scripts/ner-eval/models.py PERSON_RE, ADDRESS_RE), so a model it measured reads the same here.
ADDRESS = re.compile(r"^(?:ADDRESS|ADDR|PRIVATE_ADDRESS|STREET(?:_?ADDRESS)?|STREET_?NAME|BUILDING_?(?:NUM(?:BER)?|NAME)?|CITY|STATE|SECONDARY_?ADDRESS|COUNTY|주소|LC_ADDRESS|AD|ADDRESS_\w+)$")
# An organization's name: veil-small's ORGANIZATION, and the short forms other models use.
ORG = re.compile(r"^(?:ORG|ORGANIZATION|ORGANISATION|OG|COMPANY|조직|기관)$")
# A secret and an internal number (a customer's, an employee's, a patient's): the measurement's
# SECRET and ID tag names (scripts/ner-eval/models.py KIND_MAP).
SECRET = re.compile(r"^(?:PASSWORD_SECRET|PASSWORD|PASS|PASSWD|SECRET|AUTH_SECRET|API_KEY|APIKEY|AUTH_TOKEN|ACCESS_TOKEN|TOKEN|PRIVATE_KEY|PIN|DATABASE_URI|CREDENTIALS?"
                    r"|API_KEY_OTHER|API_KEY_TOKEN|CLOUD_ACCESS_KEY|CODE_HOST_TOKEN|IM_BOT_TOKEN|SESSION_TOKEN|PIN_OR_CODE|SECRET_IN_CONTEXT|SECURITYTOKEN"
                    r"|JWT_TOKEN|SESSION_SECRET|WEBHOOK_SECRET|DATABASE_CREDENTIAL|CLOUD_CREDENTIAL|CERTIFICATE_SECRET|ENCRYPTION_KEY|GENERIC_SECRET)$")
ID = re.compile(r"^(?:CUSTOMER_ID|EMPLOYEE_ID|MEDICAL_ID|MEDICAL_RECORD_NUMBER|ACCOUNT_ID|ACCOUNT_IDENTIFIER|PERSON_IDENTIFIER"
                r"|MEDICAL_RECORD_ID|STUDENT_ID|EMPLOYEE_STUDENT_ID|HEALTH_ID|MEMBER_ID|ID_IN_CONTEXT|GENERIC_ID|RECORD_ID|SUBSCRIBER_ID|UNIQUE_ID)$")
ALL_KINDS = ("name", "address", "org", "secret", "id")
_kinds = [k.strip() for k in os.environ.get("TRUSTBUTMASK_SHADOW_KINDS", "name,address,org").split(",") if k.strip()]
KINDS = frozenset(k for k in _kinds if k in ALL_KINDS) or frozenset(("name", "address", "org"))
PREFIX = re.compile(r"^([BIESUL])[-_](.+)$")


class Refused(Exception):
    pass


def split_tag(tag):
    m = PREFIX.match(tag)
    if m:
        return m.group(1), m.group(2)
    return ("O", None) if tag in ("O", "o", "") else ("I", tag)


def kind_of(ent):
    """The kind a tag's type is kept as ("name", "address", "org", "secret", "id"), or None (dropped:
    another type, or a kind not in KINDS)."""
    if not ent:
        return None
    up = ent.upper()
    k = ("name" if PERSON.match(up) else "address" if ADDRESS.match(up) else "org" if ORG.match(up)
         else "secret" if SECRET.match(up) else "id" if ID.match(up) else None)
    return k if k in KINDS else None


def spans_from(tags, scores, offsets, text):
    """Token tags with code point offsets to spans [start, end, score, kind] (models.py decode +
    merge, the kinds kept only): a span opens at B-/S- or a change of type and closes at E-/S-;
    spans of one kind at most 2 characters apart are joined, addresses over spaces, commas and
    hyphens ("..., 101동 1203호"), the other kinds over one space or tab ("Gh,Ij" are two people);
    edges trimmed of white space."""
    spans, cur = [], None
    for tag, p, (s, e) in zip(tags, scores, offsets):
        if e <= s:
            continue
        pre, ent = split_tag(tag)
        if not kind_of(ent):
            if cur:
                spans.append(cur)
            cur = None
            continue
        if pre in ("B", "S", "U") or cur is None or cur[3] != ent:
            if cur:
                spans.append(cur)
            cur = [s, e, p, ent]
        else:
            cur[1], cur[2] = e, min(cur[2], p)
        if pre in ("E", "S", "U", "L"):
            spans.append(cur)
            cur = None
    if cur:
        spans.append(cur)
    out = []
    for s, e, p, ent in sorted(spans):
        k = kind_of(ent)
        # Secrets and numbers never hold white space: two side by side (two id columns) stay two.
        joiner = r"[\s,-]*" if k == "address" else "" if k in ("secret", "id") else r"[ \t]?"
        if out and out[-1][3] == k and s - out[-1][1] <= 2 and re.fullmatch(joiner, text[out[-1][1]:s]):
            out[-1][1], out[-1][2] = max(out[-1][1], e), min(out[-1][2], p)
            continue
        out.append([s, e, p, k])
    for sp in out:
        while sp[0] < sp[1] and text[sp[0]].isspace():
            sp[0] += 1
        while sp[1] > sp[0] and text[sp[1] - 1].isspace():
            sp[1] -= 1
    return [sp for sp in out if sp[1] > sp[0] and math.isfinite(sp[2])]


def utf16(text):
    """Code point offset -> UTF-16 offset (JavaScript's), for text with characters past U+FFFF."""
    out, n = [0], 0
    for ch in text:
        n += 2 if ord(ch) > 0xFFFF else 1
        out.append(n)
    return out


def windows(n, size):
    """Token windows of `size` overlapping by OVERLAP, placed as the measurement placed them
    (models.py Windowed): its figures (docs/pii-models.md) hold for long texts too only this way."""
    step = size - OVERLAP
    starts = list(range(0, max(1, n - OVERLAP), step)) or [0]
    return [(a, min(n, a + size)) for a in starts]


_model = {}
_refused = []  # a model folder refused once stays refused: not loaded again for every text


def load():
    if _model:
        return _model
    if _refused:
        raise Refused(_refused[0])
    folder = os.environ.get("TRUSTBUTMASK_SHADOW_MODEL", "")
    paths = {n: os.path.join(folder, n) for n in ("model.onnx", "tokenizer.json", "config.json")}
    # Files not there yet: looked for again next time (set up while the proxy runs).
    if not folder or not all(os.path.isfile(p) for p in paths.values()):
        raise Refused("models-missing")
    try:
        return _load(paths)
    except Refused as e:
        _refused.append(str(e))
        raise


def _load(paths):
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer

    try:
        ort.disable_telemetry_events()
    except AttributeError:
        pass
    with open(paths["config.json"], encoding="utf-8") as f:
        config = json.load(f)
    try:
        labels = {int(k): v for k, v in config["id2label"].items()}
    except (KeyError, TypeError, ValueError, AttributeError):
        labels = {}
    if not labels or sorted(labels) != list(range(len(labels))) or not all(isinstance(v, str) for v in labels.values()):
        print("shadow: config.json has no usable id2label", file=sys.stderr, flush=True)
        raise Refused("models-missing")
    tok = Tokenizer.from_file(paths["tokenizer.json"])
    tok.no_truncation()
    tok.no_padding()
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    so.inter_op_num_threads = 1
    so.log_severity_level = 3
    sess = ort.InferenceSession(paths["model.onnx"], so, providers=["CPUExecutionProvider"])
    inputs = [i.name for i in sess.get_inputs()]
    if not set(inputs) <= {"input_ids", "attention_mask", "token_type_ids"}:
        print("shadow: the model takes inputs this program does not give", file=sys.stderr, flush=True)
        raise Refused("models-missing")
    both = tok.encode("a", add_special_tokens=True).ids
    mid = tok.encode("a", add_special_tokens=False).ids
    k = both.index(mid[0]) if mid and mid[0] in both else 0
    cls, sep = both[:k], both[k + len(mid):]
    # As models.py: the positions the model has, less its special tokens, less RoBERTa's padding offset.
    maxpos = config.get("max_position_embeddings", 512)
    size = min(512, maxpos) - len(cls) - len(sep) - (2 if maxpos <= 514 else 0)
    width = sess.get_outputs()[0].shape[-1]
    if size <= OVERLAP or (isinstance(width, int) and width != len(labels)):
        print("shadow: the model's window or labels do not fit this program", file=sys.stderr, flush=True)
        raise Refused("models-missing")
    bioes = any(v.startswith(("E-", "S-")) for v in labels.values())
    _model.update(np=np, tok=tok, sess=sess, inputs=inputs, cls=cls, sep=sep, size=size, labels=labels, bioes=bioes, trans=transitions(np, labels) if bioes else None)
    return _model


def transitions(np, labels):
    """Allowed tag pairs under BIOES rules (models.py viterbi): O/E/S then O/B/S; B/I then I/E of the same type."""
    k = len(labels)
    parts = [split_tag(labels[i]) for i in range(k)]
    closed = np.array([p[0] in ("O", "E", "S") for p in parts])
    opens = np.array([p[0] in ("O", "B", "S") for p in parts])
    trans = np.full((k, k), -np.inf)
    for a, (pa, ea) in enumerate(parts):
        for b, (pb, eb) in enumerate(parts):
            if (closed[a] and opens[b]) or (pa in ("B", "I") and pb in ("I", "E") and ea == eb):
                trans[a, b] = 0
    return trans, closed, opens


def viterbi(np, probs, rules):
    trans, closed, opens = rules
    logp = np.log(np.clip(probs, 1e-12, 1))
    dp = np.where(opens, logp[0], -np.inf)
    back = np.zeros((len(probs), len(opens)), dtype=np.int32)
    for t in range(1, len(probs)):
        cand = dp[:, None] + trans
        back[t] = cand.argmax(0)
        dp = cand.max(0) + logp[t]
    dp = np.where(closed, dp, -np.inf)
    path = [int(dp.argmax())]
    for t in range(len(probs) - 1, 0, -1):
        path.append(int(back[t, path[-1]]))
    return path[::-1]


def run(m, ids):
    np = m["np"]
    arr = np.array([m["cls"] + ids + m["sep"]], dtype=np.int64)
    feed = {"input_ids": arr, "attention_mask": np.ones_like(arr), "token_type_ids": np.zeros_like(arr)}
    logits = m["sess"].run(None, {k: feed[k] for k in m["inputs"]})[0][0][len(m["cls"]): len(m["cls"]) + len(ids)]
    e = np.exp(logits - logits.max(-1, keepdims=True))
    return e / e.sum(-1, keepdims=True)


def spans(text):
    if not isinstance(text, str):
        raise Refused("bad-request")
    if len(text) > MAX_CHARS:
        raise Refused("too-large")
    # A lone surrogate (the proxy sends well-formed text; this is a second guard): tokenizers
    # refuses it, so U+FFFD in its place, the same length in code points and UTF-16.
    text = re.sub("[\\ud800-\\udfff]", "\ufffd", text)
    m = load()
    np = m["np"]
    enc = m["tok"].encode(text, add_special_tokens=False)
    ids, offsets = enc.ids, enc.offsets
    n = len(ids)
    if not n:
        return []
    # Each token takes the prediction of the window where it sits farthest from an edge (models.py).
    best, margin = [None] * n, [-1] * n
    for a, b in windows(n, m["size"]):
        probs = run(m, ids[a:b])
        for i in range(b - a):
            j = a + i
            d = min(i, b - a - 1 - i) if (a > 0 or b < n) else n
            if d > margin[j]:
                best[j], margin[j] = probs[i], d
    probs = np.stack(best)
    path = viterbi(np, probs, m["trans"]) if m["bioes"] else [int(i) for i in probs.argmax(-1)]
    tags = [m["labels"].get(t, "O") for t in path]
    scores = [float(probs[t, i]) for t, i in enumerate(path)]
    u = utf16(text)
    return [{"s": u[s], "e": u[e], "score": round(p, 4), "kind": k} for s, e, p, k in spans_from(tags, scores, offsets, text)]


def main():
    try:
        os.nice(10)  # behind the proxy and the inspector for the CPU: nothing waits on it
    except OSError:
        pass
    problem = sandbox_problem()
    if problem:
        print(f"shadow: the sandbox does not block {problem}: no text is read", file=sys.stderr, flush=True)
    # Bytes, parsed as UTF-8 by json: the text locale (LANG passed to the sandbox) must not decide.
    for line in sys.stdin.buffer:
        try:
            req = json.loads(line)
            rid = req["id"]
        except Exception:
            reply({"id": -1, "error": "bad-request"})
            continue
        if problem:
            reply({"id": rid, "error": "unavailable"})
            sys.exit(3)
        try:
            if req.get("ping"):
                load()
                reply({"id": rid, "ready": True})
            else:
                reply({"id": rid, "spans": spans(req.get("text"))})
        except Refused as e:
            reply({"id": rid, "error": str(e)})
        except ImportError as e:
            print(f"shadow: {type(e).__name__}: {e.name}", file=sys.stderr, flush=True)
            reply({"id": rid, "error": "unavailable"})
            sys.exit(3)
        except (SystemExit, KeyboardInterrupt):
            raise
        except BaseException as e:
            # By name only: a message can quote the text. BaseException: a panic in the tokenizer's
            # Rust code (pyo3 PanicException) is not an Exception, and its traceback would quote the text.
            print(f"shadow: {type(e).__name__}", file=sys.stderr, flush=True)
            reply({"id": rid, "error": "internal"})


if __name__ == "__main__":
    main()
