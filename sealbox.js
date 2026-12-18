// Encrypting a value for a GitHub repository secret, on this phone, before it is sent.
// GitHub requires libsodium's "sealed box": an anonymous public-key encryption to the repository's public key
// (X25519 + XSalsa20-Poly1305, nonce = BLAKE2b-192 of the ephemeral key and the recipient key).
// Uses TweetNaCl (nacl.min.js, public domain) for the box; BLAKE2b is below (RFC 7693).
"use strict";

const SEALBOX = (() => {
  const IV = new Uint32Array([0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
    0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19]);   // lo, hi pairs
  const SIGMA = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4], [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13], [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11], [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5], [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0]];
  // 64-bit words as (lo, hi) pairs of 32-bit numbers in a Uint32Array
  function add(v, a, b) {                       // v[a] += v[b]
    const lo = v[2 * a] + v[2 * b]; let hi = v[2 * a + 1] + v[2 * b + 1];
    if (lo >= 0x100000000) hi++;
    v[2 * a] = lo; v[2 * a + 1] = hi;
  }
  function addm(v, a, m, i) {                   // v[a] += m[i]
    const lo = v[2 * a] + m[2 * i]; let hi = v[2 * a + 1] + m[2 * i + 1];
    if (lo >= 0x100000000) hi++;
    v[2 * a] = lo; v[2 * a + 1] = hi;
  }
  function xorRot(v, a, b, n) {                 // v[a] = rotr64(v[a] ^ v[b], n)
    const lo = v[2 * a] ^ v[2 * b], hi = v[2 * a + 1] ^ v[2 * b + 1];
    if (n === 32) { v[2 * a] = hi; v[2 * a + 1] = lo; return; }
    if (n < 32) { v[2 * a] = (lo >>> n) | (hi << (32 - n)); v[2 * a + 1] = (hi >>> n) | (lo << (32 - n)); return; }
    n -= 32; v[2 * a] = (hi >>> n) | (lo << (32 - n)); v[2 * a + 1] = (lo >>> n) | (hi << (32 - n));
  }
  function G(v, m, a, b, c, d, x, y) {
    add(v, a, b); addm(v, a, m, x); xorRot(v, d, a, 32);
    add(v, c, d); xorRot(v, b, c, 24);
    add(v, a, b); addm(v, a, m, y); xorRot(v, d, a, 16);
    add(v, c, d); xorRot(v, b, c, 63);
  }
  function compress(h, block, t, last) {
    const v = new Uint32Array(32), m = new Uint32Array(32);
    v.set(h); v.set(IV, 16);
    v[24] ^= t; v[25] ^= Math.floor(t / 0x100000000);
    if (last) { v[28] = ~v[28]; v[29] = ~v[29]; }
    for (let i = 0; i < 32; i++) m[i] = block[4 * i] | (block[4 * i + 1] << 8) | (block[4 * i + 2] << 16) | (block[4 * i + 3] << 24);
    for (let r = 0; r < 12; r++) {
      const s = SIGMA[r % 10];
      G(v, m, 0, 4, 8, 12, s[0], s[1]); G(v, m, 1, 5, 9, 13, s[2], s[3]); G(v, m, 2, 6, 10, 14, s[4], s[5]);
      G(v, m, 3, 7, 11, 15, s[6], s[7]); G(v, m, 0, 5, 10, 15, s[8], s[9]); G(v, m, 1, 6, 11, 12, s[10], s[11]);
      G(v, m, 2, 7, 8, 13, s[12], s[13]); G(v, m, 3, 4, 9, 14, s[14], s[15]);
    }
    for (let i = 0; i < 16; i++) h[i] ^= v[i] ^ v[i + 16];
  }
  function blake2b(data, outlen) {
    const h = new Uint32Array(IV);
    h[0] ^= 0x01010000 ^ outlen;                 // no key, fanout 1, depth 1
    const block = new Uint8Array(128);
    let t = 0, pos = 0;
    for (let i = 0; i < data.length; i++) {
      if (pos === 128) { t += 128; compress(h, block, t, false); pos = 0; }
      block[pos++] = data[i];
    }
    t += pos; block.fill(0, pos); compress(h, block, t, true);
    const out = new Uint8Array(outlen);
    for (let i = 0; i < outlen; i++) out[i] = (h[i >> 2] >>> (8 * (i & 3))) & 0xff;
    return out;
  }
  function seal(message, publicKey) {
    const eph = nacl.box.keyPair();
    const both = new Uint8Array(64); both.set(eph.publicKey); both.set(publicKey, 32);
    const box = nacl.box(message, blake2b(both, 24), publicKey, eph.secretKey);
    const out = new Uint8Array(32 + box.length); out.set(eph.publicKey); out.set(box, 32);
    eph.secretKey.fill(0);
    return out;
  }
  const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const toB64 = (u) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
  // value: the secret text; key: the repository public key (base64, from GitHub's public-key endpoint)
  function encrypt(value, keyB64) { return toB64(seal(new TextEncoder().encode(value), fromB64(keyB64))); }
  return { blake2b, seal, encrypt };
})();
