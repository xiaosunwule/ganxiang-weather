/* 赣象卫士前端：零框架、零构建、无外部资源。所有模型/知识库文本在插入 DOM 前都会转义。 */

import { ACTION_CARD_ROLES, actionCardToText, buildActionCard } from './action-card.js';
import { actionCardBlob, actionCardFilename } from './action-card-image.js';
import { collectSpeechText, composeDictation, getBrowserClientId, speechResultState } from './voice-text.js';

const ICONS = {
  rain: '<path d="M17.5 15.5H7a4 4 0 0 1-.6-7.95A6 6 0 0 1 18 7.8a4 4 0 0 1-.5 7.7Z"/><path d="m9 18-1 2.5M13 18l-1 2.5M17 18l-1 2.5"/>',
  bolt: '<path d="M13 2 5.5 13H11l-1 9 8.5-12H13V2Z"/>',
  storm: '<path d="M17.5 14.5H7a4 4 0 0 1-.6-7.95A6 6 0 0 1 18 6.8a4 4 0 0 1-.5 7.7Z"/><path d="m12.5 14.5-2.5 4h2.6L11.8 22l4.2-5h-2.6l1-2.5h-1.9Z"/>',
  snow: '<path d="M12 2v20M3.5 7l17 10M20.5 7l-17 10M9 4l3 2 3-2M9 20l3-2 3 2"/>',
  hail: '<path d="M17.5 11.5H7a4 4 0 0 1-.6-7.95A6 6 0 0 1 18 4.8a4 4 0 0 1-.5 6.7Z"/><circle cx="8.5" cy="15.5" r="1.2"/><circle cx="12" cy="18" r="1.2"/><circle cx="15.5" cy="15.5" r="1.2"/><circle cx="11" cy="21" r="1"/><circle cx="15" cy="21.5" r="1"/>',
  drought: '<circle cx="17.5" cy="6.5" r="2.7"/><path d="M17.5 2.2v1.1M21.5 6.5h1.1M20.4 3.6l.8-.8M20.4 9.4l.8.8"/><path d="M2.5 17.5c3-1.8 5.5-1.8 8.5 0s5.5 1.8 8.5 0v4H2.5v-4Z"/><path d="m7.5 17.7 1.2 2.5M12 17.6l1.1 2.5M16.5 17.8l1.2 2.4"/>',
  frost: '<path d="M12 2v9M8 4l8 5M16 4l-8 5"/><path d="M5 20c2-3.5 5-4.5 7-4.5s5 1 7 4.5"/><path d="M8.5 18.2c1.2-1 2.5-1.4 3.9-1.4M15.5 18.2c-1.2-1-2.5-1.4-3.9-1.4"/>',
  haze: '<path d="M3 8h15M3 13h18M5 18h12"/><circle cx="7" cy="4.5" r="1" fill="currentColor" stroke="none"/><circle cx="13" cy="10" r=".8" fill="currentColor" stroke="none"/><circle cx="18" cy="4.5" r=".7" fill="currentColor" stroke="none"/><circle cx="10" cy="16" r=".8" fill="currentColor" stroke="none"/><circle cx="19" cy="16" r=".7" fill="currentColor" stroke="none"/>',
  roadicing: '<path d="M7.5 21 10 3M16.5 21 14 3"/><path d="M12 5v2M12 11v2M12 17v2"/><path d="M3 8h3M18 8h3M3 15h3M18 15h3"/>',
  forestfire: '<path d="M12 22c4.2 0 7-2.8 7-6.8 0-2.8-1.7-4.8-3.5-6.4-.6 1.9-1.5 2.9-2.6 3.8.2-3.1-1.4-6.4-3.9-8.6.2 3.3-1.3 5.3-2.5 7.2C5.2 13 5 14.2 5 15.5 5 19.4 7.8 22 12 22Z"/><path d="M12 22c2 0 3.5-1.4 3.5-3.4 0-1.6-1-2.4-1.8-3.5-.5 1.1-1.2 1.5-1.7 2.1-.8-.8-1.4-1.7-1.5-2.8-1.2 1.1-2 2.4-2 4.2 0 2 1.5 3.4 3.5 3.4Z"/>',
  duststorm: '<path d="M3 8h12a2.5 2.5 0 1 0-2.5-2.5M3 12h17a2.8 2.8 0 1 1-2.8 2.8M4 16h9"/><circle cx="7" cy="4.5" r=".8" fill="currentColor" stroke="none"/><circle cx="15" cy="5" r=".7" fill="currentColor" stroke="none"/><circle cx="18" cy="15" r=".7" fill="currentColor" stroke="none"/><circle cx="6" cy="20" r=".8" fill="currentColor" stroke="none"/><circle cx="11" cy="21" r=".6" fill="currentColor" stroke="none"/><circle cx="16" cy="20" r=".7" fill="currentColor" stroke="none"/>',
  agrimet: '<path d="M12 21V8"/><path d="M12 12c-3.5 0-5.5-2-6-5 3.5 0 5.5 1.8 6 5ZM12 15c3.5 0 5.5-2 6-5-3.5 0-5.5 1.8-6 5ZM12 18c-3 0-4.8-1.6-5.5-4 3 0 4.8 1.5 5.5 4Z"/><path d="M8 21h8"/>',
  geohazard: '<path d="m2.5 20 6-10 3.3 4.7L15 9l6.5 11H2.5Z"/><path d="m8.5 10-1.7 3.1M12 13l1.2 2.2M17 13l1 2.2"/><circle cx="19.5" cy="6" r=".8" fill="currentColor" stroke="none"/><circle cx="21" cy="10" r=".5" fill="currentColor" stroke="none"/>',
  typhoon: '<path d="M12 12c2.8-3.8 6.8-5 9.5-3.3M12 12c3.8 2.8 5 6.8 3.3 9.5M12 12c-2.8 3.8-6.8 5-9.5 3.3M12 12c-3.8-2.8-5-6.8-3.3-9.5"/><circle cx="12" cy="12" r="2.3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2 12h2.5M19.5 12H22M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
  wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8a2.5 2.5 0 1 1-2.5 2.5"/>',
  fog: '<path d="M5 9h14M3 13h18M5 17h9M17 17h2"/><path d="M8 6a4.5 4.5 0 0 1 8.2-1.8A3.2 3.2 0 0 1 20 7"/>',
  pin: '<path d="M12 21s7-5.2 7-11a7 7 0 1 0-14 0c0 5.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.4"/>',
  eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.7"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8.2 12.2 2.6 2.7 5-5.3"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.8 5.8 12.4 12.4"/>',
  heart: '<path d="M20.8 5.9a5.2 5.2 0 0 0-7.5 0L12 7.2l-1.3-1.3a5.2 5.2 0 0 0-7.5 7.5L12 22l8.8-8.6a5.2 5.2 0 0 0 0-7.5Z"/>',
  home: '<path d="m3 11 9-8 9 8"/><path d="M5.5 10v10h13V10"/><path d="M10 20v-5h4v5"/>',
  chat: '<path d="M20.5 11.5a8 8 0 0 1-11.8 7.1L4 20l1.5-4.3A8 8 0 1 1 20.5 11.5Z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.2 1.2"/><path d="M14 11a5 5 0 0 0-7.1 0l-2 2A5 5 0 0 0 12 20.1l1.2-1.2"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a13 13 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2.2 2A16 16 0 0 1 3 6.2 2 2 0 0 1 5 4Z"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  volume: '<path d="M4 10v4h4l5 4V6l-5 4H4Z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.2"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  retry: '<path d="M20 11a8 8 0 1 0-2 5.6"/><path d="M20 4v7h-7"/>',
  book: '<path d="M4 5.5c2.4-.8 5-.5 8 1.1 3-1.6 5.6-1.9 8-1.1v13c-2.4-.8-5-.5-8 1.1-3-1.6-5.6-1.9-8-1.1v-13Z"/><path d="M12 6.6v13"/>',
  shield: '<path d="M12 3 4.5 6v5.7c0 4.6 3.1 7.7 7.5 9.3 4.4-1.6 7.5-4.7 7.5-9.3V6L12 3Z"/><path d="m8.7 12 2.2 2.3 4.4-4.6"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z"/>',
  card: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h6M7 13h10M7 17h4"/>',
};

const ASSISTANT_AVATAR = [
  '<svg viewBox="0 0 48 48" aria-hidden="true">',
  '<rect width="48" height="48" rx="15" fill="#dff1e7"/>',
  '<path d="M24 7.8 37 12.8v10.6c0 7.9-4.9 12.6-13 16-8.1-3.4-13-8.1-13-16V12.8L24 7.8Z" fill="#0d5d51"/>',
  '<path d="m21 23.2 2.3 2.4 4.4-4.7" fill="none" stroke="#f8f2df" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="m20 35 3-5" stroke="#f0a24b" stroke-width="2.6" stroke-linecap="round"/>',
  '</svg>',
].join('');

