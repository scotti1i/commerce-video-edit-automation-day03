// ============================================================
// 拼接缝隙视觉 QA(带货管线 gate 3 的一部分)
//   用法: node scripts/qa-seams.mjs --job jobs/<slug>
//   对每个 EDL 内部边界抽 ±0.5s 内 6 帧,横向拼成一条 filmstrip
//   qa/seams/seam-NN.jpg,标注 timeline 时间与前后 sceneId/shotId,
//   供逐缝人查视觉跳变。approve-seam-qa.mjs 据此做门禁。
// ============================================================
import fs from "node:fs";
import path from "node:path";
import {
  ffmpegFilterGraphArgs, ffprobeJson, parseArgs, projectRoot, readJson, readJsonArray, resolveJob, run, writeJson
} from "./lib.mjs";

const HALF_WINDOW = 0.5; // 缝隙前后各取 0.5s
const FRAME_COUNT = 6; // 每条 filmstrip 6 帧
const STRIP_H = 360; // 单帧高度(px)
const FONT = pickFont();

// PIL 标注脚本(单帧高度带上方 64px 信息条)。本机 ffmpeg 无 drawtext,故文字由 PIL 烧。
const PIL_LABELER = `
import json, sys
from PIL import Image, ImageDraw, ImageFont
spec = json.load(open(sys.argv[1]))
band = 64
strip = Image.open(spec["strip"]).convert("RGB")
W, H = strip.size
canvas = Image.new("RGB", (W, H + band), (17, 20, 24))
canvas.paste(strip, (0, band))
draw = ImageDraw.Draw(canvas)
def font(sz):
    try:
        return ImageFont.truetype(spec["font"], sz)
    except Exception:
        return ImageFont.load_default()
head_f, tag_f = font(26), font(22)
draw.text((16, 18), spec["header"], fill=(255, 255, 255), font=head_f)
fw = spec["frameW"]
for i, off in enumerate(spec["offsets"]):
    x = i * fw + 8
    y = band + 8
    tb = draw.textbbox((x, y), off, font=tag_f)
    draw.rectangle([tb[0]-5, tb[1]-3, tb[2]+5, tb[3]+3], fill=(0, 0, 0))
    draw.text((x, y), off, fill=(255, 255, 255), font=tag_f)
mx = int(spec["markerX"])
draw.line([(mx, band), (mx, H + band)], fill=(230, 40, 40), width=4)
canvas.save(spec["out"], quality=92)
`;

const args = parseArgs();
const jobDir = resolveJob(args.job);

const configPath = path.join(jobDir, "project.json");
const config = fs.existsSync(configPath) ? readJson(configPath) : {};
const jobSlug = String(config.slug || path.basename(jobDir));

const edlPath = path.resolve(jobDir, args.edl || "data/assembly-edl.json");
const segments = readJsonArray(edlPath);
if (!segments.length) throw new Error(`assembly-edl.json 为空: ${edlPath}`);

// 母版视频: 默认 out/<jobslug>/assembly.mp4(与 render-assembly-edl.mjs 一致),可 --video 覆盖
const defaultVideo = path.join(projectRoot(), "out", jobSlug, "assembly.mp4");
const videoPath = args.video ? path.resolve(jobDir, args.video) : defaultVideo;
if (!fs.existsSync(videoPath)) {
  throw new Error(`缺少拼装母版: ${videoPath}\n先运行 render-assembly-edl.mjs 生成 out/${jobSlug}/assembly.mp4`);
}

const probe = ffprobeJson(videoPath);
const vStream = probe.streams.find((s) => s.codec_type === "video");
const vw = Number(vStream?.width);
const vh = Number(vStream?.height);
const videoDur = Number(probe.format?.duration || vStream?.duration);
if (!(vw > 0 && vh > 0 && videoDur > 0)) throw new Error(`无法读取母版规格: ${videoPath}`);

// 单帧宽度固定(所有缝帧同源同画幅),缝隙标记线才能落准
const frameW = Math.max(2, Math.round((STRIP_H * vw) / vh / 2) * 2);

const outputDir = path.resolve(jobDir, args.output || "qa/seams");
fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });

// 内部边界: 段 i 与 i+1 之间共 n-1 条缝
const seams = segments.slice(0, -1).map((segment, index) => {
  const before = segment;
  const after = segments[index + 1];
  const seamTime = Number(before.timelineEnd);
  const image = path.join(outputDir, `seam-${String(index + 1).padStart(2, "0")}.jpg`);
  renderFilmstrip({ seamTime, before, after, index: index + 1, image });
  return {
    index: index + 1,
    timelineTime: round(seamTime),
    before: { sceneId: before.sceneId || null, shotId: shotIdOf(before) },
    after: { sceneId: after.sceneId || null, shotId: shotIdOf(after) },
    image: path.relative(jobDir, image)
  };
});

