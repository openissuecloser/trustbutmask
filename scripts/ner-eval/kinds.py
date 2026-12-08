"""Score the kinds other than names and addresses (docs/pii-models.md "이름·주소·조직 밖 유형").
Reads pred/<model>+kinds (run.py --kinds) and pred/rules (rules-spans.ts).

usage: python kinds.py [--models a,b] [--samples N] [--json]

Kinds: SECRET, ID, HANDLE, PLATE, BIRTH, AGE (models.KIND_MAP). Per model and kind:
  P3   recall: a gold value overlapped by a span of its kind (strict), wholly covered by one
       (cover: what masking that span would hide), or overlapped by any label the model has that
       NOT_LOOSE does not drop, or whose name ends in an ID or number word (loose: a customer
       number found as ID_NUMBER). Also the recall
       over the gold values no rule finds (what a model adds), and precision of the kind's spans.
  N4   spans on the traps (no value in them)
  P2   KDPII: PS_NICKNAME and PS_ID as HANDLE, QT_PLATE_NUMBER as PLATE, DT_BIRTH as BIRTH,
       QT_AGE as AGE; recall and precision (a span of that kind over gold of that kind)
  N1 N1d N2  spans per 100K characters and distinct values: none of these texts was written to
       hold the values, so the hits are an upper bound on false positives
  gate the share of P3 gold in a text without a run of 3 Hangul syllables (shadow mode does not
       read those texts)
The ms/1K column marks with * a speed taken from the main run (shared CPU), not pred-timing.
--samples N prints up to N distinct values per kind found in N1/N1d/N2 (public text), never for
SECRET: a secret-like value printed passes through the proxy and gets remembered.
"""
import argparse
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

import models  # noqa: E402

models.KINDS = True
canon = models.canon
CACHE = Path(__file__).resolve().parents[2] / ".cache" / "ner-eval"
KINDS = ["SECRET", "ID", "HANDLE", "PLATE", "BIRTH", "AGE"]
KDPII = {"PS_NICKNAME": "HANDLE", "PS_ID": "HANDLE", "QT_PLATE_NUMBER": "PLATE", "DT_BIRTH": "BIRTH", "QT_AGE": "AGE"}
# Labels that do not count as finding one of the kinds even in the loose count.
# A word of the label (after X_ or an underscore) starting with one of these: a place, a date or
# time, an organization, an attribute or sensitive trait, a name, a quantity, a product.
NOT_LOOSE = re.compile(
    r"(?:^X_|_)(?:"
    r"LOC|PLACE|GEO|COUNTRY|REGION|COORDINATE|POSTAL|ZIP|POSTCODE"
    r"|DATE|TIME"
    r"|ORG|COMPANY|AFFILIATION|DEPARTMENT|WORKPLACE|CLUB|EDUCATION|MILITARY"
    r"|ATTR|DEMOGRAPHIC|GENDER|SEX|ETHNIC|RACE|RELIGIO|POLITICAL|TRADE_UNION|CRIMINAL|HEALTH|MEDICA|BIOMETRIC|GENETIC"
    r"|DISABILITY|MENTAL|SUBSTANCE|PHYSICAL|BLOOD|MARITAL|NATIONALITY|LANGUAGE|OCCUPATION|EMPLOYMENT|INCOME|POSITION|TITLE|HONORIFIC|NRP"
    r"|PROPER_NAME|PUBLIC_NAME|PERSON_L\d|PERSON_ROLE|MISC|PRODUCT|QUANTITY|AMOUNT|LENGTH|WEIGHT|GRADE|MAJOR|IGNORE)")
# A number or identifier label stays loose even when a word above is in it (X_COMPANY_ID,
# X_BIOMETRIC_ID, X_ORGANIZATION_IDENTIFIER, X_HEALTH_PLAN_BENEFICIARY_NUMBER)
NUMBER_LABEL = re.compile(r"_(?:ID|IDENTIFIER|NUMBER|NUM)$")
HANGUL_RUN = re.compile(r"[가-힣]{3}")
# Kinds whose values may be printed as they are; any other label (SECRET, and X_ labels such as a
# cookie or a card security code) is printed as its shape only.
RAW_OK = {"ID", "HANDLE", "PLATE", "BIRTH", "AGE"}


def jl(path):
    return [json.loads(l) for l in path.open()] if path.exists() else []


def overlap(a, b):
    return a["s"] < b["e"] and b["s"] < a["e"]


