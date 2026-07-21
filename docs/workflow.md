# 带货视频工程化流程

事实链：**脚本 → 分镜 → 匹配 → VO → 拼装 → 贴片 → 批量**。台词是时间主轴，镜头时长跟着 VO 走，不反过来迁就素材。合同见 [data-contract-commerce.md](data-contract-commerce.md)，节奏见 [pacing-commerce.md](pacing-commerce.md)。

## 0. 建或复用产品素材库

一个产品建一次库，N 个 job 复用。授权原始素材放进 `libraries/<product>/raw/`（不可变，只追加），写 `product.md`（全名、卖点、不可变特征、官方价、人群、官方来源）与 `sources.json`（每条素材 url / 标题 / 日期 / 用途边界），然后：

```bash
npm run ingest -- --library libraries/<product>
```

归一化 mezzanine → 场景切镜 → 每镜 3 帧证据 + 接触表 + `index/asset-index.json` 骨架。

## 1. 逐镜标注 + gate 1

**逐镜看 `index/frames/` 的 3 帧证据图**给每条 asset-index 写 `labels`（content / productVisible / shotType / motion / sceneTags / quality / hasBurnedText / hasSpeech）与 `usableRange`（去掉转场残帧 / 黑帧）。抽 ≥20% 镜头复核，命中率 <90% 全库重标，结论写 `qa/index-approval.json`。

## 2. 定义 job 意图

```bash
npm run new -- <slug>
```

填 `project.md`：平台、目标时长、钩子策略、必提卖点、价格口径、禁忌、交付边界。填 `project.json`：画布、主题（从 `themes/registry.json`）、variants、引用的 library。写 `script.md`，按 role 骨架排：

```text
hook(0–3s) → pain/场景(3–8s) → feature ×2–3(8–25s) → proof(25–32s) → price/cta(32–40s)
```

一条片必须有 hook 和 cta；pain 和 proof 至少有其一。

## 3. 排分镜 storyboard

把 `script.md` 结构化到 `data/storyboard.json`，每镜一条：

```json
{
  "sceneId": "s1",
  "role": "hook",
  "line": "卷发棒，我真的扔了。",
  "visualBrief": "卷筒气流吸附头发瞬间的动态特写",
  "constraints": { "productVisible": true, "preferShotType": ["closeup"], "avoidShotIds": [] }
}
```

校验：

```bash
npm run storyboard:validate -- --job jobs/<slug>
```

## 4. 逐镜匹配 shot-match + gate 2

对每镜从素材库选 shotId + `inSec/outSec`，写 `reason` 与被拒候选，落 `qa/match/<sceneId>.jpg` 代表帧。硬约束：`poor` 与 `usableRange` 外禁选；同一素材最多复用 2 次且不相邻；`hasBurnedText` 镜头不进 hook / price；素材不足写 `shotId: null` 报缺口。

```bash
npm run match:validate -- --job jobs/<slug>
```

**逐张看 `qa/match/` 的证据帧**确认画面支撑台词后，写 `qa/match/approval.json`（perScene verdict + note + conclusion）。未看图不许 approve。

## 5. 配音 VO 与字幕

edge-tts 现场合成（无需密钥），产出 `data/vo/vo.wav` + `data/vo/vo-timing.json`（逐句 + 逐词时间）：

```bash
npm run vo:build -- --job jobs/<slug>
```

由 VO 逐词时序生成字幕（不走 ASR），文本与 `script.md` 逐字一致：

```bash
npm run captions:vo -- --job jobs/<slug>
```

目标格式：

```json
[
  { "s": 0.096, "e": 1.786, "t": "卷发棒我真的扔了" },
  { "s": 2.112, "e": 5.052, "t": "天天高温烫在头发上发尾干得像稻草" }
]
```

## 6. 推导拼装 EDL → 渲染母版 → 缝点 gate 3

`derive:assembly` 从 storyboard + shot-match + vo-timing 推导 `data/assembly-edl.json`（`timelineStart/End` 由 VO 驱动；画幅错配 >20% 且 `hasBurnedText` 或 `shotType ∈ {screen, graphic}` → `blur-pad`，否则 `cover`）。素材短于台词时优先扩 usableRange 内区间 → 慢放（speed ≥ 0.87）→ 报缺口，禁 freeze 帧硬撑。

```bash
npm run derive:assembly -- --job jobs/<slug>
npm run assembly:render -- --job jobs/<slug>
npm run qa:seams -- --job jobs/<slug>
```

**逐条看 `qa/seams/seam-*.jpg` 接触表**：跳切 / 闪帧 / 主体错位、cover 是否把产品切出安全区、blur-pad 是否同源无黑边。通过后：

```bash
npm run qa:seams:approve -- --job jobs/<slug> --reviewer <id> --notes "<逐缝复核了什么>"
```

## 7. 排贴片卡 beats

`data/beats.json`：每片 2–4 张上限（卖点卡对应 feature、价格卡对应 price、CTA 卡）。卡只解释画面看不出的信息（`intent`/`reason` 弱就删）；价格卡只写官方价 + 来源渠道；相邻卡片结构必须不同。

```json
[
  { "type": "hero", "scene": "s7", "start": 19.8, "end": 22.2, "kicker": "官方定价",
    "title": "Airwrap i.d. 官方标价", "number": "$649.99",
    "body": "来源：dyson.com 官方产品页，未含税与地区差价." }
]
```

## 8. 合成 variants → 校验 → 渲染 → 成片 gate

```bash
npm run build:variants -- --job jobs/<slug>
npm run check:variants -- --job jobs/<slug>
npm run render:variants -- --job jobs/<slug>
```

`build:variants` 用同一 builder、同一数据派生竖 / 横版；字幕、贴片卡都变成静态 `data-start` / `data-duration` clip。`check:variants` 跑 hyperframes lint + validate + inspect。渲染前先 `df -h`（≥50G）。抽最终 MP4 帧（不看预览）逐 variant 记 `qa/approval.json`，只有真正完整播放过才标 `publish_ready`。多版本细节见 [multi-format.md](multi-format.md)，逐项验收见 [qa-checklist.md](qa-checklist.md)。

## 9. Shorts 与交付

```bash
npm run cut:shorts -- --job jobs/<slug>       # 默认 stream copy，从竖版母版切
npm run deliver:variants -- --job jobs/<slug>
npm run status -- --job jobs/<slug>
```

交付不删用户放进目录的封面等文件。

## 10. 批量

`batches/<batch>/batch.json` 列 job × library 矩阵与 `concurrency`：

```bash
npm run batch -- --batch batches/<batch>
```

runner 只推进 `status`，单 job 失败记 `failReason` 不中断批次。隔离验收线：并发跑完 `git status` 不得出现交叉污染。

## 11. Vault 记录

记录至少包含：产品与素材库、job 路径与 commit、三 gate + 缝点 gate 的 approval 路径、每 variant 的分辨率 / 帧率 / 时长 / 交付路径、缺口清单（若有）、发布状态。
