import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export type VlmProvider = "luna" | "haiku" | "helium" | "sonnet";

interface ProviderSpec {
  cli: "codex" | "claude" | "agy";
  model: string;
}

export const VLM_PROVIDER_SPECS: Record<VlmProvider, ProviderSpec> = {
  luna: { cli: "codex", model: "gpt-6-luna" },
  haiku: { cli: "claude", model: "haiku" },
  helium: { cli: "agy", model: "gemini-helium-low" },
  sonnet: { cli: "agy", model: "claude-sonnet-5-5-low" },
};

const VALID_PROVIDERS = new Set<string>(Object.keys(VLM_PROVIDER_SPECS));

export function parseVlmProviders(raw: string): VlmProvider[] {
  const list = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is VlmProvider => VALID_PROVIDERS.has(s));
  if (list.length === 0) {
    throw new Error(`No valid providers in "${raw}". Supported: ${Array.from(VALID_PROVIDERS).join(", ")}`);
  }
  return Array.from(new Set(list));
}

export async function downloadVlmImages(
  mt20Id: string,
  images: { url: string }[],
  tmpDir: string,
  timeoutMs = 20_000,
): Promise<string[]> {
  mkdirSync(tmpDir, { recursive: true });
  const paths: string[] = [];
  for (let i = 0; i < images.length; i++) {
    const img = images[i]!;
    const extMatch = img.url.match(/\.(jpg|jpeg|png|webp|gif)(?:\?|$)/i);
    const ext = extMatch ? extMatch[1]!.toLowerCase() : "jpg";
    const filePath = resolve(tmpDir, `${mt20Id}_${i}.${ext}`);
    try {
      const res = await fetch(img.url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) continue;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength < 512) continue;
      writeFileSync(filePath, buf);
      paths.push(filePath);
    } catch {
      // Skip broken image; proceed with remaining images
    }
  }
  return paths;
}

export function cleanupFiles(paths: string[]): void {
  for (const p of paths) {
    try {
      if (existsSync(p)) rmSync(p, { force: true });
    } catch {
      // Best-effort cleanup
    }
  }
}

export async function runSubprocess(
  cmd: string[],
  timeoutMs: number,
  stdinText?: string,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(cmd, {
    stdout: "pipe",
    stderr: "pipe",
    stdin: stdinText !== undefined ? new Response(stdinText) : "ignore",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // Already exited
    }
  }, timeoutMs);

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  if (timedOut) {
    throw new Error(`Timeout after ${timeoutMs}ms: ${cmd[0]}`);
  }
  return { stdout, stderr, exitCode };
}

export interface VlmCallOptions {
  provider: VlmProvider;
  mt20Id: string;
  imagePaths: string[];
  codexPrompt: string;
  filePrompt: string;
  schemaPath: string;
  schemaStr: string;
  tmpDir: string;
  timeoutMs: number;
}

export async function callVlmProvider(opts: VlmCallOptions): Promise<unknown> {
  const spec = VLM_PROVIDER_SPECS[opts.provider];

  if (spec.cli === "codex") {
    const outFile = resolve(opts.tmpDir, `${opts.provider}_${opts.mt20Id}_${Date.now()}.json`);
    const cmd = [
      "codex",
      "exec",
      "-m",
      spec.model,
      "--ephemeral",
      "--sandbox",
      "read-only",
      "--output-schema",
      opts.schemaPath,
      "-o",
      outFile,
    ];
    for (const p of opts.imagePaths) {
      cmd.push("-i", p);
    }
    cmd.push("--", "-");
    try {
      const { exitCode, stderr } = await runSubprocess(cmd, opts.timeoutMs, opts.codexPrompt);
      if (exitCode !== 0 || !existsSync(outFile)) {
        throw new Error(`${opts.provider} exit=${exitCode}: ${stderr.slice(-300)}`);
      }
      return JSON.parse(readFileSync(outFile, "utf8"));
    } finally {
      cleanupFiles([outFile]);
    }
  }

  if (spec.cli === "claude") {
    const cmd = [
      "claude",
      "-p",
      "--model",
      spec.model,
      "--effort",
      "low",
      "--no-session-persistence",
      "--output-format",
      "json",
      "--json-schema",
      opts.schemaStr,
      "--allowedTools",
      "Read",
      "--",
      opts.filePrompt,
    ];
    const { exitCode, stdout, stderr } = await runSubprocess(cmd, opts.timeoutMs);
    if (exitCode !== 0) {
      throw new Error(`${opts.provider} exit=${exitCode}: ${(stderr || stdout).slice(-300)}`);
    }
    const parsed = JSON.parse(stdout) as { structured_output?: unknown; result?: string };
    const data = parsed.structured_output ?? (parsed.result ? JSON.parse(parsed.result) : null);
    if (!data) throw new Error(`${opts.provider} missing structured_output: ${stdout.slice(0, 300)}`);
    return data;
  }

  const printTimeoutSec = Math.max(30, Math.floor(opts.timeoutMs / 1000) - 10);
  const cmd = [
    "agy",
    "--model",
    spec.model,
    "--effort",
    "low",
    "--output-format",
    "json",
    "--json-schema",
    opts.schemaPath,
    "--disable-slash-commands",
    "--dangerously-skip-permissions",
    "--print-timeout",
    `${printTimeoutSec}s`,
    "-p",
    opts.filePrompt,
  ];
  const { exitCode, stdout, stderr } = await runSubprocess(cmd, opts.timeoutMs);
  if (exitCode !== 0) {
    throw new Error(`${opts.provider} exit=${exitCode}: ${(stderr || stdout).slice(-300)}`);
  }
  const parsed = JSON.parse(stdout) as { structured_output?: unknown; response?: string };
  const data = parsed.structured_output ?? (parsed.response ? JSON.parse(parsed.response) : null);
  if (!data) throw new Error(`${opts.provider} missing structured_output: ${stdout.slice(0, 300)}`);
  return data;
}

