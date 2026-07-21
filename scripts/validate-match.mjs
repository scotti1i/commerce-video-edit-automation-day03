// ─────────────────────────────────────────────────────────────
// validate-match — 校验 data/shot-match.json 对齐素材库与分镜
//   用法: node scripts/validate-match.mjs --job jobs/<slug>
//   退出码: 0 通过 / 1 有错(清单式列出所有问题)
//
// 校验口径(数据合同 docs/data-contract-commerce.md「shot-match 硬约束」):
//   - 每个 storyboard scene 恰有一条 match(缺/多/重都报)
//   - shotId 非 null: 必须存在于库 asset-index 且 labels.quality != "poor"
//   - [inSec,outSec] ⊂ usableRange 且 outSec > inSec
//   - labels.hasBurnedText 的 shot 不得用于 role=hook/price
//   - 同一 shotId 全片 ≤2 次且不相邻
//   - reason 与 candidates 非空
//   - shotId null 必须有 gapNote
// ─────────────────────────────────────────────────────────────
import fs from "node:fs";
import path from "node:path";
import { parseArgs, projectRoot, readJson, resolveJob } from "./lib.mjs";

const EPS = 1e-9;

const args = parseArgs();
const jobDir = resolveJob(args.job);
const errors = [];

// ---- storyboard(顺序 + role) ----
const scenes = loadScenes();
const roleById = new Map(scenes.map((s) => [s.sceneId, s.role]));

// ---- project.json → 素材库 asset-index ----
const config = readJson(requireFile(path.join(jobDir, "project.json"), "project.json"));
const libraryRoot = resolveLibrary(config.library);
const indexPath = path.join(libraryRoot, "index", "asset-index.json");
if (!fs.existsSync(indexPath)) fatal(`找不到素材库 asset-index: ${indexPath}`);
const assetIndex = readJson(indexPath);
const assets = Array.isArray(assetIndex) ? assetIndex : assetIndex.shots || assetIndex.assets || [];
const assetById = new Map(assets.map((a) => [a.shotId, a]));

// ---- shot-match(顶层数组,兼容 {scenes|matches:[...]}) ----
const matchPath = path.join(jobDir, "data", "shot-match.json");
if (!fs.existsSync(matchPath)) fatal(`找不到 shot-match: ${matchPath}`);
const matchRaw = readJson(matchPath);
const matches = Array.isArray(matchRaw) ? matchRaw : matchRaw.scenes || matchRaw.matches || [];

// ---- 每个 storyboard scene 恰有一条 match ----
const matchById = new Map();
for (const m of matches) {
  const sid = m?.sceneId;
  if (matchById.has(sid)) errors.push(`match 重复: sceneId ${JSON.stringify(sid)} 出现多次(每 scene 恰一条)`);
  else matchById.set(sid, m);
}
for (const s of scenes) {
  if (!matchById.has(s.sceneId)) errors.push(`match 缺失: storyboard ${s.sceneId} 无对应 shot-match 条目`);
}
for (const m of matches) {
  if (!roleById.has(m?.sceneId)) errors.push(`match 多余: shot-match ${JSON.stringify(m?.sceneId)} 在 storyboard 不存在`);
}

