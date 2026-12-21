// Upstream's address rules as the core configures them, checked on the function that
// applies them (validateNetworkUrl of the vendored source-host) with an injected lookup.
// Nothing is resolved and nothing is connected here: every answer comes from the table
// below, and validation ends before any socket exists.
//
// This is the unprivileged part of what the plan assigns to the mock's direct route
// ("route D"). Route D itself - a test resolver for the whole host plus a loopback alias,
// so that a direct, pinned connection really happens - is OUT OF SCOPE for now and is
// listed at the end of this file as TODO.
import assert from 'node:assert/strict';
import { after, afterEach, describe, test } from 'node:test';
import { hasHttpProxy, validateNetworkUrl } from '@hentai-park/source-host';
import { createCore, makeDirs, runtimeLabel } from './helpers.mjs';

/** A lookup that answers from a table and counts its calls; unknown names fail like NXDOMAIN. */
function tableLookup(table) {
  const calls = [];
  const lookup = async (hostname) => {
    calls.push(hostname);
    const answer = table[hostname];
    if (!answer) throw Object.assign(new Error('getaddrinfo ENOTFOUND ' + hostname), { code: 'ENOTFOUND' });
    return answer.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  return { lookup, calls };
}

// Stands for "some public answer". The address is only compared against upstream's private ranges; no packet is ever sent to it.
const PUBLIC = '93.184.216.34';
const TABLE = {
  'public.jfox-mock.test': [PUBLIC],
  'dns-loopback.jfox-mock.test': ['127.0.0.1'],
  'dns-private10.jfox-mock.test': ['10.0.0.5'],
  'dns-linklocal.jfox-mock.test': ['169.254.1.1'],
  'dns-loopback6.jfox-mock.test': ['::1'],
  'dns-mapped.jfox-mock.test': ['::ffff:127.0.0.1'],
  'dns-lan.jfox-mock.test': ['192.168.1.20'],
  'dns-cgnat.jfox-mock.test': ['100.64.0.1'],
  'dns-ula.jfox-mock.test': ['fc00::1'],
  'dns-mixed.jfox-mock.test': [PUBLIC, '127.0.0.1'],
  'dns-empty.jfox-mock.test': [],
  'fake-ip.jfox-mock.test': ['198.18.77.10'],
};

describe(`address rules of the vendored host, as configured by the core (${runtimeLabel})`, () => {
  const cleanup = [];
  let core;
  const start = async (network) => {
    const dirs = makeDirs('rules');
    cleanup.push(dirs);
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network });
  };
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });
  after(() => {
    for (const dirs of cleanup) dirs.remove();
  });

  test('direct mode: a name that resolves to a loopback, private, link-local, CGNAT or unique-local address is BLOCKED (PRIVATE_ADDRESS)', async () => {
    await start(undefined);
    assert.equal(hasHttpProxy(), false);
    const { lookup, calls } = tableLookup(TABLE);
    for (const name of ['dns-loopback', 'dns-private10', 'dns-linklocal', 'dns-loopback6', 'dns-mapped', 'dns-lan', 'dns-cgnat', 'dns-ula']) {
      await assert.rejects(validateNetworkUrl(`https://${name}.jfox-mock.test/api/list`, undefined, lookup), (error) => {
        assert.deepEqual([error.code, error.details?.reason, error.details?.host], ['BLOCKED', 'PRIVATE_ADDRESS', `${name}.jfox-mock.test`], name);
        return true;
      });
    }
    assert.equal(calls.length, 8);
  });

  test('direct mode: one private answer among public ones refuses the whole name; no answer refuses it; a failed lookup is NETWORK/DNS', async () => {
    await start(undefined);
    const { lookup } = tableLookup(TABLE);
    await assert.rejects(validateNetworkUrl('https://dns-mixed.jfox-mock.test/', undefined, lookup), { code: 'BLOCKED' });
    await assert.rejects(validateNetworkUrl('https://dns-empty.jfox-mock.test/', undefined, lookup), { code: 'BLOCKED' });
    await assert.rejects(validateNetworkUrl('https://no-such-name.jfox-mock.test/', undefined, lookup), (error) => {
      assert.deepEqual([error.code, error.details?.reason], ['NETWORK', 'DNS']);
      return true;
    });
    const ok = await validateNetworkUrl('https://public.jfox-mock.test/api/list', undefined, lookup);
    assert.deepEqual(ok.addresses, [{ address: PUBLIC, family: 4 }], 'the checked address is what the connection is pinned to');
  });

  test('fake-IP answers (198.18.0.0/15) are accepted by default, as in upstream\'s local mode, and refused when the setting is off', async () => {
    await start(undefined);
    const { lookup } = tableLookup(TABLE);
    const allowed = await validateNetworkUrl('https://fake-ip.jfox-mock.test/', undefined, lookup);
    assert.deepEqual(allowed.addresses, [{ address: '198.18.77.10', family: 4 }]);
    await core.close();
    await start({ allowFakeIp: false });
    await assert.rejects(validateNetworkUrl('https://fake-ip.jfox-mock.test/', undefined, lookup), { code: 'BLOCKED' });
    // An explicit connect address must be public whatever the setting.
    await assert.rejects(validateNetworkUrl('https://public.jfox-mock.test/', undefined, lookup, false, '198.18.77.10'), { code: 'BLOCKED' });
  });

  test('what is refused before any lookup: http, ports, credentials, localhost, .local, private literals, undeclared hosts', async () => {
    await start(undefined);
    const { lookup, calls } = tableLookup(TABLE);
    for (const address of [
      'http://public.jfox-mock.test/',
      'https://public.jfox-mock.test:8443/',
      'https://user:secret@public.jfox-mock.test/',
      'https://localhost/',
      'https://printer.local/',
      'https://127.0.0.1/',
      'https://[::1]/',
      'https://10.0.0.5/',
      'https://169.254.169.254/latest/meta-data/',
      'not an address',
    ]) {
      await assert.rejects(validateNetworkUrl(address, undefined, lookup), { code: 'BLOCKED' }, address);
    }
    // With a domain list (browser-mode requests and media), an undeclared host is refused; a sub-domain of a declared one is not.
    await assert.rejects(validateNetworkUrl('https://other.jfox-mock.test/api/list', ['site.jfox-mock.test'], lookup), { code: 'BLOCKED' });
    assert.deepEqual(calls, [], 'none of these was looked up');
    const declared = { ...TABLE, 'site.jfox-mock.test': [PUBLIC], 'a.site.jfox-mock.test': [PUBLIC] };
    const second = tableLookup(declared);
    await validateNetworkUrl('https://site.jfox-mock.test/', ['site.jfox-mock.test'], second.lookup);
    await validateNetworkUrl('https://a.site.jfox-mock.test/', ['site.jfox-mock.test'], second.lookup);
    assert.deepEqual(second.calls, ['site.jfox-mock.test', 'a.site.jfox-mock.test']);
  });

  test('proxy mode (route P): names are not resolved locally; the proxy gets the name and the placeholder stands for its address', async () => {
    await start({ proxyUrl: 'http://127.0.0.1:9' });
    assert.equal(hasHttpProxy(), true);
    const result = await validateNetworkUrl('https://site.jfox-mock.test/api/list', undefined);
    assert.deepEqual(result.addresses, [{ address: 'proxy-remote', family: 4 }]);
    // Private literals stay refused behind a proxy too.
    await assert.rejects(validateNetworkUrl('https://127.0.0.1/', undefined), { code: 'BLOCKED' });
    await core.close();
    assert.equal(hasHttpProxy(), false, 'closing the core removes its proxy setting');
  });
});

// TODO(route D): out of scope for now. It needs a privileged step (a loopback alias for
// 198.18.77.10 and a forwarder to port 443) that this project does not perform yet.
// When tools/mock-source gains its direct route, these become real tests of the core
// with no proxy configured and the mock's test resolver in place.
describe('route D (direct route to the mock): NOT RUN, out of scope', () => {
  test.todo('route D: names that resolve to 127.0.0.1, 10.0.0.5, 169.254.1.1 and ::1 are refused with PRIVATE_ADDRESS through the whole host, and the mock sees no connection');
  test.todo('route D: a name that answers the test address first and 127.0.0.1 on the second lookup still connects to the first address (pinning)');
  test.todo('route D: the placeholder "proxy-remote" never appears, and feed, search and detail return the fixtures over a direct, pinned connection');
});
