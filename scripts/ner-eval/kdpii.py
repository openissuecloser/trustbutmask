"""KDPII (Korean Dialogic Dataset for PII De-identification, CC BY 4.0, Zenodo 10968609) test set
to corpus samples. Gold keeps the dataset's labels (PS_NAME, LC_ADDRESS, ...); score.py maps them:
PS_NAME is a person name and LC_ADDRESS an address. The model cards that publish KDPII numbers
(veil-pii-ko-lite) count PS_NICKNAME as a person and LC_PLACE as an address too; score.py reports
that mapping apart to check this tool against the published figures.
"""


def samples(data):
    out = []
    for i, s in enumerate(data):
        gold = [{"s": p["begin"], "e": p["end"], "label": p["label"]} for p in s["PII_set"]]
        out.append({"id": f"P2-{i}", "set": "P2", "ctx": "dialogue", "gated": False, "text": s["sentence"], "gold": gold})
    return out
