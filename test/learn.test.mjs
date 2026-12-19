// @ts-nocheck -- not type-checked yet (audit 2026-11-07, QA-08): fix its errors and take this line out
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEvents, quoteSessions } from '../scripts/lib/events.mjs';
import { learn, finalAnswers, questionOf } from '../scripts/lib/learn.mjs';
import { fieldStatus } from '../scripts/lib/coverage.mjs';
import { buildPlan } from '../src/plan.js';
import { buildLayouts, layoutKey, layoutStep } from '../scripts/lib/layouts.mjs';
import { layoutTransitions } from '../scripts/lib/transitions.mjs';
import { CARRIERS } from '../src/carriers.js';

// A synthetic week: `n` quotes, each an intake plus what autofill and the agent did.
function week(n, { state = (i) => (i % 2 ? 'MD' : 'VA') } = {}) {
  const events = [];
  let t = Date.parse('2026-10-05T12:00:00Z');
  const e = (session, x) => events.push({ id: crypto.randomUUID(), t: new Date(t += 1000).toISOString(), session, carrier: 'progressive', ...x });
  for (let i = 0; i < n; i++) {
    const s = `s${i}`;
    const st = state(i);
    e(s, { type: 'intake_loaded', carrier: undefined, state: st, businessClass: 'Expediter', vehicleTypes: ['Van'] });
    // Unmapped question, always "No".
    e(s, { type: 'field_change', page: 'CoveragesRates', q: '9A01', label: 'Trailer interchange?', kind: 'radio', by: 'agent', to: 'No' });
    // Unmapped question whose answer depends on the state.
    e(s, { type: 'field_change', page: 'MoreAboutBusiness', q: '9A02', label: 'Garaging territory', kind: 'select', by: 'agent', to: st === 'MD' ? 'Zone 1' : 'Zone 7' });
    // Unmapped text box: agents type the garaging county.
    e(s, { type: 'field_change', page: 'AddVehicle', q: '9A03', label: 'Garaging county', kind: 'text', by: 'agent', change: 'entered', matchesIntake: ['garaging.city'] });
    // Mapped rule that agents correct in 3 of every 5 quotes.
    e(s, { type: 'fill_field', page: 'AddVehicle', q: '2B9D', label: 'Farthest distance', controlKind: 'select', result: 'filled', path: 'progressive.q2B9D', shown: 'More than 500 miles' });
    if (i % 5 < 3) e(s, { type: 'field_change', page: 'AddVehicle', q: '2B9D', label: 'Farthest distance', kind: 'select', by: 'agent', autofilled: 'progressive.q2B9D', vsAutofill: 'different', from: 'More than 500 miles', to: '500 miles' });
    // Mapped rule agents accept.
    e(s, { type: 'fill_field', page: 'AddVehicle', q: '2C05', label: 'Use', controlKind: 'radio', result: 'filled', path: 'progressive.q2C05', shown: 'Business Only' });
    // Layout recorded after the fill; the follow-up question shows in only some quotes.
    e(s, { type: 'page_layout', page: 'AddVehicle', context: { state: st, businessClass: 'Expediter', vehicleTypes: ['Van'], trailers: false },
      fields: [{ q: '2B9D', kind: 'select', label: 'Farthest distance', options: ['50 miles', 'More than 500 miles'], mapped: 'progressive.q2B9D' },
        ...(i % 2 ? [{ q: '2C1A', kind: 'radio', label: 'For hire?', options: ['Yes', 'No'] }] : [])] });
  }
  return events;
}

test('W51-13: exporting historical layouts masks vehicle identifiers after grouping, including options and buttons', () => {
  const vin = '1FTBR3X87MKA12345';
  const event = {
    type: 'page_layout', carrier: 'geico', page: '/quote', step: 'Vehicles', session: 's',
    context: { state: 'FL' }, t: '2026-10-06T10:00:00Z',
    fields: [{ kind: 'select', label: 'Prefill ' + vin, options: [vin, 'Other'] }],
    buttons: ['Add ' + vin],
  };
  const [{ layout }] = buildLayouts([event]);
  const page = Object.values(layout.pages)[0];
  assert.equal(page.fields[0].caption, 'Prefill [client]');
  assert.deepEqual(page.fields[0].opts, ['[client]', 'Other']);
  assert.deepEqual(page.seenButtons, ['Add [client]']);
  assert.ok(!JSON.stringify(layout).includes(vin));
  assert.equal(event.fields[0].options[0], vin);
});

// A quote's answer to the question with this id (keys are names and texts, not ids).
const byQ = (perSession, q) => [...perSession.values()].find((a) => a.q === q);

test('final answers track who answered each question', () => {
  const answers = finalAnswers(week(1));
  const s0 = answers.get('s0');
  assert.equal(byQ(s0, '9A01').value, 'No');
  assert.equal(byQ(s0, '9A01').source, 'agent');
  const dist = byQ(s0, '2B9D');
  assert.equal(dist.corrected, true);
  assert.equal(dist.correction, '"More than 500 miles" → "500 miles"');
  assert.equal(byQ(s0, '2C05').source, 'autofill');
});

test('learning suggests standard answers, per-state answers, mappings and reviews', () => {
  const { quotes, suggestions } = learn(week(10), { carriers: CARRIERS, minIntakes: 5 });
  assert.equal(quotes, 10);
  const std = suggestions.standard.find((s) => s.q === '9A01');
  assert.equal(std.answer, 'No');
  assert.equal(std.share, 1);
  // A possible standard is the maintainer's decision, never a ready rule (maintainer, 2026-11-07).
  assert.equal(std.rule, undefined);
  assert.match(std.decide, /^Is "No" TNI's standard here\? If so, record it in TNI's rulebook/);
  const byState = suggestions.byState.find((s) => s.q === '9A02');
  assert.deepEqual(byState.perState.map((p) => `${p.state}:${p.value}`).sort(), ['MD:Zone 1', 'VA:Zone 7']);
  const map = suggestions.mapping.find((s) => s.q === '9A03');
  assert.equal(map.path, 'garaging.city');
  assert.equal(map.rule, "{ page: 'AddVehicle', ask: 'Garaging county', path: 'garaging.city' },");
  const review = suggestions.review.find((s) => s.q === '2B9D');
  assert.equal(review.corrected, 6);
  assert.equal(review.filled, 10);
  assert.ok(!suggestions.review.some((s) => s.q === '2C05'), 'accepted rules are not flagged');
  assert.ok(!suggestions.standard.some((s) => s.q === '2B9D'), 'mapped questions are not re-suggested');
});

test('too few quotes: no suggestions', () => {
  const { suggestions } = learn(week(3), { carriers: CARRIERS, minIntakes: 5 });
  assert.equal(Object.values(suggestions).flat().length, 0);
});

test('layouts are merged per state and product, with follow-up questions marked', () => {
  const layouts = buildLayouts(week(4));
  assert.deepEqual(layouts.map((l) => l.key).sort(), ['progressive_MD_expediter_van', 'progressive_VA_expediter_van']);
  const md = layouts.find((l) => l.key === 'progressive_MD_expediter_van').layout;
  const fields = md.pages.AddVehicle.fields;
  assert.equal(fields.find((f) => f.q === '2B9D').kind, 'combo');
  assert.equal(md.generated.quotes, 2);
  assert.equal(layoutKey('progressive', { state: 'TX', businessClass: 'Hot Shot', vehicleTypes: ['Pickup Truck'], trailers: true }), 'progressive_TX_hot-shot_pickup-truck_trailers');
  // In the mixed set below 2C1A appears in some snapshots only.
  const mixed = buildLayouts(week(4, { state: () => 'MD' }))[0].layout.pages.AddVehicle.fields;
  assert.equal(mixed.find((f) => f.q === '2C1A').cond, true);
  assert.equal(mixed.find((f) => f.q === '2B9D').cond, undefined);
});

test('events load from server folders and exports, without duplicates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-events-'));
  const events = week(2);
  fs.mkdirSync(path.join(dir, 'events'));
  fs.writeFileSync(path.join(dir, 'events', '2026-10-05.jsonl'), events.map((e) => JSON.stringify(e)).join('\n'));
  const exportFile = path.join(dir, 'export.json');
  fs.writeFileSync(exportFile, JSON.stringify({ kind: 'usage-log', agent: 'AYAZ', events: events.slice(0, 3).map((e) => ({ ...e, agent: null, page: e.page ? `${e.page}-Reload` : e.page })) }));
  // The local test page's events, stored before the server refused them: left out.
  fs.writeFileSync(path.join(dir, 'events', '2026-10-02.jsonl'), JSON.stringify({ id: 'local-test', t: '2026-10-02T15:00:00Z', session: 'x', carrier: 'test', type: 'fill_run' }));
  const loaded = loadEvents([dir, exportFile]);
  assert.equal(loaded.length, events.length);
  assert.ok(loaded.every((e) => !String(e.page ?? '').endsWith('-Reload')));
  assert.ok(!loaded.some((e) => e.carrier === 'test'));
});

test('the steps of a one-address application are pages of their own in built layouts', () => {
  const event = (step, label) => ({ type: 'page_layout', carrier: 'amwins', page: '/application/businessauto', step, session: 's', t: '2026-10-06T10:00:00Z',
    context: { state: 'FL', businessClass: 'Expediter', vehicleTypes: ['Van'] }, fields: [{ kind: 'text', label }] });
  const pages = buildLayouts([event('Vehicles', 'VIN'), event('Coverages', 'Medical payment'), event('Vehicles', 'VIN')])[0].layout.pages;
  assert.deepEqual(Object.keys(pages), ['/application/businessauto › Vehicles', '/application/businessauto › Coverages']);
  assert.equal(pages['/application/businessauto › Vehicles'].fields[0].cond, undefined, 'not a follow-up: on every layout of its step');
});

