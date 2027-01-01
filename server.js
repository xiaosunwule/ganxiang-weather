#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { promisify } from "node:util";

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

import { compact, safeText } from "./lib/text.js";
import { buildDocuments, BM25Index, toPromptContext, resolveCitations } from "./lib/retrieval.js";
import {
  analyzeQuery,
  buildLocalAnswer,
  normalizeLLMAnswer,
  followupsFor,
  detectCity,
  isLocalRiskQuery,
} from "./lib/planner.js";
import { getLLMConfig, askLLM, LLMError } from "./lib/llm.js";
import { createResearchRouter } from "./lib/research/router.js";
import { createResearchService } from "./lib/research/service.js";
import { createPostgresResearchStore } from "./lib/research/store.js";
import { createKnowledgeRouter } from "./lib/knowledge/router.js";
import { createKnowledgeService, baseKnowledgeVersion, computeBaseFingerprint } from "./lib/knowledge/service.js";
import { createPostgresKnowledgeStore } from "./lib/knowledge/store.js";
import { createSpeechService, normalizeSpeechText, SpeechBusyError, SPEECH_MAX_CHARS } from "./lib/speech.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");

function loadDotEnv(filePath = path.join(ROOT, ".env")) {
  if (!fs.existsSync(filePath)) return;
  let text = "";
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), "utf8"));
}

export function getData() {
  const hazards = loadJson("hazards.json");
  const cities = loadJson("cities.json");
  const faqs = loadJson("faqs.json");
  const sources = loadJson("sources.json");
  return {
    hazards,
    cities,
    faqs,
    sources,
    hazardById: new Map(hazards.map((h) => [h.id, h])),
    faqById: new Map(faqs.map((f) => [f.id, f])),
    sourceById: new Map(sources.map((s) => [s.id, s])),
  };
}

const OFFICIAL_CHANNELS = [
  {
    name: "中国气象局 · 气象预警",
    url: "https://weather.cma.cn/web/alarm/map.html",
    note: "全国预警地图，可按地区查看当前预警",
  },
  {
    name: "江西省气象局",
    url: "http://jx.cma.gov.cn/",
    note: "江西气象部门官方发布与本地防御指南",
  },
  {
    name: "国家预警信息发布中心",
    url: "https://www.12379.cn/",
    note: "国家突发事件预警信息发布平台",
  },
  {
    name: "应急管理部",
    url: "https://www.mem.gov.cn/",
    note: "汛期、台风、地质灾害等应急避险科普",
  },
];

const FEATURED_QUESTIONS = [
  { text: "暴雨红色预警，我该怎么做？", label: "暴雨红色预警", hint: "最高级别怎么避险", icon: "rain" },
  { text: "什么是强对流天气？", label: "认识强对流", hint: "为什么来得又快又猛", icon: "storm" },
  { text: "打雷时在户外怎么办？", label: "雷电避险", hint: "树下、亭子里都不安全", icon: "bolt" },
  { text: "寒潮来了要准备什么？", label: "寒潮防御", hint: "保暖、防冻、防中毒", icon: "snow" },
  { text: "江西不沿海，为什么还要防台风？", label: "台风影响江西", hint: "不只看登陆点", icon: "typhoon" },
  { text: "我所在城市常见的灾害有哪些？", label: "本地风险", hint: "按当前选择的城市回答", icon: "pin", localRisk: true },
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

const STATIC_COMPRESSIBLE = new Set([".html", ".css", ".js", ".mjs", ".json", ".svg", ".txt", ".webmanifest"]);
const STATIC_MIN_COMPRESS_BYTES = 1024;
const STATIC_CACHE_MAX_ENTRIES = 100;
const STATIC_CACHE_MAX_BYTES = 24 * 1024 * 1024;
const ACCEPTED_ENCODINGS = ["br", "gzip"];

function preferredEncoding(req, rawBytes, minBytes = 1024) {
  if (!rawBytes || rawBytes < minBytes) return null;
  const header = String(req?.headers?.["accept-encoding"] || "");
  for (const encoding of ACCEPTED_ENCODINGS) {
    if (new RegExp(`(?:^|,)\\s*${encoding}(?:\\s*;\\s*q=(?!0(?:\\.0*)?(?:,|$))[0-9.]+)?(?:,|$)`).test(header)) return encoding;
  }
  return null;
}

function encodeCompressed(raw, encoding, { fast = false } = {}) {
  if (encoding === "br") {
    return zlib.brotliCompressSync(raw, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: fast ? 3 : 5,
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      },
    });
  }
  return zlib.gzipSync(raw, { level: fast ? 4 : 6 });
}

function strongEtag(buffer) {
  return `"${crypto.createHash("sha256").update(buffer).digest("base64url").slice(0, 24)}"`;
}

