/* A passkey made in software, for the tests: it signs whatever it is told to, for any site and any RP ID, as a browser
   extension or a program written by an attacker could. new(…).attest = adding it, .assert = signing in with it */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const b64 = (x) => Buffer.from(x).toString('base64url');
const sha = (x) => createHash('sha256').update(x).digest();
const bytes = (b) => Buffer.concat([b.length < 24 ? Buffer.from([0x40 + b.length]) : b.length < 256 ? Buffer.from([0x58, b.length]) : Buffer.from([0x59, b.length >> 8, b.length & 255]), b]);   // CBOR
const text = (s) => Buffer.concat([Buffer.from([0x60 + s.length]), Buffer.from(s)]);

export function fakePasskey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = publicKey.export({ format: 'jwk' }), id = randomBytes(20);
  /* the key as COSE: { 1: 2, 3: -7, -1: 1, -2: x, -3: y } */
  const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(jwk.y, 'base64url')]);
  const client = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const head = (rpId, flags) => Buffer.concat([sha(rpId), Buffer.from([flags]), Buffer.alloc(4)]);
  const wrap = (response) => ({ id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response });
  return {
    id: b64(id), publicKey: cose.toString('base64'),
    attest({ challenge, rpId, origin }) {
      const authData = Buffer.concat([head(rpId, 0x5d), Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]);
      const object = Buffer.concat([Buffer.from([0xa3]), text('fmt'), text('none'), text('attStmt'), Buffer.from([0xa0]), text('authData'), bytes(authData)]);
      return wrap({ clientDataJSON: b64(client('webauthn.create', challenge, origin)), attestationObject: b64(object), transports: ['internal'] });
    },
    /** verified: the device checked who holds it (a fingerprint, a face, its PIN) */
    assert({ challenge, rpId, origin, verified = true }) {
      const authData = head(rpId, verified ? 0x1d : 0x19), data = client('webauthn.get', challenge, origin);
      return wrap({ clientDataJSON: b64(data), authenticatorData: b64(authData), signature: b64(sign('sha256', Buffer.concat([authData, sha(data)]), privateKey)) });
    },
  };
}
