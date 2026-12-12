// Bounds and validation for the two permitted OpenAI request formats.

// What /v1/luna passes on: the fixed model and the bounds src/ai/luna.js keeps (request()), so the
// server's key can't be used for another model, tools, stored responses or a larger request. The
// instructions, the message and the schema are the caller's: whoever has the upload token (it ships
// in the extension) can ask questions of their own, within the daily limit, and use up that day's
// limit for every agent. Kept here: the deployed server has no src/.
export const LUNA_MODEL = 'gpt-6-luna';
const LUNA_FIELDS = new Set([
  'model',
  'store',
  'reasoning',
  'max_output_tokens',
  'instructions',
  'input',
  'text',
]);
// Above the panel's own bound (MAX_REQUEST_CHARS in src/ai/luna.js, 120,000), so whatever it sends
// passes; 48,000 until 2026-11-07 (audit AI-01). Raise it here, and deploy, before the panel's.
export const LUNA_MAX_CHARS = 160_000;
const LUNA_MAX_OUTPUT = 4096;
// Shorter than the panel's own wait (TIMEOUT_MS, 55 s, src/ai/luna.js), so the panel gets this
// server's 504 instead of giving up first while the call goes on (audit 2026-11-07, AI-09).
export const LUNA_TIMEOUT_MS = 45_000;
export const LUNA_DAILY_LIMIT = 5000;

