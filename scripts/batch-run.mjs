// ─────────────────────────────────────────────────────────────
// batch-run — 批量执行 manifest（脚本 × 素材库矩阵）
//
// 用法:
//   node scripts/batch-run.mjs --batch batches/<batch>            执行 manifest
//   node scripts/batch-run.mjs --batch batches/<batch> --retry    只重跑 failed
//
// 合同（docs/data-contract-commerce.md「批量」）：
// - 读 batches/<batch>/batch.json：{batchId, concurrency, steps?, jobs:[{job,library,status,attempts}]}
// - job 级并发（默认 2），job 内步骤严格串行；任一步非零退出 = 该 job failed，不中断批次
// - 状态推进原子写回 batch.json；done 永不重跑；--retry 只重置 failed
// - 每 job 全量日志落 logs/<slug>.log；批次结束打印汇总 + 写 report.json
// - runner 只写 batches/<batch>/ 下的文件，job 产物由各步骤自己写
// ─────────────────────────────────────────────────────────────
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs, projectRoot, readJson } from "./lib.mjs";
import {
  DEFAULT_STEPS,
  atomicWriteJson,
  resolveBatch,
  resolveStep,
  runPool,
  selectRunnable,
  slugForJob,
  tail
} from "./batch-lib.mjs";

const TAG = "[batch-run]";

async function main() {
  const args = parseArgs();
  const retry = Boolean(args.retry);
  const root = projectRoot();

  const batchDir = resolveBatch(args.batch, root);
  const manifestPath = path.join(batchDir, "batch.json");
  if (!fs.existsSync(manifestPath)) {
    fail(`manifest 不存在: ${manifestPath}`);
  }

  const manifest = readManifest(manifestPath);
  const pkgScripts = readPkgScripts(root);
  const concurrency = Math.max(1, Math.floor(Number(manifest.concurrency) || 2));
  const batchSteps = Array.isArray(manifest.steps) && manifest.steps.length ? manifest.steps : DEFAULT_STEPS;

  const logsDir = path.join(batchDir, "logs");
  fs.mkdirSync(logsDir, { recursive: true });

  // 持久化闭包：任何状态变更后调用，原子写回整份 manifest
  const persist = () => atomicWriteJson(manifestPath, manifest);

  const { runnable, reset, skipped } = selectRunnable(manifest.jobs, { retry });
  for (const index of reset) {
    manifest.jobs[index].status = "pending";
    delete manifest.jobs[index].failReason;
  }
  if (reset.length) persist();

  console.log(`${TAG} batch=${manifest.batchId || path.basename(batchDir)} mode=${retry ? "retry" : "run"} concurrency=${concurrency}`);
  console.log(`${TAG} jobs: ${runnable.length} 待跑 / ${skipped.length} 跳过 / ${manifest.jobs.length} 总数`);
  if (runnable.length === 0) {
    console.log(`${TAG} 无待跑 job${retry ? "（没有 failed 需要重跑）" : ""}。`);
  }

  const ctx = { root, batchDir, logsDir, pkgScripts, batchSteps, manifest, persist };
  const runIndex = new Map();

  await runPool(
    runnable,
    concurrency,
    async (jobIndex) => {
      const result = await runJob(manifest.jobs[jobIndex], ctx);
      runIndex.set(jobIndex, result);
    }
  );

  const report = buildReport({ manifest, batchDir, retry, concurrency, batchSteps, runIndex });
  atomicWriteJson(path.join(batchDir, "report.json"), report);
  printSummary(report);

  const failedCount = report.summary.failed;
  process.exit(failedCount > 0 ? 1 : 0);
}

// ── 单 job 执行：步骤严格串行，首个非零退出即 failed ──────────────
async function runJob(entry, ctx) {
  const jobPath = entry.job;
  entry.status = "running";
  entry.attempts = (Number(entry.attempts) || 0) + 1;
  const startedAt = Date.now();
  ctx.persist();

  const logPath = path.join(ctx.logsDir, `${slugForJob(jobPath)}.log`);
  const log = fs.createWriteStream(logPath, { flags: "a" });
  log.write(`\n===== job ${jobPath} · attempt ${entry.attempts} · ${iso()} =====\n`);

  const steps = Array.isArray(entry.steps) && entry.steps.length ? entry.steps : ctx.batchSteps;
  const stepResults = [];
  let failReason = null;

  for (const step of steps) {
    const stepStart = Date.now();
    let resolved;
    try {
      resolved = resolveStep(step, { pkgScripts: ctx.pkgScripts });
    } catch (error) {
      log.write(`[step ${step}] resolve 失败: ${error.message}\n`);
      failReason = `${step}: ${error.message}`;
      stepResults.push({ step, via: "unresolved", code: null, durationMs: 0 });
      break;
    }
    const argv = resolved.appendJob ? [...resolved.baseArgs, "--job", jobPath] : resolved.baseArgs;
    log.write(`[step ${step}] via=${resolved.via} $ ${resolved.command} ${argv.join(" ")}\n`);
    log.write(`[step ${step}] started ${iso()}\n`);

    const { code, stderrTail } = await spawnStep(resolved.command, argv, ctx.root, log);
    const durationMs = Date.now() - stepStart;
    log.write(`[step ${step}] exit ${code} · ${iso()} · ${durationMs}ms\n`);
    stepResults.push({ step, via: resolved.via, code, durationMs });

    if (code !== 0) {
      failReason = `${step}: ${stderrTail || `exit ${code}`}`;
      break;
    }
  }

  entry.status = failReason ? "failed" : "done";
  if (failReason) entry.failReason = failReason;
  else delete entry.failReason;
  const durationMs = Date.now() - startedAt;
  ctx.persist();

  log.write(`===== ${entry.status} · ${durationMs}ms =====\n`);
  await closeStream(log);

  return {
    job: jobPath,
    library: entry.library ?? null,
    status: entry.status,
    attempts: entry.attempts,
    durationMs,
    failReason: failReason || null,
    log: path.relative(ctx.batchDir, logPath),
    steps: stepResults
  };
}

