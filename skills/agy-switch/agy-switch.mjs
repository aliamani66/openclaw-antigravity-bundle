#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let [action = "list", target = ""] = process.argv.slice(2);
if (/^\d+$/.test(action) && !target) {
  target = action;
  action = "switch";
}

const cfgPath = path.join(os.homedir(), ".antigravity_tools", "gui_config.json");
if (!fs.existsSync(cfgPath)) {
  console.log(`ERROR: gui_config.json not found at ${cfgPath}`);
  process.exit(1);
}

const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
const port = Number(cfg?.proxy?.port) || 8045;
const token = cfg?.proxy?.admin_password || cfg?.proxy?.api_key || cfg?.api_key || "";
const headers = { Authorization: `Bearer ${token}`, "x-admin-token": token };
const baseUrl = `http://127.0.0.1:${port}/api`;

let resp;
try {
  const r = await fetch(`${baseUrl}/accounts`, { headers, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  resp = await r.json();
} catch (err) {
  console.log(`ERROR: Antigravity-Manager API (port ${port}) unreachable: ${err.message}`);
  process.exit(1);
}

const rawList = Array.isArray(resp) ? resp : Array.isArray(resp?.accounts) ? resp.accounts : [resp];
const accounts = [...rawList].sort((a, b) => String(a?.email || "").localeCompare(String(b?.email || "")));

function getModelPct(acc, patterns) {
  const models = acc?.quota?.models;
  if (!Array.isArray(models)) return null;
  for (const pat of patterns) {
    const m = models.find((x) => typeof x?.name === "string" && pat.test(x.name));
    if (m && m.percentage != null) return Math.round(Number(m.percentage));
  }
  return null;
}

function formatQuotaBar(pct, width = 10) {
  const clamped = Math.max(0, Math.min(100, Number(pct)));
  let filled = Math.round((clamped / 100) * width);
  if (clamped > 0 && filled === 0) filled = 1;
  if (clamped < 100 && filled === width) filled = width - 1;
  return "█".repeat(filled) + "░".repeat(width - filled);
}

function formatAccLine(idx, acc) {
  const tier = acc?.quota?.subscription_tier || "?";
  const gPct = getModelPct(acc, [/^gemini-helium-medium$/i, /^gemini-helium/i, /^gemini-4-hydrogen-medium$/i, /^gemini-4-/i, /^gemini-/i]);
  const cPct = getModelPct(acc, [/^claude-sonnet-/i, /^claude-opus-/i, /^claude-/i]);
  const qParts = [];
  if (gPct != null && Number.isFinite(gPct)) qParts.push(`G:${formatQuotaBar(gPct)} ${gPct}%`);
  if (cPct != null && Number.isFinite(cPct)) qParts.push(`C:${formatQuotaBar(cPct)} ${cPct}%`);
  const flags = [];
  if (acc?.is_current) flags.push("✅ فعلی");
  if (acc?.banned) flags.push("🚫 بن");
  else if (acc?.disabled) flags.push("⛔ غیرفعال");
  const flagStr = flags.length ? " (" + flags.join("، ") + ")" : "";
  const headerLine = `\u200E${idx}. ${acc?.email} [${tier}]${flagStr}`;
  return qParts.length ? `${headerLine}\n\u200E${qParts.join(" | ")}` : headerLine;
}

if (action.toLowerCase() === "list") {
  const curIdx = accounts.findIndex((a) => a?.is_current);
  if (curIdx >= 0) {
    console.log(`اکانت فعلی: #${curIdx + 1} — ${accounts[curIdx].email}`);
  } else {
    console.log("اکانت فعلی: نامشخص");
  }
  console.log("");
  accounts.forEach((acc, i) => console.log(formatAccLine(i + 1, acc)));
} else if (action.toLowerCase() === "switch") {
  if (!target) {
    console.log("ERROR: شماره یا ایمیل اکانت مشخص نشده است.");
    process.exit(1);
  }
  let chosen = null;
  let chosenNum = 0;
  if (/^\d+$/.test(target)) {
    const num = Number(target);
    if (num < 1 || num > accounts.length) {
      console.log(`ERROR: شماره نامعتبر (${num}). عدد بین 1 تا ${accounts.length} انتخاب کنید.`);
      process.exit(1);
    }
    chosen = accounts[num - 1];
    chosenNum = num;
  } else {
    const idx = accounts.findIndex((a) => String(a?.email || "").toLowerCase().includes(target.toLowerCase()));
    if (idx < 0) {
      console.log(`ERROR: اکانتی مطابق '${target}' پیدا نشد.`);
      process.exit(1);
    }
    chosen = accounts[idx];
    chosenNum = idx + 1;
  }
  if (chosen.banned) {
    console.log(`ERROR: اکانت #${chosenNum} (${chosen.email}) بن شده است.`);
    process.exit(1);
  }
  try {
    const r = await fetch(`${baseUrl}/accounts/switch`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: String(chosen.id), targetIde: "agy" }),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (err) {
    console.log(`ERROR: سوییچ ناموفق بود: ${err.message}`);
    process.exit(1);
  }
  console.log(`✅ سوییچ انجام شد به #${chosenNum}: ${chosen.email}`);
} else {
  console.log("Usage: node agy-switch.mjs [list | switch <number|email>]");
  process.exit(1);
}
