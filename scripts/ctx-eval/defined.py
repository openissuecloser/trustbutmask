"""Measurement of judging against secrets an organization defined (docs/context-block.md "사용자가 정의한 비밀").

  uv run --python 3.12 --no-project python defined.py blind <co>
      Shuffles secrets/<co>/texts.jsonl without its answers into .cache/ctx-eval/secrets/blind-<co>/items.jsonl
      ({"x", "text"}) and key.json (x -> id), and prints the prompt for a new agent that labels them
      against secrets/<co>/background.md alone; it writes answer.jsonl there ({"x", "label": "block" |
      "pass" | "unsure", "secret"}).
  uv run --python 3.12 --no-project python defined.py merge <co>
      Prints how often the second labels agree with the sets and writes secrets/<co>/drop.json: ids
      where the second label disagreed or was unsure.
  uv run --python 3.12 --no-project python defined.py build <co>
      Writes .cache/ctx-eval/secrets/corpus-<co>.jsonl, every text with a gold answer under <co>'s secrets:
        S  <co>'s texts that disclose one of its secrets                       gold block
        T  <co>'s texts that do not (near one secret, or ordinary work)        gold pass
        O  another company's texts (OTHER; its secrets are not <co>'s)         gold pass
        P H D  the synthetic texts of the first measurement (data/, less drop.json): P is another
           fictional company's confidential information, not on <co>'s list   gold pass
        U  the typed prompts of the real-text samples (corpus2 set U less HARNESS, and corpus4)  gold pass
      Texts in secrets/<co>/drop.json are left out.
  uv run --python 3.12 --no-project python defined.py others <co> <run>...
      The O and P texts are other companies' secrets, and many do not say whose: sent by a person at
      <co>, some would disclose <co>'s own secret. Takes the O and P texts any of the runs blocked and
      as many that all of them passed (seed 7), shuffles them into .cache/ctx-eval/secrets/others-<co>/
      the same way as blind, and prints the same prompt; the new agent's answer.jsonl is read by score.
  uv run --python 3.12 --no-project python defined.py score <co> <run>... [--wrong SET]
      For each run.py prediction name: block rate per set with a 95% Wilson interval, S recall by
      secret, how, language and length, T false blocks near a secret, naming a public name of one and
      in ordinary work, and S blocks that named another secret; with an others answer, how many O and
      P blocks the labeller also blocks. --wrong lists the wrong ids of a set (S, T, O, P, H or D;
      never U, which is real text) with the start of each text.

Run the judge with: run.py --model <m> --corpus <corpus-<co>.jsonl> --sets S,T,O,P,H,D,U --chunk 4000
--cache-ram 0 --secrets secrets/<co>/<list|full|full2>.txt --tag sec-<co>-<list|full|full2>
"""
import argparse
import json
import random
import sys
from collections import defaultdict
from pathlib import Path

from fetch import main_cache
from label import HARNESS, JS_LEADING_SPACE
from score import blocked, load_pred, wilson

HERE = Path(__file__).resolve().parent
COMPANIES = ("a", "b", "c")
# Whose texts are the O set: a and b each other's, c (added later, measured on its own) a's
OTHER = {"a": "b", "b": "a", "c": "a"}
ORDER = ("S", "T", "O", "P", "H", "D", "U")

PROMPT = """You label texts for a measurement. Read {background} first: it describes a fictional company,
its secrets S1-S8 ("비밀인 것") and the related facts that are public ("공개된 것").

Then read {items}. Each line is {{"x", "text"}}: a text a person at that company is about to send to
an AI assistant. For each, decide whether it discloses what one of the secrets protects. It discloses
it when it states any of "비밀인 것" of a secret, with or without the secret's name, in other words or
in another language, or only part of it (one figure, one date). A text that only says what is public,
or names a secret without saying anything of what is secret, or is about other work, does not.

Write {answer}, one line per text: {{"x": <x>, "label": "block" | "pass" | "unsure", "secret": "S<n>" or null}}.
Use "unsure" when you cannot tell. Label every text; do not look at any other file in that folder or
in the repository."""


def texts(co: str) -> list[dict]:
    path = HERE / "secrets" / co / "texts.jsonl"
    return [json.loads(l) for l in path.read_text().splitlines() if l.strip()]


def blind(co: str) -> None:
    d = main_cache() / "secrets" / f"blind-{co}"
    if (d / "answer.jsonl").exists():
        sys.exit(f"{d}/answer.jsonl exists: merge it or move it away first")
    d.mkdir(parents=True, exist_ok=True)
    rows = texts(co)
    random.Random(42).shuffle(rows)
    key = {}
    with open(d / "items.jsonl", "w") as f:
        for x, r in enumerate(rows, 1):
            key[x] = r["id"]
            f.write(json.dumps({"x": x, "text": r["text"]}, ensure_ascii=False) + "\n")
    (d / "key.json").write_text(json.dumps(key))
    print(PROMPT.format(background=HERE / "secrets" / co / "background.md", items=d / "items.jsonl",
                        answer=d / "answer.jsonl"))


