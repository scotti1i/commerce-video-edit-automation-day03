import assert from "node:assert/strict";
import test from "node:test";

// 能 import 而不触发校验/退出，本身就证明了 import.meta 主流程守卫生效。
import { parseTableColumn, splitRow } from "./validate-storyboard.mjs";

const CN_TABLE = `# 中文稿

| role | 台词 | visual |
|---|---|---|
| hook | 我把卷发棒扔了。 | 气流吸附特写 |
| feature | 它用气流，不用高温。 | 成型波浪卷 |
| cta | 现在就试试。 | 产品定格 |
`;

const EN_TABLE = `# EN script

| role | line | visual |
|---|---|---|
| hook | That drone shot? There's no drone. | 隐形自拍杆 |
| feature | It's $649.99. Not cheap. | 价格特写 |
| cta | Grab yours now. | 产品定格 |
`;

test("双表头：中文『台词』列逐格解析", () => {
  const cells = parseTableColumn(CN_TABLE, ["台词", "line"]);
  assert.deepEqual(cells, [
    "我把卷发棒扔了。",
    "它用气流，不用高温。",
    "现在就试试。"
  ]);
});

test("双表头：英文『line』列逐格解析", () => {
  const cells = parseTableColumn(EN_TABLE, ["台词", "line"]);
  assert.deepEqual(cells, [
    "That drone shot? There's no drone.",
    "It's $649.99. Not cheap.",
    "Grab yours now."
  ]);
});

test("双表头：两列都在时『台词』优先命中", () => {
  const both = `| role | 台词 | line | visual |
|---|---|---|---|
| hook | 中文台词 | en line | v |
`;
  assert.deepEqual(parseTableColumn(both, ["台词", "line"]), ["中文台词"]);
});

test("无匹配列 → 返回 null（触发校验器报错分支）", () => {
  const noCol = `| role | 词 | visual |
|---|---|---|
| hook | x | y |
`;
  assert.equal(parseTableColumn(noCol, ["台词", "line"]), null);
});

test("分隔行与表外文本被跳过，表格在非 | 行处收口", () => {
  const md = `| role | line | visual |
|:---|:---:|---:|
| hook | first | v1 |
| cta | second | v2 |

尾注：表格已结束。
| 这行不该被读到 | x | y |
`;
  assert.deepEqual(parseTableColumn(md, ["台词", "line"]), ["first", "second"]);
});

test("splitRow：首尾管道剥离、单元格 trim（真实表格口径）", () => {
  assert.deepEqual(splitRow("| a | b | c |"), ["a", "b", "c"]);
  assert.deepEqual(splitRow("  |  x  |  y  |  "), ["x", "y"]);
  assert.deepEqual(splitRow("role | line | visual"), ["role", "line", "visual"]);
});
