// ============================================================
// 多源拼装 EDL 渲染器（带货管线母版）
//   用法: node scripts/render-assembly-edl.mjs --job jobs/<slug>
//        [--canvas 1920x1080] [--edl data/assembly-edl-landscape.json]
//        [--output out/<slug>/assembly-landscape.mp4]
//   读: data/assembly-edl.json(时间线真值) + project.json(画布)
//   出: out/<jobslug>/assembly.mp4(供 beats 合成当母版)
//
// 可选参数(不传则与现状逐字节一致):
//   --canvas WxH  覆盖画布尺寸(横版走同一 EDL 重排,不硬裁竖版); fps 恒取 project.json
//   --edl  <path> 指定输入 EDL(相对 job 根,默认 data/assembly-edl.json)
//   --output <p>  指定输出 mp4(相对项目根,默认 out/<slug>/assembly.mp4)
//
// 与 render-rough-cut-edl.mjs(口播粗剪)的关键差异:
//   1. 画布强制取 project.json,绝不探测首片规格
//   2. 视频段一律丢弃原音轨(concat n:v=1:a=0),源无音轨不许炸
//   3. 音轨来自 data/vo/vo.wav(VO 驱动),而非素材原声
//   4. EDL 带 timelineStart/End,校验时间线连续无缝无叠
//   5. speed 字段支持 [0.87,1.15] 双向变速(setpts): <1 慢放拉伸, >1 快放压缩
//   6. fit 字段逐段 "cover"(默认) | "blur-pad"(同源模糊背景填充,画幅错配镜用)
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { ffmpegFilterGraphArgs, parseArgs, projectRoot, readJson, readJsonArray, resolveJob, run } from "./lib.mjs";

// ---- 容差常量 ----
const CONTINUITY_TOL = 0.001; // 时间线缝隙/重叠容差 1ms(合同规定)
const SPEED_MIN = 0.87;
const SPEED_MAX = 1.15;
const SPEED_TOL = 0.005; // 变速公式一致性容差 5ms(吸收 EDL 毫秒级取整)
const FITS = new Set(["cover", "blur-pad"]); // 合法 fit 值
const BLUR_SIGMA = 20; // blur-pad 背景高斯模糊 σ(px): 抹掉细节只剩色块
const BLUR_DARKEN = -0.15; // blur-pad 背景压暗量(eq brightness): 保证前景可读

const args = parseArgs();
const jobDir = resolveJob(args.job);

const configPath = path.join(jobDir, "project.json");
if (!fs.existsSync(configPath)) throw new Error(`缺少 project.json: ${configPath}`);
const config = readJson(configPath);

// ---- 画布: 默认认 project.json,绝不探测首片; --canvas WxH 覆盖尺寸,fps 恒取 project.json ----
const canvas = config.canvas || {};
const fps = Number(canvas.fps ?? config.fps ?? 30);
const canvasOverride = parseCanvasArg(args.canvas);
const width = canvasOverride ? canvasOverride.width : Number(canvas.width ?? config.width ?? 1080);
const height = canvasOverride ? canvasOverride.height : Number(canvas.height ?? config.height ?? 1920);
if (!(width > 0 && height > 0 && fps > 0)) {
  throw new Error(`project.json 画布非法: ${width}x${height}@${fps}`);
}

// --edl 相对 job 根(输入 EDL); --output 相对项目根(输出 mp4)。均只在传参时生效,不传逐字节回落现状。
const edlArg = typeof args.edl === "string" ? args.edl : null;
const edlPath = path.resolve(jobDir, edlArg || "data/assembly-edl.json");
const segments = readJsonArray(edlPath);
if (!segments.length) throw new Error(`assembly-edl.json 为空: ${edlPath}`);

const jobSlug = String(config.slug || path.basename(jobDir));
const outputArg = typeof args.output === "string" ? args.output : null;
const outputPath = outputArg
  ? path.resolve(projectRoot(), outputArg)
  : path.join(projectRoot(), "out", jobSlug, "assembly.mp4");

const crf = String(args.crf || 16);
const preset = args.preset || "veryfast";

