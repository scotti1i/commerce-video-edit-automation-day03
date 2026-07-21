// ─────────────────────────────────────────────────────────────
// 字幕分条核心库
// 从 captions-from-edl.mjs 原样抽出 groupWords / joinTokens / round，
// 供旧口播链路（captions-from-edl）与带货链路（captions-from-vo）共用。
//
// 双语支持（中文按字 token / 英文按词带空格 token）：
//   中文 token 流 = 无空格的单字符（ElevenLabs 字符对齐，每字一 token）。
//   英文 token 流 = 词级带空格（词自带前导/尾随空格，收口标点紧贴词尾单独成 token）。
// joinTokens 保留 token 自带的词间空格（英文正确断词），中文无空格 → 行为逐字不变。
// groupWords 末尾做 Latin 收口标点归位（healLatinBoundaries）：把被切到下一条
// 开头的 ASCII 收口标点并回上一条词尾，消除「孤立标点单独成条」和「标点与词被切开」。
// 判定集只含 ASCII 收口标点，中文全角标点（。！？，）不在集内，故中文产物逐字不变
// （已用 4 条真 fixture 对照验证）。
// ─────────────────────────────────────────────────────────────

// 词级 token 分条：中文按标点+字数收口，英文靠 token 自带空格断词
// words: [{ text, start, end }]（时间线已连续，调用方负责重映射）
export function groupWords(words, { maxChars, maxDuration }) {
  const result = [];
  let group = [];
  for (const word of words) {
    group.push(word);
    const text = joinTokens(group.map((item) => item.text));
    const duration = group.at(-1).end - group[0].start;
    const punctuation = /[。！？!?；;，,]$/.test(text);
    if ((text.length >= maxChars && punctuation) || text.length >= maxChars + 4 || duration >= maxDuration) flush();
  }
  flush();
  return healLatinBoundaries(result);

  function flush() {
    if (!group.length) return;
    const text = joinTokens(group.map((item) => item.text)).trim();
    if (text) {
      result.push({
        s: round(group[0].start),
        e: round(group.at(-1).end),
        t: text
      });
    }
    group = [];
  }
}

// token 拼接：保留 token 自带的词间空格（英文词级带空格流），
// 中文单字 token 无空格 → 只走原 alnum 邻接启发式（结果逐字不变）。
export function joinTokens(tokens) {
  let text = "";
  let prevTrailingSpace = false;
  for (const token of tokens) {
    const raw = String(token ?? "");
    const value = raw.trim();
    if (!value) {
      // 纯空白 token：代表一个词间空格（时间被相邻词吸收，不成条，只记标记）
      if (text) prevTrailingSpace = true;
      continue;
    }
    // 词间空格来源：本 token 自带前导空格 / 上一 token 自带尾随空格 / 相邻 alnum（旧启发式）
    const carriesSpace = prevTrailingSpace || /^\s/.test(raw);
    const alnumAdjacent = /[a-zA-Z0-9]$/.test(text) && /^[a-zA-Z0-9]/.test(value);
    const needsSpace = text !== "" && (carriesSpace || alnumAdjacent);
    text = `${text}${needsSpace ? " " : ""}${value}`;
    prevTrailingSpace = /\s$/.test(raw);
  }
  return text;
}

// 只匹配 ASCII 收口标点（逗号/句号/叹问号/分号/冒号/右括号）。
// 中文全角标点（。！？，；：）码位 ≥ U+2E00，不在此集，故中文路径不触发。
const LATIN_TRAIL_PUNCT = /^([,.!?;:)\]}]+)/;

// EN 边界修复：把被切到下一条开头的 Latin 收口标点并回上一条词尾。
// - 上一条存在且本条以 ASCII 收口标点开头 → 该标点紧贴并回上一条词尾（无空格）。
// - 剩余仍有正文 → 保留为新条（时间不动，与上一条不重叠）。
// - 剩余为空（整条就是孤立标点）→ 整条并入上一条，时间并给上一条填补空档。
function healLatinBoundaries(captions) {
  const out = [];
  for (const cap of captions) {
    const prev = out[out.length - 1];
    const match = prev ? LATIN_TRAIL_PUNCT.exec(cap.t) : null;
    if (!match) {
      out.push({ ...cap });
      continue;
    }
    prev.t = `${prev.t}${match[1]}`;
    const rest = cap.t.slice(match[1].length).trim();
    if (rest) {
      out.push({ ...cap, t: rest });
    } else {
      prev.e = cap.e;
    }
  }
  return out;
}

export function round(value) {
  return Math.round(Number(value) * 1000) / 1000;
}
