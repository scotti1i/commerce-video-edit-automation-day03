import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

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
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

export function projectRoot() {
  return path.resolve(new URL("..", import.meta.url).pathname);
}

export function resolveJob(jobArg) {
  const root = projectRoot();
  if (!jobArg) return path.join(root, "jobs", "current");
  return path.isAbsolute(jobArg) ? jobArg : path.join(root, jobArg);
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

export function deepMerge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) return override ?? base;
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function ensureSymlink(target, linkPath) {
  try {
    fs.lstatSync(linkPath);
    return;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  fs.symlinkSync(target, linkPath, "dir");
}

export function readJsonArray(file) {
  if (!fs.existsSync(file)) return [];
  const data = readJson(file);
  if (!Array.isArray(data)) throw new Error(`${file} must contain a JSON array`);
  return data;
}

export function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: options.capture ? "pipe" : "inherit",
    encoding: "utf8",
    ...options
  });
  if (result.status !== 0) {
    const stderr = result.stderr ? `\n${result.stderr}` : "";
    throw new Error(`${command} ${args.join(" ")} failed${stderr}`);
  }
  return result;
}

export function commandOk(command, args = ["--version"]) {
  const result = spawnSync(command, args, { stdio: "pipe", encoding: "utf8" });
  return {
    ok: result.status === 0,
    output: `${result.stdout || ""}${result.stderr || ""}`.trim()
  };
}

let ffmpegFilterGraphOption;

export function ffmpegFilterGraphArgs(filterPath) {
  if (!ffmpegFilterGraphOption) {
    const { output } = commandOk("ffmpeg", ["-version"]);
    const version = output.match(/^ffmpeg version n?(\d+)\b/i);
    // FFmpeg 7 introduced file-backed options, and FFmpeg 9 removed the old flag.
    ffmpegFilterGraphOption = version && Number(version[1]) < 7
      ? "-filter_complex_script"
      : "-/filter_complex";
  }
  return [ffmpegFilterGraphOption, filterPath];
}

export function ffprobeJson(file) {
  const result = run(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "stream=index,codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,duration,bit_rate",
      "-show_entries",
      "format=duration,size,bit_rate",
      "-of",
      "json",
      file
    ],
    { capture: true }
  );
  return JSON.parse(result.stdout);
}

export function videoDuration(file) {
  const probe = ffprobeJson(file);
  const video = probe.streams.find((stream) => stream.codec_type === "video");
  const raw = Number(video?.duration || probe.format?.duration);
  if (!Number.isFinite(raw) || raw <= 0) {
    throw new Error(`Cannot read video duration from ${file}`);
  }
  return raw;
}

export function sanitizeSlug(input) {
  return String(input || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function escapeHtml(input) {
  return String(input ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function seconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Invalid seconds value: ${value}`);
  return n;
}

export function fmtTime(value) {
  return seconds(value).toFixed(2);
}
