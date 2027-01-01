import crypto from "node:crypto";
import { KnowledgeError } from "./service.js";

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

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function bearerToken(req) {
  const header = String(req.headers.authorization || "");
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : "";
}

/**
 * HTTP adapter for the source freshness workflow. Public callers only see
 * version/status metadata; all review actions reuse the research-admin cookie.
 */
export function createKnowledgeRouter({ service, researchService = null, readJsonBody, sendJson, logger = console } = {}) {
  function adminAllowed(req) {
    if (!researchService?.adminAuthEnabled?.()) return false;
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[researchService.adminCookieName];
    return Boolean(researchService.verifyAdminCookieValue(token));
  }

  function cronAllowed(req) {
    const supplied = bearerToken(req);
    if (!supplied) return false;
    const dedicated = String(process.env.KNOWLEDGE_CRON_TOKEN || "");
    if (dedicated.length >= 16) return safeEqual(supplied, dedicated);
    if (researchService?.adminAuthEnabled?.()) return Boolean(researchService.verifyAdminToken?.(supplied));
    return false;
  }

  function fail(res, error, context) {
    if (error instanceof KnowledgeError) {
      sendJson(res, error.status, { error: { code: error.code, message: error.message } });
      return;
    }
    if (error?.statusCode === 413 || error?.code === "payload_too_large") {
      sendJson(res, 413, { error: { code: "payload_too_large", message: "请求内容过长。" } });
      return;
    }
    if (error?.statusCode === 400 || error?.code === "invalid_json") {
      sendJson(res, 400, { error: { code: "invalid_json", message: "请求内容不是有效的 JSON。" } });
      return;
    }
    logger?.error?.(`[knowledge] ${context}: ${error?.message || error}`);
    sendJson(res, 500, { error: { code: "knowledge_error", message: "知识更新服务暂时不可用，请稍后重试。" } });
  }

  async function body(req) {
    const parsed = await readJsonBody(req, 16384);
    if (parsed === null || parsed === undefined) return {};
    if (typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new KnowledgeError("请求内容格式无效。", { code: "bad_request" });
    }
    return parsed;
  }

  return async function handleKnowledge(req, res) {
    let pathname;
    try {
      pathname = new URL(req.url, "http://localhost").pathname;
    } catch {
      return false;
    }
    if (pathname === "/api/knowledge/status") {
      if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "不支持的请求方法。" } });
        return true;
      }
      if (!service) {
        sendJson(res, 503, { error: { code: "knowledge_unavailable", message: "知识更新服务尚未开启。" } });
        return true;
      }
      try {
        sendJson(res, 200, service.getPublicStatus());
      } catch (error) {
        fail(res, error, "public status");
      }
      return true;
    }
    if (!pathname.startsWith("/api/knowledge/admin/") && pathname !== "/api/knowledge/cron/check") return false;
    if (!service) {
      sendJson(res, 503, { error: { code: "knowledge_unavailable", message: "知识更新服务尚未开启。" } });
      return true;
    }
    try {
      if (pathname === "/api/knowledge/cron/check") {
        if (req.method !== "POST") {
          sendJson(res, 405, { error: { code: "method_not_allowed", message: "不支持的请求方法。" } });
          return true;
        }
        if (!cronAllowed(req)) {
          sendJson(res, 401, { error: { code: "cron_auth_required", message: "需要有效的定时检查令牌。" } });
          return true;
        }
        const result = service.startCheck({ trigger: "cron", by: "external" });
        sendJson(res, 202, {
          ...result,
          message: result.started ? "已开始检查公开来源，请稍后在后台查看核对结果。" : "已有检查正在进行，稍后会自动完成。",
        });
        return true;
      }

      if (!adminAllowed(req)) {
        sendJson(res, 401, { error: { code: "admin_auth_required", message: "请先登录研究管理后台。" } });
        return true;
      }

      if (pathname === "/api/knowledge/admin/overview") {
        if (req.method !== "GET") {
          sendJson(res, 405, { error: { code: "method_not_allowed", message: "不支持的请求方法。" } });
          return true;
        }
        sendJson(res, 200, await service.overview());
        return true;
      }

      if (pathname === "/api/knowledge/admin/check") {
        if (req.method !== "POST") {
          sendJson(res, 405, { error: { code: "method_not_allowed", message: "不支持的请求方法。" } });
          return true;
        }
        const payload = await body(req);
        let sourceIds = null;
        if (payload.sourceId !== undefined) {
          if (typeof payload.sourceId !== "string" || !/^[a-z0-9-]{2,80}$/i.test(payload.sourceId)) {
            throw new KnowledgeError("来源编号格式无效。", { code: "invalid_source" });
          }
          sourceIds = [payload.sourceId];
        }
        const result = service.startCheck({ trigger: "manual", by: "admin", sourceIds });
        sendJson(res, 202, {
          ...result,
          message: result.started ? "已开始检查，检查完成后会列出需要人工核对的变化。" : "已有检查正在进行，请稍候。",
        });
        return true;
      }

      const decision = /^\/api\/knowledge\/admin\/pending\/([a-z0-9_-]{2,80})\/(approve|reject)$/i.exec(pathname);
      if (decision) {
        if (req.method !== "POST") {
          sendJson(res, 405, { error: { code: "method_not_allowed", message: "不支持的请求方法。" } });
          return true;
        }
        const sourceId = decision[1];
        const action = decision[2];
        const payload = await body(req);
        if (action === "approve") {
          const result = await service.approve(sourceId, payload, { by: "admin" });
          sendJson(res, 200, {
            ...result,
            message: `已发布为知识版本 ${result.release.version}，线上知识库已热更新。`,
          });
        } else {
          const result = await service.reject(sourceId, payload, { by: "admin" });
          sendJson(res, 200, { ...result, message: result.rejected.message });
        }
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
