import type { TitleFeatures } from '../src/index';

/*
 * A small invented catalogue to reason about by hand: two series, a few
 * performers who return, and titles with little or no metadata.
 */

const title = (
  id: string,
  series: string | null,
  cast: string[],
  director: string | null,
  studio: string | null,
  genres: string[],
): TitleFeatures => ({ id, series, cast, director, studio, genres });

export const TITLES: readonly TitleFeatures[] = [
  // 夜话系列: one studio, one director.
  title('JFX-188', '夜话系列', ['演员甲'], '导演乙', '片商一', ['剧情', '夜晚']),
  title('JFX-209', '夜话系列', ['演员丙'], '导演乙', '片商一', ['剧情', '夜晚', '访客']),
  title('JFX-215', '夜话系列', ['演员丙'], '导演乙', '片商一', ['剧情', '夜晚']),
  title('JFX-221', '夜话系列', ['演员丁'], '导演乙', '片商一', ['夜晚', '都市']),
  title('JFX-227', '夜话系列', ['演员丁'], '导演乙', '片商一', ['剧情', '访客']),
  // 旅途系列.
  title('JFX-117', '旅途系列', ['演员乙'], '导演丙', '片商一', ['旅行', '温泉']),
  title('JFX-143', '旅途系列', ['演员戊'], '导演丙', '片商一', ['旅行', '冬天']),
  title('JFX-150', '旅途系列', ['演员戊'], '导演丙', '片商一', ['旅行', '夏天']),
  // On their own.
  title('JFX-231', null, ['演员甲', '演员己'], '导演甲', '片商二', ['都市', '日常']),
  title('JFX-240', null, ['演员甲'], '导演丁', '片商三', ['职场']),
  title('JFX-175', null, ['演员乙'], '导演甲', '片商二', ['职场', '剧情']),
  title('JFX-162', null, ['演员庚'], '导演丁', '片商二', ['都市', '夜晚', '邻居']),
  title('JFX-204', null, ['演员辛'], '导演戊', '片商三', ['都市', '夜晚', '邻居']),
  // The director of 旅途系列, and nothing else of it.
  title('JFX-251', null, ['演员壬'], '导演丙', '片商四', ['喜剧', '家庭']),
  title('JFX-260', null, ['演员癸'], '导演己', '片商四', ['喜剧', '校园']),
  title('JFX-262', null, ['演员癸'], '导演己', '片商五', ['运动', '校园']),
  title('JFX-270', null, ['演员子'], '导演庚', '片商五', ['料理', '家庭']),
  title('JFX-295', null, ['演员丑'], '导演辛', '片商六', ['音乐', '节日']),
  title('JFX-296', null, ['演员丑'], '导演辛', '片商六', ['音乐']),
  // Only its genre is known.
  title('JFX-290', null, [], null, null, ['音乐']),
  // Nothing is known.
  { id: 'JFX-281' },
];

export const IDS: readonly string[] = TITLES.map((t) => t.id);

/** A chart as a metadata source might publish it. */
export const CHART: readonly string[] = ['JFX-209', 'JFX-117', 'JFX-188', 'JFX-231', 'JFX-143', 'JFX-281', 'JFX-260'];

export const byId = (id: string): TitleFeatures => {
  const found = TITLES.find((t) => t.id === id);
  if (!found) throw new Error(`no such title in the fixture: ${id}`);
  return found;
};
