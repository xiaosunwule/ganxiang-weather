import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createApp } from "../server.js";
import { getLLMConfig, llmEndpoint, isDeepSeekBaseUrl, buildChatRequestBody } from "../lib/llm.js";

test("DeepSeek 当前模型与思考模式配置", () => {
  const config = getLLMConfig({
    LLM_API_KEY: "unit-test-key",
    LLM_BASE_URL: "https://api.deepseek.com",
    // 模拟没有写 LLM_MODEL 和 LLM_THINKING 的默认情况。
  });
  assert.equal(config.enabled, true);
  assert.equal(config.model, "deepseek-flash");
  assert.equal(config.thinking, "disabled");
  assert.equal(llmEndpoint(config.baseUrl), "https://api.deepseek.com/chat/completions");
  assert.equal(isDeepSeekBaseUrl("https://api.deepseek.com/v1"), true);
  assert.equal(isDeepSeekBaseUrl("https://example.com/v1"), false);

  const body = buildChatRequestBody(config, [{ role: "user", content: "测试" }], { jsonMode: true });
  assert.equal(body.model, "deepseek-flash");
  assert.equal(body.response_format.type, "json_object");
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.equal(body.temperature, 0.2);

  const enabledThinking = getLLMConfig({
    LLM_API_KEY: "unit-test-key",
    LLM_BASE_URL: "https://api.deepseek.com",
    LLM_MODEL: "deepseek-v4-pro",
    LLM_THINKING: "enabled",
  });
  assert.equal(enabledThinking.model, "deepseek-v4-pro");
  assert.deepEqual(buildChatRequestBody(enabledThinking, [], { jsonMode: false }).thinking, { type: "enabled" });

  // 第三方 OpenAI 兼容上游不发送 DeepSeek 专用参数。
  const thirdParty = buildChatRequestBody({ ...config, baseUrl: "https://example.com/v1" }, [], { jsonMode: false });
  assert.equal(thirdParty.thinking, undefined);
  assert.equal(thirdParty.response_format, undefined);
});

function goodModelJson(overrides = {}) {
  return JSON.stringify({
    headline: "模型标题：先离开低洼地",
    lead: "这是测试用大模型根据检索上下文生成的回答，先别出门。",
    sections: [
      { title: "先看懂", items: ["暴雨红色预警属于特别严重级别。"] },
      { title: "现在就这样做", items: ["不要外出，远离低洼地和河道。", "被困时拨打110或119。"] },
      { title: "这些事别做", items: ["不要蹚水，不要进入地下车库。"] },
    ],
    family: ["别出门，先往高处走。", "不蹚水、不硬开车。", "被困打110/119。"],
    closing: "以当地气象台最新发布为准。",
    citations: ["cma-interview-2025", "not-a-real-source"],
    ...overrides,
  });
}

async function startFakeLLM(responder) {
  const captured = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      let body = null;
      try { body = JSON.parse(raw); } catch { /* ignore */ }
      captured.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.headers.authorization !== "Bearer test-secret") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "unauthorized" } }));
        return;
      }
      const reply = responder({ body, count: captured.length });
      const sendReply = () => {
        res.writeHead(reply.status || 200, { "Content-Type": "application/json" });
        if (reply.raw !== undefined) {
          res.end(reply.raw);
          return;
        }
        res.end(JSON.stringify({
          id: "chatcmpl-test",
          object: "chat.completion",
          model: reply.model || "fake-model-1",
          choices: [{ index: 0, message: { role: "assistant", content: reply.content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 321, completion_tokens: 123, total_tokens: 444 },
        }));
      };
      if (reply.delayMs) setTimeout(sendReply, reply.delayMs);
      else sendReply();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    captured,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };
}

