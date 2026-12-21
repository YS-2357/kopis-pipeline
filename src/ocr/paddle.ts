import { resolve } from "node:path";
import type { OcrEngine, OcrResult } from "./types";

const PY_SCRIPT = resolve(import.meta.dir, "native/paddle_ocr.py");
const PYTHON_VERSION = process.env.PADDLE_PYTHON_VERSION ?? "3.12";

export class PaddleOcr implements OcrEngine {
  readonly name = "paddle-ocr";

  async recognizeBatch(imagePaths: string[]): Promise<OcrResult[]> {
    if (imagePaths.length === 0) return [];
    const proc = Bun.spawnSync(
      [
        "uv",
        "run",
        "--python",
        PYTHON_VERSION,
        "--with",
        "paddlepaddle",
        "--with",
        "paddleocr",
        "python",
        PY_SCRIPT,
        ...imagePaths,
      ],
      {
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    if (proc.exitCode !== 0) {
      throw new Error(
        `paddle-ocr failed (exit ${proc.exitCode}): ${proc.stderr.toString().slice(-1500)}`,
      );
    }
    return proc.stdout
      .toString()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as OcrResult);
  }
}
