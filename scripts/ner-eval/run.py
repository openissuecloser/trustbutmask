"""Run one model over corpus sets: .cache/ner-eval/pred/<model>/<set>.jsonl and meta.json.

usage: python run.py <model> [--sets P1,N3,...] [--threads 4] [--limit N] [--repeat-check 50] [--no-merge] [--kinds] [--out DIR]
  --no-merge: keep adjacent spans of one label apart; results go to pred/<model>+nomerge
  --kinds: the kinds other than names and addresses (models.KIND_MAP); results go to pred/<model>+kinds

Each prediction line: {"id", "spans": [...], "ms"}. meta.json: load time, peak memory, model size
on disk, and whether a second run over the first --repeat-check samples gave the same spans.
"""
import argparse
import json
import resource
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from models import MODELS_DIR, load  # noqa: E402

CACHE = Path(__file__).resolve().parents[2] / ".cache" / "ner-eval"


def disk_mb(name):
    # Files the model needs; huggingface_hub keeps its own .cache folder inside the download.
    root = MODELS_DIR / name
    return round(sum(p.stat().st_size for p in root.rglob("*") if p.is_file() and ".cache" not in p.relative_to(root).parts) / 1e6)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("model")
    ap.add_argument("--sets", default="P1,N3,P2,N1,N2")
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--repeat-check", type=int, default=50)
    ap.add_argument("--corpus", default=str(CACHE / "corpus"))
    ap.add_argument("--out", default=str(CACHE / "pred"))
    ap.add_argument("--no-merge", action="store_true")
    ap.add_argument("--kinds", action="store_true")
    a = ap.parse_args()
    import models

    models.MERGE = not a.no_merge
    models.KINDS = a.kinds

    t0 = time.perf_counter()
    model = load(a.model, a.threads)
    load_s = time.perf_counter() - t0
    out_dir = Path(a.out) / (a.model + ("+nomerge" if a.no_merge else "") + ("+kinds" if a.kinds else ""))
    out_dir.mkdir(parents=True, exist_ok=True)
    meta_path = out_dir / "meta.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    meta.update({"model": a.model, "threads": a.threads, "load_s": round(load_s, 2), "disk_mb": disk_mb(a.model)})

    for name in a.sets.split(","):
        path = Path(a.corpus) / f"{name}.jsonl"
        if not path.exists():
            print(f"{a.model} {name}: no corpus", file=sys.stderr)
            continue
        samples = [json.loads(l) for l in path.open()]
        if a.limit:
            samples = samples[: a.limit]
        t_set = time.perf_counter()
        unloc_before = getattr(model, "unlocatable", 0)
        first = {}
        with open(out_dir / f"{name}.jsonl", "w") as fh:
            for i, s in enumerate(samples):
                t = time.perf_counter()
                spans = model(s["text"])
                ms = (time.perf_counter() - t) * 1000
                if i < a.repeat_check:
                    first[s["id"]] = (s["text"], spans)
                fh.write(json.dumps({"id": s["id"], "spans": spans, "ms": round(ms, 2), "chars": len(s["text"])}, ensure_ascii=False) + "\n")
        unloc = getattr(model, "unlocatable", None)
        same = all(model(text) == spans for text, spans in first.values())
        meta.setdefault("sets", {})[name] = {"samples": len(samples), "seconds": round(time.perf_counter() - t_set, 1), "deterministic": same}
        if unloc is not None:  # a generative model's values not in the text, this set only
            meta["sets"][name]["unlocatable"] = unloc - unloc_before
            model.unlocatable = unloc  # the repeat check ran the model again: not counted
        print(f"{a.model} {name}: {len(samples)} samples in {time.perf_counter() - t_set:.0f}s, repeat same: {same}", flush=True)

    meta["peak_rss_mb"] = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e6)  # bytes on macOS
    meta_path.write_text(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
