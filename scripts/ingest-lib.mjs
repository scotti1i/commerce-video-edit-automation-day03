// ============================================================
// ingest-lib.mjs · 素材入库确定性工具
// Track C · 只被 ingest-*.mjs 使用，无跨文件耦合（parseArgs/ffmpeg 封装自带）
// 合同：docs/data-contract-commerce.md
// ============================================================
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// ---- mezzanine 归一化规格（合同硬规格，单点定义）----
export const MEZZ = {
  fps: 30,
  gop: 30, // GOP 1 秒 @ 30fps
  crf: 16,
  profile: "high",
  pixfmt: "yuv420p",
  audio: { rate: 48000, channels: 2, bitrate: "192k", codec: "aac" }
};
export const SHOT = { mergeFloor: 1.2, maxLen: 15, sceneThreshold: 0.3 };

// ------------------------------------------------------------
// CLI 参数解析（自带，避免依赖别人拥有的 lib.mjs）
// ------------------------------------------------------------
export function parseArgs(argv = process.argv.slice(2)) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

// ------------------------------------------------------------
// 子进程封装
// ------------------------------------------------------------
export function sh(cmd, cmdArgs, { allowFail = false, maxBuffer = 1 << 26 } = {}) {
  const r = spawnSync(cmd, cmdArgs, { encoding: "utf8", maxBuffer });
  const out = { status: r.status ?? -1, stdout: r.stdout || "", stderr: r.stderr || "" };
  if (!allowFail && out.status !== 0) {
    throw new Error(`${cmd} ${cmdArgs.join(" ")}\n exit=${out.status}\n${out.stderr.slice(-2000)}`);
  }
  return out;
}

// ------------------------------------------------------------
// ffprobe → 规格
// ------------------------------------------------------------
function parseFps(str) {
  if (!str || str === "0/0") return 0;
  const [n, d] = str.split("/").map(Number);
  if (!d) return 0;
  return n / d;
}

export function probe(file) {
  const r = sh("ffprobe", [
    "-v", "error",
    "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,duration",
    "-show_entries", "format=duration,size",
    "-of", "json",
    file
  ]);
  const data = JSON.parse(r.stdout);
  const v = data.streams.find((s) => s.codec_type === "video");
  const a = data.streams.find((s) => s.codec_type === "audio");
  if (!v) throw new Error(`no video stream in ${file}`);
  const duration = Number(v.duration || data.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`bad duration in ${file}`);
  return {
    width: Number(v.width),
    height: Number(v.height),
    codec: v.codec_name,
    fps: Math.round((parseFps(v.r_frame_rate) || parseFps(v.avg_frame_rate)) * 1000) / 1000,
    duration,
    hasAudio: Boolean(a),
    size: Number(data.format?.size || fs.statSync(file).size)
  };
}

export function statSig(file) {
  const st = fs.statSync(file);
  return { size: st.size, mtimeMs: Math.round(st.mtimeMs) };
}

export function orientation(w, h) {
  if (w > h) return "landscape";
  if (w < h) return "portrait";
  return "square";
}

// ------------------------------------------------------------
// mezzanine 归一化（幂等由调用方按 size+mtime 判定）
//   H.264 High / crf16 / GOP 1s / yuv420p / fps=30 filter
//   保持原分辨率不裁切；音频 48k AAC 立体声，无音轨输入不炸
// ------------------------------------------------------------
export function buildMezzanine(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const tmp = `${dst}.tmp.mp4`;
  sh("ffmpeg", [
    "-y", "-hide_banner", "-loglevel", "error",
    "-i", src,
    "-map", "0:v:0", "-map", "0:a:0?",
    "-vf", `fps=${MEZZ.fps},format=${MEZZ.pixfmt}`,
    "-c:v", "libx264", "-profile:v", MEZZ.profile, "-crf", String(MEZZ.crf),
    "-pix_fmt", MEZZ.pixfmt,
    "-g", String(MEZZ.gop), "-keyint_min", String(MEZZ.gop), "-sc_threshold", "0",
    "-c:a", MEZZ.audio.codec, "-ar", String(MEZZ.audio.rate), "-ac", String(MEZZ.audio.channels),
    "-b:a", MEZZ.audio.bitrate,
    "-movflags", "+faststart",
    tmp
  ]);
  fs.renameSync(tmp, dst); // 原子落盘：崩溃不留半成品
}

// ------------------------------------------------------------
// 场景检测：select gt(scene,阈值) + showinfo pts_time
//   showinfo 打在 INFO 级 stderr，故不能压 loglevel
// ------------------------------------------------------------
export function detectScenes(mezz, threshold) {
  const r = sh("ffmpeg", [
    "-hide_banner", "-nostats",
    "-i", mezz,
    "-filter:v", `select='gt(scene,${threshold})',showinfo`,
    "-an", "-f", "null", "-"
  ]);
  const cuts = [];
  const re = /pts_time:([0-9]+\.?[0-9]*)/g;
  let m;
  while ((m = re.exec(r.stderr)) !== null) {
    const t = Number(m[1]);
    if (Number.isFinite(t)) cuts.push(t);
  }
  return cuts.sort((a, b) => a - b);
}

