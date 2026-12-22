import { version as uiVersion } from '../../../package.json';
import { formatDate } from '../../i18n/format';
import type { DesktopBridge } from '../../lib/platform';

declare const __JFOX_BUILD__: string | undefined;

/*
 * What the About group shows. A local adapter: the `Api` has nothing about
 * the app itself yet. The desktop shell reports its own version through the
 * bridge; in a browser (the phone) the interface's version stands in.
 */

/** The version to show: the desktop app's when inside its window, else this interface's. */
export function appVersion(bridge: Pick<DesktopBridge, 'version'> | null): string {
  return bridge?.version || uiVersion;
}

const BUILD = typeof __JFOX_BUILD__ === 'string' ? __JFOX_BUILD__ : '';

/**
 * Which build of that version this is, as the page shows it: the day it was
 * built and the commit it was built from (`+`: with changes on top). `null`
 * where nothing says so: only a release build is given its commit and day.
 */
export function buildLabel(build: string = BUILD): string | null {
  const [, commit, day] = /^([0-9a-f]{7,40}\+?) (\d{4}-\d{2}-\d{2})$/.exec(build) ?? [];
  return commit && day ? `${formatDate(day)} · ${commit}` : null;
}

/** SPDX identifier of the app's own licence. */
export const LICENCE = 'AGPL-3.0';

/**
 * Where the source code is published: `null` until the address is decided.
 * The row appears once it is set, as a link the system browser opens.
 */
export const SOURCE_CODE_URL: string | null = 'https://github.com/arniar-mk/JFox';

export interface OpenSourceNotice {
  /** Package name as published. */
  readonly name: string;
  /** SPDX identifier. */
  readonly licence: string;
}

/**
 * Third-party code that ships inside the interface's bundle, by name. Build
 * tools are not distributed and are not listed. about.test.ts fails when a
 * runtime dependency of the interface is missing here.
 */
export const OPEN_SOURCE_NOTICES: readonly OpenSourceNotice[] = [
  { name: 'opencc-js', licence: 'MIT AND Apache-2.0' },
  { name: 'react', licence: 'MIT' },
  { name: 'react-dom', licence: 'MIT' },
  // Bundled as a dependency of react-dom.
  { name: 'scheduler', licence: 'MIT' },
];
