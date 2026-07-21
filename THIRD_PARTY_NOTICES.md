# Third-Party Notices

本项目（MIT，见 [LICENSE](LICENSE)）在源码树中包含或在运行时依赖以下第三方组件。各组件的版权与许可归其各自作者所有，其许可条款独立于本项目的 MIT 许可。

## 随源码分发的资产（tracked in this repo）

### Inter — 字体
- 文件：`themes/_shared/fonts/Inter-400-latin.woff2`、`Inter-700-latin.woff2`
- 作者：Rasmus Andersson / The Inter Project Authors
- 许可：SIL Open Font License 1.1 · https://github.com/rsms/inter

### LXGW WenKai TC 霞鹜文楷 — 字体
- 文件：`themes/_shared/fonts/LXGWWenKaiTC-400-latin.woff2`
- 作者：LXGW（落霞孤鹜）
- 许可：SIL Open Font License 1.1 · https://github.com/lxgw/LxgwWenKaiTC

### GSAP — 动画运行时
- 文件：`themes/_shared/vendor/gsap.min.js`（GSAP 3.14.2）
- 作者：Jack Doyle / GreenSock, Inc.
- 许可：GreenSock Standard License，Copyright 2025 GreenSock，All rights reserved · https://gsap.com/standard-license
- 说明：GSAP 使用其自有许可（非 MIT）。再分发或商用请遵循 GreenSock 的许可条款，本项目的 MIT 许可不适用于该文件。

## 运行时依赖（npm，install 时拉取，未随本仓库分发）

### hyperframes
- 用途：HTML → 视频 composition 的渲染引擎（`npm run check` / `render:*` / demo）
- 通过 `package.json` 声明，安装到 `node_modules/`（不入 git）
- 许可：以其发布包 / 官网声明为准

## 外部命令行工具（本机预装，被调用但不随本仓库分发）

这些工具由管线通过子进程调用，用户需自行安装；其许可以各自项目为准：

- **FFmpeg** —— 归一化、切镜、拼装、抽帧（LGPL/GPL，取决于构建）· https://ffmpeg.org
- **edge-tts** —— VO 词级语音合成（GPLv3）· https://github.com/rany2/edge-tts
- **Pillow (PIL)** —— demo 合成素材绘制（HPND / MIT-CMU）· https://python-pillow.org

## 素材版权边界

本仓库**不含任何品牌 / 产品素材**。真实素材库（`libraries/`）与成片产物（`jobs/`）整目录不入 git（见 `.gitignore`）。`sources.json` 只登记来源 URL 与用途边界，口径为「仅本地管线验证，版权归品牌，不入 git 不再分发」。demo 使用的是零版权的程序化合成素材。
