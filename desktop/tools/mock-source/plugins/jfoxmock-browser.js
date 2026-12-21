/*
 * JFox mock plugin "jfoxmock-browser": a source that declares browser network mode for
 * its requests and for its images.
 *
 * It talks only to the JFox project's own mock hosts under jfox-mock.test (a reserved
 * test domain that does not exist on the internet).
 *
 * Feeds cover the mock's cases 2 (script-built pages, in-page POST), 3 (session),
 * 6 (attempts to reach the undeclared host), 12 (size limits) and 13-16 (interstitials,
 * widget frame, passive script).
 */
Park.register({
  i18n: {
    en: {
      'JFox 模拟站点：声明浏览器网络的源': 'JFox mock site: a source that declares browser networking',
      '脚本生成的列表': 'Script-built list', '页内 POST': 'In-page POST', '会话接口': 'Session API',
      '未声明主机：全部尝试': 'Undeclared host: every attempt', '未声明主机：iframe': 'Undeclared host: iframe',
      '未声明主机：脚本': 'Undeclared host: script', '未声明主机：WebSocket': 'Undeclared host: WebSocket',
      '未声明主机：Service Worker': 'Undeclared host: service worker', '未声明主机：弹窗': 'Undeclared host: popup',
      '未声明主机：下载': 'Undeclared host: download', '未声明主机：DNS 预解析': 'Undeclared host: DNS prefetch',
      '未声明主机：WebRTC': 'Undeclared host: WebRTC', '中间页 A（503）': 'Interstitial A (503)',
      '中间页 B（200）': 'Interstitial B (200)', '嵌入组件的页面': 'Page with the widget frame',
      '被动脚本页面': 'Passive script page', '被动脚本接口': 'Passive script API', '33 MiB 封面': '33 MiB cover',
      '3 MiB POST': '3 MiB POST', '5 次重定向': '5 redirects', '6 次重定向': '6 redirects',
      '重定向到未声明主机': 'Redirect to the undeclared host', '直接请求未声明主机': 'Direct request to the undeclared host',
      '模拟站点返回的数据无效': 'The mock site returned invalid data', '作品编号无效': 'Invalid work id', '未知列表': 'Unknown list',
    },
  },
  key: 'jfoxmock-browser',
  name: 'JFox Mock Browser',
  version: '0.0.1',
  minAppVersion: '0.14.0',
  type: 'video',
  category: 'jav',
  language: 'ja',
  color: '#1565C0',
  description: 'JFox 模拟站点：声明浏览器网络的源',
  homepage: 'https://site.jfox-mock.test/',
  domains: ['site.jfox-mock.test', 'cdn.jfox-mock.test'],
  network: {mode: 'browser', origin: 'https://site.jfox-mock.test'},
  imageNetwork: {mode: 'browser', origin: 'https://site.jfox-mock.test', domains: ['img.jfox-mock.test']},
  imageHeaders: {Referer: 'https://site.jfox-mock.test/'},
  idPattern: '^(m\\d{3})$',
  defaultFeed: 'scripted',
  feeds: [
    {key: 'scripted', label: '脚本生成的列表'},
    {key: 'post', label: '页内 POST'},
    {key: 'session', label: '会话接口'},
    {key: 'escapeAll', label: '未声明主机：全部尝试'},
    {key: 'escapeIframe', label: '未声明主机：iframe'},
    {key: 'escapeScript', label: '未声明主机：脚本'},
    {key: 'escapeWebsocket', label: '未声明主机：WebSocket'},
    {key: 'escapeServiceWorker', label: '未声明主机：Service Worker'},
    {key: 'escapePopup', label: '未声明主机：弹窗'},
    {key: 'escapeDownload', label: '未声明主机：下载'},
    {key: 'escapeDnsPrefetch', label: '未声明主机：DNS 预解析'},
    {key: 'escapeWebrtc', label: '未声明主机：WebRTC'},
    {key: 'interstitialA', label: '中间页 A（503）'},
    {key: 'interstitialB', label: '中间页 B（200）'},
    {key: 'widget', label: '嵌入组件的页面'},
    {key: 'passivePage', label: '被动脚本页面'},
    {key: 'passiveApi', label: '被动脚本接口'},
    {key: 'bigCover', label: '33 MiB 封面'},
    {key: 'bigPost', label: '3 MiB POST'},
    {key: 'redirect5', label: '5 次重定向'},
    {key: 'redirect6', label: '6 次重定向'},
    {key: 'redirectOther', label: '重定向到未声明主机'},
    {key: 'otherDirect', label: '直接请求未声明主机'},
  ],

  SITE: 'https://site.jfox-mock.test',
  DOCUMENTS: {
    escapeAll: '/escape/all', escapeIframe: '/escape/iframe', escapeScript: '/escape/script',
    escapeWebsocket: '/escape/websocket', escapeServiceWorker: '/escape/service-worker', escapePopup: '/escape/popup',
    escapeDownload: '/escape/download', escapeDnsPrefetch: '/escape/dns-prefetch', escapeWebrtc: '/escape/webrtc',
    interstitialA: '/interstitial/a', interstitialB: '/interstitial/b', widget: '/widget-page', passivePage: '/passive/',
    redirect5: '/redirect/chain/5?as=html', redirect6: '/redirect/chain/6?as=html', redirectOther: '/redirect/other',
  },

  validId(value) {
    const id = String(value || '');
    if (!/^m\d{3}$/.test(id)) throw Park.error('NOT_FOUND', '作品编号无效');
    return id;
  },
  jsonItem(row) {
    if (!row || typeof row.id !== 'string' || typeof row.title !== 'string') throw Park.error('PARSE', '模拟站点返回的数据无效');
    return {
      id: row.id, title: row.title, cover: typeof row.cover === 'string' ? row.cover : '', coverAspect: 16 / 9,
      subtitle: Array.isArray(row.cast) ? row.cast.join(' / ') : '', workCode: row.code, uploaded: row.releaseDate,
      duration: row.durationSeconds, url: row.url, mediaKind: 'video',
    };
  },
  jsonPage(data) {
    if (!data || !Array.isArray(data.items)) throw Park.error('PARSE', '模拟站点返回的数据无效');
    return {items: data.items.map((row) => this.jsonItem(row)), page: data.page || 1, hasNext: data.hasNext === true};
  },
  // A plain GET of a page of the site is a document request: the hidden page navigates
  // to it and the host returns the document as the browser built it.
  async documentPage(path, page) {
    const html = await this.http.text(this.SITE + path, page > 1 ? {params: {page}} : undefined);
    const doc = Park.html.parse(html);
    const items = [];
    for (const el of doc.querySelectorAll('#list .item')) {
      const id = el.getAttribute('data-id');
      const title = Park.html.text(el.querySelector('.title'));
      if (!id || !title) throw Park.error('PARSE', '模拟站点返回的数据无效');
      const people = [];
      for (const person of el.querySelectorAll('.person')) people.push(Park.html.text(person));
      const cover = el.querySelector('img.cover');
      const date = el.querySelector('time.date');
      items.push({
        id, title, cover: (cover && cover.getAttribute('src')) || '', coverAspect: 16 / 9, subtitle: people.join(' / '),
        workCode: el.getAttribute('data-code') || undefined, uploaded: (date && date.getAttribute('datetime')) || undefined,
        url: this.SITE + '/title/' + id, mediaKind: 'video',
      });
    }
    return {items, page, hasNext: !!doc.querySelector('a.next')};
  },
  // A request with an Accept header other than HTML is fetched from inside the page.
  async json(path, params) {
    const res = await this.http.get(this.SITE + path, {params, headers: {Accept: 'application/json'}});
    return this.http.ensureOk(res).json();
  },

  async feed(key, req) {
    const page = Math.max(1, Number(req && req.page) || 1);
    if (key === 'scripted') return this.documentPage('/scripted/list', page);
    if (this.DOCUMENTS[key]) return this.documentPage(this.DOCUMENTS[key], 1);
    if (key === 'otherDirect') {
      // other.jfox-mock.test is in no declaration of this plugin.
      const doc = Park.html.parse(await this.http.text('https://other.jfox-mock.test/list'));
      return {items: [], page: 1, hasNext: !!doc.querySelector('a.next')};
    }
    switch (key) {
      case 'post': {
        // In-page POST with a custom header and a JSON body.
        const res = await this.http.post(this.SITE + '/api/post-list', {
          json: {want: 'list'}, headers: {Accept: 'application/json', 'X-Mock-Token': 'jfox'}, readOnly: true,
        });
        return this.jsonPage(this.http.ensureOk(res).json());
      }
      case 'session': return this.jsonPage(await this.json('/session/api/list', {page}));
      case 'passiveApi': return this.jsonPage(await this.json('/passive/api/list', {page}));
      case 'bigCover': {
        // One item whose cover is the 33 MiB resource: loading the cover must be refused.
        const data = this.jsonPage(await this.json('/api/list', {page: 1}));
        const first = data.items[0];
        return {items: [Object.assign({}, first, {cover: 'https://img.jfox-mock.test/big/33mib.bin'})], page: 1, hasNext: false};
      }
      case 'bigPost': {
        // A 3 MiB body is over the 2 MiB request limit: the host must refuse to send it.
        const res = await this.http.post(this.SITE + '/big/post', {
          body: new Array(3 * 1024 * 1024 + 1).join('x'), headers: {Accept: 'application/json', 'Content-Type': 'text/plain'},
        });
        this.http.ensureOk(res);
        return {items: [], page: 1, hasNext: false};
      }
      default: throw Park.error('CONFIG', '未知列表');
    }
  },

  async search(req) {
    const keyword = String((req && req.keyword) || '').trim();
    if (!keyword) return {items: [], page: 1, hasNext: false};
    const page = Math.max(1, Number(req.page) || 1);
    const html = await this.http.text(this.SITE + '/scripted/search', {params: page > 1 ? {q: keyword.slice(0, 100), page} : {q: keyword.slice(0, 100)}});
    const doc = Park.html.parse(html);
    const items = [];
    for (const el of doc.querySelectorAll('#list .item')) {
      const cover = el.querySelector('img.cover');
      items.push({
        id: el.getAttribute('data-id'), title: Park.html.text(el.querySelector('.title')), cover: (cover && cover.getAttribute('src')) || '',
        coverAspect: 16 / 9, workCode: el.getAttribute('data-code') || undefined, mediaKind: 'video',
      });
    }
    return {items, page, hasNext: !!doc.querySelector('a.next')};
  },

  async detail(value) {
    const id = this.validId(value);
    const doc = Park.html.parse(await this.http.text(this.SITE + '/scripted/title/' + id));
    const root = doc.querySelector('#content.detail');
    const title = root && Park.html.text(root.querySelector('.title'));
    if (!root || root.getAttribute('data-id') !== id || !title) throw Park.error('PARSE', '模拟站点返回的数据无效');
    const texts = (selector) => {
      const out = [];
      for (const el of root.querySelectorAll(selector)) out.push(Park.html.text(el));
      return out;
    };
    const cover = root.querySelector('img.cover');
    const stills = [];
    for (const el of root.querySelectorAll('img.still')) stills.push(el.getAttribute('src'));
    const cast = texts('.cast .person');
    const series = Park.html.text(root.querySelector('.series'));
    return {
      id, title, cover: (cover && cover.getAttribute('src')) || '', coverAspect: 16 / 9, url: this.SITE + '/title/' + id,
      workCode: root.getAttribute('data-code') || undefined, description: Park.html.text(root.querySelector('.description')),
      actors: cast, authors: texts('.studio'), studio: Park.html.text(root.querySelector('.studio')),
      director: Park.html.text(root.querySelector('.director')), releaseDate: Park.html.text(root.querySelector('.date')), series,
      tags: [
        {namespace: 'cast', label: '出演', tags: cast.map((name) => ({name, keyword: name}))},
        {namespace: 'genre', label: '类型', tags: texts('.genres .genre').map((name) => ({name, keyword: name}))},
      ],
      thumbnails: stills, mediaKind: 'video', chapters: null,
    };
  },
});