const report = {
  status: "review_required",
  generatedAt: new Date().toISOString(),
  video: path.relative(jobDir, videoPath),
  canvas: `${vw}x${vh}`,
  duration: round(videoDur),
  seamCount: seams.length,
  seams,
  reviewRules: [
    "逐条 filmstrip 检查缝隙两侧是否有跳切/闪帧/主体错位",
    "确认前后 sceneId/shotId 的画面确实各自支撑对应台词",
    "留意 cover 裁切是否把产品/主体切出安全区"
  ]
};
writeJson(path.join(outputDir, "report.json"), report);
fs.writeFileSync(path.join(outputDir, "report.md"), renderMarkdown(report));

if (!seams.length) {
  console.log(`EDL 仅 1 段,无内部缝隙。已写空报告到 ${path.relative(jobDir, outputDir)}`);
} else {
  console.log(`缝隙证据已生成: ${seams.length} 条 · ${path.relative(jobDir, outputDir)}`);
  console.log(`必须逐条查看后再运行 approve-seam-qa.mjs`);
}

// ---- 渲染单条 filmstrip ----
// 本机 ffmpeg 未编 drawtext(无 libfreetype),故: ffmpeg 只负责抽帧 + hstack,
// 文字标注(timeline 时间 / 前后 sceneId·shotId / 逐帧偏移 / 缝隙红线)交给 PIL 烧上去。
function renderFilmstrip({ seamTime, before, after, index, image }) {
  // 6 帧均匀铺满 [seam-0.5, seam+0.5],夹在 [0, videoDur] 内
  const times = [];
  for (let k = 0; k < FRAME_COUNT; k += 1) {
    const offset = -HALF_WINDOW + (k * (2 * HALF_WINDOW)) / (FRAME_COUNT - 1);
    times.push({ t: clamp(seamTime + offset, 0, Math.max(0, videoDur - 0.001)), offset });
  }

  const inputs = [];
  const filters = [];
  const labels = [];
  times.forEach((frame, k) => {
    inputs.push("-ss", frame.t.toFixed(3), "-i", videoPath);
    filters.push(`[${k}:v]scale=${frameW}:${STRIP_H},setsar=1[f${k}]`);
    labels.push(`[f${k}]`);
  });
  filters.push(`${labels.join("")}hstack=inputs=${FRAME_COUNT}[row]`);

  const tmpDir = path.join(jobDir, "tmp");
  fs.mkdirSync(tmpDir, { recursive: true });
  const stripPath = path.join(tmpDir, `seam-${index}-strip.png`);
  const filterPath = path.join(tmpDir, `seam-${index}.ffmpeg`);
  fs.writeFileSync(filterPath, filters.join(";\n"));
  run("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    ...inputs,
    ...ffmpegFilterGraphArgs(filterPath),
    "-map",
    "[row]",
    "-frames:v",
    "1",
    stripPath
  ]);

  // PIL 烧字: 顶部信息条 + 逐帧偏移标签 + 缝隙红线
  const spec = {
    strip: stripPath,
    out: image,
    font: FONT,
    frameW,
    frameH: STRIP_H,
    frameCount: FRAME_COUNT,
    markerX: (FRAME_COUNT / 2) * frameW, // 缝隙落在第 3、4 帧之间
    header: [
      `SEAM ${index}`,
      `t=${seamTime.toFixed(2)}s`,
      `BEFORE ${before.sceneId || "?"}/${shotIdOf(before)}`,
      `AFTER ${after.sceneId || "?"}/${shotIdOf(after)}`
    ].join("    "),
    offsets: times.map((frame) => `${frame.offset >= 0 ? "+" : ""}${frame.offset.toFixed(2)}s`)
  };
  const specPath = path.join(tmpDir, `seam-${index}-spec.json`);
  fs.writeFileSync(specPath, JSON.stringify(spec));
  run("python3", ["-c", PIL_LABELER, specPath]);
}

function shotIdOf(segment) {
  if (segment.shotId) return String(segment.shotId);
  const src = String(segment.source || "");
  return src ? path.parse(src).name : "?";
}

function pickFont() {
  const candidates = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Supplemental/Helvetica.ttf",
    "/Library/Fonts/Arial.ttf"
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(`找不到 drawtext 字体,候选: ${candidates.join(", ")}`);
  return found;
}

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function round(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function renderMarkdown(r) {
  const rows = r.seams
    .map((s) => `- ${s.index}. t=${s.timelineTime.toFixed(2)}s — ${s.before.sceneId}/${s.before.shotId} → ${s.after.sceneId}/${s.after.shotId} — \`${s.image}\``)
    .join("\n");
  return `# Seam QA\n\n- Status: **${r.status}**\n- Video: \`${r.video}\`(${r.canvas}, ${r.duration}s)\n- Seams: ${r.seamCount}\n\n${rows || "(无内部缝隙)"}\n`;
}
