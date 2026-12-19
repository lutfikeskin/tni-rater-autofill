import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { learn } from '../scripts/lib/learn.mjs';
import { NONE, intakeFields, parseProposal, proposalRequest, proposeRules, proposalsMarkdown, scoreProposal } from '../scripts/lib/proposals.mjs';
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

test('W51-13: historical labels are scrubbed in learner results and both CLI formats, without changing quote counts', () => {
  const vin = '1FTBR3X87MKA12345';
  const events = week();
  for (const e of events) if (e.label) e.label += ' ' + vin;
  const data = learn(events, { carriers: noRules });
  assert.ok(!JSON.stringify(data).includes(vin));
  const team = data.undecided.find((c) => c.q === '9B01');
  assert.equal(team.label, 'Any team drivers? [client]');
  assert.equal(team.quotes, 5);
  assert.ok(events.find((e) => e.label).label.includes(vin));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-privacy-'));
  try {
    const log = path.join(dir, 'week.jsonl');
    const tests = path.join(dir, 'tests.txt');
    fs.writeFileSync(log, events.map((e) => JSON.stringify(e)).join('\n'));
    fs.writeFileSync(tests, '');
    for (const args of [[], ['--json']]) {
      const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/rule-proposals.mjs'), log, '--tests', tests, ...args], { encoding: 'utf8' });
      assert.ok(!out.includes(vin));
      assert.match(out, /Any team drivers\? \[client\]/);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('W51-13: both providers and the report protect direct legacy candidates including enumerated answer choices', async () => {
  const { decisionsProposalRequest } = await import('../scripts/lib/proposals.mjs');
  const vin = '1ftbr3x87mka12345';
  const candidate = {
    ...learn(week(), { carriers: noRules }).undecided.find(c => c.q === '9B01'),
    label: 'Vehicle ' + vin, options: [vin, '$25,000/$50,000', 'No'],
    agentAnswers: [{ value: 'Vehicle ' + vin, count: 3, share: .6 }, { value: 'No', count: 2, share: .4 }],
  };
  for (const request of [proposalRequest(candidate), decisionsProposalRequest(candidate)]) {
    assert.ok(!JSON.stringify(request).includes(vin));
    assert.deepEqual(request.answers, ['$25,000/$50,000', 'No']);
    assert.ok(JSON.stringify(request.body).includes('Vehicle [client]'));
  }
  assert.ok(!proposalsMarkdown([candidate], null).includes(vin));
  assert.equal(candidate.options[0], vin);
});

test('W51-13: a vehicle identifier alone is not a question to send for drafting', async () => {
  const vin = '1FTBR3X87MKA12345';
  const candidate = { ...learn(week(), { carriers: noRules }).undecided[0], label: vin };
  let calls = 0;
  const drafts = await proposeRules([candidate], {
    apiKey: 'test-key', call: async () => { calls++; },
  });
  assert.equal(calls, 0);
  assert.ok(!JSON.stringify(drafts).includes(vin));
  assert.match(proposalsMarkdown([candidate], drafts), /No question text remains after redaction/);
});
