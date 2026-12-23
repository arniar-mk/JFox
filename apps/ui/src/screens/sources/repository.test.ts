import { describe, expect, it } from 'vitest';
import { ApiError, type Api } from '../../data/api';
import { SAMPLE_REPOSITORIES } from '../../data/fixtures/system';
import { MockApi } from '../../data/mockApi';
import type { PluginPreview, RepositoryCheck, RepositoryPreview, Source } from '../../data/types';
import {
  describeCheckProblem,
  describeConfirmation,
  describeLeftOut,
  describePermissions,
  describeRejection,
  describeRole,
  describeStatus,
} from './format';
import { checkRepository, chosenAtFirst, confirmation, findUpdates, heldBack, installable } from './repository';
import { setLocale } from '../../i18n';

// The wording checked here is the Chinese one.
setLocale('zh-CN');

const NOW = new Date(2026, 11, 14, 15, 0).getTime();

/** An `Api` that records the addresses it is asked about and answers with `answer`. */
function stub(answer: (address: string) => Promise<RepositoryCheck>) {
  const asked: string[] = [];
  const api: Pick<Api, 'inspectRepository'> = {
    inspectRepository: (address) => {
      asked.push(address);
      return answer(address);
    },
  };
  return { api, asked };
}

describe('checkRepository', () => {
  it('asks the Api about the tidied address', async () => {
    const { api, asked } = stub(() => Promise.resolve({ status: 'problem', problem: 'unreachable', requires: null }));
    await checkRepository(api, '  plugins.example/jfox/index.json#video-d ');
    expect(asked).toEqual(['https://plugins.example/jfox/index.json']);
  });

  it('never sends what is not an address, nor an address with credentials', async () => {
    const { api, asked } = stub(() => Promise.reject(new Error('must not be asked')));
    for (const text of ['hello', 'ftp://plugins.example/list', 'https://someone:secret@plugins.example/list']) {
      expect(await checkRepository(api, text)).toEqual({ status: 'problem', problem: 'invalid', requires: null });
    }
    expect(await checkRepository(api, 'http://plugins.example/list')).toMatchObject({ problem: 'insecure' });
    expect(await checkRepository(api, 'https://plugins.example:8443/list')).toMatchObject({ problem: 'port' });
    expect(asked).toEqual([]);
  });

  it('turns a rejection into an outcome: invalid stays invalid, anything else is a failed check', async () => {
    const invalid = stub(() => Promise.reject(new ApiError('invalid')));
    expect(await checkRepository(invalid.api, 'https://plugins.example/x')).toMatchObject({ problem: 'invalid' });
    const down = stub(() => Promise.reject(new ApiError('unavailable')));
    expect(await checkRepository(down.api, 'https://plugins.example/x')).toMatchObject({ problem: 'failed' });
  });

  it('looks for the list of a GitHub repository, and stops where there is one', async () => {
    const raw = 'https://raw.githubusercontent.com/user/sources/HEAD';
    const nothing = { status: 'problem', problem: 'unreachable', requires: null } as const;
    const found = { status: 'ok', repository: { address: `${raw}/index.json`, plugins: [] } } as const;
    const second = stub((address) => Promise.resolve(address === `${raw}/index.json` ? found : nothing));
    expect(await checkRepository(second.api, 'github.com/user/sources')).toEqual(found);
    expect(second.asked).toEqual([`${raw}/dist/index.json`, `${raw}/index.json`]);

    const first = stub(() => Promise.resolve({ status: 'problem', problem: 'installed', requires: null }));
    expect(await checkRepository(first.api, 'https://github.com/user/sources')).toMatchObject({ problem: 'installed' });
    expect(first.asked).toHaveLength(1);
  });

  it('says so when a GitHub repository has no list', async () => {
    const { api, asked } = stub(() => Promise.resolve({ status: 'problem', problem: 'unreachable', requires: null }));
    const outcome = await checkRepository(api, 'https://github.com/user/sources');
    expect(outcome).toEqual({ status: 'problem', problem: 'no-list', requires: null });
    expect(asked).toHaveLength(2);
  });

  it('passes the Api’s verdict through', async () => {
    const api = new MockApi({ now: () => NOW });
    expect(await checkRepository(api, SAMPLE_REPOSITORIES.offline)).toMatchObject({ problem: 'unreachable' });
    expect(await checkRepository(api, SAMPLE_REPOSITORIES.tampered)).toMatchObject({ problem: 'hash-mismatch' });
    expect(await checkRepository(api, SAMPLE_REPOSITORIES.newer)).toMatchObject({
      problem: 'incompatible',
      requires: '0.4.0',
    });
    const found = await checkRepository(api, SAMPLE_REPOSITORIES.found);
    expect(found.status).toBe('ok');
  });
});

