// Builds the standalone public Worker bundle (`dist-worker/index.js`) with an
// empty BUCKET_NAMES map so local `wrangler.jsonc` bucket names never leak into
// the release artifact, while always restoring the tracked generated file even
// if bundling fails.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GENERATED_PATH = resolve(ROOT, "src/server/generated/bucketNames.ts");

function run(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    throw new Error(`${command} ${args.join(" ")} exited with status ${result.status}`);
  }
}

const hadPrevious = existsSync(GENERATED_PATH);
const previousContent = hadPrevious ? readFileSync(GENERATED_PATH, "utf8") : null;

try {
  run(process.execPath, [resolve(ROOT, "scripts/generateBucketNames.mjs"), "--empty"]);
  const wranglerBin = resolve(
    ROOT,
    process.platform === "win32" ? "node_modules/.bin/wrangler.cmd" : "node_modules/.bin/wrangler",
  );
  run(wranglerBin, ["deploy", "--dry-run", "--outdir=dist-worker"]);
} finally {
  if (hadPrevious && previousContent !== null) {
    writeFileSync(GENERATED_PATH, previousContent);
  } else if (!hadPrevious && existsSync(GENERATED_PATH)) {
    rmSync(GENERATED_PATH);
  }
}
