import { compact, tokenize, expandQuery, uniqueBy, truncate } from "./text.js";

/**
 * 把结构化知识转换为一组可检索的“知识切片”。
 * 每条灾害都生成总览 + 各级预警切片，FAQ 一条一片。
 */
export function buildDocuments({ hazards, faqs, sources = [] }) {
  const docs = [];
  const sourceById = new Map((Array.isArray(sources) ? sources : []).map((source) => [source.id, source]));
  const withReviewedNotes = (doc) => {
    const notes = [];
    const versions = [];
    for (const sourceId of doc.sourceRefs || []) {
      const source = sourceById.get(sourceId);
      if (!source) continue;
      if (source.reviewNote) notes.push(source.reviewNote);
      if (source.sourceRevision) versions.push(source.sourceRevision);
    }
    if (notes.length) {
      const extra = `来源核对更新（${[...new Set(versions)].sort().at(-1) || "已审核"}）：${[...new Set(notes)].join("；")}`;
      doc.text = `${doc.text} ${extra}`;
      doc.searchText = `${doc.searchText} ${extra}`;
    }
    if (versions.length) doc.version = [...new Set(versions)].sort().at(-1);
    return doc;
  };

  for (const hazard of hazards) {
    const levelText = hazard.levels
      .map((level) => `${hazard.name}${level.label}预警，${level.meaning}。${level.headline}。${level.actions.join(" ")} ${level.avoid.join(" ")}`)
      .join(" ");
    docs.push(withReviewedNotes({
      id: `hazard:${hazard.id}:overview`,
      type: "hazard",
      refId: hazard.id,
      hazardId: hazard.id,
      levelKey: null,
      title: `${hazard.name}科普与避险总览`,
      text: `${hazard.summary} ${hazard.what} 收到预警时：${hazard.generalActions.join(" ")} 不要：${hazard.generalAvoid.join(" ")} 给家人的三句话：${hazard.generalFamily.join(" ")} ${hazard.levelCaveat}`,
      searchText: [
        hazard.name,
        hazard.aliases.join(" "),
        hazard.kicker,
        hazard.tagline,
        hazard.summary,
        hazard.what,
        levelText,
        hazard.generalActions.join(" "),
        hazard.generalAvoid.join(" "),
        hazard.generalFamily.join(" "),
        hazard.levelCaveat,
      ].join(" "),
      sourceRefs: hazard.sourceRefs,
      version: "1.0",
    }));

    for (const level of hazard.levels) {
      docs.push(withReviewedNotes({
        id: `hazard:${hazard.id}:${level.key}`,
        type: "hazard",
        refId: hazard.id,
        hazardId: hazard.id,
        levelKey: level.key,
        levelLabel: level.label,
        title: `${hazard.name}${level.label}预警：${level.headline}`,
        text: `${hazard.name}${level.label}预警属于“${level.meaning}”级别。${hazard.summary} ${level.headline}。现在这样做：${level.actions.join(" ")} 这些事别做：${level.avoid.join(" ")} 给家人的三句话：${level.family.join(" ")}`,
        searchText: [
          hazard.name,
          hazard.aliases.join(" "),
          hazard.name + level.label + "预警",
          hazard.name + level.label,
          level.label,
          level.meaning,
          level.headline,
          hazard.summary,
          hazard.what,
          level.actions.join(" "),
          level.avoid.join(" "),
          level.family.join(" "),
        ].join(" "),
        sourceRefs: hazard.sourceRefs,
        version: "1.0",
      }));
    }
  }

  for (const faq of faqs) {
    docs.push(withReviewedNotes({
      id: `faq:${faq.id}`,
      type: "faq",
      refId: faq.id,
      hazardId: null,
      levelKey: null,
      title: faq.title,
      text: `${faq.summary} ${faq.what.join(" ")} 现在这样做：${faq.steps.join(" ")} 这些事别做：${faq.avoid.join(" ")} 给家人的三句话：${faq.family.join(" ")}`,
      searchText: [
        faq.title,
        faq.headline,
        faq.summary,
        faq.keywords.join(" "),
        faq.what.join(" "),
        faq.steps.join(" "),
        faq.avoid.join(" "),
        faq.family.join(" "),
      ].join(" "),
      sourceRefs: faq.sourceRefs,
      version: "1.0",
    }));
  }

  return docs;
}

