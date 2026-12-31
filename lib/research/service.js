import crypto from "node:crypto";

import { summarizeResearch, buildResearchCsv } from "./analysis.js";

const CHOICES = ["A", "B", "C", "D", "E"];
const BOUNDARY_CHOICES = ["T", "F", "U"];
const KNOWLEDGE_IDS = Array.from({ length: 10 }, (_, index) => `q${index + 1}`);
const BOUNDARY_IDS = Array.from({ length: 4 }, (_, index) => `b${index + 1}`);
const ADMIN_COOKIE = "gxw_research_admin";
const ADMIN_TTL_MS = 8 * 60 * 60 * 1000;
const EVENT_LIMIT_PER_SESSION = 300;
const CONFIG_CACHE_MS = Number(process.env.RESEARCH_CONFIG_CACHE_MS) || 60000;

const EVENT_TYPES = new Set([
  "tool_open",
  "tool_link_clicked",
  "control_material_viewed",
  "study_completed",
  "question_submitted",
  "answer_rendered",
  "citation_opened",
  "source_link_opened",
  "answer_copied",
  "family_copied",
  "action_card_opened",
  "action_card_role_changed",
  "action_card_copied",
  "action_card_downloaded",
  "print_called",
]);
const TOOL_ONLY_EVENTS = new Set([
  "tool_open",
  "tool_link_clicked",
  "question_submitted",
  "answer_rendered",
  "citation_opened",
  "source_link_opened",
  "answer_copied",
  "family_copied",
  "action_card_opened",
  "action_card_role_changed",
  "action_card_copied",
  "action_card_downloaded",
  "print_called",
]);

export class ResearchError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "ResearchError";
    this.status = status;
    this.code = code;
  }
}

const clone = (value) => structuredClone(value);

/** 按已有两组人数平衡分配；人数相等时等概率随机。 */
export function chooseBalancedGroup(counts = {}, randomInt = crypto.randomInt) {
  const tool = Number(counts.tool) || 0;
  const control = Number(counts.control) || 0;
  if (tool === control) return randomInt(2) === 0 ? "tool" : "control";
  return tool < control ? "tool" : "control";
}

function stripAnswers(node) {
  if (Array.isArray(node)) return node.map(stripAnswers);
  if (!node || typeof node !== "object") return node;
  const output = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "correct") continue;
    output[key] = stripAnswers(value);
  }
  return output;
}

function publicBlueprint(blueprint, group = null) {
  const safe = stripAnswers(clone(blueprint));
  const study = safe.study || {};
  delete safe.study;
  if (group === "tool") safe.study = { tool: study.tool };
  else if (group === "control") safe.study = { control: study.control };
  return safe;
}

function normalizeChoice(value, allowed) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  if (allowed.includes(raw)) return raw;
  const upper = raw.toUpperCase();
  return allowed.includes(upper) ? upper : null;
}

function normalizeInteger(value, min, max) {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) return null;
  return num;
}

function safeElapsed(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.min(24 * 60 * 60 * 1000, Math.round(num));
}

function sanitizeTimings(value, ids) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result = {};
  for (const id of ids) {
    const elapsed = safeElapsed(value[id]);
    if (elapsed !== null) result[id] = elapsed;
  }
  return result;
}

function countCorrect(items, answers) {
  return items.reduce((score, item) => score + (answers[item.id] === item.correct ? 1 : 0), 0);
}

function secondsBetween(from, to) {
  const start = Date.parse(from || "");
  const end = Date.parse(to || "");
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.round((end - start) / 1000));
}

function isAllSame(values) {
  return values.length > 1 && values.every((value) => value === values[0]);
}

function studyMaterial(blueprint, session) {
  const group = session.group;
  const material = clone(blueprint.study?.[group] || {});
  return {
    ...material,
    group,
    toolLink: group === "tool" ? `/?research_session=${encodeURIComponent(session.sessionId)}` : null,
  };
}

