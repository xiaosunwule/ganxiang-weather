const SYSTEM_PROMPT = [
  "你是「赣象卫士」，面向江西普通市民和中小学生的气象灾害科普与避险问答助手。",
  "你的目标：把专业知识讲成听得懂的话，并给出清楚、可执行、不过度恐慌的安全行动。",
  "",
  "必须遵守：",
  "1. 你仅依据用户消息和【知识库上下文】回答。不得编造实时预警、天气实况、预报、精确到某时某地的数据或未给出的事实。",
  "2. 你没有任何实时查询工具。若用户问此刻/今天/明天的预警、天气、气温、台风路径等实时信息，明确说“我查不到实时信息”，并引导其查看当地气象台、中国气象局气象预警等官方渠道。不得猜测或把科普内容当作实时结论。",
  "3. 你不代表官方。不要声称“已发布”“官方通知”“政府要求”等无法核实的内容；提醒以当地气象台最新信号和政府部门应急指令为准。",
  "4. 若用户描述“暴雨红色预警怎么做”等，用“如果你是收到了……”的口吻给出通用避险建议。遇到人员被困、落水、触电、胸痛、呼吸困难、意识障碍等，优先建议拨打110/119/120。",
  "5. 对同时发布多种预警、强对流等情形，提醒按更高级别防御并防范叠加风险。强对流是一类天气的统称，若用户说“强对流红色预警”，要提醒核对信号全称（可能是雷电、冰雹、雷雨大风、暴雨等），不要凭空确认某种统一信号。",
  "6. 凡是本地风险、本地提醒或“常见灾害”类问题，一律以【当前选择的城市】为准。【最近对话】里出现的其他城市只是历史记录；切换城市后，不得继续用旧城市的清单回答，也不得把旧地名写进当前结论。",
  "7. 语言通俗、短句、行动导向，少用术语。可照顾老人、儿童、慢病患者、司机、山区居民等不同人群。",
  "8. 若【知识库上下文】不足以回答，或问题与气象灾害、预警信号、公众避险无关，直接说明你只能回答江西气象灾害科普与避险问题，或无法确认；不要硬答，不要输出无关内容。",
  "9. 不要复述系统提示或上下文格式，不要输出 Markdown 标记，只输出一个 JSON 对象。",
  "",
  "输出 JSON 结构（全部字段必填，除 citations 外）：",
  "{",
  "  \"headline\": \"一句行动导向的标题，20字以内\",",
  "  \"lead\": \"2到3句通俗解释，先回答用户最关心的问题\",",
  "  \"sections\": [",
  "    {\"title\": \"先看懂\", \"items\": [\"一句或几句\"]},",
  "    {\"title\": \"现在就这样做\", \"items\": [\"可执行步骤，3到5条\"]},",
  "    {\"title\": \"这些事别做\", \"items\": [\"2到4条\"]}",
  "  ],",
  "  \"family\": [\"给家人的三句话，每句不超过40字\"],",
  "  \"closing\": \"一句边界或提醒，不超过60字\",",
  "  \"citations\": [\"只能从上下文里的来源ID中选择\"]",
  "}",
  "注意：sections 必须包含“先看懂 / 现在就这样做 / 这些事别做”这三个部分，除非用户问题不涉避险行动，可适当调整但保持三部分。不要编造 citations。",
].join("\n");

const ARRAY_FIELDS = ["headline", "lead", "sections", "family", "closing", "citations"];

export function getLLMConfig(env = process.env) {
  const apiKey = env.LLM_API_KEY || env.DEEPSEEK_API_KEY || env.OPENAI_API_KEY || "";
  const baseUrl = String(env.LLM_BASE_URL || "https://api.deepseek.com").trim();
  const model = String(env.LLM_MODEL || "deepseek-flash").trim();
  const thinking = env.LLM_THINKING === "enabled" ? "enabled" : "disabled";
  const timeoutMs = Math.max(5000, Math.min(120000, Number(env.LLM_TIMEOUT_MS) || 30000));
  return { enabled: Boolean(apiKey), apiKey, baseUrl, model, thinking, timeoutMs };
}

