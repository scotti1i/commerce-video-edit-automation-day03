#!/usr/bin/env node
// ============================================================
// run-demo.mjs · 零密钥一键 demo 编排（Demo 轨）
//
// 陌生人 clone 后 `npm install && npm run demo` 即可产出一条真实可播放、
// 带字幕贴片的竖版短成片。零 API 密钥；默认离线（用预焙 VO）。
//
// 全链路（全部真跑既有确定性脚本，不走捷径）:
//   合成素材库 → ingest → 套预置 labels → 复制 job →
//   captions:vo → derive:assembly → assembly:render → qa:seams →
//   build:variants → check → 渲染竖版 variant
//
// 口径: demo 是「演示」。真实带货里 storyboard 排镜、逐镜素材匹配、逐帧
//   标注都要 Agent 判断; demo 把这些判断预置成确定性文件, 让链路本身可被
//   一条命令验证。两者掰开, 对照见 demo/README.md。
//
// 用法:
//   npm run demo              默认离线, 用 demo/job 预焙的 VO
//   npm run demo -- --live    改用 edge-tts 现场合成 VO(需联网, 无需密钥)
//   npm run demo -- --fresh   强制重新合成素材库(默认: 缺失才合成)
//   npm run demo -- --keep    保留上次 jobs/demo 产物(默认: 每次重置)
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIB = "libraries/demo-aurora";
const JOB = "jobs/demo";
const TEMPLATE = "demo/job";
const LABELS = "demo/labels/asset-index-labels.json";
const VARIANT = "douyin-vertical";

const args = parseArgs();
const LIVE = Boolean(args.live);
const FRESH = Boolean(args.fresh);
const KEEP = Boolean(args.keep);

function parseArgs(argv = process.argv.slice(2)) {
  const a = { _: [] };
  for (const t of argv) {
    if (t.startsWith("--")) a[t.slice(2)] = true;
    else a._.push(t);
  }
  return a;
}

let stepNo = 0;
function banner(msg) {
  stepNo += 1;
  console.log(`\n\x1b[1;36m▸ [${stepNo}] ${msg}\x1b[0m`);
}
function info(msg) { console.log(`  ${msg}`); }
function die(msg) {
  console.error(`\n\x1b[1;31m✗ demo 失败:\x1b[0m ${msg}`);
  process.exit(1);
}

// 真跑既有脚本(inherit stdio,让用户看到真实进度)
function node(script, extra, label) {
  const r = spawnSync("node", [path.join(ROOT, "scripts", script), ...extra], {
    cwd: ROOT, stdio: "inherit",
  });
  if (r.status !== 0) die(`${label || script} 退出码 ${r.status}`);
}

function npmIn(dir, npmArgs, label) {
  const r = spawnSync("npm", npmArgs, { cwd: dir, stdio: "inherit" });
  if (r.status !== 0) die(`${label} 退出码 ${r.status}`);
}

// ---- 环境前置检查(缺件早报, 不跑到一半才炸)----
function preflight() {
  banner("环境检查");
  const bins = ["ffmpeg", "ffprobe", "python3"];
  for (const b of bins) {
    const r = spawnSync(b, ["-version"], { encoding: "utf8" });
    if (r.status !== 0 && !(r.stdout || r.stderr)) die(`缺少 ${b}(demo 需要 ffmpeg/ffprobe/python3)`);
  }
  const pil = spawnSync("python3", ["-c", "import PIL"], { encoding: "utf8" });
  if (pil.status !== 0) die("缺少 Python PIL(Pillow): pip3 install --user pillow");
  const hf = path.join(ROOT, "node_modules", ".bin", "hyperframes");
  if (!fs.existsSync(hf)) die("缺少 hyperframes: 先 npm install");
  if (LIVE) {
    const et = spawnSync("python3", ["-c", "import edge_tts"], { encoding: "utf8" });
    if (et.status !== 0) die("--live 需要 edge-tts: pip3 install --user edge-tts");
  }
  // 轻量空间检查(demo 产物很小, 只在明显不足时提示)
  try {
    const st = fs.statfsSync(ROOT);
    const freeGb = (st.bsize * st.bavail) / 1e9;
    if (freeGb < 2) info(`⚠ 可用空间约 ${freeGb.toFixed(1)}G, demo 产物约 100MB, 建议清理后再跑`);
  } catch { /* statfs 不可用则跳过 */ }
  info(`ffmpeg / ffprobe / python3 / PIL / hyperframes 就绪${LIVE ? " · edge-tts(--live)" : ""}`);
}

// ---- 素材库: 缺失或 --fresh 才合成; ingest 幂等(源未变则跳过重编码)----
function buildLibrary() {
  banner("合成演示素材库 + 入库(ingest)");
  const indexPath = path.join(ROOT, LIB, "index", "asset-index.json");
  if (FRESH || !fs.existsSync(indexPath)) {
    node("create-demo-library.mjs", ["--out", LIB], "create-demo-library");
  } else {
    info(`复用已有素材库 ${LIB}(加 --fresh 可强制重合成)`);
  }
  node("ingest-library.mjs", ["--library", LIB], "ingest-library");
}

