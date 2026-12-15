export const mask = (value) =>
  String(value ?? "")
    .replace(
      /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w-]{12,}|github_pat_[\w-]{12,}|AKIA[A-Z0-9]{16})/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:bearer\s+[\w./+=-]{6,}|(?:api[_-]?key|password|access[_-]?token|secret|authorization)["']?\s*[:=]\s*["']?(?:bearer\s+)?[^\s"'&,}]+)/gi,
      "[redacted]",
    )
    .replace(
      /(?:[a-z]:[\\/](?:Users|Documents and Settings)[\\/]|\/(?:home|Users)\/)[^\s/\\]+/gi,
      "~",
    );
const clean = (s, n = 120) =>
  mask(s)
    .replace(/[\x00-\x1f]+/g, " ")
    .trim()
    .slice(0, n);
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const time = (t) =>
  num(t) ?? (typeof t === "string" ? num(Date.parse(t)) : null);
export const sum = (a, key) => a.reduce((p, x) => p + (x[key] ?? 0), 0);
export const total = (a, key) =>
  a.some((x) => x[key] != null) ? sum(a, key) : null;
export function merge(data, hints = new Map()) {
  const spaces = new Map(data.spaces.map((w) => [w.id, w])),
    items = new Map();
  function key(r) {
    return JSON.stringify([
      r.hostId || "local",
      r.workspaceId ?? null,
      (r.agent || "").toLowerCase(),
      r.sessionId || ["terminal", r.terminalId ?? r.slot],
    ]);
  }
  for (const r of data.sessions)
    items.set(key(r), { ...r, state: r.running ? "working" : "history" });
  for (const r of data.live) {
    const id = key(r),
      prev = items.get(id);
    items.set(id, {
      ...prev,
      ...r,
      title: r.title || prev?.title || "",
      updatedAt: Math.max(r.stateStartedAt || 0, prev?.updatedAt || 0),
      live: true,
    });
  }
  return [...items.entries()]
    .map(([id, r]) => {
      const w = spaces.get(r.workspaceId);
      const hint =
        !w &&
        r.hostId === "local" &&
        r.agent?.toLowerCase() === "codex" &&
        hints.get(r.sessionId);
      const source = !w && !hint ? r.agent || "Agent" : "";
      const bucket = !w
        ? JSON.stringify([
            r.hostId || "local",
            hint ? "folder" : "source",
            hint?.key || source,
          ])
        : null;
      return {
        ...r,
        id,
        bucket,
        source,
        workspace: w?.name || hint?.name || "",
        project: w?.project || w?.name || hint?.name || "",
        projectId:
          bucket ||
          JSON.stringify([r.hostId, w?.projectId || w?.id || r.workspaceId]),
        branch: r.branch || w?.branch,
        agent: r.agent || "Agent",
        title: r.title || r.agent || "Agent",
        tokens: r.totalTokens ?? null,
        at: r.updatedAt ?? null,
      };
    })
    .sort((a, b) => b.at - a.at);
}
const textOf = (c) =>
  typeof c === "string"
    ? c
    : Array.isArray(c)
      ? c.map((a) => a?.text || a?.type || "").join("\n")
      : "";
