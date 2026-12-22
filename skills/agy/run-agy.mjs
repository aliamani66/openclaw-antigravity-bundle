#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const AUTO_SWITCH_PATH = join(
  process.env.USERPROFILE || process.env.HOME || homedir(),
  ".openclaw",
  "extensions",
  "antigravity",
  "src",
  "auto-switch.js",
);

const DEFAULT_MODEL = "gemini-helium";
const DEFAULT_EFFORT = "xhigh";
const DEFAULT_MODE = "accept-edits";
const MAX_ARG_BYTES = process.platform === "win32" ? 16_000 : 96_000;
const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SESSIONS_FILE = join(SKILL_DIR, ".sessions.json");

/**
 * Parse CLI arguments into a structured options object.
 *
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const opts = {
    project: "",
    cwd: process.cwd(),
    addDirs: [],
    prompt: "",
    promptFile: "",
    sessionKey: "",
    conversation: "",
    sessionsFile: DEFAULT_SESSIONS_FILE,
    mode: DEFAULT_MODE,
    model: DEFAULT_MODEL,
    effort: DEFAULT_EFFORT,
    isNew: false,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      i += 1;
      return argv[i];
    };

    switch (arg) {
      case "--project":
        opts.project = next();
        break;
      case "--cwd":
        opts.cwd = next();
        break;
      case "--add-dir":
        opts.addDirs.push(next());
        break;
      case "--prompt":
        opts.prompt = next();
        break;
      case "--prompt-file":
        opts.promptFile = next();
        break;
      case "--session-key":
        opts.sessionKey = next();
        break;
      case "--conversation":
      case "--resume":
      case "-r":
        opts.conversation = next();
        break;
      case "--sessions-file":
        opts.sessionsFile = next();
        break;
      case "--mode":
        opts.mode = next();
        break;
      case "--model":
        opts.model = next();
        break;
      case "--effort":
        opts.effort = next();
        break;
      case "--new":
        opts.isNew = true;
        break;
      case "--dry-run":
        opts.dryRun = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

/**
 * Resolve the agy executable path on Windows or POSIX.
 */
export function resolveAgyBinary() {
  if (process.env.AGY_BIN && existsSync(process.env.AGY_BIN)) {
    return process.env.AGY_BIN;
  }
  const home = process.env.USERPROFILE || process.env.HOME || homedir();
  const candidates =
    process.platform === "win32"
      ? [
          join(home, "AppData", "Local", "agy", "bin", "agy.exe"),
          join(home, ".local", "bin", "agy.exe"),
        ]
      : [join(home, ".local", "bin", "agy")];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return "agy";
}

/**
 * Compute a stable key for storing per-project/topic conversation IDs.
 */
export function sessionKeyFor({ project = "", sessionKey = "", cwd = "" }) {
  const base = (project || resolve(cwd || ".")).trim().toLowerCase();
  const scope = sessionKey.trim().toLowerCase();
  return scope ? `${base}::${scope}` : base;
}

