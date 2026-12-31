const app = document.getElementById("researchApp");
const SESSION_KEY = "gxw_research_session_v1";
function getClientId() {
  try {
    const saved = window.localStorage.getItem("gx-client-id");
    if (saved && /^gx-[A-Za-z0-9-]{12,64}$/.test(saved)) return saved;
    const random = window.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    const id = `gx-${random}`.slice(0, 60);
    window.localStorage.setItem("gx-client-id", id);
    return id;
  } catch {
    return "";
  }
}
const browserClientId = getClientId();
const PROGRESS = [
  ["pre", "前测"],
  ["task", "学习 / 使用"],
  ["post", "后测"],
  ["experience", "体验评价"],
  ["background", "背景信息"],
];

const state = {
  status: null,
  blueprint: null,
  sessionId: null,
  view: null,
  group: null,
  material: null,
  timings: {},
  experience: null,
  background: null,
  openFeedback: "",
  uiStage: null,
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function safeHref(value) {
  const text = String(value || "");
  return text.startsWith("/") ? text : "/";
}

async function request(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(browserClientId ? { "X-Client-Id": browserClientId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    const error = new Error("网络连接失败，请检查网络后再试。");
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
    error.code = payload?.error?.code;
    throw error;
  }
  return payload;
}

function logEvent(eventType, target, elapsedMs) {
  if (!state.sessionId || state.view?.completed) return;
  const body = { eventType };
  if (target) body.target = target;
  if (Number.isFinite(elapsedMs)) body.elapsedMs = Math.max(0, Math.round(elapsedMs));
  fetch(`/api/research/sessions/${state.sessionId}/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    keepalive: true,
  }).then((response) => response.text()).catch(() => {});
}

function progressHtml(activeKey) {
  const active = PROGRESS.findIndex(([key]) => key === activeKey);
  return `<ol class="research-progress" aria-label="调研进度">${PROGRESS.map(([key, label], index) => {
    const className = index < active ? "is-done" : index === active ? "is-active" : "";
    return `<li class="${className}" ${index === active ? 'aria-current="step"' : ""}><span class="progress-dot">${index < active ? "✓" : index + 1}</span><span>${esc(label)}</span></li>`;
  }).join("")}</ol>`;
}

function renderPanel(html, { step = null } = {}) {
  app.innerHTML = `<section class="research-panel research-reveal">${step ? progressHtml(step) : ""}${html}</section>`;
  window.scrollTo(0, 0);
}

function showError(message, focusSelector = null) {
  const box = document.getElementById("formError");
  if (!box) return;
  box.textContent = message;
  box.classList.add("is-visible");
  if (focusSelector) {
    const target = document.querySelector(focusSelector);
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
    target?.focus?.({ preventScroll: true });
  }
}

function renderUnavailable(title, detail) {
  renderPanel(`
    <div class="research-unavailable">
      <p class="research-eyebrow">匿名研究</p>
      <h1>${esc(title)}</h1>
      <p>${esc(detail || "当前没有开放的匿名调研。")}</p>
      <div class="research-actions research-actions-center">
        <a class="research-btn research-btn-primary" href="/">返回赣象卫士</a>
      </div>
    </div>
  `);
}

function renderLanding() {
  const blueprint = state.blueprint;
  const closed = !state.status?.open;
  const steps = [
    ["先做前测", "10 道预警情境题，按你原来的判断作答，不查询资料。"],
    ["随机分组", "系统随机把你分到 A 组（使用赣象卫士）或 B 组（阅读静态科普材料）。"],
    ["再做后测", "完成同样的情境题，并评价来源边界理解、使用体验与转发意愿。"],
  ];
  renderPanel(`
    <p class="research-eyebrow">匿名用户调研 · 可随时退出</p>
    <h1>看懂预警，<em>真的会用吗？</em></h1>
    <p class="research-lead">${esc(blueprint.intro)} 我们想看看赣象卫士能否帮助大家在真实预警情境中选对行动，也想听你指出它哪里还不好用。</p>
    <ul class="research-metrics">
      <li><strong>约 ${esc(blueprint.estimatedMinutes)} 分钟</strong><span>一次完成，不用注册账号</span></li>
      <li><strong>10 + 10 道</strong><span>同样的预警情境前后测</span></li>
      <li><strong>A / B 随机</strong><span>互动工具组或静态阅读组</span></li>
    </ul>
    <div class="research-section-label">你会经历什么</div>
    <ol class="research-steps">${steps.map(([title, text]) => `<li><strong>${esc(title)}</strong><span>${esc(text)}</span></li>`).join("")}</ol>
    <div class="research-consent">
      <h2>${esc(blueprint.consent.heading)}</h2>
      ${blueprint.consent.paragraphs.map((paragraph) => `<p>${esc(paragraph)}</p>`).join("")}
      <div class="consent-checks">
        <label class="consent-check"><input type="checkbox" id="consentAgree"><span>我已阅读并同意参加。我知道研究自愿、匿名，可在任何阶段停止或退出。</span></label>
        <label class="consent-check"><input type="checkbox" id="consentAdult"><span>我已年满 18 周岁。</span></label>
        <label class="consent-check"><input type="checkbox" id="consentFirst"><span>我此前没有使用过赣象卫士。</span></label>
      </div>
    </div>
    ${closed ? '<p class="research-warning">本期匿名调研已结束，暂时不能开始新的答卷。</p>' : ""}
    <p class="form-error" id="formError" role="alert" tabindex="-1"></p>
    <div class="research-actions">
      <button class="research-btn research-btn-primary" id="startStudyBtn" type="button" ${closed ? "disabled" : ""}>同意并开始前测</button>
      <span class="research-note">不会收集姓名、手机号或微信号；不会保存你在赣象卫士中的对话原文。</span>
    </div>
  `);
  document.getElementById("startStudyBtn")?.addEventListener("click", startStudy);
}

async function startStudy() {
  const agree = document.getElementById("consentAgree")?.checked;
  const adult = document.getElementById("consentAdult")?.checked;
  const first = document.getElementById("consentFirst")?.checked;
  if (!agree || !adult) {
    showError("请先勾选“已阅读并同意参加”和“已年满 18 周岁”。", agree ? "#consentAdult" : "#consentAgree");
    return;
  }
  if (!first) {
    showError("本期正式调研只纳入首次使用赣象卫士的用户。感谢理解。", "#consentFirst");
    return;
  }
  const button = document.getElementById("startStudyBtn");
  if (button) { button.disabled = true; button.textContent = "正在创建匿名记录…"; }
  try {
    const view = await request("/api/research/sessions", { method: "POST", body: { consent: true, ageConfirmed: true, firstTime: true } });
    state.sessionId = view.sessionId;
    sessionStorage.setItem(SESSION_KEY, view.sessionId);
    state.view = view;
    state.blueprint = view.blueprint;
    state.group = view.group;
    state.material = view.material;
    applyView(view);
  } catch (error) {
    showError(error.message);
    if (button) { button.disabled = false; button.textContent = "同意并开始前测"; }
  }
}

function renderKnowledge(phase) {
  const blueprint = state.blueprint;
  const pre = phase === "pre";
  const items = blueprint.knowledge.items;
  const instructions = pre ? blueprint.knowledge.preInstructions : blueprint.knowledge.postInstructions;
  const title = pre ? "先凭自己的判断，做 10 道题" : "现在，再看同样的 10 道题";
  const lead = pre
    ? "这是前测，不是考试，也不计个人成绩。请凭你平时会怎么做来选择，不要查资料或问别人。"
    : "请先不要回看工具或阅读材料。凭你现在的理解作答即可，我们想看看使用后的真实变化。";
  const attention = pre ? blueprint.attention.pre : null;
  const all = attention ? [...items, { ...attention, attention: true }] : items;
  const answers = state.answers?.[phase] || {};
  renderPanel(`
    <p class="research-eyebrow">${pre ? "第 1 步 · 前测" : "第 3 步 · 后测"}</p>
    <h2>${esc(title)}</h2>
    <p class="research-lead">${esc(instructions)}</p>
    <p class="research-note">${esc(lead)}</p>
    <form id="knowledgeForm" novalidate>
      ${all.map((item, index) => renderQuestion(item, pre ? index + 1 : index + 1, answers[item.id] || "", phase, item.attention)).join("")}
      <p class="form-error" id="formError" role="alert" tabindex="-1"></p>
      <div class="research-actions">
        <button class="research-btn research-btn-primary" type="submit">${pre ? "提交前测，进入学习/使用" : "提交后测，继续评价"}</button>
        <span class="research-note">${pre ? "提交后题目答案不会反馈给个人" : "下一部分是匿名体验评价"}</span>
      </div>
    </form>
  `, { step: pre ? "pre" : "post" });
  bindKnowledgeForm(phase);
}

function renderQuestion(item, number, selected, phase, attention = false) {
  const options = item.options || {};
  const labelNumber = attention ? "检查" : number;
  return `<fieldset class="question-card" data-qid="${esc(item.id)}">
    <legend class="question-head"><span class="question-number">${esc(labelNumber)}</span><span class="question-text">${esc(item.text)}</span></legend>
    <div class="options">
      ${Object.entries(options).map(([key, text]) => `<label class="option"><input type="radio" name="${esc(item.id)}" value="${esc(key)}" ${selected === key ? "checked" : ""}><span><code>${esc(key)}</code> ${esc(text)}</span></label>`).join("")}
    </div>
  </fieldset>`;
}

function bindKnowledgeForm(phase) {
  const form = document.getElementById("knowledgeForm");
  if (!form) return;
  state.timings = {};
  let lastChange = performance.now();
  form.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== "radio") return;
    const previous = state.timings[target.name];
    if (previous === undefined) {
      state.timings[target.name] = Math.round(performance.now() - lastChange);
      lastChange = performance.now();
    }
    target.closest("[data-qid]")?.classList.remove("has-error");
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const blueprint = state.blueprint;
    const answers = {};
    const missing = [];
    for (const item of blueprint.knowledge.items) {
      const value = form.querySelector(`input[name="${item.id}"]:checked`)?.value;
      if (!value) missing.push(item.id);
      else answers[item.id] = value;
    }
    let attentionPre;
    if (phase === "pre") {
      attentionPre = form.querySelector(`input[name="${blueprint.attention.pre.id}"]:checked`)?.value;
      if (!attentionPre) missing.push(blueprint.attention.pre.id);
    }
    if (missing.length) {
      for (const id of missing) form.querySelector(`[data-qid="${id}"]`)?.classList.add("has-error");
      showError(`还有 ${missing.length} 道题未作答，请完成后再继续。`, `[data-qid="${missing[0]}"] input`);
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = "正在保存…"; }
    try {
      const body = phase === "pre" ? { answers, attentionPre, timings: state.timings } : { answers, timings: state.timings };
      const view = await request(`/api/research/sessions/${state.sessionId}/${phase}`, { method: "POST", body });
      adoptView(view);
    } catch (error) {
      showError(error.message);
      if (button) { button.disabled = false; button.textContent = phase === "pre" ? "提交前测，进入学习/使用" : "提交后测，继续评价"; }
      if (error.status === 409) await refreshSession();
    }
  });
  form.querySelector("input")?.focus({ preventScroll: true });
}

function renderTask() {
  const material = state.material || state.blueprint?.study?.[state.group];
  if (!material) {
    renderUnavailable("这个阶段暂时不可用", "请刷新页面，或使用原链接重新进入。");
    return;
  }
  const tool = state.group === "tool";
  const tasks = (material.tasks || []).map((task, index) => `<li class="task-item"><span class="task-index">${index + 1}</span><span>${esc(task)}</span></li>`).join("");
  const body = tool
    ? `<p class="research-lead">${esc(material.intro)}</p>
       <ol class="task-list">${tasks}</ol>
       <div class="tool-link-row">
         <a class="research-btn research-btn-primary" id="toolLink" href="${esc(safeHref(material.toolLink))}" target="_blank" rel="noopener">${esc(material.linkLabel || "打开赣象卫士")}</a>
         <span class="research-note">${esc(material.note || "")}</span>
       </div>`
    : `<p class="research-lead">${esc(material.intro)}</p>
       <ol class="passage-list">${(material.passages || []).map((passage) => `<li class="passage-card"><h3>${esc(passage.title)}</h3><p>${esc(passage.text)}</p></li>`).join("")}</ol>`;
  renderPanel(`
    <p class="research-eyebrow">第 2 步 · ${tool ? "使用赣象卫士" : "阅读科普材料"}</p>
    <h2>${tool ? "请完成 3 个小任务" : "请阅读这 10 段科普材料"}</h2>
    <div class="group-banner">
      <span class="group-badge ${tool ? "" : "control"}">${esc(material.groupLabel || (tool ? "A 组 · 互动工具组" : "B 组 · 静态阅读组"))}</span>
      <p>分组由系统随机产生。两组完成相同的前后测；请按这一组的要求完成，然后回到本页。</p>
    </div>
    ${body}
    <p class="form-error" id="formError" role="alert" tabindex="-1"></p>
    <div class="research-actions">
      <button class="research-btn research-btn-primary" id="completeStudyBtn" type="button">${esc(material.completeLabel || "我已完成，继续后测")}</button>
      <span class="research-note">请尽量在 8–10 分钟内完成，不需要查其他资料。</span>
    </div>
  `, { step: "task" });
  state.taskShownAt = performance.now();
  if (tool) {
    document.getElementById("toolLink")?.addEventListener("click", () => logEvent("tool_link_clicked", "tool"));
  } else {
    logEvent("control_material_viewed", "reading");
  }
  document.getElementById("completeStudyBtn")?.addEventListener("click", completeStudy);
}

async function completeStudy() {
  const button = document.getElementById("completeStudyBtn");
  if (button) { button.disabled = true; button.textContent = "正在保存…"; }
  logEvent("study_completed", state.group, performance.now() - (state.taskShownAt || performance.now()));
  try {
    const view = await request(`/api/research/sessions/${state.sessionId}/task-complete`, { method: "POST", body: { acknowledged: true } });
    adoptView(view);
  } catch (error) {
    showError(error.message);
    if (button) { button.disabled = false; button.textContent = state.group === "tool" ? "我已使用完毕，继续后测" : "我已读完，继续后测"; }
    if (error.status === 409) await refreshSession();
  }
}

function renderLikert(name, text, scale, selected, qid = name) {
  return `<fieldset class="likert-item" data-qid="${esc(qid)}">
    <legend>${esc(text)}</legend>
    <div class="likert-options">
      ${scale.map((label, index) => {
        const value = String(index + 1);
        return `<label class="likert-option"><input type="radio" name="${esc(name)}" value="${value}" ${String(selected ?? "") === value ? "checked" : ""}><span>${value}</span><small>${esc(label)}</small></label>`;
      }).join("")}
    </div>
  </fieldset>`;
}

function renderExperience() {
  const blueprint = state.blueprint;
  const saved = state.experience || {};
  const boundaryQuestions = blueprint.boundary.items.map((item, index) => `
    <fieldset class="question-card" data-qid="${esc(item.id)}">
      <legend class="question-head"><span class="question-number">${index + 1}</span><span class="question-text">${esc(item.text)}</span></legend>
      <div class="options">
        ${blueprint.boundary.options.map((option) => `<label class="option"><input type="radio" name="${esc(item.id)}" value="${esc(option.value)}" ${saved.boundary?.[item.id] === option.value ? "checked" : ""}><span>${esc(option.label)}</span></label>`).join("")}
      </div>
    </fieldset>`).join("");
  renderPanel(`
    <p class="research-eyebrow">第 4 步 · 来源、边界与体验</p>
    <h2>最后，说说你的真实感受</h2>
    <p class="research-lead">没有标准答案，也没有对错评分。请根据刚才的真实体验作答，不需要迎合我们。</p>
    <h3 class="research-section-label">对来源与边界的理解</h3>
    <p class="research-note">${esc(blueprint.boundary.instructions)}</p>
    <form id="experienceForm" novalidate>
      ${boundaryQuestions}
      <div class="likert-section">
        <p class="research-section-label">系统可用性（SUS）</p>
        <p class="research-note">${esc(blueprint.sus.instructions)}</p>
        ${blueprint.sus.items.map((text, index) => renderLikert(`sus${index + 1}`, text, blueprint.sus.scale, saved.sus?.[index])).join("")}
      </div>
      <div class="likert-section">
        <p class="research-section-label">信任与转发意愿</p>
        <p class="research-note">${esc(blueprint.trust.instructions)}</p>
        ${blueprint.trust.items.map((text, index) => renderLikert(`trust${index + 1}`, text, blueprint.trust.scale, saved.trust?.[index])).join("")}
        ${renderLikert("shareWillingness", blueprint.share.text, blueprint.share.scale, saved.shareWillingness)}
        <div class="likert-section">${renderLikert("attentionPost", blueprint.attention.post.text, Object.values(blueprint.attention.post.options), saved.attentionPost)}</div>
      </div>
      <p class="form-error" id="formError" role="alert" tabindex="-1"></p>
      <div class="research-actions">
        <button class="research-btn research-btn-primary" type="submit">下一步：填写背景信息</button>
        <span class="research-note">之后还可以返回修改本页，最后一步才提交全部答卷。</span>
      </div>
    </form>
  `, { step: "experience" });
  bindExperienceForm();
}

function readChecked(form, name) {
  return form.querySelector(`input[name="${name}"]:checked`)?.value ?? null;
}

function bindExperienceForm() {
  const form = document.getElementById("experienceForm");
  if (!form) return;
  form.addEventListener("change", (event) => {
    event.target.closest("[data-qid]")?.classList.remove("has-error");
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const blueprint = state.blueprint;
    const boundary = {};
    const missing = [];
    for (const item of blueprint.boundary.items) {
      const value = readChecked(form, item.id);
      if (!value) missing.push(item.id);
      else boundary[item.id] = value;
    }
    const sus = [];
    for (let i = 1; i <= 10; i += 1) {
      const value = readChecked(form, `sus${i}`);
      if (!value) missing.push(`sus${i}`);
      sus.push(value ? Number(value) : null);
    }
    const trust = [];
    for (let i = 1; i <= 3; i += 1) {
      const value = readChecked(form, `trust${i}`);
      if (!value) missing.push(`trust${i}`);
      trust.push(value ? Number(value) : null);
    }
    const shareWillingness = readChecked(form, "shareWillingness");
    if (!shareWillingness) missing.push("shareWillingness");
    const attentionPost = readChecked(form, "attentionPost");
    if (!attentionPost) missing.push("attentionPost");
    if (missing.length) {
      for (const id of missing) form.querySelector(`[data-qid="${id}"]`)?.classList.add("has-error");
      showError(`还有 ${missing.length} 道评价题未作答，请完成后再继续。`, `[data-qid="${missing[0]}"] input`);
      return;
    }
    state.experience = { boundary, sus, trust, shareWillingness: Number(shareWillingness), attentionPost };
    state.uiStage = "background";
    renderBackground();
  });
}

function renderBackground() {
  const blueprint = state.blueprint;
  const saved = state.background || {};
  const fields = blueprint.background.fields.map((field) => `
    <label class="field" for="bg_${esc(field.id)}">
      <span>${esc(field.label)}${!field.required && !/选填/.test(field.label) ? "（选填）" : ""}</span>
      <select id="bg_${esc(field.id)}" name="${esc(field.id)}" data-bg="${esc(field.id)}" ${field.required ? "required" : ""}>
        <option value="">请选择</option>
        ${field.options.map((option) => `<option value="${esc(option)}" ${saved[field.id] === option ? "selected" : ""}>${esc(option)}</option>`).join("")}
      </select>
    </label>`).join("");
  renderPanel(`
    <p class="research-eyebrow">第 5 步 · 背景信息</p>
    <h2>帮助我们知道，这份反馈来自怎样的你</h2>
    <p class="research-lead">下面的信息只用于说明样本构成，不会用于识别个人。性别和学历可以选填；如不愿回答，可选择“不愿透露”。</p>
    <form id="backgroundForm" novalidate>
      <div class="background-grid">${fields}</div>
      <div class="field field-full research-field-gap">
        <label for="openFeedback">${esc(blueprint.feedback.label)}</label>
        <textarea id="openFeedback" name="openFeedback" maxlength="${Number(blueprint.feedback.maxLength) || 600}" placeholder="写一句最想改进的地方就好，请勿填写身份信息。">${esc(state.openFeedback || "")}</textarea>
      </div>
      <p class="form-error" id="formError" role="alert" tabindex="-1"></p>
      <div class="research-actions">
        <button class="research-btn research-btn-primary" id="submitSurveyBtn" type="submit">提交匿名答卷</button>
        <button class="research-btn research-btn-secondary" id="backToExperienceBtn" type="button">返回修改体验评价</button>
      </div>
      <p class="research-note">提交后，你的匿名答卷会保存到研究数据库；原始数据不会展示在公开页面或公开仓库。</p>
    </form>
  `, { step: "background" });
  const form = document.getElementById("backgroundForm");
  form?.addEventListener("change", (event) => {
    event.target.closest(".field")?.classList.remove("has-error");
  });
  document.getElementById("backToExperienceBtn")?.addEventListener("click", () => {
    state.background = readBackground(form, false);
    state.uiStage = "experience";
    renderExperience();
  });
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const background = readBackground(form, true);
    if (!background) return;
    state.openFeedback = document.getElementById("openFeedback")?.value?.trim() || "";
    const button = document.getElementById("submitSurveyBtn");
    if (button) { button.disabled = true; button.textContent = "正在提交，请稍候…"; }
    try {
      const view = await request(`/api/research/sessions/${state.sessionId}/submit`, {
        method: "POST",
        body: { ...state.experience, background, openFeedback: state.openFeedback },
      });
      state.uiStage = null;
      adoptView(view);
    } catch (error) {
      showError(error.message);
      if (button) { button.disabled = false; button.textContent = "提交匿名答卷"; }
      if (error.status === 409) await refreshSession();
    }
  });
}

function readBackground(form, validate = true) {
  const blueprint = state.blueprint;
  const background = {};
  const missing = [];
  for (const field of blueprint.background.fields) {
    const select = form.querySelector(`select[name="${field.id}"]`);
    const value = select?.value || "";
    if (!value && field.required && validate) {
      missing.push(field);
      select?.closest(".field")?.classList.add("has-error");
    }
    background[field.id] = value || null;
  }
  if (missing.length) {
    showError(`请完成必填的背景信息：${missing.map((field) => field.label).join("、")}。`, `#bg_${missing[0].id}`);
    return null;
  }
  return background;
}

function renderDone() {
  renderPanel(`
    <div class="research-done">
      <div class="research-done-icon" aria-hidden="true">✓</div>
      <p class="research-eyebrow">提交成功</p>
      <h1>谢谢你，<em>已经收到。</em></h1>
      <p>你的答卷已匿名记录。我们会在汇总后分析前后测变化、来源与边界理解、使用体验和转发意愿。</p>
      <p>原始答卷不会展示在公开页面；汇总只以整体结果呈现，不用于识别个人。</p>
      <div class="research-actions research-actions-center">
        <a class="research-btn research-btn-primary" href="/">返回赣象卫士</a>
      </div>
      <p class="research-note">现在可以安全关闭本页面。感谢你为改进气象预警科普做出的帮助。</p>
    </div>
  `);
}

function adoptView(view) {
  state.view = view;
  state.blueprint = view.blueprint;
  state.group = view.group;
  state.material = view.material;
  state.sessionId = view.sessionId;
  state.answers = {};
  state.experience = state.experience || null;
  if (view.sessionId) sessionStorage.setItem(SESSION_KEY, view.sessionId);
  applyView(view);
}

function applyView(view) {
  state.view = view;
  state.uiStage = view.stage;
  if (!state.blueprint) state.blueprint = view.blueprint;
  if (view.stage === "pre") renderKnowledge("pre");
  else if (view.stage === "task") renderTask();
  else if (view.stage === "post") renderKnowledge("post");
  else if (view.stage === "experience") renderExperience();
  else if (view.stage === "submitted") renderDone();
  else renderUnavailable("阶段状态异常", "请刷新页面重试。");
}

async function refreshSession() {
  if (!state.sessionId) return false;
  try {
    const view = await request(`/api/research/sessions/${state.sessionId}`);
    state.view = view;
    state.group = view.group;
    state.material = view.material;
    state.blueprint = view.blueprint;
    applyView(view);
    return true;
  } catch {
    return false;
  }
}

async function boot() {
  try {
    const status = await request("/api/research/status");
    state.status = status;
    if (!status.configured) {
      renderUnavailable("匿名调研尚未开放", "感谢关注。本期调研配置完成后，会通过赣象卫士的调研入口重新开放。");
      return;
    }
    state.blueprint = status.blueprint;
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) {
      try {
        const view = await request(`/api/research/sessions/${saved}`);
        state.sessionId = saved;
        state.view = view;
        state.group = view.group;
        state.material = view.material;
        state.blueprint = view.blueprint;
        applyView(view);
        return;
      } catch (error) {
        if (error.status === 404) sessionStorage.removeItem(SESSION_KEY);
        else throw error;
      }
    }
    renderLanding();
  } catch (error) {
    renderUnavailable("匿名调研暂时连不上", error.message || "请稍后再试。");
  }
}

boot();
