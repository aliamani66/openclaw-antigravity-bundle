// CLI backend that drives Google's Antigravity CLI (`agy`) in print mode.
//
// This is the `claude -p` pattern: OpenClaw owns the conversation, agy owns
// inference and auth. agy authenticates itself against the user's Antigravity
// subscription, so this backend carries no API key and no auth methods.
//
// AGY's event/step_update/result dialect is translated by the public JSONL hook.
// The native CLI retains inference, tools, authentication, and compaction ownership.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import {
  ANTIGRAVITY_MODEL_ALIASES,
  isAntigravityEffortLevel,
  resolveAntigravityEffort,
  resolveAntigravityTransportModelId,
} from "./models.js";
import {
  MAX_PROMPT_ARG_CHARS,
  executeAntigravityStream,
  parseAntigravityJsonlEvent,
} from "./stream.js";

export const ANTIGRAVITY_BACKEND_ID = "antigravity-cli";
export const TOOL_FREE_SETUP_AGENT_ID = "openclaw-antigravity-setup";
const DEFAULT_COMMAND = "agy";

/**
 * Resolves `agy` for Gateway services whose PATH is only the service bins.
 * Google's installer puts the binary in `~/.local/bin`, which launchd/systemd
 * PATH typically omits even when a login shell can run `agy`.
 *
 * @param {string} [command]
 * @param {NodeJS.ProcessEnv} [env]
 * @param {(path: string) => boolean} [fileExists]
 */
export function resolveAntigravityCommand(
  command = DEFAULT_COMMAND,
  env = process.env,
  fileExists = existsSync,
) {
  const requested = String(command ?? "").trim() || DEFAULT_COMMAND;
  if (isAbsolute(requested) || requested.includes("/") || requested.includes("\\")) {
    return requested;
  }
  const names =
    process.platform === "win32" && !requested.toLowerCase().endsWith(".exe")
      ? [requested, `${requested}.exe`]
      : [requested];
  const home = env.HOME || env.USERPROFILE || homedir();
  const dirs = [];
  const seen = new Set();
  const addDir = (dir) => {
    if (!dir || seen.has(dir)) {
      return;
    }
    seen.add(dir);
    dirs.push(dir);
  };
  for (const dir of String(env.PATH || "").split(delimiter)) {
    addDir(dir);
  }
  addDir(join(home, ".local", "bin"));
  addDir(join(home, ".gemini", "bin"));
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (fileExists(candidate)) {
        return candidate;
      }
    }
  }
  return requested;
}