function etagMatches(req, etag) {
  const header = String(req?.headers?.["if-none-match"] || "");
  return header.split(",").some((value) => value.trim() === etag || value.trim() === `W/${etag}`);
}

function staticCacheControl(ext) {
  if (ext === ".html") return "no-cache";
  if ([".mp4", ".webm", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".ico", ".woff2"].includes(ext)) {
    return "public, max-age=2592000, stale-while-revalidate=604800";
  }
  return "public, max-age=3600, stale-while-revalidate=86400";
}

function securityHeaders(contentType = "") {
  return {
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      // 自然语音在浏览器内以短时 object URL 播放；不开放远程媒体或内联脚本。
      "media-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const raw = Buffer.from(JSON.stringify(payload), "utf8");
  const encoding = preferredEncoding(res.req, raw.length, 2048);
  let body = raw;
  if (encoding) {
    try { body = encodeCompressed(raw, encoding, { fast: true }); } catch { body = raw; }
  }
  const effectiveEncoding = body !== raw ? encoding : null;
  res.writeHead(status, {
    ...securityHeaders("application/json; charset=utf-8"),
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    ...(effectiveEncoding ? { "Content-Encoding": effectiveEncoding } : {}),
    ...(raw.length >= 2048 ? { Vary: "Accept-Encoding" } : {}),
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, status, text, contentType = "text/plain; charset=utf-8", extraHeaders = {}) {
  res.writeHead(status, { ...securityHeaders(contentType), "Cache-Control": "no-store", ...extraHeaders });
  res.end(text);
}

function readJsonBody(req, limit = 32768) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on("data", (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        chunks.length = 0;
        const error = new Error("请求体过大");
        error.statusCode = 413;
        error.code = "payload_too_large";
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (failed) return;
      try {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const error = new Error("请求体不是合法 JSON");
        error.statusCode = 400;
        error.code = "invalid_json";
        reject(error);
      }
    });
    req.on("error", (error) => {
      if (failed) return;
      error.statusCode ||= 400;
      reject(error);
    });
  });
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  const out = [];
  for (const item of history.slice(-8)) {
    if (!item || !["user", "assistant"].includes(item.role)) continue;
    const content = safeText(item.content, 900).replace(/\s+/g, " ").trim();
    if (content) out.push({ role: item.role, content });
  }
  return out;
}

/**
 * 极短的追问（“那橙色呢”“孩子呢”）会把上一个用户问题带进来检索；
 * 如果当前问题本身已经包含灾害或等级信息，优先按当前问题理解。
 */
export function contextualizeQuestion(question, history, cities = []) {
  const previousUser = [...history].reverse().find((item) => item.role === "user")?.content;
  if (!previousUser) return question;
  const q = compact(question);
  const isFollowUp = q.length <= 12 || /^(?:那|那么|这|它|还有|如果|再|然后|换成|要是|可是|但是)/.test(q);
  if (!isFollowUp) return question;
  // 泛本地风险问题要使用当前选择的城市；旧对话里的“南昌”不能覆盖它。
  if (isLocalRiskQuery(question)) return question;
  // 已经点名城市的追问也不需要拼接上一轮的问题。
  if (cities.length && detectCity(question, cities)) return question;
  const alreadySpecific = /(?:暴雨|雷电|高温|寒潮|台风|大风|大雾|冰雹|强对流)/.test(q);
  if (alreadySpecific) return question;
  return `${previousUser} ${question}`;
}

function makeIntent(analysis, selectedCity) {
  if (analysis.weatherLookup) return { type: "faq", faqId: "official-channels", guardrail: true, weatherLookup: analysis.weatherLookup };
  if (analysis.realtime) return { type: "faq", faqId: "official-channels", guardrail: true };
  if (analysis.faqId) return { type: "faq", faqId: analysis.faqId };
  if (analysis.primaryHazard) return { type: "hazard", hazardId: analysis.primaryHazard.id };
  if (analysis.city) return { type: "city", cityId: analysis.city.id };
  if (analysis.localRisk) return { type: "city", cityId: selectedCity.id };
  return { type: "fallback" };
}

function knowledgeStats(data) {
  return {
    hazards: data.hazards.length,
    levels: data.hazards.reduce((sum, h) => sum + h.levels.length, 0),
    faqs: data.faqs.length,
    cities: data.cities.length,
    sources: data.sources.length,
    documents: data.hazards.reduce((sum, h) => sum + 1 + h.levels.length, 0) + data.faqs.length,
  };
}

