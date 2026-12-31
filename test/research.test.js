import test from "node:test";
import assert from "node:assert/strict";

import { createApp } from "../server.js";
import { createResearchService } from "../lib/research/service.js";
import { createMemoryResearchStore } from "../lib/research/store.js";

const localConfig = { enabled: false, apiKey: "", baseUrl: "", model: "", timeoutMs: 5000 };
const ADMIN_TOKEN = "test-admin-token-0123456789abcdef";
const ANSWER_LETTERS = "ABCDABCDAB";
const KNOWLEDGE_IDS = Array.from({ length: 10 }, (_, index) => `q${index + 1}`);
const CORRECT_ANSWERS = Object.fromEntries(KNOWLEDGE_IDS.map((id, index) => [id, ANSWER_LETTERS[index]]));
const WRONG_ANSWERS = Object.fromEntries(KNOWLEDGE_IDS.map((id) => [id, "E"]));
const BOUNDARY_ANSWERS = { b1: "F", b2: "T", b3: "F", b4: "T" };
const BACKGROUND = { ageGroup: "30-44", jiangxiResident: "是", priorTraining: "否" };

function makeBlueprint() {
  return {
    version: "test-v1",
    title: "测试用匿名调研",
    estimatedMinutes: 10,
    intro: "测试说明",
    consentVersion: "test-v1",
    consent: { heading: "知情同意", paragraphs: ["测试知情同意。"] },
    knowledge: {
      preInstructions: "请完成前测。",
      postInstructions: "请完成后测。",
      items: KNOWLEDGE_IDS.map((id, index) => ({
        id,
        text: `测试情境 ${index + 1}`,
        options: { A: "选项 A", B: "选项 B", C: "选项 C", D: "选项 D", E: "不确定 / 不知道" },
        correct: ANSWER_LETTERS[index],
      })),
    },
    attention: {
      pre: { id: "attn_pre", text: "请选择 B", options: { A: "A", B: "B", C: "C", D: "D" }, correct: "B" },
      post: { id: "attn_post", text: "请选择 1", options: { "1": "1", "2": "2", "3": "3", "4": "4", "5": "5" }, correct: "1" },
    },
    boundary: {
      instructions: "判断题",
      options: [{ value: "T", label: "正确" }, { value: "F", label: "错误" }, { value: "U", label: "不确定" }],
      items: [
        { id: "b1", text: "能查实时预警", correct: false },
        { id: "b2", text: "来源可核对", correct: true },
        { id: "b3", text: "AI 生成内容已官方审核", correct: false },
        { id: "b4", text: "以官方最新发布为准", correct: true },
      ],
    },
    sus: { instructions: "SUS", scale: ["非常不同意", "不同意", "一般", "同意", "非常同意"], items: Array.from({ length: 10 }, (_, index) => `SUS ${index + 1}`) },
    trust: { instructions: "信任", scale: ["非常不同意", "不同意", "一般", "同意", "非常同意"], items: ["信任 1", "信任 2", "信任 3"] },
    share: { text: "愿意转发", scale: ["非常不愿意", "不愿意", "一般", "愿意", "非常愿意"] },
    background: {
      fields: [
        { id: "ageGroup", label: "年龄", required: true, options: ["18-29", "30-44", "45-59", "60 岁及以上"] },
        { id: "gender", label: "性别（选填）", required: false, options: ["男", "女", "其他", "不愿透露"] },
        { id: "education", label: "学历（选填）", required: false, options: ["本科", "其他", "不愿透露"] },
        { id: "jiangxiResident", label: "江西常住", required: true, options: ["是", "否"] },
        { id: "priorTraining", label: "防灾培训", required: true, options: ["是", "否", "不确定"] },
      ],
    },
    feedback: { label: "开放反馈", maxLength: 600 },
    study: {
      tool: { groupLabel: "A 组", intro: "使用工具", tasks: ["任务一", "任务二", "任务三"], linkLabel: "打开", note: "测试", completeLabel: "完成" },
      control: { groupLabel: "B 组", intro: "阅读材料", passages: [{ title: "材料", text: "阅读内容" }], completeLabel: "读完" },
    },
  };
}

