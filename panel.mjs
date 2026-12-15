import {
  detailChoice,
  S,
  t,
  esc,
  fmt,
  when,
  btn,
  stats,
  line,
  status,
  empty,
  tabs,
  pager,
  search,
  rows,
  matches,
  workspacePicker,
  sessionCard,
  boot,
  save,
  pick,
} from "./ui.mjs";
import { dayKey, total, series, sum } from "./analysis.mjs";
let day = "",
  range = 0,
  section = "overview",
  tab = "stats",
  index = -1,
  view = "new",
  filePage = 0,
  filter = "",
  part = -1;
const prefs = S.prefs;
const colors = [
  "var(--accent)",
  "var(--ok)",
  "var(--warn)",
  "#c084e9",
  "#61b9dc",
  "#eb8692",
  "#8591a8",
];
const money = (x) => (x == null ? "—" : "$" + x.toFixed(4));
const ratio = (x, y) =>
  x == null || !y ? "—" : ((100 * x) / y).toFixed(1) + "%";
const ms = (n) =>
  n == null
    ? "—"
    : n < 1000
      ? n + " ms"
      : n < 60000
        ? (n / 1000).toFixed(1) + " s"
        : (n / 60000).toFixed(1) + " min";
const today = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return dayKey(d.getTime());
};
const stepsOf = (r) =>
  r.detail?.steps.length ? r.detail.steps : [{ at: r.at, tokens: r.tokens }];
