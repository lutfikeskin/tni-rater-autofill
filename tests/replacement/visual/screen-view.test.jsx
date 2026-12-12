// Replaces test/panel/screen-view.test.jsx test at line 101: the screen's head, the dock and the
// report's title drawn together with the styles the panel's page loads.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { panelStylesheet } from '../panel/harness.js';
import { Feed } from '../../../sidepanel/panel/feed-view.jsx';
import { FILLING } from '../../../sidepanel/panel/messages.js';
import { Screen } from '../../../sidepanel/panel/screen-view.jsx';
import { storeState } from '../../../sidepanel/panel/state-store.js';
import { Dock } from '../../../sidepanel/panel/steps-view.jsx';

/** @type {import('../../../types.js').PanelState} */
let state;
beforeEach(() => {
  state = storeState({
    intake: null,
    view: 'home',
    settingsOpen: false,
    dock: null,
    fillingFor: null,
    feed: null,
    pdf: null,
    summary: null,
    detailsOpen: false,
  });
});
afterEach(cleanup);

// What the buttons ask the panel for: nothing here presses one.
const quiet = new Proxy({}, { get: () => () => {} });
/** @param {ParentNode} root @param {string} id */
const $ = (root, id) => /** @type {HTMLElement} */ (root.querySelector(`#${id}`));

