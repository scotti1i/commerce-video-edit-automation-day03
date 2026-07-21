# commerce-video-factory 协作规范

## 目标

把带货短视频剪辑工程化：脚本 + 产品素材库进，逐镜匹配、词级 VO 字幕、多源拼装、贴片卡、竖/横版成片、缝点与成片 QA、批量隔离、交付出。语义判断交给 Agent，确定性工序交给仓库脚本。

## 唯一入口

- 日常入口只有 `commerce-video-edit` Skill；Skill 做语义判断（标注/排镜/匹配/文案），仓库脚本做确定性执行。
- 唯一数据合同见 `docs/data-contract-commerce.md`；节奏事实源见 `docs/pacing-commerce.md`。
- 三层架构：`libraries/<product>/`（素材库，建一次复用 N 次）→ `jobs/<slug>/`（单条成片全部状态）→ `batches/<batch>/`（脚本 × 素材库矩阵）。
- 口播 recut、Python brandkit、逐产品硬编码 builder 只作历史参考，不得接入新 job。

## 主题与 beats（风格铁律）

- 风格只能从 `themes/registry.json` 选，禁止逐 job 手搓配色 / 新模板；新增风格走 `docs/theme-replication.md` 的截图复刻流程。
- 所有画幅走 `npm run build:variants`（同一 builder、同一数据）。
- 改 builder 或主题后，必须用回归 job 重建并通过 `npm run check:variants`。
- 带货物料允许比默认设计系统更吸睛张扬，但高级感底线不放：禁微商感、禁廉价促销脸。

## 硬规则

- **台词是时间主轴**：镜头时长 = 该句 VO 时长（+ 呼吸余量），不反过来迁就素材。
- **素材库与 job 严格分层**：job 只通过 `data/shot-match.json` 的 shotId 引用素材，绝不直接引 `libraries/<product>/raw/` 原始路径。
- **原始素材不可变**：`libraries/<product>/raw/` 只追加；所有 raw 进切镜前先转 mezzanine 归一化，消除异构特殊情况。
- **三 gate 顺序不可跳**：`index-approval`（标注抽查 ≥20%，命中率 <90% 全库重标）→ `match approval`（逐镜看图确认）→ `final approval`（成片抽帧 + 完整播放）。中间有缝点 gate。未看证据不许 approve。
- **每镜匹配必须有 `reason` 且落 evidence 帧**；`quality: poor` 与 `usableRange` 之外禁选；同一素材一条片最多复用 2 次且不相邻。
- **素材不足报缺口**（`shotId: null`），不硬凑不相关画面；缺口清单是给人的决策点，不是失败。
- **字幕文本逐字来自 `script.md`**，时间轴来自 VO，不经过 ASR；平台名 / 产品名 / 英文术语全片统一。
- **视频段一律静音**，音轨 = VO（+ 可选 BGM，ducking 由渲染器负责）。
- **字幕、贴片卡必须是确定性时间轴 clip**，不靠运行时 DOM 改内容。
- **功效表述只能来自 `product.md` 里有官方来源的卖点**；价格只用官方标价 + 来源渠道；广告法极限词（最 / 第一 / 顶级 / 绝对 / 根治 / 立竿见影 / 百分百…）禁入；禁「原价现价 / 五折」微商话术。
- **交付前检查最终 MP4**，不只看预览；未完整播放不得标 `publish_ready`。
- **一鱼多吃**：竖版 1080×1920 30fps 主交付；横版走同一 EDL 重排，不硬裁竖版；Shorts 默认从竖版母版 stream copy。
- **横版必须真实填满 16:9**，禁 `contain` / `pad` 补左右黑边；最终 MP4 抽帧发现 pillarbox 即 QA 失败。
- **画幅错配镜头用 blur-pad**（同源模糊放大填充），禁纯色 / 黑边 pad、禁 freeze 帧硬撑时长。
- **原素材烧字**（`hasBurnedText`）的镜头不进 hook 和 price 段。
- 不删除用户手动放进交付目录的文件；清理必须显式指定范围；文件夹里的封面图默认保留。
- 每条成片都要留下 job 配置、数据文件、逐 gate QA 证据和交付路径。
- 渲染 / 批量 / 长任务前先 `df -h`，可用空间 ≥ 50G。

## 批量隔离

- runner 只推进 `status`（pending / running / done / failed），不回滚已 done 的 job。
- 单 job 失败：记 `failReason`，不中断批次；`batch:retry` 只重跑 failed。
- 隔离验收线：任一 job 的产物、QA、日志只出现在自己目录；并发跑完后 `git status` 不得出现交叉污染。

## HyperFrames 规则

- HTML 是 source of truth；独立 composition 不使用 `<template>`。
- video 必须 `muted playsinline`，音频用单独 `<audio>`。
- 所有 timed 元素必须有 `data-start`、`data-duration`、`data-track-index`。
- `window.__timelines["main"]` 必须同步注册，即使只有空 timeline。

## 带货包装审美

- 竖屏 1080×1920 优先，字体 / 字号 / 边距按手机观看设计。
- 竖屏大字字幕，maxChars 14，中下 1/3 安全区，不压产品主体；右侧留互动栏空间。
- 横屏 1920×1080 要重排版，不硬裁竖屏；产品主体保留，信息层不变整页 PPT。
- 贴片卡每片 2–4 张上限，只解释画面看不出的信息；相邻卡片结构必须不同。
- 前 3 秒钩子：产品动态特写 / 效果对比开场，禁 logo / 包装 / 静帧；2.5s 内首次画面切换；第一条字幕 0.3s 内出现；贴片卡默认不进前 3 秒。