// ---- 逐段校验 + 归一化 ----
let prevEnd = null;
const plan = segments.map((segment, index) => {
  const label = `assembly-edl[${index}](${segment.sceneId || "?"})`;

  // 源文件必须存在(EDL source 相对 job 根)
  const source = segment.source;
  if (!source) throw new Error(`${label}: 缺 source`);
  const sourcePath = path.resolve(jobDir, source);
  if (!fs.existsSync(sourcePath)) throw new Error(`${label}: 引用文件不存在 ${source}`);

  const sourceStart = Number(segment.sourceStart);
  const sourceEnd = Number(segment.sourceEnd);
  const timelineStart = Number(segment.timelineStart);
  const timelineEnd = Number(segment.timelineEnd);
  for (const [key, value] of Object.entries({ sourceStart, sourceEnd, timelineStart, timelineEnd })) {
    if (!Number.isFinite(value)) throw new Error(`${label}: ${key} 非法(${segment[key]})`);
  }

  const sourceDur = sourceEnd - sourceStart;
  const timelineDur = timelineEnd - timelineStart;
  if (!(sourceDur > 0)) throw new Error(`${label}: sourceEnd 必须大于 sourceStart(${sourceStart}→${sourceEnd})`);
  if (!(timelineDur > 0)) throw new Error(`${label}: timelineEnd 必须大于 timelineStart(${timelineStart}→${timelineEnd})`);

  // speed: 默认 1.0,合法区间 [0.87, 1.15](speed<1 慢放拉伸, speed>1 快放压缩)
  const speed = segment.speed == null ? 1.0 : Number(segment.speed);
  if (!Number.isFinite(speed) || speed < SPEED_MIN - 1e-9 || speed > SPEED_MAX + 1e-9) {
    throw new Error(`${label}: speed=${segment.speed} 越界,合法区间 [${SPEED_MIN}, ${SPEED_MAX}]`);
  }
  // 合同公式: sourceEnd - sourceStart = (timelineEnd - timelineStart) × speed
  const expectedSourceDur = timelineDur * speed;
  if (Math.abs(sourceDur - expectedSourceDur) > SPEED_TOL) {
    throw new Error(
      `${label}: 变速公式不符 sourceDur=${sourceDur.toFixed(4)} ≠ timelineDur×speed=${expectedSourceDur.toFixed(4)}(speed=${speed})`
    );
  }

  // 时间线连续: timelineStart[i+1] == timelineEnd[i](容差 1ms),首段须从 0 起
  if (prevEnd === null) {
    if (Math.abs(timelineStart) > CONTINUITY_TOL) {
      throw new Error(`${label}: 首段 timelineStart 必须为 0(VO 以 0 为时间原点),实为 ${timelineStart}`);
    }
  } else {
    const gap = timelineStart - prevEnd;
    if (Math.abs(gap) > CONTINUITY_TOL) {
      if (gap > 0) throw new Error(`${label}: 时间线有缝隙 ${gap.toFixed(4)}s(上段止于 ${prevEnd}, 本段起于 ${timelineStart})`);
      throw new Error(`${label}: 时间线重叠 ${(-gap).toFixed(4)}s(上段止于 ${prevEnd}, 本段起于 ${timelineStart})`);
    }
  }
  prevEnd = timelineEnd;

  // fit: 默认 cover,合法值 cover | blur-pad
  const fit = segment.fit == null ? "cover" : String(segment.fit);
  if (!FITS.has(fit)) {
    throw new Error(`${label}: fit=${segment.fit} 非法,合法值 ${[...FITS].join(" | ")}`);
  }

  // setpts 倍率: 输出段时长 = timelineDur, 输入段时长 = sourceDur ⇒ M = timelineDur/sourceDur(= 1/speed)
  const ptsFactor = timelineDur / sourceDur;
  return { index, sourcePath, sourceStart, sourceEnd, timelineDur, ptsFactor, fit };
});

const totalDuration = plan.reduce((sum, seg) => sum + seg.timelineDur, 0);

// ---- 音轨: data/vo/vo.wav 存在则 mux,否则纯视频并警告 ----
const voPath = path.join(jobDir, "data", "vo", "vo.wav");
const hasVo = fs.existsSync(voPath);
if (!hasVo) console.warn(`警告: 未找到 ${path.relative(jobDir, voPath)},输出纯视频(无音轨)`);

// ---- 组装 ffmpeg 输入与滤镜 ----
const inputs = [];
const filters = [];
const vlabels = [];

