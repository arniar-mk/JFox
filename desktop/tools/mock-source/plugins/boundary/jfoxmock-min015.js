/*
 * JFox mock boundary plugin "jfoxmock-min015".
 * It requires app version 0.15.0. It must install: JFox gives the plugin host the
 * compatibility version 0.16.1. A host left on its built-in default (0.14.8) would refuse it.
 *
 * It talks only to the JFox project's own mock hosts under jfox-mock.test (a reserved
 * test domain that does not exist on the internet).
 */
Park.register({
  key: 'jfoxmock-min015',
  name: 'JFox Mock Min 0.15',
  version: '0.0.1',
  minAppVersion: '0.15.0',
  type: 'video',
  category: 'jav',
  language: 'ja',
  color: '#00838F',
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
