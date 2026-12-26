/*
 * Optional, consent-only bridge for the anonymous research mode.
 * It activates only when the tool is opened from a research session link
 * (?research_session=<anonymous uuid>) and records event labels only:
 * no question text, no answer text, no chat history and no identifiers.
 */

const TOOL_SESSION_KEY = "gxw_research_tool_session_v1";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveResearchSession() {
  const url = new URL(window.location.href);
  const queryId = url.searchParams.get("research_session");
  if (queryId && uuidPattern.test(queryId)) {
    try { sessionStorage.setItem(TOOL_SESSION_KEY, queryId); } catch { /* ignore storage restrictions */ }
    url.searchParams.delete("research_session");
    const cleaned = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, "", cleaned || "/");
    return queryId;
  }
  try {
    const saved = sessionStorage.getItem(TOOL_SESSION_KEY);
    return saved && uuidPattern.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

const sessionId = resolveResearchSession();

if (sessionId) {
  let eventCount = 0;
  const send = (eventType, target = null, elapsedMs = null) => {
    if (eventCount >= 250) return;
    eventCount += 1;
    const body = { eventType };
    if (target) body.target = target;
    if (Number.isFinite(elapsedMs)) body.elapsedMs = Math.max(0, Math.round(elapsedMs));
    fetch(`/api/research/sessions/${sessionId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    }).then((response) => response.text()).catch(() => {});
  };

  send("tool_open", "tool", 0);

  let lastUserCount = 0;
  const seenAssistantIds = new Set();
  const scanChat = () => {
    const userCount = document.querySelectorAll(".message-user").length;
    if (userCount > lastUserCount) {
      for (let index = lastUserCount; index < userCount; index += 1) send("question_submitted", "ask");
    }
    lastUserCount = userCount;
    for (const message of document.querySelectorAll(".message-assistant")) {
      const card = message.querySelector(".assistant-card:not(.error-card)");
      if (!card) continue;
      const id = message.dataset.messageId || `${seenAssistantIds.size}-${message.textContent?.slice(0, 20)}`;
      if (seenAssistantIds.has(id)) continue;
      seenAssistantIds.add(id);
      send("answer_rendered", card.dataset.mode || "local");
    }
  };

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest("#actionCardCopyBtn")) send("action_card_copied", "card");
    else if (target.closest("#actionCardDownloadBtn")) send("action_card_downloaded", "card");
    else if (target.closest("#actionCardPrintBtn")) send("print_called", "card");
    else if (target.closest("[data-action='open-card']")) send("action_card_opened", "card");
    else if (target.closest("[data-card-role]")) send("action_card_role_changed", target.closest("[data-card-role]").dataset.cardRole || "role");
    else if (target.closest("[data-action='copy-answer']")) send("answer_copied", "answer");
    else if (target.closest("[data-action='copy-family']")) send("family_copied", "family");
    else if (target.closest("[data-official-link]")) send("source_link_opened", "official");
    else if (target.closest(".answer-citations summary")) send("citation_opened", "citation");
    else if (target.closest(".answer-citations a")) send("source_link_opened", "citation");
  });

  const observer = new MutationObserver(scanChat);
  observer.observe(document.body, { childList: true, subtree: true });
  scanChat();
}
