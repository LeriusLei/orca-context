import { localDetail } from "./local.mjs";
// Summary reads use Orca APIs. Only an explicit drill-down can read the corresponding local log.
export default function activate(orca) {
  let catalog,
    last = 0,
    hist,
    readAt = 0,
    cursor = 0,
    cache = new Map(),
    busy;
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
    const scope = workspace ? all.find((w) => w.id === workspace) : null;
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
          title: (r.task?.title || r.title || "").slice(0, 140),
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
          ...r,
          slot: i,
          workspaceId: current?.workspaceId || null,
          hostId: "local",
        }),
      );
    }
    const spaces = all.map((w) => ({
      id: w.id,
      name: w.name,
      project: w.project || null,
      projectId: w.projectId || null,
      hostId: w.hostId || "local",
      branch: w.branch || null,
      scanned: now() - (cache.get(w.id)?.at || 0) < 60000,
    }));
    const sessions = (hist?.sessions || []).map((r) => ({
      ...r,
      title: r.title.slice(0, 140),
    }));
    const out = {
      spaces,
      live,
      sessions,
      warnings: [...new Set(warnings)],
      at: now(),
      truncated: !!(catalog?.truncated || hist?.truncated),
    };
    while (Buffer.byteLength(JSON.stringify(out)) > 800000) {
      const arr = [sessions, live, spaces].sort(
        (a, b) => b.length - a.length,
      )[0];
      arr.splice(Math.floor(arr.length * 0.8));
      out.truncated = true;
    }
    return out;
  }
  orca.panels.handle("detail", async (args) => {
    const row = hist?.sessions.find(
      (r) =>
        r.sessionId === args?.sessionId &&
        r.agent === args?.agent &&
        r.workspaceId === args?.workspaceId &&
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
