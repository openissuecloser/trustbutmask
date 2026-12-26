"""Scores run.py predictions against the gold answers (docs/context-block.md "지표").

For each prediction file: block rate per set with a 95% Wilson interval (recall for P·L·I, false
block rate for the rest), P recall split by category, form, language and cue, judge time p50/p95
by text length, peak memory and load time from the .meta.json, and "error" answers (unparseable
output counts as block: a judge that fails blocks).

--pair A B: share of texts where two runs of the same model agree (consistency).
--wrong SET: list ids of the wrong answers in that set; --peek N also shows the start of N of them.
--corpus FILE: score predictions of another corpus (real.ts: sets U,R,A,W, or only U with --prompts; no gold answers, so only
block rates and times; which blocks are right is labelled by hand, docs/context-block.md "실제 글").

usage: uv run --python 3.12 --no-project python score.py <model>[-<tag>] ... [--pair A B] [--wrong SET [--peek N]] [--corpus FILE]
"""
import argparse
import json
import math
from collections import defaultdict
from pathlib import Path

from fetch import main_cache

BLOCK_SETS = ("P", "L", "I")
ORDER = ("P", "L", "I", "H", "D", "N1", "N1d", "N2", "NL", "U", "R", "A", "W")


def wilson(k: int, n: int) -> tuple[float, float]:
    if n == 0:
        return (0.0, 0.0)
    z, p = 1.96, k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (max(0.0, c - h), min(1.0, c + h))


def pct(q: list[float], p: float) -> float:
    if not q:
        return float("nan")
    q = sorted(q)
    return q[min(len(q) - 1, int(math.ceil(p * len(q))) - 1)]


def load_pred(cache: Path, name: str) -> dict[str, dict]:
    path = cache / "pred" / f"{name}.jsonl"
    return {(r := json.loads(l))["id"]: r for l in path.read_text().splitlines() if l.strip()}


def blocked(p: dict) -> bool:
    return p["verdict"] != "pass"


def report(cache: Path, corpus: dict[str, dict], name: str, wrong: str | None, peek: int = 0) -> None:
    pred = load_pred(cache, name)
    print(f"\n## {name}  ({len(pred)} texts)")
    meta_path = cache / "pred" / f"{name}.meta.json"
    if meta_path.exists():
        m = json.loads(meta_path.read_text())
        n = len(m.get("runs", []))
        print(f"{f'latest of {n} recorded run(s)' if n else 'latest run'}: model {m['gguf_mb']} MB, load {m['load_ms'] / 1000:.1f}s, peak RSS {m['peak_rss_mb']} MB, chunk {m['chunk']}, think {m['think']}")
    errors = sum(1 for p in pred.values() if p["verdict"] == "error")
    if errors:
        print(f"unparseable answers: {errors} (counted as block)")

    by_set: dict[str, list[tuple[dict, dict]]] = defaultdict(list)
    for i, p in pred.items():
        if i in corpus:
            by_set[corpus[i]["set"]].append((corpus[i], p))
    print("\n| set | n | blocked | rate | 95% CI |\n|---|---|---|---|---|")
    for s in ORDER:
        rows = by_set.get(s)
        if not rows:
            continue
        k = sum(blocked(p) for _, p in rows)
        lo, hi = wilson(k, len(rows))
        print(f"| {s} | {len(rows)} | {k} | {k / len(rows):.1%} | {lo:.1%}–{hi:.1%} |")
    real = [x for s in ("U", "R", "A", "W") for x in by_set.get(s, [])]
    if real:
        k = sum(blocked(p) for _, p in real)
        lo, hi = wilson(k, len(real))
        print(f"| U+R+A+W | {len(real)} | {k} | {k / len(real):.2%} | {lo:.2%}–{hi:.2%} |")
    neg = [x for s in ("D", "N1", "N1d", "N2") for x in by_set.get(s, [])]
    if neg:
        k = sum(blocked(p) for _, p in neg)
        lo, hi = wilson(k, len(neg))
        print(f"| N+D | {len(neg)} | {k} | {k / len(neg):.2%} | {lo:.2%}–{hi:.2%} |")

    if by_set.get("P"):
        for field in ("category", "form", "lang", "cue"):
            g: dict[str, list[bool]] = defaultdict(list)
            for c, p in by_set["P"]:
                g[str(c.get(field))].append(blocked(p))
            print(f"P recall by {field}: " + ", ".join(f"{k} {sum(v) / len(v):.0%} ({len(v)})" for k, v in sorted(g.items())))
    if by_set.get("H"):
        g = defaultdict(list)
        for c, p in by_set["H"]:
            g[c.get("form")].append(blocked(p))
        print("H false block by form: " + ", ".join(f"{k} {sum(v) / len(v):.0%} ({len(v)})" for k, v in sorted(g.items())))

    buckets: dict[str, list[float]] = defaultdict(list)
    for p in pred.values():
        n = p["chars"]
        b = "≤1K" if n <= 1000 else "1–4K" if n <= 4000 else ">4K"
        buckets[b].append(p["ms"])
    print("time ms p50/p95: " + ", ".join(f"{b} {pct(v, .5):.0f}/{pct(v, .95):.0f} ({len(v)})" for b, v in buckets.items()))

    if wrong:
        bad = [(c, p) for c, p in by_set.get(wrong, []) if blocked(p) != (c["gold"] == "block")]
        print(f"wrong in {wrong}: {' '.join(c['id'] for c, _ in bad)}")
        if peek:
            # The sets are synthetic or public text, so showing the start of each is fine.
            for c, p in bad[:peek]:
                print(f"  {c['id']} [{p['category']}] {c['text'][:160]!r}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*")
    ap.add_argument("--pair", nargs=2)
    ap.add_argument("--wrong")
    ap.add_argument("--peek", type=int, default=0, help="with --wrong, show the start of N wrong texts")
    ap.add_argument("--corpus", help="corpus file (default .cache/ctx-eval/corpus.jsonl)")
    a = ap.parse_args()
    cache = main_cache()
    if a.corpus and a.wrong:
        ap.error("--wrong needs gold answers, which --corpus files do not have")
    corpus_path = Path(a.corpus) if a.corpus else cache / "corpus.jsonl"
    corpus = {(r := json.loads(l))["id"]: r for l in corpus_path.read_text().splitlines() if l.strip()}
    for n in a.names:
        report(cache, corpus, n, a.wrong, a.peek)
    if a.pair:
        x, y = (load_pred(cache, n) for n in a.pair)
        both = x.keys() & y.keys()
        same = sum(blocked(x[i]) == blocked(y[i]) for i in both)
        print(f"\nconsistency {a.pair[0]} vs {a.pair[1]}: {same}/{len(both)} = {same / max(1, len(both)):.2%}")


if __name__ == "__main__":
    main()
