// Fastest Log Secret Redactor: Mask PII & Keys
//
// Spec: three JavaScript regex passes over the whole text, in order:
//   1. /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g            -> [KEY]
//   2. /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g -> [EMAIL]
//   3. /\b(?:\d{4}[- ]?){3}\d{4}\b/g                -> [CARD]
// every other byte unchanged.
//
// Speed: the email pattern is by far the expensive pass as a regex (it
// retries a greedy local part at almost every word character), so passes 1
// and 2 are hand scanners anchored on indexOf('k_') / indexOf('@') with
// 256-entry character-class tables; only the neighbourhood of an anchor is
// ever touched. Pass 3 stays a regex, which beats a per-character loop.
// The file is read and written as latin1: every pattern character is ASCII
// and \b/\d are ASCII-only without the u flag, so on valid UTF-8 input the
// byte-wise result is identical, non-ASCII bytes pass through untouched,
// and no UTF-8 decode/encode is paid for.
//
// Scanner semantics mirror the regexes exactly (leftmost match, greedy
// parts, resume after a match, later passes see earlier replacements):
// - Key: a match must contain 'k_' preceded by 's'/'p' (sk_/pk_) or 'mf'
//   (mfk_); the tail is the maximal [A-Za-z0-9_-] run and needs >= 12.
//   A failed candidate cannot hide a valid key inside its short tail,
//   because any inner candidate's tail would be a shorter suffix of it.
// - Email: for each '@' in order the local part is the maximal class run
//   ending at the '@' (bounded by the previous match end); the domain is
//   the maximal [A-Za-z0-9.-] run after it, and regex backtracking picks
//   the rightmost '.' in that run that has a non-empty domain part before
//   it and >= 2 letters after it, ending after those letters.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inDir)[0];
let s = readFileSync(inDir + '/' + name, 'latin1');

// Character-class tables (latin1 codes are all < 256).
const KEYC = new Uint8Array(256); // [A-Za-z0-9_-]
const LOC = new Uint8Array(256); //  [A-Za-z0-9._%+-]
const DOM = new Uint8Array(256); //  [A-Za-z0-9.-]
const ALP = new Uint8Array(256); //  [A-Za-z]
for (let c = 48; c <= 57; c++) KEYC[c] = LOC[c] = DOM[c] = 1;
for (let c = 65; c <= 90; c++) KEYC[c] = LOC[c] = DOM[c] = ALP[c] = 1;
for (let c = 97; c <= 122; c++) KEYC[c] = LOC[c] = DOM[c] = ALP[c] = 1;
KEYC[95] = KEYC[45] = 1; // _ -
LOC[46] = LOC[95] = LOC[37] = LOC[43] = LOC[45] = 1; // . _ % + -
DOM[46] = DOM[45] = 1; // . -

// Pass 1: API keys. Output is built as a parts array joined once, rather
// than repeated string concatenation, so thousands of matches do not build
// a deep cons-string rope that must be flattened before the next pass.
{
  const parts = [];
  let last = 0, i = 0;
  const n = s.length;
  while ((i = s.indexOf('k_', i)) !== -1) {
    let start = -1;
    const p = s.charCodeAt(i - 1);
    if (p === 115 || p === 112) start = i - 1; // sk_ / pk_
    else if (p === 102 && s.charCodeAt(i - 2) === 109) start = i - 2; // mfk_
    if (start < last || start === -1) { i += 2; continue; }
    let j = i + 2;
    while (j < n && KEYC[s.charCodeAt(j)]) j++;
    if (j - i >= 14) { // 'k_' + at least 12 tail characters
      parts.push(s.slice(last, start), '[KEY]');
      last = j;
      i = j;
    } else i = j; // short tail: no valid key can start inside it (see header)
  }
  if (parts.length) { parts.push(s.slice(last)); s = parts.join(''); }
}

// Pass 2: email addresses.
{
  const parts = [];
  let last = 0, i = 0;
  const n = s.length;
  while ((i = s.indexOf('@', i)) !== -1) {
    if (i <= last) { i++; continue; }
    let a = i;
    while (a > last && LOC[s.charCodeAt(a - 1)]) a--;
    if (a === i) { i++; continue; }
    let d = i + 1;
    while (d < n && DOM[s.charCodeAt(d)]) d++;
    let end = -1;
    for (let p = d - 1; p > i + 1; p--) {
      if (s.charCodeAt(p) === 46) { // '.'
        let q = p + 1;
        while (q < d && ALP[s.charCodeAt(q)]) q++;
        if (q - p >= 3) { end = q; break; } // dot + at least 2 letters
      }
    }
    // No match at this '@': the domain run [i+1, d) contains no '@', so
    // the next candidate anchor is at or after d.
    if (end === -1) { i = d; continue; }
    parts.push(s.slice(last, a), '[EMAIL]');
    last = end;
    i = end;
  }
  if (parts.length) { parts.push(s.slice(last)); s = parts.join(''); }
}

// Pass 3: card numbers (regex; \b is ASCII word boundary here). The
// digit-expanded form is the same pattern as \b\d{4}(?:[- ]?\d{4}){3}\b
// but measured ~15% faster on the p1-practice transform (median 7.6ms vs
// 9.1ms over repeated 30-run trials): V8's regex engine handles the
// unrolled digits better than the {4} counted repetitions, and hand
// scanners (per-character or digit-run enumeration) were 2x slower.
s = s.replace(/\b\d\d\d\d[- ]?\d\d\d\d[- ]?\d\d\d\d[- ]?\d\d\d\d\b/g, '[CARD]');

writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', s, 'latin1');
