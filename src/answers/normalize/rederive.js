// @ts-check
import { set } from '../../shared/record-paths.js';
import { cleanMultiline } from '../../shared/parse.js';
import { radiusReading } from './radius.js';
import { parseLimitDeductible, cargoChecks } from './cargo.js';
import { nonTruckingAnswer } from './liability.js';
import { tenureChecks } from './tenure.js';
import { yearsInBusinessReading } from './years.js';
import { claimsAnswer, ownershipReading, ownershipMissing } from './ownership.js';
import { numberBoxSaysNo, noNumberNotes } from './edit.js';
import { BOX_CHECKS } from './boxes.js';
/** @import { ClientRecord } from '../../../types.js' */

// What normalizeIntake derives from another answer, recomputed from the record as the agent
// corrected it in the panel (set first, then rederive), with the checks that come with it (audit
// 2026-11-07, DATA-04). The agent's own values always win: an answer the agent set ("Radius
// (miles)", "Any claims / violations") is never recomputed, also when its source is edited
// afterwards (the panel passes the paths the agent edited as `keep`). Each derivation names the
// answers it reads (`from`) and gives, for the record as it stands, the `values` it derives by path,
// where an answer was read when not from its own box (`readFrom`, null for its own box), and the
// `checks` it makes, in place of the ones of its `codes`; null leaves everything as it is.
/** @type {{ from: string[], codes?: string[], run: (record: ClientRecord, ctx: { mine: (path: string) => boolean, readFrom: Record<string, string[]> | null, year: number }) => null | { values: Record<string, unknown>, readFrom?: Record<string, string[] | null>, checks?: object[] } }[]} */
const DERIVATIONS = [
  // The claims box's first line answers the claims question; its other lines are its notes.
  {
    from: ['claims.text'],
    run: (r) => {
      if (!r.claims) return null;
      const { hasClaims, notes } = claimsAnswer(cleanMultiline(r.claims.text));
      return { values: { 'claims.hasClaims': hasClaims, 'claims.notes': notes } };
    },
  },
  // The ownership the notes give an ownership box the form left blank (also one read from them
  // before); a box the form filled wins over the notes.
  {
    from: ['claims.notes', 'notes.text'],
    codes: ['ownership.notes', 'ownership.missing'],
    run: (r, { mine, readFrom }) => {
      const ops = r.operations;
      if (!ops || mine('operations.vehicleOwnership')) return null;
      if (ops.vehicleOwnership != null && !readFrom?.['operations.vehicleOwnership']) return null;
      const own = ownershipReading(r);
      const value = own?.value ?? null;
      const checks = own?.warnings ?? [];
      return {
        values: { 'operations.vehicleOwnership': value },
        readFrom: { 'operations.vehicleOwnership': value ? own.fields : null },
        checks: [
          ...checks,
          ...ownershipMissing({ ...r, operations: { ...ops, vehicleOwnership: value } }, checks),
        ],
      };
    },
  },
  // Years in business: from the year established the form or the agent gave, else what the notes
  // state (yearsInBusinessReading), else the blank standard's check. A year established read from
  // the notes follows them.
  {
    from: ['applicant.yearEstablished', 'applicant.yearsExperience', 'claims.text', 'notes.text'],
    codes: ['years-in-business.notes', 'years-in-business.default'],
    run: (r, { mine, readFrom, year }) => {
      const a = r.applicant;
      if (!a || mine('applicant.yearsInBusiness')) return null;
      const estRead =
        !mine('applicant.yearEstablished') &&
        (a.yearEstablished == null || !!readFrom?.['applicant.yearEstablished']);
      const est = estRead ? null : a.yearEstablished;
      const fromYear = Number.isInteger(est) && est >= 1900 && est <= year ? year - est : null;
      const years = yearsInBusinessReading(
        { yearsInBusiness: fromYear, yearsExperience: a.yearsExperience, yearEstablished: est },
        r.claims?.text,
        r.notes?.text,
        year,
      );
      // A range or a statement not read as years: said again, never kept from the old notes.
      delete a.yearsInBusinessRange;
      delete a.yearsInBusinessUnread;
      if (years.values.yearsInBusinessRange) a.yearsInBusinessRange = true;
      if (years.values.yearsInBusinessUnread) a.yearsInBusinessUnread = true;
      const established = estRead
        ? { 'applicant.yearEstablished': years.values.yearEstablished ?? null }
        : {};
      return {
        values: {
          'applicant.yearsInBusiness': years.values.yearsInBusiness ?? fromYear,
          ...established,
        },
        readFrom: {
          'applicant.yearsInBusiness': years.readFrom['applicant.yearsInBusiness'] ?? null,
          ...(estRead
            ? { 'applicant.yearEstablished': years.readFrom['applicant.yearEstablished'] ?? null }
            : {}),
        },
        checks: years.warnings,
      };
    },
  },
  // The time with the current insurer a line of the notes gives: its check (the carriers read the
  // notes as they fill). It also reads the current policy (its carrier, in a line; expired or not
  // auto, the agent's: T6, V8) and the application date (the time from a start date).
  {
    from: [
      'claims.text',
      'notes.text',
      'priorInsurance[0].expiration',
      'priorInsurance[0].type',
      'priorInsurance[0].carrier',
      'applicant.applicationDate',
    ],
    codes: ['prior.tenure'],
    run: (r) => ({ values: {}, checks: tenureChecks(r) }),
  },
  // "No", "None" or "N/A" in the USDOT or MC box: the client has none, which a number doesn't say.
  // An emptied box says nothing new: its No, if any, stays (an agent's typed No is saved as an empty
  // box with the No).
  {
    from: ['applicant.dot'],
    codes: ['dot.none'],
    run: (r) =>
      r.applicant?.dot != null
        ? {
            values: { 'applicant.noDot': numberBoxSaysNo(r.applicant.dot) || null },
            checks: noNumberNotes('dot', r.applicant.dot),
          }
        : null,
  },
  {
    from: ['applicant.mc'],
    codes: ['mc.none'],
    run: (r) =>
      r.applicant?.mc != null
        ? {
            values: { 'applicant.noMc': numberBoxSaysNo(r.applicant.mc) || null },
            checks: noNumberNotes('mc', r.applicant.mc),
          }
        : null,
  },
  // The radius box's miles, and its check when it gives none.
  {
    from: ['operations.radius'],
    codes: ['radius.missing', 'radius.range', 'radius.unit', 'radius.not-miles'],
    run: (r, { mine }) => {
      if (!r.operations || mine('operations.radiusMiles')) return null;
      const radius = radiusReading(r.operations.radius);
      return { values: { 'operations.radiusMiles': radius.miles }, checks: radius.warnings };
    },
  },
  // The cargo box as written gives the cargo limit and deductible (parseLimitDeductible), each unless
  // the agent set it themselves, and the cargo checks follow.
  {
    from: ['coverage.cargoAsWritten'],
    codes: ['cargo-limit.missing', 'cargo-limit.implausible', 'cargo-deductible.missing'],
    run: (r, { mine }) => {
      const c = r.coverage;
      if (!c || (mine('coverage.cargoLimit') && mine('coverage.cargoDeductible'))) return null;
      const read = parseLimitDeductible(c.cargoAsWritten);
      const limit = mine('coverage.cargoLimit') ? c.cargoLimit : read.limit;
      const deductible = mine('coverage.cargoDeductible') ? c.cargoDeductible : read.deductible;
      const values = { 'coverage.cargoLimit': limit, 'coverage.cargoDeductible': deductible };
      const after = { ...c, cargoLimit: limit, cargoDeductible: deductible };
      return {
        values,
        checks: cargoChecks(after).map(([code, path, msg]) => ({
          code,
          path,
          level: 'check',
          msg,
        })),
      };
    },
  },
  // Non-Trucking on auto liability is an NTL request; another answer leaves NTL to the agent (its
  // items follow in the panel: ntlAnswerEdited).
  {
    from: ['coverage.autoLiability'],
    run: (r, { mine }) =>
      mine('coverage.ntl')
        ? null
        : {
            values: { 'coverage.ntl': nonTruckingAnswer(r.coverage?.autoLiability) ? true : null },
          },
  },
];

