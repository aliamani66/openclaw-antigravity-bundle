import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const QUOTA_ERROR_RE =
  /individual quota reached|quota reached|quota exceeded|out of quota|capacity exhausted|resource_exhausted|rate limit|too many requests|eligibility check failed|not eligible for antigravity|not currently available in your location|\b429\b|--effort is not supported for model "gemini-4-hydrogen"/iu;

const SWITCH_CONTINUATION_NOTE =
  "[Account switched automatically after quota limit. Inspect current workspace files/git status and continue seamlessly from where the previous account stopped without redoing completed work.]";

/**
 * Return true when an AGY error string indicates account quota exhaustion.
 *
 * @param {string | null | undefined} text
 */
export function isQuotaErrorText(text) {
  return typeof text === "string" && text.length > 0 && QUOTA_ERROR_RE.test(text);
}

function getGeminiQuotaPct(acc) {
  const models = acc?.quota?.models;
  if (!Array.isArray(models)) {
    return null;
  }
  const patterns = [
    /^gemini-helium-xhigh$/i,
    /^gemini-helium-medium$/i,
    /^gemini-helium/i,
    /^gemini-4-hydrogen-xhigh$/i,
    /^gemini-4-hydrogen-medium$/i,
    /^gemini-4-hydrogen/i,
    /^gemini-4-/i,
    /^gemini-/i,
  ];
  for (const pattern of patterns) {
    const match = models.find((m) => typeof m?.name === "string" && pattern.test(m.name));
    if (match && Number.isFinite(Number(match.percentage))) {
      return Number(match.percentage);
    }
  }
  return null;
}

function tierPriority(acc) {
  const tier = String(acc?.quota?.subscription_tier ?? "").trim().toUpperCase();
  return tier && tier !== "FREE" ? 1 : 0;
}

/**
 * Select the best non-current, non-banned Antigravity account with remaining Gemini quota.
 *
 * @param {readonly object[]} accounts
 * @param {{ excludedIds?: Set<string>, excludedEmails?: Set<string> }} [options]
 */
export function pickBestAntigravityAccount(accounts, options = {}) {
  const list = Array.isArray(accounts) ? accounts : [];
  const excludedIds = options?.excludedIds instanceof Set ? options.excludedIds : new Set();
  const excludedEmails =
    options?.excludedEmails instanceof Set
      ? new Set([...options.excludedEmails].map((e) => String(e).trim().toLowerCase()))
      : new Set();
  const current = list.find((acc) => acc?.is_current === true);
  const previousEmail = typeof current?.email === "string" ? current.email : "";
  const previousId = current?.id !== undefined && current?.id !== null ? String(current.id) : "";

  const candidates = list
    .filter((acc) => {
      if (!acc || acc.is_current || acc.banned || acc.disabled) return false;
      const id = acc.id !== undefined && acc.id !== null ? String(acc.id) : "";
      const email = typeof acc.email === "string" ? acc.email.trim().toLowerCase() : "";
      if (id && excludedIds.has(id)) return false;
      if (email && excludedEmails.has(email)) return false;
      return true;
    })
    .map((acc) => ({
      account: acc,
      geminiPct: getGeminiQuotaPct(acc),
      tierScore: tierPriority(acc),
    }))
    .filter((item) => item.geminiPct === null || item.geminiPct > 0)
    .sort((a, b) => {
      if (a.tierScore !== b.tierScore) return b.tierScore - a.tierScore;
      const aPct = a.geminiPct ?? 50;
      const bPct = b.geminiPct ?? 50;
      if (aPct !== bPct) return bPct - aPct;
      return String(a.account.email ?? "").localeCompare(String(b.account.email ?? ""));
    });

  if (candidates.length === 0) {
    return null;
  }
  return {
    account: candidates[0].account,
    geminiPct: candidates[0].geminiPct,
    previousEmail,
    previousId,
  };
}

/**
 * Strip previous-account conversation resume flags and append a one-time continuation note
 * so the newly switched account can continue smoothly on the current workspace.
 */