// Maintainer decision on PR #65: layouts name the step as one of the carrier's step names. An
// older layout's raw heading that holds one joins that step; any other stays as it was.
test('built layouts and transitions: older raw step headings join the step names; others group as before', () => {
  const event = (step, label, t) => ({ type: 'page_layout', carrier: 'amwins', page: '/application/businessauto', step, session: 's', t,
    context: { state: 'FL', businessClass: 'Expediter', vehicleTypes: ['Van'] }, fields: [{ kind: 'text', label }] });
  const pages = buildLayouts([
    event('Vehicles', 'VIN', '2026-10-06T10:00:00Z'),
    event('Draft Application Saved! / Vehicles', 'VIN', '2026-10-06T10:01:00Z'),
    event('coverages', 'Medical payment', '2026-10-06T10:02:00Z'),
    event('Some Other Heading', 'Odd', '2026-10-06T10:03:00Z'),
  ])[0].layout.pages;
  assert.deepEqual(Object.keys(pages), ['/application/businessauto › Vehicles', '/application/businessauto › Coverages', '/application/businessauto › Some Other Heading']);
  assert.equal(layoutStep({ carrier: 'amwins', step: '[client] / Drivers' }), 'Drivers');
  assert.equal(layoutStep({ carrier: 'amwins' }), undefined);
  assert.equal(layoutStep({ carrier: 'progressive', step: 'Vehicles' }), 'Vehicles', 'no step names: kept as sent');
  // Transitions pair an older raw heading's layout with a new one of the same step.
  const change = { type: 'field_change', carrier: 'amwins', page: '/application/businessauto', session: 's', q: 'x', kind: 'select', from: '', to: 'Yes', t: '2026-10-06T10:00:30Z', seq: 2 };
  const a = { ...event('Draft Application Saved! / Vehicles', 'VIN', '2026-10-06T10:00:00Z'), seq: 1, reason: 'arrived' };
  const b = { ...event('Vehicles', 'Trailer VIN', '2026-10-06T10:01:00Z'), seq: 3, reason: 'changed', fields: [{ kind: 'text', label: 'VIN' }, { kind: 'text', label: 'Trailer VIN' }] };
  const out = layoutTransitions([a, change, b]);
  assert.deepEqual(out.map((x) => [x.page, x.appeared]), [['/application/businessauto › Vehicles', ['Trailer VIN']]]);
});

// Codex on PR #43: Progressive renumbered its questions on 2026-10-07. The same question recorded
// before (267), after (29E) and with its data-model name (0.9.9) is one field of the page; two
// questions reading the same ("City" of the business and of the owner) stay two.
test('layouts: one question across the renumbering is one field; repeated texts stay apart', () => {
  const context = { state: 'FL', businessClass: 'Expediter', vehicleTypes: ['Van'], coverages: [] };
  const layout = (t, fields) => ({ type: 'page_layout', t, session: t, carrier: 'progressive', page: 'BusinessOwnerInfo', context, fields });
  const trucker = (q, ref) => ({ q, ref, kind: 'select', label: 'Type of Trucker', options: ['Other For-Hire Trucking'] });
  const cities = (a, b) => [{ q: a, kind: 'text', label: 'City' }, { q: b, kind: 'text', label: 'City' }];
  const pages = buildLayouts([
    layout('2026-10-05T10:00:00Z', [trucker('267'), ...cities('286', '2B0')]),
    layout('2026-10-07T08:00:00Z', [trucker('29E'), ...cities('2BD', '2E7')]),
    layout('2026-10-07T12:00:00Z', [trucker('29E', 'AccountInput.SpecificTruckHaulContractType')]),
  ])[0].layout.pages;
  const fields = pages.BusinessOwnerInfo.fields;
  const truckers = fields.filter((f) => f.caption === 'Type of Trucker');
  assert.equal(truckers.length, 1);
  assert.equal(truckers[0].ref, 'AccountInput.SpecificTruckHaulContractType');
  assert.equal(fields.filter((f) => f.caption === 'City').length, 2);
});

// Codex on PR #43: a follow-up seen once on each side of the data-model names (0.9.9) and of the
// renumbering still has its two layouts each way: one trigger, one condition.
test('layouts: a condition counts its layouts from before and after names and numbers changed', () => {
  const context = { state: 'FL', businessClass: 'Expediter', vehicleTypes: ['Van'], coverages: [] };
  const layout = (t, fields) => ({ type: 'page_layout', t, session: t, carrier: 'progressive', page: 'MoreAboutBusiness', context, fields });
  const hazmat = (q, ref, selected) => ({ q, ref, kind: 'radio', label: 'Does the customer haul hazardous materials?', options: ['Yes', 'No'], selected });
  const hazClass = (q, ref) => ({ q, ref, kind: 'text', label: 'Hazardous material class' });
  const fields = buildLayouts([
    layout('2026-10-05T10:00:00Z', [hazmat('100', undefined, 'Yes'), hazClass('101')]),
    layout('2026-10-05T11:00:00Z', [hazmat('100', undefined, 'No')]),
    layout('2026-10-07T12:00:00Z', [hazmat('1A0', 'X.Hazmat', 'Yes'), hazClass('1A1', 'X.HazmatClass')]),
    layout('2026-10-07T13:00:00Z', [hazmat('1A0', 'X.Hazmat', 'No')]),
  ])[0].layout.pages.MoreAboutBusiness.fields;
  assert.equal(fields.length, 2);
  const follow = fields.find((f) => f.caption === 'Hazardous material class');
  assert.equal(follow.condition, undefined, 'not "condition unknown"');
  assert.deepEqual(follow.showWhen.is, ['Yes']);
  assert.equal(follow.showWhen.q, '1A0', 'the trigger by its current number');
});

// Codex on PR #43: two questions reading the same ("City" of the business and of the owner), the
// first missing from a layout: the second keeps its own identity.
test('layouts: a repeated text keeps its identity when the earlier one is missing', () => {
  const context = { state: 'FL', businessClass: 'Expediter', vehicleTypes: ['Van'], coverages: [] };
  const layout = (t, fields) => ({ type: 'page_layout', t, session: t, carrier: 'progressive', page: 'BusinessOwnerInfo', context, fields });
  const text = (q, label) => ({ q, kind: 'text', label });
  const fields = buildLayouts([
    layout('2026-10-05T10:00:00Z', [text('27E', 'Street Address'), text('286', 'City'), text('2A9', 'Home Address'), text('2B0', 'City')]),
    layout('2026-10-05T11:00:00Z', [text('2A9', 'Home Address'), text('2B0', 'City')]),
  ])[0].layout.pages.BusinessOwnerInfo.fields;
  const cities = fields.filter((f) => f.caption === 'City');
  assert.equal(cities.length, 2);
  assert.deepEqual(cities.map((f) => [f.q, !!f.cond]).sort(), [['286', true], ['2B0', false]], "the owner's City is on both layouts; the business's on one");
});

// Codex on PR #43: the two "City" questions recorded before data-model names join their named
// fields, each by its place (after its anchor), not left as two more fields.
test('layouts: a repeated text recorded before names joins the named field in its place', () => {
  const context = { state: 'FL', businessClass: 'Expediter', vehicleTypes: ['Van'], coverages: [] };
  const layout = (t, fields) => ({ type: 'page_layout', t, session: t, carrier: 'progressive', page: 'BusinessOwnerInfo', context, fields });
  const text = (q, label, ref) => ({ q, ref, kind: 'text', label });
  const fields = buildLayouts([
    layout('2026-10-05T10:00:00Z', [text('27E', 'Street Address'), text('286', 'City'), text('2A9', 'Home Address'), text('2B0', 'City')]),
    layout('2026-10-08T10:00:00Z', [text('2B5', 'Street Address', 'Biz.Street'), text('2BD', 'City', 'Biz.City'), text('2E0', 'Home Address', 'Home.Street'), text('2E7', 'City', 'Home.City')]),
  ])[0].layout.pages.BusinessOwnerInfo.fields;
  assert.equal(fields.length, 4);
  assert.deepEqual(fields.filter((f) => f.caption === 'City').map((f) => f.ref).sort(), ['Biz.City', 'Home.City']);
  assert.ok(fields.every((f) => !f.cond), 'each on both layouts');
});

// Progressive's Rates shows a row of the same questions for every vehicle and trailer, all with the
// same data-model name: each row is a field of its own, by its Duck Creek row, and a quote with
// one vehicle lines up with the first row of a quote with two and a trailer, also renumbered.
test('layouts: rows of a question asked per vehicle or trailer stay apart, by their row', () => {
  const context = { state: 'TN', businessClass: 'Freight Hauler', vehicleTypes: ['Semi Truck'], trailers: true, coverages: [] };
  const layout = (t, fields) => ({ type: 'page_layout', t, session: t, carrier: 'progressive', page: 'CoveragesRates', context, fields });
  const bipd = (q) => ({ q, ref: 'LineInput.RBIPDLimit', kind: 'select', label: 'Bodily Injury and Property Damage Liability', options: ['$1M CSL'], row: '8_1' });
  const unit = (q, row, label, more = []) => [
    { q, ref: 'ComprehensiveInput.Deductible', kind: 'select', label, options: ['$1,000 Deductible'], row },
    { q: (parseInt(q, 16) + 0x1d).toString(16).toUpperCase(), ref: 'RiskInput.PAValueIndicator', kind: 'checkbox', label: `${/Wilson/.test(label) ? 'Trailer' : 'Vehicle'} has no equipment`, row },
    ...more,
  ];
  const fields = buildLayouts([
    layout('2026-10-08T10:00:00Z', [bipd('1DD7'), ...unit('200D', '8_1', '2013 PETERBILT 388')]),
    layout('2026-10-08T11:00:00Z', [bipd('1DD7'), ...unit('200D', '8_1', '2016 FREIGHTLINER CASCADIA 125'), ...unit('200D', '8_2', '2018 KENWORTH T680'), ...unit('200D', '8_3', '2019 Wilson')]),
    layout('2026-10-09T10:00:00Z', [bipd('1E20'), ...unit('2056', '8_1', '2013 PETERBILT 388'), ...unit('2056', '8_2', '2019 Wilson')]),
  ])[0].layout.pages.CoveragesRates.fields;
  assert.equal(fields.filter((f) => f.ref === 'LineInput.RBIPDLimit').length, 1, 'a question asked once is one field');
  const comp = fields.filter((f) => f.ref === 'ComprehensiveInput.Deductible');
  assert.deepEqual(comp.map((f) => [f.row, f.caption, !!f.cond]), [['8_1', '2013 PETERBILT 388', false], ['8_2', '2019 Wilson', true], ['8_3', '2019 Wilson', true]]);
  assert.equal(comp[0].q, '2056', 'the row by its latest number');
  assert.deepEqual(fields.filter((f) => f.ref === 'RiskInput.PAValueIndicator').map((f) => [f.row, f.caption]),
    [['8_1', 'Vehicle has no equipment'], ['8_2', 'Trailer has no equipment'], ['8_3', 'Trailer has no equipment']]);
});

