// Explicit, per-conversation opt-in. Never accept an arbitrary pathname from the panel.
import { readdir, lstat, open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseLog } from "./analysis.mjs";
const limit = 32 * 1024 * 1024;
async function list(folder) {
  try {
    if (!(await lstat(folder)).isDirectory()) return [];
    return await readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}
export async function localDetail(row, home = homedir()) {
  const id = row.sessionId,
    kind = row.agent?.toLowerCase();
  if (
    row.hostId !== "local" ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
  )
    return { error: "unsupported" };
  let path;
  if (kind === "codex" && Number.isFinite(row.createdAt)) {
    const base = join(home, ".codex", "sessions");
    for (const delta of [0, -1, 1]) {
      const date = new Date(row.createdAt + delta * 86400000);
      if (!Number.isFinite(date.valueOf())) continue;
      const [y, m, d] = date.toISOString().slice(0, 10).split("-");
      const folder = join(base, y, m, d);
      const f = (await list(folder)).find(
        (e) =>
          e.isFile() &&
          e.name.startsWith("rollout-") &&
          e.name.endsWith("-" + id + ".jsonl"),
      );
      if (f) {
        path = join(folder, f.name);
        break;
      }
    }
  } else if (kind === "claude" || kind === "claude-code") {
    const base = join(home, ".claude", "projects");
    for (const f of (await list(base)).slice(0, 500)) {
      if (!f.isDirectory()) continue;
      const file = join(base, f.name, id + ".jsonl");
      if (
        await lstat(file)
          .then((s) => s.isFile())
          .catch(() => false)
      ) {
        path = file;
        break;
      }
    }
  }
  if (!path) return { error: "missing" };
  const fd = await open(path, "r");
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size > limit) return { error: "size" };
    const raw = Buffer.alloc(stat.size);
    const { bytesRead } = await fd.read(raw, 0, raw.length, 0);
    const lines = raw.toString("utf8", 0, bytesRead).trimEnd().split("\n");
    try {
      JSON.parse(lines.at(-1));
    } catch {
      lines.pop();
    }
    const parsed = parseLog(lines.join("\n"), "local");
    if (parsed.session !== id) return { error: "mismatch" };
    const detail = parsed.detail;
    // Stay below Orca's per-response size. Keep the complete index or request a direct import.
    for (const n of [3000, 480, 96]) {
      for (const item of detail.parts) item.text = item.text.slice(0, n);
      if (Buffer.byteLength(JSON.stringify(detail)) < 860000)
        return { detail, excerpt: n };
    }
    return { error: "size" };
  } finally {
    await fd.close();
  }
}
