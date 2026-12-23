import { describe, expect, it } from 'vitest';
import { grouped, rules, NOW } from './kit';

/*
 * The same wish as somebody writes it in each of the interface's languages:
 * it must be the same request.
 */

const WISHES: ReadonlyArray<readonly [chinese: string, english: string, spanish: string]> = [
  ['剧情片', 'drama films', 'películas de drama'],
  ['最新的剧情片', 'the newest drama films', 'las películas de drama más recientes'],
  ['最新的剧情片', 'latest drama movies', 'películas nuevas de drama'],
  ['剧情片，最长', 'drama, longest first', 'drama, más largas primero'],
  ['最短的剧情片', 'the shortest drama films', 'las películas de drama más cortas'],
  ['最早的剧情片', 'oldest drama films', 'las películas de drama más antiguas'],
  ['对白最多的剧情片', 'drama, most dialogue', 'drama, las de más diálogo'],
  ['两小时以内的剧情片', 'drama under 2 hours', 'drama de menos de 2 horas'],
  ['两小时以上的剧情片', 'drama films over two hours', 'películas de drama de más de dos horas'],
  ['一个半小时以内', 'under an hour and a half', 'menos de hora y media'],
  ['90 到 120 分钟', 'between 90 and 120 minutes', 'entre 90 y 120 minutos'],
  ['2024 年以后的剧情片', 'drama films from 2024 or later', 'películas de drama de 2024 o posterior'],
  ['2024 年以后的剧情片', 'drama films since 2024', 'películas de drama a partir de 2024'],
  ['2024 年以前的剧情片', 'drama films from 2024 or earlier', 'películas de drama de 2024 o anterior'],
  ['2023 年的剧情片', 'drama films released in 2023', 'películas de drama estrenadas en 2023'],
  ['2020 到 2023 年的剧情片', 'drama films from 2020 to 2023', 'películas de drama de 2020 a 2023'],
  ['近三年的剧情片', 'drama films from the last 3 years', 'películas de drama de los últimos 3 años'],
  ['90 年代的剧情片', 'drama films from the 90s', 'películas de drama de los 90'],
  ['有中文字幕的剧情片', 'drama with Chinese subtitles', 'drama con subtítulos en chino'],
  ['有西班牙文字幕的剧情片', 'drama with Spanish subtitles', 'drama con subtítulos en español'],
  ['有字幕的剧情片', 'drama films with subtitles', 'películas de drama con subtítulos'],
  ['没有字幕的剧情片', 'drama films without subtitles', 'películas de drama sin subtítulos'],
  ['不要剧情', 'films without drama', 'películas que no sean de drama'],
  ['对白多的剧情片', 'drama films with more dialogue', 'películas de drama con mucho diálogo'],
  ['我想看剧情片', 'I want to watch drama films', 'quiero ver películas de drama'],
  ['演员甲的剧情片', 'drama films with 演员甲', 'películas de drama con 演员甲'],
  ['演员甲和演员乙', '演员甲 and 演员乙', '演员甲 y 演员乙'],
  ['和夜话系列类似', 'similar to 夜话系列', 'parecidas a 夜话系列'],
];

/** Everything asked for, in no particular order: each language has its own. */
const asked = (text: string) =>
  grouped(rules.read(text, NOW))
    .flatMap((group) => group.filters)
    .map((filter) => JSON.stringify(filter))
    .sort();

describe('the same request in three languages', () => {
  it.each(WISHES)('%s · %s · %s', (chinese, english, spanish) => {
    const wanted = asked(chinese);
    expect(wanted.join()).not.toContain('keyword');
    expect(asked(english)).toEqual(wanted);
    expect(asked(spanish)).toEqual(wanted);
  });
});
