# 零密钥 demo · 极光保温杯 Aurora Tumbler

一条命令，产出一条**真实可播放、带字幕贴片的竖版短成片**。零 API 密钥，默认离线。

```bash
npm install
npm run demo
```

跑完打印成片路径，规格约 **1080×1920 @30fps · ~23s · 含 VO 音轨**：

```
jobs/demo/variants/douyin-vertical/renders/demo-vertical.mp4
```

> 全程无需任何 key、无需真实带货素材：素材由 `scripts/create-demo-library.mjs` 用
> PIL + ffmpeg 现场合成（画面角落烧「合成演示素材」水印），VO 是预焙好的 edge-tts 配音。

## 它真跑了什么

`npm run demo` 不走捷径，逐个真跑仓库既有的确定性脚本，串起完整事实链：

| 步 | 命令 | 产物 |
|---|---|---|
| 1 | `create-demo-library` | 合成 6 条演示素材 → `libraries/demo-aurora/raw/` |
| 2 | `ingest-library` | 归一化 mezzanine → 场景切镜 → 证据帧 + 接触表 + asset-index 骨架 |
| 3 | 套预置 labels | 把 `demo/labels/` 的标注合并进 asset-index（**见下方口径**）|
| 4 | 复制 job 模板 | `demo/job` → `jobs/demo`（含预焙 VO）|
| 5 | `captions:vo` | 由 VO 逐词时序生成字幕（不走 ASR）|
| 6 | `derive:assembly` | storyboard + VO + shot-match → 时间线真值 EDL |
| 7 | `assembly:render` | 多源静音拼接 + VO 音轨 → 拼装母版 |
| 8 | `qa:seams` | 逐缝抽帧接触表（gate 3 证据）|
| 9 | `build:variants` | 字幕 + 4 张贴片卡 → HyperFrames composition |
| 10 | `check` | hyperframes lint + validate + inspect |
| 11 | `render` | 渲染竖版成片 1080×1920@30 |

## demo 是「演示」，不是「真实使用」——两者掰开

这是全仓库的铁律：**真实带货要 Agent 逐环节判断；demo 把这些判断预置成确定性文件**，
好让「链路本身」能被一条命令验证。别把 demo 的预置当成真实工作流。

| 环节 | demo（本目录） | 真实使用 |
|---|---|---|
| 素材 | PIL+ffmpeg 合成图形，烧「合成演示素材」水印 | 你自己的真实授权带货素材 |
| 逐镜标注 labels | 预置在 `demo/labels/asset-index-labels.json` | **Agent 逐镜看 3 帧证据图**写 labels + gate1 抽查命中率 |
| 分镜 storyboard | 预置 6 句台词 + role | Agent 按节奏规范排镜，人可改 |
| 素材匹配 shot-match | 预置确定性 shotId（合成素材每条稳定切 1 镜）| **Agent 逐镜匹配 + gate2 逐张看图确认** |
| 配音 VO | 预焙 `data/vo/vo.wav`（离线）| edge-tts 现场合成或人工配音对齐 |
| 成片 QA | 生成缝点接触表但不设人工 gate | 人逐帧确认后才 approve，未看图不许 approve |

真实链路的三 gate（index-approval → match approval → final approval）在 demo 里被预置数据
短路了——demo 证明的是「脚本能把合规输入拼成合规成片」，不替代人的判断。

## 命令旗标

```bash
npm run demo              # 默认离线，用预焙 VO
npm run demo -- --live    # 改用 edge-tts 现场合成 VO（需联网，仍无需密钥）
npm run demo -- --fresh   # 强制重新合成素材库（默认缺失才合成）
npm run demo:library      # 只合成素材库，不跑管线
```

## 目录

- `demo/job/` —— job 模板（提交进 git）：`project.*`、`script.md`、`data/storyboard.json`、
  `data/shot-match.json`、`data/beats.json`、预焙 `data/vo/vo.wav` + `vo-timing.json`。
- `demo/labels/asset-index-labels.json` —— 预置逐镜标注（demo 跳过 Agent 标注这一步）。
- `demo/screenshots/` —— 8 张代表帧（下方引用），均为公开安全的合成画面。

运行时产物 `libraries/demo-aurora/`、`jobs/demo/`、`out/demo/` 整目录**不入 git**
（与真实带货库同规矩），每次 `npm run demo` 重新生成。

## 代表帧

| | | |
|---|---|---|
| ![hook](screenshots/01-hook.jpg) | ![pain](screenshots/02-pain.jpg) | ![statement + blur-pad](screenshots/03-statement-blurpad.jpg) |
| hook 钩子 + 字幕 | pain 痛点 | 卖点卡 + 横版素材 blur-pad |
| ![panel](screenshots/04-panel.jpg) | ![hero](screenshots/05-hero.jpg) | ![cta](screenshots/06-cta.jpg) |
| 要点卡 panel | 数字卡 hero（演示数据）| 行动卡 cta |
| ![seam](screenshots/07-seam-blurpad.jpg) | ![contact sheet](screenshots/08-contact-sheet.jpg) | |
| 缝点接触表（gate3 证据）| 素材库接触表（标注取景棚）| |
