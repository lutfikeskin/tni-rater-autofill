import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { storeState } from '../../sidepanel/panel/state-store.js';
import { overlayKey } from '../../sidepanel/panel/overlay-keys.js';
import { Initials } from '../../sidepanel/panel/initials-view.jsx';

// W53-13 (TNI, 2026-12-19): 26% of store quotes had no agent initials. With none set (Settings, or
// the organization's policy), a PDF the agent chooses asks for them first and loads, without being
// chosen again, once they are given. Set initials change nothing.

const src = (file) => fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
const pdf = (name) => ({ name, type: 'application/pdf', arrayBuffer: async () => new ArrayBuffer(1) });

// loadFile as intake.js has it, run with the parts it reaches faked: what it does before it reads the PDF.
function loadFileWith({ initials }) {
  const text = src('sidepanel/panel/intake.js');
  const start = text.indexOf('async function loadFile(');
  let depth = 0, i = text.indexOf(') {', start) + 2;
  for (; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}' && --depth === 0) break;
  }
  const calls = [];
  /** @type {Record<string, any>} */
  const context = {
    $: () => ({ hidden: false }),
    showLoadError: (msg) => calls.push(['error', msg]),
    // (The fake PDF has no fields, so a load that gets as far as reading it ends in this error.)
    usage: { agentInitials: async () => initials },
    askInitials: (file) => calls.push(['ask', file.name]),
    pdfjs: {},
    readIntakeFields: async () => { calls.push(['read']); return {}; },
  };
  vm.runInNewContext(text.slice(start, i + 1), context);
  return { loadFile: context.loadFile, calls };
}

test('a PDF chosen with no initials asks for them before anything is read', async () => {
  const { loadFile, calls } = loadFileWith({ initials: null });
  await loadFile(pdf('intake.pdf'));
  expect(calls).toEqual([['ask', 'intake.pdf']]);
});

test('initials set (typed, or by policy) change nothing: the PDF is read', async () => {
  const { loadFile, calls } = loadFileWith({ initials: 'JK' });
  await loadFile(pdf('intake.pdf'));
  expect(calls.filter(([what]) => what !== 'error')).toEqual([['read']]);
});

test('the same intake loaded again for a New quote, and the PDF just asked about, are not asked again; a file that is no PDF is told so first', async () => {
  const none = loadFileWith({ initials: null });
  await none.loadFile(pdf('intake.pdf'), { reset: true });
  await none.loadFile(pdf('intake.pdf'), { initialsAsked: true });
  expect(none.calls.filter(([what]) => what !== 'error')).toEqual([['read'], ['read']]);
  const notPdf = loadFileWith({ initials: null });
  await notPdf.loadFile({ name: 'notes.txt', type: 'text/plain' });
  expect(notPdf.calls).toEqual([['error', 'That is not a PDF.']]);
});

// The question's own flow (pdf-view.js askInitials, giveInitials, cancelInitials), with the panel faked.
function flow() {
  const text = src('sidepanel/panel/pdf-view.js');
  const from = text.indexOf('/** @type {File | null} */\nlet waitingFile');
  const to = text.indexOf('// New quote with this intake', from);
  const calls = [];
  const focused = [];
  const state = { initialsAsk: null };
  /** @type {Record<string, any>} */
  const context = {
    state,
    document: { activeElement: { id: 'file-button' } },
    HTMLElement: Object,
    flushSync: (fn) => fn(),
    render: () => calls.push(['render', state.initialsAsk ? 'open' : 'closed']),
    $: (id) => ({ focus: () => focused.push(id) }),
    saveInitials: async (value) => calls.push(['saved', value]),
    loadChosenFile: async (file, options) => calls.push(['load', file.name, options]),
  };
  vm.runInNewContext(text.slice(from, to), context);
  return { ask: context.askInitials, give: context.giveInitials, cancel: context.cancelInitials, calls, focused, state };
}