export function createResearchService({ store, adminToken = "", open = true, now = () => new Date(), logger = {} } = {}) {
  if (!store) throw new Error("research store is required");
  const adminEnabled = typeof adminToken === "string" && adminToken.length >= 16;
  const hmacKey = adminEnabled ? crypto.createHash("sha256").update(adminToken).digest() : null;
  const eventCounts = new Map();
  let configCache = null;
  let configCacheAt = 0;

  async function init() {
    await store.init();
  }

  async function loadConfig() {
    if (configCache?.data && configCacheAt && Date.now() - configCacheAt < CONFIG_CACHE_MS) return configCache;
    const config = await store.getConfig();
    if (!config?.data) {
      throw new ResearchError(503, "research_not_configured", "匿名调研尚未配置，请稍后再试。");
    }
    configCache = config;
    configCacheAt = Date.now();
    return config;
  }

  function view(session, blueprint) {
    const stage = session.data?.stage || "pre";
    const showGroup = stage !== "pre";
    return {
      sessionId: session.sessionId,
      stage,
      completed: stage === "submitted" || session.status === "completed",
      group: showGroup ? session.group : null,
      material: stage === "task" ? studyMaterial(blueprint, session) : null,
      blueprint: publicBlueprint(blueprint, stage === "task" ? session.group : null),
    };
  }

  async function getStatus() {
    const config = await store.getConfig();
    if (!config?.data) return { configured: false, open: false };
    return {
      configured: true,
      open: Boolean(open),
      version: config.version,
      title: config.data.title,
      estimatedMinutes: config.data.estimatedMinutes,
      blueprint: publicBlueprint(config.data),
    };
  }

  async function createSession(body = {}) {
    const config = await loadConfig();
    if (!open) throw new ResearchError(403, "research_closed", "本期匿名调研已结束，感谢关注。");
    if (body.consent !== true || body.ageConfirmed !== true) {
      throw new ResearchError(422, "consent_required", "请先阅读知情同意，并确认已年满 18 周岁。");
    }
    if (body.firstTime !== true) {
      throw new ResearchError(422, "not_eligible", "本期正式调研只纳入首次使用赣象卫士的用户。");
    }
    const sessionId = crypto.randomUUID();
    const timestamp = now().toISOString();
    const sessionData = {
        stage: "pre",
        createdAt: timestamp,
        consentAt: timestamp,
        ageConfirmed: true,
        firstTime: true,
    };
    const session = typeof store.createBalancedSession === "function"
      ? await store.createBalancedSession({ sessionId, configVersion: config.version, data: sessionData, chooseGroup: chooseBalancedGroup })
      : await store.createSession({
        sessionId,
        group: chooseBalancedGroup(Object.fromEntries((await store.listSessions()).reduce((entries, item) => {
          entries.set(item.group, (entries.get(item.group) || 0) + 1);
          return entries;
        }, new Map()))),
        configVersion: config.version,
        data: sessionData,
      });
    logger.info?.(`[research] session created group=${session.group}`);
    return view(session, config.data);
  }

  async function getSessionView(sessionId) {
    const config = await loadConfig();
    const session = await store.getSession(sessionId);
    if (!session) throw new ResearchError(404, "session_not_found", "没有找到这次调研记录，可能链接已失效。");
    return view(session, config.data);
  }

  async function requireSession(sessionId) {
    const session = await store.getSession(sessionId);
    if (!session) throw new ResearchError(404, "session_not_found", "没有找到这次调研记录，可能链接已失效。");
    return session;
  }

  async function getBlueprintAndSession(sessionId) {
    const { data: blueprint, version } = await loadConfig();
    const session = await requireSession(sessionId);
    return { blueprint, version, session };
  }

  async function submitPre(sessionId, body = {}) {
    const { blueprint, session } = await getBlueprintAndSession(sessionId);
    if (session.data?.stage !== "pre") throw new ResearchError(409, "invalid_stage", "前测已经提交过了。");
    const items = blueprint.knowledge.items;
    const answers = {};
    for (const item of items) {
      const choice = normalizeChoice(body.answers?.[item.id], CHOICES);
      if (!choice) throw new ResearchError(422, "incomplete_pre", "请完成前测的全部 10 道题。");
      answers[item.id] = choice;
    }
    const attention = blueprint.attention?.pre;
    const attentionChoice = normalizeChoice(body.attentionPre, Object.keys(attention?.options || {}));
    if (!attentionChoice) throw new ResearchError(422, "incomplete_pre_attention", "请完成前测最后的阅读检查题。");
    const timestamp = now().toISOString();
    const preScore = countCorrect(items, answers);
    const updated = await store.updateSessionData(sessionId, {
      preAnswers: answers,
      preAttention: attentionChoice,
      preTimings: sanitizeTimings(body.timings, [...KNOWLEDGE_IDS, attention.id]),
      preScore,
      preAccuracy: Math.round(preScore * 10),
      preSubmittedAt: timestamp,
      stage: "task",
    });
    return view(updated, blueprint);
  }

  async function completeTask(sessionId) {
    const { blueprint, session } = await getBlueprintAndSession(sessionId);
    if (session.data?.stage !== "task") throw new ResearchError(409, "invalid_stage", "当前阶段不能提交使用任务。");
    const timestamp = now().toISOString();
    const updated = await store.updateSessionData(sessionId, {
      taskCompletedAt: timestamp,
      taskSeconds: secondsBetween(session.data.preSubmittedAt, timestamp),
      postStartedAt: timestamp,
      stage: "post",
    });
    return view(updated, blueprint);
  }

  async function submitPost(sessionId, body = {}) {
    const { blueprint, session } = await getBlueprintAndSession(sessionId);
    if (session.data?.stage !== "post") throw new ResearchError(409, "invalid_stage", "当前阶段不能提交后测。");
    const items = blueprint.knowledge.items;
    const answers = {};
    for (const item of items) {
      const choice = normalizeChoice(body.answers?.[item.id], CHOICES);
      if (!choice) throw new ResearchError(422, "incomplete_post", "请完成后测的全部 10 道题。");
      answers[item.id] = choice;
    }
    const timestamp = now().toISOString();
    const postScore = countCorrect(items, answers);
    const updated = await store.updateSessionData(sessionId, {
      postAnswers: answers,
      postTimings: sanitizeTimings(body.timings, KNOWLEDGE_IDS),
      postScore,
      postAccuracy: Math.round(postScore * 10),
      postSubmittedAt: timestamp,
      postSeconds: secondsBetween(session.data.postStartedAt, timestamp),
      stage: "experience",
    });
    return view(updated, blueprint);
  }

  async function submitFinal(sessionId, body = {}) {
    const { blueprint, session } = await getBlueprintAndSession(sessionId);
    if (session.data?.stage !== "experience") {
      throw new ResearchError(409, "invalid_stage", "当前阶段不能提交体验问卷，或已经提交过了。");
    }
    const boundary = {};
    for (const item of blueprint.boundary.items) {
      const choice = normalizeChoice(body.boundary?.[item.id], BOUNDARY_CHOICES);
      if (!choice) throw new ResearchError(422, "incomplete_boundary", "请完成全部 4 道来源与边界判断题。");
      boundary[item.id] = choice;
    }
    const sus = Array.isArray(body.sus) ? body.sus.map((value) => normalizeInteger(value, 1, 5)) : [];
    if (sus.length !== 10 || sus.some((value) => value === null)) {
      throw new ResearchError(422, "incomplete_sus", "请完成全部 10 道系统可用性评价题。");
    }
    const trust = Array.isArray(body.trust) ? body.trust.map((value) => normalizeInteger(value, 1, 5)) : [];
    if (trust.length !== 3 || trust.some((value) => value === null)) {
      throw new ResearchError(422, "incomplete_trust", "请完成全部 3 道信任度评价题。");
    }
    const shareWillingness = normalizeInteger(body.shareWillingness, 1, 5);
    if (shareWillingness === null) throw new ResearchError(422, "incomplete_share", "请选择你的转发意愿。");
    const postAttention = normalizeChoice(body.attentionPost, Object.keys(blueprint.attention?.post?.options || {}));
    if (!postAttention) throw new ResearchError(422, "incomplete_attention_post", "请完成最后的阅读检查题。");

    const background = {};
    for (const field of blueprint.background.fields) {
      const raw = body.background?.[field.id];
      const value = typeof raw === "string" ? raw.trim() : "";
      if (!value && field.required) throw new ResearchError(422, "incomplete_background", `请完成“${field.label}”。`);
      if (value && !field.options.includes(value)) throw new ResearchError(422, "invalid_background", "背景信息包含无效选项，请重新选择。");
      background[field.id] = value || null;
    }
    const openFeedback = typeof body.openFeedback === "string" ? body.openFeedback.trim().slice(0, 800) : "";
    const timestamp = now().toISOString();
    const boundaryScore = blueprint.boundary.items.reduce((score, item) => {
      const expected = item.correct ? "T" : "F";
      return score + (boundary[item.id] === expected ? 1 : 0);
    }, 0);
    const susScore = sus.reduce((total, value, index) => total + (index % 2 === 0 ? value - 1 : 5 - value), 0) * 2.5;
    const trustMean = Math.round((trust.reduce((sum, value) => sum + value, 0) / trust.length) * 100) / 100;
    const pre = session.data.preAnswers || {};
    const post = session.data.postAnswers || {};
    const preSeconds = secondsBetween(session.data.createdAt, session.data.preSubmittedAt);
    const postSeconds = secondsBetween(session.data.postStartedAt || session.data.taskCompletedAt, session.data.postSubmittedAt);
    const totalSeconds = secondsBetween(session.data.createdAt, timestamp);
    const flags = [];
    if (session.data.preAttention !== blueprint.attention.pre.correct) flags.push("attention_pre_failed");
    if (postAttention !== blueprint.attention.post.correct) flags.push("attention_post_failed");
    if (isAllSame(Object.values(pre))) flags.push("pre_straightline");
    if (isAllSame(Object.values(post))) flags.push("post_straightline");
    if (Object.values(pre).every((value) => value === "E")) flags.push("pre_all_uncertain");
    if (isAllSame(sus)) flags.push("sus_straightline");
    if (preSeconds !== null && preSeconds < 45) flags.push("pre_under_45s");
    if (postSeconds !== null && postSeconds < 45) flags.push("post_under_45s");
    if (session.data.taskSeconds !== null && session.data.taskSeconds !== undefined && session.data.taskSeconds < 30) flags.push("study_under_30s");
    if (totalSeconds !== null && totalSeconds < 300) flags.push("total_under_5min");
    const updated = await store.updateSessionData(
      sessionId,
      {
        stage: "submitted",
        boundaryAnswers: boundary,
        boundaryScore,
        susAnswers: sus,
        susScore,
        trustAnswers: trust,
        trustMean,
        shareWillingness,
        attentionPost: postAttention,
        attentionPostCorrect: postAttention === blueprint.attention.post.correct,
        background,
        openFeedback,
        flags,
        preSeconds,
        postSeconds,
        totalSeconds,
        submittedAt: timestamp,
      },
      { status: "completed", submittedAt: timestamp },
    );
    eventCounts.delete(sessionId);
    logger.info?.(`[research] session submitted group=${session.group}`);
    return view(updated, blueprint);
  }

  async function addEvent(sessionId, body = {}) {
    const session = await requireSession(sessionId);
    if (session.status !== "in_progress") throw new ResearchError(409, "session_completed", "这份记录已经提交，不能再追加事件。");
    const eventType = typeof body.eventType === "string" ? body.eventType : "";
    if (!EVENT_TYPES.has(eventType)) throw new ResearchError(422, "invalid_event_type", "事件类型无效。");
    if (TOOL_ONLY_EVENTS.has(eventType) && session.group !== "tool") {
      throw new ResearchError(409, "event_not_available", "该事件只适用于工具组。");
    }
    if (eventType === "control_material_viewed" && session.group !== "control") {
      throw new ResearchError(409, "event_not_available", "该事件只适用于对照组。");
    }
    const currentCount = eventCounts.get(sessionId) || 0;
    if (currentCount >= EVENT_LIMIT_PER_SESSION) {
      throw new ResearchError(429, "event_limit_reached", "这次调研的操作记录已达上限，可以继续作答。");
    }
    const rawTarget = typeof body.target === "string" ? body.target.trim() : "";
    const target = /^[A-Za-z0-9_.:-]{1,64}$/.test(rawTarget) ? rawTarget : null;
    const elapsedMs = safeElapsed(body.elapsedMs);
    await store.addEvent(sessionId, { eventType, target, elapsedMs });
    eventCounts.set(sessionId, currentCount + 1);
    return { ok: true };
  }

  async function getAdminSummary() {
    const { data: blueprint } = await loadConfig();
    const sessions = await store.listSessions();
    const events = await store.listEvents();
    return summarizeResearch({ sessions, events, blueprint });
  }

  async function getAdminCsv() {
    const { data: blueprint } = await loadConfig();
    const sessions = await store.listSessions();
    return buildResearchCsv({ sessions, blueprint });
  }

  function adminAuthEnabled() {
    return adminEnabled;
  }

  function verifyAdminToken(token) {
    if (!adminEnabled || typeof token !== "string") return false;
    const supplied = Buffer.from(token);
    const expected = Buffer.from(adminToken);
    if (supplied.length !== expected.length) {
      crypto.timingSafeEqual(expected, expected);
      return false;
    }
    return crypto.timingSafeEqual(supplied, expected);
  }

  function issueAdminCookieValue(at = Date.now()) {
    if (!adminEnabled) return null;
    const expires = at + ADMIN_TTL_MS;
    const payload = `v1.${expires}`;
    const signature = crypto.createHmac("sha256", hmacKey).update(payload).digest("base64url");
    return `${payload}.${signature}`;
  }

  function verifyAdminCookieValue(value) {
    if (!adminEnabled || typeof value !== "string") return false;
    const parts = value.split(".");
    if (parts.length !== 3 || parts[0] !== "v1") return false;
    const payload = `${parts[0]}.${parts[1]}`;
    const expected = crypto.createHmac("sha256", hmacKey).update(payload).digest("base64url");
    const a = Buffer.from(parts[2]);
    const b = Buffer.from(expected);
    if (a.length !== b.length) {
      crypto.timingSafeEqual(b, b);
      return false;
    }
    if (!crypto.timingSafeEqual(a, b)) return false;
    const expires = Number(parts[1]);
    return Number.isFinite(expires) && expires > Date.now();
  }

  async function close() {
    await store.close?.();
  }

  return {
    adminCookieName: ADMIN_COOKIE,
    adminTtlSeconds: Math.floor(ADMIN_TTL_MS / 1000),
    init,
    getStatus,
    createSession,
    getSessionView,
    submitPre,
    completeTask,
    submitPost,
    submitFinal,
    addEvent,
    getAdminSummary,
    getAdminCsv,
    adminAuthEnabled,
    verifyAdminToken,
    issueAdminCookieValue,
    verifyAdminCookieValue,
    close,
  };
}
