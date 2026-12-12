import {
  AssistError,
  LEAVE,
  neverReason,
  manualOnlyReason,
  isChoiceKind,
  otherRow,
  unitLabel,
  blankFieldStep,
} from '../common.js';
import { fieldInfo } from '../../schema.js';
import { DEFAULT_MODEL, isLunaModel, POLICY_VERSION } from './request.js';
// A cited source as the agent reads it on the suggestion's card: the intake field's label (with its
// driver, vehicle or trailer) and the value Luna was given, or the TNI rule's text, both shortened
// (audit 2026-11-07, AI-12: the card showed internal paths such as operations.hazPlacard).
const oneLine = (text) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const RULE_PREVIEW = 120;
export function citedSaid(source) {
  const clip = (text, n) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);
  if (source?.basis === 'tni_rule') return `TNI rule: ${clip(oneLine(source.rule), RULE_PREVIEW)}`;
  const path = String(source?.path ?? '');
  const unit = unitLabel(path);
  const value =
    source?.value === true
      ? 'Yes'
      : source?.value === false
        ? 'No'
        : clip(oneLine(source?.value), 80);
  return `${citedLabel(path)}${unit ? ` (${unit})` : ''}: ${value}`;
}

// A cited TNI rule's whole text, for the card to open, when its preview above is shortened (null:
// the preview is the whole rule). The agent checks a rule's exceptions against the client.
export function citedRuleFull(source) {
  if (source?.basis !== 'tni_rule') return null;
  const text = oneLine(source.rule);
  return text.length > RULE_PREVIEW ? `TNI rule: ${text}` : null;
}

