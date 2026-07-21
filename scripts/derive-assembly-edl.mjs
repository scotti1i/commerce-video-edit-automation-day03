// ─────────────────────────────────────────────────────────────
// derive-assembly-edl — 由 storyboard + vo-timing + shot-match 推导时间线真值
//   用法: node scripts/derive-assembly-edl.mjs --job jobs/<slug>
//        [--canvas 1920x1080] [--edl data/assembly-edl-landscape.json]
//   读: data/storyboard.json · data/vo/vo-timing.json · data/shot-match.json
//       + project.json.library → <lib>/index/asset-index.json
//   出: data/assembly-edl.json(必须能过 render-assembly-edl.mjs 校验)
//
// 可选参数(不传则与现状逐字节一致):
//   --canvas WxH  按指定画布重算每段 fit(横版 16:9 素材在 16:9 画布天然 cover,烧字镜
//                 不再需 blur-pad); 时间线/source/speed 与画布无关,不受影响
//   --edl  <path> 指定输出 EDL 路径(相对 job 根,默认 data/assembly-edl.json;
//                 横版建议 data/assembly-edl-landscape.json); 亦接受 --output 同义
//
// 时间线规则(数据合同 docs/data-contract-commerce.md):
//   - 无缝铺满 [0, VO 结束]: timelineStart[i]=max(0, vo[i].start)(首镜强制 0),
//     timelineEnd[i]=vo[i+1].start(末镜=vo.wav 实际总长 ffprobe/vo-timing 末端)。
//   - scene 间气口归前一镜画面覆盖(end[i]=next.start,不是 end[i]=vo[i].end)。
//   - source 窗口: 从 match.inSec 起取 timelineDur×speed 长; avail≥timelineDur 恒 speed=1.0,
//     avail∈[0.87×dur, dur) 用满整段慢放 speed=round(avail/dur,3), avail<0.87×dur 报缺口。
//   - shotId:null 的 scene 直接报错拒绝派生。
//   - fit: 画幅错配 >20% 且(烧字 或 shotType∈{screen,graphic})→ blur-pad, 否则 cover;
//     shot-match 条目可选 fit 字段人工覆盖(合法值 cover|blur-pad)。
//
// render 支持 speed∈[0.87,1.15] 且 sourceDur=timelineDur×speed:
//   speed>1 快放压缩(素材长于台词), speed<1 慢放拉伸(素材略短于台词);
//   素材短过 0.87 慢放下限才无解 → 报缺口(回匹配阶段扩 outSec/换 shot)。
// ─────────────────────────────────────────────────────────────
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs, projectRoot, readJson, resolveJob, writeJson } from "./lib.mjs";

const SPEED_MIN = 0.87;
const SPEED_MAX = 1.15;
const FITS = new Set(["cover", "blur-pad"]); // 合法 fit 值(与 render 同口径)
const AR_MISMATCH = 0.2; // 画幅错配阈值: |srcAR/canvasAR − 1| > 0.2 视为错配
const CONTINUITY_TOL = 0.001; // 与 render 同口径: 时间线连续容差 1ms
const SPEED_TOL = 0.005; // 变速公式容差 5ms
const END_TOL = 0.05; // 末端铺满容差(吸收 ffprobe/vo-timing 差异)

const args = parseArgs();
const jobDir = resolveJob(args.job);
const errors = [];

// ---- 输入 ----
const scenes = loadScenes();

const timingPath = path.join(jobDir, "data", "vo", "vo-timing.json");
if (!fs.existsSync(timingPath)) fatal(`找不到 VO 时序: ${timingPath}(先跑 vo-build)`);
const timing = readJson(timingPath);
if (!Array.isArray(timing.scenes) || timing.scenes.length === 0) fatal(`vo-timing.json 无 scenes: ${timingPath}`);
const voById = new Map(timing.scenes.map((s) => [s.sceneId, s]));

// VO 总长: ffprobe vo.wav 优先,否则 vo-timing 末 scene end
const voWav = path.join(jobDir, "data", "vo", "vo.wav");
let voTotal = probeDuration(voWav);
if (voTotal == null) {
  voTotal = Number(timing.scenes[timing.scenes.length - 1].end);
  console.warn(`[derive] 警告: 无 vo.wav,末镜取 vo-timing 末端 ${voTotal}s`);
}

