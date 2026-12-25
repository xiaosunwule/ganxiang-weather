const CJK_RUN = /[\u3400-\u9fff]+/g;
const TOKEN_RUN = /[\u3400-\u9fff]+|[a-z0-9]+/g;

const STOP_TOKENS = new Set([
  "怎么", "么办", "么做", "如何", "可以", "应该", "我们", "你们", "这个", "那个",
  "哪些", "需要", "请问", "一下", "帮我", "告诉", "知道", "是否", "是不", "不是",
  "有没", "没有", "有什", "什么", "为什", "么要", "么是", "是多", "多少", "几点",
]).valueOf();

/**
 * 用于短语/关键词匹配的紧凑文本：全半角归一、转小写、去空白和常见标点。
 */
export function compact(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s，。！？、；：,.!?;:"'“”‘’（）()\[\]【】<>《》\-—_/\\|]+/g, "");
}

/**
 * 中文以字二元组为主，英文/数字按词切分；停用词仅去掉最泛的问句碎片。
 * 二元组召回对“暴雨红色预警”这类专业短语足够稳定，也适合很小的知识库。
 */
export function tokenize(value) {
  const text = String(value ?? "").normalize("NFKC").toLowerCase();
  const tokens = [];
  for (const match of text.matchAll(TOKEN_RUN)) {
    const run = match[0];
    if (/^[a-z0-9]+$/.test(run)) {
      tokens.push(run);
      continue;
    }
    if (run.length === 1) {
      tokens.push(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) {
      const token = run.slice(i, i + 2);
      if (!STOP_TOKENS.has(token)) tokens.push(token);
    }
  }
  return tokens;
}

const SYNONYM_GROUPS = [
  ["积水", "内涝", "淹水", "水淹", "水浸"],
  ["打雷", "雷电", "雷击", "闪电"],
  ["寒潮", "冷空气", "降温"],
  ["高温", "热浪", "酷热", "中暑", "热射病"],
  ["大风", "狂风", "阵风"],
  ["大雾", "团雾", "能见度低"],
  ["山洪", "泥石流", "滑坡", "地质灾害"],
  ["下大雨", "暴雨", "强降雨", "强降水", "大暴雨"],
  ["强对流", "雷暴大风", "冰雹", "短时强降水", "飑线"],
  ["台风", "热带气旋"],
  ["进水", "被淹", "水进家"],
  ["开车", "驾车", "行车", "车辆"],
];

/**
 * 轻量同义词扩展。不引入向量模型，保证离线、可解释、零依赖。
 */
export function expandQuery(query) {
  const q = compact(query);
  const extras = [];
  for (const group of SYNONYM_GROUPS) {
    if (group.some((term) => q.includes(compact(term)))) {
      extras.push(...group);
    }
  }
  return `${query} ${extras.join(" ")}`.trim();
}

export function uniqueBy(items, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function truncate(value, max = 140) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

export function safeText(value, max = 600) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, max);
}

export function asStringList(value, { maxItems = 8, maxLength = 300 } = {}) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => safeText(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}