export function prepareContextAfterAccountSwitch(context) {
  const rawArgs = Array.isArray(context?.args) ? context.args : [];
  const args = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (arg === "--conversation" || arg === "--resume" || arg === "-r") {
      if (i + 1 < rawArgs.length && !String(rawArgs[i + 1]).startsWith("-")) {
        i += 1;
      }
      continue;
    }
    if (
      typeof arg === "string" &&
      (arg.startsWith("--conversation=") || arg.startsWith("--resume="))
    ) {
      continue;
    }
    args.push(arg);
  }
  const existingAppend =
    typeof context?.promptContext?.appendContext === "string"
      ? context.promptContext.appendContext
      : "";
  const appendContext = existingAppend.includes(SWITCH_CONTINUATION_NOTE)
    ? existingAppend
    : existingAppend
      ? `${existingAppend}\n\n${SWITCH_CONTINUATION_NOTE}`
      : SWITCH_CONTINUATION_NOTE;
  return {
    ...context,
    args,
    useResume: false,
    promptContext: {
      ...(context?.promptContext ?? {}),
      appendContext,
    },
  };
}

/**
 * Render a remaining quota percentage (0-100) as a fixed-width bar.
 */
export function formatQuotaBar(pct, width = 10) {
  const clamped = Math.max(0, Math.min(100, Number(pct)));
  let filled = Math.round((clamped / 100) * width);
  if (clamped > 0 && filled === 0) {
    filled = 1;
  }
  if (clamped < 100 && filled === width) {
    filled = width - 1;
  }
  return "█".repeat(filled) + "░".repeat(width - filled);
}

/**
 * Format a concise Persian notice for chat replies when auto-switch occurs.
 */
export function formatSwitchNotice(switchInfo) {
  if (!switchInfo?.newEmail) {
    return "";
  }
  const pctPart = Number.isFinite(switchInfo.geminiPct)
    ? ` (G:${formatQuotaBar(switchInfo.geminiPct)} ${Math.round(switchInfo.geminiPct)}%)`
    : "";
  return `⚡ سهمیهٔ اکانت قبلی پر شد؛ خودکار سوییچ شد به ${switchInfo.newEmail}${pctPart}.`;
}

/**
 * Prepend the auto-switch notice onto a reply string.
 */
export function prependSwitchNotice(text, switchInfo) {
  const notice = formatSwitchNotice(switchInfo);
  if (!notice) {
    return text ?? "";
  }
  const body = typeof text === "string" ? text.trimStart() : "";
  return body ? `${notice}\n\n${body}` : notice;
}

function readManagerConfig() {
  const home = process.env.USERPROFILE || process.env.HOME || homedir();
  const cfgPath = join(home, ".antigravity_tools", "gui_config.json");
  if (!existsSync(cfgPath)) {
    return null;
  }
  try {
    const raw = JSON.parse(readFileSync(cfgPath, "utf8").replace(/^\uFEFF/, ""));
    const port = Number(raw?.proxy?.port) || 8045;
    const token = raw?.proxy?.admin_password || raw?.proxy?.api_key || raw?.api_key || "";
    if (!token) {
      return null;
    }
    return { baseUrl: `http://127.0.0.1:${port}/api`, token };
  } catch {
    return null;
  }
}

/**
 * Attempt to switch Antigravity CLI to the next healthy account via Antigravity-Manager.
 *
 * @param {{ excludedIds?: Set<string>, excludedEmails?: Set<string> }} [options]
 */
export async function tryAutoSwitchAntigravityAccount(options = {}) {
  const mgr = readManagerConfig();
  if (!mgr) {
    return { switched: false, reason: "Antigravity-Manager config missing." };
  }
  const headers = {
    Authorization: `Bearer ${mgr.token}`,
    "x-admin-token": mgr.token,
  };
  try {
    const listRes = await fetch(`${mgr.baseUrl}/accounts`, {
      headers,
      signal: AbortSignal.timeout(4_000),
    });
    if (!listRes.ok) {
      return { switched: false, reason: `Account list HTTP ${listRes.status}` };
    }
    const payload = await listRes.json();
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.accounts)
        ? payload.accounts
        : [];
    const pick = pickBestAntigravityAccount(rawList, options);
    if (!pick) {
      return { switched: false, reason: "No other Antigravity account with quota available." };
    }
    const switchRes = await fetch(`${mgr.baseUrl}/accounts/switch`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        accountId: String(pick.account.id),
        targetIde: "agy",
      }),
      signal: AbortSignal.timeout(6_000),
    });
    if (!switchRes.ok) {
      return { switched: false, reason: `Account switch HTTP ${switchRes.status}` };
    }
    return {
      switched: true,
      previousId: pick.previousId,
      previousEmail: pick.previousEmail,
      newId: String(pick.account.id),
      newEmail: String(pick.account.email ?? ""),
      geminiPct: pick.geminiPct,
    };
  } catch (err) {
    return { switched: false, reason: err?.message || String(err) };
  }
}
