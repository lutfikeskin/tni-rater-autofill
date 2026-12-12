// @ts-check
// Convert stored events and the latest reviewed profiles to typed warehouse rows.
import { PROFILE_COLUMNS } from './schema.mjs';
import { EVENT_FIELDS, PROFILE_UNITS } from '../../../src/usage-schema.js';
import { quoteSessions } from '../events.mjs';
import { quoteOutcomes, testSessionsOf } from '../signals.mjs';
import { finalAnswers } from '../learn.mjs';

// Values in their column's type, or null: a local export never checked by the server can't stop a build.
const iso = (v) => {
  const ms = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const int = (v) => (Number.isSafeInteger(v) && Math.abs(v) <= 2 ** 31 - 1 ? v : null);
const bool = (v) => (typeof v === 'boolean' ? v : null);
function str(v) {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}
const strs = (v) => (Array.isArray(v) ? v.map(str).filter((x) => x !== null) : []);
const cast = { VARCHAR: str, INTEGER: int, BOOLEAN: bool };
const group = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : null);
const list = (v) => (Array.isArray(v) ? v.map(group).filter(Boolean) : []);
// Use the same ordered set of profile fields as the logger.
const PROFILE_GROUPS = [...EVENT_FIELDS.intake_profile];

/** The events table: every stored event (readEvents), once per id. */
export function eventRows(stored) {
  return stored.map((e) => ({
    id: str(e.id),
    t: iso(e.t),
    received_at: iso(e.receivedAt),
    type: str(e.type),
    session: str(e.session),
    intake_id: str(e.intakeId),
    carrier: str(e.carrier),
    page: str(e.page),
    agent: str(e.agent),
    install: str(e.install),
    version: str(e.v),
    body: JSON.stringify(e),
  }));
}

/** @import { ReportEvent } from '../signals/keys.mjs' */
/**
 * @typedef {object} PremiumFields
 * @property {number} [total]
 * @property {number} [termMonths]
 * @property {number} [dueToday]
 * @property {number} [payments]
 * @property {number} [payment]
 */

/**
 * The derived tables' rows, from the events the reviews read.
 * @param {(ReportEvent & PremiumFields)[]} events  loadEvents(): in time order, test page and blank pages left out
 * @param {{testIntakes?: Iterable<string>, testAgents?: Iterable<string>}} opts  the test-run list
 *   (readTestList().intakes) and the maintainer's initials (readTestList().agents)
 * @returns {{quotes: object[], quote_vehicles: object[], quote_drivers: object[], quote_prior_insurance: object[], quote_carriers: object[], quote_premiums: object[], answers: object[]}}
 */
