import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import fs from "node:fs";
import { createApp } from "../server.js";

const localConfig = { enabled: false, apiKey: "", baseUrl: "", model: "", timeoutMs: 5000 };

async function withServer(fn, { config = localConfig, rateLimit = 0 } = {}) {
  const { server } = createApp({ config, rateLimit, logger: {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function ask(base, body, headers = {}) {
  const response = await fetch(`${base}/api/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  let payload = null;
  try { payload = await response.json(); } catch { /* ignore */ }
  return { response, payload };
}

function rawGet(base, pathname, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${pathname}`, { method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("目录接口、健康检查与首页安全响应头", async () => {
  await withServer(async (base) => {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.mode.type, "local");
    assert.equal(healthJson.knowledge.hazards, 18);
    assert.equal(healthJson.knowledge.levels, 52);
    assert.equal(healthJson.knowledge.faqs, 23);
    assert.equal(healthJson.knowledge.documents, 93);

    const catalogRes = await fetch(`${base}/api/catalog`);
    assert.equal(catalogRes.status, 200);
    const catalog = await catalogRes.json();
    assert.equal(catalog.cities.length, 11);
    assert.equal(catalog.hazards.length, 18);
    assert.equal(catalog.sources.length, 40);
    assert.equal(catalog.mode.type, "local");
    assert.equal(catalog.mode.apiKey, undefined);
    assert.ok(catalog.featuredQuestions.length >= 3);
    assert.ok(catalog.officialChannels.every((channel) => /^https?:\/\//.test(channel.url)));
    assert.equal(JSON.stringify(catalog).includes("apiKey"), false);

    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type"), /text\/html/);
    const csp = home.headers.get("content-security-policy");
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(home.headers.get("x-content-type-options"), "nosniff");
    const html = await home.text();
    assert.match(html, /赣象卫士/);
    assert.match(html, /AI 生成/);

    // Regression: every dynamic inline SVG icon must carry the base size and stroke rules.
    // Two new icon contexts once rendered as giant black circles because bare SVGs default to 300×150 and black fill.
    const appSource = await (await fetch(`${base}/app.js`)).text();
    const cssSource = await (await fetch(`${base}/styles.css`)).text();
    assert.match(appSource, /<svg class="ui-icon/);
    assert.match(cssSource, /\.ui-icon\s*\{[^}]*width:\s*1em;[^}]*height:\s*1em;[^}]*fill:\s*none;[^}]*stroke:\s*currentColor;/s);
    assert.match(cssSource, /\.overview-caveat svg\s*\{[^}]*width:\s*15px;[^}]*height:\s*15px;/s);
    assert.match(cssSource, /\.answer-chip svg\s*\{[^}]*width:\s*14px;[^}]*height:\s*14px;/s);
  });
});

test("问答 API：正常回答、输入校验、方法/媒体类型校验", async () => {
  await withServer(async (base) => {
    const ok = await ask(base, { question: "暴雨红色预警，我该怎么做？", city: "nanchang" });
    assert.equal(ok.response.status, 200);
    assert.equal(ok.payload.mode, "local");
    assert.equal(ok.payload.aiGenerated, false);
    assert.equal(ok.payload.answer.signal.label, "暴雨红色预警");
    assert.equal(ok.payload.meta.intent, "hazard");
    assert.ok(ok.payload.citations.length >= 4);
    assert.ok(ok.payload.followups.length === 3);
    assert.equal(ok.response.headers.get("cache-control"), "no-store");

    const empty = await ask(base, { question: "   " });
    assert.equal(empty.response.status, 400);
    assert.equal(empty.payload.error.code, "empty_question");

    const tooLong = await ask(base, { question: "雨".repeat(301) });
    assert.equal(tooLong.response.status, 400);
    assert.equal(tooLong.payload.error.code, "question_too_long");

    const invalidCity = await ask(base, { question: "暴雨红色预警怎么办？", city: "not-a-city" });
    assert.equal(invalidCity.response.status, 200);
    assert.match(invalidCity.payload.answer.localTip, /南昌/);

    const wrongType = await fetch(`${base}/api/ask`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ question: "暴雨怎么办？" }),
    });
    assert.equal(wrongType.status, 415);

    const wrongMethod = await fetch(`${base}/api/ask`);
    assert.equal(wrongMethod.status, 405);

    const invalidJson = await fetch(`${base}/api/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    assert.equal(invalidJson.status, 400);
    const invalidJsonBody = await invalidJson.json();
    assert.equal(invalidJsonBody.error.code, "invalid_json");

    const unknown = await fetch(`${base}/api/does-not-exist`);
    assert.equal(unknown.status, 404);
  });
});

test("安全边界：静态文件路径穿越被拒绝、超长请求体返回 413", async () => {
  await withServer(async (base) => {
    for (const pathname of ["/..%2fserver.js", "/%2e%2e%2fpackage.json", "/..%5cserver.js"]) {
      const response = await fetch(`${base}${pathname}`);
      assert.notEqual(response.status, 200, `${pathname} 不应可访问`);
      const body = await response.text();
      assert.equal(body.includes("createApp"), false);
    }

    const huge = JSON.stringify({ question: "雨".repeat(40000) });
    const response = await fetch(`${base}/api/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: huge,
    });
    assert.equal(response.status, 413);
    const payload = await response.json();
    assert.equal(payload.error.code, "payload_too_large");
  });
});

