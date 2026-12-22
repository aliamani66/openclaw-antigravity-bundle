#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const bundleRoot = path.dirname(fileURLToPath(import.meta.url));
const home = os.homedir();
const openclawHome = path.join(home, ".openclaw");

const EXCLUDED = new Set([
  "node_modules",
  ".sessions.json",
  ".git",
  ".DS_Store",
  "Thumbs.db",
]);

function isExcluded(name) {
  return EXCLUDED.has(name) || name.endsWith(".bak") || name.includes(".bak-") || name.endsWith(".log");
}

function listFiles(dir, prefix = "") {
  const out = new Map();
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (isExcluded(entry.name)) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const [k, v] of listFiles(full, rel)) out.set(k, v);
    } else if (entry.isFile()) {
      out.set(rel, full);
    }
  }
  return out;
}

function copyFiltered(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (isExcluded(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyFiltered(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: bundleRoot,
    stdio: "inherit",
    ...opts,
  });
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}

function pairs() {
  return [
    {
      name: "extensions/antigravity",
      bundle: path.join(bundleRoot, "extensions", "antigravity"),
      live: path.join(openclawHome, "extensions", "antigravity"),
    },
    {
      name: "skills/agy",
      bundle: path.join(bundleRoot, "skills", "agy"),
      live: path.join(openclawHome, "workspace", "skills", "agy"),
    },
    {
      name: "skills/agy-switch",
      bundle: path.join(bundleRoot, "skills", "agy-switch"),
      live: path.join(openclawHome, "workspace", "skills", "agy-switch"),
    },
  ];
}

function diffLiveVsBundle() {
  const diffs = [];
  for (const p of pairs()) {
    const bFiles = listFiles(p.bundle);
    const lFiles = listFiles(p.live);
    const allKeys = new Set([...bFiles.keys(), ...lFiles.keys()]);
    for (const rel of [...allKeys].sort()) {
      const bf = bFiles.get(rel);
      const lf = lFiles.get(rel);
      if (!bf) diffs.push({ status: "LIVE_ONLY", path: `${p.name}/${rel}` });
      else if (!lf) diffs.push({ status: "BUNDLE_ONLY", path: `${p.name}/${rel}` });
      else {
        const bb = fs.readFileSync(bf);
        const lb = fs.readFileSync(lf);
        if (!bb.equals(lb)) diffs.push({ status: "MODIFIED", path: `${p.name}/${rel}` });
      }
    }
  }
  return diffs;
}

function runTests() {
  const tests = [
    path.join(bundleRoot, "extensions", "antigravity", "src", "auto-switch.test.mjs"),
    path.join(bundleRoot, "skills", "agy", "run-agy.test.mjs"),
  ];
  run(process.execPath, ["--test", ...tests]);
}

function restartGateway() {
  if (process.platform === "linux") {
    const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
    const xdg = process.env.XDG_RUNTIME_DIR || `/run/user/${uid}`;
    const env = {
      ...process.env,
      XDG_RUNTIME_DIR: xdg,
      DBUS_SESSION_BUS_ADDRESS: `unix:path=${xdg}/bus`,
    };
    const r = spawnSync("systemctl", ["--user", "restart", "openclaw-gateway.service"], {
      stdio: "inherit",
      env,
    });
    if (r.status === 0) return;
  }
  run("openclaw", ["gateway", "restart"], { shell: process.platform === "win32" });
}

const args = process.argv.slice(2);
const cmd = (args[0] || "pull").toLowerCase();
const shouldRestart = args.includes("--restart");
const positional = args.slice(1).filter((a) => !a.startsWith("--"));

if (cmd === "status") {
  console.log("=== Git Status ===");
  run("git", ["status", "-s"]);
  console.log("\n=== Live (~/.openclaw) vs Bundle ===");
  const diffs = diffLiveVsBundle();
  if (!diffs.length) {
    console.log("In sync.");
  } else {
    for (const d of diffs) console.log(`${d.status}\t${d.path}`);
  }
} else if (cmd === "pull") {
  console.log("=== Pulling latest changes ===");
  run("git", ["pull", "--ff-only"]);
  console.log("\n=== Installing into ~/.openclaw ===");
  run(process.execPath, [path.join(bundleRoot, "install.mjs")]);
  console.log("\n=== Running tests ===");
  runTests();
  if (shouldRestart) {
    console.log("\n=== Restarting OpenClaw Gateway ===");
    restartGateway();
  } else {
    console.log("\nDone! Run `openclaw gateway restart` (or pass `--restart`) if extension code changed.");
  }
} else if (cmd === "push") {
  console.log("=== Copying live ~/.openclaw changes into bundle ===");
  for (const p of pairs()) {
    if (!fs.existsSync(p.live)) {
      console.warn(`[SKIP] Missing live dir: ${p.live}`);
      continue;
    }
    copyFiltered(p.live, p.bundle);
    console.log(`[OK] Synced ${p.name}`);
  }
  console.log("\n=== Running tests ===");
  runTests();
  const statusOut = execFileSync("git", ["status", "--porcelain"], {
    cwd: bundleRoot,
    encoding: "utf8",
  }).trim();
  if (!statusOut) {
    console.log("\nNo changes to commit.");
    process.exit(0);
  }
  const msg = positional.join(" ").trim() || `Sync OpenClaw Antigravity bundle (${new Date().toISOString().slice(0, 10)})`;
  console.log("\n=== Committing & Pushing ===");
  run("git", ["add", "-A"]);
  run("git", ["commit", "-m", msg]);
  run("git", ["push"]);
} else {
  console.log("Usage: node sync.mjs [pull [--restart] | push [commit message] | status]");
  process.exit(1);
}
