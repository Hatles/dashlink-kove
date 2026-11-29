'use strict';
// ---- octets : UTF-8 sans TextEncoder (absent du bac à sable), hexadécimal, comparaison ----------------

/** Chaîne JavaScript → UTF-8. Un demi-codet isolé devient U+FFFD, comme TextEncoder. */
function utf8Encode(/** @type {string} */ s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  const b = new Uint8Array(n);
  let k = 0;
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) { b[k++] = c; continue; }
    if (c < 0x800) { b[k++] = 0xc0 | (c >> 6); b[k++] = 0x80 | (c & 63); continue; }
    if (c >= 0xd800 && c < 0xe000) {
      const d = c < 0xdc00 && i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if ((d & 0xfc00) === 0xdc00) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++;
        b[k++] = 0xf0 | (c >> 18); b[k++] = 0x80 | ((c >> 12) & 63); b[k++] = 0x80 | ((c >> 6) & 63); b[k++] = 0x80 | (c & 63);
        continue;
      }
      c = 0xfffd;
    }
    b[k++] = 0xe0 | (c >> 12); b[k++] = 0x80 | ((c >> 6) & 63); b[k++] = 0x80 | (c & 63);
  }
  return b;
}

/**
 * UTF-8 → chaîne, de `start` à `end`. Toute séquence invalide ou tronquée donne U+FFFD, sans jamais lever.
 * @param {Uint8Array} b
 * @param {number} [start]
 * @param {number} [end]
 */
function utf8Decode(b, start, end) {
  let i = start === undefined ? 0 : start;
  const stop = end === undefined ? b.length : end;
  let s = '';
  /** @type {number[]} */ let run = [];
  const cont = (/** @type {number} */ j) => j < stop && (b[j] & 0xc0) === 0x80;
  while (i < stop) {
    const c = b[i];
    let cp = 0xfffd, len = 1;
    if (c < 0x80) cp = c;
    else if (c >= 0xc2 && c < 0xe0 && cont(i + 1)) { cp = ((c & 31) << 6) | (b[i + 1] & 63); len = 2; }
    else if (c >= 0xe0 && c < 0xf0 && cont(i + 1) && cont(i + 2)) {
      const v = ((c & 15) << 12) | ((b[i + 1] & 63) << 6) | (b[i + 2] & 63);
      if (v >= 0x800 && (v < 0xd800 || v > 0xdfff)) { cp = v; len = 3; }
    } else if (c >= 0xf0 && c < 0xf5 && cont(i + 1) && cont(i + 2) && cont(i + 3)) {
      const v = ((c & 7) << 18) | ((b[i + 1] & 63) << 12) | ((b[i + 2] & 63) << 6) | (b[i + 3] & 63);
      if (v >= 0x10000 && v <= 0x10ffff) { cp = v; len = 4; }
    }
    i += len;
    if (cp >= 0x10000) { cp -= 0x10000; run.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)); }
    else run.push(cp);
    if (run.length >= 4096) { s += String.fromCharCode.apply(null, run); run = []; }
  }
  return run.length ? s + String.fromCharCode.apply(null, run) : s;
}

const HEX = '0123456789abcdef';
function hexOf(/** @type {ArrayLike<number>} */ b) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += HEX[b[i] >> 4] + HEX[b[i] & 15];
  return s;
}

/** Vrai si `b` contient `pattern` à partir de `at`. */
function bytesAt(/** @type {ArrayLike<number>} */ b, /** @type {number} */ at, /** @type {ArrayLike<number>} */ pattern) {
  if (at < 0 || at + pattern.length > b.length) return false;
  for (let i = 0; i < pattern.length; i++) if (b[at + i] !== pattern[i]) return false;
  return true;
}