// ---- 套预置 labels: demo 跳过 Agent 逐镜标注, 把已知内容合并进 index 骨架 ----
function applyLabels() {
  banner("套预置标注(demo 跳过 Agent 逐镜看图这一步)");
  const preset = readJson(path.join(ROOT, LABELS));
  const idxPath = path.join(ROOT, LIB, "index", "asset-index.json");
  const idx = readJson(idxPath);
  const byId = new Map(idx.map((e) => [e.shotId, e]));
  let applied = 0;
  for (const [shotId, patch] of Object.entries(preset.shots)) {
    const entry = byId.get(shotId);
    if (!entry) die(`预置 labels 引用了不存在的 shotId ${shotId}(素材库与 labels 漂移了, 检查 create-demo-library)`);
    entry.labels = patch.labels;
    entry.usableRange = patch.usableRange;
    entry.annotator = preset.annotator || "preset:demo";
    applied += 1;
  }
  const missing = idx.filter((e) => e.labels == null).map((e) => e.shotId);
  if (missing.length) die(`还有镜头没预置 labels: ${missing.join(", ")}(补 demo/labels/asset-index-labels.json)`);
  fs.writeFileSync(idxPath, `${JSON.stringify(idx, null, 2)}\n`);
  info(`已套 ${applied} 个镜头的预置 labels/usableRange → ${LIB}/index/asset-index.json`);
}

// ---- 复制 job 模板到运行时目录(每次重置, 保证可复现)----
function stageJob() {
  banner("复制 job 模板 → jobs/demo");
  const jobAbs = path.join(ROOT, JOB);
  if (!KEEP) fs.rmSync(jobAbs, { recursive: true, force: true });
  copyDir(path.join(ROOT, TEMPLATE), jobAbs);
  fs.mkdirSync(path.join(jobAbs, "assets"), { recursive: true });
  if (LIVE) {
    info("--live: 清掉预焙 VO, 改用 edge-tts 现场合成");
    fs.rmSync(path.join(jobAbs, "data", "vo"), { recursive: true, force: true });
    node("vo-build.mjs", ["--job", JOB], "vo-build(edge-tts)");
  } else {
    info("离线: 使用 demo/job 预焙的 data/vo/vo.wav + vo-timing.json");
  }
}

// ---- 确定性管线: 全部真跑既有脚本 ----
function runPipeline() {
  banner("生成字幕(captions:vo, 由 VO 逐词时序, 不走 ASR)");
  node("captions-from-vo.mjs", ["--job", JOB], "captions-from-vo");

  banner("推导拼装 EDL(derive:assembly, VO 驱动时间线真值)");
  node("derive-assembly-edl.mjs", ["--job", JOB], "derive-assembly-edl");

  banner("渲染拼装母版(assembly:render, 多源静音拼接 + VO 音轨)");
  node("render-assembly-edl.mjs", ["--job", JOB], "render-assembly-edl");

  // 母版拷进 job/assets, 供 beats 合成器当 sourceVideo
  const src = path.join(ROOT, "out", "demo", "assembly.mp4");
  if (!fs.existsSync(src)) die(`未生成拼装母版: ${src}`);
  const dst = path.join(ROOT, JOB, "assets", "assembly.mp4");
  fs.copyFileSync(src, dst);
  info(`母版 → ${JOB}/assets/assembly.mp4`);

  banner("缝点视觉 QA(qa:seams, 逐缝抽帧接触表)");
  node("qa-seams.mjs", ["--job", JOB], "qa-seams");

  banner("合成竖版 variant(build:variants, 字幕 + 贴片卡 composition)");
  node("build-variants.mjs", ["--job", JOB, "--variant", VARIANT], "build-variants");

  banner("校验 composition(check: hyperframes lint + validate + inspect)");
  node("check-variants.mjs", ["--job", JOB, "--variant", VARIANT], "check-variants");

  banner("渲染竖版成片(hyperframes render, 1080×1920@30)");
  const variantDir = path.join(ROOT, JOB, "variants", VARIANT);
  npmIn(variantDir, ["run", "render:final"], "render:final");
}

// ---- 工具 ----
function readJson(p) { return JSON.parse(fs.readFileSync(p, "utf8")); }
function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, e.name);
    const to = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}
function probe(file) {
  const r = spawnSync("ffprobe", [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height,r_frame_rate",
    "-show_entries", "format=duration", "-of", "json", file,
  ], { encoding: "utf8" });
  if (r.status !== 0) return null;
  try {
    const d = JSON.parse(r.stdout);
    const v = d.streams?.[0] || {};
    const [n, den] = String(v.r_frame_rate || "0/1").split("/").map(Number);
    return { w: v.width, h: v.height, fps: den ? Math.round(n / den) : 0, dur: Number(d.format?.duration) };
  } catch { return null; }
}

function main() {
  const t0 = Date.now();
  console.log("\x1b[1m极光保温杯 Aurora Tumbler · 零密钥带货 demo\x1b[0m");
  console.log(`模式: ${LIVE ? "在线(edge-tts 现场合成 VO)" : "离线(预焙 VO)"}`);

  preflight();
  buildLibrary();
  applyLabels();
  stageJob();
  runPipeline();

  const finalMp4 = path.join(ROOT, JOB, "variants", VARIANT, "renders", "demo-vertical.mp4");
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n\x1b[1;32m✓ demo 完成 · 用时 ${elapsed}s\x1b[0m`);
  if (fs.existsSync(finalMp4)) {
    const p = probe(finalMp4);
    const size = (fs.statSync(finalMp4).size / 1e6).toFixed(1);
    console.log(`成片: ${path.relative(ROOT, finalMp4)}`);
    if (p) console.log(`规格: ${p.w}×${p.h}@${p.fps}fps · ${p.dur?.toFixed(1)}s · ${size}MB · 含 VO 音轨`);
    console.log(`缝点接触表: ${JOB}/qa/seams/  ·  拼装母版: out/demo/assembly.mp4`);
  } else {
    die(`未找到成片 ${finalMp4}`);
  }
}

main();