function modelPublicInfo(config) {
  return {
    type: config.enabled ? "llm_rag" : "local",
    label: config.enabled ? "大模型 + 知识库" : "本地知识库问答",
    model: config.enabled ? config.model : null,
    provider: config.enabled ? "OpenAI 兼容接口" : null,
    note: config.enabled
      ? "回答由大模型结合知识库生成，服务端保管密钥；仍不接入实时天气数据。"
      : "未配置大模型密钥，当前使用经过整理的结构化知识卡回答；仍可展示完整问答、引用与避险卡。",
  };
}

export function createApp({
  data = getData(),
  config = getLLMConfig(),
  rateLimit = 50,
  logger = console,
  researchService = null,
  knowledgeService = null,
  maxConcurrentAsks: askConcurrencyLimit = Number(process.env.MAX_CONCURRENT_ASKS) || 100,
  speechService = createSpeechService(),
  speechRateLimit = Number(process.env.SPEECH_RATE_LIMIT_PER_MINUTE) || 20,
} = {}) {
  const defaultCity = data.cities[0];
  const requestBuckets = new Map();
  const speechBuckets = new Map();
  const researchRouter = createResearchRouter({ service: researchService, readJsonBody, sendJson, sendText, logger });
  const maxConcurrentAsks = Math.max(1, Number(askConcurrencyLimit) || 100);
  let activeAsks = 0;
  let runtimeData;
  let docs;
  let index;
  let stats;
  let catalogPayload;
  let catalogRaw;
  let catalogEtag;
  let catalogEncoded = {};

  function withKnowledgeMeta(sourceData) {
    if (sourceData.knowledge) return sourceData;
    const fingerprint = computeBaseFingerprint(sourceData);
    return {
      ...sourceData,
      knowledge: {
        version: baseKnowledgeVersion(sourceData, fingerprint),
        baseVersion: baseKnowledgeVersion(sourceData, fingerprint),
        baseFingerprint: fingerprint,
        publishedAt: null,
        lastCheckedAt: null,
        sourceCount: sourceData.sources.length,
        approvedSourceCount: 0,
        pendingCount: 0,
        counts: { total: sourceData.sources.length, normal: 0, pending: 0, error: 0, ignored: 0, unverified: sourceData.sources.length },
        scheduleMinutes: 0,
      },
    };
  }

  // 目录、索引和统计作为一个整体热替换：审核发布新来源说明时，仅在内存中
  // 重建一次 BM25 与小体积 JSON，不重启进程、不中断正在进行的问答。
  function rebuildKnowledge(nextData) {
    runtimeData = withKnowledgeMeta(nextData);
    docs = buildDocuments({ hazards: runtimeData.hazards, faqs: runtimeData.faqs, sources: runtimeData.sources });
    index = new BM25Index(docs);
    stats = knowledgeStats(runtimeData);
    catalogPayload = {
      mode: modelPublicInfo(config),
      cityDefault: runtimeData.cities[0].id,
      cities: runtimeData.cities,
      hazards: runtimeData.hazards,
      sources: runtimeData.sources,
      stats,
      knowledge: runtimeData.knowledge,
      officialChannels: OFFICIAL_CHANNELS,
      featuredQuestions: FEATURED_QUESTIONS,
      emergencyNumbers: [
        { number: "110", label: "报警/紧急求助" },
        { number: "119", label: "火警/消防救援" },
        { number: "120", label: "医疗急救" },
        { number: "122", label: "交通事故报警" },
      ],
      disclaimer: "赣象卫士提供气象灾害科普和避险建议，不接入实时天气数据，不替代当地气象台、政府部门的正式预警和应急指令。",
      aiLabel: "部分 AI 生成 · 知识库内容请以原始权威来源核对",
    };
    catalogRaw = Buffer.from(JSON.stringify(catalogPayload), "utf8");
    catalogEtag = strongEtag(catalogRaw);
    catalogEncoded = {};
    for (const encoding of ACCEPTED_ENCODINGS) {
      try { catalogEncoded[encoding] = encodeCompressed(catalogRaw, encoding); } catch { /* fall back to raw */ }
    }
  }

  rebuildKnowledge(knowledgeService?.getRuntimeData?.() || data);
  if (knowledgeService?.setOnRuntimeChange) {
    knowledgeService.setOnRuntimeChange((nextData) => rebuildKnowledge(nextData));
  }
  const knowledgeRouter = createKnowledgeRouter({
    service: knowledgeService,
    researchService,
    readJsonBody,
    sendJson,
    logger,
  });

  function sendCatalog(req, res) {
    const shared = {
      ...securityHeaders("application/json; charset=utf-8"),
      "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
      ETag: catalogEtag,
      Vary: "Accept-Encoding",
    };
    if (etagMatches(req, catalogEtag)) {
      res.writeHead(304, shared);
      res.end();
      return;
    }
    const encoding = preferredEncoding(req, catalogRaw.length, 1024);
    const body = encoding && catalogEncoded[encoding] ? catalogEncoded[encoding] : catalogRaw;
    const effectiveEncoding = body !== catalogRaw ? encoding : null;
    res.writeHead(200, {
      ...shared,
      "Content-Length": body.length,
      ...(effectiveEncoding ? { "Content-Encoding": effectiveEncoding } : {}),
    });
    res.end(body);
  }

  function clientKey(req) {
    const raw = String(req.headers["x-client-id"] || "");
    return /^gx-[A-Za-z0-9-]{12,64}$/.test(raw) ? raw : "";
  }

  function allowByRateLimit(req) {
    if (!rateLimit || rateLimit <= 0) return true;
    const forwarded = process.env.TRUST_PROXY === "1" ? String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() : "";
    const ip = forwarded || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const id = clientKey(req);
    // 浏览器按匿名设备标识独立计数，避免同一校园网 / 运营商出口 IP 的 500 人互相限流。
    // 无标识请求保持原来的按 IP 限制；另设宽松的 IP 总量上限，防止伪造客户端标识绕过限流。
    const limits = id
      ? [[`client:${id}`, rateLimit], [`ip:${ip}`, Math.max(rateLimit * 40, Number(process.env.RATE_LIMIT_PER_IP_PER_MINUTE) || 3000)]]
      : [[`ip:${ip}`, rateLimit]];
    for (const [key, limit] of limits) {
      const recent = (requestBuckets.get(key) || []).filter((time) => now - time < 60000);
      if (recent.length >= limit) {
        requestBuckets.set(key, recent);
        return false;
      }
    }
    for (const [key] of limits) {
      const recent = (requestBuckets.get(key) || []).filter((time) => now - time < 60000);
      recent.push(now);
      requestBuckets.set(key, recent);
    }
    if (requestBuckets.size > 5000) {
      for (const [key, times] of requestBuckets) {
        if (!times.length || now - times[times.length - 1] > 60000) requestBuckets.delete(key);
      }
    }
    return true;
  }

  function allowSpeechRate(req) {
    if (!speechRateLimit || speechRateLimit <= 0) return true;
    const forwarded = process.env.TRUST_PROXY === "1" ? String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() : "";
    const ip = forwarded || req.socket.remoteAddress || "unknown";
    const id = clientKey(req);
    const now = Date.now();
    const limits = id
      ? [[`client:${id}`, speechRateLimit], [`ip:${ip}`, Math.max(speechRateLimit * 30, 600)]]
      : [[`ip:${ip}`, speechRateLimit]];
    for (const [key, limit] of limits) {
      const recent = (speechBuckets.get(key) || []).filter((time) => now - time < 60000);
      if (recent.length >= limit) {
        speechBuckets.set(key, recent);
        return false;
      }
    }
    for (const [key] of limits) {
      const recent = (speechBuckets.get(key) || []).filter((time) => now - time < 60000);
      recent.push(now);
      speechBuckets.set(key, recent);
    }
    if (speechBuckets.size > 3000) {
      for (const [key, times] of speechBuckets) {
        if (!times.length || now - times[times.length - 1] > 60000) speechBuckets.delete(key);
      }
    }
    return true;
  }

  async function handleSpeech(req, res) {
    if (!allowSpeechRate(req)) {
      sendJson(res, 429, {
        error: { code: "speech_rate_limited", message: "朗读请求太频繁了，请稍等一会儿，或使用系统朗读。" },
      }, { "Retry-After": "10" });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req, 12288);
    } catch (error) {
      sendJson(res, error.statusCode || 400, {
        error: { code: error.code || "bad_request", message: error.message || "请求无效" },
      });
      return;
    }
    const text = normalizeSpeechText(body.text, SPEECH_MAX_CHARS);
    if (!text) {
      sendJson(res, 400, {
        error: { code: "invalid_speech_text", message: `朗读文本需为 1–${SPEECH_MAX_CHARS} 个字。` },
      });
      return;
    }
    try {
      const audio = await speechService.speak(text);
      res.writeHead(200, {
        ...securityHeaders("audio/mpeg"),
        "Content-Length": audio.length,
        "Cache-Control": "private, max-age=300",
        "X-Speech-Voice": "xiaoxiao",
      });
      res.end(audio);
    } catch (error) {
      if (error instanceof SpeechBusyError || error?.name === "SpeechBusyError") {
        sendJson(res, 503, {
          error: { code: "speech_busy", message: "当前朗读人数较多，请稍后再试，或先用系统朗读。" },
        }, { "Retry-After": "4" });
        return;
      }
      logger.warn?.(`[speech] unavailable code=${error?.code || error?.name || "unknown"} message=${String(error?.message || "").slice(0, 140)}`);
      sendJson(res, 502, {
        error: { code: "speech_unavailable", message: "自然语音暂时不可用，已为你准备系统朗读。" },
      });
    }
  }

  function withReviewedSourceNotice(answer, citations) {
    const notes = [...new Set((citations || []).map((citation) => citation.reviewNote).filter(Boolean))];
    if (!notes.length) return answer;
    const version = runtimeData.knowledge?.version ? `（${runtimeData.knowledge.version}）` : "";
    const text = `来源核对更新${version}：${notes.join("；")}`;
    return { ...answer, notice: `${answer.notice ? `${answer.notice} ` : ""}${text}`.trim() };
  }

  async function handleAsk(req, res) {
    if (!allowByRateLimit(req)) {
      sendJson(res, 429, {
        error: { code: "rate_limited", message: "提问太快了，请稍等一分钟再试。" },
      });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, error.statusCode || 400, {
        error: { code: error.code || "bad_request", message: error.message || "请求无效" },
      });
      return;
    }

    if (typeof body.question !== "string" || !body.question.trim()) {
      sendJson(res, 400, { error: { code: "empty_question", message: "请先输入你想问的问题。" } });
      return;
    }
    const question = safeText(body.question, 400).replace(/\s+/g, " ").trim();
    if (question.length > 300) {
      sendJson(res, 400, { error: { code: "question_too_long", message: "问题太长啦，请控制在 300 字以内。" } });
      return;
    }
    if (activeAsks >= maxConcurrentAsks) {
      sendJson(res, 503, {
        error: { code: "busy", message: "当前提问人数较多，请稍等几秒再试。" },
      }, { "Retry-After": "2" });
      return;
    }
    activeAsks += 1;
    try {
    const history = sanitizeHistory(body.history);
    const selectedCity = runtimeData.cities.find((c) => c.id === body.city) || defaultCity;
    const effectiveQuestion = contextualizeQuestion(question, history, runtimeData.cities);
    const analysis = analyzeQuery(effectiveQuestion, { hazards: runtimeData.hazards, cities: runtimeData.cities });
    const contextCity = analysis.city || selectedCity;
    const intent = makeIntent(analysis, selectedCity);

    const retrieved = index.search(effectiveQuestion, {
      limit: 6,
      hazardIds: analysis.hazardIds,
      level: analysis.level,
      boost: true,
    });

    const local = buildLocalAnswer({
      analysis,
      intent,
      docs: retrieved,
      ctx: {
        ...runtimeData,
        defaultCity: contextCity,
      },
    });
    // FAQ 没有明确提到预警时，不硬贴一个预警颜色标签。
    if (intent.type === "faq" && !analysis.level && !/预警|警报|信号/.test(compact(question))) {
      local.answer.signal = null;
    }
    local.answer = withReviewedSourceNotice(local.answer, local.citations);

    const baseMeta = {
      intent: intent.type,
      faqId: intent.faqId || null,
      hazardId: intent.hazardId || analysis.primaryHazard?.id || null,
      guardrail: Boolean(intent.guardrail),
      weatherLookupType: intent.weatherLookup?.type || null,
      weatherLookupLabel: intent.weatherLookup?.label || null,
      localRisk: Boolean(analysis.localRisk),
      question: question.slice(0, 300),
      effectiveQuestion: effectiveQuestion.slice(0, 600),
      retrieved: local.grounding.docs,
      topScore: local.grounding.topScore,
      timestamp: new Date().toISOString(),
    };

    if (intent.guardrail) {
      sendJson(res, 200, {
        mode: "guardrail",
        modeLabel: "实时信息护栏 · 本地知识库",
        aiGenerated: false,
        answer: local.answer,
        citations: local.citations,
        followups: local.followups,
        meta: { ...baseMeta, model: null },
      });
      return;
    }

    if (config.enabled && intent.type !== "fallback") {
      const startedAt = Date.now();
      try {
        const result = await askLLM({
          config,
          question,
          effectiveQuestion,
          city: contextCity,
          context: toPromptContext(retrieved),
          history,
        });
        const allowedSources = new Set(retrieved.flatMap((doc) => doc.sourceRefs));
        for (const citation of local.citations) allowedSources.add(citation.id);
        let normalized = normalizeLLMAnswer(result.raw, {
          allowedSources,
          fallbackAnswer: local.answer,
          signal: local.answer.signal,
        });
        const chosenIds = normalized.citations.length ? normalized.citations : local.citations.map((c) => c.id);
        const citations = resolveCitations(chosenIds, runtimeData.sources, docs);
        normalized = withReviewedSourceNotice(normalized, citations.length ? citations : local.citations);
        delete normalized.citations;
        sendJson(res, 200, {
          mode: "llm",
          modeLabel: "大模型 + 知识库",
          aiGenerated: true,
          answer: normalized,
          citations: citations.length ? citations : local.citations,
          followups: local.followups,
          meta: {
            ...baseMeta,
            model: result.model,
            usage: result.usage,
            elapsedMs: Date.now() - startedAt,
          },
        });
        logger.info?.(`[ask] mode=llm intent=${intent.type} ms=${Date.now() - startedAt}`);
        return;
      } catch (error) {
        const code = error instanceof LLMError ? error.code : "unexpected_error";
        const safeMessage = error instanceof LLMError ? error.message : "大模型服务异常";
        logger.warn?.(`[ask] llm fallback code=${code} status=${error?.status || 0}`);
        const fallbackAnswer = {
          ...local.answer,
          notice: `${local.answer.notice ? `${local.answer.notice} ` : ""}大模型服务暂时不可用，已自动切换为本地知识库回答。`.trim(),
        };
        sendJson(res, 200, {
          mode: "llm_fallback",
          modeLabel: "本地知识库问答 · 大模型不可用",
          aiGenerated: false,
          answer: fallbackAnswer,
          citations: local.citations,
          followups: local.followups,
          meta: { ...baseMeta, model: config.model, fallback: true, errorCode: code, errorMessage: safeMessage },
        });
        return;
      }
    }

    logger.info?.(`[ask] mode=local intent=${intent.type}`);
    sendJson(res, 200, {
      mode: "local",
      modeLabel: "本地知识库问答",
      aiGenerated: false,
      answer: local.answer,
      citations: local.citations,
      followups: local.followups,
      meta: { ...baseMeta, model: null },
    });
    } finally {
      activeAsks -= 1;
    }
  }

  const staticCache = new Map();
  let staticCacheBytes = 0;

  function rememberStatic(key, entry) {
    const weight = entry.raw.length + entry.br.length + entry.gzip.length;
    if (weight > STATIC_CACHE_MAX_BYTES / 2) return entry;
    while (staticCache.size && (staticCache.size >= STATIC_CACHE_MAX_ENTRIES || staticCacheBytes + weight > STATIC_CACHE_MAX_BYTES)) {
      const oldestKey = staticCache.keys().next().value;
      const oldest = staticCache.get(oldestKey);
      staticCache.delete(oldestKey);
      staticCacheBytes -= oldest.weight;
    }
    const saved = { ...entry, weight };
    staticCache.set(key, saved);
    staticCacheBytes += weight;
    return saved;
  }

  async function compressedStatic(absolute, stat) {
    const key = `${absolute}|${stat.size}|${Math.trunc(stat.mtimeMs)}`;
    const hit = staticCache.get(key);
    if (hit) {
      // LRU：把刚访问的条目移到队尾。
      staticCache.delete(key);
      staticCache.set(key, hit);
      return hit;
    }
    const raw = await fs.promises.readFile(absolute);
    const options = {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 5,
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      },
    };
    const [br, gzip] = await Promise.all([brotliCompressAsync(raw, options), gzipAsync(raw, { level: 6 })]);
    return rememberStatic(key, { raw, br, gzip });
  }

  async function serveStatic(req, res, absolute) {
    let stat;
    try {
      stat = await fs.promises.stat(absolute);
    } catch {
      stat = null;
    }
    if (!stat || !stat.isFile()) {
      sendText(res, 404, "Not Found");
      return;
    }
    const ext = path.extname(absolute).toLowerCase();
    const etag = `W/"${stat.size.toString(36)}-${Math.trunc(stat.mtimeMs).toString(36)}"`;
    const headers = {
      ...securityHeaders(MIME_TYPES[ext] || "application/octet-stream"),
      "Cache-Control": staticCacheControl(ext),
      ETag: etag,
    };
    if (ext === ".mp4" || ext === ".webm") headers["Accept-Ranges"] = "bytes";
    const compressible = STATIC_COMPRESSIBLE.has(ext) && stat.size >= STATIC_MIN_COMPRESS_BYTES;
    if (compressible) headers.Vary = "Accept-Encoding";

    const range = req.headers.range;
    if (range && headers["Accept-Ranges"] === "bytes") {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (match) {
        let start;
        let end;
        if (match[1] === "" && match[2] !== "") {
          start = Math.max(stat.size - Number(match[2]), 0);
          end = stat.size - 1;
        } else {
          start = Number(match[1]);
          end = match[2] === "" ? stat.size - 1 : Number(match[2]);
        }
        end = Math.min(end, stat.size - 1);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= stat.size) {
          res.writeHead(416, { ...securityHeaders(""), "Content-Range": `bytes */${stat.size}` });
          res.end();
          return;
        }
        headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
        headers["Content-Length"] = end - start + 1;
        res.writeHead(206, headers);
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        fs.createReadStream(absolute, { start, end }).pipe(res);
        return;
      }
    }

    if (!range && etagMatches(req, etag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }

    if (compressible && req.method !== "HEAD") {
      const encoding = preferredEncoding(req, stat.size, STATIC_MIN_COMPRESS_BYTES);
      if (encoding) {
        let entry;
        try {
          entry = await compressedStatic(absolute, stat);
          const body = entry[encoding];
          res.writeHead(200, {
            ...headers,
            "Content-Encoding": encoding,
            "Content-Length": body.length,
          });
          res.end(body);
          return;
        } catch {
          // 压缩失败时退回原始文件流，不影响页面可用性。
        }
      }
    }

    headers["Content-Length"] = stat.size;
    res.writeHead(200, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(absolute).pipe(res);
  }

  async function handler(req, res) {
    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch {
      sendJson(res, 400, { error: { code: "bad_url", message: "请求地址无效" } });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        service: "ganxiang-weather",
        version: "1.0.0",
        time: new Date().toISOString(),
        mode: modelPublicInfo(config),
        knowledge: stats,
        sources: {
          version: runtimeData.knowledge?.version || null,
          lastCheckedAt: runtimeData.knowledge?.lastCheckedAt || null,
          pendingCount: runtimeData.knowledge?.pendingCount || 0,
        },
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/catalog") {
      sendCatalog(req, res);
      return;
    }

    if (await knowledgeRouter(req, res)) return;
    if (await researchRouter(req, res, url)) return;

    if (url.pathname === "/api/ask") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "请使用 POST。" } }, { Allow: "POST" });
        return;
      }
      const contentType = String(req.headers["content-type"] || "");
      if (!contentType.toLowerCase().includes("application/json")) {
        sendJson(res, 415, { error: { code: "unsupported_media_type", message: "请求体必须是 application/json。" } });
        return;
      }
      await handleAsk(req, res);
      return;
    }

    if (url.pathname === "/api/speech") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "请使用 POST。" } }, { Allow: "POST" });
        return;
      }
      const contentType = String(req.headers["content-type"] || "");
      if (!contentType.toLowerCase().includes("application/json")) {
        sendJson(res, 415, { error: { code: "unsupported_media_type", message: "请求体必须是 application/json。" } });
        return;
      }
      await handleSpeech(req, res);
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      sendJson(res, 404, { error: { code: "not_found", message: "接口不存在。" } });
      return;
    }

    if (!["GET", "HEAD"].includes(req.method)) {
      sendText(res, 405, "Method Not Allowed");
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      sendText(res, 400, "Bad Request");
      return;
    }
    if (pathname === "/") pathname = "/index.html";
    if (pathname === "/research" || pathname === "/research/") pathname = "/research.html";
    if (pathname === "/admin/research" || pathname === "/admin/research/") pathname = "/research-admin.html";
    if (pathname.includes("\0") || pathname.includes("..") || pathname.includes("\\")) {
      sendText(res, 400, "Bad Request");
      return;
    }
    const absolute = path.resolve(PUBLIC_DIR, `.${pathname}`);
    if (absolute !== PUBLIC_DIR && !absolute.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
      sendText(res, 403, "Forbidden");
      return;
    }
    await serveStatic(req, res, absolute);
  }

  const server = http.createServer((req, res) => {
    handler(req, res).catch((error) => {
      logger.error?.("[server] unhandled error", error?.message || error);
      if (!res.headersSent) sendJson(res, 500, { error: { code: "internal_error", message: "服务暂时开小差了，请稍后再试。" } });
      else res.destroy();
    });
  });
  server.requestTimeout = 45000;
  server.headersTimeout = 15000;
  return {
    server,
    get data() { return runtimeData; },
    get docs() { return docs; },
    get index() { return index; },
    get stats() { return stats; },
    config,
    speechService,
    knowledgeService,
  };
}

