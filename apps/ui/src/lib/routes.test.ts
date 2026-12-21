import { describe, expect, it } from 'vitest';
import {
  buildHref,
  episodeFromQuery,
  fromStartFromQuery,
  href,
  navigationOwner,
  parseHash,
  startTimeFromQuery,
} from './routes';

describe('parseHash', () => {
  it('matches every route in the table', () => {
    expect(parseHash('#/').name).toBe('home');
    expect(parseHash('').name).toBe('home');
    expect(parseHash('#').name).toBe('home');
    expect(parseHash('#/find').name).toBe('find');
    expect(parseHash('#/title/JFX-204')).toMatchObject({ name: 'title', params: { id: 'JFX-204' } });
    expect(parseHash('#/play/JFX-204?t=2568.4')).toMatchObject({
      name: 'play',
      params: { id: 'JFX-204' },
      query: { t: '2568.4' },
    });
    for (const name of ['actresses', 'library', 'subtitles', 'sources', 'phone', 'settings'] as const) {
      expect(parseHash(`#/${name}`).name).toBe(name);
    }
    expect(parseHash('#/_kit').name).toBe('kit');
  });

  it('keeps the local player apart from the player of a title', () => {
    expect(parseHash('#/play/local')).toMatchObject({ name: 'playLocal', params: {}, path: '/play/local' });
    expect(parseHash('#/play/local/')).toMatchObject({ name: 'playLocal' });
    expect(parseHash('#/play/locale')).toMatchObject({ name: 'play', params: { id: 'locale' } });
    expect(parseHash('#/play/Local')).toMatchObject({ name: 'play', params: { id: 'Local' } });
    expect(href.playLocal()).toBe('#/play/local');
    expect(parseHash(href.playLocal()).name).toBe('playLocal');
  });

  it('decodes parameters and query values', () => {
    const match = parseHash('#/find?q=2024%20%E5%B9%B4%E4%BB%A5%E5%90%8E%E3%80%81%E5%89%A7%E6%83%85');
    expect(match.query.q).toBe('2024 年以后、剧情');
    expect(parseHash('#/find?q=对白多一点').query.q).toBe('对白多一点');
    expect(parseHash('#/title/%E6%98%9F%E5%B1%91').params.id).toBe('星屑');
    expect(parseHash('#/find?q=a+b').query.q).toBe('a b');
  });

  it('tolerates trailing slashes, duplicate slashes and bad escapes', () => {
    expect(parseHash('#/library/').name).toBe('library');
    expect(parseHash('#//title//JFX-204').params.id).toBe('JFX-204');
    expect(parseHash('#/title/%E0%A4%A').params.id).toBe('%E0%A4%A');
  });

  it('returns no name for unknown paths and keeps the path', () => {
    expect(parseHash('#/nowhere')).toMatchObject({ name: null, path: '/nowhere' });
    expect(parseHash('#/title').name).toBeNull();
    expect(parseHash('#/title/a/b').name).toBeNull();
  });

  it('reports a normalised path that ignores the query', () => {
    expect(parseHash('#/find?q=a').path).toBe(parseHash('#/find?q=b').path);
    expect(parseHash('#/title/JFX-204').path).toBe('/title/JFX-204');
  });
});

describe('buildHref and href', () => {
  it('builds hrefs that parse back', () => {
    expect(href.home()).toBe('#/');
    expect(href.title('JFX-204')).toBe('#/title/JFX-204');
    expect(href.find()).toBe('#/find');
    const find = href.find('演员甲 2024');
    expect(parseHash(find)).toMatchObject({ name: 'find', query: { q: '演员甲 2024' } });
    expect(parseHash(href.title('a/b c')).params.id).toBe('a/b c');
  });

  it('writes the start time in seconds, to a tenth', () => {
    expect(href.play('JFX-204', { startMs: 2_568_400 })).toBe('#/play/JFX-204?t=2568.4');
    expect(href.play('JFX-204', { startMs: 0 })).toBe('#/play/JFX-204?t=0');
    expect(href.play('JFX-204')).toBe('#/play/JFX-204');
    // 从头播放: from the beginning, playing; 继续播放 carries no time at all.
    expect(href.play('JFX-204', { from: 'start', stream: 'video-a:1080' })).toBe(
      '#/play/JFX-204?from=start&stream=video-a%3A1080',
    );
    expect(fromStartFromQuery(parseHash(href.play('JFX-204', { from: 'start' })).query)).toBe(true);
    expect(fromStartFromQuery(parseHash(href.play('JFX-204')).query)).toBe(false);
    expect(fromStartFromQuery(parseHash('#/play/JFX-204?from=end').query)).toBe(false);
    expect(href.play('ani-1', { startMs: 1000, episode: 'ep-02' })).toBe('#/play/ani-1?t=1&ep=ep-02');
  });

  it('leaves out empty query values and demands path parameters', () => {
    expect(buildHref('library', {}, { tab: '', other: null, n: 0 })).toBe('#/library?n=0');
    expect(() => buildHref('title')).toThrow();
  });
});

describe('startTimeFromQuery', () => {
  it('reads seconds as milliseconds', () => {
    expect(startTimeFromQuery({ t: '2568.4' })).toBe(2_568_400);
    expect(startTimeFromQuery({ t: '0' })).toBe(0);
  });
  it('returns null when missing or invalid', () => {
    expect(startTimeFromQuery({})).toBeNull();
    expect(startTimeFromQuery({ t: '' })).toBeNull();
    expect(startTimeFromQuery({ t: 'abc' })).toBeNull();
    expect(startTimeFromQuery({ t: '-5' })).toBeNull();
  });
  it('round-trips with href.play', () => {
    expect(startTimeFromQuery(parseHash(href.play('x', { startMs: 61_250 })).query)).toBe(61_300);
  });
});

describe('navigationOwner', () => {
  it('maps destinations to themselves and detail screens to none', () => {
    expect(navigationOwner('home')).toBe('home');
    expect(navigationOwner('settings')).toBe('settings');
    expect(navigationOwner('title')).toBeNull();
    expect(navigationOwner('play')).toBeNull();
    expect(navigationOwner('playLocal')).toBeNull();
    expect(navigationOwner(null)).toBeNull();
  });
});

describe('episodeFromQuery', () => {
  it('reads the episode of the player route, or null for a film', () => {
    expect(episodeFromQuery(parseHash(href.play('ani-1', { startMs: 1000, episode: 'ep-02' })).query)).toBe('ep-02');
    expect(episodeFromQuery(parseHash(href.play('JFX-204', { startMs: 1000 })).query)).toBeNull();
    expect(episodeFromQuery({ ep: '  ' })).toBeNull();
  });
});