def covers(p, g):
    return p["s"] <= g["s"] and p["e"] >= g["e"]


def loose(label):
    return label in KINDS or (label.startswith("X_") and (bool(NUMBER_LABEL.search(label)) or not NOT_LOOSE.search(label)))


def pct(k, n):
    return f"{100 * k / n:5.1f}%" if n else "    - "


def models_found():
    return sorted(p.name[: -len("+kinds")] for p in (CACHE / "pred").glob("*+kinds") if p.is_dir())


def relabel(sp):
    """An X_ label read again through the current models.KIND_MAP: the map grew after some runs."""
    if sp["label"].startswith("X_"):
        k = canon(sp["raw"].split("+")[0])
        if k:
            sp["label"] = k
    return sp


def preds(model, name):
    out = {r["id"]: r for r in jl(CACHE / "pred" / model / f"{name}.jsonl")}
    for r in out.values():
        r["spans"] = [relabel(sp) for sp in r["spans"]]
    return out


def score(model, corpus, rules):
    m = model + "+kinds"
    out = {"model": model}
    meta_path = CACHE / "pred" / m / "meta.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    out["disk_mb"] = meta.get("disk_mb")

    # P3
    p3, pr = corpus["P3"], preds(m, "P3")
    if p3 and pr:
        rows = defaultdict(Counter)
        by_ctx = defaultdict(Counter)
        by_label = defaultdict(Counter)
        for s in (x for x in p3 if x["id"] in pr):  # a model run with --limit: its samples only
            ps = pr.get(s["id"], {"spans": []})["spans"]
            rs = rules["P3"].get(s["id"], {"spans": []})["spans"]
            for g in s["gold"]:
                k = g["label"]
                r = rows[k]
                hit = any(overlap(p, g) and p["label"] == k for p in ps)
                r["gold"] += 1
                r["strict"] += hit
                r["cover"] += any(covers(p, g) and p["label"] == k for p in ps)
                r["loose"] += any(overlap(p, g) and loose(p["label"]) for p in ps)
                for lab in {p["label"] for p in ps if overlap(p, g) and loose(p["label"])}:
                    by_label[k][lab] += 1
                if not any(overlap(x, g) for x in rs):
                    r["missed"] += 1
                    r["missed_strict"] += hit
                    r["missed_loose"] += any(overlap(p, g) and loose(p["label"]) for p in ps)
                by_ctx[s["ctx"]]["gold"] += 1
                by_ctx[s["ctx"]]["strict"] += hit
            for p in ps:
                if p["label"] in KINDS:
                    rows[p["label"]]["pred"] += 1
                    rows[p["label"]]["pred_ok"] += any(overlap(p, g) and g["label"] == p["label"] for g in s["gold"])
        out["P3"] = {k: dict(v) for k, v in rows.items()}
        out["P3_ctx"] = {k: dict(v) for k, v in by_ctx.items()}
        out["P3_labels"] = {k: dict(v.most_common(4)) for k, v in by_label.items()}

    # N4
    n4, pr = corpus["N4"], preds(m, "N4")
    if n4 and pr:
        # kept as shapes unless the label is RAW_OK: --json prints these as they are
        out["N4"] = [(v if lab in RAW_OK else f"({shape(v)})", lab) for v, lab in
                     ((s["text"][p["s"]:p["e"]], p["label"]) for s in n4 if s["id"] in pr for p in pr[s["id"]]["spans"] if loose(p["label"]))]

    # P2 KDPII
    p2, pr = corpus["P2"], preds(m, "P2")
    if p2 and pr:
        rows = defaultdict(Counter)
        for s in (x for x in p2 if x["id"] in pr):
            ps = pr.get(s["id"], {"spans": []})["spans"]
            gold = [dict(g, kind=KDPII.get(g["label"])) for g in s["gold"]]
            for g in gold:
                if g["kind"]:
                    rows[g["kind"]]["gold"] += 1
                    rows[g["kind"]]["strict"] += any(overlap(p, g) and p["label"] == g["kind"] for p in ps)
                    rows[g["kind"]]["loose"] += any(overlap(p, g) and loose(p["label"]) for p in ps)
            for p in ps:
                if p["label"] in KINDS:
                    rows[p["label"]]["pred"] += 1
                    rows[p["label"]]["pred_ok"] += any(overlap(p, g) and g["kind"] == p["label"] for g in gold)
                    # a span over any KDPII gold (another kind of personal data): not a plain false positive
                    rows[p["label"]]["pred_pii"] += any(overlap(p, g) for g in gold)
        out["P2"] = {k: dict(v) for k, v in rows.items()}

    # N1 N1d N2
    out["neg"] = {}
    for name in ("N1", "N1d", "N2"):
        samples, pr = corpus[name], preds(m, name)
        if not samples or not pr:
            continue
        samples = [s for s in samples if s["id"] in pr]
        chars = sum(len(s["text"]) for s in samples)
        cnt, vals = Counter(), defaultdict(Counter)
        for s in samples:
            for p in pr.get(s["id"], {"spans": []})["spans"]:
                if loose(p["label"]):
                    cnt["any"] += 1
                if p["label"] in KINDS:
                    cnt[p["label"]] += 1
                    vals[p["label"]][s["text"][p["s"]:p["e"]]] += 1
        out["neg"][name] = {"chars": chars, "per100k": {k: round(v / chars * 1e5, 1) for k, v in cnt.items()}, "distinct": {k: len(v) for k, v in vals.items()}, "_vals": vals}

    # speed: ms per 1000 characters over P2 and N2, from pred-timing (a run alone on an idle
    # machine, "다시 재기") when there is one; else from the main run, which shares the CPU with
    # other runs and reads slower
    timed = all((CACHE / "pred-timing" / m / f"{n}.jsonl").exists() for n in ("P2", "N2"))
    out["ms_from"] = "pred-timing" if timed else "pred"
    ms = chars = 0
    for name in ("P2", "N2"):
        rows = jl(CACHE / "pred-timing" / m / f"{name}.jsonl") if timed else preds(m, name).values()
        for r in rows:
            ms += r["ms"]
            chars += r.get("chars", 0)
    out["ms_per_1k"] = round(ms / chars * 1000, 1) if chars else None
    return out


