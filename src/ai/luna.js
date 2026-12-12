// Luna resolves bounded choices; code gates automatic picks and the agent approves them.
import { AssistError } from './common.js';
import { rulebookFor } from './tni-rules.js';
import { POLICY_VERSION, MAX_REQUEST_CHARS, OLD_SERVER_CHARS, promptHash } from './luna/request.js';
import { responseData, parseResponse, tooLargeLeave, verifyResponse } from './luna/response.js';
import { buildVerification, requestGroups } from './luna/verification.js';
import { callModel, OldServerLimit, traced, addUsage, emptyUsage } from './luna/transport.js';

export { firstNameOf, NAME_GUESSES } from './review-names.js';
export { claimsTruncated, noteLines } from './review-notes.js';
export { DEFAULT_MODEL, isLunaModel, API_URL, buildRequest } from './luna/request.js';
export {
  POLICY_VERSION,
  MAX_REQUEST_CHARS,
  OLD_SERVER_CHARS,
  promptHash,
  responseData,
  parseResponse,
  verifyResponse,
  buildVerification,
  callModel,
};
export { TIMEOUT_MS } from './luna/transport.js';

// A pick resting on intake text only as the client wrote it: every intake source it cites is text the
// client typed, a free-text box (the claims box, its other notes, the additional notes: kind 'textarea'
// in the schema) or a short text field (what they haul, which filings, the ELD brand, the radius as
// written: kind 'text'). Choices, yes/no answers, numbers, dates and states the intake form records
// aren't, nor a path the schema doesn't list (worked out by code, as computed.*). TNI rules cited
// beside it don't count, as rules can defer to what the notes say. That text is the client's, and a
// line in it could steer both calls, so such a pick stays a suggestion the agent approves on its row
// (audit 2026-11-07, AI-14; short fields included by the maintainer, 2026-11-07).
export { restsOnClientText, citedSaid, citedRuleFull } from './luna/response.js';

// TNI's server refused a request as larger than it takes: one from before 2026-11-07, whose bound is
// OLD_SERVER_CHARS (its 400 "request too large", or 413 over twice that, when it may also cut the
// connection first). Nothing was sent to OpenAI or counted against the day's limit.
export { OldServerLimit };

// Claims-box review. Clients also write coverage wishes in the claims box, which the form's
// coverage boxes don't show. Code splits it into lines; one Luna call says, per line, whether it
// names non-trucking liability (NTL / bobtail) and whether it asks for coverage the form doesn't
// have ticked. Flags only, for the agent (Intake check items): nothing is filled or ticked.
// Since 2026-10-09 it also reads how long the business has run ("in Biz for 3+ years"), which the
// form's year-established box often lacks: Luna copies the number of years or the start year the
// line states, code works out the years and says so when they differ from the intake's (a blank
// there quotes as a new venture).
// Since 2026-10-10 it also says whether a line mentions general liability (GL): Progressive's other
// business coverages are None of the above unless the notes say the client has GL, so the first
// such line becomes an Intake check item whose button sets coverage.hasGl (the agent's edit; not
// coverage.gl, which asks for a GL quote). Also when the form asks for GL (TNI, 2026-10-19: the
// request alone keeps None of the above, so only the notes can say they have it).
// The evidence is the line itself, code-split from the box: Luna only flags it.
// The years the carrier rules use: the intake's years in business, else its years under own
// authority; null is TNI's blank-intake standard (0 years, a new venture). A range in the notes the
// reader left to the agent (TNI, 2026-10-27: answer to PR question V7) is neither: `yearsRange`;
// nor is another statement of years in business it didn't take (round-6 answer 4): `yearsUnread`.
export * from './luna/notes.js';
export * from './luna/names.js';

// Groups of a page asked at the same time.
const GROUPS_AT_ONCE = 2;
// A failed or dropped review carries its prompt hash too (error.promptHash), so its log can be told
// apart by the instructions and rules that produced it.
export async function suggest(items, context, config, options = {}) {
  const prompt = await promptHash(context.carrier);
  try {
    return await reviewPage(items, context, config, options, prompt);
  } catch (error) {
    if (error && typeof error === 'object') error.promptHash = prompt;
    throw error;
  }
}

async function reviewPage(
  items,
  context,
  config,
  { call: send = callModel, isStale = () => false, trace = null, capture = null },
  prompt,
) {
  const call = trace ? traced(send, trace) : send;
  const counters = emptyUsage();
  const fresh = () => {
    if (isStale())
      throw new AssistError('The page or intake changed. Run Fill again for fresh suggestions.');
  };
  // Counted as soon as a call returns, before it is checked or found stale: its tokens were spent.
  const usage = (json) => addUsage(counters, json);
  try {
    return await reviewGroups(items, context, config, {
      call,
      fresh,
      usage,
      counters,
      prompt,
      capture: capture ? safeCapture(capture, context.carrier, prompt) : null,
    });
  } catch (error) {
    // A review that fails or is dropped still says what it spent (the panel logs it with the error).
    if (error && typeof error === 'object') error.usage = { ...counters };
    throw error;
  }
}