plan.forEach((seg) => {
  // 输入级 -ss/-to 精确截取 [sourceStart, sourceEnd]
  inputs.push("-ss", seg.sourceStart.toFixed(3), "-to", seg.sourceEnd.toFixed(3), "-i", seg.sourcePath);
  if (seg.fit === "blur-pad") {
    // blur-pad: split 一分二 —— 背景 scale 铺满(increase+crop 居中)+重模糊+压暗;
    //   前景 scale contain(decrease)完整呈现,overlay 居中; 填充全部来自素材本身(禁黑边/纯色)。
    //   overlay 后接既有 setsar/setpts 变速/fps 归一/format 尾链,CFR 语义不变。
    filters.push(
      `[${seg.index}:v]split=2[bpbg${seg.index}][bpfg${seg.index}];` +
        `[bpbg${seg.index}]scale=${width}:${height}:force_original_aspect_ratio=increase,` +
        `crop=${width}:${height},gblur=sigma=${BLUR_SIGMA},eq=brightness=${BLUR_DARKEN}[bpbgp${seg.index}];` +
        `[bpfg${seg.index}]scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2[bpfgp${seg.index}];` +
        `[bpbgp${seg.index}][bpfgp${seg.index}]overlay=(W-w)/2:(H-h)/2,setsar=1,` +
        `setpts=(PTS-STARTPTS)*${seg.ptsFactor.toFixed(6)},fps=${fps},format=yuv420p[v${seg.index}]`
    );
  } else {
    // fit:cover — scale 到不小于画布再居中裁切,禁止 pad 黑边; 变速后 fps 归一到 CFR
    filters.push(
      `[${seg.index}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,` +
        `crop=${width}:${height},setsar=1,` +
        `setpts=(PTS-STARTPTS)*${seg.ptsFactor.toFixed(6)},fps=${fps},format=yuv420p[v${seg.index}]`
    );
  }
  vlabels.push(`[v${seg.index}]`);
});

// 视频段一律静音: concat n:v=1:a=0, 从不引用 [i:a] ⇒ 源无音轨不会炸
filters.push(`${vlabels.join("")}concat=n=${plan.length}:v=1:a=0[outv]`);

const voInputIndex = plan.length;
if (hasVo) {
  inputs.push("-i", voPath);
  // VO 归一到 48k 立体声; apad 补静音到无限长,配合 -shortest 让输出时长锁定为视频(= EDL 总长)
  filters.push(`[${voInputIndex}:a]aformat=sample_rates=48000:channel_layouts=stereo,apad[outa]`);
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.mkdirSync(path.join(jobDir, "tmp"), { recursive: true });
const filterPath = path.join(jobDir, "tmp", `assembly-${jobSlug}.ffmpeg`);
fs.writeFileSync(filterPath, filters.join(";\n"));

const ffmpegArgs = [
  "-hide_banner",
  "-y",
  ...inputs,
  ...ffmpegFilterGraphArgs(filterPath),
  "-map",
  "[outv]",
  ...(hasVo ? ["-map", "[outa]"] : []),
  "-c:v",
  "libx264",
  "-preset",
  preset,
  "-crf",
  crf,
  "-g",
  String(Math.round(fps)),
  "-keyint_min",
  String(Math.round(fps)),
  "-sc_threshold",
  "0",
  "-pix_fmt",
  "yuv420p",
  ...(hasVo
    ? ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-shortest"]
    : []),
  "-movflags",
  "+faststart",
  outputPath
];

run("ffmpeg", ffmpegArgs);

console.log(`Rendered ${outputPath} · ${width}x${height}@${fps}`);
console.log(`段数: ${plan.length} · 时间线总长: ${totalDuration.toFixed(3)}s · 音轨: ${hasVo ? "VO" : "无"}`);

// ============================================================
// --canvas WxH 解析: 未传(undefined)返回 null → 画布回落 project.json,行为逐字节不变;
//   传了但缺值/格式错 → 直接报错(避免"以为覆盖了其实没覆盖")。
function parseCanvasArg(raw) {
  if (raw === undefined) return null;
  if (typeof raw !== "string") throw new Error(`--canvas 缺少取值(应为 WxH,如 1920x1080)`);
  const m = raw.match(/^\s*(\d+)\s*[xX×]\s*(\d+)\s*$/);
  if (!m) throw new Error(`--canvas 格式非法: "${raw}"(应为 WxH,如 1920x1080)`);
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!(w > 0 && h > 0)) throw new Error(`--canvas 尺寸非法: ${w}x${h}`);
  return { width: w, height: h };
}