function readProcEnviron(procDir, pid) {
  const vars = {};
  const raw = readFileSync(join(procDir, pid, "environ"), "utf8");
  for (const entry of raw.split("\0")) {
    if (!entry) continue;
    const eq = entry.indexOf("=");
    if (eq <= 0) continue;
    vars[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return vars;
}

function dbusSocketExists(address, fileExists = existsSync) {
  if (!address) return false;
  const match = /^unix:[^;]*\bpath=([^,;]+)/.exec(address);
  return match ? fileExists(match[1]) : true;
}

/**
 * Locate the active GNOME desktop session's D-Bus bus and GNOME Keyring control dir
 * so OpenClaw's `agy` spawns share the same Secret Service as Antigravity Desktop
 * and Antigravity Tools (mirroring `~/.local/bin/antigravity-tools-service`).
 */
export function resolveDesktopSessionEnv({
  procDir = "/proc",
  uid = typeof process.getuid === "function" ? process.getuid() : null,
  fileExists = existsSync,
} = {}) {
  if (process.platform !== "linux" || uid === null) {
    return null;
  }
  let entries;
  try {
    entries = readdirSync(procDir).filter((name) => /^\d+$/.test(name));
  } catch {
    return null;
  }
  entries.sort((a, b) => Number(a) - Number(b));

  const readOwnedEnv = (pid, expectedComm) => {
    try {
      const pidDir = join(procDir, pid);
      if (statSync(pidDir).uid !== uid) return null;
      const comm = readFileSync(join(pidDir, "comm"), "utf8").trim();
      if (comm !== expectedComm) return null;
      return readProcEnviron(procDir, pid);
    } catch {
      return null;
    }
  };

  let session;
  for (const pid of entries) {
    const vars = readOwnedEnv(pid, "gnome-session-b");
    if (!vars) continue;
    const dbusAddress = vars.DBUS_SESSION_BUS_ADDRESS?.trim();
    const display = vars.DISPLAY?.trim();
    if (!dbusAddress || !display || !dbusSocketExists(dbusAddress, fileExists)) {
      continue;
    }
    const keyringControl = vars.GNOME_KEYRING_CONTROL?.trim();
    session = {
      DBUS_SESSION_BUS_ADDRESS: dbusAddress,
      DISPLAY: display,
      GNOME_KEYRING_CONTROL:
        keyringControl && fileExists(keyringControl) ? keyringControl : undefined,
    };
    break;
  }
  if (!session) {
    return null;
  }

  if (!session.GNOME_KEYRING_CONTROL) {
    for (const pid of entries) {
      const vars = readOwnedEnv(pid, "gnome-shell");
      if (!vars) continue;
      if (vars.DBUS_SESSION_BUS_ADDRESS?.trim() !== session.DBUS_SESSION_BUS_ADDRESS) {
        continue;
      }
      const keyringControl = vars.GNOME_KEYRING_CONTROL?.trim();
      if (keyringControl && fileExists(keyringControl)) {
        session.GNOME_KEYRING_CONTROL = keyringControl;
        break;
      }
    }
  }
  return session;
}

/**
 * Inherit the host env and put the agy installer location on PATH so `execFile`
 * can find `agy` even when the Gateway service PATH does not include it.
 *
 * @param {NodeJS.ProcessEnv} [env]
 */
export function buildAntigravityCommandEnv(env = process.env) {
  const merged = { ...process.env, ...env };
  const desktopEnv = resolveDesktopSessionEnv();
  if (desktopEnv?.DBUS_SESSION_BUS_ADDRESS) {
    if (merged.DBUS_SESSION_BUS_ADDRESS !== desktopEnv.DBUS_SESSION_BUS_ADDRESS) {
      delete merged.GNOME_KEYRING_CONTROL;
      merged.DBUS_SESSION_BUS_ADDRESS = desktopEnv.DBUS_SESSION_BUS_ADDRESS;
    }
    if (desktopEnv.GNOME_KEYRING_CONTROL && !merged.GNOME_KEYRING_CONTROL) {
      merged.GNOME_KEYRING_CONTROL = desktopEnv.GNOME_KEYRING_CONTROL;
    }
    if (!merged.DISPLAY && desktopEnv.DISPLAY) {
      merged.DISPLAY = desktopEnv.DISPLAY;
    }
  }
  const home = merged.HOME || merged.USERPROFILE || homedir();
  const extraDirs = [join(home, ".local", "bin"), join(home, ".gemini", "bin")];
  const rawPaths = [];
  for (const source of [env, process.env]) {
    if (!source) continue;
    for (const key of Object.keys(source)) {
      if (key.toLowerCase() === "path" && source[key]) {
        rawPaths.push(...String(source[key]).split(delimiter));
        break;
      }
    }
  }
  for (const key of Object.keys(merged)) {
    if (key.toLowerCase() === "path") {
      delete merged[key];
    }
  }
  if (process.platform === "win32") {
    const sysRoot = merged.SystemRoot || merged.SYSTEMROOT || "C:\\Windows";
    rawPaths.push(join(sysRoot, "System32", "WindowsPowerShell", "v1.0"), join(sysRoot, "System32"));
  }
  const parts = [];
  const seen = new Set();
  for (const dir of [...extraDirs, ...rawPaths]) {
    if (!dir || seen.has(dir)) {
      continue;
    }
    seen.add(dir);
    parts.push(dir);
  }
  merged.PATH = parts.join(delimiter);
  return merged;
}

/** agy print mode cannot prompt a human, so tool calls need a non-review mode. */
export const DEFAULT_MODE = "accept-edits";

const EFFORT_ARG = "--effort";

function stripEffortArgs(args) {
  const normalized = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === EFFORT_ARG) {
      const maybeValue = args[index + 1];
      if (
        typeof maybeValue === "string" &&
        maybeValue.trim().length > 0 &&
        !maybeValue.startsWith("-")
      ) {
        index += 1;
      }
      continue;
    }
    if (arg.startsWith(`${EFFORT_ARG}=`)) {
      continue;
    }
    normalized.push(arg);
  }
  return normalized;
}

