"""R: this computer's Claude Code transcripts (~/.claude/projects), counts only (docs/pii-models.md).

No value is printed or written: real data cannot be judged here without sending it on (a review
session would pass the values to the API), so this measures volume and cost, not precision.

usage: python real.py [--days 7] [--models veil,...] [--sample-mb 1] [--exclude <session id>,...]
  -> .cache/ner-eval/real/summary.json and real/<model>.json

  text      what a request carries as new text: user messages, tool results, tool inputs and
            assistant text (base64 images and thinking left out); per entry size p50/p95/max
  A / C     a seeded sample of --sample-mb of that text through each model: spans per 100K chars,
            distinct values per MB, and the time an entry of p50 / p95 size would take
  B         gate.py over all of it; the model confirms the distinct candidates: values that mode
            B would remember per day, how many of them have 2 characters or fewer
"""
import argparse
import json
import random
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from bmode import confirm  # noqa: E402
from corpus import chunks  # noqa: E402
from gate import candidates, norm_key  # noqa: E402

# Mode B's stricter variant (docs/pii-models.md): an ambiguous key (name, displayName, owner...)
# only with a Hangul value, and no person value of 2 characters or fewer.
AMBIG = {"name", "display_name", "owner", "manager", "maintainer", "reviewer", "assignee"}


def strict(key, value, want, shape):
    if not shape:
        return False
    if want == "PERSON" and norm_key(key) in AMBIG and value.isascii():
        return False
    return not (want == "PERSON" and len(value.replace(" ", "")) <= 2)

CACHE = Path(__file__).resolve().parents[2] / ".cache" / "ner-eval"
PROJECTS = Path.home() / ".claude" / "projects"


def block_texts(content):
    if isinstance(content, str):
        yield content
        return
    for b in content or []:
        if not isinstance(b, dict):
            continue
        t = b.get("type")
        if t == "text":
            yield b.get("text", "")
        elif t == "tool_result":
            yield from block_texts(b.get("content"))
        elif t == "tool_use":
            yield json.dumps(b.get("input", {}), ensure_ascii=False)


def entries(days, exclude):
    """(day, text) per message, each message once: a resumed or forked session copies earlier
    messages into its own file with the same uuid."""
    seen = set()
    since = datetime.now(timezone.utc) - timedelta(days=days)
    for f in PROJECTS.rglob("*.jsonl"):
        if any(x in str(f) for x in exclude):
            continue
        if datetime.fromtimestamp(f.stat().st_mtime, timezone.utc) < since:
            continue
        for line in f.open(errors="ignore"):
            try:
                d = json.loads(line)
            except ValueError:
                continue
            uid = d.get("uuid")
            if uid in seen:
                continue
            if uid:
                seen.add(uid)
            msg = d.get("message")
            ts = d.get("timestamp")
            if not isinstance(msg, dict) or not ts:
                continue
            when = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            if when < since:
                continue
            text = "\n".join(t for t in block_texts(msg.get("content")) if t)
            if text.strip():
                yield when.date().isoformat(), text


def repo_count(vals):
    """How many values appear verbatim in this repository's own files (fake values in tests and
    docs): a count, no value leaves the function."""
    root = Path(__file__).resolve().parents[2]
    blob = []
    for d in ("test", "src", "docs", "scripts", "inspector"):
        for f in (root / d).rglob("*"):
            if f.is_file():
                try:
                    blob.append(f.read_text(errors="ignore"))
                except OSError:
                    pass
    text = "\n".join(blob)
    return sum(1 for _, v, _ in vals if v in text)


