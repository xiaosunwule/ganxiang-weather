import crypto from "node:crypto";
import { createMemoryKnowledgeStore } from "./store.js";

export class KnowledgeError extends Error {
  constructor(message, { status = 400, code = "invalid_request" } = {}) {
    super(message);
    this.name = "KnowledgeError";
    this.status = status;
    this.code = code;
  }
}

class FetchProblem extends Error {
  constructor(message, { code = "fetch_failed", httpStatus = null } = {}) {
    super(message);
    this.name = "FetchProblem";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const DEFAULT_INTERVAL_MINUTES = 360;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_BYTES = 6 * 1024 * 1024;
const MAX_SNAPSHOT_CHARS = 50000;
const MAX_EXCERPT_CHARS = 900;
const MAX_REDIRECTS = 4;
const EDITABLE_FIELDS = ["title", "publisher", "date", "type", "usage"];

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function cleanText(value, max = 500) {
  return String(value ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);
}

function singleLine(value, max = 200) {
  return cleanText(value, max).replace(/\s+/g, " ").trim();
}

function isoNow(now) {
  const value = now();
  return value instanceof Date ? value : new Date(value);
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function parseIntervalMinutes(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_INTERVAL_MINUTES;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : DEFAULT_INTERVAL_MINUTES;
}

function sourceFields(source) {
  return {
    id: source.id,
    title: source.title,
    publisher: source.publisher,
    date: source.date,
    type: source.type,
    usage: source.usage,
    url: source.url,
  };
}

export function computeBaseFingerprint(data) {
  const payload = {
    hazards: data.hazards,
    faqs: data.faqs,
    cities: data.cities,
    sources: data.sources.map(sourceFields),
  };
  return sha256(JSON.stringify(payload)).slice(0, 8);
}

export function baseKnowledgeVersion(data, fingerprint = computeBaseFingerprint(data)) {
  const newest = data.sources.map((source) => String(source.date || "")).filter(Boolean).sort().at(-1) || "";
  const stamp = newest.replace(/-/g, "").slice(0, 8) || "initial";
  return `base-${stamp}-${fingerprint}`;
}

function decodeEntities(value) {
  return String(value)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, decimal) => {
      const code = Number(decimal);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&(nbsp|ensp|emsp);/gi, " ")
    .replace(/&(lt|gt|quot|apos);/gi, (_, name) => ({ lt: "<", gt: ">", quot: '"', apos: "'" })[name.toLowerCase()])
    .replace(/&amp;/gi, "&");
}

function decodeHtmlBuffer(buffer, contentType = "") {
  const header = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1];
  const head = buffer.subarray(0, 8192).toString("latin1");
  const metaDirect = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1];
  const httpEquiv = /<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([\w-]+)/i.exec(head)?.[1];
  const charset = String(header || metaDirect || httpEquiv || "utf-8").toLowerCase();
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return new TextDecoder("utf-8").decode(buffer);
  }
}

export function extractHtmlPage(buffer, contentType = "", url = "") {
  const html = decodeHtmlBuffer(buffer, contentType);
  const rawTitle = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || "";
  const title = singleLine(decodeEntities(rawTitle), 160);
  const withoutNoise = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const withBreaks = withoutNoise
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|table|ul|ol|header|footer|nav|blockquote|dd|dt)>/gi, "\n");
  const lines = decodeEntities(withBreaks.replace(/<[^>]*>/g, " "))
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u00a0\u200b\ufeff]/g, " ").replace(/[ \t\f\v]+/g, " ").trim())
    .filter(Boolean);
  const text = lines.join("\n").slice(0, MAX_SNAPSHOT_CHARS);
  if (!text) throw new FetchProblem("页面没有可读取的正文", { code: "empty" });
  return {
    kind: "html",
    title: title || new URL(url).pathname.split("/").filter(Boolean).pop() || "官方页面",
    text,
    hash: sha256(text),
    excerpt: text.slice(0, MAX_EXCERPT_CHARS),
  };
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function extractBinaryPage(buffer, contentType = "", url = "") {
  const hash = sha256(buffer);
  const name = new URL(url).pathname.split("/").filter(Boolean).pop() || "附件";
  let decodedName = name;
  try { decodedName = decodeURIComponent(name); } catch { /* keep raw */ }
  const isPdf = /pdf/i.test(contentType) || /\.pdf$/i.test(name);
  const kind = isPdf ? "pdf" : "binary";
  const label = isPdf ? "PDF 文档" : "附件";
  const text = [
    `文件类型：${label}`,
    `文件名：${decodedName}`,
    `大小：${formatBytes(buffer.length)}`,
    `文件指纹（SHA-256）：${hash}`,
  ].join("\n");
  return {
    kind,
    title: decodedName,
    text,
    hash,
    excerpt: `${label} · ${decodedName} · ${formatBytes(buffer.length)}\n文件指纹：${hash.slice(0, 24)}…`,
  };
}

