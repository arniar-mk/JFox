import { describe, expect, it } from 'vitest';
import { normalizeText } from '../src/index';

const fold = (input: string): string => normalizeText(input).text;

describe('normalizeText', () => {
  it('leaves plain ASCII as it is, case included', () => {
    const input = 'JFX-204_c [1080p] (x).mp4';
    const result = normalizeText(input);
    expect(result.text).toBe(input);
    expect(result.start).toEqual([...input].map((_, i) => i));
    expect(result.end).toEqual([...input].map((_, i) => i + 1));
  });

  it('folds full-width letters, digits and punctuation to ASCII', () => {
    expect(fold('ＪＦＸ－２０４＿ｃ＠［１０８０ｐ］')).toBe('JFX-204_c@[1080p]');
    expect(fold('ｊｆｘ２０４．ｍｐ４')).toBe('jfx204.mp4');
  });

  it('folds every dash to a hyphen and every space to one space', () => {
    expect(fold('a‐b‑c‒d–e—f―g−h﹣i－j⁃k─l')).toBe('a-b-c-d-e-f-g-h-i-j-k-l');
    expect(fold('a\tb\nc\r\nd e　f g')).toBe('a b c  d e f g');
  });

  it('folds CJK brackets to square brackets and leaves round ones', () => {
    expect(fold('【a】〔b〕「c」『d』《e》〈f〉〖g〗')).toBe('[a][b][c][d][e][f][g]');
    expect(fold('（a）｛b｝')).toBe('(a){b}');
  });

  it('removes characters that cannot be seen', () => {
    expect(fold('J​F‌X‍-⁠2﻿0­4')).toBe('JFX-204');
  });

  it('reads the long-vowel mark between letters and digits as a hyphen, and only there', () => {
    expect(fold('JFXー204')).toBe('JFX-204');
    expect(fold('JFXｰ204')).toBe('JFX-204');
    expect(fold('リマスター')).toBe('リマスター');
    expect(fold('ー204')).toBe('ー204');
    expect(fold('JFXー')).toBe('JFXー');
    expect(fold('スーパー204')).toBe('スーパー204');
  });

  it('keeps circled numbers apart from the digits before them', () => {
    expect(fold('JFX-204①')).toBe('JFX-204(1)');
    expect(fold('⑳')).toBe('(20)');
  });

  it('knows where every unit came from', () => {
    const input = '《雨》​ＪＦ①㎏';
    const result = normalizeText(input);
    expect(result.text).toBe('[雨]JF(1)kg');
    //               [  雨  ]  J  F  (  1  )  k  g
    expect(result.start).toEqual([0, 1, 2, 4, 5, 6, 6, 6, 7, 7]);
    expect(result.end).toEqual([1, 2, 3, 5, 6, 7, 7, 7, 8, 8]);
  });

  it('counts a character outside the basic plane as two units of the input', () => {
    const astral = String.fromCodePoint(0x1d400); // a mathematical bold A: folds to "A"
    const result = normalizeText(`${astral}B-204`);
    expect(result.text).toBe('AB-204');
    expect(result.start.slice(0, 2)).toEqual([0, 2]);
    expect(result.end.slice(0, 2)).toEqual([2, 3]);
  });

  it('passes lone surrogates and other oddities through without throwing', () => {
    for (const input of ['\ud800', '\udc00JFX-204', 'a\ud83d', '\u0000\u0001\u007f', '́́', '‮JFX-204‬']) {
      const result = normalizeText(input);
      expect(result.start.length).toBe(result.text.length);
      expect(result.end.length).toBe(result.text.length);
    }
    expect(fold('\u0000J\u0001F')).toBe(' J F');
  });

  it('is empty for an empty text', () => {
    expect(normalizeText('')).toEqual({ text: '', start: [], end: [] });
  });

  it('is idempotent', () => {
    for (const input of ['ＪＦＸー２０４①【中文字幕】', 'a—b　c', 'ﾘﾏｽﾀｰ', 'JFX-204']) {
      expect(fold(fold(input)), input).toBe(fold(input));
    }
  });
});
