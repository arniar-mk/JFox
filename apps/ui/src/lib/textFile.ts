/*
 * Reading a text file the user picked. Subtitle files for Chinese and
 * Japanese are often not UTF-8 (GB18030 and Shift_JIS files are still
 * everywhere, UTF-16 comes out of some editors), and `file.text()` would
 * turn those into noise.
 */

export interface DecodedText {
  readonly text: string;
  /** The encoding it was read as, as `TextDecoder` names it. */
  readonly encoding: string;
}

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
const HIRAGANA = /[ぁ-ゖ]/g;
const NOT_ASCII = /[^\u0000-\u007f]/g;

function tryDecode(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    // Not that encoding, or one this engine does not know.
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
 * UTF-16 when every other byte is zero, then UTF-8 when the bytes are valid UTF-8 (text in another encoding almost
 * never is), then Shift_JIS when that reading is Japanese (it has hiragana),
 * then GB18030 (which also reads GBK and GB2312), then Big5. Bytes that fit
 * nothing are read as UTF-8 with replacement characters. The result has no
 * byte-order mark.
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

  // Chinese bytes read as Shift_JIS mostly fail; when they do not, they give no run of hiragana.
  const japanese = tryDecode(bytes, 'shift_jis');
  if (japanese !== null && count(japanese, HIRAGANA) >= Math.max(1, count(japanese, NOT_ASCII) * 0.05)) {
    return { text: japanese, encoding: 'shift_jis' };
  }
  for (const encoding of ['gb18030', 'big5']) {
    const text = tryDecode(bytes, encoding);
    if (text !== null) return { text, encoding };
  }
  if (japanese !== null) return { text: japanese, encoding: 'shift_jis' };
  return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8' };
}

/** Reads a picked file (a subtitle file) as text, whatever it is encoded in. See `decodeText`. */
export async function readTextFile(file: Blob): Promise<string> {
  return decodeText(new Uint8Array(await file.arrayBuffer())).text;
}