export function prepareSnapshot({ buffer, contentType = "", url = "" }) {
  const lower = String(contentType).toLowerCase();
  const isPdf = lower.includes("pdf") || /\.pdf(?:$|[?#])/i.test(url);
  const isHtml = !isPdf && (lower.includes("html") || lower.includes("xml") || lower === "" || lower.includes("text/plain"));
  if (isPdf || !isHtml) return extractBinaryPage(buffer, lower, url);
  return extractHtmlPage(buffer, lower, url);
}

export function diffTexts(oldText, newText, maxLines = 90) {
  const before = String(oldText || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const after = String(newText || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (before.join("\n") === after.join("\n")) return "";
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < before.length - prefix
    && suffix < after.length - prefix
    && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) suffix += 1;
  const removed = before.slice(prefix, before.length - suffix);
  const added = after.slice(prefix, after.length - suffix);
  const lines = [];
  if (prefix) lines.push(`…前文有 ${prefix} 行未变化`);
  const removedCap = Math.max(4, Math.ceil(maxLines * 0.45));
  for (const line of removed.slice(0, removedCap)) lines.push(`- ${line.slice(0, 500)}`);
  if (removed.length > removedCap) lines.push(`…旧内容还有 ${removed.length - removedCap} 行未显示`);
  const addedCap = Math.max(4, maxLines - lines.length);
  for (const line of added.slice(0, addedCap)) lines.push(`+ ${line.slice(0, 500)}`);
  if (added.length > addedCap) lines.push(`…新内容还有 ${added.length - addedCap} 行未显示`);
  if (lines.length === 0) lines.push("检测到页面内容指纹发生变化。");
  return lines.join("\n");
}

function describeFetchProblem(error) {
  if (error instanceof FetchProblem) return { message: error.message, code: error.code, httpStatus: error.httpStatus || null };
  return { message: "暂时无法访问来源页面", code: "fetch_failed", httpStatus: null };
}

export async function fetchSource(url, {
  fetchImpl = globalThis.fetch,
  allowedHosts = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES,
} = {}) {
  if (typeof fetchImpl !== "function") throw new FetchProblem("当前运行环境不支持网页抓取", { code: "unsupported" });
  let current;
  try {
    current = new URL(url);
  } catch {
    throw new FetchProblem("来源网址格式不正确", { code: "bad_url" });
  }
  const allowed = allowedHosts instanceof Set ? allowedHosts : new Set(Array.from(allowedHosts || []).map((host) => String(host).toLowerCase()));
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    if (!/^https?:$/.test(current.protocol)) throw new FetchProblem("来源网址不是公开网页地址", { code: "bad_protocol" });
    if (allowed.size > 0 && !allowed.has(current.hostname.toLowerCase())) {
      throw new FetchProblem("页面跳转到了白名单以外的网址，已停止检查", { code: "host_not_allowed" });
    }
    const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined;
    let response;
    try {
      response = await fetchImpl(current.href, {
        method: "GET",
        redirect: "manual",
        signal,
        headers: {
          Accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "User-Agent": "GanxiangWeatherSourceCheck/1.0 (+https://ganxiang-weather.onrender.com/)",
        },
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") throw new FetchProblem("官网响应超时", { code: "timeout" });
      throw new FetchProblem("网络连接失败", { code: "network" });
    }
    if (!response || typeof response.status !== "number") throw new FetchProblem("官网返回了无效响应", { code: "bad_response" });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers?.get?.("location");
      try { await response.body?.cancel?.(); } catch { /* ignore */ }
      if (!location) throw new FetchProblem("官网跳转缺少目标地址", { code: "bad_redirect" });
      if (redirect === MAX_REDIRECTS) throw new FetchProblem("官网跳转次数过多", { code: "too_many_redirects" });
      try {
        current = new URL(location, current);
      } catch {
        throw new FetchProblem("官网跳转地址格式不正确", { code: "bad_redirect" });
      }
      continue;
    }
    if (response.status < 200 || response.status > 299) {
      try { await response.body?.cancel?.(); } catch { /* ignore */ }
      throw new FetchProblem(`官网返回 HTTP ${response.status}`, { code: "http_status", httpStatus: response.status });
    }
    const declared = Number(response.headers?.get?.("content-length") || 0);
    if (declared && declared > maxBytes) {
      try { await response.body?.cancel?.(); } catch { /* ignore */ }
      throw new FetchProblem("文件超过本地检查大小上限", { code: "too_large" });
    }
    let buffer;
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value);
          total += chunk.length;
          if (total > maxBytes) {
            try { await reader.cancel(); } catch { /* ignore */ }
            throw new FetchProblem("文件超过本地检查大小上限", { code: "too_large" });
          }
          chunks.push(chunk);
        }
      } catch (error) {
        if (error instanceof FetchProblem) throw error;
        throw new FetchProblem("读取官网内容时连接中断", { code: "read_failed" });
      }
      buffer = Buffer.concat(chunks, total);
    } else {
      buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > maxBytes) throw new FetchProblem("文件超过本地检查大小上限", { code: "too_large" });
    }
    if (buffer.length === 0) throw new FetchProblem("官网返回了空文件", { code: "empty" });
    return {
      buffer,
      status: response.status,
      contentType: String(response.headers?.get?.("content-type") || "").toLowerCase(),
      etag: response.headers?.get?.("etag") || null,
      lastModified: response.headers?.get?.("last-modified") || null,
      finalUrl: current.href,
    };
  }
  throw new FetchProblem("官网跳转次数过多", { code: "too_many_redirects" });
}

