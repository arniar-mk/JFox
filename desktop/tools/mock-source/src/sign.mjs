// Signed, expiring URLs for the media hosts (case 8).
//
// A signature covers a scope ('stream' for MP4 files and playlists, 'key' for the HLS
// key), the mock's signature epoch and the time it expires. It does not cover the
// path, so one stream signature is valid for the master playlist, its variant
// playlists and the redirect from cdn to cdn2, as a typical tokenised CDN URL is.
//
// POST /signatures/expire on the control port raises the epoch: every signature
// issued before is refused at once, so a test does not have to wait for the clock.
import { hmac } from './state.mjs';

const digest = (state, scope, epoch, expiresS) => hmac(state, `sig|${scope}|${epoch}|${expiresS}`).slice(0, 32);

export function signatureParams(state, scope, ttlSeconds, now = Date.now()) {
  const expires = Math.floor(now / 1000) + ttlSeconds;
  const epoch = state.signatureEpoch;
  return new URLSearchParams({ ep: String(epoch), exp: String(expires), sig: digest(state, scope, epoch, expires) });
}

export function signUrl(state, url, scope, ttlSeconds, now = Date.now()) {
  const target = new URL(url);
  for (const [name, value] of signatureParams(state, scope, ttlSeconds, now)) target.searchParams.set(name, value);
  return target.href;
}

/** Returns null when the signature is good, otherwise the reason it is refused. */
export function signatureProblem(state, query, scope, now = Date.now()) {
  const epoch = Number(query.get('ep'));
  const expires = Number(query.get('exp'));
  const sig = query.get('sig');
  if (!sig || !query.has('ep') || !Number.isInteger(epoch) || !Number.isFinite(expires)) return 'signature-missing';
  if (sig !== digest(state, scope, epoch, expires)) return 'signature-invalid';
  if (epoch !== state.signatureEpoch) return 'signature-revoked';
  if (Math.floor(now / 1000) > expires) return 'signature-expired';
  return null;
}
