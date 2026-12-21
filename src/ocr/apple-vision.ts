import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { OcrEngine, OcrResult } from "./types";

const SWIFT_SRC = resolve(import.meta.dir, "native/vision_ocr.swift");
const BIN_PATH = resolve(import.meta.dir, "../../data/work/bin/vision_ocr");

function ensureBinary(): string {
  const needsBuild =
    !existsSync(BIN_PATH) || statSync(SWIFT_SRC).mtimeMs > statSync(BIN_PATH).mtimeMs;
  if (!needsBuild) return BIN_PATH;

  mkdirSync(dirname(BIN_PATH), { recursive: true });
  const build = Bun.spawnSync(["swiftc", "-O", SWIFT_SRC, "-o", BIN_PATH], {
    stdout: "inherit",
    stderr: "inherit",
  });
  if (build.exitCode !== 0) {
    throw new Error(`swiftc failed building ${BIN_PATH} (exit ${build.exitCode})`);
  }
  return BIN_PATH;
}

export class AppleVisionOcr implements OcrEngine {
  readonly name = "apple-vision";

  async recognizeBatch(imagePaths: string[]): Promise<OcrResult[]> {
    if (imagePaths.length === 0) return [];
    const bin = ensureBinary();
    const proc = Bun.spawnSync([bin, ...imagePaths], {
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(`apple-vision failed (exit ${proc.exitCode}): ${proc.stderr.toString()}`);
    }
    return proc.stdout
      .toString()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as OcrResult);
  }
}
