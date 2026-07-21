---
name: commerce-video-edit
description: "End-to-end batch commerce (short-form sell-side) video editing: build a reusable product asset library, annotate every shot against 3-frame evidence, plan a script-driven storyboard, match each line to a shot with viewed evidence, synthesize word-level TTS voiceover, derive a VO-driven multi-source assembly EDL, blur-pad any aspect-ratio mismatch, seam-QA every cut, add restrained sell-point/price/CTA beats, derive vertical + horizontal variants from one EDL, and run batches of jobs in isolation. Use when the user asks to 做带货视频、批量带货成片、给某产品配一条抖音竖版、脚本配素材出片、素材库建库标注、跑带货批量, or to review the status of that workflow. This is the only active entrypoint; do not route to talking-head or brandkit generators."
---

# Commerce video edit

把「脚本 + 一堆产品素材」变成可复核、可复现、可批量的竖版带货成片。台词是时间主轴；语义判断靠 Agent，确定性执行靠仓库脚本。

## 事实源与权威

动手前必读：仓库根的 `AGENTS.md`、`docs/data-contract-commerce.md`、`docs/pacing-commerce.md`，以及该 job 的 `project.md`。JSON 是内容真值，生成的 HTML/MP4/截图是渲染真值，都不是编辑输入——不要手改生成的 HTML。

命令都在仓库根目录跑（含本 skill 的那个 checkout）。素材库和 job 严格分层：job 只通过 `data/shot-match.json` 的 shotId 引用素材，绝不直接引 `libraries/<product>/raw/` 原始路径。

不要使用：口播 recut / brandkit 引擎 / 逐产品硬编码 builder / 纯静音检测的自动 EDL 作为主工作流。

## 不可跳的门禁

1. **三 gate 顺序不可跳**：`index-approval`（标注抽查）→ `match approval`（逐镜匹配）→ `final approval`（成片）。中间还有缝点 gate（`qa/seams/approval.json`）。未看证据不许 approve。
2. **每镜匹配必须有 `reason` + 落 evidence 帧**（`qa/match/<sceneId>.jpg`）。逐张看「画面是否支撑台词」后才写 approval，与口播 cut QA 同纪律。
3. **字幕逐字来自 `script.md`，时间轴来自 VO，不经过 ASR**。视频段一律静音，音轨 = VO（+ 可选 BGM）。
4. **主题只从 `themes/registry.json` 选**，不逐 job 手搓配色。
5. **竖版 1080×1920 30fps 主交付；横版走同一 EDL 重排**，不硬裁、不 pillarbox。最终 MP4 抽帧发现左右黑边即 QA 失败。
6. **blur-pad 的填充必须来自素材本身**（同源模糊放大），禁纯色/黑边 pad。
7. **功效表述只能来自 `product.md` 里有官方来源的卖点**；价格只用官方标价；广告法极限词（最/第一/顶级/绝对/根治/百分百…）禁入。
8. **素材不足报缺口**（`shotId: null`），不硬凑不相关画面；缺口清单是给人的决策点，不是失败。
9. 渲染 / 批量前先 `df -h`，可用空间 ≥ 50G。
10. `libraries/` 整目录不入 git；evidence 公开前脱敏版权帧。

## 工作流

### 1. 建或复用产品素材库

一个产品建一次库，N 个 job 复用。新产品：把授权原始素材放进 `libraries/<product>/raw/`，写 `product.md`（全名、卖点、不可变特征、官方价、人群、官方来源）与 `sources.json`（每条素材的 url/标题/日期/用途边界）。然后归一化 + 切镜 + 出证据帧：

```bash
npm run ingest -- --library libraries/<product>
```

产物：`mezzanine/` 归一化中间格式、`shots/` 切镜、`index/asset-index.json` 骨架、`index/frames/` 每镜 3 帧证据、接触表。

### 2. 逐镜标注 + gate 1

对 `asset-index.json` 每条，**逐镜看 `index/frames/` 的 3 帧证据图**写 `labels`（content/productVisible/shotType/motion/sceneTags/quality/hasBurnedText/hasSpeech）与 `usableRange`（去掉转场残帧/黑帧）。`quality: poor` 不参与匹配；原素材烧字的镜头必须标 `hasBurnedText: true`。

抽 ≥20% 镜头对照证据图复核 labels 准确性，命中率 <90% 全库重标。结论写 `qa/index-approval.json`（reviewer、抽查清单、命中率、结论）。

### 3. 定义 job 意图

```bash
npm run new -- <slug>
```

填 `project.md`：平台、目标时长、钩子策略（前 3 秒）、必提卖点、价格口径、禁忌、交付边界。填 `project.json`：画布、主题（从 registry）、variants、引用的 library。写 `script.md`：按 `docs/pacing-commerce.md` 的 role 骨架（hook → pain/场景 → feature ×2–3 → proof → price/cta），一条片必须有 hook 和 cta。

### 4. 排分镜 storyboard + 校验

把 `script.md` 结构化到 `data/storyboard.json`：每镜 `sceneId / role / line / visualBrief / constraints`。role 驱动贴片卡类型和节奏预期；台词时长决定镜头时长，不反过来迁就素材。

