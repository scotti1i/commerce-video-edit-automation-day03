#!/usr/bin/env node
// ============================================================
// ingest-library.mjs · 素材库入库（Track C）
// 用法: node scripts/ingest-library.mjs --library libraries/<slug>
//   [--scene-threshold 0.30] [--force]
//
// 合同: docs/data-contract-commerce.md
//   raw/ → ffprobe → mezzanine 归一化 → 场景切镜 → 3 帧证据图
//   → index/asset-index.json（labels=null / annotator=pending 骨架）
//   → index/contact-sheet-NN.jpg（标注用接触表）
// 幂等: 源未变（size+mtime）跳过 mezzanine 与场景检测；产物齐全则整体跳过重编码。
// ============================================================
import fs from "node:fs";
import path from "node:path";
import {
  parseArgs, sh, probe, statSig, orientation,
  buildMezzanine, detectScenes, planSegments, assignShotIds,
  cutShot, extractFrames, resolvePad, mergeAnnotations, SHOT
} from "./ingest-lib.mjs";
import { buildContactSheets } from "./ingest-contact-sheet.mjs";

const RAW_EXT = new Set([".mp4", ".mov", ".webm"]);
const STATE_VERSION = 1;

function fail(msg) {
  console.error(`\n[ingest] ERROR: ${msg}`);
  process.exit(1);
}

function log(msg) {
  console.log(`[ingest] ${msg}`);
}

