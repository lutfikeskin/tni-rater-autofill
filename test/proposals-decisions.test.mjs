// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { learn } from '../scripts/lib/learn.mjs';
import {
  NONE,
  PROPOSAL_PROVIDERS,
  decisionsProposalRequest,
  parseDecisionsProposal,
  proposeRulesHybrid,
  proposeRulesWithDecisions,
} from '../scripts/lib/proposals.mjs';
import { DECISIONS_MODEL, MAX_CHOICE_OPTIONS } from '../src/ai/decisions.js';
import { DEFAULT_MODEL } from '../src/ai/luna.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const noRules = [{ id: 'progressive', rules: [], useGenericRules: false }];

function sampleWeek() {
  /** @type {any[]} */
  const events = [];
  let t = Date.parse('2026-11-02T12:00:00Z');
  /** @param {string} session @param {Record<string, any>} x */
  const e = (session, x) => events.push({ id: `${session}-${events.length}`, t: new Date(t += 1000).toISOString(), session, carrier: 'progressive', intakeId: `intake${session}`, ...x });
  for (let i = 0; i < 5; i++) {
    const s = `s${i}`;
    e(s, { type: 'intake_loaded', carrier: undefined, state: 'VA' });
    /** @param {string} q @param {string} label @param {string} controlKind */
    const left = (q, label, controlKind) => e(s, { type: 'fill_field', page: 'MoreAboutBusiness', q, label, controlKind, result: 'unfamiliar' });
    left('9B01', 'Any team drivers?', 'radio');
    left('9B03', 'Youngest driver birth date', 'text');
    left('9B04', 'I certify the answers are true', 'checkbox');
    e(s, { type: 'field_change', page: 'MoreAboutBusiness', q: '9B01', label: 'Any team drivers?', kind: 'radio', by: 'agent', to: i < 3 ? 'Yes' : 'No' });
    e(s, { type: 'field_change', page: 'MoreAboutBusiness', q: '9B03', label: 'Youngest driver birth date', kind: 'text', by: 'agent', change: 'entered', matchesIntake: i < 3 ? ['drivers[0].dob'] : [] });
  }
  return events;
}

/** @param {Record<string, any>} over */
function decisionsReply(over = {}) {
  /** @type {Record<string, any>} */
  const defaults = {
    is_attestation: { type: 'predicate', name: 'is_attestation', probability: 0.04 },
    is_client_fact: { type: 'predicate', name: 'is_client_fact', probability: 0.08 },
    is_never_list: { type: 'predicate', name: 'is_never_list', probability: 0.02 },
    proposal_kind: { type: 'choice', name: 'proposal_kind', choice: 'agents', confidence: 0.9 },
    best_intake_path: { type: 'choice', name: 'best_intake_path', choice: NONE, confidence: 0.9 },
    best_concept: { type: 'choice', name: 'best_concept', choice: NONE, confidence: 0.9 },
    best_answer: { type: 'choice', name: 'best_answer', choice: NONE, confidence: 0.9 },
  };
  for (const [k, v] of Object.entries(over)) {
    defaults[k] = { ...v, name: k };
  }
  return {
    model: DECISIONS_MODEL,
    answers: Object.values(defaults),
    usage: { input_tokens: 600, output_tokens: 0, total_tokens: 600 },
  };
}

