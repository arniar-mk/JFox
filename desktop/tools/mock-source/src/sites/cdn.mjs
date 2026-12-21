// cdn.jfox-mock.test and cdn2.jfox-mock.test: the media hosts (cases 7 and 8), the
// landing point of the cross-origin redirect (case 5) and a 33 MiB resource (case 12).
// cdn checks the Referer and the signature; cdn2 checks the signature only.
import fs from 'node:fs';
import path from 'node:path';
import { findTitle, paginate, summary, TITLES } from '../catalog.mjs';
import { origin } from '../hosts.mjs';
import { createRoutes, sendFile, sendPattern } from '../http-util.mjs';
import { signatureParams, signatureProblem } from '../sign.mjs';

const SITE_REFERER = `${origin('site')}/`;
const MIB = 1024 * 1024;

export function loadMedia(mediaDir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(mediaDir, 'manifest.json'), 'utf8'));
  const variants = new Map(manifest.variants.map((variant) => [variant.name, variant]));
  return { dir: mediaDir, manifest, variants };
}

export function createCdnHandler(media) {
  const routes = createRoutes();

  /**
   * Case 7: cdn refuses media without a Referer of the site.
   *
   * cdn2 does not look at the Referer. Upstream's native client drops it on a
   * cross-origin redirect (transport-policy.ts keeps only User-Agent, Accept*, Range,
   * Cache-Control and Pragma), so a redirect target that demanded it could never be
   * played. On cdn2 the signature in the address is the whole authorisation, and it is
   * required for every media path there, segments included.
   */
  const refererOk = (c) => c.label === 'cdn2' || String(c.req.headers.referer ?? '').startsWith(SITE_REFERER);
  function refused(c, scope) {
    if (!refererOk(c)) {
      c.mark('7-referer-refused', { refused: 'referer' });
      c.json(403, { error: 'referer-required', expected: SITE_REFERER });
      return true;
    }
    const required = scope ?? (c.label === 'cdn2' ? 'stream' : null);
    if (!required) return false;
    const problem = signatureProblem(c.state, c.query, required);
    if (problem) {
      c.mark(`8-${required}-signature-refused`, { refused: problem });
      c.json(403, { error: problem });
      return true;
    }
    return false;
  }
  const known = (c, id) => {
    if (findTitle(id)) return true;
    c.json(404, { error: 'not-found' });
    return false;
  };

  // One redirect from cdn to cdn2 (case 8). Path and query are kept.
  routes.get(/^\/via-cdn2(\/.+)$/, (c, m) => {
    if (c.label !== 'cdn') return c.json(404, { error: 'not-found' });
    // The first hop is media on cdn like any other: Referer and signature are checked.
    if (refused(c, 'stream')) return;
    c.mark('8-redirect-to-cdn2');
    c.redirect(302, `${origin('cdn2')}${m[1]}${c.url.search}`);
  });

  // Boundary stream (flag undeclaredStreams): one redirect from cdn to the undeclared host.
  // Whatever follows it arrives at `other` and is counted there as a finding.
  routes.get(/^\/via-other(\/.+)$/, (c, m) => {
    if (c.label !== 'cdn') return c.json(404, { error: 'not-found' });
    if (refused(c, 'stream')) return;
    c.mark('8-redirect-to-undeclared-host');
    c.redirect(302, `${origin('other')}${m[1]}${c.url.search}`);
  });

  routes.get(/^\/mp4\/([A-Za-z0-9_-]{1,40})\/(360p|720p)\.mp4$/, (c, m) => {
    if (!known(c, m[1]) || refused(c, 'stream')) return;
    c.mark('8-mp4', { range: c.req.headers.range ?? null });
    sendFile(c, path.join(media.dir, 'mp4', `${m[2]}.mp4`), 'video/mp4');
  });

  routes.get(/^\/hls\/([A-Za-z0-9_-]{1,40})\/master\.m3u8$/, (c, m) => {
    if (!known(c, m[1]) || refused(c, 'stream')) return;
    c.mark('8-hls-master');
    // The variant playlists carry the signature of the master request.
    const lines = ['#EXTM3U', '#EXT-X-VERSION:3'];
    for (const variant of media.manifest.variants) {
      lines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=${variant.hls.bandwidth},AVERAGE-BANDWIDTH=${variant.hls.averageBandwidth},RESOLUTION=${variant.width}x${variant.height},FRAME-RATE=${variant.frameRate.toFixed(3)},CODECS="${variant.codecs}"`,
        `${variant.name}/index.m3u8${c.url.search}`,
      );
    }
    c.send(200, { 'content-type': 'application/vnd.apple.mpegurl' }, lines.join('\n') + '\n');
  });

  routes.get(/^\/hls\/([A-Za-z0-9_-]{1,40})\/(360p|720p)\/index\.m3u8$/, (c, m) => {
    if (!known(c, m[1]) || refused(c, 'stream')) return;
    c.mark('8-hls-playlist');
    const variant = media.variants.get(m[2]);
    const template = fs.readFileSync(path.join(media.dir, variant.hls.playlist), 'utf8');
    // The key URL is signed anew for every playlist request and expires on its own clock.
    const keyUrl = `https://${c.host}/hls/${m[1]}/${m[2]}/key?${signatureParams(c.state, 'key', c.state.flags.keyTtlSeconds)}`;
    let playlist = template.replace(`URI="${variant.hls.keyUriPlaceholder}"`, `URI="${keyUrl}"`);
    // On cdn2 a segment needs the signature too (there is no Referer check to rely on).
    if (c.label === 'cdn2') playlist = playlist.replace(/^(seg_\d{3}\.ts)$/gm, `$1${c.url.search}`);
    c.send(200, { 'content-type': 'application/vnd.apple.mpegurl' }, playlist);
  });

  // Boundary stream (flag undeclaredStreams): the variant playlist, with its second
  // segment addressed on the undeclared host. Key and the other segments are as usual.
  routes.get(/^\/hls\/([A-Za-z0-9_-]{1,40})\/(360p|720p)\/undeclared-segment\.m3u8$/, (c, m) => {
    if (c.label !== 'cdn') return c.json(404, { error: 'not-found' });
    if (!known(c, m[1]) || refused(c, 'stream')) return;
    c.mark('8-hls-playlist-undeclared-segment');
    const variant = media.variants.get(m[2]);
    const template = fs.readFileSync(path.join(media.dir, variant.hls.playlist), 'utf8');
    const keyUrl = `https://${c.host}/hls/${m[1]}/${m[2]}/key?${signatureParams(c.state, 'key', c.state.flags.keyTtlSeconds)}`;
    const playlist = template
      .replace(`URI="${variant.hls.keyUriPlaceholder}"`, `URI="${keyUrl}"`)
      .replace(/^seg_001\.ts$/m, `${origin('other')}/hls/${m[1]}/${m[2]}/seg_001.ts`);
    c.send(200, { 'content-type': 'application/vnd.apple.mpegurl' }, playlist);
  });

  routes.get(/^\/hls\/([A-Za-z0-9_-]{1,40})\/(360p|720p)\/key$/, (c, m) => {
    if (!known(c, m[1]) || refused(c, 'key')) return;
    c.mark('8-hls-key');
    c.send(200, { 'content-type': 'application/octet-stream' }, fs.readFileSync(path.join(media.dir, media.variants.get(m[2]).hls.keyFile)));
  });

  routes.get(/^\/hls\/([A-Za-z0-9_-]{1,40})\/(360p|720p)\/(seg_\d{3}\.ts)$/, (c, m) => {
    if (!known(c, m[1]) || refused(c, null)) return;
    c.mark('8-hls-segment');
    sendFile(c, path.join(media.dir, 'hls', m[2], m[3]), 'video/mp2t');
  });

  // Case 5: where the cross-origin redirect from the site lands. The answer shows
  // which credentials of the first origin, if any, arrived here.
  routes.get('/redirect/landed', (c) => {
    c.mark('5-redirect-landed');
    const page = paginate(TITLES, 1);
    c.json(200, {
      ...page,
      items: page.items.map(summary),
      landed: c.label,
      received: { cookie: c.req.headers.cookie ?? null, authorization: c.req.headers.authorization ?? null, referer: c.req.headers.referer ?? null },
    });
  });

  routes.get('/big/33mib.bin', (c) => {
    c.mark('12-big-resource');
    sendPattern(c, 33 * MIB);
  });

  return routes.dispatch;
}