// Layouts recorded with data-model names but before rows (0.9.9 builds before PR #43's rows): a
// row joins the field first seen in its place (its order among that name's fields); a page with
// no rows recorded keeps one field per name, as before.
test('layouts: per-vehicle rows recorded before rows join the row in their place', () => {
  const context = { state: 'FL', businessClass: 'Expediter', vehicleTypes: ['Van'], coverages: [] };
  const layout = (t, fields) => ({ type: 'page_layout', t, session: t, carrier: 'progressive', page: 'CoveragesRates', context, fields });
  const comp = (label, row) => ({ q: '200D', ref: 'ComprehensiveInput.Deductible', kind: 'select', label, options: ['$1,000 Deductible'], row });
  const before = [comp('2025 RAM PROMASTER 2500'), comp('2019 MERCEDES-BENZ SPRINTER')];
  const fields = (events) => buildLayouts(events)[0].layout.pages.CoveragesRates.fields;
  const joined = fields([layout('2026-10-07T12:00:00Z', before), layout('2026-10-08T10:00:00Z', [comp('2021 FORD TRANSIT', '8_1'), comp('2020 RAM PROMASTER 3500', '8_2')])]);
  assert.deepEqual(joined.map((f) => [f.row, !!f.cond]), [['8_1', false], ['8_2', false]]);
  const unrowed = fields([layout('2026-10-07T12:00:00Z', before)]);
  assert.equal(unrowed.length, 1);
  assert.equal(unrowed[0].row, undefined);
});

// Audit 2026-10-08: the learner grouped Progressive questions by their id, which Progressive
// reassigned on 2026-10-07; its rules named the id, which the fill engine no longer finds.
const rule = (text) => new Function(`return ${text.replace(/,$/, '')}`)();
const at = (i) => new Date(Date.parse('2026-10-05T12:00:00Z') + i * 1000).toISOString();

test('learning: one question across the renumbering is one question, and its rule is found by its name', () => {
  const events = [];
  for (let i = 0; i < 6; i++) {
    const s = `r${i}`;
    const before = i < 3;
    // Before names: id 100; after the renumbering: id 2F0, with its data-model name.
    const q = before ? '100' : '2F0';
    events.push({ id: `l${i}`, t: at(i * 10), session: s, carrier: 'progressive', type: 'page_layout', page: 'MoreAboutBusiness', context: {},
      fields: [{ q, ref: before ? null : 'RiskInput.GaragingCounty', kind: 'text', label: 'Garaging county' }] });
    events.push({ id: `c${i}`, t: at(i * 10 + 1), session: s, carrier: 'progressive', type: 'field_change', page: 'MoreAboutBusiness', q,
      key: before ? q : 'ref:RiskInput.GaragingCounty', label: 'Garaging county', kind: 'text', by: 'agent', change: 'entered', matchesIntake: ['garaging.city'] });
  }
  const { suggestions } = learn(events, { carriers: [{ id: 'progressive', rules: [], useGenericRules: false }], minIntakes: 5 });
  assert.equal(suggestions.mapping.length, 1);
  const [map] = suggestions.mapping;
  assert.equal(map.intakes, 6, 'the quotes on both sides of the renumbering count together');
  assert.equal(map.field, 'RiskInput.GaragingCounty');
  const suggested = rule(map.rule);
  assert.equal(suggested.field, 'RiskInput.GaragingCounty');
  assert.equal(suggested.q, undefined);
  // The suggested rule claims the field, as the fill engine would pair them.
  const carrier = { id: 'progressive', rules: [suggested], useGenericRules: false };
  assert.equal(fieldStatus({ ref: 'RiskInput.GaragingCounty', caption: 'Garaging county', kind: 'text' }, carrier, 'MoreAboutBusiness').status, 'filled');
  // With that rule in place, it's mapped: not suggested again.
  assert.equal(learn(events, { carriers: [carrier], minIntakes: 5 }).suggestions.mapping.length, 0);
});

test('learning: two questions reading the same stay apart, and so do one quote\'s vehicles', () => {
  const events = [];
  const boi = [{ q: '27E', kind: 'text', label: 'Street Address' }, { q: '280', kind: 'radio', label: 'City' }, { q: '2A9', kind: 'text', label: 'Home Address' }, { q: '2B0', kind: 'radio', label: 'City' }];
  for (let i = 0; i < 5; i++) {
    const s = `c${i}`;
    events.push({ id: `l${i}`, t: at(i * 10), session: s, carrier: 'progressive', type: 'page_layout', page: 'BusinessOwnerInfo', context: {}, fields: boi });
    events.push({ id: `a${i}`, t: at(i * 10 + 1), session: s, carrier: 'progressive', type: 'field_change', page: 'BusinessOwnerInfo', q: '280', label: 'City', kind: 'radio', by: 'agent', to: 'Business city' });
    events.push({ id: `b${i}`, t: at(i * 10 + 2), session: s, carrier: 'progressive', type: 'field_change', page: 'BusinessOwnerInfo', q: '2B0', label: 'City', kind: 'radio', by: 'agent', to: 'Home city' });
    // Two vehicles of the quote, each its own answer.
    for (const [v, to] of [['t1:v0', 'Yes'], ['t1:v1', 'No']]) {
      events.push({ id: `v${i}${v}`, t: at(i * 10 + 3), session: s, carrier: 'progressive', type: 'field_change', page: 'AddVehicle', q: '3C0', key: 'ref:RiskInput.Refrigerated', view: v, label: 'Refrigerated?', kind: 'radio', by: 'agent', to });
    }
  }
  const s0 = finalAnswers(events).get('c0');
  assert.deepEqual([byQ(s0, '280').value, byQ(s0, '2B0').value], ['Business city', 'Home city']);
  assert.deepEqual([...s0.values()].filter((a) => a.ref === 'RiskInput.Refrigerated').map((a) => a.value), ['Yes', 'No']);
  const { suggestions } = learn(events, { carriers: [{ id: 'progressive', rules: [], useGenericRules: false }], minIntakes: 5 });
  assert.deepEqual(suggestions.standard.map((x) => x.answer).sort(), ['Business city', 'Home city'], 'each City its own; the vehicles disagree');
});

// Fable on this change: before names, Rates drew one id once per vehicle; each row is that
// question's, in its own unit, whatever the quote's vehicle count.
test('learning: Rates rows recorded before names are one question, each vehicle its own answer', () => {
  const events = [];
  const row = (q, r) => ({ q, kind: 'select', label: 'Comprehensive deductible', row: null, options: ['$500', '$1,000'], _r: r });
  for (const [s, rows] of [['three', 3], ['one', 1]]) {
    events.push({ id: `l${s}`, t: at(rows), session: s, carrier: 'progressive', type: 'page_layout', page: 'CoveragesRates', context: {},
      fields: [{ q: '1D97', kind: 'select', label: 'Bodily Injury and Property Damage Liability', options: ['$1M'] }, ...Array.from({ length: rows }, (_, r) => row('1FF2', r))] });
    for (let r = 1; r <= rows; r++) {
      events.push({ id: `c${s}${r}`, t: at(10 + r), session: s, carrier: 'progressive', type: 'field_change', page: 'CoveragesRates', q: '1FF2',
        key: r === 1 ? '1FF2' : `1FF2@${r}`, label: 'Comprehensive deductible', kind: 'select', by: 'agent', to: r === 2 ? '$500' : '$1,000' });
    }
  }
  const answers = finalAnswers(events);
  const rowsOf = (s) => [...answers.get(s).values()].filter((a) => a.q === '1FF2');
  assert.equal(new Set([...rowsOf('three'), ...rowsOf('one')].map((a) => a.question)).size, 1, 'one question in both quotes');
  assert.deepEqual(rowsOf('three').map((a) => a.value), ['$1,000', '$500', '$1,000'], 'each vehicle its own answer');
});

test('learning: a suggested rule takes the question as the page words it, not the recorder\'s guess', () => {
  const events = [];
  for (let i = 0; i < 5; i++) {
    events.push({ id: `l${i}`, t: at(i * 10), session: `w${i}`, carrier: 'progressive', type: 'page_layout', page: 'MoreAboutBusiness', context: {},
      fields: [{ q: '3A1', kind: 'text', label: 'In which county is the business garaged?' }] });
    events.push({ id: `c${i}`, t: at(i * 10 + 1), session: `w${i}`, carrier: 'progressive', type: 'field_change', page: 'MoreAboutBusiness', q: '3A1',
      label: 'County', kind: 'text', by: 'agent', change: 'entered', matchesIntake: ['garaging.city'] });
  }
  const [map] = learn(events, { carriers: [{ id: 'progressive', rules: [], useGenericRules: false }], minIntakes: 5 }).suggestions.mapping;
  assert.equal(map.label, 'In which county is the business garaged?');
  assert.equal(rule(map.rule).ask, 'In which county is the business garaged?');
});

// Real data 2026-10-08: UIM filled on More About Business, corrected on Rates (the same question).
test('learning: a correction counts when the fill was on another page showing the question', () => {
  const events = [
    { id: 'f', t: at(1), session: 'x', carrier: 'progressive', type: 'fill_field', page: 'MoreAboutBusiness', q: '1DD8', label: 'Underinsured Motorist Bodily Injury', controlKind: 'select', result: 'filled', path: 'coverage.uimbi', shown: '$1M' },
    { id: 'c', t: at(2), session: 'x', carrier: 'progressive', type: 'field_change', page: 'CoveragesRates', q: '1DD8', key: 'ref:LineInput.UIMBILimit', label: 'Underinsured Motorist Bodily Injury', kind: 'select', by: 'agent', autofilled: 'coverage.uimbi', vsAutofill: 'different', from: '$1M', to: '$500K' },
  ];
  const rates = [...finalAnswers(events).get('x').values()].find((a) => a.page === 'CoveragesRates');
  assert.equal(rates.corrected, true);
  assert.equal(rates.autofilled, true);
});

// Audit 2026-10-08: the sample PDF was quoted 131 times; one PDF's quotes count once.
test('learning: quotes of one intake PDF count once', () => {
  const events = [];
  for (let i = 0; i < 6; i++) {
    const s = `p${i}`;
    events.push({ id: `i${i}`, t: at(i * 10), session: s, type: 'intake_loaded', intakeId: i < 5 ? 'same-pdf' : 'other-pdf' });
    events.push({ id: `c${i}`, t: at(i * 10 + 1), session: s, carrier: 'progressive', type: 'field_change', page: 'MoreAboutBusiness', q: '3B2',
      label: 'Does the customer tow vehicles?', kind: 'radio', by: 'agent', to: 'No' });
  }
  const carriers = [{ id: 'progressive', rules: [], useGenericRules: false }];
  const r = learn(events, { carriers, minIntakes: 5 });
  assert.equal(r.quotes, 6);
  assert.equal(r.intakes, 2);
  assert.equal(r.suggestions.standard.length, 0, 'six quotes, two PDFs');
  assert.equal(learn(events, { carriers, minIntakes: 2 }).suggestions.standard[0].intakes, 2);
});

