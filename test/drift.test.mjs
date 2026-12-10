import test from 'node:test';
import assert from 'node:assert/strict';
import { driftAlerts, DRIFT, fixedAnswer, optionFits } from '../scripts/lib/drift.mjs';
import { commentBody } from '../scripts/lib/daily.mjs';

// Synthetic page_layout events (no client data): one session per visit, on a day of the window.
const DAY = 24 * 3600 * 1000;
const T0 = Date.parse('2026-12-01T12:00:00Z');
let n = 0;
const visit = (day, fields, over = {}) => ({
  id: `e${n++}`, t: new Date(T0 + day * DAY + n * 1000).toISOString(), session: `s${n}`, install: `i${n % 3}`, channel: 'store', carrier: 'progressive', type: 'page_layout',
  page: 'CoveragesRates', context: { state: 'MD' }, fields, ...over,
});
const structure = { ref: 'AccountInput.BusinessStructure', kind: 'select', label: 'How is the customer\'s business structured?', options: ['LLC', 'Corporation', 'Individual'] };
const fire = (options) => ({ ref: 'RiskInput.FireTheft', kind: 'select', label: 'Fire / theft', options });
const other = { ref: 'RiskInput.Unrelated', kind: 'text', label: 'Something no rule fills' };
// 20 earlier visits (days 0-9), then 6 recent ones (days 10-12).
const history = (make, recent) => [
  ...Array.from({ length: 20 }, (_, i) => visit(i / 2, make(i))),
  ...Array.from({ length: 6 }, (_, i) => visit(10 + i / 2, recent(i))),
];
const asOf = new Date(T0 + 12.9 * DAY).toISOString();
const run = (events, over = {}) => driftAlerts(events, { asOf, ...over });

test('drift: a mapped question every earlier visit showed and no recent one does is said', () => {
  const alerts = run(history(() => [structure, other], () => [other]));
  assert.deepEqual(alerts.map((a) => [a.kind, a.ref, a.before, a.of, a.recent]), [['drift-vanished', 'AccountInput.BusinessStructure', 20, 20, 6]]);
  assert.equal(alerts[0].lastSeen, '2026-12-11');
  assert.ok(alerts[0].rule, 'names the rule that fills it');
});

test('drift: a conditional question that comes and goes is not drift, nor is a question no rule fills', () => {
  // Shows on one visit in two: hit rate 0.5, then none of the recent ones by chance.
  const conditional = run(history((i) => (i % 2 ? [structure, other] : [other]), () => [other]));
  assert.deepEqual(conditional, []);
  // Nothing maps the unrelated question: its disappearing says nothing.
  assert.deepEqual(run(history(() => [structure, other], () => [structure])), []);
});

test('drift: too few visits, a test session, another channel and an old alert are quiet', () => {
  const events = history(() => [structure], () => [other]);
  assert.equal(run(events).length, 1);
  assert.deepEqual(run(events.slice(0, 22)), [], 'only two recent visits');
  assert.deepEqual(run(events, { tests: new Set(events.map((e) => e.session)) }), [], 'test sessions are left out');
  assert.deepEqual(run(events.map((e) => ({ ...e, channel: 'unpacked' }))), [], 'the store channel only');
  // Said once, on the day it begins: it already showed when the window opened.
  assert.deepEqual(run(events, { since: asOf }), []);
  assert.equal(run(events, { since: new Date(T0 + 9 * DAY).toISOString() }).length, 1, 'new since a window that ended before it');
});