test('screen-head, dock sr-only/aria-hidden text, filling count from fillingFor, and review/ai feed-title work together', () => {
  const css = panelStylesheet();
  const { container } = render(
    <div className="view">
      <style>{css}</style>
      <Screen />
      <Feed act={quiet} />
      <Dock act={quiet} />
    </div>,
  );
  const head = $(container, 'screen-head');
  const eyebrow = $(container, 'screen-eyebrow');
  const title = $(container, 'screen-title');
  const lead = $(container, 'screen-lead');
  const dock = $(container, 'dock');
  const dockEyebrow = $(container, 'dock-eyebrow');
  const dockTitle = $(container, 'dock-title');
  const dockSub = $(container, 'dock-sub');
  const feedTitle = $(container, 'feed-title');

  // Ready to fill: #screen-head visible; #dock-eyebrow and #dock-title stay in DOM with sr-only + aria-hidden.
  act(() => {
    state.intake = {};
    state.view = 'page';
    state.dock = {
      phase: 'ready',
      eyebrow: 'Next',
      title: 'Fill the Vehicles page',
      sub: 'Clicks Continue once nothing is left for you.',
      button: 'fill',
      label: 'Fill this page',
      hidden: false,
      report: '',
      busy: false,
    };
  });
  expect([
    head.hidden,
    head.dataset.screen,
    eyebrow.hidden,
    eyebrow.textContent,
    eyebrow.dataset.tone,
    title.textContent,
    lead.hidden,
    lead.textContent,
  ]).toEqual([
    false,
    'ready',
    false,
    'Next',
    undefined,
    'Fill the Vehicles page',
    false,
    'Clicks Continue once nothing is left for you.',
  ]);
  expect([
    dock.hidden,
    dockSub.hidden,
    dockEyebrow.classList.contains('sr-only'),
    dockEyebrow.getAttribute('aria-hidden'),
    dockTitle.classList.contains('sr-only'),
    dockTitle.getAttribute('aria-hidden'),
  ]).toEqual([false, true, true, 'true', true, 'true']);

  // Filling: reads filled ONLY from state.fillingFor.filled (no regex fallback on d.eyebrow), and does not stitch d.title into d.sub;
  // #feed-title is hidden while #screen-head is shown.
  act(() => {
    state.fillingFor = { filled: 3 };
    state.feed = {
      shown: true,
      title: 'Answers on this page',
      pages: [],
      filter: 'all',
      counts: null,
      keyOpen: null,
      report: false,
    };
    state.dock = {
      phase: 'filling',
      tone: 'blue',
      progress: true,
      eyebrow: FILLING.eyebrow(3),
      title: FILLING.justFilled('Garaging ZIP'),
      sub: FILLING.sub,
      button: 'fill-stop',
      label: FILLING.stop,
      hidden: false,
      report: '',
      busy: true,
    };
  });
  expect([
    head.dataset.screen,
    eyebrow.textContent,
    eyebrow.dataset.tone,
    title.textContent,
    lead.textContent,
  ]).toEqual(['filling', 'Filling', 'blue', '3 answers in so far', FILLING.sub]);
  expect(getComputedStyle(feedTitle).display).toBe('none');

  // Without state.fillingFor, d.eyebrow ('Filling · 3 in') is NOT parsed: title falls back to d.title.
  act(() => {
    state.fillingFor = null;
  });
  expect([title.textContent, lead.textContent]).toEqual([
    FILLING.justFilled('Garaging ZIP'),
    FILLING.sub,
  ]);

  // Stopping and unanswered warn keep their own words from messages.js.
  act(() => {
    state.dock = {
      phase: 'filling',
      tone: 'blue',
      progress: true,
      eyebrow: FILLING.stoppingEyebrow,
      title: FILLING.stoppingTitle,
      sub: FILLING.sub,
      button: 'fill-stop',
      label: FILLING.stopping,
      disabled: true,
      hidden: false,
      report: '',
      busy: true,
    };
  });
  expect([eyebrow.textContent, title.textContent]).toEqual([
    FILLING.stoppingEyebrow,
    FILLING.stoppingTitle,
  ]);

  act(() => {
    state.dock = {
      phase: 'filling',
      tone: 'warn',
      progress: true,
      eyebrow: FILLING.eyebrow(3),
      title: FILLING.unanswered.title,
      sub: FILLING.unanswered.sub,
      button: 'fill-stop',
      label: FILLING.stop,
      hidden: false,
      report: '',
      busy: true,
    };
  });
  expect([eyebrow.dataset.tone, title.textContent, $(container, 'fill-stop').hidden]).toEqual([
    'warn',
    FILLING.unanswered.title,
    false,
  ]);

  // Review (needs) and AI: #screen-head hides, #dock shows #dock-eyebrow/#dock-title/#dock-sub, and #feed-title is visible!
  act(() => {
    state.feed = {
      shown: true,
      title: 'Answers on this page',
      pages: [],
      filter: 'needs',
      counts: { all: 12, needs: 2, done: 10 },
      keyOpen: false,
      report: true,
    };
    state.dock = {
      phase: 'needs',
      tone: 'warn',
      eyebrow: '10 filled · 2 need you',
      title: 'Answer 2 questions',
      sub: 'Then Fill this page again to continue. Never Bind or Submit.',
      button: 'dock-next',
      label: 'Show the next one',
      alt: 'fill-again',
      altLabel: 'Fill this page again',
      hidden: false,
      report: '1700',
      busy: false,
    };
  });
  expect([
    head.hidden,
    dock.hidden,
    dockEyebrow.classList.contains('sr-only'),
    dockTitle.getAttribute('aria-hidden'),
    dockTitle.textContent,
    dockSub.hidden,
  ]).toEqual([true, false, false, null, 'Answer 2 questions', false]);
  expect([
    $(container, 'feed').hidden,
    feedTitle.textContent,
    getComputedStyle(feedTitle).display,
  ]).toEqual([false, 'Answers on this page', 'block']);

  act(() => {
    state.dock = {
      phase: 'ai',
      tone: 'ai',
      eyebrow: 'AI picked 2 answers',
      title: 'Check the purple answers, then approve',
      sub: 'Continue waits until you approve them.',
      button: 'ai-approve',
      label: 'Approve and continue',
      hidden: false,
      report: '1700',
      busy: false,
    };
  });
  expect([
    head.hidden,
    dock.hidden,
    dockEyebrow.dataset.tone,
    dockTitle.getAttribute('aria-hidden'),
    dockTitle.textContent,
    dockSub.hidden,
  ]).toEqual([true, false, 'ai', null, 'Check the purple answers, then approve', false]);
});
