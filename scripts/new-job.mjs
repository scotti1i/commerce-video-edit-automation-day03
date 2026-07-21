import fs from "node:fs";
import path from "node:path";
import { copyDir, parseArgs, projectRoot, readJson, sanitizeSlug, writeJson } from "./lib.mjs";

const args = parseArgs();
const slug = sanitizeSlug(args._[0] || args.slug);

if (!slug) {
  console.error("Usage: npm run new -- <slug>");
  process.exit(1);
}

const root = projectRoot();
const templateDir = path.join(root, "templates", "job");
const jobDir = path.join(root, "jobs", slug);

if (fs.existsSync(jobDir)) {
  console.error(`Job already exists: ${jobDir}`);
  process.exit(1);
}

copyDir(templateDir, jobDir);

const configPath = path.join(jobDir, "project.json");
const config = readJson(configPath);
config.slug = slug;
config.title = args.title || slug;
config.library = args.library || `libraries/${slug}`;
config.downloadFolderName = args.folder || `${new Date().toISOString().slice(0, 10)}-${slug}-带货成片`;
for (const v of config.variants || []) {
  v.downloadFolderName = `${v.downloadFolderName || v.id}-${slug}`;
}
writeJson(configPath, config);

console.log(`Created job: ${jobDir}`);
console.log(`素材库: ${config.library}（一个产品建一次，N 个 job 复用；缺库先在 libraries/ 下建）`);
console.log("Next（带货流程）:");
console.log(`  1. 写脚本 → 编辑 jobs/${slug}/script.md；钩子/必提卖点/禁忌先在 project.md 定死`);
console.log(`  2. 排分镜 → 把脚本拆成 data/storyboard.json（每镜台词 + visualBrief + constraints，需 role:hook 开场）`);
console.log(`  3. 匹配素材 → 从 ${config.library} 选镜，写 data/shot-match.json（逐镜 reason + 证据帧）`);
console.log(`  4. 配音 → edge-tts 生成 data/vo/vo.wav 与 data/vo/vo-timing.json`);
console.log(`  5. 拼装 → 由 storyboard + shot-match + vo-timing 推 data/assembly-edl.json，再构建成片`);
