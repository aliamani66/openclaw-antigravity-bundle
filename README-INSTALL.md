# OpenClaw Antigravity Bundle (Provider + Auto Account Switcher + Skills)

این پکیج شامل کل اتصال OpenClaw به اکانت‌های Antigravity و سوییچ خودکار/دستی اکانت‌هاست:

1. **`extensions/antigravity`**: پلاگین رسمی اتصال OpenClaw به `Antigravity CLI (agy)` همراه با ماژول `src/auto-switch.js` که هنگام اتمام سهمیه (Quota / 429) به‌صورت خودکار از طریق API لوکال `Antigravity-Manager` (پورت `8045` از فایل `~/.antigravity_tools/gui_config.json`) به بهترین اکانت بعدی سوییچ می‌کند و ادامهٔ تسک را بدون قطع شدن پیش می‌برد.
2. **`skills/agy-switch`**: اسکیل `/agy-switch` برای نمایش لیست اکانت‌ها با نوار گرافیکی سهمیه (`█`/`░`) + درصد باقی‌ماندهٔ Gemini/Claude و سوییچ دستی اکانت با شماره یا ایمیل.
3. **`skills/agy`**: اسکیل `/agy` برای اجرای مستقیم `Antigravity CLI` روی فولدر پروژه‌ها (`D:\work` در ویندوز و `/data/work` در لینوکس) با حفظ سشن هر تاپیک و سوییچ خودکار اکانت.

## پیش‌نیازها روی سیستم مقصد
- نصب بودن **Antigravity CLI (`agy`)** و لاگین بودن
- نصب و باز بودن **Antigravity-Manager** (که فایل `~/.antigravity_tools/gui_config.json` و API لوکال تغییر اکانت را فراهم می‌کند)
- نصب بودن **OpenClaw** (`>= 2026.10.2`)

## نصب اولیه (ویندوز / لینوکس / مک)
```bash
git clone https://github.com/aliamani66/openclaw-antigravity-bundle.git
cd openclaw-antigravity-bundle
node install.mjs
```

سپس برای فعال شدن مدل روی ایجنت پیش‌فرض (در صورت تمایل)، در `~/.openclaw/openclaw.json` مدل اصلی را روی `antigravity-cli/gemini-helium` بگذارید و یک بار ری‌استارت کنید:

```bash
openclaw gateway restart
```

## سینک بین سرور و لپ‌تاپ
این ریپو شامل اسکریپت `sync.mjs` است که روی ویندوز، لینوکس و مک یکسان کار می‌کند:

- **دریافت تغییرات جدید و نصب روی سیستم فعلی:**
  ```bash
  node sync.mjs pull
  # یا همراه با ری‌استارت خودکار Gateway:
  node sync.mjs pull --restart
  ```
  *(یا دستی: `git pull && node install.mjs`)*

- **ارسال تغییرات اعمال‌شده در `~/.openclaw` به گیت‌هاب:**
  ```bash
  node sync.mjs push "توضیح کوتاه تغییر"
  ```

- **بررسی تفاوت نسخهٔ زنده (`~/.openclaw`) با ریپو:**
  ```bash
  node sync.mjs status
  ```

*(فایل‌های حساس و محلی مثل `openclaw.json`، `accounts.json`، `gui_config.json`، `node_modules/` و `.sessions.json` در `.gitignore` و `sync.mjs` نادیده گرفته می‌شوند.)*
