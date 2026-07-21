#!/usr/bin/env node
// ============================================================
// create-demo-library.mjs · 零密钥 demo 素材库合成器（Demo 轨）
//
// 用途: 为虚构产品「极光保温杯 Aurora Tumbler」合成 6 条演示素材,
//       落到 libraries/demo-aurora/raw/(运行时目录,不入 git)。
//       陌生人不需要任何版权带货素材/API 密钥,即可跑通全链路。
//
// 口径: demo 是「演示」——素材是 PIL+ffmpeg 合成的图形,画面角落烧
//       「合成演示素材」水印,与真实带货素材(Agent 逐镜看图匹配)掰开。
//       真实使用请看 demo/README.md 的对照说明。
//
// 产物: raw/demo-aurora-r0N.mp4 × 6 + product.md + sources.json
//       每条 6s、单一连续画面(无硬切)→ ingest 场景检测恒 0 cut →
//       每条 raw 稳定切成 1 个镜头 demo-aurora-s0N(shotId 确定性,
//       供 demo/job 预置 shot-match.json 稳定引用)。
//
// 用法: node scripts/create-demo-library.mjs [--out libraries/demo-aurora]
//       [--seconds 6]
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const SLUG = "demo-aurora";
const CANVAS = { portrait: [1080, 1920], landscape: [1920, 1080] };
const OVERSCAN = 1.18; // 底图放大系数,给 ffmpeg 平移留取景余量

// ---- 6 条演示素材蓝图(1:1 对应 demo/job 的 6 个 scene)----
// orient: 竖版素材天然 cover 铺满竖版画布; 唯一一条 landscape graphic(r03)
//   触发合同的 blur-pad 派生规则,顺带演示画幅错配镜的同源模糊填充。
const CLIPS = [
  { id: "r01", orient: "portrait", motif: "hero", palette: ["#0B1220", "#123047"], accent: "#2DD4BF",
    note: "hook · 杯体轮廓 + 极光辉光开场" },
  { id: "r02", orient: "portrait", motif: "pain", palette: ["#1E222C", "#12141A"], accent: "#7C8695",
    note: "pain · 冷色暗调 · 热气逸散示意" },
  { id: "r03", orient: "landscape", motif: "cutaway", palette: ["#0B1220", "#241A3A"], accent: "#8B7CF6",
    burned: "双 层 真 空 · 12H 恒 温", note: "feature · 双层真空剖面参数字卡(烧字→blur-pad)" },
  { id: "r04", orient: "portrait", motif: "lid", palette: ["#0B1220", "#0E2440"], accent: "#3B82F6",
    note: "feature · 杯盖单手开合特写" },
  { id: "r05", orient: "portrait", motif: "cold", palette: ["#0A1A2C", "#06111C"], accent: "#78C8E6",
    note: "proof · 冰水场景 · 杯壁零结露" },
  { id: "r06", orient: "portrait", motif: "cta", palette: ["#0B1220", "#123047"], accent: "#2DD4BF",
    note: "cta · 辉光 + 向下指引收尾" },
];