test('drift: a fixed answer that matches no option now, and the options that went and came', () => {
  const alerts = run(history(() => [fire(['Not selected', 'Selected'])], () => [fire(['Declined', 'Selected'])]));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'drift-options');
  assert.deepEqual([alerts[0].lost, alerts[0].gained, alerts[0].valueGone], [['Not selected'], ['Declined'], 'Not selected']);
  // The same list throughout, or an option in only some visits (a quote's own entries): nothing.
  assert.deepEqual(run(history(() => [fire(['Not selected', 'Selected'])], () => [fire(['Not selected', 'Selected'])])), []);
  assert.deepEqual(run(history((i) => [fire(['Not selected', `Driver ${i}`])], (i) => [fire(['Not selected', `Other ${i}`])])), []);
  // A long list changes by itself (years, makes): not said, unless a fixed answer left it.
  const long = (extra) => fire([...Array.from({ length: DRIFT.maxOptions + 5 }, (_, i) => `Make ${i}`), ...extra]);
  assert.deepEqual(run(history(() => [long([])], () => [long(['New make'])])), []);
});

test('drift: a fixed answer is only one a rule gives whatever the intake says', () => {
  assert.equal(fixedAnswer({ kind: 'choice', value: () => 'Not selected' }).text, 'Not selected');
  assert.equal(fixedAnswer({ kind: 'choice', value: (r) => r.state }), null, 'from the intake');
  assert.equal(fixedAnswer({ kind: 'text', value: () => 'x' }), null);
  assert.equal(fixedAnswer({ kind: 'choice', value: () => '$5,000', onlyIf: [{ limit: false, value: 'Not Included' }] }), null, 'its answer follows the page\'s lists');
  assert.equal(fixedAnswer({ kind: 'bool', source: 'standard', value: () => false }).text, 'No');
  assert.ok(optionFits(fixedAnswer({ kind: 'bool', value: () => false }), ['No']));
  assert.ok(!optionFits(fixedAnswer({ kind: 'bool', value: () => false }), ['None']), 'No is not None');
});

test('drift: an answer matches an option as the fill matches it: a yes/no\'s aliases, an amount however written', () => {
  // A yes/no answer reads as its aliases too (the locator's candidates).
  const owner = fixedAnswer({ kind: 'bool', value: () => true, choiceAliases: ['Owner operator'] });
  assert.ok(optionFits(owner, ['Owner Operator', 'Company driver']));
  assert.ok(!optionFits(owner, ['Company driver']));
  // The fill picks "$1000 Deductible" for "$1,000 Deductible" (an amount): the answer is not gone,
  // though the option's text changed.
  assert.ok(optionFits(fixedAnswer({ kind: 'choice', value: () => '$1,000 Deductible' }), ['$500 Deductible', '$1000 Deductible']));
  const collision = (options) => ({ ref: 'CollisionInput.Deductible', kind: 'select', label: 'Collision deductible', options });
  const alerts = run(history(() => [collision(['$500 Deductible', '$1,000 Deductible'])], () => [collision(['$500 Deductible', '$1000 Deductible'])]));
  assert.deepEqual(alerts.map((a) => [a.kind, a.valueGone, a.lost, a.gained]), [['drift-options', null, ['$1,000 Deductible'], ['$1000 Deductible']]]);
});

