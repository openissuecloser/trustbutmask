"""Score the measurement (docs/pii-models.md) from .cache/ner-eval/{corpus,pred,bpred}.

usage: python score.py [--models a,b] [--export-labels] [--json]

  P1  span precision / recall per context: exact (start, end, label) and overlap (same label)
  P2  KDPII: strict (PS_NAME person, LC_ADDRESS address) and as published by veil (PS_NICKNAME a
      person, LC_PLACE an address too), exact spans
  N3  every span is a false positive (listed)
  N1, N2  distinct values found, judged from labels.json (value -> person | address | not); a
      model with more than 200 distinct values per set is judged on a seeded sample of 200
  speed   ms per 1000 characters over N1+N2 pieces (p50 / p95), load time, memory, disk
  D   N1 split into data/document files (.json .md .yml .yaml .txt) and code: share of real values
  B   per model and variant: recall of the gated P1 gold (escaped JSON left out: the proxy reads
      it decoded, where it is plain JSON) and values kept in N3, N2, N1full and N1h (held out)
      model        the model confirms
      shape+model  and the value looks like a name / an address (gate.py "shape")
      strict       and an ambiguous key (name, displayName, owner...) takes a Hangul value only
      strict+3     and no person value of 2 characters or fewer

--export-labels writes .cache/ner-eval/to-label.jsonl: values not yet in labels.json with one
short context each (public and synthetic sets only: no real data is exported).
"""
import argparse
import json
import math
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gate import norm_key  # noqa: E402

CACHE = Path(__file__).resolve().parents[2] / ".cache" / "ner-eval"
FILE_CTX = {"table_header", "table_noheader", "json", "code"}
DATA_EXT = {".json", ".md", ".yml", ".yaml", ".txt"}
SAMPLE = 200
AMBIG = {"name", "display_name", "owner", "manager", "maintainer", "reviewer", "assignee"}


def strict(c):
    if not (c["ok"] and c["shape"]):
        return False
    return not (c["want"] == "PERSON" and norm_key(c["key"]) in AMBIG and c["value"].isascii())


B_VARIANTS = {
    "model": lambda c: c["ok"],
    "shape+model": lambda c: c["ok"] and c["shape"],
    "strict": strict,
    "strict+3": lambda c: strict(c) and not (c["want"] == "PERSON" and len(c["value"].replace(" ", "")) <= 2),
}


def jl(path):
    return [json.loads(l) for l in open(path)] if path.exists() else []


def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0, 0.0)
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (p, max(0.0, c - h), min(1.0, c + h))


def pct(x):
    return f"{100 * x:.1f}%"


def corpus(name):
    return {s["id"]: s for s in jl(CACHE / "corpus" / f"{name}.jsonl")}


def preds(model, name):
    return {p["id"]: p for p in jl(CACHE / "pred" / model / f"{name}.jsonl")}


def overlap(a, b):
    return a["s"] < b["e"] and b["s"] < a["e"]


def span_scores(samples, pr, labelmap):
    """(tp_exact, n_pred, n_gold, gold_overlapped) per context."""
    out = defaultdict(lambda: [0, 0, 0, 0])
    for sid, s in samples.items():
        gold = [dict(g, label=labelmap(g["label"])) for g in s["gold"]]
        gold = [g for g in gold if g["label"]]
        ps = pr.get(sid, {"spans": []})["spans"]
        row = out[s["ctx"]]
        gk = {(g["s"], g["e"], g["label"]) for g in gold}
        row[0] += sum((p["s"], p["e"], p["label"]) in gk for p in ps)
        row[1] += len(ps)
        row[2] += len(gold)
        row[3] += sum(any(overlap(g, p) and p["label"] == g["label"] for p in ps) for g in gold)
    return out


def values_found(samples, pr):
    """distinct value -> (label, count, a context)"""
    vals = {}
    for sid, s in samples.items():
        for p in pr.get(sid, {"spans": []})["spans"]:
            v = s["text"][p["s"]:p["e"]]
            if v not in vals:
                ctx = s["text"][max(0, p["s"] - 40):p["e"] + 40].replace("\n", " ")
                vals[v] = [p["label"], 0, ctx]
            vals[v][1] += 1
    return vals