function icon(name, className = '') {
  const body = ICONS[name] || ICONS.info;
  return `<svg class="ui-icon${className ? ` ${className}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function safeUrl(value) {
  try {
    const url = new URL(String(value || ''), window.location.origin);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {
    // fall through
  }
  return '#';
}

function uniqueId(prefix = 'm') {
  if (window.crypto?.randomUUID) return `${prefix}-${window.crypto.randomUUID()}`;
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const storage = {
  get(key) {
    try { return window.localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { window.localStorage.setItem(key, value); } catch { /* 隐私模式或不支持时忽略 */ }
  },
};

const prefReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
const browserClientId = getBrowserClientId();

const state = {
  catalog: null,
  cityId: null,
  mobileModule: 'home',
  messages: [],
  busy: false,
  error: null,
  selectedHazardId: 'rainstorm',
  selectedLevelKey: 'red',
  showAllSources: false,
  speakingMessageId: null,
  speechAudio: null,
  speechAudioUrl: null,
  speechRequest: null,
  actionCard: { messageId: null, role: 'family', card: null, returnFocus: null },
  largeText: storage.get('gx-large-text') === '1',
  voiceRecognition: null,
  voiceListening: false,
  voicePreparing: false,
  toastTimer: null,
};

const els = {};

function cacheElements() {
  for (const id of [
    'modePill', 'largeTextBtn', 'statHazards', 'statLevels', 'statCities', 'statSources', 'modeText',
    'cityQuickSelect', 'chatModeHint', 'newChatBtn', 'chatMessages', 'quickPrompts', 'askForm',
    'questionInput', 'sendBtn', 'charCount', 'citySpotlight', 'officialLinks', 'emergencyNumbers',
  'hazardTabs', 'signalOverview', 'signalDetail', 'cityGrid', 'sourceCount', 'toggleSourcesBtn',
  'sourcesGrid', 'knowledgeVersion', 'knowledgeUpdated', 'refreshSourcesBtn', 'modeDisclosure', 'toast', 'liveRegion',
    'actionCardDialog', 'actionCardPreview', 'actionCardRoles', 'actionCardCloseBtn',
    'actionCardCopyBtn', 'actionCardDownloadBtn', 'actionCardPrintBtn',
    'voiceBtn', 'voiceStatus', 'explainerVideo', 'videoLaunch', 'explainerFrame',
  ]) {
    els[id] = document.getElementById(id);
  }
}

function prefersReduced() {
  return Boolean(prefReducedMotion);
}

function showToast(message, duration = 2400) {
  if (!els.toast) return;
  window.clearTimeout(state.toastTimer);
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  state.toastTimer = window.setTimeout(() => els.toast.classList.remove('is-visible'), duration);
}

function announce(message) {
  if (!els.liveRegion) return;
  els.liveRegion.textContent = '';
  window.setTimeout(() => { els.liveRegion.textContent = message; }, 40);
}

/* --------------------------------------------------------------------------
   启动与目录数据
   -------------------------------------------------------------------------- */

async function init() {
  cacheElements();
  applyLargeText(Boolean(state.largeText), { save: false, announceChange: false });
  bindStaticEvents();
  setupExplainerVideo();
  setupVoiceInput();
  setupMobileModules();
  renderInitialLoading();
  try {
    const response = await fetch('/api/catalog', { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`目录加载失败（${response.status}）`);
    const catalog = await response.json();
    state.catalog = catalog;
    const savedCity = storage.get('gx-city');
    state.cityId = catalog.cities.some((city) => city.id === savedCity) ? savedCity : catalog.cityDefault;
    state.selectedHazardId = catalog.hazards.find((h) => h.id === 'rainstorm') ? 'rainstorm' : catalog.hazards[0]?.id;
    const defaultHazard = getHazard(state.selectedHazardId);
    state.selectedLevelKey = defaultHazard?.levels?.length ? defaultHazard.levels[defaultHazard.levels.length - 1].key : null;

    renderCatalog();
    renderChat();
    renderQuickPrompts();
    updateSendButton();
  } catch (error) {
    renderBootError(error);
  }
}

function renderInitialLoading() {
  if (els.chatMessages) {
    els.chatMessages.innerHTML = `<div class="typing-card"><span class="typing-dots"><i></i><i></i><i></i></span><span>正在准备江西气象知识库…</span></div>`;
  }
}

function renderBootError(error) {
  const message = error?.message || '无法加载应用';
  if (els.modePill) els.modePill.innerHTML = '<i></i><span>未连接</span>';
  if (els.chatMessages) {
    els.chatMessages.innerHTML = [
      '<div class="assistant-card error-card">',
      '<strong>知识库没有加载出来</strong>',
      `<p>${escapeHtml(message)}。请确认已在本机运行 <code>npm start</code>，并通过终端显示的地址打开页面。</p>`,
      '<button class="retry-btn" type="button" data-retry-boot>重新加载</button>',
      '</div>',
    ].join('');
    els.chatMessages.querySelector('[data-retry-boot]')?.addEventListener('click', () => window.location.reload());
  }
  if (els.chatModeHint) els.chatModeHint.textContent = '请刷新页面重试';
}

function getHazard(id) {
  return state.catalog?.hazards.find((hazard) => hazard.id === id);
}

function getCity(id = state.cityId) {
  return state.catalog?.cities.find((city) => city.id === id) || state.catalog?.cities[0];
}

function hazardName(id) {
  return getHazard(id)?.name || id;
}

function renderCatalog() {
  const { catalog } = state;
  applyModeUI();
  fillStats();
  fillCitySelects();
  renderCitySpotlight();
  renderCityGrid();
  renderOfficialLinks();
  renderEmergencyNumbers();
  renderSources();
  renderHazardTabs();
  renderSignalOverview();
  renderSignalDetail();
}

function applyModeUI() {
  const mode = state.catalog.mode;
  const isLlm = mode.type === 'llm_rag';
  els.modePill.classList.toggle('is-llm', isLlm);
  els.modePill.innerHTML = `<i></i><span>${escapeHtml(mode.label)}</span>`;
  els.modePill.title = mode.note || '当前回答模式';
  els.chatModeHint.textContent = isLlm ? '大模型 + 知识库 · 标注 AI 生成' : '本地知识库 · 回答有据可查';
  els.modeText.textContent = isLlm
    ? `当前：${mode.label}（${mode.model}）· 不接实时数据`
    : '当前：本地知识库问答 · 不调用外部大模型';
  els.modeDisclosure.textContent = isLlm ? `${mode.label}（${mode.model}）` : '本地知识库问答（无外部模型）';
}

function fillStats() {
  const stats = state.catalog.stats;
  els.statHazards.textContent = stats.hazards;
  els.statLevels.textContent = stats.levels;
  els.statCities.textContent = stats.cities;
  els.statSources.textContent = stats.sources;
}

function fillCitySelects() {
  const options = state.catalog.cities.map((city) => `<option value="${escapeHtml(city.id)}">${escapeHtml(city.name)}</option>`).join('');
  els.cityQuickSelect.innerHTML = options;
  els.cityQuickSelect.value = state.cityId;
}

function setCity(cityId, { announceChange = true } = {}) {
  if (!state.catalog.cities.some((city) => city.id === cityId)) return;
  state.cityId = cityId;
  storage.set('gx-city', cityId);
  els.cityQuickSelect.value = cityId;
  renderCitySpotlight();
  renderCityGrid();
  // 快捷问题属于上一城市的回答，切换后必须立即换成新城市的追问。
  renderQuickPrompts();
  if (announceChange) showToast(`已切换到${getCity(cityId).name}，之后的回答会带上本地提醒`);
}

function renderCitySpotlight() {
  const city = getCity();
  if (!city) return;
  const hazards = city.focus.map(getHazard).filter(Boolean);
  els.citySpotlight.innerHTML = [
    '<div class="spotlight-top"><span class="spotlight-badge">当前城市</span><span>江西 · 科普提示</span></div>',
    `<h3>${escapeHtml(city.name)}</h3>`,
    `<p>${escapeHtml(city.intro)}</p>`,
    '<div class="spotlight-hazards">',
    ...hazards.map((hazard) => `<span class="spotlight-hazard">${icon(hazard.icon)}${escapeHtml(hazard.name)}</span>`),
    '</div>',
    `<button class="spotlight-btn" type="button" data-city-profile="${escapeHtml(city.id)}">问问${escapeHtml(city.shortName)}要重点防什么 ${icon('arrow')}</button>`,
  ].join('');
}

function renderCityGrid() {
  if (!state.catalog) return;
  els.cityGrid.innerHTML = state.catalog.cities.map((city, index) => {
    const current = city.id === state.cityId;
    const focus = city.focus.map((id) => hazardName(id));
    return [
      `<button class="city-card-btn${current ? ' is-current' : ''}" type="button" data-city="${escapeHtml(city.id)}" aria-label="查看${escapeHtml(city.name)}常见的灾害和防御提示">`,
      `<span class="city-card-top"><span class="city-index">${String(index + 1).padStart(2, '0')}</span>${current ? '<span class="city-current">当前选择</span>' : ''}</span>`,
      `<h3>${escapeHtml(city.name)}</h3>`,
      `<p>${escapeHtml(city.intro)}</p>`,
      `<span class="city-hazard-pills">${focus.map((name) => `<span class="city-hazard-pill">${escapeHtml(name)}</span>`).join('')}</span>`,
      `<span class="city-card-link">看看本地提醒 ${icon('arrow')}</span>`,
      '</button>',
    ].join('');
  }).join('');
}

function renderOfficialLinks() {
  if (!state.catalog) return;
  els.officialLinks.innerHTML = state.catalog.officialChannels.slice(0, 3).map((channel) => [
    `<li><a href="${escapeHtml(safeUrl(channel.url))}" target="_blank" rel="noopener noreferrer">`,
    `<span><strong>${escapeHtml(channel.name)}</strong><small>${escapeHtml(channel.note)}</small></span>`,
    icon('external'),
    '</a></li>',
  ].join('')).join('');
}

function renderEmergencyNumbers() {
  if (!state.catalog) return;
  els.emergencyNumbers.innerHTML = state.catalog.emergencyNumbers.map((item) => [
    '<div class="emergency-item">',
    `<strong>${escapeHtml(item.number)}</strong>`,
    `<span>${escapeHtml(item.label)}</span>`,
    '</div>',
  ].join('')).join('');
}

  function renderSources() {
    if (!state.catalog) return;
    const sources = state.catalog.sources;
    els.sourceCount.textContent = `${sources.length} 个公开来源 · 核对状态与原文都可查看`;
    els.sourcesGrid.innerHTML = sources.map((source, index) => {
      const hidden = !state.showAllSources && index >= 6;
      const check = sourceCheckInfo(source);
      const note = String(source.reviewNote || '').trim();
      return [
        `<article class="source-card${hidden ? ' is-hidden' : ''}">`,
        `<span class="source-type">${escapeHtml(source.type)}</span>`,
        `<h4><a href="${escapeHtml(safeUrl(source.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.title)}</a></h4>`,
        `<span class="source-meta">${escapeHtml(source.publisher)} · ${escapeHtml(source.date)}</span>`,
        `<span class="source-check is-${check.tone}"${check.detail ? ` title="${escapeHtml(check.detail)}"` : ''}>${escapeHtml(check.label)}</span>`,
        `<p class="source-usage">${escapeHtml(source.usage)}</p>`,
        note ? `<p class="source-review-note"><strong>核对更新：</strong>${escapeHtml(note)}</p>` : '',
        '</article>',
      ].join('');
    }).join('');
    els.toggleSourcesBtn.setAttribute('aria-expanded', String(state.showAllSources));
    els.toggleSourcesBtn.innerHTML = state.showAllSources
      ? `收起部分来源 ${icon('arrow')}`
      : `展开全部 ${sources.length} 个来源 ${icon('arrow')}`;
    renderKnowledgeStatus();
  }

  function formatSourceTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (number) => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function sourceCheckInfo(source) {
    const checkedAt = formatSourceTime(source.checkedAt);
    if (source.checkStatus === 'pending') {
      return { tone: 'pending', label: '官网内容有变化 · 等待人工核对', detail: '核对更新后才会影响线上回答。' };
    }
    if (source.checkStatus === 'error') {
      return {
        tone: 'error',
        label: checkedAt ? `暂时无法访问官网 · ${checkedAt} 尝试` : '暂时无法访问官网',
        detail: source.lastCheckError || '请点击标题查看官网原文。',
      };
    }
    if (source.checkStatus === 'ignored') {
      return {
        tone: 'ignored',
        label: `本次变化已核对忽略${checkedAt ? ` · ${checkedAt}` : ''}`,
        detail: '线上知识内容保持原样，下次自动检查会以新官网内容作为比较基线。',
      };
    }
    if (source.checkStatus === 'unchanged') {
      if (source.verifiedAt) {
        const verifiedAt = formatSourceTime(source.verifiedAt);
        return {
          tone: 'verified',
          label: `已人工核对并发布${verifiedAt ? ` · ${verifiedAt}` : ''}${checkedAt ? ` · 最近检查 ${checkedAt}` : ''}`,
          detail: source.reviewNote || '审核通过的内容已经热更新到线上知识库。',
        };
      }
      return {
        tone: 'checked',
        label: `已自动核对 · ${checkedAt || '时间未知'}`,
        detail: '官网未发现变化；自动检查不会直接改写线上回答。',
      };
    }
    return { tone: 'unverified', label: '尚未自动核对', detail: '等待下一次定期检查。' };
  }

  function renderKnowledgeStatus() {
    const knowledge = state.catalog?.knowledge;
    if (!els.knowledgeVersion || !els.knowledgeUpdated || !knowledge) return;
    els.knowledgeVersion.textContent = knowledge.version || '基础版';
    const counts = knowledge.counts || {};
    const pieces = [];
    const lastChecked = formatSourceTime(knowledge.lastCheckedAt);
    pieces.push(lastChecked ? `最近自动核对 ${lastChecked}` : '尚未开始自动核对');
    if (knowledge.pendingCount) pieces.push(`${knowledge.pendingCount} 条官网变化待人工核对`);
    else pieces.push('审核通过后自动更新，不会直接改写回答');
    if (counts.error) pieces.push(`${counts.error} 个链接暂时无法访问`);
    els.knowledgeUpdated.textContent = pieces.join(' · ');
  }

  async function refreshKnowledgeStatus() {
    if (!els.refreshSourcesBtn) return;
    els.refreshSourcesBtn.disabled = true;
    els.refreshSourcesBtn.textContent = '正在刷新…';
    try {
      const response = await fetch('/api/catalog', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (!response.ok) throw new Error(`状态刷新失败（${response.status}）`);
      const latest = await response.json();
      state.catalog.sources = latest.sources;
      if (latest.knowledge) state.catalog.knowledge = latest.knowledge;
      renderSources();
      showToast('来源核对状态已刷新');
    } catch (error) {
      showToast(error?.message || '状态暂时刷新不了，请稍后再试');
    } finally {
      els.refreshSourcesBtn.disabled = false;
      els.refreshSourcesBtn.textContent = '刷新来源状态';
    }
  }

/* --------------------------------------------------------------------------
   预警信号翻牌
   -------------------------------------------------------------------------- */

function renderHazardTabs() {
  if (!state.catalog) return;
  els.hazardTabs.innerHTML = state.catalog.hazards.map((hazard) => {
    const selected = hazard.id === state.selectedHazardId;
    const levelLabel = hazard.levels.length ? `${hazard.levels.length} 级` : (hazard.specialShort || '专题');
    return [
      `<button class="hazard-tab" type="button" role="tab" id="hazard-tab-${escapeHtml(hazard.id)}" aria-selected="${selected}" aria-controls="signalOverview signalDetail" tabindex="${selected ? '0' : '-1'}" data-hazard="${escapeHtml(hazard.id)}">`,
      icon(hazard.icon),
      `<strong>${escapeHtml(hazard.tabName || hazard.name)}</strong>`,
      `<small>${levelLabel}</small>`,
      '</button>',
    ].join('');
  }).join('');
}

function selectHazard(hazardId, { refocus = false } = {}) {
  const hazard = getHazard(hazardId);
  if (!hazard) return;
  state.selectedHazardId = hazardId;
  state.selectedLevelKey = hazard.levels.length ? hazard.levels[hazard.levels.length - 1].key : null;
  renderHazardTabs();
  renderSignalOverview();
  renderSignalDetail();
  if (refocus) els.hazardTabs.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
}

function selectLevel(levelKey, { refocus = false } = {}) {
  const hazard = getHazard(state.selectedHazardId);
  if (!hazard?.levels.some((level) => level.key === levelKey)) return;
  state.selectedLevelKey = levelKey;
  renderSignalOverview();
  renderSignalDetail();
  if (refocus) els.signalOverview.querySelector(`[data-level-key="${levelKey}"]`)?.focus({ preventScroll: true });
}

function renderSignalOverview() {
  const hazard = getHazard(state.selectedHazardId);
  if (!hazard) return;
  const activeLevel = hazard.levels.find((level) => level.key === state.selectedLevelKey);
  const familyLines = activeLevel ? activeLevel.family : hazard.generalFamily;
  els.signalOverview.dataset.tone = activeLevel?.key || 'orange';

  const levels = hazard.levels.length
    ? [
      '<p class="overview-levels-label">点一个颜色，查看这一级的行动卡</p>',
      '<div class="signal-levels" role="group" aria-label="选择预警颜色">',
      ...hazard.levels.map((level) => [
        `<button class="level-chip" type="button" data-level-key="${escapeHtml(level.key)}" data-level="${escapeHtml(level.key)}" aria-pressed="${level.key === state.selectedLevelKey}" aria-label="${escapeHtml(hazard.name + level.label + '预警，' + level.meaning)}">`,
        '<i></i>',
        `<span>${escapeHtml(level.label)}预警</span>`,
        `<small>${escapeHtml(level.meaning)}</small>`,
        '</button>',
      ].join('')),
      '</div>',
    ].join('')
    : [
      `<p class="overview-levels-label">${escapeHtml(hazard.comboTitle || "常见预警组合（具体以当地发布为准）")}</p>`,
      '<div class="combo-signals">',
      ...(hazard.comboSignals || []).map((signal) => `<div class="combo-signal"><strong>${escapeHtml(signal.name)}</strong><small>${escapeHtml(signal.hint)}</small></div>`),
      '</div>',
    ].join('');

  els.signalOverview.innerHTML = [
    '<div class="overview-head">',
    `<span class="overview-icon">${icon(hazard.icon)}</span>`,
    `<div><div class="overview-kicker">${escapeHtml(hazard.kicker)}</div><h3>${escapeHtml(hazard.name)}</h3></div>`,
    '</div>',
    `<p class="overview-tagline">${escapeHtml(hazard.tagline)}</p>`,
    `<p class="overview-what">${escapeHtml(hazard.what)}</p>`,
    levels,
    hazard.levelCaveat ? `<p class="overview-caveat">${icon('info')}<span>${escapeHtml(hazard.levelCaveat)}</span></p>` : '',
    '<div class="overview-essence">',
    '<span class="overview-essence-label">先记住这三句</span>',
    `<ol>${familyLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ol>`,
    '</div>',
  ].join('');
}

function renderSignalDetail() {
  const hazard = getHazard(state.selectedHazardId);
  if (!hazard) return;
  const active = hazard.levels.find((level) => level.key === state.selectedLevelKey);
  els.signalDetail.dataset.tone = active ? active.key : 'neutral';

  if (active) {
    els.signalDetail.innerHTML = [
      '<div class="detail-head">',
      `<span class="detail-level-pill">${escapeHtml(hazard.name + active.label + '预警')}</span>`,
      `<span class="detail-kind">${escapeHtml(active.meaning)} · 按这一级行动</span>`,
      '</div>',
      `<h3>${escapeHtml(active.headline)}</h3>`,
      `<p class="detail-sub">${escapeHtml(hazard.summary)}</p>`,
      `<div class="detail-section"><h4>${icon('check')}现在就这样做</h4><ul class="detail-list">${active.actions.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`,
      `<div class="detail-section detail-avoid"><h4>${icon('ban')}这些事别做</h4><ul class="detail-list">${active.avoid.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`,
      '<div class="detail-footer">',
      `<span>依据 ${hazard.sourceRefs.length} 个公开来源 · 具体以当地气象台为准</span>`,
      `<button class="detail-ask-btn" type="button" data-ask-question="${escapeHtml(`${hazard.name}${active.label}预警怎么办？`)}">问赣象卫士 ${icon('arrow')}</button>`,
      '</div>',
    ].join('');
    return;
  }

  const question = hazard.askQuestion || (hazard.id === 'convective' ? '强对流天气是什么？' : `${hazard.name}来了怎么办？`);
  els.signalDetail.innerHTML = [
    '<div class="detail-head">',
    `<span class="detail-level-pill">${escapeHtml(hazard.specialBadge || "专题")}</span>`,
    `<span class="detail-kind">${escapeHtml(hazard.specialKind || "综合性科普专题")}</span>`,
    '</div>',
    `<h3>${escapeHtml(hazard.specialHeadline || hazard.tagline)}</h3>`,
    `<p class="detail-sub">${escapeHtml(hazard.summary)}</p>`,
    `<div class="detail-section"><h4>${icon('check')}现在就这样做</h4><ul class="detail-list">${hazard.generalActions.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`,
    `<div class="detail-section detail-avoid"><h4>${icon('ban')}这些事别做</h4><ul class="detail-list">${hazard.generalAvoid.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`,
    '<div class="detail-footer">',
    `<span>依据 ${hazard.sourceRefs.length} 个公开来源 · 具体以当地气象台为准</span>`,
    `<button class="detail-ask-btn" type="button" data-ask-question="${escapeHtml(question)}">问赣象卫士 ${icon('arrow')}</button>`,
    '</div>',
  ].join('');
}

/* --------------------------------------------------------------------------
   对话
   -------------------------------------------------------------------------- */

function welcomeHtml() {
  return [
    '<section class="welcome-card" aria-label="欢迎">',
    '<div class="welcome-top"><span class="welcome-badge">新对话</span><span class="welcome-mode">只讲科普与避险 · 不查实时天气</span></div>',
    '<h3>你好，我是赣象卫士。</h3>',
    '<p>把收到的预警，或者你想弄明白的天气问题发给我。我会用大白话告诉你：它有多急、现在该做什么、哪些事千万别做。</p>',
    '<div class="welcome-steps"><span><b>1</b>先看懂</span><span><b>2</b>马上做</span><span><b>3</b>别踩坑</span><span><b>4</b>生成行动卡</span><span><b>✓</b>每条有出处</span></div>',
    '</section>',
  ].join('');
}

function userMessageHtml(message) {
  return [
    '<div class="message message-user">',
    `<div class="user-bubble">${escapeHtml(message.content)}</div>`,
    '<span class="message-avatar user-avatar" aria-hidden="true">你</span>',
    '</div>',
  ].join('');
}

function modeLabelForMessage(message) {
  if (message.mode === 'llm') return { text: 'AI 生成 · 大模型 + 知识库', ai: true };
  if (message.mode === 'llm_fallback') return { text: '已降级 · 本地知识库', ai: false };
  if (message.mode === 'guardrail') return { text: '实时信息护栏', ai: false };
  return { text: '本地知识库', ai: false };
}

function sectionClass(title) {
  if (/别做|不要|避免|禁忌/.test(title)) return 'is-avoid';
  if (/现在|这样|行动|步骤|官方查|生活中|紧急求助/.test(title)) return 'is-action';
  return '';
}

function citationHtml(citations) {
  if (!Array.isArray(citations) || citations.length === 0) return '';
  return [
    '<details class="answer-citations">',
    `<summary>${icon('book')}依据 ${citations.length} 条公开资料 · 可核对原文</summary>`,
    '<ol class="citation-list">',
    ...citations.map((citation, index) => [
      '<li class="citation-item">',
      `<span class="citation-index">${index + 1}</span>`,
      '<div class="citation-body">',
      `<a href="${escapeHtml(safeUrl(citation.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(citation.title)}</a>`,
      `<span class="citation-meta">${escapeHtml(citation.publisher || '')}${citation.date ? ` · ${escapeHtml(citation.date)}` : ''}</span>`,
      citation.snippet ? `<p class="citation-snippet">${escapeHtml(citation.snippet)}</p>` : '',
      '</div>',
      '</li>',
    ].join('')),
    '</ol>',
    '</details>',
  ].join('');
}

function assistantMessageHtml(message) {
  const answer = message.answer;
  if (!answer) return '';
  const mode = modeLabelForMessage(message);
  const signal = answer.signal;
  const signalHtml = signal
    ? `<span class="answer-signal" data-tone="${escapeHtml(signal.tone || 'neutral')}"><span class="signal-dot"></span><span>${escapeHtml(signal.label)}</span>${signal.meaning ? `<em>· ${escapeHtml(signal.meaning)}</em>` : ''}</span>`
    : '';
  const family = Array.isArray(answer.family) && answer.family.length
    ? [
      '<div class="family-card">',
      '<div class="family-head">',
      `<span class="family-icon">${icon('heart')}</span>`,
      '<div><strong>给家人的三句话</strong><small>可以直接读给家人听，或复制转发</small></div>',
      `<button class="family-copy" type="button" data-action="copy-family" data-msg-id="${escapeHtml(message.id)}">复制</button>`,
      '</div>',
      '<ol>',
      ...answer.family.map((line) => `<li>${escapeHtml(line)}</li>`),
      '</ol>',
      '</div>',
    ].join('')
    : '';
  const canSpeak = Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);
  const canMakeCard = message.mode !== 'guardrail'
    && message.meta?.intent !== 'fallback'
    && Array.isArray(answer.sections)
    && answer.sections.some((section) => Array.isArray(section.items) && section.items.length);
  const isSpeaking = state.speakingMessageId === message.id;
  const sections = Array.isArray(answer.sections) ? answer.sections : [];
  const officialLinks = Array.isArray(answer.officialLinks)
    ? answer.officialLinks.filter((link) => link && typeof link.url === 'string' && /^https?:\/\//.test(link.url)).slice(0, 4)
    : [];
  const officialLinksHtml = officialLinks.length
    ? [
      '<section class="answer-block is-action answer-resource-block">',
      `<h4>${icon('link')}官方查询入口</h4>`,
      '<div class="answer-resource-list">',
      ...officialLinks.map((link) => [
        `<a class="answer-resource" href="${escapeHtml(safeUrl(link.url))}" target="_blank" rel="noopener noreferrer" data-official-link>`,
        `<span class="answer-resource-text"><strong>${escapeHtml(link.label || '打开官方页面')}</strong><small>${escapeHtml(link.note || '')}</small></span>`,
        icon('external'),
        '</a>',
      ].join('')),
      '</div>',
      '<p class="answer-resource-note">以上为官方查询入口；本回答不包含实时天气或预报结果。</p>',
      '</section>',
    ].join('')
    : '';
  const chips = Array.isArray(answer.chips) && answer.chips.length
    ? `<div class="answer-chips">${answer.chips.map((chip) => `<span class="answer-chip">${icon(getHazard(chip.id)?.icon || 'pin')}${escapeHtml(chip.name)}</span>`).join('')}</div>`
    : '';

  return [
    `<div class="message message-assistant" data-message-id="${escapeHtml(message.id)}">`,
    `<span class="message-avatar" aria-hidden="true">${ASSISTANT_AVATAR}</span>`,
    '<div class="message-body">',
    `<article class="assistant-card" data-mode="${escapeHtml(message.mode || 'local')}">`,
    `<header class="answer-head">${signalHtml}<span class="answer-mode${mode.ai ? ' is-ai' : ''}">${escapeHtml(mode.text)}</span></header>`,
    `<h3 class="answer-headline">${escapeHtml(answer.headline)}</h3>`,
    `<p class="answer-lead">${escapeHtml(answer.lead)}</p>`,
    answer.localTip ? `<div class="local-tip">${icon('pin')}<span>${escapeHtml(answer.localTip)}</span></div>` : '',
    chips,
    '<div class="answer-sections">',
    ...sections.map((section) => {
      const blockClass = sectionClass(section.title);
      const blockIcon = blockClass === 'is-avoid' ? 'ban' : (section.icon || 'check');
      return [
        `<section class="answer-block ${blockClass}">`,
        `<h4>${icon(blockIcon)}${escapeHtml(section.title)}</h4>`,
        `<ul>${(section.items || []).map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`,
        '</section>',
      ].join('');
    }),
    officialLinksHtml,
    '</div>',
    family,
    answer.notice ? `<div class="answer-notice">${icon('info')}<span>${escapeHtml(answer.notice)}</span></div>` : '',
    answer.closing ? `<p class="answer-closing">${escapeHtml(answer.closing)}</p>` : '',
    '<div class="answer-footer">',
    '<div class="answer-actions">',
    canSpeak ? `<button class="answer-action${isSpeaking ? ' is-speaking' : ''}" type="button" data-action="speak" data-msg-id="${escapeHtml(message.id)}" aria-label="${isSpeaking ? '停止朗读' : '朗读回答'}">${icon('volume')}<span>${isSpeaking ? '停止' : '朗读'}</span></button>` : '',
    canMakeCard ? `<button class="answer-action answer-action-card" type="button" data-action="open-card" data-msg-id="${escapeHtml(message.id)}" aria-label="把这段回答生成可转发的行动卡" aria-haspopup="dialog">${icon('card')}<span>生成行动卡</span></button>` : '',
    `<button class="answer-action" type="button" data-action="copy-answer" data-msg-id="${escapeHtml(message.id)}" aria-label="复制回答文字">${icon('copy')}<span>复制回答</span></button>`,
    '</div>',
    '<span class="answer-footer-note">科普有据 · 不等于官方指令</span>',
    '</div>',
    citationHtml(message.citations),
    '</article>',
    '</div>',
    '</div>',
  ].join('');
}

function typingHtml() {
  return [
    '<div class="message message-assistant">',
    `<span class="message-avatar" aria-hidden="true">${ASSISTANT_AVATAR}</span>`,
    '<div class="message-body">',
    '<div class="typing-card" role="status"><span class="typing-dots"><i></i><i></i><i></i></span><span>正在翻知识库，找最相关的依据…</span></div>',
    '</div>',
    '</div>',
  ].join('');
}

function errorHtml() {
  if (!state.error) return '';
  return [
    '<div class="message message-assistant">',
    `<span class="message-avatar" aria-hidden="true">${ASSISTANT_AVATAR}</span>`,
    '<div class="message-body">',
    '<div class="assistant-card error-card">',
    '<strong>这次没有拿到回答</strong>',
    `<p>${escapeHtml(state.error.message)}</p>`,
    '<button class="retry-btn" type="button" data-action="retry">再试一次</button>',
    '</div>',
    '</div>',
    '</div>',
  ].join('');
}

function renderChat() {
  if (!els.chatMessages) return;
  if (!state.catalog) return;
  const parts = [welcomeHtml()];
  for (const message of state.messages) {
    if (message.role === 'user') parts.push(userMessageHtml(message));
    else if (message.role === 'assistant') parts.push(assistantMessageHtml(message));
  }
  if (state.error) parts.push(errorHtml());
  if (state.busy) parts.push(typingHtml());
  els.chatMessages.innerHTML = parts.join('');
}

function scrollMessagesToBottom() {
  if (!els.chatMessages) return;
  window.requestAnimationFrame(() => {
    els.chatMessages.scrollTo({ top: els.chatMessages.scrollHeight, behavior: prefersReduced() ? 'auto' : 'smooth' });
  });
}

function renderQuickPrompts() {
  if (!els.quickPrompts || !state.catalog) return;
  const city = getCity();
  const lastAssistant = [...state.messages].reverse().find((message) => (
    message.role === 'assistant' && message.answer && message.cityId === state.cityId
  ));
  const localQuestion = `${city?.shortName || '江西'}常见的灾害有哪些？`;
  const featured = state.catalog.featuredQuestions.filter((item) => !item.localRisk).slice(0, 2).map((item) => item.text);
  const questions = lastAssistant?.followups?.length
    ? lastAssistant.followups.slice(0, 3)
    : [localQuestion, ...featured];
  const unique = [...new Set(questions)];
  els.quickPrompts.innerHTML = unique.map((question) => [
    `<button class="quick-chip" type="button" data-ask-question="${escapeHtml(question)}"${state.busy ? ' disabled' : ''}>${escapeHtml(question)}</button>`,
  ].join('')).join('');
  els.quickPrompts.setAttribute('aria-label', lastAssistant ? '接着问' : '快捷提问');
}

function updateSendButton() {
  if (!els.sendBtn) return;
  els.sendBtn.disabled = state.busy || !els.questionInput.value.trim();
}

function updateCharacterCount() {
  if (!els.charCount) return;
  els.charCount.textContent = `${els.questionInput.value.length} / 300`;
}

function setBusyUi(busy) {
  if (els.quickPrompts) {
    for (const chip of els.quickPrompts.querySelectorAll('button')) chip.disabled = busy;
  }
  updateSendButton();
}

function buildHistory(currentQuestion) {
  const valid = state.messages.filter((message) => {
    // 换城市后不再把旧城市的问答带进新城市的上下文。
    if (message.cityId !== state.cityId) return false;
    if (message.role === 'user') return true;
    return message.role === 'assistant' && message.answer;
  });
  const recent = valid.slice(-7);
  const last = recent[recent.length - 1];
  if (last?.role === 'user' && last.content === currentQuestion) recent.pop();
  return recent.slice(-6).map((message) => {
    if (message.role === 'user') return { role: 'user', content: message.content.slice(0, 600) };
    return {
      role: 'assistant',
      content: `${message.answer.headline} ${message.answer.lead}`.slice(0, 600),
    };
  });
}

async function askQuestion(rawQuestion, { appendUser = true } = {}) {
  if (!state.catalog) {
    showToast('知识库还没加载好，请稍候');
    return;
  }
  if (state.busy) {
    showToast('正在回答上一个问题，请稍候');
    return;
  }
  const question = String(rawQuestion || '').replace(/\s+/g, ' ').trim();
  if (!question) {
    showToast('先输入你想问的问题');
    return;
  }
  if (question.length > 300) {
    showToast('问题太长啦，请控制在 300 字以内');
    return;
  }

  cancelSpeech();
  state.error = null;
  if (appendUser) {
    state.messages.push({ id: uniqueId('u'), role: 'user', content: question, cityId: state.cityId });
  }
  const history = buildHistory(question);

  state.busy = true;
  els.questionInput.value = '';
  updateCharacterCount();
  renderChat();
  renderQuickPrompts();
  setBusyUi(true);
  scrollMessagesToBottom();
  els.liveRegion.textContent = '赣象卫士正在查阅知识库';

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 55000);
  try {
    const response = await fetch('/api/ask', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(browserClientId ? { 'X-Client-Id': browserClientId } : {}),
      },
      body: JSON.stringify({ question, city: state.cityId, history }),
      signal: controller.signal,
    });
    let payload = null;
    try { payload = await response.json(); } catch { /* handled below */ }
    if (!response.ok) {
      throw new Error(payload?.error?.message || `服务暂时没有正常回应（${response.status}）`);
    }
    if (!payload?.answer || !Array.isArray(payload.answer.sections)) {
      throw new Error('返回内容格式不完整，请再试一次');
    }
    const assistantMessage = {
      id: uniqueId('a'),
      role: 'assistant',
      mode: payload.mode,
      modeLabel: payload.modeLabel,
      aiGenerated: Boolean(payload.aiGenerated),
      answer: payload.answer,
      citations: Array.isArray(payload.citations) ? payload.citations : [],
      followups: Array.isArray(payload.followups) ? payload.followups : [],
      meta: payload.meta || {},
      cityId: state.cityId,
      question,
    };
    state.messages.push(assistantMessage);
    state.busy = false;
    renderChat();
    renderQuickPrompts();
    setBusyUi(false);
    scrollMessagesToBottom();
    els.liveRegion.textContent = `回答：${assistantMessage.answer.headline}`;
  } catch (error) {
    let message = error?.message || '网络出了点问题，请稍后再试';
    if (error?.name === 'AbortError') message = '回答超时了。可能是大模型服务较慢，请稍后重试或切换到本地知识库模式。';
    if (error instanceof TypeError && /fetch/i.test(message)) message = '无法连接本地服务，请确认服务仍在运行。';
    state.error = { message, question };
    state.busy = false;
    renderChat();
    renderQuickPrompts();
    setBusyUi(false);
    scrollMessagesToBottom();
  } finally {
    window.clearTimeout(timeoutId);
    state.busy = false;
    setBusyUi(false);
    if (window.matchMedia?.('(pointer: fine)')?.matches) {
      els.questionInput.focus({ preventScroll: true });
    }
  }
}

function findMessage(id) {
  return state.messages.find((message) => message.id === id);
}

function answerToText(message) {
  const a = message.answer;
  const lines = [];
  if (a.signal?.label) lines.push(`【${a.signal.label}】`);
  lines.push(a.headline, '', a.lead, '');
  if (a.localTip) lines.push(`【本地提醒】${a.localTip}`, '');
  for (const section of a.sections || []) {
    lines.push(`【${section.title}】`);
    for (const item of section.items || []) lines.push(`· ${item}`);
    lines.push('');
  }
  if (a.family?.length) {
    lines.push('【给家人的三句话】');
    a.family.forEach((line, index) => lines.push(`${index + 1}. ${line}`));
    lines.push('');
  }
  if (a.notice) lines.push(`提醒：${a.notice}`, '');
  if (a.closing) lines.push(a.closing, '');
  lines.push('——赣象卫士（气象科普与避险建议，不替代官方预警和应急指令）');
  return lines.join('\n');
}

function familyToText(message) {
  return [
    '给家人的三句话',
    ...(message.answer.family || []).map((line, index) => `${index + 1}. ${line}`),
    '',
    '——赣象卫士 · 气象灾害科普',
  ].join('\n');
}

async function copyText(text, successMessage) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.className = 'sr-only';
      document.body.appendChild(helper);
      helper.select();
      const ok = document.execCommand('copy');
      helper.remove();
      if (!ok) throw new Error('copy rejected');
    }
    showToast(successMessage);
  } catch {
    showToast('复制没有成功，请手动选择文字复制');
  }
}

