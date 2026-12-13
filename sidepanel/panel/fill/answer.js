// Guard a manual choice against edits, page changes and stale snapshots.
import { redactionTerms } from '../../../src/plan.js';
import { fieldChangeEvent, redactor, knownStep } from '../../../src/usage.js';
import { logCrash } from '../core/recovery.js';
import * as usage from '../../usage-log.js';
import { keepJournal } from '../core/journal.js';
import { settleRejectedAi } from '../core/origins.js';
import { aiDecisionBlocks } from '../core/pending.js';
import { aiSnapshotFieldMatches } from '../core/snapshots.js';
import { traced, state } from '../core/state.js';
import { persistGuardedEdits } from '../core/storage.js';
import { runKit } from './kit.js';
import { pageOf, tellRecorder } from '../usage/watch.js';
import { noteChangedAfterDone, tabMaps } from '../coordinator/sessions.js';
import { viewOf } from '../coordinator/views.js';
import { aiDecisionEvent } from '../assistant/events.js';
import { syncAiBanner } from '../assistant/pending.js';
import { editScope, pageEditScope, tabStep } from '../scope.js';
import { agentPickable, choiceSaid, choicesOf } from '../report-model.js';
import { needId, setHead } from '../report-rows.js';
import { drawRow } from './rows.js';

/**
 * @param {{
 *   renderSteps: typeof import('../coordinator.js').renderSteps,
 *   runPendingPage?: typeof import('../coordinator.js').runPendingPage,
 *   scheduleAutoFill: typeof import('../coordinator.js').scheduleAutoFill,
 *   scheduleLayout: typeof import('../coordinator.js').scheduleLayout,
 *   resumeHeldFill: () => void,
 *   settleNeed: ReturnType<typeof import('./focus.js').rowFocus>['settleNeed'],
 * }} actions
 */