// Codex on PR #49: a log without the intake_loaded events still knows each quote's PDF, and a
// suggestion reports the support it qualified on.
test('learning: a quote\'s PDF comes from any of its events, and a suggestion counts what it rests on', () => {
  const events = [];
  for (let i = 0; i < 6; i++) {
    events.push({ id: `c${i}`, t: at(i), session: `p${i}`, intakeId: i < 5 ? 'same-pdf' : 'other-pdf', carrier: 'progressive', type: 'field_change', page: 'MoreAboutBusiness',
      q: '3B2', label: 'Does the customer tow vehicles?', kind: 'radio', by: 'agent', to: 'No' });
  }
  const carriers = [{ id: 'progressive', rules: [], useGenericRules: false }];
  assert.equal(learn(events, { carriers, minIntakes: 5 }).suggestions.standard.length, 0, 'no intake_loaded: still two PDFs');
  // A mapped question autofilled in two PDFs' quotes, typed by hand in four more: the review rests on two.
  const mapped = [];
  for (let i = 0; i < 6; i++) {
    const e = { t: at(10 + i), session: `m${i}`, intakeId: `pdf${i}`, carrier: 'progressive', page: 'AddVehicle', q: '2B9D', label: 'Farthest distance' };
    if (i < 2) {
      mapped.push({ ...e, id: `f${i}`, type: 'fill_field', controlKind: 'select', result: 'filled', path: 'x', shown: 'A' });
      mapped.push({ ...e, id: `g${i}`, type: 'field_change', kind: 'select', by: 'agent', autofilled: 'x', vsAutofill: 'different', from: 'A', to: 'B' });
    } else mapped.push({ ...e, id: `h${i}`, type: 'field_change', kind: 'select', by: 'agent', to: 'B' });
  }
  const [review] = learn(mapped, { carriers, minIntakes: 2 }).suggestions.review;
  assert.deepEqual([review.intakes, review.quotes, review.filled], [2, 2, 2]);
});

// Audit 2026-10-08: a question left to the agent who let the page's answer stand produced no
// event, so the learner never saw it. The page's last layout before the agent left it does.
function leftQuote(i, { leave = true, change = null, rows = 1, page = 'MoreAboutBusiness', carrier = 'progressive', q = '3C4', label = 'Does the customer need a certificate of insurance?' } = {}) {
  const s = `q${i}`;
  const t = (n) => at(i * 100 + n);
  const fields = Array.from({ length: rows }, () => ({ q, kind: 'radio', label, options: ['Yes', 'No'], selected: 'No' }));
  return [
    { id: `${s}i`, t: t(0), session: s, type: 'intake_loaded', intakeId: `pdf${i}` },
    { id: `${s}f`, t: t(1), session: s, carrier, type: 'fill_field', page, q, label, controlKind: 'radio', result: 'unfamiliar' },
    { id: `${s}l`, t: t(2), session: s, carrier, type: 'page_layout', page, context: {}, fields },
    ...(change ? [{ id: `${s}c`, t: t(3), session: s, carrier, type: 'field_change', page, q, label, kind: 'radio', by: 'agent', to: change }] : []),
    ...(leave ? [{ id: `${s}v`, t: t(4), session: s, carrier, type: 'page_view', page: 'CoveragesRates-Reload', from: `${page}-Reload` }] : []),
  ];
}
const noRules = [{ id: 'progressive', rules: [], useGenericRules: false }, { id: 'amwins', rules: [], useGenericRules: false }];

test('learning: the page answer an agent left a page with counts, and suggests keeping the question with the agent', () => {
  const events = Array.from({ length: 5 }, (_, i) => leftQuote(i)).flat();
  const a = byQ(finalAnswers(events).get('q0'), '3C4');
  assert.deepEqual([a.value, a.source, a.pageLeft], ['No', 'page', true]);
  const { suggestions } = learn(events, { carriers: noRules, minIntakes: 5 });
  assert.equal(suggestions.standard.length, 0, 'never a standard answer: the agent chose nothing');
  const [p] = suggestions.pageAnswer;
  assert.deepEqual([p.answer, p.intakes], ['No', 5]);
  // Known, so no longer unfamiliar, but still the agent's: a default proves nothing for a client.
  const suggested = rule(p.rule);
  assert.equal(suggested.ignore, undefined);
  assert.match(suggested.note, /The page's answer "No" was left in 5 of 5 answers \(5 quotes, 5 intake PDFs\); confirm it for this client\./);
  const carrier = { id: 'progressive', rules: [suggested], useGenericRules: false };
  assert.equal(fieldStatus({ caption: 'Does the customer need a certificate of insurance?', kind: 'radio' }, carrier, 'MoreAboutBusiness').status, 'agent');
  const [step] = buildPlan({ applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: {} }, carrier, {}).filter((x) => x.kind !== 'action');
  assert.equal(step.note, suggested.note, 'the fill leaves it with the agent, with the evidence');
});

test('learning: no page answer from a page never left, from a stale layout, or from an id drawn twice without rows', () => {
  const answer = (opts) => byQ(finalAnswers(leftQuote(0, opts)).get('q0'), '3C4');
  assert.equal(answer({ leave: false }).value, undefined, 'the agent never left the page');
  const changed = answer({ change: 'Yes' });
  assert.deepEqual([changed.value, changed.source, changed.pageLeft], ['Yes', 'agent', undefined], 'the change after the layout wins');
  assert.equal(answer({ rows: 2 }).value, undefined, 'two rows of one id: which one is not known');
  // One agent who changed it to another answer: not a page answer to keep.
  const events = [...Array.from({ length: 5 }, (_, i) => leftQuote(i)).flat(), ...leftQuote(5, { change: 'Yes' })];
  assert.equal(learn(events, { carriers: noRules, minIntakes: 5 }).suggestions.pageAnswer.length, 0);
});

test('learning: questions without an id (AmWINS) get no page answers', () => {
  const events = Array.from({ length: 5 }, (_, i) => leftQuote(i, { carrier: 'amwins', q: null, page: '/application/businessauto' })).flat();
  for (const m of finalAnswers(events).values()) for (const a of m.values()) assert.equal(a.pageLeft, undefined);
});

// Codex on PR #51: what proves the page's answer stood when the agent left the page.
test('learning: a page answer needs this tab\'s own visit, the agent\'s departure, and no AI choice', () => {
  const base = leftQuote(0);
  const value = (events) => byQ(finalAnswers(events).get('q0'), '3C4')?.value;
  const withView = (events, view) => events.map((e) => (e.carrier ? { ...e, view } : e));
  assert.equal(value(withView(base, 't1')), 'No', 'one tab: as before');
  // Tab 2 drew the page last; tab 1 left it, without a layout of its own.
  const twoTabs = withView(base, 't1').map((e) => (e.type === 'page_layout' ? { ...e, view: 't2' } : e));
  assert.equal(value(twoTabs), undefined, "another tab's layout says nothing");
  // The extension's fill clicked Continue.
  const advanced = [...base.slice(0, 3), { id: 'run', t: at(3), session: 'q0', carrier: 'progressive', type: 'fill_run', page: 'MoreAboutBusiness', advanced: 'Continue' }, ...base.slice(3)];
  assert.equal(value(advanced), undefined, 'not the agent leaving');
  // An AI choice the agent accepted (the recorder is paused, so no change event).
  const ai = [...base.slice(0, 3), { id: 'ai', t: at(3), session: 'q0', carrier: 'progressive', type: 'ai_decision', page: 'MoreAboutBusiness', q: '3C4', label: 'Does the customer need a certificate of insurance?', decision: 'accepted', choice: 'No' }, ...base.slice(3)];
  assert.equal(value(ai), undefined, 'an AI answer, not the page default');
  // Back on the page (no new layout: same questions), then left again: that visit is unknown.
  const back = [...base,
    { id: 'back', t: at(5), session: 'q0', carrier: 'progressive', type: 'page_view', page: 'MoreAboutBusiness', from: 'CoveragesRates' },
    { id: 'out', t: at(6), session: 'q0', carrier: 'progressive', type: 'page_view', page: 'CoveragesRates', from: 'MoreAboutBusiness' }];
  assert.equal(value(back), undefined, 'the earlier layout may not show what the page held later');
  // A -Reload of the same page keeps its layout.
  const reload = [...base.slice(0, 3), { id: 'rl', t: at(3), session: 'q0', carrier: 'progressive', type: 'page_view', page: 'MoreAboutBusiness-Reload', from: 'MoreAboutBusiness' }, ...base.slice(3)];
  assert.equal(value(reload), 'No');
});

test('learning: a question a current rule maps gets no page-answer suggestion', () => {
  const events = Array.from({ length: 5 }, (_, i) => leftQuote(i)).flat();
  const mapped = [{ id: 'progressive', useGenericRules: false, rules: [{ page: 'MoreAboutBusiness', ask: 'Does the customer need a certificate of insurance?', kind: 'bool', value: () => false }] }];
  assert.equal(learn(events, { carriers: mapped, minIntakes: 5 }).suggestions.pageAnswer.length, 0);
});

// Codex on PR #51: a helper that navigates (the bill plan) moves on too, and the fill that clicked is
// often logged after the move (seconds later).
test('learning: no page answer when the extension clicked on the page during that visit', () => {
  const base = leftQuote(0);
  const value = (events) => byQ(finalAnswers(events).get('q0'), '3C4')?.value;
  const run = (n, extra) => ({ id: `run${n}`, t: at(n), session: 'q0', carrier: 'progressive', type: 'fill_run', page: 'MoreAboutBusiness', advanced: null, clicked: [], ...extra });
  const arrive = { id: 'arr', t: at(0.5), session: 'q0', carrier: 'progressive', type: 'page_view', page: 'MoreAboutBusiness', from: 'Start' };
  const visit = [base[0], arrive, ...base.slice(1)];
  assert.equal(value(visit), 'No', 'the agent left');
  assert.equal(value([...visit.slice(0, 4), run(3, { clicked: ['billPlan'] }), ...visit.slice(4)]), undefined, 'a helper that navigates');
  assert.equal(value([...visit, run(10, { advanced: 'Continue' })]), undefined, 'Continue logged after the move');
  assert.equal(value([...visit, run(200, { advanced: 'Continue' })]), 'No', 'a click well after the departure is another visit\'s');
  assert.equal(value([base[0], run(0.2, { clicked: ['addVehicle'] }), arrive, ...base.slice(1)]), 'No', 'a click before this visit');
});

// Codex on PR #53: a quote on the local test page logs its intake without a carrier; the whole quote
// goes, unless it also worked on a carrier. A PDF never taken to a carrier is no quote.
test('events: a test-page quote goes whole, a mixed one keeps its carrier work, an intake alone is no quote', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-test-sessions-'));
  fs.mkdirSync(path.join(dir, 'events'));
  const e = (id, session, type, carrier) => JSON.stringify({ id, t: `2026-10-02T15:00:0${id.length % 10}Z`, session, type, ...(carrier ? { carrier } : {}) });
  fs.writeFileSync(path.join(dir, 'events', '2026-10-02.jsonl'), [
    e('t1', 'test-only', 'intake_loaded'), e('t2', 'test-only', 'warning_checked'), e('t3', 'test-only', 'fill_run', 'test'),
    e('m1', 'mixed', 'intake_loaded'), e('m2', 'mixed', 'fill_run', 'test'), e('m3', 'mixed', 'fill_run', 'progressive'),
    e('i1', 'intake-only', 'intake_loaded'), e('i2', 'intake-only', 'intake_edit'),
  ].join('\n'));
  const loaded = loadEvents([dir]);
  assert.deepEqual(loaded.map((x) => x.id).sort(), ['i1', 'i2', 'm1', 'm3']);
  assert.deepEqual([...quoteSessions(loaded)], ['mixed'], 'an intake never taken to a carrier is loaded, but no quote');
});

