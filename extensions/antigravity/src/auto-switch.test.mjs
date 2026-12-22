import test from "node:test";
import assert from "node:assert/strict";
import {
  formatQuotaBar,
  isQuotaErrorText,
  pickBestAntigravityAccount,
  prepareContextAfterAccountSwitch,
  prependSwitchNotice,
} from "./auto-switch.js";

test("isQuotaErrorText detects Antigravity quota errors", () => {
  assert.equal(
    isQuotaErrorText("Individual quota reached. Please upgrade your subscription. Resets in 1h12m."),
    true,
  );
  assert.equal(isQuotaErrorText("RESOURCE_EXHAUSTED: quota exceeded"), true);
  assert.equal(
    isQuotaErrorText("AGY turn ended with status ERROR: Eligibility check failed: Your current account is not eligible for Antigravity, because it is not currently available in your location."),
    true,
  );
  assert.equal(
    isQuotaErrorText('invalid model selection (--model "gemini-4-hydrogen" --effort "low"): --effort is not supported for model "gemini-4-hydrogen"'),
    true,
  );
  assert.equal(isQuotaErrorText("ENOENT: file not found"), false);
  assert.equal(isQuotaErrorText(""), false);
});

test("pickBestAntigravityAccount prefers non-current, non-banned PRO account with highest Gemini quota", () => {
  const accounts = [
    { id: "1", email: "free@gmail.com", is_current: false, banned: false, disabled: false, quota: { subscription_tier: "FREE", models: [{ name: "gemini-4-hydrogen-medium", percentage: 100 }] } },
    { id: "2", email: "zero@gmail.com", is_current: false, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-4-hydrogen-medium", percentage: 0 }] } },
    { id: "3", email: "cur@gmail.com", is_current: true, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-4-hydrogen-medium", percentage: 90 }] } },
    { id: "4", email: "banned@gmail.com", is_current: false, banned: true, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-4-hydrogen-medium", percentage: 95 }] } },
    { id: "5", email: "best@gmail.com", is_current: false, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-4-hydrogen-medium", percentage: 83 }] } },
    { id: "6", email: "mid@gmail.com", is_current: false, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-4-hydrogen-medium", percentage: 56 }] } },
  ];
  const pick = pickBestAntigravityAccount(accounts);
  assert.equal(pick.account.email, "best@gmail.com");
  assert.equal(pick.geminiPct, 83);
  assert.equal(pick.previousEmail, "cur@gmail.com");
});

test("pickBestAntigravityAccount falls back to FREE account when no PRO has quota", () => {
  const accounts = [
    { id: "1", email: "free@gmail.com", is_current: false, banned: false, disabled: false, quota: { subscription_tier: "FREE", models: [{ name: "gemini-4-hydrogen-medium", percentage: 100 }] } },
    { id: "2", email: "cur@gmail.com", is_current: true, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-4-hydrogen-medium", percentage: 0 }] } },
  ];
  const pick = pickBestAntigravityAccount(accounts);
  assert.equal(pick.account.email, "free@gmail.com");
  assert.equal(pick.geminiPct, 100);
});

test("formatQuotaBar renders edge cases accurately", () => {
  assert.equal(formatQuotaBar(0), "░░░░░░░░░░");
  assert.equal(formatQuotaBar(4), "█░░░░░░░░░");
  assert.equal(formatQuotaBar(50), "█████░░░░░");
  assert.equal(formatQuotaBar(83), "████████░░");
  assert.equal(formatQuotaBar(99), "█████████░");
  assert.equal(formatQuotaBar(100), "██████████");
});

test("prependSwitchNotice adds a clean notice to text", () => {
  const msg = prependSwitchNotice("سلام نتیجه", {
    previousEmail: "old@gmail.com",
    newEmail: "new@gmail.com",
    geminiPct: 83,
  });
  assert.match(msg, /new@gmail\.com/);
  assert.match(msg, /G:████████░░ 83%/);
  assert.match(msg, /سلام نتیجه$/);
});

test("pickBestAntigravityAccount skips excluded ids and emails to prevent ping-pong", () => {
  const accounts = [
    { id: "1", email: "a@gmail.com", is_current: true, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-4-hydrogen-xhigh", percentage: 90 }] } },
    { id: "2", email: "b@gmail.com", is_current: false, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-4-hydrogen-xhigh", percentage: 85 }] } },
    { id: "3", email: "c@gmail.com", is_current: false, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-4-hydrogen-xhigh", percentage: 60 }] } },
  ];
  const pick = pickBestAntigravityAccount(accounts, {
    excludedIds: new Set(["2"]),
    excludedEmails: new Set(["a@gmail.com"]),
  });
  assert.equal(pick.account.email, "c@gmail.com");
  assert.equal(pick.previousId, "1");
  assert.equal(pick.geminiPct, 60);

  const exhausted = pickBestAntigravityAccount(accounts, {
    excludedIds: new Set(["1", "2", "3"]),
  });
  assert.equal(exhausted, null);
});

test("prepareContextAfterAccountSwitch strips --conversation and appends continuation note once", () => {
  const ctx = {
    args: ["--print", "{prompt}", "--model", "gemini-4-hydrogen", "--effort", "xhigh", "--conversation", "conv-123"],
    useResume: true,
    promptContext: { appendContext: "existing" },
  };
  const next = prepareContextAfterAccountSwitch(ctx);
  assert.deepEqual(next.args, ["--print", "{prompt}", "--model", "gemini-4-hydrogen", "--effort", "xhigh"]);
  assert.equal(next.useResume, false);
  assert.match(next.promptContext.appendContext, /existing/);
  assert.match(next.promptContext.appendContext, /Account switched/i);

  // Idempotent on second switch
  const next2 = prepareContextAfterAccountSwitch(next);
  assert.equal(next2.promptContext.appendContext, next.promptContext.appendContext);
});

test("pickBestAntigravityAccount prioritizes gemini-helium quota over gemini-4-hydrogen", () => {
  const accounts = [
    { id: "1", email: "cur@gmail.com", is_current: true, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-helium-xhigh", percentage: 0 }] } },
    { id: "2", email: "hydro@gmail.com", is_current: false, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-helium-xhigh", percentage: 10 }, { name: "gemini-4-hydrogen-xhigh", percentage: 99 }] } },
    { id: "3", email: "heli@gmail.com", is_current: false, banned: false, disabled: false, quota: { subscription_tier: "PRO", models: [{ name: "gemini-helium-xhigh", percentage: 80 }, { name: "gemini-4-hydrogen-xhigh", percentage: 20 }] } },
  ];
  const pick = pickBestAntigravityAccount(accounts);
  assert.equal(pick.account.email, "heli@gmail.com");
  assert.equal(pick.geminiPct, 80);
});
