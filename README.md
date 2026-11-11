# Commerce Video Edit Automation · 带货视频批量剪辑工厂

> 50 天 50 个 AI 落地应用挑战 · **Day 04**

**一句话定位**：把「一份脚本 + 一堆产品素材」变成一批**逐镜可追溯、逐帧可复核**的竖版带货成片。台词是时间主轴，Agent 逐镜看图匹配画面，脚本做确定性拼装、字幕、贴片卡与多画幅派生。

这一代从 Day 03 的口播成片工厂 [`talking-head-factory-automation-day03`](https://github.com/scotti1i/talking-head-factory-automation-day03) 改造而来：把「一次口播原片 → 精剪」的单源链路，换成「脚本 × 产品素材库 → 逐镜匹配 → 拼装」的多源带货链路。同一套纪律（JSON 是内容真值、不看证据不许 approve、逐帧 QA、批量隔离）延续，工序换成带货的。

```bash
npm install && npm run demo
```

零密钥、默认离线，一条命令产出一条真实可播放的竖版带货成片（合成素材，不含任何品牌资产）。

渲染后可按 [中文成片验收指南](https://sctcamp.com/posts/tiktok-product-video-render-quality-checks) · [English render QA guide](https://sctcamp.com/en/posts/tiktok-product-video-render-quality-checks) 核对成片规格与剪辑缝点。

---

## 核心特性

- **台词驱动时间轴**：镜头时长 = 该句 VO 时长，不反过来迁就素材。storyboard 排 role（hook / pain / feature / proof / price / cta），VO 逐词时间是拼装 EDL 的唯一时间真值。
- **三层架构，库 × job 解耦**：`libraries/<product>/`（一个产品建一次库）→ `jobs/<slug>/`（单条成片全部状态）→ `batches/<batch>/`（脚本 × 素材库矩阵）。job 只通过 shotId 引用素材，并发时多 job 只读同一库、各写各目录。
- **逐帧证据 QA 门禁**：素材标注抽查、逐镜匹配、缝点、成片，四道 gate 顺序不可跳，每道都要看图才能 approve——JSON 是内容真值，未看证据不许过。
- **blur-pad 画幅适配**：横版官方素材填竖版画布时，画面信息不可裁的镜头（烧字 / 图形 / 产品静展）用**同源模糊放大**填充，禁纯色 / 黑边 pad，禁 freeze 帧硬撑。
- **词级 TTS 字幕**：edge-tts 逐词时间戳生成字幕，文本逐字来自 `script.md`、时间来自 VO，**不经过 ASR**；产品名 / 英文术语全片统一。
- **批量隔离**：runner 只推进 `status`，单 job 失败不中断批次，并发跑完 `git status` 不得交叉污染。
- **一鱼多吃**：竖版 1080×1920 主交付，横版走同一 EDL 重排（不硬裁）、Shorts 从竖版母版 stream copy。

---

## 快速开始

```bash
npm install       # 唯一运行时依赖 hyperframes（渲染引擎）
npm run demo      # 零密钥全链路 demo，产出一条真实竖版成片
```

跑完打印成片路径，规格约 **1080×1920 @30fps · ~23s · 含 VO 音轨**：

```
jobs/demo/variants/douyin-vertical/renders/demo-vertical.mp4
```

`npm run demo` **不走捷径**：它逐个真跑仓库既有的确定性脚本（合成素材库 → ingest 归一化切镜 → 套预置标注 → captions:vo → derive:assembly → assembly:render → qa:seams → build:variants → check → 渲染）。素材由 `scripts/create-demo-library.mjs` 用 PIL + ffmpeg 现场合成（画面角落烧「合成演示素材」水印），VO 是预焙的 edge-tts 配音。

依赖：`ffmpeg` / `ffprobe` / `python3` + `PIL`（Pillow）+ `node ≥ 22`。`--live` 旗标改用 edge-tts 现场合成 VO（需联网，仍无需密钥）。

演示代表帧（均为公开安全的合成画面）：

| | | |
|---|---|---|
| ![hook](demo/screenshots/01-hook.jpg) | ![pain](demo/screenshots/02-pain.jpg) | ![statement + blur-pad](demo/screenshots/03-statement-blurpad.jpg) |
| hook 钩子 + 字幕 | pain 痛点 | 卖点卡 + 横版素材 blur-pad |
| ![panel](demo/screenshots/04-panel.jpg) | ![hero](demo/screenshots/05-hero.jpg) | ![cta](demo/screenshots/06-cta.jpg) |
| 要点卡 panel | 数字卡 hero（演示数据）| 行动卡 cta |
| ![seam](demo/screenshots/07-seam-blurpad.jpg) | ![contact sheet](demo/screenshots/08-contact-sheet.jpg) | |
| 缝点接触表（gate3 证据）| 素材库接触表（标注取景棚）| |

---

## demo 与真实使用的边界

这是全仓库的铁律：**真实带货要 Agent 逐环节判断；demo 把这些判断预置成确定性文件**，好让「链路本身」能被一条命令验证。别把 demo 的预置当成真实工作流。

**demo 演示的是能力全集（含贴片卡的卖点 / 价格 / CTA 卡）**；真实带货 job 默认走 **UGC 纯大字幕**（字幕当主角、零贴片卡），品味事实源见 [`docs/pacing-commerce.md`](docs/pacing-commerce.md)。两者刻意分叉——demo 证明「卡片体系可用」，真实产线的默认取向是「糙而真」的大字幕。

| 环节 | demo（零密钥） | 真实使用 |
|---|---|---|
| 素材 | PIL+ffmpeg 合成图形，烧「合成演示素材」水印 | 你自己的**真实授权**带货素材 |
| 逐镜标注 labels | 预置在 `demo/labels/` | **Agent 逐镜看 3 帧证据图**写 labels + gate1 抽查命中率 |
| 分镜 storyboard | 预置台词 + role | Agent 按节奏规范排镜，人可改 |
| 素材匹配 shot-match | 预置确定性 shotId | **Agent 逐镜匹配 + gate2 逐张看图确认** |
| 配音 VO | 预焙离线 wav（edge-tts 零密钥） | edge-tts 现场合成 / ElevenLabs 高质量 / 人工配音对齐 |
| 字幕 / 贴片 | 演示**贴片卡全能力**（卖点 / 要点 / 数字 / 行动卡） | 真实带货 job 默认零卡、**UGC 纯大字幕** |
| 成片 QA | 生成接触表但不设人工 gate | 人逐帧确认后才 approve，未看图不许 approve |

真实链路要跑起来需要：**Claude Code / Agent 环境**（承担标注、排镜、逐镜匹配、逐帧 QA 这些判断类工序）、**edge-tts 联网**（合成 VO，无需密钥）、**自备真实授权素材**（仓库不含任何品牌素材）。demo 证明的是「脚本能把合规输入拼成合规成片」，不替代人的判断——完整对照见 [`demo/README.md`](demo/README.md)。

---

## 完整工作流

三层架构（合同见 [`docs/data-contract-commerce.md`](docs/data-contract-commerce.md)，节奏见 [`docs/pacing-commerce.md`](docs/pacing-commerce.md)）：

```
libraries/<product>/   素材库：一个产品建一次，N 个 job 复用（不入 git）
jobs/<slug>/           单条成片：脚本 → 成片的全部状态
batches/<batch>/       批量：脚本 × 素材库矩阵的执行清单
```

日常入口是 `commerce-video-edit` Skill（[`skills/commerce-video-edit/SKILL.md`](skills/commerce-video-edit/SKILL.md)）：Skill 做语义判断，仓库脚本做确定性执行。命令表：

| 阶段 | 命令 | 产物 / gate |
|---|---|---|
| 建库 | `npm run ingest -- --library libraries/<product>` | mezzanine 归一化 → shots 切镜 → 3 帧证据 + asset-index 骨架 |
| 标注 | *（Agent 逐镜看图写 `index/asset-index.json`）* | **gate1** `qa/index-approval.json` |
| 建 job | `npm run new -- <slug>` | `project.md` / `project.json` / `script.md` |
| 分镜 | `npm run storyboard:validate -- --job jobs/<slug>` | `data/storyboard.json` |
| 匹配 | `npm run match:validate -- --job jobs/<slug>` | `data/shot-match.json` + **gate2** `qa/match/approval.json` |
| 配音 | `npm run vo:build -- --job jobs/<slug>` | `data/vo/vo.wav` + `vo-timing.json` |
| 字幕 | `npm run captions:vo -- --job jobs/<slug>` | `data/captions.json`（词级，不走 ASR）|
| 拼装 | `npm run derive:assembly && npm run assembly:render -- --job jobs/<slug>` | `data/assembly-edl.json` + 拼装母版 |
| 缝点 | `npm run qa:seams && npm run qa:seams:approve -- --job jobs/<slug>` | **gate3** `qa/seams/approval.json` |
| 贴片 | *（Agent 排卖点 / 价格 / CTA 卡）* | `data/beats.json` |
| 合成 | `npm run build:variants && npm run check:variants -- --job jobs/<slug>` | 竖 / 横版 composition |
| 渲染 | `npm run render:variants -- --job jobs/<slug>` | 成片 MP4 + **gate4** `qa/approval.json` |
| 交付 | `npm run deliver:variants -- --job jobs/<slug>` | 交付目录（不删用户封面）|
| 批量 | `npm run batch -- --batch batches/<batch>` | 隔离并发，只推进 `status` |
| 自检 | `npm run status -- --job jobs/<slug>` | 逐工序 ✓/✗ 清单 |

分步说明见 [`docs/workflow.md`](docs/workflow.md)，多画幅见 [`docs/multi-format.md`](docs/multi-format.md)，逐项验收见 [`docs/qa-checklist.md`](docs/qa-checklist.md)。

---

## 数据合同与 QA 门禁摘要

- **事实源唯一**：生成的 HTML / MP4 / 截图都不是编辑输入。JSON 是内容真值，不看证据不许 approve。
- **可追溯**：成片任一秒 → EDL 段 → shot-match `reason` → asset-index 标注 → `sources.json` 来源 URL，全链路可回溯。
- **四道 gate 顺序不可跳**：标注抽查（≥20%，命中率 <90% 全库重标）→ 逐镜匹配（逐张看图）→ 缝点（逐条看接触表）→ 成片（抽帧 + 完整播放）。
- **匹配硬约束**：每镜有 `reason` + 落 evidence 帧；`quality: poor` 与 `usableRange` 外禁选；同一素材复用 ≤2 次且不相邻；素材不足写 `shotId: null` 报缺口，不硬凑。
- **文案红线**：功效只来自 `product.md` 有官方来源的卖点；价格只用官方标价 + 来源渠道；广告法极限词禁入；禁「原价现价 / 五折」微商话术。
- **画面红线**：`hasBurnedText` 镜头不进 hook / price；横版必须真实填满 16:9，pillarbox 即 QA 失败；blur-pad 填充必须同源。

---

## 真实验证摘要

用**真实产品官网公开素材**跑通，交付 **4 条 EN 竖版带货成片**。产物与 QA 证据在仓库外的 `jobs/` / `libraries/`（版权原因不入 git，见「边界」）；脱敏后的文本 / JSON 证据副本入 [`evidence/`](evidence/)，两次内容返工的完整叙事见 [`evidence/rework-log.md`](evidence/rework-log.md)。

- **2 个真实产品素材库**，全部官方自托管公开直链、无鉴权：
  - `dyson-airwrap` —— Dyson 官方 DAM（`dyson.com/content/dam/dyson/video/`）7 条影片切 187 镜。
  - `insta360-x4` —— 影石 Insta360 官方 CDN（`media.insta360.com/static/`）11 条影片切 82 镜；EN 返工从英文版产品页追加 8 条影片（→ 19 条）补 12 个 EN/干净新镜替换中文烧字镜 → **94 镜**。
- **4 条 EN 竖版成片**（1080×1920 @ 30fps · H.264 + AAC 48k 立体声）：`dyson-heat-pain` 24.45s · `dyson-id-tech` 21.72s · `x4-adventure-proof` 22.52s · `x4-invisible-pov` 23.65s，均含 hook + cta，落 EN 目标带（24–30s）。
- **配音双引擎**：`vo-build` 薄封装 **edge-tts（零密钥、默认离线）/ ElevenLabs（高质量）** 双引擎；4 条 EN 成片用 **ElevenLabs `Laura` 英文原声（`eleven_multilingual_v2`，speed 1.1x）**，key 只从环境变量注入、不落盘不转发。
- **双语字幕能力**：词级 TTS 字幕（不走 ASR，文本逐字来自 `script.md`）中英通用；EN 走 `maxChars 28` + 按词边界断行不切词、价格数字 `emph` 上主题 accent 色。
- **UGC 大字幕风格**：真实带货 job 默认零贴片卡、字幕当主角——大（≈72px、字重 800、苹果系无衬线）、稳（中下 68–75% 安全区、跟 VO 句边界瞬显瞬隐）、清（白字重描边 + 软暗影，不做字幕条/底衬）。品味事实源见 [`docs/pacing-commerce.md`](docs/pacing-commerce.md)。
- **2×2 批量验收**（[`batches/acceptance-2x2/`](batches/acceptance-2x2/batch.json)）：4 job × 2 库，`concurrency: 2`，跑 vo → captions → derive → assembly → seams 全部 `done`、`failed: 0`，各 job 产物 / 日志隔离在自己目录。
- **四道 gate 逐帧通过**：gate1 标注抽查两库 hitRate 1.0；gate2 逐镜匹配（`x4-invisible-pov` 为 EN 换镜重跑 round 3、逐张核英文烧字一致）；gate3 缝点逐条复核（`dyson-heat-pain` s7 上轮 cover 裁产品出画 → blur-pad 同源修复）；gate4 成片抽帧逐张过。**门禁抓出的问题清单**（品牌卡撞字幕、中文烧字堆叠、EN 换镜）见 [`evidence/rework-log.md`](evidence/rework-log.md)。

---

## 边界与已知限制

- **中文烧字残留 1 处（记名）**：`x4-invisible-pov` s2 选段自带中文 promo 烧字（「7200万像素 / 手势控制」），与英文成片并置观感割裂——库内无够长的合规干净 360/隐形杆语义替代，按合同「无更优候选则保留 + `openIssues`」记名保留。**素材库缺口已记名**，待补干净英文/无字素材后重匹配（详见 [`evidence/rework-log.md`](evidence/rework-log.md)）。
- **横版能力已具备，EN 版未渲**：`build:variants` 已能从同一 EDL 派生 `youtube-horizontal`（1920×1080，非硬裁），但 EN 版横版尚未渲染 / 终审；交付重心是抖音竖版，横版作为同链路一等派生逐步补。
- **完整播放待人工**：4 条 EN 成片成片 gate 均 `frames_approved_playback_pending`（`fullPlayback: false`）——抽帧逐张过，整片连播待用户亲验，未标 `publish_ready`。
- **ElevenLabs 免费档限制**：EN 用 `Laura` 英文原声无碍；但 ElevenLabs **免费档不能用原生中文 library voice**——未来中文成片走高质量引擎需付费档，否则回退 edge-tts 零密钥。
- **字幕对比为 advisory**：竖屏大字字幕的 WCAG 对比目前作为设计建议项，未在渲染管线强制阻断——高对比是默认，但极端主题 / 素材下需人工复核。
- **素材版权边界**：**本仓库不含任何品牌素材**。`libraries/` 与 `jobs/` 整目录不入 git（见 `.gitignore`）；`sources.json` 只登记来源 URL / 用途边界（「仅本地管线验证，版权归品牌，不入 git 不再分发」）；公开的视觉 evidence 需脱敏版权帧。demo 用的是零版权的合成素材。

---

## 架构

```mermaid
flowchart TD
  subgraph L["libraries/product · 建一次复用 N 次"]
    RAW[raw 原始素材] --> MEZ[mezzanine 归一化] --> SHOTS[shots 切镜]
    SHOTS --> IDX[asset-index 标注]
    IDX -.gate1.-> IDXA[index-approval]
  end

  subgraph J["jobs/slug · 单条成片"]
    SCRIPT[script.md] --> SB[storyboard]
    SB --> MATCH[shot-match]
    IDX --> MATCH
    MATCH -.gate2.-> MATCHA[match approval]
    SCRIPT --> VO[vo edge-tts 词级]
    VO --> CAP[captions]
    MATCH --> EDL[assembly-edl VO 驱动]
    VO --> EDL
    EDL --> ASM[拼装母版]
    ASM -.gate3.-> SEAM[seam approval]
    EDL --> BUILD[build:variants]
    CAP --> BUILD
    BEATS[beats 贴片卡] --> BUILD
    BUILD --> VERT[竖版 1080x1920]
    BUILD --> HORZ[横版 1920x1080 同 EDL 重排]
    VERT -.gate4.-> FINAL[final approval]
  end

  subgraph B["batches/batch · 隔离并发"]
    RUN[runner 只推进 status] --> J
  end
```

---

## License

[MIT](LICENSE) © Scott。第三方组件见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。
