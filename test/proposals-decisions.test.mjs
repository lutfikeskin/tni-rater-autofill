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
  return {
    answers: {
      is_attestation: { type: 'noul', noul: false, confidence: 0.96 },
      is_client_fact: { type: 'noul', noul: false, confidence: 0.92 },
      is_never_list: { type: 'noul', noul: false, confidence: 0.98 },
      proposal_kind: { type: 'choice', choice: 'agents', confidence: 0.9 },
      best_intake_path: { type: 'choice', choice: NONE, confidence: 0.9 },
      best_concept: { type: 'choice', choice: NONE, confidence: 0.9 },
      best_answer: { type: 'choice', choice: NONE, confidence: 0.9 },
      ...over,
    },
    usageMetadata: { promptTokenCount: 600 },
  };
}

test('decisionsProposalRequest builds bounded gemini-decision-1 questions (<= 255 options each) with no intake values', () => {
  const { undecided } = learn(sampleWeek(), { carriers: noRules, minIntakes: 5 });
  const team = undecided.find((/** @type {any} */ c) => c.q === '9B01');
  const req = decisionsProposalRequest(team);
  assert.ok(!req.tooLarge && req.body);
  assert.equal(req.body.model, DECISIONS_MODEL);
  const state = JSON.parse(req.body.input);
  assert.equal(state.question.label, 'Any team drivers?');
  assert.ok(!('record' in state) && !('intake' in state), 'no intake values sent');

  for (const key of ['is_attestation', 'is_client_fact', 'is_never_list', 'proposal_kind', 'best_intake_path', 'best_concept', 'best_answer']) {
    assert.ok(req.body.questions[key], `question ${key} present`);
  }
  assert.ok(Object.keys(req.body.questions.best_intake_path.criteria).length <= MAX_CHOICE_OPTIONS);
  assert.ok(Object.keys(req.body.questions.best_concept.criteria).length <= MAX_CHOICE_OPTIONS);
  assert.deepEqual(PROPOSAL_PROVIDERS, ['luna', 'decisions', 'hybrid']);
});

test('parseDecisionsProposal enforces agentsOwn and noul safety gates in code (never promotes attestations or client facts)', () => {
  const { undecided } = learn(sampleWeek(), { carriers: noRules, minIntakes: 5 });
  const team = undecided.find((/** @type {any} */ c) => c.q === '9B01');
  const dob = undecided.find((/** @type {any} */ c) => c.q === '9B03');
  const cert = undecided.find((/** @type {any} */ c) => c.q === '9B04');

  // Intake-path classification succeeds with concept
  const dobReq = decisionsProposalRequest(dob);
  const dobProp = parseDecisionsProposal(decisionsReply({
    proposal_kind: { type: 'choice', choice: 'intake-path', confidence: 0.94 },
    best_intake_path: { type: 'choice', choice: 'drivers[].dob', confidence: 0.95 },
    best_concept: { type: 'choice', choice: 'driver.dob', confidence: 0.93 },
  }), dob, dobReq);
  assert.equal(dobProp.kind, 'intake-path');
  assert.equal(dobProp.intakePath, 'drivers[].dob');
  assert.equal(dobProp.concept, 'driver.dob');

  // Attestation forced to agents even if model picks standard-candidate
  const certReq = decisionsProposalRequest(cert);
  const certProp = parseDecisionsProposal(decisionsReply({
    proposal_kind: { type: 'choice', choice: 'standard-candidate', confidence: 0.99 },
  }), cert, certReq);
  assert.equal(certProp.kind, 'agents');
  assert.equal(certProp.answer, null);

  // Client fact (MCS-90 filing) enforced by agentsOwn in code
  const filing = { ...team, label: 'Any MCS-90 filing?' };
  const filingReq = decisionsProposalRequest(filing);
  const filingProp = parseDecisionsProposal(decisionsReply({
    proposal_kind: { type: 'choice', choice: 'standard-candidate', confidence: 0.99 },
    best_answer: { type: 'choice', choice: 'a0', confidence: 0.99 },
  }), filing, filingReq);
  assert.equal(filingProp.kind, 'agents');
  assert.equal(filingProp.answer, null);

  // Never-list noul flag forces agents
  const teamReq = decisionsProposalRequest(team);
  const neverProp = parseDecisionsProposal(decisionsReply({
    is_never_list: { type: 'noul', noul: true, confidence: 0.91 },
    proposal_kind: { type: 'choice', choice: 'standard-candidate', confidence: 0.95 },
    best_answer: { type: 'choice', choice: 'a0', confidence: 0.95 },
  }), team, teamReq);
  assert.equal(neverProp.kind, 'agents');

  // Malformed response fails closed
  assert.throws(() => parseDecisionsProposal({ answers: {} }, team, teamReq), /Decisions proposal invalid/);
});

