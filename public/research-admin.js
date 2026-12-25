const app = document.getElementById("adminApp");

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

async function api(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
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

function renderLogin(message = "") {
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

function renderLoginNotice(message) {
  renderLogin(message);
}

function renderOverview(summary) {
  const totals = summary.totals || {};
  const tool = summary.groups.tool;
  const control = summary.groups.control;
  const did = summary.primary?.differenceInDifferences;
  const didPp = summary.primary?.differenceInDifferencesPp;
  const ci = summary.primary?.differenceInDifferencesBootstrap95ci;
  const flagEntries = Object.entries(summary.flags || {}).sort((a, b) => b[1] - a[1]);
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
        <p>${esc(summary.title || "")} · 数据版本 ${esc(summary.version || "")} · 生成于 ${esc(summary.generatedAt || "")}</p>
      </div>
      <div class="admin-toolbar">
        <a class="research-btn research-btn-primary admin-link-btn" href="/api/research/admin/export.csv">导出匿名 CSV</a>
        <button class="research-btn research-btn-secondary" id="refreshAdminBtn" type="button">刷新</button>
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
    <h2 class="admin-section-title">匿名记录 <small>原始 ID 不出现在公开报告中</small></h2>
    <details class="admin-details">
      <summary>展开 ${summary.sessions?.length || 0} 条记录（含进行中/未完成）</summary>
      <div class="admin-table-wrap"><table class="admin-table">
        <thead><tr><th>编号</th><th>组别</th><th>状态</th><th class="num">前测</th><th class="num">后测</th><th class="num">变化</th><th class="num">SUS</th><th class="num">总用时</th><th>质量标记</th></tr></thead>
        <tbody>${(summary.sessions || []).map((session) => `<tr>
          <td class="admin-mono">${esc(String(session.sessionId).slice(0, 8))}…</td>
          <td>${session.group === "tool" ? "工具组" : "对照组"}</td><td>${esc(session.status === "completed" ? "已完成" : session.stage)}</td>
          <td class="num">${fmt(session.preScore)}</td><td class="num">${fmt(session.postScore)}</td><td class="num">${session.delta === null ? "—" : `${session.delta >= 0 ? "+" : ""}${session.delta}`}</td>
          <td class="num">${fmt(session.susScore)}</td><td class="num">${fmt(session.totalSeconds, "s")}</td><td>${flagsHtml(session.flags)}</td>
        </tr>`).join("")}</tbody>
      </table></div>
    </details>
    <h2 class="admin-section-title">方法说明与局限</h2>
    <ul class="admin-notes">${(summary.methodNotes || []).map((note) => `<li>${esc(note)}</li>`).join("")}</ul>
  `;
  app.innerHTML = `<section class="research-panel research-reveal">${html}</section>`;
  document.getElementById("refreshAdminBtn")?.addEventListener("click", loadDashboard);
  document.getElementById("logoutAdminBtn")?.addEventListener("click", logout);
}

async function logout() {
  try {
    await api("/api/research/admin/logout", { method: "POST", body: {} });
  } catch { /* ignore */ }
  renderLogin("已退出研究后台。");
}

async function loadDashboard() {
  app.innerHTML = '<section class="research-panel research-loading"><span class="research-spinner" aria-hidden="true"></span><p>正在加载匿名汇总…</p></section>';
  try {
    const summary = await api("/api/research/admin/summary");
    renderOverview(summary);
  } catch (error) {
    if (error.status === 401) renderLogin();
    else app.innerHTML = `<section class="research-panel"><div class="admin-login"><p class="research-eyebrow">加载失败</p><h1>暂时无法显示看板</h1><p class="admin-error">${esc(error.message)}</p><button class="research-btn research-btn-primary" id="retryAdminBtn" type="button">重试</button></div></section>`;
    document.getElementById("retryAdminBtn")?.addEventListener("click", loadDashboard);
  }
}

loadDashboard();