/** A plugin as a repository check lists it. */
function plugin(id: string, state: PluginPreview['state'], extra: Partial<PluginPreview> = {}): PluginPreview {
  return {
    id,
    name: id,
    role: 'video',
    version: '1.0.0',
    provides: ['streams'],
    hosts: [`${id}.example`],
    permissions: [],
    requires: null,
    state,
    current: state === 'update' || state === 'installed' ? '0.9.0' : null,
    added: state === 'update' ? { hosts: [], permissions: [] } : null,
    rejection: state === 'rejected' ? 'checks' : null,
    ...extra,
  };
}

const repository = (...plugins: PluginPreview[]): RepositoryPreview => ({
  address: 'https://plugins.example/jfox/index.json',
  plugins,
});

const WITH_BROWSER = { browserSources: true } as const;
const WITHOUT_BROWSER = { browserSources: false } as const;

describe('findUpdates', () => {
  const at = (host: string, ...plugins: PluginPreview[]): RepositoryPreview => ({
    address: `https://${host}/`,
    plugins,
  });
  const one = at('one.example', plugin('a', 'installed'), plugin('b', 'update'), plugin('c', 'new'));
  const two = at('two.example', plugin('d', 'installed'));
  const three = at('three.example', plugin('e', 'update'));
  const answers = (...repositories: RepositoryPreview[]) =>
    stub(async (address) => {
      const found = repositories.find((repository) => repository.address === address);
      return found
        ? { status: 'ok', repository: found }
        : { status: 'problem', problem: 'unreachable', requires: null };
    });
  const asking = [one, two, three].map((repository) => repository.address);

  it('asks every repository, and offers the updates of each', async () => {
    const { api, asked } = answers(one, two, three);
    const { updates, incomplete } = await findUpdates(api, asking);
    expect(asked).toEqual(asking);
    expect(updates.map(({ address, plugins }) => [address, plugins.map((found) => found.id)])).toEqual([
      ['https://one.example/', ['b']],
      ['https://three.example/', ['e']],
    ]);
    expect(incomplete).toBe(false);
  });

  it('says when a repository could not be asked, whatever the others have', async () => {
    expect(await findUpdates(answers(two, three).api, asking)).toMatchObject({
      updates: [{ address: 'https://three.example/' }],
      incomplete: true,
    });
    expect(await findUpdates(answers(two).api, asking)).toEqual({ updates: [], incomplete: true });
    expect(await findUpdates(answers(two).api, [two.address])).toEqual({ updates: [], incomplete: false });
  });
});