function readSessionsStore(storePath) {
  if (!existsSync(storePath)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(storePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Load saved conversation ID only when the stored cwd matches the target cwd.
 */
export function loadSessionId(storePath, key, cwd) {
  const store = readSessionsStore(storePath);
  const entry = store[key];
  if (!entry || typeof entry.conversationId !== "string") {
    return "";
  }
  const normalizedTarget = resolve(cwd).toLowerCase();
  const normalizedStored = typeof entry.cwd === "string" ? resolve(entry.cwd).toLowerCase() : "";
  return normalizedTarget === normalizedStored ? entry.conversationId : "";
}

/**
 * Persist the latest conversation ID for a project/session key.
 */
export function saveSessionId(storePath, key, cwd, conversationId) {
  if (!conversationId) {
    return;
  }
  mkdirSync(dirname(storePath), { recursive: true });
  const store = readSessionsStore(storePath);
  store[key] = {
    conversationId,
    cwd: resolve(cwd),
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(storePath, `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

export function buildStreamInputPayload(prompt) {
  return `${JSON.stringify({ event: "user", message: { content: prompt } })}\n`;
}

/**
 * Build agy CLI arguments with `--print <prompt>` placed last, or stream-json stdin when oversized.
 */
export function buildAgyArgs({
  prompt,
  addDirs = [],
  mode = DEFAULT_MODE,
  model = DEFAULT_MODEL,
  effort = DEFAULT_EFFORT,
  conversationId = "",
  useStdin = false,
}) {
  const args = ["--output-format", "stream-json"];
  if (useStdin) {
    args.unshift("--input-format", "stream-json");
  }
  if (mode) {
    args.push("--mode", mode);
  }
  args.push("--dangerously-skip-permissions");
  if (model) {
    args.push("--model", model);
  }
  if (effort) {
    args.push("--effort", effort);
  }
  for (const dir of addDirs) {
    if (dir && dir.trim()) {
      args.push("--add-dir", dir.trim());
    }
  }
  if (conversationId) {
    args.push("--conversation", conversationId);
  }
  if (useStdin) {
    args.push("--print=");
  } else {
    args.push("--print", prompt);
  }
  return args;
}

/**
 * Parse a single NDJSON line emitted by `agy --output-format stream-json`.
 */
export function parseStreamJsonLine(line) {
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") {
    return null;
  }
  if (obj.event === "init" && typeof obj.conversation_id === "string") {
    return { type: "init", conversationId: obj.conversation_id };
  }
  if (obj.event === "step_update" && obj.step_update?.step_type === "tool") {
    const step = obj.step_update;
    const name = step.tool_name || step.tool_info?.name || "tool";
    return { type: "tool", name, state: step.state || "" };
  }
  if (obj.event === "result" && obj.result && typeof obj.result === "object") {
    const res = obj.result;
    const err =
      typeof res.error === "string"
        ? res.error
        : typeof res.error?.message === "string"
          ? res.error.message
          : "";
    return {
      type: "result",
      conversationId: typeof res.conversation_id === "string" ? res.conversation_id : "",
      status: typeof res.status === "string" ? res.status : "",
      response: typeof res.response === "string" ? res.response : "",
      durationSeconds: typeof res.duration_seconds === "number" ? res.duration_seconds : null,
      error: err,
    };
  }
  return null;
}

/**
 * Remove Antigravity global RTL/LTR HTML div wrappers so Telegram/CLI text stays clean.
 */
export function unwrapAntigravityHtml(text) {
  if (typeof text !== "string" || !text) {
    return "";
  }
  return text
    .replace(/^\s*<div\b[^>]*>\s*/i, "")
    .replace(/\s*<\/div>\s*$/i, "")
    .replace(/<div\s+dir=["'](?:rtl|ltr)["'][^>]*>/gi, "")
    .replace(/<\/div>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function readPrompt(opts) {
  let raw = opts.prompt;
  if (!raw && opts.promptFile) {
    raw = readFileSync(opts.promptFile, "utf8");
  } else if (!raw && !process.stdin.isTTY) {
    raw = readFileSync(0, "utf8");
  }
  const clean = (raw || "").replace(/^\uFEFF/, "").trim();
  if (!clean) {
    throw new Error("Empty prompt. Pass --prompt, --prompt-file, or stdin.");
  }
  return clean;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const targetCwd = resolve(opts.cwd);
  if (!existsSync(targetCwd) || !statSync(targetCwd).isDirectory()) {
    throw new Error(`Target directory does not exist: ${targetCwd}`);
  }
  for (const extraDir of opts.addDirs) {
    const resolvedExtra = resolve(extraDir);
    if (!existsSync(resolvedExtra) || !statSync(resolvedExtra).isDirectory()) {
      throw new Error(`Additional directory does not exist: ${resolvedExtra}`);
    }
  }

  const prompt = readPrompt(opts);
  const key = sessionKeyFor(opts);
  const conversationId =
    opts.conversation || (opts.isNew ? "" : loadSessionId(opts.sessionsFile, key, targetCwd));
  const agyBin = resolveAgyBinary();
  const useStdin = Buffer.byteLength(prompt, "utf8") > MAX_ARG_BYTES;
  const args = buildAgyArgs({
    prompt,
    addDirs: opts.addDirs,
    mode: opts.mode,
    model: opts.model,
    effort: opts.effort,
    conversationId,
    useStdin,
  });

  if (opts.dryRun) {
    console.log(JSON.stringify({ agyBin, cwd: targetCwd, key, conversationId, useStdin, args }, null, 2));
    return;
  }

  async function runAttempt() {
    const child = spawn(agyBin, args, {
      cwd: targetCwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    child.stdin.on("error", () => {});
    child.stdin.end(useStdin ? buildStreamInputPayload(prompt) : undefined);

    let stdoutBuf = "";
    let stderrTail = "";
    let activeConversationId = conversationId;
    let terminalResult = null;
    const seenTools = new Set();

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk).slice(-8_000);
    });

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk;
      let idx;
      while ((idx = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (!line) continue;
        const evt = parseStreamJsonLine(line);
        if (!evt) continue;
        if (evt.type === "init" && evt.conversationId) {
          activeConversationId = evt.conversationId;
        } else if (evt.type === "tool") {
          const marker = `${evt.name}:${evt.state}`;
          if (!seenTools.has(marker) && evt.state !== "DONE") {
            seenTools.add(marker);
            process.stderr.write(`[agy tool] ${evt.name}\n`);
          }
        } else if (evt.type === "result") {
          terminalResult = evt;
          if (evt.conversationId) {
            activeConversationId = evt.conversationId;
          }
        }
      }
    });

    const exitCode = await new Promise((resolveExit, rejectExit) => {
      child.on("error", rejectExit);
      child.on("close", (code) => resolveExit(code ?? 1));
    });

    if (stdoutBuf.trim()) {
      const evt = parseStreamJsonLine(stdoutBuf.trim());
      if (evt?.type === "result") {
        terminalResult = evt;
        if (evt.conversationId) {
          activeConversationId = evt.conversationId;
        }
      }
    }

    return { exitCode, stderrTail, activeConversationId, terminalResult };
  }

  let attempt = await runAttempt();
  let switchInfo = null;
  let status = attempt.terminalResult?.status || (attempt.exitCode === 0 ? "SUCCESS" : "ERROR");

  if (status !== "SUCCESS" && existsSync(AUTO_SWITCH_PATH)) {
    const autoSwitch = await import(pathToFileURL(AUTO_SWITCH_PATH).href);
    const errCombined = `${attempt.terminalResult?.error || ""}\n${attempt.stderrTail}`;
    if (autoSwitch.isQuotaErrorText(errCombined)) {
      const switched = await autoSwitch.tryAutoSwitchAntigravityAccount();
      if (switched.switched) {
        switchInfo = switched;
        process.stderr.write(`[agy auto-switch] ${switched.previousEmail || "?"} -> ${switched.newEmail}\n`);
        await new Promise((r) => setTimeout(r, 300));
        attempt = await runAttempt();
        status = attempt.terminalResult?.status || (attempt.exitCode === 0 ? "SUCCESS" : "ERROR");
      }
    }
  }

  const { exitCode, stderrTail, activeConversationId, terminalResult } = attempt;

  if (activeConversationId && terminalResult?.status === "SUCCESS") {
    saveSessionId(opts.sessionsFile, key, targetCwd, activeConversationId);
  }

  const duration =
    terminalResult?.durationSeconds != null ? terminalResult.durationSeconds.toFixed(1) : "?";
  let body = unwrapAntigravityHtml(terminalResult?.response || "");
  if (switchInfo && existsSync(AUTO_SWITCH_PATH)) {
    const autoSwitch = await import(pathToFileURL(AUTO_SWITCH_PATH).href);
    body = autoSwitch.prependSwitchNotice(body, switchInfo);
  }

  console.log(`CONVERSATION_ID: ${activeConversationId || "none"}`);
  console.log(`STATUS: ${status}`);
  console.log(`DURATION_S: ${duration}`);
  console.log(`CWD: ${targetCwd}`);
  console.log("---");
  if (body) {
    console.log(body);
  }
  if (terminalResult?.error) {
    console.error(`ERROR: ${terminalResult.error}`);
  }
  if (stderrTail.trim() && status !== "SUCCESS") {
    console.error(stderrTail.trim());
  }

  if (exitCode !== 0 || status !== "SUCCESS") {
    process.exitCode = exitCode || 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.message || String(err));
    process.exitCode = 1;
  });
}