// ---- PIL 底图渲染脚本(运行时写到 <out>/.build/render.py)----
// 单张静态底图: 竖向渐变 + 极光辉光 + 保温杯轮廓 + 按 motif 叠加元素。
// 动效交给 ffmpeg(平移),故底图静态即可——这也保证场景检测 0 cut。
const RENDER_PY = String.raw`
import json, sys, math
from PIL import Image, ImageDraw, ImageFont, ImageFilter

spec = json.load(open(sys.argv[1]))
W, H = spec["w"], spec["h"]
FONT = spec["font"]

def font(sz):
    try: return ImageFont.truetype(FONT, sz)
    except Exception: return ImageFont.load_default()

def hexc(s):
    s = s.lstrip("#"); return tuple(int(s[i:i+2], 16) for i in (0, 2, 4))

def lerp(a, b, t): return tuple(round(a[i] + (b[i]-a[i])*t) for i in range(3))

def gradient(top, bot):
    base = Image.new("RGB", (W, H))
    px = base.load()
    for y in range(H):
        c = lerp(top, bot, y/max(1, H-1))
        for x in range(W): px[x, y] = c
    return base

def glow(img, cx, cy, rx, ry, color, alpha):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.ellipse([cx-rx, cy-ry, cx+rx, cy+ry], fill=color + (alpha,))
    layer = layer.filter(ImageFilter.GaussianBlur(min(W, H)//8))
    img.alpha_composite(layer)

def rrect(d, box, r, **kw): d.rounded_rectangle(box, radius=r, **kw)

def draw_watermark_only(out):
    # 独立水印 PNG(带 alpha),ffmpeg 固定叠在成片角落,不随平移移动
    pad, fs = 18, 30
    f = font(fs)
    txt = "合成演示素材"
    tmp = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
    tb = tmp.textbbox((0, 0), txt, font=f)
    tw, th = tb[2]-tb[0], tb[3]-tb[1]
    im = Image.new("RGBA", (tw+pad*2, th+pad*2), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    rrect(d, [0, 0, im.width-1, im.height-1], 14, fill=(8, 12, 20, 150))
    d.text((pad, pad-tb[1]), txt, fill=(210, 224, 240, 235), font=f)
    im.save(out); return

if spec.get("watermark"):
    draw_watermark_only(spec["out"]); sys.exit(0)

top, bot = hexc(spec["palette"][0]), hexc(spec["palette"][1])
accent = hexc(spec["accent"])
img = gradient(top, bot).convert("RGBA")

# 极光辉光带(高级感的性冷淡辉光,低饱和大模糊)
glow(img, int(W*0.5), int(H*0.34), int(W*0.55), int(H*0.22), accent, 120)
glow(img, int(W*0.72), int(H*0.62), int(W*0.30), int(H*0.16), accent, 70)

d = ImageDraw.Draw(img)
motif = spec["motif"]
cx = W // 2

# ---- 保温杯轮廓(轻微锥形杯体 + 磁吸杯盖 + 高光条)----
def tumbler(cx, cy, bw, bh, tint):
    lid_h = int(bh*0.16)
    body_top = cy - bh//2 + lid_h
    # 杯体(上宽下略窄的锥形)
    tw = int(bw*0.86)
    d.polygon([(cx-bw//2, body_top), (cx+bw//2, body_top),
               (cx+tw//2, cy+bh//2), (cx-tw//2, cy+bh//2)], fill=tint+(255,))
    rrect(d, [cx-bw//2, body_top-18, cx+bw//2, body_top+22], 20, fill=tint+(255,))
    # 杯盖
    lid = lerp(tint, (245, 248, 252), 0.35)
    rrect(d, [cx-int(bw*0.40), cy-bh//2, cx+int(bw*0.40), body_top+6], 26, fill=lid+(255,))
    # 高光条
    hl = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(hl).rounded_rectangle(
        [cx-int(bw*0.22), body_top+20, cx-int(bw*0.10), cy+bh//2-30], 12,
        fill=(255, 255, 255, 60))
    img.alpha_composite(hl.filter(ImageFilter.GaussianBlur(6)))

if motif in ("hero", "pain", "cold", "cta", "lid"):
    body_tint = lerp(accent, (232, 238, 246), 0.55 if motif != "pain" else 0.15)
    tumbler(cx, int(H*0.52), int(W*0.40), int(H*0.50), body_tint)

if motif == "pain":
    # 热气逸散: 三条上升波浪线
    for k, off in enumerate((-70, 0, 70)):
        pts = [(cx+off+int(28*math.sin(y/34.0+k)), y) for y in range(int(H*0.14), int(H*0.30), 6)]
        d.line(pts, fill=(200, 150, 120, 180), width=6, joint="curve")

if motif == "cold":
    # 杯壁零结露: 水珠圆点 + 斜杠(表示"不出汗")
    for (dx, dy) in ((-30, -40), (36, 10), (-10, 60), (52, -46)):
        px, py = cx+int(W*0.24)+dx, int(H*0.5)+dy
        d.ellipse([px-13, py-16, px+13, py+16], outline=(150, 210, 235, 210), width=4)
        d.line([px-13, py+16, px+13, py-16], fill=(150, 210, 235, 210), width=4)

if motif == "cta":
    for i, yy in enumerate((0.74, 0.80, 0.86)):
        y = int(H*yy); a = 235 - i*55
        d.line([(cx-46, y), (cx, y+34), (cx+46, y)], fill=accent+(a,), width=12, joint="curve")

if motif == "lid":
    # 杯盖开合指引: 顶部弧线箭头
    d.arc([cx-120, int(H*0.20), cx+120, int(H*0.34)], 200, 340, fill=accent+(230,), width=10)
    d.polygon([(cx+118, int(H*0.24)), (cx+150, int(H*0.245)), (cx+120, int(H*0.275))], fill=accent+(230,))

if motif == "cutaway":
    # 双层真空剖面: 两圈同心轮廓 + 中间"真空"间隙刻度
    bw, bh = int(W*0.20), int(H*0.62)
    cyy = int(H*0.44)
    for pad, col in ((0, accent), (16, (232, 238, 246))):
        rrect(d, [cx-bw//2+pad, cyy-bh//2+pad, cx+bw//2-pad, cyy+bh//2-pad], 30,
              outline=col+(235,), width=8)
    for ty in range(cyy-bh//2+40, cyy+bh//2-40, 46):
        d.line([(cx-bw//2+2, ty), (cx-bw//2+14, ty)], fill=(232, 238, 246, 160), width=3)
    if spec.get("burned"):
        f = font(64)
        tb = d.textbbox((0, 0), spec["burned"], font=f)
        d.text(((W-(tb[2]-tb[0]))//2, int(H*0.82)), spec["burned"],
               fill=(236, 242, 250, 245), font=f)

img.convert("RGB").save(spec["out"], quality=94)
`;