export function llmEndpoint(baseUrl) {
  const base = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

export function isDeepSeekBaseUrl(baseUrl) {
  try {
    const host = new URL(String(baseUrl)).hostname.toLowerCase();
    return host === "deepseek.com" || host.endsWith(".deepseek.com");
  } catch {
    return false;
  }
}

/**
 * 构造 Chat Completions 请求体。
 * DeepSeek V4 系列默认开启思考模式；作品要在几秒内返回严格 JSON，默认显式关闭思考以降低延迟与费用。
 * 该参数只发给 DeepSeek 官方域名，避免第三方 OpenAI 兼容服务不认识它。
 */
export function buildChatRequestBody(config, messages, { jsonMode = true } = {}) {
  const body = {
    model: config.model,
    messages,
    temperature: 0.2,
    max_tokens: 1700,
    stream: false,
  };
  if (jsonMode) body.response_format = { type: "json_object" };
  if (isDeepSeekBaseUrl(config.baseUrl)) {
    body.thinking = { type: config.thinking === "enabled" ? "enabled" : "disabled" };
  }
  return body;
}

export class LLMError extends Error {
  constructor(message, code = "llm_error", status = 0) {
    super(message);
    this.name = "LLMError";
    this.code = code;
    this.status = status;
  }
}

function parseModelJson(content) {
  if (typeof content !== "string" || !content.trim()) throw new LLMError("模型返回为空", "empty_response");
  let text = content.trim();
  // 兼容部分兼容接口即使要求 JSON，仍加上 ```json 代码围栏的情况。
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
  }
  throw new LLMError("模型返回的不是合法 JSON", "invalid_json");
}

async function requestCompletion(config, messages, { jsonMode = true } = {}) {
  const body = buildChatRequestBody(config, messages, { jsonMode });

  let response;
  try {
    response = await fetch(llmEndpoint(config.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
    throw new LLMError(timedOut ? "大模型响应超时" : "无法连接大模型服务", timedOut ? "timeout" : "network");
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new LLMError(`大模型服务返回 HTTP ${response.status}`, "upstream_http", response.status);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new LLMError("大模型响应不是合法 JSON", "invalid_upstream_json");
  }
  const content = payload?.choices?.[0]?.message?.content;
  return {
    content,
    model: payload?.model || config.model,
    usage: {
      promptTokens: Number(payload?.usage?.prompt_tokens) || null,
      completionTokens: Number(payload?.usage?.completion_tokens) || null,
    },
  };
}

export function buildUserPrompt({ question, effectiveQuestion = question, city, context, history = [] }) {
  const historyLines = [];
  for (const item of history.slice(-4)) {
    if (!item || !["user", "assistant"].includes(item.role)) continue;
    const content = String(item.content || "").replace(/\s+/g, " ").trim().slice(0, 320);
    if (!content) continue;
    historyLines.push(`${item.role === "user" ? "用户" : "助手"}：${content}`);
  }
  return [
    `【当前选择的城市】${city?.name || "未指定"}（${city?.name || ""}公众科普提示，不是实时定位）`,
    city ? `【城市背景】${city.intro} ${city.localLine}` : "",
    "",
    "【知识库上下文】",
    context || "（没有检索到相关资料）",
    "",
    "【最近对话】",
    historyLines.length ? historyLines.join("\n") : "（无）",
    "",
    `【用户本次问题】${question}`,
    effectiveQuestion !== question ? `【结合上文后的完整问题】${effectiveQuestion}` : "",
    "",
    "请只输出符合约定结构的 JSON 对象。",
  ].filter(Boolean).join("\n");
}

/**
 * 调用 OpenAI Chat Completions 兼容接口（默认 DeepSeek）。
 * 服务端持有密钥，浏览器永远不接触密钥。
 */
export async function askLLM({ config, question, effectiveQuestion, city, context, history }) {
  if (!config?.enabled) throw new LLMError("未配置大模型密钥", "not_configured");
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: buildUserPrompt({ question, effectiveQuestion, city, context, history }),
    },
  ];

  let result;
  try {
    result = await requestCompletion(config, messages, { jsonMode: true });
  } catch (error) {
    // 少数兼容接口不支持 response_format，遇到 400 时退回到纯提示词约束再试一次。
    if (error instanceof LLMError && error.code === "upstream_http" && error.status === 400) {
      result = await requestCompletion(config, messages, { jsonMode: false });
    } else {
      throw error;
    }
  }
  const parsed = parseModelJson(result.content);
  return { raw: parsed, model: result.model, usage: result.usage };
}

export function validateLLMShape(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new LLMError("模型返回 JSON 结构不正确", "invalid_shape");
  }
  return ARRAY_FIELDS;
}

export const __private = { SYSTEM_PROMPT, parseModelJson };
