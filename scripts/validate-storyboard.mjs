// ─────────────────────────────────────────────────────────────
// validate-storyboard — 校验 data/storyboard.json 结构 + 与 script.md 台词逐字一致
//   用法: node scripts/validate-storyboard.mjs --job jobs/<slug>
//   退出码: 0 通过 / 1 有错(清单式列出所有问题,不止第一条)
//
// 校验口径(与数据合同 docs/data-contract-commerce.md 一致):
//   1. 顶层数组(兼容 {scenes:[...]})
//   2. sceneId 唯一且 s1..sN 连续有序
//   3. role ∈ hook|pain|feature|proof|price|cta
//   4. 必须有 hook 与 cta
//   5. line 台词非空(台词是时间主轴)
//   6. 与 script.md 表格「台词」/「line」列逐字一致(多余/缺失/改字都报)
//
// 纯解析函数(parseTableColumn/splitRow)导出供单测直接调用；
// 主流程仅在作为脚本直接运行时执行(import.meta 守卫),import 不触发校验/退出。
// ─────────────────────────────────────────────────────────────
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, readJson, resolveJob } from "./lib.mjs";

const ROLES = ["hook", "pain", "feature", "proof", "price", "cta"];
const ROLE_SET = new Set(ROLES);

// ============================================================
// 纯解析函数（导出供单测）
// ============================================================

// 解析 markdown 表格里指定表头列的所有数据行单元格
// colNames 可传单个列名或候选列名数组(按序优先命中: 中文「台词」优先,英文「line」兜底)
export function parseTableColumn(md, colNames) {
  const names = Array.isArray(colNames) ? colNames : [colNames];
  const lines = md.split(/\r?\n/);
  let headerIdx = -1;
  let col = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].includes("|")) continue;
    const cells = splitRow(lines[i]);
    const hit = names.find((n) => cells.includes(n));
    if (hit) {
      headerIdx = i;
      col = cells.indexOf(hit);
      break;
    }
  }
  if (headerIdx < 0 || col < 0) return null;

  const out = [];
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim().startsWith("|")) break; // 表格结束
    const cells = splitRow(line);
    // 跳过分隔行(|---|---|)与整行空单元格
    if (cells.every((c) => c === "" || /^:?-{2,}:?$/.test(c))) continue;
    out.push(cells[col] ?? "");
  }
  return out;
}

export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.replace(/\\\|/g, "|").trim());
}

function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    if (a[i] !== b[i]) return ` (首差在第 ${i + 1} 字: '${a[i]}' vs '${b[i]}')`;
  }
  if (a.length !== b.length) return ` (长度不同: ${a.length} vs ${b.length})`;
  return "";
}

// ============================================================
// 校验步骤（纯函数：吃数据,吐 error 列表）
// ============================================================

// 逐 scene 结构校验：sceneId 连续唯一 + role 合法 + line 非空
function validateScenes(scenes) {
  const errors = [];
  const seen = new Map();
  scenes.forEach((sc, i) => {
    const n = i + 1;
    const expected = `s${n}`;
    const sid = sc?.sceneId;

    // sceneId 唯一 + s1..sN 有序(顺序即唯一性,一次校验两件事)
    if (sid !== expected) {
      errors.push(`scene#${n}: sceneId 应为 "${expected}",实为 ${JSON.stringify(sid)}(要求 s1..sN 连续有序)`);
    }
    if (sid != null) {
      if (seen.has(sid)) errors.push(`scene#${n}: sceneId "${sid}" 重复(首现于 scene#${seen.get(sid)})`);
      else seen.set(sid, n);
    }

    if (!ROLE_SET.has(sc?.role)) {
      errors.push(`scene#${n}(${sid ?? "?"}): role ${JSON.stringify(sc?.role)} 非法,合法值 ${ROLES.join("|")}`);
    }
    if (!String(sc?.line ?? "").trim()) {
      errors.push(`scene#${n}(${sid ?? "?"}): line 台词为空(台词是时间主轴,不能缺)`);
    }
  });

  // 必须有 hook 与 cta
  const rolePresent = new Set(scenes.map((s) => s?.role));
  if (!rolePresent.has("hook")) errors.push(`缺 hook: 一条片必须有 hook 开场`);
  if (!rolePresent.has("cta")) errors.push(`缺 cta: 一条片必须有 cta 收尾`);
  return errors;
}

// 逐行(按顺序)比对 script 台词 与 storyboard line
function compareLines(scriptLines, scenes) {
  const errors = [];
  const max = Math.max(scriptLines.length, scenes.length);
  for (let i = 0; i < max; i += 1) {
    const sid = scenes[i]?.sceneId ?? `s${i + 1}`;
    const sbLine = scenes[i] ? String(scenes[i].line ?? "").trim() : null;
    const scLine = i < scriptLines.length ? scriptLines[i].trim() : null;
    if (scLine == null) {
      errors.push(`台词多余: storyboard ${sid} 台词「${sbLine}」在 script.md 表格无对应行`);
    } else if (sbLine == null) {
      errors.push(`台词缺失: script.md 第 ${i + 1} 行台词「${scLine}」在 storyboard 无对应 scene`);
    } else if (sbLine !== scLine) {
      errors.push(`台词改字 ${sid}: script「${scLine}」≠ storyboard「${sbLine}」${firstDiff(scLine, sbLine)}`);
    }
  }
  return errors;
}

// ============================================================
// 主流程（仅脚本直跑时执行）
// ============================================================
function fatal(msg) {
  console.error(`[validate-storyboard] ✗ ${msg}`);
  process.exit(1);
}

function main() {
  const args = parseArgs();
  const jobDir = resolveJob(args.job);
  const errors = [];

  // ---- 读 storyboard(顶层数组,兼容 {scenes:[...]}) ----
  const sbPath = path.join(jobDir, "data", "storyboard.json");
  if (!fs.existsSync(sbPath)) fatal(`找不到分镜: ${sbPath}`);
  const sbRaw = readJson(sbPath);
  const scenes = Array.isArray(sbRaw) ? sbRaw : sbRaw?.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) fatal(`storyboard.json 无有效 scenes(顶层数组或 {scenes:[...]}): ${sbPath}`);

  errors.push(...validateScenes(scenes));

  // ---- 与 script.md 台词列逐字一致 ----
  const scriptPath = path.join(jobDir, "script.md");
  if (!fs.existsSync(scriptPath)) {
    errors.push(`找不到 script.md: ${scriptPath}(无法比对台词逐字一致)`);
  } else {
    // 台词列: 中文稿用「台词」,英文稿用「line」(表头 role/line/visual);「台词」优先
    const scriptLines = parseTableColumn(fs.readFileSync(scriptPath, "utf8"), ["台词", "line"]);
    if (scriptLines == null) {
      errors.push(`script.md 未找到含「台词」或「line」列的 markdown 表格`);
    } else {
      errors.push(...compareLines(scriptLines, scenes));
    }
  }

  // ---- 报告 ----
  const name = path.basename(jobDir);
  if (errors.length) {
    console.error(`[validate-storyboard] ✗ ${name} 校验未通过(${errors.length} 项):`);
    errors.forEach((e, i) => console.error(`  ${String(i + 1).padStart(2)}. ${e}`));
    process.exit(1);
  }
  console.log(`[validate-storyboard] ✓ ${name}: ${scenes.length} scene 结构合法 + 台词与 script.md 逐字一致`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) main();