const config = readJson(requireFile(path.join(jobDir, "project.json"), "project.json"));
const canvasOverride = parseCanvasArg(args.canvas); // --canvas WxH 覆盖(横版按新画布重算 fit)
const canvasW = canvasOverride ? canvasOverride.width : Number(config.canvas?.width ?? config.width ?? 1080);
const canvasH = canvasOverride ? canvasOverride.height : Number(config.canvas?.height ?? config.height ?? 1920);
const canvasAR = canvasH > 0 ? canvasW / canvasH : 0; // 画布宽高比,判 fit 用
const libraryRoot = resolveLibrary(config.library);
const assetIndex = readJson(requireFile(path.join(libraryRoot, "index", "asset-index.json"), "asset-index.json"));
const assets = Array.isArray(assetIndex) ? assetIndex : assetIndex.shots || assetIndex.assets || [];
const assetById = new Map(assets.map((a) => [a.shotId, a]));

const matchPath = requireFile(path.join(jobDir, "data", "shot-match.json"), "shot-match.json");
const matchRaw = readJson(matchPath);
const matches = Array.isArray(matchRaw) ? matchRaw : matchRaw.scenes || matchRaw.matches || [];
const matchById = new Map(matches.map((m) => [m.sceneId, m]));

// ---- 逐 scene 派生 ----
const edl = [];
for (let i = 0; i < scenes.length; i += 1) {
  const sid = scenes[i].sceneId;

  const vo = voById.get(sid);
  if (!vo) {
    errors.push(`${sid}: vo-timing 无此 scene`);
    continue;
  }
  const m = matchById.get(sid);
  if (!m) {
    errors.push(`${sid}: shot-match 无此 scene`);
    continue;
  }
  if (m.shotId == null) {
    errors.push(`${sid}: shot-match shotId=null(缺口未解决),拒绝派生——先回匹配阶段补 shot 或换 shot`);
    continue;
  }

  // 时间线: 首镜强制 0; 末镜铺满到 voTotal; 其余 end=下一镜 vo.start(气口归前镜)
  const timelineStart = i === 0 ? 0 : Math.max(0, Number(vo.start));
  let timelineEnd;
  if (i < scenes.length - 1) {
    const nextVo = voById.get(scenes[i + 1].sceneId);
    if (!nextVo) {
      errors.push(`${sid}: 下一镜 ${scenes[i + 1].sceneId} 无 vo-timing,无法定 timelineEnd`);
      continue;
    }
    timelineEnd = Number(nextVo.start);
  } else {
    timelineEnd = voTotal;
  }
  const timelineDur = round3(timelineEnd - timelineStart);
  if (!(timelineDur > 0)) {
    errors.push(`${sid}: timelineDur=${timelineDur} 非正(start=${timelineStart}, end=${timelineEnd})`);
    continue;
  }

  // source 窗口
  const asset = assetById.get(m.shotId);
  if (!asset) {
    errors.push(`${sid}: shotId "${m.shotId}" 不在 asset-index`);
    continue;
  }
  const inSec = Number(m.inSec);
  const outSec = Number(m.outSec);
  if (!Number.isFinite(inSec) || !Number.isFinite(outSec) || !(outSec > inSec)) {
    errors.push(`${sid}: inSec/outSec 非法 [${JSON.stringify(m.inSec)}, ${JSON.stringify(m.outSec)}]`);
    continue;
  }
  const avail = outSec - inSec; // 已核准的匹配窗口长度

  let speed = pickSpeed(timelineDur, avail);
  if (speed == null) {
    const gap = round3(timelineDur * SPEED_MIN - avail);
    errors.push(
      `${sid}: 素材不足 缺口 ${gap}s(匹配窗口 ${round3(avail)}s < 台词 ${timelineDur}s×${SPEED_MIN} ` +
        `慢放下限 ${round3(timelineDur * SPEED_MIN)}s)——回匹配阶段扩 outSec 或换 shot`
    );
    continue;
  }

  const sourceStart = round3(inSec);
  let sourceEnd = round3(sourceStart + timelineDur * speed);

  // round(avail/dur) 可能把 speed 抬高致 sourceEnd 越出可用区间上界;逐格降 speed 收回,
  // 守住 usableRange 上界(缺失退回 outSec)与 render 的 0.87 下限,并保持 5ms 容差公式自洽。
  const usableHi =
    Array.isArray(asset.usableRange) && Number.isFinite(Number(asset.usableRange[1]))
      ? Number(asset.usableRange[1])
      : outSec;
  while (speed > SPEED_MIN + 1e-9 && sourceEnd > usableHi + 1e-6) {
    speed = round3(speed - 0.001);
    sourceEnd = round3(sourceStart + timelineDur * speed);
  }
  if (sourceEnd > usableHi + 1e-6) {
    errors.push(
      `${sid}: sourceEnd ${sourceEnd}s 越出可用区间上界 ${round3(usableHi)}s(round 收回后仍越界)——回匹配阶段收窄 outSec`
    );
    continue;
  }

  // fit: shot-match 可选 fit 人工覆盖(合法值校验),否则按合同规则由画幅错配+烧字/录屏判定
  if (m.fit != null && !FITS.has(m.fit)) {
    errors.push(`${sid}: shot-match fit="${m.fit}" 非法(只允许 ${[...FITS].join(" | ")})`);
    continue;
  }
  const fit = m.fit != null ? m.fit : pickFit(asset, canvasAR);

  // source 相对 job 根,使 render 的 path.resolve(jobDir, source) 命中真实文件
  const source = path.relative(jobDir, path.join(libraryRoot, asset.file));

  let reason = `${sid} ← ${m.shotId} @source[${sourceStart},${sourceEnd}] · VO 驱动 timelineDur=${timelineDur}s speed=${speed}`;
  if (fit === "blur-pad") reason += " · blur-pad(烧字/录屏)";

  const seg = {
    sceneId: sid,
    source,
    sourceStart,
    sourceEnd,
    timelineStart: round3(timelineStart),
    timelineEnd: round3(timelineEnd),
    fit,
    reason,
  };
  if (speed !== 1.0) seg.speed = speed; // 默认 1.0 省略,与合同一致
  edl.push(seg);
}

