// ============================================================
// 拼接缝隙 QA 门禁
//   用法: node scripts/approve-seam-qa.mjs --job jobs/<slug> \
//           --reviewer <名字> --notes "逐条看过,无跳变"
//   前提: qa-seams.mjs 已出图 + report.json;必须逐条看过缝隙 filmstrip。
//   校验: reviewer 必填、report 存在、report 列出的每张图都在、notes 必填。
//   通过后写 qa/seams/approval.json。
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { parseArgs, readJson, resolveJob, writeJson } from "./lib.mjs";

const args = parseArgs();
const jobDir = resolveJob(args.job);
const qaDir = path.resolve(jobDir, args.qaDir || "qa/seams");
const reportPath = path.join(qaDir, "report.json");

const reviewer = String(args.reviewer || "").trim();
if (!reviewer) throw new Error("必须提供 --reviewer;只有逐条看完缝隙 filmstrip 后才能批准");

const notes = String(args.notes || "").trim();
if (!notes) throw new Error("必须提供 --notes;记录你逐条看过什么、有无跳变");

if (!fs.existsSync(reportPath)) throw new Error(`缺少缝隙报告: ${reportPath}\n先运行 qa-seams.mjs`);
const report = readJson(reportPath);

const seams = Array.isArray(report.seams) ? report.seams : [];
const missing = seams.filter((seam) => !fs.existsSync(path.join(jobDir, seam.image)));
if (missing.length) {
  throw new Error(`缺少 ${missing.length} 张缝隙图,不能批准:\n- ${missing.map((s) => s.image).join("\n- ")}`);
}

const approval = {
  status: "approved",
  reviewedAt: new Date().toISOString(),
  reviewer,
  seamCount: seams.length,
  video: report.video || null,
  notes
};
writeJson(path.join(qaDir, "approval.json"), approval);
console.log(`缝隙 QA 已批准: ${seams.length} 条 · ${reviewer}`);