def rules_score(corpus, rules):
    """What the rules find of the same gold: P3 overlap by any rule kind; P2 the KDPII kinds."""
    out = {"P3": Counter(), "P3_gold": Counter(), "P2": Counter(), "P2_gold": Counter(), "rule_kinds": defaultdict(Counter)}
    for s in corpus["P3"]:
        rs = rules["P3"].get(s["id"], {"spans": []})["spans"]
        for g in s["gold"]:
            out["P3_gold"][g["label"]] += 1
            hit = [x["label"] for x in rs if overlap(x, g)]
            out["P3"][g["label"]] += bool(hit)
            for k in set(hit):
                out["rule_kinds"][g["label"]][k] += 1
    for s in corpus["P2"]:
        rs = rules["P2"].get(s["id"], {"spans": []})["spans"]
        for g in s["gold"]:
            k = KDPII.get(g["label"])
            if k:
                out["P2_gold"][k] += 1
                out["P2"][k] += any(overlap(x, g) for x in rs)
    gate = Counter()
    for s in corpus["P3"]:
        skip = not HANGUL_RUN.search(s["text"])
        for g in s["gold"]:
            gate[g["label"]] += skip
    out["gate_skip"] = gate
    return out


def shape(v):
    """A secret-like value as its shape only: length bucket and character classes."""
    cls = "".join(c for c, ok in (("a", any(ch.islower() for ch in v)), ("A", any(ch.isupper() for ch in v)), ("9", any(ch.isdigit() for ch in v)), ("#", any(not ch.isalnum() for ch in v)), ("가", bool(re.search(r"[가-힣]", v)))) if ok)
    n = len(v)
    # no "KEY:" or "KEY=" form: the proxy reads "SECRET:..." as a key and value and remembers it
    return f"len {'1-3' if n < 4 else '4-7' if n < 8 else '8-15' if n < 16 else '16-31' if n < 32 else '32+'} {cls}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="")
    ap.add_argument("--samples", type=int, default=0)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    names = ["P3", "N4", "P2", "N1", "N1d", "N2"]
    corpus = {n: jl(CACHE / "corpus" / f"{n}.jsonl") for n in names}
    rules = {n: preds("rules", n) for n in ("P3", "P2")}
    models = a.models.split(",") if a.models else models_found()
    res = [score(m, corpus, rules) for m in models]
    rs = rules_score(corpus, rules)

    if a.json:
        for r in res:
            for v in r.get("neg", {}).values():
                v.pop("_vals", None)
        print(json.dumps({"models": res, "rules": {k: dict(v) if isinstance(v, Counter) else {kk: dict(vv) for kk, vv in v.items()} for k, v in rs.items()}}, ensure_ascii=False, indent=1))
        return

    print("== rules on the same gold (any rule kind overlapping) ==")
    for k in KINDS:
        g = rs["P3_gold"][k]
        print(f"  {k:7} P3 {pct(rs['P3'][k], g)} of {g:4}  gate-skipped {pct(rs['gate_skip'][k], g)}  by {dict(rs['rule_kinds'][k].most_common(3))}   KDPII {pct(rs['P2'][k], rs['P2_gold'][k])} of {rs['P2_gold'][k]}")
    for k in KINDS:
        print(f"\n== {k} ==")
        print(f"  {'model':13} {'P3 strict':>9} {'cover':>6} {'loose':>6} | {'miss→str':>8} {'miss→lo':>7} | {'P3 prec':>7} | {'KD rec':>6} {'KD lo':>6} {'KD prec':>7} {'KD pii':>6} | {'N1/100K':>7} {'N1d':>6} {'N2':>6} | {'ms/1K':>5}")
        for r in res:
            p3 = r.get("P3", {}).get(k, {})
            kd = r.get("P2", {}).get(k, {})
            neg = r.get("neg", {})
            g = p3.get("gold", 0)
            line = f"  {r['model']:13} {pct(p3.get('strict', 0), g):>9} {pct(p3.get('cover', 0), g):>6} {pct(p3.get('loose', 0), g):>6} | {pct(p3.get('missed_strict', 0), p3.get('missed', 0)):>8} {pct(p3.get('missed_loose', 0), p3.get('missed', 0)):>7} | {pct(p3.get('pred_ok', 0), p3.get('pred', 0)):>7} |"
            line += f" {pct(kd.get('strict', 0), kd.get('gold', 0)):>6} {pct(kd.get('loose', 0), kd.get('gold', 0)):>6} {pct(kd.get('pred_ok', 0), kd.get('pred', 0)):>7} {pct(kd.get('pred_pii', 0), kd.get('pred', 0)):>6} |"
            line += "".join(f" {neg.get(n, {}).get('per100k', {}).get(k, 0):>6.1f}" for n in ("N1", "N1d", "N2"))
            line += f" | {r.get('ms_per_1k') or 0:>5}{'' if r.get('ms_from') == 'pred-timing' else '*'}"
            print(line)
    print("\n== P3 strict recall by context (all kinds) ==")
    ctxs = sorted({c for r in res for c in r.get("P3_ctx", {})})
    print(f"  {'model':13} " + " ".join(f"{c[:8]:>8}" for c in ctxs))
    for r in res:
        print(f"  {r['model']:13} " + " ".join(f"{pct(r['P3_ctx'].get(c, {}).get('strict', 0), r['P3_ctx'].get(c, {}).get('gold', 0)):>8}" for c in ctxs))
    print("\n== P3 labels behind the loose hits, and loose spans (any such label) per 100K in N1 / N1d / N2 ==")
    for r in res:
        neg = r.get("neg", {})
        print(f"  {r['model']:13} any/100K " + " ".join(f"{neg.get(n, {}).get('per100k', {}).get('any', 0):.1f}" for n in ("N1", "N1d", "N2")) + "  " + " ".join(f"{k}{v}" for k, v in r.get("P3_labels", {}).items()))
    print("\n== N4 traps (spans on texts with no value) ==")
    for r in res:
        n4 = r.get("N4", [])
        print(f"  {r['model']:13} {len(n4):3}  " + "; ".join(f"{v!r} [{lab}]" if lab in RAW_OK else f"{v} [{lab}]" for v, lab in n4[:12]))
    print("\n== distinct values in N1 / N1d / N2 per kind ==")
    for r in res:
        neg = r.get("neg", {})
        print(f"  {r['model']:13} " + "  ".join(f"{n} " + ",".join(f"{k}:{v}" for k, v in neg.get(n, {}).get("distinct", {}).items()) for n in ("N1", "N1d", "N2")))
    if a.samples:
        print("\n== samples (public text; SECRET as shape only) ==")
        for r in res:
            for n, v in r.get("neg", {}).items():
                for k, vals in v["_vals"].items():
                    top = [x for x, _ in vals.most_common(a.samples)]
                    shown = Counter(shape(x) for x in vals).most_common(a.samples) if k == "SECRET" else top
                    print(f"  {r['model']:13} {n:4} {k:7} {shown}")


if __name__ == "__main__":
    main()
