import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AssistError,
  LEAVE,
  assistContextKey,
  pseudonymizeChoices,
  collectItems,
  evidenceFor,
  manualOnlyReason,
  neverReason,
  scopedIntake,
} from '../src/ai/common.js';
import { RELEASED_TO_AGENTS, setAgentDefaultsOn, setActiveDefaults } from '../src/agent-defaults/index.js';

// These records are synthetic. The two entity rows make sure common context
// helpers keep only the active driver and vehicle.
const record = {
  applicant: {
    name: 'Synthetic Hauler LLC',
    dot: '1234567',
    mc: '123456',
    phone: '555-0100',
    fein: '99-0000000',
  },
  operations: { businessClass: 'Expediter', radius: 600 },
  garaging: { street: '12 Synthetic Way', city: 'Sampleton', state: 'TX', zip: '75001' },
  coverage: { reeferBreakdown: false },
  claims: { text: 'Zorvald Quenby had a minor accident in Sampleton. Wants NTL.', hasClaims: true },
  drivers: [
    { first: 'Firstly', last: 'Driverson', dob: '01/01/1980', phone: '555-0101' },
    { first: 'Zorvald', last: 'Quenby', dob: '02/02/1982', licenseState: 'TX', cdl: true, phone: '555-0102' },
  ],
  vehicles: [
    { type: 'Cargo Van', vin: 'SYNTHETIC-VIN-0', value: 20000 },
    { type: 'Truck Tractor', year: 2019, vin: 'SYNTHETIC-VIN-1', value: 40000 },
  ],
  trailers: [{ type: 'Dry Van' }],
  extraPrivateValue: 'must not be sent',
};

const context = {
  record,
  carrier: 'progressive',
  page: 'BusinessOwnerInfo',
  active: { drivers: 1, vehicles: 1, trailers: 0 },
};

function item(key, label = 'Synthetic question', options = ['Yes', 'No'], extra = {}) {
  return { key, q: key, label, controlKind: 'radio', options, ...extra };
}

test('context keys include the intake and active rows', () => {
  const key = assistContextKey(record, context.active);
  assert.equal(key, assistContextKey(structuredClone(record), { ...context.active }));
  // The same intake read back from chrome.storage (keys sorted) is the same context.
  const reversed = (v) => (Array.isArray(v) ? v.map(reversed) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, reversed(v[k])])) : v);
  assert.equal(key, assistContextKey(reversed(record), reversed(context.active)));
  assert.notEqual(key, assistContextKey(record, { ...context.active, vehicles: 0 }));
  assert.notEqual(key, assistContextKey({ ...record, coverage: { reeferBreakdown: true } }, context.active));
});

// Audit 2026-11-07, AI-05: the key is what Luna's answers rest on. An edit Luna never sees keeps the
// cached answers; one it sees, in any row, a rulebook change or an agent's own default asks again.
test("context keys follow what Luna sees, rows and the carrier's rules with the agent's defaults included", (t) => {
  const key = (r = record, carrier = 'progressive') => assistContextKey(r, context.active, carrier);
  const edit = (path, value) => { const r = structuredClone(record); path.reduce((o, k, i) => (i === path.length - 1 ? (o[k] = value) : o[k]), r); return r; };
  for (const unseen of [['applicant', 'phone'], ['drivers', 1, 'phone'], ['vehicles', 1, 'vin'], ['extraPrivateValue']]) {
    assert.equal(key(edit(unseen, 'changed-value')), key(), `${unseen.join('.')} is never sent`);
  }
  for (const seen of [['claims', 'text'], ['vehicles', 0, 'value'], ['drivers', 0, 'cdl'], ['operations', 'radius']]) {
    assert.notEqual(key(edit(seen, 'changed-value')), key(), `${seen.join('.')} is sent (a row other than the active one too)`);
  }
  assert.notEqual(key(record, 'geico'), key(), "another carrier's rules");
  setAgentDefaultsOn(true);
  t.after(() => { setActiveDefaults(null); setAgentDefaultsOn(RELEASED_TO_AGENTS); });
  const before = key();
  setActiveDefaults({ values: { umCsl: { value: 300_000 }, medPay: { value: 2_000 }, compDeductible: { value: 500 }, collDeductible: { value: 500 } } });
  assert.notEqual(key(), before, "the agent's own defaults rewrite the rules Luna gets");
  setActiveDefaults(null);
  assert.equal(key(), before);
});

