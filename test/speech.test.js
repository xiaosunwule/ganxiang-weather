import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";
import { createSpeechService, normalizeSpeechText, SpeechBusyError } from "../lib/speech.js";

const localConfig = { enabled: false, apiKey: "", baseUrl: "", model: "", timeoutMs: 5000 };

test("自然朗读：文本规范化、相同内容去重、并发排队与过载保护", async () => {
  assert.equal(normalizeSpeechText("  暴雨\u0000\u001f红色预警 \n 怎么办？ "), "暴雨 红色预警 怎么办？");
  assert.equal(normalizeSpeechText("   "), "");
  assert.equal(normalizeSpeechText("测".repeat(1001)), "");
  assert.equal(normalizeSpeechText("测".repeat(1000)).length, 1000);

  const resolvers = [];
  let calls = 0;
  const service = createSpeechService({
    synthesize: (text) => {
      calls += 1;
      return new Promise((resolve) => resolvers.push(() => resolve(Buffer.alloc(2048, text.length))));
    },
    maxConcurrent: 1,
    maxQueue: 1,
    maxCacheBytes: 1024 * 1024,
  });
  const first = service.speak("第一段");
  const same = service.speak("第一段");
  const second = service.speak("第二段");
  await assert.rejects(service.speak("第三段"), (error) => error instanceof SpeechBusyError);
  assert.equal(calls, 1, "同一文本的并发请求应合并");
  assert.equal(service.stats().active, 1);
  assert.equal(service.stats().queued, 1);
  resolvers.shift()();
  const [a, a2] = await Promise.all([first, same]);
  assert.equal(a, a2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 2);
  resolvers.shift()();
  const b = await second;
  assert.equal(b[0], 3);
  assert.equal(service.stats().active, 0);
  assert.equal(service.stats().queued, 0);
  const before = calls;
  assert.equal((await service.speak("第一段")).length, 2048);
  assert.equal(calls, before, "缓存命中时不再调用语音服务");
  assert.equal(service.stats().cacheHits, 1);
});

test("自然朗读接口：返回 MP3，校验请求，限流并允许系统朗读降级", async () => {
  const speechService = createSpeechService({
    synthesize: async () => Buffer.alloc(4096, 0x5a),
    maxConcurrent: 2,
    maxQueue: 2,
  });
  const { server } = createApp({ config: localConfig, rateLimit: 0, logger: {}, speechService, speechRateLimit: 2 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const post = (body, headers = { "Content-Type": "application/json" }) => fetch(`${base}/api/speech`, { method: "POST", headers, body });
    const ok = await post(JSON.stringify({ text: "暴雨红色预警，别出门。" }));
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("content-type"), /audio\/mpeg/);
    assert.equal(ok.headers.get("cache-control"), "private, max-age=300");
    assert.equal((await ok.arrayBuffer()).byteLength, 4096);

    const cached = await post(JSON.stringify({ text: "暴雨红色预警，别出门。" }));
    assert.equal(cached.status, 200);
    assert.equal((await cached.arrayBuffer()).byteLength, 4096);

    const limited = await post(JSON.stringify({ text: "第三段" }));
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error.code, "speech_rate_limited");

    assert.equal((await fetch(`${base}/api/speech`)).status, 405);
    assert.equal((await post("{}", { "Content-Type": "text/plain" })).status, 415);
    assert.equal((await post(JSON.stringify({ text: "  " }))).status, 429);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const { server: openServer } = createApp({ config: localConfig, rateLimit: 0, logger: {}, speechService, speechRateLimit: 0 });
  await new Promise((resolve) => openServer.listen(0, "127.0.0.1", resolve));
  const openBase = `http://127.0.0.1:${openServer.address().port}`;
  try {
    const post = (body, headers = { "Content-Type": "application/json" }) => fetch(`${openBase}/api/speech`, { method: "POST", headers, body });
    assert.equal((await post("{}", { "Content-Type": "text/plain" })).status, 415);
    assert.equal((await post(JSON.stringify({ text: "  " }))).status, 400);
    assert.equal((await post(JSON.stringify({ text: "测".repeat(1001) }))).status, 400);
    const ok = await post(JSON.stringify({ text: "自然朗读" }));
    assert.equal(ok.status, 200);
    assert.equal((await ok.arrayBuffer()).byteLength, 4096);
  } finally {
    await new Promise((resolve) => openServer.close(resolve));
  }
});
