#!/usr/bin/env python3
# ─────────────────────────────────────────────────────────────
# vo_build_test.py — chars_to_words 回归自测（纯单测，无网络）
#   锁死 ElevenLabs 字符级对齐 → token 流的三条契约：
#     1. 拉丁/数字连续 run 聚合成词级 token，词自带前导空格（captions-lib「词级带空格」契约）
#     2. CJK 逐字成 token，字间无空格（中文路径逐字不变）
#     3. 词首字符 start → 词末字符 end 作为 token 时间
#   运行: python3 scripts/vo_build_test.py   （退出码 0 = 全过）
# ─────────────────────────────────────────────────────────────
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vo_build import chars_to_words  # noqa: E402


def alignment(text, step=0.1):
    """把一段文本铺成逐字符对齐（模拟 ElevenLabs /with-timestamps alignment）。"""
    chars = list(text)
    starts = [round(i * step, 3) for i in range(len(chars))]
    ends = [round((i + 1) * step, 3) for i in range(len(chars))]
    return {
        "characters": chars,
        "character_start_times_seconds": starts,
        "character_end_times_seconds": ends,
    }


def check(name, got, want):
    if got != want:
        print(f"✗ {name}\n    got : {got!r}\n    want: {want!r}", file=sys.stderr)
        return False
    print(f"✓ {name}")
    return True


def main():
    ok = True

    # ── 1. EN 价格句：词聚合 + 前导空格 + 标点贴词尾，token 拼回逐字一致 ──
    en = "It's $649.99. Not cheap."
    words = chars_to_words(alignment(en))
    tokens = [w["w"] for w in words]
    ok &= check("EN 词级 token", tokens, ["It's", " $649.99.", " Not", " cheap."])
    ok &= check("EN token 拼回逐字一致（含空格标点）", "".join(tokens), en)

    # 时间取词首→词末：" $649.99." 覆盖第 5..12 号字符（0-indexed off=0.5, end=1.3）
    price = words[1]
    ok &= check("EN 词起始 = 首字符 start", round(price["off"], 3), 0.5)
    ok &= check("EN 词时长 = 首→末字符跨度", round(price["dur"], 3), 0.8)

    # ── 2. CN 逐字：单字成 token、字间无空格（中文路径逐字不变）──
    cn = "卷发棒。"
    cn_tokens = [w["w"] for w in chars_to_words(alignment(cn))]
    ok &= check("CN 逐字 token 无空格", cn_tokens, ["卷", "发", "棒", "。"])
    ok &= check("CN token 拼回逐字节一致", "".join(cn_tokens), cn)

    # ── 3. 中英混排：CJK 与 Latin run 各按各的契约切，边界无多余空格 ──
    mixed_tokens = [w["w"] for w in chars_to_words(alignment("买X4很稳"))]
    ok &= check("混排 token", mixed_tokens, ["买", "X4", "很", "稳"])

    # ── 4. 破折号/全角标点非 ASCII → 单字成 token，前导空格随边界 ──
    dash_tokens = [w["w"] for w in chars_to_words(alignment("a — b"))]
    ok &= check("破折号带空格边界", dash_tokens, ["a", " —", " b"])

    # ── 5. 空对齐 → 空词表（不炸）──
    ok &= check("空对齐", chars_to_words({}), [])

    if not ok:
        print("\nFAILED", file=sys.stderr)
        sys.exit(1)
    print("\nALL PASS")


if __name__ == "__main__":
    main()
