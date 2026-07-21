// ============================================================
// ingest-contact-sheet.mjs · 标注用接触表
// 每页最多 12 镜 × 3 帧网格，镜头下方 shotId 文字标签（pillow 画字）
// pillow 已装（禁止重装）；python 脚本内嵌，不落独立 .py，守住 ingest-*.mjs 文件区
// ============================================================
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SHOTS_PER_PAGE = 12;
const COLS = 3;

// 内嵌 pillow 渲染器：读 spec JSON（argv[1]），逐页合成
const PY = String.raw`
import json, sys, os
from PIL import Image, ImageDraw, ImageFont

COLS = 3
CELL = 300            # 单帧格边长（正方形，contain letterbox）
GAP = 10
LABEL_H = 34
PAD = 28
HEADER_H = 54
BG = (17, 20, 24)
CELL_BG = (28, 33, 39)
ID_FG = (255, 255, 255)
META_FG = (154, 160, 166)
HEADER_FG = (154, 160, 166)
LINE = (44, 50, 58)

FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/System/Library/Fonts/SFNS.ttf",
    "/Library/Fonts/Arial.ttf",
]

def load_font(size):
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()

F_ID = load_font(19)
F_META = load_font(14)
F_HEAD = load_font(16)

def text_w(draw, s, font):
    b = draw.textbbox((0, 0), s, font=font)
    return b[2] - b[0]

def fit(img, box):
    im = img.copy()
    im.thumbnail((box, box), Image.LANCZOS)
    canvas = Image.new("RGB", (box, box), CELL_BG)
    canvas.paste(im, ((box - im.width) // 2, (box - im.height) // 2))
    return canvas

def render_page(page, header):
    shots = page["shots"]
    row_w = COLS * CELL + (COLS - 1) * GAP
    row_h = CELL + LABEL_H
    W = PAD * 2 + row_w
    H = PAD * 2 + HEADER_H + len(shots) * (row_h + GAP)
    sheet = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(sheet)
    d.text((PAD, PAD - 4), header, font=F_HEAD, fill=HEADER_FG)
    d.line([(PAD, PAD + HEADER_H - 12), (W - PAD, PAD + HEADER_H - 12)], fill=LINE, width=1)

    y0 = PAD + HEADER_H
    for r, shot in enumerate(shots):
        ry = y0 + r * (row_h + GAP)
        for c, fp in enumerate(shot["frames"][:COLS]):
            cx = PAD + c * (CELL + GAP)
            try:
                thumb = fit(Image.open(fp).convert("RGB"), CELL)
            except Exception:
                thumb = Image.new("RGB", (CELL, CELL), CELL_BG)
            sheet.paste(thumb, (cx, ry))
        # 镜头标签：shotId + 元信息，居中于整行下方
        ly = ry + CELL + 6
        sid = shot["id"]
        d.text((PAD, ly), sid, font=F_ID, fill=ID_FG)
        meta = shot.get("meta", "")
        mw = text_w(d, meta, F_META)
        d.text((PAD + row_w - mw, ly + 3), meta, font=F_META, fill=META_FG)
    return sheet

def main():
    spec = json.load(open(sys.argv[1]))
    lib = spec["library"]
    pages = spec["pages"]
    total = len(pages)
    for pg in pages:
        header = "%s · contact sheet %d/%d · scene>%.2f · %d shots" % (
            lib, pg["index"], total, spec["threshold"], spec["shotCount"])
        img = render_page(pg, header)
        img.save(pg["out"], quality=90)
        print(pg["out"])

main()
`;

// shots: [{ shotId, durationSec, resolution, orientation, evidenceFrames:[abs...] }]
export function buildContactSheets(indexDir, library, threshold, shots) {
  if (shots.length === 0) return [];
  const pages = [];
  const totalPages = Math.ceil(shots.length / SHOTS_PER_PAGE);
  for (let p = 0; p < totalPages; p += 1) {
    const slice = shots.slice(p * SHOTS_PER_PAGE, (p + 1) * SHOTS_PER_PAGE);
    const idx = String(p + 1).padStart(2, "0");
    const out = path.join(indexDir, `contact-sheet-${idx}.jpg`);
    pages.push({
      index: p + 1,
      out,
      shots: slice.map((s) => ({
        id: s.shotId,
        meta: `${s.durationSec.toFixed(2)}s · ${s.resolution} · ${s.orientation}`,
        frames: s.evidenceFrames
      }))
    });
  }
  const spec = { library, threshold, shotCount: shots.length, pages };
  const specPath = path.join(os.tmpdir(), `ingest-cs-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(specPath, JSON.stringify(spec));
  try {
    const r = spawnSync("python3", ["-c", PY, specPath], { encoding: "utf8", maxBuffer: 1 << 24 });
    if (r.status !== 0) {
      throw new Error(`contact-sheet python failed:\n${r.stderr || r.stdout}`);
    }
  } finally {
    fs.rmSync(specPath, { force: true });
  }
  return pages.map((pg) => pg.out);
}
