# QA Checklist（带货）

三 gate 顺序不可跳：`index-approval` → `match approval` → `final approval`；中间还有缝点 gate。未看证据不许 approve。

## Gate 1 · 素材标注抽查

- [ ] 每条 asset-index 都有 `labels` 与 `usableRange`。
- [ ] 抽 ≥20% 镜头，对照 `index/frames/` 的 3 帧证据图逐张核 labels。
- [ ] `quality` / `hasBurnedText` / `productVisible` 与画面一致。
- [ ] 命中率 ≥90%；不足则全库重标。
- [ ] 结论落 `qa/index-approval.json`（reviewer、抽查清单、命中率、结论）。

## 分镜 storyboard

- [ ] 一条片有 `hook` 开场、`cta` 收尾；pain / proof 至少其一。
- [ ] role 序列符合节奏骨架（hook → pain → feature×2–3 → proof → price/cta）。
- [ ] 每镜有 `line` 与 `visualBrief`；`npm run storyboard:validate` 通过。

## Gate 2 · 逐镜匹配

- [ ] 每镜有 `reason`，并落 `qa/match/<sceneId>.jpg` 证据帧。
- [ ] 逐张看证据帧确认「画面确实支撑台词」。
- [ ] `quality: poor` 与 `usableRange` 外的区间未被选用。
- [ ] 同一素材一条片复用 ≤2 次且不相邻。
- [ ] `hasBurnedText` 镜头未进 hook / price 段。
- [ ] 素材不足处写 `shotId: null` 报缺口，不用无关画面凑数。
- [ ] `npm run match:validate` 通过；逐镜结论落 `qa/match/approval.json`。

## 字幕检查

- [ ] 字幕文本与 `script.md` 逐字一致（标点 / 分行可按语义调）。
- [ ] 字幕时间来自 VO 逐词时序，不经过 ASR。
- [ ] 产品名、英文术语、行业词全片统一，不一处一个写法。
- [ ] 字幕是静态 `data-start` / `data-duration` clip，不是运行时 DOM mutation。
- [ ] 竖屏 maxChars 14、在中下 1/3 安全区、不压产品主体；英文产品名没被切碎。
- [ ] 一条字幕最多一处强调（价格数字 / 核心卖点名词）。

## 贴片卡 beats

- [ ] 每片 2–4 张上限。
- [ ] 卡只解释画面看不出的信息（`intent` / `reason` 弱就删）。
- [ ] 价格卡只写官方价 + 来源渠道；无「原价现价 / 五折」微商话术。
- [ ] 功效表述都能追溯到 `product.md` 的官方来源，不自己发挥。
- [ ] 相邻卡片结构不同；贴片卡默认不进前 3 秒。
- [ ] 每张卡都在最终 MP4 抽帧里出现。

## Gate 3 · 缝点检查

- [ ] 每条缝（`qa/seams/seam-*.jpg`）逐条看：无跳切 / 闪帧 / 主体错位。
- [ ] cover 段没把产品 / 主体切出安全区。
- [ ] blur-pad 段前景完整、填充同源、无纯色 / 黑边。
- [ ] 前后 sceneId / shotId 的画面各自支撑对应台词。
- [ ] 结论落 `qa/seams/approval.json`（`npm run qa:seams:approve`）。

## 前 3 秒（钩子铁律）

- [ ] 产品动态特写 / 效果对比开场，无 logo / 包装 / 静帧。
- [ ] 2.5s 内首次画面切换。
- [ ] 第一条字幕 0.3s 内出现。
- [ ] 贴片卡未进前 3 秒。

## 抖音安全区

- [ ] 上方不贴太近；下方不被底部 UI / 字幕区吃掉。
- [ ] 右侧留互动栏空间；关键字不放最右侧。
- [ ] 产品是主体，包装是辅助。

## 最终文件检查

用 `ffprobe` 或 `npm run status` 确认：

- [ ] 竖版 1080×1920 30fps，有 VO 音轨，时长正确。
- [ ] 视频段静音，音轨 = VO（+ 可选 BGM）。
- [ ] 最终 MP4 可正常播放。

## 多画幅检查

- [ ] 抖音竖屏：1080×1920，字幕不压主体，右侧互动栏安全。
- [ ] YouTube 横屏：1920×1080，走同一 EDL 重排，真实填满画布，无 pillarbox，产品主体保留。
- [ ] YouTube Shorts：从竖版母版 stream copy，不从平台下载件二压。
- [ ] 每个 variant 单独跑 `lint / validate / inspect` 并单独抽最终 MP4 帧。

## Gate 4 · 成片抽帧

至少抽：

- [ ] hook 0–3s
- [ ] 每个贴片卡出现点
- [ ] blur-pad 段
- [ ] price 段
- [ ] 结尾 cta

抽帧位置 `jobs/<slug>/qa/final-frames/`。逐 variant 记 `qa/approval.json`；只有真正完整播放过才标 `publish_ready`。

## 可追溯性

- [ ] 成片任一秒 → EDL 段 → shot-match `reason` → asset-index 标注 → `sources.json` 来源 URL，全链路可追溯。
- [ ] `libraries/` 未入 git；公开的 evidence 已脱敏版权帧。