function linkedCounts(data, sourceId) {
  let hazards = 0;
  let faqs = 0;
  for (const hazard of data.hazards) if (Array.isArray(hazard.sourceRefs) && hazard.sourceRefs.includes(sourceId)) hazards += 1;
  for (const faq of data.faqs) if (Array.isArray(faq.sourceRefs) && faq.sourceRefs.includes(sourceId)) faqs += 1;
  return { hazards, faqs };
}

function emptyState() {
  return { sources: {}, pending: {}, lastRun: null };
}

function emptyOverlay(baseVersion, baseFingerprint) {
  return {
    version: baseVersion,
    sequence: 0,
    baseFingerprint,
    publishedAt: null,
    sources: {},
  };
}

/**
 * Source freshness and human-reviewed updates.
 *
 * Checks only compare and prepare candidates: a changed page never changes the
 * runtime knowledge data by itself. An administrator explicitly approves the
 * update (title, publisher, date, type, usage and a short review note), which
 * creates a versioned overlay, an audit record and calls onPublish for hot
 * reloading. Real-time weather warnings are deliberately out of scope.
 */
export function createKnowledgeService({
  data,
  store = createMemoryKnowledgeStore(),
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  logger = console,
  intervalMs = parseIntervalMinutes(process.env.KNOWLEDGE_CHECK_INTERVAL_MINUTES) * 60 * 1000,
  timeoutMs = parsePositiveInt(process.env.KNOWLEDGE_FETCH_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
  maxBytes = parsePositiveInt(process.env.KNOWLEDGE_FETCH_MAX_BYTES, DEFAULT_MAX_BYTES),
  onPublish = null,
  onRuntimeChange = null,
} = {}) {
  if (!data || !Array.isArray(data.sources) || !Array.isArray(data.hazards) || !Array.isArray(data.faqs)) {
    throw new Error("knowledge service requires the complete knowledge data");
  }
  const baseFingerprint = computeBaseFingerprint(data);
  const baseVersion = baseKnowledgeVersion(data, baseFingerprint);
  const allowedHosts = new Set(data.sources.map((source) => {
    try { return new URL(source.url).hostname.toLowerCase(); } catch { return null; }
  }).filter(Boolean));
  const baseSourceById = new Map(data.sources.map((source) => [source.id, source]));
  let record = null;
  let runtime = null;
  let checking = false;
  let checkPromise = Promise.resolve();
  let progress = null;
  let nextScheduledAt = null;
  let initialized = false;

  function effectiveVersion() {
    const overlay = record.overlay;
    if (!overlay.sequence) return baseVersion;
    if (overlay.baseFingerprint && overlay.baseFingerprint !== baseFingerprint) {
      return `${overlay.version}+${baseFingerprint.slice(0, 4)}`;
    }
    return overlay.version || `release-${overlay.sequence}`;
  }

  function statusCounts(sources) {
    const counts = { total: sources.length, normal: 0, pending: 0, error: 0, ignored: 0, unverified: 0 };
    for (const source of sources) {
      const status = source.checkStatus;
      if (status === "pending") counts.pending += 1;
      else if (status === "error") counts.error += 1;
      else if (status === "ignored") counts.ignored += 1;
      else if (status === "unchanged") counts.normal += 1;
      else counts.unverified += 1;
    }
    return counts;
  }

  function rebuildRuntime() {
    const overlay = record.overlay;
    const state = record.state;
    const version = effectiveVersion();
    const sources = data.sources.map((base) => {
      const published = overlay.sources?.[base.id] || null;
      const check = state.sources?.[base.id] || null;
      const merged = { ...base };
      if (published) {
        for (const field of EDITABLE_FIELDS) {
          if (typeof published[field] === "string" && published[field]) merged[field] = published[field];
        }
      }
      merged.checkedAt = check?.checkedAt || null;
      merged.checkStatus = state.pending?.[base.id] ? "pending" : (check?.status || "unverified");
      merged.lastCheckOk = check?.lastCheckOk ?? null;
      merged.lastCheckError = check?.lastCheckError || null;
      merged.verifiedAt = published?.verifiedAt || null;
      merged.reviewNote = published?.reviewNote || "";
      merged.sourceRevision = published?.version || null;
      merged.contentHash = published?.contentHash || check?.baselineHash || null;
      return merged;
    });
    const counts = statusCounts(sources);
    const checkedTimes = sources.map((source) => source.checkedAt).filter(Boolean).sort();
    runtime = {
      ...data,
      sources,
      knowledge: {
        version,
        baseVersion,
        baseFingerprint,
        publishedAt: overlay.publishedAt || null,
        lastCheckedAt: checkedTimes.at(-1) || null,
        sourceCount: sources.length,
        approvedSourceCount: Object.keys(overlay.sources || {}).length,
        pendingCount: counts.pending,
        counts,
        scheduleMinutes: intervalMs > 0 ? Math.round(intervalMs / 60000) : 0,
      },
    };
    return runtime;
  }

  function normalizeLoaded(next) {
    const overlay = { ...emptyOverlay(baseVersion, baseFingerprint), ...(next?.overlay || {}) };
    if (!overlay.sources || typeof overlay.sources !== "object") overlay.sources = {};
    if (!overlay.version) overlay.version = baseVersion;
    const state = { ...emptyState(), ...(next?.state || {}) };
    if (!state.sources || typeof state.sources !== "object") state.sources = {};
    if (!state.pending || typeof state.pending !== "object") state.pending = {};
    return {
      version: next?.version || overlay.version || baseVersion,
      overlay,
      state,
      updatedAt: next?.updatedAt || isoNow(now).toISOString(),
    };
  }

  async function persist() {
    record.version = effectiveVersion();
    record.updatedAt = isoNow(now).toISOString();
    await store.saveRecord({
      version: record.version,
      overlay: record.overlay,
      state: record.state,
      updatedAt: record.updatedAt,
    });
  }

  function pendingList() {
    return Object.values(record.state.pending || {}).map((pending) => {
      const base = baseSourceById.get(pending.sourceId);
      const published = record.overlay.sources?.[pending.sourceId] || {};
      const fields = { ...sourceFields(base) };
      if (record.state.sources?.[pending.sourceId]?.status === "pending" || pending) {
        for (const field of EDITABLE_FIELDS) if (published[field]) fields[field] = published[field];
      }
      return {
        id: pending.id,
        sourceId: pending.sourceId,
        ...fields,
        detectedAt: pending.detectedAt,
        oldHash: pending.oldHash,
        newHash: pending.newHash,
        pageTitle: pending.pageTitle || "",
        kind: pending.kind || "html",
        httpStatus: pending.httpStatus || null,
        diff: pending.diff || "",
        oldExcerpt: pending.oldExcerpt || "",
        newExcerpt: pending.newExcerpt || "",
        linked: linkedCounts(data, pending.sourceId),
        published: published.verifiedAt ? {
          title: published.title || base.title,
          publisher: published.publisher || base.publisher,
          date: published.date || base.date,
          type: published.type || base.type,
          usage: published.usage || base.usage,
          verifiedAt: published.verifiedAt,
          version: published.version || null,
          reviewNote: published.reviewNote || "",
        } : null,
      };
    });
  }

  async function executeCheck({ trigger = "manual", by = "admin", sourceIds = null } = {}) {
    const state = record.state;
    const selected = Array.isArray(sourceIds) && sourceIds.length
      ? sourceIds.map((id) => baseSourceById.get(id)).filter(Boolean)
      : data.sources;
    const startedAt = isoNow(now).toISOString();
    const counters = { total: selected.length, checked: 0, unchanged: 0, changed: 0, failed: 0, baseline: 0 };
    progress = { startedAt, trigger, by, done: 0, total: selected.length, currentSourceId: null };
    for (const base of selected) {
      progress.currentSourceId = base.id;
      let previous = state.sources[base.id];
      if (!previous) previous = state.sources[base.id] = {};
      let snapshot;
      try {
        const fetched = await fetchSource(base.url, { fetchImpl, allowedHosts, timeoutMs, maxBytes });
        snapshot = prepareSnapshot({ buffer: fetched.buffer, contentType: fetched.contentType, url: fetched.finalUrl });
        snapshot.httpStatus = fetched.status;
        snapshot.contentType = fetched.contentType;
        snapshot.finalUrl = fetched.finalUrl;
        snapshot.etag = fetched.etag;
        snapshot.lastModified = fetched.lastModified;
      } catch (error) {
        const problem = describeFetchProblem(error);
        previous.checkedAt = isoNow(now).toISOString();
        previous.lastCheckOk = false;
        previous.lastCheckError = problem.message;
        previous.lastCheckCode = problem.code;
        previous.httpStatus = problem.httpStatus;
        if (!state.pending[base.id]) previous.status = "error";
        counters.failed += 1;
        counters.checked += 1;
        progress.done += 1;
        continue;
      }
      const checkedAt = isoNow(now).toISOString();
      const common = {
        checkedAt,
        lastCheckOk: true,
        lastCheckError: null,
        lastCheckCode: null,
        httpStatus: snapshot.httpStatus,
        contentType: snapshot.contentType,
        finalUrl: snapshot.finalUrl,
        kind: snapshot.kind,
        pageTitle: snapshot.title,
        etag: snapshot.etag,
        lastModified: snapshot.lastModified,
      };
      const baselineHash = previous.baselineHash || null;
      if (!baselineHash) {
        Object.assign(previous, common, {
          status: "unchanged",
          baselineHash: snapshot.hash,
          snapshot: snapshot.text,
          excerpt: snapshot.excerpt,
          firstCheckedAt: previous.firstCheckedAt || checkedAt,
        });
        delete state.pending[base.id];
        counters.baseline += 1;
        counters.unchanged += 1;
      } else if (snapshot.hash === baselineHash) {
        Object.assign(previous, common, {
          status: previous.status === "ignored" ? "ignored" : "unchanged",
        });
        delete state.pending[base.id];
        counters.unchanged += 1;
      } else {
        const existing = state.pending[base.id];
        if (existing && existing.newHash === snapshot.hash) {
          Object.assign(previous, common, { status: "pending" });
          counters.unchanged += 1;
        } else {
          state.pending[base.id] = {
            id: `${base.id}:${snapshot.hash.slice(0, 10)}`,
            sourceId: base.id,
            detectedAt: checkedAt,
            oldHash: baselineHash,
            newHash: snapshot.hash,
            oldSnapshot: typeof previous.snapshot === "string" ? previous.snapshot : "",
            newSnapshot: snapshot.text,
            diff: diffTexts(previous.snapshot || "", snapshot.text),
            oldExcerpt: String(previous.snapshot || previous.excerpt || "").slice(0, MAX_EXCERPT_CHARS),
            newExcerpt: snapshot.excerpt,
            pageTitle: snapshot.title,
            kind: snapshot.kind,
            httpStatus: snapshot.httpStatus,
          };
          Object.assign(previous, common, { status: "pending" });
          counters.changed += 1;
        }
      }
      counters.checked += 1;
      progress.done += 1;
    }
    const finishedAt = isoNow(now).toISOString();
    state.lastRun = {
      startedAt,
      finishedAt,
      trigger,
      by,
      ...counters,
      pendingTotal: Object.keys(state.pending).length,
    };
    progress = null;
    nextScheduledAt = intervalMs > 0 ? new Date(isoNow(now).getTime() + intervalMs).toISOString() : null;
    await persist();
    rebuildRuntime();
    if (typeof onRuntimeChange === "function") await onRuntimeChange(runtime);
    return { ...state.lastRun };
  }

  const service = {
    baseVersion,
    baseFingerprint,

    async init() {
      await store.init();
      record = normalizeLoaded(await store.getRecord());
      initialized = true;
      rebuildRuntime();
      return service;
    },

    async close() {
      await store.close();
    },

    getRuntimeData() {
      if (!initialized) throw new Error("knowledge service is not initialized");
      return runtime;
    },

    getMeta() {
      return runtime.knowledge;
    },

    getVersion() {
      return runtime.knowledge.version;
    },

    setOnPublish(callback) {
      onPublish = typeof callback === "function" ? callback : null;
    },

    setOnRuntimeChange(callback) {
      onRuntimeChange = typeof callback === "function" ? callback : null;
    },

    getPublicStatus() {
      const knowledge = runtime.knowledge;
      return {
        version: knowledge.version,
        baseVersion: knowledge.baseVersion,
        publishedAt: knowledge.publishedAt,
        lastCheckedAt: knowledge.lastCheckedAt,
        pendingCount: knowledge.pendingCount,
        sourceCount: knowledge.sourceCount,
        counts: knowledge.counts,
      };
    },

    async overview() {
      const sources = runtime.sources.map((source) => {
        const published = record.overlay.sources?.[source.id] || {};
        const check = record.state.sources?.[source.id] || {};
        return {
          ...sourceFields(source),
          title: source.title,
          publisher: source.publisher,
          date: source.date,
          type: source.type,
          usage: source.usage,
          url: sourceFields(baseSourceById.get(source.id)).url,
          status: source.checkStatus,
          checkedAt: source.checkedAt,
          verifiedAt: source.verifiedAt,
          reviewNote: source.reviewNote,
          sourceRevision: source.sourceRevision,
          lastCheckOk: source.lastCheckOk,
          lastCheckError: source.lastCheckError,
          httpStatus: source.httpStatus,
          kind: check.kind || null,
          pageTitle: check.pageTitle || null,
          publishedAt: published.verifiedAt || null,
          linked: linkedCounts(data, source.id),
        };
      });
      const timeoutSafe = (promise, fallback) => Promise.race([
        promise,
        new Promise((resolve) => setTimeout(() => resolve(fallback), 2500)),
      ]);
      const releases = await timeoutSafe(store.listReleases(20), []);
      return {
        knowledge: runtime.knowledge,
        counts: runtime.knowledge.counts,
        running: checking,
        progress: checking && progress ? { ...progress } : null,
        lastRun: record.state.lastRun || null,
        nextScheduledAt,
        schedule: {
          enabled: intervalMs > 0,
          intervalMinutes: intervalMs > 0 ? Math.round(intervalMs / 60000) : 0,
          note: intervalMs > 0
            ? "实例运行时按间隔检查；休眠期间会暂停，可用外部定时任务调用检查接口。"
            : "未启用进程内定期检查，可由外部调度调用检查接口。",
        },
        pending: pendingList(),
        sources,
        releases: Array.isArray(releases) ? releases : [],
      };
    },

    startCheck(options = {}) {
      if (checking) return { started: false, running: true };
      checking = true;
      progress = null;
      checkPromise = executeCheck(options)
        .catch((error) => {
          logger?.error?.(`[knowledge] check failed: ${error?.message || error}`);
          return null;
        })
        .finally(() => {
          checking = false;
          progress = null;
        });
      return { started: true, running: true };
    },

    async runCheck(options = {}) {
      if (checking) throw new KnowledgeError("正在检查来源，请稍候。", { status: 409, code: "check_running" });
      checking = true;
      try {
        return await executeCheck(options);
      } finally {
        checking = false;
        progress = null;
      }
    },

    async whenIdle() {
      await checkPromise;
    },

  async approve(sourceId, payload = {}, { by = "admin" } = {}) {
    if (checking) throw new KnowledgeError("正在检查官网来源，请等本次检查完成后再审核。", { status: 409, code: "check_running" });
    const pending = record.state.pending?.[sourceId];
      if (!pending) throw new KnowledgeError("这条来源没有待审核的更新。", { status: 404, code: "no_pending_update" });
      const base = baseSourceById.get(sourceId);
      if (!base) throw new KnowledgeError("来源不存在。", { status: 404, code: "source_not_found" });
      const current = record.overlay.sources?.[sourceId] || {};
      const provided = payload && typeof payload === "object" ? payload : {};
      const fields = {};
      for (const field of EDITABLE_FIELDS) {
        const fallback = current[field] || base[field] || "";
        const raw = Object.prototype.hasOwnProperty.call(provided, field) ? provided[field] : fallback;
        fields[field] = field === "date" ? singleLine(raw, 20) : singleLine(raw, field === "usage" ? 320 : field === "title" ? 180 : 140);
      }
      if (fields.title.length < 2) throw new KnowledgeError("请填写来源标题。", { code: "invalid_title" });
      if (fields.publisher.length < 2) throw new KnowledgeError("请填写发布机构。", { code: "invalid_publisher" });
      if (fields.type.length < 2) throw new KnowledgeError("请填写来源类型。", { code: "invalid_type" });
      if (fields.usage.length < 2) throw new KnowledgeError("请填写来源用途。", { code: "invalid_usage" });
      if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(fields.date)) throw new KnowledgeError("发布日期格式应为 YYYY-MM-DD。", { code: "invalid_date" });
      const note = cleanText(provided.note ?? "", 600);
      if (provided.note !== undefined && provided.note !== null && cleanText(provided.note, 10000).length > 600) {
        throw new KnowledgeError("核对说明请控制在 600 字以内。", { code: "note_too_long" });
      }
      const at = isoNow(now).toISOString();
      const overlay = structuredClone(record.overlay);
      const state = structuredClone(record.state);
      const sequence = (Number(overlay.sequence) || 0) + 1;
      const version = `${at.slice(0, 10).replace(/-/g, ".")}.${sequence}`;
      overlay.sequence = sequence;
      overlay.version = version;
      overlay.baseFingerprint = baseFingerprint;
      overlay.publishedAt = at;
      overlay.sources[sourceId] = {
        ...(overlay.sources[sourceId] || {}),
        ...fields,
        verifiedAt: at,
        verifiedBy: by,
        reviewNote: note,
        version,
        contentHash: pending.newHash,
      };
      const checkState = state.sources[sourceId] || (state.sources[sourceId] = {});
      checkState.baselineHash = pending.newHash;
      checkState.snapshot = pending.newSnapshot;
      checkState.excerpt = pending.newExcerpt || String(pending.newSnapshot || "").slice(0, MAX_EXCERPT_CHARS);
      checkState.status = "unchanged";
      checkState.lastCheckOk = true;
      checkState.lastCheckError = null;
      checkState.lastCheckCode = null;
      checkState.checkedAt = checkState.checkedAt || at;
      checkState.approvedAt = at;
      checkState.ignoredAt = null;
      checkState.ignoredNote = null;
      delete state.pending[sourceId];
      const nextRecord = {
        ...record,
        version,
        overlay,
        state,
        updatedAt: at,
      };
      const release = {
        version,
        publishedAt: at,
        publishedBy: by,
        summary: `${fields.title}：${note || "核对来源元数据并发布更新"}`,
        changes: {
          sourceId,
          fields: { ...fields, note },
          previousHash: pending.oldHash,
          newHash: pending.newHash,
          kind: pending.kind || "html",
          pageTitle: pending.pageTitle || "",
        },
      };
      await store.commitRelease({ record: nextRecord, release });
      record = nextRecord;
      rebuildRuntime();
      if (typeof onRuntimeChange === "function") await onRuntimeChange(runtime);
      if (typeof onPublish === "function") await onPublish(runtime);
      return { release, knowledge: runtime.knowledge, source: runtime.sources.find((source) => source.id === sourceId) };
    },

  async reject(sourceId, payload = {}, { by = "admin" } = {}) {
    if (checking) throw new KnowledgeError("正在检查官网来源，请等本次检查完成后再审核。", { status: 409, code: "check_running" });
    const pending = record.state.pending?.[sourceId];
      if (!pending) throw new KnowledgeError("这条来源没有待审核的更新。", { status: 404, code: "no_pending_update" });
      const base = baseSourceById.get(sourceId);
      if (!base) throw new KnowledgeError("来源不存在。", { status: 404, code: "source_not_found" });
      const note = cleanText(payload?.note ?? "", 300);
      const at = isoNow(now).toISOString();
      const state = structuredClone(record.state);
      const checkState = state.sources[sourceId] || (state.sources[sourceId] = {});
      checkState.baselineHash = pending.newHash;
      checkState.snapshot = pending.newSnapshot;
      checkState.excerpt = pending.newExcerpt || String(pending.newSnapshot || "").slice(0, MAX_EXCERPT_CHARS);
      checkState.status = "ignored";
      checkState.lastCheckOk = true;
      checkState.lastCheckError = null;
      checkState.lastCheckCode = null;
      checkState.ignoredAt = at;
      checkState.ignoredBy = by;
      checkState.ignoredNote = note;
      delete state.pending[sourceId];
      record.state = state;
      await persist();
      rebuildRuntime();
      if (typeof onRuntimeChange === "function") await onRuntimeChange(runtime);
      return {
        rejected: {
          sourceId,
          title: base.title,
          ignoredAt: at,
          note,
          message: "已忽略本次变化并更新比对基线，线上知识内容未改动。",
        },
        knowledge: runtime.knowledge,
      };
    },
  };

  return service;
}

export { EDITABLE_FIELDS };
