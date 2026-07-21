#!/usr/bin/env python3
# ─────────────────────────────────────────────────────────────
# vo_build.py — 带货配音合成引擎（edge-tts / ElevenLabs 双引擎）
#
# 被 scripts/vo-build.mjs 薄封装调用。edge_tts 是 Python 库，故核心逻辑在此。
#
# 逐 scene 合成 → 捕获词级时序 → 按最后一词收尾裁掉尾部静音
# → scene 间插入可配置气口 → 拼接为 data/vo/vo.wav（48k 16bit 单声道）
# → 写 data/vo/vo-timing.json（绝对时间轴，合同 schema）。
#
# 引擎：
#   - edge（默认，零密钥）：edge_tts WordBoundary 取词级时序。demo 依赖它，不许退化。
#   - elevenlabs（高质量）：/with-timestamps 端点取 characters 对齐，中文按字生成 token。
#     两条引擎共用 scene 裁尾 / 气口 / 拼接 / 绝对时间轴逻辑（不 fork 一套）。
#
# 密钥纪律：ElevenLabs API key 只从环境变量 ELEVENLABS_API_KEY 读取，
#   绝不 echo / 打印 / 写文件 / 进日志（含缓存与 vo-timing）。
#
# 幂等：按 (台词|engine|voiceId|引擎参数) 哈希缓存，未变的 scene 不重合成（不走网络）。
# 中间 mp3/wav 留在 data/vo/scenes/ 便于单句重合成。
# ─────────────────────────────────────────────────────────────
import argparse
import asyncio
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

DEFAULT_VOICE = "zh-CN-YunxiNeural"
DEFAULT_RATE = "+8%"          # 带货节奏，略快于自然语速
DEFAULT_BREATH = 0.15         # scene 间气口（秒）
DEFAULT_TAIL_PAD = 0.08       # 每 scene 末词后保留的尾音余量（秒），同时是尾部收口误差上限
DEFAULT_EL_MODEL = "eleven_multilingual_v2"   # ElevenLabs 默认模型（中文能力）
DEFAULT_EL_OUTPUT = "mp3_44100_128"           # ElevenLabs 输出格式（全等级可用），下游统一转 48k wav
EL_API_BASE = "https://api.elevenlabs.io"


def die(msg):
    print(f"[vo-build] 错误: {msg}", file=sys.stderr)
    sys.exit(1)


def load_json(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def safe_name(scene_id):
    return re.sub(r"[^A-Za-z0-9._-]", "_", str(scene_id))


def read_storyboard(job_dir):
    path = os.path.join(job_dir, "data", "storyboard.json")
    if not os.path.exists(path):
        die(f"找不到分镜: {path}")
    data = load_json(path)
    scenes = data.get("scenes") if isinstance(data, dict) else data
    if not isinstance(scenes, list) or not scenes:
        die(f"storyboard.json 无有效 scenes: {path}")
    out = []
    seen = set()
    for i, sc in enumerate(scenes):
        sid = sc.get("sceneId")
        line = str(sc.get("line") or "").strip()
        if not sid:
            die(f"第 {i + 1} 个 scene 缺 sceneId")
        if sid in seen:
            die(f"sceneId 重复: {sid}（每 scene 必须唯一）")
        seen.add(sid)
        if not line:
            die(f"scene {sid} 台词为空（台词是时间主轴，不能缺）")
        out.append({"sceneId": sid, "line": line})
    return out


def ffprobe_duration(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=nk=1:nw=1", path],
        capture_output=True, text=True,
    )
    if out.returncode != 0:
        die(f"ffprobe 读取时长失败: {path}\n{out.stderr.strip()}")
    try:
        return float(out.stdout.strip())
    except ValueError:
        die(f"ffprobe 时长解析失败: {path} → {out.stdout!r}")


def run_ffmpeg(args, what):
    res = subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args],
                         capture_output=True, text=True)
    if res.returncode != 0:
        die(f"ffmpeg {what} 失败:\n{res.stderr.strip()}")


