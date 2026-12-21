/*
 * JFox mock plugin "jfoxmock": a video source in the default 'auto' network mode.
 *
 * It talks only to the JFox project's own mock hosts under jfox-mock.test (a reserved
 * test domain that does not exist on the internet). Every title is invented and every
 * stream is the same synthetic test clip.
 *
 * Feeds cover the mock's cases 1 (JSON and HTML), 3 (session), 4 (User-Agent-bound
 * session), 5 (redirects), 7 (Referer on covers and media) and 9 (challenge). Two feeds
 * ask for the undeclared host (through a redirect, and directly): what the host does
 * with them is the thing under test.
 */
Park.register({
  i18n: {
    en: {
      'JFox 模拟站点：原生请求优先的视频源': 'JFox mock site: a video source that tries native requests first',
      '最新': 'Latest', 'HTML 列表': 'HTML list', '会话接口': 'Session API', '绑定 UA 的会话': 'UA-bound session',
      '5 次重定向': '5 redirects', '6 次重定向': '6 redirects', '跨域重定向': 'Cross-origin redirect',
      '重定向到未声明主机': 'Redirect to the undeclared host', '直接请求未声明主机': 'Direct request to the undeclared host', '验证页': 'Challenge page',
      '模拟站点返回的数据无效': 'The mock site returned invalid data', '作品编号无效': 'Invalid work id', '未知列表': 'Unknown list',
    },
    ja: {
      'JFox 模拟站点：原生请求优先的视频源': 'JFox モックサイト：ネイティブ通信を優先する動画ソース',
      '最新': '新着', 'HTML 列表': 'HTML 一覧', '会话接口': 'セッション API', '绑定 UA 的会话': 'UA に結び付いたセッション',
      '5 次重定向': 'リダイレクト 5 回', '6 次重定向': 'リダイレクト 6 回', '跨域重定向': 'クロスオリジンのリダイレクト',
      '重定向到未声明主机': '未申告ホストへのリダイレクト', '直接请求未声明主机': '未申告ホストへの直接リクエスト', '验证页': '確認ページ',
      '模拟站点返回的数据无效': 'モックサイトのデータが無効です', '作品编号无效': '作品 ID が無効です', '未知列表': '不明な一覧',
    },
  },
  key: 'jfoxmock',
  name: 'JFox Mock',
  version: '0.0.1',
  minAppVersion: '0.14.0',
  type: 'video',
  category: 'jav',
  language: 'ja',
  color: '#2E7D32',
  description: 'JFox 模拟站点：原生请求优先的视频源',
  homepage: 'https://site.jfox-mock.test/',
  domains: ['site.jfox-mock.test', 'cdn.jfox-mock.test'],
  network: {mode: 'auto'},
  media: {mode: 'native', origin: 'https://site.jfox-mock.test', domains: ['cdn2.jfox-mock.test']},
  imageHeaders: {Referer: 'https://site.jfox-mock.test/'},
  linkPatterns: ['site\\.jfox-mock\\.test/title/(m\\d{3})'],
  idPattern: '^(m\\d{3})$',
  defaultFeed: 'latest',
  feeds: [
    {key: 'latest', label: '最新'},
    {key: 'html', label: 'HTML 列表'},
    {key: 'session', label: '会话接口'},
    {key: 'uaSession', label: '绑定 UA 的会话'},
    {key: 'redirect5', label: '5 次重定向'},
    {key: 'redirect6', label: '6 次重定向'},
    {key: 'redirectCross', label: '跨域重定向'},
    {key: 'redirectOther', label: '重定向到未声明主机'},
    {key: 'otherDirect', label: '直接请求未声明主机'},
    {key: 'challenge', label: '验证页'},
  ],

  SITE: 'https://site.jfox-mock.test',
  REFERER: 'https://site.jfox-mock.test/',

  validId(value) {
    const id = String(value || '');
    if (!/^m\d{3}$/.test(id)) throw Park.error('NOT_FOUND', '作品编号无效');
    return id;
  },
  item(row) {
    if (!row || typeof row.id !== 'string' || typeof row.title !== 'string') throw Park.error('PARSE', '模拟站点返回的数据无效');
    return {
      id: row.id,
      title: row.title,
      cover: typeof row.cover === 'string' ? row.cover : '',
      coverAspect: 16 / 9,
      subtitle: Array.isArray(row.cast) ? row.cast.join(' / ') : '',
      workCode: row.code,
      uploaded: row.releaseDate,
      duration: row.durationSeconds,
      url: row.url,
      mediaKind: 'video',
    };
  },
  page(data) {
    if (!data || !Array.isArray(data.items)) throw Park.error('PARSE', '模拟站点返回的数据无效');
    return {
      items: data.items.map((row) => this.item(row)),
      page: data.page || 1,
      totalPages: data.totalPages || 1,
      total: typeof data.total === 'number' ? data.total : data.items.length,
      hasNext: data.hasNext === true,
    };
  },
  // The Accept header keeps a browser retry on the in-page fetch path: the hidden page
  // loads the site's home page first and then fetches this address from it.
  async json(path, params) {
    const res = await this.http.get(this.SITE + path, {params, headers: {Accept: 'application/json'}});
    return this.http.ensureOk(res).json();
  },
  htmlItems(html) {
    const doc = Park.html.parse(html);
    const items = [];
    for (const el of doc.querySelectorAll('#list .item')) {
      const id = el.getAttribute('data-id');
      const title = Park.html.text(el.querySelector('.title'));
      if (!id || !title) throw Park.error('PARSE', '模拟站点返回的数据无效');
      const people = [];
      for (const person of el.querySelectorAll('.person')) people.push(Park.html.text(person));
      items.push({
        id,
        title,
        cover: (el.querySelector('img.cover') && el.querySelector('img.cover').getAttribute('src')) || '',
        coverAspect: 16 / 9,
        subtitle: people.join(' / '),
        workCode: el.getAttribute('data-code') || undefined,
        uploaded: (el.querySelector('time.date') && el.querySelector('time.date').getAttribute('datetime')) || undefined,
        url: this.SITE + '/title/' + id,
        mediaKind: 'video',
      });
    }
    return {items, hasNext: !!doc.querySelector('a.next')};
  },

  async feed(key, req) {
    const page = Math.max(1, Number(req && req.page) || 1);
    switch (key) {
      case 'latest': return this.page(await this.json('/api/list', {page}));
      case 'html': {
        const result = this.htmlItems(await this.http.text(this.SITE + '/list', {params: {page}}));
        return {items: result.items, page, hasNext: result.hasNext};
      }
      case 'session': return this.page(await this.json('/session/api/list', {page}));
      case 'uaSession': return this.page(await this.json('/ua-session/api/list', {page}));
      case 'redirect5': return this.page(await this.json('/redirect/chain/5'));
      case 'redirect6': return this.page(await this.json('/redirect/chain/6'));
      case 'redirectCross': return this.page(await this.json('/redirect/cross'));
      case 'redirectOther': return this.page(await this.json('/redirect/other'));
      case 'otherDirect': {
        // other.jfox-mock.test is in no declaration of this plugin.
        const res = await this.http.get('https://other.jfox-mock.test/api/list', {headers: {Accept: 'application/json'}});
        return this.page(this.http.ensureOk(res).json());
      }
      case 'challenge': {
        const result = this.htmlItems(await this.http.text(this.SITE + '/challenge/list', {params: {page}}));
        return {items: result.items, page, hasNext: result.hasNext};
      }
      default: throw Park.error('CONFIG', '未知列表');
    }
  },

  async search(req) {
    const keyword = String((req && req.keyword) || '').trim();
    if (!keyword) return {items: [], page: 1, hasNext: false};
    return this.page(await this.json('/api/search', {q: keyword.slice(0, 100), page: Math.max(1, Number(req.page) || 1)}));
  },

  async detail(value) {
    const id = this.validId(value);
    const row = await this.json('/api/title/' + id);
    if (!row || row.id !== id) throw Park.error('PARSE', '模拟站点返回的数据无效');
    const tag = (name) => ({name, keyword: name});
    return Object.assign(this.item(row), {
      description: row.description || '',
      authors: [row.studio].filter(Boolean),
      actors: row.cast || [],
      releaseDate: row.releaseDate,
      director: row.director,
      studio: row.studio,
      series: row.series,
      tags: [
        {namespace: 'cast', label: '出演', tags: (row.cast || []).map(tag)},
        {namespace: 'series', label: '系列', tags: row.series ? [tag(row.series)] : []},
        {namespace: 'genre', label: '类型', tags: (row.genres || []).map(tag)},
      ],
      thumbnails: row.stills || [],
      related: (row.related || []).map((other) => this.item(other)),
      chapters: null,
    });
  },

  async videos(value) {
    const id = this.validId(value);
    const data = await this.json('/api/videos/' + id);
    if (!data || !Array.isArray(data.streams) || !data.streams.length) throw Park.error('PARSE', '模拟站点返回的数据无效');
    // The media hosts refuse requests without the site's Referer (case 7).
    return data.streams.map((stream) => ({
      quality: stream.quality,
      label: stream.label,
      url: stream.url,
      format: stream.format === 'hls' ? 'hls' : undefined,
      preferred: stream.id === 'hls',
      headers: {Referer: this.REFERER},
    }));
  },
});