export function warehouseRows(events, { testIntakes = [], testAgents = [] } = {}) {
  const quoted = quoteSessions(events);
  const tests = testSessionsOf(events, testIntakes, { agents: testAgents });
  const loaded = new Map();
  const profiles = new Map();
  const lastAt = new Map();
  for (const e of events) {
    if (!quoted.has(e.session)) continue;
    lastAt.set(e.session, e.t);
    if (e.type === 'intake_loaded' && !loaded.has(e.session)) loaded.set(e.session, e);
    // The last one: it holds the agent's corrections.
    if (e.type === 'intake_profile') profiles.set(e.session, e);
  }

  const rows = {
    quotes: [],
    quote_vehicles: [],
    quote_drivers: [],
    quote_prior_insurance: [],
    quote_carriers: [],
    quote_premiums: [],
    answers: [],
  };
  for (const [session, l] of loaded) {
    const p = profiles.get(session) ?? null;
    // A profile value when the profile has it (a group the server dropped doesn't), else `fallback`.
    const from = (g, k, fallback = null) =>
      group(p?.[g]) && Object.hasOwn(p[g], k) ? p[g][k] : fallback;
    // The profile's count, as corrected; the load's when the profile stopped at its 50 units.
    const units = (g) => {
      const counted = int(l.counts?.[g]);
      if (!Array.isArray(p?.[g])) return counted;
      return p[g].length >= PROFILE_UNITS && counted > p[g].length ? counted : p[g].length;
    };
    const vehicles = list(p?.vehicles);
    rows.quotes.push({
      session,
      intake_id: str(l.intakeId),
      agent: str(l.agent),
      install: str(l.install),
      started_at: iso(l.t),
      last_at: iso(lastAt.get(session)),
      version: str(l.v),
      channel: str(l.channel),
      is_test: tests.has(session),
      profile_source: p ? 'event' : null,
      profile_dropped: p ? strs(p.dropped) : null,
      state: str(from('business', 'state', l.state)),
      business_class: str(from('business', 'businessClass', l.businessClass)),
      ...Object.fromEntries(
        PROFILE_COLUMNS.map(({ column, group, key, type }) => [
          column,
          cast[type](from(group, key)),
        ]),
      ),
      vehicle_types: Array.isArray(p?.vehicles)
        ? [...new Set(strs(vehicles.map((v) => v.type)))]
        : strs(l.vehicleTypes),
      drivers: units('drivers'),
      vehicles: units('vehicles'),
      trailers: units('trailers'),
      requested: strs(l.coverages),
      has_claims: p ? bool(p.hasClaims) : null,
      profile: p
        ? Object.fromEntries(
            PROFILE_GROUPS.filter((g) => Object.hasOwn(p, g)).map((g) => [g, p[g]]),
          )
        : null,
    });
    for (const kind of ['vehicle', 'trailer']) {
      const items = kind === 'vehicle' ? vehicles : list(p?.trailers);
      items.forEach((u, i) =>
        rows.quote_vehicles.push({
          session,
          kind,
          n: i + 1,
          type: str(u.type),
          year: int(u.year),
          make: str(u.make),
          model: str(u.model),
          value: int(u.value),
        }),
      );
    }
    list(p?.drivers).forEach((d, i) =>
      rows.quote_drivers.push({
        session,
        n: i + 1,
        age: int(d.age),
        license_state: str(d.licenseState),
        cdl: bool(d.cdl),
        cdl_year: int(d.cdlYear),
        excluded: bool(d.excluded),
        marital_status: str(d.maritalStatus),
        gender: str(d.gender),
      }),
    );
    list(p?.priorInsurance).forEach((x, i) =>
      rows.quote_prior_insurance.push({
        session,
        n: i + 1,
        type: str(x.type),
        insurer: str(x.carrier),
        policy_limit: str(x.limit),
        expires: str(x.expires),
      }),
    );
  }

  for (const q of quoteOutcomes(events, quoted)) {
    rows.quote_carriers.push({
      session: q.session,
      carrier: q.carrier,
      first_at: iso(q.first),
      last_at: iso(q.last),
      last_page: q.lastPage,
      // As the weekly numbers read it: done first, then declined.
      outcome: q.done ? 'done' : q.declined ? 'declined' : 'stopped',
      done: q.done,
      declined: q.declined,
      logins: q.logins,
    });
  }

  // Premiums (src/premium.js), as logged.
  const amount = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  for (const e of events) {
    if (e.type !== 'quote_premium' || !quoted.has(e.session) || amount(e.total) === null) continue;
    rows.quote_premiums.push({
      session: e.session,
      carrier: str(e.carrier),
      quoted_at: iso(e.t),
      page: str(e.page),
      step: str(e.step),
      total: e.total,
      term_months: int(e.termMonths),
      due_today: amount(e.dueToday),
      payments: int(e.payments),
      payment: amount(e.payment),
    });
  }

  for (const [session, perSession] of finalAnswers(events)) {
    if (!quoted.has(session)) continue;
    for (const [k, a] of perSession) {
      rows.answers.push({
        session,
        carrier: a.carrier,
        question: a.question,
        unit: k.slice(a.question.length + 1),
        page: str(a.page),
        step: str(a.step),
        label: str(a.label),
        control_kind: str(a.kind),
        value: str(a.value),
        answered_by: str(a.source),
        rule_source: str(a.ruleSource),
        intake_path: str(a.mappedPath),
        corrected: !!a.corrected,
        left_to_agent: !!a.leftToAgent,
        matches_intake: Array.isArray(a.matches) ? strs(a.matches) : null,
      });
    }
  }
  return rows;
}