# ─────────────────────────────────────────────────────────────
# 声音配置解析：把 project.json 的 voice（字符串或对象）+ CLI 归一为单一 dict
#   { engine, voiceId, rate(edge), model(elevenlabs), speed(elevenlabs) }
# 向后兼容：voice 是字符串 → edge voice；缺省 → edge 默认音。
# ─────────────────────────────────────────────────────────────
def resolve_voice(cfg, cli):
    vo_cfg = cfg.get("vo") or {}
    raw = vo_cfg.get("voice")
    if raw is None:
        raw = cfg.get("voice")

    if isinstance(raw, dict):
        base = dict(raw)
    elif isinstance(raw, str):
        base = {"engine": "edge", "voiceId": raw}   # 旧字符串写法 = edge voice
    else:
        base = {}

    def pick(*vals):
        for v in vals:
            if v is not None:
                return v
        return None

    engine = str(pick(cli.get("engine"), base.get("engine"), vo_cfg.get("engine"), "edge")).lower()
    if engine not in ("edge", "elevenlabs"):
        die(f"未知 VO 引擎: {engine}（支持 edge | elevenlabs）")

    # voiceId：CLI --voice-id / --voice > 配置 voiceId/voice > 引擎默认
    voice_id = pick(cli.get("voice_id"), cli.get("voice"),
                    base.get("voiceId"), base.get("voice"))
    if engine == "edge":
        voice_id = voice_id or DEFAULT_VOICE
    elif not voice_id:
        die("elevenlabs 引擎必须指定 voiceId（project.json vo.voice.voiceId 或 --voice-id）")

    return {
        "engine": engine,
        "voiceId": voice_id,
        "rate": pick(cli.get("rate"), base.get("rate"), vo_cfg.get("rate"), DEFAULT_RATE),
        "model": pick(cli.get("model"), base.get("model"), vo_cfg.get("model"), DEFAULT_EL_MODEL),
        "speed": pick(cli.get("speed"), base.get("speed"), vo_cfg.get("speed")),
    }


def voice_signature(vc):
    """缓存签名：文本以外的合成参数，engine + voiceId 必入 key。"""
    if vc["engine"] == "edge":
        payload = {"engine": "edge", "voiceId": vc["voiceId"], "rate": vc["rate"]}
    else:
        payload = {"engine": "elevenlabs", "voiceId": vc["voiceId"],
                   "model": vc["model"], "speed": vc["speed"]}
    return json.dumps(payload, sort_keys=True, ensure_ascii=False)


def synth_scene(vc, line, mp3_path):
    """合成单 scene（引擎分发）→ 写 mp3，返回相对词级时序 [{w, off, dur}]（秒）。"""
    if vc["engine"] == "edge":
        return asyncio.run(synth_scene_edge(line, vc["voiceId"], vc["rate"], mp3_path))
    if vc["engine"] == "elevenlabs":
        return synth_scene_elevenlabs(line, vc, mp3_path)
    die(f"未知 VO 引擎: {vc['engine']}")


async def synth_scene_edge(line, voice, rate, mp3_path):
    """edge-tts 合成单 scene → 写 mp3，返回相对词级时序 [{w, off, dur}]（秒）。"""
    import edge_tts
    comm = edge_tts.Communicate(line, voice, rate=rate, boundary="WordBoundary")
    words = []
    audio_bytes = 0
    with open(mp3_path, "wb") as f:
        try:
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    f.write(chunk["data"])
                    audio_bytes += len(chunk["data"])
                elif chunk["type"] == "WordBoundary":
                    words.append({
                        "w": chunk["text"],
                        "off": chunk["offset"] / 1e7,     # 100ns tick → 秒
                        "dur": chunk["duration"] / 1e7,
                    })
        except Exception as exc:  # noqa: BLE001 — 网络/Azure 失败要显式报出，不静默
            die(f"edge-tts 合成失败（台词: {line[:20]}…）: {exc}\n"
                f"edge-tts 走网络（Azure），请检查网络连通性后重试。")
    if audio_bytes == 0:
        die(f"edge-tts 未返回音频（台词: {line[:20]}…）——可能是 voice 名错误或网络中断。")
    return words


