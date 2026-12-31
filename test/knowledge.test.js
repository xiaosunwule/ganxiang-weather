import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildDocuments, BM25Index, resolveCitations, toPromptContext } from "../lib/retrieval.js";
import {
  analyzeQuery,
  detectRealtime,
  buildLocalAnswer,
  followupsFor,
  isLocalRiskQuery,
} from "../lib/planner.js";
import { contextualizeQuestion } from "../server.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", name), "utf8"));
const hazards = read("hazards.json");
const cities = read("cities.json");
const faqs = read("faqs.json");
const sources = read("sources.json");
const docs = buildDocuments({ hazards, faqs });
const index = new BM25Index(docs);
const data = {
  hazards,
  cities,
  faqs,
  sources,
  hazardById: new Map(hazards.map((h) => [h.id, h])),
  faqById: new Map(faqs.map((f) => [f.id, f])),
  sourceById: new Map(sources.map((s) => [s.id, s])),
  defaultCity: cities[0],
};

function plan(question, selectedCity = cities[0]) {
  const analysis = analyzeQuery(question, { hazards, cities });
  let intent;
  if (analysis.weatherLookup) intent = { type: "faq", faqId: "official-channels", guardrail: true, weatherLookup: analysis.weatherLookup };
  else if (analysis.realtime) intent = { type: "faq", faqId: "official-channels", guardrail: true };
  else if (analysis.faqId) intent = { type: "faq", faqId: analysis.faqId };
  else if (analysis.primaryHazard) intent = { type: "hazard", hazardId: analysis.primaryHazard.id };
  else if (analysis.city) intent = { type: "city", cityId: analysis.city.id };
  else if (analysis.localRisk) intent = { type: "city", cityId: selectedCity.id };
  else intent = { type: "fallback" };
  const retrieved = index.search(question, {
    limit: 6,
    hazardIds: analysis.hazardIds,
    level: analysis.level,
  });
  const response = buildLocalAnswer({
    analysis,
    intent,
    docs: retrieved,
    ctx: { ...data, defaultCity: analysis.city || selectedCity || data.defaultCity },
  });
  return { analysis, intent, retrieved, response };
}

