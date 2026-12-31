/*
 * 语音转写文本的纯函数工具。
 * 浏览器可能把一段话拆成多个识别结果（部分已确认、部分仍在识别），
 * 这里按顺序合并所有片段，避免只取已确认片段时把后半句丢掉。
 */

function normalizeFragment(value) {
  return String(value ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function isAsciiWordChar(char) {
  return /[A-Za-z0-9]/.test(char || "");
}

/** 合并两个相邻的识别片段：不重复句读，英文/数字之间保留一个空格。 */
export function joinSpeechFragments(left, right) {
  const a = normalizeFragment(left);
  const b = normalizeFragment(right);
  if (!a) return b;
  if (!b) return a;
  if (/[，。！？；：、,.!?;:]$/.test(a) && /^[，。！？；：、,.!?;:]/.test(b)) return `${a}${b.slice(1)}`;
  if (isAsciiWordChar(a.slice(-1)) && isAsciiWordChar(b[0])) return `${a} ${b}`;
  return `${a}${b}`;
}

/**
 * 从 SpeechRecognitionEvent.results 收集当前完整文本。
 * `results` 是累计列表，所以每次都从头按顺序组合 final 与 interim 结果。
 */
export function collectSpeechText(results) {
  if (!results) return "";
  const list = Array.isArray(results) ? results : Array.from(results);
  let text = "";
  for (const result of list) {
    if (!result) continue;
    const alternatives = result[0] ?? result;
    const transcript = normalizeFragment(alternatives?.transcript ?? alternatives?.text ?? "");
    if (transcript) text = joinSpeechFragments(text, transcript);
  }
  return text.trim();
}

export function speechResultState(results) {
  if (!results) return { hasFinal: false, hasInterim: false };
  const list = Array.isArray(results) ? results : Array.from(results);
  return {
    hasFinal: list.some((result) => Boolean(result?.isFinal)),
    hasInterim: list.some((result) => result && !result.isFinal),
  };
}

/** 把口述文本接到输入框原有内容后面，不覆盖用户已经打好的字。 */
export function composeDictation(base, transcript) {
  const prefix = normalizeFragment(base).length ? String(base ?? "").replace(/\s+$/, "") : "";
  const spoken = normalizeFragment(transcript);
  if (!spoken) return prefix;
  if (!prefix.trim()) return spoken;
  if (/[，。！？；：、,.!?;:…\n]\s*$/.test(prefix)) return `${prefix}${spoken}`;
  return `${prefix}，${spoken}`;
}

/** 生成便于每台设备独立计数的匿名客户端标识，不含任何个人信息。 */
export function getBrowserClientId(storageKey = "gx-client-id") {
  const valid = /^gx-[A-Za-z0-9-]{12,64}$/;
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (saved && valid.test(saved)) return saved;
    const random = window.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    const id = `gx-${random}`.slice(0, 60);
    window.localStorage.setItem(storageKey, id);
    return id;
  } catch {
    return "";
  }
}