test("实时问题由本地护栏处理，不猜测此刻天气", async () => {
  await withServer(async (base) => {
    const result = await ask(base, { question: "现在有暴雨吗？", city: "nanchang" });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.mode, "guardrail");
    assert.equal(result.payload.aiGenerated, false);
    assert.equal(result.payload.meta.guardrail, true);
    assert.match(result.payload.answer.lead, /无法确认/);
    assert.match(result.payload.followups.join(" "), /暴雨|强对流/);
  });
});

test("天气预报类问题说明能力边界并返回可点击官方链接，而不是城市风险清单", async () => {
  await withServer(async (base) => {
    const result = await ask(base, { question: "明天是什么天气？", city: "nanchang" });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.mode, "guardrail");
    assert.equal(result.payload.aiGenerated, false);
    assert.equal(result.payload.meta.guardrail, true);
    assert.equal(result.payload.meta.weatherLookupType, "forecast");
    assert.equal(result.payload.meta.weatherLookupLabel, "天气预报查询");
    assert.match(result.payload.answer.headline, /天气预报我查不到/);
    assert.doesNotMatch(result.payload.answer.headline, /天气风险清单/);
    assert.match(result.payload.answer.lead, /你问的是天气预报查询/);
    assert.match(result.payload.answer.lead, /无法确认/);
    assert.match(result.payload.answer.lead, /不接实时天气、天气预报/);
    assert.equal(result.payload.answer.sections[0].title, "你问的问题属于");
    assert.equal(result.payload.answer.sections[1].title, "我能帮你做什么");
    assert.ok(result.payload.answer.sections[1].items.some((item) => item.includes("预警信号")));
    assert.ok(result.payload.answer.sections.some((section) => section.title === "现在去官方查"));
    assert.ok(result.payload.answer.officialLinks.some((link) => link.url === "https://www.weather.com.cn/"));
    assert.ok(result.payload.answer.officialLinks.some((link) => link.url === "https://weather.cma.cn/web/alarm/map.html"));
    assert.equal(result.payload.answer.officialLinks.length, 3);
    assert.ok(result.payload.followups.join(" ").match(/暴雨|强对流/));
  });
});

