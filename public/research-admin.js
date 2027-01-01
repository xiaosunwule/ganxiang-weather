const app = document.getElementById("adminApp");
const LIVE_REFRESH_MS = 10000;
let currentSummary = null;
let liveTimer = null;
let liveEnabled = true;
let loading = false;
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
