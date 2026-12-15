import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseLog, merge, series } from "./analysis.mjs";
import { localDetail } from "./local.mjs";
const uuid = "12345678-0123-4567-9876-0123456789ab";
const raw = [
  { type: "session_meta", payload: { id: uuid } },
  {
    type: "response_item",
    payload: { type: "message", role: "user", content: [{ text: "test" }] },
  },
  {
    type: "response_item",
    payload: {
      type: "function_call",
      name: "spawn_agent",
      call_id: "a",
      arguments: '{"description":"review"}',
    },
    timestamp: 100,
  },
  {
    type: "response_item",
    payload: { type: "function_call_output", call_id: "a", output: "ok" },
    timestamp: 150,
  },
  ...[100, 100, 200].map((n) => ({
    type: "event_msg",
    timestamp: n + 200,
    payload: {
      type: "token_count",
      info: {
        total_token_usage: { total_tokens: n },
        last_token_usage: {
          input_tokens: 80,
          cached_input_tokens: 12,
          output_tokens: 20,
          total_tokens: 100,
        },
        model_context_window: 1000,
      },
    },
  })),
]
  .map((e) => JSON.stringify(e))
  .join("\n");
test("Codex: repeated cumulative usage is not billed twice", () => {
  const row = parseLog(raw);
  assert.equal(row.tokens, 200);
  assert.equal(row.detail.steps[0].cached, 12);
  assert.equal(row.detail.context, 80);
  assert.equal(row.detail.capacity, 1000);
  assert.equal(row.detail.delegates[0].call.end, 150);
  assert.equal(series(row.detail.steps, true)[0].tokens, 200);
});
test("Claude: include creation and cache reads once, extract structured paths only", () => {
  const row = parseLog(
    JSON.stringify([
      {
        type: "assistant",
        message: {
          role: "assistant",
          usage: {
            input_tokens: 20,
            output_tokens: 5,
            cache_read_input_tokens: 32,
            cache_creation_input_tokens: 10,
          },
          content: [
            {
              type: "tool_use",
              name: "Read",
              id: "t",
              input: { file_path: "file.ts" },
            },
          ],
        },
      },
      {
        type: "user",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "t", content: "test" }],
        },
      },
    ]),
  );
  assert.equal(row.tokens, 67);
  assert.equal(row.detail.files[0].path, "file.ts");
  assert.equal(row.detail.turns, 0);
});
test("DSH: missing usage remains unknown and explicit events are visible", () => {
  const row = parseLog(
    JSON.stringify({
      events: [
        { type: "user/message", data: { text: "hello" } },
        { type: "context/compact" },
        { type: "assistant/message", data: { text: "world" } },
      ],
    }),
  );
  assert.equal(row.tokens, null);
  assert.equal(row.detail.changes.length, 1);
  assert.throws(() => parseLog("oops"));
  assert.throws(() => parseLog('{"key":"bad"}'));
});
test("No title-based merging or cross-workspace merging", () => {
  const shared = {
    agent: "codex",
    title: "same",
    sessionId: "s",
    hostId: "local",
    workspaceId: "a",
  };
  const rows = merge({
    spaces: [],
    sessions: [
      { ...shared, totalTokens: 12 },
      { ...shared, workspaceId: "b" },
    ],
    live: [
      { ...shared, state: "working" },
      { ...shared, sessionId: null, terminalId: "t", state: "blocked" },
    ],
  });
  assert.equal(rows.length, 3);
  assert.equal(rows.find((x) => x.state === "working").tokens, 12);
});
test("Local details require an exact local session ID and matching file contents", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "captain-test-")),
    path = join(root, ".codex", "sessions", "2026", "01", "01");
  await mkdir(path, { recursive: true });
  const file = join(path, "rollout-test-" + uuid + ".jsonl");
  await writeFile(file, raw);
  const row = {
    agent: "codex",
    hostId: "local",
    sessionId: uuid,
    createdAt: Date.UTC(2026, 0, 1),
  };
  assert.equal((await localDetail(row, root)).detail.steps.length, 2);
  assert.equal(
    (await localDetail({ ...row, hostId: "ssh:example" }, root)).error,
    "unsupported",
  );
  assert.equal(
    (await localDetail({ ...row, sessionId: "../test" }, root)).error,
    "unsupported",
  );
  await writeFile(file, raw.replace(uuid, "wrong"));
  assert.equal((await localDetail(row, root)).error, "mismatch");
});
test("A snapshot retains its own measured occupancy and per-role counts", () => {
  const log = parseLog(
    JSON.stringify([
      {
        event_id: "e1",
        event_type: "read",
        token_usage: 200,
        attributes: {
          context_snapshot: {
            used_tokens: 123,
            limit_tokens: 2048,
            parts: { system: 50, user: 73 },
          },
        },
      },
    ]),
  );
  assert.equal(log.detail.context, 123);
  assert.equal(log.detail.capacity, 2048);
  assert.equal(log.detail.steps[0].snapshotParts[0][1], 50);
  assert.equal(log.tokens, 200);
});
test("Exclude inherited events in a seeded DSH transcript", () => {
  const d = parseLog(
    JSON.stringify([
      { type: "assistant/message", data: { usage: { totalTokens: 800 } } },
      { type: "session/end-seed" },
      { type: "turn/start" },
      { type: "user/message", data: { text: "hi" } },
      { type: "assistant/message", data: { usage: { totalTokens: 12 } } },
    ]),
  );
  assert.equal(d.tokens, 12);
  assert.equal(d.detail.turns, 1);
});

