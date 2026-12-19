// Offline rule proposals: for each question the learner finds left to the agent repeatedly with no
// suggestion (learn().undecided), Luna drafts one strict-schema proposal for the maintainer to
// decide. Never at runtime and never applied: the weekly review reads them as candidates.
//
//   intake-path         an intake field answers it (with, for a pick, how that field's values map
//                       to the page's options): a rule the maintainer writes by hand, after checking
//   standard-candidate  agents answer it the same way whatever the client: a question for TNI,
//                       which only TNI's recorded decision makes a standard (AGENTS.md)
//   agents              it stays with the agent: the client's decision, an attestation or a fact
//
// The model only chooses among what code supplies (the intake schema's paths, the options and
// answers seen, TNI's rule ids); code checks every proposal and scores it against the agents' final
// answers. What goes out: the question's text and options, the agents' answers and the intake
// fields their typed answers matched, as the usage log has them (client names already redacted),
// the intake schema and TNI's rulebook. No intake values.

import { callModel } from '../../src/ai/luna.js';
import { DECISIONS_MODEL, callDecisions } from '../../src/ai/decisions.js';
import { rulebookFor } from '../../src/ai/tni-rules.js';
import { CONCEPTS } from '../../src/concepts.js';
import { scrubReview } from './review-privacy.mjs';
import { intakeFields } from './proposals/inputs.mjs';
import { proposalRequest, parseProposal } from './proposals/luna.mjs';
import { decisionsProposalRequest, parseDecisionsProposal } from './proposals/decisions.mjs';

export {
  intakeFields,
  proposalRequest,
  parseProposal,
  decisionsProposalRequest,
  parseDecisionsProposal,
};
export { KINDS, NONE } from './proposals/inputs.mjs';
export { MAX_EXPLANATION } from './proposals/luna.mjs';
export { proposalsMarkdown } from './proposals/markdown.mjs';
/** @typedef {import('./proposals/inputs.mjs').Candidate} Candidate */
/** @typedef {import('./proposals/inputs.mjs').IntakeField} IntakeField */
/** @typedef {import('./proposals/inputs.mjs').Share} Share */
export const PROPOSAL_PROVIDERS = Object.freeze(['luna', 'decisions', 'hybrid']);

// How far a proposal agrees with what agents actually answered. A pick by its share of the agents'
// final answers; an intake field by the share of the typed answers that matched it. Otherwise not
// scored: a pick's intake field needs the intakes' values (the answer key's sheet checks those).
export function scoreProposal(p, c) {
  if (p.kind === 'standard-candidate') {
    if (!c.answers) return { agreement: null, basis: 'no agent answer to compare' };
    const agreed = c.agentAnswers.find((a) => a.value === p.answer)?.count ?? 0;
    return {
      agreement: agreed / c.answers,
      agreed,
      of: c.answers,
      basis: "the agents' final answers",
    };
  }
  if (p.kind === 'intake-path') {
    if (!c.typed)
      return {
        agreement: null,
        basis:
          "a pick's intake field needs the intakes' values: check it on the answer key's sheet",
      };
    const agreed = c.typedMatches.find((m) => m.value === p.intakePath)?.count ?? 0;
    return {
      agreement: agreed / c.typed,
      agreed,
      of: c.typed,
      basis: 'the typed answers that matched the field',
    };
  }
  return { agreement: null, basis: 'kept with the agent: nothing to compare' };
}

// Count a completed provider call even if validation rejects its reply.
// Decisions may supply only total_tokens and has no output counter.
/**
 * @param {{modelCalls: number, tokensIn: number, tokensOut: number}} usage
 * @param {{usage?: {input_tokens?: unknown, total_tokens?: unknown, output_tokens?: unknown}}} json
 * @param {'Luna' | 'Decisions'} provider
 */
function recordUsage(usage, json, provider) {
  usage.modelCalls++;
  if (provider === 'Decisions') {
    usage.tokensIn += Number(json?.usage?.input_tokens ?? json?.usage?.total_tokens) || 0;
  } else {
    usage.tokensIn += Number(json?.usage?.input_tokens) || 0;
    usage.tokensOut += Number(json?.usage?.output_tokens) || 0;
  }
}

/**
 * @template {{tooLarge?: boolean, body?: object}} Request
 * @template Proposal
 * @param {Candidate[]} candidates
 * @param {{apiKey: string, call: Function, max: number}} options
 * @param {(candidate: Candidate) => Request} request
 * @param {(json: unknown, candidate: Candidate, request: Request) => Proposal} parse
 * @param {'Luna' | 'Decisions'} provider
 */