export interface ProviderWorkerStats {
  ok: number;
  err: number;
  consecutiveErr: number;
  paused: boolean;
}

export interface WorkStealingOptions<T> {
  items: T[];
  providers: VlmProvider[];
  perProvider: number;
  consecutiveErrPauseLimit?: number;
  pollSleepMs?: number;
  processItem: (item: T, provider: VlmProvider, workerIdx: number) => Promise<void>;
  onError?: (item: T, provider: VlmProvider, workerIdx: number, attempt: number, err: unknown) => void;
  onProviderPaused?: (provider: VlmProvider, consecutiveErr: number) => void;
  onProgress?: (completed: number, total: number, permanentFailed: number, stats: Record<VlmProvider, ProviderWorkerStats>) => void;
}

export interface WorkStealingSummary {
  completed: number;
  permanentFailed: number;
  stats: Record<VlmProvider, ProviderWorkerStats>;
}

export async function runVlmWorkStealingQueue<T>(opts: WorkStealingOptions<T>): Promise<WorkStealingSummary> {
  const pauseLimit = opts.consecutiveErrPauseLimit ?? 5;
  const pollSleepMs = opts.pollSleepMs ?? 500;

  interface QueueEntry {
    item: T;
    failedProviders: Set<VlmProvider>;
    attempts: number;
  }

  const queue: QueueEntry[] = opts.items.map((item) => ({
    item,
    failedProviders: new Set(),
    attempts: 0,
  }));

  const stats: Record<VlmProvider, ProviderWorkerStats> = {
    luna: { ok: 0, err: 0, consecutiveErr: 0, paused: false },
    haiku: { ok: 0, err: 0, consecutiveErr: 0, paused: false },
    helium: { ok: 0, err: 0, consecutiveErr: 0, paused: false },
    sonnet: { ok: 0, err: 0, consecutiveErr: 0, paused: false },
  };

  let completed = 0;
  let permanentFailed = 0;
  let inFlight = 0;

  function popForProvider(provider: VlmProvider): QueueEntry | null {
    const idx = queue.findIndex((entry) => !entry.failedProviders.has(provider));
    if (idx === -1) return null;
    return queue.splice(idx, 1)[0]!;
  }

  async function worker(provider: VlmProvider, workerIdx: number): Promise<void> {
    while (true) {
      if (stats[provider].paused) return;
      const entry = popForProvider(provider);
      if (!entry) {
        if (queue.length === 0 && inFlight === 0) return;
        await Bun.sleep(pollSleepMs);
        if (inFlight === 0 && queue.every((q) => q.failedProviders.has(provider))) return;
        continue;
      }

      inFlight++;
      try {
        await opts.processItem(entry.item, provider, workerIdx);
        completed++;
        stats[provider].ok++;
        stats[provider].consecutiveErr = 0;
        opts.onProgress?.(completed, opts.items.length, permanentFailed, stats);
      } catch (err) {
        stats[provider].err++;
        stats[provider].consecutiveErr++;
        entry.failedProviders.add(provider);
        entry.attempts++;
        opts.onError?.(entry.item, provider, workerIdx, entry.attempts, err);
        if (stats[provider].consecutiveErr >= pauseLimit) {
          stats[provider].paused = true;
          opts.onProviderPaused?.(provider, stats[provider].consecutiveErr);
        }
        if (entry.attempts < opts.providers.length) {
          queue.push(entry);
        } else {
          permanentFailed++;
        }
      } finally {
        inFlight--;
      }
    }
  }

  const workers: Promise<void>[] = [];
  for (const provider of opts.providers) {
    for (let i = 0; i < opts.perProvider; i++) {
      workers.push(worker(provider, i + 1));
    }
  }
  await Promise.all(workers);

  return { completed, permanentFailed, stats };
}
