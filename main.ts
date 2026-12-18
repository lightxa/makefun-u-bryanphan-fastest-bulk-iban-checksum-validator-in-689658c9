import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

// Fastest bulk IBAN validator.
// One pass over the raw bytes: spaces skipped, a-z upper-cased on the fly,
// no per-line strings, no BigInt, output written into a preallocated buffer.
//
// Checksum trick: for a pattern-valid line the first four characters expand
// to exactly six digits A (two letters = 4 digits, two check digits), and
// the rest expands to a digit string B. The rearranged number is
// B * 10^6 + A, and 10^6 mod 97 = 27, so validity is
// (B mod 97) * 27 + A === 1 (mod 97). B is accumulated left to right and
// reduced mod 97 whenever it passes 20000, keeping every intermediate in
// fast integer range.
//
// The body of a line is consumed two bytes at a time through a pair table
// (spaces inside a pair contribute nothing). As soon as a line is known
// invalid (bad leading letters, a letter in the check digits, a
// non-alphanumeric byte, or a 35th character) the rest of the line is
// skipped with the native indexOf newline scan.

// Byte classification: 0-9 digits, 10-35 letters (both cases),
// 36 = space, 37 = newline, 38 = anything else.
const VAL = new Uint8Array(256).fill(38);
for (let c = 48; c <= 57; c++) VAL[c] = c - 48;
for (let c = 65; c <= 90; c++) VAL[c] = c - 55;
for (let c = 97; c <= 122; c++) VAL[c] = c - 87;
VAL[32] = 36;
VAL[10] = 37;
// Multiplier when appending a character's expansion: 10 for a digit,
// 100 for a letter.
const MUL = new Uint8Array(256);
for (let c = 48; c <= 57; c++) MUL[c] = 10;
for (let c = 65; c <= 90; c++) MUL[c] = 100;
for (let c = 97; c <= 122; c++) MUL[c] = 100;

// Pair table: index b0 | (b1 << 8); -1 means fall back to single bytes
// (the pair holds a newline or a non-alphanumeric byte). Otherwise the
// packed value is mul << 14 | val << 2 | count, where count is the number
// of alphanumeric characters in the pair, val their combined expansion,
// and mul the multiplier that appending both applies to the accumulator.
const PAIR = new Int32Array(65536).fill(-1);
{
  const bytes = [32];
  for (let c = 48; c <= 57; c++) bytes.push(c);
  for (let c = 65; c <= 90; c++) bytes.push(c);
  for (let c = 97; c <= 122; c++) bytes.push(c);
  for (const x of bytes) {
    for (const y of bytes) {
      let mul = 1;
      let val = 0;
      let cnt = 0;
      if (x !== 32) { mul = MUL[x]; val = VAL[x]; cnt = 1; }
      if (y !== 32) { val = val * MUL[y] + VAL[y]; mul *= MUL[y]; cnt++; }
      PAIR[x | (y << 8)] = (mul << 14) | (val << 2) | cnt;
    }
  }
}

let buf;
let outName = null;
try {
  const name = readdirSync('/input')[0];
  buf = readFileSync('/input/' + name);
  outName = '/output/' + name.replace(/\.in$/, '.out');
} catch {
  buf = readFileSync(0);
}

const n = buf.length;
const bufU = new Uint8Array(buf.buffer, buf.byteOffset, n);
let outB = Buffer.allocUnsafe(n > 65536 ? n : 65536);
let out = new Uint8Array(outB.buffer, outB.byteOffset, outB.length);
let o = 0;
let i = 0;

