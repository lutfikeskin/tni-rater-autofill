import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { learn } from '../scripts/lib/learn.mjs';
import { NONE, decisionsProposalRequest, proposeRulesHybrid, proposeRulesWithDecisions, intakeFields, parseProposal, proposalRequest, proposeRules, proposalsMarkdown, scoreProposal } from '../scripts/lib/proposals.mjs';
import { DEFAULT_MODEL } from '../src/ai/luna.js';
import { rulebookFor } from '../src/ai/tni-rules.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const noRules = [{ id: 'progressive', rules: [], useGenericRules: false }];

// Five quotes of five intakes, each leaving these questions to the agent (`unfamiliar`):
//   9B01 a pick agents split on (3 Yes, 2 No): no standard, one state, so no suggestion
//   9B02 a pick agents always answer No: a possible standard, already a suggestion
//   9B03 a text box whose typed answer matched the drivers' date of birth in 3 of 5: below a mapping
//   9B04 an attestation agents never answered here
function week() {
  const events = [];
  let t = Date.parse('2026-11-02T12:00:00Z');
  const e = (session, x) => events.push({ id: `${session}-${events.length}`, t: new Date(t += 1000).toISOString(), session, carrier: 'progressive', intakeId: `intake${session}`, ...x });
  for (let i = 0; i < 5; i++) {
    const s = `s${i}`;
    e(s, { type: 'intake_loaded', carrier: undefined, state: 'VA' });
    const left = (q, label, controlKind) => e(s, { type: 'fill_field', page: 'MoreAboutBusiness', q, label, controlKind, result: 'unfamiliar' });
    left('9B01', 'Any team drivers?', 'radio');
    left('9B02', 'Hauls for a single shipper?', 'radio');
    left('9B03', 'Youngest driver birth date', 'text');
    left('9B04', 'I certify the answers are true', 'checkbox');
    e(s, { type: 'field_change', page: 'MoreAboutBusiness', q: '9B01', label: 'Any team drivers?', kind: 'radio', by: 'agent', to: i < 3 ? 'Yes' : 'No' });
    e(s, { type: 'field_change', page: 'MoreAboutBusiness', q: '9B02', label: 'Hauls for a single shipper?', kind: 'radio', by: 'agent', to: 'No' });
    e(s, { type: 'field_change', page: 'MoreAboutBusiness', q: '9B03', label: 'Youngest driver birth date', kind: 'text', by: 'agent', change: 'entered', matchesIntake: i < 3 ? ['drivers[0].dob'] : [] });
  }
  return events;
}

const response = (data) => ({ status: 'completed', model: DEFAULT_MODEL, usage: { input_tokens: 900, output_tokens: 60 },
  output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(data) }] }] });
const proposal = (x) => ({ kind: 'agents', intakePath: NONE, answer: NONE, mapping: [], ruleIds: [], explanation: 'Depends on the client.', ...x });

test('learning: a question left to the agent repeatedly that no suggestion answers is a rule-proposal candidate, with the agents\' answers', () => {
  const { suggestions, undecided } = learn(week(), { carriers: noRules, minIntakes: 5 });
  assert.deepEqual(suggestions.standard.map((s) => s.q), ['9B02'], 'the always-No question is a possible standard, as before');
  assert.deepEqual(undecided.map((c) => c.q).sort(), ['9B01', '9B03', '9B04'], 'the split pick, the text box below a mapping and the unanswered attestation');
  const team = undecided.find((c) => c.q === '9B01');
  assert.equal(team.left, 5);
  assert.equal(team.intakes, 5);
  assert.equal(team.answers, 5);
  assert.deepEqual(team.agentAnswers.map(({ value, count }) => [value, count]), [['Yes', 3], ['No', 2]]);
  const dob = undecided.find((c) => c.q === '9B03');
  assert.equal(dob.typed, 5);
  assert.deepEqual(dob.typedMatches.map(({ value, count }) => [value, count]), [['drivers[].dob', 3], ['(no intake match)', 2]], 'paths with the row dropped, never values');
  assert.equal(learn(week(), { carriers: noRules, minIntakes: 6 }).undecided.length, 0, 'fewer intake PDFs than the minimum: no candidate');
});

