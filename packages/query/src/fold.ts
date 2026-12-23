/*
 * Folding: the request is compared in a folded form (half width, lower case,
 * no accents, simplified characters, one space for any run of white space),
 * and every position of the folded text remembers which characters of the
 * original it came from, so that a match can be reported as a span of what
 * was typed.
 */

/** Folded text with, per code unit, the original range of the character it came from. */
export interface Folded {
  readonly text: string;
  /** Original offset where the source character of `text[i]` starts. */
  readonly from: readonly number[];
  /** Original offset where it ends. */
  readonly to: readonly number[];
}

/*
 * Traditional to simplified, for the characters the grammar itself uses and
 * the ones in everyday names of roles and genres. Not a converter: both the
 * request and the vocabulary go through it, which is enough to compare them.
 */
const T2S_PAIRS =
  '對对 臺台 詞词 話话 劇剧 類类 題题 沒没 無无 兩两 時时 鐘钟 鍾钟 內内 語语 韓韩 簡简 體体 漢汉 國国 華华 雙双 ' +
  '發发 後后 來来 現现 開开 還还 過过 長长 樣样 與与 個个 點点 於于 幾几 間间 這这 關关 動动 畫画 實实 員员 導导 ' +
  '監监 製制 廠厂 標标 籤签 鍵键 號号 碼码 編编 僅仅 須须 應应 該该 們们 嗎吗 麼么 給给 幫帮 請请 謝谢 薦荐 尋寻 ' +
  '觀观 電电 說说 説说 講讲 裡里 裏里 產产 當当 會会 為为 從从 舊旧 優优 選选 濾滤 較较 豐丰 佔占 滿满 約约 將将 ' +
  '剛刚 總总 數数 單单 齊齐 歡欢 愛爱 東东 車车 門门 見见 訪访 記记 憶忆 書书 鄰邻 職职 場场 聽听 讓让 風风 戲戏 ' +
  '級级 種种 夠够 適适 錄录 譯译 帶带 暫暂 別别 絕绝 極极 盡尽 頭头 並并 癆痨 蠻蛮 討讨 厭厌 慮虑 問问 煩烦 據据 ' +
  '執执 兒儿 溫温 純纯 邊边 樂乐 戀恋 夢梦 遠远 謎谜 歷历 灣湾 萬万 獨独 終终 結结 續续 線线 輕轻 靜静';

const T2S: ReadonlyMap<string, string> = new Map(
  T2S_PAIRS.split(' ').map((pair) => [pair.charAt(0), pair.charAt(1)] as const),
);

const WORD = /[\p{L}\p{N}]/u;
const MARK = /\p{M}/u;
/** Format and control characters, unpaired surrogates, private use, variation selectors: never text. */
const INVISIBLE = new RegExp(String.raw`[\p{Cf}\p{Cc}\p{Cs}\p{Co}\u{fe00}-\u{fe0f}]`, 'u');
const LINE_BREAK = new RegExp(String.raw`[\n\r\v\f\u{2028}\u{2029}]`, 'u');
const SPACE = /\s/;
const SURROGATE_PAIR = /^[\ud800-\udbff][\udc00-\udfff]$/;
const isSurrogatePair = (text: string): boolean => SURROGATE_PAIR.test(text);

/** A character that can be part of a word: a letter, a digit, or a mark on one. */
export function isWordChar(ch: string): boolean {
  return ch !== '' && (WORD.test(ch) || MARK.test(ch));
}

/** The character (one or two code units) that starts at `p`; empty past the end. */
export function charAtPoint(text: string, p: number): string {
  const code = text.codePointAt(p);
  if (code === undefined) return '';
  return code > 0xffff ? text.slice(p, p + 2) : text.charAt(p);
}

export function isAsciiAlnum(ch: string): boolean {
  return ch !== '' && ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'Z'));
}

function mapUnit(ch: string): string {
  const simplified = T2S.get(ch);
  if (simplified !== undefined) return simplified;
  const code = ch.charCodeAt(0);
  // Katakana ァ..ヶ and the iteration marks sit exactly 0x60 above their hiragana.
  if ((code >= 0x30a1 && code <= 0x30f6) || code === 0x30fd || code === 0x30fe) return String.fromCharCode(code - 0x60);
  // más is mas and año is ano: an accent is often left out, and a letter with one is part of its word like any other.
  const letter = ch.normalize('NFD').charAt(0);
  return isAsciiAlnum(letter) ? letter : ch;
}

const cache = new Map<string, string>();

/** One original character, folded: compatibility forms, case, script variants. May be several units, or a space. */
function foldChar(raw: string): string {
  if (raw.length === 1 && raw < '\u0080') return raw >= 'A' && raw <= 'Z' ? raw.toLowerCase() : raw;
  const known = cache.get(raw);
  if (known !== undefined) return known;
  let out = '';
  for (const ch of raw.normalize('NFKC').toLowerCase()) out += ch.length === 1 ? mapUnit(ch) : ch;
  if (cache.size < 8192) cache.set(raw, out);
  return out;
}

/**
 * Folds a request. White space of any kind and length becomes one space, or
 * one line break if the run contains one; invisible characters and marks that
 * sit on nothing disappear; a mark is composed with the letter before it, or
 * else taken into that letter's range.
 */
export function fold(text: string): Folded {
  const units: string[] = [];
  const from: number[] = [];
  const to: number[] = [];

  const push = (ch: string, start: number, end: number) => {
    if (LINE_BREAK.test(ch) || SPACE.test(ch)) {
      const kind = LINE_BREAK.test(ch) ? '\n' : ' ';
      const last = units.length - 1;
      if (last >= 0 && (units[last] === ' ' || units[last] === '\n')) {
        if (kind === '\n') units[last] = '\n';
        to[last] = end;
      } else {
        units.push(kind);
        from.push(start);
        to.push(end);
      }
      return;
    }
    if (INVISIBLE.test(ch)) return;
    if (MARK.test(ch)) {
      const last = units.length - 1;
      const pair = last >= 1 && from[last - 1] === from[last] && isSurrogatePair(units[last - 1]! + units[last]!);
      const before = last < 0 ? '' : pair ? units[last - 1]! + units[last]! : units[last]!;
      if (!isWordChar(before)) return;
      if (ch.length === 1) {
        const composed = (before + ch).normalize('NFC');
        if (composed.length === 1) {
          units[last] = mapUnit(composed);
          to[last] = end;
          return;
        }
      }
      // A mark that does not compose (要 with an accent) still belongs to its
      // character: it widens that character's range and is not a unit of its own,
      // so no span ever starts or ends between the two.
      for (let k = last; k >= 0 && from[k] === from[last]; k--) to[k] = end;
      return;
    }
    for (let k = 0; k < ch.length; k++) {
      units.push(ch.charAt(k));
      from.push(start);
      to.push(end);
    }
  };

  for (let i = 0; i < text.length;) {
    const code = text.codePointAt(i)!;
    const end = i + (code > 0xffff ? 2 : 1);
    const folded = foldChar(text.slice(i, end));
    if (folded.length === 1) push(folded, i, end);
    else for (const ch of folded) push(ch, i, end);
    i = end;
  }
  return { text: units.join(''), from, to };
}

/** The folded form of a name, for looking it up. */
export function foldKey(text: string): string {
  return fold(text).text.trim();
}
