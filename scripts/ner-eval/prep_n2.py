"""Prepare the Korean prose set (N2) into .cache/ner-eval/data/n2-<source>.txt, one document per line.

  wiki  the first part of the Korean Wikipedia dump (multistream bz2 decompresses from the start),
        wikitext stripped to prose
  news  Naver news articles (Hugging Face daekeun-ml/naver-news-summarization-ko, train.csv)

usage: python prep_n2.py wiki|news [--mb 30]
Network: dumps.wikimedia.org, huggingface.co. Not committed: public text, kept in .cache only.
"""
import argparse
import bz2
import re
import urllib.request
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / ".cache" / "ner-eval" / "data"
WIKI = "https://dumps.wikimedia.org/kowiki/latest/kowiki-latest-pages-articles-multistream.xml.bz2"


def strip_wikitext(t):
    t = re.sub(r"<ref[^>]*/>|<ref[^>]*>.*?</ref>", "", t, flags=re.S)
    t = re.sub(r"<!--.*?-->", "", t, flags=re.S)
    for _ in range(3):  # nested templates
        t = re.sub(r"\{\{[^{}]*\}\}", "", t)
    t = re.sub(r"\{\|.*?\|\}", "", t, flags=re.S)
    t = re.sub(r"\[\[(?:파일|File|분류|Category|그림|Image):[^\]]*\]\]", "", t)
    t = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", t)
    t = re.sub(r"\[https?://\S+ ([^\]]*)\]", r"\1", t)
    t = re.sub(r"'{2,}", "", t)
    t = re.sub(r"^=+\s*(.*?)\s*=+\s*$", r"\1", t, flags=re.M)
    t = re.sub(r"<[^>]+>", "", t)
    t = re.sub(r"^[*#:;]+\s*", "", t, flags=re.M)
    return re.sub(r"\s+", " ", t).strip()


def wiki(mb):
    req = urllib.request.Request(WIKI, headers={"Range": f"bytes=0-{int(mb * 1e6)}", "User-Agent": "ner-eval-measurement"})
    raw = urllib.request.urlopen(req).read()
    dec = bz2.BZ2Decompressor()
    xml, at = [], 0
    # Multistream: one bz2 stream after another; decompress until the data runs out.
    while at < len(raw):
        try:
            xml.append(dec.decompress(raw[at:]))
        except (EOFError, OSError):
            break
        if dec.eof:
            at = len(raw) - len(dec.unused_data)
            dec = bz2.BZ2Decompressor()
        else:
            break
    text = b"".join(xml).decode("utf-8", "ignore")
    docs = []
    for m in re.finditer(r"<ns>0</ns>.*?<text[^>]*>(.*?)</text>", text, re.S):
        body = m.group(1)
        if body.lstrip().lower().startswith("#redirect") or body.lstrip().startswith("#넘겨주기"):
            continue
        body = body.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&amp;", "&")
        prose = strip_wikitext(body)
        if len(prose) > 300:
            docs.append(prose)
    (DATA / "n2-wiki.txt").write_text("\n".join(docs))
    print(f"wiki: {len(docs)} documents, {sum(map(len, docs)) / 1e6:.1f}M chars")


def news():
    import csv
    import sys

    from huggingface_hub import hf_hub_download

    path = hf_hub_download("daekeun-ml/naver-news-summarization-ko", "train.csv", repo_type="dataset")
    csv.field_size_limit(sys.maxsize)
    with open(path, newline="") as fh:
        docs = [re.sub(r"\s+", " ", row["document"]).strip() for row in csv.DictReader(fh) if row.get("document")]
    (DATA / "n2-news.txt").write_text("\n".join(docs))
    print(f"news: {len(docs)} documents, {sum(map(len, docs)) / 1e6:.1f}M chars")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("source", choices=["wiki", "news"])
    ap.add_argument("--mb", type=float, default=30)
    a = ap.parse_args()
    DATA.mkdir(parents=True, exist_ok=True)
    wiki(a.mb) if a.source == "wiki" else news()