def chars_to_words(alignment):
    """ElevenLabs 字符对齐 → token 流（captions-lib 词级契约）。

    ElevenLabs /with-timestamps 返回的是逐字符对齐。两类语言分流，同一遍扫描搞定：
      - CJK / 全角标点等无空格文字：每个字符单独成 token（中文按字，逐字不变）。
      - 拉丁 / 数字（ASCII 可见字符 0x21–0x7E）：连续 run 合成一个词级 token，
        词自带前导空格（源文本词前有空白则 token 以空格开头），符合 captions-lib.mjs
        的英文契约「词级带空格」——否则逐字符喂进 joinTokens 会被 alnum 邻接启发式
        拆成「T h e s e」。
    纯空白字符只作词边界（时间并入相邻词），不单独成 token。
    """
    chars = alignment.get("characters") or []
    starts = alignment.get("character_start_times_seconds") or []
    ends = alignment.get("character_end_times_seconds") or []
    words = []
    buf = ""            # 当前拉丁词缓冲
    buf_start = None
    buf_end = None
    buf_lead = False    # 当前拉丁词是否带前导空格
    pending_space = False  # 下一个 token 前是否遇到过空白

    def flush_word():
        nonlocal buf, buf_start, buf_end, buf_lead
        if buf:
            token = (" " if buf_lead else "") + buf
            words.append({"w": token, "off": buf_start, "dur": max(0.0, buf_end - buf_start)})
            buf = ""
            buf_start = None
            buf_end = None
            buf_lead = False

    for ch, st, en in zip(chars, starts, ends):
        ch = str(ch)
        off = float(st)
        end = float(en)
        if not ch.strip():
            flush_word()            # 空白 = 词边界
            pending_space = True
            continue
        code = ord(ch) if len(ch) == 1 else 0
        is_ascii_word = 0x21 <= code <= 0x7E   # ASCII 可见字符（字母/数字/$/./'/-/标点）
        if is_ascii_word:
            if not buf:
                buf_start = off
                buf_lead = pending_space
            buf += ch
            buf_end = end
            pending_space = False
        else:
            # CJK / 全角 / 破折号等：单字成 token，保留前导空格边界（中文无空格→无前导）
            flush_word()
            token = (" " if pending_space else "") + ch
            words.append({"w": token, "off": off, "dur": max(0.0, end - off)})
            pending_space = False
    flush_word()
    return words


def _el_error_hint(code):
    if code in (401, 403):
        return "\n  → 401/403：ELEVENLABS_API_KEY 无效或无权限（用 secret get elevenlabs/api-key 注入）。"
    if code == 422:
        return "\n  → 422：请求体校验失败，多为 voiceId 不存在或 model_id 拼写错误。"
    if code == 429:
        return "\n  → 429：触发限流或配额耗尽，稍后重试或检查账户额度。"
    return ""


