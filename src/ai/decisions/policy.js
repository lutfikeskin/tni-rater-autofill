export const DECISIONS_MODEL = 'gpt-6-luna';
export const DECISIONS_API_URL = 'https://api.openai.com/v1/decisions';
export const DECISIONS_POLICY_VERSION = 'openai-decisions-v1';
// Allow 10 s beyond the proxy's 35 s (server/service/requests.mjs) for its response or 504.
export const TIMEOUT_MS = 45_000;
export const MAX_QUESTIONS = 400;
export const MAX_CHOICE_OPTIONS = 255;
export const MAX_REQUEST_CHARS = 220_000;
export const DEFAULT_THRESHOLDS = Object.freeze({
  pickProb: 0.85,
  confidence: 0.85,
  margin: 0.15,
  sufficientProb: 0.85,
  conflictMaxProb: 0.4,
  autoPickProb: 0.9,
  autoConfidence: 0.85,
  autoMargin: 0.3,
  autoSufficientProb: 0.85,
  autoConflictMaxProb: 0.2,
  noteNtlProb: 0.5,
  noteGlProb: 0.5,
  noteCoverageChangeProb: 0.5,
  noteYearsStatedProb: 0.5,
  noteTrapProb: 0.65,
  verifySupportProb: 0.75,
  verifyMaxRiskProb: 0.25,
  nameProb: 0.85,
});

/** @type {ReadonlyArray<{ key: 'driverExclusion' | 'ownerNotDriving' | 'trailerInterchange' | 'filingsMentioned' | 'priorLapse' | 'ownershipSplit', code: string, path: string, instruction: string, message: (line: string) => string }>} */
export const NOTE_TRAP_DETECTORS = Object.freeze([
  {
    key: 'driverExclusion',
    code: 'ai.driver-exclusion',
    path: 'drivers',
    instruction:
      'does this line mention excluding a driver, a driver who should not be rated/listed, or a driver exclusion form? Return true only if it mentions driver exclusion; otherwise false.',
    message: (line) =>
      `AI assistant: notes may mention a driver exclusion: "${line}". Confirm driver exclusion status on the quote.`,
  },
  {
    key: 'ownerNotDriving',
    code: 'ai.owner-not-driving',
    path: 'applicant.ownerDrives',
    instruction:
      'does this line state that the business owner does not drive, only dispatches/manages, or should not be listed as a driver? Return true only if it states the owner does not drive; otherwise false.',
    message: (line) =>
      `AI assistant: notes may say the owner does not drive: "${line}". Check Owner drives in client details.`,
  },
  {
    key: 'trailerInterchange',
    code: 'ai.trailer-interchange',
    path: 'trailerInfo.interchange',
    instruction:
      'does this line mention trailer interchange, non-owned trailer coverage, or UIIA trailer coverage? Return true only if it mentions trailer interchange or non-owned trailer coverage; otherwise false.',
    message: (line) =>
      `AI assistant: notes may mention trailer interchange or non-owned trailer coverage: "${line}". Check Trailer details.`,
  },
  {
    key: 'filingsMentioned',
    code: 'ai.filings-mentioned',
    path: 'operations.filings',
    instruction:
      'does this line mention federal or state insurance filings (such as MCS-90, BMC-91, BMC-34, Form E, Form H, SR-22, UIIA, or state DOT filings)? Return true only if it mentions insurance filings; otherwise false.',
    message: (line) =>
      `AI assistant: notes may mention insurance filings: "${line}". Verify Filings in Operations.`,
  },
  {
    key: 'priorLapse',
    code: 'ai.prior-lapse',
    path: 'priorInsurance',
    instruction:
      'does this line mention a lapse in coverage, cancelled/expired prior policy, or no prior commercial auto insurance? Return true only if it indicates a prior lapse, cancellation, or no prior insurance; otherwise false.',
    message: (line) =>
      `AI assistant: notes may mention a prior coverage lapse or cancellation: "${line}". Check Prior insurance.`,
  },
  {
    key: 'ownershipSplit',
    code: 'ai.ownership-split',
    path: 'operations.vehicleOwnership',
    instruction:
      'does this line mention split or special vehicle/trailer ownership (such as leased to a motor carrier, titled under a different person/company, or financed/leased separately)? Return true only if it describes split, leased, or third-party ownership/registration; otherwise false.',
    message: (line) =>
      `AI assistant: notes may mention split or special vehicle/trailer ownership: "${line}". Verify ownership and registrant details.`,
  },
]);

/**
 * @typedef {typeof DEFAULT_THRESHOLDS} DecisionsThresholds
 * @typedef {{ value: string, description: string }} ChoiceOption
 * @typedef {{ label: string, description: string }} ScoreLevel
 * @typedef {{ type: 'predicate', name: string, instructions: string }} PredicateQuestion
 * @typedef {{ type: 'choice', name: string, instructions: string, choices: ChoiceOption[] }} ChoiceQuestion
 * @typedef {{ type: 'score', name: string, instructions: string, levels: ScoreLevel[] }} ScoreQuestion
 * @typedef {PredicateQuestion | ChoiceQuestion | ScoreQuestion} DecisionQuestion
 * @typedef {{ model: string, input: string, questions: DecisionQuestion[] }} DecisionsRequestBody
 * @typedef {{ type: 'predicate', name: string, probability: number }} PredicateAnswer
 * @typedef {{ type: 'choice', name: string, choice: string, probabilities?: Array<{ value: string, probability: number }>, confidence: number }} ChoiceAnswer
 * @typedef {{ type: 'score', name: string, score: number, probabilities?: Array<{ value: number, label: string, probability: number }>, confidence: number }} ScoreAnswer
 * @typedef {PredicateAnswer | ChoiceAnswer | ScoreAnswer} DecisionAnswer
 * @typedef {{ model: string, answers: DecisionAnswer[], usage?: { input_tokens?: number, input_tokens_details?: { cached_tokens?: number, cache_write_tokens?: number }, output_tokens?: number, output_tokens_details?: { reasoning_tokens?: number }, total_tokens?: number } }} DecisionsResponseJson
 * @typedef {{ url: string, token?: string }} DecisionsProxy
 * @typedef {{ apiKey?: string, proxy?: DecisionsProxy | null }} DecisionsConfig
 * @typedef {{ tokensIn: number, tokensOut: number, modelCalls: number, reasoningTokens: number, cachedTokens: number, cacheWriteTokens: number }} DecisionsUsage
 */
