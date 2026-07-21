# Rework Log · 内容层两次用户驱动返工

本文件记录 `commerce-video-factory` 端到端跑通后，内容层发生的**两次用户驱动返工**——动因、改动、验证。返工不是补丁，是「门禁抓出真问题 → 换纪律 → 重跑重验」的完整闭环；其中 **gate 抓出的问题清单**（末节）是这套「不看证据不许 approve」纪律最有说服力的落地证据。

链路纪律（JSON 是内容真值、四道 gate 顺序不可跳、逐帧 QA、批量隔离）全程不变；变的是**内容取向**与**素材语言**。

---

## 返工一 · 贴片卡体系弃用，改 UGC 大字幕

### 动因

贴片卡（卖点卡 / 价格卡 / CTA 卡）在真实带货 job 里读起来像**广告模板贴片**，与抖音/TikTok 原生带货的「素人手撕、糙而真」气质冲突。真实物料要的是**字幕当主角**，不是往画面上贴格子。品味事实源见 [`docs/pacing-commerce.md`](../docs/pacing-commerce.md#字幕ugc-大字幕非花哨)「带货字幕是主角不是配角」。

### 改动

- **真实带货 job 默认零贴片卡**：4 条 EN 成片的 `beats.json` 不再排卖点/价格/CTA 卡，所有信息由 **UGC 大字幕**承载——大（≈72px、字重 800、苹果系无衬线）、稳（中下 68–75% 安全区、跟 VO 句边界瞬显瞬隐）、清（白字重描边 + 软暗影，不做字幕条/底衬）。价格用字幕 `emph` 给数字上主题 accent 色（每条最多一处）。
- **demo 保留贴片卡全能力**：`demo/job/data/beats.json` 仍排 4 张卡（statement / panel / hero / cta），一条命令即演示「卡片体系可用」——demo 演示的是**能力全集**，真实带货 job 走的是 **UGC 纯大字幕**默认。两者刻意分叉，别把 demo 的贴片卡当真实工作流。

### 验证

4 条成片的成片 gate（`gates/<job>/variants/douyin-vertical/qa/approval.json`）逐帧确认：hook 段无卡片、正文无贴片遮挡字幕、UGC 大字幕按词边界断行清晰上屏。

---

## 返工二 · 内容全面英文化（US TikTok / YouTube）

### 动因

受众从中文切到英文短视频市场。语言一换，牵动**四层**：台词、配音、字幕排版、以及**素材烧字语言一致性**——中文烧字的 promo 镜头与英文台词/字幕并置观感割裂，视同烧字冲突（新增硬规则见 [`docs/pacing-commerce.md`](../docs/pacing-commerce.md#en-内容附注)）。

### 改动

| 层 | 中文默认 | EN 终态 |
|---|---|---|
| 脚本 script.md | 中文口播稿 | EN TikTok 带货稿（punchy / casual / 无 hype 词），目标 24–30s |
| 配音 VO | edge-tts `zh-CN-YunxiNeural`（零密钥） | **ElevenLabs `Laura` 英文原声**（`eleven_multilingual_v2`，**speed 1.1x**，贴 US 短视频节奏）；引擎薄封装 `scripts/vo-build.mjs` 双引擎，key 只从 `ELEVENLABS_API_KEY` 环境变量注入、不落盘不转发 |
| 字幕 captions | maxChars 14 | **maxChars 28**（英文字符窄）、按词边界断行不切词、em-dash 贴前词、价格数字 `emph` 上色 |
| 素材匹配 | 按语义选镜 | 叠加 **EN 烧字语言一致硬规则**：中文烧字 promo 镜降权、优先换无烧字/英文烧字镜 |
| X4 素材库 | 82 镜 | **94 镜**（补 12 个 EN/干净新镜 `s83–s94`，替换中文烧字镜） |

**X4 库扩容明细**：从**英文/全球版产品页**追加 **8 条源片** `r12–r19`（Voice Control / Quick Edit / AI Edit / Pre-recording 英文 UI 变体 + 3rd-person view / Loop Recording / Motion ND / HDR），源片 11 → 19、总时长 242.0 → 301.8s；切出 **12 个新镜** `s83–s94`，库 82 → 94 镜。新增镜覆盖干净动作空镜（冲浪 `s94` / 单板 `s89` / 山地骑行 POV `s93` / 空拍集锦 `s91` / 峡谷水艇 `s90` / 海滩 B-roll `s86`）与英文/数字录制 UI 镜（`s84`/`s85`/`s87`/`s88`/`s92`），7 镜 `hasBurnedText=false`、5 镜为英文录制 UI（非中文 promo）。全 12 镜带完整 labels（content / productVisible / shotType / quality / hasBurnedText + 语言判断），驱动 EN 重匹配。

**换镜清单**（中文烧字 → 干净/英文替代）：

| job | scene | 原镜（中文烧字） | 换成 | 理由 |
|---|---|---|---|---|
| x4-adventure-proof | s2 | s29（『裸机10米防水/全隐形潜水壳』） | **s94** 冲浪 | 干净动作镜 |
| x4-adventure-proof | s3 | s02（『8K』分辨率字卡） | **s68** 单板碾雪 | 干净极寒镜 |
| x4-adventure-proof | s4 | s32（『语音控制/行车记录仪/30:00』堆叠） | **s93** 山地骑行 POV | 干净长骑，补 round-1 记名缺口 |
| x4-invisible-pov | s3 | s09（中文『再构图』） | **s85** 英文 App Reframing UI | EN 烧字一致 |
| x4-invisible-pov | s4 | s05（『8K超高分辨率』） | **s82** 东京丝滑穿行 | 干净、坐实 stabilization |
| x4-invisible-pov | s5 | s41（『深度追踪 3.0』） | **s73** 同源无字版（保留青色追踪框） | 无中文、追踪可视证据在 |
| x4-invisible-pov | s7 | s60（中英混排落版含『影石』） | **s91** 干净空拍集锦 | 无烧字收尾 |

> Dyson 两片（`dyson-heat-pain` / `dyson-id-tech`）**选镜未变**——Dyson 官方素材本就干净无中文 promo 烧字，EN 返工只换台词/VO/字幕，画面匹配沿用；其 gate2 match approval（round 1 / round 2）对 EN 版仍成立，时间线随 EN VO 重排后由 seams + final 两道 wave10 gate 重新逐帧核过。

### 验证

- **gate2 逐镜匹配**：`x4-invisible-pov` 为 EN 换镜重跑 gate2（**round 3 / lang=en**，`gates/x4-invisible-pov/qa/match/approval.json`），4 镜换镜逐张 Read 证据帧确认英文 UI/无中文后放行。
- **缝点 gate（wave10）**：4 job 逐条 filmstrip 复核，EN 换镜的切点、cover 主体安全区、blur-pad 同源填充全过（`gates/<job>/qa/seams/approval.json`）。
- **成片 gate（wave10）**：4 条 EN 成片逐帧验收，规格 1080×1920@30 + VO 音轨、UGC 大字幕词边界断行、价格 emph 上色、中文烧字残留核查，全部 `frames_approved_playback_pending`（`gates/<job>/variants/douyin-vertical/qa/approval.json`）。

---

## Gate 抓出的问题清单（纪律落地证据）

这套流程的价值不在「顺利跑完」，在于**门禁在真实素材里拦下了会翻车的镜头**。逐条如下：

| # | job · scene | gate | 问题 | 处置 |
|---|---|---|---|---|
| 1 | dyson-id-tech · s3 | gate2 (round 2) | 首选 s164 首帧满屏『airwrap / co-anda2x / dyson』品牌大卡，会与竖屏字幕正面打架 | **驳回** → 换 s169 干净 MyDyson app UI（app 文本属 feature 段允许的烧字） |
| 2 | x4-adventure-proof · s4 | gate2 (round 1) | s32 烧『语音控制 / 行车记录仪 / 30:00』与『135 分钟续航』字幕堆叠、且命名的是另两项功能；库内无更长干净白日长骑镜 | **记名缺口 → 上抛人工补采**；EN 返工据此补 s93 换镜 |
| 3 | x4-adventure-proof · s3 | gate2 (round 1) | s02 烧『8K』与极寒句不同向（feature 段可接受的降权烧字，非矛盾） | 保留意见记录在案；EN 返工换 s68 干净单板镜 |
| 4 | dyson-heat-pain · s7 | 缝点 gate | cover 裁切致铜机身产品被裁出画（16:9 填 9:16，中央只留约 1/3 宽） | **驳回** → blur-pad 同源模糊填充、产品完整居中 |
| 5 | x4-invisible-pov · s4 | gate2 | s05 烧中文『8K超高分辨率』与英文台词/字幕并置割裂 | EN 返工换 s82 干净东京丝滑穿行 |
| 6 | x4-invisible-pov · s3/s5/s7 | gate2 (round 3 EN) | s09/s41/s60 中文烧字（『再构图』/『深度追踪 3.0』/中英混排落版含『影石』）与 EN 冲突 | 换 s85（英文 App UI）/ s73（同源无字保留追踪框）/ s91（干净空拍集锦） |
| 7 | x4-invisible-pov · s2 (s15) | gate2 (round 3 EN) | 唯一中文烧字残留（『7200万像素 / 手势控制』全景镜）；库内无够长的干净 360/小行星/隐形杆语义替代 | 按合同『无更优候选则保留 + openIssues』**记名保留**——真实素材库缺口 |

第 2 条尤其闭环：round-1 gate2 就在 s32 上标出中文烧字堆叠、判为库存缺口并上抛人工——这正是**触发 X4 库扩容 12 镜、驱动整轮 EN 换镜**的源头。门禁不是走过场的橡皮章，是返工的起点。

---

## 诚实残留（记名，非隐瞒）

1. **中文烧字残留 1 处**：`x4-invisible-pov` s2（s15，『7200万像素 / 手势控制』）——库内无够长的合规替代（干净 360/小行星/隐形杆语义候选或过短或与 hook 孪生），换无关干净镜=凑数画面（触画面红线），故按合同记名保留。**素材库缺口已记名**，待补一段干净英文/无字 360 全景镜后重匹配。
2. **完整播放待人工**：4 条 EN 成片成片 gate 均 `fullPlayback: false`——抽帧逐张过，整片连播待用户亲验，未标 publish-ready。
3. **x4-adventure-proof 的 EN 换镜未重签 gate2**：s2/s3/s4 换成 s94/s68/s93 后，在 wave10 **缝点 gate + 成片 gate** 两道逐帧核过；但 gate2 per-scene match approval 仍是 round-1 记录（引发本轮返工的那份），**未为换镜重签**。属记名开放项。
4. **+12 新镜的库级 gate1 重抽样待补**：`s83–s94` 带完整 labels，并在 gate2 点用处逐张 Read 核过；但库级 gate1 抽样（`gates/libraries/insta360-x4/qa/index-approval.json`）仍覆盖原 82 镜，+12 的库级重抽样未跑。
5. **横版 EN 未渲**：`build:variants` 具备横版能力（同 EDL 重排，非硬裁），但 EN 版横版尚未渲染/终审。
6. **ElevenLabs 免费档限制**：EN 用 `Laura` 英文原声无碍；但 ElevenLabs **免费档不能用原生中文 library voice**——未来中文成片走高质量引擎需付费档，否则回退 edge-tts 零密钥。

---

## 终态数字

| 项 | 中文基线 | EN 终态 |
|---|---|---|
| 成片 | — | **4 条 EN 竖版 1080×1920@30** |
| 时长 | — | 24.45s / 21.72s / 22.52s / 23.65s |
| X4 素材库 | 82 镜 | **94 镜**（+12 EN/干净） |
| VO 引擎 | edge-tts 零密钥 | **ElevenLabs `Laura` 1.1x**（高质量档） |
| 贴片卡 | 真实 job 也排卡 | 真实 job **零卡 · UGC 纯大字幕**（demo 仍演示卡片全能力） |
| 中文烧字残留 | — | **1 处**（x4-invisible-pov s2，记名） |