function loadState(file) {
  if (!fs.existsSync(file)) return { version: STATE_VERSION, raws: {} };
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    if (s.version !== STATE_VERSION) return { version: STATE_VERSION, raws: {} };
    return s;
  } catch {
    return { version: STATE_VERSION, raws: {} };
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function cleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

async function main() {
  const t0 = Date.now();
  const args = parseArgs();
  const libArg = args.library || args._[0];
  if (!libArg) fail("--library libraries/<slug> 必填");
  const libDir = path.resolve(libArg);
  if (!fs.existsSync(libDir)) fail(`library 目录不存在: ${libDir}`);
  const slug = path.basename(libDir);
  const threshold = Number(args["scene-threshold"] ?? SHOT.sceneThreshold);
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) {
    fail(`--scene-threshold 需在 (0,1)，收到 ${args["scene-threshold"]}`);
  }
  const force = Boolean(args.force);

  const rawDir = path.join(libDir, "raw");
  const mezzDir = path.join(libDir, "mezzanine");
  const shotsDir = path.join(libDir, "shots");
  const indexDir = path.join(libDir, "index");
  const framesDir = path.join(indexDir, "frames");
  const statePath = path.join(indexDir, "ingest-state.json");
  const assetIndexPath = path.join(indexDir, "asset-index.json");
  const metaPath = path.join(indexDir, "ingest-meta.json");

  if (!fs.existsSync(rawDir)) fail(`缺少 raw/ 目录: ${rawDir}`);
  const rawFiles = fs.readdirSync(rawDir)
    .filter((f) => RAW_EXT.has(path.extname(f).toLowerCase()))
    .sort();
  if (rawFiles.length === 0) fail(`raw/ 下无 mp4/mov/webm`);

  log(`library=${slug} · raw=${rawFiles.length} · scene>${threshold}${force ? " · FORCE" : ""}`);
  // force 清空源缓存（强制重编码），但沿用已冻结的 shotId 位宽 pad：
  // force 是「重建产物」而非「弃标注」，pad 漂移会让 shotId 变动进而孤立人工标注。
  const prevState = loadState(statePath);
  const state = force ? { version: STATE_VERSION, raws: {}, pad: prevState.pad } : prevState;
  const newState = { version: STATE_VERSION, raws: {} };
  const anomalies = [];
  let mezzBuilt = 0;
  let mezzSkipped = 0;
  let anyChange = force;

  // 移除的 raw → 触发重建（旧镜头需清理）
  const prevRawSet = new Set(Object.keys(state.raws));
  const curRawSet = new Set(rawFiles);
  for (const prev of prevRawSet) {
    if (!curRawSet.has(prev)) anyChange = true;
  }

  const perRaw = [];
  for (const rawName of rawFiles) {
    const rawPath = path.join(rawDir, rawName);
    const mezzPath = path.join(mezzDir, rawName.replace(/\.[^.]+$/, ".mp4"));
    const mezzRel = path.relative(libDir, mezzPath);
    const rawRel = path.relative(libDir, rawPath);
    let spec;
    try {
      spec = probe(rawPath);
    } catch (e) {
      anomalies.push({ raw: rawName, error: `probe 失败: ${e.message.split("\n")[0]}` });
      log(`  ! 跳过异常文件 ${rawName}: ${e.message.split("\n")[0]}`);
      continue;
    }
    const sig = statSig(rawPath);
    const cached = state.raws[rawName];
    const unchanged = !force && cached
      && cached.size === sig.size && cached.mtimeMs === sig.mtimeMs;

    // --- mezzanine（幂等）---
    let mezzChanged = false;
    if (unchanged && fs.existsSync(mezzPath)) {
      mezzSkipped += 1;
      log(`  = mezz skip  ${rawName} (${spec.width}x${spec.height} ${spec.fps}fps ${spec.duration.toFixed(1)}s${spec.hasAudio ? "" : " no-audio"})`);
    } else {
      log(`  + mezz build ${rawName} (${spec.width}x${spec.height} ${spec.fps}fps → 30fps crf16)`);
      buildMezzanine(rawPath, mezzPath);
      mezzBuilt += 1;
      mezzChanged = true;
      anyChange = true;
    }

    // --- 场景检测（幂等：源未变 + 阈值未变 + mezz 未重建 → 用缓存）---
    let cuts;
    if (!mezzChanged && unchanged && cached?.cuts && cached.threshold === threshold) {
      cuts = cached.cuts;
    } else {
      cuts = detectScenes(mezzPath, threshold);
      anyChange = true;
      log(`    scenes: ${cuts.length} cut(s)`);
    }

    newState.raws[rawName] = {
      size: sig.size, mtimeMs: sig.mtimeMs,
      width: spec.width, height: spec.height, fps: spec.fps,
      duration: spec.duration, hasAudio: spec.hasAudio, codec: spec.codec,
      cuts, threshold
    };
    perRaw.push({ rawName, rawRel, mezzPath, mezzRel, spec, cuts });
  }

  if (perRaw.length === 0) fail("无可用 raw（全部探测失败）");

  // --- 全局切分计划 + shotId 分配 ---
  const planned = perRaw.map((r) => ({ ...r, segs: planSegments(r.cuts, r.spec.duration) }));
  const totalSeries = planned.reduce((a, r) => a + r.segs.length, 0);
  // 位宽首次入库定死、后续复用（跨百不让旧 shotId 集体漂移）
  const pad = resolvePad(state.pad, totalSeries);
  newState.pad = pad;

  const shots = [];
  let seriesNo = 0;
  let hardSplit = 0;
  for (const r of planned) {
    const res = `${r.spec.width}x${r.spec.height}`;
    const ori = orientation(r.spec.width, r.spec.height);
    for (const seg of r.segs) {
      seriesNo += 1;
      const parts = assignShotIds(slug, seg, seriesNo, pad);
      if (parts.length > 1) hardSplit += 1;
      for (const part of parts) {
        const durationSec = Math.round((part.end - part.start) * 1000) / 1000;
        const shotFile = path.join(shotsDir, `${part.shotId}.mp4`);
        const frameAbs = ["a", "b", "c"].map((s) => path.join(framesDir, `${part.shotId}-${s}.jpg`));
        shots.push({
          shotId: part.shotId,
          rawName: r.rawName,
          mezzPath: r.mezzPath,
          shotFile,
          frameAbs,
          start: part.start,
          end: part.end,
          durationSec,
          resolution: res,
          orientation: ori,
          entry: {
            shotId: part.shotId,
            file: path.relative(libDir, shotFile),
            mezzanine: r.mezzRel,
            sourceRange: [Math.round(part.start * 1000) / 1000, Math.round(part.end * 1000) / 1000],
            raw: r.rawRel,
            durationSec,
            resolution: res,
            orientation: ori,
            evidenceFrames: frameAbs.map((f) => path.relative(libDir, f)),
            labels: null,
            usableRange: null,
            annotator: "pending"
          }
        });
      }
    }
  }

  // --- 切镜 + 抽帧（幂等：无变化且产物齐全 → 跳过）---
  const productsPresent = shots.every(
    (s) => fs.existsSync(s.shotFile) && s.frameAbs.every((f) => fs.existsSync(f))
  );
  let rebuilt = false;
  if (anyChange || !productsPresent) {
    rebuilt = true;
    log(`  rebuilding ${shots.length} shot(s)… ${anyChange ? "(source/plan changed)" : "(products missing)"}`);
    cleanDir(shotsDir);
    cleanDir(framesDir);
    let i = 0;
    for (const s of shots) {
      i += 1;
      cutShot(s.mezzPath, s.start, s.end, s.shotFile);
      extractFrames(s.shotFile, s.durationSec, s.frameAbs);
      if (i % 10 === 0 || i === shots.length) log(`    shots ${i}/${shots.length}`);
    }
  } else {
    log(`  = shots skip (idempotent, ${shots.length} present)`);
  }

  // 清理孤儿 mezzanine（raw 已删除）
  if (fs.existsSync(mezzDir)) {
    const keep = new Set(perRaw.map((r) => path.basename(r.mezzPath)));
    for (const f of fs.readdirSync(mezzDir)) {
      if (f.endsWith(".mp4") && !keep.has(f)) {
        fs.rmSync(path.join(mezzDir, f), { force: true });
        log(`  - removed orphan mezzanine ${f}`);
      }
    }
  }

  // --- asset-index.json（保留既有标注：shotId+sourceRange 未变的条目沿用旧 labels）---
  let prevIndex = [];
  if (fs.existsSync(assetIndexPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(assetIndexPath, "utf8"));
      if (Array.isArray(parsed)) prevIndex = parsed;
    } catch { /* 损坏的旧索引 → 全部按新骨架重建 */ }
  }
  const mergedIndex = mergeAnnotations(prevIndex, shots.map((s) => s.entry));
  const preserved = mergedIndex.filter((e) => e.annotator && e.annotator !== "pending").length;
  writeJson(assetIndexPath, mergedIndex);
  if (preserved) log(`  asset-index: preserved ${preserved} annotated entr${preserved === 1 ? "y" : "ies"}`);

  // --- 接触表 ---
  const sheetPaths = buildContactSheets(indexDir, slug, threshold,
    shots.map((s) => ({
      shotId: s.shotId,
      durationSec: s.durationSec,
      resolution: s.resolution,
      orientation: s.orientation,
      evidenceFrames: s.frameAbs
    })));
  log(`  contact sheets: ${sheetPaths.length}`);

  // --- provenance + state ---
  const elapsedSec = Math.round((Date.now() - t0) / 100) / 10;
  const meta = {
    library: slug,
    generatedAt: new Date().toISOString(),
    sceneThreshold: threshold,
    mezzanineSpec: "H.264 High crf16 · GOP 30 (1s) · yuv420p · fps=30 · 48k AAC stereo · keep resolution",
    rawFiles: perRaw.length,
    shotCount: shots.length,
    seriesCount: totalSeries,
    hardSplitSeries: hardSplit,
    contactSheets: sheetPaths.length,
    anomalies,
    elapsedSec,
    rebuilt
  };
  writeJson(metaPath, meta);
  writeJson(statePath, newState);

  const summary = {
    library: slug,
    raws: perRaw.length,
    mezzanine: { built: mezzBuilt, skipped: mezzSkipped },
    shots: shots.length,
    series: totalSeries,
    hardSplitSeries: hardSplit,
    contactSheets: sheetPaths.length,
    anomalies,
    rebuilt,
    elapsedSec
  };
  log(`done in ${elapsedSec}s`);
  console.log(`INGEST_SUMMARY ${JSON.stringify(summary)}`);
}

main().catch((e) => fail(e.stack || e.message));