// ---- 逐条校验(按 storyboard 顺序,便于相邻复用检查) ----
const usage = new Map();
let prevShotId = null;
for (const s of scenes) {
  const m = matchById.get(s.sceneId);
  if (!m) {
    prevShotId = null;
    continue;
  }
  const tag = s.sceneId;

  // reason / candidates 非空(每条都要留决策痕迹)
  if (!String(m.reason ?? "").trim()) errors.push(`${tag}: reason 为空(每镜必须有匹配理由)`);
  if (!Array.isArray(m.candidates) || m.candidates.length === 0) errors.push(`${tag}: candidates 为空(必须留候选决策痕迹)`);

  // shotId null → 缺口,必须有 gapNote
  if (m.shotId == null) {
    if (!String(m.gapNote ?? "").trim()) errors.push(`${tag}: shotId 为 null 但缺 gapNote(缺口必须写明,是给人的决策点)`);
    prevShotId = null;
    continue;
  }

  // 相邻复用禁止
  if (prevShotId != null && m.shotId === prevShotId) {
    errors.push(`${tag}: shotId "${m.shotId}" 与上一镜相邻复用(禁止相邻)`);
  }
  usage.set(m.shotId, (usage.get(m.shotId) || 0) + 1);
  prevShotId = m.shotId;

  // shotId 必须存在于库
  const asset = assetById.get(m.shotId);
  if (!asset) {
    errors.push(`${tag}: shotId "${m.shotId}" 不在素材库 asset-index`);
    continue;
  }

  // 标注 gate: quality / hasBurnedText
  const labels = asset.labels;
  if (!labels) {
    errors.push(`${tag}: shotId "${m.shotId}" 库中缺 labels(未标注,不能进入匹配)`);
  } else {
    if (labels.quality === "poor") errors.push(`${tag}: shotId "${m.shotId}" quality=poor,禁止选用`);
    if (labels.hasBurnedText === true && (s.role === "hook" || s.role === "price")) {
      errors.push(`${tag}: shotId "${m.shotId}" hasBurnedText,不得用于 role=${s.role}(会与字幕/价格卡打架)`);
    }
  }

  // 区间: outSec>inSec 且 [inSec,outSec] ⊂ usableRange
  const inSec = Number(m.inSec);
  const outSec = Number(m.outSec);
  if (!Number.isFinite(inSec) || !Number.isFinite(outSec)) {
    errors.push(`${tag}: inSec/outSec 非法(${JSON.stringify(m.inSec)}, ${JSON.stringify(m.outSec)})`);
  } else {
    if (!(outSec > inSec)) errors.push(`${tag}: outSec(${outSec}) 必须大于 inSec(${inSec})`);
    const ur = asset.usableRange;
    if (!Array.isArray(ur) || ur.length < 2 || !Number.isFinite(Number(ur[0])) || !Number.isFinite(Number(ur[1]))) {
      errors.push(`${tag}: shotId "${m.shotId}" 缺 usableRange,无法校验区间`);
    } else {
      const u0 = Number(ur[0]);
      const u1 = Number(ur[1]);
      if (inSec < u0 - EPS || outSec > u1 + EPS) {
        errors.push(`${tag}: [inSec,outSec]=[${inSec},${outSec}] 越出 usableRange=[${u0},${u1}]`);
      }
    }
  }
}

// ---- 全片复用 ≤2 ----
for (const [shotId, count] of usage) {
  if (count > 2) errors.push(`shotId "${shotId}" 全片复用 ${count} 次,超过上限 2`);
}

report();

// ============================================================
function loadScenes() {
  const p = path.join(jobDir, "data", "storyboard.json");
  if (!fs.existsSync(p)) fatal(`找不到分镜: ${p}`);
  const raw = readJson(p);
  const arr = Array.isArray(raw) ? raw : raw?.scenes;
  if (!Array.isArray(arr) || arr.length === 0) fatal(`storyboard.json 无有效 scenes: ${p}`);
  return arr.map((s) => ({ sceneId: s.sceneId, role: s.role }));
}

function resolveLibrary(lib) {
  if (!lib) fatal(`project.json 缺 library 字段`);
  if (path.isAbsolute(lib)) return lib;
  const fromRoot = path.join(projectRoot(), lib); // libraries/ 常驻仓库根
  if (fs.existsSync(fromRoot)) return fromRoot;
  return path.resolve(jobDir, lib); // 兜底: 相对 job
}

function requireFile(p, label) {
  if (!fs.existsSync(p)) fatal(`找不到 ${label}: ${p}`);
  return p;
}

function fatal(msg) {
  console.error(`[validate-match] ✗ ${msg}`);
  process.exit(1);
}

function report() {
  const name = path.basename(jobDir);
  if (errors.length) {
    console.error(`[validate-match] ✗ ${name} 校验未通过(${errors.length} 项):`);
    errors.forEach((e, i) => console.error(`  ${String(i + 1).padStart(2)}. ${e}`));
    process.exit(1);
  }
  console.log(`[validate-match] ✓ ${name}: ${scenes.length} 镜匹配全部对齐素材库与分镜约束`);
}
