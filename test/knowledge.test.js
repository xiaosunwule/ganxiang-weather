import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createApp } from "../server.js";
import { buildDocuments } from "../lib/retrieval.js";
import {
  createKnowledgeService,
  extractHtmlPage,
  fetchSource,
} from "../lib/knowledge/service.js";
import { createMemoryKnowledgeStore } from "../lib/knowledge/store.js";
import { createMemoryResearchStore } from "../lib/research/store.js";
import { createResearchService } from "../lib/research/service.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readData = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", name), "utf8"));
function makeData() {
  return {
    hazards: readData("hazards.json"),
    cities: readData("cities.json"),
    faqs: readData("faqs.json"),
    sources: readData("sources.json"),
  };
}

function htmlPage(title, paragraphs) {
  return `<html><head><meta charset="utf-8"><title>${title}</title><style>.x{display:none}</style></head><body><main><h1>${title}</h1>${paragraphs.map((item) => `<p>${item}</p>`).join("")}</main><script>alert('not content')</script></body></html>`;
}

function pageFor(url, revision = "A") {
  return htmlPage("暴雨红色预警及防御指南", [
    `版本 ${revision}，发布机构：中国气象局。`,
    "暴雨红色预警期间应停止集会、停课、停业，人员留在安全场所。",
    "不要前往低洼地带、地下空间和河道附近，遇到险情及时拨打 110 或 119。",
  ]);
}

function localConfig() {
  return { enabled: false, apiKey: "", baseUrl: "", model: "", timeoutMs: 5000 };
}

