// Fakes for safety-08.test.js beyond harness.js: the panel opened as the extension opens it (its
// entry, sidepanel.js, wired and started), intake PDFs from the test fixtures, a clock-free way to
// let the panel's queued work run, and the quote page's frames behind chrome.scripting.
import fs from 'node:fs';
import { expect, vi } from 'vitest';
import { assistContextKey, collectItems } from '../../../src/ai/common.js';
import { DEFAULT_MODEL } from '../../../src/ai/luna.js';
import { PROVIDERS } from '../../../src/ai/providers.js';
import { amwins } from '../../../src/carriers/amwins.js';
import { makeChrome } from './chrome-fake.js';
import { loadPanel, put } from './harness.js';

/** @typedef {import('./chrome-fake.js').FakeChrome} FakeChrome */
/** @typedef {import('./chrome-fake.js').Injection & { injectImmediately?: boolean }} Injection a call into the page; at once (`injectImmediately`) it waits on no frame */

/**
 * An intake PDF from test/fixtures, as the file picker hands it over.
 * @param {string} fixture its path under test/fixtures
 * @param {string} [name] the file's name
 */
export const pdfFile = (fixture, name = fixture.split('/').pop() ?? fixture) =>
  new File([fs.readFileSync(`test/fixtures/${fixture}`)], name, { type: 'application/pdf' });

/** Lets what the panel queued run: promise jobs and zero-delay timers, a few rounds. @param {number} [rounds] */
export async function settle(rounds = 8) {
  for (let i = 0; i < rounds; i++)
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
}

/** Promise jobs, and what Chrome's stand-ins answer, a few rounds, whatever timers are faked. @param {number} [rounds] */
export async function flush(rounds = 6) {
  for (let i = 0; i < rounds; i++)
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
}

/** A value as plain data (no Maps, class instances or undefined). @param {unknown} v */
export const plain = (v) => JSON.parse(JSON.stringify(v));

// The panels opened in this test: the stand-in each runs against, how often it saved something, and
// what it keeps on the page while open (its intervals, its listeners on the document and window).
/** @type {{ chrome: FakeChrome | null, writes: number, intervals: ReturnType<typeof setInterval>[], listeners: (() => void)[] }[]} */
const open = [];
const activity = () => open.reduce((n, p) => n + (p.chrome?.calls.length ?? 0) + p.writes, 0);

/**
 * Closes the panels opened since the last call, as leaving their page does: what they have under way
 * (a save, an upload) ends first, then their intervals and listeners go, so none of it lands in the
 * next panel's page. Under real timers only.
 */
export async function closePanels() {
  for (let i = 0, last = -1; i < 200 && activity() !== last; i++) {
    last = activity();
    await settle(3);
  }
  for (const panel of open.splice(0)) {
    panel.intervals.forEach((id) => {
      clearInterval(id);
    });
    panel.listeners.forEach((remove) => {
      remove();
    });
    if (!panel.chrome) continue;
    for (const group of Object.values(panel.chrome.events))
      for (const event of Object.values(group)) event.listeners = [];
    panel.chrome.api.storage.onChanged.listeners = [];
  }
}

/**
 * The browser pieces jsdom lacks, faked at their boundary: ResizeObserver (the PDF sheet watches its
 * width), the agent's motion setting, scrolling into view, and pdf.js's worker (run in this thread, as
 * pdf.js does when `pdfjsWorker` is on the page). The network is off in harness.js.
 */
export async function browserBoundaries() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  HTMLMediaElement.prototype.play = async function play() {};
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
}

/**
 * The panel's page started (its script, sidepanel.js, wires the controls and runs init) on a fresh copy
 * of its modules, with what it keeps on the page noted for closePanels. `started` says when it has.
 * @param {FakeChrome | null} chrome
 * @param {string} search
 * @param {() => void} started
 */