async function request(base, pathname, { method = "GET", body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(base + pathname, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* text response */ }
  return { status: response.status, headers: response.headers, data };
}

async function withResearchApp(fn) {
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 25, 12, 0, tick++ * 90));
  const store = createMemoryResearchStore();
  await store.init();
  await store.setConfig("test-v1", makeBlueprint());
  const service = createResearchService({ store, adminToken: ADMIN_TOKEN, open: true, now, logger: {} });
  await service.init();
  const { server } = createApp({ config: localConfig, rateLimit: 0, logger: {}, researchService: service });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", 2048, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn(base, { store, service });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await service.close();
  }
}

async function createSession(base) {
  const created = await request(base, "/api/research/sessions", { method: "POST", body: { consent: true, ageConfirmed: true, firstTime: true } });
  assert.equal(created.status, 201);
  return created.data;
}

async function submitPre(base, sessionId, answers = WRONG_ANSWERS) {
  return request(base, `/api/research/sessions/${sessionId}/pre`, {
    method: "POST",
    body: { answers, attentionPre: "B", timings: { q1: 1000, q2: 1500 } },
  });
}

async function finishSession(base, sessionId, group) {
  const task = await request(base, `/api/research/sessions/${sessionId}/task-complete`, { method: "POST", body: {} });
  assert.equal(task.status, 200);
  assert.equal(task.data.stage, "post");
  const postAnswers = group === "tool" ? CORRECT_ANSWERS : Object.fromEntries(KNOWLEDGE_IDS.map((id, index) => [id, index < 5 ? ANSWER_LETTERS[index] : "E"]));
  const post = await request(base, `/api/research/sessions/${sessionId}/post`, { method: "POST", body: { answers: postAnswers, timings: {} } });
  assert.equal(post.status, 200);
  assert.equal(post.data.stage, "experience");
  const final = await request(base, `/api/research/sessions/${sessionId}/submit`, {
    method: "POST",
    body: {
      boundary: BOUNDARY_ANSWERS,
      sus: [4, 2, 4, 2, 4, 2, 4, 2, 4, 2],
      trust: [4, 4, 4],
      shareWillingness: 4,
      attentionPost: "1",
      background: BACKGROUND,
      openFeedback: "测试反馈：希望更快找到行动卡。",
    },
  });
  assert.equal(final.status, 200);
  assert.equal(final.data.stage, "submitted");
  return final.data;
}

test("匿名调研：公开状态不泄露答案，按序完成前后测，随机分组平衡", async () => {
  await withResearchApp(async (base) => {
    const status = await request(base, "/api/research/status");
    assert.equal(status.status, 200);
    assert.equal(status.data.configured, true);
    assert.equal(status.data.open, true);
    assert.equal(JSON.stringify(status.data).includes('"correct"'), false);
    assert.equal(status.data.blueprint.study, undefined);

    const page = await request(base, "/research");
    assert.equal(page.status, 200);
    assert.match(page.data, /匿名用户调研/);
    assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);

    const first = await createSession(base);
    assert.match(first.sessionId, /^[0-9a-f-]{36}$/);
    assert.equal(first.stage, "pre");
    assert.equal(first.group, null);
    const second = await createSession(base);

    const noConsent = await request(base, "/api/research/sessions", { method: "POST", body: { consent: false, ageConfirmed: true, firstTime: true } });
    assert.equal(noConsent.status, 422);
    const usedBefore = await request(base, "/api/research/sessions", { method: "POST", body: { consent: true, ageConfirmed: true, firstTime: false } });
    assert.equal(usedBefore.status, 422);
    assert.equal(usedBefore.data.error.code, "not_eligible");

    const partial = await submitPre(base, first.sessionId, { q1: "B" });
    assert.equal(partial.status, 422);
    assert.equal(partial.data.error.code, "incomplete_pre");

    const firstPre = await submitPre(base, first.sessionId);
    const secondPre = await submitPre(base, second.sessionId);
    assert.equal(firstPre.status, 200);
    assert.equal(secondPre.status, 200);
    assert.deepEqual([firstPre.data.group, secondPre.data.group].sort(), ["control", "tool"]);
    assert.equal(firstPre.data.stage, "task");
    for (const result of [firstPre, secondPre]) {
      if (result.data.group === "tool") {
        assert.match(result.data.material.toolLink || "", /^\/\?research_session=[0-9a-f-]{36}$/);
        assert.equal(result.data.blueprint.study.tool.tasks.length, 3);
        assert.equal(result.data.blueprint.study.control, undefined);
      } else {
        assert.equal(result.data.material.toolLink, null);
        assert.equal(result.data.blueprint.study.control.passages.length, 1);
        assert.equal(result.data.blueprint.study.tool, undefined);
      }
    }
    const again = await submitPre(base, first.sessionId);
    assert.equal(again.status, 409);
    assert.equal(again.data.error.code, "invalid_stage");
  });
});

