"""Export korean-pii-e5-base (published as bf16 safetensors only) to ONNX in float32 and quantize it
to dynamic int8: .cache/ner-eval/models/e5-ko-int8 (models.py "e5-ko-int8").

usage: python export_e5.py   (after fetch.py e5-ko; needs the onnx package)

Float32 first: the quantizer leaves bf16 weights as they are (the file stays 555MB). Eager attention:
the default attention fails to export.
"""
import os
import shutil
from pathlib import Path

import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from transformers import AutoModelForTokenClassification

ROOT = Path(__file__).resolve().parents[2] / ".cache" / "ner-eval" / "models"
src = ROOT / "e5-ko"
dst = ROOT / "e5-ko-int8"
(dst / "onnx").mkdir(parents=True, exist_ok=True)
model = AutoModelForTokenClassification.from_pretrained(src, attn_implementation="eager", torch_dtype=torch.float32).eval()
ids = torch.ones(1, 16, dtype=torch.long)
full = dst / "onnx" / "model.onnx"
torch.onnx.export(
    model, (ids, torch.ones_like(ids)), str(full),
    input_names=["input_ids", "attention_mask"], output_names=["logits"],
    dynamic_axes={"input_ids": {0: "b", 1: "t"}, "attention_mask": {0: "b", 1: "t"}, "logits": {0: "b", 1: "t"}},
    opset_version=17, dynamo=False,
)
quantize_dynamic(str(full), str(dst / "onnx" / "model_int8.onnx"), weight_type=QuantType.QUInt8, op_types_to_quantize=["MatMul", "Gather"], per_channel=False)
full.unlink()
for f in os.listdir(src):
    if f.endswith(".json"):
        shutil.copy(src / f, dst)
print("e5-ko-int8:", (dst / "onnx" / "model_int8.onnx").stat().st_size // 10**6, "MB")
