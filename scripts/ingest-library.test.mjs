import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ─────────────────────────────────────────────────────────────
// ingest-library 端到端合成库自测（真实 ffmpeg/pillow 管线，非 mock）
//   入库 → 伪造标注 → 追加一条 raw 再入库
//   验收：旧标注保留 · 旧 shotId 不变 · pad 冻结 · 新镜 pending 骨架
//   全程只碰 os.tmpdir() 下的一次性库，绝不触碰 libraries/ 生产资产。
// ─────────────────────────────────────────────────────────────

const INGEST = fileURLToPath(new URL("./ingest-library.mjs", import.meta.url));

function haveFfmpeg() {
  return spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
}

// 生成一条无内部场景切的短测试片（→ 单镜），内容不同色便于区分
function makeRaw(file, hue) {
  const r = spawnSync("ffmpeg", [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", `color=c=0x${hue}:size=320x180:rate=30:duration=3`,
    "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
    file
  ], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg makeRaw 失败: ${r.stderr}`);
}

function runIngest(libDir) {
  const r = spawnSync("node", [INGEST, "--library", libDir], { encoding: "utf8" });
  if (r.status !== 0) {
    throw new Error(`ingest 退出码 ${r.status}\nSTDOUT:${r.stdout}\nSTDERR:${r.stderr}`);
  }
  return r.stdout;
}

function readIndex(libDir) {
  return JSON.parse(fs.readFileSync(path.join(libDir, "index", "asset-index.json"), "utf8"));
}

test("ingest 端到端：追加素材后旧标注保留、shotId 冻结、新镜 pending", { timeout: 180000 }, () => {
  if (!haveFfmpeg()) {
    assert.ok(true, "无 ffmpeg，跳过端到端自测");
    return;
  }

  const libDir = fs.mkdtempSync(path.join(os.tmpdir(), "ingest-selftest-"));
  try {
    const rawDir = path.join(libDir, "raw");
    fs.mkdirSync(rawDir, { recursive: true });
    makeRaw(path.join(rawDir, "raw_01.mp4"), "cc3333");
    makeRaw(path.join(rawDir, "raw_02.mp4"), "3333cc");

    // ── 首次入库 ──
    runIngest(libDir);
    const index1 = readIndex(libDir);
    assert.ok(index1.length >= 2, `首入应 ≥2 镜，实得 ${index1.length}`);
    for (const e of index1) {
      assert.equal(e.annotator, "pending", "首入全部 pending");
      assert.equal(e.labels, null);
    }

    const state1 = JSON.parse(fs.readFileSync(path.join(libDir, "index", "ingest-state.json"), "utf8"));
    assert.ok(Number.isInteger(state1.pad) && state1.pad >= 2, "state 应持久化冻结 pad");
    const frozenPad = state1.pad;

    // ── 伪造标注：给首镜盖上人工标注 ──
    const target = index1[0];
    const fakeLabels = { scene: "hero", tags: ["macro", "selftest"] };
    const fakeUsable = [0.12, 2.4];
    target.labels = fakeLabels;
    target.usableRange = fakeUsable;
    target.annotator = "selftest-human";
    fs.writeFileSync(
      path.join(libDir, "index", "asset-index.json"),
      `${JSON.stringify(index1, null, 2)}\n`
    );

    // ── 追加一条 raw（文件名排最后 → 新 series，不挤动旧号）再入库 ──
    makeRaw(path.join(rawDir, "raw_03.mp4"), "33cc33");
    runIngest(libDir);
    const index2 = readIndex(libDir);

    // 1) 新素材确实入库
    assert.ok(index2.length > index1.length, "追加后镜数应增加");

    // 2) 旧 shotId 全部仍在（pad 冻结，无跨百漂移）
    for (const e of index1) {
      assert.ok(index2.some((x) => x.shotId === e.shotId), `旧 shotId ${e.shotId} 应保留`);
    }
    const state2 = JSON.parse(fs.readFileSync(path.join(libDir, "index", "ingest-state.json"), "utf8"));
    assert.equal(state2.pad, frozenPad, "pad 必须冻结不变");

    // 3) 被标注的旧镜：labels/usableRange/annotator 逐字保留
    const kept = index2.find((x) => x.shotId === target.shotId);
    assert.ok(kept, "被标注镜应仍在");
    assert.deepEqual(kept.labels, fakeLabels, "labels 应逐字保留");
    assert.deepEqual(kept.usableRange, fakeUsable, "usableRange 应保留");
    assert.equal(kept.annotator, "selftest-human", "annotator 应保留");

    // 4) 新 raw 的镜：pending 骨架，不误植旧标注
    const fresh = index2.filter((x) => x.raw === "raw/raw_03.mp4");
    assert.ok(fresh.length >= 1, "raw_03 应产出新镜");
    for (const e of fresh) {
      assert.equal(e.annotator, "pending", `新镜 ${e.shotId} 应 pending`);
      assert.equal(e.labels, null, `新镜 ${e.shotId} labels 应为 null`);
      assert.equal(e.usableRange, null, `新镜 ${e.shotId} usableRange 应为 null`);
    }
  } finally {
    fs.rmSync(libDir, { recursive: true, force: true });
  }
});