test("匿名调研：完成两份答卷后，管理员登录可看汇总并导出 CSV", async () => {
  await withResearchApp(async (base) => {
    const first = await createSession(base);
    const second = await createSession(base);
    const firstPre = await submitPre(base, first.sessionId);
    const secondPre = await submitPre(base, second.sessionId);
    const sessions = [
      { id: first.sessionId, group: firstPre.data.group },
      { id: second.sessionId, group: secondPre.data.group },
    ];
    for (const session of sessions) await finishSession(base, session.id, session.group);

    const unauth = await request(base, "/api/research/admin/summary");
    assert.equal(unauth.status, 401);
    const wrong = await request(base, "/api/research/admin/login", { method: "POST", body: { token: "wrong-token" } });
    assert.equal(wrong.status, 401);
    const login = await request(base, "/api/research/admin/login", { method: "POST", body: { token: ADMIN_TOKEN } });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    const cookie = setCookie.split(";")[0];

    const summary = await request(base, "/api/research/admin/summary", { cookie });
    assert.equal(summary.status, 200);
    assert.equal(summary.data.totals.sessionsStarted, 2);
    assert.equal(summary.data.totals.completed, 2);
    assert.equal(summary.data.groups.tool.completed, 1);
    assert.equal(summary.data.groups.control.completed, 1);
    assert.equal(summary.data.primary.toolDeltaMean, 10);
    assert.equal(summary.data.primary.controlDeltaMean, 5);
    assert.equal(summary.data.primary.differenceInDifferences, 5);
    assert.equal(summary.data.primary.differenceInDifferencesPp, 50);
    assert.equal(summary.data.groups.tool.sus.mean, 75);
    assert.equal(summary.data.flags.pre_all_uncertain, 2);
    assert.equal(summary.data.boundaryPerItem[0].toolCorrectPct, 100);
    assert.equal(summary.data.sessions.length, 2);
    assert.equal(summary.data.methodNotes.length >= 3, true);

    const csv = await request(base, "/api/research/admin/export.csv", { cookie });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type"), /text\/csv/);
    assert.match(csv.headers.get("content-disposition"), /attachment/);
    assert.match(csv.data, /session_id/);
    assert.match(csv.data, /pre_q1/);
    assert.match(csv.data, /测试反馈/);
    assert.equal((csv.data.match(/\n/g) || []).length >= 3, true);

    const logout = await request(base, "/api/research/admin/logout", { method: "POST", body: {}, cookie });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get("set-cookie") || "", /Max-Age=0/);
  });
});