def judged(vals, model, name, labels):
    keys = sorted(vals)
    if len(keys) > SAMPLE:
        keys = random.Random(f"{model}/{name}").sample(keys, SAMPLE)
    return keys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="")
    ap.add_argument("--export-labels", action="store_true")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    models = a.models.split(",") if a.models else sorted(p.name for p in (CACHE / "pred").iterdir() if p.is_dir())
    labels = json.loads((CACHE / "labels.json").read_text()) if (CACHE / "labels.json").exists() else {}
    sets = {n: corpus(n) for n in ("P1", "P2", "N3", "N1", "N2")}
    report, export = {}, {}

    for m in models:
        r = report[m] = {}
        meta = json.loads((CACHE / "pred" / m / "meta.json").read_text()) if (CACHE / "pred" / m / "meta.json").exists() else {}
        r["meta"] = {k: meta.get(k) for k in ("disk_mb", "load_s", "peak_rss_mb")}
        r["deterministic"] = all(v.get("deterministic", True) for v in meta.get("sets", {}).values())

        # P1
        rows = span_scores(sets["P1"], preds(m, "P1"), lambda l: l)
        tot = [sum(x[i] for x in rows.values()) for i in range(4)]
        r["P1"] = {
            "precision": tot[0] / max(1, tot[1]), "recall": tot[0] / max(1, tot[2]), "recall_overlap": tot[3] / max(1, tot[2]),
            "by_ctx": {c: {"recall": x[0] / max(1, x[2]), "recall_overlap": x[3] / max(1, x[2])} for c, x in sorted(rows.items())},
        }
        file_rows = [x for c, x in rows.items() if c in FILE_CTX]
        r["P1"]["file_recall"] = sum(x[0] for x in file_rows) / max(1, sum(x[2] for x in file_rows))
        r["P1"]["file_recall_overlap"] = sum(x[3] for x in file_rows) / max(1, sum(x[2] for x in file_rows))
        prose = [rows[c] for c in ("ko_prose", "en_prose") if c in rows]
        r["P1"]["prose_recall"] = sum(x[0] for x in prose) / max(1, sum(x[2] for x in prose))

        # P2
        p2 = preds(m, "P2")
        if p2:
            for tag, mp in (("strict", {"PS_NAME": "PERSON", "LC_ADDRESS": "ADDRESS"}),
                            ("published", {"PS_NAME": "PERSON", "PS_NICKNAME": "PERSON", "LC_ADDRESS": "ADDRESS", "LC_PLACE": "ADDRESS"})):
                for lab in ("PERSON", "ADDRESS"):
                    samples = sets["P2"]
                    tp = npred = ngold = 0
                    for sid, s in samples.items():
                        gold = {(g["s"], g["e"]) for g in s["gold"] if mp.get(g["label"]) == lab}
                        ps = {(p["s"], p["e"]) for p in p2.get(sid, {"spans": []})["spans"] if p["label"] == lab}
                        tp += len(gold & ps)
                        npred += len(ps)
                        ngold += len(gold)
                    P, R = tp / max(1, npred), tp / max(1, ngold)
                    r.setdefault("P2", {})[f"{tag}_{lab}"] = {"P": P, "R": R, "F1": 2 * P * R / max(1e-9, P + R), "gold": ngold}

        # N3
        n3 = preds(m, "N3")
        r["N3"] = [(sets["N3"][sid]["text"][p["s"]:p["e"]], p["label"]) for sid, x in n3.items() for p in x["spans"]]

        # N1 / N2: values, speed
        speed = []
        for name in ("N1", "N2"):
            pr = preds(m, name)
            if not pr:
                continue
            chars = sum(s["chars"] for s in pr.values())
            spans = sum(len(s["spans"]) for s in pr.values())
            speed += [s["ms"] / (s["chars"] / 1000) for s in pr.values() if s["chars"] >= 1000]
            vals = values_found(sets[name], pr)
            keys = judged(vals, m, name, labels)
            for k in keys:
                if k not in labels:
                    export.setdefault(k, {"value": k, "set": name, "label": vals[k][0], "ctx": vals[k][2], "models": []})["models"].append(m)
            lab = [labels[k] for k in keys if k in labels]
            good = sum(1 for k in keys if k in labels and labels[k] in ("person", "address"))
            p, lo, hi = wilson(good, len(lab))
            not_share = (len(lab) - good) / len(lab) if lab else None
            r[name] = {"chars": chars, "spans": spans, "spans_per_100k": spans / chars * 1e5, "distinct": len(vals),
                       "judged": len(lab), "of": len(keys), "value_precision": p, "ci": [lo, hi],
                       "fp_per_100k": (spans / chars * 1e5 * not_share) if not_share is not None else None}
        pr = preds(m, "N1")
        if pr:
            d = r["D"] = {}
            for grp in ("data", "code"):
                vals = {}
                for sid, x in pr.items():
                    s = sets["N1"][sid]
                    if ("data" if s["ctx"] in DATA_EXT else "code") == grp:
                        for sp in x["spans"]:
                            vals[s["text"][sp["s"]:sp["e"]]] = 1
                lab = [labels[v] for v in vals if v in labels]
                d[grp] = {"distinct": len(vals), "judged": len(lab), "real": sum(v in ("person", "address") for v in lab) / max(1, len(lab))}
        speed.sort()
        if speed:
            r["speed_ms_per_kchar"] = {"p50": speed[len(speed) // 2], "p95": speed[int(len(speed) * 0.95)]}

        # B
        bdir = CACHE / "bpred" / m
        if bdir.exists():
            b = r["B"] = {}
            bp1 = jl(bdir / "P1.jsonl")
            gated = [(sid, g) for sid, s in sets["P1"].items() if s["gated"] and s["ctx"] != "json_escaped" for g in s["gold"]]
            gk = [(sid, g["s"], g["e"]) for sid, g in gated]
            found = {(c["id"], c["s"], c["e"]) for c in bp1}
            for variant, keep in B_VARIANTS.items():
                kept = {(c["id"], c["s"], c["e"]) for c in bp1 if keep(c)}
                by_ctx = defaultdict(lambda: [0, 0])
                for (sid, g), k in zip(gated, gk):
                    by_ctx[sets["P1"][sid]["ctx"]][0] += k in kept
                    by_ctx[sets["P1"][sid]["ctx"]][1] += 1
                row = {"gate_recall": sum(k in found for k in gk) / max(1, len(gk)),
                       "recall": sum(k in kept for k in gk) / max(1, len(gk)),
                       "by_ctx": {c: x / max(1, n) for c, (x, n) in sorted(by_ctx.items())}}
                for name in ("N3", "N2", "N1full", "N1h"):
                    rows_ = jl(bdir / f"{name}.jsonl")
                    vals = {c["value"]: c for c in rows_ if keep(c)}
                    for v, c in vals.items():
                        if v not in labels and variant != "model":
                            export.setdefault(v, {"value": v, "set": name, "label": "B", "ctx": f"{c['key']}: {v}", "models": []})["models"].append(m)
                    lab = [labels.get(v) for v in vals]
                    row[name] = {"kept": len(vals), "not_pii": lab.count("not"), "unjudged": lab.count(None)}
                for name in ("N1full", "N1h"):
                    bmeta = bdir / f"{name}.meta.json"
                    if bmeta.exists():
                        row[f"ms_p95_{name}"] = json.loads(bmeta.read_text())["ms_p95"]
                b[variant] = row

    if a.export_labels:
        (CACHE / "to-label.jsonl").write_text("".join(json.dumps(v, ensure_ascii=False) + "\n" for v in export.values()))
        print(f"to label: {len(export)} values -> .cache/ner-eval/to-label.jsonl")
    if a.json:
        print(json.dumps(report, ensure_ascii=False, indent=1, default=float))
        return
    for m, r in report.items():
        p1 = r["P1"]
        line = f"{m:11} P1 P {pct(p1['precision'])} R {pct(p1['recall'])} (overlap {pct(p1['recall_overlap'])}) file {pct(p1['file_recall'])} prose {pct(p1['prose_recall'])}"
        if "P2" in r:
            s = r["P2"]
            line += f" | P2 strict PER P{s['strict_PERSON']['P']:.2f}/R{s['strict_PERSON']['R']:.2f} ADDR P{s['strict_ADDRESS']['P']:.2f}/R{s['strict_ADDRESS']['R']:.2f}"
            line += f" | published PER P{s['published_PERSON']['P']:.2f}/R{s['published_PERSON']['R']:.2f} ADDR P{s['published_ADDRESS']['P']:.2f}/R{s['published_ADDRESS']['R']:.2f}"
        print(line)
        for name in ("N1", "N2"):
            if name in r:
                x = r[name]
                vp = f"{pct(x['value_precision'])} [{pct(x['ci'][0])}-{pct(x['ci'][1])}] judged {x['judged']}/{x['of']}" if x["judged"] else "unjudged"
                fp = f" fp/100k {x['fp_per_100k']:.1f}" if x["fp_per_100k"] is not None else ""
                print(f"{'':11} {name}: spans/100k {x['spans_per_100k']:.1f}, distinct {x['distinct']}, value precision {vp}{fp}")
        print(f"{'':11} N3 false positives: {len(r['N3'])}  speed ms/kchar {r.get('speed_ms_per_kchar')}  {r['meta']}  deterministic {r['deterministic']}")
        if "D" in r:
            print(f"{'':11} D: data files real {pct(r['D']['data']['real'])} ({r['D']['data']['judged']}), code files real {pct(r['D']['code']['real'])} ({r['D']['code']['judged']}), P1 file recall overlap {pct(p1['file_recall_overlap'])}")
        for variant, row in r.get("B", {}).items():
            tail = "  ".join(f"{n} {row[n]['kept']}/{row[n]['not_pii']}" + (f"?{row[n]['unjudged']}" if row[n]["unjudged"] else "") for n in ("N3", "N2", "N1full", "N1h"))
            print(f"{'':11} B[{variant}] gate {pct(row['gate_recall'])} recall {pct(row['recall'])} (table {pct(row['by_ctx'].get('table_header', 0))}, json {pct(row['by_ctx'].get('json', 0))})  kept/not {tail}")


if __name__ == "__main__":
    main()