/**
 * 纯 JavaScript BM25。语料小，直接线性扫描；启动时构建一次。
 */
export class BM25Index {
  constructor(documents, { k1 = 1.5, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.documents = documents.map((doc) => {
      const tokens = tokenize(doc.searchText);
      const tf = new Map();
      for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
      return { ...doc, tokens, tf, length: tokens.length };
    });
    this.df = new Map();
    for (const doc of this.documents) {
      for (const token of doc.tf.keys()) this.df.set(token, (this.df.get(token) || 0) + 1);
    }
    this.avgLength = this.documents.reduce((sum, doc) => sum + doc.length, 0) / Math.max(1, this.documents.length);
  }

  search(query, { limit = 8, types = null, hazardIds = [], level = null, boost = true } = {}) {
    const expanded = expandQuery(query);
    const queryTokens = [...new Set(tokenize(expanded))];
    if (!queryTokens.length) return [];
    const N = this.documents.length;
    const scored = [];

    for (const doc of this.documents) {
      if (types && !types.includes(doc.type)) continue;
      let score = 0;
      for (const token of queryTokens) {
        const df = this.df.get(token);
        if (!df) continue;
        const tf = doc.tf.get(token) || 0;
        if (!tf) continue;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const norm = tf * (this.k1 + 1) / (tf + this.k1 * (1 - this.b + this.b * doc.length / this.avgLength));
        score += idf * norm;
      }
      if (score <= 0 && boost) {
        // 别名/关键词直接命中时，即使分词未命中，也应让对应切片进入上下文。
        const compactQuery = compact(query);
        if (doc.hazardId && hazardIds.includes(doc.hazardId)) score = 2.5;
        if (doc.type === "faq" && compactQuery.includes(compact(doc.title))) score = 2.5;
      }
      if (score <= 0) continue;

      if (boost) {
        if (doc.hazardId && hazardIds.includes(doc.hazardId)) {
          // 用户明确问到的首要灾种优先于“顺带提到”的相邻灾种。
          score += doc.hazardId === hazardIds[0] ? 5 : 3;
          if (level && doc.levelKey === level.key) score += 3.5;
          if (level && doc.levelKey && doc.levelKey !== level.key) score *= 0.78;
          if (!level && doc.levelKey === null) score += 0.6;
        }
        if (doc.type === "faq") score *= 1.08;
      }
      scored.push({ ...doc, score: Number(score.toFixed(4)) });
    }

    scored.sort((a, b) => b.score - a.score || b.title.length - a.title.length);
    return scored.slice(0, limit);
  }
}

/**
 * 用于引用面板：保留原文链接、标题、发布者，并附一小段可核对的摘要。
 */
export function resolveCitations(sourceIds, sources, documents) {
  const map = new Map(sources.map((source) => [source.id, source]));
  return uniqueBy(sourceIds, (id) => id)
    .map((id) => map.get(id))
    .filter(Boolean)
    .map((source) => ({
      ...source,
      snippet: truncate(source.usage || "", 120),
    }));
}

export function toPromptContext(docs, maxChars = 9500) {
  const blocks = [];
  let used = 0;
  for (const doc of docs.slice(0, 7)) {
    const block = `[${doc.id}] 标题：${doc.title}\n内容：${doc.text}\n来源ID：${doc.sourceRefs.join("、")}`;
    if (used + block.length > maxChars) break;
    blocks.push(block);
    used += block.length;
  }
  return blocks.join("\n\n");
}
