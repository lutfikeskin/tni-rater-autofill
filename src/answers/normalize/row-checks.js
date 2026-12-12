// @ts-check
import { vinProblem } from '../../shared/parse.js';

export const unitWho = (list, i, rows) => {
  const u = rows?.[list]?.[i] ?? i + 1;
  return { list, i, n: u, p: (k) => `${list}[${i}].${k}` };
};
export const driverName = (d, n) => [d.first, d.last].filter(Boolean).join(' ') || `Driver ${n}`;
export const unitName = (u, label, n) =>
  [u.year, u.make, u.model].filter((x) => x != null && x !== '').join(' ') || `${label} ${n}`;
export const chk = (code, path, msg) => ({ code, path, level: 'check', msg });

// A first-name box with more than one word (`name.multi-word-first`). Two words are a compound
// first name ("JUAN CARLOS", "MARY ANN") as often as a first and middle name, and the intake has
// no middle-name box: a note in client details, not a check (TNI, 2026-11-19, audit of that day:
// the agent changed the first name after 9 of 169 such checks). It is a check where the box looks
// wrong: the last name is in it, or it has three words or more.
/** @returns {{ code: string, path: string, level: string, msg: string }} */
function multiWordFirst(d, who, path) {
  const words = String(d.first).trim().split(/\s+/);
  const bare = (w) => w.toLowerCase().replace(/[.,]/g, '');
  const last = new Set(
    String(d.last ?? '')
      .split(/[\s-]+/)
      .map(bare)
      .filter(Boolean),
  );
  if (words.some((w) => last.has(bare(w))))
    return chk(
      'name.multi-word-first',
      path,
      `${who}: the first-name box "${d.first}" has the last name in it. Check the license.`,
    );
  if (words.length > 2)
    return chk(
      'name.multi-word-first',
      path,
      `${who}: "${d.first}" has ${words.length} words. Check the license for the middle name.`,
    );
  return {
    code: 'name.multi-word-first',
    path,
    level: 'info',
    msg: `${who}: "${d.first}" has two words, kept as the first name: a compound first name, or a middle name the license would show.`,
  };
}
// The same warning text is used when reading the intake and checking an agent's edit.
export function birthChecks(value, dob, who, path, year) {
  if (value == null) return [chk('dob.missing', path, `${who}: no date of birth.`)];
  if (!dob) return [chk('dob.invalid', path, `${who}: "${value}" isn't a valid date.`)];
  const age = year - Number(dob.slice(6));
  if (age < 18 || age > 90) return [chk('dob.unusual-age', path, `${who}: age ~${age}. Typo?`)];
  return [];
}

export function nameChecks(d, who, p) {
  const checks = [];
  if (d.first && /\s/.test(d.first)) checks.push(multiWordFirst(d, who, p('first')));
  if (!d.first || !d.last)
    checks.push(
      chk(
        'name.missing-part',
        p(d.first ? 'last' : 'first'),
        `${who}: missing ${d.first ? 'last' : 'first'} name.`,
      ),
    );
  return checks;
}

export function cdlChecks(d, who, p) {
  if (d.cdl && !d.cdlYear)
    return [chk('cdl-year.missing', p('cdlYear'), `${who}: has a CDL but no year it was issued.`)];
  if (d.cdl === false && d.cdlYear)
    return [chk('cdl-year.without-cdl', p('cdlYear'), `${who}: no CDL, but a CDL year is given.`)];
  if (d.cdl == null && d.cdlYear)
    return [
      chk(
        'cdl.blank-with-year',
        p('cdl'),
        `${who}: CDL blank, but a CDL year is given. Answer it.`,
      ),
    ];
  return [];
}

export function vinChecks(value, what, path) {
  if (value == null) return [chk('vin.missing', path, `${what}: no VIN.`)];
  const vin = String(value).replace(/[\s-]/g, '').toUpperCase();
  const problem = vinProblem(vin);
  return problem ? [chk('vin.invalid', path, `${what}: VIN ${vin} ${problem}.`)] : [];
}

export const validUnitYear = (value, year) =>
  Number.isInteger(value) && value >= 1950 && value <= year + 1;