```bash
npm run storyboard:validate -- --job jobs/<slug>
```

### 5. 逐镜匹配 shot-match + gate 2

对每镜从素材库选中 shotId + `inSec/outSec`，写 `reason` 与被拒候选（`candidates[].rejected`），落 `qa/match/<sceneId>.jpg` 代表帧。硬约束：同一素材一条片最多复用 2 次且不相邻；`poor` 与 `usableRange` 之外禁选；`hasBurnedText` 镜头不进 hook 和 price 段；素材不足写 `shotId: null` 报缺口。

```bash
npm run match:validate -- --job jobs/<slug>
```

**逐张看 `qa/match/` 的证据帧**确认画面支撑台词后，写 `qa/match/approval.json`（perScene verdict + note + conclusion）。未看图不许 approve。

### 6. 配音 VO（词级时间）

edge-tts 现场合成（默认，无需密钥）：

```bash
npm run vo:build -- --job jobs/<slug>
```

产出 `data/vo/vo.wav` + `data/vo/vo-timing.json`（逐句 start/end + 逐词 `w/t/d`）。人工配音走同 schema：对已知脚本文本做强制对齐填 words。

### 7. 从 VO 生成字幕

```bash
npm run captions:vo -- --job jobs/<slug>
```

字幕文本必须与 `script.md` 逐字一致（标点/分行可按语义调，maxChars 14），不跑 ASR。校准产品名、英文术语、断句。

### 8. 推导拼装 EDL → 渲染母版 → 缝点 gate 3

`derive:assembly` 从 storyboard + shot-match + vo-timing 推导 `data/assembly-edl.json`（时间线真值：`timelineStart/End` 由 VO 驱动，`fit` 默认 cover；画幅错配 >20% 且 `hasBurnedText` 或 `shotType ∈ {screen, graphic}` → `blur-pad`）。素材短于台词时优先扩 usableRange 内区间 → 慢放（speed ≥ 0.87）→ 报缺口，禁 freeze 帧硬撑。

```bash
npm run derive:assembly -- --job jobs/<slug>
npm run assembly:render -- --job jobs/<slug>
npm run qa:seams -- --job jobs/<slug>
```

**逐条看 `qa/seams/seam-*.jpg` 接触表**：缝隙两侧有无跳切/闪帧/主体错位、cover 裁切是否把产品切出安全区、blur-pad 段填充是否同源无黑边。通过后：

```bash
npm run qa:seams:approve -- --job jobs/<slug> --reviewer <id> --notes "<逐缝复核了什么>"
```

### 9. 排贴片卡 beats

写 `data/beats.json`：每片 2–4 张上限（卖点卡对应 feature、价格卡对应 price、CTA 卡）。卡只解释画面看不出的信息（`intent`/`reason` 弱就删）；价格卡只写官方价 + 来源渠道，禁「原价现价/五折」微商话术；相邻卡片结构必须不同。

### 10. 合成 variants → 校验 → 渲染 → 成片 gate

```bash
npm run build:variants -- --job jobs/<slug>
npm run check:variants -- --job jobs/<slug>
```

同一 builder、同一数据派生竖/横版；字幕、贴片卡都是静态 `data-start`/`data-duration` clip。横版必须是真重排（不拉伸、不硬裁竖版）。检查通过（hyperframes lint + validate + inspect）后渲染：

```bash
npm run render:variants -- --job jobs/<slug>
```

抽最终 MP4 帧（不看预览），逐 variant 记 `qa/approval.json`；只有真正完整播放过才把 status 记为 `publish_ready`。改 builder 或主题后用回归 job 复跑 `build:variants` + `check:variants`。

### 11. Shorts 与交付

```bash
npm run cut:shorts -- --job jobs/<slug>       # 默认 stream copy，从竖版母版切
npm run deliver:variants -- --job jobs/<slug>
npm run status -- --job jobs/<slug>
```

交付不删用户放进目录的封面等文件。

## 批量

`batches/<batch>/batch.json` 列 job × library 矩阵与 `concurrency`。runner 只推进 `status`（pending/running/done/failed），单 job 失败记 `failReason` 不中断批次，`batch:retry` 只重跑 failed。隔离验收线：任一 job 的产物、QA、日志只出现在自己目录，并发跑完 `git status` 不得交叉污染。

```bash
npm run batch -- --batch batches/<batch>
```

## 零密钥 demo

想验证链路本身而非做真实带货：`npm run demo` 用合成素材（零密钥、默认离线）全链路跑出一条真实可播放竖版成片。demo 把 Agent 判断（标注/匹配/排镜）预置成确定性文件，不替代人的判断——对照见 `demo/README.md`。

## 完成汇报

返回：job 路径与 commit；素材库与引用 shot 数；三 gate + 缝点 gate 的 approval 路径；storyboard/match/beats/caption 数；每 variant 的分辨率、时长、QA 路径、交付路径；是否完整播放；缺口清单（若有）。里程碑验收通过立即 commit；项目收尾把可执行路径与命令落 Vault，不落密钥。
