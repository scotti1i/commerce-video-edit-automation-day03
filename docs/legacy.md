# 历史兼容区

以下能力不再属于 `talkinghead-edit` 主链，只为复盘旧 job 保留：

- `scripts/build-composition.mjs`：旧 chapters/overlays builder。
- `scripts/create-rough-cut-edl.mjs`：静音检测 EDL，不能替代语义剪辑。
- `scripts/apply-rough-cut-cuts.mjs`：旧 cuts 二次映射。
- `scripts/transcribe-captions.mjs`：对粗剪重复 Whisper。
- `scripts/build-*-job.mjs`、`compose-youtube-*.mjs`：逐项目或逐画幅 builder。
- 某商单客户单项目硬编码脚本：已随口播链剥离。
- `~/.agents/skills/talkinghead-edit/brandkit/`：Python brandkit v1。

新 job 不得调用这些入口。需要复刻旧 job 时先迁移内容到：

- `data/rough-cut-edl.json`
- `data/captions.json`
- `data/beats.json`
- `data/broll.json`
- `project.json#variants`

只有迁移后的数据合同可以进入当前构建、QA 与交付链。

## 带货改造剥离清单（2026-07-21）

talking-head 工厂 fork 成「带货批量剪辑工厂」后，口播专用链路整段剥离。以下文件已从工作区删除（不再是历史兼容区，直接移除）：

理由：带货合同（docs/data-contract-commerce.md）是全新架构——libraries 素材库 → storyboard 排镜 → shot-match 匹配 → edge-tts 配音 → assembly-edl 拼装。口播那套「单条 A-roll → 静音/语义粗剪 → whisper 转录 → chapters/overlays 包装」的前提在带货里根本不存在，留着只会误导。

- `scripts/render-single-input-edl.mjs`：单源 EDL 渲染，带货是多源拼装（render-assembly-edl 接替）。
- `scripts/transcribe-editor.mjs`、`scripts/audit-editor-transcript.mjs`：whisper 编辑级转录 + 审计；带货字幕来自脚本、不经 ASR。
- `scripts/create-rough-cut-edl.mjs`、`scripts/apply-rough-cut-cuts.mjs`：静音检测粗剪链，带货无单条原片可粗剪。
- `scripts/transcribe-captions.mjs`：对粗剪重复 whisper 出字幕，带货字幕逐字来自 script.md。
- `scripts/build-composition.mjs`、`scripts/hud-overlays.mjs`：旧 chapters/overlays 包装 builder。
- `scripts/build-balanced-face-safe-job.mjs`、`build-claude-glass-job.mjs`、`build-dynamic-tight-job.mjs`：逐项目硬编码 builder。
- `scripts/build-youtube-horizontal-job.mjs`、`build-youtube-horizontal-v2.mjs`、`compose-youtube-horizontal-v2.mjs`：逐画幅硬编码 builder。
- 某商单客户单项目硬编码 builder（紧剪 / B-roll 烘焙 / 成片拼装）：已删除。
- `scripts/audit-youtube-shorts.py`、`render-shorts-batch.py`、`upload-shorts-batch.py`：旧 Shorts 批量 py 链。
- `scripts/make-app.sh`、`scripts/make-app-icon.py`：口播 App 打包脚本。
- `skills/talkinghead-edit/archive/brandkit-v1/`（engine.py 等）：Python brandkit v1 归档，无 live 代码引用。

同步清理 `package.json` 里指向以上文件的 npm scripts：`transcribe:editor`、`transcript:audit`、`transcribe`、`legacy:roughcut:silence`、`legacy:roughcut:apply`、`app`。

保留：`scripts/create-smoke-job.mjs`、`scripts/render-rough-cut-edl.mjs`（smoke 回归旧链路仍走它们）、`console/`（除口播编排半区外仍托管 visual-library / 主题 / 组件子系统，带货 beats 卡与主题选择继续依赖；其口播编排半区待另行按带货合同重构）。