describe('installable', () => {
  it('installs the new plugins and applies the updates, nothing else', () => {
    const found = repository(
      plugin('new', 'new'),
      plugin('update', 'update'),
      plugin('installed', 'installed'),
      plugin('incompatible', 'incompatible', { requires: '0.4.0' }),
      plugin('rejected', 'rejected'),
      plugin('elsewhere', 'rejected', { rejection: 'other-repository' }),
    );
    expect(installable(found, WITH_BROWSER)).toEqual(['new', 'update']);
    expect(installable(found, WITHOUT_BROWSER)).toEqual(['new', 'update']);
  });

  it('holds back a plugin that loads its site in a browser page while the build cannot, new or update', () => {
    const browser = plugin('browser', 'new', { permissions: ['browser', 'verification'] });
    const update = plugin('update', 'update', {
      permissions: ['browser'],
      added: { hosts: ['img.update.example'], permissions: ['browser'] },
    });
    const found = repository(plugin('plain', 'new'), browser, update);
    expect(installable(found, WITHOUT_BROWSER)).toEqual(['plain']);
    expect(installable(found, WITH_BROWSER)).toEqual(['plain', 'browser', 'update']);
    expect(heldBack(browser, WITHOUT_BROWSER)).toBe(true);
    expect(heldBack(update, WITHOUT_BROWSER)).toBe(true);
    expect(heldBack(browser, WITH_BROWSER)).toBe(false);
    // Only what would go in is held back: an installed one is simply installed.
    expect(heldBack(plugin('installed', 'installed', { permissions: ['browser'] }), WITHOUT_BROWSER)).toBe(false);
  });

  it('says whether confirming only updates', () => {
    const both = ['a', 'b'];
    expect(confirmation(repository(plugin('a', 'update'), plugin('b', 'installed')), WITH_BROWSER, both)).toEqual({
      ids: ['a'],
      update: true,
    });
    expect(confirmation(repository(plugin('a', 'update'), plugin('b', 'new')), WITH_BROWSER, both)).toEqual({
      ids: ['a', 'b'],
      update: false,
    });
    expect(confirmation(repository(plugin('a', 'update'), plugin('b', 'new')), WITH_BROWSER, ['a'])).toEqual({
      ids: ['a'],
      update: true,
    });
    expect(confirmation(repository(plugin('a', 'installed')), WITH_BROWSER, both)).toEqual({ ids: [], update: false });
  });

  it('goes in with what the user chose, in the repository’s order, never what cannot', () => {
    const found = repository(plugin('a', 'new'), plugin('b', 'new'), plugin('c', 'installed'));
    expect(confirmation(found, WITH_BROWSER, ['b', 'c', 'a']).ids).toEqual(['a', 'b']);
    expect(confirmation(found, WITH_BROWSER, []).ids).toEqual([]);
  });

  it('chooses at first what can go in, but a video plugin that plays nothing', () => {
    const found = repository(
      plugin('plays', 'new'),
      plugin('nothing', 'new', { provides: [] }),
      plugin('describes', 'new', { role: 'metadata', provides: ['cast'] }),
      plugin('browser', 'new', { permissions: ['browser'] }),
      plugin('installed', 'installed'),
    );
    expect(chosenAtFirst(found, WITHOUT_BROWSER)).toEqual(['plays', 'describes']);
    expect(installable(found, WITHOUT_BROWSER)).toEqual(['plays', 'nothing', 'describes']);
  });

  it('confirmed against the mock, adds exactly what it lists', async () => {
    const api = new MockApi({ now: () => NOW });
    const mixed = await checkRepository(api, SAMPLE_REPOSITORIES.mixed);
    if (mixed.status !== 'ok') throw new Error('expected a preview');
    expect(installable(mixed.repository, WITH_BROWSER)).toEqual(['meta-d', 'video-i']);
    const chosen = chosenAtFirst(mixed.repository, WITH_BROWSER);
    expect(chosen).toEqual(['meta-d']);

    const before = (await api.getSources()).length;
    const { ids } = confirmation(mixed.repository, WITH_BROWSER, chosen);
    const added = await api.installPlugins(mixed.repository.address, ids);
    expect(added.map((source) => source.name)).toEqual(['资料库 D']);
    expect(await api.getSources()).toHaveLength(before + 1);
  });
});

describe('describeRole', () => {
  it('says what one source is, not what a list of them is called', () => {
    setLocale('en');
    expect([describeRole('video'), describeRole('metadata')]).toEqual(['Video source', 'Metadata source']);
    setLocale('zh-CN');
  });
});

describe('describeConfirmation', () => {
  it('asks to install, or to update when every plugin that goes in is an update', () => {
    expect(describeConfirmation(0, false, 0)).toBe('没有可以安装的来源');
    expect(describeConfirmation(1, false, 1)).toBe('安装这个来源？');
    expect(describeConfirmation(3, false, 3)).toBe('安装这 3 个来源？');
    expect(describeConfirmation(1, true, 2)).toBe('更新这个来源？');
    expect(describeConfirmation(2, true, 2)).toBe('更新这 2 个来源？');
  });

  it('counts what the user chose, and asks for a choice when nothing is chosen', () => {
    expect(describeConfirmation(2, false, 3)).toBe('安装这 2 个来源？');
    expect(describeConfirmation(0, false, 3)).toBe('选择要安装的来源');
  });
});

describe('describePermissions', () => {
  it('names loading the site in a background page', () => {
    expect(describePermissions(['browser', 'verification'])).toBe('在后台网页中加载站点、打开验证窗口');
    expect(describePermissions([])).toBe('无');
  });
});

