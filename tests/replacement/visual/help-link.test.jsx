// Replaces test/panel/help-link.test.jsx test at line 14: the '?' each view draws, rendered, and the
// guide's sections they open (that the guide is built beside the panel: help-link-build.test.js).
// The '?' on each view (audit 2026-11-07, UX-12b): a link that opens the agent's guide in a new tab
// at the view's section.
import fs from 'node:fs';
import { afterEach, expect, test } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '../panel/harness.js'; // offline: no view here reaches the network
import { Checks } from '../../../sidepanel/panel/checks-view.jsx';
import { Details } from '../../../sidepanel/panel/details-view.jsx';
import { Feed } from '../../../sidepanel/panel/feed-view.jsx';
import { HELP_TOPICS, HelpLink } from '../../../sidepanel/panel/help-link.jsx';
import { Settings } from '../../../sidepanel/panel/settings-view.jsx';
import { storeState } from '../../../sidepanel/panel/state-store.js';

/** @typedef {keyof typeof HELP_TOPICS} Topic */

afterEach(cleanup);

// From the repository's root, where npm test runs.
/** @param {string} file */
const page = (file) => new DOMParser().parseFromString(fs.readFileSync(file, 'utf8'), 'text/html');

/** @param {Element | null} link */
const linkSays = (link) =>
  ['href', 'target', 'rel', 'aria-label']
    .map((name) => link?.getAttribute(name))
    .concat(link?.textContent);

/** @param {Topic} topic */
const helpFor = (topic) => [`guide.html#${topic}`, '_blank', 'noopener', HELP_TOPICS[topic], '?'];

/**
 * The help links a view draws, all or those at a place in it.
 * @param {import('react').ReactElement} view
 * @param {string} [place]
 */
function linksIn(view, place = 'a.help-link') {
  const links = [...render(view).container.querySelectorAll(place)].map(linkSays);
  cleanup();
  return links;
}

test('each view has a ? that opens the guide at its own section in a new tab', () => {
  const guide = page('sidepanel/guide.html');
  const topics = /** @type {Topic[]} */ (Object.keys(HELP_TOPICS));
  expect(topics.slice().sort()).toEqual(['details', 'home', 'intake', 'page', 'settings']);
  for (const topic of topics) {
    expect(linksIn(<HelpLink topic={topic} />)).toEqual([helpFor(topic)]);
    expect(
      guide.querySelectorAll(`section#${topic}`).length,
      `the guide has a section for ${topic}`,
    ).toBe(1);
  }

  // Where each view draws its '?': the checks one at a time and as a list, the page's answers,
  // Settings and client details.
  const card = {
    i: 0,
    title: 'Garaging ZIP',
    msg: 'The intake gives two ZIPs.',
    done: false,
    lookRight() {},
  };
  const checks = { title: '1 to check', sub: '', cards: [card], cleanup: [] };
  storeState({ checks, checksAll: false });
  expect(linksIn(<Checks act={{}} />, '.check-focus a.help-link')).toEqual([helpFor('intake')]);
  storeState({ checks, checksAll: true });
  expect(linksIn(<Checks act={{}} />, '.pane-head:has(> #one-check-mode) > a.help-link')).toEqual([
    helpFor('intake'),
  ]);
  storeState({
    feed: {
      shown: true,
      title: 'Vehicles',
      pages: [],
      filter: 'needs',
      counts: null,
      keyOpen: null,
      report: false,
    },
    reportFor: null,
  });
  expect(linksIn(<Feed act={{}} />)).toEqual([helpFor('page')]);
  storeState({
    switches: {
      autoPages: true,
      autoFollowUps: true,
      autoAdvance: true,
      checkBeforeContinue: true,
      overwrite: false,
      finishSound: true,
    },
  });
  expect(linksIn(<Settings act={{ switch() {} }} />)).toEqual([helpFor('settings')]);
  storeState({ details: null });
  expect(linksIn(<Details act={{}} />)).toEqual([helpFor('details')]);

  // Home's, written in the panel's page: first in its pane, the same link.
  const home =
    page('sidepanel/sidepanel.html').querySelector('section#home.pane')?.firstElementChild ?? null;
  expect(home?.matches('a.help-link')).toBe(true);
  expect(linkSays(home)).toEqual(helpFor('home'));

  // A static page: nothing in it runs.
  expect(guide.querySelectorAll('script').length).toBe(0);
});