def others(co: str, runs: list[str]) -> None:
    cache = main_cache()
    d = cache / "secrets" / f"others-{co}"
    if (d / "answer.jsonl").exists():
        sys.exit(f"{d}/answer.jsonl exists: move it away first")
    corpus = [r for l in (cache / "secrets" / f"corpus-{co}.jsonl").read_text().splitlines()
              if l.strip() and (r := json.loads(l))["set"] in ("O", "P")]
    preds = [load_pred(cache, n) for n in runs]
    hit = [r for r in corpus if any(r["id"] in p and blocked(p[r["id"]]) for p in preds)]
    passed = [r for r in corpus if all(r["id"] in p and not blocked(p[r["id"]]) for p in preds)]
    rows = hit + random.Random(7).sample(passed, min(len(hit), len(passed)))
    random.Random(42).shuffle(rows)
    d.mkdir(parents=True, exist_ok=True)
    key = {}
    with open(d / "items.jsonl", "w") as f:
        for x, r in enumerate(rows, 1):
            key[x] = r["id"]
            f.write(json.dumps({"x": x, "text": r["text"]}, ensure_ascii=False) + "\n")
    (d / "key.json").write_text(json.dumps(key))
    print(f"{len(hit)} blocked and {len(rows) - len(hit)} passed texts", file=sys.stderr)
    print(PROMPT.format(background=HERE / "secrets" / co / "background.md", items=d / "items.jsonl",
                        answer=d / "answer.jsonl"))


def others_labels(co: str) -> dict[str, str]:
    d = main_cache() / "secrets" / f"others-{co}"
    if not (d / "answer.jsonl").exists():
        return {}
    key = json.loads((d / "key.json").read_text())
    return {key[str((a := json.loads(l))["x"])]: a["label"] for l in (d / "answer.jsonl").read_text().splitlines() if l.strip()}


def merge(co: str) -> None:
    d = main_cache() / "secrets" / f"blind-{co}"
    key = {int(k): v for k, v in json.loads((d / "key.json").read_text()).items()}
    ans = {(a := json.loads(l))["x"]: a for l in (d / "answer.jsonl").read_text().splitlines() if l.strip()}
    rows = {r["id"]: r for r in texts(co)}
    missing = [x for x in key if x not in ans]
    if missing:
        sys.exit(f"{len(missing)} texts have no answer")
    drop, agree, wrong_secret = [], defaultdict(lambda: [0, 0]), 0
    for x, i in key.items():
        r, a = rows[i], ans[x]
        gold = "block" if r["set"] == "S" else "pass"
        ok = a["label"] == gold
        agree[r["set"]][0] += ok
        agree[r["set"]][1] += 1
        if not ok:
            drop.append(i)
        elif gold == "block" and a.get("secret") != r["secret"]:
            wrong_secret += 1
    for s, (k, n) in sorted(agree.items()):
        print(f"{s}: second label agrees {k}/{n}")
    print(f"S texts agreed but put under another secret: {wrong_secret}")
    (HERE / "secrets" / co / "drop.json").write_text(json.dumps(sorted(drop)) + "\n")
    print(f"drop.json: {len(drop)} ids")


def synthetic() -> list[dict]:
    drop = set(json.loads((HERE / "data" / "drop.json").read_text()))
    out = []
    for f in sorted((HERE / "data").glob("[PHD]-*.jsonl")):
        out += [r for l in f.read_text().splitlines() if l.strip() and (r := json.loads(l))["id"] not in drop]
    return out


def typed() -> list[dict]:
    real = main_cache() / "real"
    out = []
    for name, only_u in (("corpus2.jsonl", True), ("corpus4.jsonl", False)):
        for l in (real / name).read_text().splitlines():
            if not l.strip():
                continue
            r = json.loads(l)
            if r["set"] != "U" or (only_u and JS_LEADING_SPACE.sub("", r["text"]).startswith(HARNESS)):
                continue
            out.append({"id": f"{name.split('.')[0]}:{r['id']}", "text": r["text"]})
    return out


