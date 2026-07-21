# 带货剪辑数据合同

带货管线只认以下事实源。生成的 HTML、MP4、截图都不是编辑输入。与口播合同同一纪律：JSON 是内容真值，不看证据不许 approve。

## 三层架构

```
libraries/<product>/     素材库：一个产品建一次，N 个 job 复用
jobs/<slug>/             单条成片：脚本 → 成片的全部状态
batches/<batch>/         批量：脚本 × 素材库矩阵的执行清单
```

素材库和 job 严格分层：job 只通过 `asset-index.json` 的 shotId 引用素材，绝不直接引用 `raw/` 原始文件路径。批量并发时多个 job 只读同一素材库，各自写自己的 job 目录，互不加锁。

## 素材库 `libraries/<product>/`

| 文件 | 责任 | 谁判断 |
|---|---|---|
| `product.md` | 产品真值：全名、卖点、不可变特征、价格、人群 | 人 / Agent（引用来源） |
| `sources.json` | 每条原始素材的来源 manifest（url/标题/日期/用途边界） | 脚本 + 人工核对 |
| `raw/` | 原始素材，不可变只追加 | — |
| `mezzanine/` | 归一化中间格式（统一编码规格，见下） | 脚本 |
| `shots/` | 切分后的镜头文件 | 脚本 |
| `index/asset-index.json` | 逐镜语义标注 + 可用区间 | 脚本切分，Agent 标注 |
| `index/frames/` | 每镜 3 帧证据图（首/中/尾） | 脚本 |
| `qa/index-approval.json` | 标注抽查 gate | 人 / Agent |

### mezzanine 归一化规格

所有 raw 进入切镜前先转 mezzanine，消除异构素材的一切特殊情况：

- H.264 High、`-crf 16`、GOP 1 秒、`yuv420p`
- 统一 30fps（`fps=30` filter，非 drop/dup 敷衍）
- 保持原始分辨率与宽高比，不在此层裁切
- 音频统一 48kHz AAC 立体声（保留供参考，成片默认不用素材原声）

### asset-index.json 条目

```json
{
  "shotId": "anker-nano-s03",
  "file": "shots/anker-nano-s03.mp4",
  "mezzanine": "mezzanine/anker-nano-r01.mp4",
  "sourceRange": [12.4, 18.9],
  "raw": "raw/anker-nano-r01.mp4",
  "durationSec": 6.5,
  "resolution": "1920x1080",
  "orientation": "landscape",
  "labels": {
    "content": "手持产品插入 USB-C 线的特写，桌面场景",
    "productVisible": true,
    "shotType": "closeup",
    "motion": "static",
    "sceneTags": ["desk", "hands", "charging"],
    "quality": "good",
    "hasBurnedText": false,
    "hasSpeech": false
  },
  "usableRange": [0.3, 6.2],
  "evidenceFrames": ["index/frames/anker-nano-s03-a.jpg", "index/frames/anker-nano-s03-b.jpg", "index/frames/anker-nano-s03-c.jpg"],
  "annotator": "agent"
}
```

- `shotType`：`closeup | medium | wide | screen | lifestyle | graphic`
- `quality`：`good | usable | poor`；`poor` 不参与匹配
- `hasBurnedText`：原素材烧了字幕/标价的镜头要标出，匹配时降权（会和我们的字幕打架）
- `usableRange`：去掉转场残帧/黑帧后的可用区间
- `annotator`：`agent`（逐镜看图标注）或 `api:<model>`（批量 API 模式）

### gate 1 · 标注抽查

抽 ≥20% 镜头，对照 evidenceFrames 逐张验证 labels 准确性。命中率 <90% 则全库重标。结果写 `qa/index-approval.json`：reviewer、抽查清单、命中率、结论。

## Job `jobs/<slug>/`

| 文件 | 责任 | 谁判断 |
|---|---|---|
| `project.md` | 这条片的目标：平台、时长、钩子策略、必提卖点、禁忌 | 人 / Agent |
| `project.json` | 画布、主题、variants、引用的 library | 确定性配置 |
| `script.md` | 脚本（可含分镜指示） | 人 / Agent |
| `data/storyboard.json` | 结构化分镜：每镜台词 + 画面要求 | Agent 排，人可改 |
| `data/shot-match.json` | 每镜选中的素材 + 候选 + 证据 | Agent 匹配 |
| `qa/match/approval.json` | 逐镜匹配已看图确认 | 人 / Agent |
| `data/vo/vo.wav` + `data/vo/vo-timing.json` | 配音与逐句/逐词时间 | 脚本（edge-tts）或人工配音对齐 |
| `data/assembly-edl.json` | 多源拼装 EDL，时间线真值 | 脚本从 match+timing 推导 |
| `data/captions.json` | 字幕（文本=脚本，时间=VO） | 脚本生成，人校标点分行 |
| `data/beats.json` | 卖点卡/价格卡/钩子贴片 | 人 / Agent |
| `qa/approval.json` | 成片抽帧与完整播放状态 | 人 / Agent |

### storyboard.json 条目

```json
{
  "sceneId": "s1",
  "role": "hook",
  "line": "这个充电头我用了半年，出差就没带过第二个。",
  "visualBrief": "产品在手中的近景，最好有插拔动作",
  "constraints": {
    "productVisible": true,
    "preferShotType": ["closeup", "medium"],
    "avoidShotIds": []
  }
}
```

