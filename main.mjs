import { createHmac, randomBytes } from "node:crypto";
import { mask } from "./analysis.mjs";
import { localDetail, projectHints } from "./local.mjs";
// Summaries use Orca APIs. File reads require a separate panel action.
export default function activate(orca) {
  let catalog,
    last = 0,
    hist,
    readAt = 0,
    cursor = 0,
    cache = new Map(),
    busy;
  // Some hosts encode absolute paths in their opaque workspace and terminal IDs.
  const salt = randomBytes(32);
  const keyFor = (id) =>
    !id || !/[\\/]/.test(id)
      ? id
      : "key-" +
        createHmac("sha256", salt)
          .update(String(id))
          .digest("hex")
          .slice(0, 24);
  const now = () => Date.now();
  const host = (method, args = {}) => orca.host.call(method, args);
  async function poll({ workspace, refresh } = {}) {
    const warnings = [];
    const read = async (name, params, fallback) => {
      try {
        return await host(name, params);
      } catch {
        warnings.push(name);
        return fallback;
      }
    };
    if (refresh || !catalog || now() - last > 20000) {
      const data = await read("workspace.list", { includeStatus: true }, null);
      if (!data) catalog = null;
      if (data) {
        catalog = data;
        last = now();
      }
    }
    const all = catalog?.workspaces || [];
    const scope = workspace
      ? all.find((w) => keyFor(w.id) === workspace)
      : null;
    if (workspace && !scope) warnings.push("workspace");
    const key = scope?.id || "";
    if (refresh || !hist || hist.key !== key || now() - readAt >= 15000) {
      const data = await read(
        "agent.listSessions",
        { limit: 200, ...(key ? { workspaceId: key } : {}) },
        null,
      );
      if (data) {
        hist = { ...data, key };
        readAt = now();
      } else hist = null;
    }
    const current = await read("workspace.readContext", {}, null);
    const ids = new Set(all.map((w) => w.id));
    for (const k of cache.keys()) if (!ids.has(k)) cache.delete(k);
    const focused = all.find((w) => w.id === current?.workspaceId);
    const hot = all.filter((w) =>
      ["working", "permission", "active"].includes(w.status?.state),
    );
    const sweep = all.length
      ? Array.from(
          { length: Math.min(4, all.length) },
          (_, i) => all[(cursor + i) % all.length],
        )
      : [];
    cursor += 4;
    const selected = [
      ...new Set([scope, focused, ...sweep, ...hot].filter(Boolean)),
    ].slice(0, 8);
    for (let i = 0; i < selected.length; i += 2)
      await Promise.all(
        selected.slice(i, i + 2).map(async (w) => {
          const result = await read("agents.list", { workspaceId: w.id }, null);
          if (result) cache.set(w.id, { rows: result.agents, at: now() });
          else cache.delete(w.id);
        }),
      );
    const live = [];
    for (const w of all) {
      const x = cache.get(w.id);
      if (!x || now() - x.at > 60000) continue;
      x.rows.forEach((r, i) =>
        live.push({
          workspaceId: w.id,
          hostId: w.hostId || "local",
          sessionId: r.sessionId || null,
          terminalId: r.terminalId || null,
          slot: i,
          title: mask(r.task?.title || r.title).slice(0, 140),
          agent: r.agent || "",
          state: r.state,
          stateStartedAt: r.stateStartedAt,
        }),
      );
    }
    // When the workspace catalog is unavailable a focused terminal can still be visible.
    if (!all.length) {
      const data = await read("agents.list", {}, null);
      data?.agents.forEach((r, i) =>
        live.push({
          title: mask(r.task?.title || r.title).slice(0, 140),
          agent: r.agent || "",
          sessionId: r.sessionId || null,
          terminalId: r.terminalId || null,
          state: r.state,
          stateStartedAt: r.stateStartedAt,
          slot: i,
          workspaceId: current?.workspaceId || null,
          hostId: "local",
        }),
      );
    }
    const spaces = all.map((w) => ({
      id: keyFor(w.id),
      name: mask(w.name),
      project: mask(w.project) || null,
      projectId: keyFor(w.projectId) || null,
      hostId: w.hostId || "local",
      branch: mask(w.branch) || null,
      scanned: now() - (cache.get(w.id)?.at || 0) < 60000,
    }));
    const sessions = (hist?.sessions || []).map((r) => ({
      sessionId: keyFor(r.sessionId),
      agent: r.agent,
      workspaceId: keyFor(r.workspaceId) ?? null,
      hostId: r.hostId,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      running: r.running,
      totalTokens: r.totalTokens,
      messageCount: r.messageCount,
      branch: mask(r.branch),
      title: mask(r.title).slice(0, 140),
    }));
    const out = {
      spaces,
      live: live.map((r) => ({
        ...r,
        workspaceId: keyFor(r.workspaceId),
        terminalId: keyFor(r.terminalId),
        sessionId: keyFor(r.sessionId),
      })),
      sessions,
      warnings: [...new Set(warnings)],
      at: now(),
      truncated: !!(catalog?.truncated || hist?.truncated),
    };
    while (Buffer.byteLength(JSON.stringify(out)) > 800000) {
      const arr = [out.sessions, out.live, out.spaces].sort(
        (a, b) => b.length - a.length,
      )[0];
      arr.splice(Math.floor(arr.length * 0.8));
      out.truncated = true;
    }
    return out;
  }
  // The panel supplies no paths or IDs for folder matching. Only the current
  // authorized, unscoped history may be inspected after a separate button click.
  orca.panels.handle("folders", async () => {
    if (!hist || hist.key || Date.now() - readAt > 60000) return [];
    const known = new Set((catalog?.workspaces || []).map((w) => w.id));
    return projectHints(hist.sessions.filter((r) => !known.has(r.workspaceId)));
  });
  orca.panels.handle("detail", async (args) => {
    const row = hist?.sessions.find(
      (r) =>
        r.sessionId === args?.sessionId &&
        r.agent === args?.agent &&
        (keyFor(r.workspaceId) ?? null) === args?.workspaceId &&
        r.hostId === "local",
    );
    if (!row) return { error: "unlisted" };
    try {
      return await localDetail(row);
    } catch {
      return { error: "read" };
    }
  });
  orca.panels.handle("snapshot", (args) => {
    const work = Promise.resolve(busy)
      .catch(() => {})
      .then(() => poll(args || {}));
    busy = work;
    return work;
  });
}
