import { merge, parseLog } from "./analysis.mjs";
const api = window.orca,
  root = document.getElementById("app"),
  file = document.getElementById("file");
export const S = {
  en: !(api?.locale || navigator.language).startsWith("zh"),
  spaces: [],
  rows: [],
  files: [],
  history: [],
  workspace: "",
  project: "",
  selected: "",
  q: "",
  status: "",
  page: 0,
  at: null,
  warnings: [],
  prefs: {},
  open: new Set(),
};
export const t = (cn, en) => (S.en ? en : cn);
export const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const fmt = (n) =>
  n == null || !Number.isFinite(n)
    ? "—"
    : Intl.NumberFormat("en", {
        notation: n >= 10000 ? "compact" : "standard",
        maximumFractionDigits: 1,
      }).format(n);
export const when = (n) =>
  n
    ? new Date(n).toLocaleString(S.en ? "en-US" : "zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "—";
export function btn(
  action,
  text,
  val = "",
  pressed = null,
  cls = "",
  disabled = false,
  title = "",
) {
  return `<button type="button" class="${cls}" data-act="${action}" data-v="${esc(val)}" ${pressed == null ? "" : 'aria-pressed="' + !!pressed + '"'} ${disabled ? "disabled" : ""} ${title ? 'title="' + esc(title) + '"' : ""}>${text}</button>`;
}
export const pick = (id, value, opts) =>
  `<select aria-label="${esc(opts[0][1])}" data-field="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
export const stats = (list) =>
  '<div class="stats">' +
  list
    .map(([v, l]) => `<div><b>${esc(v)}</b><small>${l}</small></div>`)
    .join("") +
  "</div>";
export const badge = (v) => '<span class="tag">' + esc(v) + "</span>";
export const line = (a, b) =>
  `<div class="line"><span>${esc(a)}</span><b>${esc(b)}</b></div>`;
export const empty = (s = t("没有匹配的会话", "No matching sessions")) =>
  '<div class="blank">' + s + "</div>";
export const tabs = (k, items, current) =>
  '<div class="tabs">' +
  items.map(([v, l]) => btn(k, l, v, v === current)).join("") +
  "</div>";
export const running = (r) =>
  ["working", "waiting", "blocked"].includes(r.state);
export const wait = (r) => ["blocked", "waiting"].includes(r.state);
export const status = (r) =>
  `<span class="${wait(r) ? "warning" : r.state === "working" ? "good" : "dim"}"><i class="dot"></i>${wait(r) ? t("待确认", "Waiting") : r.state === "working" ? t("执行中", "Working") : r.state === "done" ? t("已结束", "Done") : r.state === "imported" ? t("本地记录", "Imported") : t("历史", "History")}</span>`;
export function pager(k, p, n, size = 8) {
  return n <= size
    ? ""
    : `<div class="bar">${btn(k, "‹ " + t("上一页", "Previous"), p - 1, null, "", p <= 0)}<small>${p * size + 1}–${Math.min(n, (p + 1) * size)} / ${n}</small>${btn(k, t("下一页", "Next") + " ›", p + 1, null, "", (p + 1) * size >= n)}</div>`;
}
export const search = () =>
  `<input class="search" type="search" data-field="q" placeholder="${t("搜索项目、会话或智能体", "Find project, session or agent")}" value="${esc(S.q)}">`;
export const matches = (r) =>
  [r.title, r.agent, r.sessionId, r.workspace, r.project, r.branch].some((v) =>
    v?.toLowerCase().includes(S.q.trim().toLowerCase()),
  );
export const sessionCard = (r) =>
  btn(
    "session",
    `<strong>${esc(r.title)}</strong>${status(r)}<small>${esc([r.agent, r.workspace, when(r.at)].filter(Boolean).join(" · "))}</small><small>${fmt(r.tokens)} tok ›</small>`,
    r.id,
    null,
    "item",
    false,
    r.title,
  );
export const imports = () =>
  `<div class="row">${btn("import", t("打开本地记录", "Open local logs"))}${S.files.length ? btn("clear", t("移除导入", "Clear imports")) : ""}<small>JSONL / JSON</small></div>`;
export const rows = () => {
  const ids = new Set(S.files.map((r) => r.session).filter(Boolean));
  return [
    ...S.files,
    ...S.rows.filter((r) => r.hostId !== "local" || !ids.has(r.sessionId)),
  ];
};
let hints = new Map(),
  finding = false,
  matchRequested = false;
const bucketName = (r) =>
  r.source
    ? r.source + t(" · 未关联", " · Unlinked")
    : r.project + t(" · 文件夹", " · Folder");
export function inScope(r) {
  return !S.workspace || (r.bucket || r.workspaceId) === S.workspace;
}
function folders() {
  if (S.selected || S.project || S.workspace) return "";
  if (matchRequested)
    return btn("drop-folders", t("清除文件夹匹配", "Clear folder matches"));
  if (
    !S.rows.some(
      (r) =>
        r.source && r.agent?.toLowerCase() === "codex" && r.hostId === "local",
    )
  )
    return "";
  return (
    '<details data-fold="folders"><summary>' +
    t("找回未关联的项目", "Find unlinked projects") +
    "</summary><small>" +
    t(
      "只在本机检查未关联 Codex 会话的日志首行，按 ID 和文件夹匹配。仅面板打开期间有效。",
      "Check the first line of unlinked local Codex logs for matching IDs and folders. Temporary, on this device.",
    ) +
    "</small>" +
    btn(
      "folders",
      finding ? t("匹配中…", "Matching…") : t("匹配文件夹", "Match folders"),
      "",
      null,
      "",
      finding,
    ) +
    "</details>"
  );
}
async function matchFolders() {
  if (finding) return;
  finding = true;
  draw();
  try {
    const results = await api.plugin.request(
      "folders",
      {},
      { timeoutMs: 18000 },
    );
    hints = new Map(results.map((v) => [v.sessionId, v]));
    matchRequested = true;
    S.message = t("已匹配会话 · ", "Matched sessions · ") + hints.size;
  } catch {
    S.message = t("无法匹配文件夹", "Folder matching unavailable");
  } finally {
    finding = false;
    refresh();
    draw();
  }
}
export const workspacePicker = () =>
  pick("workspace", S.workspace, [
    ["", t("所有工作区", "All workspaces")],
    ...new Map(
      S.rows.filter((r) => r.bucket).map((r) => [r.bucket, bucketName(r)]),
    ),
    ...S.spaces.map((w) => [
      w.id,
      [w.project, w.name, w.branch].filter(Boolean).join(" · "),
    ]),
  ]);
export async function save() {
  try {
    await api.host.call("storage.set", {
      key: "preferences",
      value: { en: S.en, prefs: S.prefs },
    });
  } catch {
    S.message = t(
      "偏好仅在本次有效",
      "Preferences will last for this panel only",
    );
    draw();
  }
}
let view,
  handler,
  busy = false,
  again = false;
let selectedLog = "",
  logError = "",
  inRead = false;
export function detailChoice(r) {
  if (
    !r.sessionId ||
    r.hostId !== "local" ||
    !["codex", "claude", "claude-code"].includes(r.agent?.toLowerCase())
  )
    return "";
  return (
    '<div class="hint">' +
    (selectedLog === r.id
      ? (logError
          ? t(
              "未找到匹配的完整日志，或日志超出限制。可手动打开文件。",
              "Matching log unavailable or too large. Open the file manually.",
            )
          : t(
              "仅读取当前会话，关闭后清空明细。",
              "Only this session. Close to discard details.",
            )) + btn("forget", t("停止读取", "Stop reading"))
      : t(
          "可按会话 ID 匹配本机默认日志，面板将显示消息片段。",
          "Match the session ID in local default logs. Excerpts will be visible.",
        ) + btn("local", t("读取此会话", "Read this session"), r.id)) +
    "</div>"
  );
}
async function readLog() {
  const id = selectedLog,
    r = S.rows.find((x) => x.id === id);
  if (!id || !r || inRead) return;
  inRead = true;
  try {
    const result = await api.plugin.request("detail", {
      sessionId: r.sessionId,
      agent: r.agent,
      workspaceId: r.workspaceId ?? null,
    });
    if (id !== selectedLog) return;
    logError = result.error || "";
    const entry = S.rows.find((x) => x.id === id);
    if (entry && result.detail) {
      entry.detail = result.detail;
      entry.excerpt = result.excerpt;
    }
  } catch {
    if (id === selectedLog) logError = "read";
  } finally {
    inRead = false;
  }
}
function forget() {
  selectedLog = "";
  logError = "";
  for (const x of S.rows) delete x.detail;
}
export function draw() {
  let field = document.activeElement?.dataset?.field,
    caret = document.activeElement?.selectionStart;
  const last = [...root.querySelectorAll("details[open]")].map(
    (n) => n.dataset.fold,
  );
  document.documentElement.lang = S.en ? "en" : "zh-CN";
  const info = S.warnings.length
    ? t("部分来源暂不可用", "Some sources unavailable") +
      " · " +
      esc(S.warnings.join(", "))
    : "";
  const icon =
    document.title === "orca-context"
      ? "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4"
      : "M4 12h7V5h8M11 12v7h8M2 10h4v4H2zM17 3h4v4h-4zM17 17h4v4h-4z";
  root.innerHTML = `<header><h1><span class="mark"><svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.65" fill="none" stroke-linejoin="round"><path d="${icon}"/></svg></span>${document.title === "orca-context" ? t("上下文洞察", "Context Insights") : t("多智能体洞察", "Multi-Agent Captain")}</h1>
 <div class="row">${btn("refresh", "↻ " + t("刷新", "Refresh"))}${btn("language", S.en ? "中文" : "EN")}</div></header>
 ${[
   S.error,
   info,
   S.truncated
     ? t(
         "历史列表可能不完整，可选择一个工作区缩小范围。",
         "History is limited. Choose a workspace to narrow the scope.",
       )
     : "",
   S.message,
 ]
   .filter(Boolean)
   .map((x) => '<div class="hint" role="status">' + x + "</div>")
   .join("")}
 ${folders()}
 ${!S.at && !S.error && !S.files.length ? '<div class="blank" role="status">' + t("正在载入会话…", "Loading sessions…") + "</div>" : view()}
 <div class="bar"><small>${S.at ? t("更新于 ", "As of ") + when(S.at) : t("连接 Orca…", "Connecting…")}</small>${imports()}</div>`;
  for (const d of root.querySelectorAll("details"))
    if (last.includes(d.dataset.fold)) d.open = true;
  if (field) {
    const input = root.querySelector('[data-field="' + field + '"]');
    input?.focus({ preventScroll: true });
    if (caret != null && input?.type === "search")
      input.setSelectionRange(caret, caret);
  }
}
export async function refresh(force = false) {
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  const workspace = S.workspace;
  const hostScope = S.spaces.some((w) => w.id === workspace) ? workspace : "";
  try {
    const res = await api.plugin.request(
      "snapshot",
      { workspace: hostScope, refresh: force },
      { timeoutMs: 18000 },
    );
    if (workspace !== S.workspace) {
      again = true;
      return;
    }
    const fresh = merge(res, hints),
      prev = new Map(S.rows.map((r) => [r.id, r.state]));
    for (const r of fresh)
      if (r.live && prev.get(r.id) !== r.state)
        S.history.unshift({
          id: r.id,
          state: r.state,
          at: r.stateStartedAt ?? res.at,
        });
    S.history = S.history.slice(0, 600);
    Object.assign(S, {
      rows: fresh,
      spaces: res.spaces,
      at: res.at,
      truncated: res.truncated,
      warnings: res.warnings,
      error: "",
    });
    if (selectedLog && !fresh.some((x) => x.id === selectedLog)) forget();
    if (selectedLog && !logError) await readLog();
  } catch {
    S.error = t(
      "Orca 连接失败，保留上次结果。请检查插件授权。",
      "Orca unavailable. Retaining previous results. Check approval.",
    );
  } finally {
    busy = false;
    if (again) {
      again = false;
      refresh(true);
    } else if (
      !["INPUT", "SELECT", "TEXTAREA"].includes(
        document.activeElement?.tagName,
      ) ||
      force
    )
      draw();
  }
}
function reset() {
  Object.assign(S, { page: 0, selected: "", q: "", project: "", status: "" });
}
function handle(k, v) {
  S.message = "";
  if (["back", "session", "workspace", "clear", "forget"].includes(k)) forget();
  if (k === "folders") return matchFolders();
  if (k === "drop-folders") {
    hints.clear();
    matchRequested = false;
    reset();
    refresh();
    return;
  }
  if (k === "local") {
    selectedLog = v;
    readLog().then(draw);
  } else if (k === "language") {
    S.en = !S.en;
    save();
  } else if (k === "refresh") return refresh(true);
  else if (k === "import") {
    file.click();
    return;
  } else if (k === "clear") {
    S.files = [];
    reset();
  } else if (k === "workspace") {
    reset();
    S.workspace = v;
    handler(k, v);
    refresh(true);
  } else if (k === "q") {
    S.q = v;
    S.page = 0;
  } else if (k === "page") {
    S.page = +v;
  } else handler(k, v);
  draw();
}
root.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]");
  if (b && !b.disabled) handle(b.dataset.act, b.dataset.v);
});
root.addEventListener("input", (e) => {
  if (e.target.type === "search")
    handle(e.target.dataset.field, e.target.value);
});
root.addEventListener("change", (e) => {
  if (e.target.type !== "search" && e.target.dataset.field)
    handle(e.target.dataset.field, e.target.value);
});
file.onchange = async () => {
  let bad = 0,
    added = [];
  for (const f of file.files) {
    try {
      if (f.size > 32 * 1024 * 1024 || S.files.length + added.length >= 12)
        throw Error();
      const row = parseLog(await f.text(), f.name);
      row.id += ":" + crypto.randomUUID();
      if (row.session) {
        S.files = S.files.filter((x) => x.session !== row.session);
        added = added.filter((x) => x.session !== row.session);
      }
      added.push(row);
    } catch {
      bad++;
    }
  }
  file.value = "";
  S.files.unshift(...added);
  if (added.length) {
    forget();
    reset();
    if (S.workspace) {
      S.workspace = "";
      refresh(true);
    }
    handler("session", added[0].id);
  }
  S.message = bad
    ? t(
        "部分文件未加载。请检查 JSON 格式，每个文件不超过 32 MiB，最多 12 份。",
        "Some logs were skipped. Check JSON, 32 MiB per file and 12 files maximum.",
      )
    : "";
  draw();
};
export async function boot(render, onAction) {
  view = render;
  handler = onAction;
  draw();
  try {
    const { value } = await api.host.call("storage.get", {
      key: "preferences",
    });
    if (typeof value?.en === "boolean") S.en = value.en;
    Object.assign(S.prefs, value?.prefs || {});
  } catch {}
  let debounce;
  for (const event of ["workspace.changed", "agent.status.changed"])
    try {
      api.on(event, () => {
        clearTimeout(debounce);
        debounce = setTimeout(() => refresh(), 350);
      });
    } catch {}
  refresh();
  setInterval(() => {
    if (!document.hidden) refresh();
  }, 6500);
}
