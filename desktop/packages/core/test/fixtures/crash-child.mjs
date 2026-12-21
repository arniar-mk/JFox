// Started by crash.test.mjs as a separate process and then killed without warning.
// It opens a core on the directories it is given, installs one mock plugin, runs a feed
// (so a plugin runner child is alive), prints READY and waits.
import tls from 'node:tls';
import { apiClient, createCore, installFromRepository } from '../helpers.mjs';

const config = JSON.parse(process.env.JFOX_CRASH_CHILD);
// Test hook of this test process: trust the mock's throw-away CA and nothing else.
tls.setDefaultCACertificates([config.caCertPem]);
const mock = { repositoryUrl: config.repositoryUrl };
const core = await createCore({ dataDir: config.dataDir, keyDir: config.keyDir, network: { proxyUrl: config.proxyUrl } });
const api = apiClient((await core.listen()).origin);
await installFromRepository(api, mock, 'jfoxmock');
const feed = await api.get('/api/v1/works?source=jfoxmock&feed=challenge');
const list = await api.get('/api/v1/works?source=jfoxmock&feed=latest');
console.log('READY ' + JSON.stringify({ items: list.json.items.length, challenge: feed.status }));
setInterval(() => {}, 1000);
