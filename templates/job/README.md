# Job 模板（带货）

每条带货成片一个 job。素材不进 job —— 素材库在 `libraries/<product>/`，job 只通过 `data/shot-match.json` 的 shotId 引用，绝不直接引 `raw/` 路径。

建议流程（数据合同见 docs/data-contract-commerce.md）：

1. 写脚本：编辑 `script.md`；钩子 / 必提卖点 / 禁忌先在 `project.md` 定死。
2. 排分镜：把脚本拆成 `data/storyboard.json`，每镜一句台词 + `visualBrief` + `constraints`；一条片必须有 `role: hook` 开场。
3. 匹配素材：从 `project.json#library` 选镜，写 `data/shot-match.json`，逐镜 `reason` + `qa/match/<scene>.jpg` 证据帧；过 gate 2 才 approve。
4. 配音：edge-tts 生成 `data/vo/vo.wav` 与 `data/vo/vo-timing.json`（台词是时间主轴）。
5. 拼装：由 storyboard + shot-match + vo-timing 推 `data/assembly-edl.json`，再构建成片。

注意：`data/*.json` 是内容事实源，`index.html` / 成片是可重复构建的渲染产物。视频段一律静音，音轨 = VO（+ 可选 BGM）。竖版是主交付，横版走同一 EDL 重排，不硬裁。
