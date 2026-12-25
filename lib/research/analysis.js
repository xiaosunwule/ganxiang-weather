const FLAG_LABELS = {
  attention_pre_failed: "前测阅读检查未通过",
  attention_post_failed: "后测阅读检查未通过",
  pre_straightline: "前测全部同一选项",
  post_straightline: "后测全部同一选项",
  pre_all_uncertain: "前测全部选择不确定",
  sus_straightline: "SUS 全部同一选项",
  pre_under_45s: "前测用时少于 45 秒",
  post_under_45s: "后测用时少于 45 秒",
  study_under_30s: "使用/阅读阶段少于 30 秒",
  total_under_5min: "总用时少于 5 分钟",
};

function round(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  const factor = 10 ** digits;
  return Math.round(Number(value) * factor) / factor;
}

function finiteNumbers(values) {
  return values
    .filter((value) => value !== null && value !== undefined && value !== "")
    .map(Number)
    .filter((value) => Number.isFinite(value));
}

function mean(values) {
  const finite = finiteNumbers(values);
  return finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : null;
}

function std(values) {
  const finite = finiteNumbers(values);
  if (finite.length < 2) return null;
  const avg = mean(finite);
  return Math.sqrt(finite.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (finite.length - 1));
}

function quantile(values, p) {
  const finite = finiteNumbers(values).sort((a, b) => a - b);
  if (!finite.length) return null;
  if (finite.length === 1) return finite[0];
  const pos = (finite.length - 1) * p;
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  if (low === high) return finite[low];
  return finite[low] + (finite[high] - finite[low]) * (pos - low);
}

function summary(values) {
  const finite = finiteNumbers(values);
  if (!finite.length) return null;
  return {
    n: finite.length,
    mean: round(mean(finite), 2),
    sd: round(std(finite), 2),
    median: round(quantile(finite, 0.5), 2),
    q1: round(quantile(finite, 0.25), 2),
    q3: round(quantile(finite, 0.75), 2),
    min: round(Math.min(...finite), 2),
    max: round(Math.max(...finite), 2),
  };
}

function percent(part, whole) {
  return whole && part !== null && part !== undefined ? round((part / whole) * 100, 1) : null;
}

function bootstrapDifferenceCI(toolValues, controlValues, reps = 1500) {
  if (!toolValues.length || !controlValues.length) return null;
  const differences = [];
  const drawMean = (values) => {
    let sum = 0;
    for (let i = 0; i < values.length; i += 1) sum += values[Math.floor(Math.random() * values.length)];
    return sum / values.length;
  };
  for (let i = 0; i < reps; i += 1) {
    differences.push(drawMean(toolValues) - drawMean(controlValues));
  }
  return [round(quantile(differences, 0.025), 2), round(quantile(differences, 0.975), 2)];
}

function groupRows(sessions, group) {
  return sessions.filter((session) => session.group === group && session.status === "completed" && session.data?.stage === "submitted");
}

function groupSummary(sessions, group, blueprint) {
  const assigned = sessions.filter((session) => session.group === group);
  const completed = groupRows(sessions, group);
  const pre = completed.map((session) => Number(session.data.preScore));
  const post = completed.map((session) => Number(session.data.postScore));
  const deltas = completed.map((session) => Number(session.data.postScore) - Number(session.data.preScore));
  const boundary = completed.map((session) => Number(session.data.boundaryScore));
  const sus = completed.map((session) => Number(session.data.susScore));
  const trust = completed.map((session) => Number(session.data.trustMean));
  const share = completed.map((session) => Number(session.data.shareWillingness));
  const preSeconds = completed.map((session) => session.data.preSeconds);
  const taskSeconds = completed.map((session) => session.data.taskSeconds);
  const postSeconds = completed.map((session) => session.data.postSeconds);
  const totalSeconds = completed.map((session) => session.data.totalSeconds);
  const preAttentionPass = completed.filter((session) => session.data.preAttention === blueprint.attention.pre.correct).length;
  const postAttentionPass = completed.filter((session) => session.data.attentionPost === blueprint.attention.post.correct).length;
  return {
    assigned: assigned.length,
    completed: completed.length,
    inProgress: assigned.length - completed.length,
    completionPct: percent(completed.length, assigned.length),
    pre: summary(pre),
    post: summary(post),
    delta: summary(deltas),
    preAccuracyPct: percent(mean(pre), 10),
    postAccuracyPct: percent(mean(post), 10),
    deltaPp: mean(deltas) === null ? null : round(mean(deltas) * 10, 1),
    boundary: summary(boundary),
    sus: summary(sus),
    trust: summary(trust),
    share: summary(share),
    sharePositivePct: percent(completed.filter((session) => Number(session.data.shareWillingness) >= 4).length, completed.length),
    preSeconds: summary(preSeconds),
    taskSeconds: summary(taskSeconds),
    postSeconds: summary(postSeconds),
    totalSeconds: summary(totalSeconds),
    preAttentionPassPct: percent(preAttentionPass, completed.length),
    postAttentionPassPct: percent(postAttentionPass, completed.length),
  };
}

