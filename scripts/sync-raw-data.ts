import { existsSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const FOLDER_ID = process.env.DRIVE_FOLDER_ID ?? "";
const FOLDER_NAME = process.env.DRIVE_FOLDER_NAME ?? "";
const DEST_DIR = resolve(
  process.env.RAW_DEST_DIR ?? resolve(import.meta.dir, "../data/raw"),
);

function findSourceDir(): string {
  if (process.env.DRIVE_RAW_DIR) return resolve(process.env.DRIVE_RAW_DIR);
  if (!FOLDER_ID || !FOLDER_NAME) {
    throw new Error(
      "Set DRIVE_RAW_DIR, or set both DRIVE_FOLDER_ID and DRIVE_FOLDER_NAME in .env",
    );
  }

  const cloudStorage = join(homedir(), "Library/CloudStorage");
  if (!existsSync(cloudStorage)) {
    throw new Error(`Google Drive mount not found at ${cloudStorage}. Set DRIVE_RAW_DIR.`);
  }

  for (const entry of readdirSync(cloudStorage)) {
    if (!entry.startsWith("GoogleDrive-")) continue;
    const candidate = join(
      cloudStorage,
      entry,
      ".shortcut-targets-by-id",
      FOLDER_ID,
      FOLDER_NAME,
    );
    if (existsSync(candidate)) return realpathSync(candidate);
  }

  throw new Error(
    `Shared folder (${FOLDER_ID}/${FOLDER_NAME}) not found under ${cloudStorage}. Add shortcut to My Drive or set DRIVE_RAW_DIR.`,
  );
}

const sourceDir = findSourceDir();
mkdirSync(DEST_DIR, { recursive: true });

// --chmod=Du+w,Fu+w: Drive mount is read-only (0500/0400); local copy must stay writable for future syncs.
const result = Bun.spawnSync(
  [
    "rsync",
    "-a",
    "--delete",
    "--chmod=Du+w,Fu+w",
    "--exclude=.DS_Store",
    `${sourceDir}/`,
    `${DEST_DIR}/`,
  ],
  { stdout: "inherit", stderr: "inherit" },
);

if (result.exitCode !== 0) {
  throw new Error(`rsync failed with exit code ${result.exitCode}`);
}

const files = readdirSync(DEST_DIR);
if (files.length === 0) {
  throw new Error(`Sync succeeded but ${DEST_DIR} is empty`);
}

console.log(`Synced ${files.length} item(s) -> ${DEST_DIR}`);
for (const file of files) console.log(`  - ${file}`);