function tokenRecord(u) {
  const cached = num(
    u.cached_input_tokens ??
      u.cache_read_input_tokens ??
      u.cachedInputTokens ??
      u.input_tokens_details?.cached_tokens,
  );
  const base = num(u.input_tokens ?? u.inputTokens ?? u.prompt_tokens);
  const input =
    base == null
      ? null
      : base +
        (num(u.cache_creation_input_tokens) ?? 0) +
        (num(u.cache_read_input_tokens) ?? 0);
  const output = num(u.output_tokens ?? u.outputTokens ?? u.completion_tokens);
  const tokens =
    num(u.total_tokens ?? u.totalTokens) ??
    (input != null && output != null ? input + output : null);
  return { input, output, tokens, cached };
}
// A file is always scoped to the current panel. Never run commands or open referenced files.
export function parseLog(raw, filename = "trace") {
  if (raw.length > 32 * 1024 * 1024) throw Error("size");
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  }
  const events = Array.isArray(data) ? data : (data.events ?? [data]);
  if (!events.length || events.length > 60000) throw Error("count");
  const parts = [],
    calls = new Map(),
    files = [],
    steps = [],
    changes = [],
    delegates = [],
    seen = new Set();
  let snapshotParts = null,
    turn = 0,
    model = "",
    context = null,
    capacity = null,
    session = "",
    first = null,
    last = null,
    prevTime = null,
    pendingUsage = null,
    recognized = 0;
  const part = (kind, body, t) => {
    parts.push({
      kind,
      text: clean(body, 3000),
      length: body?.length || 0,
      at: t,
    });
  };
  function tool(name, args, id, t) {
    const row = { name: clean(name), at: t, end: null };
    calls.set(id || "tool-" + calls.size, row);
    part("tool", name, t);
    let a = args;
    if (typeof a === "string" && a.length < 120000)
      try {
        a = JSON.parse(a);
      } catch {
        a = {};
      }
    const path = a?.file_path || a?.path || a?.filename;
    if (path) files.push({ path: clean(path, 300), op: row.name, at: t });
    if (/spawn_agent|subagent|delegate|^task$|^agent$/i.test(name))
      delegates.push({
        name: clean(a?.description || a?.task_name || a?.label || name, 80),
        at: t,
        call: row,
      });
  }
  function result(id, body, t) {
    const row = calls.get(id);
    if (row) row.end = t;
    part("result", textOf(body), t);
  }
  function step(u, t, cost) {
    const usage = tokenRecord(u || {});
    const key = JSON.stringify([t, usage.tokens, parts.length]);
    if (seen.has(key)) return;
    seen.add(key);
    context = usage.input ?? (snapshotParts ? context : null);
    const duration =
      prevTime != null && t != null && t >= prevTime ? t - prevTime : null;
    steps.push({
      ...usage,
      at: t,
      turn: turn || 1,
      context,
      capacity,
      snapshotParts,
      model,
      duration,
      cost: num(cost),
      end: parts.length,
    });
    prevTime = t;
  }
  const seeded = events.findIndex((e) => e?.type === "session/end-seed");
  const own = seeded >= 0 ? events.slice(seeded + 1) : events;
  const explicitTurns = own.some((e) => e?.type === "turn/start");

  for (const e of own) {
    if (!e || typeof e !== "object") continue;
    const d = e.payload ?? e.data ?? e,
      m = e.message ?? d.message ?? {},
      type = e.type || e.event_type || "",
      t = time(e.timestamp ?? e.time ?? e.timestamp_start);
    if (t != null) {
      first = first == null ? t : Math.min(t, first);
      last = Math.max(last ?? 0, t);
    }
    session ||= clean(
      e.sessionId || e.session_id || (type === "session_meta" ? d.id : ""),
    );
    model = clean(d.model || m.model || model);
    const snap = e.attributes?.context_snapshot;
    snapshotParts = null;
    if (snap) {
      snapshotParts = Object.entries(snap.parts || {})
        .filter(([, n]) => num(n) != null)
        .slice(0, 12);
      context = num(snap.used_tokens ?? snap.used);
      capacity =
        num(snap.window_tokens ?? snap.capacity_tokens ?? snap.limit_tokens) ??
        capacity;
    }
    if (type === "turn_context") {
      capacity = num(d.model_context_window) ?? capacity;
      continue;
    }
    if (type === "turn/start") {
      recognized++;
      turn++;
      prevTime = t;
      continue;
    }
    if (type === "step/start") {
      prevTime = t;
      continue;
    }
    if (
      type === "user" ||
      type === "assistant" ||
      type === "response_item" ||
      type === "assistant/message" ||
      type === "user/message" ||
      type === "event_msg" ||
      type === "tool/call" ||
      type === "tool/result" ||
      type === "turn/start" ||
      snap ||
      e.event_id ||
      type === "message"
    )
      recognized++;
    if (type === "event_msg" && d.type === "token_count") {
      const info = d.info;
      if (!info?.last_token_usage) continue;
      const pk = info.total_token_usage?.total_tokens;
      if (pk != null && pk === pendingUsage) continue;
      pendingUsage = pk;
      capacity = num(info.model_context_window) ?? capacity;
      step(info.last_token_usage, t, d.cost_usd);
      continue;
    }
    if (type === "event_msg" && d.type === "task_started") {
      prevTime = t;
      continue;
    }
    if (type === "response_item" && d.type === "function_call")
      tool(d.name, d.arguments, d.call_id, t);
    if (type === "response_item" && d.type === "function_call_output")
      result(d.call_id, d.output, t);
    if (type === "tool/call") tool(d.name, d.arguments ?? d.input, d.callId, t);
    if (type === "tool/result")
      result(m.toolCallId ?? m.source?.callId ?? d.callId, m.content, t);
    if (
      /compact|compress|prun|inject|summary|end-seed/i.test(
        type + " " + (d.type || ""),
      )
    )
      changes.push({ type: clean(d.type || type), at: t, index: steps.length });
    const role =
      m.role ??
      d.role ??
      {
        user: "user",
        assistant: "assistant",
        "assistant/message": "assistant",
        "user/message": "user",
        system: "system",
      }[type];
    if (role && type !== "tool/result" && type !== "event_msg") {
      const content = m.content ?? d.content ?? d.text;
      const body = textOf(content);
      if (
        role === "user" &&
        (!Array.isArray(content) ||
          content.some((x) => x?.type !== "tool_result"))
      ) {
        if (!explicitTurns) turn++;
        prevTime = t;
      }
      if (body && (!Array.isArray(content) || content.some((x) => x?.text)))
        part(clean(role), body, t);
      if (Array.isArray(content))
        for (const block of content) {
          if (block?.type === "tool_use")
            tool(block.name, block.input, block.id, t);
          if (block?.type === "tool_result")
            result(block.tool_use_id, block.content, t);
        }
      if (
        role === "assistant" &&
        (m.usage || d.usage || type !== "response_item")
      )
        step(m.usage ?? d.usage, t, e.costUSD ?? e.cost_usd ?? d.cost);
    }
    if (e.event_id) {
      part(clean(e.event_type || "event"), clean(e.operation), t);
      if (e.resource_id)
        files.push({
          path: clean(e.resource_id, 300),
          op: clean(e.event_type),
          at: t,
        });
      if (e.token_usage != null || snap)
        step(
          { totalTokens: e.token_usage },
          t,
          e.currency === "USD" ? e.cost : null,
        );
    }
    if (
      type === "turn/end" ||
      (type === "event_msg" && d.type === "task_complete")
    )
      prevTime = null;
  }
  if (!recognized) throw Error("format");
  return {
    id: "file:" + filename,
    session,
    model,
    title: filename,
    tokens: total(steps, "tokens"),
    messageCount: parts.length,
    at: last,
    createdAt: first,
    agent: model || "Log",
    state: "imported",
    projectId: "files",
    workspace: "",
    project: "",
    detail: {
      steps,
      parts,
      calls: [...calls.values()],
      files,
      changes,
      delegates,
      turns: turn,
      context,
      capacity,
    },
  };
}
export function series(steps, byTurn) {
  if (!byTurn) return steps;
  const out = new Map();
  for (const s of steps) {
    const prev = out.get(s.turn);
    if (!prev) out.set(s.turn, { ...s });
    else {
      const row = { ...s };
      for (const k of [
        "tokens",
        "duration",
        "input",
        "output",
        "cached",
        "cost",
      ])
        row[k] = total([prev, s], k);
      out.set(s.turn, row);
    }
  }
  return [...out.values()];
}
export function dayKey(t) {
  if (t == null) return "";
  const d = new Date(t);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
