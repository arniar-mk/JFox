import { describe, expect, it } from 'vitest';
import { hostOf, listAddresses, partition, readAddress, rowStatus, shortVersion, uniqueRepositories } from './logic';

describe('readAddress', () => {
  it('takes an https address, trimmed, without the fragment', () => {
    expect(readAddress('  https://plugins.example/jfox/index.json \n')).toEqual({
      address: 'https://plugins.example/jfox/index.json',
    });
    expect(readAddress('HTTPS://Plugins.Example/list#video-d')).toEqual({ address: 'https://plugins.example/list' });
    // The port https uses anyway is no port.
    expect(readAddress('https://plugins.example:443/list')).toEqual({ address: 'https://plugins.example/list' });
  });

  it('takes an address pasted without a scheme as https', () => {
    expect(readAddress('plugins.example/jfox')).toEqual({ address: 'https://plugins.example/jfox' });
  });

  it('refuses what is not an address', () => {
    for (const text of ['', '   ', 'hello', 'two words.example', 'ftp://plugins.example/list', 'file:///etc/hosts']) {
      expect(readAddress(text), text).toEqual({ problem: 'invalid' });
    }
    expect(readAddress(`https://plugins.example/${'a'.repeat(2048)}`)).toEqual({ problem: 'invalid' });
  });

  it('refuses an address that carries credentials', () => {
    expect(readAddress('https://someone:secret@plugins.example/list')).toEqual({ problem: 'invalid' });
    expect(readAddress('https://someone@plugins.example/list')).toEqual({ problem: 'invalid' });
  });

  it('refuses http and a port, as the backend does, each for what it is', () => {
    expect(readAddress('http://plugins.example/list')).toEqual({ problem: 'insecure' });
    expect(readAddress('http://192.168.1.20:8080/repo')).toEqual({ problem: 'insecure' });
    expect(readAddress('https://192.168.1.20:8080/repo')).toEqual({ problem: 'port' });
    expect(readAddress('localhost:8080/repo')).toEqual({ problem: 'port' });
  });

  it('rewrites GitHub and Gist web file links to raw URLs', () => {
    expect(readAddress('https://github.com/user/repo/blob/main/index.json')).toEqual({
      address: 'https://raw.githubusercontent.com/user/repo/main/index.json',
    });
    expect(readAddress('https://github.com/user/repo/raw/main/dist/index.json')).toEqual({
      address: 'https://raw.githubusercontent.com/user/repo/main/dist/index.json',
    });
    expect(readAddress('https://gist.github.com/user/abcdef012345/raw/rev/index.json')).toEqual({
      address: 'https://gist.githubusercontent.com/user/abcdef012345/raw/rev/index.json',
    });
    expect(readAddress('https://gist.github.com/user/abcdef012345/raw')).toEqual({
      address: 'https://gist.githubusercontent.com/user/abcdef012345/raw',
    });
  });
});

describe('listAddresses', () => {
  const raw = 'https://raw.githubusercontent.com/user/sources';

  it('looks nowhere but at the address itself', () => {
    for (const address of [
      'https://plugins.example/jfox/index.json',
      `${raw}/main/index.json`,
      'https://github.com/user',
    ]) {
      expect(listAddresses(address)).toEqual([address]);
    }
  });

  it('finds the list of a GitHub repository from any of its pages', () => {
    const inDefaultBranch = [`${raw}/HEAD/dist/index.json`, `${raw}/HEAD/index.json`];
    for (const page of ['', '/', '.git', '?tab=readme-ov-file', '/releases', '/issues/3', '/tree']) {
      expect(listAddresses(`https://github.com/user/sources${page}`), page).toEqual(inDefaultBranch);
    }
    expect(listAddresses('https://www.github.com/user/sources')).toEqual(inDefaultBranch);
  });

  it('looks in the branch and the folder the page shows', () => {
    expect(listAddresses('https://github.com/user/sources/tree/next')).toEqual([
      `${raw}/next/dist/index.json`,
      `${raw}/next/index.json`,
    ]);
    expect(listAddresses('https://github.com/user/sources/tree/main/lists/all')).toEqual([
      `${raw}/main/lists/all/dist/index.json`,
      `${raw}/main/lists/all/index.json`,
    ]);
  });
});

describe('uniqueRepositories', () => {
  it('deduplicates non-empty repository addresses in order', () => {
    expect(
      uniqueRepositories([
        { address: 'https://a.example/index.json' },
        { address: null },
        { address: 'https://b.example/index.json' },
        { address: 'https://a.example/index.json' },
        { address: '   ' },
      ]),
    ).toEqual(['https://a.example/index.json', 'https://b.example/index.json']);
  });
});

describe('hostOf', () => {
  it('names the host, with its port', () => {
    expect(hostOf('https://plugins.example/jfox/index.json')).toBe('plugins.example');
    expect(hostOf('http://192.168.1.20:8080/repo')).toBe('192.168.1.20:8080');
    expect(hostOf('not an address')).toBe('not an address');
  });
});

describe('shortVersion', () => {
  it('names a required version without trailing zeros', () => {
    expect(shortVersion('0.4.0')).toBe('0.4');
    expect(shortVersion('1.0.0')).toBe('1');
    expect(shortVersion('1.2.3')).toBe('1.2.3');
  });
});

describe('rowStatus', () => {
  it('shows a source that is switched off as that and nothing else', () => {
    expect(rowStatus({ enabled: false, health: 'needs-verification' })).toBe('disabled');
    expect(rowStatus({ enabled: false, health: 'error' }, 'checking')).toBe('disabled');
  });

  it('shows what is being done before what was last found', () => {
    expect(rowStatus({ enabled: true, health: 'error' }, 'checking')).toBe('checking');
    expect(rowStatus({ enabled: true, health: 'needs-verification' }, 'verifying')).toBe('verifying');
  });

  it('otherwise shows the health', () => {
    for (const health of ['ok', 'needs-verification', 'error', 'unknown'] as const) {
      expect(rowStatus({ enabled: true, health })).toBe(health);
    }
  });
});

describe('partition', () => {
  it('splits in two and keeps the order', () => {
    expect(partition([1, 2, 3, 4, 5], (n) => n % 2 === 1)).toEqual([
      [1, 3, 5],
      [2, 4],
    ]);
  });
});