/**
 * Replaces any `--effort` in args with a resolved effort level.
 * Unset, `off`, and values that are not effort levels omit the flag.
 *
 * @param {readonly string[]} baseArgs
 * @param {string | null | undefined} thinkingLevel
 */
export function resolveAntigravityEffortArgs(baseArgs, thinkingLevel) {
  const level = typeof thinkingLevel === "string" ? thinkingLevel.trim().toLowerCase() : "";
  const args = stripEffortArgs(baseArgs);
  if (!isAntigravityEffortLevel(level)) {
    return args;
  }
  return [...args, EFFORT_ARG, level];
}

/**
 * Builds the args every invocation shares.
 *
 * @param {{mode?: string, skipPermissions?: boolean}} [options]
 */
export function buildBaseArgs(options = {}) {
  const args = ["--print", "{prompt}", "--output-format", "stream-json"];
  const mode = options.mode ?? DEFAULT_MODE;
  if (mode !== "none") {
    args.push("--mode", mode);
  }
  if (options.skipPermissions === true) {
    args.push("--dangerously-skip-permissions");
  }
  return args;
}

/**
 * @param {{command?: string, mode?: string, skipPermissions?: boolean}} [options]
 *   Plugin config from `plugins.entries.antigravity.config`.
 */
export function buildAntigravityCliBackend(options = {}, effortStore) {
  const base = buildBaseArgs(options);
  const command = resolveAntigravityCommand(options.command?.trim() || DEFAULT_COMMAND);
  return {
    id: ANTIGRAVITY_BACKEND_ID,
    // Models are antigravity-cli/<model>, so this backend's id is the canonical provider.
    modelProvider: ANTIGRAVITY_BACKEND_ID,
    // Stock CLI runtime-artifact policy. A native agy binary is admitted through
    // nativeExecutableNames. packageName is read only when the command is a
    // script whose package.json owns the tree.
    runtimeArtifact: {
      kind: "bundled-package-tree",
      packageName: "agy",
      entrypoint: "command",
      nativeExecutableNames: ["agy", "agy.exe"],
    },
    sideQuestionToolMode: "disabled",
    nativeToolMode: "always-on",
    ownsNativeCompaction: true,
    parseJsonlEvent: parseAntigravityJsonlEvent,
    prepareExecution: () => ({
      execute: (context) => {
        const env = buildAntigravityCommandEnv(context?.env);
        return executeAntigravityStream({
          ...context,
          env,
          command: resolveAntigravityCommand(context?.command, env),
        });
      },
    }),
    resolveExecutionArgs: ({ baseArgs, executionMode, thinkingLevel, modelId }) => {
      // agy requires `--effort` on models with effort rows, including the
      // setup probe. Legacy models without effort rows omit the flag.
      const args = resolveAntigravityEffortArgs(
        baseArgs,
        resolveAntigravityEffort(modelId, thinkingLevel, effortStore),
      );
      return executionMode === "side-question"
        ? [...args, "--agent", TOOL_FREE_SETUP_AGENT_ID]
        : args;
    },
    resolveModelId: ({ modelId }) => resolveAntigravityTransportModelId(modelId),
    config: {
      command,
      args: [...base],
      // agy resumes by conversation id; there is no separate session concept.
      resumeArgs: [...base, "--conversation", "{sessionId}"],
      output: "jsonl",
      resumeOutput: "jsonl",
      input: "arg",
      // agy takes the prompt as an argv value. Very long prompts blow the argv
      // limit, so hand those to stdin instead.
      maxPromptArgChars: MAX_PROMPT_ARG_CHARS,
      modelArg: "--model",
      modelAliases: { ...ANTIGRAVITY_MODEL_ALIASES },
      sessionMode: "existing",
      sessionIdFields: ["conversation_id"],
      // One agy process at a time: concurrent print-mode runs against the same
      // conversation interleave writes to its history.
      serialize: true,
    },
  };
}
