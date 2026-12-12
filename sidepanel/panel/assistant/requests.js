// Manage intake reviews and changes to the answers they depend on.
import { ntlMention, ntlCheckMessage, intakeNotes, nonTruckingAnswer, ntlWithCargo, NTL_CARGO_MESSAGE, NTL_FORM_MESSAGE, ntlWithPrimary, NTL_PRIMARY_MESSAGE } from '../../../src/normalize.js';
import * as usage from '../../usage-log.js';
import { $ } from '../core/controls.js';
import { state } from '../core/state.js';
import { logSettings } from '../intake/profile.js';
import { save } from '../intake/save.js';
import { renderAiSettings } from '../usage/settings.js';
import { intakeReviews } from './reviews.js';

/**
 * @param {{
 *   render: typeof import('../record.js').render,
 *   agentEdit: typeof import('../record.js').agentEdit,
 *   renderSections: typeof import('../record.js').renderSections,
 *   toggleDone: typeof import('../record.js').toggleDone,
 *   openKeyForm: typeof import('../record.js').openKeyForm,
 * }} actions
 */
export function intakeAssistance({ render, agentEdit, renderSections, toggleDone, openKeyForm }) {
  const { reviewClaimsBox, reviewDriverGender, reviewIntake, applyCheckChoice } = intakeReviews({
    render, intakeNotes, agentEdit, renderSections, toggleDone,
  });

  // The claims box text changed: the intake's own NTL item follows it (updated, re-asked, or retired
  // when NTL is no longer mentioned), and a checked long-box or failed-review item is asked again,
  // since its check was for the old text. Items are kept by position (checked marks are).
  function claimsTextEdited(intake) {
    const uncheck = (i) => { intake.done = intake.done.filter((d) => d !== i); };
    ntlNotesItem(intake);
    intake.warnings.forEach((w, j) => { if (['ai.claims-truncated', 'ai.claims-review-failed'].includes(w.code)) uncheck(j); });
    save();
    render();
  }

  // The intake's NTL item about the notes (coverage.ntl) for the notes and auto liability as they are
  // now: asked (again, unchecked, for a new line), or retired to a note when the notes no longer name
  // NTL or the form asks for it (auto liability Non-Trucking).
  function ntlNotesItem(intake) {
    const fromForm = intake.record.coverage?.ntl === true && nonTruckingAnswer(intake.record.coverage.autoLiability);
    const mention = fromForm ? null : ntlMention(intakeNotes(intake.record));
    const i = intake.warnings.findIndex((w) => w.code === 'coverage.ntl');
    const ask = mention && { code: 'coverage.ntl', path: 'coverage.ntl', level: 'check', msg: ntlCheckMessage(mention) };
    if (ask && i < 0) intake.warnings.push(ask);
    else if (ask && (intake.warnings[i].msg !== ask.msg || intake.warnings[i].level !== 'check')) {
      intake.warnings[i] = ask;
      intake.done = intake.done.filter((d) => d !== i);
    } else if (!mention && i >= 0 && intake.warnings[i].level === 'check') {
      intake.warnings[i] = { code: 'coverage.ntl', path: 'coverage.ntl', level: 'info', msg: fromForm
        ? 'Non-trucking liability is asked for on the form (auto liability Non-Trucking): the notes need no answer about it.'
        : 'The claims box and Additional Notes no longer mention non-trucking liability (NTL).' };
    }
  }

  // The agent's edit of auto liability (which sets NTL: rederive) or of NTL itself: the form's NTL
  // note follows it (back, or retired when NTL is no longer the form's Non-Trucking), and after an
  // auto liability edit the notes' NTL item too (an NTL the form no longer asks for is asked about
  // again). An NTL the agent set themselves asks nothing more about the notes. Kept by position.
  function ntlAnswerEdited(intake, path) {
    const fromForm = intake.record.coverage?.ntl === true && nonTruckingAnswer(intake.record.coverage.autoLiability);
    const f = intake.warnings.findIndex((w) => w.code === 'coverage.ntl-form');
    const formNote = { code: 'coverage.ntl-form', path: 'coverage.ntl', level: 'info', msg: NTL_FORM_MESSAGE };
    if (fromForm && f < 0) intake.warnings.push(formNote);
    else if (fromForm) intake.warnings[f] = formNote;
    else if (f >= 0 && intake.warnings[f].msg === NTL_FORM_MESSAGE) {
      intake.warnings[f] = { ...formNote, msg: 'Auto liability is no longer Non-Trucking with Non-trucking liability Yes: Non-trucking liability is as the client details have it.' };
    }
    if (path === 'coverage.autoLiability') ntlNotesItem(intake);
  }

  // NTL and cargo both Yes after the agent's edit of either (or of auto liability, which sets NTL):
  // the intake's check is asked (again, unchecked, when it was retired), or retired to a note when
  // they no longer are. Kept by position, as the checked marks are.
  function ntlCargoEdited(intake) {
    const both = ntlWithCargo(intake.record);
    const i = intake.warnings.findIndex((w) => w.code === 'coverage.ntl-cargo');
    const ask = { code: 'coverage.ntl-cargo', path: 'coverage.cargo', level: 'check', msg: NTL_CARGO_MESSAGE };
    if (both && i < 0) intake.warnings.push(ask);
    else if (both && intake.warnings[i].level !== 'check') {
      intake.warnings[i] = ask;
      intake.done = intake.done.filter((d) => d !== i);
    } else if (!both && i >= 0 && intake.warnings[i].level === 'check') {
      intake.warnings[i] = { ...ask, level: 'info', msg: 'Non-trucking liability and cargo coverage are no longer both asked for.' };
    }
  }

  // NTL and primary auto liability (auto liability Yes) both asked for after the agent's edit of either
  // (TNI, 2026-10-26: answer to PR question): the intake's check naming the conflict is asked (again,
  // unchecked, when it was retired), or retired to a note when they no longer are. Today's form can't
  // ask for both (Non-Trucking is its auto liability answer), so the agent's NTL Yes with auto
  // liability Yes is where it arises. Kept by position, as the checked marks are.
  function ntlPrimaryEdited(intake) {
    const both = ntlWithPrimary(intake.record);
    const i = intake.warnings.findIndex((w) => w.code === 'coverage.ntl-primary');
    const ask = { code: 'coverage.ntl-primary', path: 'coverage.autoLiability', level: 'check', msg: NTL_PRIMARY_MESSAGE };
    if (both && i < 0) intake.warnings.push(ask);
    else if (both && intake.warnings[i].level !== 'check') {
      intake.warnings[i] = ask;
      intake.done = intake.done.filter((d) => d !== i);
    } else if (!both && i >= 0 && intake.warnings[i].level === 'check') {
      intake.warnings[i] = { ...ask, level: 'info', msg: 'Non-trucking liability and primary auto liability are no longer both asked for.' };
    }
  }

  // What the AI's controls in Settings do (settings-view.jsx asks for them: sidepanel.js passes these
  // in its `act`): the three switches, the key's button, Save, and a key pressed in the key's box.
  function aiActs() {
    const save = async patch => {
      // Answers to requests made before are discarded, never kept for a later one (runAssist).
      state.aiSettingsRun = ++state.aiRun;
      state.aiAsking.clear();
      if (Object.hasOwn(patch, 'lunaKey')) {
        for (const [key, value] of state.aiCache) if (!value.done) state.aiCache.delete(key);
      }
      // Keep pending approvals; their cache keys remain bound to the original model and context.
      await usage.saveSettings(patch);
      logSettings('changed', Object.keys(patch).map((k) => ({ aiOn: 'aiOn', lunaAuto: 'aiAuto', lunaNames: 'aiNames', lunaKey: 'aiKey' })[k] ?? k).join(','));
      await renderAiSettings();
      // Luna just turned on or got a key: read the open intake's claims box and driver names if not done yet.
      reviewIntake({ retry: true });
    };
    // The key is saved with Save (or Enter), never while it is typed. It is read from its box and the
    // box emptied, as before: it never goes into the panel's state.
    const saveKey = async () => {
      await save({ lunaKey: $('ai-openai-key').value.trim() });
      $('ai-openai-key').value = '';
      await openKeyForm(false);
      $('key-edit').focus();
    };
    return {
      aiOn: (on) => save({ aiOn: on }),
      aiAuto: (on) => save({ lunaAuto: on }),
      aiNames: (on) => save({ lunaNames: on }),
      keyEdit: () => openKeyForm(!state.keyFormOpen),
      keySave: saveKey,
      // Escape closes the box without saving, and not Settings with it (stopPropagation).
      keyKey: (e) => {
        if (e.key === 'Enter') { e.preventDefault(); saveKey(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); $('ai-openai-key').value = ''; openKeyForm(false).then(() => $('key-edit').focus()); }
      },
    };
  }

  return { aiActs, applyCheckChoice, claimsTextEdited, ntlAnswerEdited, ntlCargoEdited, ntlNotesItem, ntlPrimaryEdited, reviewClaimsBox, reviewDriverGender, reviewIntake };
}
