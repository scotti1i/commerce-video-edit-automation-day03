import assert from "node:assert/strict";
import test from "node:test";

import { groupWords, joinTokens } from "./captions-lib.mjs";

// 把「词级带空格」token 序列（模拟 ElevenLabs EN 词对齐：词自带前导空格，
// 收口标点紧贴词尾单独成 token）铺成连续时间线的 words。
function enWords(tokens, step = 0.3) {
  let t = 0;
  return tokens.map((text) => {
    const start = t;
    t += step;
    return { text, start, end: t };
  });
}

// 判定一条字幕是否为「孤立标点」：去空白后不含任何字母/数字。
function isPunctuationOnly(t) {
  const v = String(t ?? "").trim();
  return v !== "" && !/[\p{L}\p{N}]/u.test(v);
}

test("EN 价格句：$ 前有空格、$649.99 不被切、不粘词", () => {
  // "It's $649.99. Not cheap."
  const words = enWords(["It's", " $649.99", ".", " Not", " cheap", "."]);
  const caps = groupWords(words, { maxChars: 28, maxDuration: 3.5 });

  assert.equal(caps.length, 1, "短句应单条不拆");
  assert.equal(caps[0].t, "It's $649.99. Not cheap.");
  // $ 前必须有空格（不能粘成 It's$649.99），价格整体不被拆
  assert.ok(caps[0].t.includes("It's $649.99"), "$ 前应有空格");
  assert.ok(!/[A-Za-z]\$/.test(caps[0].t), "字母与 $ 之间不得粘连");
});

test("EN 长句：破折号带空格、can't 不裂、逗号跟词尾、无孤立标点", () => {
  // "It's $649.99 — worth every penny, can't beat it."
  const words = enWords([
    "It's", " $649.99", " —", " worth", " every", " penny",
    ",", " can't", " beat", " it", "."
  ]);
  const caps = groupWords(words, { maxChars: 28, maxDuration: 3.5 });

  const joined = caps.map((c) => c.t).join(" ");
  // 1) 破折号两侧有空格（词级带空格保留）
  assert.ok(joined.includes("$649.99 — worth"), `破折号应带空格: ${joined}`);
  // 2) 缩写 can't 整体不裂
  assert.ok(joined.includes("can't"), "can't 应保持完整");
  assert.ok(!/can\s+'?\s*t\b/.test(joined), "can't 内部不得插空格");
  // 3) 价格整体不被拆
  assert.ok(joined.includes("$649.99"), "$649.99 应保持完整");
  // 4) 没有任何一条是孤立标点
  for (const c of caps) assert.ok(!isPunctuationOnly(c.t), `不得产出孤立标点: "${c.t}"`);
  // 5) 逗号跟在词尾（penny,），不落到下一条开头
  assert.ok(!caps.some((c) => /^[,.!?;:)\]}]/.test(c.t)), "收口标点不得起头");
  assert.ok(joined.includes("penny,"), `逗号应贴 penny 词尾: ${joined}`);
  // 6) 每条首尾都是词/标点边界，无半个单词
  for (const c of caps) {
    assert.ok(!/^\s|\s$/.test(c.t), "字幕不应有首尾空白");
    assert.ok(!/\$$/.test(c.t), "行尾不得悬空一个 $ 符号");
  }
});

test("EN 句末孤立句号被并回上一条", () => {
  // 构造强制在句号前收口：长句触发硬切，句号 token 落到下一组开头
  const words = enWords([
    "This", " thing", " curls", " your", " hair", " with",
    " air", " not", " heat", "."
  ]);
  const caps = groupWords(words, { maxChars: 20, maxDuration: 10 });
  // 至少拆成两条（20 字硬切），且没有任何一条是孤立 "."
  assert.ok(caps.length >= 2, "长句应被拆多条");
  for (const c of caps) assert.ok(!isPunctuationOnly(c.t), `不得产出孤立标点: "${c.t}"`);
  // 末条应以句号收尾，而不是句号单独成条
  assert.ok(/\.$/.test(caps.at(-1).t), "末条应以句号收尾");
  assert.ok(caps.at(-1).t !== ".", "句号不得单独成条");
});

test("中文路径不受影响：全角孤立句号保留、单字不加空格", () => {
  // 中文单字 token（无空格），末尾全角句号单独成 token
  const zh = [
    { text: "卷", start: 0, end: 0.29 },
    { text: "发", start: 0.29, end: 0.48 },
    { text: "棒", start: 0.48, end: 0.81 },
    { text: "。", start: 0.81, end: 1.0 }
  ];
  const caps = groupWords(zh, { maxChars: 14, maxDuration: 3.5 });
  assert.equal(caps.length, 1);
  assert.equal(caps[0].t, "卷发棒。", "中文单字之间不得加空格");

  // 全角句号即便被硬切成独立一条，也【不】被 Latin 归位吞并（判定集只含 ASCII 标点）。
  // 构造：maxChars=4 → 硬切线 8 字，前 8 字收口后全角句号落单成条。
  const zh2 = "一二三四五六七八。".split("").map((ch, i) => ({ text: ch, start: i, end: i + 0.5 }));
  const caps2 = groupWords(zh2, { maxChars: 4, maxDuration: 30 });
  assert.equal(caps2.length, 2, "全角句号应保留为独立一条（中文路径不动）");
  assert.equal(caps2[0].t, "一二三四五六七八");
  assert.equal(caps2[1].t, "。", "全角句号不得被 Latin 归位吞并");
});

test("joinTokens：中文无空格 / 英文保留词间空格", () => {
  assert.equal(joinTokens(["这", "个", "，", "好"]), "这个，好");
  assert.equal(joinTokens(["It's", " $649.99", "."]), "It's $649.99.");
  assert.equal(joinTokens(["worth", ","]), "worth,");
  assert.equal(joinTokens(["a", " —", " b"]), "a — b");
});
