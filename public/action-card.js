/* 行动卡纯数据层：不依赖 DOM，可被浏览器和 Node 测试共同引用。 */

export const ACTION_CARD_ROLES = Object.freeze({
  family: Object.freeze({
    label: '家庭群',
    versionLabel: '家庭群版',
    badge: '给家人的行动卡',
    kicker: '转给家人，一起照着做',
  }),
  community: Object.freeze({
    label: '社区群',
    versionLabel: '社区群版',
    badge: '社区科普行动卡',
    kicker: '可转居民群 · 科普提醒，不是官方通知',
  }),
  class: Object.freeze({
    label: '班级群',
    versionLabel: '班级群版',
    badge: '班级安全提醒卡',
    kicker: '可转班级群 · 用于安全教育',
  }),
});

const MODE_LABELS = Object.freeze({
  llm: 'AI 生成 · 大模型 + 知识库',
  llm_fallback: '已降级 · 本地知识库',
  guardrail: '实时信息护栏',
  local: '本地知识库',
});

export function clipCardText(value, max = 96) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1))}…`;
}

function formatCardTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function cleanPublisher(citation) {
  const value = String(citation?.publisher || citation?.title || '').trim();
  return value.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim() || value;
}

function deriveLists(answer) {
  const sections = (Array.isArray(answer?.sections) ? answer.sections : [])
    .filter((section) => Array.isArray(section?.items) && section.items.length);
  const avoidPattern = /别做|不要|避免|禁忌|这些事/;
  const actionPattern = /现在|行动|步骤|这样做|这样做|马上|先做/;
  const actionSection = sections.find((section) => actionPattern.test(section.title || '') && !avoidPattern.test(section.title || ''))
    || sections[1]
    || sections[0];
  const avoidSection = sections.find((section) => avoidPattern.test(section.title || '') && section !== actionSection)
    || sections.find((section) => /别做|不要|避免|禁忌/.test((section.items || []).join(' ')) && section !== actionSection);
  return {
    actions: (actionSection?.items || []).filter(Boolean).slice(0, 3).map((item) => clipCardText(item, 96)),
    avoids: (avoidSection?.items || []).filter(Boolean).slice(0, 3).map((item) => clipCardText(item, 96)),
  };
}

export function buildActionCard(message, { cityName = '江西', role = 'family', now = new Date() } = {}) {
  const answer = message?.answer;
  if (!answer) throw new Error('没有可生成行动卡的回答');
  const normalizedRole = role && ACTION_CARD_ROLES[role] ? role : 'family';
  const config = ACTION_CARD_ROLES[normalizedRole];
  const { actions, avoids } = deriveLists(answer);
  const citations = Array.isArray(message.citations) ? message.citations : [];
  const publishers = [...new Set(citations.map(cleanPublisher).filter(Boolean))];
  const topPublishers = publishers.slice(0, 3).join('、');
  const sourceLine = citations.length
    ? `依据 ${citations.length} 条公开资料${topPublishers ? `：${topPublishers}` : ''}`
    : '依据：赣象卫士公开知识库（详见原回答）';
  return {
    role: normalizedRole,
    roleLabel: config.label,
    versionLabel: config.versionLabel,
    badge: config.badge,
    kicker: config.kicker,
    headline: clipCardText(answer.headline || '气象避险行动卡', 110),
    signalLabel: clipCardText(answer.signal?.label || '气象科普与避险', 40),
    cityLabel: cityName && cityName !== '江西' ? `江西 · ${cityName}` : '江西',
    actions,
    avoids,
    familyLine: clipCardText(answer.family?.[0] || answer.lead || answer.headline || '', 140),
    sourceLine,
    sourceCount: citations.length,
    sourceTitles: citations.slice(0, 3).map((citation) => citation.title).filter(Boolean),
    mode: message.mode || 'local',
    modeLabel: MODE_LABELS[message.mode] || MODE_LABELS.local,
    isAiGenerated: message.mode === 'llm',
    generatedAt: formatCardTime(now),
    disclaimer: '科普卡 · 不查实时 · 不代表官方｜请以当地气象台、应急等部门最新发布为准',
    boundary: '转发前请核对当地官方最新预警',
  };
}

export function actionCardToText(card) {
  const lines = [
    `【${card.badge} · ${card.versionLabel}】`,
    `${card.signalLabel}｜${card.cityLabel}`,
    card.headline,
    '',
  ];
  if (card.actions.length) {
    lines.push('现在就这样做：');
    card.actions.forEach((item, index) => lines.push(`${index + 1}. ${item}`));
    lines.push('');
  }
  if (card.avoids.length) {
    lines.push('这些事别做：');
    card.avoids.forEach((item, index) => lines.push(`${index + 1}. ${item}`));
    lines.push('');
  }
  if (card.familyLine) lines.push(`一句话记牢：${card.familyLine}`, '');
  lines.push(card.sourceLine);
  if (card.sourceTitles.length) lines.push(`来源（节选）：${card.sourceTitles.join('；')}`);
  lines.push(`${card.modeLabel} · ${card.kicker}`);
  lines.push(`生成时间：${card.generatedAt}`);
  lines.push(card.disclaimer);
  lines.push('——赣象卫士 · 预警行动卡');
  return lines.join('\n');
}