test("切换任意地级市后，本地风险问答与快捷追问都属于当前城市", async () => {
  await withServer(async (base) => {
    const catalog = await (await fetch(`${base}/api/catalog`)).json();
    const localPrompt = catalog.featuredQuestions.find((item) => item.localRisk);
    assert.ok(localPrompt);
    assert.match(localPrompt.text, /所在城市/);
    assert.doesNotMatch(localPrompt.text, /南昌/);
    const oldHistory = [
      { role: "user", content: "南昌常见的灾害有哪些？" },
      { role: "assistant", content: "南昌市：这份天气风险清单请收好" },
    ];
    for (const city of catalog.cities) {
      const result = await ask(base, { question: "常见的灾害有哪些？", city: city.id, history: oldHistory });
      assert.equal(result.response.status, 200, city.name);
      assert.equal(result.payload.meta.intent, "city", city.name);
      assert.equal(result.payload.meta.localRisk, true, city.name);
      assert.equal(result.payload.meta.effectiveQuestion, "常见的灾害有哪些？", city.name);
      assert.match(result.payload.answer.headline, new RegExp(city.name), city.name);
      assert.match(result.payload.answer.lead, new RegExp(city.intro.slice(0, 6)), city.name);
      assert.ok(result.payload.answer.sections.some((section) => section.title === "本地一句话"), city.name);
      assert.ok(result.payload.followups.every((item) => item.includes(city.shortName) || !item.includes("常见的灾害")), city.name);
      if (city.id !== "nanchang") assert.doesNotMatch(result.payload.answer.headline, /南昌/, city.name);
    }

    // 原句明确点名城市时，仍优先按原句回答。
    const named = await ask(base, { question: "南昌常见的灾害有哪些？", city: "jiujiang" });
    assert.equal(named.payload.meta.intent, "city");
    assert.match(named.payload.answer.headline, /南昌市/);

    const appSource = await (await fetch(`${base}/app.js`)).text();
    assert.match(appSource, /message\.role === 'assistant' && message\.answer && message\.cityId === state\.cityId/);
    assert.match(appSource, /if \(message\.cityId !== state\.cityId\) return false;/);
  });
});

test("请求限流生效", async () => {
  await withServer(async (base) => {
    const first = await ask(base, { question: "暴雨红色预警怎么办？" });
    const second = await ask(base, { question: "雷电橙色预警怎么办？" });
    const third = await ask(base, { question: "高温红色预警怎么办？" });
    assert.equal(first.response.status, 200);
    assert.equal(second.response.status, 200);
    assert.equal(third.response.status, 429);
    assert.equal(third.payload.error.code, "rate_limited");
  }, { rateLimit: 2 });
});

test("首页科普视频支持分段播放，语音权限仅开放同源页面", async () => {
  await withServer(async (base) => {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("permissions-policy"), /microphone=\(self\)/);
    const html = await home.text();
    assert.match(html, /id="explainerVideo"/);
    assert.match(html, /id="voiceBtn"/);
    assert.match(html, /href="\/home\.css"/);

    const appSource = await (await fetch(`${base}/app.js`)).text();
    assert.match(appSource, /function setupExplainerVideo\(\)/);
    assert.match(appSource, /function setupVoiceInput\(\)/);
    const homeCss = await fetch(`${base}/home.css`);
    assert.equal(homeCss.status, 200);
    assert.match(await homeCss.text(), /\.gx-hero/);

    const videoUrl = `${base}/media/explainer.mp4`;
    const head = await fetch(videoUrl, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-type"), "video/mp4");
    assert.equal(head.headers.get("accept-ranges"), "bytes");
    const total = Number(head.headers.get("content-length"));
    assert.ok(total > 1_000_000);

    const first = await fetch(videoUrl, { headers: { Range: "bytes=0-1023" } });
    assert.equal(first.status, 206);
    assert.equal(first.headers.get("content-range"), `bytes 0-1023/${total}`);
    assert.equal(first.headers.get("content-length"), "1024");
    const firstBytes = Buffer.from(await first.arrayBuffer());
    assert.equal(firstBytes.length, 1024);
    assert.equal(firstBytes.toString("ascii", 4, 8), "ftyp");

    const tail = await fetch(videoUrl, { headers: { Range: "bytes=-256" } });
    assert.equal(tail.status, 206);
    assert.equal(tail.headers.get("content-range"), `bytes ${total - 256}-${total - 1}/${total}`);
    assert.equal((await tail.arrayBuffer()).byteLength, 256);

    const invalid = await fetch(videoUrl, { headers: { Range: `bytes=${total}-` } });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get("content-range"), `bytes */${total}`);

    const poster = await fetch(`${base}/media/explainer-poster.webp`);
    assert.equal(poster.status, 200);
    assert.equal(poster.headers.get("content-type"), "image/webp");
  });
});

