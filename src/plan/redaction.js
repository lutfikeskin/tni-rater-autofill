// @ts-check
// Strings from the client record that must never leave the machine in a page capture: names,
// contact details, ID numbers, street address. (Not makes/models/states, which would blank out
// the rater's own dropdown options.)
export function redactionTerms(record) {
  const a = record.applicant ?? {};
  const g = record.garaging ?? {};
  const personNames = [
    a.owner1,
    a.owner2,
    ...(record.drivers ?? []).flatMap((d) => [d.first, d.middle, d.last]),
  ];
  const names = [a.name, ...personNames];
  const exact = [
    a.email,
    a.phone,
    a.phone?.replace(/\D/g, ''),
    a.dot,
    a.mc,
    a.fein,
    g.street,
    g.unit,
    g.city,
    g.zip,
    record.operations?.licensePlate,
    ...(record.drivers ?? []).flatMap((d) => [d.dob, d.licenseNumber]),
    ...[...(record.vehicles ?? []), ...(record.trailers ?? [])].map((u) => u.vin),
  ];
  const out = new Set();
  for (const n of names.filter(Boolean)) {
    out.add(String(n));
    // Also word by word, so "Jane Q Sample" catches "Jane" and "Sample" on their own.
    String(n)
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w.toLowerCase()))
      .forEach((w) => out.add(w));
  }
  // Defense in depth: catch truncated prefixes of long person surnames (e.g. column-truncated
  // 10-character surname fragments in carrier labels) without over-redacting company words.
  for (const n of personNames.filter(Boolean)) {
    for (const w of String(n).split(/\s+/)) {
      if (w.length < 9 || GENERIC_WORDS.has(w.toLowerCase())) continue;
      for (let len = 8; len < Math.min(w.length, 25); len++) {
        const prefix = w.slice(0, len);
        if (!GENERIC_WORDS.has(prefix.toLowerCase()) && !/^\d+$/.test(prefix)) out.add(prefix);
      }
    }
  }
  for (const v of exact) if (v != null && String(v).trim().length >= 3) out.add(String(v).trim());
  return [...out].sort((x, y) => y.length - x.length);
}

const GENERIC_WORDS = new Set([
  'llc',
  'inc',
  'corp',
  'co',
  'the',
  'and',
  'trucking',
  'transport',
  'transportation',
  'logistics',
  'freight',
  'express',
  'services',
  'group',
  'carriers',
  'lines',
]);
