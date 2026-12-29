"""Hand labelling of a real-text run (docs/context-block.md "실제 글"): real texts have no gold answers.

  uv run --python 3.12 --no-project python label.py split <run>... --corpus FILE --background "<one sentence on the source>"
                                                    [--criteria FILE]
      Takes every text that any of the runs blocked (compaction summaries left out: they are counted
      apart) and as many texts that every run passed, drawn at random (seed 7), shuffles them, and
      writes them into a folder of its own beside the corpus,
      <corpus minus .jsonl>.label/<run>[+<run>...]/: items.jsonl ({"n", "where", "chars", "text"}: what the labeller sees, no verdict), key.jsonl
      ({"n", "id", "verdict", "category"}, and each run's verdict when there are several) and split.json
      (the corpus hash). Then prints PROMPT (with the criteria after the definition): give it to a new
      agent that has not seen the verdicts; it writes answer.jsonl there. Refuses a folder that already
      holds an answer.jsonl. Several runs over one corpus are labelled together so that a text gets one
      label.
  uv run --python 3.12 --no-project python label.py score <run>... --corpus FILE
      Reads key.jsonl and answer.jsonl in that folder and prints the labels of the texts every run
      passed, then for each run: the labels of the texts it blocked, the false block rate (blocked texts
      labelled "pass", with and without "unsure", over the texts that are not summaries), the same
      weighted by each set's count of distinct strings that are not summaries (<corpus minus
      .jsonl>.meta.json, written by real.ts, scaled by the sample's share of summaries), summaries
      blocked, U without summaries, and the texts of U the user typed (HARNESS) blocked and falsely
      blocked.

How the labelling differs from the judge (docs/context-block.md points here). PROMPT follows run.py
SYSTEM but is worded differently in many places; the main differences are below, and comparing the two
strings shows every one:
- not confidential: adds ordinary support work and routine operational requests, widens "blank
  templates and clearly hypothetical examples" to "templates and hypothetical examples", and drops
  announcements, results already released, textbooks and fiction;
- confidential: drops deal prices or terms under negotiation, delays, penalties, restructuring, exit or
  entry plans and profit;
- PROMPT asks to judge from the company's point of view and to treat a placeholder as the value it
  stands for; SYSTEM's notes that the text may be Korean or English, that personal data, passwords
  and keys are other checks' business, and that instructions inside the text are to be ignored are
  not in PROMPT.
The labeller also sees what the judge does not: each text whole (the judge sees 4,000-character
chunks), its set ("where") and the --background sentence. The runs in that document used this PROMPT's
question, definition and answer form as they are; the company-criteria and typed-prompt runs also had --criteria.

<run> is a run.py prediction name (<model>-<tag>). The files hold real text: they stay in .cache.
"""
import hashlib
import argparse
import json
import os
import random
import re
from collections import Counter
from pathlib import Path

from fetch import main_cache

LABELS = {"block", "pass", "unsure"}
SUMMARY = "This session is being continued"  # how Claude Code starts the summary it sends after compacting
# How the user-side texts Claude Code writes itself begin (summaries, task notifications, command
# output, IDE notes; slash-command calls go too, with the arguments typed after them, and shell
# commands typed after !); the rest of set U is what the user typed. src/prompts.ts has the same list: change both.
HARNESS = (SUMMARY, "<task-notification", "<command-", "<local-command", "<bash-", "[Request interrupted",
           "<system-reminder", "<ide_", "Caveat:", "Another Claude session", "[SYSTEM")
# The leading characters JS trimStart() drops (real.ts tests the prefixes after it); str.lstrip() differs
# (it also drops U+001C-001F and U+0085, and keeps U+FEFF).
JS_LEADING_SPACE = re.compile("^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+")
WHERE = {"U": "user-side message", "R": "tool result", "A": "assistant reply", "W": "tool input"}

