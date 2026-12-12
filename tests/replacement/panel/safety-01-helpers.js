// Fakes and readers for safety-01.test.js, on top of harness.js: the carrier's page as the panel's
// chrome.scripting calls reach it (its frames and the kit each holds), and the fill report as the
// agent sees it (its records, and what React drew above its list).

/**
 * @typedef {{ frameId: number, kit: Record<string, unknown> | null }} PageFrame  one frame of the
 *   page and the kit it holds (null: a frame whose document has no kit, as after a navigation)
 */

/**
 * A row of a report's list as a test reads it (report-rows.js: answerRecord, needRecord).
 * @typedef {object} ReportRow
 * @property {string} type  'answer' or 'need'
 * @property {string} label
 * @property {{ key: string | null, label?: string }} [x]  an item left for the agent: its question
 * @property {string | null} [settled]
 * @property {boolean} [open]
 * @property {boolean} [pickable]
 * @property {string | null} [where]
 * @property {{ text: string, undo: (() => unknown) | null } | null} [note]
 * @property {{ title: string | null, quiet: string | null, place: unknown, tag: { text: string } | null } | null} [source]
 * @property {string | null} [aiPick]
 * @property {(() => unknown) | null} [aiAccept]
 */

/** The page's global, where the kit lives (`globalThis.__raterKit`). */
const page = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (globalThis));

/**
 * The carrier's page behind chrome.scripting.executeScript: each frame named (all, unless the call
 * names some) runs the call's function with its own kit as `globalThis.__raterKit`, as Chrome runs it
 * in the page; a call that puts files in (the kit, the recorder) puts nothing in here. `frames` is read
 * on every call, so a test can change what the page holds between calls.
 * @param {import('./chrome-fake.js').FakeChrome} chrome
 * @param {() => PageFrame[]} frames
 */
export function pageOfFrames(chrome, frames) {
  chrome.answer.executeScript = (injection) => {
    const named = injection.target.frameIds;
    const chosen = frames().filter((f) => !named || named.includes(f.frameId));
    if (injection.files)
      return chosen.map((f) => ({ frameId: f.frameId, documentId: `doc-${f.frameId}` }));
    return chosen.map((f) => {
      const had = Object.hasOwn(page, '__raterKit');
      const before = page.__raterKit;
      if (f.kit) page.__raterKit = f.kit;
      else delete page.__raterKit;
      try {
        const func = /** @type {(...args: unknown[]) => unknown} */ (injection.func);
        return {
          frameId: f.frameId,
          documentId: `doc-${f.frameId}`,
          result: func(...(injection.args ?? [])),
        };
      } finally {
        if (had) page.__raterKit = before;
        else delete page.__raterKit;
      }
    });
  };
}

/** A kit as the page holds it: its version and build (the panel's check that it is in), and `methods`. @param {Record<string, unknown>} methods */
export const kitWith = (methods) => ({ version: 'test', build: '1', ...methods });

/** The page view's report box (#report), as feed-view.jsx draws it. */
export const reportBox = () => /** @type {HTMLElement} */ (document.getElementById('report'));

/** What the report's box holds, in order, by class: the head, the AI's place, the list. */
export const reportParts = () =>
  [...reportBox().children].map((el) => [el.className, /** @type {HTMLElement} */ (el).hidden]);

/**
 * A card as IssueCard (cards-view.jsx) drew it: its tone, title, text, notes, what it compares, its
 * buttons' words and its role, read from the page.
 * @param {Element} el
 */
export function cardOf(el) {
  return {
    tone: [...el.classList].filter((c) => c !== 'issue').join(' '),
    title: el.querySelector('.issue-title')?.textContent ?? null,
    text:
      el.querySelector('.issue-text > span:not(.issue-title):not(.small-note)')?.textContent ??
      null,
    notes: [...el.querySelectorAll('.small-note')].map((n) => n.textContent),
    compare: [...el.querySelectorAll('.compare > span')].map((n) => n.textContent),
    actions: [...el.querySelectorAll('.issue-actions button')].map((n) => n.textContent),
    role: el.getAttribute('role'),
  };
}

/**
 * What the report says above its list, in order, as notes-view.jsx drew it: a card, a line (its kind
 * and text) or what This page is done says. [] when the report has no head.
 * @returns {({ card: ReturnType<typeof cardOf> } | { line: string, text: string | null } | { done: string | null })[]}
 */
export function headOf() {
  const head = reportBox().querySelector(':scope > .report-head');
  return [...(head?.children ?? [])].map((el) =>
    el.classList.contains('issue')
      ? { card: cardOf(el) }
      : el.classList.contains('done-card')
        ? { done: el.lastElementChild?.textContent ?? null }
        : {
            line: [...el.classList].filter((c) => c !== 'note-line').join(' '),
            text: el.textContent,
          },
  );
}

/** The cards above the report's list. */
export const headCards = () =>
  [...reportBox().querySelectorAll(':scope > .report-head > .issue')].map(cardOf);

/**
 * Mounts the page view's list (feed-view.jsx, as sidepanel.js does), so the report has its box
 * (#report). Call after loadPanel().
 */
export async function mountReportBox() {
  const { mountFeed } = await import('../../../sidepanel/panel/feed-view.jsx');
  mountFeed(document.getElementById('feed-root'), {
    setFilter: () => {},
    showPast: () => {},
    toggleKey: () => {},
    clearMarks: () => {},
  });
}