// What one group of a page review saw and answered, for the usage log (ai_context, assistant.js), so
// a live review can be scored and asked again of another model or prompt (scripts/ai-cases.mjs):
// `request`, the data the first call sent (what the model saw besides the instructions), its rules as
// ids only where the build's rulebook states them as sent (the event's commit and promptHash name
// them; one an agent's own default rewrote keeps its text); `refs`, each question's code and key by
// its id in the request; `answer` and `check`, both calls' answers as code read them (null when not
// asked or not read); `error`, why the group stopped. Never stops or changes the review.
function safeCapture(capture, carrier, promptHash) {
  const base = new Map(rulebookFor(carrier).map((rule) => [rule.id, rule.text]));
  const read = (json) => {
    try {
      return json ? responseData(json) : null;
    } catch {
      return null;
    }
  };
  return ({ batch, body, json, checked, error }) => {
    try {
      const request = JSON.parse(body.input[0].content);
      for (const [id, source] of Object.entries(request.sources ?? {})) {
        if (source?.basis === 'tni_rule' && base.get(id) === source.rule)
          request.sources[id] = { basis: 'tni_rule' };
      }
      capture({
        engine: 'luna',
        policy: POLICY_VERSION,
        model: json?.model ?? null,
        promptHash,
        request,
        refs: Object.fromEntries(batch.map((x) => [x.id, { q: x.q ?? null, key: x.key ?? null }])),
        answer: read(json),
        check: read(checked),
        error: error ? String(error.message ?? error).slice(0, 200) : null,
      });
    } catch {
      /* the log never stops a review */
    }
  };
}

async function reviewGroups(
  items,
  context,
  config,
  { call, fresh, usage, counters, prompt, capture = null },
) {
  const suggestions = [];
  let limit = MAX_REQUEST_CHARS,
    { groups, tooLarge } = requestGroups(items, context, limit);
  // None fits: the review stops before any paid call.
  if (!groups.length && tooLarge.length) throw tooLarge[0].error;
  for (const { at } of tooLarge) suggestions[at] = tooLargeLeave(items[at]);
  // One group: its choices, then the evidence check of what it picked, both required.
  const review = async ({ batch, body }) => {
    let json = null,
      checked = null,
      error = null,
      asked = false;
    try {
      fresh();
      asked = true;
      json = await call({ apiKey: config.apiKey, proxy: config.proxy, body });
      usage(json);
      fresh();
      let parsed = parseResponse(json, batch, body);
      if (parsed.some((x) => !x.leave)) {
        checked = await call({
          apiKey: config.apiKey,
          proxy: config.proxy,
          body: buildVerification(parsed, context, { limit }),
        });
        usage(checked);
        fresh();
        parsed = verifyResponse(checked, parsed);
      }
      return parsed;
    } catch (e) {
      error = e;
      throw e;
    } finally {
      // A group never asked (stale before its first call) saw nothing.
      if (capture && asked) capture({ batch, body, json, checked, error });
    }
  };
  // Up to GROUPS_AT_ONCE groups are asked at the same time (audit 2026-11-07, AI-09: one after the
  // other, a page of 3 groups was 6 calls in a row). Each still needs both its calls, results go in
  // the questions' order, and the first failure in that order is the review's, once every group of
  // the wave has ended, so what they spent is counted.
  for (let i = 0; i < groups.length; ) {
    const wave = groups.slice(i, i + GROUPS_AT_ONCE);
    const ended = await Promise.allSettled(wave.map(review));
    let k = 0;
    for (; k < ended.length; k++) {
      const done = ended[k];
      if (done.status !== 'fulfilled') break;
      done.value.forEach((x, j) => {
        suggestions[wave[k].at[j]] = x;
      });
    }
    if (k === ended.length) {
      i += wave.length;
      continue;
    }
    const failed = ended[k],
      error = failed.status === 'rejected' ? failed.reason : undefined,
      { at } = wave[k];
    // TNI's server from before 2026-11-07: the questions not yet reviewed are planned again at its
    // bound, before any further paid call, and this group is asked again in the new plan (a group
    // after it in the same wave too: its answer, if any, is not used).
    if (!(error instanceof OldServerLimit) || limit === OLD_SERVER_CHARS) throw error;
    limit = OLD_SERVER_CHARS;
    const again = requestGroups(items, context, limit, at[0]);
    // Nothing reviewed and nothing fits that server: the review stops, as when none fits at all
    // (not cached as leaves, so the next fill asks again).
    if (i + k === 0 && !again.groups.length) throw again.tooLarge[0]?.error ?? error;
    suggestions.length = at[0];
    for (const x of again.tooLarge) suggestions[x.at] = tooLargeLeave(items[x.at]);
    groups = [...groups.slice(0, i + k), ...again.groups];
    i += k;
  }
  return {
    suggestions: suggestions.map((x) => ({ ...x, promptHash: prompt })),
    promptHash: prompt,
    ...counters,
  };
}
