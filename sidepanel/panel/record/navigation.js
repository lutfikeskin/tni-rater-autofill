// Manage screen visibility, keyboard focus and movement between quote steps.
import { fieldInfo, sectionsOf } from '../../../src/product-parts.js';
import { flushSync } from 'react-dom';
import * as usage from '../../usage-log.js';
import { $ } from '../core/controls.js';
import { state } from '../core/state.js';

/**
 * @param {{
 *   showScreen: () => void,
 *   openDetails: () => void,
 *   renderSections: () => void,
 *   renderSteps: () => void,
 *   scrollBehavior: () => ScrollBehavior,
 *   renderAiSettings: () => Promise<void>,
 *   refreshAnswers: () => void
 * }} actions
 */
export function recordNavigation({ showScreen, renderSteps, scrollBehavior, renderAiSettings, refreshAnswers, openDetails, renderSections }) {
  // Settings closed by Done, Escape or its button: focus on its button (showScreen).
  function closeSettings() {
    state.settingsOpen = false;
    showScreen();
    $('settings-btn').focus();
  }

  // Settings, at `focusId` when given (a setup reminder's field, the assistant's switch, its key).
  function openSettings(focusId = null) {
    state.settingsOpen = true;
    showScreen();
    if (!focusId) { $('view').scrollTop = 0; return; }
    // The fold that holds the box is opened first (Home's setup checklist asks for ai-on, in the AI
    // fold, which the agent may have closed).
    if ($('advanced').contains($(focusId))) $('advanced').open = true;
    if ($('assistant').contains($(focusId))) $('assistant').open = true;
    if (focusId === 'ai-openai-key') openKeyForm(true);
    else $(focusId).focus();
    $(focusId).scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  }

  // The assistant's key in Settings: Add key (or Change) opens the box with the saved key in it, as
  // dots, so clearing it and saving removes it; Save or Cancel closes it. The box is drawn open (its
  // button says Cancel: settings-view.jsx) before the key is put in it; the key is only ever in the box.
  async function openKeyForm(open) {
    flushSync(() => { state.keyFormOpen = open; });
    if (!open) { await renderAiSettings(); return; }
    $('ai-openai-key').value = (await usage.settings()).lunaKey || '';
    $('ai-openai-key').focus();
  }

  // The step buttons: the quote's view, step 1's checks ('check') or the page's answers ('page').
  function setView(view) {
    state.view = view;
    state.pastKey = null;
    showScreen();
    renderSteps();
    $('view').scrollTop = 0;
  }

  function setChecksAll(all) {
    state.checksAll = !!all;
  }

  function setAllAnswers(all) {
    state.allAnswers = !!all;
    state.allAnswersFor = all ? state.reportFor : null;
  }

  // "Decide later and fill" / "Check the rest later": switches to the page view without starting a
  // fill on its own; when keyboard focus was inside the panel, moves focus to the dock's enabled
  // primary button instead of leaving it on #screen-title.
  function decideLater() {
    const hadFocus = document.hasFocus() && !!document.activeElement && document.activeElement !== document.body;
    flushSync(() => setView('page'));
    if (!hadFocus) return;
    const dock = $('dock');
    if (!dock || dock.hidden) return;
    dock.querySelector('.dock-body > button.primary:not([hidden]):not(:disabled)')?.focus();
  }

  // The feed's tabs: Needs ('needs'), Worth a look ('worth'), or All ('all'), whose answers are read
  // back from the page when inspecting filled answers (refreshAnswers).
  function setFilter(filter) {
    state.filter = filter;
    renderSteps();
    if (filter === 'worth' || filter === 'all' || filter === 'done') refreshAnswers();
  }

  // "Show in client details": the drawer opens at the field, which is focused and flashed. A field
  // hidden as empty, or in a folded section, is brought out first.
  function jumpTo(path) {
    flushSync(openDetails);
    const info = fieldInfo(path, state.intake?.record);
    const sectionId = info.section?.id ?? sectionsOf(state.intake?.record).find((s) => s.id === path || s.list === path)?.id;
    const findSection = () => $('sections').querySelector(`.section[data-id="${sectionId}"]`);
    const findRow = () => $('sections').querySelector(`.field[data-path="${CSS.escape(path)}"]`);
    let section = findSection();
    if (!section) return;
    let row = findRow() ?? section;
    if (!state.showEmpty && row.classList.contains('empty') && !row.classList.contains('flagged')) {
      state.showEmpty = true;
      flushSync(renderSections);
      section = findSection();
      row = findRow() ?? section;
    }
    if (section instanceof HTMLDetailsElement) section.open = true;
    row.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
    if (row.classList.contains('field')) {
      row.classList.add('pulse');
      row.querySelector('input, select, textarea')?.focus({ preventScroll: true });
      setTimeout(() => row.classList.remove('pulse'), 1500);
    }
  }

  return {
    closeSettings, decideLater, openKeyForm, openSettings, setAllAnswers,
    setChecksAll, setFilter, setView, jumpTo,
  };
}
