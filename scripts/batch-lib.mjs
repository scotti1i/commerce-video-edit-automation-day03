// ─────────────────────────────────────────────────────────────
// batch-lib — 批量 runner 的纯逻辑（无副作用，可单测）
// 步骤解析、原子写、job 选择、并发池、日志 slug。
// 真正 spawn 子进程 / 落盘编排在 batch-run.mjs。
// ─────────────────────────────────────────────────────────────
import fs from "node:fs";
import path from "node:path";
import { sanitizeSlug } from "./lib.mjs";

// 合同默认步骤链：VO → 字幕 → 推导 EDL → 渲染 → 缝合 QA
export const DEFAULT_STEPS = ["vo:build", "captions:vo", "derive:assembly", "assembly:render", "qa:seams"];

// 兜底映射：npm script 名拿不到时，直跑对应 node 脚本
// （另一个 agent 可能尚未把 derive:assembly 接进 package.json）
export const FALLBACK_SCRIPTS = {
  "vo:build": "scripts/vo-build.mjs",
  "captions:vo": "scripts/captions-from-vo.mjs",
  "derive:assembly": "scripts/derive-assembly-edl.mjs",
  "assembly:render": "scripts/render-assembly-edl.mjs",
  "qa:seams": "scripts/qa-seams.mjs"
};

// 仅测试用的内部步骤：不接触真实管线，用来验证 runner 骨架
// __test:slow 用 node setTimeout 而非 shell sleep，跨平台且时长可控
export const TEST_STEPS = {
  "__test:ok": { command: "node", args: ["-e", "process.exit(0)"] },
  "__test:fail": { command: "node", args: ["-e", "console.error('boom: simulated step failure'); process.exit(1)"] },
  "__test:slow": { command: "node", args: ["-e", "setTimeout(() => process.exit(0), 1500)"] }
};

// 把一个 step 名解析成可 spawn 的命令。优先级：内部测试步 > package.json script > 兜底脚本。
// 返回 { command, baseArgs, appendJob, via }；appendJob=true 时由调用方补 --job <jobPath>。
export function resolveStep(step, { pkgScripts = {} } = {}) {
  if (hasOwn(TEST_STEPS, step)) {
    const spec = TEST_STEPS[step];
    return { command: spec.command, baseArgs: [...spec.args], appendJob: false, via: "test" };
  }
  if (pkgScripts && hasOwn(pkgScripts, step)) {
    return { command: "npm", baseArgs: ["run", step, "--"], appendJob: true, via: "npm" };
  }
  if (hasOwn(FALLBACK_SCRIPTS, step)) {
    return { command: "node", baseArgs: [FALLBACK_SCRIPTS[step]], appendJob: true, via: "fallback" };
  }
  throw new Error(`未知步骤且无兜底映射: ${step}（package.json scripts / FALLBACK_SCRIPTS / TEST_STEPS 均无）`);
}

// 原子写 JSON：临时文件 + rename（POSIX rename 原子），防并发/崩溃写坏 batch.json
export function atomicWriteJson(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const rand = Math.random().toString(36).slice(2);
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now()}.${rand}.tmp`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // tmp 可能没落地，忽略
    }
    throw error;
  }
}

// 解析 --batch 参数为绝对目录
export function resolveBatch(batchArg, root) {
  if (!batchArg || batchArg === true) throw new Error("必须提供 --batch <batches/xxx>");
  return path.isAbsolute(batchArg) ? batchArg : path.join(root, String(batchArg));
}

// job 路径 → 日志文件名 slug（job 路径在 manifest 内唯一，故 slug 唯一）
export function slugForJob(jobPath) {
  const normalized = String(jobPath)
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^jobs\//, "")
    .replace(/\//g, "-");
  return sanitizeSlug(normalized) || "job";
}

// 选择本次要跑的 job：
// - 普通模式：pending / running（上次中断遗留）可跑；done / failed 跳过。
// - --retry：只把 failed 重置重跑；其余全跳过（含 pending，符合「只重跑 failed」）。
// 返回索引集合，不直接改数据（reset 由调用方施加并持久化）。
export function selectRunnable(jobs, { retry = false } = {}) {
  const runnable = [];
  const reset = [];
  const skipped = [];
  jobs.forEach((entry, index) => {
    const status = entry?.status || "pending";
    if (retry) {
      if (status === "failed") {
        reset.push(index);
        runnable.push(index);
      } else {
        skipped.push(index);
      }
    } else if (status === "pending" || status === "running") {
      runnable.push(index);
    } else {
      skipped.push(index);
    }
  });
  return { runnable, reset, skipped };
}

// 并发池：最多 concurrency 个 lane 并行，从共享游标取活，job 级并发。
export async function runPool(items, concurrency, worker) {
  const total = items.length;
  if (total === 0) return;
  let cursor = 0;
  const laneCount = Math.max(1, Math.min(Math.floor(concurrency) || 1, total));
  async function lane() {
    while (cursor < total) {
      const index = cursor;
      cursor += 1;
      await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: laneCount }, () => lane()));
}

// 保留字符串尾部（stderr 尾巴入 failReason 用）
export function tail(text, max = 800) {
  const value = String(text || "").trim();
  return value.length > max ? value.slice(-max) : value;
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}