test('payment and billing choices stay agent-owned while Medical Payments coverage remains eligible', () => {
  for (const label of ['Automatic payments from checking account', 'Payment plan', 'Billing method', 'ACH debit', 'Pay in full']) {
    assert.ok(neverReason(item('pay', label)), label);
    assert.equal(collectItems([{ unknown: [item('pay', label)] }]).items.length, 0);
  }
  assert.equal(neverReason(item('med', 'Medical Payments coverage')), null);
});

test('collectItems sends only bounded choices and blocks unsafe or unsupported fields', () => {
  const frames = [{
    failed: [
      item('choice', 'Hauls goods for others?'),
      item('duplicate', 'Duplicated question'),
    ],
    unknown: [
      item('duplicate', 'Duplicated question'),
      { key: 'typed', label: 'VIN', controlKind: 'text', options: [] },
      { key: 'mvr', label: 'Order the MVR report?', controlKind: 'radio', options: ['Yes', 'No'] },
      { key: 'exclusions', label: 'Driver exclusions?', controlKind: 'radio', options: ['Yes', 'No'] },
      { key: 'excluding', label: 'Are any drivers being excluded?', controlKind: 'radio', options: ['Yes', 'No'] },
      { key: 'lookup', label: 'Does this DOT belong to the business?', controlKind: 'radio', options: ['Yes', 'No'], reviewOnly: true },
      { key: 'empty', label: 'Business type', controlKind: 'select', options: [] },
      { key: 'too-many', label: 'Synthetic long list', controlKind: 'select', options: Array.from({ length: 255 }, (_, i) => `Option ${i}`) },
    ],
    noData: [{ key: 'check', label: 'Synthetic checkbox', controlKind: 'checkbox' }],
  }];

  const { items, blocked } = collectItems(frames);
  assert.deepEqual(items.map(x => x.key), ['choice', 'duplicate', 'check']);
  assert.deepEqual(items.find(x => x.key === 'check').options, ['checked', 'unchecked']);
  assert.deepEqual(blocked.map(x => x.key).sort(), ['empty', 'excluding', 'exclusions', 'lookup', 'mvr', 'too-many', 'typed']);
  assert.match(blocked.find(x => x.key === 'lookup').why, /review/i);
  assert.match(blocked.find(x => x.key === 'typed').why, /identifier/i);
  assert.match(blocked.find(x => x.key === 'too-many').why, /choices/i);
  assert.ok(neverReason({ section: 'Reports', label: 'Order CLUE report?' }));
  assert.ok(neverReason({ section: 'Reports', label: 'Driver exclusions?', controlKind: 'radio' }));
  assert.ok(neverReason({ section: 'Reports', label: 'Are any drivers being excluded?', controlKind: 'radio' }));
  assert.equal(neverReason({ section: 'Business', label: 'Has a USDOT number?', controlKind: 'radio' }), null);
});

// Codex on c31942e: a client fact or attestation the rules leave to the agent (plan.js manualOnly,
// carried on the pagekit report item) is never sent to the AI, even as a bounded choice.
test('collectItems keeps manualOnly client facts away from the AI', () => {
  const { items, blocked } = collectItems([{ noData: [
    { key: 'gender', label: 'Gender', controlKind: 'select', options: ['MALE', 'FEMALE'], current: '', manualOnly: true, note: "Gender isn't on the intake: answer it yourself." },
    { key: 'continuous', label: 'Has the customer had continuous coverage?', controlKind: 'radio', options: ['Yes', 'No'], current: '', manualOnly: true },
    { key: 'haz', label: 'Hazardous materials requiring placards?', controlKind: 'radio', options: ['Yes', 'No'], current: '' },
  ] }]);
  assert.deepEqual(items.map(x => x.key), ['haz']);
  assert.deepEqual(blocked.map(x => x.key), ['gender', 'continuous']);
  assert.ok(blocked.every(x => /agent/.test(x.why)));
});