test("玻璃柔光主题与可访问导航：令牌、页面顺序、动效脚本和无脚本兜底", async () => {
  await withServer(async (base) => {
    const homeResponse = await fetch(`${base}/`);
    assert.equal(homeResponse.status, 200);
    const html = await homeResponse.text();
    const tokensAt = html.indexOf('href="/tokens.css"');
    const baseAt = html.indexOf('href="/styles.css"');
    const glassAt = html.indexOf('href="/glass.css"');
    const navbarAt = html.indexOf('href="/navbar.css"');
    assert.ok(tokensAt > 0 && tokensAt < baseAt && baseAt < glassAt && glassAt < navbarAt, "theme order");
    assert.match(html, /<body[^>]*class="[^"]*gx-v2/);
    assert.match(html, /id="gxQuickMenu"/);
    assert.match(html, /id="gxMenuToggle"/);
    assert.match(html, /src="\/navbar\.js" defer/);
    for (const id of ["understand", "ask", "signals", "cities", "sources"]) {
      assert.match(html, new RegExp(`data-gx-tab="${id}"`), id);
      assert.match(html, new RegExp(`id="${id}"`), id);
    }

    const tokens = await (await fetch(`${base}/tokens.css`)).text();
    assert.match(tokens, /--color-bg:\s*#EAF0F6/);
    assert.match(tokens, /--color-primary:\s*#CC4520/);
    assert.match(tokens, /--color-accent:\s*#2B6CB0/);
    assert.match(tokens, /--radius:\s*18px/);
    assert.match(tokens, /--glass-blur:\s*blur\(20px\)/);
    assert.match(tokens, /--font-display:\s*var\(--font-sans\)/);
    assert.match(tokens, /radial-gradient\(circle at 20% 15%, #FFD9C7/);
    assert.match(tokens, /radial-gradient\(circle at 85% 70%, #C9E2FF/);

    const glassResponse = await fetch(`${base}/glass.css`);
    assert.equal(glassResponse.status, 200);
    const glass = await glassResponse.text();
    assert.match(glass, /body\.gx-v2/);
    assert.match(glass, /body\.research-body/);
    assert.match(glass, /body\.admin-body/);
    assert.match(glass, /backdrop-filter:\s*var\(--glass-blur\)/);

    const navbarCss = await (await fetch(`${base}/navbar.css`)).text();
    assert.match(navbarCss, /网页导航栏 改写自 HyperUI/);
    assert.match(navbarCss, /--nav-indicator-x/);
    assert.match(navbarCss, /0\.38s var\(--spring\)/);
    assert.match(navbarCss, /:not\(\.gx-nav-ready\)\s+\.gx-quick-menu/);
    assert.match(navbarCss, /backdrop-filter:\s*blur\(24px\)/);

    const navbarJsResponse = await fetch(`${base}/navbar.js`);
    assert.equal(navbarJsResponse.status, 200);
    const navbarJs = await navbarJsResponse.text();
    assert.match(navbarJs, /网页导航栏 改写自 HyperUI/);
    assert.match(navbarJs, /^\/\*[\s\S]*?\*\/\s*\(\(\) => \{/);
    assert.match(navbarJs, /scrollToTarget/);
    assert.match(navbarJs, /aria-current/);
    assert.match(navbarJs, /classList\.add\('gx-nav-ready'\)/);

    for (const route of ["/research", "/admin/research"]) {
      const page = await (await fetch(`${base}${route}`)).text();
      assert.match(page, /href="\/tokens\.css"/, route);
      assert.match(page, /href="\/glass\.css"/, route);
    }

    const canvas = await (await fetch(`${base}/action-card-image.js`)).text();
    assert.match(canvas, /bg:\s*'#EAF0F6'/);
    assert.match(canvas, /dontBg:\s*'#AD3716'/);
    assert.match(canvas, /dontInk:\s*'#FFFFFF'/);
  });
});

test("首屏加速：静态资源和目录使用 Brotli/Gzip 压缩，带 ETag 与缓存策略", async () => {
  await withServer(async (base) => {
    const fileSize = fs.statSync(new URL("../public/glass.css", import.meta.url)).size;
    const br = await rawGet(base, "/glass.css", { headers: { "Accept-Encoding": "gzip, br" } });
    assert.equal(br.status, 200);
    assert.equal(br.headers["content-encoding"], "br");
    assert.match(br.headers.vary, /Accept-Encoding/i);
    assert.match(br.headers["cache-control"], /max-age=3600/);
    assert.equal(Number(br.headers["content-length"]), br.body.length);
    assert.ok(br.body.length < fileSize * 0.35, "Brotli 应显著减小 CSS");
    assert.equal(zlib.brotliDecompressSync(br.body).length, fileSize);
    assert.ok(br.headers.etag);

    const gz = await rawGet(base, "/glass.css", { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(gz.status, 200);
    assert.equal(gz.headers["content-encoding"], "gzip");
    assert.equal(gz.body[0], 0x1f);
    assert.equal(gz.body[1], 0x8b);
    assert.ok(gz.body.length < fileSize * 0.4, "Gzip 应显著减小 CSS");
    assert.equal(zlib.gunzipSync(gz.body).length, fileSize);

    const identity = await rawGet(base, "/glass.css", { headers: { "Accept-Encoding": "identity" } });
    assert.equal(identity.headers["content-encoding"], undefined);
    assert.equal(identity.body.length, fileSize);
    assert.equal(identity.headers["content-length"], String(fileSize));

    const notModified = await rawGet(base, "/glass.css", {
      headers: { "Accept-Encoding": "br", "If-None-Match": br.headers.etag },
    });
    assert.equal(notModified.status, 304);
    assert.equal(notModified.body.length, 0);

    const catalog = await rawGet(base, "/api/catalog", { headers: { "Accept-Encoding": "br" } });
    assert.equal(catalog.status, 200);
    assert.equal(catalog.headers["content-encoding"], "br");
    assert.equal(Number(catalog.headers["content-length"]), catalog.body.length);
    assert.ok(catalog.body.length < 45_000, "目录应压缩到原始 118KB 的小部分");
    assert.match(catalog.headers["cache-control"], /public, max-age=300/);
    assert.ok(catalog.headers.etag);
    const parsed = JSON.parse(zlib.brotliDecompressSync(catalog.body).toString("utf8"));
    assert.equal(parsed.cities.length, 11);
    assert.equal(parsed.hazards.length, 18);

    const catalogNotModified = await rawGet(base, "/api/catalog", {
      headers: { "Accept-Encoding": "br", "If-None-Match": catalog.headers.etag },
    });
    assert.equal(catalogNotModified.status, 304);
    assert.equal(catalogNotModified.body.length, 0);

    const videoHead = await rawGet(base, "/media/explainer.mp4", {
      method: "HEAD",
      headers: { "Accept-Encoding": "br" },
    });
    assert.equal(videoHead.status, 200);
    assert.equal(videoHead.headers["content-encoding"], undefined);
    assert.equal(videoHead.headers["accept-ranges"], "bytes");
    assert.match(videoHead.headers["cache-control"], /max-age=2592000/);
  });
});

test("高并发基础：同一出口 IP 下按匿名设备独立限流，互不误伤", async () => {
  await withServer(async (base) => {
    const firstClient = { "X-Client-Id": "gx-aaaaaaaaaaaaaaaa1111" };
    const secondClient = { "X-Client-Id": "gx-bbbbbbbbbbbbbbbb2222" };
    const a1 = await ask(base, { question: "暴雨红色预警怎么办？" }, firstClient);
    const a2 = await ask(base, { question: "雷电橙色预警怎么办？" }, firstClient);
    const a3 = await ask(base, { question: "高温红色预警怎么办？" }, firstClient);
    assert.equal(a1.response.status, 200);
    assert.equal(a2.response.status, 200);
    assert.equal(a3.response.status, 429);
    assert.equal(a3.payload.error.code, "rate_limited");

    const b1 = await ask(base, { question: "暴雨红色预警怎么办？" }, secondClient);
    assert.equal(b1.response.status, 200, "另一名匿名访客不应被前一人的额度拖累");
    assert.equal(b1.payload.answer.signal.label, "暴雨红色预警");

    const appSource = await (await fetch(`${base}/app.js`)).text();
    assert.match(appSource, /'X-Client-Id': browserClientId/);
    const researchSource = await (await fetch(`${base}/research.js`)).text();
    assert.match(researchSource, /"X-Client-Id": browserClientId/);
  }, { rateLimit: 2 });
});