test("知识库结构完整、引用闭合、ID 唯一", () => {
  assert.equal(hazards.length, 18);
  assert.equal(cities.length, 11);
  assert.equal(faqs.length, 23);
  assert.equal(sources.length, 40);
  assert.equal(new Set(hazards.map((h) => h.id)).size, hazards.length);
  assert.equal(new Set(cities.map((c) => c.id)).size, cities.length);
  assert.equal(new Set(faqs.map((f) => f.id)).size, faqs.length);
  assert.equal(new Set(sources.map((s) => s.id)).size, sources.length);
  assert.equal(hazards.reduce((sum, h) => sum + h.levels.length, 0), 52);
  assert.equal(docs.length, 93);
  assert.equal(docs.length, hazards.reduce((sum, h) => sum + 1 + h.levels.length, 0) + faqs.length);

  const sourceIds = new Set(sources.map((s) => s.id));
  for (const h of hazards) {
    assert.ok(h.what.length > 20, `${h.id} 缺少通俗解释`);
    assert.ok(h.generalActions.length >= 4, `${h.id} 缺少行动建议`);
    assert.ok(h.generalAvoid.length >= 2, `${h.id} 缺少禁忌提示`);
    for (const ref of h.sourceRefs) assert.ok(sourceIds.has(ref), `${h.id} 引用了不存在的来源 ${ref}`);
    for (const level of h.levels) {
      assert.ok(["blue", "yellow", "orange", "red"].includes(level.key));
      assert.ok(level.actions.length >= 3, `${h.id}/${level.key} 缺少行动建议`);
      assert.ok(level.avoid.length >= 2, `${h.id}/${level.key} 缺少禁忌提示`);
      assert.ok(level.family.length >= 2, `${h.id}/${level.key} 缺少家庭提示`);
    }
  }
  for (const faq of faqs) {
    for (const ref of faq.sourceRefs) assert.ok(sourceIds.has(ref), `${faq.id} 引用了不存在的来源 ${ref}`);
  }
  for (const city of cities) {
    for (const id of city.focus) assert.ok(hazards.some((h) => h.id === id), `${city.id} 关注了不存在的灾害 ${id}`);
    for (const ref of city.sourceRefs) assert.ok(sourceIds.has(ref), `${city.id} 引用了不存在的来源 ${ref}`);
  }
  for (const source of sources) {
    assert.match(source.url, /^https?:\/\//);
    assert.ok(source.title && source.publisher && source.date && source.usage);
  }
});

test("BM25 检索能把正确灾害、颜色和专题排在首位", () => {
  const red = index.search("暴雨红色预警怎么办？", { hazardIds: ["rainstorm"], level: { key: "red" }, limit: 5 });
  assert.equal(red[0].id, "hazard:rainstorm:red");
  assert.ok(red.every((doc) => doc.id !== "faq:school-safety"));

  const lightning = index.search("雷电橙色预警", { hazardIds: ["lightning"], level: { key: "orange" }, limit: 3 });
  assert.equal(lightning[0].id, "hazard:lightning:orange");
  assert.ok(lightning[0].text.includes("留在室内"));

  const driving = index.search("开车遇到积水怎么办？", { limit: 5 });
  assert.equal(driving[0].id, "faq:driving-flood");

  const home = index.search("家里地下室进水了怎么办？", { limit: 5 });
  assert.equal(home[0].id, "faq:home-flood");

  const hail = index.search("冰雹橙色预警怎么办？", { hazardIds: ["hail"], level: { key: "orange" }, limit: 3 });
  assert.equal(hail[0].id, "hazard:hail:orange");
  assert.ok(hail[0].text.includes("坚固室内"));

  const roadIce = index.search("道路结冰黄色预警", { hazardIds: ["roadicing"], level: { key: "yellow" }, limit: 3 });
  assert.equal(roadIce[0].id, "hazard:roadicing:yellow");

  const drought = index.search("干旱红色预警怎么办？", { hazardIds: ["drought"], level: { key: "red" }, limit: 3 });
  assert.equal(drought[0].id, "hazard:drought:red");

  const forestFire = index.search("森林火险红色预警怎么办？", { hazardIds: ["forestfire"], level: { key: "red" }, limit: 3 });
  assert.equal(forestFire[0].id, "hazard:forestfire:red");
  assert.ok(forestFire[0].text.includes("12119"));

  const dust = index.search("沙尘暴黄色预警怎么办？", { hazardIds: ["duststorm"], level: { key: "yellow" }, limit: 3 });
  assert.equal(dust[0].id, "hazard:duststorm:yellow");

  const geo = index.search("地质灾害气象风险橙色预警怎么办？", { hazardIds: ["geohazard"], level: { key: "orange" }, limit: 3 });
  assert.equal(geo[0].id, "hazard:geohazard:orange");
  assert.ok(geo[0].text.includes("准备撤") || geo[0].text.includes("立即撤离"));

  // 同义词扩展：内涝应召回暴雨。
  const waterlog = index.search("内涝怎么办", { limit: 8 });
  assert.ok(waterlog.some((doc) => doc.hazardId === "rainstorm"));
});

test("问句理解、等级检测与上下文承接", () => {
  const red = analyzeQuery("暴雨红色预警，我该怎么做？", { hazards, cities });
  assert.deepEqual(red.hazardIds.slice(0, 1), ["rainstorm"]);
  assert.equal(red.level.key, "red");
  assert.equal(red.faqId, null);
  assert.equal(red.realtime, false);

  const lightning = analyzeQuery("雷电橙色预警怎么办？", { hazards, cities });
  assert.equal(lightning.primaryHazard.id, "lightning");
  assert.equal(lightning.level.key, "orange");

  const convective = analyzeQuery("强对流红色预警怎么回事？", { hazards, cities });
  assert.equal(convective.primaryHazard.id, "convective");
  assert.equal(convective.level.key, "red");

  const school = analyzeQuery("孩子上学遇到暴雨红色预警怎么办？", { hazards, cities });
  assert.equal(school.faqId, "school-safety");
  assert.equal(school.primaryHazard.id, "rainstorm");
  assert.equal(school.level.key, "red");

  const school2 = analyzeQuery("暴雨红色预警，孩子还要去学校吗？", { hazards, cities });
  assert.equal(school2.faqId, "school-safety");
  assert.ok(school2.primaryHazard.id === "rainstorm");

  const coldHealth = analyzeQuery("寒潮天老人孩子怎么防？", { hazards, cities });
  assert.equal(coldHealth.faqId, "cold-health");
  const coldAlias = analyzeQuery("气温骤降老人怎么防？", { hazards, cities });
  assert.equal(coldAlias.primaryHazard.id, "coldwave");
  assert.equal(coldAlias.faqId, "cold-health");

  // 新增六类灾害的识别：与强对流/寒潮的旧别名不冲突。
  const snow = analyzeQuery("下雪了有什么要注意？", { hazards, cities });
  assert.equal(snow.primaryHazard.id, "snowstorm");
  const hail = analyzeQuery("冰雹来了怎么办？", { hazards, cities });
  assert.equal(hail.primaryHazard.id, "hail");
  const drought = analyzeQuery("干旱橙色预警怎么办？", { hazards, cities });
  assert.equal(drought.primaryHazard.id, "drought");
  assert.equal(drought.level.key, "orange");
  const frost = analyzeQuery("霜冻橙色预警怎么办？", { hazards, cities });
  assert.equal(frost.primaryHazard.id, "frost");
  assert.equal(frost.level.key, "orange");
  const haze = analyzeQuery("霾橙色预警怎么办？", { hazards, cities });
  assert.equal(haze.primaryHazard.id, "haze");
  assert.equal(haze.level.key, "orange");
  const roadIce = analyzeQuery("道路结冰黄色预警怎么办？", { hazards, cities });
  assert.equal(roadIce.primaryHazard.id, "roadicing");
  assert.equal(roadIce.level.key, "yellow");
  const mist = analyzeQuery("雾霾天要不要戴口罩？", { hazards, cities });
  assert.equal(mist.primaryHazard.id, "haze");
  assert.equal(mist.faqId, "haze-health");
  const strongHail = analyzeQuery("强对流天气会下冰雹吗？", { hazards, cities });
  assert.equal(strongHail.primaryHazard.id, "convective");

  // 专门专题：森林火险、沙尘暴、农业气象灾害与 5 个农事 FAQ。
  const forestFire = analyzeQuery("森林火险红色预警怎么办？", { hazards, cities });
  assert.equal(forestFire.primaryHazard.id, "forestfire");
  assert.equal(forestFire.level.key, "red");
  assert.equal(analyzeQuery("发现山火怎么办？", { hazards, cities }).primaryHazard.id, "forestfire");
  const dust = analyzeQuery("沙尘暴黄色预警怎么办？", { hazards, cities });
  assert.equal(dust.primaryHazard.id, "duststorm");
  assert.equal(dust.level.key, "yellow");
  assert.equal(analyzeQuery("沙尘天气能开窗吗？", { hazards, cities }).primaryHazard.id, "duststorm");
  const agri = analyzeQuery("农业气象灾害风险预警怎么看？", { hazards, cities });
  assert.equal(agri.primaryHazard.id, "agromet");
  assert.equal(agri.faqId, null);
  const coldSpring = analyzeQuery("倒春寒怎么防？", { hazards, cities });
  assert.equal(coldSpring.primaryHazard.id, "agromet");
  assert.equal(coldSpring.faqId, "late-spring-cold");
  assert.equal(analyzeQuery("寒露风怎么防？", { hazards, cities }).faqId, "autumn-cold-wind");
  assert.equal(analyzeQuery("连阴雨对农业有什么影响？", { hazards, cities }).faqId, "continuous-rain");
  assert.equal(analyzeQuery("秋旱对农业有什么影响？", { hazards, cities }).faqId, "agri-drought");
  assert.equal(analyzeQuery("水稻高温热害怎么防？", { hazards, cities }).faqId, "rice-heat");

  const geo = analyzeQuery("地质灾害气象风险橙色预警怎么办？", { hazards, cities });
  assert.equal(geo.primaryHazard.id, "geohazard");
  assert.equal(geo.level.key, "orange");
  assert.equal(geo.faqId, null);
  const landslide = analyzeQuery("滑坡红色预警怎么办？", { hazards, cities });
  assert.equal(landslide.primaryHazard.id, "geohazard");
  assert.equal(landslide.level.key, "red");
  assert.equal(landslide.faqId, null);
  assert.equal(analyzeQuery("山区遇暴雨怎么防山洪？", { hazards, cities }).faqId, "mountain-flood");

  assert.equal(analyzeQuery("道路结冰怎么开车？", { hazards, cities }).faqId, "ice-driving");
  assert.equal(analyzeQuery("有人落水怎么救？", { hazards, cities }).faqId, "drowning-rescue");
  assert.equal(analyzeQuery("停电了怎么办？", { hazards, cities }).faqId, "power-outage");
  assert.equal(analyzeQuery("家里要准备什么应急物资？", { hazards, cities }).faqId, "emergency-kit");

  const city = analyzeQuery("南昌常见的灾害有哪些？", { hazards, cities });
  assert.equal(city.city.id, "nanchang");
  assert.equal(city.faqId, null);
  assert.equal(city.hazardIds.length, 0);

  assert.equal(detectRealtime("现在有暴雨吗？"), true);
  assert.equal(detectRealtime("明天会下雨吗？"), true);
  assert.equal(detectRealtime("今天天气怎么样？"), true);
  assert.equal(detectRealtime("明天会下雪吗？"), true);
  assert.equal(detectRealtime("明天道路会结冰吗？"), true);
  assert.equal(detectRealtime("现在有暴雪吗？"), true);
  assert.equal(detectRealtime("现在有霜冻吗？"), true);
  assert.equal(detectRealtime("明天有沙尘吗？"), true);
  assert.equal(detectRealtime("现在有森林火险吗？"), true);
  assert.equal(detectRealtime("现在收到暴雨红色预警，我该怎么做？"), false);
  assert.equal(detectRealtime("暴雨红色预警，我该怎么做？"), false);

  assert.equal(analyzeQuery("明天是什么天气？", { hazards, cities }).weatherLookup.type, "forecast");
  assert.equal(analyzeQuery("现在有暴雨吗？", { hazards, cities }).weatherLookup.type, "warning_now");
  assert.equal(analyzeQuery("暴雨红色预警，我该怎么做？", { hazards, cities }).weatherLookup, null);

  const previous = [{ role: "user", content: "暴雨红色预警怎么办？" }, { role: "assistant", content: "……" }];
  const effective = contextualizeQuestion("那橙色呢", previous);
  assert.match(effective, /暴雨红色预警/);
  const follow = analyzeQuery(effective, { hazards, cities });
  assert.ok(follow.hazardIds.includes("rainstorm"));
  assert.equal(follow.level.key, "orange");
  assert.equal(contextualizeQuestion("那橙色呢", []), "那橙色呢");

  const oldCityHistory = [{ role: "user", content: "南昌常见的灾害有哪些？" }, { role: "assistant", content: "南昌市：这份天气风险清单请收好" }];
  assert.equal(contextualizeQuestion("常见的灾害有哪些？", oldCityHistory, cities), "常见的灾害有哪些？");
  assert.equal(contextualizeQuestion("那常见的灾害有哪些？", oldCityHistory, cities), "那常见的灾害有哪些？");
  assert.equal(contextualizeQuestion("九江呢？", oldCityHistory, cities), "九江呢？");
  for (const question of ["常见的灾害有哪些？", "我所在城市常见的灾害有哪些？", "我们这里常见什么灾害", "我市重点防范哪些灾害", "本地风险"]) {
    assert.equal(isLocalRiskQuery(question), true, question);
  }
  for (const question of ["暴雨红色预警怎么办？", "明天是什么天气？", "暴雨常见的灾害有哪些？", "农业气象灾害风险预警怎么看？"]) {
    assert.equal(isLocalRiskQuery(question), false, question);
  }
});

test("本地回答：暴雨红色预警讲清风险、行动、禁忌和依据", () => {
  const { response, intent } = plan("暴雨红色预警，我该怎么做？");
  assert.equal(intent.type, "hazard");
  assert.equal(response.answer.signal.label, "暴雨红色预警");
  assert.equal(response.answer.signal.tone, "red");
  assert.match(response.answer.lead, /特别严重/);
  assert.equal(response.answer.sections.length, 3);
  assert.ok(response.answer.sections[1].items.length >= 5);
  assert.ok(response.answer.sections[2].items.some((item) => item.includes("地下车库")));
  assert.ok(response.answer.family.length >= 3);
  assert.match(response.answer.localTip, /南昌/);
  assert.ok(response.citations.length >= 4);
  assert.ok(response.citations.some((source) => source.id === "cma-interview-2025"));
  assert.ok(docs.some((doc) => doc.id === "hazard:rainstorm:red"));
  assert.equal(response.followups.length, 3);
});

test("本地回答：实时问题拒绝猜测；非气象问题拒答；城市问题给出清单", () => {
  const realtime = plan("现在有暴雨吗？");
  assert.equal(realtime.intent.guardrail, true);
  assert.match(realtime.response.answer.lead, /无法确认/);
  assert.ok(realtime.response.answer.sections.some((section) => /官方查/.test(section.title)));
  assert.equal(realtime.response.answer.officialLinks.length, 3);

  const fallback = plan("股票怎么买？");
  assert.equal(fallback.intent.type, "fallback");
  assert.match(fallback.response.answer.headline, /答不了/);
  assert.ok(fallback.response.answer.sections.some((section) => section.title === "紧急求助"));

  const city = plan("南昌常见的灾害有哪些？");
  assert.equal(city.intent.type, "city");
  assert.match(city.response.answer.headline, /南昌市/);
  assert.ok(city.response.answer.chips.length >= 5);
  assert.match(city.response.answer.sections[0].items[0], /不是逐市风险区划/);
});

test("本地风险问题按当前选择的地级市回答，不被旧城市上下文带偏", () => {
  for (const city of cities) {
    const result = plan("常见的灾害有哪些？", city);
    assert.equal(result.intent.type, "city", city.name);
    assert.equal(result.intent.cityId, city.id, city.name);
    assert.match(result.response.answer.headline, new RegExp(city.name), city.name);
    assert.match(result.response.followups.join(" "), new RegExp(city.shortName), city.name);
    assert.ok(result.response.answer.chips.length >= 5, city.name);
    if (city.id !== "nanchang") {
      assert.doesNotMatch(result.response.answer.headline, /南昌/, city.name);
      assert.doesNotMatch(result.response.followups.join(" "), /南昌/, city.name);
    }
  }
});

test("本地回答：专题 FAQ 与强对流特殊处理", () => {
  const driving = plan("暴雨天开车被困怎么办？");
  assert.equal(driving.intent.faqId, "driving-flood");
  assert.match(driving.response.answer.family.join(" "), /弃车|侧窗|绕行/);

  const school = plan("孩子上学遇到暴雨红色预警怎么办？");
  assert.equal(school.intent.faqId, "school-safety");
  assert.equal(school.response.answer.signal.label, "暴雨红色预警");
  assert.match(school.response.answer.lead, /教育部门|学校/);

  const convective = plan("强对流红色预警怎么办？");
  assert.equal(convective.intent.type, "hazard");
  assert.match(convective.response.answer.sections[0].items[0], /一类天气的统称/);
  assert.equal(convective.response.answer.signal.label, "强对流天气");
  assert.ok(convective.response.answer.sections[1].items.some((item) => item.includes("冰雹")));

  // 不存在的颜色组合应提示核对，而不是编一个不存在的预警名称。
  const lightningBlue = plan("雷电蓝色预警怎么办？");
  assert.match(lightningBlue.response.answer.sections[0].items[0], /常见级别/);
  assert.equal(lightningBlue.response.answer.signal.label, "雷电预警");

  const heat = plan("高温红色预警怎么办？");
  assert.equal(heat.response.answer.signal.label, "高温红色预警");

  const coldHealth = plan("寒潮天老人孩子怎么防？");
  assert.equal(coldHealth.intent.faqId, "cold-health");
  assert.ok(coldHealth.response.answer.sections[1].items.some((item) => item.includes("一氧化碳")));

  const hail = plan("冰雹橙色预警怎么办？");
  assert.equal(hail.response.answer.signal.label, "冰雹橙色预警");
  assert.ok(hail.response.answer.sections[1].items.some((item) => item.includes("护住头颈")));
  const frost = plan("霜冻橙色预警怎么办？");
  assert.equal(frost.response.answer.signal.label, "霜冻橙色预警");
  assert.match(frost.response.answer.lead, /霜冻/);
  const roadIceFaq = plan("道路结冰怎么开车？");
  assert.equal(roadIceFaq.intent.faqId, "ice-driving");
  assert.match(roadIceFaq.response.answer.family.join(" "), /慢|不急刹/);
  const hazeHealth = plan("雾霾天要不要戴口罩？");
  assert.equal(hazeHealth.intent.faqId, "haze-health");
  assert.match(hazeHealth.response.answer.family.join(" "), /KN95|口罩/);
  const outage = plan("停电了怎么办？");
  assert.equal(outage.intent.faqId, "power-outage");
  assert.match(outage.response.answer.family.join(" "), /电线|电梯|手电/);

  const forestFire = plan("森林火险红色预警怎么办？");
  assert.equal(forestFire.response.answer.signal.label, "森林火险红色预警");
  assert.ok(forestFire.response.answer.sections[1].items.some((item) => item.includes("12119")));
  const dust = plan("沙尘暴黄色预警怎么办？");
  assert.equal(dust.response.answer.signal.label, "沙尘暴黄色预警");
  assert.ok(dust.response.answer.sections[0].items.some((item) => item.includes("江西不是主要沙源区")));
  const agri = plan("农业气象灾害风险预警怎么看？");
  assert.equal(agri.response.answer.signal.label, "农业气象灾害");
  assert.equal(agri.response.answer.signal.tone, "combo");
  assert.ok(agri.response.answer.sections[1].items.length >= 7);
  const agriRed = plan("农业气象灾害风险预警红色是什么意思？");
  assert.match(agriRed.response.answer.sections[0].items[0], /不是单一的天气预警信号/);
  const lateSpring = plan("倒春寒怎么防？");
  assert.equal(lateSpring.intent.faqId, "late-spring-cold");
  assert.match(lateSpring.response.answer.family.join(" "), /保温|灌深水|12℃/);

  const geo = plan("地质灾害气象风险橙色预警怎么办？");
  assert.equal(geo.response.answer.signal.label, "地质灾害气象风险橙色预警");
  assert.match(geo.response.answer.headline, /准备撤/);
  assert.ok(geo.response.answer.sections[1].items.some((item) => item.includes("两侧") || item.includes("撤离")));
});

test("给用户的快捷追问都能得到有效回答，而不是落到拒答", () => {
  const queries = new Map();
  for (const hazard of hazards) {
    for (const q of followupsFor("hazard", hazard.id, { city: cities[0] })) queries.set(q, `hazard:${hazard.id}`);
  }
  for (const faq of faqs) {
    for (const q of followupsFor("faq", faq.id, { city: cities[0] })) queries.set(q, `faq:${faq.id}`);
  }
  const failed = [];
  for (const q of queries.keys()) {
    const result = plan(q);
    if (result.intent.type === "fallback") failed.push(q);
  }
  assert.deepEqual(failed, []);
});

test("引用解析去重，提示上下文包含切片编号和来源", () => {
  const citations = resolveCitations(["cma-interview-2025", "cma-interview-2025", "not-exist"], sources, docs);
  assert.equal(citations.length, 1);
  assert.equal(citations[0].publisher, "中国气象局（转载新华网）");

  const context = toPromptContext(index.search("暴雨红色预警", { hazardIds: ["rainstorm"], level: { key: "red" }, limit: 5 }));
  assert.match(context, /\[hazard:rainstorm:red\]/);
  assert.match(context, /来源ID：/);
  assert.ok(context.length <= 9500);
});
