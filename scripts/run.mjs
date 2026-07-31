#!/usr/bin/env node
/**
 * Task runner. Resolves the backend virtualenv interpreter on both Windows and
 * POSIX so the same commands work everywhere.
 *
 *   node scripts/run.mjs api      # start the Django dev server
 *   node scripts/run.mjs migrate  # apply database migrations
 *   node scripts/run.mjs train    # fit the predictive ensemble
 *   node scripts/run.mjs seed     # rebuild the demo cohort (drops existing data)
 *   node scripts/run.mjs verify   # clinical-procedure checks + typecheck
 *   node scripts/run.mjs manage <args...>   # any other manage.py command
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backend = join(root, "backend");
const frontend = join(root, "frontend");

const isWindows = process.platform === "win32";
const venvPython = isWindows
  ? join(backend, ".venv", "Scripts", "python.exe")
  : join(backend, ".venv", "bin", "python");

function python() {
  if (existsSync(venvPython)) return venvPython;
  console.error(`\nBackend virtualenv not found at ${venvPython}\nRun:  npm run setup\n`);
  process.exit(1);
}

function run(command, args, cwd) {
  return new Promise((resolvePromise, reject) => {
    // Node 20+ refuses to spawn .cmd/.bat without a shell on Windows, so npm
    // needs shell:true there while the venv python must not have it.
    const needsShell = isWindows && /\.(cmd|bat)$/i.test(command);
    const child = spawn(command, args, { cwd, stdio: "inherit", shell: needsShell });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolvePromise() : reject(new Error(`exit ${code}`))));
  });
}

const npm = isWindows ? "npm.cmd" : "npm";
const task = process.argv[2];
const passthrough = process.argv.slice(3);

try {
  switch (task) {
    case "api":
      await run(python(), ["manage.py", "runserver", "8000", ...passthrough], backend);
      break;
    case "migrate":
      await run(python(), ["manage.py", "migrate", ...passthrough], backend);
      break;
    case "train":
      await run(python(), ["manage.py", "train_models", ...passthrough], backend);
      break;
    case "seed":
      await run(python(), ["manage.py", "migrate"], backend);
      await run(python(), ["manage.py", "seed_demo", "--reset", ...passthrough], backend);
      break;
    case "manage":
      await run(python(), ["manage.py", ...passthrough], backend);
      break;
    case "verify":
      await run(python(), ["manage.py", "check"], backend);
      await run(process.execPath, ["scripts/verify-procedures.mjs"], frontend);
      await run(npm, ["run", "typecheck"], frontend);
      break;
    default:
      console.error("Usage: node scripts/run.mjs <api|migrate|train|seed|verify|manage>");
      process.exit(1);
  }
} catch (error) {
  console.error(`\n${task} failed: ${error.message}`);
  process.exit(1);
}