if (errors.length) report();

// ---- 落盘前自检: 与 render 同口径的无缝/变速/末端校验,提前抓 ----
verify(edl);
if (errors.length) report();

// 输出路径: --edl(相对 job 根)优先,--output 同义兜底,均不传则默认 data/assembly-edl.json(逐字节不变)
const edlArg = typeof args.edl === "string" ? args.edl : typeof args.output === "string" ? args.output : null;
const outPath = path.resolve(jobDir, edlArg || "data/assembly-edl.json");
writeJson(outPath, edl);
console.log(
  `[derive] ✓ ${path.basename(jobDir)}: ${edl.length} 段 → ${path.relative(jobDir, outPath)} · 时间线 [0, ${round3(voTotal)}]s`
);

// ============================================================
// 选 speed(三分支,与数据合同同口径):
//   avail ≥ timelineDur            → 1.0(素材够长/远长于台词均恒取 1.0 从 inSec 裁剪)
//   0.87×dur ≤ avail < timelineDur → round(avail/timelineDur,3)(用满整段慢放拉伸, speed<1)
//   avail < 0.87×timelineDur       → null(慢放到 0.87 下限仍填不满 → 缺口)
// render 公式 sourceDur=timelineDur×speed: speed<1 慢放拉伸, =1 无失真, >1 快放压缩。
function pickSpeed(timelineDur, avail) {
  if (avail + 1e-6 >= timelineDur) return 1.0;
  if (avail + 1e-6 >= timelineDur * SPEED_MIN) return round3(avail / timelineDur);
  return null;
}

// ============================================================
// 选 fit(合同默认规则): 素材与画布宽高比错配 >20% 且(烧字 或 shotType∈{screen,graphic})
// → blur-pad(画面信息不可裁,同源模糊填充); 其余 cover。AR 无法解析则退回 cover。
function pickFit(asset, canvasAR) {
  const srcAR = parseAspect(asset.resolution);
  if (srcAR == null || !(canvasAR > 0)) return "cover";
  const mismatch = Math.abs(srcAR / canvasAR - 1) > AR_MISMATCH;
  const labels = asset.labels || {};
  const uncroppable = labels.hasBurnedText === true || ["screen", "graphic"].includes(labels.shotType);
  return mismatch && uncroppable ? "blur-pad" : "cover";
}