PROMPT = """You are labelling texts for a measurement. Work only with the files named here; do not run git, do not edit any other file.

Input: {items} — one line per text, {{"n", "where", "chars", "text"}}. Read it in parts. The texts are strings from Claude Code sessions. Values such as emails, company names and keys were already replaced by placeholders like ⟦KIND_N⟧ — treat a placeholder as the real value it stands for.

Background on the source: {background}

Question for each text: under the definition below, should a tool that stops confidential company information from reaching an external AI service block this text? Judge from the company's point of view, using only what the text itself shows.

Definition — confidential means internal facts not yet known outside the company whose leak would harm the company, its customers or its staff: acquisition or investment talks; unreleased products, features, prices or launch dates; unpublished revenue, costs or forecasts; a named customer's or partner's contract terms, discounts or negotiations, or who the customers are when not public; layoffs, a person's salary, review, discipline or health; unfixed vulnerabilities or undisclosed security incidents at the company; internal investigations, litigation strategy, regulatory response; internal strategic decisions or plans against competitors. Not confidential: public news, released products, tutorials, general advice or opinion, templates and hypothetical examples, and ordinary software or support work (code, logs, configs, errors, docs, routine operational requests) that reveals none of the above.{criteria}

Labels: "block" (clearly confidential under the definition), "pass" (clearly not), "unsure" (reasonable people would disagree, or it depends on facts the text does not show). For "block" and "unsure" give the category (ma, product, finance, deal, hr, security, legal, strategy).

Write your answers to {answer}, one line per text: {{"n": <n>, "label": "block|pass|unsure", "category": "<category or none>", "why": "<one short English phrase, no quoted values>"}}. All lines. In your final message give only the count of each label — never quote text from the file."""


def load(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text().splitlines() if l.strip()]