// The review's Speed and AI tables split a question at Progressive's renumbering (91 of 304 rows).
test('the review names one question once, whatever its number', () => {
  const layout = (session, q, ref) => ({ id: `l${session}`, t: at(1), session, carrier: 'progressive', type: 'page_layout', page: 'AddVehicle', context: {}, fields: [{ q, ref, kind: 'radio', label: 'Is this vehicle used for hire?' }] });
  const fill = (session, q, key) => ({ id: `f${session}`, t: at(2), session, carrier: 'progressive', type: 'fill_field', page: 'AddVehicle', q, key, label: 'Is this vehicle used for hire?', result: 'filled' });
  const events = [layout('old', '2C1A', null), fill('old', '2C1A', '2C1A'), layout('new', '3F07', 'RiskInput.ForHire'), fill('new', '3F07', 'ref:RiskInput.ForHire')];
  const key = questionOf(events);
  assert.equal(key(events[1]), key(events[3]));
  assert.equal(key({ carrier: 'amwins', page: '/application/businessauto', label: 'Gender' }), 'amwins|/application/businessauto|Gender', 'without an id: page and text, as before');
});

// Audit 2026-10-08 (finding 7): a one-address application's steps share a page, so two steps' rows
// reading the same merged, and the recorder's names for the page's own controls ("Browse", "1 of 1"
// in the 2026-10-06 review) came out as candidates. An event that names its step (PR 4's `step`)
// keeps the steps apart; chrome and empty labels are no candidates.
test('learning: an AmWINS event with a step is grouped by page, step and label; chrome labels are no candidates', () => {
  const key = questionOf([]);
  const gender = { carrier: 'amwins', page: '/application/businessauto', label: 'Gender' };
  assert.equal(key({ ...gender, step: 'Drivers' }), 'amwins|/application/businessauto › Drivers|Gender', 'as built layouts name the step');
  assert.notEqual(key({ ...gender, step: 'Drivers' }), key({ ...gender, step: 'Vehicles' }), 'two steps, two questions');
  assert.equal(key(gender), 'amwins|/application/businessauto|Gender', 'without a step: as before');
  const events = [];
  for (let i = 0; i < 5; i++) {
    const e = (label, to, step) => events.push({ id: `${i}-${label}`, t: `2026-10-06T10:0${i}:00Z`, session: `s${i}`, carrier: 'amwins', type: 'field_change', page: '/application/businessauto', step, label, kind: 'select', by: 'agent', to });
    e('Browse', 'chosen', 'Insured Info');
    e('1 of 1', '1', 'Drivers');
    e('Delete Coverage', 'yes', 'Coverage');
    e('', 'Yes', 'Vehicles');
    e('Hired auto?', 'No', 'Coverage');
  }
  const { questions, suggestions } = learn(events, { carriers: noRules, minIntakes: 5 });
  assert.equal(questions, 5, 'every answer is still an answer');
  assert.deepEqual(suggestions.standard.map((s) => [s.label, s.step, s.answer]), [['Hired auto?', 'Coverage', 'No']], 'only the question is a candidate, with its step');
  assert.equal(suggestions.standard[0].rule, undefined, 'a possible standard: a decision, no rule');
});

// Codex on PR #61: a label rule has no step, so two steps' questions reading the same would get one
// selector and pasting both could fill one step with the other's answer: no ready rule, the steps named.
test('learning: same-label AmWINS questions on two steps get no ready-to-paste rule', () => {
  const events = [];
  for (let i = 0; i < 5; i++) {
    const e = (label, path, step) => events.push({ id: `${i}-${step}-${label}`, t: `2026-10-06T10:0${i}:00Z`, session: `s${i}`, carrier: 'amwins', type: 'field_change', page: '/application/businessauto', step, label, kind: 'text', by: 'agent', change: 'entered', matchesIntake: [path] });
    e('Garaging city', 'garaging.city', 'Coverage');
    e('Garaging city', 'mailing.city', 'Vehicles');
    e('Owner city', 'owner.city', 'Vehicles');
  }
  const { suggestions } = learn(events, { carriers: noRules, minIntakes: 5 });
  const hired = suggestions.mapping.filter((s) => s.label === 'Garaging city');
  assert.deepEqual(hired.map((s) => [s.step, s.path]).sort(), [['Coverage', 'garaging.city'], ['Vehicles', 'mailing.city']], 'both steps are still suggestions');
  for (const s of hired) {
    assert.equal(s.rule, null, 'no ready rule: its label selector would match both steps');
    assert.match(s.manualRule, /steps (Coverage, Vehicles|Vehicles, Coverage)/, 'the steps are named');
  }
  const other = suggestions.mapping.find((s) => s.label === 'Owner city');
  assert.match(other.rule, /^\{ label: 'owner city'/, 'a label on one step keeps its ready rule');
});

test('learning: one observation on a sibling step suppresses a qualifying label rule', () => {
  for (const kind of ['select', 'text']) {
    const events = Array.from({ length: 5 }, (_, i) => ({
      id: `coverage-${i}`, session: `s${i}`, carrier: 'amwins', type: 'field_change',
      page: '/application/businessauto', step: 'Coverage', label: 'Hired auto?', kind, by: 'agent',
      ...(kind === 'select' ? { to: 'No' } : { matchesIntake: ['coverage.hiredAuto'] }),
    }));
    events.push({ ...events[0], id: 'vehicle', session: 'other', step: 'Vehicles', label: 'Hired auto', to: 'Yes', matchesIntake: [] });
    const { suggestions } = learn(events, { carriers: noRules, minIntakes: 5 });
    const list = kind === 'select' ? suggestions.standard : suggestions.mapping;
    assert.equal(list.length, 1, 'only Coverage meets the support threshold');
    if (kind === 'select') {
      assert.equal(list[0].rule, undefined, 'a possible standard has no rule to make ambiguous');
      continue;
    }
    assert.equal(list[0].rule, null, 'even a low-support sibling makes the label selector ambiguous');
    assert.match(list[0].manualRule, /steps Coverage, Vehicles/);
  }
});

// Codex on PR #56: two questions reading the same are two rows, each named by what tells them apart.
test('the review names two questions reading the same apart', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'events'));
  const row = (id, key) => ({ id, t: at(1), session: 's', carrier: 'progressive', type: 'fill_field', page: 'BusinessOwnerInfo', q: id, key, label: 'City', result: 'filled', timing: { ms: 10, settleMs: 0, ajax: 0, revealed: 0, removed: 0, changed: 0 } });
  // Audit 2026-10-08 (finding 7): an agent's change to an autofilled field is a correction only when
  // the value differs; re-entering the same value (446 of 502 such changes) is counted apart.
  const change = (id, vsAutofill) => ({ id, t: at(2), session: 's', carrier: 'progressive', type: 'field_change', page: 'BusinessOwnerInfo', q: '284', key: 'ref:PrimaryBusinessAddressInput.City', label: 'City', kind: 'text', by: 'agent', autofilled: 'garaging.city', change: 'edited', vsAutofill });
  // Codex on PR #61: a change is only logged when the value moved, so 'same' from another value is
  // the autofilled answer put back (after a carrier overwrite), not a re-entry.
  const changes = [{ ...change('c1', 'same'), change: 'entered' }, change('c2', 'same'), { ...change('c8', 'same'), kind: 'select', change: undefined, from: '$500K', to: '$1M' }, { ...change('c9', 'same'), kind: 'select', change: undefined, from: null, to: '$1M' }, change('c3', 'different'), change('c4', 'format'), change('c5', 'cleared'), { ...change('c6', 'different'), by: 'page' }, { ...change('c7', 'different'), autofilled: undefined }];
  fs.writeFileSync(path.join(dir, 'events', '2026-10-05.jsonl'), [row('284', 'ref:PrimaryBusinessAddressInput.City'), row('2B0', 'ref:BusinessOwnerHomeAddressInput.City'), ...changes].map((e) => JSON.stringify(e)).join('\n'));
  const out = path.join(dir, 'review.md');
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/review.mjs', import.meta.url)), dir, '--all', '--out', out], { stdio: 'ignore' });
  const md = fs.readFileSync(out, 'utf8');
  assert.match(md, /progressive BusinessOwnerInfo "City" `PrimaryBusinessAddressInput\.City`/);
  assert.match(md, /progressive BusinessOwnerInfo "City" `BusinessOwnerHomeAddressInput\.City`/);
  assert.match(md, /\| Autofilled answers the agent corrected \(another value or cleared\) · reformatted \| 1 · 1 \|/, 'different, format and cleared by the agent on an autofilled field: one answer corrected (W46-07)');
  assert.match(md, /\| Autofilled answers the agent put back after they changed \(a carrier overwrite, or the agent's own edit\) \| 2 \|/, 'an edited text box and a select from another answer');
  assert.match(md, /\| Autofilled answers the agent re-entered unchanged \(from an empty field; not corrections\) \| 2 \|/, 'a text box entered and a select from nothing');
});

