const app = document.getElementById("adminApp");
const knowledgeApp = document.getElementById("knowledgeAdmin");
const LIVE_REFRESH_MS = 10000;
let currentSummary = null;
let currentKnowledge = null;
let knowledgeSignatureValue = "";
let liveTimer = null;
let knowledgeFollowupTimer = null;
let liveEnabled = true;
let loading = false;
let knowledgeLoading = false;
let knowledgeDraftDirty = false;
let knowledgeActionBusy = false;
let knowledgeNotice = "";
let knowledgeError = "";
let lastUpdatedAt = null;
const filters = { group: "all", status: "all", quality: "all", sort: "default", query: "" };

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

async function api(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      cache: "no-store",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    const error = new Error("网络连接失败，请稍后再试。");
    error.status = 0;
    throw error;
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || "请求失败，请稍后再试。");
    error.status = response.status;
    throw error;
  }
  return payload;
}

function fmt(value, suffix = "", digits = 1) {
  if (value === null || value === undefined || value === "" || Number.isNaN(Number(value))) return "—";
  const number = Number(value);
  return `${Number.isInteger(number) ? number : number.toFixed(digits)}${suffix}`;
}

function statMean(stat, suffix = "") {
  if (!stat) return "—";
  return `${fmt(stat.mean, suffix)} <span class="admin-small">n=${stat.n}</span>`;
}

function statMedian(stat, suffix = "") {
  if (!stat) return "—";
  return `${fmt(stat.median, suffix)} <span class="admin-small">IQR ${fmt(stat.q1)}–${fmt(stat.q3)}</span>`;
}

function flagsHtml(flags) {
  if (!flags?.length) return '<span class="admin-small">无标记</span>';
  return flags.map((flag) => `<span class="admin-tag">${esc(flag)}</span>`).join("");
}

function timeText(date) {
  if (!date) return "尚未更新";
  return `更新于 ${date.toLocaleTimeString("zh-CN", { hour12: false })}`;
}

function renderLiveStatus(state = "live") {
  const badge = document.getElementById("adminLiveStatus");
  const updated = document.getElementById("adminLastUpdated");
  const toggle = document.getElementById("liveToggleBtn");
  const label = state === "error" ? "连接中断，稍后自动重试" : (!liveEnabled ? "自动更新已暂停" : (state === "loading" ? "正在刷新…" : `每 ${LIVE_REFRESH_MS / 1000} 秒实时更新`));
  if (badge) {
    badge.dataset.state = !liveEnabled ? "paused" : state;
    badge.textContent = label;
  }
  if (updated) updated.textContent = timeText(lastUpdatedAt);
  if (toggle) {
    toggle.textContent = liveEnabled ? "暂停自动刷新" : "恢复自动刷新";
    toggle.setAttribute("aria-pressed", String(!liveEnabled));
  }
}

function stopLivePolling() {
  if (liveTimer) {
    window.clearInterval(liveTimer);
    liveTimer = null;
  }
  if (knowledgeFollowupTimer) {
    window.clearTimeout(knowledgeFollowupTimer);
    knowledgeFollowupTimer = null;
  }
}

function scheduleKnowledgeFollowup() {
  if (knowledgeFollowupTimer) return;
  knowledgeFollowupTimer = window.setTimeout(() => {
    knowledgeFollowupTimer = null;
    if (currentSummary && !document.hidden) loadKnowledge({ silent: true });
  }, 1500);
}

function startLivePolling() {
  stopLivePolling();
  if (!liveEnabled) return;
  liveTimer = window.setInterval(() => {
    if (liveEnabled && !document.hidden && !loading && currentSummary) loadDashboard({ silent: true });
  }, LIVE_REFRESH_MS);
}

function renderLogin(message = "") {
  stopLivePolling();
  liveEnabled = true;
  currentSummary = null;
  currentKnowledge = null;
  knowledgeSignatureValue = "";
  knowledgeDraftDirty = false;
  knowledgeNotice = "";
  knowledgeError = "";
  if (knowledgeApp) {
    knowledgeApp.hidden = true;
    knowledgeApp.innerHTML = "";
  }
  app.innerHTML = `<section class="research-panel research-reveal">
    <div class="admin-login">
      <p class="research-eyebrow">仅研究者可访问</p>
      <h1>研究后台</h1>
      <p>输入管理口令后查看匿名汇总。口令只提交到本服务，通过 HttpOnly 会话 Cookie 验证；不会写入 URL 或浏览器存储。</p>
      ${message ? `<p class="admin-error" role="alert">${esc(message)}</p>` : ""}
      <form id="adminLoginForm">
        <label for="adminToken">管理口令</label>
        <input id="adminToken" name="token" type="password" autocomplete="off" required>
        <button class="research-btn research-btn-primary" type="submit">进入研究后台</button>
      </form>
      <p class="research-note">口令由部署时设置的环境变量提供，不在源码和公开仓库中。</p>
    </div>
  </section>`;
  const form = document.getElementById("adminLoginForm");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const token = document.getElementById("adminToken")?.value || "";
    if (!token) return;
    const button = form.querySelector("button");
    if (button) { button.disabled = true; button.textContent = "正在验证…"; }
    try {
      await api("/api/research/admin/login", { method: "POST", body: { token } });
      await loadDashboard();
    } catch (error) {
      renderLogin(error.message);
    }
  });
}

function chartSvgPrePost(tool, control) {
  const groups = [
    { key: "tool", label: "工具组", pre: tool.pre?.mean, post: tool.post?.mean, cx: 170, color: "tool" },
    { key: "control", label: "对照组", pre: control.pre?.mean, post: control.post?.mean, cx: 350, color: "control" },
  ];
  const plot = { left: 62, right: 446, top: 28, bottom: 186 };
  const scale = (value) => plot.bottom - (Math.max(0, Math.min(10, Number(value) || 0)) / 10) * (plot.bottom - plot.top);
  let svg = `<svg class="admin-chart" viewBox="0 0 480 244" role="img" aria-label="工具组与对照组前测、后测平均得分对比">`;
  for (const tick of [0, 2, 4, 6, 8, 10]) {
    const y = scale(tick);
    svg += `<line class="${tick === 0 ? "admin-chart-axis" : "admin-chart-grid"}" x1="${plot.left}" y1="${y}" x2="${plot.right}" y2="${y}"></line>`;
    svg += `<text class="admin-chart-tick" x="${plot.left - 12}" y="${y + 4}" text-anchor="end">${tick}</text>`;
  }
  for (const group of groups) {
    const bars = [
      { value: group.pre, cls: "admin-chart-pre", x: group.cx - 50 },
      { value: group.post, cls: `admin-chart-${group.color}`, x: group.cx + 6 },
    ];
    for (const bar of bars) {
      if (bar.value === null || bar.value === undefined) continue;
      const y = scale(bar.value);
      svg += `<rect class="${bar.cls}" x="${bar.x}" y="${y}" width="44" height="${plot.bottom - y}" rx="6"></rect>`;
      svg += `<text class="admin-chart-value" x="${bar.x + 22}" y="${y - 8}" text-anchor="middle">${fmt(bar.value)}</text>`;
    }
    svg += `<text class="admin-chart-label" x="${group.cx}" y="212" text-anchor="middle">${group.label}</text>`;
  }
  svg += `<text class="admin-chart-unit" x="${plot.left}" y="18">均分（0–10）</text></svg>`;
  return svg;
}