async function withConfiguredApp(upstreamBaseUrl, fn, extraConfig = {}, appOptions = {}) {
  const config = {
    enabled: true,
    apiKey: "test-secret",
    baseUrl: upstreamBaseUrl,
    model: "fake-model-1",
    timeoutMs: 5000,
    ...extraConfig,
  };
  const { server } = createApp({ config, rateLimit: 0, logger: {}, ...appOptions });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function postAsk(base, body) {
  const response = await fetch(`${base}/api/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { response, payload: await response.json() };
}

test("大模型增强：OpenAI 兼容接口、服务端密钥、上下文注入与引用白名单", async () => {
  const fake = await startFakeLLM(() => ({ content: goodModelJson() }));
  try {
    await withConfiguredApp(fake.baseUrl, async (base) => {
      const hello = await (await fetch(`${base}/api/catalog`)).json();
      assert.equal(hello.mode.type, "llm_rag");
      assert.equal(hello.mode.model, "fake-model-1");
      assert.equal(JSON.stringify(hello).includes("test-secret"), false);

      const { response, payload } = await postAsk(base, {
        question: "暴雨红色预警，我该怎么做？",
        city: "nanchang",
      });
      assert.equal(response.status, 200);
      assert.equal(payload.mode, "llm");
      assert.equal(payload.aiGenerated, true);
      assert.equal(payload.answer.headline, "模型标题：先离开低洼地");
      assert.ok(payload.answer.sections.length === 3);
      assert.equal(payload.answer.signal.label, "暴雨红色预警");
      assert.match(payload.answer.localTip, /南昌/);
      assert.match(payload.answer.notice, /AI 生成内容仅供参考/);
      // 引用只接受知识库中存在的来源 ID。
      assert.deepEqual(payload.citations.map((source) => source.id), ["cma-interview-2025"]);
      assert.equal(payload.answer.citations, undefined);
      assert.equal(payload.meta.model, "fake-model-1");
      assert.equal(payload.meta.usage.promptTokens, 321);

      assert.equal(fake.captured.length, 1);
      const call = fake.captured[0];
      assert.equal(call.url, "/chat/completions");
      assert.equal(call.headers.authorization, "Bearer test-secret");
      assert.equal(call.body.model, "fake-model-1");
      assert.equal(call.body.response_format.type, "json_object");
      assert.equal(call.body.messages[0].role, "system");
      assert.match(call.body.messages[0].content, /不得编造实时预警/);
      assert.match(call.body.messages[0].content, /仅依据用户消息和【知识库上下文】回答/);
      assert.match(call.body.messages[0].content, /一律以【当前选择的城市】为准/);
      const userPrompt = call.body.messages[1].content;
      assert.match(userPrompt, /【当前选择的城市】南昌市/);
      assert.match(userPrompt, /\[hazard:rainstorm:red\]/);
      assert.match(userPrompt, /【用户本次问题】暴雨红色预警/);
    });
  } finally {
    await new Promise((resolve) => fake.server.close(resolve));
  }
});

test("大模型增强：实时问题始终走本地护栏，不消耗上游调用", async () => {
  const fake = await startFakeLLM(() => ({ content: goodModelJson() }));
  try {
    await withConfiguredApp(fake.baseUrl, async (base) => {
      const { payload } = await postAsk(base, { question: "现在有暴雨吗？", city: "nantong" });
      assert.equal(payload.mode, "guardrail");
      assert.equal(payload.meta.guardrail, true);
      assert.equal(fake.captured.length, 0); // 实时问题完全由本地护栏处理，不调用上游
    });
  } finally {
    await new Promise((resolve) => fake.server.close(resolve));
  }
});

test("大模型异常时自动降级到本地知识库并标注", async () => {
  for (const scenario of [
    { name: "HTTP 500", responder: () => ({ status: 500, raw: JSON.stringify({ error: { message: "upstream down" } }) }) },
    { name: "非 JSON 内容", responder: () => ({ content: "抱歉，我暂时无法回答。" }) },
    { name: "缺少必要字段", responder: () => ({ content: JSON.stringify({ headline: "", lead: "" }) }) },
  ]) {
    const fake = await startFakeLLM(scenario.responder);
    try {
      await withConfiguredApp(fake.baseUrl, async (base) => {
        const { response, payload } = await postAsk(base, { question: "暴雨红色预警怎么办？", city: "nanchang" });
        assert.equal(response.status, 200, scenario.name);
        assert.equal(payload.mode, "llm_fallback", scenario.name);
        assert.equal(payload.aiGenerated, false, scenario.name);
        assert.equal(payload.meta.fallback, true, scenario.name);
        assert.equal(payload.answer.headline, "立即避险：别出门，远离低洼地和河道", scenario.name);
        assert.match(payload.answer.notice, /大模型服务暂时不可用/, scenario.name);
        assert.ok(payload.citations.length >= 4, scenario.name);
        assert.equal(JSON.stringify(payload).includes("test-secret"), false, scenario.name);
      });
    } finally {
      await new Promise((resolve) => fake.server.close(resolve));
    }
  }
});

test("上游鉴权失败时自动降级，且不会把密钥或原始错误泄露给浏览器", async () => {
  const fake = await startFakeLLM(() => ({ content: goodModelJson() }));
  try {
    await withConfiguredApp(fake.baseUrl, async (base) => {
      // 配置中的密钥与假上游期望的不一致，模拟 401。
      const { payload } = await postAsk(base, { question: "雷电橙色预警怎么办？", city: "nanchang" });
      assert.equal(payload.mode, "llm_fallback");
      assert.equal(payload.meta.errorCode, "upstream_http");
      assert.match(payload.answer.notice, /大模型服务暂时不可用/);
      assert.equal(JSON.stringify(payload).includes("Bearer "), false);
      assert.equal(JSON.stringify(payload).includes("wrong-secret"), false);
      assert.equal(JSON.stringify(payload).includes("test-secret"), false);
    }, { apiKey: "wrong-secret" });
  } finally {
    await new Promise((resolve) => fake.server.close(resolve));
  }
});

test("并发保护：大模型回答达到并发上限时快速提示稍后重试，完成后恢复", async () => {
  const fake = await startFakeLLM(() => ({ content: goodModelJson(), delayMs: 220 }));
  try {
    await withConfiguredApp(fake.baseUrl, async (base) => {
      const first = postAsk(base, { question: "暴雨红色预警怎么办？", city: "jiujiang" });
      const second = postAsk(base, { question: "雷电橙色预警怎么办？", city: "jiujiang" });
      await new Promise((resolve) => setTimeout(resolve, 70));
      const third = await postAsk(base, { question: "高温红色预警怎么办？", city: "jiujiang" });
      assert.equal(third.response.status, 503);
      assert.equal(third.payload.error.code, "busy");
      assert.equal(third.response.headers.get("retry-after"), "2");
      const completed = await Promise.all([first, second]);
      assert.ok(completed.every((item) => item.response.status === 200));
      assert.equal(fake.captured.length, 2, "被并发保护拦下的请求不应发到上游");

      const recovered = await postAsk(base, { question: "暴雨红色预警怎么办？", city: "jiujiang" });
      assert.equal(recovered.response.status, 200);
      assert.equal(recovered.payload.mode, "llm");
    }, {}, { maxConcurrentAsks: 2 });
  } finally {
    await new Promise((resolve) => fake.server.close(resolve));
  }
});
