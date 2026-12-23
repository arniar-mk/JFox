import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { KnownNames } from './App';
import { ApiProvider } from './data/ApiContext';
import type { Api } from './data/api';
import { MockApi } from './data/mockApi';

/** What is on the screen at first. */
const first = (api: Api) =>
  renderToStaticMarkup(
    createElement(ApiProvider, { api, mode: 'mock', children: createElement(KnownNames, null, 'JFX-204') }),
  );

it('shows nothing before the names have been read, unless there are none to read', () => {
  const api: Api = new MockApi();
  expect(first(api)).toBe('');
  api.getNames = undefined;
  expect(first(api)).toBe('JFX-204');
});
