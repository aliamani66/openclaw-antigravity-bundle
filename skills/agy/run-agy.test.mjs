import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildAgyArgs,
  buildStreamInputPayload,
  parseArgs,
  parseStreamJsonLine,
  sessionKeyFor,
  loadSessionId,
  saveSessionId,
  unwrapAntigravityHtml,
} from "./run-agy.mjs";

test("parseArgs uses gemini-helium as default model and parses flags", () => {
  const defaults = parseArgs(["--prompt", "hi"]);
  assert.equal(defaults.model, "gemini-helium");
  assert.equal(defaults.effort, "xhigh");

  const parsed = parseArgs([
    "--project",
    "procharts",
    "--cwd",
    "D:\\work\\tradingview\\Pro-Charts",
    "--add-dir",
    "D:\\work\\tradingview",
    "--add-dir",
    "D:\\work\\shared",
    "--mode",
    "plan",
    "--model",
    "gemini-4-hydrogen",
    "--effort",
    "xhigh",
    "--new",
    "--prompt",
    "hello",
  ]);
  assert.equal(parsed.project, "procharts");
  assert.equal(parsed.cwd, "D:\\work\\tradingview\\Pro-Charts");
  assert.deepEqual(parsed.addDirs, ["D:\\work\\tradingview", "D:\\work\\shared"]);
  assert.equal(parsed.mode, "plan");
  assert.equal(parsed.model, "gemini-4-hydrogen");
  assert.equal(parsed.effort, "xhigh");
  assert.equal(parsed.isNew, true);
  assert.equal(parsed.prompt, "hello");
});

test("buildAgyArgs builds valid agy --print stream-json args with optional resume", () => {
  const args = buildAgyArgs({
    prompt: "read GEMINI.md",
    addDirs: ["D:\\work\\tradingview"],
    mode: "accept-edits",
    model: "gemini-4-hydrogen",
    effort: "high",
    conversationId: "conv-123",
  });
  assert.deepEqual(args, [
    "--output-format",
    "stream-json",
    "--mode",
    "accept-edits",
    "--dangerously-skip-permissions",
    "--model",
    "gemini-4-hydrogen",
    "--effort",
    "high",
    "--add-dir",
    "D:\\work\\tradingview",
    "--conversation",
    "conv-123",
    "--print",
    "read GEMINI.md",
  ]);
});

test("buildAgyArgs switches to stream-json stdin for oversized prompts", () => {
  const huge = "x".repeat(20_000);
  const args = buildAgyArgs({
    prompt: huge,
    mode: "plan",
    model: "gemini-4-hydrogen",
    effort: "low",
    useStdin: true,
  });
  assert.equal(args.includes("--input-format"), true);
  assert.equal(args.includes("stream-json"), true);
  assert.equal(args.includes("--print="), true);
  assert.equal(args.includes(huge), false);
  const payload = JSON.parse(buildStreamInputPayload(huge).trim());
  assert.deepEqual(payload, { event: "user", message: { content: huge } });
});

test("parseStreamJsonLine parses init, tool step, and terminal result", () => {
  const initEvt = parseStreamJsonLine(JSON.stringify({ event: "init", conversation_id: "c-1" }));
  assert.deepEqual(initEvt, { type: "init", conversationId: "c-1" });

  const toolEvt = parseStreamJsonLine(
    JSON.stringify({
      event: "step_update",
      step_update: { step_type: "tool", step_index: 2, tool_name: "read_file", state: "DONE" },
    }),
  );
  assert.deepEqual(toolEvt, { type: "tool", name: "read_file", state: "DONE" });

  const resEvt = parseStreamJsonLine(
    JSON.stringify({
      event: "result",
      result: { conversation_id: "c-1", status: "SUCCESS", response: "OK", duration_seconds: 1.5 },
    }),
  );
  assert.deepEqual(resEvt, {
    type: "result",
    conversationId: "c-1",
    status: "SUCCESS",
    response: "OK",
    durationSeconds: 1.5,
    error: "",
  });
});

test("unwrapAntigravityHtml strips outer RTL/LTR div wrappers and <br> tags", () => {
  const wrapped =
    '<div dir="rtl" style="direction: rtl; text-align: right;">\nسلام<br>\n<div dir="ltr" style="direction: ltr; text-align: left;">\n```js\nconst x = 1;\n```\n</div>\nپایان\n</div>\n';
  const clean = unwrapAntigravityHtml(wrapped);
  assert.equal(clean, "سلام\n\n```js\nconst x = 1;\n```\n\nپایان");
});

test("session persistence saves and loads conversationId scoped by key and cwd", () => {
  const dir = mkdtempSync(join(tmpdir(), "agy-skill-test-"));
  const storePath = join(dir, "sessions.json");
  try {
    const key = sessionKeyFor({ project: "procharts", sessionKey: "topic:12" });
    assert.equal(key, "procharts::topic:12");
    assert.equal(loadSessionId(storePath, key, "D:\\work\\tradingview\\Pro-Charts"), "");

    saveSessionId(storePath, key, "D:\\work\\tradingview\\Pro-Charts", "conv-abc");
    assert.equal(loadSessionId(storePath, key, "D:\\work\\tradingview\\Pro-Charts"), "conv-abc");
    // Different cwd should not reuse incompatible conversation id
    assert.equal(loadSessionId(storePath, key, "D:\\work\\tradebot"), "");
    // Ensure valid JSON file persisted
    const raw = JSON.parse(readFileSync(storePath, "utf8"));
    assert.equal(raw[key].conversationId, "conv-abc");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("prompt file can be read cleanly in UTF-8", () => {
  const dir = mkdtempSync(join(tmpdir(), "agy-prompt-test-"));
  const pFile = join(dir, "prompt.txt");
  try {
    writeFileSync(pFile, "\uFEFFسلام تست فارسی", "utf8");
    const parsed = parseArgs(["--cwd", dir, "--prompt-file", pFile]);
    assert.equal(parsed.promptFile, pFile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
