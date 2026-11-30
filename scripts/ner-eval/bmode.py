"""Mode B confirmation: the model reads "<key>: <value>" for each candidate (gate.py) and the value
is kept when spans of the expected label cover at least 90% of its non-space characters.

usage: python bmode.py <model> [--sets P1,N3,N2,N1full] [--threads 4]
  -> .cache/ner-eval/bpred/<model>/<set>.jsonl: the candidate plus "ok" (confirmed), "score", "ms"
A key/value pair seen before is not run again (tables repeat keys, packages repeat "name: x").
"""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from models import load  # noqa: E402

CACHE = Path(__file__).resolve().parents[2] / ".cache" / "ner-eval"
COVER = 0.9


def confirm(spans, value, want, offset):
    covered = [False] * len(value)
    score = 1.0
    for sp in spans:
        if sp["label"] != want:
            continue
        for i in range(max(0, sp["s"] - offset), min(len(value), sp["e"] - offset)):
            covered[i] = True
        if sp["e"] > offset and sp["s"] < offset + len(value):
            score = min(score, sp["score"])
    chars = [c for c, ch in zip(covered, value) if not ch.isspace()]
    ok = bool(chars) and sum(chars) / len(chars) >= COVER
    return ok, (score if ok else 0.0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("model")
    ap.add_argument("--sets", default="P1,N3,N2,N1full")
    ap.add_argument("--threads", type=int, default=4)
    a = ap.parse_args()
    model = load(a.model, a.threads)
    out_dir = CACHE / "bpred" / a.model
    out_dir.mkdir(parents=True, exist_ok=True)
    for name in a.sets.split(","):
        path = CACHE / "cand" / f"{name}.jsonl"
        if not path.exists():
            continue
        memo, rows, t0, runs = {}, [], time.perf_counter(), []
        for l in path.open():
            c = json.loads(l)
            k = (c["key"], c["value"], c["want"])
            if k not in memo:
                text = f"{c['key']}: {c['value']}"
                t = time.perf_counter()
                spans = model(text)
                runs.append((time.perf_counter() - t) * 1000)
                memo[k] = confirm(spans, c["value"], c["want"], len(c["key"]) + 2)
            c["ok"], c["score"] = memo[k]
            rows.append(c)
        (out_dir / f"{name}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
        runs.sort()
        p = lambda q: runs[min(len(runs) - 1, int(q * len(runs)))] if runs else 0  # noqa: E731
        meta = {"candidates": len(rows), "distinct": len(memo), "confirmed": sum(r["ok"] for r in rows),
                "ms_p50": round(p(0.5), 2), "ms_p95": round(p(0.95), 2), "seconds": round(time.perf_counter() - t0, 1)}
        (out_dir / f"{name}.meta.json").write_text(json.dumps(meta))
        print(f"{a.model} B {name}: {meta}", flush=True)


if __name__ == "__main__":
    main()