test('the initials are saved, then the PDF that waited loads, without being chosen again', async () => {
  const f = flow();
  f.ask(pdf('first.pdf'));
  expect(f.state.initialsAsk).toEqual({ fileName: 'first.pdf', note: null });
  expect(f.focused).toEqual(['initials-box']);
  await f.give('jk');
  expect(f.calls.filter(([what]) => what !== 'render')).toEqual([['saved', 'jk'], ['load', 'first.pdf', { initialsAsked: true }]]);
  expect(f.state.initialsAsk).toBeNull();
});

test('a second Enter while the initials are being saved loads the PDF once; a cancel then loads nothing', async () => {
  const f = flow();
  f.ask(pdf('first.pdf'));
  await Promise.all([f.give('jk'), f.give('jk')]);
  expect(f.calls.filter(([what]) => what !== 'render')).toEqual([['saved', 'jk'], ['load', 'first.pdf', { initialsAsked: true }]]);
  const g = flow();
  g.ask(pdf('first.pdf'));
  const giving = g.give('jk');
  g.cancel();
  await giving;
  expect(g.calls.some(([what]) => what === 'load')).toBe(false);
});

test('empty initials keep the question and the PDF; a newer PDF takes the place of the waiting one; cancel forgets it', async () => {
  const f = flow();
  f.ask(pdf('first.pdf'));
  await f.give('  ');
  expect(f.state.initialsAsk.note).toMatch(/initials/);
  expect(f.calls.some(([what]) => what === 'saved' || what === 'load')).toBe(false);
  f.ask(pdf('second.pdf'));
  f.cancel();
  expect(f.state.initialsAsk).toBeNull();
  await f.give('JK');
  expect(f.calls.some(([what]) => what === 'saved' || what === 'load')).toBe(false);
  f.ask(pdf('first.pdf'));
  f.ask(pdf('second.pdf'));
  await f.give('JK');
  expect(f.calls.find(([what]) => what === 'load')[1]).toBe('second.pdf');
});

// The dialog.
beforeEach(() => { storeState({ initialsAsk: null }); });
afterEach(cleanup);

function setup(ask) {
  const calls = [];
  storeState({ initialsAsk: ask });
  const view = render(<div id="initials-view"><Initials act={{ give: (v) => calls.push(['give', v]), cancel: () => calls.push(['cancel']) }} /></div>);
  return { calls, view };
}

test('the dialog is labelled, names the PDF, and Enter or Save and load gives what was typed', () => {
  const { calls } = setup({ fileName: 'intake.pdf', note: null });
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  expect(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent).toBe('Your initials');
  expect(document.getElementById(dialog.getAttribute('aria-describedby')).textContent).toMatch(/intake\.pdf loads/);
  expect(document.querySelector('label[for="initials-box"]')).not.toBeNull();
  const box = document.getElementById('initials-box');
  fireEvent.change(box, { target: { value: 'jk' } });
  fireEvent.submit(dialog);
  expect(calls).toEqual([['give', 'jk']]);
  fireEvent.click(document.getElementById('initials-cancel'));
  expect(calls.at(-1)).toEqual(['cancel']);
});

test('nothing is drawn without the question, and a note shows when the box was left empty', () => {
  setup(null);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  cleanup();
  setup({ fileName: 'intake.pdf', note: 'Type your initials to load your PDF.' });
  expect(document.getElementById('initials-note').hidden).toBe(false);
});

test('Escape cancels and Tab stays inside the dialog', () => {
  const closed = [];
  storeState({ initialsAsk: { fileName: 'a.pdf', note: null } });
  render(<><button type="button" id="outside">Outside</button><div id="initials-view"><Initials act={{ give: () => {}, cancel: () => {} }} /></div></>);
  const layers = [{ el: document.getElementById('initials-view'), open: true, close: () => closed.push('cancel'), modal: true }];
  const key = (init) => { const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); overlayKey(e, layers); return e; };
  expect(key({ key: 'Escape' }).defaultPrevented).toBe(true);
  expect(closed).toEqual(['cancel']);
  document.getElementById('outside').focus();
  key({ key: 'Tab' });
  expect(document.activeElement.id).toBe('initials-box');
  document.getElementById('initials-cancel').focus();
  key({ key: 'Tab' });
  expect(document.activeElement.id).toBe('initials-box');
});