async function startPage(chrome, search, started) {
  if (open.length) await closePanels();
  await browserBoundaries();
  const panel = await loadPanel({ chrome, search });
  const watched = {
    chrome,
    writes: 0,
    intervals: /** @type {ReturnType<typeof setInterval>[]} */ ([]),
    listeners: /** @type {(() => void)[]} */ ([]),
  };
  chrome?.api.storage.onChanged.addListener(() => {
    watched.writes++;
  });
  open.push(watched);
  const { setInterval: start } = globalThis;
  vi.stubGlobal('setInterval', (/** @type {Parameters<typeof start>} */ ...args) => {
    const id = start(...args);
    watched.intervals.push(id);
    return id;
  });
  const targets = [document, window].map((target) => ({ target, add: target.addEventListener }));
  for (const { target, add } of targets) {
    target.addEventListener = (/** @type {Parameters<typeof add>} */ ...args) => {
      add.apply(target, args);
      watched.listeners.push(() => {
        target.removeEventListener(args[0], args[1], args[2]);
      });
    };
  }
  try {
    await import('../../../sidepanel/sidepanel.js');
    await vi.waitFor(started, { timeout: 20_000 });
    await settle();
  } finally {
    for (const { target, add } of targets) target.addEventListener = add;
  }
  return panel;
}

/**
 * The panel as the extension opens it, once it has followed the tab in front. Passing a FakeChrome a
 * panel already used is that panel opened again: the one before it closes first. The AI assistant is
 * off in Settings, so no review is asked for.
 * @param {{ chrome?: FakeChrome, search?: string }} [options]
 */
export async function openPanel({ chrome = makeChrome(), search = '' } = {}) {
  // An outgoing refresh may query the active tab while closePanels drains its
  // pending work. Only the new panel's query can signal completion here.
  if (open.length) await closePanels();
  const local = chrome.api.storage.local.data;
  local.set('settings', { .../** @type {object} */ (local.get('settings') ?? {}), aiOn: false });
  const before = chrome.callsTo('tabs.query').length;
  return {
    ...(await startPage(chrome, search, () =>
      expect(chrome.callsTo('tabs.query').length).toBeGreaterThan(before),
    )),
    chrome,
  };
}

/** The panel's page opened outside the extension (no chrome.*), as the preview runs it. */
export const openPreview = () =>
  startPage(null, '', () => expect(document.getElementById('devrec')).not.toBe(null));

/**
 * The page's kit in one frame, as the panel's injected functions reach it (`globalThis.__raterKit`).
 * @typedef {Record<string, unknown> & { version?: string | number, build?: string }} FakeKit
 */

/**
 * The quote page behind chrome.scripting.executeScript: its frames, each a document holding a kit
 * (or none). A call with `files` puts the kit in (`kit` is what a frame holds after the injection);
 * a call with `func` runs it in each frame named, with that frame's kit as `globalThis.__raterKit`,
 * as Chrome runs an injected function in the page, and gives back what it returned (null for
 * nothing). `before(injection)` sees each call first and may answer it itself.
 * @param {FakeChrome} chrome
 * @param {{ frames?: { id: number, doc: string, kit: FakeKit | null }[], kit?: () => FakeKit,
 *   before?: (injection: Injection) => unknown }} [options]
 */
export function quotePage(
  chrome,
  {
    frames = [{ id: 0, doc: 'd0', kit: null }],
    kit = () => ({ version: 94, build: 'b2' }),
    before,
  } = {},
) {
  /** @type {{ target: Injection['target'], files: string[] | null, func: Function | null, args: unknown[] | null, injectImmediately: boolean }[]} */
  const seen = [];
  const page = { frames, seen, injected: /** @type {number[][]} */ ([]) };
  chrome.answer.executeScript = (/** @type {Injection} */ injection) => {
    const { target } = injection;
    seen.push({
      target,
      files: injection.files ?? null,
      func: injection.func ?? null,
      args: injection.args ?? null,
      injectImmediately: !!injection.injectImmediately,
    });
    const own = before?.(injection);
    if (own !== undefined)
      return /** @type {ReturnType<FakeChrome['answer']['executeScript']>} */ (own);
    const here = page.frames.filter((f) =>
      target.frameIds ? target.frameIds.includes(f.id) : target.allFrames || f.id === 0,
    );
    if (injection.files) {
      if (injection.files.some((f) => f.endsWith('pagekit.js')))
        page.injected.push(here.map((f) => f.id));
      for (const f of here) f.kit = Object.assign(f.kit ?? {}, kit());
      return here.map((f) => ({ frameId: f.id, documentId: f.doc }));
    }
    const func = /** @type {(...args: unknown[]) => unknown} */ (injection.func);
    const holder = /** @type {{ __raterKit?: unknown }} */ (globalThis);
    return Promise.all(
      here.map(async (f) => {
        let answer;
        holder.__raterKit = f.kit ?? undefined;
        try {
          answer = func(...(injection.args ?? []));
        } finally {
          delete holder.__raterKit;
        }
        return { frameId: f.id, documentId: f.doc, result: (await answer) ?? null };
      }),
    );
  };
  return page;
}

