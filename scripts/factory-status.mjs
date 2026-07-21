import fs from "node:fs";
import path from "node:path";
import { parseArgs, readJsonArray, resolveJob } from "./lib.mjs";

// ============================================================
// factory-status · 带货链工序自检
//   script → storyboard → match(+approval) → vo → captions →
//   assembly-edl → seams(+approval) → beats → variants → final gate
// ============================================================

const args = parseArgs();
const jobDir = resolveJob(args.job);
const checks = [
  fileCheck("脚本", "script.md"),
  arrayCheck("分镜 storyboard", "data/storyboard.json"),
  arrayCheck("素材匹配 shot-match", "data/shot-match.json"),
  fileCheck("匹配批准 gate2", "qa/match/approval.json"),
  voCheck("配音 VO"),
  arrayCheck("字幕 captions", "data/captions.json"),
  arrayCheck("拼装 EDL", "data/assembly-edl.json"),
  fileCheck("缝点证据", "qa/seams/report.json"),
  fileCheck("缝点批准 gate3", "qa/seams/approval.json"),
  optionalArray("贴片卡 beats", "data/beats.json"),
  check("variants", variantCount() > 0, `${variantCount()} 个`),
  check("最终规格 QA", finalQaCount() >= expectedFinalCount(), `${finalQaCount()}/${expectedFinalCount()} 份`),
  check("最终画面批准 gate4", finalApprovalCount() >= expectedFinalCount(), `${finalApprovalCount()}/${expectedFinalCount()} 份`),
  check("最终完整播放", publishReadyCount() >= expectedFinalCount(), `${publishReadyCount()}/${expectedFinalCount()} 份`)
];

const ready = checks.every((item) => item.optional || item.ok);
if (args.json) {
  console.log(JSON.stringify({ job: jobDir, ready, checks }, null, 2));
} else {
  console.log(`\n带货工厂状态 · ${path.basename(jobDir)}\n`);
  for (const item of checks) console.log(`${item.ok ? "✓" : item.optional ? "·" : "✗"} ${item.name}${item.detail ? ` · ${item.detail}` : ""}`);
  console.log(`\n${ready ? "确定性工序已齐全" : "仍有必需工序未完成"}`);
}
if (!ready && args.strict) process.exit(1);

function fileCheck(name, relative) {
  return check(name, fs.existsSync(path.join(jobDir, relative)), relative);
}

function arrayCheck(name, relative) {
  const file = path.join(jobDir, relative);
  const count = fs.existsSync(file) ? readJsonArray(file).length : 0;
  return check(name, count > 0, `${count} 条`);
}

function optionalArray(name, relative) {
  const file = path.join(jobDir, relative);
  const count = fs.existsSync(file) ? readJsonArray(file).length : 0;
  return { ...check(name, true, `${count} 条`), optional: true };
}

// VO = 音频 + 逐词时间，两者齐全才算就绪
function voCheck(name) {
  const wav = fs.existsSync(path.join(jobDir, "data/vo/vo.wav"));
  const timing = fs.existsSync(path.join(jobDir, "data/vo/vo-timing.json"));
  const detail = `vo.wav ${wav ? "✓" : "✗"} · vo-timing ${timing ? "✓" : "✗"}`;
  return check(name, wav && timing, detail);
}

function variantCount() {
  const dir = path.join(jobDir, "variants");
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => fs.existsSync(path.join(dir, name, "index.html"))).length : 0;
}

function finalQaCount() {
  let count = fs.existsSync(path.join(jobDir, "qa", "report.json")) ? 1 : 0;
  const variantsDir = path.join(jobDir, "variants");
  if (!fs.existsSync(variantsDir)) return count;
  for (const name of fs.readdirSync(variantsDir)) {
    if (fs.existsSync(path.join(variantsDir, name, "qa", "report.json"))) count += 1;
  }
  return count;
}

function finalApprovalCount() {
  let count = fs.existsSync(path.join(jobDir, "qa", "approval.json")) ? 1 : 0;
  const variantsDir = path.join(jobDir, "variants");
  if (!fs.existsSync(variantsDir)) return count;
  for (const name of fs.readdirSync(variantsDir)) {
    if (fs.existsSync(path.join(variantsDir, name, "qa", "approval.json"))) count += 1;
  }
  return count;
}

function publishReadyCount() {
  return approvalFiles().filter((file) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")).status === "publish_ready";
    } catch {
      return false;
    }
  }).length;
}

function approvalFiles() {
  const files = [];
  const rootApproval = path.join(jobDir, "qa", "approval.json");
  if (fs.existsSync(rootApproval)) files.push(rootApproval);
  const variantsDir = path.join(jobDir, "variants");
  if (!fs.existsSync(variantsDir)) return files;
  for (const name of fs.readdirSync(variantsDir)) {
    const file = path.join(variantsDir, name, "qa", "approval.json");
    if (fs.existsSync(file)) files.push(file);
  }
  return files;
}

function expectedFinalCount() {
  return Math.max(1, variantCount());
}

function check(name, ok, detail) {
  return { name, ok: Boolean(ok), detail };
}
