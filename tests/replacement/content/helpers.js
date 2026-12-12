// What the content tests share: the shapes of what the recorder leaves on a page and says to the
// panel, as the tests read them.

/** @typedef {import('../../../types.js').RecorderChange} RecorderChange */

/**
 * A message the recorder sent the panel: its `event`, and the fields any of its events carries.
 * @typedef {object} RecorderMessage
 * @property {string} [ra]
 * @property {string} [event]
 * @property {string} [page]
 * @property {string | null} [step]
 * @property {string | null} [from]
 * @property {number} [fields]
 * @property {RecorderChange[]} [changes]
 * @property {string[]} [keys]
 * @property {string} [text]
 * @property {string} [message]
 * @property {string} [stack]
 * @property {unknown[] | null} [forms]
 */

/**
 * `globalThis.__raterRecorder` (the recorder's `api`). An older build's has less of it.
 * @typedef {object} RecorderApi
 * @property {number} version
 * @property {() => void} rebaseline
 * @property {() => void} dispose
 * @property {() => void} [poll]
 * @property {() => boolean} [alive]
 * @property {{ describe: (el: object) => { key: string, q: string | null, kind: string, label: string }, stepKey: () => string | null | undefined, pageKey: () => string }} [read]
 */

/**
 * Every field change the recorder reported, in order.
 * @param {{ sent: RecorderMessage[] }} h
 */
export const changes = (h) =>
  h.sent
    .filter((message) => message.event === 'field_changes')
    .flatMap((message) => message.changes);

/**
 * The adapter as a page has it: `create` is called here without the kit.
 * @typedef {{ carrier: string, shared: import('../../../types.js').PageAdapterShared, create: () => import('../../../types.js').PageAdapter }} LoadedAdapter
 */

/**
 * The global of a jsdom page the content scripts ran in, with what they and a test put there.
 * @typedef {object} ContentWorld
 * @property {(fn: () => void) => number} setInterval
 * @property {() => void} clearInterval
 * @property {object} chrome
 * @property {LoadedAdapter} __raterAdapter
 * @property {import('../../../types.js').FieldKeyReader} __raterFieldKey
 * @property {RecorderApi} __raterRecorder
 * @property {(url: string, init?: object) => Promise<unknown>} fetch
 * @property {new () => FakeXhr} XMLHttpRequest
 */

/** @typedef {{ listeners: Record<string, Array<() => void>>, open: (method: string, url: string) => void, send: () => void, addEventListener: (type: string, fn: () => void) => void }} FakeXhr */

/**
 * Temporarily binds a jsdom page onto globalThis so src/kit/ modules (`stepKey`, `currentPage`,
 * `pageAt`, `pageBusy`, `capture`, `findAdvanceButton`, `findButton`) run directly against its DOM
 * and adapter.
 * @template T
 * @param {{ document: Document, window: Window & typeof globalThis, adapter: LoadedAdapter, fieldKey: ContentWorld['__raterFieldKey'] }} page
 * @param {() => T} fn
 * @returns {T}
 */
export function withKitGlobals(page, fn) {
  const next = {
    document: page.document,
    location: page.window.location,
    getComputedStyle: page.window.getComputedStyle.bind(page.window),
    Node: page.window.Node,
    NodeFilter: page.window.NodeFilter,
    CSS: { escape: (/** @type {unknown} */ v) => String(v).replace(/[^a-z0-9_-]/gi, '\\$&') },
    window: page.window,
    __raterAdapter: page.adapter,
    __raterFieldKey: page.fieldKey,
  };
  const prev = new Map(
    Object.keys(next).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]),
  );
  for (const [k, v] of Object.entries(next))
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  try {
    return fn();
  } finally {
    for (const [k, desc] of prev) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else Reflect.deleteProperty(globalThis, k);
    }
  }
}