test('drift: the daily comment says each alert with the log\'s text as inline code', () => {
  const raised = run(history(() => [structure, other], () => [other]))
    .concat(run(history(() => [fire(['Not selected', 'Selected'])], () => [fire(['Declined', 'Selected'])])));
  const body = commentBody({ since: '2026-12-10T00:00:00Z', alerts: raised, runUrl: 'x' });
  assert.match(body, /^### Alerts$/m);
  assert.match(body, /`AccountInput\.BusinessStructure`.*showed on 20 of 20 earlier visits and on none of the last 6/);
  assert.match(body, /new: `Declined`; gone: `Not selected`; the rule's fixed answer `Not selected` matches no option now/);
});

test('drift: one install alone is not drift', () => {
  const events = history(() => [structure, other], () => [other]);
  assert.equal(run(events).length, 1);
  const oneInstall = events.map((e, i) => (i >= 20 ? { ...e, install: 'i0' } : e));
  assert.deepEqual(run(oneInstall), [], 'the recent visits are all one install\'s');
  const options = history(() => [fire(['Not selected', 'Selected'])], () => [fire(['Declined', 'Selected'])]);
  assert.equal(run(options).length, 1);
  assert.deepEqual(run(options.map((e, i) => (i >= 20 ? { ...e, install: 'i0' } : e))), []);
});

test('drift: a question of another state is not judged against a history of this one', () => {
  // The question shows in MD only; the history is MD, the recent visits are all in another state.
  const events = history(() => [structure, other], () => [other]).map((e, i) => (i >= 20 ? { ...e, context: { state: 'OH' } } : e));
  assert.deepEqual(run(events), []);
  // The same state before and now: the question vanished.
  assert.equal(run(history(() => [structure, other], () => [other])).length, 1);
  // Earlier visits in two states, only ten of them in the recent visits' state: too little of that history.
  const mixed = history(() => [structure, other], () => [other]).map((e, i) => ({ ...e, context: { state: i >= 20 || i % 2 ? 'OH' : 'MD' } }));
  assert.deepEqual(run(mixed), []);
  assert.equal(run(mixed, { limits: { ...DRIFT, minBefore: 10 } }).length, 1, 'with enough of it, said');
  // A recent visit that logged no state (one logged before the intake named it) leaves the others'
  // states as they are: the MD history is still not this OH stretch's.
  const stateless = events.map((e, i) => (i === 25 ? { ...e, context: {} } : e));
  assert.deepEqual(run(stateless), []);
});

test('drift: a question the carrier added lately is judged on the visits since it first showed', () => {
  // Absent from the first 20 visits, on every one of the next 20, then on none of the recent ones.
  const events = [
    ...Array.from({ length: 20 }, (_, i) => visit(i / 4, [other])),
    ...Array.from({ length: 20 }, (_, i) => visit(5 + i / 4, [structure, other])),
    ...Array.from({ length: 6 }, (_, i) => visit(10 + i / 2, [other])),
  ];
  assert.deepEqual(run(events).map((a) => [a.kind, a.ref, a.before, a.of]), [['drift-vanished', 'AccountInput.BusinessStructure', 20, 20]]);
});

test('drift: a renamed field whose rule knows only its name is said; one the fill says renamed is not', () => {
  // Field-only rule (Progressive's fire and theft deductible, by its data-model name): the name
  // changed, the caption didn't. The fill neither finds it nor says `renamed` (no wording to match).
  const byName = (ref) => ({ ref, kind: 'select', label: 'Deductible amount', options: ['Not selected', '$500'] });
  const renamed = run(history(() => [byName('FireAndTheftInput.Deductible')], () => [byName('FireAndTheftInput.DeductibleAmount')]));
  assert.deepEqual(renamed.map((a) => [a.kind, a.ref]), [['drift-vanished', 'FireAndTheftInput.Deductible']]);
  // A rule with wording (`ask`): the fill says `renamed` for it (another signal), or finds it by its text.
  const worded = (ref) => ({ ref, kind: 'radio', label: 'Is this a mobile phone number?', options: ['Yes', 'No'] });
  assert.deepEqual(run(history(() => [worded('MailingAddressInput.PrimaryPhoneNumberType')], () => [worded('MailingAddressInput.PhoneType')]).map((e) => ({ ...e, page: 'BusinessOwnerInfo' }))), []);
});

test('drift: a new option one install\'s quotes alone show, or one naming a client, is not the carrier\'s', () => {
  const base = ['Not selected', 'Selected'];
  // Five of the six recent visits are one install's, with an option the others never show.
  const oneAgent = history(() => [fire(base)], (i) => [fire(i < 5 ? [...base, 'Their own pick'] : base)])
    .map((e, i) => (i >= 20 ? { ...e, install: i < 25 ? 'i0' : 'i1' } : e));
  assert.deepEqual(run(oneAgent), []);
  // On every recent visit, from every install, but the log's [client] mark or an address: a quote's own.
  assert.deepEqual(run(history(() => [fire(base)], () => [fire([...base, '[client] 2'])])), []);
  assert.deepEqual(run(history(() => [fire(base)], () => [fire([...base, '100 Example Street'])])), []);
  // A new option of the carrier's, from several installs: said.
  assert.deepEqual(run(history(() => [fire(base)], () => [fire([...base, 'Declined'])])).map((a) => a.gained), [['Declined']]);
});

test('drift: one session\'s layouts of a page are one visit, and a cut-short list is not compared', () => {
  // Each recent session logs the page twice, the question on its second layout only: it still shows.
  const events = history(() => [structure, other], () => [other]);
  const again = events.slice(20).map((e) => ({ ...e, id: `${e.id}b`, fields: [structure, other] }));
  assert.deepEqual(run([...events, ...again]), []);
  // One earlier visit's list was cut short (optionsTruncated): its options say nothing.
  const options = history(() => [fire(['Not selected', 'Selected'])], () => [fire(['Declined', 'Selected'])]);
  assert.equal(run(options).length, 1);
  assert.deepEqual(run(options.map((e, i) => (i === 3 ? { ...e, fields: [{ ...e.fields[0], optionsTruncated: true }] } : e))), []);
});

test('drift: since as the review passes it (an ISO string, or none) and an unreadable one', () => {
  const events = history(() => [structure, other], () => [other]);
  assert.equal(run(events, { since: new Date(T0 + 9 * DAY).toISOString() }).length, 1);
  assert.equal(run(events, { since: 'not a date' }).length, 1, 'unreadable: all that shows now');
  assert.equal(run(events, { since: null }).length, 1);
});

test('drift: a layout uploaded late is new to this run, not taken for one the run before said', () => {
  // Twenty earlier visits show the question; five recent ones don't, the fifth logged before the
  // window opened but received after it. The run before had four recent visits: too few to say.
  const events = [
    ...Array.from({ length: 20 }, (_, i) => visit(i * 0.35, [structure, other])),
    ...[11, 11.5, 12, 12.2, 12.4].map((day) => visit(day, [other])),
  ].map((e, i) => ({ ...e, receivedAt: i === 24 ? new Date(T0 + 12.8 * DAY).toISOString() : e.t }));
  const since = new Date(T0 + 12.5 * DAY).toISOString();
  assert.equal(run(events.slice(0, 24), { asOf: since }).length, 0, 'what the run before saw');
  assert.deepEqual(run(events, { since }).map((a) => [a.kind, a.recent]), [['drift-vanished', 5]]);
});

test('drift: a redesigned page is one line, and the drift lines are capped', () => {
  const vanished = (page, n) => Array.from({ length: n }, (_, i) => ({ kind: 'drift-vanished', carrier: 'progressive', page, ref: `Cov.Item${i}`, caption: `Coverage ${i}`, rule: 'r', before: 20, of: 20, recent: 6, lastSeen: '2026-12-08' }));
  const body = commentBody({ since: '2026-12-10T00:00:00Z', alerts: [...vanished('PageA', 8), ...vanished('PageB', 2)], runUrl: 'x' });
  assert.match(body, /`PageA`: 8 mapped questions vanished together/);
  assert.equal((body.match(/^- .*PageA/gm) ?? []).length, 1);
  assert.equal((body.match(/^- .*PageB/gm) ?? []).length, 2, 'a few on a page stay as they are');
  assert.match(body, /`DRIFT` in scripts\/lib\/drift\.mjs/);
  const many = Array.from({ length: 14 }, (_, i) => vanished(`Page${i}`, 1)[0]);
  const capped = commentBody({ since: '2026-12-10T00:00:00Z', alerts: many, runUrl: 'x' });
  assert.match(capped, /4 more drift alerts/);
  assert.equal((capped.match(/^- /gm) ?? []).length, 11);
});