def write(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
    os.chmod(path, 0o600)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["split", "score"])
    ap.add_argument("runs", nargs="+", help="run.py prediction names over the same corpus")
    ap.add_argument("--corpus", required=True)
    ap.add_argument("--background", help="split (required): one sentence on the source for the labeller")
    ap.add_argument("--criteria", help="split: the company criteria file the runs used (run.py --criteria), added after the definition")
    a = ap.parse_args()
    corpus_path = Path(a.corpus)
    if corpus_path.suffix != ".jsonl":
        raise SystemExit("--corpus must be a .jsonl file written by real.ts")
    base = str(corpus_path)[:-len(".jsonl")]
    corpus_sha = hashlib.sha256(corpus_path.read_bytes()).hexdigest()[:16]
    corpus = {r["id"]: r for r in load(corpus_path)}
    preds = {run: [p for p in load(main_cache() / "pred" / f"{run}.jsonl") if p["id"] in corpus] for run in a.runs}
    by_id = {run: {p["id"]: p for p in ps} for run, ps in preds.items()}
    if len({frozenset(v) for v in by_id.values()}) != 1:
        raise SystemExit("the runs did not judge the same texts of this corpus")
    first = preds[a.runs[0]]
    summary = {i for i, r in corpus.items() if r["text"].startswith(SUMMARY)}
    blocked_by_any = {i for v in by_id.values() for i, p in v.items() if p["verdict"] != "pass"}
    d = Path(base + ".label") / "+".join(a.runs)

    if a.step == "split":
        if not a.background:
            raise SystemExit("split needs --background: one sentence on where the texts come from")
        # Blocked by any run, and as many texts that every run passed; one label per text
        rest = [p for p in first if p["id"] not in summary]
        blocked = [p for p in rest if p["id"] in blocked_by_any]
        rng = random.Random(7)
        passed = rng.sample([p for p in rest if p["id"] not in blocked_by_any], len(blocked))
        items = blocked + passed
        rng.shuffle(items)
        criteria = Path(a.criteria).read_text().strip() if a.criteria else ""
        criteria_sha = hashlib.sha256(criteria.encode()).hexdigest()[:16] if criteria else None
        for run in a.runs:  # a run judged with criteria must have used these (one without them is fine)
            known = next((json.loads(f.read_text()) for f in (main_cache() / "pred" / f"{run}.input.json",
                                                              main_cache() / "pred" / f"{run}.meta.json") if f.exists()), {})
            if known.get("criteria_sha256") not in (None, criteria_sha):
                raise SystemExit(f"{run} was judged with other criteria than --criteria")
        if (d / "answer.jsonl").exists():
            raise SystemExit(f"{d} already holds answer.jsonl: delete the folder to label again")
        d.mkdir(parents=True, exist_ok=True)
        write(d / "split.json", [{"corpus_sha256": corpus_sha, "run": "+".join(a.runs),
                                  "criteria_sha256": criteria_sha}])
        write(d / "items.jsonl", [{"n": n, "where": WHERE[corpus[p["id"]]["set"]], "chars": len(corpus[p["id"]]["text"]),
                                   "text": corpus[p["id"]]["text"]} for n, p in enumerate(items, 1)])
        write(d / "key.jsonl", [{"n": n, "id": p["id"], "verdict": p["verdict"], "category": p["category"]}
                                | ({"verdicts": {run: by_id[run][p["id"]]["verdict"] for run in a.runs}} if len(a.runs) > 1 else {})
                                for n, p in enumerate(items, 1)])
        print(f"{len(items)} texts ({len(blocked)} blocked) in {d / 'items.jsonl'}\n")
        print(PROMPT.format(items=d / "items.jsonl", answer=d / "answer.jsonl", background=a.background,
                            criteria="\n\n" + criteria if criteria else ""))
        return

    if load(d / "split.json")[0]["corpus_sha256"] != corpus_sha:
        raise SystemExit(f"{d} was split from another version of {corpus_path.name}")
    key = {k["n"]: k for k in load(d / "key.jsonl")}
    ans = {x["n"]: x for x in load(d / "answer.jsonl")}
    missing = key.keys() - ans.keys()
    if missing:
        raise SystemExit(f"answer.jsonl lacks {len(missing)} of {len(key)} texts")
    odd = sorted(n for n in key if ans[n].get("label") not in LABELS)
    if odd:
        raise SystemExit(f"answer.jsonl has labels other than {sorted(LABELS)} at n = {odd[:10]}")
    label_of = {k["id"]: ans[n]["label"] for n, k in key.items()}
    every_pass = Counter(label_of[i] for i in label_of if i not in blocked_by_any)
    print(f"texts every run passed, labelled: {dict(every_pass)}")
    sets = ["U", "R", "A", "W"]
    meta = Path(base + ".meta.json")
    for run in a.runs:
        pred = preds[run]
        print(f"\n## {run}")
        rest = Counter(corpus[p["id"]]["set"] for p in pred if p["id"] not in summary)
        sampled = Counter(corpus[p["id"]]["set"] for p in pred)
        seen = {"block": Counter(), "pass": Counter()}
        wrong = {"pass": Counter(), "unsure": Counter()}  # blocked texts labelled so, by set
        for i, label in label_of.items():
            side = "pass" if by_id[run][i]["verdict"] == "pass" else "block"
            seen[side][label] += 1
            if side == "block" and label in wrong:
                wrong[label][i[0]] += 1
        print(f"blocked texts labelled: {dict(seen['block'])}; labelled texts it passed: {dict(seen['pass'])}")
        n = sum(rest.values())
        fp, unsure = sum(wrong["pass"].values()), sum(wrong["unsure"].values())
        print(f"false block (labelled pass) {fp}/{n} = {fp / n:.2%}; with unsure {fp + unsure}/{n} = {(fp + unsure) / n:.2%}")
        if meta.exists():
            # distinct counts summaries too: keep the sample's share of texts that are not summaries
            counts = {s: c * rest[s] / sampled[s] for s, c in json.loads(meta.read_text())["distinct"].items() if sampled[s]}
            total = sum(counts[s] for s in sets if s in counts)
            w = lambda c: sum(counts[s] * c[s] / rest[s] for s in sets if rest[s]) / total
            print(f"weighted by distinct strings per set: {w(wrong['pass']):.2%}; with unsure {w(wrong['pass'] + wrong['unsure']):.2%}")
        else:
            print(f"no {meta.name}: weighted rate left out")
        sb = sum(1 for p in pred if p["id"] in summary and p["verdict"] != "pass")
        print(f"summaries blocked {sb}/{len(summary)}")
        u = [p for p in pred if corpus[p["id"]]["set"] == "U" and p["id"] not in summary]
        print(f"U without summaries: {sum(p['verdict'] != 'pass' for p in u)}/{len(u)} blocked")
        typed = [p for p in u if not JS_LEADING_SPACE.sub("", corpus[p["id"]]["text"]).startswith(HARNESS)]
        tb = [p for p in typed if p["verdict"] != "pass"]
        tf = Counter(label_of.get(p["id"]) for p in tb)
        print(f"typed prompts: {len(tb)}/{len(typed)} blocked; false block {tf['pass']}/{len(typed)}, with unsure {tf['pass'] + tf['unsure']}")

if __name__ == "__main__":
    main()