// CodeRabbit on #419: a question without an id (AmWINS) has no layout of its own, so its options
// came only from the agents' picks; its page's captured layout gives them, by its caption.
test('learning: a candidate without an id takes its options from its page\'s layout, by its caption', () => {
  const events = [];
  let t = Date.parse('2026-11-02T12:00:00Z');
  const e = (session, x) => events.push({ id: `${session}-${events.length}`, t: new Date(t += 1000).toISOString(), session, carrier: 'amwins', intakeId: `intake${session}`, ...x });
  for (let i = 0; i < 5; i++) {
    const s = `a${i}`;
    e(s, { type: 'intake_loaded', carrier: undefined, state: 'VA' });
    e(s, { type: 'page_layout', page: '/application/businessauto', fields: [{ label: 'Any team drivers?', kind: 'radio', options: ['Yes', 'No', 'Unknown'] }] });
    e(s, { type: 'fill_field', page: '/application/businessauto', label: 'Any team drivers?', controlKind: 'radio', result: 'unfamiliar' });
    e(s, { type: 'field_change', page: '/application/businessauto', label: 'Any team drivers?', kind: 'radio', by: 'agent', to: i < 3 ? 'Yes' : 'No' });
  }
  const [team] = learn(events, { carriers: [{ id: 'amwins', rules: [], useGenericRules: false }], minIntakes: 5 }).undecided;
  assert.ok(team, 'a candidate');
  assert.deepEqual(team.options, ['Yes', 'No', 'Unknown'], 'Unknown, which no agent picked, is offered too');
});

// CodeRabbit on #419: two steps of a one-address application that share a caption (each with one
// such question) made the page's caption lookup null; each step's own layout gives its options.
test('learning: a candidate without an id takes its options from its own step\'s layout when steps share a caption', () => {
  const events = [];
  let t = Date.parse('2026-11-02T12:00:00Z');
  const e = (session, x) => events.push({ id: `${session}-${events.length}`, t: new Date(t += 1000).toISOString(), session, carrier: 'amwins', intakeId: `intake${session}`, ...x });
  const page = '/application/businessauto';
  for (let i = 0; i < 5; i++) {
    const s = `b${i}`;
    e(s, { type: 'intake_loaded', carrier: undefined, state: 'VA' });
    e(s, { type: 'page_layout', page, step: 'Drivers', fields: [{ label: 'Any losses?', kind: 'radio', options: ['Yes', 'No', 'Unknown'] }] });
    e(s, { type: 'page_layout', page, step: 'Vehicles', fields: [{ label: 'Any losses?', kind: 'radio', options: ['Yes', 'No', 'Not asked'] }] });
    e(s, { type: 'fill_field', page, step: 'Drivers', label: 'Any losses?', controlKind: 'radio', result: 'unfamiliar' });
    e(s, { type: 'field_change', page, step: 'Drivers', label: 'Any losses?', kind: 'radio', by: 'agent', to: i < 3 ? 'Yes' : 'No' });
  }
  const [losses] = learn(events, { carriers: [{ id: 'amwins', rules: [], useGenericRules: false }], minIntakes: 5 }).undecided;
  assert.ok(losses, 'a candidate');
  assert.deepEqual(losses.options, ['Yes', 'No', 'Unknown'], "the Drivers step's options, not the Vehicles step's");
  // CodeRabbit on #419: with only another step's layout captured, its options are not this question's.
  const onlyOther = events.filter((x) => !(x.type === 'page_layout' && x.step === 'Drivers'));
  const [other] = learn(onlyOther, { carriers: [{ id: 'amwins', rules: [], useGenericRules: false }], minIntakes: 5 }).undecided;
  assert.deepEqual(other.options, [], "the Vehicles step's options are not offered for the Drivers question");
});

