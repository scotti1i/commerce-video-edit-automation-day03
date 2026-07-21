// ─────────────────────────────────────────────────────────────
// captions-from-vo: 由 VO 逐词时序生成带货字幕
// VO 天生连续时间轴（vo-build 已把每 scene 拼进绝对时间线），
// 因此不需要 captions-from-edl 的 outputCursor 重映射——直接展平 words。
// 下游 beats/合成器零改动：产物 data/captions.json 与旧 schema 完全同形。
// ─────────────────────────────────────────────────────────────
import fs from "node:fs";
import path from "node:path";
import { parseArgs, readJson, resolveJob, writeJson } from "./lib.mjs";
import { groupWords } from "./captions-lib.mjs";

const args = parseArgs();
const jobDir = resolveJob(args.job);
const timingPath = path.resolve(jobDir, args.timing || "data/vo/vo-timing.json");
const outputPath = path.resolve(jobDir, args.output || "data/captions.json");
const configPath = path.join(jobDir, "project.json");
const config = fs.existsSync(configPath) ? readJson(configPath) : {};

// 带货竖屏大字：默认 14 字/条、单条最长 3.5s（可被 project.json 或 CLI 覆盖）
const maxChars = Number(args.maxChars || config.caption?.maxCharsPerLine || 14);
const maxDuration = Number(args.maxDuration || config.caption?.maxDuration || 3.5);

if (!fs.existsSync(timingPath)) {
  throw new Error(`找不到 VO 时序: ${timingPath}（先跑 node scripts/vo-build.mjs --job ${args.job || jobDir}）`);
}
const timing = readJson(timingPath);
if (!Array.isArray(timing.scenes) || !timing.scenes.length) {
  throw new Error(`vo-timing.json 无 scenes: ${timingPath}`);
}

// 逐 scene 分条，不跨 scene 合并。
// 关键：VO 的 WordBoundary 会剥掉标点，groupWords 的「标点收口」软分条永远不触发，
// 只剩 maxChars+4 / maxDuration 两条硬线——若把全部 scene 的词展平成一条流喂进去，
// 相邻 scene 的台词会被并进同一条字幕，横跨 assembly-edl 的镜头切点（字幕压在下一镜上）。
// scene 边界就是台词句边界，也是镜头切点，天然的分条锚点。故按 scene 分组，各自成条再拼。
const captions = [];
for (const scene of timing.scenes) {
  const words = (scene.words || [])
    .map((word) => {
      const start = Number(word.t);
      return { text: String(word.w ?? ""), start, end: start + Number(word.d) };
    })
    .filter((word) => word.end > word.start);
  if (!words.length) continue;
  captions.push(...groupWords(words, { maxChars, maxDuration }));
}
if (!captions.length) throw new Error("vo-timing.json 里没有可用词级 token，不能生成字幕");
writeJson(outputPath, captions);
console.log(`带货字幕由 VO 时序生成完成: ${captions.length} 条 → ${outputPath}`);
