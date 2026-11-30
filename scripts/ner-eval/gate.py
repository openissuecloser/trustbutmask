"""Mode B candidates (docs/pii-models.md): values behind a name or address key, which a model then
confirms. A prototype of what a rule in the proxy would find, kept here for the measurement:

  key/value   이름: X, "name": "X", name='X', author=X, Author: X <mail>, YAML name: X
  tables      the cells under a header named like a key (CSV, TSV, Markdown, psql)
  SQL         INSERT INTO t (name, address) VALUES ('X', 'Y')

Each candidate: {"id", "s", "e", "key", "value", "want": PERSON|ADDRESS, "shape": bool}
  shape: the value looks like a name (2-4 Hangul syllables; 2-3 capitalised Latin words) or an
  address (has a digit and a Hangul or Latin word) -- a cheap rule-side filter before the model.

usage: python gate.py [--sets P1,N3,N2] [--n1-full] [--held-out]   -> .cache/ner-eval/cand/<set>.jsonl
  --n1-full: every text file under `npm root -g` and this repository (not the N1 sample).
  --held-out: every text file of the measurement's own Python packages (.cache/ner-eval/py), a
    second public code corpus (N1h) to check rules made after looking at N1.
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from corpus import REPO, text_files  # noqa: E402

CACHE = REPO / ".cache" / "ner-eval"

NAME_KEY = re.compile(
    r"(?:이름|성명|성함|고객명|회원명|고객 ?이름|담당자명?|작성자|대표자명?|예금주|수취인|수령인|수신자|발신자|받는 ?분|보내는 ?분|신청인|신청자|환자명|학생명|직원명|사원명|"
    r"name|full_name|first_name|last_name|given_name|family_name|display_name|customer_name|contact_name|recipient(?:_name)?|"
    r"author|owner|assignee|reviewer|maintainer|manager)"
)
ADDR_KEY = re.compile(r"(?:주소|주소지|배송지|배송 ?주소|거주지|소재지|도로명 ?주소|지번 ?주소|address|addr|street(?:_address)?|shipping_address|billing_address|home_address|address_line_?\d?)")

# An unquoted value is words one space apart; it stops at a quote, =, a bracket, <, a separator,
# or before a word that is itself a key (recipient=X address="Y": X only, then address is read);
# a first word that is a key is no value (failed: recipient=X reads recipient as the key).
WORD = r"[^\s\"'=,;<|{}\[\]()]"
KV = re.compile(
    r"(?P<q>[\"']?)(?P<key>[A-Za-z가-힣][\w가-힣.-]{0,30}?)(?P=q)[ \t]*(?:=>|:|=)[ \t]*"
    r"(?:\"(?P<v1>[^\"\n]{1,80})\"|'(?P<v2>[^'\n]{1,80})'|"
    rf"(?!{WORD}*[ \t]*[:=])(?P<v3>{WORD}+(?:[ \t](?!{WORD}*[ \t]*[:=]){WORD}+){{0,6}}))"
)
# A YAML line "key: value" without quotes: the value runs to the end of the line (an address with
# ", 101동 1203호" or "(역삼동)"), unless another key follows on the line (이름: X 주소: Y, or after a
# comma), it holds < (Author: X <mail>) or = (name: str = "X"), or ends with ; (name: string;):
# then KV reads it.
YAML_LINE = re.compile(r"^[ \t]*(?:-[ \t]+)?(?P<key>[A-Za-z가-힣][\w가-힣.-]{0,30}):[ \t]+(?P<v>[^\s\"'#{\[|>&*!][^\n#]*?)[ \t]*(?:#.*)?$", re.M)
ANOTHER_KEY = re.compile(r"(?:[,;]|\s)[ \t]*[A-Za-z가-힣][\w가-힣.-]*[ \t]*[:=](?:\s|$)")
INSERT = re.compile(r"INSERT\s+INTO\s+[\w.\"`]+\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)", re.I)
HEADER_CELL = re.compile(r"^[\w가-힣 ./#-]{1,40}$")
NAME_SHAPE = re.compile(r"^(?:[가-힣]{2,4}|[A-Z][a-z]+(?: [A-Z][a-z]+){1,2})$")
ADDR_SHAPE = re.compile(r"(?=.*\d)(?=.*[가-힣A-Za-z]{2})")


def norm_key(k):
    k = re.sub(r"(?<=[a-z])(?=[A-Z])", "_", k.strip()).lower()
    return re.sub(r"[ .-]+", "_", k)


def want_of(key):
    k = norm_key(key)
    if NAME_KEY.fullmatch(k):
        return "PERSON"
    if ADDR_KEY.fullmatch(k):
        return "ADDRESS"
    return None


def cand(sid, s, e, key, value, want):
    shape = bool((NAME_SHAPE if want == "PERSON" else ADDR_SHAPE).search(value))
    return {"id": sid, "s": s, "e": e, "key": key, "value": value, "want": want, "shape": shape}


def kv_cands(sid, text):
    yaml = []
    for m in YAML_LINE.finditer(text):
        want = want_of(m.group("key"))
        v = m.group("v")
        if want and not ANOTHER_KEY.search(v) and not re.search(r"[<=]", v) and not v.endswith(";"):
            s, e = m.span("v")
            cut = re.search(r" \(", v) if want == "PERSON" else None
            if cut:
                e = s + cut.start()
            yaml.append((s, e))
            yield cand(sid, s, e, m.group("key"), text[s:e], want)
    for m in KV.finditer(text):
        want = want_of(m.group("key"))
        if not want or any(s <= m.start() < e or m.start() <= s < m.end() for s, e in yaml):
            continue
        g = next(x for x in ("v1", "v2", "v3") if m.group(x) is not None)
        s, e = m.span(g)
        if want == "PERSON":
            # npm and git write "Name <mail> (url)": the name is the part before.
            cut = re.search(r" [<(]", text[s:e])
            if cut:
                e = s + cut.start()
        while e > s and text[e - 1] in " \t.)":
            e -= 1
        if e > s:
            yield cand(sid, s, e, m.group("key"), text[s:e], want)


def split_cells(line, delim):
    """Cells with their offsets in the line (no quoting: measurement tables are simple)."""
    if delim == "|":
        body = line.strip()
        lead = line.index("|") + 1 if body.startswith("|") else 0
        inner = line[lead: line.rindex("|")] if body.endswith("|") and body.startswith("|") else line[lead:]
    elif delim == ",":
        # CSV: a quoted cell may hold commas; the offset is the value inside the quotes.
        out = []
        for m in re.finditer(r'(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))', line):
            if m.group(1) is not None:
                out.append((m.start(1), m.group(1)))
            else:
                v = m.group(2)
                out.append((m.start(2) + len(v) - len(v.lstrip()), v.strip()))
        return out
    else:
        lead, inner = 0, line
    out, at = [], lead
    for part in inner.split(delim):
        st = at + len(part) - len(part.lstrip())
        out.append((st, part.strip()))
        at += len(part) + len(delim)
    return out


def table_cands(sid, text):
    lines, offs, at = text.split("\n"), [], 0
    for ln in lines:
        offs.append(at)
        at += len(ln) + 1
    i = 0
    while i < len(lines):
        line = lines[i]
        delim = next((d for d in ("\t", "|", ",") if line.count(d) >= (2 if d == "|" else 1)), None)
        if not delim:
            i += 1
            continue
        header = split_cells(line, delim)
        if len(header) < 2 or not all(HEADER_CELL.match(c) for _, c in header if c):
            i += 1
            continue
        wants = [want_of(c) if c else None for _, c in header]
        if not any(wants):
            i += 1
            continue
        j = i + 1
        while j < len(lines) and re.fullmatch(r"[\s|:+=-]*", lines[j]) and lines[j].strip():
            j += 1  # Markdown / psql rule line
        while j < len(lines) and lines[j].strip():
            row = split_cells(lines[j], delim)
            if len(row) != len(header):
                break
            for (st, v), w, (_, key) in zip(row, wants, header):
                if w and v:
                    yield cand(sid, offs[j] + st, offs[j] + st + len(v), key, v, w)
            j += 1
        i = j


def insert_cands(sid, text):
    for m in INSERT.finditer(text):
        cols = [c.strip(" \"`") for c in m.group(1).split(",")]
        vals = list(re.finditer(r"'([^']*)'|([^,\s][^,]*)", m.group(2)))
        if len(vals) != len(cols):
            continue
        for c, v in zip(cols, vals):
            w = want_of(c)
            if w and v.group(1) is not None and v.group(1):
                s = m.start(2) + v.start(1)
                yield cand(sid, s, s + len(v.group(1)), c, v.group(1), w)


def candidates(sid, text):
    seen, out = set(), []
    for c in [*kv_cands(sid, text), *table_cands(sid, text), *insert_cands(sid, text)]:
        if (c["s"], c["e"]) not in seen:
            seen.add((c["s"], c["e"]))
            out.append(c)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sets", default="P1,N3,N2")
    ap.add_argument("--n1-full", action="store_true")
    ap.add_argument("--held-out", action="store_true")
    a = ap.parse_args()
    out = CACHE / "cand"
    out.mkdir(parents=True, exist_ok=True)
    for name in a.sets.split(","):
        rows = []
        for l in open(CACHE / "corpus" / f"{name}.jsonl"):
            s = json.loads(l)
            rows += candidates(s["id"], s["text"])
        (out / f"{name}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
        print(f"{name}: {len(rows)} candidates, {len({(r['key'], r['value']) for r in rows})} distinct key/value")
    full = []
    if a.n1_full:
        npm_root = subprocess.run(["npm", "root", "-g"], capture_output=True, text=True).stdout.strip()
        full.append(("N1full", [npm_root, str(REPO / "src"), str(REPO / "docs")]))
    if a.held_out:
        full.append(("N1h", [str(p) for p in (CACHE / "py" / "lib").glob("python3*/site-packages")]))
    for name, roots in full:
        rows, size = [], 0
        for p in text_files(roots):
            try:
                text = p.read_text(errors="ignore")
            except OSError:
                continue
            size += len(text.encode())
            rows += candidates(str(p), text)
        (out / f"{name}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
        print(f"{name}: {size / 1e6:.0f}MB, {len(rows)} candidates, {len({(r['key'], r['value']) for r in rows})} distinct key/value")


if __name__ == "__main__":
    main()