// Audit 2026-10-19: review.mjs ran transitions.mjs, captures.mjs and build-layouts.mjs in the
// repository, so the review run above replaced the day's real transitions and captures reports
// (and generated layouts) on every npm test in the main checkout.
test('a review written elsewhere (--out) writes nothing into the repository\'s reviews/ or captures/', async (t) => {
  const { execFileSync, spawnSync } = await import('node:child_process');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const script = (name) => path.join(root, 'scripts', name);
  // What no real report holds: this test's layout key and capture scenario. Checked by content, not
  // by modification time, so another run writing the day's reports meanwhile doesn't fail it.
  const context = { state: 'ZZ', businessClass: 'Review Out Test', vehicleTypes: ['Van'], trailers: false };
  const key = layoutKey('progressive', context);
  const marker = /review[- ]out[- ]test/i;
  // Reports found by name, not by today's date: a run across UTC midnight writes the next day's.
  const reports = (folder, name) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => new RegExp(`^${name}-\\d{4}-\\d{2}-\\d{2}\\.md$`).test(f)).map((f) => path.join(folder, f)) : []);
  const inRepo = () => [
    ...['transitions', 'captures'].flatMap((name) => reports(path.join(root, 'reviews'), name)).filter((f) => marker.test(fs.readFileSync(f, 'utf8'))),
    ...[path.join(root, 'captures', 'progressive', 'generated', `${key}.json`)].filter((f) => fs.existsSync(f)),
  ];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Two quotes of a page, a question in only one: the layout's key heads the transitions report.
  const distance = { q: '2B9D', kind: 'select', label: 'Farthest distance', options: ['50 miles'] };
  const forHire = { q: '2C1A', kind: 'radio', label: 'For hire?', options: ['Yes', 'No'] };
  const layout = (n, fields) => ({ id: `l${n}`, t: at(n), session: `s${n}`, carrier: 'progressive', type: 'page_layout', page: 'MoreAboutBusiness', context, fields });
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, '2026-10-05.jsonl'), [layout(1, [distance, forHire]), layout(2, [distance])].map((e) => JSON.stringify(e)).join('\n'));
  const out = path.join(dir, 'out');
  execFileSync(process.execPath, [script('review.mjs'), data, '--all', '--out', path.join(out, 'review.md')], { stdio: 'ignore' });
  assert.deepEqual(inRepo(), [], 'nothing of this run in the repository (delete a stray file an older build left)');
  // They went next to the review instead.
  const [transitions] = reports(out, 'transitions');
  assert.ok(transitions, 'the transitions report next to the review');
  assert.match(fs.readFileSync(transitions, 'utf8'), marker);
  assert.ok(fs.existsSync(path.join(out, 'captures', 'progressive', 'generated', `${key}.json`)), 'the generated layout next to the review');
  if (fs.existsSync(path.join(root, 'layouts'))) assert.equal(reports(out, 'captures').length, 1, 'the captures report next to the review');
  // The scripts on their own (the review runs them from the repository).
  const layouts = path.join(dir, 'layouts');
  fs.mkdirSync(layouts);
  fs.writeFileSync(path.join(layouts, 'capture-progressive-review-out-test-q1-001-MoreAboutBusiness.json'), JSON.stringify({ kind: 'page-capture', version: 2, carrier: 'progressive', scenario: 'Review Out Test', quote: 'q1', n: 1, page: 'MoreAboutBusiness', capturedAt: at(1), frames: [{ isTopFrame: true, controls: [distance] }] }));
  execFileSync(process.execPath, [script('transitions.mjs'), data, '--out', path.join(dir, 'transitions.md')], { cwd: root, stdio: 'ignore' });
  execFileSync(process.execPath, [script('captures.mjs'), layouts, '--out', path.join(dir, 'captures.md')], { cwd: root, stdio: 'ignore' });
  assert.match(fs.readFileSync(path.join(dir, 'transitions.md'), 'utf8'), marker);
  assert.match(fs.readFileSync(path.join(dir, 'captures.md'), 'utf8'), marker);
  assert.deepEqual(inRepo(), [], 'transitions.mjs and captures.mjs with --out write only there');
  // An --out without a file name is refused, not written to a file named after the next flag.
  for (const name of ['transitions.mjs', 'captures.mjs']) {
    const r = spawnSync(process.execPath, [script(name), data, '--out', '--all'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 1, `${name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /--out needs a value/);
    assert.ok(!fs.existsSync(path.join(dir, '--all')), `${name} wrote a file named --all`);
  }
});

// Audit 2026-10-19: the review read only <repository>/reviews/test-intakes.txt, which a git
// worktree doesn't have, and then counted the maintainer's test quotes as agents' work silently.
test('the review leaves out the quotes --tests lists, and says when it has no test-run list', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const review = (...args) => spawnSync(process.execPath, [path.join(root, 'scripts', 'review.mjs'), ...args], { encoding: 'utf8' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Four quotes: one listed as a test, one marked as a test in the panel, one of a committed
  // fixture PDF (a test wherever the review runs), one an agent's.
  const quote = (session, intakeId, x = {}) => [
    { id: `${session}1`, t: at(1), session, type: 'intake_loaded', state: 'VA', intakeId, ...x },
    { id: `${session}2`, t: at(2), session, carrier: 'progressive', type: 'page_view', page: 'AddVehicle' },
  ];
  const fixture = createHash('sha256').update(fs.readFileSync(path.join(root, 'test', 'fixtures', 'sample-intake.pdf'))).digest('hex');
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, '2026-10-05.jsonl'), [...quote('a', 'aaaaaaaa0001'), ...quote('b', 'bbbbbbbb0002', { test: true }), ...quote('f', fixture), ...quote('c', 'cccccccc0003')].map((e) => JSON.stringify(e)).join('\n'));
  const list = path.join(dir, 'tests.txt');
  fs.writeFileSync(list, '# the maintainer\'s test intake\naaaaaaaa\n');

  const listed = review(data, '--all', '--tests', list, '--out', path.join(dir, 'listed.md'));
  assert.equal(listed.status, 0, listed.stderr);
  const md = fs.readFileSync(path.join(dir, 'listed.md'), 'utf8');
  assert.match(md, /\| Quotes started \| 1 \(VA 1\) · 3 test run\(s\) left out \|/, 'the listed, the marked and the fixture quote left out');
  assert.doesNotMatch(`${listed.stderr}${md}`, /No test-run list/);

  const unlisted = review(data, '--all', '--out', path.join(dir, 'unlisted.md'));
  assert.equal(unlisted.status, 0, unlisted.stderr);
  const plain = fs.readFileSync(path.join(dir, 'unlisted.md'), 'utf8');
  if (fs.existsSync(path.join(root, 'reviews', 'test-intakes.txt'))) {
    assert.doesNotMatch(`${unlisted.stderr}${plain}`, /No test-run list/, 'the repository\'s list was found');
  } else {
    const warning = /No test-run list: the maintainer's test quotes are counted as agents' work \(fixture intakes and intakes marked as a test are still left out\)/;
    assert.match(unlisted.stderr, new RegExp(`Warning: ${warning.source}`));
    assert.match(plain, new RegExp(`\\*\\*${warning.source}`));
    assert.match(plain, /\| Quotes started \| 2 \(VA 2\) · 2 test run\(s\) left out \|/, 'the marked and the fixture quote still left out');
  }

  // Checked as weekly-signals checks it.
  const short = path.join(dir, 'short.txt');
  fs.writeFileSync(short, 'abc\n');
  for (const bad of [['--tests'], ['--tests', '--all'], ['--tests', path.join(dir, 'missing.txt')], ['--tests', short]]) {
    const r = review(data, '--out', path.join(dir, 'bad.md'), ...bad);
    assert.equal(r.status, 1, `${bad.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /needs a value|no such file|at least 8 hex/);
  }
  assert.ok(!fs.existsSync(path.join(dir, 'bad.md')), 'no review written from a bad list');
});

// Codex on PR #56: two controls reading the same at once (Rates' cargo section and cargo row) stay two
// questions, even when only one has a data-model name; and a text two questions share names neither.
test('identity: controls drawn together stay apart; a shared text falls back to the id', () => {
  const layout = (session, fields) => ({ id: `l${session}`, t: at(1), session, carrier: 'progressive', type: 'page_layout', page: 'CoveragesRates', context: {}, fields });
  const cargo = { kind: 'select', label: 'Motor Trucking Cargo', options: ['$100K'] };
  const events = [layout('a', [{ ...cargo, q: '216F', ref: 'CargoInput.Section' }, { ...cargo, q: '2150' }])];
  const key = questionOf(events);
  const section = key({ session: 'a', carrier: 'progressive', page: 'CoveragesRates', q: '216F', label: 'Motor Trucking Cargo', key: 'ref:CargoInput.Section' });
  const row = key({ session: 'a', carrier: 'progressive', page: 'CoveragesRates', q: '2150', label: 'Motor Trucking Cargo', key: '2150' });
  assert.notEqual(section, row);
  // An AI decision in a quote without a layout of the page: the text names two questions there.
  const two = [layout('b', [{ ...cargo, q: '216F', ref: 'CargoInput.Section' }, { ...cargo, q: '2150', ref: 'CargoInput.Row' }])];
  const ai = (q) => questionOf(two)({ session: 'no-layout', carrier: 'progressive', page: 'CoveragesRates', q, label: 'Motor Trucking Cargo', type: 'ai_decision' });
  assert.notEqual(ai('216F'), ai('2150'), 'not one question for both');
  assert.equal(questionOf(two)({ session: 'no-layout', carrier: 'progressive', page: 'CoveragesRates', q: '3AA', label: 'A text only one question reads', type: 'ai_decision' }),
    'progressive|CoveragesRates|text:a text only one question reads', 'a text no other question shares: still by its text');
});

// agent defaults: corrections of an answer the agent's own default filled are the agent overriding
// themselves, never a reason to review TNI's rule.
test('learning never suggests reviewing a rule for corrections of the agent\'s own default', () => {
  const events = week(10).map((e) => (e.type === 'fill_field' && e.q === '2B9D' ? { ...e, source: 'agent-default' } : e));
  const { suggestions } = learn(events, { carriers: CARRIERS, minIntakes: 5 });
  assert.ok(!suggestions.review.some((s) => s.q === '2B9D'));
  // The same corrections of a TNI standard still are.
  const standard = week(10).map((e) => (e.type === 'fill_field' && e.q === '2B9D' ? { ...e, source: 'standard' } : e));
  assert.equal(learn(standard, { carriers: CARRIERS, minIntakes: 5 }).suggestions.review.find((s) => s.q === '2B9D').corrected, 6);
});