test("Unlinked sources stay separate and folder hints never override the host", () => {
  const row = {
    sessionId: "a",
    agent: "codex",
    hostId: "local",
    workspaceId: null,
  };
  const data = {
    sessions: [
      row,
      { ...row, agent: "copilot" },
      { ...row, workspaceId: "w" },
      { ...row, hostId: "remote" },
    ],
    spaces: [{ id: "w", name: "Actual" }],
    live: [],
  };
  const rows = merge(data, new Map([["a", { name: "Checkout", key: "demo" }]]));
  assert.equal(new Set(rows.map((r) => r.projectId)).size, 4);
  assert.deepEqual(
    rows.map((r) => r.project),
    ["Checkout", "", "Actual", ""],
  );
  assert.equal(rows[0].workspaceId, null);
  assert.equal(merge(data)[0].source, "codex");
});
test("Matching uses only the local Codex header and never returns the parent directory", async () => {
  const { projectHints } = await import("./local.mjs");
  const root = await mkdtemp(join(tmpdir(), "captain-match-"));
  const path = join(root, ".codex", "sessions", "2026", "01", "01");
  await mkdir(path, { recursive: true });
  const file = join(path, "rollout-demo-" + uuid + ".jsonl");
  const row = {
    agent: "codex",
    hostId: "local",
    sessionId: uuid,
    createdAt: Date.UTC(2026, 0, 1),
  };
  const header = JSON.stringify({
    type: "session_meta",
    payload: { id: uuid, cwd: "/private/demo/checkout" },
  });
  await writeFile(file, header + "\ninvalid, private");
  const out = await projectHints([row, { ...row, hostId: "remote" }], root);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, "checkout");
  assert.ok(!JSON.stringify(out).includes("private"));
  await writeFile(file, header.replace(uuid, "wrong"));
  assert.deepEqual(await projectHints([row], root), []);
});
test("Common credential values and home names are masked", async () => {
  const { mask } = await import("./analysis.mjs");
  const s = mask(
    "API_KEY=exampleCredential /home/exampleUser/app Bearer testSecretValue",
  );
  assert.ok(!/exampleCredential|exampleUser|testSecretValue/.test(s));
});

test("Bound 4,000 live entries across four workspaces after masking identifiers", async () => {
  const { default: activate } = await import("./main.mjs");
  const handlers = new Map();
  const payloads = {
    "workspace.list": {
      workspaces: Array.from({ length: 4 }, (_, i) => ({
        id: "w" + i,
        name: "Shop",
        hostId: "local",
      })),
    },
    "workspace.readContext": { workspaceId: "w0" },
    "agent.listSessions": { sessions: [], truncated: false },
    "agents.list": {
      agents: Array.from({ length: 1000 }, (_, i) => ({
        title: "Review " + "a".repeat(130),
        agent: "codex",
        terminalId: "/private/" + i,
        state: "working",
      })),
    },
  };
  activate({
    host: { call: async (k) => payloads[k] },
    panels: { handle: (key, cb) => handlers.set(key, cb) },
  });
  const result = await handlers.get("snapshot")({});
  assert.ok(result.truncated);
  assert.ok(result.live.length > 0);
  assert.ok(!JSON.stringify(result).includes("/private/"));
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 800000);
});