function estimate(s) {
  if (s.cost != null) return s.cost;
  if (
    s.input == null ||
    s.output == null ||
    !prefs.inputPrice ||
    !prefs.outputPrice
  )
    return null;
  return (
    (s.input * Number(prefs.inputPrice) +
      s.output * Number(prefs.outputPrice)) /
    1e6
  );
}
function cost(arr) {
  return total(
    arr.map((x) => ({ v: estimate(x) })),
    "v",
  );
}
function cache(arr) {
  const entries = arr.filter((s) => s.cached != null && s.input != null);
  return ratio(sum(entries, "cached"), sum(entries, "input"));
}
function ring(pairs, title) {
  const usable = pairs.filter((p) => p[1] > 0),
    sum = usable.reduce((a, p) => a + p[1], 0);
  let point = 0;
  const stops = usable
    .map(([label, n], i) => {
      const from = point;
      point += (100 * n) / sum;
      return colors[i % colors.length] + " " + from + "% " + point + "%";
    })
    .join(",");
  return !sum
    ? empty(t("尚无可用分项", "No breakdown available"))
    : `<div class="row"><div class="ring" style="background:conic-gradient(${stops})"><b>${esc(title ?? fmt(sum))}</b></div><div class="legend">${usable.map(([k, v], i) => `<div class="line"><span><i class="dot" style="color:${colors[i % colors.length]}"></i>${esc(k)}</span><b>${ratio(v, sum)}</b></div>`).join("")}</div></div>`;
}
function counts(arr, field) {
  const map = new Map();
  for (const a of arr) {
    const k = a[field] || "?";
    map.set(k, (map.get(k) || 0) + 1);
  }
  return [...map].sort((a, b) => b[1] - a[1]);
}
const tokenBreakdown = (steps) => {
  const input = sum(steps, "input"),
    cached = Math.min(input, sum(steps, "cached"));
  return ring([
    [t("输入 · 未命中或未知", "Other input"), input - cached],
    [t("缓存命中", "Cached"), cached],
    [t("输出", "Output"), sum(steps, "output")],
  ]);
};
function splitDays(sessions) {
  const byDay = new Map();
  for (const r of sessions)
    for (const s of stepsOf(r)) {
      const d = dayKey(s.at);
      if (!d) continue;
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(s);
    }
  return byDay;
}
function overview() {
  const all = rows()
    .filter((r) => !S.workspace || r.workspaceId === S.workspace)
    .filter(matches);
  const days = splitDays(all),
    dates = Array.from({ length: 56 }, (_, i) => today(55 - i));
  const daily = dates.map((d) => ({
    d,
    amount: total(days.get(d) || [], "tokens"),
    price: cost(days.get(d) || []),
    n: days.get(d)?.length || 0,
  }));
  const recent = daily.slice(-7),
    max = Math.max(...recent.map((x) => x.amount || 0), 1),
    peak = Math.max(...daily.map((x) => x.amount || 0), 1),
    maxCost = Math.max(...recent.map((x) => x.price || 0), 0.00001);
  const valid = (s) =>
    day ? dayKey(s.at) === day : !range || dayKey(s.at) >= today(range - 1);
  const filtered = all
    .map((r) => {
      const a = stepsOf(r).filter(valid);
      return { ...r, a, tokens: total(a, "tokens") };
    })
    .filter((r) => r.a.length)
    .sort((a, b) =>
      prefs.sort === "tokens"
        ? b.tokens - a.tokens
        : prefs.sort === "window"
          ? (b.detail?.context || 0) - (a.detail?.context || 0)
          : b.at - a.at,
    );
  const steps = filtered.flatMap((r) => r.a),
    p = Math.min(S.page, Math.max(0, Math.ceil(filtered.length / 8) - 1));
  const breakdown = new Map();
  for (const r of filtered)
    if (r.tokens != null)
      breakdown.set(r.agent, (breakdown.get(r.agent) || 0) + r.tokens);
  const tooltip = (x) =>
    x.d + " · " + fmt(x.amount) + " tok · " + money(x.price);
  return `<div class="bar">${workspacePicker()}${tabs(
    "period",
    [
      [7, t("7 天", "7d")],
      [30, t("30 天", "30d")],
      [0, t("全部", "All")],
    ],
    day ? -1 : range,
  )}</div>
 ${day ? btn("day", day + " ×", day, true) : ""}
 ${stats([
   [filtered.length, t("会话", "Sessions")],
   [fmt(total(steps, "tokens")), "Tokens"],
   [money(cost(steps)), t("费用 / 估算", "Cost / estimate")],
   [cache(steps), t("缓存命中", "Cache hit")],
 ])}
 <div class="grid"><article><div class="bar"><h2>${t("近 7 天", "Last 7 days")}</h2><small><span class="mild">Tokens</span> · <span class="good">USD</span></small></div>
 <div class="chart">${recent.map((x) => btn("day", `<i style="height:${x.amount ? Math.max(3, (100 * x.amount) / max) : 0}%"></i><i style="height:${x.price ? Math.max(3, (100 * x.price) / maxCost) : 0}%;background:var(--ok)"></i>`, x.d, day === x.d, "", !x.n, tooltip(x))).join("")}</div>
 <div class="bar">${recent.map((x) => "<small>" + x.d.slice(5) + "</small>").join("")}</div>
 <h2>${t("近 8 周活动", "8-week activity")}</h2>
 <div class="heat">${daily.map((x) => btn("day", `<span style="display:block;border-radius:3px;height:100%;background:${x.n ? "var(--accent)" : "var(--line)"};opacity:${x.n ? 0.22 + 0.78 * Math.sqrt((x.amount || 0) / peak) : 0.6}"></span>`, x.d, x.d === day, "", !x.n, tooltip(x))).join("")}</div></article>
 <article><h2>${t("用量分布", "Token distribution")}</h2>${ring([...breakdown])}
 <small>${t("宿主摘要按会话最后活动日归类。导入的明细按请求时间计入。费用仅含有报价或已设费率的部分，两组柱各自缩放。", "Host summaries use last activity. Detailed logs use request dates. Cost covers priced requests only. Scales are independent.")}</small></article></div>
 <div class="bar">${search()}${pick("sort", prefs.sort || "recent", [
   ["recent", t("最近活动", "Recent")],
   ["tokens", "Tokens"],
   ["window", t("上下文大小", "Window size")],
 ])}</div>
 <div class="list wide">${
   filtered
     .slice(p * 8, p * 8 + 8)
     .map(sessionCard)
     .join("") || empty()
 }</div>${pager("page", p, filtered.length)}`;
}
function settings() {
  return `<article><h2>${t("显示偏好", "Display preferences")}</h2>
 ${line(t("趋势粒度", "Trend grouping"), "")}${tabs(
   "group",
   [
     ["step", t("按步骤", "Step")],
     ["turn", t("按轮次", "Turn")],
   ],
   prefs.group || "step",
 )}
 ${tabs(
   "measure",
   [
     ["total", t("总量", "Total")],
     ["delta", t("变化", "Delta")],
   ],
   prefs.measure || "total",
 )}
 ${tabs(
   "sortFiles",
   [
     ["recent", t("最近文件", "Recent files")],
     ["count", t("操作次数", "Frequency")],
   ],
   prefs.sortFiles || "recent",
 )}
 ${tabs(
   "toolOrder",
   [
     ["recent", t("最近工具", "Recent tools")],
     ["count", t("工具频次", "Tool frequency")],
   ],
   prefs.toolOrder || "count",
 )}
 <div class="row">${btn("time", t("耗时曲线", "Duration curve"), "", !prefs.hideTime)}${btn("fleetToggle", t("显示编队", "Show fleet"), "", !prefs.hideFleet)}</div>
 <h2>${t("可选估算费率 · 美元 / 百万 Token", "Optional estimates · USD per million tokens")}</h2>
 <small>${t("费率应用于所有具备输入输出明细且没有原始报价的记录。混合模型和缓存折扣可能产生误差。", "One rate for all detailed requests without a reported cost. Models and cache discounts can differ.")}</small>
 ${["inputPrice", "outputPrice"].map((k) => `<label class="bar">${k === "inputPrice" ? t("输入", "Input") : t("输出", "Output")}<input type="number" min="0" max="100000" step="any" data-field="${k}" value="${esc(prefs[k])}"></label>`).join("")}
 <small>${t("自动保存偏好。文件只在本面板内解析，关闭或重新加载后清空。", "Preferences save automatically. Imported content stays in this panel until it unloads.")}</small></article>`;
}
function fleet() {
  const list = rows().filter(
    (r) =>
      (r.live || r.detail?.delegates.length) &&
      matches(r) &&
      (!S.workspace || r.workspaceId === S.workspace),
  );
  const p = Math.min(S.page, Math.max(0, Math.ceil(list.length / 6) - 1));
  return `<div class="bar">${workspacePicker()}${search()}</div><article><h2>${t("编队成员", "Fleet")} · ${list.length}</h2>${
    list
      .slice(p * 6, p * 6 + 6)
      .map(
        (r) =>
          `<section>${sessionCard(r)}${r.detail?.delegates.length ? `<details data-fold="${esc(r.id)}"><summary>${t("委派", "Delegations")} · ${r.detail.delegates.length}</summary><div style="max-height:240px;overflow:auto">${r.detail.delegates.map((d) => line(when(d.at), d.name)).join("")}</div></details>` : ""}</section>`,
      )
      .join("") ||
    empty(
      t(
        "当前没有在线成员或可用的委派记录",
        "No live agents or delegation records",
      ),
    )
  }</article>${pager("page", p, list.length, 6)}`;
}
function composition(d) {
  const s = d.steps.at(-1),
    a = s?.snapshotParts;
  if (a?.length) return ring(a);
  const weights = new Map();
  for (const p of d.parts)
    weights.set(p.kind, (weights.get(p.kind) || 0) + p.length);
  return (
    ring([...weights], t("字符", "Chars")) +
    "<small>" +
    t(
      "按已记录片段的字符数分组，无法还原隐藏提示词或已移除内容。",
      "Recorded characters by role. Hidden prompts and dropped content cannot be reconstructed.",
    ) +
    "</small>"
  );
}
function detail(r) {
  const d = r.detail;
  const head = `<div class="bar">${btn("back", "‹ " + t("返回", "Back"))}${status(r)}</div><h2>${esc(r.title)}</h2><small>${esc([r.agent, r.workspace, r.branch].filter(Boolean).join(" · "))} · ${when(r.at)}</small>`;
  if (!d)
    return (
      head +
      detailChoice(r) +
      stats([
        [fmt(r.tokens), "Tokens"],
        [fmt(r.messageCount), t("消息", "Messages")],
        [when(r.createdAt), t("首次记录", "First record")],
        [when(r.at), t("最后活动", "Last activity")],
      ]) +
      `<div class="hint">${t("Orca 仅提供会话摘要。打开本地 Codex、Claude 或 DSH JSONL 记录后，可看请求趋势、消息与文件活动。", "Orca supplies a summary. Open a local Codex, Claude or DSH JSONL log for request trends, messages and files.")}</div>`
    );
  const steps = series(d.steps, prefs.group === "turn"),
    idx = index < 0 ? steps.length - 1 : Math.min(steps.length - 1, index),
    curr = steps[idx],
    prev = steps[idx - 1];
  const controls = tabs(
    "tab",
    [
      ["stats", t("上下文", "Context")],
      ["trend", t("趋势", "Trend")],
      ["browser", t("浏览器", "Browser")],
      ["events", t("事件", "Events")],
      ["files", t("文件", "Files")],
    ],
    tab,
  );
  const stepper = steps.length
    ? `<div class="bar">${btn("step", "‹", idx - 1, null, "", idx <= 0, t("上一步", "Previous"))}${pick(
        "step",
        String(idx),
        steps.flatMap((s, i) =>
          i === 0 || i === steps.length - 1 || Math.abs(i - idx) <= 60
            ? [[String(i), "#" + (i + 1) + " · " + when(s.at)]]
            : [],
        ),
      )}${btn("step", "›", idx + 1, null, "", idx >= steps.length - 1, t("下一步", "Next"))}</div>`
    : "";
  let body;
  if (tab === "stats") {
    const durations = d.calls
      .filter((r) => r.at != null && r.end >= r.at && r.end != null)
      .map((r) => r.end - r.at);
    const recent = d.steps.at(-1);
    const tools = counts(
      prefs.toolOrder === "recent" ? [...d.calls].reverse() : d.calls,
      "name",
    );
    if (prefs.toolOrder === "recent")
      tools.sort(
        ([a], [b]) =>
          d.calls.findLastIndex((c) => c.name === b) -
          d.calls.findLastIndex((c) => c.name === a),
      );
    body =
      stats([
        [d.turns, t("轮次", "Turns")],
        [d.steps.length, t("请求记录", "Requests")],
        [d.calls.length, t("工具调用", "Tool calls")],
        [fmt(r.tokens), "Tokens"],
      ]) +
      `<div class="grid">
 <article><div class="bar"><h2>${t("最近请求输入", "Last request input")}</h2>${status(r)}</div>
 <div class="bar"><b>${fmt(d.context)} / ${fmt(d.capacity)} tok</b>${ratio(d.context, d.capacity)}</div><div class="track"><i style="width:${d.context && d.capacity ? Math.min(100, (100 * d.context) / d.capacity) : 0}%"></i></div>
 ${line(t("模型", "Model"), recent?.model || "—")}${line(t("费用 / 估算", "Cost / estimate"), money(cost(d.steps)))}${line(t("缓存命中", "Cache hit"), cache(d.steps))}</article>
 <article><h2>${t("Token 统计", "Token distribution")}</h2>${tokenBreakdown(d.steps)}</article>
 <article><h2>${t("耗时统计", "Timing")}</h2>${line(t("首末记录间隔", "Elapsed span"), ms(r.at == null ? null : r.at - r.createdAt))}${line(t("已配对工具用时之和", "Paired tool time"), ms(durations.length ? durations.reduce((a, b) => a + b, 0) : null))}${line(t("已配对调用", "Matched calls"), durations.length + " / " + d.calls.length)}<small>${t("并行工具时间可能重叠。输入量取自请求记录，未报告的窗口大小保持未知。", "Tool times may overlap. Input comes from request records. Unreported limits are unknown.")}</small></article>
 <article><h2>${t("记录构成", "Composition")}</h2>${composition(d)}</article><article><h2>${t("工具分布", "Tools")}</h2>${ring(tools.slice(0, 10))}</article>
 </div>${btn("tab", t("浏览请求明细", "Browse requests") + " ›", "browser")}`;
  } else if (tab === "trend") {
    const values = steps.map((s, i) => {
      const v = s.context ?? s.tokens;
      if (prefs.measure !== "delta") return v;
      const previous = steps[i - 1]?.context ?? steps[i - 1]?.tokens;
      return v == null || previous == null ? null : v - previous;
    });
    const begin = Math.max(0, Math.min(idx - 12, steps.length - 25)),
      end = Math.min(begin + 25, steps.length);
    const peak = Math.max(
        1,
        ...values.slice(begin, end).map((n) => Math.abs(n || 0)),
      ),
      longest = Math.max(
        1,
        ...steps.slice(begin, end).map((s) => s.duration || 0),
      );
    const points = steps
      .slice(begin, end)
      .map(
        (s, i) =>
          ((i + 0.5) * 100) / (end - begin) +
          "," +
          (95 - (90 * (s.duration || 0)) / longest),
      )
      .join(" ");
    body = `<article><div class="bar">${tabs(
      "group",
      [
        ["step", t("按步骤", "Step")],
        ["turn", t("按轮次", "Turn")],
      ],
      prefs.group || "step",
    )}${tabs(
      "measure",
      [
        ["total", t("总量", "Total")],
        ["delta", t("变化", "Delta")],
      ],
      prefs.measure || "total",
    )}</div>
 ${
   steps.length
     ? `<div style="position:relative"><div class="chart">${values
         .slice(begin, end)
         .map((v, j) =>
           btn(
             "step",
             `<i style="height:${v === null ? 0 : Math.max(2, (100 * Math.abs(v)) / peak)}%;background:${v < 0 ? "var(--warn)" : "var(--accent)"}"></i>`,
             begin + j,
             idx === begin + j,
             "",
             false,
             "#" + (begin + j + 1) + " · " + fmt(v),
           ),
         )
         .join(
           "",
         )}</div>${!prefs.hideTime && steps.slice(begin, end).every((s) => s.duration != null) ? `<svg style="position:absolute;inset:0;pointer-events:none" width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points="${points}" stroke="var(--ok)" stroke-width="2" vector-effect="non-scaling-stroke" fill="none"/></svg>` : ""}</div>
 <small>${t("柱为输入量，缺失时取记录总量。橙色表示减少。绿线为有完整起点的记录耗时。", "Input bars fall back to recorded totals. Amber indicates a drop. Green shows elapsed times when complete.")}</small>${stepper}${line("Tokens", fmt(values[idx]))}${line(t("记录间隔", "Interval"), ms(curr.duration))}${btn("tab", t("查看此请求", "Inspect request"), "browser")}`
     : empty(t("无请求用量", "No request usage"))
 }</article>`;
  } else if (tab === "browser") {
    const start =
        view === "new"
          ? prev?.end || 0
          : view === "turn"
            ? steps.slice(0, idx).findLast((s) => s.turn !== curr?.turn)?.end ||
              0
            : 0,
      end = curr?.end ?? d.parts.length;
    const items = d.parts
      .slice(start, end)
      .map((a, i) => ({ ...a, id: i + start }))
      .filter((x) =>
        [x.text, x.kind].some((s) =>
          s.toLowerCase().includes(filter.toLowerCase()),
        ),
      );
    const page = Math.max(
        0,
        Math.min(filePage, Math.ceil(items.length / 48) - 1),
      ),
      visible = items.slice(page * 48, (page + 1) * 48),
      active = visible.find((a) => a.id === part) || visible[0];
    body = `<article>${stepper}
 ${tabs(
   "view",
   [
     ["new", t("比前一步", "New")],
     ["turn", t("本轮", "Turn")],
     ["all", t("累计记录", "Cumulative")],
     ["dna", "DNA"],
   ],
   view,
 )}
 <input class="search" type="search" data-field="detailFilter" placeholder="${t("搜索角色和内容", "Search role or content")}" value="${esc(filter)}">
 <small>${t("仅显示日志中可见的消息片段，每条最多 3000 字符，长日志进一步截短。累计记录可能包含已压缩内容。", "Recorded excerpts only, up to 3,000 characters each, shorter for large logs. Cumulative history may include compacted text.")}</small>
 <div class="${view === "dna" ? "dna" : "tabs"}">${visible.map((v, i) => btn("part", view === "dna" ? `<span style="display:block;height:100%;background:${colors[["user", "assistant", "tool", "result", "system", "developer"].indexOf(v.kind) + 1]}"></span>` : esc(v.kind) + " " + (v.id + 1), v.id, active?.id === v.id, "", false, v.kind + " #" + (v.id + 1))).join("")}</div>${pager("filePage", page, items.length, 48)}
 ${active ? `<h2>${esc(active.kind)} · ${when(active.at)} · ${active.length} ${t("字符", "chars")}</h2><pre>${esc(active.text)}</pre>` : empty(t("没有可见消息", "No visible messages"))}</article>`;
  } else if (tab === "events") {
    body = `<article><h2>${t("上下文事件", "Context events")}</h2>${
      d.changes
        .slice(-150)
        .reverse()
        .map((e) => btn("jump", esc(e.type) + " · " + when(e.at), e.index))
        .join("") ||
      empty(
        t(
          "没有记录压缩、裁剪或注入事件",
          "No compaction, pruning or injection events",
        ),
      )
    }</article>`;
  } else {
    const seen = new Map();
    for (const f of d.files) {
      if (!f.path.toLowerCase().includes(filter.toLowerCase())) continue;
      const a = seen.get(f.path) || [];
      a.push(f);
      seen.set(f.path, a);
    }
    const list = [...seen].sort((a, b) =>
        prefs.sortFiles === "count"
          ? b[1].length - a[1].length
          : b[1].at(-1).at - a[1].at(-1).at,
      ),
      p = Math.min(filePage, Math.max(0, Math.ceil(list.length / 10) - 1));
    body = `<article><h2>${t("文件活动", "File activity")} · ${list.length}</h2><input class="search" type="search" data-field="detailFilter" placeholder="${t("搜索文件", "Search files")}" value="${esc(filter)}">${tabs(
      "sortFiles",
      [
        ["recent", t("最近", "Recent")],
        ["count", t("操作次数", "Frequency")],
      ],
      prefs.sortFiles || "recent",
    )}
 ${
   list
     .slice(p * 10, p * 10 + 10)
     .map(
       ([name, a]) =>
         `<details data-fold="${esc(name)}"><summary>${esc(name)} · ${a.length}</summary>${a
           .slice(-50)
           .map((x) => line(when(x.at), x.op))
           .join("")}</details>`,
     )
     .join("") ||
   empty(t("未记录结构化文件路径", "No structured paths recorded"))
 }${pager("filePage", p, list.length, 10)}</article>`;
  }
  return (
    head +
    detailChoice(r) +
    controls +
    body +
    btn("quick", "/context", "", null, "link")
  );
}
function render() {
  const r = rows().find((x) => x.id === S.selected);
  if (S.selected) return r ? detail(r) : btn("back", "‹ " + t("返回", "Back"));
  return (
    tabs(
      "section",
      [
        ["overview", t("总览", "Overview")],
        ...(prefs.hideFleet ? [] : [["fleet", t("编队", "Fleet")]]),
        ["settings", t("设置", "Settings")],
      ],
      section,
    ) +
    (section === "settings"
      ? settings()
      : section === "fleet"
        ? fleet()
        : overview())
  );
}
boot(render, (k, v) => {
  if (["period", "day", "section", "workspace", "sort"].includes(k)) S.page = 0;
  if (k === "quick") {
    const d = rows().find((x) => x.id === S.selected)?.detail;
    if (!d) return;
    const dialog = document.createElement("dialog");
    dialog.style.cssText =
      "background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:12px;width:min(430px,95vw)";
    dialog.innerHTML = `<form class="stack" method="dialog"><div class="bar"><b>/context</b><button>${t("关闭", "Close")}</button></div>${composition(d)}${line(t("最近输入", "Latest input"), fmt(d.context))}${line(t("窗口上限", "Window limit"), fmt(d.capacity))}${line("Tokens", fmt(total(d.steps, "tokens")))}</form>`;
    document.body.appendChild(dialog);
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
  }
  if (k === "section") section = v;
  if (k === "period") {
    range = +v;
    day = "";
  }
  if (k === "day") day = day === v ? "" : v;
  if (k === "session") {
    S.selected = v;
    tab = "stats";
    index = -1;
    window.scrollTo(0, 0);
  }
  if (k === "back") {
    S.selected = "";
    window.scrollTo(0, 0);
  }
  if (k === "tab") tab = v;
  if (k === "step" || k === "jump") {
    index = +v;
    if (k === "jump") {
      prefs.group = "step";
      tab = "browser";
    }
  }
  if (k === "view") view = v;
  if (k === "part") part = +v;
  if (k === "detailFilter") {
    filePage = 0;
    filter = v;
  }
  if (k === "filePage") filePage = +v;
  if (["session", "tab", "step", "jump", "view"].includes(k)) {
    part = -1;
    filter = "";
    filePage = 0;
  }
  if (
    [
      "group",
      "measure",
      "sort",
      "sortFiles",
      "inputPrice",
      "outputPrice",
      "time",
      "toolOrder",
      "fleetToggle",
    ].includes(k)
  ) {
    if (k === "time") prefs.hideTime = !prefs.hideTime;
    else if (k === "fleetToggle") prefs.hideFleet = !prefs.hideFleet;
    else if (k.endsWith("Price"))
      prefs[k] = v && Number.isFinite(+v) && +v >= 0 && +v <= 100000 ? v : "";
    else prefs[k] = v;
    if (k === "group") index = -1;
    save();
  }
});