test('rule proposals: the request offers only the schema\'s paths, the answers seen and TNI\'s rule ids, with no intake values', () => {
  const [team] = learn(week(), { carriers: noRules, minIntakes: 5 }).undecided.filter((c) => c.q === '9B01');
  const req = proposalRequest(team);
  const { schema } = req.body.text.format;
  assert.equal(req.body.text.format.strict, true);
  assert.equal(req.body.store, false);
  assert.deepEqual(schema.properties.kind.enum, ['intake-path', 'standard-candidate', 'agents']);
  assert.deepEqual(schema.properties.answer.enum, ['Yes', 'No', NONE]);
  assert.deepEqual(schema.properties.intakePath.enum, [...intakeFields().map((f) => f.path), NONE]);
  assert.deepEqual(schema.properties.ruleIds.items.enum, [...rulebookFor('progressive').map((r) => r.id), NONE]);
  const state = JSON.parse(req.body.input[0].content);
  assert.deepEqual(state.agentsFinalAnswers, [{ value: 'Yes', count: 3 }, { value: 'No', count: 2 }]);
  assert.equal(state.question.label, 'Any team drivers?');
  assert.ok(!('record' in state) && !('intake' in state), 'no intake values');
  assert.deepEqual(proposalRequest(team, { limit: 100 }), { tooLarge: true });
});