// RATER_LUNA_DAILY_LIMIT: unset or blank is LUNA_DAILY_LIMIT; a whole number is the limit, 0
// refusing every request (429). Anything else is 0 too, so a mistyped limit spends nothing.
export function lunaDailyLimitFrom(raw, fallback = LUNA_DAILY_LIMIT) {
  if (raw == null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}
// What a day of Luna may cost, in tokens (OpenAI's usage: input plus output, reasoning included)
// (audit 2026-11-07, SRV-12: the request count alone was blind to cost). The pilot's busiest day was
// 84 requests of about 3,100 input and 350 output tokens, about 290,000; this is over 30 times that.
// RATER_LUNA_DAILY_TOKENS reads like RATER_LUNA_DAILY_LIMIT: blank is this, 0 or a mistyped value
// refuses every request. A request that starts under the budget may end over it.
export const LUNA_DAILY_TOKENS = 10_000_000;
export const lunaDailyTokensFrom = (raw) => lunaDailyLimitFrom(raw, LUNA_DAILY_TOKENS);
// Why this body may not go to OpenAI: null when it may.
export function lunaRequestError(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'body is not an object';
  const extra = Object.keys(b).find((k) => !LUNA_FIELDS.has(k));
  if (extra) return `${extra} is not allowed`;
  if (b.model !== LUNA_MODEL) return `model must be ${LUNA_MODEL}`;
  if (b.store !== false) return 'store must be false';
  if (!(b.reasoning && Object.keys(b.reasoning).length === 1 && b.reasoning.effort === 'low'))
    return 'reasoning must be { effort: low }';
  if (
    !(
      Number.isSafeInteger(b.max_output_tokens) &&
      b.max_output_tokens > 0 &&
      b.max_output_tokens <= LUNA_MAX_OUTPUT
    )
  )
    return `max_output_tokens must be 1..${LUNA_MAX_OUTPUT}`;
  if (typeof b.instructions !== 'string') return 'instructions must be text';
  if (
    !(
      Array.isArray(b.input) &&
      b.input.length === 1 &&
      b.input[0]?.role === 'user' &&
      typeof b.input[0].content === 'string' &&
      Object.keys(b.input[0]).length === 2
    )
  )
    return 'input must be one user message';
  if (b.text?.format?.type !== 'json_schema' || b.text.format.strict !== true)
    return 'text.format must be a strict json_schema';
  if (JSON.stringify(b).length > LUNA_MAX_CHARS) return 'request too large';
  return null;
}

// What /v1/decisions passes on: the fixed OpenAI Decisions model and bounded question contract
// (src/ai/decisions.js, src/ai/guardian.js), so the server's OPENAI_API_KEY
// cannot be used for arbitrary models, unknown parameters (such as `store`), or unbounded payloads.
// Kept here: the deployed server has no src/.
export const DECISIONS_MODEL = 'gpt-6-luna';
export const DECISIONS_URL = 'https://api.openai.com/v1/decisions';
const DECISIONS_FIELDS = new Set(['model', 'input', 'questions']);
const DECISIONS_QUESTION_TYPES = new Set(['predicate', 'choice', 'score']);
const DECISIONS_PREDICATE_FIELDS = new Set(['type', 'name', 'instructions']);
const DECISIONS_CHOICE_FIELDS = new Set(['type', 'name', 'instructions', 'choices']);
const DECISIONS_SCORE_FIELDS = new Set(['type', 'name', 'instructions', 'levels']);
export const DECISIONS_MAX_CHARS = 240_000;
export const DECISIONS_MAX_QUESTIONS = 400;
export const DECISIONS_MAX_OPTIONS = 255;
export const DECISIONS_MAX_SCORE_LEVELS = 10;
export const DECISIONS_TIMEOUT_MS = 35_000;
export const DECISIONS_DAILY_LIMIT = 10_000;
export const DECISIONS_DAILY_TOKENS = 50_000_000;
export const decisionsDailyLimitFrom = (raw) => lunaDailyLimitFrom(raw, DECISIONS_DAILY_LIMIT);
export const decisionsDailyTokensFrom = (raw) => lunaDailyLimitFrom(raw, DECISIONS_DAILY_TOKENS);

// Why this body may not go to OpenAI Decisions: null when it may.
export function decisionsRequestError(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'body is not an object';
  const extra = Object.keys(b).find((k) => !DECISIONS_FIELDS.has(k));
  if (extra) return `${extra} is not allowed`;
  if (b.model !== DECISIONS_MODEL) return `model must be ${DECISIONS_MODEL}`;
  if (typeof b.input !== 'string' || !b.input.length) return 'input must be non-empty text';
  if (
    !Array.isArray(b.questions) ||
    b.questions.length < 1 ||
    b.questions.length > DECISIONS_MAX_QUESTIONS
  ) {
    return `questions must be an array of 1..${DECISIONS_MAX_QUESTIONS} items`;
  }
  for (const q of b.questions) {
    if (!q || typeof q !== 'object' || Array.isArray(q)) return 'question must be an object';
    if (!DECISIONS_QUESTION_TYPES.has(q.type))
      return 'question type must be predicate, choice, or score';
    const allowed =
      q.type === 'predicate'
        ? DECISIONS_PREDICATE_FIELDS
        : q.type === 'choice'
          ? DECISIONS_CHOICE_FIELDS
          : DECISIONS_SCORE_FIELDS;
    const qExtra = Object.keys(q).find((k) => !allowed.has(k));
    if (qExtra) return `question field ${qExtra} is not allowed`;
    if (typeof q.name !== 'string' || !q.name.length || q.name.length > 120)
      return 'question name is invalid';
    if (typeof q.instructions !== 'string' || !q.instructions.length)
      return 'question instructions must be non-empty text';
    if (q.type === 'choice') {
      if (
        !Array.isArray(q.choices) ||
        q.choices.length < 2 ||
        q.choices.length > DECISIONS_MAX_OPTIONS
      ) {
        return `choice choices must have 2..${DECISIONS_MAX_OPTIONS} options`;
      }
      for (const c of q.choices) {
        if (!c || typeof c !== 'object' || Array.isArray(c))
          return 'choice option must be an object';
        const cKeys = Object.keys(c);
        if (
          cKeys.length !== 2 ||
          !Object.hasOwn(c, 'value') ||
          !Object.hasOwn(c, 'description') ||
          typeof c.value !== 'string' ||
          !c.value.length ||
          typeof c.description !== 'string'
        ) {
          return 'choice option must have value and description text';
        }
      }
    } else if (q.type === 'score') {
      if (
        !Array.isArray(q.levels) ||
        q.levels.length < 2 ||
        q.levels.length > DECISIONS_MAX_SCORE_LEVELS
      ) {
        return `score levels must have 2..${DECISIONS_MAX_SCORE_LEVELS} items`;
      }
      for (const lv of q.levels) {
        if (!lv || typeof lv !== 'object' || Array.isArray(lv))
          return 'score level must be an object';
        const lvKeys = Object.keys(lv);
        if (
          lvKeys.length !== 2 ||
          !Object.hasOwn(lv, 'label') ||
          !Object.hasOwn(lv, 'description') ||
          typeof lv.label !== 'string' ||
          !lv.label.length ||
          typeof lv.description !== 'string'
        ) {
          return 'score level must have label and description text';
        }
      }
    }
  }
  if (JSON.stringify(b).length > DECISIONS_MAX_CHARS) return 'request too large';
  return null;
}
