// ─────────────────────────────────────────────────────────────
// vo-build — 带货配音合成的薄封装（edge-tts / ElevenLabs 双引擎）
// 真正的合成逻辑在 scripts/vo_build.py；这里只负责：
//   解析 --job、按引擎做前置环境检查、转发参数、透传输出。
//
// 引擎判定优先级：CLI --engine > project.json vo.voice.engine（对象写法）
//   > vo.engine > 默认 edge。旧的字符串 voice 写法 = edge。
//
// 密钥纪律：本封装不读取、不转发任何 key；elevenlabs 引擎的 ELEVENLABS_API_KEY
//   由调用方注入子进程环境（用 secret get elevenlabs/api-key），
//   python 侧只读 os.environ，本文件绝不打印它。
//
// 用法: node scripts/vo-build.mjs --job jobs/<slug>
//   通用覆盖: --engine <edge|elevenlabs> --voice <name|voiceId> --breath <0.15> --tail-pad <0.08>
//   edge:       --rate <+8%>
//   elevenlabs: --voice-id <id> --model <eleven_multilingual_v2> --speed <1.0>
// ─────────────────────────────────────────────────────────────
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs, projectRoot, readJson, resolveJob } from "./lib.mjs";

const args = parseArgs();
const jobDir = resolveJob(args.job);
if (!fs.existsSync(jobDir)) {
  console.error(`[vo-build] 错误: job 目录不存在: ${jobDir}`);
  process.exit(1);
}

const engine = resolveEngine(jobDir, args);

if (engine === "edge") {
  // edge-tts 是 Python 库且走网络，前置检查避免跑到一半才发现环境缺件
  const probe = spawnSync("python3", ["-c", "import edge_tts"], { encoding: "utf8" });
  if (probe.status !== 0) {
    console.error("[vo-build] 错误: python3 或 edge_tts 不可用。");
    console.error("  edge-tts 是 Python 库，安装: pip3 install --user edge-tts");
    if (probe.stderr) console.error(probe.stderr.trim());
    process.exit(1);
  }
} else if (engine === "elevenlabs") {
  // key 只从环境变量取；缺失就快速失败，指向 secret 注入方式（绝不打印 key 值）
  if (!process.env.ELEVENLABS_API_KEY) {
    console.error("[vo-build] 错误: elevenlabs 引擎需要环境变量 ELEVENLABS_API_KEY。");
    console.error("  注入方式（key 不落文件/日志）:");
    console.error('  ELEVENLABS_API_KEY="$(secret get elevenlabs/api-key)" node scripts/vo-build.mjs --job <slug>');
    process.exit(1);
  }
} else {
  console.error(`[vo-build] 错误: 未知 VO 引擎: ${engine}（支持 edge | elevenlabs）`);
  process.exit(1);
}

const pyScript = path.join(projectRoot(), "scripts", "vo_build.py");
const forward = ["--job", jobDir];
for (const key of ["engine", "voice", "voice-id", "model", "speed", "rate", "breath", "tail-pad"]) {
  const val = args[key];
  if (val !== undefined && val !== true) forward.push(`--${key}`, String(val));
}

const result = spawnSync("python3", [pyScript, ...forward], { stdio: "inherit" });
if (result.error) {
  console.error(`[vo-build] 错误: 无法启动 python3: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);

// ── 引擎判定：与 vo_build.py 的 resolve_voice 同优先级，仅为选对前置检查 ──
function resolveEngine(dir, cli) {
  if (cli.engine) return String(cli.engine).toLowerCase();
  const cfgPath = path.join(dir, "project.json");
  if (!fs.existsSync(cfgPath)) return "edge";
  let cfg;
  try {
    cfg = readJson(cfgPath);
  } catch {
    return "edge"; // 配置解析失败交给 python 侧报清晰错误
  }
  const vo = cfg.vo || {};
  const raw = vo.voice ?? cfg.voice;
  if (raw && typeof raw === "object" && raw.engine) return String(raw.engine).toLowerCase();
  if (vo.engine) return String(vo.engine).toLowerCase();
  return "edge"; // 字符串 voice 或缺省 = edge
}