export function manualChoice({ renderSteps, runPendingPage, scheduleAutoFill, scheduleLayout, resumeHeldFill, settleNeed }) {
  // The agent's pick for a question, from its row (an item left for them, or Change answer): put in
  // through the same guarded path as an AI answer (pagekit answerEdits and answer, `by: 'agent'`),
  // only while the page still shows the question and the choice as the row read them, never on a
  // stop step. The field then joins the agent's on this page, as their own edit there does: no fill
  // changes it and Continue no longer waits on it. Logged as the agent's field change.
  async function agentAnswer(rec, x, choice, { tabId, page, carrier }, button = null) {
    if (state.filling || state.closing || state.resetting || state.newQuoteFailed || !state.intake || state.tab?.id !== tabId || pageOf(state.tab?.url) !== page || !agentPickable(x, carrier, page)) return;
    const say = (text) => { rec.note = { text, bad: true, undo: null }; drawRow(rec); };
    const intake = state.intake;
    const revision = state.intakeRevision;
    const scope = usage.currentSession()?.intakeId;
    const editOrigin = { scope, tabId, page: editScope(page, carrier), keys: state.agentKeys, epoch: state.agentKeysEpochs?.get(scope) ?? 0 };
    const url = state.tab.url;
    const token = crypto.randomUUID();
    const held = () => state.fillingLock === token;
    const current = () => held() && !state.closing && !state.resetting && !state.newQuoteFailed
      && state.tab?.id === tabId && state.tab.url === url && state.intake === intake && state.intakeRevision === revision;
    /** @type {import('../../../types.js').KitFrameResult<string>[] & { leftOut?: boolean }} */
    let snapshot = null;
    /** @type {{ frameId: number, documentId?: string } | null} */
    let source = null;
    let field = null;
    let result = null;
    let guarding = false;
    /** @type {string[]} */
    let edited = [];
    const accepted = () => result?.ok === true && !result.protected && !edited.includes(x.key);
    state.fillingKind = 'pick';
    state.filling = true;
    state.fillingLock = token;
    if (button) button.disabled = true;
    try {
      // Our own answer isn't the agent's change on the page: the recorder is paused, as for a fill.
      try {
        await tellRecorder('pause', tabId);
        if (!current()) return;
        guarding = true;
        await runKit(tabId, carrier, (t) => globalThis.__raterKit?.answerEdits('begin', t), [token]);
        if (!current()) return;
        snapshot = await runKit(tabId, carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null));
        if (!current()) return;
        const matches = aiSnapshotFieldMatches(snapshot, x);
        if (snapshot.leftOut || matches.length !== 1) { say('The page changed: answer it on the page.'); return; }
        const [{ frame }] = matches;
        field = matches[0].field;
        const options = choicesOf(field.kind, field.options);
        if (!options.includes(choice) || !agentPickable({ ...x, controlKind: field.kind, section: field.section, options }, carrier, page)) {
          say('The page doesn’t offer that answer now: answer it on the page.');
          return;
        }
        const answered = await runKit(tabId, carrier, (a, t, o) => globalThis.__raterKit?.answer(a, null, t, o),
          [[{ key: field.key, label: field.label, value: choice, expected: { kind: field.kind, section: field.section, options, current: field.current } }],
            token, { stopSteps: Object.keys(carrier.stopSteps ?? {}), by: /** @type {'agent'} */ ('agent'), ...(traced(tabId) ? { trace: true } : {}) }], [frame.frameId]);
        const [reply] = answered;
        if (answered.length !== 1 || reply.frameId !== frame.frameId || reply.documentId !== frame.documentId) return;
        const results = (reply.result ?? []).filter((r) => r?.key === field.key);
        if (results.length === 1 && (results[0].label == null || results[0].label === field.label)) {
          source = reply;
          result = results[0];
        }
      } catch {
        result = null;
      } finally {
        if (guarding) {
          try {
            const frames = await runKit(tabId, carrier, (t) => globalThis.__raterKit?.answerEdits('end', t), [token]);
            // The agent's own edits while the answer went in stay theirs, as after a fill.
            edited = frames.flatMap((f) => f.result ?? []).filter((r) => r?.protected).map((r) => r.key);
          } catch { /* a removed or navigating frame no longer has live listeners */ }
        }
        await persistGuardedEdits(editOrigin, edited);
        if (edited.length) {
          const maps = tabMaps(tabId);
          maps.agentPageEdits ??= new Set();
          const editAt = pageEditScope(page, carrier, tabStep(carrier, tabId), { active: maps.active, shown: maps.unitShown });
          if (editAt) maps.agentPageEdits.add(editAt);
          keepJournal(tabId);
        }
      }
      if (!field) return;
      if (!accepted()) {
        if (current()) say(result?.reason ? `The page didn’t take it (${result.reason}). Answer it on the page.` : 'Couldn’t reach the page. Answer it on the page.');
        return;
      }
      const shown = result.shown || choice;
      // On the quote's finishing step after its action was clicked, the printed proposal is no longer the
      // quote on the page (noteChangedAfterDone): the recorder was paused, so no field_changes says so.
      if (noteChangedAfterDone(carrier, page, tabStep(carrier, tabId), tabId)) renderSteps();
      // In on the page, so the agent's from now on where it went in (no fill changes it) and logged with
      // the quote it went into, also when they moved to another tab, page or intake meanwhile.
      await persistGuardedEdits(editOrigin, [x.key]);
      if (!carrier.practice && usage.currentSession()?.intakeId === scope) {
        const maps = tabMaps(tabId);
        const ctx = { record: intake.record, filled: maps.filled, labels: maps.labels, choices: maps.choices,
          redact: redactor(redactionTerms(intake.record)), keySalt: usage.currentSession()?.keySalt, step: knownStep(carrier, tabStep(carrier, tabId)) };
        usage.log({ carrier: carrier.id, page, view: viewOf(tabId, page, carrier),
          ...fieldChangeEvent({ key: field.key, q: x.q ?? null, label: field.label, kind: field.kind, before: field.current ?? '', after: shown, agent: true }, ctx) });
      }
      if (!current()) return;
      // The question's other rows too: a filled answer with a check shows as an answer and as a check,
      // and a field may be listed twice (failed, and not on the intake). Rows of the report shown only
      // (a report kept for another page isn't changed).
      const taken = await settleRejectedAi(page, [{ key: field.key, label: field.label, after: result.shown }], source, tabId, snapshot);
      if (!current()) return;
      const label = x.label ?? field.label ?? '';
      const list = state.reportFor?.list ?? [];
      const same = list.includes(rec) ? list.filter((r) => r.key === x.key && (r.type === 'need' ? needId(r) : `|${r.field ?? ''}`).endsWith(`|${label}`)) : [];
      const rows = new Set([rec, ...same]);
      // The AI's word on it, if any, on whichever of its rows it went (renderAi puts it on the first;
      // review of #245): a suggestion the agent answered otherwise is dismissed (logged); a pick it put
      // in that waits for approval is the agent's answer now, as after an edit there.
      for (const sugg of new Set([...rows].map((r) => r.ai).filter(Boolean))) {
        if (![...state.aiCache.values()].includes(sugg)) continue;
        if (!sugg.done && !sugg.dismissed) {
          sugg.dismissed = true;
          if (!carrier.practice) usage.log(aiDecisionEvent(sugg, { carrier, page, tabId }, 'dismissed'));
        }
      }
      // Its rows say the agent's answer only: the AI's card goes, and its pick is no longer marked
      // among the choices or taken as accepting it (review of #245).
      for (const row of rows) {
        // A pick in a replacement document is not proof about the original answer.
        if (row.ai && aiDecisionBlocks(row.ai)) continue;
        row.aiCard = null;
        row.aiPick = null;
        row.aiAccept = null;
        if (row === rec && rec.type === 'need') rec.pressed = choice;
        if (row.type === 'need') { settleNeed(row, 'picked', null, choiceSaid(shown)); continue; }
        row.value = shown;
        row.changed = null;
        setHead(row, { icon: '✓', value: choiceSaid(shown), tag: { kind: 'you', text: 'You', title: 'Your answer, put in from the panel' } });
        row.change = null;
        row.note = { text: '✓ Put in for you. No fill changes it now.', bad: false, undo: null };
        drawRow(row);
      }
      if (taken) {
        state.aiDocks.get(`${tabId}|${page}`)?.refresh?.();
        syncAiBanner({ tabId, page, carrier });
      }
    } finally {
      // Release only our own lock. An intake change may have abandoned this pick already.
      try {
        if (held() || !state.filling) await tellRecorder('resume', tabId);
      } catch (error) {
        // A lost recorder must not strand the dock or a queued page.
        logCrash(error);
      }
      const owner = held();
      const follow = current() && (accepted() || state.autoPending);
      if (held()) { state.fillingLock = null; state.filling = false; }
      if (button) button.disabled = false;
      // A page a hold kept back, whose hold lifted while the pick went in.
      resumeHeldFill();
      if (owner) {
        renderSteps();
        if (state.pagePending && !state.filling) runPendingPage?.({ intake, revision });
        if (follow) scheduleAutoFill(page);
        // The recorder was paused: the questions the answer revealed or hid are read here.
        if (field && state.tab?.id === tabId) scheduleLayout(page, 'changed');
      }
    }
  }

  return agentAnswer;
}
