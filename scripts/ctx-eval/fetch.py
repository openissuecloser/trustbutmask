"""Downloads the pinned llama.cpp build and the candidate GGUF models for docs/context-block.md.

Everything goes under <main worktree>/.cache/ctx-eval (bin/, models/). Each download is checked
against the sha256 the server reports (GitHub asset digest, Hugging Face LFS oid) and the result
is recorded in .cache/ctx-eval/fetched.json.

usage: uv run --python 3.12 --no-project python fetch.py [--cache DIR] [--only NAME,...] [--list] [--bin]
"""
import argparse
import hashlib
import json
import subprocess
import sys
import tarfile
import urllib.request
from pathlib import Path

LLAMA_BUILD = "b13410"

# name -> (Hugging Face repo, file). Licenses checked 2026-12-17 (docs/context-block.md "후보").
# Kanana 1.5 has no GGUF from its publisher; the most downloaded third-party conversion with the
# file is picked by name search (so not pinned; fetched.json records what was taken).
MODELS = {
    "qwen3.5-2b": ("unsloth/Qwen3.5-2B-GGUF", "Qwen3.5-2B-Q4_K_M.gguf"),
    "qwen3.5-4b": ("unsloth/Qwen3.5-4B-GGUF", "Qwen3.5-4B-Q4_K_M.gguf"),
    "qwen3.5-9b": ("unsloth/Qwen3.5-9B-GGUF", "Qwen3.5-9B-Q4_K_M.gguf"),
    "qwen3.5-27b": ("unsloth/Qwen3.5-27B-GGUF", "Qwen3.5-27B-Q4_K_M.gguf"),
    "phi-4-mini": ("unsloth/Phi-4-mini-instruct-GGUF", "Phi-4-mini-instruct-Q4_K_M.gguf"),
    "granite-4.2-3b": ("ibm-granite/granite-4.2-3b-GGUF", "granite-4.2-3b-Q4_K_M.gguf"),
    "granite-4.2-8b": ("ibm-granite/granite-4.2-8b-GGUF", "granite-4.2-8b-Q4_K_M.gguf"),
    "granite-4.2-30b": ("ibm-granite/granite-4.2-30b-GGUF", "granite-4.2-30b-Q4_K_M.gguf"),
    "granite-guardian-4.1-8b": ("ibm-granite/granite-guardian-4.1-8b-GGUF", "granite-guardian-4.1-8b-Q4_K_M.gguf"),
    "gpt-oss-20b": ("ggml-org/gpt-oss-20b-GGUF", "gpt-oss-20b-MXFP4.gguf"),
    "kanana-1.5-2.1b": ("search:kanana-1.5-2.1b-instruct-2505-GGUF", "Q4_K_M"),
    "kanana-1.5-8b": ("search:kanana-1.5-8b-instruct-2505-GGUF", "Q4_K_M"),
    # Added 2026-12-17. Gemma 4 and Qwen3.8 27B are Apache-2.0; Llama, HyperCLOVA X SEED and Kanana 2
    # have their own licenses that allow commercial use with conditions (docs/context-block.md "후보").
    "gemma-4-e2b": ("unsloth/gemma-4-E2B-it-GGUF", "gemma-4-E2B-it-Q4_K_M.gguf"),
    "gemma-4-e4b": ("unsloth/gemma-4-E4B-it-GGUF", "gemma-4-E4B-it-Q4_K_M.gguf"),
    "gemma-4-12b": ("unsloth/gemma-4-12b-it-GGUF", "gemma-4-12b-it-Q4_K_M.gguf"),
    "gemma-4-26b-a4b": ("unsloth/gemma-4-26B-A4B-it-GGUF", "gemma-4-26B-A4B-it-UD-Q4_K_M.gguf"),
    "gemma-4-31b": ("unsloth/gemma-4-31B-it-GGUF", "gemma-4-31B-it-Q4_K_M.gguf"),
    "llama-3.2-3b": ("bartowski/Llama-3.2-3B-Instruct-GGUF", "Llama-3.2-3B-Instruct-Q4_K_M.gguf"),
    "llama-3.1-8b": ("bartowski/Meta-Llama-3.1-8B-Instruct-GGUF", "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf"),
    "hcx-seed-1.5b": ("naver-ellm/HyperCLOVAX-SEED-Text-Instruct-1.5B-GGUF", "HyperCLOVAX-SEED-Text-Instruct-1.5B-Q4_K_M.gguf"),
    "hcx-seed-14b": ("naver-ellm/HyperCLOVAX-SEED-Think-14B-GGUF", "HyperCLOVAX-SEED-Think-14B-Q4_K_M.gguf"),
    "qwen3.8-27b": ("unsloth/Qwen3.8-27B-GGUF", "Qwen3.8-27B-UD-Q4_K_M.gguf"),
    "kanana-2-30b-a3b": ("deul/Kanana-2-30b-a3b-instruct-2601-GGUF", "kanana-2-30b-a3b-instruct-2601-Q4_K_M.gguf"),
}