async function draft(candidates, { apiKey, call, max }, request, parse, provider) {
  const results = [];
  const usage = { modelCalls: 0, tokensIn: 0, tokensOut: 0 };
  for (const candidate of candidates.slice(0, max)) {
    const c = scrubReview(candidate);
    if (c.label.includes('[client]') && !/[a-z0-9]/i.test(c.label.replaceAll('[client]', ''))) {
      results.push({ candidate: c, error: 'No question text remains after redaction.' });
      continue;
    }
    const req = request(c);
    if (req.tooLarge) {
      results.push({ candidate: c, error: 'Too much context for one request.' });
      continue;
    }
    try {
      const json = await call({ apiKey, body: req.body });
      recordUsage(usage, json, provider);
      const proposal = parse(json, c, req);
      results.push({ candidate: c, proposal, score: scoreProposal(proposal, c) });
    } catch (error) {
      results.push({
        candidate: c,
        error: error instanceof Error ? error.message : `${provider} failed.`,
      });
    }
  }
  return { results, usage, notDrafted: Math.max(0, candidates.length - max) };
}

/**
 * Drafts a proposal for each candidate, one request at a time, offline.
 * @param {Candidate[]} candidates  learn().undecided
 * @param {{ apiKey: string, call?: Function, max?: number, rules?: (carrier: string) => {id: string, kind: string, text: string}[], fields?: IntakeField[] }} options
 */
export async function proposeRules(
  candidates,
  { apiKey, call = callModel, max = 20, rules = rulebookFor, fields = intakeFields() },
) {
  return draft(
    candidates,
    { apiKey, call, max },
    (c) => proposalRequest(c, { rules: rules(c.carrier), fields }),
    parseProposal,
    'Luna',
  );
}

/**
 * Classify rule-proposal candidates offline using OpenAI Decisions (`gpt-6-luna`).
 * @param {Candidate[]} candidates
 * @param {{ apiKey: string, call?: Function, max?: number, rules?: (carrier: string) => {id: string, kind: string, text: string}[], fields?: IntakeField[], concepts?: Record<string, string>, model?: string }} options
 */
export async function proposeRulesWithDecisions(
  candidates,
  {
    apiKey,
    call = callDecisions,
    max = 20,
    rules = rulebookFor,
    fields = intakeFields(),
    concepts = CONCEPTS,
    model = DECISIONS_MODEL,
  },
) {
  return draft(
    candidates,
    { apiKey, call, max },
    (c) => decisionsProposalRequest(c, { rules: rules(c.carrier), fields, concepts, model }),
    parseDecisionsProposal,
    'Decisions',
  );
}

/**
 * Hybrid mode: OpenAI Decisions classifies/filters all candidates first; Luna Responses drafts full
 * prose and option mappings only for high-value non-`agents` candidates (both using OPENAI_API_KEY).
 * @param {Candidate[]} candidates
 * @param {{ apiKey: string, decisionsCall?: Function, lunaCall?: Function, max?: number, rules?: (carrier: string) => {id: string, kind: string, text: string}[], fields?: IntakeField[], concepts?: Record<string, string> }} options
 */
export async function proposeRulesHybrid(
  candidates,
  {
    apiKey,
    decisionsCall = callDecisions,
    lunaCall = callModel,
    max = 20,
    rules = rulebookFor,
    fields = intakeFields(),
    concepts = CONCEPTS,
  },
) {
  const screened = await proposeRulesWithDecisions(candidates, {
    apiKey,
    call: decisionsCall,
    max,
    rules,
    fields,
    concepts,
  });
  const results = [];
  const usage = {
    modelCalls: screened.usage.modelCalls,
    tokensIn: screened.usage.tokensIn,
    tokensOut: 0,
    decisionsCalls: screened.usage.modelCalls,
    lunaCalls: 0,
  };

  for (const item of screened.results) {
    if (item.error || item.proposal?.kind === 'agents') {
      results.push(item);
      continue;
    }
    const req = proposalRequest(item.candidate, { rules: rules(item.candidate.carrier), fields });
    if (req.tooLarge) {
      results.push(item);
      continue;
    }
    try {
      const json = await lunaCall({ apiKey, body: req.body });
      recordUsage(usage, json, 'Luna');
      usage.lunaCalls++;
      const proposal = {
        ...parseProposal(json, item.candidate, req),
        concept: item.proposal.concept ?? null,
      };
      results.push({
        candidate: item.candidate,
        proposal,
        score: scoreProposal(proposal, item.candidate),
      });
    } catch {
      // Fall back to the Decisions classification if Luna fails or is refused.
      results.push(item);
    }
  }

  return { results, usage, notDrafted: screened.notDrafted };
}