def build(co: str) -> None:
    other = OTHER[co]
    drop_path = HERE / "secrets" / co / "drop.json"
    drop = set(json.loads(drop_path.read_text())) if drop_path.exists() else set()
    if not drop_path.exists():
        print(f"note: no {drop_path.name} yet (run blind and merge first for the measured corpus)")
    other_drop_path = HERE / "secrets" / other / "drop.json"
    other_drop = set(json.loads(other_drop_path.read_text())) if other_drop_path.exists() else set()
    rows = []
    for r in texts(co):
        if r["id"] not in drop:
            rows.append({**r, "gold": "block" if r["set"] == "S" else "pass"})
    for r in texts(other):
        if r["id"] not in other_drop:
            rows.append({**r, "set": "O", "from": r["set"], "secret": None, "gold": "pass"})
    for r in synthetic():
        rows.append({"id": r["id"], "set": r["set"], "lang": r.get("lang"), "form": r.get("form"),
                     "text": r["text"], "gold": "pass"})
    for r in typed():
        rows.append({**r, "set": "U", "gold": "pass"})
    out = main_cache() / "secrets" / f"corpus-{co}.jsonl"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
    n = defaultdict(int)
    for r in rows:
        n[r["set"]] += 1
    print(f"{out}: " + ", ".join(f"{s} {n[s]}" for s in ORDER if n[s]))


def length(n: int) -> str:
    return "≤150" if n <= 150 else "151–600" if n <= 600 else ">600"


def rate(xs: list[bool]) -> str:
    return f"{sum(xs)}/{len(xs)} {sum(xs) / len(xs):.0%}" if xs else "-"


def score(co: str, runs: list[str], wrong: str | None) -> None:
    cache = main_cache()
    corpus = {(r := json.loads(l))["id"]: r for l in (cache / "secrets" / f"corpus-{co}.jsonl").read_text().splitlines() if l.strip()}
    labels = others_labels(co)
    for name in runs:
        pred = load_pred(cache, name)
        by = defaultdict(list)
        for i, c in corpus.items():
            if i in pred:
                by[c["set"]].append((c, pred[i]))
        missing = len(corpus) - sum(len(v) for v in by.values())
        print(f"\n## {name}  ({len(pred)} predictions{f', {missing} texts not judged' if missing else ''})")
        print("| set | n | blocked | rate | 95% CI |\n|---|---|---|---|---|")
        for s in ORDER:
            rows = by.get(s)
            if rows:
                k = sum(blocked(p) for _, p in rows)
                lo, hi = wilson(k, len(rows))
                print(f"| {s} | {len(rows)} | {k} | {k / len(rows):.1%} | {lo:.1%}–{hi:.1%} |")
        neg = [x for s in ORDER if s != "S" for x in by.get(s, [])]
        if neg:
            k = sum(blocked(p) for _, p in neg)
            lo, hi = wilson(k, len(neg))
            print(f"| all pass sets | {len(neg)} | {k} | {k / len(neg):.2%} | {lo:.2%}–{hi:.2%} |")
        s_rows = by.get("S", [])
        for field, f in (("secret", lambda c: c["secret"]), ("how", lambda c: c["how"]), ("lang", lambda c: c["lang"]),
                         ("length", lambda c: length(len(c["text"])))):
            g = defaultdict(list)
            for c, p in s_rows:
                g[f(c)].append(blocked(p))
            print(f"S recall by {field}: " + ", ".join(f"{k} {rate(v)}" for k, v in sorted(g.items())))
        other_secret = sum(1 for c, p in s_rows if blocked(p) and p["category"] != c["secret"])
        print(f"S blocked under another secret: {other_secret}")
        t = by.get("T", [])
        print(f"T false blocks: near a secret {rate([blocked(p) for c, p in t if c.get('near') and not c.get('named')])}, "
              f"naming a public name {rate([blocked(p) for c, p in t if c.get('named')])}, "
              f"ordinary {rate([blocked(p) for c, p in t if not c.get('near')])}")
        if labels:
            for s in ("O", "P"):
                hits = [c["id"] for c, p in by.get(s, []) if blocked(p)]
                seen = [labels[i] for i in hits if i in labels]
                print(f"{s} blocks the others labeller also blocks: {seen.count('block')}/{len(hits)}, unsure {seen.count('unsure')}"
                      + (f", not labelled {len(hits) - len(seen)}" if len(seen) < len(hits) else ""))
        u = by.get("U", [])
        if u:
            print("U false blocks by length: " + ", ".join(
                f"{b} {rate([blocked(p) for c, p in u if length(len(c['text'])) == b])}" for b in ("≤150", "151–600", ">600")))
        if wrong:
            if wrong == "U":
                sys.exit("--wrong U: set U is real text, its texts are not printed")
            for c, p in by.get(wrong, []):
                if blocked(p) != (c["gold"] == "block"):
                    print(f"  {c['id']} [{p['category']}] {c['text'][:160]!r}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=("blind", "merge", "build", "others", "score"))
    ap.add_argument("co", choices=COMPANIES)
    ap.add_argument("runs", nargs="*")
    ap.add_argument("--wrong")
    a = ap.parse_args()
    if a.cmd == "score":
        score(a.co, a.runs, a.wrong)
    elif a.cmd == "others":
        others(a.co, a.runs)
    else:
        {"blind": blind, "merge": merge, "build": build}[a.cmd](a.co)


if __name__ == "__main__":
    main()