/* --------------------------------------------------------------------------
   行动卡：把回答节选成可复制、可打印、可保存图片的转发卡
   -------------------------------------------------------------------------- */

function actionCardPreviewHtml(card) {
  const doItems = card.actions.map((item, index) => [
    `<li><span class="apc-item-no" aria-hidden="true">${index + 1}</span><p>${escapeHtml(item)}</p></li>`,
  ].join('')).join('');
  const avoidItems = card.avoids.map((item, index) => [
    `<li><span class="apc-item-no" aria-hidden="true">${index + 1}</span><p>${escapeHtml(item)}</p></li>`,
  ].join('')).join('');
  return [
    `<article class="action-preview-card" data-role="${escapeHtml(card.role)}" aria-label="${escapeHtml(card.badge)}预览">`,
    '<header class="apc-head">',
    '<div class="apc-brand"><span class="apc-logo" aria-hidden="true">赣</span><div><strong>赣象卫士</strong><small>预警行动卡</small></div></div>',
    `<span class="apc-version">${escapeHtml(card.versionLabel)}</span>`,
    '</header>',
    '<div class="apc-title">',
    `<p class="apc-kicker">${escapeHtml(card.kicker)}</p>`,
    `<div class="apc-meta"><span class="apc-signal">${escapeHtml(card.signalLabel)}</span><span class="apc-city">${escapeHtml(card.cityLabel)}</span></div>`,
    `<h3>${escapeHtml(card.headline)}</h3>`,
    '</div>',
    '<div class="apc-content">',
    card.actions.length ? `<section class="apc-box apc-do"><h4><span class="apc-mark" aria-hidden="true">✓</span>现在就这样做</h4><ol>${doItems}</ol></section>` : '',
    card.avoids.length ? `<section class="apc-box apc-dont"><h4>${icon('ban', 'apc-ban-icon')}这些事别做</h4><ol>${avoidItems}</ol></section>` : '',
    `<div class="apc-remember"><span>一句话记牢</span><p>${escapeHtml(card.familyLine)}</p></div>`,
    `<p class="apc-source">${escapeHtml(card.sourceLine)}</p>`,
    '<div class="apc-disclosure">',
    `<span class="apc-mode${card.isAiGenerated ? ' is-ai' : ''}">${escapeHtml(card.modeLabel)}</span>`,
    `<span class="apc-time">生成于 ${escapeHtml(card.generatedAt)}</span>`,
    `<span class="apc-boundary">${escapeHtml(card.boundary)}</span>`,
    '</div>',
    `<p class="apc-disclaimer">${escapeHtml(card.disclaimer)}</p>`,
    '</div>',
    '<footer class="apc-foot"><span>赣象卫士 · 看懂预警，知道怎么避险</span><span>科普行动卡 · 不是官方通知</span></footer>',
    '</article>',
  ].join('');
}

