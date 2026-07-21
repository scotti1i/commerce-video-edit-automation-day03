import path from "node:path";
import { commandOk, projectRoot } from "./lib.mjs";

const checks = [
  ["node", ["--version"], "Node.js >= 22"],
  ["npm", ["--version"], "npm"],
  ["ffmpeg", ["-version"], "FFmpeg"],
  ["ffprobe", ["-version"], "FFprobe"],
  ["python3", ["-c", "import edge_tts"], "edge-tts (python3 -c import edge_tts)"],
  ["pyftsubset", ["--help"], "fonttools subset"]
];

let failed = false;

for (const [command, args, label] of checks) {
  const result = commandOk(command, args);
  const firstLine = result.output.split("\n")[0] || "";
  if (result.ok) {
    console.log(`OK ${label}: ${firstLine}`);
  } else {
    failed = true;
    console.error(`MISSING ${label}: command "${command}" failed`);
  }
}

const hfPath = path.join(projectRoot(), "node_modules", ".bin", "hyperframes");
const hf = commandOk(hfPath, ["--version"]);
if (hf.ok) {
  console.log(`OK HyperFrames: ${hf.output}`);
} else {
  failed = true;
  console.error(`MISSING HyperFrames: ${hfPath} --version failed`);
}

if (failed) process.exit(1);
