# OpenClaw Antigravity Bundle

Cross-platform extension and skills for connecting [OpenClaw](https://github.com/openclaw/openclaw) to **Antigravity CLI (`agy`)** and **Antigravity-Manager**, kept in sync between Linux servers and Windows/macOS laptops.

## What's Included
- **`extensions/antigravity`**: OpenClaw provider plugin for `agy` with `src/auto-switch.js` (automatic account rotation on quota/429 errors via local `Antigravity-Manager` API on port `8045`).
- **`skills/agy-switch`**: `/agy-switch` skill showing accounts with visual quota bars (`█`/`░`) + percentages (`G:` / `C:`) and manual switching by number or email.
- **`skills/agy`**: `/agy` skill to launch or resume `agy` sessions per project/Telegram topic with OS-aware workspace roots (`D:\work` on Windows, `/data/work` on Linux).
- **`install.mjs`**: Copies the extension, skills, and `agy` probe plugin into `~/.openclaw` and `~/.gemini/config/plugins`, links the OpenClaw SDK (`npm root -g` or `~/.openclaw/git-install/openclaw`), and wires `openclaw.json` with backup.
- **`sync.mjs`**: One-command sync helper (`pull`, `push`, `status`) between `~/.openclaw` and this repo.

See [README-INSTALL.md](./README-INSTALL.md) for full Persian setup and sync instructions.

## Quick Start
```bash
git clone https://github.com/aliamani66/openclaw-antigravity-bundle.git
cd openclaw-antigravity-bundle
node install.mjs
openclaw gateway restart
```