function actionCardCityName(message) {
  const city = getCity(message.cityId || state.cityId);
  return city?.name || city?.shortName || '江西';
}

function refreshActionCardPreview() {
  const message = findMessage(state.actionCard.messageId);
  if (!message?.answer) return;
  const card = buildActionCard(message, {
    cityName: actionCardCityName(message),
    role: state.actionCard.role,
    now: new Date(),
  });
  state.actionCard.card = card;
  if (els.actionCardPreview) els.actionCardPreview.innerHTML = actionCardPreviewHtml(card);
  if (els.actionCardRoles) {
    els.actionCardRoles.querySelectorAll('[data-card-role]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.cardRole === card.role));
    });
  }
}

function openActionCard(messageId) {
  const message = findMessage(messageId);
  if (!message?.answer || !els.actionCardDialog) return;
  state.actionCard.messageId = messageId;
  state.actionCard.role = 'family';
  state.actionCard.card = null;
  state.actionCard.returnFocus = document.activeElement;
  refreshActionCardPreview();
  document.body.classList.add('modal-open');
  if (typeof els.actionCardDialog.showModal === 'function') {
    if (!els.actionCardDialog.open) els.actionCardDialog.showModal();
  } else {
    els.actionCardDialog.setAttribute('open', '');
  }
  els.actionCardDialog.querySelector('[data-card-role="family"]')?.focus({ preventScroll: true });
  announce('已生成行动卡，可选择转发场景、复制文字或保存图片');
}