function chartSvgDelta(sessions) {
  const completed = sessions.filter((session) => session.status === "completed" && Number.isFinite(Number(session.delta)));
  if (!completed.length) {
    return '<div class="admin-chart-empty">完成至少一份问卷后，这里会出现每个人“后测 − 前测”的得分变化分布。</div>';
  }
  const min = -10;
  const max = 10;
  const count = max - min + 1;
  const plot = { left: 46, right: 624, top: 38, bottom: 186 };
  const step = (plot.right - plot.left) / count;
  const buckets = Array.from({ length: count }, (_, index) => ({ delta: index + min, tool: 0, control: 0 }));
  for (const session of completed) {
    const value = Math.max(min, Math.min(max, Math.round(Number(session.delta))));
    const bucket = buckets[value - min];
    if (session.group === "tool") bucket.tool += 1;
    else bucket.control += 1;
  }
  const peak = Math.max(1, ...buckets.flatMap((bucket) => [bucket.tool, bucket.control]));
  const y = (value) => plot.bottom - (value / peak) * (plot.bottom - plot.top);
  let svg = `<svg class="admin-chart admin-chart-delta" viewBox="0 0 650 240" role="img" aria-label="两组每人前后测得分变化分布柱状图">`;
  svg += `<line class="admin-chart-grid" x1="${plot.left}" y1="${plot.top}" x2="${plot.right}" y2="${plot.top}"></line>`;
  svg += `<line class="admin-chart-grid" x1="${plot.left}" y1="${(plot.top + plot.bottom) / 2}" x2="${plot.right}" y2="${(plot.top + plot.bottom) / 2}"></line>`;
  svg += `<line class="admin-chart-axis" x1="${plot.left}" y1="${plot.bottom}" x2="${plot.right}" y2="${plot.bottom}"></line>`;
  svg += `<text class="admin-chart-tick" x="${plot.left - 8}" y="${plot.bottom + 4}" text-anchor="end">0</text>`;
  svg += `<text class="admin-chart-tick" x="${plot.left - 8}" y="${y(peak) + 4}" text-anchor="end">${peak}</text>`;
  svg += `<text class="admin-chart-unit" x="${plot.left}" y="20">人数 · 峰值 ${peak} 人</text>`;
  for (let index = 0; index < count; index += 1) {
    const bucket = buckets[index];
    const x = plot.left + index * step;
    const barW = Math.max(4, step * 0.28);
    const zeroX = x + step / 2;
    if (index === -min) svg += `<line class="admin-chart-zero" x1="${x + 2}" y1="${plot.top - 6}" x2="${x + 2}" y2="${plot.bottom}" ></line>`;
    for (const [key, offset] of [["tool", -barW - 1], ["control", 1]]) {
      const value = bucket[key];
      if (!value) continue;
      const top = y(value);
      svg += `<rect class="admin-chart-${key}" x="${x + step / 2 + offset}" y="${top}" width="${barW}" height="${plot.bottom - top}" rx="3"></rect>`;
      if (value === peak || step > 26 || value > 0) svg += `<text class="admin-chart-count" x="${x + step / 2 + offset + barW / 2}" y="${top - 5}" text-anchor="middle">${value}</text>`;
    }
    if (bucket.delta % 2 === 0) {
      svg += `<text class="admin-chart-tick" x="${zeroX}" y="207" text-anchor="middle">${bucket.delta > 0 ? "+" : ""}${bucket.delta}</text>`;
    }
  }
  svg += `<text class="admin-chart-unit" x="${plot.right}" y="230" text-anchor="end">得分变化 = 后测 − 前测（分）</text></svg>`;
  return svg;
}

function chartLegend() {
  return '<div class="admin-chart-legend"><span><i class="admin-dot admin-dot-pre"></i>前测</span><span><i class="admin-dot admin-dot-tool"></i>工具组后测</span><span><i class="admin-dot admin-dot-control"></i>对照组后测</span></div>';
}

function deltaLegend() {
  return '<div class="admin-chart-legend"><span><i class="admin-dot admin-dot-tool"></i>工具组</span><span><i class="admin-dot admin-dot-control"></i>对照组</span></div>';
}

