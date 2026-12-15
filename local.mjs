// Explicit actions only. Never accept an arbitrary pathname from the panel.
import { readdir, lstat, open } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, isAbsolute } from "node:path";
import { createHmac, randomBytes } from "node:crypto";
import { parseLog, mask } from "./analysis.mjs";
const limit = 32 * 1024 * 1024;
async function list(folder) {
  try {
    if (!(await lstat(folder)).isDirectory()) return [];
    return await readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}
async function locate(row, home) {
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
  return { path };
}
async function checkedOpen(home, path) {
  const parts = relative(home, path).split(/[\\/]/);
  if (isAbsolute(relative(home, path)) || parts.includes(".."))
    throw Error("path");
  let cursor = home;
  for (const part of parts) {
    cursor = join(cursor, part);
    if ((await lstat(cursor)).isSymbolicLink()) throw Error("link");
  }
  const before = await lstat(cursor);
  if (!before.isFile() || before.nlink !== 1) throw Error("file");
  const fd = await open(cursor, "r");
  try {
    const after = await fd.stat();
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      after.nlink !== 1
    )
      throw Error("changed");
    return fd;
  } catch (err) {
    await fd.close();
    throw err;
  }
}
const secret = randomBytes(32);
// One opt-in scan. Use only a matching Codex session_meta record, never a prompt.
export async function projectHints(rows, home = homedir()) {
  const out = [];
  for (const r of rows.slice(0, 200)) {
    if (r.agent?.toLowerCase() !== "codex" || r.hostId !== "local") continue;
    let fd;
    try {
      const { path } = await locate(r, home);
      if (!path) continue;
      fd = await checkedOpen(home, path);
      const buf = Buffer.alloc(65536);
      const { bytesRead } = await fd.read(buf, 0, buf.length, 0);
      const end = buf.subarray(0, bytesRead).indexOf(10);
      if (end < 0 && bytesRead === buf.length) continue;
      const record = JSON.parse(
        buf.toString("utf8", 0, end < 0 ? bytesRead : end),
      );
      const meta = record.payload;
      if (
        record.type !== "session_meta" ||
        meta?.id !== r.sessionId ||
        typeof meta.cwd !== "string"
      )
        continue;
      const cwd = meta.cwd.replace(/[\\/]+$/, "");
      if (
        !/^(?:[a-z]:[\\/]|\/)/i.test(cwd) ||
        cwd.toLowerCase() === home.toLowerCase()
      )
        continue;
      const name = mask(cwd.split(/[\\/]/).pop())
        .replace(/[\0-\x1f]/g, "")
        .slice(0, 90);
      if (!name || name === "." || name === "..") continue;
      const key = createHmac("sha256", secret)
        .update(cwd)
        .digest("hex")
        .slice(0, 20);
      out.push({ sessionId: r.sessionId, name, key });
    } catch {
      /* Unavailable headers stay grouped by agent. */
    } finally {
      if (fd) await fd.close();
    }
  }
  return out;
}
export async function localDetail(row, home = homedir()) {
  const { path, error } = await locate(row, home);
  if (!path) return { error };
  const id = row.sessionId;
  const fd = await checkedOpen(home, path);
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