function closeActionCard() {
  if (!els.actionCardDialog) return;
  if (typeof els.actionCardDialog.close === 'function' && els.actionCardDialog.open) {
    els.actionCardDialog.close();
  } else {
    els.actionCardDialog.removeAttribute('open');
    document.body.classList.remove('modal-open');
  }
}

async function downloadActionCardImage() {
  const card = state.actionCard.card;
  if (!card) return;
  const button = els.actionCardDownloadBtn;
  if (button) button.disabled = true;
  try {
    const blob = await actionCardBlob(card);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = actionCardFilename(card);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('行动卡图片已生成，请查看下载');
    announce('行动卡图片已生成');
  } catch {
    showToast('图片生成没有成功，可以改用“打印 / 存 PDF”');
  } finally {
    if (button) button.disabled = false;
  }
}

function speechTextFor(message) {
  return answerToText(message)
    .replace(/——赣象卫士.*$/s, '')
    .replace(/\n+/g, '。')
    .trim();
}

function speechChunks(text, maxLength = 850) {
  const pieces = String(text || '').match(/[^。！？；\n]+[。！？；]?/g) || [];
  const chunks = [];
  let current = '';
  for (const piece of pieces) {
    const clean = piece.trim();
    if (!clean) continue;
    if (current && Array.from(current + clean).length > maxLength) {
      chunks.push(current);
      current = '';
    }
    if (Array.from(clean).length > maxLength) {
      const chars = Array.from(clean);
      while (chars.length) chunks.push(chars.splice(0, maxLength).join(''));
    } else {
      current += clean;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function releaseSpeechAudio() {
  if (state.speechAudio) {
    try {
      state.speechAudio.onended = null;
      state.speechAudio.onerror = null;
      state.speechAudio.pause();
      state.speechAudio.removeAttribute('src');
    } catch { /* 音频已经释放 */ }
    state.speechAudio = null;
  }
  if (state.speechAudioUrl) {
    URL.revokeObjectURL(state.speechAudioUrl);
    state.speechAudioUrl = null;
  }
}

function cancelSpeech() {
  if (state.speechRequest) {
    state.speechRequest.abort();
    state.speechRequest = null;
  }
  releaseSpeechAudio();
  try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  state.speakingMessageId = null;
  updateSpeechButtons();
}

function updateSpeechButtons() {
  document.querySelectorAll('[data-action="speak"]').forEach((button) => {
    const active = button.dataset.msgId === state.speakingMessageId;
    button.classList.toggle('is-speaking', active);
    button.setAttribute('aria-label', active ? '停止朗读' : '朗读回答');
    const label = button.querySelector('span');
    if (label) label.textContent = active ? '停止' : '朗读';
  });
}

function finishSpeech(messageId) {
  if (state.speakingMessageId !== messageId) return;
  state.speakingMessageId = null;
  updateSpeechButtons();
}

function speakWithBrowser(messageId, text, { notice = false } = {}) {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    finishSpeech(messageId);
    showToast('当前浏览器不支持自然语音，也没有系统朗读；可以复制文字阅读');
    return;
  }
  const utterance = new window.SpeechSynthesisUtterance(text);
  utterance.lang = 'zh-CN';
  utterance.rate = 0.96;
  utterance.pitch = 1.03;
  const voices = window.speechSynthesis.getVoices?.() || [];
  const preferred = voices.find((voice) => /^zh-CN/i.test(voice.lang) && /Xiaoxiao|Xiaoyi|Natural|Online/i.test(voice.name))
    || voices.find((voice) => /^zh-CN/i.test(voice.lang));
  if (preferred) utterance.voice = preferred;
  if (notice) showToast('自然语音刚才排队较多，已改用系统朗读');
  utterance.onend = () => finishSpeech(messageId);
  utterance.onerror = () => {
    if (state.speakingMessageId === messageId) {
      finishSpeech(messageId);
      showToast('朗读没有成功，可以试试复制文字');
    }
  };
  window.speechSynthesis.speak(utterance);
}

async function speakNaturally(messageId, chunks) {
  const controller = new AbortController();
  state.speechRequest = controller;
  try {
    for (const chunk of chunks) {
      if (controller.signal.aborted || state.speakingMessageId !== messageId) return;
      const response = await fetch('/api/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({ text: chunk }),
        signal: controller.signal,
      });
      if (!response.ok) {
        let message = '';
        try { message = (await response.json())?.error?.message || ''; } catch { /* 可能是网关错误页 */ }
        const error = new Error(message || '自然语音暂时不可用');
        error.code = response.status;
        throw error;
      }
      const blob = await response.blob();
      if (controller.signal.aborted || state.speakingMessageId !== messageId) return;
      const url = URL.createObjectURL(blob);
      state.speechAudioUrl = url;
      const audio = new Audio(url);
      state.speechAudio = audio;
      await new Promise((resolve, reject) => {
        let settled = false;
        const done = () => { if (!settled) { settled = true; resolve(); } };
        audio.onended = done;
        audio.onerror = () => { if (!settled) { settled = true; reject(new Error('音频播放失败')); } };
        controller.signal.addEventListener('abort', () => {
          try { audio.pause(); } catch { /* ignore */ }
          done();
        }, { once: true });
        audio.play().catch((error) => {
          if (!settled) { settled = true; reject(error); }
        });
      });
      releaseSpeechAudio();
    }
    if (state.speechRequest === controller) state.speechRequest = null;
    finishSpeech(messageId);
  } catch (error) {
    if (controller.signal.aborted || error?.name === 'AbortError' || state.speakingMessageId !== messageId) return;
    state.speechRequest = null;
    releaseSpeechAudio();
    speakWithBrowser(messageId, chunks.join(''), { notice: true });
  }
}

function toggleSpeak(messageId) {
  const message = findMessage(messageId);
  if (!message?.answer) return;
  if (state.speakingMessageId === messageId) {
    cancelSpeech();
    return;
  }
  cancelSpeech();
  const text = speechTextFor(message);
  if (!text) return;
  state.speakingMessageId = messageId;
  updateSpeechButtons();
  if (!window.fetch || typeof Audio === 'undefined') {
    speakWithBrowser(messageId, text);
    return;
  }
  speakNaturally(messageId, speechChunks(text));
}

/* --------------------------------------------------------------------------
   先看懂：一分钟科普视频
   -------------------------------------------------------------------------- */

function setupExplainerVideo() {
  const video = els.explainerVideo;
  const frame = els.explainerFrame;
  const launch = els.videoLaunch;
  if (!video || !frame || !launch) return;
  video.controls = false;
  launch.addEventListener('click', async () => {
    frame.classList.add('is-playing');
    video.controls = true;
    try {
      await video.play();
    } catch {
      frame.classList.remove('is-playing');
      showToast('视频没有播放成功，请检查网络后重试，或先读下方的预警信号卡');
    }
  });
  video.addEventListener('play', () => frame.classList.add('is-playing'));
  video.addEventListener('error', () => {
    frame.classList.remove('is-playing');
    showToast('科普视频暂时加载不了，可以先读下方的预警信号卡');
  });
}

/* --------------------------------------------------------------------------
   语音输入：使用浏览器自带识别能力，不上传录音，不保存语音
   -------------------------------------------------------------------------- */

const VoiceRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const VOICE_LANG = 'zh-CN';
const localVoice = { availability: null, installing: false };

function setVoiceStatus(message, tone = '') {
  if (!els.voiceStatus) return;
  els.voiceStatus.classList.toggle('is-listening', tone === 'listening');
  els.voiceStatus.classList.toggle('is-success', tone === 'success');
  els.voiceStatus.classList.toggle('is-error', tone === 'error');
  els.voiceStatus.textContent = message;
}

function applyVoiceButtonState(active) {
  if (!els.voiceBtn) return;
  els.voiceBtn.classList.toggle('is-listening', active);
  els.voiceBtn.setAttribute('aria-pressed', String(active));
  els.voiceBtn.setAttribute('aria-label', active ? '停止语音输入' : '用语音输入问题');
  els.voiceBtn.title = active ? '点一下结束语音输入' : '点一下开始说话';
  const label = els.voiceBtn.querySelector('span');
  if (label) label.textContent = active ? '停止' : '语音';
}

function voiceErrorMessage(code, { local = false } = {}) {
  if (code === 'not-allowed' || code === 'service-not-allowed') return '没有拿到麦克风权限，请在浏览器地址栏允许麦克风后重试，或直接打字。';
  if (code === 'audio-capture') return '没有找到可用的麦克风，请检查设备连接，或直接打字。';
  if (code === 'no-speech') return '没有听到声音，再点“语音”说一次，或直接打字。';
  if (code === 'network') {
    return local
      ? '本机识别刚才中断了，请再点“语音”试一次，或直接打字。'
      : '刚才的语音识别没有连上，请稍后再试或直接打字；离线语音包准备好后会自动改用本机识别。';
  }
  if (code === 'language-not-supported') return '当前浏览器的语音识别暂不支持中文，请直接用键盘输入。';
  return '语音没有识别成功，请再试一次，或直接打字。';
}

async function refreshLocalVoiceAvailability() {
  if (!VoiceRecognition || typeof VoiceRecognition.available !== 'function') {
    localVoice.availability = 'unavailable';
    return localVoice.availability;
  }
  try {
    localVoice.availability = await VoiceRecognition.available({ langs: [VOICE_LANG], processLocally: true });
  } catch {
    localVoice.availability = 'unavailable';
  }
  return localVoice.availability;
}

function prepareLocalVoicePack() {
  if (!VoiceRecognition || typeof VoiceRecognition.install !== 'function' || localVoice.installing) return;
  if (!['downloadable', 'downloading'].includes(localVoice.availability)) return;
  localVoice.installing = true;
  Promise.resolve()
    .then(() => VoiceRecognition.install({ langs: [VOICE_LANG], processLocally: true }))
    .then(() => refreshLocalVoiceAvailability())
    .catch(() => {})
    .finally(() => {
      localVoice.installing = false;
      if (localVoice.availability === 'available' && !state.voiceRecognition) {
        setVoiceStatus('离线中文语音包已准备好，再次点“语音”就能用本机识别。', 'success');
      }
    });
}

async function chooseVoiceMode() {
  if (!VoiceRecognition || typeof VoiceRecognition.available !== 'function') return false;
  let availability = localVoice.availability;
  if (!availability || availability === 'downloadable' || availability === 'downloading') {
    availability = await refreshLocalVoiceAvailability();
  }
  if (availability === 'available') return true;
  if (availability === 'downloadable') prepareLocalVoicePack();
  return false;
}

async function toggleVoiceInput() {
  if (!VoiceRecognition) {
    setVoiceStatus('当前浏览器暂不支持语音输入，请直接用键盘输入。', 'error');
    return;
  }
  if (state.voiceRecognition) {
    if (!state.voiceListening) return;
    state.voiceListening = false;
    applyVoiceButtonState(false);
    setVoiceStatus('正在把刚才的话转成文字…');
    try { state.voiceRecognition.stop(); } catch { /* 让 onend 收尾 */ }
    return;
  }

  if (state.voicePreparing) return;
  state.voicePreparing = true;
  setVoiceStatus('正在准备语音输入…');
  let useLocal = false;
  try {
    useLocal = await chooseVoiceMode();
  } finally {
    state.voicePreparing = false;
  }
  if (!useLocal && navigator.onLine === false) {
    setVoiceStatus(
      localVoice.installing
        ? '离线语音包正在下载，现在还差一点。请连接网络等它装好，或先直接打字。'
        : '现在没有连上网络，离线语音包还没准备好；联网打开一次页面会自动准备，或先直接打字。',
      'error',
    );
    return;
  }

  const recognition = new VoiceRecognition();
  state.voiceRecognition = recognition;
  state.voiceListening = true;
  const base = els.questionInput.value.replace(/\s+$/, '');
  let hasSpoken = false;
  setVoiceStatus(useLocal ? '正在启用本机离线识别…' : (localVoice.installing ? '正在准备离线语音包，本次先为你识别…' : '正在打开麦克风…'));
  applyVoiceButtonState(true);
  try {
    recognition.lang = VOICE_LANG;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.processLocally = useLocal;
  } catch { /* 使用浏览器默认值 */ }

  recognition.onstart = () => {
    if (state.voiceRecognition !== recognition) return;
    setVoiceStatus(useLocal ? '正在本机离线识别… 说完会自动填入，再点一次“停止”可结束。' : '正在听… 说完会自动填入，或再点一次“停止”。', 'listening');
  };

  recognition.onresult = (event) => {
    if (state.voiceRecognition !== recognition) return;
    const spoken = collectSpeechText(event.results);
    if (!spoken) return;
    hasSpoken = true;
    els.questionInput.value = composeDictation(base, spoken);
    els.questionInput.dispatchEvent(new Event('input', { bubbles: true }));
    const { hasInterim } = speechResultState(event.results);
    if (hasInterim) {
      setVoiceStatus(useLocal ? '正在本机识别… 内容已填入，请确认后发送。' : '正在听… 识别到的内容已填入，请确认后发送。', 'listening');
    }
  };

  recognition.onerror = (event) => {
    if (state.voiceRecognition !== recognition) return;
    if (event.error === 'aborted') return;
    state.voiceListening = false;
    state.voiceRecognition = null;
    applyVoiceButtonState(false);
    const message = voiceErrorMessage(event.error, { local: useLocal });
    setVoiceStatus(message, 'error');
    announce(message);
  };

  recognition.onend = () => {
    if (state.voiceRecognition !== recognition) return;
    state.voiceListening = false;
    state.voiceRecognition = null;
    applyVoiceButtonState(false);
    if (hasSpoken && els.questionInput.value.trim() !== base.trim()) {
      setVoiceStatus(useLocal ? '已在本机离线识别并填入，请核对是否有同音字，确认后发送。' : '已识别并填入输入框，请核对是否有同音字，确认后发送。', 'success');
      announce('语音输入已填入输入框，请确认后发送');
    } else {
      setVoiceStatus('没有听清，再点“语音”说一次，或直接打字。', 'error');
    }
  };

  try {
    recognition.start();
  } catch {
    state.voiceListening = false;
    state.voiceRecognition = null;
    applyVoiceButtonState(false);
    setVoiceStatus('语音输入暂时无法启动，请直接打字。', 'error');
  }
}

function setupVoiceInput() {
  if (!els.voiceBtn) return;
  if (!VoiceRecognition) {
    els.voiceBtn.disabled = true;
    els.voiceBtn.title = '当前浏览器不支持语音输入，请直接用键盘输入';
    setVoiceStatus('当前浏览器暂不支持语音输入，请直接用键盘输入。');
    return;
  }
  els.voiceBtn.addEventListener('click', toggleVoiceInput);
}

/* --------------------------------------------------------------------------
   大字模式与事件
   -------------------------------------------------------------------------- */

function applyLargeText(enabled, { save = true, announceChange = true } = {}) {
  state.largeText = Boolean(enabled);
  document.documentElement.classList.toggle('large-text', state.largeText);
  if (els.largeTextBtn) {
    els.largeTextBtn.setAttribute('aria-pressed', String(state.largeText));
    els.largeTextBtn.title = state.largeText ? '关闭大字模式' : '开启大字模式';
  }
  if (save) storage.set('gx-large-text', state.largeText ? '1' : '0');
  if (announceChange) {
    showToast(state.largeText ? '已开启大字模式' : '已恢复标准字号');
    announce(state.largeText ? '大字模式已开启' : '大字模式已关闭');
  }
}

const MOBILE_MODULES = new Set(['home', 'understand', 'ask', 'signals', 'cities', 'sources']);

function isMobileLayout() {
  return window.matchMedia('(max-width: 760px)').matches;
}

function showMobileModule(module, { scroll = false, updateHash = true } = {}) {
  if (!MOBILE_MODULES.has(module)) return;
  state.mobileModule = module;
  const main = document.querySelector('main');
  if (main) main.dataset.mobileModule = module;
  document.querySelectorAll('[data-mobile-module-target]').forEach((button) => {
    const active = button.dataset.mobileModuleTarget === module;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  if (!isMobileLayout()) return;
  // 手机一次只看一个模块：离开“先看懂”时暂停视频，避免声音留在别的页面。
  if (module !== 'understand' && els.explainerVideo && !els.explainerVideo.paused) {
    els.explainerVideo.pause();
  }
  if (scroll) window.scrollTo({ top: 0, behavior: 'auto' });
  if (updateHash) {
    const target = module === 'home' ? 'top' : module;
    if (window.location.hash !== `#${target}`) window.history.replaceState(null, '', `#${target}`);
  }
}

function setupMobileModules() {
  const fromHash = () => {
    const id = window.location.hash.replace(/^#/, '');
    if (id === 'top' || !id) return 'home';
    return MOBILE_MODULES.has(id) ? id : 'home';
  };
  showMobileModule(fromHash(), { scroll: false, updateHash: false });
  // Capture first so the desktop-style anchor scrolling in navbar.js cannot race
  // with mobile module switching when a quick-menu link points at a hidden module.
  document.addEventListener('click', (event) => {
    if (!isMobileLayout() || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const dockButton = event.target.closest('[data-mobile-module-target]');
    if (dockButton) {
      event.preventDefault();
      showMobileModule(dockButton.dataset.mobileModuleTarget, { scroll: true });
      return;
    }
    const link = event.target.closest('a[href^="#"]');
    if (!link) return;
    const id = link.getAttribute('href').slice(1);
    const module = id === 'top' ? 'home' : (MOBILE_MODULES.has(id) ? id : null);
    if (!module) return;
    event.preventDefault();
    showMobileModule(module, { scroll: true });
  }, true);
}

function scrollToAsk() {
  if (isMobileLayout()) showMobileModule('ask', { scroll: false });
  window.requestAnimationFrame(() => {
    document.getElementById('ask')?.scrollIntoView({ behavior: prefersReduced() ? 'auto' : 'smooth', block: 'start' });
  });
}

function bindStaticEvents() {
  els.largeTextBtn.addEventListener('click', () => applyLargeText(!state.largeText));

  els.actionCardDialog?.addEventListener('click', (event) => {
    if (event.target === els.actionCardDialog) closeActionCard();
  });
  els.actionCardDialog?.addEventListener('close', () => {
    document.body.classList.remove('modal-open');
    state.actionCard.messageId = null;
    state.actionCard.card = null;
    const target = state.actionCard.returnFocus;
    state.actionCard.returnFocus = null;
    if (target && typeof target.focus === 'function' && document.contains(target)) target.focus({ preventScroll: true });
  });
  els.actionCardCloseBtn?.addEventListener('click', closeActionCard);
  els.actionCardRoles?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-card-role]');
    const role = button?.dataset.cardRole;
    if (!role || !ACTION_CARD_ROLES[role] || state.actionCard.role === role) return;
    state.actionCard.role = role;
    refreshActionCardPreview();
    announce(`已切换为${ACTION_CARD_ROLES[role].label}版行动卡`);
  });
  els.actionCardCopyBtn?.addEventListener('click', () => {
    if (!state.actionCard.card) return;
    copyText(actionCardToText(state.actionCard.card), '行动卡文字已复制，可以直接转发');
  });
  els.actionCardDownloadBtn?.addEventListener('click', downloadActionCardImage);
  els.actionCardPrintBtn?.addEventListener('click', () => window.print());

  els.askForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (state.busy) {
      showToast('正在回答上一个问题，请稍候');
      return;
    }
    const question = els.questionInput.value.trim();
    if (!question) return;
    askQuestion(question);
  });

  els.questionInput.addEventListener('input', () => {
    updateCharacterCount();
    updateSendButton();
  });

  els.questionInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      if (!state.busy && els.questionInput.value.trim()) els.askForm.requestSubmit();
    }
  });

  els.cityQuickSelect.addEventListener('change', () => setCity(els.cityQuickSelect.value));

  els.newChatBtn.addEventListener('click', () => {
    if (state.busy) {
      showToast('正在回答上一个问题，请稍候');
      return;
    }
    if (!state.messages.length && !state.error) {
      showToast('已经是新对话了');
      return;
    }
    cancelSpeech();
    state.messages = [];
    state.error = null;
    renderChat();
    renderQuickPrompts();
    showToast('已开始新对话');
    els.questionInput.focus({ preventScroll: true });
  });

  els.quickPrompts.addEventListener('click', (event) => {
    const button = event.target.closest('[data-ask-question]');
    if (!button || state.busy) return;
    askQuestion(button.dataset.askQuestion || button.textContent);
  });

  els.chatMessages.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'retry') {
      const question = state.error?.question;
      if (question) askQuestion(question, { appendUser: false });
      return;
    }
    const message = findMessage(button.dataset.msgId);
    if (!message) return;
    if (action === 'speak') toggleSpeak(message.id);
    else if (action === 'copy-answer') copyText(answerToText(message), '回答已复制，可以直接发给家人');
    else if (action === 'copy-family') copyText(familyToText(message), '避险卡已复制，可以直接转发到家人群');
    else if (action === 'open-card') openActionCard(message.id);
  });

  els.citySpotlight.addEventListener('click', (event) => {
    const button = event.target.closest('[data-city-profile]');
    if (!button || state.busy) return;
    const city = getCity(button.dataset.cityProfile);
    if (!city) return;
    askQuestion(`${city.shortName}常见的灾害有哪些？`);
    scrollToAsk();
  });

  els.cityGrid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-city]');
    if (!button) return;
    if (state.busy) {
      showToast('正在回答上一个问题，请稍候');
      return;
    }
    const city = getCity(button.dataset.city);
    if (!city) return;
    setCity(city.id, { announceChange: false });
    askQuestion(`${city.shortName}常见的灾害有哪些？`);
    scrollToAsk();
  });

  els.hazardTabs.addEventListener('click', (event) => {
    const button = event.target.closest('[data-hazard]');
    if (!button) return;
    selectHazard(button.dataset.hazard, { refocus: event.detail === 0 });
  });

  els.hazardTabs.addEventListener('keydown', (event) => {
    const tabs = [...els.hazardTabs.querySelectorAll('[role="tab"]')];
    const current = tabs.indexOf(document.activeElement);
    if (current < 0) return;
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    tabs[next].focus();
    tabs[next].click();
  });

  els.signalOverview.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-level-key]');
    if (!chip) return;
    selectLevel(chip.dataset.levelKey, { refocus: event.detail === 0 });
  });

  els.toggleSourcesBtn.addEventListener('click', () => {
    state.showAllSources = !state.showAllSources;
    renderSources();
    els.toggleSourcesBtn.focus({ preventScroll: true });
  });
  els.refreshSourcesBtn?.addEventListener('click', refreshKnowledgeStatus);

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-demo-question],[data-ask-question]');
    if (!button) return;
    if (button.closest('#quickPrompts')) return;
    if (state.busy) {
      showToast('正在回答上一个问题，请稍候');
      return;
    }
    const question = button.dataset.demoQuestion || button.dataset.askQuestion;
    if (!question) return;
    askQuestion(question);
    scrollToAsk();
  });

  window.addEventListener('pagehide', () => {
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    try { state.voiceRecognition?.abort(); } catch { /* ignore */ }
  });
}

init();