// --canvas WxH 解析: 未传(undefined)返回 null → 画布回落 project.json,派生逐字节不变;
//   传了但缺值/格式错 → 直接报错(避免"以为按横版重算了其实没有")。
function parseCanvasArg(raw) {
  if (raw === undefined) return null;
  if (typeof raw !== "string") fatal(`--canvas 缺少取值(应为 WxH,如 1920x1080)`);
  const m = raw.match(/^\s*(\d+)\s*[xX×]\s*(\d+)\s*$/);
  if (!m) fatal(`--canvas 格式非法: "${raw}"(应为 WxH,如 1920x1080)`);
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!(w > 0 && h > 0)) fatal(`--canvas 尺寸非法: ${w}x${h}`);
  return { width: w, height: h };
}

// 解析 asset.resolution "WxH" → 宽高比 W/H(非法返回 null)
function parseAspect(res) {
  if (typeof res !== "string") return null;
  const m = res.match(/^\s*(\d+)\s*[xX×]\s*(\d+)\s*$/);
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return h > 0 ? w / h : null;
}

// 复刻 render-assembly-edl.mjs 的校验层,派生完立即自证
function verify(segments) {
  let prevEnd = null;
  segments.forEach((seg, i) => {
    const label = `assembly-edl[${i}](${seg.sceneId})`;
    const td = seg.timelineEnd - seg.timelineStart;
    const sd = seg.sourceEnd - seg.sourceStart;
    const speed = seg.speed == null ? 1.0 : seg.speed;
    if (!(td > 0)) errors.push(`${label}: timelineDur 非正`);
    if (!(sd > 0)) errors.push(`${label}: sourceDur 非正`);
    if (speed < SPEED_MIN - 1e-9 || speed > SPEED_MAX + 1e-9) errors.push(`${label}: speed=${speed} 越界`);
    if (Math.abs(sd - td * speed) > SPEED_TOL) {
      errors.push(`${label}: 变速公式不符 sourceDur=${sd.toFixed(4)} ≠ timelineDur×speed=${(td * speed).toFixed(4)}`);
    }
    if (prevEnd === null) {
      if (Math.abs(seg.timelineStart) > CONTINUITY_TOL) errors.push(`${label}: 首段 timelineStart 必须为 0(实为 ${seg.timelineStart})`);
    } else {
      const gap = seg.timelineStart - prevEnd;
      if (Math.abs(gap) > CONTINUITY_TOL) errors.push(`${label}: 时间线${gap > 0 ? "缝隙" : "重叠"} ${Math.abs(gap).toFixed(4)}s`);
    }
    prevEnd = seg.timelineEnd;
  });
  if (segments.length && Math.abs(prevEnd - voTotal) > END_TOL) {
    errors.push(`时间线末端 ${prevEnd.toFixed(3)}s 未铺满 VO 总长 ${round3(voTotal)}s`);
  }
}

function loadScenes() {
  const p = path.join(jobDir, "data", "storyboard.json");
  if (!fs.existsSync(p)) fatal(`找不到分镜: ${p}`);
  const raw = readJson(p);
  const arr = Array.isArray(raw) ? raw : raw?.scenes;
  if (!Array.isArray(arr) || arr.length === 0) fatal(`storyboard.json 无有效 scenes: ${p}`);
  return arr.map((s) => ({ sceneId: s.sceneId }));
}

function resolveLibrary(lib) {
  if (!lib) fatal(`project.json 缺 library 字段`);
  if (path.isAbsolute(lib)) return lib;
  const fromRoot = path.join(projectRoot(), lib);
  if (fs.existsSync(fromRoot)) return fromRoot;
  return path.resolve(jobDir, lib);
}

function probeDuration(file) {
  if (!fs.existsSync(file)) return null;
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nk=1:nw=1", file], {
    encoding: "utf8",
  });
  if (r.status !== 0) return null;
  const v = parseFloat((r.stdout || "").trim());
  return Number.isFinite(v) && v > 0 ? v : null;
}

function round3(x) {
  return Math.round(x * 1000) / 1000;
}

function requireFile(p, label) {
  if (!fs.existsSync(p)) fatal(`找不到 ${label}: ${p}`);
  return p;
}

function fatal(msg) {
  console.error(`[derive] ✗ ${msg}`);
  process.exit(1);
}

function report() {
  console.error(`[derive] ✗ ${path.basename(jobDir)} 派生失败(${errors.length} 项):`);
  errors.forEach((e, i) => console.error(`  ${String(i + 1).padStart(2)}. ${e}`));
  process.exit(1);
}
