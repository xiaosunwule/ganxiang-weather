/**
 * 自然语音朗读：调用在线神经语音生成 MP3，并在进程内做去重、LRU 缓存与并发保护。
 * 朗读文本只用于本次合成，不落盘、不写入日志。调用失败时由前端回退到浏览器自带朗读。
 */
import crypto from "node:crypto";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

export const SPEECH_VOICE = process.env.SPEECH_VOICE || "zh-CN-XiaoxiaoNeural";
export const SPEECH_MAX_CHARS = 1000;
const SPEECH_RATE = process.env.SPEECH_RATE || "+6%";
const SPEECH_PITCH = process.env.SPEECH_PITCH || "+3Hz";

export class SpeechBusyError extends Error {
  constructor(message = "当前朗读人数较多，请稍后再试。") {
    super(message);
    this.name = "SpeechBusyError";
  }
}

export function normalizeSpeechText(value, maxChars = SPEECH_MAX_CHARS) {
  const text = String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  if (Array.from(text).length > maxChars) return "";
  return text;
}

async function edgeSynthesize(text, { voice = SPEECH_VOICE, rate = SPEECH_RATE, pitch = SPEECH_PITCH } = {}) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let tts;
    try {
      tts = new MsEdgeTTS({ connectionTimeoutMs: 10000, synthesisTimeoutMs: 24000, enableLogger: false });
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(text, { rate, pitch });
      const chunks = [];
      for await (const chunk of audioStream) chunks.push(chunk);
      const audio = Buffer.concat(chunks);
      if (audio.length < 1200) throw new Error(`语音流过短（${audio.length} 字节）`);
      return audio;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 350 + attempt * 550));
    } finally {
      try { tts?.close(); } catch { /* 连接已经关闭 */ }
    }
  }
  throw lastError;
}

/**
 * @param {{ synthesize?: (text: string) => Promise<Buffer>, maxConcurrent?: number, maxQueue?: number, maxCacheBytes?: number }} options
 */
export function createSpeechService({
  synthesize = edgeSynthesize,
  maxConcurrent = Number(process.env.SPEECH_MAX_CONCURRENT) || 4,
  maxQueue = Number(process.env.SPEECH_MAX_QUEUE) || 24,
  maxCacheBytes = Number(process.env.SPEECH_CACHE_MB) * 1024 * 1024 || 24 * 1024 * 1024,
} = {}) {
  const cache = new Map();
  const pending = new Map();
  const queue = [];
  let active = 0;
  let cacheBytes = 0;
  let synthesized = 0;
  let cacheHits = 0;

  function remember(key, audio) {
    if (audio.length > maxCacheBytes) return;
    if (cache.has(key)) {
      cacheBytes -= cache.get(key).length;
      cache.delete(key);
    }
    cache.set(key, audio);
    cacheBytes += audio.length;
    while (cacheBytes > maxCacheBytes && cache.size > 1) {
      const oldest = cache.keys().next().value;
      cacheBytes -= cache.get(oldest).length;
      cache.delete(oldest);
    }
  }

  function release() {
    active -= 1;
    while (active < Math.max(1, maxConcurrent) && queue.length) {
      const job = queue.shift();
      active += 1;
      job.run();
    }
  }

  async function schedule(text) {
    if (active < Math.max(1, maxConcurrent)) {
      active += 1;
      try {
        return await synthesize(text);
      } finally {
        release();
      }
    }
    if (queue.length >= maxQueue) throw new SpeechBusyError();
    return new Promise((resolve, reject) => {
      queue.push({
        resolve,
        reject,
        run: async () => {
          try {
            resolve(await synthesize(text));
          } catch (error) {
            reject(error);
          } finally {
            release();
          }
        },
      });
    });
  }

  async function speak(value) {
    const text = normalizeSpeechText(value);
    if (!text) {
      const error = new Error("朗读文本为空或超过 1000 字。");
      error.code = "invalid_speech_text";
      throw error;
    }
    const key = crypto.createHash("sha256").update(`${SPEECH_VOICE}|${SPEECH_RATE}|${SPEECH_PITCH}|${text}`).digest("hex");
    if (cache.has(key)) {
      const audio = cache.get(key);
      cache.delete(key);
      cache.set(key, audio);
      cacheHits += 1;
      return audio;
    }
    if (pending.has(key)) return pending.get(key);
    const work = schedule(text)
      .then((audio) => {
        if (!Buffer.isBuffer(audio) || audio.length < 1200) throw new Error("语音服务返回了空的音频");
        synthesized += 1;
        remember(key, audio);
        return audio;
      })
      .finally(() => pending.delete(key));
    pending.set(key, work);
    return work;
  }

  return {
    speak,
    normalize: normalizeSpeechText,
    stats: () => ({ cacheEntries: cache.size, cacheBytes, active, queued: queue.length, maxConcurrent, synthesized, cacheHits }),
  };
}