test('duplicate report rows preserve manual-only and review-only restrictions in either group', () => {
  for (const flag of ['manualOnly', 'reviewOnly']) {
    for (const restrictedGroup of ['failed', 'noData']) {
      const duplicate = item('fact', 'Synthetic client choice');
      const failed = { ...duplicate, ...(restrictedGroup === 'failed' ? { [flag]: true } : {}) };
      const noData = { ...duplicate, ...(restrictedGroup === 'noData' ? { [flag]: true } : {}) };
      const { items, blocked } = collectItems([{ failed: [failed], noData: [noData], unknown: [item('other', 'Unrelated choice')] }]);
      assert.deepEqual(items.map(x => x.key), ['other'], `${flag} on ${restrictedGroup}`);
      assert.equal(blocked.length, 1);
      assert.equal(blocked[0][flag], true);
      assert.equal(blocked[0].status, 'failed', 'report priority remains intact');
    }
  }
});

test('scoped intake strips identifiers, keeps explicit No, and includes only carrier rules', () => {
  const facts = scopedIntake(record, context.active);
  assert.equal(facts.coverage.reeferBreakdown, false);
  assert.equal(facts.coverage.missingFact, undefined);
  assert.ok(facts['drivers[1]']);
  assert.ok(facts['vehicles[1]']);
  assert.equal(facts['drivers[0]'], undefined);
  assert.equal(facts['vehicles[0]'], undefined);
  assert.equal(facts.applicant.hasDOT, true);
  assert.equal(facts.applicant.hasMC, true);
  assert.equal(facts.applicant.phone, undefined);
  assert.equal(facts.applicant.fein, undefined);
  assert.equal(facts['vehicles[1]'].vin, undefined);
  assert.equal(facts.extraPrivateValue, undefined);

  // Audit 2026-10-08: the same redaction as the claims-box review, on every string the model sees.
  assert.equal(facts.applicant.name, '[client]', 'the business name');
  assert.deepEqual([facts['drivers[1]'].first, facts['drivers[1]'].last, facts['drivers[1]'].dob], ['[client]', '[client]', '[client]']);
  assert.deepEqual([facts.garaging.street, facts.garaging.city, facts.garaging.zip, facts.garaging.state], ['[client]', '[client]', '[client]', 'TX']);
  assert.equal(facts.claims.text, '[client] [client] had a minor accident in [client]. Wants NTL.');
  assert.deepEqual([facts.claims.hasClaims, facts['drivers[1]'].cdl, facts['drivers[1]'].licenseState], [true, true, 'TX'], 'booleans and the license state stay');
  assert.deepEqual([facts['vehicles[1]'].year, facts['vehicles[1]'].value, facts.operations.radius], [2019, 40000, 600], 'numbers stay numbers');
  assert.equal(facts.operations.businessClass, 'Expediter');
  // Codex review on 4f455f4: a short driver name is not cut out of other words in the facts.
  const ann = scopedIntake({ ...record, drivers: [{ first: 'Ann', last: 'Car' }], claims: { text: 'Ann wants Cargo; Annual mileage 90k', hasClaims: false } }, { drivers: 0 });
  assert.equal(ann.claims.text, '[client] wants Cargo; Annual mileage 90k');
  const wire = JSON.stringify(evidenceFor(context));
  for (const term of ['Synthetic Hauler', 'Zorvald', 'Quenby', '02/02/1982', '75001', 'Sampleton', '12 Synthetic Way']) {
    assert.equal(wire.includes(term), false, `${term} must not reach the model`);
  }
  assert.ok(Object.values(evidenceFor(context).sources).some(x => x.path === 'claims.text' && x.value.includes('[client]')), 'redacted notes are still evidence');

  const progressiveRules = Object.values(evidenceFor(context).sources)
    .filter(x => x.basis === 'tni_rule').map(x => x.rule);
  assert.ok(progressiveRules.some(rule => /vehicle tile/i.test(rule)));
  assert.ok(progressiveRules.every(rule => !/AmWINS lists|Commercial Lines dashboard/i.test(rule)));

  const amwins = evidenceFor({ ...context, carrier: 'amwins' });
  const amwinsRules = Object.values(amwins.sources)
    .filter(x => x.basis === 'tni_rule').map(x => x.rule);
  assert.ok(amwinsRules.some(rule => /Commercial Lines dashboard/i.test(rule)));
  assert.ok(amwinsRules.every(rule => !/vehicle tile/i.test(rule)));
  assert.ok(Object.values(amwins.sources).some(x => x.path === 'coverage.reeferBreakdown' && x.value === false));
  assert.equal(Object.values(amwins.sources).some(x => x.path === 'coverage.missingFact'), false);
});

