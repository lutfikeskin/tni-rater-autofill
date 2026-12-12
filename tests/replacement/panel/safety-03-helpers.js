// Fakes for tests/replacement/panel/safety-03.test.js beyond the shared harness: the panel started
// as Chrome starts it (its page script, with every view drawn), and the rater page the panel's
// injected calls run in (a stand-in page kit).
import { expect, vi } from 'vitest';
import { makeChrome } from './chrome-fake.js';
import { loadPanel } from './harness.js';

/** @typedef {import('./chrome-fake.js').FakeChrome} FakeChrome */
/** @typedef {Awaited<ReturnType<typeof loadPanel>>} Panel */

/** A Progressive quote tab on one of its pages. @param {number} id @param {string} [page] */
export const quoteTab = (id, page = 'AddVehicle') => ({
  id,
  url: `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`,
});

/** A value as stored and read back (plain data, no Maps or class instances). @param {unknown} v */
export const plain = (v) => JSON.parse(JSON.stringify(v));

/** Lets every promise the panel has started run out: the fake chrome answers at once, so a few turns do. */
export async function settle(turns = 5) {
  for (let i = 0; i < turns; i++)
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
}

// The panels started in this test: the stand-in each runs against, how much it has done there
// (calls, storage writes), and the intervals it keeps while it is open (its usage card, its uploads).
/** @type {{ chrome: FakeChrome, writes: number, intervals: ReturnType<typeof setInterval>[] }[]} */
const open = [];
const activity = () => open.reduce((n, p) => n + p.chrome.calls.length + p.writes, 0);

/**
 * Closes the panels started since the last call, as leaving their page does: what they have under way
 * (a review, a save, an upload) ends first, then their intervals stop, so none of it lands in the
 * next panel's page.
 */
export async function closePanels() {
  for (let i = 0, last = -1; i < 200 && activity() !== last; i++) {
    last = activity();
    await settle(3);
  }
  for (const panel of open)
    panel.intervals.forEach((id) => {
      clearInterval(id);
    });
  open.length = 0;
}

/**
 * The panel as it opens: its modules (loadPanel), then its page script (sidepanel/sidepanel.js), which
 * draws every view and runs its start (init: the stored intake, the session, the tab in front).
 * Returns once that start is done: it ends by following the tab in front (refreshTab asks Chrome for
 * it), then nothing is left waiting but timers. What a reopened panel finds is put in `chrome` first.
 * The AI assistant is on by default (through TNI's server); `ai: false` (the default here) turns it
 * off in Settings, so no review of the intake goes out unless a test asks for one.
 * @param {{ chrome?: FakeChrome, search?: string, ai?: boolean }} [options]
 */
export async function bootPanel({ ai = false, ...options } = {}) {
  // An earlier panel of the same test closes before this one takes the page.
  if (open.length) await closePanels();
  const chrome = options.chrome ?? makeChrome();
  const local = chrome.api.storage.local.data;
  if (!ai)
    local.set('settings', { .../** @type {object} */ (local.get('settings') ?? {}), aiOn: false });
  const panel = await loadPanel({ ...options, chrome });
  const watched = {
    chrome,
    writes: 0,
    intervals: /** @type {ReturnType<typeof setInterval>[]} */ ([]),
  };
  chrome.api.storage.onChanged.addListener(() => {
    watched.writes++;
  });
  open.push(watched);
  const { setInterval: start } = globalThis;
  vi.stubGlobal('setInterval', (/** @type {Parameters<typeof start>} */ ...args) => {
    const id = start(...args);
    watched.intervals.push(id);
    return id;
  });
  // What jsdom lacks and the page uses as it starts: the panel's width watcher, and pdf.js's worker
  // (the browser loads it beside the page; here it runs on the page's thread).
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  await import('../../../sidepanel/sidepanel.js');
  await vi.waitFor(() => expect(panel.chrome.callsTo('tabs.query').length).toBeGreaterThan(0));
  await settle();
  return panel;
}

/**
 * The page kit as a rater page holds it (src/kit/): the methods a test gives, and the build the
 * panel checks for before it puts the kit in.
 * @typedef {Record<string, unknown> & { version?: string, build?: string }} FakeKit
 */

/**
 * The rater page in the tab: each call the panel injects (chrome.scripting.executeScript with a
 * func) runs here with `kit` as the page's __raterKit, in one top frame; a file injection (the kit
 * going in) answers for that frame. `kit` may be replaced later (`page.kit = …`).
 * @param {FakeChrome} chrome
 * @param {FakeKit} kit
 */
export function onPage(chrome, kit) {
  const page = { kit, calls: /** @type {unknown[][]} */ ([]) };
  chrome.answer.executeScript = async (injection) => {
    if (!injection.func) return [{ frameId: 0, documentId: 'doc-0', result: null }];
    const run = /** @type {(...args: unknown[]) => unknown} */ (injection.func);
    const g = /** @type {{ __raterKit?: unknown }} */ (globalThis);
    const had = g.__raterKit;
    g.__raterKit = { version: '1', build: 'test', ...page.kit };
    try {
      page.calls.push(injection.args ?? []);
      return [{ frameId: 0, documentId: 'doc-0', result: await run(...(injection.args ?? [])) }];
    } finally {
      g.__raterKit = had;
    }
  };
  return page;
}

/** A PDF string: UTF-16BE in hex, as any text may be. @param {string} s */
const pdfText = (s) =>
  `<FEFF${[...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}>`;

/**
 * An intake PDF with these form fields filled (text boxes, and checkboxes for true/false), one page:
 * what the agent drops on the panel, with the values a test needs.
 * @param {Record<string, string | boolean>} fields
 */
export function intakePdf(fields) {
  const names = Object.keys(fields);
  const off = 4;
  /** @param {string} name @param {number} i */
  const widget = (name, i) => {
    const v = fields[name];
    const at = `/Rect [0 ${i} 10 ${i + 1}] /P 3 0 R /T ${pdfText(name)}`;
    return typeof v === 'boolean'
      ? `<< /Type /Annot /Subtype /Widget /FT /Btn ${at} /V /${v ? 'Yes' : 'Off'} /AS /${v ? 'Yes' : 'Off'} /AP << /N << /Yes ${off} 0 R /Off ${off} 0 R >> >> >>`
      : `<< /Type /Annot /Subtype /Widget /FT /Tx ${at} /V ${pdfText(String(v ?? ''))} >>`;
  };
  const refs = names.map((_, i) => `${i + 5} 0 R`).join(' ');
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${refs}] >> >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [${refs}] >>`,
    '<< /Type /XObject /Subtype /Form /BBox [0 0 10 10] /Length 0 >>\nstream\n\nendstream',
    ...names.map(widget),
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
  return new File([new TextEncoder().encode(out)], 'intake.pdf', { type: 'application/pdf' });
}
