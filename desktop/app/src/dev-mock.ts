// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Development only (marker for release checks: JFOX_TEST_HOOK). `--jfox-mock` starts the
// project's own mock source (tools/mock-source) inside the main process and makes it the
// only network the backend can reach: its CONNECT router becomes the proxy of every
// source request, and this process trusts the mock's throw-away certificate authority
// and nothing else. The router refuses every host that is not one of the mock's, so with
// this switch on no real site can be contacted at all.
//
// The module is loaded with a dynamic import and only when the app is not packaged; a
// packaged build neither contains tools/ nor reaches this file.
import tls from 'node:tls';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface DevMock {
  proxyUrl: string;
  caCertPem: string;
  /** The address a developer types into "add a repository". */
  repositoryUrl: string;
  controlUrl: string;
  controlToken: string;
  control(method: string, route: string, body?: unknown): Promise<unknown>;
  close(): Promise<void>;
}

export async function startDevMock(desktopRoot: string): Promise<DevMock> {
  const kit = (await import(pathToFileURL(join(desktopRoot, 'tools', 'mock-source', 'src', 'index.mjs')).href)) as {
    startMockSource(): Promise<DevMock>;
  };
  const mock = await kit.startMockSource();
  tls.setDefaultCACertificates([mock.caCertPem]);
  return mock;
}