def synth_scene_elevenlabs(line, vc, mp3_path):
    """ElevenLabs /with-timestamps 合成单 scene → 写 mp3，返回相对词级时序。"""
    api_key = os.environ.get("ELEVENLABS_API_KEY")
    if not api_key:
        die("elevenlabs 引擎需要环境变量 ELEVENLABS_API_KEY。\n"
            "  用 `secret get elevenlabs/api-key` 把 key 注入子进程环境，绝不写入文件或日志。")

    body = {"text": line, "model_id": vc["model"]}
    if vc.get("speed") is not None:
        body["voice_settings"] = {"speed": float(vc["speed"])}
    url = (f"{EL_API_BASE}/v1/text-to-speech/{vc['voiceId']}/with-timestamps"
           f"?output_format={DEFAULT_EL_OUTPUT}")
    req = urllib.request.Request(
        url, data=json.dumps(body).encode("utf-8"),
        headers={"xi-api-key": api_key, "Content-Type": "application/json",
                 "Accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            payload = json.loads(resp.read())
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:400]
        die(f"ElevenLabs 合成失败 HTTP {exc.code}（台词: {line[:20]}…）: {detail}"
            f"{_el_error_hint(exc.code)}")
    except urllib.error.URLError as exc:
        die(f"ElevenLabs 网络错误（台词: {line[:20]}…）: {exc.reason}\n"
            "  ElevenLabs 走网络，请检查网络连通性后重试。")

    audio_b64 = payload.get("audio_base64")
    if not audio_b64:
        die(f"ElevenLabs 未返回音频（台词: {line[:20]}…）——检查 voiceId/model 是否有效。")
    with open(mp3_path, "wb") as f:
        f.write(base64.b64decode(audio_b64))

    alignment = payload.get("alignment") or payload.get("normalized_alignment")
    if not alignment:
        die(f"ElevenLabs 未返回对齐数据（台词: {line[:20]}…）——with-timestamps 端点应返回 alignment。")
    words = chars_to_words(alignment)
    if not words:
        die(f"ElevenLabs 对齐数据为空（台词: {line[:20]}…）——无法生成词级时序。")
    return words


def build(job_dir, vc, breath, tail_pad):
    scenes = read_storyboard(job_dir)
    vo_dir = os.path.join(job_dir, "data", "vo")
    scenes_dir = os.path.join(vo_dir, "scenes")
    os.makedirs(scenes_dir, exist_ok=True)

    sig = voice_signature(vc)

    # ── 1. 逐 scene 合成（带幂等缓存；缓存 key = 文本 + engine + voiceId + 引擎参数）──
    synth_count = 0
    reuse_count = 0
    for sc in scenes:
        sid = safe_name(sc["sceneId"])
        mp3_path = os.path.join(scenes_dir, f"{sid}.mp3")
        cache_path = os.path.join(scenes_dir, f"{sid}.json")
        digest = hashlib.sha256(f"{sc['line']}|{sig}".encode("utf-8")).hexdigest()

        cached = None
        if os.path.exists(cache_path) and os.path.exists(mp3_path):
            try:
                meta = load_json(cache_path)
                if meta.get("hash") == digest:
                    cached = meta.get("words")
            except (ValueError, OSError):
                cached = None

        if cached is not None:
            sc["words"] = cached
            reuse_count += 1
        else:
            sc["words"] = synth_scene(vc, sc["line"], mp3_path)
            write_json(cache_path, {
                "hash": digest, "line": sc["line"],
                "engine": vc["engine"], "voiceId": vc["voiceId"],
                "words": sc["words"],
            })
            synth_count += 1

    # ── 2. 逐 scene 裁尾 + 转码为统一 wav（48k mono s16），量出真实时长 ──
    for sc in scenes:
        sid = safe_name(sc["sceneId"])
        mp3_path = os.path.join(scenes_dir, f"{sid}.mp3")
        wav_path = os.path.join(scenes_dir, f"{sid}.wav")
        words = sc["words"]
        # 裁到「末词结束 + 尾音余量」，剔掉 edge-tts ~0.8s 的尾部静音
        target = None
        if words:
            last = words[-1]
            target = last["off"] + last["dur"] + tail_pad
        args = ["-i", mp3_path]
        if target:
            args += ["-t", f"{target:.3f}"]
        args += ["-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", wav_path]
        run_ffmpeg(args, f"转码 scene {sc['sceneId']}")
        sc["wav"] = wav_path
        sc["actual"] = ffprobe_duration(wav_path)

    # ── 3. 气口静音（scene 之间）──────────────────────────────
    breath_path = os.path.join(scenes_dir, "_breath.wav")
    if breath > 0 and len(scenes) > 1:
        run_ffmpeg(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono",
                    "-t", f"{breath:.3f}", "-c:a", "pcm_s16le", breath_path], "生成气口静音")

    # ── 4. 组装绝对时间轴（cursor 累加不四舍五入，只在输出时 round）──
    cursor = 0.0
    out_scenes = []
    for i, sc in enumerate(scenes):
        start = cursor
        words_abs = [{
            "w": w["w"],
            "t": round(cursor + w["off"], 3),
            "d": round(w["dur"], 3),
        } for w in sc["words"]]
        end = cursor + sc["actual"]
        out_scenes.append({
            "sceneId": sc["sceneId"],
            "start": round(start, 3),
            "end": round(end, 3),
            "words": words_abs,
        })
        cursor = end + (breath if i < len(scenes) - 1 else 0.0)

    if vc["engine"] == "edge":
        timing = {"engine": "edge-tts", "voice": vc["voiceId"], "rate": vc["rate"],
                  "breathSec": breath, "scenes": out_scenes}
    else:
        timing = {"engine": "elevenlabs", "voiceId": vc["voiceId"], "model": vc["model"],
                  "breathSec": breath, "scenes": out_scenes}
        if vc.get("speed") is not None:
            timing["speed"] = vc["speed"]
    write_json(os.path.join(vo_dir, "vo-timing.json"), timing)

    # ── 5. 拼接 vo.wav（concat demuxer；scene 间夹气口，末尾不夹）──
    list_path = os.path.join(scenes_dir, "_concat.txt")
    with open(list_path, "w", encoding="utf-8") as f:
        for i, sc in enumerate(scenes):
            f.write(f"file '{os.path.abspath(sc['wav'])}'\n")
            if breath > 0 and i < len(scenes) - 1:
                f.write(f"file '{os.path.abspath(breath_path)}'\n")
    vo_path = os.path.join(vo_dir, "vo.wav")
    run_ffmpeg(["-f", "concat", "-safe", "0", "-i", list_path,
                "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", vo_path], "拼接 vo.wav")

    vo_dur = ffprobe_duration(vo_path)
    last_word_end = 0.0
    for sc in reversed(out_scenes):
        if sc["words"]:
            lw = sc["words"][-1]
            last_word_end = lw["t"] + lw["d"]
            break
    print(f"[vo-build] 完成: {len(scenes)} scene（合成 {synth_count} / 复用 {reuse_count}）")
    print(f"[vo-build]   vo.wav = {vo_dur:.3f}s · 末词收于 {last_word_end:.3f}s "
          f"· 收口误差 {abs(vo_dur - last_word_end):.3f}s")
    print(f"[vo-build]   → {os.path.join('data', 'vo', 'vo.wav')} · "
          f"{os.path.join('data', 'vo', 'vo-timing.json')}")


