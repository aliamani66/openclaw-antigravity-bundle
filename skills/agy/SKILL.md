---
name: agy
description: Start or continue an Antigravity CLI (agy) session inside a named project folder (like تریدینگ ویو) so it reads that project's .md files and executes tasks.
user-invocable: true
---

# Antigravity CLI Project Runner (`/agy`)

Use this skill whenever the user invokes `/agy ...` OR asks in Persian/English to run tasks/commands with **Antigravity CLI** (`آنتی‌گرویتی`, `آنتی گرویتی`, `agy`) on a project (e.g. «با آنتی‌گرویتی روی پروژه تریدینگ ویو کار کن» or `/agy تریدینگ ویو تسک‌ها رو ببین`).

Runner script:
`~/.openclaw/workspace/skills/agy/run-agy.mjs`

## 1. Resolve the Project Name (`--project`, `--cwd`, `--add-dir`)

Determine the workspace root `<WORK>` for the current OS:
- **Windows:** `D:\work`
- **Linux:** `/data/work` (fallback: `~/work`)

Match the project name (case-insensitive, Persian or English) to its folder on disk (check that the folder exists on the current machine before launching):

| User says / aliases | `--project` | `--cwd` (relative to `<WORK>`) | `--add-dir` | Project `.md` files to read first |
|---|---|---|---|---|
| `تریدینگ ویو`, `تریدینگ‌ویو`, `tradingview`, `tv`, `پروچارت`, `procharts`, `pro-charts`, `فلگ‌پرو`, `فلگ پرو`, `flagpro` | `procharts` | `tradingview/Pro-Charts` if it exists, otherwise `tradingview` | `tradingview` (only when `cwd` is `tradingview/Pro-Charts`) | `GEMINI.md`, `CLAUDE.md`, `docs/NEXT_TASKS.md` |
| `تریدبات`, `tradebot` | `tradebot` | `tradebot` | — | Any `GEMINI.md` / `CLAUDE.md` / `AGENTS.md` / `README.md` / `TODO*` if present |
| `کوینکس`, `coinex`, `coinex_bot` | `coinex` | `coinex_bot_project` | — | Any `GEMINI.md` / `CLAUDE.md` / `README.md` if present |
| `ترید عکس`, `trade-aks` | `trade-aks` | `trade-aks` | — | Any `GEMINI.md` / `CLAUDE.md` / `README.md` if present |
| `قربانی کیدز`, `ghorbanikids` | `ghorbanikids` | `ghorbanikids` | — | `GEMINI.md`, `AGENTS.md`, `ROADMAP-B2B-SCHOOLS.md`, `HOSHBAZI_FOLLOWUP_CHECKLIST.md` |
| `antigravity-manager`, `آنتی گرویتی منیجر`, `منیجر` | `antigravity-manager` | `antigravity-manager` | — | `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `DESIGN.md`, `PRODUCT.md` |
| `ارائه`, `erae`, `erae-ali` | `erae-ali` | `erae-ali` | — | `README.md`, `techtalk_plan.md`, `techtalk_revision_tasks.md` |
| `llm`, `llm engineering` | `llm-engineering` | `LLM Engineering` | — | Any `.md` docs / `README.md` if present |
| `vmwork` | `vmwork` | `vmwork` | — | Any `.md` docs / `README.md` if present |

- If the user passes another folder name that exists under `<WORK>/<name>`, set `--project <name>` and `--cwd <WORK>/<name>`.
- If no project is specified and it is not obvious from the current topic/thread, ask the user in one short Persian line which project they mean (mentioning common ones like `تریدینگ ویو`). Do NOT guess randomly.

## 2. Build the Prompt for `agy`

Write the prompt to a temporary UTF-8 file (never pass multi-line Persian text directly inside shell quotes):

- **Always instruct `agy` in the prompt to:**
  1. Read the project's `.md` orientation/roadmap files first (from the table above, or check `*.md` / `docs/*.md` in `cwd`) and follow all project rules strictly.
  2. Check `git status` and current branch before making code changes; never `git commit` or `git push` unless explicitly instructed.
  3. Never run `openclaw gateway restart` or modify OpenClaw Gateway processes.
  4. Respond in concise plain Persian text/markdown **without** HTML wrapper tags (`<div dir="rtl">` / `</div>`) so the reply displays cleanly in Telegram.
- **If the user gave a specific instruction** (e.g. `/agy تریدینگ ویو تسک F-08 رو بزن` or `/agy قربانی کیدز باگ X رو بررسی کن`): pass that exact goal after the orientation step.
- **If the user only said "شروع کن" / "ادامه بده" / "وضعیت رو بگو"**: instruct `agy` to read the orientation `.md` files and task roadmap (`docs/NEXT_TASKS.md` for `Pro-Charts`/`tradingview`, `ROADMAP-B2B-SCHOOLS.md` / `HOSHBAZI_FOLLOWUP_CHECKLIST.md` for `ghorbanikids`, etc.), check `git status`, and execute (or propose/start per project rules — e.g. for `Pro-Charts`/`tradingview`, respect `NEXT_TASKS.md` priority and run `tsc`, `vitest`, `pytest`, `dataMapCheck.mjs` after edits).

## 3. Launch `run-agy.mjs` via `exec`

First send a short visible status message (`⏳ شروع: اجرای Antigravity CLI روی پروژهٔ <name>...`) whenever the task will run tools or take more than a few seconds.

Write the UTF-8 prompt file and run `run-agy.mjs` (`background: true` for coding/multi-step tasks so you can monitor `[agy tool]` lines on stderr via `process` and send brief `⏳` milestone updates every 1-2 minutes):

**Windows PowerShell:**
```powershell
$pFile = Join-Path $env:TEMP ("agy-prompt-" + [guid]::NewGuid().ToString("N") + ".txt")
[System.IO.File]::WriteAllText($pFile, @"
<CONSTRUCTED_PROMPT>
"@, [System.Text.UTF8Encoding]::new($false))

node "$env:USERPROFILE\.openclaw\workspace\skills\agy\run-agy.mjs" `
  --project "<project>" `
  --cwd "<cwd>" `
  --add-dir "<add-dir-if-any>" `
  --prompt-file "$pFile"
```

**Linux / macOS (bash):**
```bash
pFile="$(mktemp /tmp/agy-prompt-XXXXXX.txt)"
cat <<'EOF' > "$pFile"
<CONSTRUCTED_PROMPT>
EOF

node "$HOME/.openclaw/workspace/skills/agy/run-agy.mjs" \
  --project "<project>" \
  --cwd "<cwd>" \
  --add-dir "<add-dir-if-any>" \
  --prompt-file "$pFile"
```
*(Omit `--add-dir` when none is needed.)*

### Optional Flags
- **Telegram Topic isolation:** If running inside a Telegram forum/DM topic (check `MessageThreadId`), pass `--session-key "topic:<MessageThreadId>"` so each Telegram topic keeps its own `agy` `conversation_id`.
- **Fresh session:** If the user asks for a fresh start («از اول»، «سشن جدید»، `new`), pass `--new`.
- **Read-only / Plan mode:** If the user only wants inspection, review, or a plan without edits, pass `--mode plan`.
- **Model / Effort override:** Defaults are `--model gemini-helium` and `--effort xhigh` (override with `--model` / `--effort low|medium|high|xhigh` if requested).

## 4. Deliver Result

When `run-agy.mjs` finishes:
1. Delete `$pFile` if convenient.
2. Check `STATUS` in stdout (`SUCCESS` vs error). If a resumed session failed before doing work, mention it or retry with `--new` if safe (read-only).
3. Summarize the result back to the user in ultra-concise casual Persian (what was done/checked, test results if any, and what's next).