test('rule proposals: code checks each proposal and refuses one that invents, mixes kinds or makes an attestation a standard', () => {
  const undecided = learn(week(), { carriers: noRules, minIntakes: 5 }).undecided;
  const team = undecided.find((c) => c.q === '9B01'), dob = undecided.find((c) => c.q === '9B03'), cert = undecided.find((c) => c.q === '9B04');
  const req = proposalRequest(team), ruleId = req.ids[0];
  const ok = parseProposal(response(proposal({ kind: 'standard-candidate', answer: 'Yes', ruleIds: [ruleId] })), team, req);
  assert.deepEqual(ok, { kind: 'standard-candidate', intakePath: null, answer: 'Yes', mapping: [], ruleIds: [ruleId], explanation: 'Depends on the client.' });
  const refused = (x, c = team, r = req) => assert.throws(() => parseProposal(response(proposal(x)), c, r), /can't stand/);
  refused({ kind: 'standard-candidate', answer: 'Maybe' });
  refused({ kind: 'standard-candidate' });
  refused({ kind: 'intake-path', intakePath: 'drivers[].shoeSize' });
  refused({ kind: 'intake-path', intakePath: 'drivers[].dob', answer: 'Yes' });
  refused({ kind: 'intake-path', intakePath: 'applicant.ownerDrives', mapping: [{ from: 'maybe', to: 'Yes' }] });
  refused({ kind: 'intake-path', intakePath: 'applicant.ownerDrives', mapping: [{ from: 'true', to: 'Yes' }, { from: 'true', to: 'No' }] });
  refused({ kind: 'intake-path', intakePath: 'applicant.name', mapping: [{ from: 'x', to: 'Yes' }] });
  refused({ kind: 'agents', answer: 'Yes' });
  refused({ kind: 'agents', ruleIds: ['general.made-up'] });
  refused({ kind: 'agents', explanation: '' });
  refused({ kind: 'agents', explanation: 'x'.repeat(401) });
  assert.throws(() => parseProposal(response({ kind: 'agents' }), team, req), /can't stand/);
  const mapped = parseProposal(response(proposal({ kind: 'intake-path', intakePath: 'applicant.ownerDrives', mapping: [{ from: 'true', to: 'Yes' }, { from: 'false', to: 'No' }] })), team, req);
  assert.deepEqual(mapped.mapping, [{ from: 'true', to: 'Yes' }, { from: 'false', to: 'No' }]);
  const certReq = proposalRequest(cert);
  assert.deepEqual(certReq.answers, [], 'no option or answer seen');
  refused({ kind: 'standard-candidate', answer: 'true' }, cert, certReq);
  // An attestation or a client fact is never a standard, even with an answer the page offers.
  assert.throws(() => parseProposal(response(proposal({ kind: 'standard-candidate', answer: 'Yes' })), { ...team, label: 'I certify the answers are true' }, req), /a standard for an attestation/);
  assert.throws(() => parseProposal(response(proposal({ kind: 'standard-candidate', answer: 'Yes' })), { ...team, label: 'Any MCS-90 filing?' }, req), /a standard for a client fact/);
  assert.equal(parseProposal(response(proposal({})), cert, certReq).kind, 'agents');
  assert.equal(parseProposal(response(proposal({ kind: 'intake-path', intakePath: 'drivers[].dob' })), dob, proposalRequest(dob)).intakePath, 'drivers[].dob');
});

test('rule proposals: each is scored by its agreement with the agents\' final answers, where those can tell', () => {
  const undecided = learn(week(), { carriers: noRules, minIntakes: 5 }).undecided;
  const team = undecided.find((c) => c.q === '9B01'), dob = undecided.find((c) => c.q === '9B03'), cert = undecided.find((c) => c.q === '9B04');
  assert.deepEqual(scoreProposal({ kind: 'standard-candidate', answer: 'Yes' }, team), { agreement: 0.6, agreed: 3, of: 5, basis: "the agents' final answers" });
  assert.equal(scoreProposal({ kind: 'standard-candidate', answer: 'No' }, team).agreement, 0.4);
  assert.equal(scoreProposal({ kind: 'intake-path', intakePath: 'drivers[].dob' }, dob).agreement, 0.6, 'the typed answers that matched it');
  assert.equal(scoreProposal({ kind: 'intake-path', intakePath: 'applicant.ownerDrives' }, team).agreement, null, "a pick's field needs the intakes' values");
  assert.equal(scoreProposal({ kind: 'agents' }, cert).agreement, null);
  assert.equal(scoreProposal({ kind: 'standard-candidate', answer: 'true' }, cert).agreement, null, 'no agent answer to compare');
});

test('rule proposals: drafted one request at a time; a failed or refused one is listed as not drafted, and the brief asks for TNI\'s decision', async () => {
  const result = learn(week(), { carriers: noRules, minIntakes: 5 });
  const bodies = [];
  const answers = { '9B01': proposal({ kind: 'standard-candidate', answer: 'Yes', explanation: 'Most agents said Yes.' }), '9B03': proposal({ kind: 'intake-path', intakePath: 'drivers[].dob' }) };
  const call = async ({ apiKey, body }) => {
    assert.equal(apiKey, 'test-key');
    bodies.push(body);
    const label = JSON.parse(body.input[0].content).question.label;
    if (label.startsWith('I certify')) throw new Error('Luna is rate-limited. Try again shortly.');
    return response(answers[result.undecided.find((c) => c.label === label).q]);
  };
  const drafted = await proposeRules(result.undecided, { apiKey: 'test-key', call });
  assert.equal(bodies.length, 3);
  assert.equal(drafted.usage.modelCalls, 2);
  assert.equal(drafted.usage.tokensIn, 1800);
  const md = proposalsMarkdown(result.undecided, drafted, { generated: '2026-11-07', quotes: result.quotes, intakes: result.intakes });
  assert.match(md, /^# Rule proposals for questions left to the agent \(3\)/);
  assert.match(md, /nothing is applied or promoted/);
  assert.match(md, /Proposal \(standard-candidate\): "Yes"\. Agreement: 3 of 5, the agents' final answers \(60%\)\./);
  assert.match(md, /Decide: Is "Yes" TNI's standard here\? If so, record it in TNI's rulebook/);
  assert.match(md, /Proposal \(intake-path\): `drivers\[\]\.dob`\. Agreement: 3 of 5, the typed answers that matched the field/);
  assert.match(md, /Not drafted: Luna is rate-limited/);
  assert.match(md, /Agreement over the scored proposals: 6 of 10 answers \(60%\)/);
  const limited = await proposeRules(result.undecided, { apiKey: 'test-key', call, max: 1 });
  assert.equal(limited.notDrafted, 2);
  const listed = proposalsMarkdown(result.undecided, null);
  assert.match(listed, /Not drafted: run with `--live`/);
  assert.doesNotMatch(listed, /Proposal \(/);
});

test('rule proposals: the script lists candidates without --live and sends nothing; --live needs a key', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proposals-'));
  const log = path.join(dir, 'usage.jsonl');
  fs.writeFileSync(log, week().map((e) => JSON.stringify(e)).join('\n'));
  const tests = path.join(dir, 'tests.txt');
  fs.writeFileSync(tests, '');
  const run = (args, env = {}) => execFileSync(process.execPath, [path.join(ROOT, 'scripts/rule-proposals.mjs'), log, '--tests', tests, ...args],
    { encoding: 'utf8', env: { ...process.env, OPENAI_API_KEY: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const text = run([]);
  assert.match(text, /Rule proposals for questions left to the agent \(\d+\)/);
  assert.match(text, /Not drafted: run with `--live`/);
  fs.writeFileSync(log, week().map((e) => JSON.stringify(e).replace('Any team drivers?', syntheticVin)).join('\n'));
  const exported = run(['--json']);
  assert.ok(!exported.includes(syntheticVin));
  assert.ok(JSON.parse(exported).candidates.length > 0);
  assert.throws(() => run(['--live']), /OPENAI_API_KEY/);
  assert.throws(() => run(['--max', '0']), /--max needs a whole number/);
  assert.throws(() => run(['--bogus']), /Unknown option --bogus/);
  for (const bad of ['abc', '0', '5']) assert.throws(() => run(['--threshold', bad]), /--threshold needs a share above 0 and at most 1/, bad);
  assert.match(run(['--threshold', '1']), /Rule proposals for questions left to the agent/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rule-proposals honors agent: lines in --tests, including earlier quotes on that install, while intake_marked still wins', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proposals-agents-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const meta = {
    s0: { install: 'laptop', agent: null },
    s1: { install: 'laptop', agent: 'AD' },
    s2: { install: 'laptop', agent: 'AD' },
    s3: { install: 'desk', agent: 'JC' },
    s4: { install: 'desk', agent: 'JC' },
  };
  const events = [
    ...week().map((e) => ({ ...e, ...meta[e.session] })),
    { id: 's2-unmark', t: '2026-11-02T13:00:00Z', session: 's2', install: 'laptop', agent: 'AD', type: 'intake_marked', test: false },
  ];
  const log = path.join(dir, 'usage.jsonl');
  fs.writeFileSync(log, events.map((e) => JSON.stringify(e)).join('\n'));
  const tests = path.join(dir, 'tests.txt');
  fs.writeFileSync(tests, 'agent:AD\n');
  const out = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'scripts/rule-proposals.mjs'), log, '--tests', tests, '--json'],
    { encoding: 'utf8', env: { ...process.env, OPENAI_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] }));
  assert.deepEqual([out.quotes, out.testRunsLeftOut], [3, 2]);
});

const syntheticVin = '9ZZZZZZZ0ZZ000001';
const coverage = {
  carrier: 'geico', page: 'Coverages', label: 'Collision deductible', left: 5, quotes: 5, intakes: 5,
  options: ['$500', '$1,000'], answers: 5, agentAnswers: [{ value: '$500', count: 5, share: 1 }],
};
const privateRows = {
  label: { label: `Vehicle prefill (${syntheticVin})` },
  option: { options: ['No', syntheticVin] },
  answer: { agentAnswers: [{ value: syntheticVin, count: 5, share: 1 }] },
  count: { agentAnswers: [{ value: 'No', count: /** @type {any} */ (syntheticVin), share: 1 }] },
  match: { typed: 1, typedMatches: [{ value: syntheticVin, count: 1, share: 1 }] },
};
for (const [location, patch] of Object.entries(privateRows)) {
  const row = { ...coverage, ...patch };
  test(`W53-17: omit private ${location} from Markdown without losing coverage counts`, () => {
    const md = proposalsMarkdown([row, coverage], null);
    assert.ok(!md.includes(syntheticVin));
    assert.match(md, /agent \(1\)/);
    assert.ok(md.includes('"$500" ×5'));
    assert.ok(md.includes('Options: "$500", "$1,000"'));
  });
  for (const build of [proposalRequest, decisionsProposalRequest]) {
    test(`W53-17: ${build.name} excludes private ${location} from input and choices`, () => {
      const req = build(row);
      assert.ok(!JSON.stringify(req).includes(syntheticVin));
      assert.equal(req.body, undefined);
      assert.deepEqual(build(coverage).answers, coverage.options);
    });
  }
}

test('W53-17: all drafting modes skip private rows before the request budget', async () => {
  for (const draft of [proposeRules, proposeRulesWithDecisions, proposeRulesHybrid]) {
    let calls = 0;
    const call = () => { calls++; throw new Error('mock'); };
    const result = await draft([{ ...coverage, ...privateRows.label }, coverage],
      { apiKey: '', call, decisionsCall: call, lunaCall: call, max: 1 });
    assert.equal(calls, 1);
    assert.deepEqual(result.results.map((r) => r.candidate), [coverage]);
    assert.equal(result.notDrafted, 0);
  }
});

test('W53-17: reject unknown nested data, private controls and identifiers outside the label', () => {
  for (const patch of [
    { step: syntheticVin.toLowerCase() }, { field: 'GiveRegisteredOwner' },
    { coverage: 'prefix' + syntheticVin }, { options: [{ text: syntheticVin }] },
    { agentAnswers: [{ value: 'No', count: 1, response: { text: syntheticVin } }] },
    { label: 'Contact agent@invalid.test' },
  ]) {
    const row = { ...coverage, ...patch };
    assert.deepEqual(proposalRequest(/** @type {any} */ (row)), { unsafe: true });
    assert.deepEqual(decisionsProposalRequest(/** @type {any} */ (row)), { unsafe: true });
    assert.equal(proposalsMarkdown([row], null), proposalsMarkdown([], null));
  }
});

const historicalText = {
  spaced: '9ZZZ ZZZZ 0ZZ 000001', hyphenated: '9ZZZ-ZZZZ-0ZZ-000001', partial: 'ZZ000001',
  dot: 'DOT #1234567', mc: 'MC-123456', phone: '(202)555-0100', email: 'agent@x.a.test',
  street: 'Mailing address 123 TEST WAY', dob: 'DOB 01/02/1990', ssn: 'SSN 000001234',
  policy: 'Policy #TEST-123456', insured: 'Named insured Example Test LLC', business: 'Example Test LLC',
  person: 'Avery Sample',
};
for (const [kind, value] of Object.entries(historicalText)) {
  for (const [place, patch] of Object.entries({
    label: { label: ['spaced', 'hyphenated', 'partial'].includes(kind) ? `Vehicle prefill (${value})` : value },
    option: { options: [...coverage.options, value] },
    answer: { agentAnswers: [{ value, count: 5, share: 1 }] },
  })) {
    test(`W53-17 historical ${kind} in ${place} suppresses the entire proposal`, () => {
      const row = { ...coverage, ...patch };
      const outputs = [proposalsMarkdown([row], null), JSON.stringify(proposalRequest(row)), JSON.stringify(decisionsProposalRequest(row))];
      assert.deepEqual(outputs.map((text) => text.includes(value)), [false, false, false]);
      assert.equal(outputs[0], proposalsMarkdown([], null));
      assert.deepEqual(JSON.parse(outputs[1]), { unsafe: true });
      assert.deepEqual(JSON.parse(outputs[2]), { unsafe: true });
    });
  }
}

test('W53-17 ordinary coverage options, years and split counts survive screening', () => {
  const options = ['Yes', 'No', 'Not applicable', 'Comprehensive', 'Collision', '100/300/100', '$1,000,000', '2026', '$500', 'State Minimum', '$10,000 w/$500 Ded', 'Not selected', '$1M CSL'];
  const row = { ...coverage, options, agentAnswers: [{ value: '100/300/100', count: 3, share: 0.6 }, { value: '$1,000,000', count: 2, share: 0.4 }] };
  const md = proposalsMarkdown([row], null);
  assert.ok(md.includes('"100/300/100" ×3, "$1,000,000" ×2'));
  for (const req of [proposalRequest(row), decisionsProposalRequest(row)]) {
    assert.deepEqual(req.answers, options);
    for (const option of options) assert.ok(md.includes(`"${option}"`) && JSON.stringify(req.body).includes(option));
  }
});

function assertSuppressed(patch, value) {
  const row = { ...coverage, ...patch };
  // Keep the header date distinct from the synthetic date probes.
  const report = { generated: '2000-01-01' };
  const md = proposalsMarkdown([row], null, report);
  const requests = [proposalRequest(row), decisionsProposalRequest(row)];
  assert.deepEqual([md, ...requests.map((req) => JSON.stringify(req))].map((s) => s.includes(value)), [false, false, false]);
  assert.equal(md, proposalsMarkdown([], null, report));
  assert.deepEqual(requests, [{ unsafe: true }, { unsafe: true }]);
}

const birthDate = '25/12/90';
const entityName = 'First Auto Service';
for (const [scenario, patch, privateText] of /** @type {[string, object, string][]} */ ([
  ['hyphenated VIN step', { step: '9ZZZ-ZZZZ-0ZZ-000-001' }, '9ZZZ-ZZZZ-0ZZ-000-001'],
  ['spaced VIN step', { step: '9ZZZ ZZZZ 0ZZ 000 001' }, '9ZZZ ZZZZ 0ZZ 000 001'],
  ['person step', { step: 'Avery Sample' }, 'Avery Sample'],
  ['business step', { step: entityName }, entityName],
  ['named insured', { label: `Named Insured: ${entityName}` }, entityName],
  ['insured with dash', { label: `Insured - ${entityName}` }, entityName],
  ['business in parentheses', { label: `Business (${entityName})` }, entityName],
  ['applicant with en dash', { label: `Applicant – ${entityName}` }, entityName],
  ['owner with em dash', { label: `Owner — ${entityName}` }, entityName],
  ['numbered driver', { label: `Driver #1 - ${entityName}` }, entityName],
  ['contact with colon', { label: `Contact: ${entityName}` }, entityName],
  ['company name', { label: `Company Name: ${entityName}` }, entityName],
  ['birth date option', { label: 'Date of birth', options: [birthDate] }, birthDate],
  ['birth date answer', { label: 'Date of birth', agentAnswers: [{ value: birthDate, count: 5, share: 1 }] }, birthDate],
  ['split outside coverage', { label: 'Date of birth', options: ['25/50/25'] }, '25/50/25'],
  ...['12/2026', '12-2026', '2026-12', '2026/12', '25/50'].flatMap((value) => [
    [`coverage start date option ${value}`, { label: 'Coverage Start Date', options: [value] }, value],
    [`coverage start date answer ${value}`, { label: 'Coverage Start Date', agentAnswers: [{ value, count: 5, share: 1 }] }, value],
  ]),
  ['month/year on liability', { label: 'Liability', options: ['12/2026'] }, '12/2026'],
  ['year/month on liability', { label: 'Liability', options: ['2026/12'] }, '2026/12'],
  ['date in coverage choices', { options: [birthDate] }, birthDate],
])) {
  test(`W53-17 context rejects ${scenario} from all proposal outputs`, () => assertSuppressed(patch, privateText));
}

// Progressive PA coverages.html offers the full-dollar caption for the 100/300/100 value.
for (const limit of ['$100,000/$300,000/$100,000', '100/300/100', '25/50/25', '25/50', '$25,000/$50,000/$25,000']) {
  for (const place of ['option', 'answer']) {
    test(`W53-17 context keeps liability ${limit} as an ${place}`, () => {
      const row = { ...coverage, carrier: 'progressive-pa', step: 'Coverages', label: 'Liability',
        ...(place === 'option' ? { options: [limit] } : { agentAnswers: [{ value: limit, count: 5, share: 1 }] }) };
      const md = proposalsMarkdown([row], null);
      assert.ok(md.includes(place === 'option' ? `Options: "${limit}"` : `"${limit}" ×5`));
      for (const req of [proposalRequest(row), decisionsProposalRequest(row)]) {
        assert.ok(req.answers.includes(limit));
        assert.ok(JSON.stringify(req.body).includes(limit));
      }
    });
  }
}

test('W53-17 context keeps ordinary captions with punctuation and standalone years', () => {
  for (const label of ['Collision - deductible', 'Liability (BI)', 'Business class', 'Driver birth year']) {
    const row = { ...coverage, label, options: ['2025', '2026'], agentAnswers: [{ value: '2026', count: 5, share: 1 }] };
    assert.ok(proposalsMarkdown([row], null).includes('"2026" ×5'));
    for (const build of [proposalRequest, decisionsProposalRequest]) assert.deepEqual(build(row).answers, row.options, label);
  }
});

for (const label of [`${entityName} (Insured)`, `Insured / ${entityName}`, `Company, ${entityName}`]) {
  test(`W53-17 uniform screening rejects identity caption ${label}`, () => assertSuppressed({ label }, entityName));
}

test('W53-17 uniform screening rejects identity values in either order across roles and separators', () => {
  for (const role of ['Insured', 'Named Insured', 'Business', 'Company', 'Applicant', 'Owner', 'Driver', 'Contact', 'Policyholder']) {
    for (const [a, b] of [[role, entityName], [entityName, role]]) {
      for (const label of [`${a} (${b})`, ...[':', '-', '–', '—', '/', ',', '|'].map((sep) => `${a} ${sep} ${b}`)]) {
        assertSuppressed({ label }, entityName);
        assertSuppressed({ step: label }, entityName);
      }
    }
  }
});

for (const [place, patch, value] of /** @type {[string, object, string][]} */ ([
  ['label', { label: 'Coverage Start Date: 12/2026' }, '12/2026'],
  ['option', { label: 'Coverage Start Date', options: ['12.2026'] }, '12.2026'],
  ['answer', { label: 'Coverage Start Date', agentAnswers: [{ value: '12.2026', count: 5, share: 1 }] }, '12.2026'],
])) {
  test(`W53-17 uniform screening rejects month/year in ${place}`, () => assertSuppressed(patch, value));
}

test('W53-17 uniform screening excludes embedded numeric and named dates in every text channel', () => {
  const dates = ['December 2026', 'Dec. 25, 2026', '25 Dec 2026', '2026 December 25', 'May 1st, 2026',
    ...['/', '-', '.'].flatMap((sep) => ['12/2026', '2026/12', '12/25/26', '12/25/2026', '25/12/26', '25/12/2026', '2026/12/25'].map((s) => s.replaceAll('/', sep)))];
  for (const value of dates) {
    assertSuppressed({ label: `Coverage Start Date: ${value}` }, value);
    assertSuppressed({ step: `Coverage ${value}` }, value);
    assertSuppressed({ options: [value] }, value);
    assertSuppressed({ agentAnswers: [{ value, count: 5, share: 1 }] }, value);
  }
});

for (const label of ['Is the named insured a corporation?', 'Years in business', 'Business type', 'Driver license status']) {
  test(`W53-17 uniform screening preserves generic question ${label}`, () => {
    const row = { ...coverage, label, options: ['Yes', 'No'], agentAnswers: [{ value: 'Yes', count: 5, share: 1 }] };
    assert.ok(proposalsMarkdown([row], null).includes(label));
    for (const build of [proposalRequest, decisionsProposalRequest]) assert.ok(JSON.stringify(build(row).body).includes(label));
  });
}
