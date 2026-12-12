export const clock = (ms) => {
  const s = Math.max(0, ms) / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};
export const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
// Recorded words on one line: a line break in them would start Markdown of its own.
export const oneLine = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
export const quote = (s) => `"${oneLine(s).slice(0, 80)}"`;
// A request's path as code, on one line: decoded, it can hold a line break or Markdown (review of PR #379).
export const codePath = (s) => `\`${oneLine(s).replace(/`/g, "'").slice(0, 120)}\``;

// A document's load (trace.js `load`, stamped at its navigation start), each moment after it.
const LOADED_HOW = {
  navigate: 'a new page',
  reload: 'reloaded',
  back_forward: 'by Back or Forward',
  prerender: 'prerendered',
};
export const loadedIn = (e) => (typeof e?.loaded === 'number' ? e.loaded - e.t : null);
export const loadLine = (e) => {
  const parts = [
    typeof e.response === 'number' ? `its server answered in ${secs(e.response - e.t)}` : '',
    typeof e.ready === 'number' ? `ready at ${secs(e.ready - e.t)}` : '',
    loadedIn(e) != null ? `loaded at ${secs(loadedIn(e))}` : 'not loaded yet as the trace began',
  ].filter(Boolean);
  return `the page loaded (${LOADED_HOW[e.how] ?? 'a page'}): ${parts.join(', ')}`;
};
export const fieldName = (e) => quote(e.field?.label || e.field?.key || 'a question');

export const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// A wait's own words: what it was for (pagekit.js settle's `why`).
export const WAITS = {
  answer: 'after an answer',
  round: 'after a round of answers',
  load: 'for a new view to load',
  'before-load': 'before a button that loads a view',
  rated: 'for the premium',
  continue: 'before pressing Continue',
  continued: 'after pressing Continue',
  drawn: 'for a late question',
  start: 'before the fill',
  helper: "for a lookup's answer",
  keep: "before giving again an answer the page didn't keep",
  reset: 'before answering again a choice the page reset',
  pager: 'for another group of vehicles',
  'quiet-end': 'for the page to go quiet after the answers',
  kept: 'to see the answers stayed after Recalculate',
  'put-back': 'after putting back answers the page changed',
  reopen: 'to reopen coverages and check answers after Recalculate',
  address: 'for an address suggestion to take',
  list: "for a searchable list's choice to take",
};
// Why an answer didn't take, as the kit's code says it (FailCode, REC-01); another code is said as it is.
const NOT_TAKEN = {
  'fill.interrupted': 'not given: you stopped the fill',
  'option.no-match': 'not given: no option matched',
  'option.ambiguous': 'not given: more than one option matched',
  'answer.refused': 'not given: the field refused it',
  'kit.exception': 'not given: the extension failed on it',
  'page.unsettled': "not kept: the page didn't settle after it",
  'field.vanished': 'not kept: the question went away after it',
  'answer.not-kept': "not kept: the page didn't keep it",
};
export const notTakenSaid = (code) =>
  NOT_TAKEN[code] ?? (code ? `not kept (\`${code}\`)` : 'not kept');

// How a wait ended, and its slack, in words.
export const endedSaid = (e) => {
  // Each thing that still held it: the page busy, changing, its requests (any of them together).
  const holding = [
    e.held?.busy && 'the page still busy',
    e.held?.changing && 'the page still changing',
    e.held?.requests && 'requests still finishing',
  ].filter(Boolean);
  const held = holding.length ? `, ${holding.join(' and ')}` : '';
  return e.ended === 'quiet'
    ? 'the page was quiet'
    : e.ended === 'stopped'
      ? 'the fill stopped'
      : `at its limit of ${secs(e.maxMs ?? 0)}${held}`;
};
export const slackSaid = (e) =>
  e.slack == null
    ? ''
    : e.running
      ? 'a page request was still running as it ended: no slack'
      : e.slack >= (e.ms ?? 0)
        ? 'the page did nothing during it'
        : `${secs(e.slack)} after the page's last change`;
