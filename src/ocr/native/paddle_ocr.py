import contextlib
import io
import json
import os
import sys
import time

os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

# Redirect noisy library import/init prints to stderr so stdout stays pure JSONL
with contextlib.redirect_stdout(sys.stderr):
    from paddleocr import PaddleOCR

    ocr = PaddleOCR(lang="korean", use_doc_orientation_classify=False, use_doc_unwarping=False)


def extract_lines(result):
    lines = []
    scores = []
    for item in result or []:
        if isinstance(item, dict):
            texts = item.get("rec_texts") or []
            sc = item.get("rec_scores") or []
            for idx, t in enumerate(texts):
                t_str = str(t).strip()
                if t_str:
                    lines.append(t_str)
                    if idx < len(sc):
                        scores.append(float(sc[idx]))
        elif hasattr(item, "get") or hasattr(item, "__getitem__"):
            try:
                texts = item["rec_texts"]
                sc = item["rec_scores"]
                for idx, t in enumerate(texts):
                    t_str = str(t).strip()
                    if t_str:
                        lines.append(t_str)
                        if idx < len(sc):
                            scores.append(float(sc[idx]))
            except Exception:
                pass
    return lines, scores


for path in sys.argv[1:]:
    t0 = time.perf_counter()
    try:
        with contextlib.redirect_stdout(sys.stderr):
            res = ocr.predict(path)
        lines, scores = extract_lines(res)
        avg_conf = (sum(scores) / len(scores)) if scores else None
        out = {
            "imagePath": path,
            "text": "\n".join(lines),
            "lineCount": len(lines),
            "avgConfidence": avg_conf,
            "elapsedMs": int((time.perf_counter() - t0) * 1000),
            "error": None,
        }
    except Exception as exc:
        out = {
            "imagePath": path,
            "text": "",
            "lineCount": 0,
            "avgConfidence": None,
            "elapsedMs": int((time.perf_counter() - t0) * 1000),
            "error": str(exc),
        }
    print(json.dumps(out, ensure_ascii=False), flush=True)