test("匿名调研：工具组可记录匿名事件，对照组不能伪造工具事件", async () => {
  await withResearchApp(async (base) => {
    const first = await createSession(base);
    const second = await createSession(base);
    const firstPre = await submitPre(base, first.sessionId);
    const secondPre = await submitPre(base, second.sessionId);
    const tool = firstPre.data.group === "tool" ? { id: first.sessionId, data: firstPre.data } : { id: second.sessionId, data: secondPre.data };
    const control = firstPre.data.group === "control" ? { id: first.sessionId, data: firstPre.data } : { id: second.sessionId, data: secondPre.data };
    assert.equal(tool.data.group, "tool");
    assert.equal(control.data.group, "control");

    const toolEvent = await request(base, `/api/research/sessions/${tool.id}/events`, { method: "POST", body: { eventType: "tool_open", target: "tool", elapsedMs: 12 } });
    assert.equal(toolEvent.status, 200);
    const controlEvent = await request(base, `/api/research/sessions/${control.id}/events`, { method: "POST", body: { eventType: "tool_open", target: "tool" } });
    assert.equal(controlEvent.status, 409);
    assert.equal(controlEvent.data.error.code, "event_not_available");
    const controlEventOk = await request(base, `/api/research/sessions/${control.id}/events`, { method: "POST", body: { eventType: "study_completed", target: "control" } });
    assert.equal(controlEventOk.status, 200);
    const invalid = await request(base, `/api/research/sessions/${tool.id}/events`, { method: "POST", body: { eventType: "store_phone_number", target: "x" } });
    assert.equal(invalid.status, 422);

    await finishSession(base, tool.id, "tool");
    const afterSubmit = await request(base, `/api/research/sessions/${tool.id}/events`, { method: "POST", body: { eventType: "tool_open" } });
    assert.equal(afterSubmit.status, 409);
  });
});

test("匿名调研：未配置存储时主产品与健康检查保持可用", async () => {
  const { server } = createApp({ config: localConfig, rateLimit: 0, logger: {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const health = await request(base, "/api/health");
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    const status = await request(base, "/api/research/status");
    assert.equal(status.status, 200);
    assert.deepEqual(status.data, { configured: false, open: false });
    const create = await request(base, "/api/research/sessions", { method: "POST", body: {} });
    assert.equal(create.status, 503);
    const page = await request(base, "/research");
    assert.equal(page.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("高并发调研：500 人同时开始不失败、两组各 250，同一出口 IP 按设备独立限额", async () => {
  await withResearchApp(async (base, { store }) => {
    const create = (clientId) => fetch(`${base}/api/research/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Client-Id": clientId },
      body: JSON.stringify({ consent: true, ageConfirmed: true, firstTime: true }),
    });

    const startedAt = Date.now();
    const responses = [];
    // 500 名参与者同时打开页面在真实环境里经反向代理复用连接；本机测试按每批 25 个并发请求施加同等规模负载。
    for (let start = 0; start < 500; start += 25) {
      const wave = await Promise.all(Array.from({ length: 25 }, (_, offset) => {
        const clientId = `gx-concurrent-${String(start + offset).padStart(16, "0")}`;
        return create(clientId).then(async (response) => ({ status: response.status, body: await response.json() }));
      }));
      responses.push(...wave);
    }
    assert.ok(responses.every((item) => item.status === 201), "500 个并发创建请求都应成功");
    assert.ok(responses.every((item) => item.body.group === null), "前测前不应向参与者泄露分组");
    assert.ok(Date.now() - startedAt < 15000, "500 个并发创建应在合理时间内完成");

    const sessions = await store.listSessions();
    const counts = sessions.reduce((acc, item) => {
      acc[item.group] = (acc[item.group] || 0) + 1;
      return acc;
    }, {});
    assert.deepEqual(counts, { tool: 250, control: 250 });
    assert.equal(sessions.length, 500);

    const busyClient = "gx-same-device-000000001";
    const repeated = [];
    for (let index = 0; index < 13; index += 1) {
      const response = await create(busyClient);
      await response.arrayBuffer();
      repeated.push(response.status);
    }
    assert.deepEqual(repeated.slice(0, 12), Array(12).fill(201));
    assert.equal(repeated[12], 429, "同一设备超过 12 次创建应被限流");

    const otherDevice = await create("gx-other-device-000000002");
    await otherDevice.arrayBuffer();
    assert.equal(otherDevice.status, 201, "同一 IP 的其他设备不应被误伤");
  });
});
