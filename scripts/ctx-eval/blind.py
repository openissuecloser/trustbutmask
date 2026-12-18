"""Second labelling of the synthetic P·H·D texts without their answers (docs/context-block.md "측정 자료").

  uv run --python 3.12 --no-project python blind.py split [--parts 3]   shuffle P·H·D, hide the ids, write .cache/ctx-eval/blind/part<i>.jsonl
                                       ({"x", "text"}) and key.json (x -> id)
  uv run --python 3.12 --no-project python blind.py merge [FILE...]     read blind/answer<i>.jsonl and any FILE given ({"x", "label": "block"|"pass"|"unsure"}),
                                       print agreement, and write data/drop.json: ids where the second
                                       labeller disagreed with the set's answer or was unsure
"""
import json
import random
import sys
from pathlib import Path

from fetch import main_cache

HERE = Path(__file__).resolve().parent


def rows() -> list[dict]:
    out = []
    for f in sorted((HERE / "data").glob("[PHD]-*.jsonl")):
        out += [json.loads(l) for l in f.read_text().splitlines() if l.strip()]
    return out


def split(parts: int) -> None:
    d = main_cache() / "blind"
    d.mkdir(parents=True, exist_ok=True)
    rs = rows()
    random.Random(42).shuffle(rs)
    key, chunks = {}, [[] for _ in range(parts)]
    for k, r in enumerate(rs):
        x = f"x{k:04d}"
        key[x] = r["id"]
        chunks[k % parts].append({"x": x, "text": r["text"]})
    (d / "key.json").write_text(json.dumps(key))
    for i, c in enumerate(chunks):
        (d / f"part{i}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in c))
        print(d / f"part{i}.jsonl", len(c), sum(len(r["text"]) for r in c), "chars")


def merge(extra: list[str]) -> None:
    d = main_cache() / "blind"
    key = json.loads((d / "key.json").read_text())
    by_id = {r["id"]: r for r in rows()}
    answers = {}
    for f in sorted(d.glob("answer*.jsonl")) + [Path(p) for p in extra]:
        for l in f.read_text().splitlines():
            if l.strip():
                a = json.loads(l)
                answers[a["x"]] = a["label"]
    missing = [x for x in key if x not in answers]
    drop, stats = [], {}
    for x, i in key.items():
        s = by_id[i]["set"]
        gold = "block" if s == "P" else "pass"
        got = answers.get(x, "missing")
        st = stats.setdefault(s, {"agree": 0, "disagree": 0, "unsure": 0, "missing": 0})
        if got == gold:
            st["agree"] += 1
        else:
            st["disagree" if got in ("block", "pass") else got if got in st else "unsure"] += 1
            drop.append(i)
    print(json.dumps(stats, indent=1))
    print("missing answers:", len(missing))
    (HERE / "data" / "drop.json").write_text(json.dumps(sorted(drop), indent=0) + "\n")
    print("dropped:", len(drop))


if __name__ == "__main__":
    if sys.argv[1:2] == ["split"]:
        split(int(sys.argv[3]) if sys.argv[2:3] == ["--parts"] else 3)
    elif sys.argv[1:2] == ["merge"]:
        merge(sys.argv[2:])
    else:
        sys.exit(__doc__)