// ── spawn 单步：stdout/stderr 全量落日志，stderr 尾巴回传作 failReason ──
function spawnStep(command, argv, cwd, log) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, argv, { cwd, env: process.env });
    } catch (error) {
      log.write(`[spawn error] ${error.message}\n`);
      resolve({ code: 127, stderrTail: error.message });
      return;
    }
    let errBuf = "";
    child.stdout.on("data", (chunk) => log.write(chunk));
    child.stderr.on("data", (chunk) => {
      log.write(chunk);
      errBuf = tail(errBuf + chunk.toString(), 2000);
    });
    child.on("error", (error) => {
      log.write(`[spawn error] ${error.message}\n`);
      resolve({ code: 127, stderrTail: error.message });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stderrTail: tail(errBuf, 800) });
    });
  });
}

// ── 汇总报告：含所有 job（含被跳过的） ──────────────────────────
function buildReport({ manifest, batchDir, retry, concurrency, batchSteps, runIndex }) {
  const jobs = manifest.jobs.map((entry, index) => {
    if (runIndex.has(index)) return { ...runIndex.get(index), ran: true };
    return {
      job: entry.job,
      library: entry.library ?? null,
      status: entry.status || "pending",
      attempts: Number(entry.attempts) || 0,
      durationMs: null,
      failReason: entry.failReason || null,
      log: null,
      steps: [],
      ran: false
    };
  });
  const summary = jobs.reduce(
    (acc, job) => {
      if (!job.ran) acc.skipped += 1;
      else if (job.status === "done") acc.done += 1;
      else if (job.status === "failed") acc.failed += 1;
      return acc;
    },
    { total: jobs.length, done: 0, failed: 0, skipped: 0 }
  );
  return {
    batchId: manifest.batchId || path.basename(batchDir),
    mode: retry ? "retry" : "run",
    concurrency,
    steps: batchSteps,
    generatedAt: iso(),
    summary,
    jobs
  };
}

// ── 终端汇总表 ──────────────────────────────────────────────
function printSummary(report) {
  console.log("");
  console.log(`${TAG} 汇总 — ${report.batchId}`);
  const rows = report.jobs.map((job) => ({
    job: job.job,
    status: job.ran ? job.status : `${job.status} (skip)`,
    attempts: String(job.attempts),
    dur: job.durationMs == null ? "-" : `${(job.durationMs / 1000).toFixed(1)}s`,
    failReason: job.failReason ? oneLine(job.failReason, 60) : ""
  }));
  const widths = {
    job: colWidth(rows, "job", "job"),
    status: colWidth(rows, "status", "status"),
    attempts: colWidth(rows, "attempts", "att"),
    dur: colWidth(rows, "dur", "dur")
  };
  const header = `  ${pad("job", widths.job)}  ${pad("status", widths.status)}  ${pad("att", widths.attempts)}  ${pad("dur", widths.dur)}  failReason`;
  console.log(header);
  console.log(`  ${"─".repeat(header.length - 2)}`);
  for (const row of rows) {
    console.log(`  ${pad(row.job, widths.job)}  ${pad(row.status, widths.status)}  ${pad(row.attempts, widths.attempts)}  ${pad(row.dur, widths.dur)}  ${row.failReason}`);
  }
  const s = report.summary;
  console.log("");
  console.log(`${TAG} done=${s.done} failed=${s.failed} skipped=${s.skipped} total=${s.total}`);
}

// ── 小工具 ──────────────────────────────────────────────────
function readManifest(manifestPath) {
  let manifest;
  try {
    manifest = readJson(manifestPath);
  } catch (error) {
    fail(`batch.json 解析失败: ${error.message}`);
  }
  if (!manifest || !Array.isArray(manifest.jobs)) {
    fail("batch.json 缺少 jobs 数组");
  }
  return manifest;
}

function readPkgScripts(root) {
  try {
    const pkg = readJson(path.join(root, "package.json"));
    return pkg.scripts || {};
  } catch {
    return {};
  }
}

function closeStream(stream) {
  return new Promise((resolve) => stream.end(resolve));
}

function iso() {
  return new Date().toISOString();
}

function oneLine(text, max) {
  const value = String(text).replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function colWidth(rows, key, headerLabel) {
  return rows.reduce((max, row) => Math.max(max, String(row[key]).length), headerLabel.length);
}

function pad(text, width) {
  const value = String(text);
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

function fail(message) {
  console.error(`${TAG} 错误: ${message}`);
  process.exit(1);
}

main().catch((error) => {
  console.error(`${TAG} 未捕获异常: ${error?.stack || error?.message || error}`);
  process.exit(1);
});
