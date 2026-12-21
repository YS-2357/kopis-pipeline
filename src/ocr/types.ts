export interface OcrResult {
  imagePath: string;
  text: string;
  lineCount: number;
  avgConfidence: number | null;
  elapsedMs: number;
  error?: string;
}

export interface OcrEngine {
  readonly name: string;
  recognizeBatch(imagePaths: string[]): Promise<OcrResult[]>;
}