test('proposeRulesWithDecisions and proposeRulesHybrid screen with Decisions and only call Luna for non-agents candidates', async () => {
  const { undecided } = learn(sampleWeek(), { carriers: noRules, minIntakes: 5 });
  const decCalls = [];
  const lunaCalls = [];

  const decisionsCall = async (/** @type {{ apiKey: string, body: any }} */ { apiKey, body }) => {
    assert.equal(apiKey, 'gm-test');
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

  const decOnly = await proposeRulesWithDecisions(undecided, { apiKey: 'gm-test', call: decisionsCall });
  assert.equal(decOnly.usage.modelCalls, 3);
  assert.equal(decOnly.usage.tokensIn, 1800);
  assert.equal(decOnly.usage.tokensOut, 0);
  assert.equal(decOnly.results.filter((r) => r.proposal?.kind === 'intake-path').length, 1);

  decCalls.length = 0;
  const hybrid = await proposeRulesHybrid(undecided, {
    geminiApiKey: 'gm-test',
    openaiApiKey: 'oa-test',
    decisionsCall,
    lunaCall,
  });
  assert.equal(hybrid.usage.decisionsCalls, 3);
  assert.equal(hybrid.usage.lunaCalls, 1, 'Luna only drafted prose for the 1 non-agents candidate');
  const dobResult = hybrid.results.find((r) => r.candidate.q === '9B03');
  assert.equal(dobResult?.proposal?.explanation, 'Maps directly to the driver date of birth field.');
  assert.equal(dobResult?.proposal?.concept, 'driver.dob');
});

test('rule-proposals CLI supports --provider luna|decisions|hybrid and validates keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proposals-dec-'));
  try {
    const log = path.join(dir, 'usage.jsonl');
    const tests = path.join(dir, 'tests.txt');
    fs.writeFileSync(log, sampleWeek().map((e) => JSON.stringify(e)).join('\n'));
    fs.writeFileSync(tests, '');
    const script = path.join(ROOT, 'scripts/rule-proposals.mjs');
    const env = { ...process.env, OPENAI_API_KEY: '', GEMINI_API_KEY: '' };

    // Offline listing with --provider decisions works with no keys
    const out = execFileSync(process.execPath, [script, log, '--tests', tests, '--provider', 'decisions'], { encoding: 'utf8', env });
    assert.match(out, /Rule proposals for questions left to the agent \(\d+\)/);

    // Invalid --provider fails
    const bad = spawnSync(process.execPath, [script, log, '--tests', tests, '--provider', 'other'], { encoding: 'utf8', env });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /Unsupported --provider/);

    // --live --provider decisions requires GEMINI_API_KEY
    const noGem = spawnSync(process.execPath, [script, log, '--tests', tests, '--live', '--provider', 'decisions'], { encoding: 'utf8', env });
    assert.notEqual(noGem.status, 0);
    assert.match(noGem.stderr, /GEMINI_API_KEY/);

    // --live --provider hybrid requires both keys
    const noHyb = spawnSync(process.execPath, [script, log, '--tests', tests, '--live', '--provider', 'hybrid'], {
      encoding: 'utf8',
      env: { ...env, OPENAI_API_KEY: 'only-openai' },
    });
    assert.notEqual(noHyb.status, 0);
    assert.match(noHyb.stderr, /GEMINI_API_KEY/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
