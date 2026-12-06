"""Download the candidate models into .cache/ner-eval/models (measurement only, not a project dependency).

usage: python fetch.py <name>...   (names from MODELS; "all" for every one)

A model whose repository id is found by search ("search:" prefix) is resolved at run time: the
uploader's name is not written here.
"""
import json
import sys
import urllib.request
from pathlib import Path

from huggingface_hub import snapshot_download

ROOT = Path(__file__).resolve().parents[2] / ".cache" / "ner-eval" / "models"

# name -> (repository id or "search:<query>", files to fetch)
MODELS = {
    "veil": ("1T/veil-pii-ko-lite", ["config.json", "model.int8.onnx", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"]),
    "veil-small": ("search:veil-pii-ko-small", ["config.json", "model.fp32.onnx", "tokenizer.json", "tokenizer_config.json", "*.json"]),
    "atonlee": ("atonlee/koelectra-ko-pii-ner", ["config.json", "onnx/model_int8.onnx", "tokenizer.json", "tokenizer_config.json"]),
    "locon": ("locon-team/ko-pii-mask-base", ["*.json", "model_int8w8.onnx"]),
    "cheez": ("CheezOne/pii-detector-chinese-japanese-korean-english-small", ["config.json", "onnx/model_quantized.onnx", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"]),
    "xlmr-enko": ("mryaryyev/xlm-roberta-base-pii-en-ko", ["config.json", "model.safetensors", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "sentencepiece.bpe.model"]),
    "openmed-ko": ("OpenMed/OpenMed-PII-Korean-NomicMed-Large-395M-v1", ["*.json", "model.safetensors", "*.py"]),
    "pii-tracer": ("maskmyai/pii-tracer-onnx", ["pii-tracer/*"]),
    "opf": ("openai/privacy-filter", ["config.json", "tokenizer.json", "tokenizer_config.json", "viterbi_calibration.json", "onnx/model_q4.onnx", "onnx/model_q4.onnx_data"]),
    "bccard": ("BCCard/MoAI-Privacy-Filter-INT8", ["*.json", "model_quantized.onnx", "model_quantized.onnx_data"]),
    "horizon": ("Horizon-Labs/pii-redactor-small", ["config.json", "onnx/model_quantized.onnx", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"]),
    "newmean": ("newmean-ai/pii-small", ["config.json", "onnx/model_q4.onnx", "tokenizer.json", "tokenizer_config.json"]),
    "nym-small": ("Wismut/nym-pii-multilingual-small", ["config.json", "int8/*", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"]),
    "nym": ("Wismut/nym-pii-multilingual", ["config.json", "int8/*", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"]),
    "horizon-base": ("Horizon-Labs/pii-redactor-base", ["config.json", "onnx/model_quantized.onnx", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"]),
    "e5-ko": ("Prakani-Harness/korean-pii-e5-base", ["*.json", "model.safetensors", "sentencepiece.bpe.model"]),
    "yalen": ("YalenLabs/yalen-pii-ner-multilingual", ["*.json", "model_quantized.onnx", "vocab.txt"]),
    "bastion": ("Project-Bastion/multilingual-pii-detector", ["config.json", "onnx/model_quantized.onnx", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"]),
    "pf-ko": ("Prakani-Harness/privacy-filter-korean", ["*.json", "model.safetensors", "*.py"]),
    "gliner": ("knowledgator/gliner-pii-base-v1.0", ["*.json", "spm.model", "onnx/model_quint8.onnx"]),
}


def resolve(repo):
    if not repo.startswith("search:"):
        return repo
    with urllib.request.urlopen(f"https://huggingface.co/api/models?search={repo[7:]}&limit=1") as r:
        return json.load(r)[0]["id"]


def main(names):
    if names == ["all"]:
        names = list(MODELS)
    for name in names:
        repo, files = MODELS[name]
        dest = ROOT / name
        path = snapshot_download(resolve(repo), allow_patterns=files, local_dir=dest)
        size = sum(p.stat().st_size for p in Path(path).rglob("*") if p.is_file() and ".cache" not in p.parts)
        print(f"{name}: {size / 1e6:.0f}MB", flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