- `role`：`hook | pain | feature | proof | price | cta`。一条片必须有 `hook` 开场；`role` 驱动贴片卡类型和节奏预期。
- 台词是时间主轴：镜头时长 = 该句 VO 时长（+ 呼吸余量），不反过来迁就素材。

### shot-match.json 条目

```json
{
  "sceneId": "s1",
  "shotId": "anker-nano-s03",
  "inSec": 0.8,
  "outSec": 4.1,
  "reason": "台词讲随身携带，此镜正是手持插拔特写，产品占画面主体",
  "candidates": [
    { "shotId": "anker-nano-s07", "rejected": "产品太远，30 秒内认不出型号" }
  ],
  "evidence": "qa/match/s1.jpg"
}
```

硬约束：

1. 每镜必须有 `reason`，必须落 `evidence` 帧图（选中区间的代表帧）。
2. 同一镜头素材在一条片内最多复用 2 次，且不得相邻。
3. `quality: poor` 与 `usableRange` 之外的区间禁止选用。
4. 素材不足时宁可留 `shotId: null` 报缺口，不硬凑不相关画面——缺口清单是给人的决策点，不是失败。

### gate 2 · 匹配逐镜确认

`qa/match/` 下每镜一张证据帧，逐张检查「画面是否支撑台词」，通过后写 approval.json。未看图不许 approve，与口播 cut QA 同纪律。

### vo-timing.json

```json
{
  "engine": "edge-tts",
  "voice": "zh-CN-YunxiNeural",
  "scenes": [
    { "sceneId": "s1", "start": 0.0, "end": 4.32, "words": [{ "w": "这个", "t": 0.0, "d": 0.22 }] }
  ]
}
```

人工配音走同 schema：已知脚本文本做强制对齐填 words。

### assembly-edl.json

```json
[
  {
    "sceneId": "s1",
    "source": "libraries/anker-nano/shots/anker-nano-s03.mp4",
    "sourceStart": 0.8,
    "sourceEnd": 4.1,
    "timelineStart": 0.0,
    "timelineEnd": 4.32,
    "fit": "cover",
    "reason": "s1 匹配结果，时长由 VO 驱动"
  }
]
```

- 与口播 EDL 的区别：新增 `timelineStart/End`（VO 驱动的时间线位置）和 `sceneId` 血缘；视频段一律静音，音轨 = VO + 可选 BGM（ducking 由渲染器负责）。
- `fit` 取值：
  - `cover`（默认）：素材向画布内容安全裁切填充。注意 16:9 素材上 9:16 画布只保留中央约 1/3 宽度——居中烧字会被裁成碎片。
  - `blur-pad`：前景 contain 完整呈现 + 同源模糊放大背景填充画布。用于画幅错配且画面信息不可裁的镜头（烧字/图形/UI 录屏）。禁止纯色/黑边 pad（继承口播 gate 11：blur-pad 的填充必须来自素材本身）。
  - 派生默认规则：素材与画布宽高比错配 >20% 且该镜 `hasBurnedText` 或 `shotType ∈ {screen, graphic}` → `blur-pad`；其余 `cover`。shot-match 条目可用可选 `fit` 字段人工覆盖。
- 素材段短于台词时长时：优先扩 `usableRange` 内区间 → 慢放拉伸（speed 最低 0.87）→ 报缺口。禁止 freeze 帧硬撑。
- 变速通过可选 `speed` 字段表达（`speed = 素材消耗时长 / 时间线时长`），默认 1.0，合法区间 [0.87, 1.15]：`sourceEnd - sourceStart = (timelineEnd - timelineStart) × speed`。speed<1 = 慢放拉伸（setpts 重复帧，不插帧），speed>1 = 快放压缩。超出区间渲染器直接报错。
- `source` 路径以 job 目录为基准解析（渲染器 `path.resolve(jobDir, source)`），跨库引用形如 `../../libraries/<product>/shots/<shotId>.mp4`。

## 批量 `batches/<batch>/batch.json`

```json
{
  "batchId": "launch-0722",
  "concurrency": 2,
  "jobs": [
    { "job": "jobs/anker-hook-pain", "library": "libraries/anker-nano", "status": "pending", "attempts": 0 },
    { "job": "jobs/anker-feature-proof", "library": "libraries/anker-nano", "status": "pending", "attempts": 0 }
  ]
}
```

- `status`：`pending | running | done | failed`。runner 只推进状态，不回滚已 done 的 job。
- 单 job 失败：记录 `failReason`，不中断批次；`batch:retry` 只重跑 failed。
- 隔离验收线：任一 job 的产物、QA、日志只出现在自己目录；并发跑完后 `git status` 不得出现交叉污染。

## 通过条件

1. 素材库三 gate 顺序不可跳：index-approval → match approval → final approval。
2. 每条成片可全链路追溯：成片任一秒 → EDL 段 → shot-match reason → asset-index 标注 → sources.json 来源 URL。
3. 字幕文本与 script.md 逐字一致（标点分行可调），不经过 ASR。
4. 成片规格：竖版 1080×1920 30fps 主交付；横版走同一 EDL 重排，不硬裁。
5. `qa/approval.json` 明确记录是否完整播放；未完整播放不得标 publish-ready。
6. 版权边界：`libraries/` 整目录不入 git；evidence 公开前脱敏版权帧。