// Checks for the record as corrected, in place of the ones `owns` picks among the intake's (a
// derivation's, or the edited box's own). Kept by position, as the panel marks checks done by
// position: one said again in the same words keeps its mark; in other words, it takes the old one's
// place, unchecked; a new one is added at the end; one that no longer holds is retired to a note
// saying so.
const RETIRED = 'No longer applies after your edit: ';
function recheck(intake, owns, checks) {
  const { warnings } = intake;
  const before = warnings.flatMap((w, i) => (owns(w) ? [i] : []));
  const said = new Set();
  for (const w of checks) {
    const i = before.find((j) => !said.has(j) && warnings[j].code === w.code);
    if (i == null) {
      warnings.push(w);
      continue;
    }
    said.add(i);
    const was = warnings[i];
    if (was.level === w.level && was.path === w.path && was.msg === w.msg) continue;
    warnings[i] = w;
    intake.done = (intake.done ?? []).filter((d) => d !== i);
  }
  for (const i of before) {
    if (said.has(i) || warnings[i].msg.startsWith(RETIRED)) continue;
    const { code, path, msg } = warnings[i];
    warnings[i] = { code, path, level: 'info', msg: `${RETIRED}${msg}` };
  }
}

/**
 * @param {object} record  the client record, already holding the edit at `path`
 * @param {string} path  the edited field
 * @param {{ today?: Date, keep?: Set<string>, intake?: { warnings: object[], done?: number[], readFrom?: Record<string, string[]>, rows?: object } }} [options]
 *   keep: the paths the agent set directly, never recomputed; intake: the loaded intake holding
 *   `record`, whose checks (with their done marks) and `readFrom` follow
 * @returns {string[]} the derived paths that were recomputed
 */