async function request(base, pathname, { method = "GET", body, cookie, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (body !== undefined) requestHeaders["Content-Type"] = "application/json";
  if (cookie) requestHeaders.Cookie = cookie;
  const response = await fetch(base + pathname, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* text or empty body */ }
  return { status: response.status, headers: response.headers, data };
}

test("来源检查：白名单抓取、HTML 提取与页面变化判断为待审核", async () => {
  const extracted = extractHtmlPage(
    Buffer.from("<html><head><title>暴雨 &amp; 预警</title><script>bad()</script></head><body><nav>导航</nav><main><p>正文一</p><p>正文二</p></main></body></html>"),
    "text/html; charset=utf-8",
    "https://www.cma.gov.cn/guide.html"
  );
  assert.equal(extracted.title, "暴雨 & 预警");
  assert.match(extracted.text, /正文一/);
  assert.match(extracted.text, /正文二/);
  assert.doesNotMatch(extracted.text, /bad\(\)/);

  const source = "https://www.cma.gov.cn/guide.html";
  await assert.rejects(
    () => fetchSource(source, {
      fetchImpl: async () => new Response(null, { status: 302, headers: { Location: "https://attacker.example/steal" } }),
      allowedHosts: new Set(["www.cma.gov.cn"]),
    }),
    (error) => error.code === "host_not_allowed"
  );
  await assert.rejects(
    () => fetchSource(source, {
      fetchImpl: async () => new Response("unavailable", { status: 503 }),
      allowedHosts: new Set(["www.cma.gov.cn"]),
    }),
    (error) => error.code === "http_status" && error.httpStatus === 503
  );
  await assert.rejects(
    () => fetchSource(source, {
      maxBytes: 64,
      fetchImpl: async () => new Response(htmlPage("超长文件", ["很长的内容".repeat(60)])),
      allowedHosts: new Set(["www.cma.gov.cn"]),
    }),
    (error) => error.code === "too_large"
  );
});

test("知识热更新：检查不改线上，审核发布后版本/来源/检索与持久化同步，忽略不发布", async () => {
  const data = makeData();
  const target = data.sources.find((source) => source.id === "cma-interview-2025");
  assert.ok(target);
  const pages = new Map();
  const fetchImpl = async (url) => new Response(pages.get(url) || pageFor(url, "A"), {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
  let tick = 0;
  const now = () => new Date(Date.UTC(2027, 0, 2, 4, 0, tick++ * 5));
  const store = createMemoryKnowledgeStore();
  const published = [];
  const service = createKnowledgeService({ data, store, fetchImpl, now, logger: {} });
  await service.init();
  service.setOnPublish((next) => published.push(next));
  assert.equal(service.getRuntimeData().sources.length, 40);
  assert.equal(service.getMeta().version, service.baseVersion);
  assert.equal(service.getMeta().counts.unverified, 40);

  const baseline = await service.runCheck({ trigger: "manual", by: "admin" });
  assert.equal(baseline.total, 40);
  assert.equal(baseline.checked, 40);
  assert.equal(baseline.baseline, 40);
  assert.equal(baseline.changed, 0);
  assert.equal(baseline.failed, 0);
  assert.equal(service.getRuntimeData().knowledge.pendingCount, 0);
  assert.equal(service.getRuntimeData().sources.find((source) => source.id === target.id).checkStatus, "unchanged");
  assert.equal(published.length, 0);

  pages.set(target.url, pageFor(target.url, "B"));
  const changed = await service.runCheck({ trigger: "manual", by: "admin" });
  assert.equal(changed.changed, 1);
  assert.equal(changed.pendingTotal, 1);
  // 发现变化只进入待审核队列，不能静默改动在线内容。
  assert.equal(service.getRuntimeData().sources.find((source) => source.id === target.id).title, target.title);
  assert.equal(service.getRuntimeData().knowledge.version, service.baseVersion);
  assert.equal(service.getRuntimeData().knowledge.pendingCount, 1);
  const overview = await service.overview();
  assert.equal(overview.running, false);
  assert.equal(overview.pending.length, 1);
  const pending = overview.pending[0];
  assert.equal(pending.sourceId, target.id);
  assert.ok(pending.diff.includes("版本 B"));
  assert.ok(pending.newExcerpt.includes("暴雨红色预警"));
  assert.ok(pending.linked.hazards + pending.linked.faqs > 0);

  await assert.rejects(
    () => service.approve(target.id, { title: target.title, publisher: target.publisher, date: "不是日期", type: target.type, usage: target.usage }),
    (error) => error.code === "invalid_date"
  );
  const fields = {
    title: "新华访谈｜如何识别气象预警信号？（核对版）",
    publisher: target.publisher,
    date: "2027-01-02",
    type: target.type,
    usage: `${target.usage}；已核对新增的停课停业避险说明`,
    note: "人工核对原页面后更新标题与用途。",
  };
  const approved = await service.approve(target.id, fields, { by: "admin" });
  assert.match(approved.release.version, /^2027\.01\.02\.\d+$/);
  assert.equal(approved.source.title, fields.title);
  assert.equal(approved.source.verifiedAt, approved.release.publishedAt);
  assert.equal(approved.source.reviewNote, fields.note);
  assert.equal(approved.source.sourceRevision, approved.release.version);
  assert.equal(approved.source.checkStatus, "unchanged");
  assert.equal(service.getMeta().pendingCount, 0);
  assert.equal(service.getMeta().approvedSourceCount, 1);
  assert.equal(service.getMeta().version, approved.release.version);
  assert.equal(published.length, 1);
  assert.equal(published[0].sources.find((source) => source.id === target.id).title, fields.title);
  const docs = buildDocuments({ hazards: data.hazards, faqs: data.faqs, sources: published[0].sources });
  const linkedDoc = docs.find((doc) => doc.sourceRefs?.includes(target.id));
  assert.ok(linkedDoc);
  assert.match(linkedDoc.text, new RegExp(`来源核对更新（${approved.release.version.replaceAll(".", "\\.")}）：${fields.note}`));

  // 模拟服务重启：同一存储读回已发布覆盖层和版本。
  const restarted = createKnowledgeService({ data, store, fetchImpl, now, logger: {} });
  await restarted.init();
  assert.equal(restarted.getMeta().version, approved.release.version);
  assert.equal(restarted.getRuntimeData().sources.find((source) => source.id === target.id).title, fields.title);
  assert.equal(restarted.getRuntimeData().knowledge.approvedSourceCount, 1);

  // 再次变化后选择忽略：更新比对基线，不创建新版本，也不改动线上标题。
  pages.set(target.url, pageFor(target.url, "C"));
  const secondChange = await restarted.runCheck({ trigger: "manual", by: "admin" });
  assert.equal(secondChange.changed, 1);
  const rejected = await restarted.reject(target.id, { note: "版式调整，暂不采用。" }, { by: "admin" });
  assert.equal(rejected.knowledge.pendingCount, 0);
  assert.equal(rejected.knowledge.version, approved.release.version);
  assert.equal(restarted.getRuntimeData().sources.find((source) => source.id === target.id).title, fields.title);
  const afterReject = await restarted.overview();
  assert.equal(afterReject.pending.length, 0);
  assert.equal(afterReject.sources.find((source) => source.id === target.id).status, "ignored");
  const stable = await restarted.runCheck({ trigger: "manual", by: "admin" });
  assert.equal(stable.changed, 0);
  const releases = await store.listReleases(20);
  assert.equal(releases.length, 1);
  assert.equal(releases[0].version, approved.release.version);
});

test("来源检查的失败保留线上内容；检查进行中拒绝并发检查和审核", async () => {
  const data = makeData();
  const target = data.sources[0];
  let mode = "ok";
  const failingFetch = async (url) => {
    if (mode === "http") return new Response("官网维护中", { status: 503 });
    return new Response(pageFor(url, "A"), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
  };
  const service = createKnowledgeService({ data, store: createMemoryKnowledgeStore(), fetchImpl: failingFetch, logger: {} });
  await service.init();
  await service.runCheck({ sourceIds: [target.id] });
  const versionBefore = service.getVersion();
  mode = "http";
  const failed = await service.runCheck({ sourceIds: [target.id] });
  assert.equal(failed.failed, 1);
  assert.equal(service.getRuntimeData().sources.find((source) => source.id === target.id).checkStatus, "error");
  assert.match(service.getRuntimeData().sources.find((source) => source.id === target.id).lastCheckError, /503/);
  assert.equal(service.getVersion(), versionBefore);

  let releaseFetch;
  const gate = new Promise((resolve) => { releaseFetch = resolve; });
  let started;
  const fetchStarted = new Promise((resolve) => { started = resolve; });
  const slowService = createKnowledgeService({
    data,
    store: createMemoryKnowledgeStore(),
    logger: {},
    fetchImpl: async (url) => {
      started();
      await gate;
      return new Response(pageFor(url, "A"), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    },
  });
  await slowService.init();
  const first = slowService.startCheck({ sourceIds: [target.id] });
  await fetchStarted;
  assert.equal(first.started, true);
  assert.equal(slowService.startCheck({ sourceIds: [target.id] }).started, false);
  await assert.rejects(() => slowService.runCheck({ sourceIds: [target.id] }), (error) => error.code === "check_running");
  await assert.rejects(() => slowService.approve(target.id, {}), (error) => error.code === "check_running" && error.status === 409);
  await assert.rejects(() => slowService.reject(target.id, {}), (error) => error.code === "check_running" && error.status === 409);
  releaseFetch();
  await slowService.whenIdle();
  const overview = await slowService.overview();
  assert.equal(overview.running, false);
  assert.equal(overview.lastRun.checked, 1);
});

test("知识更新接口：管理鉴权、检查队列、审核发布后 catalog/问答立即生效", async () => {
  const data = makeData();
  const target = data.sources.find((source) => source.id === "cma-interview-2025");
  const second = data.sources.find((source) => source.id === "cma-rainstorm-guide");
  const pages = new Map();
  let failingUrl = null;
  const fetchImpl = async (url) => {
    if (url === failingUrl) return new Response("temporarily unavailable", { status: 503 });
    return new Response(pages.get(url) || pageFor(url, "A"), {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  };
  const knowledgeStore = createMemoryKnowledgeStore();
  const knowledgeService = createKnowledgeService({ data, store: knowledgeStore, fetchImpl, logger: {}, now: () => new Date("2027-01-03T06:00:00.000Z") });
  await knowledgeService.init();
  const researchService = createResearchService({
    store: createMemoryResearchStore(),
    adminToken: "knowledge-test-admin-token-0123456789",
    open: false,
    logger: {},
  });
  await researchService.init();
  const { server } = createApp({ config: localConfig(), rateLimit: 0, logger: {}, researchService, knowledgeService });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", 2048, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const oldCronToken = process.env.KNOWLEDGE_CRON_TOKEN;
  try {
    const status = await request(base, "/api/knowledge/status");
    assert.equal(status.status, 200);
    assert.equal(status.data.version, knowledgeService.baseVersion);
    assert.equal(status.data.sourceCount, 40);
    assert.equal((await request(base, "/api/knowledge/admin/overview")).status, 401);
    assert.equal((await request(base, "/api/knowledge/admin/check", { method: "POST", body: {} })).status, 401);
    assert.equal((await request(base, "/api/knowledge/cron/check", { method: "POST", headers: { Authorization: "Bearer wrong-token-0123456789" } })).status, 401);

    const login = await request(base, "/api/research/admin/login", {
      method: "POST",
      body: { token: "knowledge-test-admin-token-0123456789" },
    });
    assert.equal(login.status, 200);
    const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
    const check = await request(base, "/api/knowledge/admin/check", { method: "POST", cookie, body: {} });
    assert.equal(check.status, 202);
    assert.equal(check.data.started || check.data.running, true);
    await knowledgeService.whenIdle();
    let overview = await request(base, "/api/knowledge/admin/overview", { cookie });
    assert.equal(overview.status, 200);
    assert.equal(overview.data.pending.length, 0);
    assert.equal(overview.data.lastRun.checked, 40);
    assert.equal(overview.data.counts.normal, 40);
    let liveCatalog = await (await fetch(`${base}/api/catalog`)).json();
    assert.equal(liveCatalog.knowledge.counts.normal, 40);
    assert.equal(liveCatalog.sources.find((item) => item.id === target.id).checkStatus, "unchanged");
    assert.equal(liveCatalog.knowledge.pendingCount, 0);

    pages.set(target.url, pageFor(target.url, "B"));
    const cron = await request(base, "/api/knowledge/cron/check", {
      method: "POST",
      headers: { Authorization: "Bearer knowledge-test-admin-token-0123456789" },
    });
    assert.equal(cron.status, 202);
    await knowledgeService.whenIdle();
    overview = await request(base, "/api/knowledge/admin/overview", { cookie });
    assert.equal(overview.data.pending.length, 1);
    assert.equal(overview.data.pending[0].sourceId, target.id);
    liveCatalog = await (await fetch(`${base}/api/catalog`)).json();
    assert.equal(liveCatalog.knowledge.pendingCount, 1);
    assert.equal(liveCatalog.sources.find((item) => item.id === target.id).checkStatus, "pending");
    assert.equal(liveCatalog.sources.find((item) => item.id === target.id).title, target.title);

    const note = "已比对官网新增的避险说明。";
    const approval = await request(base, `/api/knowledge/admin/pending/${target.id}/approve`, {
      method: "POST",
      cookie,
      body: {
        title: "新华访谈｜如何识别气象预警信号？（已核对）",
        publisher: target.publisher,
        date: "2027-01-03",
        type: target.type,
        usage: `${target.usage}；已核对新增避险说明`,
        note,
      },
    });
    assert.equal(approval.status, 200);
    assert.match(approval.data.message, /线上知识库已热更新/);
    assert.equal(approval.data.knowledge.version, "2027.01.03.1");
    assert.equal(approval.data.source.title, "新华访谈｜如何识别气象预警信号？（已核对）");

    const catalogResponse = await fetch(`${base}/api/catalog`);
    const catalog = await catalogResponse.json();
    assert.equal(catalog.knowledge.version, "2027.01.03.1");
    assert.equal(catalog.knowledge.approvedSourceCount, 1);
    const source = catalog.sources.find((item) => item.id === target.id);
    assert.equal(source.title, "新华访谈｜如何识别气象预警信号？（已核对）");
    assert.equal(source.verifiedAt, "2027-01-03T06:00:00.000Z");
    assert.equal(source.reviewNote, note);
    assert.equal(source.sourceRevision, "2027.01.03.1");
    assert.equal(catalog.knowledge.pendingCount, 0);

    const ask = await request(base, "/api/ask", {
      method: "POST",
      body: { question: "暴雨红色预警怎么办？", city: "nanchang", history: [] },
    });
    assert.equal(ask.status, 200);
    assert.ok(ask.data.citations.some((citation) => citation.id === target.id && citation.reviewNote === note));
    assert.match(ask.data.answer.notice, /来源核对更新（2027\.01\.03\.1）/);
    assert.ok(ask.data.answer.notice.includes(note));
    const health = await request(base, "/api/health");
    assert.equal(health.data.sources.version, "2027.01.03.1");
    assert.equal(health.data.sources.lastCheckedAt, "2027-01-03T06:00:00.000Z");
    assert.notEqual(catalogResponse.headers.get("etag"), null);

    const releases = await knowledgeStore.listReleases();
    assert.equal(releases.length, 1);
    assert.equal(releases[0].version, "2027.01.03.1");
    assert.equal(releases[0].publishedBy, "admin");
    assert.equal(releases[0].changes.sourceId, target.id);
    assert.equal((await request(base, `/api/knowledge/admin/pending/${target.id}/approve`, { method: "POST", cookie, body: {} })).status, 404);

    pages.set(target.url, pageFor(target.url, "C"));
    const changedAgain = await request(base, "/api/knowledge/admin/check", { method: "POST", cookie, body: { sourceId: target.id } });
    assert.equal(changedAgain.status, 202);
    await knowledgeService.whenIdle();
    const rejected = await request(base, `/api/knowledge/admin/pending/${target.id}/reject`, { method: "POST", cookie, body: { note: "保持不变" } });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.data.knowledge.version, "2027.01.03.1");
    liveCatalog = await (await fetch(`${base}/api/catalog`)).json();
    assert.equal(liveCatalog.knowledge.version, "2027.01.03.1");
    assert.equal(liveCatalog.knowledge.pendingCount, 0);
    assert.equal(liveCatalog.knowledge.counts.ignored, 1);
    assert.equal(liveCatalog.sources.find((item) => item.id === target.id).checkStatus, "ignored");
    assert.equal(liveCatalog.sources.find((item) => item.id === target.id).title, "新华访谈｜如何识别气象预警信号？（已核对）");

    failingUrl = second.url;
    const failedCheck = await request(base, "/api/knowledge/admin/check", { method: "POST", cookie, body: { sourceId: second.id } });
    assert.equal(failedCheck.status, 202);
    await knowledgeService.whenIdle();
    liveCatalog = await (await fetch(`${base}/api/catalog`)).json();
    assert.equal(liveCatalog.sources.find((item) => item.id === second.id).checkStatus, "error");
    assert.equal(liveCatalog.sources.find((item) => item.id === second.id).title, second.title);
    assert.equal(liveCatalog.knowledge.counts.error, 1);
    assert.equal(liveCatalog.knowledge.version, "2027.01.03.1");
    assert.equal(liveCatalog.knowledge.pendingCount, 0);
  } finally {
    if (oldCronToken === undefined) delete process.env.KNOWLEDGE_CRON_TOKEN;
    else process.env.KNOWLEDGE_CRON_TOKEN = oldCronToken;
    await new Promise((resolve) => server.close(resolve));
    await researchService.close();
    await knowledgeService.close();
  }
});
