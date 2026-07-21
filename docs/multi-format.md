# 一鱼多吃：一份 EDL，多画幅成片

## 目标

一份脚本 + 一个产品素材库，一次拼装 EDL，尽量产出：

- 抖音 / 视频号竖屏（主交付）
- YouTube 横屏
- YouTube Shorts / 二次分发短切片

核心原则：**一份 assembly EDL，多画幅重排**。不为每个平台重排一套素材、不硬裁竖版凑横版、不从平台下载件二压再切。

## 内容资产层级

```text
一份 script.md
  ↓
storyboard + shot-match（逐镜匹配，一次 gate2）
  ↓
data/assembly-edl.json（VO 驱动的时间线真值）+ 拼装母版 out/<slug>/assembly.mp4
  ↓
同一份字幕 / 贴片卡数据
  ↓
多画幅 composition（build:variants，同一 builder、同一数据）
  ├→ douyin-vertical       1080x1920
  ├→ youtube-horizontal    1920x1080（同一 EDL 重排，不硬裁）
  └→ youtube-shorts        1080x1920 / stream copy 自竖版母版
```

## Variant 配置

在 `project.json` 里写（示例取自 `jobs/dyson-heat-pain`）：

```json
{
  "variants": [
    {
      "id": "douyin-vertical",
      "label": "抖音竖屏",
      "platform": "douyin",
      "canvas": { "width": 1080, "height": 1920, "fps": 30 },
      "outputName": "douyin-vertical.mp4",
      "caption": { "maxCharsPerLine": 14 }
    },
    {
      "id": "youtube-horizontal",
      "label": "YouTube 横屏",
      "platform": "youtube",
      "canvas": { "width": 1920, "height": 1080, "fps": 30 },
      "outputName": "youtube-horizontal.mp4",
      "caption": { "maxCharsPerLine": 28 }
    }
  ]
}
```

```bash
npm run build:variants -- --job jobs/<slug>     # 构建所有画幅
npm run check:variants -- --job jobs/<slug>     # 逐 variant lint + validate + inspect
npm run render:variants -- --job jobs/<slug>    # 渲染并 QA
npm run deliver:variants -- --job jobs/<slug>   # 交付
```

## 画幅适配：cover 与 blur-pad

素材与画布画幅错配是常态（横版官方素材填竖版画布）。`assembly-edl.json` 每段用 `fit` 表达适配方式：

- `cover`（默认）：素材向画布内容安全裁切填充。注意 16:9 素材上 9:16 画布只保留中央约 1/3 宽度——居中烧字会被裁碎。
- `blur-pad`：前景 contain 完整呈现 + 同源模糊放大背景填充画布。用于画面信息不可裁的镜头（烧字 / 图形 / UI 录屏 / 产品静展）。**禁纯色 / 黑边 pad，填充必须来自素材本身。**
- 派生默认规则：画幅错配 >20% 且该镜 `hasBurnedText` 或 `shotType ∈ {screen, graphic}` → `blur-pad`；其余 `cover`。shot-match 可用可选 `fit` 字段人工覆盖。

## 竖版（主交付）

用途：抖音、视频号、YouTube Shorts。

- 产品主体优先，字幕在中下 1/3 安全区、不压主体。
- 贴片卡少而短，前 3 秒默认不进卡。
- 竖屏大字，maxChars 14；右侧留互动栏空间，关键字不放最右侧。

## 横版

用途：YouTube 长视频、B 站横屏候选。

- 16:9 画布走**同一 EDL 重排**，不是把竖版硬裁。
- 必须真实填满 16:9，禁 `contain` / `pad` 补左右黑边；最终 MP4 抽帧发现 pillarbox 即 QA 失败。
- 产品主体保留；信息层（贴片卡、关键数字）可比竖版更展开，但不能变整页 PPT。
- 字幕 maxChars 放宽（示例 28），仍在安全区不压主体。

## Shorts / 短切片

- 从竖版母版或高码率竖版切，不从平台下载件二压。
- 一个 Short 一个结论。
- 默认必须 `stream copy`（`ffmpeg -c copy`），不重新渲染 / 编码：

```bash
npm run cut:shorts -- --job jobs/<slug>
```

- 必须重编码时写明原因，保留高码率 / 低 CRF。
- 先本地样片包，肉眼 QA 后再上传；输出 1080x1920 / AAC 音频。

## 推荐画幅矩阵

| 版本 | 画幅 | 时长 | 用途 |
|------|------|------|------|
| douyin-vertical | 1080x1920 | 25–40s | 抖音 / 视频号（主交付）|
| youtube-horizontal | 1920x1080 | 同一 EDL 重排 | YouTube 横屏 |
| youtube-shorts | 1080x1920 | ≤120s | Shorts 涨粉 |
| clips | 1080x1920 | 15–60s | 钩子测试 / 二次分发 |

## 不做什么

- 不为每个平台重排一套素材匹配。
- 不把竖版硬裁成横版。
- 不让横版失去产品主体或变成整页 PPT。
- 不为每个平台手改一套字幕 HTML。
- 不从平台下载件 / 二压件继续切 Shorts。
- 不用纯色 / 黑边 pad 或 freeze 帧掩盖画幅错配。