test('manual-only metadata and labels stay agent-owned', () => {
  for (const metadata of [
    { manualOnly: true }, { reviewOnly: true }, { fieldType: 'number' }, { fieldType: 'numeric' },
    { fieldType: 'date' }, { fieldType: 'limit' }, { fieldType: 'identity' }, { fieldType: 'identifier' },
    { valueType: 'date' }, { semanticType: 'identity' }, { label: 'Annual distance' },
    { label: 'Liability CSL' }, { label: 'Does VIN belong to this vehicle?' },
    // Progressive's own wording: "USDOT" in one word.
    { label: 'Does this USDOT Number belong to the customer\'s business?' },
  ]) {
    assert.match(manualOnlyReason({ label: 'Synthetic bounded field', ...metadata }) ?? '', /review|manual|require/i, JSON.stringify(metadata));
  }
  assert.equal(manualOnlyReason(item('ok', 'Synthetic bounded field')), null);
});

// TNI 2026-10-20: Progressive's "belongs to the business" is a standard the extension fills after
// its registered-name check, so its step isn't manual-only. One the fill couldn't answer (failed,
// changed by the page) carries no flag and still never reaches the assistant.
test('a USDOT "belongs" question the fill could not answer stays off the assistant\'s list', () => {
  const label = 'Does this USDOT Number belong to the customer\'s business?';
  const { items, blocked } = collectItems([{
    failed: [{ key: 'belongs', label, controlKind: 'radio', options: ['Yes', 'No'], reason: 'the page did not keep the answer; check it' }],
  }]);
  assert.deepEqual(items, []);
  assert.deepEqual(blocked.map(x => x.key), ['belongs']);
  assert.match(blocked[0].why, /agent/);
  assert.ok(neverReason({ section: 'Business', label: 'Does this DOT number belong to the business?' }));
});

test('common errors remain typed for callers', () => {
  assert.equal(typeof AssistError, 'function');
  assert.equal(typeof LEAVE, 'string');
});

