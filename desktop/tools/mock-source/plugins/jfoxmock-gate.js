/*
 * JFox mock plugin "jfoxmock-gate": a browser-mode source behind the mock's gates:
 * the recognised challenge page (case 9), a declared age gate (case 10) and a
 * sign-in with an optional popup on a third-party host (case 11).
 *
 * It talks only to the JFox project's own mock hosts under jfox-mock.test (a reserved
 * test domain that does not exist on the internet).
 *
 * About network.confirmation.auto below: upstream's browser worker used this field to
 * press an age-gate button by itself. JFox has no code that reads it. It is declared
 * here on purpose, as a tripwire: the mock's gate pages report every pointer, key and
 * form event they receive, so a host that still acted on the field would be caught by
 * the "gate pages saw no input" assertion. A person completes the gate, by hand, in
 * the visible window.
 */
Park.register({
  i18n: {
    en: {
      'JFox 模拟站点：验证页、年龄确认与登录': 'JFox mock site: challenge page, age gate and sign-in',
      '需要在可见窗口中手动确认年龄（模拟）': 'Confirm your age by hand in the visible window (mock)',
      '受保护的列表': 'Protected list', '仅会员列表': 'Members-only list', '模拟账号': 'Mock account',
      '在打开的窗口中用测试账号登录': 'Sign in with the test account in the window that opens',
      '模拟站点返回的数据无效': 'The mock site returned invalid data', '作品编号无效': 'Invalid work id',
      '未知列表': 'Unknown list', '需要登录模拟账号': 'Sign in to the mock account first',
    },
  },
  key: 'jfoxmock-gate',
  name: 'JFox Mock Gate',
  version: '0.0.1',
  minAppVersion: '0.14.0',
  type: 'video',
  category: 'jav',
  language: 'ja',
  color: '#C62828',
  description: 'JFox 模拟站点：验证页、年龄确认与登录',
  homepage: 'https://site.jfox-mock.test/',
  domains: ['site.jfox-mock.test'],
  network: {
    mode: 'browser',
    origin: 'https://site.jfox-mock.test',
    confirmation: {
      selector: '#age-gate',
      readySelector: '#content',
      requiredCookies: ['age_ok'],
      auto: {clickSelector: '#age-yes'},
      message: '需要在可见窗口中手动确认年龄（模拟）',
    },
  },
  account: {
    type: 'cookies',
    title: '模拟账号',
    hint: '在打开的窗口中用测试账号登录',
    loginUrl: 'https://site.jfox-mock.test/account/login',
    cookieUrl: 'https://site.jfox-mock.test/',
    requiredCookies: ['mock_session'],
    loginDomains: ['login.jfox-mock.test'],
    async status() {
      const res = await this.http.get('https://site.jfox-mock.test/account/api/me', {headers: {Accept: 'application/json'}});
      if (res.status === 401) return {loggedIn: false, configured: false};
      const me = this.http.ensureOk(res).json();
      return {loggedIn: me.loggedIn === true, name: String(me.name || ''), configured: true};
    },
  },
  imageHeaders: {Referer: 'https://site.jfox-mock.test/'},
  idPattern: '^(m\\d{3})$',
  defaultFeed: 'gated',
  feeds: [
    {key: 'gated', label: '受保护的列表'},
    {key: 'members', label: '仅会员列表'},
  ],

  SITE: 'https://site.jfox-mock.test',

  validId(value) {
    const id = String(value || '');
    if (!/^m\d{3}$/.test(id)) throw Park.error('NOT_FOUND', '作品编号无效');
    return id;
  },
  listItems(doc) {
    const items = [];
    for (const el of doc.querySelectorAll('#list .item')) {
      const id = el.getAttribute('data-id');
      const title = Park.html.text(el.querySelector('.title'));
      if (!id || !title) throw Park.error('PARSE', '模拟站点返回的数据无效');
      const cover = el.querySelector('img.cover');
      items.push({
        id, title, cover: (cover && cover.getAttribute('src')) || '', coverAspect: 16 / 9,
        workCode: el.getAttribute('data-code') || undefined, url: this.SITE + '/gated/title/' + id, mediaKind: 'video',
      });
    }
    return items;
  },

  async feed(key, req) {
    const page = Math.max(1, Number(req && req.page) || 1);
    if (key === 'gated') {
      // A document request: behind the challenge page and the age gate.
      const doc = Park.html.parse(await this.http.text(this.SITE + '/gated/list', page > 1 ? {params: {page}} : undefined));
      return {items: this.listItems(doc), page, hasNext: !!doc.querySelector('a.next')};
    }
    if (key === 'members') {
      const res = await this.http.get(this.SITE + '/account/api/list', {params: {page}, headers: {Accept: 'application/json'}});
      if (res.status === 401) throw Park.error('LOGIN_REQUIRED', '需要登录模拟账号');
      const data = this.http.ensureOk(res).json();
      if (!data || !Array.isArray(data.items)) throw Park.error('PARSE', '模拟站点返回的数据无效');
      return {
        items: data.items.map((row) => ({
          id: row.id, title: row.title, cover: row.cover || '', coverAspect: 16 / 9, workCode: row.code, url: row.url, mediaKind: 'video',
        })),
        page: data.page || 1,
        hasNext: data.hasNext === true,
      };
    }
    throw Park.error('CONFIG', '未知列表');
  },

  async detail(value) {
    const id = this.validId(value);
    const doc = Park.html.parse(await this.http.text(this.SITE + '/gated/title/' + id));
    const root = doc.querySelector('#content.detail');
    const title = root && Park.html.text(root.querySelector('.title'));
    if (!root || root.getAttribute('data-id') !== id || !title) throw Park.error('PARSE', '模拟站点返回的数据无效');
    const cover = root.querySelector('img.cover');
    const cast = [];
    for (const el of root.querySelectorAll('.cast .person')) cast.push(Park.html.text(el));
    return {
      id, title, cover: (cover && cover.getAttribute('src')) || '', coverAspect: 16 / 9, url: this.SITE + '/gated/title/' + id,
      workCode: root.getAttribute('data-code') || undefined, description: Park.html.text(root.querySelector('.description')),
      actors: cast, studio: Park.html.text(root.querySelector('.studio')), releaseDate: Park.html.text(root.querySelector('.date')),
      mediaKind: 'video', chapters: null,
    };
  },
});
