import test from "node:test";
import assert from "node:assert/strict";

import {
  collectSpeechText,
  composeDictation,
  joinSpeechFragments,
  speechResultState,
} from "../public/voice-text.js";

function result(transcript, isFinal) {
  const list = [{ transcript, confidence: 0.9 }];
  Object.defineProperty(list, "isFinal", { value: isFinal });
  return list;
}

test("语音转写：保留同时出现的已确认片段和识别中片段", () => {
  const mixed = [result("明天南昌", true), result("的天气怎么样", false)];
  assert.equal(collectSpeechText(mixed), "明天南昌的天气怎么样");
  assert.deepEqual(speechResultState(mixed), { hasFinal: true, hasInterim: true });
});

test("语音转写：累计结果不重复、不遗漏，连续口语按序合并", () => {
  const partial = [result("我想问一下", false), result("暴雨红色预警", false)];
  assert.equal(collectSpeechText(partial), "我想问一下暴雨红色预警");

  const confirmed = [result("我想问一下", true), result("暴雨红色预警", true), result("该怎么办", false)];
  assert.equal(collectSpeechText(confirmed), "我想问一下暴雨红色预警该怎么办");
});

test("语音转写：英文数字之间留空格，句读不重复，空白规整", () => {
  assert.equal(joinSpeechFragments("What is", "the weather"), "What is the weather");
  assert.equal(joinSpeechFragments("南昌今天", "有暴雨。"), "南昌今天有暴雨。");
  assert.equal(joinSpeechFragments("先避险。", "。再转移"), "先避险。再转移");
  assert.equal(collectSpeechText([result("  明天   会下雨吗  ", false)]), "明天 会下雨吗");
  assert.equal(collectSpeechText([]), "");
});

test("语音输入：保留用户原有文字，不丢行尾空白，自动补一个连接逗号", () => {
  assert.equal(composeDictation("", "暴雨红色预警怎么办"), "暴雨红色预警怎么办");
  assert.equal(composeDictation("南昌", "明天天气怎么样"), "南昌，明天天气怎么样");
  assert.equal(composeDictation("南昌。", "明天天气怎么样"), "南昌。明天天气怎么样");
  assert.equal(composeDictation("南昌，", "明天天气怎么样"), "南昌，明天天气怎么样");
  assert.equal(composeDictation("我住在南昌  ", "想了解暴雨预警"), "我住在南昌，想了解暴雨预警");
  assert.equal(composeDictation("已有内容", "   "), "已有内容");
});