test('decisionsProposalRequest builds bounded OpenAI Decisions questions (<= 255 options each) with no intake values', () => {
  const { undecided } = learn(sampleWeek(), { carriers: noRules, minIntakes: 5 });
  const team = undecided.find((/** @type {any} */ c) => c.q === '9B01');
  const req = decisionsProposalRequest(team);
  assert.ok(!req.tooLarge && req.body);
  assert.equal(req.body.model, DECISIONS_MODEL);
  const state = JSON.parse(req.body.input);
  assert.equal(state.question.label, 'Any team drivers?');
  assert.ok(!('record' in state) && !('intake' in state), 'no intake values sent');

  assert.ok(Array.isArray(req.body.questions));
  const byName = new Map(req.body.questions.map((/** @type {any} */ q) => [q.name, q]));
  for (const key of ['is_attestation', 'is_client_fact', 'is_never_list', 'proposal_kind', 'best_intake_path', 'best_concept', 'best_answer']) {
    assert.ok(byName.has(key), `question ${key} present`);
  }
  assert.ok(byName.get('best_intake_path').choices.length <= MAX_CHOICE_OPTIONS);
  assert.ok(byName.get('best_concept').choices.length <= MAX_CHOICE_OPTIONS);
  assert.deepEqual(PROPOSAL_PROVIDERS, ['luna', 'decisions', 'hybrid']);
});

test('parseDecisionsProposal enforces agentsOwn and predicate safety gates in code (never promotes attestations or client facts)', () => {
  const { undecided } = learn(sampleWeek(), { carriers: noRules, minIntakes: 5 });
  const team = undecided.find((/** @type {any} */ c) => c.q === '9B01');
  const dob = undecided.find((/** @type {any} */ c) => c.q === '9B03');
  const cert = undecided.find((/** @type {any} */ c) => c.q === '9B04');

  const dobReq = decisionsProposalRequest(dob);
  const dobProp = parseDecisionsProposal(decisionsReply({
    proposal_kind: { type: 'choice', choice: 'intake-path', confidence: 0.94 },
    best_intake_path: { type: 'choice', choice: 'drivers[].dob', confidence: 0.95 },
    best_concept: { type: 'choice', choice: 'driver.dob', confidence: 0.93 },
  }), dob, dobReq);
  assert.equal(dobProp.kind, 'intake-path');
  assert.equal(dobProp.intakePath, 'drivers[].dob');
  assert.equal(dobProp.concept, 'driver.dob');

  const certReq = decisionsProposalRequest(cert);
  const certProp = parseDecisionsProposal(decisionsReply({
    proposal_kind: { type: 'choice', choice: 'standard-candidate', confidence: 0.99 },
  }), cert, certReq);
  assert.equal(certProp.kind, 'agents');
  assert.equal(certProp.answer, null);

  const filing = { ...team, label: 'Any MCS-90 filing?' };
  const filingReq = decisionsProposalRequest(filing);
  const filingProp = parseDecisionsProposal(decisionsReply({
    proposal_kind: { type: 'choice', choice: 'standard-candidate', confidence: 0.99 },
    best_answer: { type: 'choice', choice: 'a0', confidence: 0.99 },
  }), filing, filingReq);
  assert.equal(filingProp.kind, 'agents');
  assert.equal(filingProp.answer, null);

  const teamReq = decisionsProposalRequest(team);
  const neverProp = parseDecisionsProposal(decisionsReply({
    is_never_list: { type: 'predicate', probability: 0.91 },
    proposal_kind: { type: 'choice', choice: 'standard-candidate', confidence: 0.95 },
    best_answer: { type: 'choice', choice: 'a0', confidence: 0.95 },
  }), team, teamReq);
  assert.equal(neverProp.kind, 'agents');

  assert.throws(() => parseDecisionsProposal({ answers: [] }, team, teamReq), /Decisions proposal invalid/);
});