REPO = Path(__file__).resolve().parents[2]


def main_cache() -> Path:
    # The first line of `git worktree list` is the main worktree.
    out = subprocess.run(["git", "-C", str(REPO), "worktree", "list", "--porcelain"], capture_output=True, text=True, check=True).stdout
    return Path(out.splitlines()[0].split(" ", 1)[1]) / ".cache" / "ctx-eval"


def get_json(url: str):
    return json.load(urllib.request.urlopen(url, timeout=60))


def download(url: str, dest: Path, sha256: str | None) -> str:
    if not sha256:
        sys.exit(f"no sha256 published for {dest.name}; not downloading an unchecked file")
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    h = hashlib.sha256()
    with urllib.request.urlopen(url, timeout=120) as r, open(part, "wb") as f:
        while chunk := r.read(1 << 20):
            h.update(chunk)
            f.write(chunk)
    digest = h.hexdigest()
    if digest != sha256:
        part.unlink()
        sys.exit(f"sha256 mismatch for {dest.name}: got {digest}, expected {sha256}")
    part.rename(dest)
    return digest


def resolve(repo: str, file: str) -> tuple[str, str]:
    """Returns (repo, file) with a search: repo or a quant-only file name resolved."""
    if repo.startswith("search:"):
        hits = get_json(f"https://huggingface.co/api/models?search={repo[7:]}&sort=downloads&direction=-1&limit=10")
        # Prefer a repo that carries a Q4_K_M file.
        for m in hits:
            files = [s["rfilename"] for s in get_json(f"https://huggingface.co/api/models/{m['id']}").get("siblings", [])]
            pick = [f for f in files if f.endswith(".gguf") and file in f]
            if pick:
                return m["id"], pick[0]
        sys.exit(f"no {file} GGUF found for {repo}")
    return repo, file


def lfs_sha(repo: str, file: str) -> str | None:
    tree = get_json(f"https://huggingface.co/api/models/{repo}/tree/main")
    for t in tree:
        if t.get("path") == file:
            return (t.get("lfs") or {}).get("oid")
    return None


def fetch_bin(cache: Path, record: dict) -> None:
    rel = get_json(f"https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/{LLAMA_BUILD}")
    asset = next(a for a in rel["assets"] if a["name"].endswith("macos-arm64.tar.gz"))
    want = (asset.get("digest") or "").removeprefix("sha256:") or None
    dest = cache / "bin" / asset["name"]
    digest = download(asset["browser_download_url"], dest, want)
    out = cache / "bin" / LLAMA_BUILD
    out.mkdir(exist_ok=True)
    with tarfile.open(dest) as t:
        t.extractall(out, filter="data")
    record["llama.cpp"] = {"build": LLAMA_BUILD, "asset": asset["name"], "sha256": digest}
    print("llama.cpp", LLAMA_BUILD, digest)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache")
    ap.add_argument("--only")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--bin", action="store_true", help="download llama.cpp only")
    a = ap.parse_args()
    if a.list:
        for k, (r, f) in MODELS.items():
            print(k, r, f)
        return
    cache = Path(a.cache) if a.cache else main_cache()
    rec_path = cache / "fetched.json"
    record = json.loads(rec_path.read_text()) if rec_path.exists() else {}
    if a.bin:
        fetch_bin(cache, record)
    else:
        names = a.only.split(",") if a.only else list(MODELS)
        for name in names:
            dest = cache / "models" / f"{name}.gguf"
            if dest.exists() and name in record:
                print("have", name)
                continue
            repo, file = resolve(*MODELS[name])
            want = lfs_sha(repo, file)
            print("get", name, repo, file, flush=True)
            digest = download(f"https://huggingface.co/{repo}/resolve/main/{file}", dest, want)
            record[name] = {"repo": repo, "file": file, "sha256": digest, "size": dest.stat().st_size}
            rec_path.write_text(json.dumps(record, indent=1, ensure_ascii=False))
            print("ok", name, dest.stat().st_size // 2**20, "MB", flush=True)
    rec_path.write_text(json.dumps(record, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