async function main() {
  loadDotEnv();
  const config = getLLMConfig();
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT) || 8787;
  const rateLimit = Number(process.env.RATE_LIMIT_PER_MINUTE) || 50;
  const knowledgeData = getData();
  const rawInterval = process.env.KNOWLEDGE_CHECK_INTERVAL_MINUTES;
  const knowledgeIntervalMinutes = rawInterval !== undefined && rawInterval !== ""
    && Number.isFinite(Number(rawInterval)) && Number(rawInterval) >= 0
    ? Math.floor(Number(rawInterval))
    : 360;
  let researchService = null;
  let knowledgeService = null;
  if (process.env.DATABASE_URL) {
    const ssl = process.env.RESEARCH_DATABASE_SSL === "disable"
      ? false
      : process.env.RESEARCH_DATABASE_SSL === "require"
        ? { rejectUnauthorized: false }
        : undefined;
    let researchStore = null;
    try {
      const store = createPostgresResearchStore({ connectionString: process.env.DATABASE_URL, ssl });
      researchStore = store;
      researchService = createResearchService({
        store,
        adminToken: process.env.RESEARCH_ADMIN_TOKEN || "",
        open: process.env.RESEARCH_OPEN !== "0",
        logger: console,
      });
      await researchService.init();
      console.log("  匿名调研：存储已就绪");
    } catch (error) {
      console.warn(`  匿名调研未启用：${error.message}`);
      researchService = null;
      try { await researchStore?.close?.(); } catch { /* ignore cleanup failure */ }
    }
    if (researchService) {
      try {
        const knowledgeStore = createPostgresKnowledgeStore({ pool: researchStore.pool });
        knowledgeService = createKnowledgeService({
          data: knowledgeData,
          store: knowledgeStore,
          logger: console,
          intervalMs: knowledgeIntervalMinutes * 60 * 1000,
        });
        await knowledgeService.init();
        console.log("  来源核对：存储已就绪");
      } catch (error) {
        console.warn(`  来源核对未启用：${error.message}`);
        knowledgeService = null;
      }
    }
  } else {
    console.log("  匿名调研：未配置（设置 DATABASE_URL 后启用）");
    console.log("  来源核对：未配置（设置 DATABASE_URL 后启用）");
  }
  const { server, stats } = createApp({ config, rateLimit, researchService, knowledgeService, data: knowledgeData });
  let knowledgeTimer = null;
  let startupKnowledgeTimer = null;
  // 允许一次排队更多新建连接；免费实例/反向代理下 500 人同时进入时不因本地 SYN 队列过小拒绝连接。
  server.listen(port, host, 2048, () => {
    console.log("");
    console.log("  赣象卫士 · 气象灾害科普智能问答助手");
    console.log(`  本地访问：http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`);
    console.log(`  回答模式：${config.enabled ? `大模型 + 知识库（${config.model}）` : "本地知识库问答（未配置 LLM_API_KEY）"}`);
    console.log(`  知识库：${stats.hazards} 类灾害 / ${stats.levels} 个分级信号 / ${stats.faqs} 条专题 / ${stats.sources} 个权威来源`);
    if (knowledgeService) {
      console.log(knowledgeIntervalMinutes > 0
        ? `  来源核对：运行期间每 ${knowledgeIntervalMinutes} 分钟检查一次（实例休眠时暂停，可用外部定时调用检查接口）`
        : "  来源核对：进程内定时检查已关闭，可由外部定时调用检查接口");
    }
    console.log("  按 Ctrl+C 停止服务");
    console.log("");
  });
  if (knowledgeService && knowledgeIntervalMinutes > 0) {
    knowledgeTimer = setInterval(() => {
      const result = knowledgeService.startCheck({ trigger: "scheduled", by: "scheduler" });
      if (result.started) console.log("[knowledge] scheduled source check started");
    }, knowledgeIntervalMinutes * 60 * 1000);
    knowledgeTimer.unref?.();
    // 休眠唤醒或重新部署后，若已超过检查间隔就补查一次；结果写入数据库，不阻塞启动。
    startupKnowledgeTimer = setTimeout(async () => {
      try {
        const overview = await knowledgeService.overview();
        const last = overview.lastRun?.finishedAt;
        const due = !last || Date.now() - Date.parse(last) >= knowledgeIntervalMinutes * 60 * 1000;
        if (due) {
          const result = knowledgeService.startCheck({ trigger: "startup", by: "scheduler" });
          if (result.started) console.log("[knowledge] due source check started");
        }
      } catch (error) {
        console.warn(`[knowledge] startup check skipped: ${error?.message || error}`);
      }
    }, 4000);
    startupKnowledgeTimer.unref?.();
  }
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") console.error(`端口 ${port} 已被占用，请设置其他 PORT，或关闭占用该端口的程序。`);
    else console.error("服务启动失败：", error.message);
    process.exitCode = 1;
  });
  const shutdown = () => server.close(async () => {
    clearInterval(knowledgeTimer);
    clearTimeout(startupKnowledgeTimer);
    try {
      await Promise.allSettled([researchService?.close?.(), knowledgeService?.close?.()]);
    } finally {
      process.exit(0);
    }
  });
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((error) => {
    console.error("启动失败：", error);
    process.exitCode = 1;
  });
}
