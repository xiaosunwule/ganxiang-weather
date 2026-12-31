import { ResearchError } from "./service.js";

function parseCookies(header = "") {
  const cookies = {};
  for (const part of String(header).split(";")) {
    const index = part.indexOf("=");
    if (index < 1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

function clientIp(req) {
  const forwarded = process.env.TRUST_PROXY === "1" ? String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() : "";
  return forwarded || req.socket.remoteAddress || "unknown";
}

function clientId(req) {
  const raw = String(req.headers["x-client-id"] || "");
  return /^gx-[A-Za-z0-9-]{12,64}$/.test(raw) ? raw : "";
}

function isSecureRequest(req) {
  if (process.env.RESEARCH_COOKIE_SECURE === "1") return true;
  if (process.env.TRUST_PROXY === "1" && /^https$/i.test(String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim())) return true;
  return Boolean(req.socket.encrypted);
}

/**
 * HTTP adapter for the anonymous research service. All messages are generic;
 * no answer key, token or database error detail is returned to a participant.
 */
export function createResearchRouter({ service, readJsonBody, sendJson, sendText, logger = console }) {
  const loginAttempts = new Map();
  const sessionCreates = new Map();
  const sessionCreatesByIp = new Map();

  function allow(map, key, max, windowMs) {
    const now = Date.now();
    const recent = (map.get(key) || []).filter((time) => now - time < windowMs);
    if (recent.length >= max) {
      map.set(key, recent);
      return false;
    }
    recent.push(now);
    map.set(key, recent);
    if (map.size > 2000) {
      for (const [bucketKey, times] of map) {
        if (!times.length || now - times[times.length - 1] > windowMs) map.delete(bucketKey);
      }
    }
    return true;
  }

  function fail(res, error, context = "") {
    if (error instanceof ResearchError) {
      sendJson(res, error.status, { error: { code: error.code, message: error.message } });
      return;
    }
    logger.warn?.(`[research] ${context} error=${error?.code || error?.message || "unknown"}`);
    sendJson(res, 503, { error: { code: "research_unavailable", message: "调研服务暂时不可用，请稍后再试。" } });
  }

  async function jsonBody(req) {
    const contentType = String(req.headers["content-type"] || "").toLowerCase();
    if (!contentType.includes("application/json")) {
      throw new ResearchError(415, "unsupported_media_type", "请求体必须是 application/json。");
    }
    try {
      const body = await readJsonBody(req, 65536);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new ResearchError(400, "bad_request", "请求体格式无效。");
      }
      return body;
    } catch (error) {
      if (error instanceof ResearchError) throw error;
      throw new ResearchError(error.statusCode || 400, error.code || "invalid_json", error.message || "请求体无效。");
    }
  }

  function methodNotAllowed(res, allowed) {
    sendJson(res, 405, { error: { code: "method_not_allowed", message: "请求方法不支持。" } }, { Allow: allowed });
  }

  function requireService() {
    if (!service) throw new ResearchError(503, "research_unavailable", "匿名调研尚未开启。");
    return service;
  }

  function requireAdmin(req, res) {
    if (!service) {
      sendJson(res, 503, { error: { code: "research_unavailable", message: "匿名调研尚未开启。" } });
      return false;
    }
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[service.adminCookieName];
    if (!service.verifyAdminCookieValue(token)) {
      sendJson(res, 401, { error: { code: "admin_auth_required", message: "请先登录研究管理后台。" } });
      return false;
    }
    return true;
  }

  function setAdminCookie(req, res, value, maxAge) {
    const secure = isSecureRequest(req) ? "; Secure" : "";
    res.setHeader("Set-Cookie", `${service.adminCookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
  }

  return async function handleResearchRequest(req, res, url) {
    const pathname = url.pathname;
    if (!pathname.startsWith("/api/research")) return false;

    try {
      if (pathname === "/api/research/status") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET"), true;
        if (!service) {
          sendJson(res, 200, { configured: false, open: false });
          return true;
        }
        sendJson(res, 200, await service.getStatus());
        return true;
      }

      if (pathname === "/api/research/sessions") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST"), true;
        const current = requireService();
        // 同一教室/校园网可能共用出口 IP：每位匿名访客按设备独立计数，
        // 同时为同一 IP 保留足够高的总配额，避免 500 人同时参与时互相误伤。
        const actor = clientId(req) ? `client:${clientId(req)}` : `ip:${clientIp(req)}`;
        const perClientOk = allow(sessionCreates, actor, 12, 60 * 60 * 1000);
        const perIpOk = allow(sessionCreatesByIp, clientIp(req), 3000, 60 * 60 * 1000);
        if (!perClientOk || !perIpOk) {
          throw new ResearchError(429, "rate_limited", "创建调研记录过于频繁，请稍后再试。");
        }
        const body = await jsonBody(req);
        sendJson(res, 201, await current.createSession(body));
        return true;
      }

      const sessionMatch = pathname.match(/^\/api\/research\/sessions\/([0-9a-fA-F-]{36})(?:\/(pre|task-complete|post|submit|events))?$/);
      if (sessionMatch) {
        const sessionId = sessionMatch[1];
        const action = sessionMatch[2] || null;
        const current = requireService();
        if (!action) {
          if (req.method !== "GET") return methodNotAllowed(res, "GET"), true;
          sendJson(res, 200, await current.getSessionView(sessionId));
          return true;
        }
        if (req.method !== "POST") return methodNotAllowed(res, "POST"), true;
        if (action === "events") {
          const body = await jsonBody(req);
          sendJson(res, 200, await current.addEvent(sessionId, body));
          return true;
        }
        const body = await jsonBody(req);
        if (action === "pre") sendJson(res, 200, await current.submitPre(sessionId, body));
        else if (action === "task-complete") sendJson(res, 200, await current.completeTask(sessionId, body));
        else if (action === "post") sendJson(res, 200, await current.submitPost(sessionId, body));
        else if (action === "submit") sendJson(res, 200, await current.submitFinal(sessionId, body));
        return true;
      }

      if (pathname === "/api/research/admin/login") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST"), true;
        const current = requireService();
        if (!current.adminAuthEnabled()) {
          sendJson(res, 503, { error: { code: "admin_unavailable", message: "研究管理后台尚未配置。" } });
          return true;
        }
        const key = clientIp(req);
        if (!allow(loginAttempts, key, 8, 15 * 60 * 1000)) {
          sendJson(res, 429, { error: { code: "login_rate_limited", message: "尝试次数过多，请稍后再试。" } });
          return true;
        }
        const body = await jsonBody(req);
        if (!current.verifyAdminToken(typeof body.token === "string" ? body.token : "")) {
          sendJson(res, 401, { error: { code: "invalid_admin_token", message: "管理口令不正确。" } });
          return true;
        }
        loginAttempts.delete(key);
        setAdminCookie(req, res, current.issueAdminCookieValue(), current.adminTtlSeconds);
        sendJson(res, 200, { ok: true, expiresInSeconds: current.adminTtlSeconds });
        return true;
      }

      if (pathname === "/api/research/admin/logout") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST"), true;
        if (service) setAdminCookie(req, res, "", 0);
        sendJson(res, 200, { ok: true });
        return true;
      }

      if (pathname === "/api/research/admin/summary") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET"), true;
        if (!requireAdmin(req, res)) return true;
        sendJson(res, 200, await service.getAdminSummary());
        return true;
      }

      if (pathname === "/api/research/admin/export.csv") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET"), true;
        if (!requireAdmin(req, res)) return true;
        const csv = await service.getAdminCsv();
        sendText(res, 200, `\uFEFF${csv}\r\n`, "text/csv; charset=utf-8", {
          "Content-Disposition": 'attachment; filename="ganxiang-research-anonymous.csv"',
        });
        return true;
      }

      sendJson(res, 404, { error: { code: "not_found", message: "接口不存在。" } });
      return true;
    } catch (error) {
      fail(res, error, `${req.method} ${pathname}`);
      return true;
    }
  };
}
