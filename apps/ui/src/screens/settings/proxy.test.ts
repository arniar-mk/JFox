import { describe, expect, it } from 'vitest';
import { proxyAddress, proxyHost } from './proxy';

describe('proxyAddress', () => {
  it('takes an address as it is', () => {
    expect(proxyAddress('http://127.0.0.1:7890')).toBe('http://127.0.0.1:7890');
    expect(proxyAddress(' https://user:pw@proxy.example ')).toBe('https://user:pw@proxy.example');
  });

  it('completes a host and its port', () => {
    expect(proxyAddress('127.0.0.1:7890')).toBe('http://127.0.0.1:7890');
    expect(proxyAddress('localhost:7890')).toBe('http://localhost:7890');
    expect(proxyAddress('user:pw@proxy.example:80')).toBe('http://user:pw@proxy.example:80');
    expect(proxyAddress('[::1]:7890')).toBe('http://[::1]:7890');
  });

  it('refuses anything else', () => {
    for (const typed of ['', '7890', 'proxy', '127.0.0.1', 'socks5://127.0.0.1:7890', 'http://', 'a b:80', ':7890']) {
      expect([typed, proxyAddress(typed)]).toEqual([typed, null]);
    }
  });
});

it('shows where a proxy is without its password', () => {
  expect(proxyHost('http://user:pw@127.0.0.1:7890')).toBe('127.0.0.1:7890');
});