test('proposeRulesWithDecisions and proposeRulesHybrid screen with Decisions and only call Luna for non-agents candidates', async () => {
  const { undecided } = learn(sampleWeek(), { carriers: noRules, minIntakes: 5 });
  const decCalls = [];
  const lunaCalls = [];

  const decisionsCall = async (/** @type {{ apiKey: string, body: any }} */ { apiKey, body }) => {
    assert.equal(apiKey, 'oa-test');
    decCalls.push(body);
    const label = JSON.parse(body.input).question.label;
    if (label.includes('birth date')) {
      return decisionsReply({
        proposal_kind: { type: 'choice', choice: 'intake-path', confidence: 0.95 },
        best_intake_path: { type: 'choice', choice: 'drivers[].dob', confidence: 0.95 },
        best_concept: { type: 'choice', choice: 'driver.dob', confidence: 0.92 },
      });
    }
    return decisionsReply({ proposal_kind: { type: 'choice', choice: 'agents', confidence: 0.9 } });
  };

  const lunaCall = async (/** @type {{ apiKey: string, body: any }} */ { apiKey, body }) => {
    assert.equal(apiKey, 'oa-test');
    lunaCalls.push(body);
    return {
      status: 'completed',
      model: DEFAULT_MODEL,
      usage: { input_tokens: 800, output_tokens: 50 },
      output: [{
        type: 'message',
        role: 'assistant',
        content: [{
          type: 'output_text',
          text: JSON.stringify({
            kind: 'intake-path',
            intakePath: 'drivers[].dob',
            answer: NONE,
            mapping: [],
            ruleIds: [],
            explanation: 'Maps directly to the driver date of birth field.',
          }),
        }],
      }],
    };
  };

  const decOnly = await proposeRulesWithDecisions(undecided, { apiKey: 'oa-test', call: decisionsCall });
  assert.equal(decOnly.usage.modelCalls, 3);
  assert.equal(decOnly.usage.tokensIn, 1800);
  assert.equal(decOnly.usage.tokensOut, 0);
  assert.equal(decOnly.results.filter((r) => r.proposal?.kind === 'intake-path').length, 1);

  decCalls.length = 0;
  const vin = '1FTBR3X87MKA12345';
  const dob = undecided.find((c) => c.q === '9B03');
  dob.label += ' ' + vin;
  dob.options = [vin, 'Other'];
  const hybrid = await proposeRulesHybrid(undecided, {
    apiKey: 'oa-test',
    decisionsCall,
    lunaCall,
  });
  assert.equal(hybrid.usage.decisionsCalls, 3);
  assert.equal(hybrid.usage.lunaCalls, 1, 'Luna only drafted prose for the 1 non-agents candidate');
  for (const output of [decCalls, lunaCalls, hybrid]) {
    assert.ok(!JSON.stringify(output).includes(vin));
    assert.match(JSON.stringify(output), /birth date \[client\]/);
  }
  assert.equal(dob.options[0], vin);
  const dobResult = hybrid.results.find((r) => r.candidate.q === '9B03');
  assert.equal(dobResult?.proposal?.explanation, 'Maps directly to the driver date of birth field.');
  assert.equal(dobResult?.proposal?.concept, 'driver.dob');
});

test('rule-proposals CLI supports --provider luna|decisions|hybrid and validates OPENAI_API_KEY', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proposals-dec-'));
  try {
    const log = path.join(dir, 'usage.jsonl');
    const tests = path.join(dir, 'tests.txt');
    fs.writeFileSync(log, sampleWeek().map((e) => JSON.stringify(e)).join('\n'));
    fs.writeFileSync(tests, '');
    const script = path.join(ROOT, 'scripts/rule-proposals.mjs');
    const env = { ...process.env, OPENAI_API_KEY: '' };

    const out = execFileSync(process.execPath, [script, log, '--tests', tests, '--provider', 'decisions'], { encoding: 'utf8', env });
    assert.match(out, /Rule proposals for questions left to the agent \(\d+\)/);

    const bad = spawnSync(process.execPath, [script, log, '--tests', tests, '--provider', 'other'], { encoding: 'utf8', env });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /Unsupported --provider/);

    const noKeyDec = spawnSync(process.execPath, [script, log, '--tests', tests, '--live', '--provider', 'decisions'], { encoding: 'utf8', env });
    assert.notEqual(noKeyDec.status, 0);
    assert.match(noKeyDec.stderr, /OPENAI_API_KEY/);

    const noKeyHyb = spawnSync(process.execPath, [script, log, '--tests', tests, '--live', '--provider', 'hybrid'], { encoding: 'utf8', env });
    assert.notEqual(noKeyHyb.status, 0);
    assert.match(noKeyHyb.stderr, /OPENAI_API_KEY/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
