import { describe, expect, it } from 'vitest';
import * as query from '../src/index';

describe('@jfox/query', () => {
  it('exports exactly its public surface', () => {
    expect(Object.keys(query).sort()).toEqual([
      'ABOUT_MINUTES',
      'MAX_CONFLICTS',
      'RULES',
      'chain',
      'createRuleInterpreter',
      'filterKey',
      'findConflicts',
      'phraseOf',
      'requestOf',
      'sameFilter',
      'toFilter',
    ]);
    expect(query.RULES).toBe('rules');
    expect(query.ABOUT_MINUTES).toBe(15);
    expect(query.MAX_CONFLICTS).toBe(32);
  });

  it('reads the example in the README', () => {
    const rules = query.createRuleInterpreter({
      people: ['演员甲', { name: '演员丁', aliases: ['小丁'] }],
      series: ['夜话系列'],
      genres: ['剧情'],
      codePrefixes: ['JFX'],
    });
    const reading = rules.read('我想看 2024 年以后的剧情片，有中文字幕，不要演员甲', { currentYear: 2026 });
    expect(reading.tokens.map((t) => query.phraseOf(t))).toEqual(['2024 年以后', '剧情', '中文字幕', '不要演员甲']);
    expect(reading.tokens.map((t) => [t.type, reading.text.slice(t.span[0], t.span[1])])).toEqual([
      ['released', '2024 年以后'],
      ['genre', '剧情片'],
      ['subtitleLanguage', '有中文字幕'],
      ['person', '不要演员甲'],
    ]);
    expect(reading.ignored.map(([s, e]) => reading.text.slice(s, e))).toEqual(['我想看', '的']);
    expect(reading.remainder).toEqual([]);
    expect(reading.conflicts).toEqual([]);
    expect(query.requestOf(reading.tokens)).toBe('2024 年以后、剧情、中文字幕、不要演员甲');
  });

  it('reads Spanish release, runtime, subtitle, dialogue, similar, and negation phrases', () => {
    const rules = query.createRuleInterpreter({
      series: ['夜话系列'],
      codePrefixes: ['JFX'],
    });
    const r1 = rules.read('desde 2024, menos de 2 horas, subtítulos en chino, más diálogo', { currentYear: 2026 });
    expect(r1.remainder).toEqual([]);
    expect(r1.tokens.map((t) => t.type)).toEqual(['released', 'runtime', 'subtitleLanguage', 'dialogue']);

    const r2 = rules.read('hasta 2024, más de 90 minutos, sin subtítulos en inglés', { currentYear: 2026 });
    expect(r2.remainder).toEqual([]);
    expect(r2.tokens.map((t) => [t.type, Boolean(t.negated)])).toEqual([
      ['released', false],
      ['runtime', false],
      ['subtitleLanguage', true],
    ]);

    const r3 = rules.read('similar a 夜话系列, no subtítulos', { currentYear: 2026 });
    expect(r3.remainder).toEqual([]);
    expect(r3.tokens.map((t) => [t.type, Boolean(t.negated)])).toEqual([
      ['similarTo', false],
      ['hasSubtitles', true],
    ]);
  });
});
