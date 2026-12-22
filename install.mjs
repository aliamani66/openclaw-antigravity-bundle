#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const bundleRoot = path.dirname(fileURLToPath(import.meta.url));
const home = os.homedir();
const openclawHome = path.join(home, ".openclaw");
const geminiPlugins = path.join(home, ".gemini", "config", "plugins");

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

// 1. Copy extension
const extDest = path.join(openclawHome, "extensions", "antigravity");
copyDir(path.join(bundleRoot, "extensions", "antigravity"), extDest);
console.log("[OK] Copied extension ->", extDest);

// 2. Link openclaw into extensions/antigravity/node_modules/openclaw
try {
  let openclawSdk = "";
  try {
    const npmRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
    const globalOpenClaw = path.join(npmRoot, "openclaw");
    if (fs.existsSync(globalOpenClaw)) openclawSdk = globalOpenClaw;
  } catch {
    // Fall through to local git-install path.
  }
  if (!openclawSdk) {
    const gitOpenClaw = path.join(openclawHome, "git-install", "openclaw");
    if (fs.existsSync(gitOpenClaw)) openclawSdk = gitOpenClaw;
  }
  if (openclawSdk) {
    const nmDir = path.join(extDest, "node_modules");
    const linkPath = path.join(nmDir, "openclaw");
    fs.mkdirSync(nmDir, { recursive: true });
    fs.rmSync(linkPath, { recursive: true, force: true });
    fs.symlinkSync(openclawSdk, linkPath, process.platform === "win32" ? "junction" : "dir");
    console.log("[OK] Linked openclaw SDK ->", linkPath);
  } else {
    console.warn("[WARN] OpenClaw SDK not found (checked npm root -g and ~/.openclaw/git-install/openclaw)");
  }
} catch (err) {
  console.warn("[WARN] Could not auto-link OpenClaw SDK:", err.message);
}

// 3. Copy tool-free probe plugin for agy
const probeDest = path.join(geminiPlugins, "openclaw-antigravity-tool-free");
copyDir(path.join(bundleRoot, "extensions", "antigravity", "agy-plugin"), probeDest);
console.log("[OK] Copied agy probe plugin ->", probeDest);

// 4. Copy workspace skills (agy + agy-switch)
for (const skillName of ["agy-switch", "agy"]) {
  const sDest = path.join(openclawHome, "workspace", "skills", skillName);
  copyDir(path.join(bundleRoot, "skills", skillName), sDest);
  console.log("[OK] Copied skill ->", sDest);
}

// 5. Wire plugins.entries.antigravity in openclaw.json (with backup)
const cfgFile = path.join(openclawHome, "openclaw.json");
if (fs.existsSync(cfgFile)) {
  const bakFile = `${cfgFile}.bak-agy-${Date.now()}`;
  fs.copyFileSync(cfgFile, bakFile);
  const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
  cfg.plugins = cfg.plugins || {};
  cfg.plugins.entries = cfg.plugins.entries || {};
  const winAgy = path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agy", "bin", "agy.exe");
  const defaultCmd = process.platform === "win32" && fs.existsSync(winAgy) ? winAgy : "agy";
  cfg.plugins.entries.antigravity = cfg.plugins.entries.antigravity || {
    enabled: true,
    config: {
      command: defaultCmd,
      skipPermissions: true,
    },
  };
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2), "utf8");
  console.log("[OK] Updated openclaw.json (backup at " + bakFile + ")");
}

console.log("\nDone! Restart OpenClaw Gateway (openclaw gateway restart) to load Antigravity.");