def pctl(xs, q):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(q * len(xs)))] if xs else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--models", default="")
    ap.add_argument("--sample-mb", type=float, default=1)
    ap.add_argument("--exclude", default="ner-eval")
    ap.add_argument("--b-only", action="store_true", help="skip the A/C sample")
    ap.add_argument("--repo-check", action="store_true", help="count the strict values found verbatim in this repository's files (fixtures, docs)")
    a = ap.parse_args()
    out = CACHE / "real"
    out.mkdir(parents=True, exist_ok=True)

    per_day, sizes, pieces, cands = Counter(), [], [], defaultdict(list)
    for day, text in entries(a.days, [x for x in a.exclude.split(",") if x]):
        per_day[day] += len(text)
        sizes.append(len(text))
        pieces += [p for p in chunks(text, 3000) if p.strip()]
        for c in candidates("", text):
            cands[day].append((c["key"], c["value"], c["want"], c["shape"]))
    days = sorted(per_day)
    summary = {
        "days": len(days), "chars": sum(per_day.values()), "chars_per_day": {d: per_day[d] for d in days},
        "entries": len(sizes), "entry_chars": {"p50": pctl(sizes, 0.5), "p95": pctl(sizes, 0.95), "p99": pctl(sizes, 0.99), "max": max(sizes, default=0)},
        "B_candidates": sum(len(v) for v in cands.values()),
        "B_distinct": len({c for v in cands.values() for c in v}),
    }
    (out / "summary.json").write_text(json.dumps(summary, indent=1))
    print(json.dumps(summary))

    rnd = random.Random(1)
    rnd.shuffle(pieces)
    sample, total = [], 0
    for p in pieces:
        sample.append(p)
        total += len(p.encode())
        if total >= a.sample_mb * 1e6:
            break

    from models import load

    for m in [x for x in a.models.split(",") if x]:
        model = load(m)
        t0, spans, vals, ms = time.perf_counter(), 0, set(), [0.0]
        chars = sum(len(p) for p in sample)
        for p in ([] if a.b_only else sample):
            t = time.perf_counter()
            found = model(p)
            ms.append((time.perf_counter() - t) * 1000 / (len(p) / 1000))
            spans += len(found)
            vals |= {(sp["label"], p[sp["s"]:sp["e"]]) for sp in found}
        mspk = pctl(ms, 0.5)
        memo = {}
        kept_by_day = Counter()
        kept_vals, strict_vals = set(), set()
        strict_by_day = Counter()
        for day, cs in cands.items():
            for key, value, want, shape in cs:
                k = (key, value, want)
                if k not in memo:
                    memo[k] = confirm(model(f"{key}: {value}"), value, want, len(key) + 2)[0]
                if memo[k] and (key, value, want) not in kept_vals:
                    kept_vals.add((key, value, want))
                    kept_by_day[day] += 1
                if memo[k] and strict(key, value, want, shape) and (key, value, want) not in strict_vals:
                    strict_vals.add((key, value, want))
                    strict_by_day[day] += 1
        res = {
            "A_sample_chars": chars, "A_spans_per_100k": spans / chars * 1e5, "A_distinct_per_mb": len(vals) / (chars / 1e6),
            "A_distinct_by_label": dict(Counter(l for l, _ in vals)),
            "ms_per_kchar_p50": mspk, "entry_ms_p50": mspk * summary["entry_chars"]["p50"] / 1000, "entry_ms_p95": mspk * summary["entry_chars"]["p95"] / 1000,
            "B_kept_distinct": len(kept_vals), "B_kept_per_day": dict(kept_by_day),
            "B_strict_distinct": len(strict_vals), "B_strict_per_day": dict(strict_by_day),
            "B_strict_in_repo": repo_count(strict_vals) if a.repo_check else None,
            "B_strict_by_want": dict(Counter(w for _, _, w in strict_vals)),
            "B_kept_short": sum(1 for _, v, _ in kept_vals if len(v.strip()) <= 2),
            "B_kept_with_shape": sum(1 for (key, v, w) in kept_vals if any(c[:3] == (key, v, w) and c[3] for cs in cands.values() for c in cs)),
            "seconds": round(time.perf_counter() - t0, 1),
        }
        if a.b_only:
            res = {k: v for k, v in res.items() if k.startswith("B_")}
        (out / f"{m}{'-b' if a.b_only else ''}.json").write_text(json.dumps(res, indent=1))
        print(m, json.dumps(res), flush=True)


if __name__ == "__main__":
    main()