describe('describeLeftOut', () => {
  it('says why a listed plugin stays out, in words about that plugin', () => {
    expect(describeLeftOut(plugin('a', 'installed'), false)).toBe('已安装');
    expect(describeLeftOut(plugin('a', 'incompatible', { requires: '0.4.0' }), false)).toBe('需要 JFox 0.4 或更高版本');
    // The desktop backend names no version: the plugin needs a newer JFox, not the repository.
    expect(describeLeftOut(plugin('a', 'incompatible'), false)).toBe('需要更新版本的 JFox');
    expect(describeLeftOut(plugin('a', 'rejected'), false)).toBe('校验没通过');
    expect(describeLeftOut(plugin('a', 'new', { permissions: ['browser'] }), true)).toBe('需要更新版本的 JFox');
    expect(describeLeftOut(plugin('a', 'new'), false)).toBeNull();
    expect(describeLeftOut(plugin('a', 'update'), false)).toBeNull();
  });
});

describe('describeRejection', () => {
  it('names a failed check and a source that came from another repository', () => {
    expect(describeRejection('checks')).toBe('校验没通过');
    expect(describeRejection('other-repository')).toBe('已从另一个仓库安装');
  });
});

describe('describeCheckProblem', () => {
  it('names a required version without trailing zeros', () => {
    expect(describeCheckProblem('incompatible', '0.4.0').text).toContain('0.4 ');
  });

  it('treats a repository that is installed already as a hint, everything else as an error', () => {
    expect(describeCheckProblem('installed', null).tone).toBe('hint');
    const problems = [
      'invalid',
      'unreachable',
      'unreadable',
      'hash-mismatch',
      'incompatible',
      'empty',
      'too-large',
      'failed',
    ] as const;
    for (const problem of problems) {
      expect(describeCheckProblem(problem, null).tone, problem).toBe('error');
    }
  });

  it('says why an http address or one with a port is not taken', () => {
    expect(describeCheckProblem('insecure', null)).toEqual({ tone: 'error', text: '只支持 https 地址' });
    expect(describeCheckProblem('port', null)).toEqual({ tone: 'error', text: '地址里不能带端口' });
  });

  it('says what is wrong with an address that is no repository, or one too large to confirm', () => {
    expect(describeCheckProblem('unreadable', null).text).toBe('这个地址不是来源仓库');
    expect(describeCheckProblem('too-large', null).text).toBe('这个仓库里的来源太多');
  });
});

describe('describeStatus', () => {
  const source: Source = {
    id: 'video-a',
    name: '来源 A',
    role: 'video',
    enabled: true,
    health: 'ok',
    checkedAt: new Date(NOW - 12 * 60_000).toISOString(),
    provides: ['streams'],
    address: null,
    version: '1.4.2',
    problem: null,
  };

  it('says when a working source was last checked', () => {
    expect(describeStatus(source, 'ok', NOW, false)).toBe('正常，12 分钟前检查过');
    expect(describeStatus({ ...source, checkedAt: null }, 'ok', NOW, false)).toBe('正常');
  });

  it('tells a source never checked from one a check could not tell about', () => {
    const unknown = { ...source, health: 'unknown' as const };
    expect(describeStatus({ ...unknown, checkedAt: null }, 'unknown', NOW, false)).toBe('还没检查过');
    expect(describeStatus(unknown, 'unknown', NOW, false)).toBe('状态不明，12 分钟前检查过');
  });

  it('gives the reason of a failed check when it is known', () => {
    expect(describeStatus({ ...source, health: 'error', problem: 'unreachable' }, 'error', NOW, false)).toBe(
      '出错，连不上站点',
    );
    expect(describeStatus({ ...source, health: 'error', problem: 'unsupported' }, 'error', NOW, false)).toBe(
      '出错，需要更新版本的 JFox',
    );
    expect(describeStatus({ ...source, health: 'error' }, 'error', NOW, false)).toBe('出错');
  });

  it('says where verification happens to a client that cannot open the window', () => {
    const waiting = { ...source, health: 'needs-verification' as const };
    expect(describeStatus(waiting, 'needs-verification', NOW, false)).toBe('需要验证');
    expect(describeStatus(waiting, 'needs-verification', NOW, true)).toBe('需要在电脑上验证');
  });
});