// Facts Luna is given that the intake has no box for (common.js: an identifier as present or not,
// what code works out from the prior policy, Luna's own NTL flag from the claims box).
const DERIVED_LABELS = {
  'applicant.hasDOT': 'Has a USDOT #',
  'applicant.hasMC': 'Has an MC #',
  'computed.priorPolicyExpired': 'Prior policy expired (worked out from the intake)',
  'computed.noPriorInsurance': 'No prior insurance (worked out from the intake)',
  'claims.aiNtl': "NTL in the claims box or notes (the AI assistant's review)",
};
// A cited intake path's label: the schema's, else one of those, else its last part in words
// ("aiNtl" → "Ai ntl"), never the path itself.
function citedLabel(path) {
  const derived = DERIVED_LABELS[path.replace(/\[\d+\]/g, '[]')];
  if (derived) return derived;
  const { label } = fieldInfo(path);
  if (label !== path) return label;
  const words = (path.split('.').pop() ?? '')
    .replace(/\[\d+\]/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();
  return words ? `${words[0].toUpperCase()}${words.slice(1)}` : 'Intake fact';
}

// Parse the HTTP envelope ourselves; output_text is an SDK convenience, not the wire contract.
export function responseData(json) {
  if (json?.status !== 'completed' || !isLunaModel(json.model) || !Array.isArray(json.output)) {
    throw new AssistError(
      'The AI assistant returned an incomplete response or an unexpected model. Nothing was applied.',
    );
  }
  const parts = [];
  for (const item of json.output) {
    if (item.type === 'reasoning') continue;
    if (item.type !== 'message' || item.role !== 'assistant' || !Array.isArray(item.content)) {
      throw new AssistError(
        'The AI assistant returned an unexpected response. Nothing was applied.',
      );
    }
    for (const content of item.content) {
      if (content.type !== 'output_text' || typeof content.text !== 'string') {
        throw new AssistError(
          'The AI assistant did not provide a reviewable answer. Nothing was applied.',
        );
      }
      parts.push(content.text);
    }
  }
  if (parts.length !== 1 || parts[0].length > 64000)
    throw new AssistError('The AI assistant returned an invalid response. Nothing was applied.');
  try {
    return JSON.parse(parts[0]);
  } catch {
    throw new AssistError(
      'The AI assistant returned invalid structured output. Nothing was applied.',
    );
  }
}

export const exactKeys = (value, keys) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const shortList = (value) =>
  Array.isArray(value) &&
  value.length <= 4 &&
  value.every((x) => typeof x === 'string' && x.length <= 500);

export function parseResponse(json, items, body) {
  const data = responseData(json);
  const state = JSON.parse(body.input[0].content);
  if (
    !exactKeys(data, ['decisions']) ||
    !exactKeys(
      data.decisions,
      items.map((x) => x.id),
    )
  ) {
    throw new AssistError(
      'The AI assistant returned missing or unexpected decisions. Nothing was applied.',
    );
  }
  return items.map((item) => {
    const x = data.decisions[item.id];
    if (
      !exactKeys(x, [
        'option',
        'sourceIds',
        'explanation',
        'missingInformation',
        'conflicts',
        'nextStep',
      ]) ||
      typeof x.option !== 'string' ||
      !(x.option === LEAVE || Object.hasOwn(state.fields[item.id].options, x.option)) ||
      !shortList(x.sourceIds) ||
      !shortList(x.missingInformation) ||
      !shortList(x.conflicts) ||
      typeof x.explanation !== 'string' ||
      x.explanation.length > 2000 ||
      typeof x.nextStep !== 'string' ||
      x.nextStep.length > 500
    ) {
      throw new AssistError('The AI assistant returned an invalid decision. Nothing was applied.');
    }
    const evidenceSources = [...new Set(x.sourceIds)].map((id) =>
      Object.hasOwn(state.sources, id) ? state.sources[id] : null,
    );
    const validSource = (source) =>
      source &&
      ((source.basis === 'intake' &&
        typeof source.path === 'string' &&
        Object.hasOwn(source, 'value') &&
        !otherRow(source.path, state.fields[item.id], state.active ?? {})) ||
        (source.basis === 'tni_rule' && typeof source.rule === 'string'));
    // Why a field is left, for the usage counts (most specific first).
    const leaveWhy = neverReason(item)
      ? 'restricted'
      : x.missingInformation.length
        ? 'missing'
        : x.conflicts.length
          ? 'conflict'
          : x.option === LEAVE
            ? 'chose'
            : !evidenceSources.length || evidenceSources.some((x) => !validSource(x))
              ? 'noSource'
              : null;
    const leave = !!leaveWhy;
    const evidence = leave ? null : evidenceSources[0];
    const clarification = [...x.missingInformation, ...x.conflicts].join(' · ');
    return {
      ...item,
      choice: leave ? null : state.fields[item.id].options[x.option],
      leave,
      basis: evidence?.basis ?? 'none',
      intakePath:
        evidenceSources.length === 1 && evidence?.basis === 'intake' ? evidence.path : null,
      evidence,
      evidenceSources: leave ? [] : evidenceSources,
      cited: leave ? [] : evidenceSources.map(citedSaid),
      citedRules: leave ? [] : evidenceSources.map(citedRuleFull).filter(Boolean),
      // The TNI rules it cites, by rulebook id (for the log: ids only, no rule text or client data).
      ruleIds: leave
        ? []
        : [...new Set(x.sourceIds)].filter((id) => state.sources[id]?.basis === 'tni_rule'),
      model: json.model,
      provider: 'luna',
      policy: POLICY_VERSION,
      probability: null,
      confidence: null,
      margin: null,
      evidenceProbability: null,
      support: null,
      autoOk: false,
      checks: leave
        ? []
        : [
            'The choice is one of this field’s visible options.',
            'Every cited source exists in the supplied context.',
          ],
      leaveWhy,
      nextStep: leave
        ? (blankFieldStep(state.fields[item.id]) ?? (x.nextStep.trim() || null))
        : null,
      tip:
        [x.explanation, clarification].filter(Boolean).join(' · ') ||
        'The available facts do not establish an answer. Review it on the page.',
    };
  });
}

// A field too large for one request even alone: the agent's, said so, without a model call.
export const tooLargeLeave = (item) => ({
  ...item,
  choice: null,
  leave: true,
  basis: 'none',
  intakePath: null,
  evidence: null,
  evidenceSources: [],
  model: DEFAULT_MODEL,
  provider: 'luna',
  policy: POLICY_VERSION,
  probability: null,
  confidence: null,
  margin: null,
  evidenceProbability: null,
  support: null,
  autoOk: false,
  checks: [],
  leaveWhy: 'tooLarge',
  nextStep: null,
  tip: 'Too long for the AI assistant to review: its choices, with the intake and the rules, do not fit one request. Answer it on the page.',
});

export function verifyResponse(json, suggestions) {
  const data = responseData(json),
    picked = suggestions.filter((x) => !x.leave);
  if (
    !exactKeys(data, ['decisions']) ||
    !exactKeys(
      data.decisions,
      picked.map((x) => x.id),
    ) ||
    picked.some(
      (x) =>
        !exactKeys(data.decisions[x.id], ['supported', 'gap']) ||
        typeof data.decisions[x.id].supported !== 'boolean' ||
        typeof data.decisions[x.id].gap !== 'string' ||
        data.decisions[x.id].gap.length > 500,
    )
  ) {
    throw new AssistError(
      'The AI assistant returned an invalid evidence check. Nothing was applied.',
    );
  }
  return suggestions.map((x) =>
    x.leave
      ? x
      : data.decisions[x.id].supported
        ? { ...x, verified: true, autoOk: automaticChoiceAllowed(x) }
        : {
            ...x,
            choice: null,
            leave: true,
            autoOk: false,
            verified: false,
            evidence: null,
            evidenceSources: [],
            cited: [],
            citedRules: [],
            ruleIds: [],
            basis: 'none',
            intakePath: null,
            leaveWhy: 'unverified',
            tip: data.decisions[x.id].gap.trim()
              ? `The AI assistant could not verify an answer: ${data.decisions[x.id].gap.trim()}`
              : 'The AI assistant could not verify this answer against the supplied facts. Review it on the page.',
          },
  );
}

// A pick resting on intake text only as the client wrote it: every intake source it cites is text the
// client typed, a free-text box (the claims box, its other notes, the additional notes: kind 'textarea'
// in the schema) or a short text field (what they haul, which filings, the ELD brand, the radius as
// written: kind 'text'). Choices, yes/no answers, numbers, dates and states the intake form records
// aren't, nor a path the schema doesn't list (worked out by code, as computed.*). TNI rules cited
// beside it don't count, as rules can defer to what the notes say. That text is the client's, and a
// line in it could steer both calls, so such a pick stays a suggestion the agent approves on its row
// (audit 2026-11-07, AI-14; short fields included by the maintainer, 2026-11-07).
const CLIENT_TEXT = new Set(['text', 'textarea']);
export function restsOnClientText(sources) {
  const intake = (sources ?? []).filter((s) => s?.basis === 'intake');
  return (
    intake.length > 0 &&
    intake.every((s) => {
      const info = fieldInfo(String(s.path ?? ''));
      return 'section' in info && typeof info.kind === 'string' && CLIENT_TEXT.has(info.kind);
    })
  );
}

// The second model judgment checks support, not measured accuracy. Every automatic
// pick still needs agent approval before Continue; safety semantics are shared with the fill engine.
function automaticChoiceAllowed(x) {
  return (
    isLunaModel(x.model) &&
    x.applyable === true &&
    isChoiceKind(x.controlKind) &&
    x.options.includes(x.choice) &&
    !neverReason(x) &&
    !manualOnlyReason(x) &&
    x.evidenceSources.length > 0 &&
    !restsOnClientText(x.evidenceSources) &&
    String(x.choice).trim().toLowerCase() !==
      String(x.current ?? '')
        .trim()
        .toLowerCase()
  );
}