/** A promise settled by hand. @template T */
export function gate() {
  /** @type {(value: T) => void} */
  let open = () => {};
  /** @type {(error: unknown) => void} */
  let fail = () => {};
  /** @type {Promise<T>} */
  const promise = new Promise((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

/**
 * The record a fixture intake PDF reads as (src/intake-forms.js readIntake), for a panel given an
 * intake without loading it. Call after loadPanel (the same fresh modules).
 * @param {string} [fixture]
 * @returns {Promise<import('../../../types.js').ClientRecord>}
 */
export async function fixtureRecord(fixture = 'sample-intake.pdf') {
  await browserBoundaries();
  const pdfjs = await import('../../../lib/pdf.min.mjs');
  const { readIntakeFields } = await import('../../../src/intake.js');
  const { readIntake } = await import('../../../src/intake-forms.js');
  const result = readIntake(
    await readIntakeFields(pdfjs, new Uint8Array(fs.readFileSync(`test/fixtures/${fixture}`))),
  );
  if ('error' in result) throw new Error(result.error);
  return result.record;
}

/** A PDF string: UTF-16BE in hex, as any text may be. @param {string} text */
const pdfText = (text) =>
  `<FEFF${[...text].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}>`;

/**
 * An intake PDF: text fields, each on its page at its place (PDF points, from the page's bottom
 * left), on pages of 600 by 800 points, as the file picker hands it over.
 * @param {Record<string, { value?: string, page?: number, rect?: number[] }>} fields
 * @param {{ name?: string, pages?: number }} [options]
 */
export function intakePdf(fields, { name = 'client.pdf', pages = 1 } = {}) {
  const pageRef = (/** @type {number} */ i) => `${i + 3} 0 R`;
  const all = Object.entries(fields).map(
    ([field, { value = '', page = 0, rect = [0, 0, 10, 10] }], i) => ({
      field,
      value,
      page,
      rect,
      ref: `${pages + 3 + i} 0 R`,
    }),
  );
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${all.map((f) => f.ref).join(' ')}] >> >>`,
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => pageRef(i)).join(' ')}] /Count ${pages} >>`,
    ...Array.from(
      { length: pages },
      (_, i) =>
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Annots [${all
          .filter((f) => f.page === i)
          .map((f) => f.ref)
          .join(' ')}] >>`,
    ),
    ...all.map(
      (f) =>
        `<< /Type /Annot /Subtype /Widget /FT /Tx /Rect [${f.rect.join(' ')}] /P ${pageRef(f.page)} /T ${pdfText(f.field)} /V ${pdfText(f.value)} >>`,
    ),
  ];
  let out = '%PDF-1.7\n';
  const at = objects.map((body, i) => {
    const offset = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new File([new TextEncoder().encode(out)], name, { type: 'application/pdf' });
}

/**
 * The PDF sheet's page area as a browser lays it out, which jsdom doesn't: an area 628 by 400 that
 * scrolls over the page drawn (the canvas's own size), each mark at the place its style gives, and a
 * 2D canvas that draws nothing but notes each page copied onto the sheet's canvas. Call once the
 * panel is open (openPanel); `restore` puts the canvas back.
 */
export function pdfScreen({ width = 628, height = 400 } = {}) {
  const scroll = /** @type {HTMLElement} */ (document.getElementById('pdf-scroll'));
  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('pdf-canvas'));
  const at = { left: 0, top: 0 };
  const drawn = (/** @type {'width' | 'height'} */ side) => parseFloat(canvas.style[side]) || 0;
  Object.defineProperties(scroll, {
    clientWidth: { value: width },
    clientHeight: { value: height },
    scrollWidth: { get: () => Math.max(width, drawn('width')) },
    scrollHeight: { get: () => Math.max(height, drawn('height')) },
    scrollLeft: {
      get: () => at.left,
      set: (v) => {
        at.left = v;
      },
    },
    scrollTop: {
      get: () => at.top,
      set: (v) => {
        at.top = v;
      },
    },
    scrollTo: {
      value: (/** @type {number} */ x, /** @type {number} */ y) => {
        at.left = x;
        at.top = y;
      },
    },
    setPointerCapture: { value: () => {} },
  });
  /** @type {[number, number, number, number][]} */
  const copies = [];
  const { getContext } = HTMLCanvasElement.prototype;
  const { getBoundingClientRect } = Element.prototype;
  const context = (/** @type {HTMLCanvasElement} */ of) =>
    new Proxy(/** @type {Record<string | symbol, unknown>} */ ({ canvas: of }), {
      get: (own, key) => {
        if (key === 'drawImage' && of === canvas)
          return (
            /** @type {HTMLCanvasElement} */ from,
            /** @type {number} */ x,
            /** @type {number} */ y,
          ) => {
            copies.push([from.width, from.height, x, y]);
          };
        if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
        if (key === 'measureText') return () => ({ width: 0 });
        return key in own ? own[key] : () => {};
      },
      set: (own, key, value) => {
        own[key] = value;
        return true;
      },
    });
  HTMLCanvasElement.prototype.getContext = /** @type {typeof getContext} */ (
    /** @type {unknown} */ (
      function contextOf(/** @type {string} */ _kind) {
        return context(/** @type {HTMLCanvasElement} */ (/** @type {unknown} */ (this)));
      }
    )
  );
  Element.prototype.getBoundingClientRect = function rectOf() {
    if (!(this instanceof HTMLElement) || !this.classList.contains('pdf-mark'))
      return getBoundingClientRect.call(this);
    const [x, y, w, h] = [this.style.left, this.style.top, this.style.width, this.style.height].map(
      parseFloat,
    );
    return new DOMRect(x - at.left, y - at.top, w, h);
  };
  return {
    scroll,
    canvas,
    copies,
    restore: () => {
      HTMLCanvasElement.prototype.getContext = getContext;
      Element.prototype.getBoundingClientRect = getBoundingClientRect;
    },
  };
}

/** A kit report of a page filled, with only the parts a test gives. @param {Record<string, unknown>} [extra] */
export const fillReport = (extra = {}) => ({
  fields: 1,
  filled: [],
  kept: [],
  failed: [],
  noData: [],
  leftRequired: [],
  unknown: [],
  actions: [],
  blocked: [],
  blockers: [],
  skipped: [],
  invalidatedActions: [],
  protectedKeys: [],
  labels: [],
  choices: [],
  halted: false,
  ...extra,
});

/**
 * A panel with client `Avery Freight`'s intake and its quote tab (7, /quote-A, a one-address carrier
 * like AmWINS) in front, for a fill there. The page's kit answers a fill when the test lets it
 * (`release`, `reject`). Timers are faked (setImmediate is not: flush).
 * @param {{ kit?: Record<string, unknown> }} [options] the kit's other methods
 */
export async function fillPanel({ kit = {} } = {}) {
  await flush();
  if (vi.isFakeTimers()) vi.clearAllTimers();
  else
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
  await browserBoundaries();
  const panel = await loadPanel({ chrome: makeChrome() });
  const { core, coordinator, usageLog, reportModel } = panel;
  const chrome = /** @type {FakeChrome} */ (panel.chrome);
  const { state } = core;
  // The page view's list (#report) and the dock (#fill-stop), as sidepanel.js draws them.
  const { mountFeed } = await import('../../../sidepanel/panel/feed-view.jsx');
  const { mountDock } = await import('../../../sidepanel/panel/steps-view.jsx');
  const none = () => {};
  mountFeed(document.getElementById('feed-root'), {
    setFilter: none,
    showPast: none,
    toggleKey: none,
    clearMarks: none,
  });
  mountDock(document.getElementById('dock-root'), {
    fill: none,
    stop: none,
    next: none,
    lookRight: none,
    approve: none,
    defaults: none,
    summary: none,
    alt: none,
  });
  for (
    let i = 0;
    i < 40 && !(document.getElementById('report') && document.getElementById('fill-stop'));
    i++
  )
    await flush(1);
  expect([document.getElementById('report'), document.getElementById('fill-stop')]).not.toContain(
    null,
  );
  usageLog.restoreSession({ id: 'session-A', intakeId: 'intake-A' });
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  usageLog.onLogged((events) =>
    logged.push(...events.map((e) => /** @type {Record<string, unknown>} */ (e))),
  );
  const url = 'https://carrier.test/quote-A';
  const carrier = /** @type {import('../../../types.js').CarrierConfig} */ (
    /** @type {unknown} */ ({
      id: 'amwins',
      name: 'AmWINS',
      practice: false,
      layoutSteps: amwins.layoutSteps,
      rules: [
        {
          name: 'Client',
          value: (/** @type {{ applicant?: { name?: string } }} */ r) => r.applicant?.name,
        },
      ],
    })
  );
  const record = {
    applicant: { name: 'Avery Freight' },
    garaging: {},
    operations: {},
    vehicles: [],
    trailers: [],
    drivers: [],
    priorInsurance: [],
    coverage: {},
  };
  put(state, {
    intake: { intakeId: 'intake-A', record, warnings: [], done: [], agentEdited: [] },
    tab: { id: 7, url, carrier },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
    view: 'page',
    switches: {
      autoPages: false,
      autoFollowUps: true,
      autoAdvance: true,
      checkBeforeContinue: false,
      overwrite: false,
      finishSound: false,
      turnSound: false,
    },
  });
  state.quoteOwners.set(7, 'intake-A');
  chrome.openTab({ id: 7, url, active: true });

  /** Each fill the kit was asked for: its plan and options. @type {{ plan: { name?: string, value?: unknown }[], options: Record<string, unknown> }[]} */
  const fills = [];
  const waiting = /** @type {ReturnType<typeof gate<unknown>>} */ (gate());
  const page = quotePage(chrome, {
    frames: [
      {
        id: 0,
        doc: 'd0',
        kit: {
          version: 94,
          build: 'b2',
          fill: (/** @type {never} */ plan, /** @type {never} */ options) => {
            fills.push({
              plan: /** @type {object[]} */ (plan).map((step) => ({ ...step })),
              options,
            });
            return waiting.promise;
          },
          capture: () => ({
            isTopFrame: true,
            page: '/quote-A',
            step: '',
            buttons: [],
            controls: [],
            messages: [],
          }),
          busy: () => false,
          signature: () => 'same',
          stop: () => true,
          progress: () => null,
          timeline: () => null,
          decisionSnapshot: () => null,
          ...kit,
        },
      },
    ],
  });
  /** The recorder's orders on the tab, as the page got them. */
  const recorder = () =>
    chrome
      .callsTo('tabs.sendMessage')
      .map(([, m]) => /** @type {{ ra?: string, cmd: string }} */ (m))
      .filter((m) => m.ra === 'recorder')
      .map((m) => m.cmd);
  /** A page filled before: its report, so the next automatic fill there is a follow-up. */
  const reported = () => {
    const key = String(reportModel.currentReportKey());
    const entry = {
      key,
      tabId: 7,
      page: '/quote-A',
      fields: 1,
      filled: 0,
      left: 0,
      list: [],
      at: 1,
    };
    state.reports.set(key, entry);
    state.autoPages.add('/quote-A');
    return /** @type {Record<string, unknown> & { key: string }} */ (entry);
  };
  /** Starts a fill the agent asks for, or a follow-up (`auto`), up to the kit being asked to fill. @param {boolean} auto */
  const start = async (auto) => {
    const entry = auto ? reported() : null;
    if (auto) {
      coordinator.scheduleAutoFill('/quote-A');
      await vi.advanceTimersByTimeAsync(600);
    } else void panel.fill.fillPage();
    for (let i = 0; i < 60 && !fills.length; i++) await flush(1);
    expect(
      fills.length,
      `the kit was asked to fill (${JSON.stringify(logged.filter((e) => e.error))})`,
    ).toBe(1);
    return entry;
  };
  /** The fill comes back with a report, or fails, and all it set off at once has run. @param {unknown} report */
  const release = async (report) => {
    waiting.open(report);
    await flush(20);
  };
  /** @param {Error} error */
  const reject = async (error) => {
    waiting.fail(error);
    await flush(20);
  };
  return {
    ...panel,
    chrome,
    state,
    client: record,
    carrier,
    logged,
    fills,
    page,
    recorder,
    reported,
    start,
    release,
    reject,
  };
}

/**
 * fillPanel with the AI's answer to the one question a fill left on the page kept as it keeps Luna's
 * (nothing is asked of the network), and the AI putting its answers in itself: `assist()` is what
 * follows that fill (runAssist), and the answer goes in through the page's kit (`kit`).
 * @param {Record<string, unknown>} kit
 */
export async function assistPanel(kit) {
  const choice = { key: 'choice', label: 'Choice', current: '', options: ['Yes', 'No'] };
  const t = await fillPanel({
    kit: {
      markKey: () => undefined,
      aiBanner: () => undefined,
      answerEdits: () => [],
      decisionSnapshot: () => JSON.stringify(['/quote-A', [choice]]),
      answer: () => [{ key: 'choice', label: 'Choice', ok: true, shown: 'No' }],
      ...kit,
    },
  });
  const { core, state, usageLog, assistant } = t;
  await usageLog.saveSettings({ lunaAuto: true });
  /** @type {Record<string, unknown>} */
  const pick = {
    key: 'choice',
    label: 'Choice',
    controlKind: 'radio',
    choice: 'No',
    autoOk: true,
    applyable: true,
    options: ['Yes', 'No'],
    tip: '',
    checks: [],
  };
  const left = [{ unknown: [{ ...choice, controlKind: 'radio' }] }];
  for (const item of collectItems(left).items) {
    state.aiCache.set(
      core.aiCacheSignature({
        tabId: 7,
        page: '/quote-A',
        model: DEFAULT_MODEL,
        policy: PROVIDERS.luna.policy,
        contextHash: core.aiFingerprint(assistContextKey(t.client, state.active, t.carrier.id)),
        itemHash: core.aiItemFingerprint(item),
        quoteHash: core.aiFingerprint(state.tab?.url),
      }),
      pick,
    );
  }
  const assist = () =>
    assistant.runAssist(left, { tabId: 7, page: '/quote-A', carrier: t.carrier });
  return { ...t, pick, assist };
}

/**
 * The browser's private file system (navigator.storage.getDirectory, which jsdom lacks), in memory:
 * folders of text files, as the developer recording keeps itself in. `wrote` is told of each file
 * written. `remove` takes it away again (a browser without one: the recording is in memory only).
 * @param {(path: string, text: string) => void} [wrote]
 */
export function privateFiles(wrote = () => {}) {
  const folder = (/** @type {string} */ path) => {
    /** @type {Map<string, unknown>} */
    const held = new Map();
    const find = (
      /** @type {string} */ name,
      /** @type {boolean | undefined} */ create,
      /** @type {() => unknown} */ make,
    ) => {
      if (!held.has(name)) {
        if (!create) throw new DOMException(`no ${name}`, 'NotFoundError');
        held.set(name, make());
      }
      return held.get(name);
    };
    return {
      getDirectoryHandle: async (/** @type {string} */ name, { create = false } = {}) =>
        find(name, create, () => folder(`${path}${name}/`)),
      getFileHandle: async (/** @type {string} */ name, { create = false } = {}) =>
        find(name, create, () => {
          let text = '';
          return {
            createWritable: async () => ({
              write: async (/** @type {string} */ t) => {
                text = t;
                wrote(`${path}${name}`, t);
              },
              close: async () => {},
            }),
            getFile: async () => ({ text: async () => text }),
          };
        }),
      removeEntry: async (/** @type {string} */ name) => {
        held.delete(name);
      },
      entries: async function* entries() {
        yield* held.entries();
      },
    };
  };
  const root = folder('');
  Object.defineProperty(navigator, 'storage', {
    value: { getDirectory: async () => root },
    configurable: true,
  });
  return { remove: () => Reflect.deleteProperty(navigator, 'storage') };
}

/**
 * Waits for what the panel does under faked timers: the clock goes on in small steps (no real time
 * passes) until it ends. @template T @param {Promise<T>} doing @param {number} [limit] ms of the faked clock
 * @returns {Promise<T>}
 */
export async function runClock(doing, limit = 30_000) {
  let over = false;
  const ended = () => {
    over = true;
  };
  doing.then(ended, ended);
  for (let at = 0; !over && at < limit; at += 50) {
    await flush(2);
    if (!over) await vi.advanceTimersByTimeAsync(50);
  }
  expect(over, 'it ended').toBe(true);
  return doing;
}