function sh(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")}\n exit=${r.status}\n${(r.stderr || "").slice(-1500)}`);
  }
  return r;
}

function parseArgs(argv = process.argv.slice(2)) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (!t.startsWith("--")) { a._.push(t); continue; }
    const k = t.slice(2), n = argv[i + 1];
    if (n === undefined || n.startsWith("--")) a[k] = true; else { a[k] = n; i += 1; }
  }
  return a;
}

function pickFont() {
  const cands = [
    "/System/Library/Fonts/STHeiti Light.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/Library/Fonts/Arial Unicode.ttf",
    "/System/Library/Fonts/Supplemental/Songti.ttc",
  ];
  const f = cands.find((p) => fs.existsSync(p));
  if (!f) throw new Error(`找不到中文字体,候选: ${cands.join(", ")}`);
  return f;
}

function renderBase(pyFile, spec, tmpDir) {
  const specPath = path.join(tmpDir, `${spec.name || "spec"}.json`);
  fs.writeFileSync(specPath, JSON.stringify(spec));
  sh("python3", [pyFile, specPath]);
}

// 单张底图 + ffmpeg 平移取景 → 6s mp4; 平移使相邻帧微差,画面"活"但场景分 <0.3(0 cut)。
// 无音轨(测 ingest 的"源无音轨不许炸"路径); 水印 PNG 固定叠角落不随平移。
function encodeClip(baseImg, wmImg, w, h, seconds, out) {
  const xExpr = `(in_w-${w})*(0.5+0.42*sin(t*0.9))`;
  const yExpr = `(in_h-${h})*(0.5+0.28*sin(t*0.7+1))`;
  const filter =
    `[0:v]crop=${w}:${h}:'${xExpr}':'${yExpr}'[bg];` +
    `[bg][1:v]overlay=W-w-24:H-h-24,format=yuv420p[v]`;
  sh("ffmpeg", [
    "-y", "-hide_banner", "-loglevel", "error",
    "-loop", "1", "-t", String(seconds), "-i", baseImg,
    "-i", wmImg,
    "-filter_complex", filter,
    "-map", "[v]", "-r", "30",
    "-c:v", "libx264", "-profile:v", "high", "-crf", "18",
    "-pix_fmt", "yuv420p", "-g", "60", "-keyint_min", "60", "-sc_threshold", "0",
    "-movflags", "+faststart", out,
  ]);
}