while (i < n) {
  if (o + 11 > out.length) {
    const bigger = Buffer.allocUnsafe(out.length * 2);
    bigger.set(out);
    outB = bigger;
    out = new Uint8Array(bigger.buffer, bigger.byteOffset, bigger.length);
  }

  // First non-space byte must be an ASCII letter.
  let b = bufU[i];
  while (b === 32) {
    i++;
    if (i >= n) break;
    b = bufU[i];
  }
  if (i >= n) break; // trailing spaces after the final newline: no line
  let v = VAL[b];
  if (v < 10 || v > 35) {
    out[o] = 88; out[o + 1] = 88; out[o + 2] = 32;
    out[o + 3] = 73; out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65;
    out[o + 7] = 76; out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
    o += 11;
    if (b === 10) { i++; continue; }
    const e = bufU.indexOf(10, i);
    i = e === -1 ? n : e + 1;
    continue;
  }
  const c0 = v + 55; // upper-case letter byte
  const a0 = v;
  i++;

  // Second non-space byte must also be a letter.
  b = i < n ? bufU[i] : 10;
  while (b === 32) {
    i++;
    b = i < n ? bufU[i] : 10;
  }
  v = VAL[b];
  if (v < 10 || v > 35) {
    out[o] = 88; out[o + 1] = 88; out[o + 2] = 32;
    out[o + 3] = 73; out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65;
    out[o + 7] = 76; out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
    o += 11;
    if (b === 10) { i++; continue; }
    const e = bufU.indexOf(10, i);
    i = e === -1 ? n : e + 1;
    continue;
  }
  const c1 = v + 55;
  const a1 = v;
  i++;

  // Two check digits.
  let check = 0;
  let bad = false;
  for (let k = 0; k < 2; k++) {
    b = i < n ? bufU[i] : 10;
    while (b === 32) {
      i++;
      b = i < n ? bufU[i] : 10;
    }
    v = VAL[b];
    if (v > 9) { bad = true; break; }
    check = check * 10 + v;
    i++;
  }
  if (bad) {
    out[o] = c0; out[o + 1] = c1; out[o + 2] = 32;
    out[o + 3] = 73; out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65;
    out[o + 7] = 76; out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
    o += 11;
    if (b === 10) { i++; continue; }
    const e = bufU.indexOf(10, i);
    i = e === -1 ? n : e + 1;
    continue;
  }

  // Rest of the line: accumulate B, count characters (4 so far).
  let acc = 0;
  let len = 4;
  let valid = true;
  for (;;) {
    if (i + 1 >= n) {
      if (i < n) {
        b = bufU[i];
        v = VAL[b];
        if (v < 36) {
          acc = acc * MUL[b] + v;
          len++;
          if (len > 34) valid = false;
        } else if (v !== 36 && v !== 37) {
          valid = false;
        }
        i++;
      }
      break;
    }
    const p = PAIR[bufU[i] | (bufU[i + 1] << 8)];
    if (p >= 0) {
      acc = acc * (p >> 14) + ((p >> 2) & 4095);
      if (acc > 20000) acc %= 97;
      len += p & 3;
      i += 2;
      if (len > 34) { valid = false; break; }
    } else {
      b = bufU[i];
      v = VAL[b];
      if (v < 36) {
        acc = acc * MUL[b] + v;
        if (acc > 20000) acc %= 97;
        len++;
        i++;
        if (len > 34) { valid = false; break; }
      } else if (v === 36) {
        i++;
      } else if (v === 37) {
        i++;
        break;
      } else {
        valid = false;
        break;
      }
    }
  }
  if (!valid) {
    const e = bufU.indexOf(10, i);
    i = e === -1 ? n : e + 1;
  } else if (len < 15) {
    valid = false;
  } else {
    const a = (a0 * 100 + a1) * 100 + check;
    valid = ((acc % 97) * 27 + a) % 97 === 1;
  }

  out[o] = c0; out[o + 1] = c1; out[o + 2] = 32;
  if (valid) {
    out[o + 3] = 86; out[o + 4] = 65; out[o + 5] = 76; out[o + 6] = 73;
    out[o + 7] = 68; out[o + 8] = 10;
    o += 9;
  } else {
    out[o + 3] = 73; out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65;
    out[o + 7] = 76; out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
    o += 11;
  }
}

if (outName !== null) writeFileSync(outName, outB.subarray(0, o));
else writeFileSync(1, outB.subarray(0, o));
