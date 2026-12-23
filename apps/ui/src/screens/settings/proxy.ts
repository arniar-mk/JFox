/**
 * The address of an HTTP proxy, from what was typed: a host and its port
 * alone (`127.0.0.1:7890`, as proxy apps show it) get their `http://`.
 * `null`: there is none in it.
 */
export function proxyAddress(typed: string): string | null {
  const text = typed.trim();
  const address = /^[^/]+:\d+$/.test(text) ? `http://${text}` : text;
  if (address.length > 512 || /\s/.test(address)) return null;
  try {
    const { protocol, hostname } = new URL(address);
    return (protocol === 'http:' || protocol === 'https:') && hostname ? address : null;
  } catch {
    return null;
  }
}

/** Where a proxy is, without the name and password its address may carry: `127.0.0.1:7890`. */
export function proxyHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