// ------------------------------------------------------------
// 镜头切分计划：cuts + duration → [{start,end}]
//   相邻 <mergeFloor 合并；返回的段之后再做 >maxLen 硬分段
// ------------------------------------------------------------
export function planSegments(cuts, duration, { mergeFloor = SHOT.mergeFloor } = {}) {
  const eps = 0.05;
  const bounds = [0, ...cuts.filter((c) => c > eps && c < duration - eps), duration];
  const raw = [];
  for (let i = 0; i < bounds.length - 1; i += 1) {
    raw.push({ start: bounds[i], end: bounds[i + 1] });
  }
  // 短段并入前一段（前一段仍短则继续吞并后一段）
  const merged = [];
  for (const seg of raw) {
    const last = merged[merged.length - 1];
    if (last && last.end - last.start < mergeFloor) {
      last.end = seg.end;
    } else {
      merged.push({ start: seg.start, end: seg.end });
    }
  }
  // 尾段仍短则并回前一段
  if (merged.length >= 2) {
    const last = merged[merged.length - 1];
    if (last.end - last.start < mergeFloor) {
      merged[merged.length - 2].end = last.end;
      merged.pop();
    }
  }
  return merged;
}

// >maxLen 的段等分为 ceil(len/maxLen) 份，消除碎尾特殊情况
export function splitLong(seg, { maxLen = SHOT.maxLen } = {}) {
  const len = seg.end - seg.start;
  const n = Math.ceil(len / maxLen - 1e-9);
  if (n <= 1) return [{ start: seg.start, end: seg.end }];
  const step = len / n;
  const parts = [];
  for (let i = 0; i < n; i += 1) {
    parts.push({
      start: seg.start + i * step,
      end: i === n - 1 ? seg.end : seg.start + (i + 1) * step
    });
  }
  return parts;
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

// 段 + 全局序号 → 该镜的 part 列表（含 shotId）
//   单段：<slug>-sNN；硬分段：<slug>-sNNa / -sNNb …（尾字母 = 分段系列标记）
export function assignShotIds(slug, seg, seriesNo, pad) {
  const parts = splitLong(seg);
  const nn = String(seriesNo).padStart(pad, "0");
  return parts.map((p, i) => ({
    shotId: parts.length === 1 ? `${slug}-s${nn}` : `${slug}-s${nn}${LETTERS[i]}`,
    start: p.start,
    end: p.end
  }));
}

// ------------------------------------------------------------
// shotId 编号位宽冻结
//   首次入库按当次 series 总数定死 pad，持久化进 state；后续复用存储值。
//   跨百（如 99→100）时旧 shotId 靠 padStart 不截断 → 位宽只增不改旧号，
//   但复用存储 pad 才能保证 s01..s99 不因新增而集体变成 s001..s099。
// ------------------------------------------------------------
export function resolvePad(storedPad, totalSeries) {
  if (Number.isInteger(storedPad) && storedPad >= 2) return storedPad;
  return Math.max(2, String(totalSeries).length);
}

// ------------------------------------------------------------
// 标注保留：重建 asset-index 时，对 shotId + sourceRange 均未变的条目
//   沿用旧的 labels / usableRange / annotator；新增或 sourceRange 变更的条目
//   保持骨架（labels=null / usableRange=null / annotator=pending，由 newEntries 自带）。
//   —— 消除「rebuild 整体重写成 null」的破坏性特殊情况。
// ------------------------------------------------------------
export function mergeAnnotations(prevEntries, newEntries) {
  const prev = new Map();
  for (const e of prevEntries || []) {
    if (e && e.shotId) prev.set(e.shotId, e);
  }
  return newEntries.map((entry) => {
    const old = prev.get(entry.shotId);
    if (!old || !sameSourceRange(old.sourceRange, entry.sourceRange)) return entry;
    return {
      ...entry,
      labels: old.labels ?? null,
      usableRange: old.usableRange ?? null,
      annotator: old.annotator ?? "pending"
    };
  });
}

function sameSourceRange(a, b) {
  return Array.isArray(a) && Array.isArray(b)
    && a.length === b.length
    && a.every((v, i) => v === b[i]);
}

// ------------------------------------------------------------
// 帧精确切镜：从 mezzanine 重编码，输入侧 seek（GOP 1s 闭合 → 精确）
// ------------------------------------------------------------
export function cutShot(mezz, start, end, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const dur = end - start;
  const tmp = `${dst}.tmp.mp4`;
  sh("ffmpeg", [
    "-y", "-hide_banner", "-loglevel", "error",
    "-ss", start.toFixed(3),
    "-i", mezz,
    "-t", dur.toFixed(3),
    "-map", "0:v:0", "-map", "0:a:0?",
    "-vf", `fps=${MEZZ.fps},format=${MEZZ.pixfmt}`,
    "-c:v", "libx264", "-profile:v", MEZZ.profile, "-crf", String(MEZZ.crf),
    "-pix_fmt", MEZZ.pixfmt,
    "-g", String(MEZZ.gop), "-keyint_min", String(MEZZ.gop), "-sc_threshold", "0",
    "-c:a", MEZZ.audio.codec, "-ar", String(MEZZ.audio.rate), "-ac", String(MEZZ.audio.channels),
    "-b:a", MEZZ.audio.bitrate,
    "-avoid_negative_ts", "make_zero",
    tmp
  ]);
  fs.renameSync(tmp, dst);
}

// 每镜抽首/中/尾 3 帧（宽 640），避开边界残帧
export function extractFrames(shotFile, dur, [outA, outB, outC]) {
  const stops = [
    Math.min(0.04, dur * 0.1),
    dur / 2,
    Math.max(dur - 0.08, dur * 0.9)
  ];
  const outs = [outA, outB, outC];
  for (let i = 0; i < 3; i += 1) {
    fs.mkdirSync(path.dirname(outs[i]), { recursive: true });
    sh("ffmpeg", [
      "-y", "-hide_banner", "-loglevel", "error",
      "-ss", stops[i].toFixed(3),
      "-i", shotFile,
      "-frames:v", "1",
      "-vf", "scale=640:-2:flags=bicubic",
      "-q:v", "3",
      outs[i]
    ]);
  }
}
