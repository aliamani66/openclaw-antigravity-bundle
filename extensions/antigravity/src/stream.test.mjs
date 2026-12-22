import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import {
  iterateStdoutWithHeartbeats,
  parseAntigravityJsonlEvent,
} from "./stream.js";

test("parseAntigravityJsonlEvent emits semantic progress thinking events on heartbeats, silent agent steps, and completed tools", () => {
  const hb = parseAntigravityJsonlEvent(
    JSON.stringify({ event: "step_update", step_update: { step_type: "watchdog_heartbeat" } }),
  );
  assert.deepEqual(hb, [{ kind: "thinking", text: " " }]);

  const silentAgentStep = parseAntigravityJsonlEvent(
    JSON.stringify({
      event: "step_update",
      step_update: {
        conversation_id: "c1",
        step_index: 1,
        state: "DONE",
        step_type: "agent_response",
      },
    }),
  );
  assert.deepEqual(silentAgentStep, [{ kind: "thinking", text: " " }]);

  const visibleAgentStep = parseAntigravityJsonlEvent(
    JSON.stringify({
      event: "step_update",
      step_update: {
        conversation_id: "c1",
        step_index: 2,
        state: "DONE",
        step_type: "agent_response",
        text_delta: "done",
      },
    }),
  );
  assert.deepEqual(visibleAgentStep, [{ kind: "text", text: "done" }]);

  const activeTool = parseAntigravityJsonlEvent(
    JSON.stringify({
      event: "step_update",
      step_update: {
        conversation_id: "c1",
        step_index: 3,
        state: "ACTIVE",
        step_type: "tool",
        tool_name: "read_file",
        tool_info: { parameters: { Path: "a.ts" } },
      },
    }),
  );
  assert.deepEqual(activeTool, [
    { kind: "toolStart", toolCallId: "agy:c1:3", name: "read_file", args: { Path: "a.ts" } },
  ]);

  const doneTool = parseAntigravityJsonlEvent(
    JSON.stringify({
      event: "step_update",
      step_update: {
        conversation_id: "c1",
        step_index: 3,
        state: "DONE",
        step_type: "tool",
        tool_name: "read_file",
        tool_info: { output: "ok" },
      },
    }),
  );
  assert.deepEqual(doneTool, [
    { kind: "toolStart", toolCallId: "agy:c1:3", name: "read_file", args: {} },
    { kind: "toolResult", toolCallId: "agy:c1:3", name: "read_file", isError: false, result: "ok" },
    { kind: "thinking", text: " " },
  ]);
});

test("iterateStdoutWithHeartbeats yields periodic heartbeats while stdout is quiet and cleans up on end", async () => {
  const stdout = new PassThrough();
  stdout.setEncoding("utf8");
  let terminal = false;
  const items = [];

  const consumer = (async () => {
    for await (const item of iterateStdoutWithHeartbeats(stdout, {
      heartbeatMs: 25,
      enabled: true,
      isTerminal: () => terminal,
    })) {
      items.push(item);
    }
  })();

  await new Promise((r) => setTimeout(r, 90));
  stdout.write('{"event":"init"}\n');
  terminal = true;
  stdout.end();
  await consumer;

  const heartbeats = items.filter((i) => i.kind === "heartbeat");
  const chunks = items.filter((i) => i.kind === "chunk").map((i) => i.chunk).join("");
  assert.ok(heartbeats.length >= 2, `expected >= 2 heartbeats, got ${heartbeats.length}`);
  assert.equal(chunks, '{"event":"init"}\n');
});

test("iterateStdoutWithHeartbeats emits no heartbeats when disabled (side-question)", async () => {
  const stdout = new EventEmitter();
  const items = [];
  const consumer = (async () => {
    for await (const item of iterateStdoutWithHeartbeats(stdout, {
      heartbeatMs: 15,
      enabled: false,
      isTerminal: () => false,
    })) {
      items.push(item);
    }
  })();

  await new Promise((r) => setTimeout(r, 55));
  stdout.emit("data", "hello\n");
  stdout.emit("end");
  await consumer;

  assert.deepEqual(items, [{ kind: "chunk", chunk: "hello\n" }]);
});