export function rederive(record, path, { today = new Date(), keep, intake } = {}) {
  const year = today.getFullYear();
  const mine = (p) => p === path || !!keep?.has(p);
  const readFrom = intake ? (intake.readFrom ??= {}) : null;
  // The edited answer is the agent's, read from no other box.
  if (readFrom) delete readFrom[path];
  // What the edit changed, derived answers included (the claims box's notes, read for ownership).
  const changed = new Set([path]);
  const recomputed = [];
  for (const d of DERIVATIONS) {
    if (!d.from.some((p) => changed.has(p))) continue;
    const out = d.run(record, { mine, readFrom, year });
    if (!out) continue;
    for (const [p, value] of Object.entries(out.values)) {
      if (mine(p)) continue;
      set(record, p, value);
      changed.add(p);
      recomputed.push(p);
    }
    for (const [p, fields] of Object.entries(out.readFrom ?? {})) {
      if (!readFrom || mine(p)) continue;
      if (fields?.length) readFrom[p] = fields;
      else delete readFrom[p];
    }
    if (intake && d.codes && out.checks)
      recheck(intake, (w) => d.codes.includes(w.code), out.checks);
  }
  // The edited box's own checks, on the value it holds now.
  for (const box of intake ? BOX_CHECKS : []) {
    const m = path.match(box.match);
    if (!m) continue;
    const at = box.at?.(m);
    const owns = (w) =>
      box.codes.includes(w.code) &&
      (!at || (at.endsWith('.') ? w.path?.startsWith(at) : w.path === at));
    recheck(intake, owns, box.run(record, m, { year, rows: intake.rows }));
  }
  return recomputed;
}