function itemCorrectness(items, sessions, phase) {
  if (!sessions.length) return null;
  return items.map((item) => {
    const correct = sessions.filter((session) => session.data[`${phase}Answers`]?.[item.id] === item.correct).length;
    return { id: item.id, text: item.text, correctPct: percent(correct, sessions.length) };
  });
}

function csvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildResearchCsv({ sessions, blueprint }) {
  const completed = sessions
    .filter((session) => session.group === "tool" || session.group === "control")
    .filter((session) => session.status === "completed" && session.data?.stage === "submitted")
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const knowledgeIds = blueprint.knowledge.items.map((item) => item.id);
  const boundaryIds = blueprint.boundary.items.map((item) => item.id);
  const header = [
    "session_id", "group", "started_at", "submitted_at",
    "pre_score", "post_score", "delta", "pre_accuracy_pct", "post_accuracy_pct",
    "boundary_score", "sus_score", "trust_mean", "share_willingness",
    "attention_pre", "attention_pre_correct", "attention_post", "attention_post_correct",
    "pre_seconds", "task_seconds", "post_seconds", "total_seconds", "flags",
    ...knowledgeIds.map((id) => `pre_${id}`), ...knowledgeIds.map((id) => `post_${id}`),
    ...boundaryIds.map((id) => `boundary_${id}`),
    ...Array.from({ length: 10 }, (_, i) => `sus${i + 1}`),
    ...Array.from({ length: 3 }, (_, i) => `trust${i + 1}`),
    ...blueprint.background.fields.map((field) => `background_${field.id}`),
    "open_feedback",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const session of completed) {
    const d = session.data;
    const pre = Number(d.preScore);
    const post = Number(d.postScore);
    const bg = d.background || {};
    const row = [
      session.sessionId, session.group, session.createdAt, session.submittedAt,
      pre, post, post - pre, round(pre * 10, 1), round(post * 10, 1),
      d.boundaryScore, d.susScore, d.trustMean, d.shareWillingness,
      d.preAttention, d.preAttention === blueprint.attention.pre.correct ? 1 : 0,
      d.attentionPost, d.attentionPost === blueprint.attention.post.correct ? 1 : 0,
      d.preSeconds, d.taskSeconds, d.postSeconds, d.totalSeconds, (d.flags || []).join(";"),
      ...knowledgeIds.map((id) => d.preAnswers?.[id] || ""),
      ...knowledgeIds.map((id) => d.postAnswers?.[id] || ""),
      ...boundaryIds.map((id) => d.boundaryAnswers?.[id] || ""),
      ...(d.susAnswers || []),
      ...(d.trustAnswers || []),
      ...blueprint.background.fields.map((field) => bg[field.id] || ""),
      d.openFeedback || "",
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return lines.join("\r\n");
}

export function summarizeResearch({ sessions, events = [], blueprint }) {
  const tool = groupSummary(sessions, "tool", blueprint);
  const control = groupSummary(sessions, "control", blueprint);
  const completed = [...groupRows(sessions, "tool"), ...groupRows(sessions, "control")];
  const toolDeltas = groupRows(sessions, "tool").map((session) => Number(session.data.postScore) - Number(session.data.preScore));
  const controlDeltas = groupRows(sessions, "control").map((session) => Number(session.data.postScore) - Number(session.data.preScore));
  const toolMean = mean(toolDeltas);
  const controlMean = mean(controlDeltas);
  const did = toolMean === null || controlMean === null ? null : toolMean - controlMean;

  const flagCounts = {};
  const flagLabels = { ...FLAG_LABELS };
  for (const session of completed) {
    for (const flag of session.data.flags || []) {
      flagCounts[flag] = (flagCounts[flag] || 0) + 1;
      if (!flagLabels[flag]) flagLabels[flag] = flag;
    }
  }
  const flaggedSessions = completed.filter((session) => (session.data.flags || []).length > 0).length;

  const perItem = blueprint.knowledge.items.map((item) => {
    const make = (rows) => ({
      preCorrectPct: percent(rows.filter((session) => session.data.preAnswers?.[item.id] === item.correct).length, rows.length),
      postCorrectPct: percent(rows.filter((session) => session.data.postAnswers?.[item.id] === item.correct).length, rows.length),
      n: rows.length,
    });
    const toolRows = groupRows(sessions, "tool");
    const controlRows = groupRows(sessions, "control");
    return {
      id: item.id,
      text: item.text,
      correct: item.correct,
      tool: make(toolRows),
      control: make(controlRows),
    };
  });

  const boundaryPerItem = blueprint.boundary.items.map((item) => ({
    id: item.id,
    text: item.text,
    correct: item.correct ? "T" : "F",
    toolCorrectPct: percent(groupRows(sessions, "tool").filter((session) => session.data.boundaryAnswers?.[item.id] === (item.correct ? "T" : "F")).length, tool.completed),
    controlCorrectPct: percent(groupRows(sessions, "control").filter((session) => session.data.boundaryAnswers?.[item.id] === (item.correct ? "T" : "F")).length, control.completed),
  }));

  const eventCounts = {};
  const eventCountsByGroup = { tool: {}, control: {} };
  const groupBySession = new Map(sessions.map((session) => [session.sessionId, session.group]));
  for (const event of events) {
    eventCounts[event.eventType] = (eventCounts[event.eventType] || 0) + 1;
    const group = groupBySession.get(event.sessionId);
    if (group) eventCountsByGroup[group][event.eventType] = (eventCountsByGroup[group][event.eventType] || 0) + 1;
  }

  const sortedSessions = [...sessions].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return {
    generatedAt: new Date().toISOString(),
    version: blueprint.version,
    title: blueprint.title,
    totals: {
      sessionsStarted: sessions.length,
      completed: completed.length,
      inProgress: sessions.length - completed.length,
      completionPct: percent(completed.length, sessions.length),
      flaggedCompleted: flaggedSessions,
      unflaggedCompleted: completed.length - flaggedSessions,
    },
    groups: { tool, control },
    primary: {
      toolDeltaMean: round(toolMean, 2),
      controlDeltaMean: round(controlMean, 2),
      differenceInDifferences: round(did, 2),
      differenceInDifferencesPp: did === null ? null : round(did * 10, 1),
      differenceInDifferencesBootstrap95ci: bootstrapDifferenceCI(toolDeltas, controlDeltas),
      note: "差中差 =（工具组后测−前测）−（对照组后测−前测）。随机分组可减少选择偏差，但便利样本、自选参加和测量误差仍然存在。",
    },
    flagLabels,
    flags: flagCounts,
    perItem,
    boundaryPerItem,
    events: { counts: eventCounts, byGroup: eventCountsByGroup },
    feedback: completed
      .filter((session) => session.data.openFeedback)
      .map((session) => ({ sessionId: session.sessionId, group: session.group, text: session.data.openFeedback })),
    sessions: sortedSessions.map((session) => ({
      sessionId: session.sessionId,
      group: session.group,
      status: session.status,
      stage: session.data?.stage || "pre",
      createdAt: session.createdAt,
      submittedAt: session.submittedAt,
      preScore: session.data?.preScore ?? null,
      postScore: session.data?.postScore ?? null,
      delta: session.data?.preScore !== undefined && session.data?.postScore !== undefined ? session.data.postScore - session.data.preScore : null,
      boundaryScore: session.data?.boundaryScore ?? null,
      susScore: session.data?.susScore ?? null,
      trustMean: session.data?.trustMean ?? null,
      shareWillingness: session.data?.shareWillingness ?? null,
      flags: session.data?.flags || [],
      preSeconds: session.data?.preSeconds ?? null,
      taskSeconds: session.data?.taskSeconds ?? null,
      postSeconds: session.data?.postSeconds ?? null,
      totalSeconds: session.data?.totalSeconds ?? null,
      openFeedback: session.data?.openFeedback || "",
    })),
    methodNotes: [
      "正确行动率 = 10 道情境题得分 / 10 × 100%；前后测题目相同，可能受练习或记忆效应影响。",
      "工具组使用赣象卫士；对照组阅读同主题的静态科普材料。两组流程与测量相同，但使用/阅读内容不完全等价。",
      "注意力检查未通过、直线作答和异常短时仅作为质量标记，不自动排除。正式报告应预先写明排除规则，并做全部样本与干净样本的敏感性分析。",
      "小样本（每组约 15–30 人）不足以稳定估计小效应；p 值/置信区间只能作探索性参考。",
    ],
  };
}