// Audit 2026-11-07, AI-13 (the maintainer, 2026-11-07: pseudonymize): Luna gets the client's people
// and place as [client], so a choice naming them goes as a placeholder saying whose it is, and the pick
// comes back as the page's own choice. No name or address is sent.
test("choices naming the client's driver, owner or place go to Luna as placeholders and come back as the page's", () => {
  const record = { applicant: { name: 'Reefer Express LLC', owner1: 'Dana Q Sample', owner2: 'Lee Sample' },
    garaging: { street: '12 Elm Road', city: 'Springfield', zip: '62704' },
    drivers: [{ first: 'Maria', last: 'Lopez' }, { first: 'Juan', last: 'Lopez' }, { first: 'Dana', last: 'Sample' }] };
  const q = (id, options, current = null) => ({ id, key: id, label: id, options, current });
  const items = [
    q('operator', ['Lopez, Maria', 'JUAN LOPEZ', 'Other'], 'Other'),
    q('owner', ['Dana Q. Sample', 'Lee Sample', 'Someone else'], 'Lee Sample'),
    q('city', ['Springfield', 'Chicago']), q('zip', ['62704', '60601']),
    q('class', ['Reefer', 'Dry Van']), q('yes', ['Yes', 'No']), q('none', undefined),
    // Code can't tell whose: part of a name, two drivers in one choice, a person and the address,
    // two choices for one placeholder, a current answer naming the client that isn't a choice.
    q('part', ['Maria', 'Other']), q('both', ['Maria and Juan Lopez', 'Other']), q('mixed', ['Maria Lopez, Springfield', 'Other']),
    q('twice', ['Maria Lopez', 'M. Lopez (Maria)']), q('typed', ['Yes', 'No'], 'Maria Lopez'),
  ];
  const named = pseudonymizeChoices(items, record);
  const sent = Object.fromEntries(named.items.map((x) => [x.id, x]));
  assert.deepEqual(sent.operator.options, ['Driver 1 (intake drivers[0])', 'Driver 2 (intake drivers[1])', 'Other']);
  assert.equal(sent.operator.current, 'Other');
  assert.deepEqual(sent.owner.options, ['Driver 3 (intake drivers[2]), also Owner (intake applicant.owner1)', 'Owner 2 (intake applicant.owner2)', 'Someone else'],
    'a driver who is also the owner says both');
  assert.equal(sent.owner.current, 'Owner 2 (intake applicant.owner2)', 'the current answer as its placeholder');
  assert.deepEqual([sent.city.options, sent.zip.options], [['Garaging city', 'Chicago'], ['Garaging ZIP', '60601']]);
  for (const id of ['class', 'yes', 'none']) assert.equal(sent[id], items.find((x) => x.id === id), `${id}: as it is`);
  assert.deepEqual(named.held.map((x) => x.id), ['part', 'both', 'mixed', 'twice', 'typed']);
  const json = JSON.stringify(named.items);
  for (const leak of ['Maria', 'Juan', 'Lopez', 'Dana', 'Lee', 'Springfield', '62704']) assert.ok(!json.includes(leak), `${leak} is sent`);
  assert.equal(named.toSend(items[0]), sent.operator);
  assert.equal(named.toSend(items[4]), items[4]);

  // Luna's pick back: the page's own choice, never automatic (picking a person is an identity match).
  const back = named.restore({ ...sent.operator, choice: 'Driver 2 (intake drivers[1])', leave: false, autoOk: true });
  assert.deepEqual([back.choice, back.options, back.current, back.autoOk, back.pseudonymized], ['JUAN LOPEZ', items[0].options, 'Other', false, true]);
  assert.equal(named.restore({ ...sent.city, choice: 'Chicago', autoOk: true }).choice, 'Chicago');
  assert.equal(named.restore({ ...sent.owner, choice: null, leave: true }).choice, null, 'a question left stays left');
  const plain = { ...items[5], choice: 'Yes', autoOk: true };
  assert.equal(named.restore(plain), plain, 'any other suggestion as it is');
  // CodeRabbit on PR #418: a numeric garaging value is a value of its own, never part of an amount
  // or a longer number.
  const unit = pseudonymizeChoices([q('limit', ['$100,000/$300,000', '$250,000/$500,000']), q('miles', ['100-200 miles', '1000']),
    q('suite', ['Suite 100', 'Suite 200']), q('zip9', ['627041', '62704-1234', '62704-12'])], { garaging: { unit: '100', zip: '62704' } });
  assert.deepEqual(unit.held, []);
  assert.deepEqual(unit.items.map((x) => x.options), [['$100,000/$300,000', '$250,000/$500,000'], ['100-200 miles', '1000'],
    ['Garaging unit', 'Suite 200'], ['627041', 'Garaging ZIP', '62704-12']], 'a ZIP with its four more digits is the ZIP');
  assert.deepEqual(pseudonymizeChoices(items, null).held, [], 'no intake, nothing to match');
  assert.equal(pseudonymizeChoices(items, null).items.length, items.length);
});

test('W53-18: malformed registration is neither Yes nor No in Luna evidence', () => {
  const bad = { ...record, applicant: { dot: 'N/', mc: '123456789' } };
  const sources = Object.values(evidenceFor({ ...context, record: bad }).sources);
  assert.ok(!sources.some(s => ['applicant.hasDOT', 'applicant.hasMC'].includes(s.path)));
  assert.doesNotMatch(JSON.stringify(sources), /123456789/);
  const facts = scopedIntake({ applicant: { dot: null, noDot: true, mc: null } }, {});
  assert.equal(facts.applicant.hasDOT, false);
  assert.equal(facts.applicant.hasMC, null);
});

for (const dot of ['USDOT No. 01234567', 'USDOT 01234567']) {
  test(`W53-18: Luna notes redact bare digits for ${dot}`, () => {
    const intake = { ...record, applicant: { dot, mc: 'MC No. 876543' }, notes: { text: 'Registration number 01234567 and 876543' } };
    const sources = Object.values(evidenceFor({ ...context, record: intake }).sources);
    assert.equal(sources.find(s => s.path === 'notes.text')?.value, 'Registration number [client] and [client]');
    assert.equal(sources.some(s => s.path === 'applicant.hasDOT'), dot === 'USDOT 01234567');
    assert.ok(!sources.some(s => s.path === 'applicant.hasMC'));
  });
}
