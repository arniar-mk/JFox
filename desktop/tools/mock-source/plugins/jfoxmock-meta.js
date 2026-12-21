/*
 * JFox mock plugin "jfoxmock-meta": an information-only (metadataOnly) source. It
 * finds a title by keyword or by its code and returns code, cast, series, studio and
 * stills. It has no playback.
 *
 * It talks only to the JFox project's own mock hosts under jfox-mock.test (a reserved
 * test domain that does not exist on the internet). Every title is invented.
 */
Park.register({
  i18n: {
    en: {
      'JFox 模拟站点：仅作品信息': 'JFox mock site: work information only',
      '模拟站点返回的数据无效': 'The mock site returned invalid data', '作品编号无效': 'Invalid work id',
    },
  },
  key: 'jfoxmock-meta',
  name: 'JFox Mock Info',
  version: '0.0.1',
  minAppVersion: '0.14.0',
  type: 'video',
  category: 'jav',
  language: 'ja',
  color: '#6A1B9A',
  description: 'JFox 模拟站点：仅作品信息',
  homepage: 'https://site.jfox-mock.test/',
  domains: ['site.jfox-mock.test'],
  network: {mode: 'native'},
  imageHeaders: {Referer: 'https://site.jfox-mock.test/'},
  metadataOnly: true,

  SITE: 'https://site.jfox-mock.test',

  async json(path, params) {
    const res = await this.http.get(this.SITE + path, {params, headers: {Accept: 'application/json'}});
    return this.http.ensureOk(res).json();
  },
  candidate(row) {
    if (!row || typeof row.id !== 'string' || typeof row.code !== 'string' || typeof row.title !== 'string') {
      throw Park.error('PARSE', '模拟站点返回的数据无效');
    }
    return {id: row.id, code: row.code, title: row.title, url: row.url, cover: row.cover || ''};
  },

  // Up to 100 candidates. The code is the catalogue code the site reports, never a guess.
  async metadataSearch(keyword) {
    const q = String(keyword || '').trim();
    if (!q) return [];
    const out = [];
    for (let page = 1; page <= 20 && out.length < 100; page++) {
      const data = await this.json('/api/search', {q: q.slice(0, 100), page});
      if (!data || !Array.isArray(data.items)) throw Park.error('PARSE', '模拟站点返回的数据无效');
      for (const row of data.items) out.push(this.candidate(row));
      if (data.hasNext !== true) break;
    }
    return out.slice(0, 100);
  },

  async metadataDetail(value) {
    const id = String(value || '');
    if (!/^m\d{3}$/.test(id)) throw Park.error('NOT_FOUND', '作品编号无效');
    const row = await this.json('/api/title/' + id);
    if (!row || row.id !== id) throw Park.error('PARSE', '模拟站点返回的数据无效');
    return Object.assign(this.candidate(row), {
      description: row.description || '',
      releaseDate: row.releaseDate || '',
      duration: row.durationSeconds,
      director: row.director || '',
      studio: row.studio || '',
      publisher: row.studio || '',
      series: row.series || '',
      actors: row.cast || [],
      tags: row.genres || [],
      images: (row.stills || []).map((url) => ({url, thumbnail: url})),
    });
  },
});
