// Recover the last answer per question, unit and quote from usage events.
import { isPageLayout } from './events.mjs';
import { fieldIdentities, ENTITY_PAGES } from './layouts.mjs';

const CHOICE = new Set(['select', 'radio', 'checkbox', 'combo']);
export const isChoice = (kind) => CHOICE.has(kind);

export const textOf = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
// A label as the panel logs it now (usage.js tidyLabel): without page markup an older event kept.
const tidyLabel = (s) =>
  s == null
    ? s
    : String(s)
        .replace(/<\/?[a-z][^>]*>/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

// Which question an event answers. A question with an id (Progressive's Duck Creek fields) by its
// data-model name, or its text on its page: Progressive reassigns the ids (2026-10-07), so an id
// would split a question's history and join two questions'. The name comes from the event's key
// (ref:<name>, since 0.9.9), else from the quote's own layout of the page (fieldIdentities: a
// field recorded before names joins the named field with its text), else from the event's text.
// Its unit too: which vehicle, driver or trailer (`view`) and Rates row (`@<row>` in the key), so
// one quote's vehicles stay apart (events before 0.9.9 carry neither). Other questions (AmWINS,
// GEICO) by their page, and by their step when the event names one (a one-address application's
// visible step, `step`, as built layouts name its pages: `<page> › <step>`), so two steps' rows
// reading the same (Browse, a row's Delete) stay apart; events without it merge as before. There
// a question goes by the data-model name its key carries (GEICO's `ref:<name>`), else by its text.
function identify(e, ids) {
  const named = String(e.key ?? '').match(/^ref:([^@]+)/);
  if (!e.q) {
    const page = `${e.carrier}|${e.page}${e.step ? ` › ${e.step}` : ''}`;
    if (named) return { key: `${page}|ref:${named[1]}`, unit: '', ref: named[1] };
    // GEICO's coverage lists by their coverage (cov:COMP#2: the second vehicle's comprehensive, or
    // cov:<its caption>): their labels name the vehicle, which the log redacts, so five coverages
    // would read as one "[client]" question. A quote's vehicles merge, as without an id.
    const coverage = String(e.key ?? '').match(/^cov:(.+?)(?:#\d+)?$/)?.[1];
    return coverage
      ? { key: `${page}|cov:${coverage}`, unit: '', coverage }
      : { key: `${page}|${tidyLabel(e.label)}`, unit: '' };
  }
  // Its row from its own key (<q>@<row>, ref:<name>@<row>; none: the first row).
  const unit = `${String(e.view ?? '').split(':')[1] ?? ''}@${String(e.key ?? '').match(/@(\d+)$/)?.[1] ?? '1'}`;
  if (named)
    return {
      key: `${e.carrier}|${e.page}|ref:${named[1]}`,
      unit,
      ref: named[1],
      layout: ids.byField.get(`${e.session}|${e.page}|${e.q}`),
    };
  const text = textOf(tidyLabel(e.label));
  const caption = `${e.carrier}|${e.page}|${text}`;
  const found = ids.byField.get(`${e.session}|${e.page}|${e.q}`) ?? ids.byCaption.get(caption);
  if (found)
    return { key: `${e.carrier}|${e.page}|${found.id}`, unit, ref: found.ref, layout: found };
  // A text two questions of the page share (byCaption knows it, but as no one question) can't name
  // either: its id, which Progressive may renumber, rather than one question for both (Codex on PR #56).
  const shared = ids.byCaption.has(caption);
  return { key: `${e.carrier}|${e.page}|${text && !shared ? `text:${text}` : `q:${e.q}`}`, unit };
}

// Which question an event is about, as the learner groups them (by data-model name or text, never
// by its renumbered id): for the review's per-question tables.
export function questionOf(events) {
  const ids = fieldIdentities(events);
  return (e) => identify(e, ids).key;
}

// session -> answer key (question, then unit) -> { value, source, corrected, matches, label, page, q, kind }
export function finalAnswers(events, ids = fieldIdentities(events)) {
  const out = new Map();
  // Which rules filled an answer: its fill run's fingerprint of the rule files (`rules`, rulesHash
  // in scripts/lib/rules-fingerprint.mjs), shared with its fill_field events by `run`.
  const rulesOf = new Map(
    events.filter((e) => e.type === 'fill_run' && e.run && e.rules).map((e) => [e.run, e.rules]),
  );
  const get = (e) => {
    if (!e.session || !e.carrier) return null;
    const perSession = out.get(e.session) ?? new Map();
    out.set(e.session, perSession);
    const { key, unit, ref, layout, coverage } = identify(e, ids);
    const k = unit ? `${key}#${unit}` : key;
    const a = perSession.get(k) ?? {
      question: key,
      q: e.q ?? null,
      ref: ref ?? null,
      layout: layout ?? null,
      page: e.page,
      ...(e.step ? { step: e.step } : {}),
      ...(coverage ? { coverage } : {}),
      label: tidyLabel(e.label),
      carrier: e.carrier,
    };
    perSession.set(k, a);
    if (e.label && !a.label) a.label = tidyLabel(e.label);
    return a;
  };
  for (const e of events) {
    if (e.type !== 'fill_field' && e.type !== 'field_change') continue;
    const a = get(e);
    if (!a) continue;
    if (e.type === 'fill_field') {
      a.kind ??= e.controlKind;
      a.mappedPath = e.path ?? a.mappedPath;
      // Left to the agent: a question no rule knew, or a required one the fill couldn't answer.
      if (e.result === 'unfamiliar' || e.result === 'leftRequired') a.leftToAgent = true;
      // A rule matched it even without filling it: it kept the page's answer, had no intake value,
      // or couldn't set it (leftRequired is a required question no rule matched).
      if (['kept', 'noData', 'failed'].includes(e.result)) a.ruled = true;
      if (e.result === 'filled') {
        a.source = 'autofill';
        a.autofilled = true;
        // Where the fill's answer came from (intake, derived, standard, fact, attestation, or the
        // agent's own default: agent-default).
        if (e.source) a.ruleSource = e.source;
        a.rules = rulesOf.get(e.run) ?? null;
        if (e.shown !== undefined) {
          a.value = e.shown;
          a.filledValue = e.shown;
        }
      }
    } else {
      a.kind = e.kind;
      if (e.by === 'agent') {
        // The panel knew the field was autofilled (`autofilled`, by its key), also when the fill was
        // on another page that shows the same question (Progressive's UM/UIM on More About Business
        // and on Rates): the agent changed our answer, to another value or none (a text box
        // cleared), as the review and the signals report count corrections.
        if ((a.autofilled || e.autofilled) && ['different', 'cleared'].includes(e.vsAutofill)) {
          a.autofilled = true;
          a.corrected = true;
          a.correction =
            e.kind === 'text'
              ? e.vsAutofill === 'cleared'
                ? 'cleared the value'
                : 'typed a different value'
              : `"${a.filledValue ?? e.from}" → "${e.to}"`;
        }
        a.source = 'agent';
      } else if (!a.source) {
        a.source = 'page';
      }
      if (isChoice(e.kind)) a.value = e.to;
      else if (e.matchesIntake) a.matches = e.matchesIntake;
    }
  }
  pageLeftAnswers(events, get, ids);
  return out;
}

// What a question no event answered held when the agent left its page: the page's own answer (a
// default, or one given in a way we couldn't see) that the agent let stand. From the page's last
// layout before the quote moved on from it (a page never left says nothing), for its picks
// (`selected`), only where no fill or change gave the question an answer: events always win.
// Questions with an id (Progressive) only; not one id drawn several times without rows (which
// vehicle's isn't known), nor a page about one vehicle, driver or trailer whose layout doesn't say
// which one. Within one quote tab (`view`): another tab's layout says nothing about this one's
// departure. Not when the extension may have moved on: its fill clicked a button on the page
// during that visit (Continue, `advanced`, or a helper that navigates, such as the bill plan, in
// `clicked`); that fill is logged up to seconds after the move, so one logged within
// EXTENSION_MOVE_MS after the departure counts too. Nor for a question an AI choice answered (the
// recorder is paused then). A layout belongs to one visit: coming back to the page (or failing to
// read it) drops it and the departure before, as the next visit logs no layout when the page's
// questions are the same (Codex on PR #51).
const EXTENSION_MOVE_MS = 30_000;
function pageLeftAnswers(events, get, ids) {
  const tabOf = (e) => String(e.view ?? '').split(':')[0];
  const page = (p) => String(p ?? '').replace(/-Reload$/, '');
  const clicks = events.filter(
    (e) => e.type === 'fill_run' && e.session && (e.advanced || (e.clicked ?? []).length),
  );
  const byUs = (d) =>
    clicks.some(
      (r) =>
        r.session === d.session &&
        page(r.page) === d.page &&
        (!tabOf(r) || !d.tab || tabOf(r) === d.tab) &&
        r.t >= d.start &&
        Date.parse(r.t) <= Date.parse(d.end) + EXTENSION_MOVE_MS,
    );
  const lastLayout = new Map();
  const arrivedAt = new Map();
  const left = new Map();
  const aiChosen = new Set();
  for (const e of events) {
    if (!e.session || !e.carrier) continue;
    const at = (p) => `${e.session}|${tabOf(e)}|${page(p)}`;
    if (isPageLayout(e) && !e.step) lastLayout.set(at(e.page), e);
    if (e.type === 'layout_error') lastLayout.delete(at(e.page));
    if (e.type === 'ai_decision' && e.q && ['accepted', 'approved', 'auto'].includes(e.decision))
      aiChosen.add(`${e.session}|${identify(e, ids).key}`);
    if (e.type !== 'page_view') continue;
    const arrived = page(e.page);
    if (e.from && page(e.from) !== arrived) {
      const layout = lastLayout.get(at(e.from));
      const unit = String(layout?.view ?? '').split(':')[1] ?? '';
      if (layout)
        left.set(`${at(e.from)}|${unit}`, {
          layout,
          session: e.session,
          tab: tabOf(e),
          page: page(e.from),
          start: arrivedAt.get(at(e.from)) ?? '',
          end: e.t,
        });
    }
    // Arriving at a page (from another, or a new document): a visit whose layout is still to come.
    if (!e.from || page(e.from) !== arrived) {
      lastLayout.delete(at(arrived));
      arrivedAt.set(at(arrived), e.t);
      for (const k of [...left.keys()]) if (k.startsWith(`${at(arrived)}|`)) left.delete(k);
    }
  }
  for (const { layout } of [...left.values()].filter((d) => !byUs(d))) {
    const unit = String(layout.view ?? '').split(':')[1] ?? '';
    if (ENTITY_PAGES.get(layout.carrier)?.has(layout.page) && !unit) continue;
    const fields = layout.fields ?? [];
    const seen = new Set();
    const repeated = new Set();
    for (const { q, row } of fields) {
      if (q && !row && seen.has(q)) repeated.add(q);
      seen.add(q);
    }
    for (const f of fields) {
      if (!f.q || f.selected == null || repeated.has(f.q)) continue;
      const row = String(f.row ?? '').split('_')[1];
      const a = get({
        ...layout,
        q: f.q,
        label: f.label,
        key: row && row !== '1' ? `${f.q}@${row}` : f.q,
      });
      if (!a || a.source || aiChosen.has(`${layout.session}|${a.question}`)) continue;
      Object.assign(a, {
        source: 'page',
        pageLeft: true,
        value: f.selected,
        kind: a.kind ?? f.kind,
      });
    }
  }
}
