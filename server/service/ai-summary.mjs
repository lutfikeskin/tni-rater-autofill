// The AI assistant's page reviews, per engine (`engine` on ai_suggest and ai_context; none before
// OpenAI Decisions: Luna). Reviews, failures, questions asked and suggested (ai_suggest, page
// reviews only); its picks the agent put in (used, approved or applied automatically) or kept off,
// and those put in that the agent changed afterwards on the same quote, page, view and question
// (ai_decision then field_change, as signals.mjs counts them); and the logged groups (ai_context)
// with their picks scored against the answer the quote kept, as scripts/lib/ai-cases.mjs does: the
// last change after the review by the agent or the page, else the pick put in and left; matched by
// question code, or by label where there is none. ai-cases also reads the page's answer left
// standing from the fill's events and joins GEICO's and AmWINS' questions by their text, so it may
// score a few more; this is the live view, `npm run ai:cases` the exact one. A test keeps the two
// in step on the questions both score (test/dashboard.test.mjs).
const AI_ENGINES = ['luna', 'decisions'];
const SIDE_REVIEWS = new Set(['ClaimsBox', 'DriverNames']);
const PUT_IN = new Set(['accepted', 'auto', 'approved']);
const KEPT_OFF = new Set(['dismissed', 'rejected', 'rejected_confirmed']);
const LEAVE = '__leave__';
const tidyText = (v) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
// Builds before schema 13 send no engine: Luna (their ai_decision carries Luna's policy whichever
// model answered, so it can't tell either).
const engineOf = (e) => (e.engine === 'decisions' ? 'decisions' : 'luna');
const pagePart = (page) => String(page ?? '').split(' › ')[0];
const viewsMeet = (a, b) => !a || !b || a === b;
// A question of a quote's page, by its code, else its label.
const questionKey = (e, q, label) =>
  `${e.session}|${pagePart(e.page)}|${q ? `q:${q}` : `l:${tidyText(label)}`}`;

export function aiSummary(live) {
  const rows = Object.fromEntries(
    AI_ENGINES.map((engine) => [
      engine,
      {
        engine,
        reviews: 0,
        failed: 0,
        questions: 0,
        suggested: 0,
        putIn: 0,
        keptOff: 0,
        changedAfter: 0,
        groups: 0,
        truncated: 0,
        scored: 0,
        right: 0,
        leftAnswered: 0,
      },
    ]),
  );
  for (const e of live) {
    if (e.type !== 'ai_suggest' || SIDE_REVIEWS.has(e.page)) continue;
    const r = rows[engineOf(e)];
    r.reviews++;
    if (e.error) {
      r.failed++;
      continue;
    }
    r.questions += Number(e.items) || 0;
    r.suggested += Number(e.suggested) || 0;
  }
  // The changes to each question, in time order, by the agent or the page.
  const changes = new Map();
  for (const e of live) {
    if (e.type !== 'field_change' || !e.session || (e.by !== 'agent' && e.by !== 'page')) continue;
    for (const k of new Set(
      [
        e.q ? questionKey(e, e.q, null) : null,
        e.label ? questionKey(e, null, e.label) : null,
      ].filter(Boolean),
    )) {
      changes.set(k, [...(changes.get(k) ?? []), e]);
    }
  }
  const lastAfter = (k, t, view, by = null) => {
    let found = null;
    for (const c of changes.get(k) ?? [])
      if (Date.parse(c.t) > t && viewsMeet(view, c.view) && (!by || c.by === by)) found = c;
    return found;
  };
  const decisions = new Map();
  for (const e of live) {
    if (
      e.type !== 'ai_decision' ||
      !e.session ||
      !(PUT_IN.has(e.decision) || KEPT_OFF.has(e.decision))
    )
      continue;
    const r = rows[engineOf(e)];
    const k = questionKey(e, e.q, e.label);
    if (PUT_IN.has(e.decision)) {
      r.putIn++;
      if (lastAfter(k, Date.parse(e.t), e.view, 'agent')) r.changedAfter++;
    } else r.keptOff++;
    decisions.set(k, [...(decisions.get(k) ?? []), e]);
  }
  const cross = { agreed: { right: 0, wrong: 0 }, refused: { right: 0, wrong: 0 } };
  for (const e of live) {
    if (e.type !== 'ai_context' || !e.session) continue;
    const r = rows[engineOf(e)];
    r.groups++;
    const fields = e.request?.fields;
    if (!fields || typeof fields !== 'object') {
      r.truncated++;
      continue;
    }
    const t = Date.parse(e.t);
    for (const [id, field] of Object.entries(fields)) {
      const q = e.refs?.[id]?.q ?? null;
      const k = questionKey(e, q, field?.label);
      // What the quote kept: Luna's own pick put in and not changed by the agent, else the last change.
      const putIn = (decisions.get(k) ?? []).find(
        (d) => PUT_IN.has(d.decision) && Date.parse(d.t) >= t - 60_000 && viewsMeet(e.view, d.view),
      );
      const change = putIn
        ? lastAfter(k, Date.parse(putIn.t), e.view, 'agent')
        : lastAfter(k, t, e.view);
      const value = change ? change.to : putIn?.choice;
      if (value == null) continue;
      const want = Object.entries(field?.options ?? {}).find(
        ([, label]) => tidyText(label) === tidyText(value),
      )?.[0];
      if (!want) continue;
      const option = e.answer?.decisions?.[id]?.option;
      if (!option || option === LEAVE) {
        r.leftAnswered++;
        continue;
      }
      const right = option === want;
      if (e.crossCheck && typeof e.crossCheck[id] === 'boolean')
        cross[e.crossCheck[id] ? 'agreed' : 'refused'][right ? 'right' : 'wrong']++;
      if (e.check?.decisions?.[id]?.supported === false) continue;
      r.scored++;
      if (right) r.right++;
    }
  }
  return { engines: AI_ENGINES.map((engine) => rows[engine]), crossCheck: cross };
}
