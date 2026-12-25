import test from "node:test";
import assert from "node:assert/strict";
import { ACTION_CARD_ROLES, actionCardToText, buildActionCard, clipCardText } from "../public/action-card.js";

const message = {
  mode: "llm",
  answer: {
    headline: "暴雨红色预警：别出门，立即避险",
    lead: "短时强降水集中，低洼地容易积水。",
    signal: { label: "暴雨红色预警", tone: "red" },
    sections: [
      { title: "先看懂", items: ["先看懂的一条解释"] },
      { title: "现在就这样做", items: ["第一条行动", "第二条行动", "第三条行动", "第四条行动不应进入卡片"] },
      { title: "这些事别做", items: ["第一条禁忌", "第二条禁忌", "第三条禁忌", "第四条禁忌不应进入卡片"] },
    ],
    family: ["暴雨红色预警：别出门，立即离开低洼地和河道。", "不蹚水、不硬开车；被困立刻打110/119。"],
  },
  citations: [
    { title: "暴雨预警及防御指南", publisher: "中国气象局（转载中国气象报社）" },
    { title: "汛期安全知识发布会", publisher: "应急管理部" },
    { title: "江西省公众气象灾害防御指南——暴雨防御", publisher: "江西省气象局" },
    { title: "江西省气象灾害应急预案", publisher: "江西省人民政府" },
  ],
};

test("行动卡数据层：节选三段、保留来源和 AI 标识", () => {
  const card = buildActionCard(message, { cityName: "南昌市", now: new Date(2026, 11, 25, 9, 30) });
  assert.equal(card.role, "family");
  assert.equal(card.versionLabel, "家庭群版");
  assert.equal(card.cityLabel, "江西 · 南昌市");
  assert.equal(card.actions.length, 3);
  assert.equal(card.avoids.length, 3);
  assert.ok(card.actions.every((item) => !item.includes("第四条")));
  assert.ok(card.avoids.every((item) => !item.includes("第四条")));
  assert.equal(card.familyLine, message.answer.family[0]);
  assert.equal(card.sourceCount, 4);
  assert.match(card.sourceLine, /依据 4 条公开资料：中国气象局、应急管理部、江西省气象局/);
  assert.equal(card.generatedAt, "2026-12-25 09:30");
  assert.equal(card.isAiGenerated, true);
  assert.match(card.modeLabel, /AI 生成/);
  assert.match(card.disclaimer, /不查实时.*不代表官方/);

  const text = actionCardToText(card);
  assert.match(text, /【给家人的行动卡 · 家庭群版】/);
  assert.match(text, /现在就这样做：\n1\. 第一条行动/);
  assert.match(text, /这些事别做：\n1\. 第一条禁忌/);
  assert.match(text, /来源（节选）：暴雨预警及防御指南/);
  assert.match(text, /——赣象卫士 · 预警行动卡/);
  assert.ok(clipCardText("一".repeat(120), 96).length <= 96);
});

test("行动卡角色只改变抬头，不改变行动内容；未知角色回退家庭群", () => {
  const family = buildActionCard(message, { cityName: "南昌市", now: new Date(2026, 11, 25, 9, 30) });
  for (const role of Object.keys(ACTION_CARD_ROLES)) {
    const card = buildActionCard(message, { cityName: "南昌市", role, now: new Date(2026, 11, 25, 9, 30) });
    assert.deepEqual(card.actions, family.actions);
    assert.deepEqual(card.avoids, family.avoids);
    assert.equal(card.role, role);
    assert.equal(card.versionLabel, `${ACTION_CARD_ROLES[role].label}版`);
  }
  const unknown = buildActionCard(message, { role: "not-a-role" });
  assert.equal(unknown.role, "family");
  assert.throws(() => buildActionCard({}), /没有可生成行动卡的回答/);
});
