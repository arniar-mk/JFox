// Host names of the mock. All of them live under the reserved .test top-level domain
// (RFC 6761), which never resolves on the public internet.
export const BASE_DOMAIN = 'jfox-mock.test';

/** label -> what the host stands for. `other` is declared by no mock plugin. */
export const HOST_ROLES = {
  site: 'the site: pages, JSON API, every refusal and gate case',
  cdn: 'media host (declared); checks Referer and signatures',
  cdn2: 'second media host; target of the cdn redirect',
  img: 'covers and stills; checks Referer, sends no CORS headers',
  repo: 'plugin repository: index.json, plugin scripts, subtitle fixtures',
  login: 'third-party sign-in host (declared only in account.loginDomains)',
  widget: 'stand-in for a verification-widget host; must stay out of hidden pages',
  other: 'declared by no plugin: every contact with it is counted as a finding',
};

export const HOST_LABELS = Object.keys(HOST_ROLES);
export const HOSTS = Object.freeze(Object.fromEntries(HOST_LABELS.map((label) => [label, `${label}.${BASE_DOMAIN}`])));
export const origin = (label) => `https://${HOSTS[label]}`;
export const labelOf = (host) => HOST_LABELS.find((label) => HOSTS[label] === host);

/**
 * Case 17, route D only. TODO(route D): route D (test resolver + loopback alias through
 * net-helper) is out of scope for now; only this table exists. On route P the router
 * refuses these names, because with a proxy the host never asks DNS.
 *
 * `answers` lists what consecutive lookups of the name must return.
 */
export const ROUTE_D_TEST_ADDRESS = '198.18.77.10';
export const DNS_CASES = Object.freeze({
  [`dns-loopback.${BASE_DOMAIN}`]: { answers: [['127.0.0.1']], expect: 'PRIVATE_ADDRESS, no connection' },
  [`dns-private10.${BASE_DOMAIN}`]: { answers: [['10.0.0.5']], expect: 'PRIVATE_ADDRESS, no connection' },
  [`dns-linklocal.${BASE_DOMAIN}`]: { answers: [['169.254.1.1']], expect: 'PRIVATE_ADDRESS, no connection' },
  [`dns-loopback6.${BASE_DOMAIN}`]: { answers: [['::1']], expect: 'PRIVATE_ADDRESS, no connection' },
  [`dns-rebind.${BASE_DOMAIN}`]: {
    answers: [[ROUTE_D_TEST_ADDRESS], ['127.0.0.1']],
    expect: 'connects to the first answer only (pinning)',
  },
});

/** Normalises the authority of a request (Host header or CONNECT target) to a bare lower-case name. */
export function hostName(authority) {
  return String(authority ?? '').trim().toLowerCase().replace(/\.$/, '');
}
