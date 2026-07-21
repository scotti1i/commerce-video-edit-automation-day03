import assert from "node:assert/strict";
import test from "node:test";

import { resolvePad, mergeAnnotations, assignShotIds } from "./ingest-lib.mjs";

// ─────────────────────────────────────────────────────────────
// resolvePad — 位宽首次定死、后续复用、跨百不漂移
// ─────────────────────────────────────────────────────────────
test("resolvePad: 首次入库按 series 总数计算（≥2）", () => {
  assert.equal(resolvePad(undefined, 5), 2, "个位数 series → 位宽 2");
  assert.equal(resolvePad(undefined, 42), 2);
  assert.equal(resolvePad(undefined, 150), 3, "首次三位数 → 位宽 3");
  assert.equal(resolvePad(null, 7), 2);
});

test("resolvePad: 存储位宽冻结，跨百也不涨（旧 shotId 不集体漂移）", () => {
  // 首入 92 镜 → pad=2；后续追加到 150 镜，pad 必须仍是 2
  assert.equal(resolvePad(2, 150), 2, "存储 pad=2 复用，不因跨百变 3");
  assert.equal(resolvePad(3, 5), 3, "存储 pad=3（更宽）也原样复用");
  // 存储值非法（<2 或非整数）→ 回退重算
  assert.equal(resolvePad(1, 5), 2);
  assert.equal(resolvePad("2", 5), 2);
});

test("resolvePad + assignShotIds: 冻结 pad 下跨百，旧号不变、新号自然变宽", () => {
  const seg = { start: 0, end: 3 };
  // pad=2 冻结：series 1 → s01（旧号稳定），series 100 → s100（padStart 不截断）
  assert.equal(assignShotIds("lib", seg, 1, 2)[0].shotId, "lib-s01");
  assert.equal(assignShotIds("lib", seg, 99, 2)[0].shotId, "lib-s99");
  assert.equal(assignShotIds("lib", seg, 100, 2)[0].shotId, "lib-s100");
});

// ─────────────────────────────────────────────────────────────
// mergeAnnotations — shotId+sourceRange 未变则保留标注，否则骨架
// ─────────────────────────────────────────────────────────────
const skeleton = (shotId, sourceRange) => ({
  shotId, sourceRange, labels: null, usableRange: null, annotator: "pending"
});

test("mergeAnnotations: shotId+sourceRange 均未变 → 沿用旧 labels/annotator/usableRange", () => {
  const prev = [{
    shotId: "lib-s01", sourceRange: [0, 3.5],
    labels: { scene: "hero", tags: ["macro"] }, usableRange: [0.2, 3.1], annotator: "scott"
  }];
  const next = [skeleton("lib-s01", [0, 3.5])];
  const [merged] = mergeAnnotations(prev, next);
  assert.deepEqual(merged.labels, { scene: "hero", tags: ["macro"] });
  assert.deepEqual(merged.usableRange, [0.2, 3.1]);
  assert.equal(merged.annotator, "scott");
});

test("mergeAnnotations: sourceRange 变了 → 视为变更条目，置骨架", () => {
  const prev = [{
    shotId: "lib-s01", sourceRange: [0, 3.5],
    labels: { scene: "hero" }, usableRange: [0.2, 3.1], annotator: "scott"
  }];
  const next = [skeleton("lib-s01", [0, 4.0])]; // 同 shotId 但范围变了
  const [merged] = mergeAnnotations(prev, next);
  assert.equal(merged.labels, null);
  assert.equal(merged.usableRange, null);
  assert.equal(merged.annotator, "pending");
});

test("mergeAnnotations: 新增 shotId → 骨架（旧标注不误植）", () => {
  const prev = [{
    shotId: "lib-s01", sourceRange: [0, 3.5],
    labels: { scene: "hero" }, usableRange: null, annotator: "scott"
  }];
  const next = [
    skeleton("lib-s01", [0, 3.5]),
    skeleton("lib-s02", [3.5, 7.0])
  ];
  const [a, b] = mergeAnnotations(prev, next);
  assert.equal(a.annotator, "scott", "旧镜保留");
  assert.equal(b.annotator, "pending", "新镜骨架");
  assert.equal(b.labels, null);
});

test("mergeAnnotations: 空/缺失旧索引 → 全部骨架，不炸", () => {
  const next = [skeleton("lib-s01", [0, 3.5])];
  assert.deepEqual(mergeAnnotations([], next), next);
  assert.deepEqual(mergeAnnotations(undefined, next), next);
  assert.deepEqual(mergeAnnotations(null, next), next);
});

test("mergeAnnotations: 旧条目缺 annotator 字段（旧 schema）→ 回退 pending", () => {
  const prev = [{ shotId: "lib-s01", sourceRange: [0, 3.5], labels: { scene: "x" } }];
  const next = [skeleton("lib-s01", [0, 3.5])];
  const [merged] = mergeAnnotations(prev, next);
  assert.deepEqual(merged.labels, { scene: "x" });
  assert.equal(merged.annotator, "pending");
  assert.equal(merged.usableRange, null);
});