def main():
    ap = argparse.ArgumentParser(description="带货配音合成（edge-tts / ElevenLabs）")
    ap.add_argument("--job", required=True, help="job 目录（绝对路径）")
    ap.add_argument("--engine", default=None, choices=["edge", "elevenlabs"])
    ap.add_argument("--voice", default=None, help="edge voice 名 / elevenlabs voiceId（通用覆盖）")
    ap.add_argument("--voice-id", dest="voice_id", default=None, help="voiceId 显式覆盖")
    ap.add_argument("--model", default=None, help="elevenlabs model_id")
    ap.add_argument("--speed", default=None, type=float, help="elevenlabs 语速（voice_settings.speed）")
    ap.add_argument("--rate", default=None, help="edge 语速（如 +8%%）")
    ap.add_argument("--breath", default=None, type=float)
    ap.add_argument("--tail-pad", dest="tail_pad", default=None, type=float)
    a = ap.parse_args()

    job_dir = a.job
    if not os.path.isdir(job_dir):
        die(f"job 目录不存在: {job_dir}")
    cfg_path = os.path.join(job_dir, "project.json")
    cfg = load_json(cfg_path) if os.path.exists(cfg_path) else {}
    vo_cfg = cfg.get("vo") or {}

    cli = {"engine": a.engine, "voice": a.voice, "voice_id": a.voice_id,
           "model": a.model, "speed": a.speed, "rate": a.rate}
    vc = resolve_voice(cfg, cli)
    breath = a.breath if a.breath is not None else float(vo_cfg.get("breathSec", DEFAULT_BREATH))
    tail_pad = a.tail_pad if a.tail_pad is not None else float(vo_cfg.get("tailPadSec", DEFAULT_TAIL_PAD))

    build(job_dir, vc, breath, tail_pad)


if __name__ == "__main__":
    main()
