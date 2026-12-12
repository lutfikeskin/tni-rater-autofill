import { DECISIONS_MODEL, MAX_CHOICE_OPTIONS } from '../../../src/ai/decisions.js';
import { CONCEPTS } from '../../../src/concepts.js';
import { rulebookFor } from '../../../src/ai/tni-rules.js';
import { agentsOwn } from '../learn.mjs';
import { KINDS, NONE, evidence, intakeFields, observedAnswers } from './inputs.mjs';
/** @import { Candidate, IntakeField } from './inputs.mjs' */

const MAX_DECISIONS_OPTS = MAX_CHOICE_OPTIONS - 1; // Reserve 1 slot for NONE (__none__)

/**
 * Build an OpenAI Decisions API request to classify a rule-proposal candidate.
 * @param {Candidate} c
 * @param {{ rules?: {id: string, kind: string, text: string}[], fields?: IntakeField[], concepts?: Record<string, string>, model?: string, limit?: number }} [options]
 */
export function decisionsProposalRequest(
  c,
  {
    rules = rulebookFor(c.carrier),
    fields = intakeFields(),
    concepts = CONCEPTS,
    model = DECISIONS_MODEL,
    limit = 220_000,
  } = {},
) {
  const answers = observedAnswers(c).slice(0, MAX_DECISIONS_OPTS);
  const pathList = fields.slice(0, MAX_DECISIONS_OPTS);
  const conceptEntries = Object.entries(concepts).slice(0, MAX_DECISIONS_OPTS);

  const state = evidence(c, rules);
  const questions = [
    {
      type: 'predicate',
      name: 'is_attestation',
      instructions:
        'True if this carrier question is an attestation, declaration, consent, signature, or legal acknowledgment that must stay with the agent; false if it is a normal underwriting, vehicle, driver, or coverage question.',
    },
    {
      type: 'predicate',
      name: 'is_client_fact',
      instructions:
        'True if this question asks for a client-specific fact not recorded on the intake (such as filings, MVR/CLUE, loss runs, ownership confirmation, or client-specific underwriting facts) that must never become a fixed agency standard; false if directly on the intake or an agency-level standard/workflow choice.',
    },
    {
      type: 'predicate',
      name: 'is_never_list',
      instructions:
        'True if this question touches a restricted safety boundary (MVR/CLUE report orders, driver exclusions, payment/billing/bank/SSN, binding, purchasing, or submitting); false otherwise.',
    },
    {
      type: 'choice',
      name: 'proposal_kind',
      instructions: 'Classify how this carrier question should be handled in TNI autofill rules.',
      choices: [
        {
          value: 'intake-path',
          description: 'An existing intake schema field directly answers this question.',
        },
        {
          value: 'standard-candidate',
          description:
            'Agents consistently give the same fixed agency answer regardless of client (never for attestations or client facts).',
        },
        {
          value: 'agents',
          description:
            'Must stay with the agent (client-dependent fact, attestation, safety boundary, or ambiguous).',
        },
      ],
    },
    {
      type: 'choice',
      name: 'best_intake_path',
      instructions:
        'Which intake schema field path best answers this question, or __none__ if none fits?',
      choices: [
        ...pathList.map((f) => ({ value: f.path, description: `${f.label} (${f.kind})` })),
        { value: NONE, description: 'No intake schema field answers this question.' },
      ],
    },
    {
      type: 'choice',
      name: 'best_concept',
      instructions:
        'Which TNI concept catalog entry best matches what this question is about, or __none__ if none fits?',
      choices: [
        ...conceptEntries.map(([id, desc]) => ({ value: id, description: desc })),
        { value: NONE, description: 'No existing concept matches this question.' },
      ],
    },
  ];

  if (answers.length >= 1) {
    questions.push({
      type: 'choice',
      name: 'best_answer',
      instructions:
        'If this is a standard-candidate, which observed option/answer is the fixed candidate answer, or __none__?',
      choices: [
        ...answers.map((a, i) => ({ value: `a${i}`, description: a })),
        { value: NONE, description: 'No single fixed answer applies.' },
      ],
    });
  }

  const body = { model, input: JSON.stringify(state), questions };
  if (JSON.stringify(body).length > limit) return { tooLarge: true };
  return {
    body,
    answers,
    answerMap: Object.fromEntries(answers.map((a, i) => [`a${i}`, a])),
    paths: new Set(pathList.map((f) => f.path)),
    concepts: new Set(conceptEntries.map(([id]) => id)),
    hasBestAnswer: answers.length >= 1,
  };
}

