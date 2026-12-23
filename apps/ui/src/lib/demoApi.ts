import type { Api } from '../data/api';

/** What the real backend keeps answering for while the demo runs: the app lock. */
export type LockApi = Pick<Api, 'getAppLock' | 'verifyAppLock' | 'setAppLock' | 'unlockApp' | 'lockApp' | 'watch'>;

/**
 * The demo inside the app's window (development builds, Settings › 关于 ›
 * 演示数据): everything from `demo` (MockApi with the demo sources and
 * viewer), except the app lock, which stays the real one: the five lock
 * methods and the `app-lock` topic go to `lock` (an HttpApi), so the real
 * passcode still guards the app while it shows made-up titles.
 */
export function createDemoApi(demo: Api, lock: LockApi): Api {
  return {
    getCatalog: () => demo.getCatalog(),
    getHomeFeed: (request) => demo.getHomeFeed(request),
    getTitle: (id, options) => demo.getTitle(id, options),
    getTitles: (ids) => demo.getTitles(ids),
    getStreams: (ref) => demo.getStreams(ref),
    interpretRequest: (text) => demo.interpretRequest(text),
    searchTitles: (query) => demo.searchTitles(query),
    searchSubtitles: (query) => demo.searchSubtitles(query),
    getSubtitlePackage: (ref) => demo.getSubtitlePackage(ref),
    getSubtitleLibrary: () => demo.getSubtitleLibrary(),
    syncSubtitleLibrary: () => demo.syncSubtitleLibrary(),
    importSubtitles: (request) => demo.importSubtitles(request),
    removeImportedSubtitles: (target, language) => demo.removeImportedSubtitles(target, language),
    restoreImportedSubtitles: (target, tracks) => demo.restoreImportedSubtitles(target, tracks),
    getSources: () => demo.getSources(),
    setSourceEnabled: (id, enabled) => demo.setSourceEnabled(id, enabled),
    inspectRepository: (address) => demo.inspectRepository(address),
    installPlugins: (address, ids) => demo.installPlugins(address, ids),
    removeSource: (id) => demo.removeSource(id),
    checkSource: (id) => demo.checkSource(id),
    verifySource: (id) => demo.verifySource(id),
    getPhoneAccess: () => demo.getPhoneAccess(),
    setPhoneAccessEnabled: (enabled) => demo.setPhoneAccessEnabled(enabled),
    approveDevice: (id) => demo.approveDevice(id),
    declineDevice: (id) => demo.declineDevice(id),
    removeDevice: (id) => demo.removeDevice(id),
    getAppLock: () => lock.getAppLock(),
    verifyAppLock: (passcode) => lock.verifyAppLock(passcode),
    setAppLock: (passcode, current) => lock.setAppLock(passcode, current),
    unlockApp: (passcode) => lock.unlockApp(passcode),
    lockApp: () => lock.lockApp(),
    watch: (topic, listener) => (topic === 'app-lock' ? lock : demo).watch(topic, listener),
  };
}
