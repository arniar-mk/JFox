/*
 * Reading a text file the user picked. Subtitle files for Chinese and
 * Japanese are often not UTF-8 (GB18030, Big5 and Shift_JIS files are still
 * everywhere, UTF-16 comes out of some editors), and `file.text()` would
 * turn those into noise.
 */

export interface DecodedText {
  readonly text: string;
  /** The encoding it was read as, as `TextDecoder` names it. */
  readonly encoding: string;
}

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
/** What any few lines are full of: kana, punctuation, and the commonest Han of simplified, traditional and Japanese text. */
const USUAL =
  /[ぁ-ゖァ-ヺー、。，！？…「」的一是不了在人有我他她你它这這那哪个個们們中大小多少上下来來去到出会會说說话話国國为為和与與子地也要就得可以能好很没沒都还還过過对對时時后後里裡家学學生年月日今天吗嗎吧呢啊什么麼怎样樣知道想看见見听聽给給让讓把被从從现現开開关關发發动動作事情心手头頭面真当當谢謝请請谁誰先自己再只太快走等点點用行本前方分于於而之如同所然成经經起定无無其些主理因但已此使明三二十两兩第新名加外间間问問最高长長实實意应應文回信常入位全正力电電机機体體法女老门門打叫吃死爱愛気何私思言持待込々]/g;
/** What a wrong reading is full of: characters for private use (Big5 read as GB18030) and what fits nothing. */
const NOISE = /[\ue000-\uf8ff\ufffd]/g;

function tryDecode(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    // Not that encoding.
    return null;
  }
}

/**
 * UTF-16 without a byte-order mark: in text that is mostly ASCII (a subtitle
 * file: digits, arrows, line breaks), every other byte is zero. Little endian
 * has them at odd offsets, big endian at even ones.
 */
function utf16WithoutMark(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const sample = Math.min(bytes.length, 4096) & ~1;
  if (sample < 4) return null;
  let even = 0;
  let odd = 0;
  for (let i = 0; i < sample; i += 2) {
    if (bytes[i] === 0) even++;
    if (bytes[i + 1] === 0) odd++;
  }
  const pairs = sample / 2;
  if (odd > pairs * 0.3 && even < pairs * 0.05) return 'utf-16le';
  if (even > pairs * 0.3 && odd < pairs * 0.05) return 'utf-16be';
  return null;
}

/**
 * Decodes the bytes of a text file. A byte-order mark decides; without one,
 * UTF-16 when every other byte is zero, then UTF-8 when the bytes are valid
 * UTF-8 (text in another encoding almost never is). Bytes in one of the
 * double-byte encodings are mostly valid in the others as well, as rare
 * characters: of GB18030 (which also reads GBK and GB2312), Big5, Shift_JIS
 * and UTF-8 with a few bytes broken, the reading with the most usual
 * characters is taken. Bytes that fit nothing become replacement characters.
 * The result has no byte-order mark.
 */
export function decodeText(bytes: Uint8Array): DecodedText {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8' };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'utf-16le' };
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return { text: new TextDecoder('utf-16be').decode(bytes), encoding: 'utf-16be' };

  // UTF-16 without a mark: valid UTF-8 too (full of NULs), so it is told apart first, by its zero bytes.
  const sixteen = utf16WithoutMark(bytes);
  if (sixteen) {
    const text = tryDecode(bytes, sixteen);
    if (text !== null) return { text, encoding: sixteen };
  }

  const utf8 = tryDecode(bytes, 'utf-8');
  if (utf8 !== null) return { text: utf8, encoding: 'utf-8' };

  let best = { text: '', encoding: '', score: -Infinity };
  for (const encoding of ['utf-8', 'windows-1252', 'gb18030', 'big5', 'shift_jis']) {
    const text = new TextDecoder(encoding).decode(bytes);
    const score = count(text, USUAL) - count(text, NOISE);
    if (score > best.score) best = { text, encoding, score };
  }
  return { text: best.text, encoding: best.encoding };
}

/** Reads a picked file (a subtitle file) as text, whatever it is encoded in. See `decodeText`. */
export async function readTextFile(file: Blob): Promise<string> {
  return decodeText(new Uint8Array(await file.arrayBuffer())).text;
}
