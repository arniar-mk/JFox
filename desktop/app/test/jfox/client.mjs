// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// A client of the backend for BACKEND's route tests: it holds the gate cookie, keeps the
// session cookie as the UI's window does, and sends the app's Origin on writes.
import assert from 'node:assert/strict';

export function jfoxClient(origin, gate) {
  const cookies = new Map([gate.split('=').map((part, index, all) => (index === 0 ? part : all.slice(1).join('=')))].map(([name, value]) => [name, value]));
  const send = async (method, route, { body, headers = {}, raw = false } = {}) => {
    const all = { ...headers, cookie: [...cookies].map(([name, value]) => name + '=' + value).join('; ') };
    if (!['GET', 'HEAD'].includes(method) && all.origin === undefined) all.origin = origin;
    let payload;
    if (body !== undefined) {
      if (raw) payload = body;
      else {
        all['content-type'] ??= 'application/json';
        payload = JSON.stringify(body);
      }
    }
    const response = await fetch(origin + route, { method, headers: all, body: payload, redirect: 'manual' });
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';')[0];
      const at = pair.indexOf('=');
      cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  };
  const request = async (method, route, options) => {
    const response = await send(method, route, options);
    const text = await response.text();
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {}
    return { status: response.status, headers: response.headers, text, json, error: json?.error };
  };
  return {
    origin,
    cookies,
    session: () => cookies.get('hp_session'),
    request,
    send,
    get: (route, headers) => request('GET', route, { headers }),
    head: (route, headers) => request('HEAD', route, { headers }),
    post: (route, body = {}, headers) => request('POST', route, { body, headers }),
    delete: (route, headers) => request('DELETE', route, { headers }),
    /** The body of a media answer as bytes, following nothing. */
    async bytes(route, headers = {}) {
      const response = await send('GET', route, { headers });
      return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
    },
  };
}

/** Asserts an error answer of the envelope: status and code. */
export function refused(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.json ?? response.text));
  assert.equal(response.error?.code, code, JSON.stringify(response.json));
}

/** Inspects the mock repository and installs the given plugins through R17 and R18. */
export async function installFromMock(api, mock, ids) {
  const inspected = await api.post('/api/v1/jfox/repositories/inspect', { address: mock.repositoryUrl });
  assert.equal(inspected.status, 200, inspected.text);
  const installed = await api.post('/api/v1/jfox/repositories/install', { address: mock.repositoryUrl, ids });
  assert.equal(installed.status, 200, installed.text);
  return { inspected: inspected.json, installed: installed.json };
}

/** The requests that really reached the mock's hosts since `since` (its log sequence). */
export async function mockRequests(mock, since = 0, host) {
  const entries = (await mock.control('GET', '/log?kind=request&since=' + since + (host ? '&host=' + host : ''))).entries;
  return entries;
}

export const lastSeq = async (mock) => (await mock.control('GET', '/log?since=999999999')).lastSeq;
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
