// Reconcile the visible report with live fields and direct edits on the page.
import { state } from '../core/state.js';
import { runKit } from './kit.js';
import { fillAddress } from '../../../src/shared/fill-address.js';
import { pageOf } from '../usage/watch.js';
import { announce } from '../announce.js';
import { liveOf } from '../live.js';
import { looseText } from '../report-model.js';
import { setHead, showLive } from '../report-rows.js';
import { drawRow } from './rows.js';
/** @import { PanelMessage, MessageSource } from '../../../types.js' */

/**
 * @param {{
 *   recount: typeof import('../coordinator.js').recount,
 *   toggleRow: ReturnType<typeof import('./focus.js').rowFocus>['toggleRow'],
 *   settleNeed: ReturnType<typeof import('./focus.js').rowFocus>['settleNeed'],
 *   fillPage: typeof import('../fill.js').fillPage,
 * }} actions
 */
export function liveReview({ recount, toggleRow, settleNeed, fillPage }) {
  // The invariant of the review list (docs/browser-filling.md, "Only what is on the page"): it lists
  // only questions the rater page has, and says what they show from the page itself. The fill's report
  // is made so as the fill ends (pagekit reconcile); the page may change after it (GEICO draws a CSL
  // liability limit's redraw a moment later), and a kept report is of the page as it was.

  // What the page shows now for `items` ([{ key, label, stepId }]), from all of the tab's frames in one
  // message (pagekit present: one read of each frame): [{ key, label, controlKind, options, current,
  // shown, agrees, shared }] for those it has. Null when the page couldn't be read (navigating, no
  // kit): nothing is judged then.
  async function liveItems(tabId, carrier, items, plan = []) {
    if (!items.length) return [];
    // Fields the plan fills while they are hidden (a fill's hiddenOk: AmWINS' earlier steps), and the
    // rules that answered the answers asked about, so the kit judges each as fill does.
    const hidden = (plan ?? []).filter((s) => s.hidden && s.selector).map((s) => s.selector);
    const ids = new Set(items.map((x) => x.stepId).filter((id) => id != null).map(String));
    const steps = (plan ?? []).filter((s) => ids.has(String(s.id)));
    let frames;
    try {
      frames = await runKit(tabId, carrier, (asked, hiddenOk, rules) => globalThis.__raterKit?.present?.(asked, hiddenOk, rules) ?? null, [items, hidden, steps]);
    } catch { return null; /* the page is navigating */ }
    const read = (frames ?? []).filter((f) => Array.isArray(f.result));
    return read.length ? read.flatMap((f) => f.result) : null;
  }
  // A kept report's frames as the page is now (restoreReports): an item with a field stays only where
  // the page has it (`live`, liveItems) or the fill knew it off screen (`offPage`), saying what the page
  // shows and offers now. Unread (`live` null: another page is in front, or the page couldn't be read),
  // none is dropped and none says what the page shows: checkItems reads it once its page is in front.
  // An answer (filled, or kept as the page had it) whose field is gone is `gone` (no row); the others
  // show what the page shows (`now`), `changed` where that is no longer the fill's answer.
  function liveFrames(frames, live) {
    const answer = (x, filled) => {
      if (!x.key || String(x.key).startsWith('extra-row:')) return x;
      const now = live ? liveOf(live, x.key, x.label) : null;
      const out = { ...x };
      delete out.now;
      if (!now) {
        if (live && !x.offPage) out.gone = true;
        return out;
      }
      delete out.gone;
      if (now.shared || now.shown == null) return out;
      out.now = now.shown;
      delete out.changed;
      if (filled && now.agrees !== true && looseText(now.shown) !== looseText(x.shown)) out.changed = x.changed ?? 'page';
      return out;
    };
    const fresh = (x) => {
      if (!x.key || String(x.key).startsWith('extra-row:')) return x;
      const now = live ? liveOf(live, x.key, x.label) : null;
      // In the page but not shown (`hidden`: a collapsed card): kept, saying nothing of the page.
      if (!now || now.hidden) return live && !now && !x.offPage ? null : 'current' in x ? { ...x, current: null } : x;
      const out = { ...x };
      if ('current' in x) out.current = now.shared ? null : now.current ?? null;
      if ('options' in x) out.options = now.options ?? [];
      return out;
    };
    return frames.map((f) => {
      const out = { ...f };
      for (const k of ['unknown', 'failed', 'noData', 'leftRequired', 'checks']) if (Array.isArray(f[k])) out[k] = f[k].map(fresh).filter(Boolean);
      if (Array.isArray(f.kept)) out.kept = f.kept.map((x) => (x.differs ? fresh(x) : answer(x, false))).filter(Boolean);
      if (Array.isArray(f.filled)) out.filled = f.filled.map((x) => answer(x, true));
      return out;
    });
  }

  // The report shown, checked against its page as it is now (liveItems, one message for every item):
  // an item whose question has gone from the page (and isn't one the fill knew off screen) leaves the
  // list (`gone`, hidden: back if the page draws it again) and holds nothing, Continue included; the
  // others say what the page shows and offers now. Only on the report's own tab and page, never while a
  // fill runs; an item already settled (answered, picked, marked done) stays as it is.
  async function checkItems() {
    const entry = state.reportFor;
    const here = () => !state.filling && state.reportFor === entry && entry.tabId === state.tab?.id && pageOf(state.tab?.url) === entry.page;
    if (!entry?.fields || !here()) return;
    const rows = (entry.list ?? []).filter((r) => r.type === 'need' && r.key && !r.settled);
    // The answers listed, with the rule that answered each.
    const answers = (entry.list ?? []).filter((r) => r.type === 'answer' && r.key);
    if (!rows.length && !answers.length) return;
    const asked = [...rows.map((r) => ({ key: r.key, label: r.field || null })),
      ...answers.map((r) => ({ key: r.key, label: r.field || null, stepId: stepOf(r) }))];
    const live = await liveItems(entry.tabId, entry.carrier ?? state.tab.carrier, asked, entry.plan);
    if (!live || !here()) return;
    // An answer whose field is gone has no row (back if the page draws it again); one whose field shows
    // something else now shows that, as the page's (its tag said so where the fill wouldn't call it its
    // answer any more).
    for (const r of answers) {
      const now = liveOf(live, r.key, r.field ?? '');
      r.gone = !now && !r.offPage;
      if (now && !now.shared && now.shown != null && looseText(now.shown) !== looseText(r.value)) {
        r.value = now.shown;
        r.changed = null;
        if (now.agrees === true) { if (r.head) r.head = { ...r.head, value: now.shown }; }
        else setHead(r, { icon: '•', value: now.shown, tag: { kind: 'page', text: 'Changed on the page', title: 'Not the fill’s answer: the page shows this now' } });
      }
      drawRow(r);
    }
    let changed = false;
    for (const r of rows) {
      if (r.settled) continue;
      const now = liveOf(live, r.key, r.field);
      const gone = !now && !r.offPage;
      // In the page but not shown (a collapsed card): kept, saying nothing of what it shows.
      showLive(r, now?.hidden ? null : now);
      if (gone !== r.gone) {
        r.gone = gone;
        if (gone && r.open) toggleRow(r, false);
        changed = true;
      }
      drawRow(r);
    }
    if (changed) recount();
  }
  // An answer's rule (its plan step's id), as the kit is asked about it.
  function stepOf(rec) { return rec.stepId == null || rec.stepId === '' ? null : String(rec.stepId); }

  // checkItems once the page has been quiet a moment (the recorder's changes come in bursts).
  function scheduleCheckItems() {
    clearTimeout(state.itemsTimer);
    state.itemsTimer = setTimeout(() => { checkItems(); }, 300);
  }

  // The page in front changed under the report shown, as the recorder saw it (answers, questions drawn
  // or gone, a step or page shown): its items are checked against it again (checkItems). Registered
  // beside onRecorderMessage; it answers nothing.
  /** @param {PanelMessage} msg @param {MessageSource} sender */
  function noteLiveItems(msg, sender) {
    if (msg?.ra !== 'usage' || sender?.tab?.id !== state.tab?.id || !state.reportFor?.fields) return;
    if (['field_changes', 'new_fields', 'removed_fields', 'step_shown', 'page_view'].includes(msg.event)) scheduleCheckItems();
  }

  // The agent changed questions on the page (the recorder's field_changes: { key, label, after }, `after`
  // what it holds now): their items in the page's list are settled, and an answer the fill put in that
  // they changed is theirs now, when the report shown is this page's. Rows of one repeated question
  // share its key (one per vehicle or driver): one of those is matched by its label too, and left as
  // it is when the change doesn't say which.
  function answeredOnPage(page, changes) {
    if (!changes.length || pageOf(state.tab?.url) !== page || !state.reportFor?.fields) return;
    const list = state.reportFor.list ?? [];
    for (const item of list.filter((r) => r.type === 'need')) {
      const change = changes.findLast((c) => c.key === item.key);
      if (change && item.settled !== 'answered') settleNeed(item, 'answered', null, change.after || null);
    }
    const rows = list.filter((r) => r.type === 'answer' && r.key);
    for (const row of rows) {
      const shared = rows.some((r) => r !== row && r.key === row.key);
      const change = changes.findLast((c) => c.key === row.key && (!shared || c.label === (row.field ?? '')));
      if (!change?.after) continue;
      row.value = change.after;
      row.changed = null;
      setHead(row, { icon: '✓', value: row.value, tag: { kind: 'you', text: 'You', title: 'You changed it on the page: no fill puts it back' } });
      drawRow(row);
    }
  }

  // Looks right: the agent approved the page as it stands now. Its receipt (pagekit receipt: a
  // fingerprint of every answer on the page, no values) goes with a fill that clicks Continue only
  // if the page still matches it then; a page that changed meanwhile is held again. Only for the page
  // in front, and never while a fill runs.
  async function lookRight(tabId, page, carrier, button = null) {
    const intake = state.intake;
    const revision = state.intakeRevision;
    const address = fillAddress(state.tab?.url);
    const current = () =>
      !state.filling && intake === state.intake && revision === state.intakeRevision &&
      address === fillAddress(state.tab?.url) && state.tab?.carrier && state.tab.id === tabId &&
      state.tab.carrier.id === carrier?.id && pageOf(state.tab.url) === page;
    try {
      if (!current()) return;
      let confirmed = null;
      try {
        const frames = await runKit(tabId, carrier, () => globalThis.__raterKit?.receipt?.() ?? null, []);
        confirmed = frames.find((f) => f.frameId === 0)?.result ?? null;
      } catch { /* the page is navigating */ }
      if (!confirmed) announce('Couldn’t read the page. Try Looks right again.');
      if (confirmed && current()) await fillPage({ confirmed });
    } finally {
      if (button) button.disabled = !!state.dock?.busy;
    }
  }

  // Whether the page still shows the answers the fill put in (pagekit readBack: reads only). A row
  // whose field shows something else now (the carrier's server, or the agent) says what; one whose
  // field isn't on the page now (a closed section) is left as it was. Only for the page in front.
  // `list`: the report's rows; `plan`: the fill's plan, so the kit judges each answer as fill does
  // (readBack `agrees`).
  async function checkAnswers(list, tabId, page, carrier, plan = []) {
    if (state.tab?.id !== tabId || pageOf(state.tab?.url) !== page) return;
    const rows = list.filter((r) => r.type === 'answer' && r.key);
    if (!rows.length) return;
    const items = rows.map((r) => ({ key: r.key, label: r.field || null, stepId: stepOf(r) }));
    const ids = new Set(items.map((x) => x.stepId).filter(Boolean));
    const steps = (plan ?? []).filter((s) => ids.has(String(s.id)));
    let frames;
    try {
      frames = await runKit(tabId, carrier, (asked, filledBy) => globalThis.__raterKit?.readBack?.(asked, filledBy) ?? null, [items, steps]);
    } catch { return; /* the page is navigating */ }
    if (state.tab?.id !== tabId || pageOf(state.tab?.url) !== page) return;
    const now = new Map(frames.flatMap((f) => Array.isArray(f.result) ? f.result : []).map((x) => [`${x.key}|${x.label ?? ''}`, x]));
    // Spacing, case and punctuation aside: a phone number the page formats on blur is the same.
    const loose = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    for (const r of rows) {
      const x = now.get(`${r.key}|${r.field ?? ''}`) ?? now.get(`${r.key}|`);
      if (!x) continue;
      // The kit's word first (an address the page rewrote in its own format is the same answer);
      // without it, the text. An unticked box we left unticked reads back 'unchecked' (and empty).
      const differs = x.agrees === true ? false : loose(x.shown) !== loose(r.value);
      r.changed = differs ? `Now on the page: ${x.shown || 'empty'}` : null;
      drawRow(r);
    }
    const changed = rows.filter((r) => r.changed).length;
    if (changed) announce(`${changed} answer${changed === 1 ? '' : 's'} on the page changed since the fill.`);
  }

  // Reads the answers of the report shown back from the page (checkAnswers): when the agent looks at
  // what is in (the Filled filter, step 3) and when the fill holds Continue for their check.
  function refreshAnswers() {
    const entry = state.reportFor;
    if (entry?.fields && entry.tabId === state.tab?.id) checkAnswers(entry.list ?? [], entry.tabId, entry.page, entry.carrier ?? state.tab.carrier, entry.plan);
  }

  return { checkItems, liveItems, liveFrames, noteLiveItems, answeredOnPage, lookRight, refreshAnswers };
}