function writeProductDocs(outDir) {
  const product = `# 极光保温杯 Aurora Tumbler（虚构演示产品）

- slug: \`${SLUG}\`
- 品牌 / Brand: **Aurora（虚构）**
- 品类 / Category: 家居生活 · 保温杯（demo）
- 采集日期 / Captured: 合成生成，无真实来源

> ⚠️ 本产品与素材均为 **PIL + ffmpeg 合成的演示物料**，仅用于零密钥跑通带货管线。
> 画面角落烧「合成演示素材」水印。真实带货请替换为自己的产品与授权素材。

## 核心卖点 (Key selling points，演示口径)
- 双层真空隔热：热水焖一天仍烫手，冰水六小时杯壁零结露。
- 磁吸杯盖：单手一按即开，倾倒不洒。
- 550ml 容量，随身通勤/差旅一杯搞定。

## 不可变特征 (剪辑一致性锚点)
- 外形：锥形杯体 + 顶部磁吸杯盖 + 侧壁高光。
- 演示配色：深海军蓝渐变 + 极光辉光（青/紫）。

## 合规
- 全部素材本地合成，无版权、无真实品牌、无 API 依赖。
- 与 \`libraries/\` 其他真实素材库同构，仅内容为合成图形。
`;
  fs.writeFileSync(path.join(outDir, "product.md"), product);

  const sources = {
    product: "极光保温杯 Aurora Tumbler（虚构演示产品）",
    slug: SLUG,
    brand: "Aurora（虚构）",
    category: "demo-home-tumbler",
    usage_note: "PIL+ffmpeg 本地合成的演示物料，无版权、无真实来源、不再分发",
    captured_date: "synthetic",
    source_method: "scripts/create-demo-library.mjs 合成生成（每条单一连续画面，角落烧合成演示素材水印）",
    totals: { clip_count: CLIPS.length },
    downloaded_clips: CLIPS.map((c) => ({
      file: `raw/${SLUG}-${c.id}.mp4`,
      url: "synthetic://demo-aurora",
      title: `Aurora Tumbler 演示素材 ${c.id}（${c.note}）`,
      channel: "synthetic (create-demo-library.mjs)",
      orientation: c.orient,
      type: "synthetic demo footage",
    })),
  };
  fs.writeFileSync(path.join(outDir, "sources.json"), `${JSON.stringify(sources, null, 2)}\n`);
}

function main() {
  const t0 = Date.now();
  const args = parseArgs();
  const outDir = path.resolve(args.out || path.join("libraries", SLUG));
  const seconds = Number(args.seconds || 6);
  if (!(seconds >= 4 && seconds <= 10)) throw new Error(`--seconds 需在 [4,10]，收到 ${args.seconds}`);

  const rawDir = path.join(outDir, "raw");
  const buildDir = path.join(outDir, ".build");
  fs.rmSync(rawDir, { recursive: true, force: true });
  fs.rmSync(buildDir, { recursive: true, force: true });
  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(buildDir, { recursive: true });

  const font = pickFont();
  const pyFile = path.join(buildDir, "render.py");
  fs.writeFileSync(pyFile, RENDER_PY);

  // 水印 PNG(一次)
  const wmPng = path.join(buildDir, "watermark.png");
  renderBase(pyFile, { watermark: true, out: wmPng, w: 10, h: 10, font, name: "wm" }, buildDir);

  console.log(`[demo-lib] 合成 ${CLIPS.length} 条素材 → ${path.relative(process.cwd(), outDir)} · ${seconds}s/条`);
  for (const clip of CLIPS) {
    const [w, h] = CANVAS[clip.orient];
    const bw = Math.round(w * OVERSCAN);
    const bh = Math.round(h * OVERSCAN);
    const basePng = path.join(buildDir, `${clip.id}.png`);
    renderBase(pyFile, {
      out: basePng, w: bw, h: bh, font,
      motif: clip.motif, palette: clip.palette, accent: clip.accent,
      burned: clip.burned || null, name: clip.id,
    }, buildDir);
    const rawFile = path.join(rawDir, `${SLUG}-${clip.id}.mp4`);
    encodeClip(basePng, wmPng, w, h, seconds, rawFile);
    console.log(`  + ${SLUG}-${clip.id}.mp4  ${w}x${h}  ${clip.motif.padEnd(8)} ${clip.note}`);
  }

  writeProductDocs(outDir);
  fs.rmSync(buildDir, { recursive: true, force: true });

  const elapsed = Math.round((Date.now() - t0) / 100) / 10;
  console.log(`[demo-lib] 完成 ${elapsed}s · raw=${CLIPS.length} · product.md + sources.json 已写`);
  console.log(`DEMO_LIB_SUMMARY ${JSON.stringify({ library: SLUG, clips: CLIPS.length, seconds, elapsedSec: elapsed })}`);
}

try {
  main();
} catch (e) {
  console.error(`\n[demo-lib] ERROR: ${e.message}`);
  process.exit(1);
}
