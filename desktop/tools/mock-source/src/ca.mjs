// Throw-away certificate authority for the mock, written with node:crypto only.
//
// A new CA and one server certificate are made at every start. The CA's private key
// lives in memory for the few milliseconds it takes to sign the server certificate and
// is never written anywhere. The CA certificate carries a critical name constraint:
// it can vouch for jfox-mock.test and its sub-domains and for nothing else, so even a
// client that trusted it could not be shown a certificate for a real site.
//
// Nothing here touches a system trust store. A test client trusts the CA explicitly
// (Node: the `ca` option or tls.setDefaultCACertificates; Chromium: a certificate
// verify procedure limited to this CA and *.jfox-mock.test).
import { createHash, generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto';
import { BASE_DOMAIN } from './hosts.mjs';

// --- minimal DER writer -----------------------------------------------------------
function length(n) {
  if (n < 0x80) return Buffer.from([n]);
  if (n < 0x100) return Buffer.from([0x81, n]);
  if (n < 0x10000) return Buffer.from([0x82, n >> 8, n & 0xff]);
  throw new Error('DER value too long');
}
const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
};
const sequence = (...parts) => tlv(0x30, ...parts);
const set = (...parts) => tlv(0x31, ...parts);
const octetString = (bytes) => tlv(0x04, bytes);
const bitString = (bytes, unused = 0) => tlv(0x03, Buffer.from([unused]), bytes);
const boolean = (value) => tlv(0x01, Buffer.from([value ? 0xff : 0x00]));
const utf8 = (text) => tlv(0x0c, Buffer.from(text, 'utf8'));
const explicit = (n, ...parts) => tlv(0xa0 | n, ...parts);
const contextPrimitive = (n, bytes) => tlv(0x80 | n, bytes);
function integer(bytes) {
  let value = Buffer.from(bytes);
  while (value.length > 1 && value[0] === 0 && !(value[1] & 0x80)) value = value.subarray(1);
  if (value[0] & 0x80) value = Buffer.concat([Buffer.from([0]), value]);
  return tlv(0x02, value);
}
function oid(dotted) {
  const arcs = dotted.split('.').map(Number);
  const out = [arcs[0] * 40 + arcs[1]];
  for (const arc of arcs.slice(2)) {
    const stack = [arc & 0x7f];
    for (let rest = arc >>> 7; rest; rest >>>= 7) stack.unshift((rest & 0x7f) | 0x80);
    out.push(...stack);
  }
  return tlv(0x06, Buffer.from(out));
}
function utcTime(date) {
  const two = (n) => String(n).padStart(2, '0');
  const text =
    two(date.getUTCFullYear() % 100) + two(date.getUTCMonth() + 1) + two(date.getUTCDate()) +
    two(date.getUTCHours()) + two(date.getUTCMinutes()) + two(date.getUTCSeconds()) + 'Z';
  return tlv(0x17, Buffer.from(text, 'latin1'));
}

const OID = {
  ecdsaWithSha256: '1.2.840.10045.4.3.2',
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  subjectKeyIdentifier: '2.5.29.14',
  keyUsage: '2.5.29.15',
  subjectAltName: '2.5.29.17',
  basicConstraints: '2.5.29.19',
  nameConstraints: '2.5.29.30',
  authorityKeyIdentifier: '2.5.29.35',
  extKeyUsage: '2.5.29.37',
  serverAuth: '1.3.6.1.5.5.7.3.1',
};

const name = (commonName) =>
  sequence(
    set(sequence(oid(OID.organization), utf8('JFox mock source (test only)'))),
    set(sequence(oid(OID.commonName), utf8(commonName))),
  );
const extension = (id, critical, value) => sequence(oid(id), ...(critical ? [boolean(true)] : []), octetString(value));
const dnsName = (value) => contextPrimitive(2, Buffer.from(value, 'latin1'));
const keyId = (spki) => createHash('sha1').update(spki).digest();

function certificate({ subject, issuer, subjectSpki, issuerKey, notBefore, notAfter, extensions }) {
  const algorithm = sequence(oid(OID.ecdsaWithSha256));
  const tbs = sequence(
    explicit(0, integer(Buffer.from([2]))), // v3
    integer(Buffer.concat([Buffer.from([0x01]), randomBytes(15)])),
    algorithm,
    name(issuer),
    sequence(utcTime(notBefore), utcTime(notAfter)),
    name(subject),
    subjectSpki,
    explicit(3, sequence(...extensions)),
  );
  const signature = sign('sha256', tbs, { key: issuerKey, dsaEncoding: 'der' });
  return sequence(tbs, algorithm, bitString(signature));
}

export function toPem(der, label = 'CERTIFICATE') {
  const lines = der.toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----\n`;
}

/**
 * Creates the throw-away CA and one server certificate for *.jfox-mock.test.
 * Returns PEM strings; the CA private key is not returned.
 */
export function createMockCertificates({ now = new Date(), days = 7 } = {}) {
  const notBefore = new Date(now.getTime() - 3600_000);
  const notAfter = new Date(now.getTime() + days * 86400_000);
  const caKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const serverKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const caSpki = caKeys.publicKey.export({ type: 'spki', format: 'der' });
  const serverSpki = serverKeys.publicKey.export({ type: 'spki', format: 'der' });
  const runId = randomBytes(4).toString('hex');
  const caName = `JFox mock throw-away CA ${runId}`;

  const caDer = certificate({
    subject: caName,
    issuer: caName,
    subjectSpki: caSpki,
    issuerKey: caKeys.privateKey,
    notBefore,
    notAfter,
    extensions: [
      extension(OID.basicConstraints, true, sequence(boolean(true), integer(Buffer.from([0])))),
      // keyCertSign (bit 5) and cRLSign (bit 6)
      extension(OID.keyUsage, true, bitString(Buffer.from([0x06]), 1)),
      extension(OID.subjectKeyIdentifier, false, octetString(keyId(caSpki))),
      // permittedSubtrees: jfox-mock.test and everything below it
      extension(OID.nameConstraints, true, sequence(explicit(0, sequence(dnsName(BASE_DOMAIN))))),
    ],
  });
  const serverDer = certificate({
    subject: `*.${BASE_DOMAIN}`,
    issuer: caName,
    subjectSpki: serverSpki,
    issuerKey: caKeys.privateKey,
    notBefore,
    notAfter,
    extensions: [
      extension(OID.basicConstraints, true, sequence()),
      // digitalSignature (bit 0)
      extension(OID.keyUsage, true, bitString(Buffer.from([0x80]), 7)),
      extension(OID.extKeyUsage, false, sequence(oid(OID.serverAuth))),
      extension(OID.subjectAltName, false, sequence(dnsName(`*.${BASE_DOMAIN}`), dnsName(BASE_DOMAIN))),
      extension(OID.subjectKeyIdentifier, false, octetString(keyId(serverSpki))),
      extension(OID.authorityKeyIdentifier, false, sequence(contextPrimitive(0, keyId(caSpki)))),
    ],
  });

  const caCertPem = toPem(caDer);
  const serverCertPem = toPem(serverDer);
  return {
    caName,
    caCertPem,
    caFingerprint256: new X509Certificate(caCertPem).fingerprint256,
    serverCertPem,
    /** SHA-256 of the server certificate's public key (SPKI), base64: what Chrome's --ignore-certificate-errors-spki-list takes. */
    serverSpkiSha256: createHash('sha256').update(serverSpki).digest('base64'),
    serverKeyPem: serverKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    notBefore,
    notAfter,
  };
}
