import { redactionPattern, scrubPatterns } from '../redaction.js';
// ---------------------------------------------------------------------------------------------
// Comparing values without keeping them

const DATE = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function normalizeForMatch(v) {
  const s = String(v ?? '').trim();
  let m = s.match(DATE);
  if (m) return `d${m[3]}${m[1].padStart(2, '0')}${m[2].padStart(2, '0')}`;
  m = s.match(ISO_DATE);
  if (m) return `d${m[1]}${m[2]}${m[3]}`;
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

// "same", "format" (same once spaces/punctuation/case are ignored), "different" or "cleared".
export function compareText(expected, actual) {
  const a = String(expected ?? '').trim();
  const b = String(actual ?? '').trim();
  if (!b) return 'cleared';
  if (a === b) return 'same';
  return normalizeForMatch(a) === normalizeForMatch(b) ? 'format' : 'different';
}

// Only paths leave the comparison. Stop at the same five matches the log can keep.
export function matchIntake(record, typed) {
  const want = normalizeForMatch(typed);
  if (want.length < 3) return [];
  const hits = [];
  const phonePart = /^\d{3,4}$/.test(want);
  function visit(value, path) {
    if (value == null || path.startsWith('claims.text') || path.startsWith('notes.text')) return;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length && hits.length < 5; i++) {
        visit(value[i], `${path}[${i}]`);
      }
    } else if (typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        visit(child, path ? `${path}.${key}` : key);
        if (hits.length === 5) break;
      }
    } else if (typeof value === 'string' || typeof value === 'number') {
      const norm = normalizeForMatch(value);
      if (norm === want) hits.push(path);
      else if (phonePart && path.includes('phone') && norm.includes(want))
        hits.push(`${path}:part`);
    }
  }
  visit(record, '');
  return hits;
}
export function redactor(terms) {
  const valid = terms.filter((t) => t && t.length >= 3);
  const patterns = valid.map((term) => redactionPattern(term));
  return (s) =>
    s == null
      ? s
      : patterns.reduce((acc, re) => acc.replace(re, '[client]'), scrubPatterns(String(s)));
}
