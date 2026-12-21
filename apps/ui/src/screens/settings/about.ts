import { version as uiVersion } from '../../../package.json';
import type { DesktopBridge } from '../../lib/platform';

/*
 * What the About group shows. A local adapter: the `Api` has nothing about
 * the app itself yet. The desktop shell reports its own version through the
 * bridge; in a browser (the phone) the interface's version stands in.
 */

/** The version to show: the desktop app's when inside its window, else this interface's. */
export function appVersion(bridge: Pick<DesktopBridge, 'version'> | null): string {
  return bridge?.version || uiVersion;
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
