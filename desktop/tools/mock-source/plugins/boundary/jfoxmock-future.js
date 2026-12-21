/*
 * JFox mock boundary plugin "jfoxmock-future".
 * It requires app version 99.0.0, which no host has. Preview and install must be
 * refused as incompatible.
 *
 * It talks only to the JFox project's own mock hosts under jfox-mock.test (a reserved
 * test domain that does not exist on the internet).
 */
Park.register({
  key: 'jfoxmock-future',
  name: 'JFox Mock Future',
  version: '0.0.1',
  minAppVersion: '99.0.0',
  type: 'video',
  category: 'jav',
  language: 'ja',
  color: '#EF6C00',
  description: 'JFox 模拟站点：安装边界测试',
  homepage: 'https://site.jfox-mock.test/',
  domains: ['site.jfox-mock.test'],
  network: {mode: 'native'},
  defaultFeed: 'latest',
  feeds: [{key: 'latest', label: '最新'}],

  async feed(key, req) {
    if (key !== 'latest') throw Park.error('CONFIG', '未知列表');
    const page = Math.max(1, Number(req && req.page) || 1);
    const res = await this.http.get('https://site.jfox-mock.test/api/list', {params: {page}, headers: {Accept: 'application/json'}});
    const data = this.http.ensureOk(res).json();
    if (!data || !Array.isArray(data.items)) throw Park.error('PARSE', '模拟站点返回的数据无效');
    return {
      items: data.items.map((row) => ({id: row.id, title: row.title, cover: row.cover || '', coverAspect: 16 / 9, workCode: row.code, mediaKind: 'video'})),
      page: data.page || 1,
      hasNext: data.hasNext === true,
    };
  },
});