// Audit 2026-11-07 LEARN-01: GEICO's questions have no id; their key names them (`ref:<name>`). The
// learner groups them by it on their step and finds today's rule by that name, and a rule that kept
// the page's answer (or had no intake value) still matched: no suggestion for a rule that exists.
test('learning: a GEICO question its rule claims by name, or whose rule kept the page\'s answer, gets no suggestion', () => {
  const events = [];
  for (let i = 0; i < 5; i++) {
    const base = { session: `g${i}`, intakeId: `pdf${i}`, carrier: 'geico', page: '/quote', view: 't1' };
    const e = (x) => events.push({ id: `${i}-${events.length}`, t: `2026-10-06T10:0${i}:${String(events.length % 60).padStart(2, '0')}Z`, ...base, ...x });
    e({ type: 'intake_loaded', carrier: undefined, state: 'TX', businessClass: 'Expediter' });
    // The business ZIP: GEICO's own ZIP already there, the rule kept it; the page re-sets it and
    // the agent types the intake's.
    e({ type: 'fill_field', step: 'Business & Owner Info', q: null, key: 'ref:GiveZip', label: '5-Digit ZIP Code', controlKind: 'text', result: 'kept', path: 'garaging.zip' });
    e({ type: 'field_change', step: 'Business & Owner Info', q: null, key: 'ref:GiveZip', label: '5-Digit ZIP Code', kind: 'text', by: 'page', change: 'edited', matchesIntake: ['garaging.zip'] });
    e({ type: 'field_change', step: 'Business & Owner Info', q: null, key: 'ref:GiveZip', label: '5-Digit ZIP Code', kind: 'text', by: 'agent', change: 'edited', matchesIntake: ['garaging.zip'] });
    // TNI's standard (No), answered by the agent before any fill reached it: claimed by its name.
    e({ type: 'field_change', step: 'Quote & Coverages', q: null, key: 'ref:GiveHasContractForBlanketAiEndorsement', label: 'Does the customer have a contract that requires a blanket additional insured endorsement?', kind: 'radio', by: 'agent', to: 'No' });
    // A question no rule knows: still a candidate.
    e({ type: 'field_change', step: 'Quote & Coverages', q: null, key: 'ref:GiveBrandNewQuestion', label: 'A question GEICO just added?', kind: 'radio', by: 'agent', to: 'No' });
  }
  const { suggestions } = learn(events, { carriers: CARRIERS, minIntakes: 5 });
  const all = Object.values(suggestions).flat();
  assert.deepEqual(all.filter((s) => s.carrier === 'geico').map((s) => [s.field, s.answer]), [['GiveBrandNewQuestion', 'No']], 'only the new question');
  assert.equal(suggestions.standard[0].step, 'Quote & Coverages');
  assert.equal(suggestions.standard[0].field, 'GiveBrandNewQuestion', 'named by its data-model name');
  assert.equal(questionOf([])({ carrier: 'geico', page: '/quote', step: 'Vehicles', q: null, key: 'ref:GiveZip', label: '5-Digit ZIP Code' }), 'geico|/quote › Vehicles|ref:GiveZip', 'by name on its step');
  // An AmWINS question whose rule had no intake value (noData) is mapped too.
  const amwins = [];
  for (let i = 0; i < 5; i++) {
    const base = { session: `a${i}`, intakeId: `apdf${i}`, carrier: 'amwins', page: '/application/businessauto', step: 'Underwriting', label: 'Disclosure Details' };
    amwins.push({ id: `a${i}-1`, t: `2026-10-06T11:0${i}:00Z`, ...base, type: 'fill_field', q: null, key: 'disclosure', controlKind: 'select', result: 'noData' });
    amwins.push({ id: `a${i}-2`, t: `2026-10-06T11:0${i}:01Z`, ...base, type: 'field_change', q: null, key: 'disclosure', kind: 'select', by: 'agent', to: 'None' });
  }
  assert.equal(Object.values(learn(amwins, { carriers: noRules, minIntakes: 5 }).suggestions).flat().length, 0);
});

// Audit 2026-11-07 LEARN-03: a TNI standard is only one TNI records (AGENTS.md). The learner never
// proposes one for an attestation or a client fact, never counts the page's own cascade as agents'
// answers, never merges coverage rows under their redacted vehicle, and a possible standard is a
// question for the maintainer, never a rule line (maintainer, 2026-11-07).
test('learning: no standard for attestations, client facts or the page\'s cascades; a possible standard is a decision', () => {
  const events = [];
  for (let i = 0; i < 5; i++) {
    const base = { session: `s${i}`, intakeId: `pdf${i}`, carrier: 'amwins', page: '/application/businessauto', type: 'field_change', q: null };
    const e = (x) => events.push({ id: `${i}-${events.length}`, t: at(events.length), ...base, ...x });
    e({ step: 'Drivers', key: 'emancipation', label: 'I agree to having proof of emancipation and will provide it', kind: 'checkbox', by: 'agent', to: 'unchecked' });
    e({ step: 'Underwriting', key: 'fedLiab', label: 'Federal Liability (includes MCS-90)', kind: 'checkbox', by: 'agent', to: 'unchecked' });
    e({ step: 'Coverage', key: 'hired', label: 'Hired auto?', kind: 'select', by: 'agent', to: 'No' });
    // Words an attestation uses, in questions that attest nothing (Claude review on PR #372).
    e({ step: 'Coverage', key: 'decl', label: 'Mail the declarations page?', kind: 'select', by: 'agent', to: 'No' });
    e({ step: 'Coverage', key: 'auth', label: 'Prior authorization on file?', kind: 'select', by: 'agent', to: 'No' });
    // GEICO's per-vehicle coverages, each labelled by its (redacted) vehicle, set by the page.
    for (const cov of ['COLL', 'COMP']) e({ carrier: 'geico', page: '/quote', step: 'Quote & Coverages', key: `cov:${cov}#1`, label: '[client]', kind: 'select', by: 'page', to: 'Not Included' });
    e({ carrier: 'geico', page: '/quote', step: 'Quote & Coverages', key: 'Id_x', label: '[client] [client]', kind: 'select', by: 'agent', to: 'Yes' });
  }
  const { suggestions } = learn(events, { carriers: noRules, minIntakes: 5 });
  assert.deepEqual(suggestions.standard.map((s) => s.label).sort(), ['Hired auto?', 'Mail the declarations page?', 'Prior authorization on file?'], 'only the questions that can be TNI\'s');
  assert.deepEqual(suggestions.byState, []);
  assert.deepEqual(suggestions.agent.map((s) => [s.label, s.why]).sort(), [['Federal Liability (includes MCS-90)', 'fact'], ['I agree to having proof of emancipation and will provide it', 'attestation']]);
  assert.match(suggestions.agent.find((s) => s.why === 'attestation').rule, /source: 'attestation', note: /);
  assert.match(suggestions.agent.find((s) => s.why === 'fact').rule, /source: 'fact', note: /);
  assert.deepEqual(suggestions.pageSets.map((s) => [s.coverage, s.answer, s.rule]), [['COLL', 'Not Included', undefined], ['COMP', 'Not Included', undefined]], 'two coverages, the page\'s own answer, no rule');
  // A possible standard: its evidence and the decision, never a line to paste.
  for (const std of suggestions.standard) {
    assert.equal(std.rule, undefined);
    assert.match(std.decide, /TNI's standard here\? If so, record it in TNI's rulebook/);
  }
});

// Audit 2026-11-07 LEARN-05: a rule review counts the answers the current rules filled (the fill
// run's `rules` fingerprint), so a rule fixed since stops showing; and a cleared value is a
// correction, as the review and the signals report count one.
test('learning reviews a rule by the corrections of the current rules only, cleared values included', () => {
  // Ten quotes filled with the old rules (2B9D corrected in 6), then five with the fixed ones, accepted.
  const runs = (events, rules, offset) => events.flatMap((e) => (e.type === 'intake_loaded'
    ? [e, { id: `${e.session}-run`, t: e.t, session: e.session, carrier: 'progressive', page: 'AddVehicle', type: 'fill_run', run: `r-${e.session}`, rules }]
    : [e.type === 'fill_field' ? { ...e, run: `r-${e.session}` } : e])).map((e) => ({ ...e, session: `${offset}${e.session}`, ...(e.run ? { run: `${offset}${e.run}` } : {}),
    t: new Date(Date.parse(e.t) + offset.length * 86_400_000).toISOString() }));
  const old = runs(week(10), 'aaaaaaaaaaaa', '');
  const fixed = runs(week(5).filter((e) => !(e.type === 'field_change' && e.q === '2B9D')), 'bbbbbbbbbbbb', 'n');
  const events = [...old, ...fixed];
  const review = (opts) => learn(events, { carriers: CARRIERS, minIntakes: 5, ...opts }).suggestions.review.find((s) => s.q === '2B9D');
  assert.equal(learn(events, { carriers: CARRIERS }).rules, 'bbbbbbbbbbbb', 'the newest fills\' rules');
  assert.equal(review(), undefined, 'fixed: no correction under today\'s rules');
  assert.deepEqual([review({ rules: 'aaaaaaaaaaaa' }).corrected, review({ rules: 'aaaaaaaaaaaa' }).filled, review({ rules: 'aaaaaaaaaaaa' }).otherRules], [6, 10, { filled: 5, corrected: 0 }]);
  assert.equal(review({ rules: null }).filled, 15, 'null: every build');
  // A fill whose run the log doesn't hold: its rules aren't known, never "other rules" (CodeRabbit on PR #373).
  const unknown = [...events, ...runs(week(1), 'aaaaaaaaaaaa', 'u').filter((e) => e.type !== 'fill_run')];
  const withUnknown = learn(unknown, { carriers: CARRIERS, minIntakes: 5, rules: 'aaaaaaaaaaaa' }).suggestions.review.find((s) => s.q === '2B9D');
  assert.deepEqual([withUnknown.otherRules, withUnknown.unknownRules], [{ filled: 5, corrected: 0 }, { filled: 1, corrected: 1 }]);
  // The newest fill by time, whatever its offset: 22:00Z is before 23:30Z.
  const at2 = (t, rules) => ({ id: rules, t, type: 'fill_run', carrier: 'progressive', page: 'AddVehicle', rules });
  assert.equal(learn([at2('2026-10-06T00:00:00+02:00', 'xxxxxxxxxxxx'), at2('2026-10-05T23:30:00Z', 'yyyyyyyyyyyy')]).rules, 'yyyyyyyyyyyy');
  // A cleared text box the fill had typed is a correction.
  const cleared = [];
  for (let i = 0; i < 5; i++) {
    const base = { session: `c${i}`, carrier: 'progressive', page: 'AddVehicle', q: '2C77', label: 'Garaging county' };
    cleared.push({ id: `c${i}a`, t: at(i * 2), ...base, type: 'fill_field', controlKind: 'text', result: 'filled', path: 'garaging.county' });
    cleared.push({ id: `c${i}b`, t: at(i * 2 + 1), ...base, type: 'field_change', kind: 'text', by: 'agent', autofilled: 'garaging.county', change: 'cleared', vsAutofill: 'cleared' });
  }
  const r = learn(cleared, { carriers: noRules, minIntakes: 5 }).suggestions.review[0];
  assert.deepEqual([r?.corrected, r?.changes[0].value], [5, 'cleared the value']);
});