function probability(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}
function readDecisionPredicate(byName, id) {
  const a = byName.get(id);
  if (!a || a.type !== 'predicate' || !probability(a.probability)) {
    throw new Error(`Decisions proposal invalid: missing or malformed ${id}.`);
  }
  return { value: a.probability >= 0.5, probability: a.probability };
}

function readDecisionChoice(byName, id, allowed) {
  const a = byName.get(id);
  if (
    !a ||
    a.type !== 'choice' ||
    typeof a.choice !== 'string' ||
    !allowed.has(a.choice) ||
    !probability(a.confidence)
  ) {
    throw new Error(`Decisions proposal invalid: missing or malformed ${id}.`);
  }
  return { value: a.choice, confidence: a.confidence };
}

/**
 * Parse an OpenAI Decisions proposal classification (fail-closed; enforces `agentsOwn` in code).
 * @param {unknown} json
 * @param {Candidate} c
 * @param {ReturnType<typeof decisionsProposalRequest>} req
 */
export function parseDecisionsProposal(json, c, req) {
  if (!json || typeof json !== 'object' || !('answers' in json) || !Array.isArray(json.answers)) {
    throw new Error('Decisions proposal invalid: missing answers.');
  }
  const byName = new Map(
    json.answers.filter((a) => a && typeof a.name === 'string').map((a) => [a.name, a]),
  );
  const attestation = readDecisionPredicate(byName, 'is_attestation');
  const clientFact = readDecisionPredicate(byName, 'is_client_fact');
  const neverList = readDecisionPredicate(byName, 'is_never_list');
  const kindAns = readDecisionChoice(byName, 'proposal_kind', new Set(KINDS));
  const pathAns = readDecisionChoice(byName, 'best_intake_path', new Set([...req.paths, NONE]));
  const conceptAns = readDecisionChoice(byName, 'best_concept', new Set([...req.concepts, NONE]));
  const answerAns = req.hasBestAnswer
    ? readDecisionChoice(byName, 'best_answer', new Set([...Object.keys(req.answerMap), NONE]))
    : { value: NONE, confidence: 1 };

  const own = agentsOwn(c);
  const restricted = Boolean(own) || attestation.value || neverList.value;
  let kind = kindAns.value;
  if (restricted || (kind === 'standard-candidate' && clientFact.value)) {
    kind = 'agents';
  }

  const rawPath = pathAns.value === NONE ? null : pathAns.value;
  const rawAnswer = answerAns.value === NONE ? null : (req.answerMap[answerAns.value] ?? null);
  const concept = conceptAns.value === NONE ? null : conceptAns.value;

  if (kind === 'intake-path' && !rawPath) kind = 'agents';
  if (kind === 'standard-candidate' && !rawAnswer) kind = 'agents';

  const intakePath = kind === 'intake-path' ? rawPath : null;
  const answer = kind === 'standard-candidate' ? rawAnswer : null;
  const explanation =
    kind === 'intake-path'
      ? `Decisions classifier mapped to \`${intakePath}\` (confidence ${Math.round(kindAns.confidence * 100)}%).`
      : kind === 'standard-candidate'
        ? `Decisions classifier flagged "${answer}" as a standard-candidate (confidence ${Math.round(kindAns.confidence * 100)}%).`
        : own
          ? `Kept with agent (${own === 'attestation' ? 'attestation' : 'client fact'} enforced in code).`
          : 'Decisions classifier kept this question with the agent.';

  return {
    kind,
    intakePath,
    answer,
    mapping: [],
    ruleIds: [],
    concept,
    explanation,
    confidence: kindAns.confidence,
    safetyFlags: {
      attestation: attestation.value,
      clientFact: clientFact.value,
      neverList: neverList.value,
    },
  };
}