function filterSessions(sessions) {
  const query = filters.query.trim().toLowerCase();
  const list = sessions.filter((session) => {
    if (filters.group !== "all" && session.group !== filters.group) return false;
    if (filters.status === "completed" && session.status !== "completed") return false;
    if (filters.status === "in-progress" && session.status === "completed") return false;
    if (filters.quality === "flagged" && !(session.flags?.length)) return false;
    if (filters.quality === "clean" && session.flags?.length) return false;
    if (query) {
      const haystack = [String(session.sessionId || ""), session.group === "tool" ? "工具组" : "对照组", session.status === "completed" ? "已完成" : session.stage, ...(session.flags || [])].join(" ").toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
  const delta = (session) => session.delta === null || session.delta === undefined ? -Infinity : Number(session.delta);
  if (filters.sort === "delta-desc") list.sort((a, b) => delta(b) - delta(a));
  else if (filters.sort === "delta-asc") list.sort((a, b) => delta(a) - delta(b));
  else if (filters.sort === "time-desc") list.sort((a, b) => (Number(b.totalSeconds) || 0) - (Number(a.totalSeconds) || 0));
  return list;
}

function sessionRowHtml(session) {
  return `<tr>
    <td class="admin-mono">${esc(String(session.sessionId).slice(0, 8))}…</td>
    <td>${session.group === "tool" ? "工具组" : "对照组"}</td>
    <td>${esc(session.status === "completed" ? "已完成" : session.stage)}</td>
    <td class="num">${fmt(session.preScore)}</td>
    <td class="num">${fmt(session.postScore)}</td>
    <td class="num">${session.delta === null ? "—" : `${session.delta >= 0 ? "+" : ""}${session.delta}`}</td>
    <td class="num">${fmt(session.susScore)}</td>
    <td class="num">${fmt(session.totalSeconds, "s")}</td>
    <td>${flagsHtml(session.flags)}</td>
  </tr>`;
}

function refreshFilteredTable() {
  if (!currentSummary) return;
  const all = currentSummary.sessions || [];
  const list = filterSessions(all);
  const body = document.getElementById("adminSessionBody");
  if (body) {
    body.innerHTML = list.length
      ? list.map(sessionRowHtml).join("")
      : '<tr><td class="admin-empty-row" colspan="9">没有符合当前筛选条件的记录。</td></tr>';
  }
  const count = document.getElementById("adminFilteredCount");
  if (count) count.textContent = `当前显示 ${list.length} / ${all.length} 条`;
  const exportButton = document.getElementById("exportFilteredBtn");
  if (exportButton) exportButton.disabled = !list.length;
}

function csvCell(value) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportFilteredCsv() {
  if (!currentSummary) return;
  const list = filterSessions(currentSummary.sessions || []);
  if (!list.length) return;
  const rows = [
    ["匿名编号", "组别", "状态", "前测得分", "后测得分", "变化", "SUS", "总用时（秒）", "质量标记"],
    ...list.map((session) => [
      session.sessionId,
      session.group === "tool" ? "工具组" : "对照组",
      session.status === "completed" ? "已完成" : session.stage,
      session.preScore,
      session.postScore,
      session.delta,
      session.susScore,
      session.totalSeconds,
      (session.flags || []).join("；"),
    ]),
  ];
  const csv = `\ufeff${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ganxiang-research-filtered-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function bindDashboardEvents() {
  document.getElementById("refreshAdminBtn")?.addEventListener("click", () => loadDashboard());
  document.getElementById("logoutAdminBtn")?.addEventListener("click", logout);
  document.getElementById("exportFilteredBtn")?.addEventListener("click", exportFilteredCsv);
  document.getElementById("liveToggleBtn")?.addEventListener("click", () => {
    liveEnabled = !liveEnabled;
    if (liveEnabled) {
      renderLiveStatus("loading");
      startLivePolling();
      loadDashboard({ silent: true });
    } else {
      stopLivePolling();
      renderLiveStatus("paused");
    }
  });
  const bindings = [
    ["adminGroupFilter", "group"], ["adminStatusFilter", "status"], ["adminQualityFilter", "quality"], ["adminSort", "sort"],
  ];
  for (const [id, key] of bindings) {
    document.getElementById(id)?.addEventListener("change", (event) => {
      filters[key] = event.target.value;
      refreshFilteredTable();
    });
  }
  document.getElementById("adminSearch")?.addEventListener("input", (event) => {
    filters.query = event.target.value;
    refreshFilteredTable();
  });
  document.getElementById("clearAdminFilters")?.addEventListener("click", () => {
    filters.group = "all";
    filters.status = "all";
    filters.quality = "all";
    filters.sort = "default";
    filters.query = "";
    for (const id of ["adminGroupFilter", "adminStatusFilter", "adminQualityFilter", "adminSort", "adminSearch"]) {
      const control = document.getElementById(id);
      if (control) control.value = id === "adminSort" ? "default" : (id === "adminSearch" ? "" : "all");
    }
    refreshFilteredTable();
  });
}

function renderOverview(summary) {
  const totals = summary.totals || {};
  const tool = summary.groups?.tool || {};
  const control = summary.groups?.control || {};
  const did = summary.primary?.differenceInDifferences;
  const didPp = summary.primary?.differenceInDifferencesPp;
  const ci = summary.primary?.differenceInDifferencesBootstrap95ci;
  const flagEntries = Object.entries(summary.flags || {}).sort((a, b) => b[1] - a[1]);
  const focusedId = document.activeElement?.id || "";
  const detailsOpen = Boolean(document.querySelector(".admin-details")?.open);
  const kpis = [
    ["已开始", totals.sessionsStarted ?? 0, "创建了匿名记录的人数"],
    ["已完成", totals.completed ?? 0, `完成率 ${fmt(totals.completionPct, "%")}`],
    ["进行中", totals.inProgress ?? 0, "含中途退出或尚未完成"],
    ["带质量标记", totals.flaggedCompleted ?? 0, "仅提示，不自动剔除"],
  ];

  function groupCard(group, key) {
    const g = summary.groups[key];
    const label = key === "tool" ? "A 组 · 互动工具组（使用赣象卫士）" : "B 组 · 静态阅读组";
    return `<article class="admin-group-card ${key}">
      <h3>${label}<span class="admin-small">完成 ${g.completed} / 分配 ${g.assigned}</span></h3>
      <p class="admin-group-note">${key === "tool" ? "看词条、问答、来源和行动卡；操作事件单独汇总在下方。" : "阅读同主题静态科普材料；不使用赣象卫士的即时问答或行动卡。"}</p>
      <div class="admin-score-pair">
        <div><span>前测均分 / 10</span><strong>${fmt(g.pre?.mean)}</strong></div>
        <div><span>后测均分 / 10</span><strong>${fmt(g.post?.mean)}</strong></div>
        <div><span>平均变化（百分点）</span><strong>${g.deltaPp === null || g.deltaPp === undefined ? "—" : `${g.deltaPp >= 0 ? "+" : ""}${fmt(g.deltaPp)}`}</strong></div>
      </div>
      <p class="admin-small">前测均分 SD ${fmt(g.pre?.sd)}；后测 SD ${fmt(g.post?.sd)}；平均差值 ${fmt(g.delta?.mean)} 分（SD ${fmt(g.delta?.sd)}）。</p>
    </article>`;
  }

  let html = `<div class="admin-head">
      <div>
        <p class="research-eyebrow">赣象卫士 · 匿名研究</p>
        <h1>数据看板</h1>
        <p>${esc(summary.title || "")} · 数据版本 ${esc(summary.version || "")} · 汇总生成于 ${esc(summary.generatedAt || "")}</p>
        <div class="admin-livebar">
          <span class="admin-live-badge" id="adminLiveStatus" role="status" aria-live="polite" data-state="live">连接中…</span>
          <span class="admin-small" id="adminLastUpdated">尚未更新</span>
          <button class="admin-live-toggle" id="liveToggleBtn" type="button" aria-pressed="false">暂停自动刷新</button>
        </div>
      </div>
      <div class="admin-toolbar">
        <a class="research-btn research-btn-primary admin-link-btn" href="/api/research/admin/export.csv">导出完整匿名 CSV</a>
        <button class="research-btn research-btn-secondary" id="refreshAdminBtn" type="button">立即刷新</button>
        <button class="research-btn research-btn-secondary" id="logoutAdminBtn" type="button">退出后台</button>
      </div>
    </div>
    <p class="admin-warning">这是研究汇总，不是官方预警数据。单组样本小、采用便利招募；差中差可减少部分选择偏差，但不能自动证明因果。请结合方法说明和质量标记阅读，不要把“—”“不显著”写成“无效”。</p>
    <div class="admin-kpis">${kpis.map(([label, value, note]) => `<div class="admin-kpi"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`).join("")}</div>
    <h2 class="admin-section-title">两组前后测 <small>工具组 vs 对照组的描述统计</small></h2>
    <div class="admin-grid-2">${groupCard(tool, "tool")}${groupCard(control, "control")}</div>
    <div class="admin-did">
      <span>差值中的差值（工具组变化 − 对照组变化，得分制）</span>
      <strong>${did === null || did === undefined ? "—" : `${did >= 0 ? "+" : ""}${fmt(did)} 分（${didPp >= 0 ? "+" : ""}${fmt(didPp)} 个百分点）`}</strong>
      <span>${ci ? `bootstrap 95% CI：${fmt(ci[0])} 至 ${fmt(ci[1])} 分` : "两组均需有完成样本才能估计"}</span>
    </div>
    <h2 class="admin-section-title">可视化概览 <small>随数据实时更新；图表仅展示描述统计</small></h2>
    <div class="admin-viz-grid">
      <article class="admin-viz-card">
        <div class="admin-viz-head"><h3>前测 / 后测均分</h3>${chartLegend()}</div>
        <div class="admin-chart-scroll">${chartSvgPrePost(tool, control)}</div>
      </article>
      <article class="admin-viz-card">
        <div class="admin-viz-head"><h3>每人得分变化分布</h3>${deltaLegend()}</div>
        <div class="admin-chart-scroll">${chartSvgDelta(summary.sessions || [])}</div>
      </article>
    </div>
    <h2 class="admin-section-title">数据质量标记 <small>自动提示，不做自动剔除</small></h2>
    ${flagEntries.length ? `<ul class="admin-flags">${flagEntries.map(([flag, count]) => `<li class="admin-flag"><b>${esc(summary.flagLabels?.[flag] || flag)}</b><span>${count} 人</span></li>`).join("")}</ul>` : '<p class="admin-small">暂无质量标记。</p>'}
    <p class="admin-small">当前 ${totals.flaggedCompleted ?? 0} 份完成记录带有至少一个标记；正式报告建议同时呈现全部完成样本与预先定义的“干净样本”敏感性分析，不要按后测分数高低删人。</p>
    <h2 class="admin-section-title">逐题正确率 <small>前后测同题，注意练习/记忆效应</small></h2>
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr><th>题</th><th>场景</th><th class="num">工具组前测</th><th class="num">工具组后测</th><th class="num">工具组变化</th><th class="num">对照组前测</th><th class="num">对照组后测</th><th class="num">对照组变化</th></tr></thead>
      <tbody>${summary.perItem.map((item) => `<tr>
        <td>${esc(item.id)}</td><td class="item-text">${esc(item.text)}</td>
        <td class="num">${fmt(item.tool.preCorrectPct, "%")}</td><td class="num">${fmt(item.tool.postCorrectPct, "%")}</td><td class="num">${item.tool.preCorrectPct === null || item.tool.postCorrectPct === null ? "—" : `${item.tool.postCorrectPct - item.tool.preCorrectPct >= 0 ? "+" : ""}${fmt(item.tool.postCorrectPct - item.tool.preCorrectPct)}`}</td>
        <td class="num">${fmt(item.control.preCorrectPct, "%")}</td><td class="num">${fmt(item.control.postCorrectPct, "%")}</td><td class="num">${item.control.preCorrectPct === null || item.control.postCorrectPct === null ? "—" : `${item.control.postCorrectPct - item.control.preCorrectPct >= 0 ? "+" : ""}${fmt(item.control.postCorrectPct - item.control.preCorrectPct)}`}</td>
      </tr>`).join("")}</tbody>
    </table></div>
    <h2 class="admin-section-title">来源与边界理解 <small>4 题，单独计分，不与知识题混算</small></h2>
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr><th>题</th><th>说法</th><th class="num">工具组正确率</th><th class="num">对照组正确率</th></tr></thead>
      <tbody>${summary.boundaryPerItem.map((item) => `<tr><td>${esc(item.id)}</td><td class="item-text">${esc(item.text)}</td><td class="num">${fmt(item.toolCorrectPct, "%")}</td><td class="num">${fmt(item.controlCorrectPct, "%")}</td></tr>`).join("")}</tbody>
    </table></div>
    <h2 class="admin-section-title">体验与客观行为</h2>
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr><th>指标</th><th>工具组</th><th>对照组</th></tr></thead>
      <tbody>
        <tr><td>SUS（0–100）</td><td>${statMean(tool.sus)}</td><td>${statMean(control.sus)}</td></tr>
        <tr><td>信任度（1–5 均值）</td><td>${statMean(tool.trust)}</td><td>${statMean(control.trust)}</td></tr>
        <tr><td>转发意愿（1–5 均值）</td><td>${statMean(tool.share)}</td><td>${statMean(control.share)}</td></tr>
        <tr><td>转发意愿选 4 或 5 的比例</td><td>${fmt(tool.sharePositivePct, "%")}</td><td>${fmt(control.sharePositivePct, "%")}</td></tr>
        <tr><td>前测阅读检查通过率</td><td>${fmt(tool.preAttentionPassPct, "%")}</td><td>${fmt(control.preAttentionPassPct, "%")}</td></tr>
        <tr><td>后测阅读检查通过率</td><td>${fmt(tool.postAttentionPassPct, "%")}</td><td>${fmt(control.postAttentionPassPct, "%")}</td></tr>
        <tr><td>前测用时中位数</td><td>${statMedian(tool.preSeconds, "s")}</td><td>${statMedian(control.preSeconds, "s")}</td></tr>
        <tr><td>学习 / 使用阶段用时中位数</td><td>${statMedian(tool.taskSeconds, "s")}</td><td>${statMedian(control.taskSeconds, "s")}</td></tr>
        <tr><td>后测用时中位数</td><td>${statMedian(tool.postSeconds, "s")}</td><td>${statMedian(control.postSeconds, "s")}</td></tr>
        <tr><td>整份问卷总用时中位数</td><td>${statMedian(tool.totalSeconds, "s")}</td><td>${statMedian(control.totalSeconds, "s")}</td></tr>
      </tbody>
    </table></div>
    <h2 class="admin-section-title">匿名操作事件 <small>仅记录事件标签与匿名编号，不含问题、回答或聊天原文</small></h2>
    ${Object.keys(summary.events?.counts || {}).length ? `<ul class="admin-flags">${Object.entries(summary.events.counts).sort((a, b) => b[1] - a[1]).map(([type, count]) => `<li class="admin-flag"><b>${esc(type)}</b><span>${count} 次</span></li>`).join("")}</ul>` : '<p class="admin-small">暂无事件记录。</p>'}
    <h2 class="admin-section-title">文字反馈 <small>不自动公开；写入报告前请去除身份线索</small></h2>
    ${summary.feedback?.length ? `<ul class="admin-feedback-list">${summary.feedback.map((item) => `<li><span class="admin-tag">${esc(item.group === "tool" ? "工具组" : "对照组")}</span> ${esc(item.text)}</li>`).join("")}</ul>` : '<p class="admin-small">暂无文字反馈。</p>'}
    <h2 class="admin-section-title">匿名记录 <small>可筛选、排序并导出当前筛选结果</small></h2>
    <details class="admin-details"${detailsOpen ? " open" : ""}>
      <summary>展开 ${summary.sessions?.length || 0} 条记录（含进行中/未完成）</summary>
      <div class="admin-filter-bar" role="search" aria-label="筛选匿名记录">
        <label>组别<select id="adminGroupFilter"><option value="all">全部组别</option><option value="tool">工具组</option><option value="control">对照组</option></select></label>
        <label>状态<select id="adminStatusFilter"><option value="all">全部状态</option><option value="completed">已完成</option><option value="in-progress">进行中 / 未完成</option></select></label>
        <label>质量<select id="adminQualityFilter"><option value="all">全部质量</option><option value="clean">无质量标记</option><option value="flagged">带有质量标记</option></select></label>
        <label>排序<select id="adminSort"><option value="default">按记录顺序</option><option value="delta-desc">得分变化从高到低</option><option value="delta-asc">得分变化从低到高</option><option value="time-desc">总用时从长到短</option></select></label>
        <label class="admin-search-label">搜索编号 / 阶段 / 标记<input id="adminSearch" type="search" placeholder="例如：tool、完成、attention" autocomplete="off"></label>
      </div>
      <div class="admin-filter-actions">
        <span class="admin-small" id="adminFilteredCount" role="status">当前显示 ${summary.sessions?.length || 0} / ${summary.sessions?.length || 0} 条</span>
        <button class="research-btn research-btn-secondary" id="exportFilteredBtn" type="button">导出当前筛选 CSV</button>
        <button class="admin-live-toggle" id="clearAdminFilters" type="button">清空筛选</button>
      </div>
      <div class="admin-table-wrap"><table class="admin-table">
        <thead><tr><th>编号</th><th>组别</th><th>状态</th><th class="num">前测</th><th class="num">后测</th><th class="num">变化</th><th class="num">SUS</th><th class="num">总用时</th><th>质量标记</th></tr></thead>
        <tbody id="adminSessionBody"></tbody>
      </table></div>
    </details>
    <h2 class="admin-section-title">方法说明与局限</h2>
    <ul class="admin-notes">${(summary.methodNotes || []).map((note) => `<li>${esc(note)}</li>`).join("")}</ul>
  `;
  app.innerHTML = `<section class="research-panel research-reveal">${html}</section>`;
  document.getElementById("adminGroupFilter").value = filters.group;
  document.getElementById("adminStatusFilter").value = filters.status;
  document.getElementById("adminQualityFilter").value = filters.quality;
  document.getElementById("adminSort").value = filters.sort;
  document.getElementById("adminSearch").value = filters.query;
  bindDashboardEvents();
  refreshFilteredTable();
  renderLiveStatus("live");
  if (focusedId) {
    const focused = document.getElementById(focusedId);
    if (focused && document.contains(focused)) focused.focus({ preventScroll: true });
  }
}

async function logout() {
  stopLivePolling();
  try {
    await api("/api/research/admin/logout", { method: "POST", body: {} });
  } catch { /* ignore */ }
  liveEnabled = true;
  renderLogin("已退出研究后台。");
}

async function loadDashboard({ silent = false } = {}) {
  if (loading) return;
  loading = true;
  if (!silent) {
    if (!currentSummary) app.innerHTML = '<section class="research-panel research-loading"><span class="research-spinner" aria-hidden="true"></span><p>正在加载匿名汇总…</p></section>';
    else renderLiveStatus("loading");
  }
  try {
    const summary = await api("/api/research/admin/summary");
    currentSummary = summary;
    lastUpdatedAt = new Date();
    renderOverview(summary);
    await loadKnowledge({ silent });
    if (!liveTimer && liveEnabled) startLivePolling();
  } catch (error) {
    if (error.status === 401) {
      stopLivePolling();
      currentSummary = null;
      renderLogin();
    } else if (silent && currentSummary) {
      renderLiveStatus("error");
    } else {
      app.innerHTML = `<section class="research-panel"><div class="admin-login"><p class="research-eyebrow">加载失败</p><h1>暂时无法显示看板</h1><p class="admin-error">${esc(error.message)}</p><button class="research-btn research-btn-primary" id="retryAdminBtn" type="button">重试</button></div></section>`;
      document.getElementById("retryAdminBtn")?.addEventListener("click", () => loadDashboard());
    }
  } finally {
    loading = false;
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && liveEnabled && currentSummary && !loading) loadDashboard({ silent: true });
});

loadDashboard();

/* --------------------------------------------------------------------------
   知识来源核对与发布：与匿名研究看板分开渲染，轮询不会覆盖正在编辑的审核表单。
   -------------------------------------------------------------------------- */

function fmtKnowledgeTime(value, fallback = "尚未检查") {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

function knowledgeStatusLabel(status) {
  return {
    pending: "待人工核对",
    unchanged: "已核对",
    ignored: "已核对忽略",
    error: "暂时无法访问",
    unverified: "尚未核对",
  }[status] || "尚未核对";
}

function knowledgeDiffHtml(diff) {
  const lines = String(diff || "").split("\n").slice(0, 140);
  if (!lines.length || (lines.length === 1 && !lines[0])) {
    return '<p class="admin-small">页面标题或正文结构发生变化，但提取出的文字差异不明显；请点开官网原文人工核对。</p>';
  }
  return lines.map((line) => {
    const tone = line.startsWith("+") ? "is-add" : line.startsWith("-") ? "is-del" : "is-context";
    return `<span class="admin-kb-diff-line ${tone}">${esc(line || " ")}</span>`;
  }).join("\n");
}

function showKnowledgeAlert(message, tone = "error") {
  const alert = document.getElementById("knowledgeAlert");
  if (!alert) return;
  alert.hidden = !message;
  alert.className = `admin-kb-alert is-${tone}`;
  alert.textContent = message || "";
}

function renderKnowledgeAdmin(overview) {
  if (!knowledgeApp) return;
  const knowledge = overview.knowledge || {};
  const counts = overview.counts || knowledge.counts || {};
  const pending = Array.isArray(overview.pending) ? overview.pending : [];
  const sources = Array.isArray(overview.sources) ? overview.sources : [];
  const releases = Array.isArray(overview.releases) ? overview.releases : [];
  const schedule = overview.schedule || {};
  const progress = overview.progress || null;
  const interval = Number(schedule.intervalMinutes) || 0;
  const scheduleText = schedule.enabled
    ? `实例运行时每 ${interval >= 60 && interval % 60 === 0 ? `${interval / 60} 小时` : `${interval} 分钟`}检查一次`
    : "未启用进程内定时检查";
  const alertMessage = knowledgeError || knowledgeNotice;
  const alertTone = knowledgeError ? "error" : "success";
  const running = Boolean(overview.running);

  const field = (pendingItem, name, label, value, { multiline = false, wide = false, maxlength = 140, hint = "", type = "text", placeholder = "" } = {}) => {
    const id = `kb-${pendingItem.sourceId}-${name}`;
    const attrs = `id="${id}" data-knowledge-field="${name}" maxlength="${maxlength}" ${placeholder ? `placeholder="${esc(placeholder)}"` : ""}`;
    const control = multiline
      ? `<textarea ${attrs} rows="${name === "reviewNote" ? 2 : 3}">${esc(value)}</textarea>`
      : `<input ${attrs} type="${type}" value="${esc(value)}" autocomplete="off">`;
    return `<label class="admin-kb-field${wide ? " admin-kb-field-wide" : ""}" for="${id}"><span>${label}</span>${control}${hint ? `<small>${hint}</small>` : ""}</label>`;
  };

  const pendingCards = pending.map((item) => {
    const linked = item.linked || {};
    const publishedNote = item.published?.reviewNote || item.reviewNote || "";
    const currentPublished = item.published
      ? `站内已发布版本 ${esc(item.published.version || "—")}，人工核对时间 ${esc(fmtKnowledgeTime(item.published.verifiedAt))}。`
      : "该来源尚未经过人工发布，当前显示的是仓库基础版本。";
    return `<article class="admin-kb-pending" data-pending-source="${esc(item.sourceId)}">
      <div class="admin-kb-pending-head">
        <div>
          <span class="admin-kb-status is-pending">待人工核对</span>
          <h3>${esc(item.title)}</h3>
          <p class="admin-small">${esc(item.sourceId)} · ${esc(item.publisher)} · ${esc(item.type)} · 发布日期 ${esc(item.date)}</p>
          <p class="admin-small">发现变化 ${esc(fmtKnowledgeTime(item.detectedAt))} · 官网 HTTP ${esc(item.httpStatus ?? "—")} · ${esc(item.kind || "页面")} · 关联 ${Number(linked.hazards) || 0} 类灾害 / ${Number(linked.levels) || 0} 个分级 / ${Number(linked.faqs) || 0} 条专题</p>
        </div>
        <a class="research-btn research-btn-secondary admin-link-btn" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">打开官网原文</a>
      </div>
      <div class="admin-kb-diff-wrap">
        <h4>自动提取的官网正文差异 <small>${esc(item.pageTitle || "未读取到网页标题")}</small></h4>
        <pre class="admin-kb-diff" tabindex="0" aria-label="官网正文差异">${knowledgeDiffHtml(item.diff)}</pre>
        <p class="admin-small">差异只用于人工核对，不会直接显示在问答或来源页。${currentPublished}</p>
      </div>
      <div class="admin-kb-form" role="group" aria-label="核对并编辑来源信息">
        ${field(item, "title", "来源标题（最多 180 字）", item.title, { maxlength: 180 })}
        ${field(item, "publisher", "发布机构（最多 140 字）", item.publisher)}
        ${field(item, "date", "发布日期（YYYY、YYYY-MM 或 YYYY-MM-DD）", item.date, { maxlength: 20, placeholder: "YYYY-MM-DD" })}
        ${field(item, "type", "来源类型（最多 140 字）", item.type)}
        ${field(item, "usage", "在本工具中的用途（最多 320 字）", item.usage, { multiline: true, wide: true, maxlength: 320 })}
        ${field(item, "reviewNote", "核对更新说明（最多 600 字，可留空）", publishedNote, { multiline: true, wide: true, maxlength: 600, placeholder: "例如：官网更新了暴雨预警防御指南，已核对与现有回答的避险建议一致。" })}
      </div>
      <p class="admin-small">核对说明会显示在这条来源卡片上，并附在引用该来源的相关回答的“提醒”中；发布日期与标签修改也会随新版本生效。</p>
      <div class="admin-kb-actions">
              <button class="research-btn research-btn-primary" type="button" data-approve-source="${esc(item.sourceId)}" ${running ? "disabled" : ""}>通过并发布</button>
              <button class="research-btn research-btn-secondary" type="button" data-reject-source="${esc(item.sourceId)}" ${running ? "disabled" : ""}>不采用，忽略本次变化</button>
        <span class="admin-small">通过后会立即热更新线上知识，无需重新部署。</span>
      </div>
    </article>`;
  }).join("");

  const sourceRows = sources.map((source) => {
    const status = source.status || "unverified";
    const verified = source.verifiedAt ? ` · 人工发布 ${esc(fmtKnowledgeTime(source.verifiedAt))}` : "";
    const errorText = status === "error" && source.lastCheckError ? `<div class="admin-kb-source-error">${esc(source.lastCheckError)}</div>` : "";
    const published = source.sourceRevision || source.verifiedAt ? ` · 当前来源修订 ${esc(source.sourceRevision || "—")}` : "";
    return `<li class="admin-kb-source-row">
      <div class="admin-kb-source-main">
        <strong>${esc(source.title)}</strong>
        <span class="admin-small">${esc(source.id)} · ${esc(source.publisher)} · 关联 ${Number(source.linked?.hazards) || 0} 类灾害 / ${Number(source.linked?.faqs) || 0} 条专题</span>
        <span class="admin-small">最近检查 ${esc(fmtKnowledgeTime(source.checkedAt))}${verified}${published}</span>
        ${errorText}
      </div>
      <div class="admin-kb-source-side">
        <span class="admin-kb-status is-${esc(status)}">${esc(knowledgeStatusLabel(status))}</span>
        <button class="admin-live-toggle" type="button" data-check-source="${esc(source.id)}" ${running ? "disabled" : ""}>检查此来源</button>
      </div>
    </li>`;
  }).join("");

  const lastRun = overview.lastRun;
  const lastRunText = lastRun?.finishedAt
    ? `${fmtKnowledgeTime(lastRun.finishedAt)} 完成 ${Number(lastRun.checked) || 0} 个来源：${Number(lastRun.changed) || 0} 条有变化、${Number(lastRun.baseline) || 0} 条建立基线、${Number(lastRun.failed) || 0} 条暂时无法访问`
    : "尚未完成过自动核对";

  knowledgeApp.innerHTML = `<section class="research-panel admin-kb-panel research-reveal">
    <div class="admin-head admin-kb-head">
      <div>
        <p class="research-eyebrow">知识库维护 · 先审核，后发布</p>
        <h1>知识来源核对与发布</h1>
        <p>定期检查白名单内的官方来源并保存差异；只有人工审核通过的更新才会热更新到问答与来源页。</p>
        <div class="admin-livebar">
          <span class="admin-kb-pill">线上版本 <b>${esc(knowledge.version || "—")}</b></span>
          <span class="admin-small">${esc(scheduleText)}${overview.nextScheduledAt ? ` · 下次预计 ${esc(fmtKnowledgeTime(overview.nextScheduledAt))}` : ""}</span>
        </div>
      </div>
      <div class="admin-toolbar">
        <button class="research-btn research-btn-primary" id="knowledgeCheckBtn" type="button" ${running ? "disabled" : ""}>${running ? "正在检查…" : "立即检查全部来源"}</button>
        <button class="research-btn research-btn-secondary" id="knowledgeRefreshBtn" type="button">刷新状态</button>
      </div>
    </div>
    <div id="knowledgeAlert" class="admin-kb-alert is-${alertTone}" role="status" aria-live="polite"${alertMessage ? "" : " hidden"}>${esc(alertMessage)}</div>
    ${running ? `<div class="admin-kb-progress" role="status"><span class="research-spinner" aria-hidden="true"></span><div><strong>正在检查官网来源…</strong><p>${progress ? `已检查 ${Number(progress.done) || 0} / ${Number(progress.total) || 0} 个 · 正在读取 ${esc(progress.currentSourceId || "…")}` : "正在准备检查…"}</p></div></div>` : ""}
    <div class="admin-kpis admin-kb-kpis">
      <div class="admin-kpi"><span>待人工核对</span><strong>${pending.length}</strong><small>需人工决定是否发布</small></div>
      <div class="admin-kpi"><span>已发布人工更新</span><strong>${Number(knowledge.approvedSourceCount) || 0}</strong><small>已进入线上知识版本</small></div>
      <div class="admin-kpi"><span>链接目前正常</span><strong>${Number(counts.normal) || 0}</strong><small>本次核对其余状态见下表</small></div>
      <div class="admin-kpi"><span>暂时无法访问</span><strong>${Number(counts.error) || 0}</strong><small>网络失败或官网不可达，保留原内容</small></div>
    </div>
    <p class="admin-small admin-kb-runline">最近一次检查：${esc(lastRunText)}。${esc(schedule.note || "")}</p>
    <h2 class="admin-section-title">待人工核对 <small>${pending.length ? `${pending.length} 条官网变化等待核对` : "没有待审核的变化"}</small></h2>
    ${pending.length ? pendingCards : '<p class="admin-kb-empty">目前没有待人工核对的官网变化。自动检查只建立比较基线或保存差异，不会直接改写线上回答；发现更新后会出现在这里。</p>'}
    <details class="admin-details admin-kb-sources"${pending.length ? "" : " open"}>
      <summary>查看全部 ${sources.length} 个来源的核对记录（已核对 ${Number(counts.normal) || 0} · 待核对 ${Number(counts.pending) || 0} · 已忽略 ${Number(counts.ignored) || 0} · 暂不可访问 ${Number(counts.error) || 0} · 尚未核对 ${Number(counts.unverified) || 0}）</summary>
      <ul class="admin-kb-source-list">${sourceRows || '<li class="admin-small">暂无来源记录。</li>'}</ul>
    </details>
    ${releases.length ? `<details class="admin-details admin-kb-releases-wrap">
      <summary>最近发布记录（${releases.length} 条，按发布时间从新到旧）</summary>
      <ul class="admin-kb-releases">${releases.map((release) => `<li><b>${esc(release.version)}</b><span>${esc(fmtKnowledgeTime(release.publishedAt))} · ${esc(release.publishedBy || "admin")} · ${esc(release.summary || "发布来源更新")}</span></li>`).join("")}</ul>
    </details>` : ""}
    <p class="research-note">这里维护的是科普知识与公开来源信息，不抓取、也不发布实时天气或预警。实例休眠时进程内定时检查会暂停，可通过外部定时任务调用检查接口；实时预警仍以官方发布为准。</p>
  </section>`;
}

function knowledgeOverviewSignature(overview) {
  return JSON.stringify({
    knowledge: overview.knowledge,
    running: overview.running,
    progress: overview.progress,
    lastRun: overview.lastRun,
    nextScheduledAt: overview.nextScheduledAt,
    pending: (overview.pending || []).map((item) => ({ id: item.id, sourceId: item.sourceId, detectedAt: item.detectedAt, newHash: item.newHash })),
    latestRelease: (overview.releases || [])[0]?.version || null,
  });
}

async function loadKnowledge({ silent = false, force = false } = {}) {
  if (!knowledgeApp || !currentSummary) return;
  if (knowledgeLoading) return;
  const active = document.activeElement;
  const editing = knowledgeDraftDirty || (active && knowledgeApp.contains(active) && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName));
  if (silent && editing && !force) return;
  knowledgeLoading = true;
  let keepFollowing = false;
  try {
    const overview = await api("/api/knowledge/admin/overview");
    keepFollowing = Boolean(overview.running);
    const signature = knowledgeOverviewSignature(overview);
    currentKnowledge = overview;
    knowledgeError = "";
    if (!knowledgeApp.hidden && !force && signature === knowledgeSignatureValue) {
      showKnowledgeAlert(knowledgeNotice, "success");
      return;
    }
    knowledgeSignatureValue = signature;
    knowledgeApp.hidden = false;
    renderKnowledgeAdmin(overview);
  } catch (error) {
    if (error.status === 401) {
      stopLivePolling();
      currentSummary = null;
      renderLogin();
      return;
    }
    knowledgeError = error.message || "知识来源状态暂时无法加载。";
    if (currentKnowledge) {
      showKnowledgeAlert(knowledgeError, "error");
    } else {
      knowledgeApp.hidden = false;
      knowledgeApp.innerHTML = `<section class="research-panel research-reveal">
        <div class="admin-head">
          <div><p class="research-eyebrow">知识库维护</p><h1>知识来源核对与发布</h1><p>暂时无法读取知识来源更新状态。</p></div>
          <div class="admin-toolbar"><button class="research-btn research-btn-secondary" id="knowledgeRefreshBtn" type="button">重试</button></div>
        </div>
        <p class="admin-error" role="alert">${esc(error.message || "请稍后再试。")}</p>
      </section>`;
    }
  } finally {
    knowledgeLoading = false;
    if (keepFollowing) scheduleKnowledgeFollowup();
  }
}

async function refreshKnowledgeNow({ force = true } = {}) {
  knowledgeNotice = "";
  knowledgeError = "";
  await loadKnowledge({ silent: false, force });
}

async function triggerKnowledgeCheck(sourceId = null) {
  if (knowledgeActionBusy) return;
  knowledgeActionBusy = true;
  knowledgeNotice = "";
  knowledgeError = "";
  try {
    const result = await api("/api/knowledge/admin/check", { method: "POST", body: sourceId ? { sourceId } : {} });
    knowledgeNotice = result.message || (result.started ? "已开始检查官网来源，结果会在这里更新。" : "已有检查正在运行，请稍候。");
    knowledgeDraftDirty = false;
    await loadKnowledge({ force: true });
  } catch (error) {
    if (error.status === 401) {
      stopLivePolling();
      currentSummary = null;
      renderLogin();
      return;
    }
    knowledgeError = error.message || "检查没有启动，请稍后再试。";
    if (currentKnowledge) showKnowledgeAlert(knowledgeError, "error");
  } finally {
    knowledgeActionBusy = false;
  }
}

async function submitKnowledgeDecision(sourceId, action, button) {
  if (!sourceId || knowledgeActionBusy) return;
  const card = button.closest("[data-pending-source]");
  const values = {};
  card?.querySelectorAll("[data-knowledge-field]").forEach((input) => {
    values[input.dataset.knowledgeField] = input.value.trim();
  });
  const payload = {
    title: values.title || "",
    publisher: values.publisher || "",
    date: values.date || "",
    type: values.type || "",
    usage: values.usage || "",
    note: values.reviewNote || "",
  };
  const label = payload.title || sourceId;
  if (action === "approve") {
    if (!window.confirm(`确认通过并发布“${label}”的核对更新？\n\n发布后会立即热更新线上问答与来源页，并把核对说明附在相关回答里。`)) return;
  } else if (!window.confirm(`确认忽略“${label}”的本次官网变化？\n\n线上知识不会改动，下次检查会以新官网内容作为比较基线。`)) return;
  knowledgeActionBusy = true;
  button.disabled = true;
  try {
    const result = action === "approve"
      ? await api(`/api/knowledge/admin/pending/${encodeURIComponent(sourceId)}/approve`, { method: "POST", body: payload })
      : await api(`/api/knowledge/admin/pending/${encodeURIComponent(sourceId)}/reject`, { method: "POST", body: { note: payload.note } });
    knowledgeNotice = result?.message || (action === "approve" ? "已发布并热更新。" : "已忽略本次变化。");
    knowledgeError = "";
    knowledgeDraftDirty = false;
    await loadKnowledge({ force: true });
  } catch (error) {
    if (error.status === 401) {
      stopLivePolling();
      currentSummary = null;
      renderLogin();
      return;
    }
    knowledgeError = error.message || "操作没有完成，请检查填写内容后重试。";
    showKnowledgeAlert(knowledgeError, "error");
    button.disabled = false;
  } finally {
    knowledgeActionBusy = false;
  }
}

if (knowledgeApp) {
  knowledgeApp.addEventListener("input", (event) => {
    if (event.target.closest("[data-knowledge-field]")) knowledgeDraftDirty = true;
  });
  knowledgeApp.addEventListener("click", async (event) => {
    const target = event.target.closest("button");
    if (!target) return;
    if (target.id === "knowledgeRefreshBtn") {
      if (knowledgeDraftDirty && !window.confirm("刷新会丢弃尚未提交的审核修改，继续刷新吗？")) return;
      knowledgeDraftDirty = false;
      target.disabled = true;
      try {
        await refreshKnowledgeNow();
      } finally {
        target.disabled = false;
      }
    } else if (target.id === "knowledgeCheckBtn") {
      await triggerKnowledgeCheck();
    } else if (target.dataset.checkSource) {
      await triggerKnowledgeCheck(target.dataset.checkSource);
    } else if (target.dataset.approveSource) {
      await submitKnowledgeDecision(target.dataset.approveSource, "approve", target);
    } else if (target.dataset.rejectSource) {
      await submitKnowledgeDecision(target.dataset.rejectSource, "reject", target);
    }
  });
}