// Audit 2026-11-07 LEARN-02: a test run's answers were chosen on purpose, so they add no support to
// a suggestion, as every other report leaves them out (readTestList, testSessionsOf).
test('learning leaves test runs out: a test-only intake PDF adds no support', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const { testSessionsOf } = await import('../scripts/lib/signals.mjs');
  // Five quotes of five PDFs answer "Trailer interchange?" No; the fifth is the maintainer's test.
  const events = week(5).map((e) => (e.type === 'intake_loaded' && e.session === 's4' ? { ...e, intakeId: 'aaaaaaaa0001' } : e));
  const standardOf = (r) => r.suggestions.standard.find((s) => s.q === '9A01');
  assert.equal(standardOf(learn(events, { carriers: CARRIERS, minIntakes: 5 })).intakes, 5, 'with the test run: five PDFs');
  const left = learn(events, { carriers: CARRIERS, minIntakes: 5, excludeSessions: testSessionsOf(events, ['aaaaaaaa']) });
  assert.equal(standardOf(left), undefined, 'four agents\' PDFs: below the threshold');
  assert.deepEqual([left.quotes, left.testRunsLeftOut], [4, 1]);
  // The report, as the review runs it: with the review's --tests list.
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-learn-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'usage.jsonl');
  fs.writeFileSync(log, events.map((e) => JSON.stringify(e)).join('\n'));
  const list = path.join(dir, 'tests.txt');
  fs.writeFileSync(list, 'aaaaaaaa\n');
  const report = (...args) => spawnSync(process.execPath, [path.join(root, 'scripts', 'learn-rules.mjs'), log, '--json', ...args], { encoding: 'utf8' });
  const listed = report('--tests', list);
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(standardOf(JSON.parse(listed.stdout)), undefined);
  assert.equal(JSON.parse(listed.stdout).testRunsLeftOut, 1);
  assert.equal(report('--tests').status, 1, '--tests needs a value');
  // A slice of the log without the test quote's intake_loaded: its other events name the PDF
  // (CodeRabbit on PR #369).
  const slice = path.join(dir, 'slice.jsonl');
  fs.writeFileSync(slice, events.filter((e) => !(e.session === 's4' && e.type === 'intake_loaded')).map((e) => JSON.stringify(e.session === 's4' ? { ...e, intakeId: 'aaaaaaaa0001' } : e)).join('\n'));
  const sliced = spawnSync(process.execPath, [path.join(root, 'scripts', 'learn-rules.mjs'), slice, '--json', '--tests', list], { encoding: 'utf8' });
  assert.equal(sliced.status, 0, sliced.stderr);
  assert.deepEqual([standardOf(JSON.parse(sliced.stdout)), JSON.parse(sliced.stdout).testRunsLeftOut], [undefined, 1]);
  // The review, run from another folder with the list by a relative path, passes that list on.
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  fs.copyFileSync(log, path.join(data, '2026-10-05.jsonl'));
  const reviewed = spawnSync(process.execPath, [path.join(root, 'scripts', 'review.mjs'), data, '--all', '--tests', 'tests.txt', '--out', path.join(dir, 'review.md')], { encoding: 'utf8', cwd: dir });
  assert.equal(reviewed.status, 0, reviewed.stderr);
  assert.match(fs.readFileSync(path.join(dir, 'review.md'), 'utf8'), /1 test run left out\./);
  // The current rules are the agents' newest: a test run's newer build is never "current".
  const fill = (session, t, rules) => ({ id: `${session}-run`, t, session, type: 'fill_run', carrier: 'progressive', page: 'AddVehicle', run: `${session}-r`, rules });
  const builds = [...events, fill('s0', '2026-10-06T10:00:00Z', 'aaaaaaaaaaaa'), fill('s4', '2026-10-07T10:00:00Z', 'bbbbbbbbbbbb')];
  assert.equal(learn(builds).rules, 'bbbbbbbbbbbb');
  assert.equal(learn(builds, { excludeSessions: testSessionsOf(builds, ['aaaaaaaa']) }).rules, 'aaaaaaaaaaaa');
});

// Audit 2026-11-07 LEARN-04: label hygiene. Page chrome with trailing dots, the carrier's portal
// pages and page markup in an older event's label make no suggestion and split no question.
test('learning: "Browse …", portal pages and labels with markup make no suggestion or second question', () => {
  const events = [];
  for (let i = 0; i < 5; i++) {
    const base = { session: `h${i}`, intakeId: `pdf${i}`, type: 'field_change', q: null, by: 'agent', kind: 'select' };
    const e = (x) => events.push({ id: `${i}-${events.length}`, t: at(events.length), ...base, ...x });
    e({ carrier: 'amwins', page: '/application/businessauto', step: 'Underwriting', key: 'file', label: 'Browse …', kind: 'checkbox', to: 'unchecked' });
    e({ carrier: 'geico', page: '/', key: 'header-search-type', label: 'header-search-type', to: 'Policy' });
    e({ carrier: 'progressive', page: '/home', key: 'search', label: 'Search by', to: 'Name' });
    // One question, logged with and without the page's markup.
    e({ carrier: 'amwins', page: '/application/businessauto', step: 'Drivers', key: 'lic', label: i % 2 ? "<span data-qm-encrypt='true'>[client]</span>'s License State" : "[client]'s License State", to: 'TX' });
    // A Progressive question by its text, its id renumbered and no layout to name it (CodeRabbit on PR #392).
    e({ carrier: 'progressive', page: 'AddDriver', q: `5L0${i}`, key: `5L0${i}`, label: i % 2 ? '<b>License</b> State' : 'License State', to: 'TX' });
  }
  const { suggestions } = learn(events, { carriers: noRules, minIntakes: 5 });
  assert.deepEqual(Object.values(suggestions).flat().map((s) => [s.carrier, s.label]).sort(), [['amwins', "[client]'s License State"], ['progressive', 'License State']]);
  assert.deepEqual(suggestions.standard.map((s) => s.intakes), [5, 5], 'one question each, all five quotes');
});

test('review and learn-rules honor agent: lines in --tests, including earlier quotes on that install, while intake_marked still wins', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-agents-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Five quotes of five PDFs answering "Trailer interchange?" No: s0 sent on the maintainer's
  // install before initials were typed, s1 with the maintainer's initials, s2 on the same install
  // but unmarked as a test in the panel (still counts), and s3/s4 on an agent's computer.
  const meta = {
    s0: { install: 'laptop', agent: null },
    s1: { install: 'laptop', agent: 'AD' },
    s2: { install: 'laptop', agent: 'AD' },
    s3: { install: 'desk', agent: 'JC' },
    s4: { install: 'desk', agent: 'JC' },
  };
  const events = [
    ...week(5).map((e) => ({ ...e, ...meta[e.session] })),
    { id: 's2-unmark', t: at(99), session: 's2', install: 'laptop', agent: 'AD', type: 'intake_marked', test: false },
  ];
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  const log = path.join(data, '2026-10-05.jsonl');
  fs.writeFileSync(log, events.map((e) => JSON.stringify(e)).join('\n'));
  const list = path.join(dir, 'tests.txt');
  fs.writeFileSync(list, 'agent:AD\n');

  const learned = spawnSync(process.execPath, [path.join(root, 'scripts', 'learn-rules.mjs'), log, '--json', '--tests', list], { encoding: 'utf8' });
  assert.equal(learned.status, 0, learned.stderr);
  const result = JSON.parse(learned.stdout);
  assert.deepEqual([result.quotes, result.testRunsLeftOut], [3, 2]);
  assert.equal(result.suggestions.standard.find((x) => x.q === '9A01'), undefined, 'three agents\' PDFs: below the threshold');

  const reviewed = spawnSync(process.execPath, [path.join(root, 'scripts', 'review.mjs'), data, '--all', '--tests', list, '--out', path.join(dir, 'review.md')], { encoding: 'utf8' });
  assert.equal(reviewed.status, 0, reviewed.stderr);
  const md = fs.readFileSync(path.join(dir, 'review.md'), 'utf8');
  assert.match(md, /\| Quotes started \| 3 \(VA 2, MD 1\) · 2 test run\(s\) left out \|/);
  assert.match(md, /2 test runs left out\./, 'learn-rules child run also got the agent: line');
});

// Scout review 2026-12-11: the review summed a `cached` field the panel never logs, so the cached
// share of AI input always read 0.
test('the review counts cached AI input from cachedTokens', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'events'));
  const ask = (id, extra) => ({ id, t: at(1), session: 's', carrier: 'progressive', type: 'ai_suggest', engine: 'decisions', model: 'm', ms: 900, items: 1, suggested: 1, tokensIn: 1000, tokensOut: 50, ...extra });
  fs.writeFileSync(path.join(dir, 'events', '2026-10-05.jsonl'), [ask('a1', { cachedTokens: 600 }), ask('a2', { cachedTokens: 200 }), ask('a3', { cached: 100 })].map((e) => JSON.stringify(e)).join('\n'));
  const out = path.join(dir, 'review.md');
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/review.mjs', import.meta.url)), dir, '--all', '--out', out], { stdio: 'ignore' });
  assert.match(fs.readFileSync(out, 'utf8'), /Tokens: 3,000 in \(900 cached\), 150 out\./);
});
