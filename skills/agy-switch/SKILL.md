---
name: agy-switch
description: List Antigravity accounts with current status and quotas, and manually switch the active agy account by number via local Antigravity-Manager.
user-invocable: true
---

# Antigravity Account Switcher (`/agy-switch`)

Use this skill whenever the user invokes `/agy-switch` (or `/acc`) OR asks in Persian/English to view or switch **Antigravity / Google accounts** (e.g. «اکانت‌ها رو بیار»، «سوییچ اکانت»، «میخوام اکانت عوض کنم»). Do NOT confuse this with OpenClaw `/model` switching; always execute the script below via the shell/exec tool.

## 1. Show Account List + Current Account

Run via Node (works on Windows, Linux, and macOS):

```bash
node ~/.openclaw/workspace/skills/agy-switch/agy-switch.mjs list
```

(On Windows PowerShell, use `node "$env:USERPROFILE\.openclaw\workspace\skills\agy-switch\agy-switch.mjs" list`.)

Send the exact clean numbered output back to the user (do NOT alter the numbers `1`, `2`, `3`...), and add a single short Persian prompt at the end:
`شماره اکانت مورد نظر را بفرستید تا سوییچ شود.`

## 2. Switch Account by Number (or Email)

```bash
node ~/.openclaw/workspace/skills/agy-switch/agy-switch.mjs switch <number_or_email>
```

(On Windows PowerShell: `node "$env:USERPROFILE\.openclaw\workspace\skills\agy-switch\agy-switch.mjs" switch <number_or_email>`.)

Report the one-line confirmation from the script cleanly in Persian, noting that the next message/turn on `agy` will use the newly selected account.
