// @ts-nocheck -- not type-checked yet (audit 2026-11-07, QA-08): fix its errors and take this line out
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { buildPlan, redactionTerms } from '../src/plan.js';
import { collectItems, evidenceFor } from '../src/ai/common.js';
import { progressive } from '../src/carriers/progressive.js';
import { amwins } from '../src/carriers/amwins.js';
import { geico } from '../src/carriers/geico.js';
import { progressivePa } from '../src/carriers/progressive-pa.js';
import { geicoPa } from '../src/carriers/geico-pa.js';
import { advanceFor } from '../src/units.js';
import { fieldChangeEvent, fillEvents, redactor } from '../src/usage.js';
import { assistContextKey } from '../src/ai/common.js';
import { PANEL_SOURCE } from './panel-source.mjs';
import { assertReportResolutions } from './resolution-check.mjs';
import { kitCode } from '../scripts/lib/kit.mjs';
import { makeOverlay } from '../src/agent-defaults/overlay.js';

// This is a deliberately small DOM/ExtJS replay.  It exercises the injected MAIN-world
// script itself, without a browser session, real quote data, or customer identifiers.
// The fill engine as the extension injects it: built from src/kit/ (scripts/lib/kit.mjs).
const PAGEKIT = await kitCode();
// The source of the kit modules the few checks that read how it is written look at.
const CURSOR_SOURCE = fs.readFileSync(new URL('../src/kit/cursor.js', import.meta.url), 'utf8');
const MARKS_SOURCE = fs.readFileSync(new URL('../src/kit/marks.js', import.meta.url), 'utf8');
const FIELD_KEY = fs.readFileSync(new URL('../src/content/field-key.js', import.meta.url), 'utf8');
// A carrier's page adapter, loaded before the kit as the panel does it (harness `adapter`).
const ADAPTERS = Object.fromEntries(['progressive', 'geico', 'amwins', 'progressive-pa'].map((id) => [id, fs.readFileSync(new URL(`../src/content/carriers/${id}.js`, import.meta.url), 'utf8')]));
const RECORDER = fs.readFileSync(new URL('../src/content/recorder.js', import.meta.url), 'utf8');

// A virtual clock for the fill engine's waits (sleep, settle, the retry loops that read Date.now()).
// Whenever the event loop would otherwise sit idle (every promise continuation has run and only
// timers remain), it moves to the earliest due timer and fires that one; the next fires on the next
// idle turn, so continuations interleave as they do with real timers, and each polling loop sees
// as many ticks as in real time. A 6 s settle takes microseconds; this file took 150 s on real
// timers (audit 2026-10-08, finding 15). The engine's context gets this clock's setTimeout,
// clearTimeout and Date; the timers this file's own tests set (a list that loads late, a page that
// clears a value) are on the same clock, so their order against the engine's waits is kept.
function virtualClock() {
  let now = Date.now();
  let seq = 0;
  let armed = null;
  const timers = new Map();
  const fire = () => {
    armed = null;
    let next = null;
    for (const t of timers.values()) if (!next || t.due < next.due || (t.due === next.due && t.seq < next.seq)) next = t;
    if (!next) return;
    timers.delete(next.seq);
    if (next.due > now) now = next.due;
    arm();
    next.fn(...next.args);
  };
  const arm = () => { if (!armed && timers.size) armed = setImmediate(fire); };
  class VirtualDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  return {
    Date: VirtualDate,
    setTimeout(fn, ms = 0, ...args) {
      const id = ++seq;
      timers.set(id, { seq: id, due: now + Math.max(0, Number(ms) || 0), fn, args });
      arm();
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    // The page's own script holding the thread (no timer fires meanwhile).
    advance(ms) { now += ms; },
  };
}
const clock = virtualClock();
// This module's own timers run on the clock too (shadows the globals for the whole file).
// oxlint-disable-next-line no-unused-vars -- shadowed so no test reaches the real timer
const { setTimeout, clearTimeout } = clock;

function attrSelector(node, selector) {
  const attrs = [...selector.matchAll(/\[\s*([^\]=~*^$|\s]+)(?:\s*([~*^$|]?=)\s*["']?([^\]"']*)["']?)?\s*\]/g)];
  return attrs.every(([, name, op, raw]) => {
    const actual = node.getAttribute(name);
    if (actual == null) return false;
    if (!op) return true;
    const wanted = String(raw).trim();
    if (op === '=') return actual === wanted;
    if (op === '*=') return actual.includes(wanted);
    if (op === '~=') return actual.split(/\s+/).includes(wanted);
    if (op === '^=') return actual.startsWith(wanted);
    if (op === '$=') return actual.endsWith(wanted);
    return false;
  });
}

function matchesSimple(node, selector) {
  selector = selector.trim();
  if (!selector || selector === '*') return true;
  for (const not of selector.matchAll(/:not\(([^()]*)\)/g)) {
    if (matchesSimple(node, not[1])) return false;
  }
  selector = selector.replace(/:not\([^()]*\)/g, '');
  // Tag, id and classes outside attribute values ([fieldref="BECAInput.BusinessTypeTextBox"]).
  const bare = selector.replace(/\[[^\]]*\]/g, '');
  const tag = bare.match(/^([a-z][\w-]*)/i)?.[1];
  if (tag && node.tagName !== tag.toUpperCase()) return false;
  const id = bare.match(/#([\w-]+)/)?.[1];
  if (id && node.id !== id) return false;
  for (const cls of bare.matchAll(/\.([\w-]+)/g)) {
    if (!node.className.split(/\s+/).includes(cls[1])) return false;
  }
  return attrSelector(node, selector);
}

function matchesSelector(node, selector) {
  // The pagekit selectors used by this test are comma-separated simple selectors, or simple
  // selectors joined by a descendant combinator (".becaPopupPage [fieldref=…]").
  return selector.split(',').some((part) => {
    const chain = part.trim().split(/\s+(?![^[]*\])/);
    if (!matchesSimple(node, chain.pop())) return false;
    let at = node.parentElement;
    for (const outer of chain.reverse()) {
      while (at && !matchesSimple(at, outer)) at = at.parentElement;
      if (!at) return false;
      at = at.parentElement;
    }
    return true;
  });
}

class FakeNode {
  constructor(tagName, props = {}) {
    this.tagName = tagName.toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.parentElement = null;
    this.ownerDocument = null;
    this.id = props.id ?? '';
    this.name = props.name ?? '';
    this.type = props.type ?? (this.tagName === 'INPUT' ? 'text' : '');
    this.className = props.className ?? '';
    this.disabled = !!props.disabled;
    this.readOnly = !!props.readOnly;
    this.required = !!props.required;
    this.checked = !!props.checked;
    this.style = {};
    this.dataset = {};
    this._attrs = new Map();
    this._listeners = new Map();
    this._textContent = props.textContent ?? '';
    this.labels = [];
    for (const [key, value] of Object.entries(props.attrs ?? {})) this.setAttribute(key, value);
    if (props.ariaLabel) this.setAttribute('aria-label', props.ariaLabel);
    if (props.role) this.setAttribute('role', props.role);
    if (this.id) this.setAttribute('id', this.id);
    if (this.name) this.setAttribute('name', this.name);
    if (this.type) this.setAttribute('type', this.type);
  }

  get textContent() {
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  get localName() { return this.tagName.toLowerCase(); }

  set textContent(value) { this._textContent = String(value ?? ''); }

  get attributes() {
    return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
  }

  // Its shadow root when it is in one (top-level shadow children have a parentNode, no
  // parentElement, as in a browser), else its document.
  getRootNode() {
    let n = this;
    while (n.parentElement) n = n.parentElement;
    return n.parentNode instanceof FakeShadowRoot ? n.parentNode : this.ownerDocument ?? this;
  }

  // In the document: up through its parents, a shadow root to its host, to the document.
  get isConnected() {
    for (let n = this; n;) {
      if (n instanceof FakeDocument) return true;
      n = n.parentElement ?? (n.parentNode instanceof FakeShadowRoot ? n.parentNode : null) ?? (n instanceof FakeShadowRoot ? n.host : null);
    }
    return false;
  }

  // An open shadow root (GEICO draws its radios and buttons in them): reached through shadowRoot,
  // never by a querySelectorAll of the page.
  attachShadow({ mode = 'open' } = {}) {
    const root = new FakeShadowRoot(this);
    // A closed one: no shadowRoot, reached only through chrome.dom.openOrClosedShadowRoot (a test's
    // context gives it as `chrome.dom`).
    if (mode === 'closed') this._closedRoot = root;
    else this.shadowRoot = root;
    return root;
  }

  get classList() { return { contains: (name) => this.className.split(/\s+/).includes(name) }; }

  get nextElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get previousElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    const i = siblings.indexOf(this);
    return i > 0 ? siblings[i - 1] : null;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue;
      node.parentElement = this;
      // The whole subtree joins this document (a radio group appended with its radios), shadow
      // roots included.
      const adopt = (n) => { n.ownerDocument = this.ownerDocument; for (const c of n.children ?? []) adopt(c); if (n.shadowRoot) adopt(n.shadowRoot); if (n._closedRoot) adopt(n._closedRoot); };
      adopt(node);
      this.children.push(node);
    }
    return nodes.at(-1);
  }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    this.parentElement = null;
  }

  replaceChild(next, old) {
    const i = this.children.indexOf(old);
    if (i < 0) throw new Error('old child is not present');
    next.parentElement = this;
    next.ownerDocument = this.ownerDocument;
    this.children[i] = next;
    old.parentElement = null;
    return old;
  }

  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  matches(selector) { return matchesSelector(this, selector); }

  closest(selector) {
    for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node;
    return null;
  }

  contains(node) {
    for (let p = node; p; p = p.parentElement ?? p.parentNode ?? null) if (p === this) return true;
    return false;
  }

  getClientRects() { return this._visible === false ? [] : [{ width: 1, height: 1 }]; }
  focus() {}
  blur() {}

  addEventListener(type, fn) {
    const list = this._listeners.get(type) ?? [];
    list.push(fn);
    this._listeners.set(type, list);
  }

  removeEventListener(type, fn) {
    this._listeners.set(type, (this._listeners.get(type) ?? []).filter((x) => x !== fn));
  }

  dispatchEvent(event) {
    event.target ??= this;
    for (const fn of this._listeners.get(event.type) ?? []) fn.call(this, event);
    this.ownerDocument?._dispatch(event);
    return !event.defaultPrevented;
  }

  click() {
    if (this.disabled) return;
    if (this.type === 'checkbox') this.checked = !this.checked;
    if (this.type === 'radio') {
      const root = this.getRootNode();
      for (const other of root.querySelectorAll('input[type=radio]')) {
        if (other !== this && other.name === this.name) other.checked = false;
      }
      this.checked = true;
    }
    this.onclick?.({ target: this, type: 'click', isTrusted: false });
    this.dispatchEvent({ type: 'click', bubbles: true, isTrusted: false, target: this });
  }

  getAttribute(name) {
    if (name === 'id') return this.id || null;
    if (name === 'name') return this.name || null;
    if (name === 'type') return this.type || null;
    return this._attrs.get(name) ?? null;
  }

  setAttribute(name, value) {
    value = String(value);
    this._attrs.set(name, value);
    if (name === 'id') this.id = value;
    if (name === 'name') this.name = value;
    if (name === 'type') this.type = value;
  }

  removeAttribute(name) { this._attrs.delete(name); }
  hasAttribute(name) { return this._attrs.has(name); }

  compareDocumentPosition() { return 4; }
}

class InputNode extends FakeNode {
  constructor(props = {}) {
    super('input', props);
    this._value = props.value ?? '';
    this.maxLength = props.maxLength ?? 0;
  }

  get value() { return this._value; }
  set value(value) { this._value = String(value ?? ''); }
}

class TextareaNode extends InputNode {
  constructor(props = {}) { super(props); this.tagName = 'TEXTAREA'; }
}

class OptionNode extends FakeNode {
  constructor(text, value = text) {
    super('option', { textContent: text });
    this.text = text;
    this.value = value;
  }
}

class SelectNode extends FakeNode {
  constructor(options, props = {}) {
    super('select', props);
    this.options = options.map((o) => o instanceof OptionNode ? o : new OptionNode(o.text ?? o, o.value ?? o));
    this._value = props.value ?? '';
    this.append(...this.options);
  }

  get value() { return this._value; }
  set value(value) { this._value = String(value ?? ''); }
  get selectedOptions() { return this.options.filter((o) => o.value === this._value); }
}

class FakeDocument extends FakeNode {
  constructor() {
    super('#document');
    this.nodeType = 9;
    this.ownerDocument = this;
    this.body = new FakeNode('body');
    this.body.ownerDocument = this;
    this.head = new FakeNode('head');
    this.head.ownerDocument = this;
    this.title = 'Synthetic Progressive page';
    this._listeners = new Map();
    this.append(this.head, this.body);
  }

  getRootNode() { return this; }
  getElementById(id) { return this.querySelectorAll('*').find((el) => el.id === id) ?? null; }
  createElement(tag) { const el = new FakeNode(tag); el.ownerDocument = this; return el; }
  createTreeWalker() { return { nextNode: () => false, currentNode: null }; }

  addEventListener(type, fn) {
    super.addEventListener(type, fn);
    this._onAddEvent?.(type, fn);
  }

  _dispatch(event) {
    for (const fn of this._listeners.get(event.type) ?? []) fn.call(this, event);
  }
}

class FakeShadowRoot extends FakeNode {
  constructor(host) {
    super('#shadow-root');
    this.nodeType = 11;
    this.host = host;
    this.ownerDocument = host.ownerDocument;
  }

  getRootNode() { return this; }
  getElementById(id) { return this.querySelectorAll('*').find((el) => el.id === id) ?? null; }

  append(...nodes) {
    super.append(...nodes);
    for (const node of nodes) if (node) { node.parentElement = null; node.parentNode = this; }
    return nodes.at(-1);
  }
}

// A <slot>: it shows its host's children for its name, and the host's own text in the default one.
class FakeSlot extends FakeNode {
  constructor(name = '') { super('slot', name ? { attrs: { name } } : {}); }

  assignedNodes() {
    const host = this.getRootNode().host;
    if (!host) return [];
    const name = this.getAttribute('name') ?? '';
    const nodes = host.children.filter((c) => (c.getAttribute('slot') ?? '') === name);
    return !name && host._textContent ? [{ nodeType: 3, textContent: host._textContent }, ...nodes] : nodes;
  }
}

function makeInput(props = {}) { return new InputNode(props); }

function extCmp(id, input, { caption = 'Synthetic question', required = false, value = '', onSet } = {}) {
  const cmp = {
    id,
    dctCaption: caption,
    dctRequired: required,
    el: { dom: input },
    _value: value,
    _handlers: new Map(),
    getValue() { return this._value; },
    getRawValue() { return this._value; },
    on(event, fn) {
      const handlers = this._handlers.get(event) ?? [];
      handlers.push(fn);
      this._handlers.set(event, handlers);
    },
    fireEvent(event, ...args) {
      for (const fn of this._handlers.get(event) ?? []) fn(...args);
    },
    setValue(next) {
      this._value = String(next ?? '');
      this.el.dom.value = this._value;
      onSet?.(this, this._value);
    },
  };
  return cmp;
}

// `adapter`: the carrier whose page adapter is loaded, as on its tabs (`progressive`, always with
// `ext`, is Progressive's). `globals`: more of the page's globals, or ones in place of the defaults.
function harness({ ext = false, progressive = ext, adapter = progressive ? 'progressive' : null, pathname = '/rater', search = '', globals = {} } = {}) {
  const document = new FakeDocument();
  const location = { origin: 'https://synthetic.example', pathname, search };
  const context = {
    document,
    location,
    URL,
    URLSearchParams,
    crypto,
    window: null,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    NodeFilter: { SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
    CSS: { escape: (value) => String(value).replace(/[^a-z0-9_-]/gi, '\\$&') },
    getComputedStyle: () => ({ visibility: 'visible' }),
    MutationObserver: class { observe() {} disconnect() {} },
    Event: class { constructor(type, init = {}) { this.type = type; this.bubbles = !!init.bubbles; this.isTrusted = false; } },
    FocusEvent: class { constructor(type) { this.type = type; } },
    HTMLInputElement: InputNode,
    HTMLTextAreaElement: TextareaNode,
    HTMLSelectElement: SelectNode,
    // The engine waits on the virtual clock (see virtualClock): its sleep() and every Date.now() loop.
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Date: clock.Date,
    ...globals,
  };
  context.window = context;
  context.top = context;
  if (ext) {
    const components = new Map();
    context.Ext = {
      getCmp: (id) => components.get(id) ?? null,
      Ajax: { isLoading: () => false },
      _components: components,
    };
  }
  vm.runInNewContext(FIELD_KEY, context, { filename: 'src/content/field-key.js' });
  if (adapter) vm.runInNewContext(ADAPTERS[adapter], context, { filename: `src/content/carriers/${adapter}.js` });
  vm.runInNewContext(PAGEKIT, context, { filename: 'src/content/pagekit.js' });
  // Every fill in this file is held to the review invariant as it returns (assertLive).
  const kit = context.__raterKit;
  const fill = kit.fill;
  kit.fill = async (plan, options) => {
    const report = await fill(plan, options);
    assertLive(kit, report, plan);
    assertResolved(report, plan);
    return report;
  };
  return { context, document, kit };
}

// The invariant of a fill's report (docs/browser-filling.md, "Only what is on the page"): each item
// left for the agent is a question on the page as the fill ends, or one the kit knows is off screen
// for now (`offPage`); and what it says the page shows and offers (`current`, `options`) is what the
// page's field shows and offers then. Read with the kit's `present`, one read of the page. Only for
// a fill that ended on its page (`reconcile`) and clicked no Continue.
const REVIEW_LISTS = ['unknown', 'failed', 'noData', 'leftRequired', 'checks'];

// Every report item's resolution agrees with its list and old fields, and with resolution.js
// (test/resolution-check.mjs), over every fill in this file (the last test checks how many).
const resolutionChecked = { items: 0, statuses: new Set() };
function assertResolved(report, plan = []) {
  const statuses = assertReportResolutions(report, plan, 'pagekit');
  resolutionChecked.items += statuses.length;
  for (const s of statuses) resolutionChecked.statuses.add(s);
}
// How many fills and items it held over (the last test checks it covered this file's fills).
const liveChecked = { fills: 0, items: 0, answers: 0 };
function assertLive(kit, report, plan = []) {
  if (!report?.reconcile || report.advanced) return;
  const items = [...REVIEW_LISTS.flatMap((k) => report[k] ?? []), ...(report.kept ?? []).filter((x) => x.differs)]
    .filter((x) => x.key != null && !String(x.key).startsWith('extra-row:') && !x.offPage);
  liveChecked.fills++;
  liveChecked.items += items.length;
  const hidden = (plan ?? []).filter((s) => s.hidden && s.selector).map((s) => s.selector);
  const live = kit.present(items.map((x) => ({ key: x.key, label: x.label ?? null })), hidden);
  for (const x of items) {
    const now = live.find((y) => y.key === x.key && y.label === (x.label ?? null));
    assert.ok(now, `the report's "${x.label}" (${x.key}) is on the page as the fill ends`);
    // Rows of one question sharing the key and the label: the report knows its row by its rule, the
    // page read alone only that the question is there.
    if ('current' in x && !now.shared) assert.deepEqual(x.current, now.current, `what "${x.label}" shows is the page's now`);
    if ('options' in x) assert.deepEqual([...x.options], [...now.options], `what "${x.label}" offers is the page's now`);
  }
  // The answers the panel lists (filled, and kept as the page had them): each not `gone` is on the
  // page (or known off screen), and what it says the page shows (`now`) is what its field shows.
  const answers = [...(report.filled ?? []), ...(report.kept ?? []).filter((x) => !x.differs)]
    .filter((x) => x.key != null && !String(x.key).startsWith('extra-row:') && !x.offPage && !x.gone);
  liveChecked.answers += answers.length;
  const shown = kit.present(answers.map((x) => ({ key: x.key, label: x.label ?? null })), hidden);
  for (const x of answers) {
    const now = shown.find((y) => y.key === x.key && y.label === (x.label ?? null));
    assert.ok(now, `the answer "${x.label}" (${x.key}) is on the page as the fill ends, or said gone`);
    if (!now.shared) assert.equal(x.now, now.shown, `the answer "${x.label}" shows what the page shows now`);
  }
}

// `adapter`: the carrier whose page adapter goes into the recorder's world too, as the panel does.
function recorderHarness(document = new FakeDocument(), { adapter = null } = {}) {
  const sent = [];
  const listeners = [];
  let tick;
  const context = {
    document,
    location: { origin: 'https://synthetic.example', pathname: '/rater', search: '?pageName=AddVehicle' },
    window: null,
    NodeFilter: { SHOW_TEXT: 4 },
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    URLSearchParams,
    addEventListener(type, fn) { listeners.push({ type, fn }); },
    setInterval: (fn) => { tick = fn; return 1; },
    clearInterval() {},
    chrome: {
      runtime: {
        id: 'synthetic-extension',
        sendMessage: (message) => { sent.push(message); return Promise.resolve(); },
        onMessage: { addListener() {} },
      },
    },
  };
  context.window = context;
  context.top = context;
  if (adapter) vm.runInNewContext(ADAPTERS[adapter], context, { filename: `src/content/carriers/${adapter}.js` });
  vm.runInNewContext(FIELD_KEY, context, { filename: 'src/content/field-key.js' });
  vm.runInNewContext(RECORDER, context, { filename: 'src/content/recorder.js' });
  // A real (trusted) click or key press by the agent.
  return { context, document, sent, tick: () => tick?.(), trusted: target => listeners.filter(l => l.type === 'pointerdown').forEach(({ fn }) => fn({ isTrusted: true, target })) };
}

// A Progressive field as the live page draws it: the question the rule written from this id
// finds (its data-model name, else its question text), unless the test says otherwise.
function liveIdentity(question) {
  const rule = progressive.rules.find((r) => r.q === question);
  return { ref: rule?.field, caption: [].concat(rule?.ask ?? [])[0] };
}

// The data-model name of the field the rule written from this id finds (for fields built under other numbers).
const refOf = (question) => liveIdentity(question).ref;

// The data-model name a step finds that field by.
const fieldOf = (question) => liveIdentity(question).ref ?? `Test.${question}`;

// Radios grouped under their question, as the page draws them.
function radioGroup(question, ...radios) {
  const group = new FakeNode('div', { attrs: { role: 'radiogroup', 'aria-label': question } });
  group.append(...radios);
  return group;
}

function addExtText(h, prefix, question, options = {}) {
  const live = liveIdentity(question);
  options = { ...options, ref: options.ref ?? live.ref, caption: options.caption ?? live.caption };
  const group = 'A'.repeat(32);
  const id = `f_${prefix}${group}${question}_${options.row ?? '1_1'}`;
  // Duck Creek's data-model name on the input: how a rule finds the field (never its number).
  const input = makeInput({ id, ariaLabel: options.caption ?? `Question ${question}`, value: options.value ?? '', attrs: { fieldref: options.ref ?? `Test.${question}` } });
  const cmp = extCmp(id, input, options);
  h.context.Ext._components.set(id, cmp);
  h.document.body.append(input);
  return { input, cmp, id };
}

function addButton(h, text, { className = '', disabled = false } = {}) {
  const button = new FakeNode('button', { textContent: text, className, disabled });
  h.document.body.append(button);
  return button;
}

test('reinjection reuses the installed pagekit and preserves its state', () => {
  const h = harness();
  vm.runInNewContext(PAGEKIT, h.context);
  assert.equal(h.context.__raterKit, h.kit);
});

// Audit 2026-11-07, FLOW-12: Chrome slows a hidden tab's timers, which the fill's waits run on. A
// fill says how long its page was hidden (`hiddenMs`), and nothing when it wasn't.
test('a fill says how long its page was hidden, and nothing when it was in view', async () => {
  const fillOn = async (visibility, hideAfterAnswer = false) => {
    const h = harness();
    h.document.visibilityState = visibility;
    const select = new SelectNode([{ text: '', value: '' }, { text: 'NO PRIOR', value: 'np' }], { attrs: { 'data-id': 'carrierName' } });
    h.document.body.append(select);
    // The agent moves to another tab once the answer is in: hidden from then on.
    if (hideAfterAnswer) select.addEventListener('change', () => { h.document.visibilityState = 'hidden'; h.document.dispatchEvent({ type: 'visibilitychange' }); });
    const report = await h.kit.fill([{ id: 'prior', path: 'prior', withOption: 'NO PRIOR', kind: 'choice', value: 'NO PRIOR' }], { maxRounds: 3 });
    assert.equal(select.value, 'np');
    return { report, h };
  };
  const shown = await fillOn('visible');
  assert.equal(shown.report.hiddenMs, undefined);
  const hidden = await fillOn('hidden');
  assert.ok(Number.isInteger(hidden.report.hiddenMs) && hidden.report.hiddenMs > 0, `hidden throughout: ${hidden.report.hiddenMs}`);
  const later = await fillOn('visible', true);
  assert.ok(later.report.hiddenMs > 0 && later.report.hiddenMs <= hidden.report.hiddenMs, `hidden after the answer: ${later.report.hiddenMs}`);
  // The fill's listener goes with it.
  assert.equal(later.h.document._listeners.get('visibilitychange')?.length ?? 0, 0);
});

test('anonymous repeated carrier fields have distinct keys and protecting one does not skip the others', async () => {
  const h = harness();
  const garage = new FakeNode('div', { id: 'garagePanel' });
  const state = new SelectNode([{ text: '', value: '' }, { text: 'New Jersey', value: 'NJ' }], { attrs: { 'data-id': 'state' } });
  garage.append(state); h.document.body.append(garage);
  const rows = Array.from({ length: 3 }, (_, i) => {
    const row = new FakeNode('div', { id: `priorCarrierCoveragePanel${i}` });
    const carrier = new SelectNode([{ text: '', value: '' }, { text: 'NO PRIOR', value: 'np' }, { text: 'ALLIANZ', value: 'allianz' }],
      { required: true, attrs: { 'data-id': 'carrierName' } });
    row.append(carrier); h.document.body.append(row);
    return { row, carrier };
  });
  const keys = [state, ...rows.map(x => x.carrier)].map(el => h.context.__raterFieldKey(el));
  assert.equal(new Set(keys).size, 4);
  assert.ok(keys.every(Boolean));
  const plan = rows.map((_, i) => ({ id: `prior${i}`, path: `prior${i}`, withOption: 'NO PRIOR', kind: 'choice', value: 'NO PRIOR' }));
  const report = await h.kit.fill(plan, { skip: [keys[0]], maxRounds: 5 });
  assert.deepEqual(rows.map(x => x.carrier.value), ['np', 'np', 'np']);
  assert.equal(report.filled.length, 3);
  // Redrawn controls in the same row retain their identity, without sharing another row's edit.
  const previous = rows[1].carrier;
  const replacement = new SelectNode([{ text: '', value: '' }, { text: 'NO PRIOR', value: 'np' }, { text: 'ALLIANZ', value: 'allianz' }],
    { required: true, attrs: { 'data-id': 'carrierName' } });
  rows[1].row.replaceChild(replacement, previous);
  assert.equal(h.context.__raterFieldKey(replacement), keys[2]);
  replacement.value = 'allianz';
  rows[0].carrier.value = ''; rows[2].carrier.value = '';
  await h.kit.fill(plan, { skip: [keys[2]], maxRounds: 5, replaceChoices: true });
  assert.deepEqual([rows[0].carrier.value, replacement.value, rows[2].carrier.value], ['np', 'allianz', 'np']);
});

test('a checkbox repeated per row under one name gets a key per row: an answer or edit stays on its vehicle', async () => {
  // AmWINS' Vehicle Coverages: every row's box is named "medicalPaymentExclude"; only the id
  // (medicalPaymentExclude<row>_<box>_) carries the row, and the label is the same on each.
  const h = harness({ adapter: 'amwins' });
  const boxes = [0, 1, 2].map((row) => {
    const box = makeInput({ type: 'checkbox', name: 'medicalPaymentExclude', id: `medicalPaymentExclude${row}_0_`, ariaLabel: 'Exclude Medical Payments' });
    h.document.body.append(box);
    return box;
  });
  const keys = boxes.map((el) => h.context.__raterFieldKey(el));
  assert.deepEqual(keys, ['medicalPaymentExclude#1', 'medicalPaymentExclude#2', 'medicalPaymentExclude#3']);
  const [ok] = await h.kit.answer([{ key: keys[2], label: 'Exclude Medical Payments', value: 'checked' }]);
  assert.equal(ok.ok, true);
  assert.deepEqual(boxes.map((b) => b.checked), [false, false, true], 'the third vehicle\'s answer lands on its own row');
  boxes[2].checked = false;
  const plan = [0, 1, 2].map((n) => ({ id: `exclude${n}`, path: `exclude${n}`, re: '^ex\\w*de\\b.*medical', kind: 'bool', value: true, name: 'Exclude' }));
  await h.kit.fill(plan, { skip: [keys[1]], maxRounds: 3 });
  assert.deepEqual(boxes.map((b) => b.checked), [true, false, true], 'an edit on one row protects only that row');
  // An edit saved by an older build under the shared name could be any row's: it protects them all.
  boxes.forEach((b) => { b.checked = false; });
  const legacy = await h.kit.fill(plan, { skip: ['medicalPaymentExclude'], maxRounds: 3 });
  assert.deepEqual(boxes.map((b) => b.checked), [false, false, false]);
  assert.deepEqual([...legacy.skipped].map((x) => x.key), keys);
  // Radios and boxes whose id doesn't extend their name keep the name.
  assert.equal(h.context.__raterFieldKey(makeInput({ type: 'radio', name: 'isNonProfit', id: 'isNonProfit1_0_' })), 'isNonProfit');
  assert.equal(h.context.__raterFieldKey(makeInput({ type: 'checkbox', name: 'accept', id: 'accept' })), 'accept');
});

// 2026-10-08 live AmWINS run: one intake vehicle and a trailer the agent added as a second vehicle
// row. The carrier's body-type rule answered the first row; the generic "body type" label rule
// then gave the second row the first vehicle's type. Inside a carrier's row sections, label rules
// never answer: a row the intake doesn't describe stays the agent's.
test('a generic label rule never answers inside a carrier row section', async () => {
  const run = async (notWithin) => {
    const h = harness();
    const panel = new FakeNode('div', { id: 'vehiclesPanel' });
    const rows = [0, 1].map((i) => makeInput({ id: `bodyType${i}`, ariaLabel: 'Body Type' }));
    panel.append(...rows);
    const outside = makeInput({ id: 'fleetType', ariaLabel: 'Vehicle Type' });
    h.document.body.append(panel, outside);
    const plan = [
      { id: 'carrier', path: 'amwins.q76', selector: '#bodyType0', kind: 'text', value: 'Pickup Truck', name: 'Body type' },
      { id: 'generic', path: 'vehicles[0].type', re: '(vehicle|body|truck) type', kind: 'text', value: 'Pickup Truck', name: 'Type', notWithin },
    ];
    const report = await h.kit.fill(plan, { maxRounds: 3 });
    return { values: [...rows, outside].map((x) => x.value), report };
  };
  const before = await run(null);
  assert.deepEqual(before.values, ['Pickup Truck', 'Pickup Truck', ''], 'without the fence: the second row gets the first vehicle\'s type');
  const after = await run(['#vehiclesPanel']);
  assert.deepEqual(after.values, ['Pickup Truck', '', 'Pickup Truck'], 'fenced: the row stays the agent\'s; outside the section the rule still answers');
});

test('an agent-confirmed missing-intake choice is resolved while prefilled values and explicit notes still require review', async () => {
  const plan = [{ id: 'years', path: 'applicant.yearsInBusiness', selector: '#yrsInBusiness', kind: 'choice', value: null, name: 'Years in business' }];
  const h = harness();
  const years = new SelectNode([{ text: '', value: '' }, { text: '3', value: '3' }], { id: 'yrsInBusiness', ariaLabel: 'Years in Business' });
  years.value = '3'; h.document.body.append(years);
  const unconfirmed = await h.kit.fill(plan, { maxRounds: 3 });
  assert.equal(unconfirmed.noData.length, 1, 'a page value alone does not prove the missing client fact');
  const confirmed = await h.kit.fill(plan, { skip: ['yrsInBusiness'], maxRounds: 3 });
  assert.equal(confirmed.noData.length, 0);
  assert.equal(confirmed.blockers.length, 0);
  assert.equal(years.value, '3');
  const review = await h.kit.fill([{ ...plan[0], value: '3', note: 'Confirm the source before continuing.' }], { maxRounds: 3 });
  assert.equal(review.noData.length, 1, 'the missing-data fix must not erase intentional review notes');
});

test('anonymous radio options share one answer key while separate groups stay distinct', async () => {
  const h = harness();
  const groups = ['First question', 'Second question'].map((label, i) => {
    const group = new FakeNode('fieldset', { id: `anonymousGroup${i}`, role: 'radiogroup', ariaLabel: label });
    const yes = makeInput({ type: 'radio', value: 'Yes' });
    const no = makeInput({ type: 'radio', value: 'No' });
    group.append(yes, no); h.document.body.append(group);
    return { yes, no };
  });
  const keyOf = el => h.context.__raterFieldKey(el);
  assert.equal(keyOf(groups[0].yes), keyOf(groups[0].no));
  assert.notEqual(keyOf(groups[0].yes), keyOf(groups[1].yes));
  const recorder = recorderHarness(h.document);
  recorder.trusted(groups[0].no);
  groups[0].no.checked = true;
  recorder.tick();
  const edit = recorder.sent.filter(m => m.event === 'field_changes').flatMap(m => m.changes).find(c => c.agent);
  assert.equal(edit?.key, keyOf(groups[0].yes), 'the non-first option uses the fill engine group key');
  const plan = ['First question', 'Second question'].map((label, i) => ({ id: `question${i}`, path: `question${i}`, re: `^${label}$`, kind: 'bool', value: null, name: label }));
  const report = await h.kit.fill(plan, { skip: [edit.key], maxRounds: 3 });
  assert.equal(report.noData.length, 1);
  assert.equal(report.noData[0].key, keyOf(groups[1].yes));
});

test('an existing blank driver row prevents a duplicate Add Driver action', async () => {
  const h = harness();
  h.document.body.append(makeInput({ id: 'secondDriver', ariaLabel: 'Second driver' }));
  const button = addButton(h, 'Add Driver');
  let clicks = 0;
  button.addEventListener('click', () => clicks++);
  const report = await h.kit.fill([{ id: 'add2', kind: 'action', action: 'addDriver1', text: '^add driver$',
    after: [], unlessSelector: '#secondDriver', pages: [] }], {});
  assert.equal(clicks, 0);
  assert.equal(report.halted, false);
});

test('DOT lookup chooses the matching business, not the first returned name', async () => {
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const field = addExtText(h, 'c', '22F', { caption: 'Business Name', required: true });
  const records = ['Other Example LLC', 'Sample Test LLC', 'Enter a different Business Name'].map(label => ({ get: () => label }));
  Object.assign(field.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records } });
  const record = { applicant: { name: 'Sample Test LLC', dot: '12345678' }, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, progressive).filter(s => s.q === '22F');
  const report = await h.kit.fill(plan, {});
  assert.equal(field.cmp.getValue(), 'Sample Test LLC');
  assert.equal(report.failed.length, 0);
});

// W44-30: Progressive's NoHit page arrives with the owner's name from Business Owner Info already
// in its boxes (every logged NoHit first name was "kept", never "filled"). The first word replaces
// the whole first name there; the last name, which agrees, is kept as it is.
test('NoHit: the first word replaces the whole first name Progressive put there (W44-30)', async () => {
  const h = harness({ ext: true, search: '?pageName=NoHit' });
  const first = addExtText(h, 'f', '1B7F', { caption: 'Business Owner\'s Name', required: true, value: 'Amina Sample' });
  const last = addExtText(h, 'l', '1B81', { caption: 'Last Name', required: true, value: 'Kone' });
  const record = { applicant: { owner1: 'Amina Sample Kone', ownerDrives: true }, garaging: {}, operations: {}, drivers: [{ first: 'Amina Sample', middle: null, last: 'Kone' }], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive).filter((s) => ['1B7F', '1B81'].includes(s.q)), {});
  assert.equal(first.cmp.getValue(), 'Amina', 'the first word, not the page\'s whole first name');
  assert.equal(last.cmp.getValue(), 'Kone');
  assert.ok(!report.kept.some((x) => x.differs), 'not "the page says something different"');
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
});

test('vehicle-named additional coverage q200F is mapped and does not block Rates filling', async () => {
  for (const current of ['', 'Not selected']) {
    const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
    const field = addExtText(h, 'c', '200F', { caption: '2022 FORD TRANSIT', required: true, value: current });
    const records = ['', 'Not selected', '$100 Deductible', '$1,000 Deductible'].map((label) => ({ get: () => label }));
    Object.assign(field.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records } });
    const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [{ year: 2022, make: 'FORD', model: 'TRANSIT' }], priorInsurance: [], coverage: {}, claims: {} };
    const report = await h.kit.fill(buildPlan(record, progressive), {});
    assert.equal(report.halted, false);
    assert.equal(report.unknown.length, 0);
    assert.equal(field.cmp.getValue(), 'Not selected');
    assert.equal(report.filled.length, current ? 0 : 1);
  }
});

test('TX refrigeration options fill from the intake without an AI review stop', async () => {
  for (const selected of [null, false, true]) {
    const h = harness({ progressive: true, search: '?pageName=CoveragesRates' });
    const radios = ['Yes, match Motor Truck Cargo limits', 'No'].map((value, i) => makeInput({
      id: i ? 'reefer-no' : `f_U${'A'.repeat(32)}215C_1_1`, name: 'string_215C', type: 'radio', value,
    }));
    const group = new FakeNode('div', { attrs: { role: 'radiogroup', 'aria-label': 'Does the customer require Refrigeration Breakdown coverage?' } });
    group.append(...radios);
    h.document.body.append(group);
    const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: { reeferBreakdown: selected }, claims: {} };
    const plan = buildPlan(record, progressive).filter(s => s.q === '215C');
    const report = await h.kit.fill(plan, { replaceChoices: true });
    assert.equal(radios.find(r => r.checked)?.value, selected === true ? 'Yes, match Motor Truck Cargo limits' : 'No');
    assert.equal(report.blockers.length, 0);
    assert.equal(report.unknown.length, 0);
    if (selected === true) {
      record.coverage.reeferBreakdown = false;
      await h.kit.fill(buildPlan(record, progressive).filter(s => s.q === '215C'), { replaceChoices: true, skip: ['215C'] });
      assert.equal(radios[0].checked, true, 'an agent override remains protected');
    }
  }
});

// Codex on PR #43: an edit an older build kept under a question id saved before a renumbering
// names another question now, and the corrected one has a new number. While such a key is kept,
// an answer already on the page is left as it is and flagged, never replaced.
test('an edit kept under an old question id leaves answers on the page as they are', async () => {
  for (const skip of [[], ['3C01']]) {
    const h = harness({ progressive: true, search: '?pageName=CoveragesRates' });
    const radios = ['Yes, match Motor Truck Cargo limits', 'No'].map((value, i) => makeInput({
      id: i ? 'reefer-no' : `f_U${'A'.repeat(32)}9ABC_1_1`, name: 'string_9ABC', type: 'radio', value,
    }));
    const group = new FakeNode('div', { attrs: { role: 'radiogroup', 'aria-label': 'Does the customer require Refrigeration Breakdown coverage?' } });
    group.append(...radios);
    h.document.body.append(group);
    radios[1].checked = true; // the agent's No, kept under the question's old number
    const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: { reeferBreakdown: true }, claims: {} };
    const report = await h.kit.fill(buildPlan(record, progressive).filter(s => s.q === '215C'), { replaceChoices: true, skip });
    if (!skip.length) { assert.equal(radios[0].checked, true, 'without such a key, a pre-selected answer is replaced'); continue; }
    assert.equal(radios[1].checked, true, 'the answer on the page is kept');
    assert.equal(report.filled.length, 0);
    assert.match(report.checks[0]?.note ?? '', /older version/);
  }
});

test('Freight Hauler searches the remote business dropdown and verifies a collapsed General Freight summary', async () => {
  for (const offered of ['General Freight Hauler', 'General Freight Trucking']) {
    const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
    const structure = new SelectNode([{ text: 'Individual / Sole Proprietor', value: 'individual' }], { id: `f_c${'A'.repeat(32)}22D_1_1`, ariaLabel: 'How is the customer\'s business structured?', attrs: { fieldref: 'AccountInput.BusinessStructure' } });
    structure.value = 'individual';
    h.document.body.append(structure);
    const business = addExtText(h, 'c', '239', { caption: 'Business type list', onSet: () => {
      h.document.body.replaceChild(new FakeNode('div', { textContent: offered }), business.input);
      h.document.body.innerText = `Business\n${offered}\nEdit`;
    } });
    let records = [{ get: () => 'Accountant' }];
    const searches = [];
    Object.assign(business.cmp, {
      displayField: 'label', valueField: 'label', store: { getRange: () => records, isLoading: () => false },
      doQuery: (query) => { searches.push(query); records = [{ get: () => offered }]; },
    });
    const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Freight Hauler', whatHaul: 'General freight hauler' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
    const report = await h.kit.fill(buildPlan(record, progressive), {});
    assert.equal(report.halted, false);
    assert.deepEqual(searches, ['General Freight Hauler']);
    assert.ok(report.filled.some((field) => field.q === '239'));
  }
});

test('currency formatting preserves accepted vehicle values but rejects a different amount', async () => {
  for (const displayed of ['$25,000.00', '$250,000.00']) {
    const h = harness({ ext: true });
    const field = addExtText(h, 'c', '2CE8', { caption: 'Vehicle value', onSet: (cmp) => {
      cmp._value = displayed;
      cmp.el.dom.value = displayed;
    } });
    const report = await h.kit.fill([{ id: 'value', q: '2CE8', field: fieldOf('2CE8'), path: 'vehicles[0].value', kind: 'money', value: 25000 }]);
    assert.equal(report.halted, false);
    assert.equal(report.filled.length, displayed === '$25,000.00' ? 1 : 0);
    assert.equal(report.failed.length, displayed === '$25,000.00' ? 0 : 1, 'a different amount is reported, not silently accepted');
    assert.equal(field.input.value, displayed);
  }
});

// Fill audit, 2026-12-22: a box was compared by its digits before its amount, so "$450.00" agreed with 45000.
test('a money box agrees with the same amount only, never with the same digits', async () => {
  for (const [shown, value, same] of [
    ['$450.00', 45000, false],
    [' $450.00', 45000, false],
    ['45000', ' $450.00', false],
    ['$1,000.00', 100000, false],
    ['$45,000.00', 45000, true],
    [' $45,000.00 ', 45000, true],
    ['45,000', 45000, true],
    ['45000', '$45,000', true],
  ]) {
    const h = harness();
    const box = makeInput({ id: 'val', ariaLabel: 'Vehicle value', value: shown });
    h.document.body.append(box);
    const report = await h.kit.fill([{ id: 'v', selector: '#val', path: 'vehicles[0].value', name: 'Value', kind: 'money', value }], { maxRounds: 3 });
    assert.equal(!report.kept[0].differs, same, `${shown} for ${value}`);
    assert.equal(box.value, shown, 'what the page holds is kept either way');
  }
});

test('an amount the page took as cents is the agent\'s, not filled', async () => {
  for (const prefix of ['$', ' $']) {
    const h = harness();
    const box = makeInput({ id: 'val', ariaLabel: 'Vehicle value' });
    h.document.body.append(box);
    box.addEventListener('input', () => { box.value = `${prefix}${(Number(box.value.replace(/\D/g, '')) / 100).toFixed(2)}`; });
    const report = await h.kit.fill([{ id: 'v', selector: '#val', path: 'vehicles[0].value', name: 'Value', kind: 'money', value: 45000 }], { maxRounds: 4 });
    assert.equal(report.filled.length, 0);
    assert.deepEqual([...report.failed.map((x) => x.code)], ['answer.not-kept']);
  }
});

test('Duck Creek uppercase U/P component prefixes expose stable question ids', async () => {
  const h = harness({ ext: true });
  const u = addExtText(h, 'U', '1A01', { caption: 'Upper U' });
  const p = addExtText(h, 'P', '1A02', { caption: 'Upper P' });
  const report = await h.kit.fill([
    { id: 'u', q: '1A01', field: fieldOf('1A01'), path: 'synthetic.u', name: 'U', kind: 'text', value: 'one' },
    { id: 'p', q: '1A02', field: fieldOf('1A02'), path: 'synthetic.p', name: 'P', kind: 'text', value: 'two' },
  ], { maxRounds: 4 });
  assert.equal(Array.from(report.filled, (x) => x.q).join(','), '1A01,1A02');
  assert.equal(u.cmp.getValue(), 'one');
  assert.equal(p.cmp.getValue(), 'two');
  assert.equal(report.halted, false);
});

test('recorder reports uppercase Duck Creek question ids from the executed parser', () => {
  const h = recorderHarness(undefined, { adapter: 'progressive' });
  const input = makeInput({ id: `f_U${'B'.repeat(32)}2D0A_1_1`, ariaLabel: 'Synthetic recorder field', value: 'before' });
  h.document.body.append(input);
  // The recorder snapshot runs during initialization. Rebaseline after adding the field, then
  // invoke its real interval callback after a synthetic page change.
  h.context.__raterRecorder.rebaseline();
  input.value = 'after';
  h.tick();
  const event = h.sent.find((message) => message.event === 'field_changes');
  assert.ok(event, 'recorder emitted a field change');
  assert.equal(event.changes[0].q, '2D0A');
});

test('accepted answers survive a server redraw and are marked on the fresh control', async () => {
  const h = harness({ ext: true });
  const field = addExtText(h, 'U', '2B01', { caption: 'Redrawn field' });
  field.cmp.setValue = function setValue(value) {
    this._value = String(value);
    const replacement = makeInput({ id: field.id, ariaLabel: 'Redrawn field', value: String(value), attrs: { fieldref: fieldOf('2B01') } });
    this.el.dom.parentElement.replaceChild(replacement, this.el.dom);
    this.el.dom = replacement;
  };
  const report = await h.kit.fill([{ id: 'redraw', q: '2B01', field: fieldOf('2B01'), path: 'redraw.value', kind: 'text', value: 'accepted' }], { maxRounds: 2 });
  const fresh = h.document.getElementById(field.id);
  assert.equal(fresh.value, 'accepted');
  assert.equal(report.filled.length, 1);
  assert.equal(report.failed.length, 0);
  assert.equal(fresh.getAttribute('data-rater-autofill'), 'filled');
});

test('a server redraw that rejects the answer is flagged and keeps the helper from running', async () => {
  const h = harness({ ext: true });
  const field = addExtText(h, 'P', '2B02', { caption: 'Rejected field' });
  field.cmp.setValue = function setValue() {
    this._value = 'server value';
    const replacement = makeInput({ id: field.id, ariaLabel: 'Rejected field', value: 'server value', attrs: { fieldref: fieldOf('2B02') } });
    this.el.dom.parentElement.replaceChild(replacement, this.el.dom);
    this.el.dom = replacement;
  };
  const helper = addButton(h, 'Lookup VIN');
  const report = await h.kit.fill([
    { id: 'reject', q: '2B02', field: fieldOf('2B02'), path: 'rejected.value', kind: 'text', value: 'intake value' },
    { id: 'lookup', kind: 'action', action: 'lookupVin', text: 'Lookup VIN', pages: [], after: ['rejected.value'], afterActions: [], afterPages: [], unless: [], immediate: false },
  ], { maxRounds: 2 });
  assert.equal(report.halted, false);
  assert.equal(report.filled.length, 0);
  assert.ok(report.failed.some((x) => x.path === 'rejected.value'));
  assert.equal(helper._clicked, undefined, 'Lookup VIN waits until its field holds the intended value');
  assert.ok(report.blockers.some((b) => /failed/.test(b)));
});

test('unfamiliar required controls warn in yellow without blocking known fields or helpers', async () => {
  const h = harness();
  const known = makeInput({ id: 'known', ariaLabel: 'Known field' });
  const unknown = makeInput({ id: 'unknown', ariaLabel: 'Unfamiliar required question', required: true });
  h.document.body.append(known, unknown);
  const helper = addButton(h, 'Verify USDOT');
  helper.onclick = () => { helper._clicked = true; };
  const report = await h.kit.fill([
    { id: 'known-step', selector: '#known', path: 'known', kind: 'text', value: 'known answer' },
    { id: 'helper', kind: 'action', action: 'verifyDot', text: 'Verify USDOT', pages: [], after: [], afterActions: [], afterPages: [], unless: [] },
  ], { maxRounds: 4 });
  assert.equal(report.halted, false);
  assert.equal(known.value, 'known answer');
  assert.equal(unknown.value, '');
  assert.equal(unknown.getAttribute('data-rater-autofill'), 'needs');
  assert.ok(unknown.style.outline.includes('#d97706'));
  assert.ok(report.unknown.some((x) => /Unfamiliar required/.test(x.label)));
  assert.equal(helper._clicked, true);
});

// Design review 2026-10-10: a TNI standard (gender MALE, None of the above: an assumption, not an
// intake fact) is marked apart from intake answers; a standard the agent must confirm stays amber.
test('a TNI standard gets its own mark, an intake answer the filled green, and a standard to confirm the check color', async () => {
  const h = harness();
  const name = makeInput({ id: 'name', ariaLabel: 'Business Name' });
  const gender = new SelectNode([{ text: '', value: '' }, { text: 'MALE', value: 'M' }, { text: 'FEMALE', value: 'F' }], { id: 'gender', ariaLabel: 'Gender' });
  const marital = new SelectNode([{ text: '', value: '' }, { text: 'SINGLE', value: 'S' }, { text: 'MARRIED', value: 'M' }], { id: 'marital', ariaLabel: 'Marital Status' });
  h.document.body.append(name, gender, marital);
  const plan = [
    { id: 'n', selector: '#name', path: 'x.name', name: 'Business name', kind: 'text', value: 'Synthetic Hauling' },
    { id: 'g', selector: '#gender', path: 'x.gender', name: 'Gender', kind: 'choice', value: 'MALE', standard: true },
    { id: 'm', selector: '#marital', path: 'x.marital', name: 'Marital status', kind: 'choice', value: 'SINGLE', standard: true, reviewRequired: true, warn: 'Review mode: confirm this standard answer.' },
  ];
  const report = await h.kit.fill(plan, { maxRounds: 4 });
  assert.equal(report.filled.length, 3);
  assert.equal(name.getAttribute('data-rater-autofill'), 'filled');
  assert.equal(name.style.outline, '2px solid #16a34a');
  assert.equal(name.getAttribute('title'), 'Rater Autofill: filled from intake: Business name');
  assert.equal(gender.getAttribute('data-rater-autofill'), 'standard');
  assert.equal(gender.style.outline, '2px solid #2f6fd6');
  assert.equal(gender.getAttribute('title'), 'Rater Autofill: TNI standard answer, not from the intake: Gender');
  assert.equal(marital.getAttribute('data-rater-autofill'), 'needs', 'a standard to confirm is a check item');
  assert.equal(marital.style.outline, '2px dashed #d97706');
  assert.equal(marital.getAttribute('title'), 'Rater Autofill: Review mode: confirm this standard answer.');
  // A follow-up fill that keeps the marks leaves them as they were (the answers already in), and
  // the standard to confirm is still a check.
  const again = await h.kit.fill(plan, { maxRounds: 2, keepMarks: true });
  assert.equal(again.filled.length, 0);
  assert.equal(name.style.outline, '2px solid #16a34a');
  assert.equal(gender.style.outline, '2px solid #2f6fd6');
  assert.equal(marital.style.outline, '2px dashed #d97706');
  assert.equal(h.kit.clear(), 3);
  assert.equal(gender.style.outline, '');
  assert.equal(gender.getAttribute('data-rater-autofill'), null);
});

test('the side panel key shows the page marks in the page kit colors', () => {
  const css = fs.readFileSync(new URL('../sidepanel/sidepanel.css', import.meta.url), 'utf8');
  const colors = [...MARKS_SOURCE.match(/const COLORS = \{([^}]*)\}/)[1].matchAll(/(\w+): '(#[0-9a-f]{6})'/gi)];
  assert.deepEqual(colors.map(([, status]) => status).sort(), ['agent', 'ai', 'failed', 'filled', 'needs', 'own', 'standard']);
  for (const [, status, hex] of colors) {
    assert.equal(css.match(new RegExp(`--mark-${status}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1].toLowerCase(), hex.toLowerCase(), status);
    assert.match(css, new RegExp(`\\.mark\\.${status} \\{[^}]*var\\(--mark-${status}\\)`), status);
  }
});

test('repeated question ids without a vehicle hint stay yellow, and a hint picks the right row', async () => {
  const h = harness({ ext: true });
  const first = addExtText(h, 'U', '3C01', { caption: '2021 FORD TRANSIT 350', row: '8_1' });
  const second = addExtText(h, 'P', '3C01', { caption: '2019 ISUZU NPR HD', row: '8_2' });
  const report = await h.kit.fill([
    { id: 'duplicate-step', q: '3C01', field: fieldOf('3C01'), path: 'vehicles[0].value', kind: 'text', value: '45000' },
  ], { maxRounds: 2 });
  assert.equal(report.halted, false);
  assert.equal(first.input.value, '');
  assert.equal(second.input.value, '');
  assert.ok(report.unknown.length >= 2);
  // With the step's vehicle's year/make/model, the matching row is filled.
  const hinted = await h.kit.fill([
    { id: 'hinted-step', q: '3C01', field: fieldOf('3C01'), path: 'vehicles[1].value', kind: 'text', value: '45000', vehicleHint: ['2019', 'isuzu', 'npr hd'], activeVehicle: false },
  ], { maxRounds: 2 });
  assert.equal(second.input.value, '45000');
  assert.equal(first.input.value, '');
  assert.equal(hinted.filled.length, 1);
});

// Progressive's Rates with three vehicles (2026-10-05 FL run): every vehicle's row is answered,
// and a question without the vehicle in its label goes to its own row's vehicle.
test('per-vehicle Rates rows each get their own vehicle, including rows without the vehicle in the label', async () => {
  const h = harness({ ext: true });
  const vehicles = [
    { name: '2025 RAM PROMASTER 2500', hint: ['2025', 'ram', 'promaster 2500'], value: '31000' },
    { name: '2019 MERCEDES-BENZ SPRINTER', hint: ['2019', 'mercedes benz', 'sprinter'], value: '17000' },
    { name: '2016 FREIGHTLINER CASCADIA 125', hint: ['2016', 'freightliner', 'cascadia'], value: '22000' },
  ];
  const rows = vehicles.map((v, i) => ({
    rental: addExtText(h, 'c', '1FF2', { caption: v.name, row: `8_${i + 1}` }),
    worth: addExtText(h, 'r', '2091', { caption: 'If this vehicle was sold today, how much would it be worth?', row: `8_${i + 1}` }),
  }));
  const plan = vehicles.flatMap((v, i) => [
    { id: `rental-${i}`, q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: `rental ${i}`, vehicleHint: v.hint, activeVehicle: i === 2 },
    { id: `worth-${i}`, q: '2091', field: fieldOf('2091'), path: `vehicles[${i}].value`, kind: 'text', value: v.value, vehicleHint: v.hint, activeVehicle: i === 2 },
  ]);
  // A label fallback for the active (last) vehicle must not take the first row's box.
  plan.push({ id: 'fallback', q: '2CE8', field: fieldOf('2CE8'), path: 'vehicles[2].value', kind: 'text', value: '22000', re: 'sold today' });
  const report = await h.kit.fill(plan, { maxRounds: 12 });
  assert.equal(report.halted, false);
  assert.deepEqual(rows.map((r) => r.rental.input.value), ['rental 0', 'rental 1', 'rental 2']);
  assert.deepEqual(rows.map((r) => r.worth.input.value), ['31000', '17000', '22000']);
  assert.equal(report.unknown.length, 0);
});

// Codex on PR #21: an agent edit on one vehicle's row must not protect the other vehicles' rows.
test('each vehicle row of a repeated question has its own field key', async () => {
  const h = harness({ ext: true });
  const ram = addExtText(h, 'c', '1FF2', { caption: '2025 RAM PROMASTER 2500', row: '8_1' });
  const sprinter = addExtText(h, 'c', '1FF2', { caption: '2019 MERCEDES-BENZ SPRINTER', row: '8_2' });
  const report = await h.kit.fill([
    { id: 'ram', q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'ram rental', vehicleHint: ['2025', 'ram', 'promaster 2500'], activeVehicle: false },
    { id: 'sprinter', q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'sprinter rental', vehicleHint: ['2019', 'mercedes benz', 'sprinter'], activeVehicle: true },
  ], { maxRounds: 4, skip: ['1FF2@2'] });
  assert.equal(sprinter.input.value, '', 'the row an older build kept under its question id (1FF2@2) is left alone');
  assert.equal(ram.input.value, 'ram rental', 'the other vehicle still fills');
  assert.deepEqual(Array.from(report.filled, (x) => x.key), [`ref:${fieldOf('1FF2')}`], 'keyed by the data-model name; the first row has no @row');
  // Kept under the data-model name, the edit stays with its question whatever its number.
  const h2 = harness({ ext: true });
  const ram2 = addExtText(h2, 'c', '1FF2', { caption: '2025 RAM PROMASTER 2500', row: '8_1' });
  const sprinter2 = addExtText(h2, 'c', '2A07', { caption: '2019 MERCEDES-BENZ SPRINTER', row: '8_2', ref: fieldOf('1FF2') });
  await h2.kit.fill([
    { id: 'ram', q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'ram rental', vehicleHint: ['2025', 'ram', 'promaster 2500'], activeVehicle: false },
    { id: 'sprinter', q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'sprinter rental', vehicleHint: ['2019', 'mercedes benz', 'sprinter'], activeVehicle: true },
  ], { maxRounds: 4, skip: [`ref:${fieldOf('1FF2')}@2`] });
  assert.equal(sprinter2.input.value, '');
  assert.equal(ram2.input.value, 'ram rental');
});

test('two vehicles that read the same leave their rows to the agent', async () => {
  const h = harness({ ext: true });
  const first = addExtText(h, 'c', '1FF2', { caption: '2025 RAM PROMASTER 2500', row: '8_1' });
  const second = addExtText(h, 'c', '1FF2', { caption: '2025 RAM PROMASTER 2500', row: '8_2' });
  const hint = ['2025', 'ram', 'promaster 2500'];
  const report = await h.kit.fill([
    { id: 'a', q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'A', vehicleHint: hint, activeVehicle: true },
    { id: 'b', q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'B', vehicleHint: hint, activeVehicle: false },
  ], { maxRounds: 3 });
  assert.equal(first.input.value, '');
  assert.equal(second.input.value, '');
  assert.equal(report.filled.length, 0);
  // A year alone isn't enough to name a row.
  const h2 = harness({ ext: true });
  const ford = addExtText(h2, 'c', '1FF2', { caption: '2025 FORD TRANSIT', row: '8_1' });
  await h2.kit.fill([{ id: 'c', q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'C', vehicleHint: hint, activeVehicle: true }], { maxRounds: 2 });
  assert.equal(ford.input.value, '');
  // Codex on PR #21: an intake vehicle with one identifier can't name a row, even a unique match.
  const h3 = harness({ ext: true });
  const sprinter = addExtText(h3, 'c', '1FF2', { caption: '2019 MERCEDES-BENZ SPRINTER', row: '8_1' });
  addExtText(h3, 'c', '1FF2', { caption: '2016 FREIGHTLINER CASCADIA 125', row: '8_2' });
  await h3.kit.fill([{ id: 'd', q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'D', vehicleHint: ['sprinter'], activeVehicle: true }], { maxRounds: 2 });
  assert.equal(sprinter.input.value, '');
});

test('a page showing one vehicle at a time is answered by the active vehicle only', async () => {
  const h = harness({ ext: true });
  const worth = addExtText(h, 'r', '2091', { caption: 'If this vehicle was sold today, how much would it be worth?', row: '4_1' });
  const report = await h.kit.fill([
    { id: 'first', q: '2091', field: fieldOf('2091'), path: 'vehicles[0].value', kind: 'text', value: '31000', vehicleHint: ['2025', 'ram', 'promaster 2500'], activeVehicle: false },
    { id: 'second', q: '2091', field: fieldOf('2091'), path: 'vehicles[1].value', kind: 'text', value: '17000', vehicleHint: ['2019', 'mercedes benz', 'sprinter'], activeVehicle: true },
  ], { maxRounds: 3 });
  assert.equal(worth.input.value, '17000');
  assert.equal(report.filled.length, 1);
});

// Codex on PR #21: an earlier vehicle the intake doesn't describe (no year/make/model) has no
// hint, and must not take the box of the vehicle being added.
test('a per-vehicle step without year/make/model answers only as the active vehicle, and names no row', async () => {
  let h = harness({ ext: true });
  const worth = addExtText(h, 'r', '2091', { caption: 'If this vehicle was sold today, how much would it be worth?', row: '4_1' });
  await h.kit.fill([
    { id: 'undescribed', q: '2091', field: fieldOf('2091'), path: 'vehicles[0].value', kind: 'text', value: '31000', vehicleHint: null, activeVehicle: false },
    { id: 'active', q: '2091', field: fieldOf('2091'), path: 'vehicles[1].value', kind: 'text', value: '17000', vehicleHint: ['2019', 'mercedes benz', 'sprinter'], activeVehicle: true },
  ], { maxRounds: 3 });
  assert.equal(worth.input.value, '17000');
  // On Rates (rows named by their vehicle) it can't pick a row, even its own.
  h = harness({ ext: true });
  const row = addExtText(h, 'c', '1FF2', { caption: '2025 RAM PROMASTER 2500', row: '8_1' });
  const report = await h.kit.fill([
    { id: 'undescribed-rates', q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'rental', vehicleHint: null, activeVehicle: true },
  ], { maxRounds: 2 });
  assert.equal(row.input.value, '');
  assert.equal(report.filled.length, 0);
});

test('rows of several vehicles without their names are not given to the active vehicle', async () => {
  const h = harness({ ext: true });
  addExtText(h, 'c', '1FF2', { caption: 'Rental Reimbursement', row: '8_1' });
  addExtText(h, 'c', '1FF2', { caption: 'Rental Reimbursement', row: '8_2' });
  // Only the second vehicle has this one; nothing on the page says which vehicle that is.
  const loan = addExtText(h, 'c', '2007', { caption: 'Loan/Lease', row: '8_2' });
  const hint = (v) => (v ? ['2016', 'freightliner', 'cascadia'] : ['2019', 'mercedes benz', 'sprinter']);
  const report = await h.kit.fill([0, 1].flatMap((v) => [
    { id: `rental-${v}`, q: '1FF2', field: fieldOf('1FF2'), path: 'progressive.q1FF2', kind: 'text', value: 'rental', vehicleHint: hint(v), activeVehicle: v === 1 },
    { id: `loan-${v}`, q: '2007', field: fieldOf('2007'), path: 'progressive.q2007', kind: 'text', value: 'loan', vehicleHint: hint(v), activeVehicle: v === 1 },
  ]), { maxRounds: 4 });
  assert.equal(loan.input.value, '');
  assert.equal(report.filled.length, 0);
});

test('step.ignore makes a known optional question safe to leave untouched', async () => {
  const h = harness();
  const ignored = makeInput({ id: 'ignored', ariaLabel: 'Known optional suffix' });
  h.document.body.append(ignored);
  const report = await h.kit.fill([
    { id: 'ignored-step', selector: '#ignored', path: 'driver.suffix', kind: 'text', value: null, ignore: true },
  ], { maxRounds: 2 });
  assert.equal(report.halted, false);
  assert.equal(report.unknown.length, 0);
  assert.equal(ignored.value, '');
  assert.equal(report.filled.length, 0);
});

test('agent skip protects a corrected field while a later field can fill', async () => {
  const h = harness();
  const corrected = makeInput({ id: 'corrected', ariaLabel: 'Agent corrected' });
  const next = makeInput({ id: 'next', ariaLabel: 'Next field' });
  h.document.body.append(corrected, next);
  corrected.value = 'agent choice';
  next.value = '';
  const report = await h.kit.fill([
    { id: 'corrected-step', selector: '#corrected', path: 'corrected', kind: 'text', value: 'intake choice' },
    { id: 'next-step', selector: '#next', path: 'next', kind: 'text', value: 'filled later' },
  ], { skip: ['corrected'], maxRounds: 3 });
  assert.equal(report.halted, false);
  assert.equal(corrected.value, 'agent choice');
  assert.equal(next.value, 'filled later');
  assert.ok(report.filled.some((x) => x.path === 'next'));
});

test('ignored reviews leave unknown, repeated and invalid fields untouched while other fields fill', async () => {
  const h = harness({ ext: true });
  const first = addExtText(h, 'U', '3C01', { caption: 'Repeated vehicle field', value: 'agent value' });
  const second = addExtText(h, 'P', '3C01', { caption: 'Repeated vehicle field', value: 'other value' });
  first.input.setAttribute('aria-invalid', 'true');
  const unknown = makeInput({ id: 'unknown-required', ariaLabel: 'Unknown required', required: true });
  const next = makeInput({ id: 'next', ariaLabel: 'Next field' });
  h.document.body.append(unknown, next);
  const report = await h.kit.fill([
    { id: 'duplicate-step', q: '3C01', field: fieldOf('3C01'), path: 'vehicle.value', kind: 'text', value: '45000' },
    { id: 'next-step', selector: '#next', path: 'next', kind: 'text', value: 'filled later' },
  ], { skip: ['3C01', 'unknown-required'], maxRounds: 3 });
  assert.equal(report.halted, false);
  assert.equal(report.unknown.length, 0);
  assert.equal(report.leftRequired.length, 0);
  assert.equal(report.failed.length, 0);
  assert.equal(first.input.value, 'agent value');
  assert.equal(second.input.value, 'other value');
  assert.equal(unknown.value, '');
  assert.equal(next.value, 'filled later');
  assert.equal(report.skipped.length, 3);
});

test('selected Agent Fax Cover Page is preserved without stopping Print-page filling', async () => {
  const h = harness({ progressive: true, search: '?pageName=PrintEmailFax' });
  const faxCover = makeInput({ id: `f_c${'A'.repeat(32)}32CE_1_1`, ariaLabel: 'Agent Fax Cover Page', type: 'checkbox', checked: true });
  const print = makeInput({ id: `f_c${'A'.repeat(32)}32CC_1_1`, ariaLabel: 'Print', type: 'checkbox' });
  h.document.body.append(faxCover, print);
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive), {});
  assert.equal(report.halted, false);
  assert.equal(report.unknown.length, 0);
  assert.equal(faxCover.checked, true);
  assert.equal(print.checked, true);
});

// TNI 2026-10-07: Chrome opens the quote PDF only after the agent's own click, so the Print page
// is filled (document, Print, fax cover kept) and Print/Send is left to the agent.
test('the Print page is filled and Print/Send is left to the agent, preserving fax cover', async () => {
  const h = harness({ progressive: true, search: '?pageName=PrintEmailFax' });
  const quote = makeInput({ id: `f_c${'A'.repeat(32)}32B0_1_1`, name: 'docs_32B0', type: 'radio', value: 'Insurance Quote (with all bill plans)', checked: true });
  const docs = makeInput({ id: 'doc-set', name: 'docs_32B0', type: 'radio', value: 'Document Set' });
  const print = makeInput({ id: `f_c${'A'.repeat(32)}32CC_1_1`, ariaLabel: 'Print', type: 'checkbox', checked: true });
  const cover = makeInput({ id: `f_c${'A'.repeat(32)}32CE_1_1`, ariaLabel: 'Agent Fax Cover Page', type: 'checkbox', checked: true });
  // Progressive ticked Email (Codex on PR #43): the agent's Print/Send must not send the quote.
  const email = makeInput({ id: `f_c${'A'.repeat(32)}32D0_1_1`, ariaLabel: 'Email', type: 'checkbox', checked: true });
  const fax = makeInput({ id: `f_c${'A'.repeat(32)}32DD_1_1`, ariaLabel: 'Fax', type: 'checkbox' });
  h.document.body.append(quote, docs, print, cover, email, fax);
  const button = addButton(h, 'Print/Send');
  let clicks = 0;
  button.onclick = () => clicks++;
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive), { doneActions: [], replaceChoices: progressive.replaceChoices });
  assert.equal(clicks, 0, "the agent's click");
  assert.equal(quote.checked, true);
  assert.equal(print.checked, true);
  assert.equal(cover.checked, true);
  assert.equal(email.checked, false);
  assert.equal(fax.checked, false);
  assert.equal(report.unknown.length, 0);
  assert.equal(report.actions.length, 0);
});

test('action prerequisites are conjunctive and unsafe Start Quote buttons never click', async () => {
  const h = harness();
  const first = makeInput({ id: 'first', ariaLabel: 'First prerequisite' });
  const second = makeInput({ id: 'second', ariaLabel: 'Second prerequisite' });
  h.document.body.append(first, second);
  const recalc = addButton(h, 'Recalculate');
  recalc.onclick = () => { recalc._clicked = true; };
  const start = addButton(h, 'Start Quote');
  start.onclick = () => { start._clicked = true; };
  const plan = [
    { id: 'first-step', selector: '#first', path: 'first', kind: 'text', value: 'one' },
    { id: 'second-step', selector: '#second', path: 'second', kind: 'text', value: 'two' },
    { id: 'recalc', kind: 'action', action: 'recalculate', text: 'Recalculate', pages: [], after: ['first', 'second'], afterActions: [], afterPages: [], unless: [] },
    { id: 'start', kind: 'action', action: 'startQuote', text: 'Start Quote', pages: [], after: ['first'], afterActions: [], afterPages: [], unless: [] },
  ];
  const report = await h.kit.fill(plan, { maxRounds: 5 });
  assert.equal(report.halted, false);
  assert.equal(first.value, 'one');
  assert.equal(second.value, 'two');
  assert.equal(recalc._clicked, true, 'recalculate waits for every prerequisite');
  assert.equal(start._clicked, undefined, 'Start Quote remains the agent navigation decision');
  assert.equal(report.actions.filter((x) => x.id === 'startQuote').length, 0);
});

// The vehicle tile (2026-10-05: a Semi Truck found no tile and the panel said nothing).
test('a helper the agent must otherwise do says so when it cannot be clicked, and a unique one never guesses', async () => {
  const tile = (text, missing) => ({ id: 'tile', kind: 'action', action: 'vehicleTile:2', text, unique: true, label: 'Vehicle type', missing,
    path: 'action.vehicleTile', name: 'Click vehicleTile', pages: [], after: [], afterActions: [], afterPages: [], unless: [] });
  const page = () => {
    const h = harness();
    for (const name of ['Truck Tractor', 'Box Truck', 'Cargo Van']) addButton(h, name).onclick = function () { this._clicked = true; };
    return h;
  };
  // No tile for this type: nothing clicked, the agent is told.
  let h = page();
  let report = await h.kit.fill([tile(null, 'Tanker isn\'t matched to a Progressive tile yet: pick the vehicle yourself.')], { maxRounds: 2 });
  assert.equal(report.actions.length, 0);
  assert.deepEqual(Array.from(report.noData, (x) => [x.label, x.note]), [['Vehicle type', 'Tanker isn\'t matched to a Progressive tile yet: pick the vehicle yourself.']]);
  assert.ok(report.blockers.includes('needs you: Vehicle type'));
  // A mapped type whose tile isn't on the page: also told.
  h = page();
  report = await h.kit.fill([tile('reefer|refrigerat', 'No reefer tile here.')], { maxRounds: 2 });
  assert.deepEqual(Array.from(report.noData, (x) => x.note), ['No reefer tile here.']);
  // Two matching tiles: the agent's pick, not the first one.
  h = page();
  report = await h.kit.fill([tile('truck', 'Two tiles match.')], { maxRounds: 2 });
  assert.equal(report.actions.length, 0);
  assert.deepEqual(Array.from(report.noData, (x) => x.note), ['Two tiles match.']);
  // The tile is there: clicked, no note.
  h = page();
  report = await h.kit.fill([tile('^Truck Tractor$', 'unused')], { maxRounds: 2 });
  assert.deepEqual(Array.from(report.actions, (x) => x.text), ['Truck Tractor']);
  assert.equal(report.noData.length, 0);
});

// 2026-10-07 FL run: after the tile opened Add Vehicle, the tile page's report listed Add
// Vehicle's still-empty safety questions ("needs you: Anti-Lock Brakes?").
test('a helper that opens the next page leaves that page\'s questions to its own fill', async () => {
  const h = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
  addButton(h, 'Cargo Van').onclick = () => {
    h.context.location.search = '?pageName=AddVehicle';
    addExtText(h, 'c', '2BA1', { required: true });
  };
  const report = await h.kit.fill([
    { id: 'tile', kind: 'action', action: 'vehicleTile:0', text: '^Cargo Van$', unique: true, label: 'Vehicle type', missing: 'Pick the vehicle yourself.',
      path: 'action.vehicleTile', name: 'Click vehicleTile', pages: [], after: [], afterActions: [], afterPages: [], unless: [] },
    { id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', ignore: true, emptyNote: 'Answer it yourself.', value: null },
  ], { maxRounds: 3 });
  assert.deepEqual(Array.from(report.actions, (x) => x.text), ['Cargo Van']);
  assert.equal(report.navigatedTo, 'AddVehicle');
  assert.equal(report.noData.length, 0);
  assert.equal(report.leftRequired.length, 0);
  assert.deepEqual(Array.from(report.blockers), []);
});

// Two Progressive recordings (2026-11-04): a helper that opened the next page left it quiet, and the
// next fill's 400 ms wait saw nothing; an answer's redraw landed within 114 ms of its request; the
// wait before Continue saw nothing after the last answer's. The next fill begins after 100 ms of
// quiet when the page is as the helper's fill left it, else after 400 ms; answers wait 150 ms, and
// Continue 250 ms.
test('Progressive: the fill after a helper opened the page begins sooner; answers and Continue wait less', async () => {
  const h = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
  h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
  const said = [];
  const seen = new Set();
  h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
  addButton(h, 'Cargo Van').onclick = () => {
    h.context.location.search = '?pageName=AddVehicle';
    addExtText(h, 'c', '2BA1');
  };
  const tile = { id: 'tile', kind: 'action', action: 'vehicleTile:0', text: '^Cargo Van$', unique: true, label: 'Vehicle type', missing: 'Pick the vehicle yourself.',
    path: 'action.vehicleTile', name: 'Click vehicleTile', pages: [], after: [], afterActions: [], afterPages: [], unless: [] };
  const abs = { id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' };
  const starts = () => said.filter((x) => x.what === 'wait' && x.why === 'start').map((x) => x.quietMs);
  assert.equal((await h.kit.fill([tile], { maxRounds: 3, trace: true })).navigatedTo, 'AddVehicle');
  const next = addButton(h, 'Continue');
  let continued = 0;
  next.addEventListener('click', () => { continued++; });
  await h.kit.fill([abs], { maxRounds: 3, trace: true, advance: { text: '^Continue$' } });
  assert.deepEqual(starts(), [400, 100], 'the page as the helper left it');
  assert.equal(continued, 1);
  assert.deepEqual(said.filter((x) => x.what === 'wait' && x.why === 'answer').map((x) => [x.quietMs, x.requests]), [[150, true]], 'and after its last request');
  assert.deepEqual(said.filter((x) => x.what === 'wait' && x.why === 'continue').map((x) => x.quietMs), [250]);
  // No helper opened this page: the full wait.
  await h.kit.fill([abs], { maxRounds: 2, trace: true });
  assert.deepEqual(starts(), [400, 100, 400]);
});

// REC-02 (audit 2026-11-07): a recording's slack came from the trace's observer alone, which sees
// neither the attributes a wait watches nor a busy page: each wait says what it saw itself.
test('a traced wait says the last change and the last moment it was held that it saw itself', async () => {
  const h = harness({ ext: true, search: '?pageName=AddVehicle' });
  h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
  const said = [];
  const seen = new Set();
  h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
  addExtText(h, 'c', '2BA1');
  await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }], { maxRounds: 2, trace: true });
  const waits = said.filter((x) => x.what === 'wait');
  assert.ok(waits.length >= 2, `${waits.length} waits`);
  for (const w of waits) {
    assert.ok(typeof w.lastChange === 'number' && w.lastChange >= w.start && w.lastChange <= w.start + w.ms, `${w.why}: lastChange within the wait`);
    assert.ok(typeof w.lastHeld === 'number' && w.lastHeld >= w.start && w.lastHeld <= w.start + w.ms, `${w.why}: lastHeld within the wait`);
  }
});

// Review of PR 284: the answer wait counts its quiet from the page's last request too, in a frame
// inside the page as well as the top one. A request ending 160 ms after the answer is waited after.
test('Progressive: in a frame inside the page, an answer waits 150 ms after the request it set off', async () => {
  const h = harness({ ext: true, search: '?pageName=AddVehicle' });
  h.context.top = {};
  h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
  const said = [];
  const seen = new Set();
  h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
  const t0 = clock.Date.now();
  let observer = null;
  h.context.performance = { now: () => clock.Date.now() - t0 };
  h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} };
  // The answer's request: the page busy while it runs (Ext.Ajax), and seen ending 160 ms later.
  let busyUntil = 0;
  h.context.Ext.Ajax.isLoading = () => clock.Date.now() < busyUntil;
  addExtText(h, 'c', '2BA1', { onSet: () => {
    busyUntil = clock.Date.now() + 160;
    setTimeout(() => observer?.fn({ getEntries: () => [{ initiatorType: 'xmlhttprequest', name: 'https://synthetic.example/Express/Default.aspx', startTime: clock.Date.now() - t0 - 160, responseEnd: clock.Date.now() - t0 }] }), 160);
  } });
  await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }], { maxRounds: 2, trace: true });
  const wait = said.find((x) => x.what === 'wait' && x.why === 'answer');
  assert.ok(wait.ms >= 300, `${wait.ms} ms: past the request's end and 150 ms after it`);
  // Review of PR 430: what held the wait is the request's end, not the 150 ms it waited after it.
  assert.ok(wait.start + wait.ms - wait.lastHeld >= 120, `held until ${wait.lastHeld - wait.start} ms of ${wait.ms}`);
});

test('Progressive: the page changed after the helper\'s fill, so the next one waits the full 400 ms', async () => {
  const h = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
  h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
  const said = [];
  const seen = new Set();
  h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
  addButton(h, 'Cargo Van').onclick = () => {
    h.context.location.search = '?pageName=AddVehicle';
    addExtText(h, 'c', '2BA1');
  };
  const tile = { id: 'tile', kind: 'action', action: 'vehicleTile:0', text: '^Cargo Van$', unique: true, label: 'Vehicle type', missing: 'Pick the vehicle yourself.',
    path: 'action.vehicleTile', name: 'Click vehicleTile', pages: [], after: [], afterActions: [], afterPages: [], unless: [] };
  await h.kit.fill([tile], { maxRounds: 3, trace: true });
  addExtText(h, 'd', '2BA2');
  await h.kit.fill([], { maxRounds: 2, trace: true });
  assert.deepEqual(said.filter((x) => x.what === 'wait' && x.why === 'start').map((x) => x.quietMs), [400, 400]);
});

// Progressive recording, 2026-11-04: the fill pressed Continue on More About Business and ended at
// once; the agent clicked Continue 0.7 s later, during its request, and Progressive went to its error
// page. The fill now lasts until the page is done with Continue, and an agent's Continue meanwhile
// is not passed to the page (the maintainer, 2026-11-04); afterwards their clicks go through.
test('Progressive: an agent\'s Continue during the fill\'s own Continue request is held, and the fill ends when the page is done', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  let busyUntil = 0;
  h.context.Ext.Ajax.isLoading = () => clock.Date.now() < busyUntil;
  addExtText(h, 'c', '2BA1');
  const cont = addButton(h, 'Continue');
  let pressed = 0;
  let pressedAt = 0;
  const agentClick = () => {
    const event = { type: 'click', target: cont, isTrusted: true, composedPath: () => [cont], defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
    h.document._dispatch(event);
    return event;
  };
  let during = null;
  cont.onclick = () => {
    pressed++;
    pressedAt = clock.Date.now();
    busyUntil = pressedAt + 1200;
    setTimeout(() => { during = agentClick(); }, 700);
  };
  const report = await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }],
    { maxRounds: 3, advance: { text: '^continue$' } });
  const endedAfter = clock.Date.now() - pressedAt;
  assert.equal(pressed, 1);
  assert.equal(report.advanced, 'Continue');
  assert.ok(endedAfter >= 1200, `the fill ended ${endedAfter} ms after its Continue, while the page was busy`);
  assert.deepEqual([during?.defaultPrevented, during?.stopped, report.repeatsHeld], [true, true, 1]);
  const after = agentClick();
  assert.deepEqual([after.defaultPrevented, after.stopped], [false, false], 'after the fill, the agent\'s click is theirs');
});

// Progressive recording, 2026-11-04 (1143-fdc8): its own check refused the fill's Continue on More
// About Business (Snapshot Pro blank): no request, the page stayed. Reported as continued, the panel
// pressed it again 6 s later and then paused its automatic fills. A Continue the page refused without
// asking its server is not reported as continued; one it sent on (a request) still is.
test('Progressive: a Continue the page refuses in the browser is not reported as continued; one it sends on is', async () => {
  const run = async (posts) => {
    const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
    const t0 = clock.Date.now();
    let observer = null;
    h.context.performance = { now: () => clock.Date.now() - t0 };
    h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} };
    addExtText(h, 'c', '2BA1');
    const cont = addButton(h, 'Continue');
    let pressed = 0;
    cont.onclick = () => {
      pressed++;
      if (posts) observer?.fn({ getEntries: () => [{ initiatorType: 'xmlhttprequest', name: 'https://synthetic.example/Express/Default.aspx', startTime: clock.Date.now() - t0, responseEnd: clock.Date.now() - t0 + 50 }] });
    };
    const report = await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }],
      { maxRounds: 3, advance: { text: '^continue$' } });
    return { pressed, advanced: report.advanced ?? null, refused: report.continueRefused ?? null, said: report.blockers.some((b) => /did not accept Continue/.test(b)) };
  };
  assert.deepEqual(await run(false), { pressed: 1, advanced: null, refused: 'Continue', said: true });
  assert.deepEqual(await run(true), { pressed: 1, advanced: 'Continue', refused: null, said: false });
});

// Issue #590: pressedAt must be stamped before pressButton() (a click handler that takes > 5 ms
// after starting the request is not a refusal) and the refusal check must also read
// performance.getEntriesByType('resource') synchronously (observer delivery lag past the 250 ms
// settle window cannot hide a sent request). A Continue that sends no post-press same-origin
// fetch/XHR (Snapshot Pro style) is still refused with CONTINUE_REFUSED.
test('Progressive: a slow Continue click handler is not read as refused (#590)', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  const t0 = clock.Date.now();
  let observer = null;
  h.context.performance = { now: () => clock.Date.now() - t0 };
  h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} };
  addExtText(h, 'c', '2BA1');
  const cont = addButton(h, 'Continue');
  cont.onclick = () => {
    const startTime = clock.Date.now() - t0;
    // The page's click handler spends ~20 ms on the main thread after starting the request
    // (ExtJS/DOM work under load) before pressButton() returns.
    clock.advance(20);
    observer?.fn({ getEntries: () => [{ initiatorType: 'fetch', name: 'https://synthetic.example/Express/Default.aspx?continue=1', startTime, responseEnd: startTime + 50 }] });
  };
  const report = await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }],
    { maxRounds: 3, advance: { text: '^continue$' } });
  assert.deepEqual(
    { advanced: report.advanced ?? null, refused: report.continueRefused ?? null, said: report.blockers.some((b) => /did not accept Continue/.test(b)) },
    { advanced: 'Continue', refused: null, said: false },
  );
});

test('Progressive: a Continue request in performance.getEntriesByType without observer delivery is not refused; no request still refuses (#590)', async () => {
  const run = async (mode) => {
    const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
    const t0 = clock.Date.now();
    const resources = [];
    h.context.performance = {
      now: () => clock.Date.now() - t0,
      getEntriesByType: (type) => (type === 'resource' ? resources : []),
    };
    h.context.PerformanceObserver = class { constructor() {} observe() {} };
    addExtText(h, 'c', '2BA1');
    const cont = addButton(h, 'Continue');
    cont.onclick = () => {
      const now = clock.Date.now() - t0;
      if (mode === 'buffered') {
        resources.push({ initiatorType: 'fetch', name: 'https://synthetic.example/Express/Default.aspx?continue=1', startTime: now, responseEnd: now + 30 });
      } else if (mode === 'noise') {
        // Pre-press request, cross-origin fetch, and non-fetch resource must not mask a refusal.
        resources.push(
          { initiatorType: 'xmlhttprequest', name: 'https://synthetic.example/Express/Default.aspx', startTime: now - 500, responseEnd: now - 450 },
          { initiatorType: 'fetch', name: 'https://other.example/beacon', startTime: now, responseEnd: now + 10 },
          { initiatorType: 'img', name: 'https://synthetic.example/spinner.gif', startTime: now, responseEnd: now + 10 },
        );
      }
    };
    const report = await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }],
      { maxRounds: 3, advance: { text: '^continue$' } });
    return { advanced: report.advanced ?? null, refused: report.continueRefused ?? null, said: report.blockers.some((b) => /did not accept Continue/.test(b)) };
  };
  assert.deepEqual(await run('buffered'), { advanced: 'Continue', refused: null, said: false });
  assert.deepEqual(await run('none'), { advanced: null, refused: 'Continue', said: true });
  assert.deepEqual(await run('noise'), { advanced: null, refused: 'Continue', said: true });
});

// PR #591 review: with pressedAt stamped before pressButton(), a request that started 1-3 ms
// before the click must not mask a genuine refusal (even with a ~20 ms validating click handler).
test('Progressive: a pre-click request 1-3 ms before Continue does not mask a refusal (#590)', async () => {
  const run = async (where) => {
    const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
    const t0 = clock.Date.now();
    let observer = null;
    const resources = [];
    h.context.performance = {
      now: () => clock.Date.now() - t0,
      getEntriesByType: (type) => (type === 'resource' ? resources : []),
    };
    h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} takeRecords() { return []; } };
    addExtText(h, 'c', '2BA1');
    const cont = addButton(h, 'Continue');
    cont.onclick = () => {
      // Request started 2 ms before the click; the page refuses Continue after ~20 ms of validation.
      const entry = { initiatorType: 'xmlhttprequest', name: 'https://synthetic.example/Express/Default.aspx', startTime: clock.Date.now() - t0 - 2, responseEnd: clock.Date.now() - t0 + 10 };
      clock.advance(20);
      if (where === 'observer') observer?.fn({ getEntries: () => [entry] });
      else resources.push(entry);
    };
    const report = await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }],
      { maxRounds: 3, advance: { text: '^continue$' } });
    return { advanced: report.advanced ?? null, refused: report.continueRefused ?? null, said: report.blockers.some((b) => /did not accept Continue/.test(b)) };
  };
  assert.deepEqual(await run('observer'), { advanced: null, refused: 'Continue', said: true });
  assert.deepEqual(await run('buffer'), { advanced: null, refused: 'Continue', said: true });
});

// PR #591 review: once a long-lived Progressive SPA document fills Chromium's 250-entry resource
// buffer, performance.getEntriesByType('resource') stops recording new requests, but
// PerformanceObserver.takeRecords() still holds undelivered entries.
test('Progressive: a Continue request queued in observer.takeRecords() is not refused when the resource buffer is full (#590)', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  const t0 = clock.Date.now();
  const fullBuffer = Array.from({ length: 250 }, (_, i) => ({
    initiatorType: 'xmlhttprequest',
    name: `https://synthetic.example/Express/Step${i}.aspx`,
    startTime: i,
    responseEnd: i + 5,
  }));
  let queued = [];
  h.context.performance = {
    now: () => clock.Date.now() - t0,
    getEntriesByType: (type) => (type === 'resource' ? fullBuffer : []),
  };
  h.context.PerformanceObserver = class {
    observe() {}
    takeRecords() { const out = queued; queued = []; return out; }
  };
  addExtText(h, 'c', '2BA1');
  const cont = addButton(h, 'Continue');
  cont.onclick = () => {
    const startTime = clock.Date.now() - t0;
    // Buffer is full (entry not added to fullBuffer) and observer callback hasn't fired yet;
    // only takeRecords() holds the Continue request.
    queued.push({ initiatorType: 'xmlhttprequest', name: 'https://synthetic.example/Express/Default.aspx?continue=1', startTime, responseEnd: startTime + 40 });
  };
  const report = await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }],
    { maxRounds: 3, advance: { text: '^continue$' } });
  assert.deepEqual(
    { advanced: report.advanced ?? null, refused: report.continueRefused ?? null, said: report.blockers.some((b) => /did not accept Continue/.test(b)) },
    { advanced: 'Continue', refused: null, said: false },
  );
});

// PR #591 review: a periodic same-origin heartbeat (isBeat) firing during the Continue settle
// window must not mask a refusal, whether delivered to the observer or only in the resource buffer;
// a non-beat request at the same URL between beats still counts as accepted.
test('Progressive: a background poll during Continue settle does not mask a refusal (#590)', async () => {
  const run = async (mode) => {
    const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
    const t0 = clock.Date.now();
    let observer = null;
    const resources = [];
    h.context.performance = {
      now: () => clock.Date.now() - t0,
      getEntriesByType: (type) => (type === 'resource' ? resources : []),
    };
    h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} takeRecords() { return []; } };
    addExtText(h, 'c', '2BA1');
    const cont = addButton(h, 'Continue');
    const beatUrl = 'https://synthetic.example/Express/KeepAlive';
    cont.onclick = () => {
      const now = clock.Date.now() - t0;
      // Establish a 2000 ms beat before the press (4 ticks ending 1950 ms ago -> next beat in 50 ms).
      const prior = [-7950, -5950, -3950, -1950].map((d) => ({ initiatorType: 'fetch', name: beatUrl, startTime: now + d, responseEnd: now + d + 20 }));
      observer?.fn({ getEntries: () => prior });
      resources.push(...prior);
      if (mode === 'poll-observer') {
        const beat = { initiatorType: 'fetch', name: beatUrl, startTime: now + 50, responseEnd: now + 70 };
        setTimeout(() => { observer?.fn({ getEntries: () => [beat] }); resources.push(beat); }, 50);
      } else if (mode === 'poll-buffer') {
        const beat = { initiatorType: 'fetch', name: beatUrl, startTime: now + 50, responseEnd: now + 70 };
        setTimeout(() => { resources.push(beat); }, 50);
      } else if (mode === 'save-between-beats') {
        // Real request on the same URL well before the next 2000 ms beat (last beat was 300 ms ago).
        const recent = [-6300, -4300, -2300, -300].map((d) => ({ initiatorType: 'fetch', name: `${beatUrl}/same`, startTime: now + d, responseEnd: now + d + 20 }));
        observer?.fn({ getEntries: () => recent });
        resources.push(...recent, { initiatorType: 'fetch', name: `${beatUrl}/same`, startTime: now, responseEnd: now + 30 });
      }
    };
    const report = await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }],
      { maxRounds: 3, advance: { text: '^continue$' } });
    return { advanced: report.advanced ?? null, refused: report.continueRefused ?? null, said: report.blockers.some((b) => /did not accept Continue/.test(b)) };
  };
  assert.deepEqual(await run('poll-observer'), { advanced: null, refused: 'Continue', said: true });
  assert.deepEqual(await run('poll-buffer'), { advanced: null, refused: 'Continue', said: true });
  assert.deepEqual(await run('save-between-beats'), { advanced: 'Continue', refused: null, said: false });
});

// PR #591 round-2 review: if settle stays open across 4+ beat periods, isBeat() trims b.starts
// to its last 4 ticks. Entries recordRequests() already classified as poll: true must not be
// re-evaluated by the resource-buffer fallback (which would otherwise lose the pre-click tick and
// misclassify the first post-click beat as a real request).
test('Progressive: a refused Continue stays refused when a background beat runs across 4+ periods during settle (#590)', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  const t0 = clock.Date.now();
  let observer = null;
  let busyUntil = 0;
  const resources = [];
  h.context.Ext.Ajax.isLoading = () => clock.Date.now() < busyUntil;
  h.context.performance = {
    now: () => clock.Date.now() - t0,
    getEntriesByType: (type) => (type === 'resource' ? resources : []),
  };
  h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} takeRecords() { return []; } };
  addExtText(h, 'c', '2BA1');
  const cont = addButton(h, 'Continue');
  const beatUrl = 'https://synthetic.example/Express/KeepAlive';
  cont.onclick = () => {
    const now = clock.Date.now() - t0;
    const prior = [-7950, -5950, -3950, -1950].map((d) => ({ initiatorType: 'fetch', name: beatUrl, startTime: now + d, responseEnd: now + d + 20 }));
    observer?.fn({ getEntries: () => prior });
    resources.push(...prior);
    // Keep settle open across 4 post-click beats (6.5 s > 6.05 s) with no Continue request.
    busyUntil = clock.Date.now() + 6500;
    for (const d of [50, 2050, 4050, 6050]) {
      const beat = { initiatorType: 'fetch', name: beatUrl, startTime: now + d, responseEnd: now + d + 20 };
      setTimeout(() => { observer?.fn({ getEntries: () => [beat] }); resources.push(beat); }, d);
    }
  };
  const report = await h.kit.fill([{ id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }],
    { maxRounds: 3, advance: { text: '^continue$' } });
  assert.deepEqual(
    { advanced: report.advanced ?? null, refused: report.continueRefused ?? null, said: report.blockers.some((b) => /did not accept Continue/.test(b)) },
    { advanced: null, refused: 'Continue', said: true },
  );
});

// Review of PR #284: a fill that returns before it waits (the panel asked for another page) uses up
// the helper's settled page too, so the fill after it isn't taken for the helper's continuation.
test('Progressive: a fill that returns early uses up the helper\'s settled page', async () => {
  const h = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
  h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
  const said = [];
  const seen = new Set();
  h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
  addButton(h, 'Cargo Van').onclick = () => {
    h.context.location.search = '?pageName=AddVehicle';
    addExtText(h, 'c', '2BA1');
  };
  const tile = { id: 'tile', kind: 'action', action: 'vehicleTile:0', text: '^Cargo Van$', unique: true, label: 'Vehicle type', missing: 'Pick the vehicle yourself.',
    path: 'action.vehicleTile', name: 'Click vehicleTile', pages: [], after: [], afterActions: [], afterPages: [], unless: [] };
  assert.equal((await h.kit.fill([tile], { maxRounds: 3, trace: true })).navigatedTo, 'AddVehicle');
  assert.equal((await h.kit.fill([], { maxRounds: 2, trace: true, expectPage: 'MostCommonVehicles' })).pageMoved, 'AddVehicle');
  await h.kit.fill([], { maxRounds: 2, trace: true });
  assert.deepEqual(said.filter((x) => x.what === 'wait' && x.why === 'start').map((x) => x.quietMs), [400, 400]);
});

// Review of PR #284: the short start is for the page the helper opened. Another page drawing the
// same questions since is waited for in full.
test('Progressive: another page with the same questions as the helper\'s gets the full start wait', async () => {
  const h = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
  h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
  const said = [];
  const seen = new Set();
  h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
  addButton(h, 'Cargo Van').onclick = () => {
    h.context.location.search = '?pageName=AddVehicle';
    addExtText(h, 'c', '2BA1');
  };
  const tile = { id: 'tile', kind: 'action', action: 'vehicleTile:0', text: '^Cargo Van$', unique: true, label: 'Vehicle type', missing: 'Pick the vehicle yourself.',
    path: 'action.vehicleTile', name: 'Click vehicleTile', pages: [], after: [], afterActions: [], afterPages: [], unless: [] };
  assert.equal((await h.kit.fill([tile], { maxRounds: 3, trace: true })).navigatedTo, 'AddVehicle');
  h.context.location.search = '?pageName=AddVehicle2';
  await h.kit.fill([], { maxRounds: 2, trace: true });
  assert.deepEqual(said.filter((x) => x.what === 'wait' && x.why === 'start').map((x) => x.quietMs), [400, 400]);
});

// 2026-10-07 FL run: the commodity list fills in only after its category is picked, and its
// first try found it empty ("failed: " with no name, as the list has no caption).
test('a list that loads after another answer is given time; an unlabeled field is named after its rule', async () => {
  for (const late of [true, false]) {
    const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
    // Drawn with a blank caption, as Progressive draws it.
    const list = addExtText(h, 'c', '216B', { caption: ' ' });
    const commodities = ['', 'Appliances', 'Other Consumer Goods'].map((label) => ({ get: () => label }));
    let records = late ? [] : commodities.slice(0, 2);
    Object.assign(list.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records, isLoading: () => false } });
    if (late) setTimeout(() => { records = commodities; }, 600);
    const report = await h.kit.fill([{ id: 'commodity', q: '216B', field: fieldOf('216B'), path: 'progressive.q216B', name: 'Cargo commodity', kind: 'choice', value: 'Other Consumer Goods' }], { maxRounds: 3 });
    if (late) {
      assert.equal(list.cmp.getValue(), 'Other Consumer Goods', 'picked once the list loaded');
      assert.equal(report.failed.length, 0);
    } else {
      assert.equal(report.failed.length, 1, 'a loaded list without the answer fails at once');
      assert.ok(report.blockers.includes('failed: Cargo commodity'), 'named after its rule');
    }
  }
});

// TN live run, 2026-10-07: the trailer page carries the vehicle's data-model names (RiskInput.VIN,
// RiskInput.NonPAValue). Each page gets its own unit's answers, never the other's.
test('the trailer page gets the trailer\'s answers and the vehicle page the vehicle\'s, under the same names', async () => {
  const record = {
    applicant: {}, garaging: { street: '1 Test Way', city: 'Testville', state: 'TN', zip: '37000' },
    operations: { businessClass: 'Freight Hauler', radius: 'Unlimited' }, drivers: [], priorInsurance: [], coverage: {}, claims: {},
    vehicles: [{ type: 'Semi Truck', year: 2013, make: 'PETERBILT', model: '388', vin: '1XPWD40X0DD000001', value: 60000 }],
    trailers: [{ type: 'Flatbed', year: 2019, make: 'WILSON', vin: '1W1MAFZB1KA000002', value: 45000 }], trailerInfo: {},
  };
  for (const [page, vin, value] of [['AddTrailer', '1W1MAFZB1KA000002', '45000'], ['AddVehicle', '1XPWD40X0DD000001', '60000']]) {
    const h = harness({ ext: true, search: `?pageName=${page}` });
    const box = addExtText(h, 'c', page === 'AddTrailer' ? '2A29' : '2B20', { caption: page === 'AddTrailer' ? 'VIN' : 'Vehicle Identification Number (VIN)', ref: 'RiskInput.VIN', row: '8_3' });
    const worth = addExtText(h, 'c', page === 'AddTrailer' ? '2B04' : '2CE8', { ref: 'RiskInput.NonPAValue', row: '8_3',
      caption: `If this ${page === 'AddTrailer' ? 'trailer' : 'vehicle'} was sold today, how much would it be worth (excluding any permanently attached equipment)?` });
    const report = await h.kit.fill(buildPlan(record, progressive, { trailers: 0, vehicles: 0 }), { maxRounds: 8 });
    assert.deepEqual([box.input.value, worth.input.value], [vin, value], page);
    assert.equal(report.unknown.length, 0, page);
    assert.equal(report.reworded.length, 0, `${page}: found by its own rule, so its wording is as expected`);
  }
});

test('AddTrailer safety controls leave blanks for the agent and preserve existing answers', async () => {
  const record = {
    applicant: {}, garaging: { state: 'FL' }, operations: {}, drivers: [], priorInsurance: [], coverage: {}, claims: {},
    vehicles: [{ type: 'Semi Truck' }], trailers: [{ type: 'Flatbed' }], trailerInfo: {},
  };
  const plan = buildPlan(record, progressive, { vehicles: 0, trailers: 0 });
  for (const value of ['', 'No']) {
    const h = harness({ ext: true, search: '?pageName=AddTrailer' });
    const fields = ['AntiLockBrakes', 'AntiTheftDevice', 'Airbag'];
    const boxes = fields.map((name, i) => addExtText(h, 'c', `9AA${i}`, {
      caption: name, ref: `RiskInput.${name}`, required: true, value,
    }));
    const report = await h.kit.fill(plan, { maxRounds: 8 });
    assert.deepEqual(boxes.map((box) => box.input.value), fields.map(() => value));
    assert.equal(report.unknown.length, 0);
    assert.equal(report.noData.length, value ? 0 : fields.length);
    for (const item of report.noData) assert.match(item.note, /trailer.*answer/i);
  }
});

test('AddTrailer safety dropdowns are blocked from AI even with visible choices and overwrite enabled', async () => {
  const record = {
    applicant: {}, garaging: { state: 'FL' }, operations: {}, drivers: [], priorInsurance: [], coverage: {}, claims: {},
    vehicles: [{ type: 'Semi Truck' }], trailers: [{ type: 'Flatbed' }], trailerInfo: {},
  };
  const plan = buildPlan(record, progressive, { vehicles: 0, trailers: 0 });
  const fields = ['AntiLockBrakes', 'AntiTheftDevice', 'Airbag'];
  for (const device of ['', 'None', 'Recovery']) {
    const h = harness({ ext: true, search: '?pageName=AddTrailer' });
    const values = device ? ['No', device, 'Yes'] : ['', '', ''];
    const lists = fields.map((name, i) => {
      const list = addExtText(h, 'c', `9AA${i}`, { caption: name, ref: `RiskInput.${name}`, required: true, value: values[i] });
      const options = i === 1 ? ['', 'None', 'Standard', 'Recovery'] : ['', 'Yes', 'No'];
      const records = options.map((label) => ({ get: () => label }));
      Object.assign(list.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records } });
      return list;
    });
    const report = await h.kit.fill(plan, { maxRounds: 8, overwrite: true, replaceChoices: true });
    assert.deepEqual(lists.map((list) => list.cmp.getValue()), values);
    const { items, blocked } = collectItems([report]);
    assert.deepEqual(items.map(({ key, manualOnly, applyable }) => [key, manualOnly, applyable]), []);
    assert.equal(blocked.length, device ? 0 : 3);
    for (const item of blocked) {
      assert.ok(item.options.length >= 2);
      assert.deepEqual([item.manualOnly, item.applyable], [true, false], item.key);
    }
  }
});

// The trailer's Rates row ("2019 Wilson") next to the vehicle's: each gets its own unit's answer.
test('Rates rows of a vehicle and a trailer each get their own answer', async () => {
  const record = {
    applicant: {}, garaging: { state: 'TN' }, operations: {}, drivers: [], priorInsurance: [], coverage: {}, claims: {},
    vehicles: [{ type: 'Semi Truck', year: 2013, make: 'PETERBILT', model: '388', value: 60000 }],
    trailers: [{ type: 'Flatbed', year: 2019, make: 'WILSON', value: 45000 }], trailerInfo: {},
  };
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const options = ['Not selected', '$40 per day, $1,200 max', '$50 per day, $1,500 max'].map((label) => ({ get: () => label }));
  const rows = ['2013 PETERBILT 388', '2019 Wilson'].map((caption, i) => {
    const row = addExtText(h, 'c', '1FF2', { caption, ref: 'RentalInput.Limit', row: `8_${i + 1}` });
    Object.assign(row.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => options } });
    return row;
  });
  const report = await h.kit.fill(buildPlan(record, progressive, {}).filter((s) => /^(TR)?1FF2$/.test(s.q ?? '')), { maxRounds: 6 });
  assert.deepEqual(rows.map((r) => r.cmp.getValue()), ['$40 per day, $1,200 max', 'Not selected']);
  assert.equal(report.unknown.length, 0);
});

// FL live run, 2026-10-28 (four vehicles and a trailer): Rates draws three units' columns at a time,
// with "1-3" and "4-5" buttons (the shown group's disabled, in a disabled-action wrapper), and the
// other group's rows aren't in the page at all (the saved page of the 4-5 view has only vehicle 4's
// and the trailer's). The fill answered the group shown and said nothing of the rest; the agent
// pressed the arrow. Scrubbed: made-up units, only the structure.
function vehicleGroupsPage(groups, { start = 0 } = {}) {
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const options = ['Not selected', '$500 Deductible', '$1,000 Deductible'].map((label) => ({ get: () => label }));
  const values = new Map();
  let rows = [];
  const buttons = groups.map((g) => {
    const wrap = new FakeNode('div', { className: 'g-action standard-2' });
    const a = new FakeNode('a', { role: 'button', attrs: { tabindex: '0' } });
    a.append(new FakeNode('span', { className: 'g-btn-text', textContent: g.text }));
    wrap.append(a);
    h.document.body.append(wrap);
    return { wrap, a };
  });
  const show = (i) => {
    // The page posts the shown group's answers, then draws the pressed group's rows in their place.
    for (const r of rows) { values.set(r.caption, r.cmp.getValue()); r.input.remove(); h.context.Ext._components.delete(r.id); }
    rows = groups[i].units.map((caption, n) => {
      const row = addExtText(h, 'c', '1FCD', { caption, ref: 'ComprehensiveInput.Deductible', row: `8_${n + 1}`, value: values.get(caption) ?? '' });
      Object.assign(row.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => options } });
      return { ...row, caption };
    });
    buttons.forEach((b, j) => {
      b.wrap.className = j === i ? 'g-action disabled-action-1' : 'g-action standard-2';
      b.a.setAttribute('tabindex', j === i ? '-1' : '0');
    });
    out.shown = groups[i].text;
  };
  const out = { h, values, shown: null, presses: [], value: (caption) => rows.find((r) => r.caption === caption)?.cmp.getValue() ?? values.get(caption) };
  buttons.forEach((b, i) => { b.a.onclick = () => { out.presses.push(groups[i].text); show(i); }; });
  show(start);
  return out;
}

test('Rates with its units in groups: the fill shows each group, answers every unit, and comes back', async () => {
  const unit = (year, make, model) => ({ type: 'Box Truck', year, make, model, value: 30000 });
  const record = {
    applicant: {}, garaging: { state: 'FL' }, operations: {}, drivers: [], priorInsurance: [], coverage: {}, claims: {},
    vehicles: [unit(2020, 'TESTCO', 'ALPHA'), unit(2019, 'SAMPLEMAKE', 'BETA'), unit(2016, 'DEMOWORKS', 'GAMMA'), unit(2021, 'TESTCO', 'DELTA')],
    trailers: [{ type: 'Dry Van', year: 2016, make: 'MOCKTRAIL', value: 20000 }], trailerInfo: {},
  };
  const groups = [{ text: '1-3', units: ['2020 TESTCO ALPHA', '2019 SAMPLEMAKE BETA', '2016 DEMOWORKS GAMMA'] }, { text: '4-5', units: ['2021 TESTCO DELTA', '2016 MOCKTRAIL'] }];
  const all = groups.flatMap((g) => g.units);
  const plan = buildPlan(record, progressive, {}).filter((s) => /^(TR)?1FCD$/.test(s.q ?? ''));
  for (const start of [0, 1]) {
    const page = vehicleGroupsPage(groups, { start });
    const report = await page.h.kit.fill(plan, { maxRounds: 20, pager: progressive.unitPager });
    assert.deepEqual(all.map(page.value), all.map(() => '$1,000 Deductible'), `every unit answered, starting on ${groups[start].text}`);
    assert.deepEqual(page.presses, [groups[1 - start].text, groups[start].text], 'the other group, then back');
    assert.equal(page.shown, groups[start].text, 'the page ends on the group it began on');
    assert.equal(report.filled.length, 5);
    assert.equal(report.noData.length, 0);
  }
  // A unit no group shows (not on the quote): named for the agent, never taken for done; each group
  // is shown once.
  const more = { ...record, vehicles: [...record.vehicles, unit(2018, 'ABSENTCO', 'EPSILON')] };
  const page = vehicleGroupsPage(groups);
  const report = await page.h.kit.fill(buildPlan(more, progressive, {}).filter((s) => /^(TR)?1FCD$/.test(s.q ?? '')), { maxRounds: 20, pager: progressive.unitPager });
  assert.deepEqual(page.presses, ['4-5', '1-3']);
  assert.deepEqual(Array.from(report.noData, (x) => x.label), ['Vehicle 5']);
  assert.match(report.noData[0].note, /^No row in any group of vehicles on this page reads as Vehicle 5 \(2018 ABSENTCO EPSILON\)/);
  assert.ok(report.blockers.some((b) => /Vehicle 5/.test(b)), 'it holds what waits for the agent');
  // PR #215 review: each group's first row has the same key, so the agent's edit on vehicle 1's
  // row (its key in `skip`) also keeps vehicle 4's. Vehicle 4's is named for the agent, never
  // taken for read; the other units are answered.
  const edited = vehicleGroupsPage(groups);
  const kept = await edited.h.kit.fill(plan, { maxRounds: 20, pager: progressive.unitPager, skip: ['ref:ComprehensiveInput.Deductible'] });
  assert.deepEqual(all.map(edited.value), ['', '$1,000 Deductible', '$1,000 Deductible', '', '$1,000 Deductible']);
  assert.deepEqual(Array.from(kept.noData, (x) => x.unit).sort(), ['Vehicle 1', 'Vehicle 4']);
  assert.match(kept.noData.find((x) => x.unit === 'Vehicle 4').note, /^Not answered for Vehicle 4 \(2021 TESTCO DELTA\): you changed this coverage/);
  // Without other groups, a key is one row's: the edit is that row's own, and nothing is said.
  const single = vehicleGroupsPage([{ text: '1-3', units: all.slice(0, 3) }]);
  const own = await single.h.kit.fill(buildPlan({ ...record, vehicles: record.vehicles.slice(0, 3), trailers: [] }, progressive, {}).filter((s) => s.q === '1FCD'), { maxRounds: 20, pager: progressive.unitPager, skip: ['ref:ComprehensiveInput.Deductible'] });
  assert.deepEqual([single.presses, own.noData.length], [[], 0]);
  // Every unit in the group shown: nothing is pressed.
  const one = vehicleGroupsPage([{ text: '1-3', units: all.slice(0, 3) }, { text: '4-5', units: ['2099 OTHER UNIT'] }]);
  await one.h.kit.fill(buildPlan({ ...record, vehicles: record.vehicles.slice(0, 3), trailers: [] }, progressive, {}).filter((s) => s.q === '1FCD'), { maxRounds: 20, pager: progressive.unitPager });
  assert.deepEqual(one.presses, []);
});

// Add Trailer sits in a menu, so it's not on the page once the trailer is in: its "add it yourself"
// note is only for a trailer not entered yet.
test('a helper\'s "do it yourself" note is not shown once what it adds is already in', async () => {
  const addTrailer = { id: 'add', kind: 'action', action: 'addTrailer:0', text: '^add trailer$', label: 'Trailer', missing: 'Add the trailer yourself.',
    pages: [], after: [], afterActions: ['lookupVin:0'], afterPages: [], unless: [], unlessActions: ['trailerEntered:0'] };
  for (const [done, notes] of [[['lookupVin:0'], 1], [['lookupVin:0', 'trailerEntered:0'], 0]]) {
    const h = harness();
    const report = await h.kit.fill([addTrailer], { maxRounds: 2, doneActions: done });
    assert.equal(report.noData.length, notes, done.join(' '));
  }
  // Codex on PR #43: opened but never entered (the trailer page left): the agent finishes it.
  const opened = { ...addTrailer, doneWhen: ['trailerEntered:0'], unfinished: 'Add Trailer was opened, but this trailer was never entered.' };
  for (const [done, notes] of [[['lookupVin:0', 'addTrailer:0'], ['Add Trailer was opened, but this trailer was never entered.']], [['lookupVin:0', 'addTrailer:0', 'trailerEntered:0'], []]]) {
    const h = harness();
    addButton(h, 'Continue');
    const report = await h.kit.fill([opened], { maxRounds: 2, doneActions: done });
    assert.deepEqual(Array.from(report.noData, (x) => x.note), notes, done.join(' '));
  }
});

// Codex on PR #43: a question we leave as the page has it, found by its data-model name, whose
// wording changed: the agent checks what the page has (it holds Continue).
test('a left-alone question whose wording changed is a check for the agent', async () => {
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  addExtText(h, 'c', '194', { caption: 'When does the customer want coverage to begin?', value: '10/08/2026' });
  const report = await h.kit.fill([{ id: 'start', q: '194', field: fieldOf('194'), ask: ['When should this Progressive Commercial Auto policy start?'], path: 'progressive.q194', name: 'Policy start date', kind: 'text', ignore: true, value: null }], { maxRounds: 2 });
  assert.equal(report.checks.length, 1);
  assert.match(report.checks[0].note, /wording of this question changed/);
  assert.ok(report.blockers.some((b) => /^check: /.test(b)));
  // Its wording as expected: left alone, nothing to check.
  const h2 = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  addExtText(h2, 'c', '194', { value: '10/08/2026' });
  const same = await h2.kit.fill([{ id: 'start', q: '194', field: fieldOf('194'), ask: [liveIdentity('194').caption], path: 'progressive.q194', name: 'Policy start date', kind: 'text', ignore: true, value: null }], { maxRounds: 2 });
  assert.equal(same.checks.length, 0);
});

// Live recording, 2026-10-23 (TX): Progressive draws the PIP limit with no caption, so its label is
// its element's name; that read as reworded, a check that held the Rates helpers (bill plan,
// Recalculate) until the agent clicked them.
test('a field with no caption of its own, found by its data-model name, is not taken for reworded', async () => {
  // TX's list, as the layout of that quote has it.
  const asCombo = (cmp) => Object.assign(cmp, { displayField: 'label', valueField: 'label',
    store: { getRange: () => ['Not Selected', '$2,500', '$5,000', '$10,000', '$25,000'].map((label) => ({ get: () => label })), isLoading: () => false } });
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const id = `f_l${'F4CB3D00CAFC496AAFE0D74DB4994FD2'}1EBC_8_1`;
  const input = makeInput({ id: `${id}-inputEl`, name: `${id}-inputEl`, value: 'Not Selected', attrs: { fieldref: 'LineInput.PIPLimit' } });
  h.context.Ext._components.set(id, asCombo(extCmp(id, input, { caption: null, value: 'Not Selected' })));
  h.document.body.append(input);
  const pip = { id: 'pip', q: '1E8D', field: 'LineInput.PIPLimit', ask: ['Personal Injury Protection'], path: 'progressive.q1E8D', name: 'Personal injury protection', kind: 'choice', ignore: true, value: null };
  const report = await h.kit.fill([pip], { maxRounds: 2 });
  assert.deepEqual(plain([report.checks.length, report.reworded.length, report.blockers]), [0, 0, []], 'left as Progressive set it, nothing to check');
  // A caption of its own that reads otherwise still is (the test above).
  const h2 = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const field = addExtText(h2, 'l', '1EBC', { caption: 'PIP (stacked)', ref: 'LineInput.PIPLimit', value: 'Not Selected' });
  asCombo(field.cmp);
  const reworded = await h2.kit.fill([pip], { maxRounds: 2 });
  assert.deepEqual(plain([reworded.checks.length, reworded.reworded.length]), [1, 1]);
});

test('listed() says which VINs the page shows, as whole runs', () => {
  const h = harness();
  h.document.body.innerText = 'Vehicles on the quote:\nVehicle 1\n2013\nPETERBILT 388\n1XPWD40X1DD000001\nEdit\nRemove';
  assert.deepEqual(Array.from(h.kit.listed(['1xpwd40x1dd000001', '1W1MAFZB0KA000002', '0X1DD000001', null])), [true, false, false, false]);
  // Names: every word, whole, on one line (one driver).
  h.document.body.innerText = 'Here are the drivers on the quote:\nJordan Avery Sample\nEdit';
  assert.deepEqual(Array.from(h.kit.listed([['Jordan', 'Sample'], ['Jordan', 'Samples'], ['Jo', 'Sample']])), [true, false, false]);
  // Codex on PR #43: a first name from one driver and a last name from another is not a driver.
  h.document.body.innerText = 'Here are the drivers on the quote:\nJordan Example\nEdit\nCasey Sample\nEdit';
  assert.deepEqual(Array.from(h.kit.listed([['Jordan', 'Sample'], ['Casey', 'Sample']])), [false, true]);
});

// Codex on PR #43: a Yes / No question that became a text box is never typed "Yes" into.
test('a yes/no answer is never typed into a text box with its question\'s wording', async () => {
  const h = harness();
  const box = makeInput({ id: 'hazmat', ariaLabel: 'Does the customer haul hazardous materials?' });
  h.document.body.append(box);
  const report = await h.kit.fill([{ id: 'hz', path: 'operations.hazmat', name: 'Hauls hazmat', kind: 'bool', ask: ['Does the customer haul hazardous materials?'], value: false }], { maxRounds: 2 });
  assert.equal(box.value, '');
  assert.equal(report.filled.length, 0);
  assert.equal(report.unknown.length, 1, 'left for the agent as unfamiliar');
});

// SC 2026-10-07: "View bill plan options" clicked right after UM/UIM were cleared did nothing, and
// the panel waited for the bill plan forever. A button the carrier refuses while a required
// question is empty waits for it, and says so.
test('a Rates button waits while a required question on the page is empty', async () => {
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const um = addExtText(h, 'c', '1E68', { caption: 'Uninsured Motorist Bodily Injury & Property Damage', ref: 'LineInput.UMBIPDLimit', required: true });
  const button = addButton(h, 'View bill plan options');
  button.onclick = () => { button._clicked = true; };
  const billPlan = { id: 'bp', kind: 'action', action: 'billPlan', text: '^view bill plan options$', pages: ['CoveragesRates'], after: [], afterActions: [], afterPages: [], unless: [], waitRequired: true };
  let report = await h.kit.fill([billPlan], { maxRounds: 2 });
  assert.equal(button._clicked, undefined);
  assert.ok(report.blockers.some((b) => /^button: billPlan \(waiting for Uninsured Motorist Bodily Injury & Property Damage answered\)$/.test(b)));
  um.cmp.setValue('$100k CSL w/ $200 Deductible');
  um.input.value = '$100k CSL w/ $200 Deductible';
  report = await h.kit.fill([billPlan], { maxRounds: 2 });
  assert.equal(button._clicked, true);
});

// TNI 2026-10-20 (PR #110 review): GL asked for on the intake is the agent's to add on Rates (what
// its "+" opens hasn't been recorded). That needs-you item holds Print until the agent has been to
// the bill plan (`settledByPages`), which they open after adding GL; then it is settled.
test('a needs-you helper item holds later helpers until the agent has been to the page that settles it', async () => {
  const run = async (visitedPages) => {
    const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
    const button = addButton(h, 'Print, Email, Fax');
    button.onclick = () => { button._clicked = true; };
    const glItem = { id: 'gl', kind: 'action', action: 'glRates', baseAction: 'glRates', label: 'General liability', pages: ['CoveragesRates'], text: null,
      missing: 'Add general liability yourself, then open the bill plan options.', after: [], afterActions: [], afterPages: [], unless: [], heldBy: [], settledByPages: ['ChangePaymentPlan'] };
    const print = { id: 'pr', kind: 'action', action: 'print', baseAction: 'print', text: '^print, email, fax$', pages: ['CoveragesRates'], after: [], afterActions: [], afterPages: ['ChangePaymentPlan'], unless: [], heldBy: ['glRates'] };
    const report = await h.kit.fill([glItem, print], { maxRounds: 2, visitedPages });
    return { report, clicked: !!button._clicked, blockers: Array.from(report.blockers).join(' | ') };
  };
  let r = await run([]);
  assert.equal(r.clicked, false);
  assert.ok(r.report.noData.some((x) => x.label === 'General liability' && /Add general liability yourself/.test(x.note)), r.blockers);
  assert.ok(r.report.blockers.includes('needs you: General liability'), r.blockers);
  assert.match(r.blockers, /button: print \(waiting for [^)]*General liability resolved/);
  // Back from the bill plan: the item is settled, and Print runs.
  r = await run(['ChangePaymentPlan']);
  assert.equal(r.clicked, true, r.blockers);
  assert.doesNotMatch(r.blockers, /General liability/);
});

// SC 2026-10-07: a trailer rule's data-model name (RiskInput.PAValue, kept to Add Trailer) left the
// vehicle's own question for that field on Add Vehicle unclaimed. A name fenced off a page claims
// nothing there.
test('a data-model name fenced off this page does not keep a text rule from its field', async () => {
  const h = harness({ ext: true, search: '?pageName=AddVehicle' });
  addExtText(h, 'c', '2D50', { caption: 'What is the value of the permanently attached equipment?', ref: 'Test.SomeOtherName' });
  const report = await h.kit.fill([
    { id: 'trailer', q: '2AFC', field: 'Test.SomeOtherName', ask: ['What is the value of the permanently attached equipment?'], pages: ['AddTrailer'], pageOnly: true, path: 'progressive.q2AFC', kind: 'money', ignore: true },
    { id: 'vehicle', q: '2CE0', ask: ['What is the value of the permanently attached equipment?'], pages: ['AddVehicle'], path: 'progressive.q2CE0', kind: 'text', ignore: true },
  ], { maxRounds: 2 });
  assert.equal(report.unknown.length, 0);
});

// TNI 2026-10-20 (W43-02): with no ZIP on the intake, the vehicle or trailer ZIP Progressive put
// there is left, not asked on every vehicle. A field still empty when the fill ends is the agent's,
// and an intake ZIP still fills (or is flagged when the page says another).
test('vehicle ZIP: Progressive\'s own ZIP is left when the intake has none; empty at the end stays the agent\'s', async () => {
  const zipRun = async (intakeZip, pageZip, { page = 'AddVehicle', caption = 'Zip code where the vehicle is located', vinSets } = {}) => {
    const record = { applicant: { name: 'Sample Test LLC' }, garaging: { zip: intakeZip }, operations: {}, drivers: [], vehicles: [{ vin: '1FTBW3XM9HKA00001', type: 'Van' }], trailers: [{ vin: '1GRAA0624FB000001', type: 'Dry Van' }], priorInsurance: [], coverage: {}, claims: {} };
    const h = harness({ ext: true, search: `?pageName=${page}` });
    const zip = addExtText(h, 'c', '2C02', { caption, ref: 'RiskInput.PrimaryZIP', required: true, value: pageZip });
    zip.input.value = pageZip;
    const fields = ['RiskInput.PrimaryZIP'];
    // The page changing the ZIP while the fill answers another question (the VIN).
    if (vinSets != null) {
      addExtText(h, 'c', '2C01', { caption: 'Vehicle Identification Number (VIN)', ref: 'RiskInput.VIN', row: '8_3', onSet: () => zip.cmp.setValue(vinSets) });
      fields.push('RiskInput.VIN');
    }
    const steps = buildPlan(record, progressive).filter((s) => fields.includes(s.field) && s.pages?.includes(page));
    assert.equal(steps.length, fields.length, page);
    return { zip, report: await h.kit.fill(steps, { maxRounds: 4 }) };
  };
  for (const page of ['AddVehicle', 'AddTrailer']) {
    // No intake ZIP, Progressive filled it: left, nothing for the agent.
    let { zip, report } = await zipRun(null, '18042', { page });
    assert.equal(zip.cmp.getValue(), '18042', page);
    assert.equal(report.noData.length, 0, page);
    assert.equal(report.failed.length, 0, page);
    assert.equal(report.blockers.length, 0, `${page}: ${report.blockers.join(' | ')}`);
    // No intake ZIP and an empty field: the agent's, with the note.
    ({ report } = await zipRun(null, '', { page }));
    assert.equal(report.noData.length, 1, page);
    assert.match(report.noData[0].note, /no garaging ZIP/);
    assert.ok(report.blockers.length >= 1, page);
  }
  // Emptied by the page later in the fill: the agent's. Filled by the page later: not.
  let { zip, report } = await zipRun(null, '18042', { vinSets: '' });
  assert.equal(zip.cmp.getValue(), '');
  assert.equal(report.noData.length, 1, 'emptied after it was left');
  ({ zip, report } = await zipRun(null, '', { vinSets: '18042' }));
  assert.equal(zip.cmp.getValue(), '18042');
  assert.equal(report.noData.length, 0, 'filled by the page before the fill ended');
  // The question reads differently now: what the page has is the agent's to check.
  ({ report } = await zipRun(null, '18042', { caption: 'Garaging ZIP for this vehicle' }));
  assert.equal(report.checks.length, 1);
  assert.match(report.checks[0].note, /wording of this question changed/);
  // An intake ZIP fills an empty field...
  ({ zip, report } = await zipRun('17101', ''));
  assert.equal(zip.cmp.getValue(), '17101');
  assert.equal(report.kept.length, 0);
  // ...and a different one on the page is flagged, not kept quietly.
  ({ report } = await zipRun('17101', '18042'));
  assert.ok(report.kept.some((x) => x.differs), 'page ZIP differs from the intake: flagged');
  // The intake's ZIP already there: kept, with what the field shows as the fill ends (reconcile's
  // `now`), which a quote's kept answers are logged once by (LEARN-11; Claude on PR #406).
  ({ report } = await zipRun('17101', '17101'));
  const kept = report.kept.find((x) => x.key === 'ref:RiskInput.PrimaryZIP');
  assert.deepEqual([kept?.differs ?? false, kept?.now], [false, '17101']);
  const keptLogged = new Set();
  const logged = () => fillEvents([report], { carrier: 'progressive', page: 'AddVehicle', view: 't1', overwrite: false, ms: 1, redact: (s) => s, keptLogged })
    .filter((e) => e.result === 'kept' && e.key === 'ref:RiskInput.PrimaryZIP').length;
  assert.deepEqual([logged(), logged()], [1, 0]);
  kept.now = '17102';
  assert.equal(logged(), 1, 'what the field shows changed: logged again');
});

// SC 2026-10-07: the equipment amount showed until "no equipment" was ticked, then went away; it
// stayed listed as unfamiliar. A question gone by the end of the fill isn't the agent's.
test('an unfamiliar question that went away during the fill is not reported', async () => {
  const h = harness({ ext: true, search: '?pageName=AddVehicle' });
  const amount = addExtText(h, 'c', '9999', { caption: 'A brand new amount question', ref: 'Test.Brand.New' });
  const box = makeInput({ id: 'noequip', type: 'checkbox', ariaLabel: 'Vehicle has no equipment' });
  box.onclick = () => { amount.input.remove(); };
  h.document.body.append(box);
  const report = await h.kit.fill([{ id: 'none', selector: '#noequip', path: 'progressive.q2CE3', kind: 'bool', value: true }], { maxRounds: 4 });
  assert.equal(box.checked, true);
  assert.equal(report.unknown.length, 0);
  assert.ok(!report.blockers.some((b) => /^unfamiliar/.test(b)));
  // Codex on PR #43: a field that looked renamed and then went away doesn't hold Continue either.
  const r = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const odd = addExtText(r, 'c', '9998', { caption: 'Agent Code', ref: 'AgencyInfo.SomethingRenamed' });
  const tick = makeInput({ id: 'tick', type: 'checkbox', ariaLabel: 'Tick me' });
  tick.onclick = () => { odd.input.remove(); };
  r.document.body.append(tick);
  const renamed = await r.kit.fill([
    { id: 'agent', q: '18F', field: 'AgencyInfo.AgencyCodeAgent', ask: ['Agent Code'], pages: ['BusinessOwnerInfo'], path: 'progressive.q18F', kind: 'text', ignore: true },
    { id: 'tick', selector: '#tick', path: 'x.tick', kind: 'bool', value: true },
  ], { maxRounds: 4 });
  assert.equal(renamed.renamed.length, 0);
  assert.equal(renamed.pageChanged, false);
});

// PR #17 review: a click on Add Non-Trucking Liability that the page dropped must not count.
test('a helper verified by its link going away counts only when the link is gone', async () => {
  const ntl = { id: 'ntl', kind: 'action', action: 'addNtl', text: '^add non-?trucking liability( instead)?\\??$', verify: 'gone',
    pages: [], after: [], afterActions: [], afterPages: [], unless: [] };
  let h = harness();
  let link = addButton(h, 'Add Non-Trucking Liability instead?');
  link.onclick = () => link.remove();
  let report = await h.kit.fill([ntl], { maxRounds: 3 });
  assert.deepEqual(Array.from(report.actions, (x) => x.id), ['addNtl']);
  assert.ok(!report.blockers.some((b) => /addNtl/.test(b)));
  // The page kept the link (the click was lost in a redraw): not done, and the agent sees it.
  h = harness();
  link = addButton(h, 'Add Non-Trucking Liability instead?');
  link.onclick = () => {};
  report = await h.kit.fill([ntl], { maxRounds: 3 });
  assert.equal(report.actions.length, 0);
  assert.ok(report.blockers.includes('button: addNtl'), Array.from(report.blockers).join(' | '));
  // Codex on PR #22: left on screen but disabled is not gone.
  h = harness();
  link = addButton(h, 'Add Non-Trucking Liability instead?');
  link.onclick = () => { link.disabled = true; };
  report = await h.kit.fill([ntl], { maxRounds: 3 });
  assert.equal(report.actions.length, 0);
  assert.ok(report.blockers.includes('button: addNtl'));
  // NTL added earlier in the quote, then set back to No: a "needs you" item, never a click.
  h = harness();
  const kept = { id: 'kept', kind: 'action', action: 'ntlStillAdded', text: null, label: 'Non-trucking liability', missing: 'remove it yourself',
    path: 'action.ntlStillAdded', name: 'Click ntlStillAdded', pages: [], after: [], afterActions: ['addNtl'], afterPages: [], unless: [] };
  report = await h.kit.fill([kept], { maxRounds: 2 });
  assert.equal(report.noData.length, 0, 'not before NTL was added');
  report = await h.kit.fill([kept], { maxRounds: 2, doneActions: ['addNtl'] });
  assert.deepEqual(Array.from(report.noData, (x) => x.note), ['remove it yourself']);
  // Codex on PR #22: while it's open the later Rates helpers wait; once the page offers Add NTL
  // again (the agent removed it) the item is settled and they run.
  const heldKept = { ...kept, resolvedBy: '^add non-?trucking liability( instead)?\\??$' };
  const billPlan = { id: 'bill', kind: 'action', action: 'billPlan', baseAction: 'billPlan', text: '^view bill plan options$', heldBy: ['ntlStillAdded'],
    pages: [], after: [], afterActions: [], afterPages: [], unless: [] };
  const withBase = { ...heldKept, baseAction: 'ntlStillAdded', heldBy: [] };
  h = harness();
  const bill = addButton(h, 'View bill plan options');
  bill.onclick = () => { bill._clicked = true; };
  report = await h.kit.fill([withBase, billPlan], { maxRounds: 3, doneActions: ['addNtl'] });
  assert.equal(bill._clicked, undefined, 'held while NTL is still on the quote');
  assert.ok(report.blockers.some((b) => /billPlan \(waiting for Non-trucking liability resolved\)/.test(b)), Array.from(report.blockers).join(' | '));
  addButton(h, 'Add Non-Trucking Liability instead?');
  report = await h.kit.fill([withBase, billPlan], { maxRounds: 3, doneActions: ['addNtl'] });
  assert.equal(bill._clicked, true, 'NTL removed: the bill plan runs');
  assert.equal(report.noData.length, 0, 'and the item is settled');
  // Codex on PR #22: Yes, No, removed by hand, Yes again: the link is back, so it's clicked again.
  h = harness();
  link = addButton(h, 'Add Non-Trucking Liability instead?');
  link.onclick = () => link.remove();
  report = await h.kit.fill([ntl], { maxRounds: 3, doneActions: ['addNtl'] });
  assert.deepEqual(Array.from(report.actions, (x) => x.id), ['addNtl'], 're-armed while its link is on the page');
});

// The review of PR #176: a helper's reminder offered Mark done for every helper, and it added the
// helper's base id. On NTL still on the quote (ntlStillAdded) that released the hold on the Rates
// helpers; on a scoped helper (the vehicle tile, `vehicleTile:0`) it marked nothing the fill checks.
// Only a helper that says so (`markable`) can be marked done, by its own id as the fill tracks it.
test('only a markable helper\'s reminder can be marked done, by its scoped id', async () => {
  const kept = { id: 'kept', kind: 'action', action: 'ntlStillAdded', text: null, label: 'Non-trucking liability', missing: 'remove it yourself',
    path: 'action.ntlStillAdded', name: 'Click ntlStillAdded', pages: [], after: [], afterActions: ['addNtl'], afterPages: [], unless: [] };
  let report = await harness().kit.fill([kept], { maxRounds: 2, doneActions: ['addNtl'] });
  assert.deepEqual(Array.from(report.noData, (x) => [x.note, x.action]), [['remove it yourself', null]], 'a hold the page settles: no Mark done');
  const rates = { ...kept, id: 'rates', action: 'ntlRates:0', path: 'action.ntlRates', missing: 'the rest is yours', markable: true };
  report = await harness().kit.fill([rates], { maxRounds: 2, doneActions: ['addNtl'] });
  assert.deepEqual(Array.from(report.noData, (x) => [x.note, x.action]), [['the rest is yours', 'ntlRates:0']]);
});

function coverageActionPlan() {
  return [
    { id: 'limit', selector: '#liab-limit', path: 'coverage.autoLiabLimit', kind: 'text', value: '1M CSL' },
    { id: 'recalc', kind: 'action', action: 'recalculate', text: '^recalculate$', pages: ['CoveragesRates'], after: ['coverage.autoLiabLimit'], afterActions: [], afterPages: [], unless: [], needsRecalculation: true, verify: 'premium' },
    { id: 'bill', kind: 'action', action: 'billPlan', text: '^(view )?bill plan options?$', pages: ['CoveragesRates'], after: [], afterAny: ['coverage.autoLiabLimit'], afterActions: ['recalculate'], afterPages: [], unless: [], needsPremium: true },
  ];
}

function premiumHarness({ recalcResult = 'Total premium: $12,345.67', billDisabled = false } = {}) {
  const h = harness({ progressive: true, search: '?pageName=CoveragesRates' });
  const limit = makeInput({ id: 'liab-limit', ariaLabel: 'Liability limit', value: '1M CSL' });
  h.document.body.append(limit);
  h.document.body.innerText = 'Rates changed **** — please recalculate';
  const recalc = addButton(h, 'Recalculate');
  recalc.onclick = () => { recalc._clicked = true; h.document.body.innerText = recalcResult; };
  let bill;
  if (billDisabled) {
    const wrapper = new FakeNode('div', { className: 'x-btn-disabled' });
    bill = new FakeNode('button', { textContent: 'View bill plan options' });
    wrapper.append(bill);
    h.document.body.append(wrapper);
  } else {
    bill = addButton(h, 'View bill plan options');
  }
  bill.onclick = () => { bill._clicked = true; };
  return { h, recalc, bill };
}

// The maintainer's Rates order (2026-10-23, after two live TX recordings where the bill plan waited on
// Recalculate and Recalculate on the bill plan): with the rates out of date, Recalculate first and
// its new premium, then the bill plan. Listed bill plan first here: the order is the premium's.
test('Rates: Recalculate first when the rates are out of date, then the bill plan once the new premium shows', async () => {
  const plan = () => [
    { id: 'limit', selector: '#liab-limit', path: 'coverage.autoLiabLimit', kind: 'text', value: '1M CSL' },
    { id: 'bill', kind: 'action', action: 'billPlan', text: '^(view )?bill(ing)?( plan)? options?$', pages: ['CoveragesRates'], after: ['coverage.autoLiabLimit'], afterAny: [], afterActions: [], afterPages: [], unless: [], needsPremium: true, waitRequired: true },
    { id: 'recalc', kind: 'action', action: 'recalculate', text: '^recalculate$', pages: ['CoveragesRates'], after: ['coverage.autoLiabLimit'], afterAny: [], afterActions: [], afterPages: [], unless: [], needsRecalculation: true, verify: 'premium', waitRequired: true },
  ];
  const stale = premiumHarness({ recalcResult: 'Total premium amount $12,815.00 per year' });
  const report = await stale.h.kit.fill(plan(), { maxRounds: 6 });
  assert.equal(Array.from(report.actions, (x) => x.id).join(','), 'recalculate,billPlan');
  // The rates already current: no Recalculate, straight to the bill plan.
  const current = premiumHarness();
  current.h.document.body.innerText = 'Total premium amount $12,815.00 per year';
  const direct = await current.h.kit.fill(plan(), { maxRounds: 6 });
  assert.deepEqual([Array.from(direct.actions, (x) => x.id).join(','), current.recalc._clicked ?? false], ['billPlan', false]);
  // A Recalculate that leaves the rates out of date: no bill plan.
  const still = premiumHarness({ recalcResult: 'Rates changed **** — please recalculate' });
  await still.h.kit.fill(plan(), { maxRounds: 6 });
  assert.equal(still.bill._clicked, undefined);
});

// Review of PR #167 (the maintainer, 2026-10-23): back from the bill plan, Recalculate again only if
// it's there (the rates out of date), else straight to Print, Email, Fax. Progressive's own helpers;
// the liability limit isn't re-checked there (the reloaded Rates page failed that check, FL and NJ).
test('back from the bill plan: Recalculate again only when the rates are out of date, then Print', async () => {
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const rates = () => buildPlan(record, progressive).filter((s) => s.kind === 'action' && s.pages.includes('CoveragesRates') && /^(recalculate|billPlan|print)/.test(s.action));
  const back = (stale) => {
    const { h, recalc } = premiumHarness({ recalcResult: 'Total premium amount $12,815.00 per year' });
    // Print, Email, Fax shows in place of Recalculate once the rates are current.
    const out = { h, recalc, print: null };
    const showPrint = () => { out.print = addButton(h, 'Print, Email, Fax'); out.print.onclick = () => { out.print._clicked = true; h.context.location.search = '?pageName=PrintEmailFax'; }; };
    if (stale) {
      const recalculated = recalc.onclick;
      recalc.onclick = () => { recalculated(); showPrint(); };
    } else {
      h.document.body.innerText = 'Total premium amount $12,815.00 per year';
      showPrint();
    }
    return out;
  };
  const options = { maxRounds: 6, doneActions: ['recalculate', 'billPlan'], visitedPages: ['ChangePaymentPlan'] };
  const stale = back(true);
  const report = await stale.h.kit.fill(rates(), options);
  assert.deepEqual([stale.recalc._clicked ?? false, stale.print?._clicked ?? false], [true, true]);
  assert.match(Array.from(report.actions, (x) => x.id).join(','), /^recalculate\w*,print$/);
  const current = back(false);
  await current.h.kit.fill(rates(), options);
  assert.deepEqual([current.recalc._clicked ?? false, current.print._clicked ?? false], [false, true]);
});

// Live recording, 2026-10-23 (Progressive): an automatic fill ran on the payment plan page, the agent
// clicked its Continue, and the same fill read Rates as its next round and clicked Print, Email, Fax
// as the agent did: two presses, 0.2 s apart.
test('a fill whose page the agent moved on stops there, and clicks nothing on the next page', async () => {
  const h = harness({ progressive: true, search: '?pageName=ChangePaymentPlan' });
  const method = makeInput({ id: 'method', ariaLabel: 'Payment method' });
  h.document.body.append(method);
  let print = null;
  // Rates drawn at the same address a moment after the fill's answer, as after the agent's Continue.
  method.addEventListener('change', () => setTimeout(() => {
    h.context.location.search = '?pageName=CoveragesRates';
    method.remove();
    print = addButton(h, 'Print, Email, Fax');
    print.onclick = () => { print._clicked = true; };
  }, 100));
  const report = await h.kit.fill([
    { id: 'method', selector: '#method', path: 'billing.method', kind: 'text', value: 'Automatic payments' },
    { id: 'print', kind: 'action', action: 'print', text: '^print, email, fax$', pages: ['CoveragesRates'], after: [], afterActions: [], afterPages: [], unless: [] },
  ], { maxRounds: 6 });
  assert.ok(print, 'Rates was drawn');
  assert.equal(print._clicked, undefined, 'nothing clicked on the page the agent moved to');
  assert.equal(report.navigatedTo, 'CoveragesRates');
});

// Progressive's buttons are ExtJS's (<a class="x-btn">): one the agent clicks during a fill is their
// move, as GEICO's is (W43-13), and the fill clicks no helper or Continue after it.
test('an ExtJS button the agent clicks during a fill is theirs: the fill clicks nothing after it', async () => {
  const run = async (press) => {
    const h = harness({ progressive: true, search: '?pageName=CoveragesRates' });
    const limit = makeInput({ id: 'limit', ariaLabel: 'Liability limit' });
    const cont = new FakeNode('a', { className: 'x-btn', textContent: 'Continue' });
    h.document.body.append(limit, cont);
    const print = addButton(h, 'Print, Email, Fax');
    print.onclick = () => { print._clicked = true; };
    if (press) limit.addEventListener('change', () => setTimeout(() => cont.dispatchEvent({ type: 'click', target: cont, isTrusted: true, composedPath: () => [cont] }), 50));
    const report = await h.kit.fill([
      { id: 'l', selector: '#limit', path: 'x.limit', kind: 'text', value: '1M CSL' },
      { id: 'print', kind: 'action', action: 'print', text: '^print, email, fax$', pages: ['CoveragesRates'], after: ['x.limit'], afterActions: [], afterPages: [], unless: [] },
    ], { maxRounds: 6 });
    return [print._clicked ?? false, report.agentPressed ?? false];
  };
  assert.deepEqual(await run(true), [false, true], 'the agent pressed: nothing more from the fill');
  assert.deepEqual(await run(false), [true, false], 'no press: the fill clicks its helper');
});

test('bill plans wait for recalculate and a fresh visible premium', async () => {
  const good = premiumHarness();
  const report = await good.h.kit.fill(coverageActionPlan(), { maxRounds: 4 });
  assert.equal(good.recalc._clicked, true);
  assert.equal(good.bill._clicked, true);
  assert.equal(Array.from(report.actions, (x) => x.id).join(','), 'recalculate,billPlan');
  assert.equal(report.halted, false);

  for (const recalcResult of ['Rates changed **** — please recalculate', 'Rates refreshed']) {
    const stale = premiumHarness({ recalcResult });
    const blocked = await stale.h.kit.fill(coverageActionPlan(), { maxRounds: 4 });
    assert.equal(stale.recalc._clicked, true);
    assert.equal(stale.bill._clicked, undefined, `bill plan remains blocked for: ${recalcResult}`);
    assert.equal(blocked.halted, false);
    assert.ok(Array.from(blocked.invalidatedActions).includes('recalculate'));
    assert.ok(blocked.blockers.some((b) => /button/.test(b)), 'the agent sees the button is waiting');
  }

  const disabled = premiumHarness({ billDisabled: true });
  const disabledReport = await disabled.h.kit.fill(coverageActionPlan(), { maxRounds: 4 });
  assert.equal(disabled.recalc._clicked, true);
  assert.equal(disabled.bill._clicked, undefined);
  assert.equal(disabledReport.halted, false);
});

function cargoPlan() {
  return [
    { id: 'cargo-value', q: '216F', field: fieldOf('216F'), path: 'progressive.q216F', kind: 'text', value: '$100000/$1000', section: { id: 'cargo', part: 'limit' } },
    { id: 'done', kind: 'action', action: 'doneCargo', text: '^done with this coverage$', pages: ['CoveragesRates'], after: [], afterAny: ['progressive.q216F'], afterActions: [], afterPages: [], unless: [], verify: { closed: 'cargo', words: 'motor truck cargo[^\n]*(?:\n[^\n]*){0,2}', anyLimit: false } },
  ];
}

test('cargo Done verifies a collapsed retained result and rejects expanded or changed cargo', async () => {
  const accepted = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addExtText(accepted, 'U', '216F', { caption: 'Motor truck cargo limit and deductible', value: '$100000/$1000' });
  const acceptedButton = addButton(accepted, 'Done with this coverage');
  acceptedButton.onclick = () => { acceptedButton._clicked = true; };
  const acceptedReport = await accepted.kit.fill(cargoPlan(), { maxRounds: 5 });
  assert.equal(acceptedButton._clicked, true);
  assert.equal(acceptedReport.halted, false);
  assert.equal(Array.from(acceptedReport.actions, (x) => x.id).join(','), 'doneCargo');

  const expanded = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addExtText(expanded, 'U', '216F', { caption: 'Motor truck cargo limit and deductible', value: '$100000/$1000' });
  addExtText(expanded, 'P', '216A', { caption: 'Cargo commodity', value: 'Consumer Goods' });
  const expandedButton = addButton(expanded, 'Done with this coverage');
  expandedButton.onclick = () => { expandedButton._clicked = true; };
  const expandedReport = await expanded.kit.fill([
    ...cargoPlan(),
    { id: 'commodity', q: '216A', field: fieldOf('216A'), path: 'progressive.q216A', kind: 'text', value: null, ignore: true, section: { id: 'cargo', part: 'section' } },
  ], { maxRounds: 5 });
  assert.equal(expandedButton._clicked, true);
  assert.equal(expandedReport.halted, false);
  assert.equal(Array.from(expandedReport.invalidatedActions).includes('doneCargo'), true);
  assert.equal(Array.from(expandedReport.actions).length, 0);

  const changed = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addExtText(changed, 'U', '216F', { caption: 'Motor truck cargo limit and deductible', value: '$50000/$500' });
  const changedButton = addButton(changed, 'Done with this coverage');
  changedButton.onclick = () => { changedButton._clicked = true; };
  const changedReport = await changed.kit.fill(cargoPlan(), { maxRounds: 5 });
  assert.equal(changedButton._clicked, undefined, 'a retained but different cargo answer cannot unlock Done');
  assert.equal(Array.from(changedReport.actions).length, 0);
  assert.equal(changedReport.halted, false);
  assert.ok(changedReport.blocked.some((b) => b.id === 'doneCargo'));
});

// General liability's Done (TNI 2026-10-20): verified once its section's questions are gone and
// the row keeps the limit; a question still open leaves Done to be tried again.
function glPlan() {
  return [
    { id: 'gl-limit', q: '21D1', field: 'LineInput.GeneralLiabilityLimit', path: 'progressive.q21D1', kind: 'text', value: '$1,000,000/ $2,000,000 Aggregate', section: { id: 'gl', part: 'limit' } },
    { id: 'gl-other', q: '21F3', field: 'GeneralLiabilityInput.GeneralLiabilityTruckOtherBusiness', path: 'progressive.q21F3', kind: 'text', value: null, ignore: true, section: { id: 'gl', part: 'section' } },
    { id: 'done', kind: 'action', action: 'doneGl', text: '^done with this coverage$', pages: ['CoveragesRates'], after: ['progressive.q21D1'], afterAny: [], afterActions: [], afterPages: [], unless: [], verify: { closed: 'gl', words: null, anyLimit: true } },
  ];
}

test('general liability Done verifies a closed section that keeps the limit', async () => {
  const closed = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addExtText(closed, 'U', '2211', { caption: 'General Liability', ref: 'LineInput.GeneralLiabilityLimit', value: '$1,000,000/ $2,000,000 Aggregate' });
  const closedButton = addButton(closed, 'Done with this coverage');
  closedButton.onclick = () => { closedButton._clicked = true; };
  const closedReport = await closed.kit.fill(glPlan(), { maxRounds: 5 });
  assert.equal(closedButton._clicked, true);
  assert.equal(Array.from(closedReport.actions, (x) => x.id).join(','), 'doneGl');
  assert.equal(closedReport.halted, false);

  const open = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addExtText(open, 'U', '225C', { caption: 'General Liability', ref: 'LineInput.GeneralLiabilityLimit', value: '$1,000,000/ $2,000,000 Aggregate' });
  addExtText(open, 'P', '2233', { caption: 'Does the customer operate businesses other than the for hire trucking operations?', ref: 'GeneralLiabilityInput.GeneralLiabilityTruckOtherBusiness', value: 'No' });
  const openButton = addButton(open, 'Done with this coverage');
  openButton.onclick = () => { openButton._clicked = true; };
  const openReport = await open.kit.fill(glPlan(), { maxRounds: 5 });
  assert.equal(openButton._clicked, true);
  assert.ok(Array.from(openReport.invalidatedActions).includes('doneGl'), 'its questions still showing: not done');
  assert.equal(Array.from(openReport.actions).length, 0);

  const empty = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addExtText(empty, 'U', '225C', { caption: 'General Liability', ref: 'LineInput.GeneralLiabilityLimit', value: '' });
  const emptyButton = addButton(empty, 'Done with this coverage');
  emptyButton.onclick = () => { emptyButton._clicked = true; };
  const emptyPlan = glPlan();
  emptyPlan[0].value = null;
  const emptyReport = await empty.kit.fill(emptyPlan, { maxRounds: 5 });
  assert.equal(emptyButton._clicked, undefined, 'Done waits for a limit');
  assert.ok(emptyReport.blocked.some((b) => b.id === 'doneGl'));
});

// Audit 2026-11-07, CARR-05: the kit knows no carrier's sections. Any section a carrier declares
// (here one named "reefer") is checked the same way: its Done counts once its questions are gone.
test('a coverage section by any name: its Done counts only with its questions gone', async () => {
  const reeferPlan = () => glPlan().map((s) => (s.kind === 'action' ? { ...s, verify: { closed: 'reefer', words: null, anyLimit: true } }
    : { ...s, section: { id: 'reefer', part: s.section.part } }));
  const closed = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addExtText(closed, 'U', '2211', { caption: 'General Liability', ref: 'LineInput.GeneralLiabilityLimit', value: '$1,000,000/ $2,000,000 Aggregate' });
  addButton(closed, 'Done with this coverage');
  const closedReport = await closed.kit.fill(reeferPlan(), { maxRounds: 5 });
  assert.equal(Array.from(closedReport.actions, (x) => x.id).join(','), 'doneGl');
  const open = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addExtText(open, 'U', '225C', { caption: 'General Liability', ref: 'LineInput.GeneralLiabilityLimit', value: '$1,000,000/ $2,000,000 Aggregate' });
  addExtText(open, 'P', '2233', { caption: 'Does the customer operate businesses other than the for hire trucking operations?', ref: 'GeneralLiabilityInput.GeneralLiabilityTruckOtherBusiness', value: 'No' });
  addButton(open, 'Done with this coverage');
  const openReport = await open.kit.fill(reeferPlan(), { maxRounds: 5 });
  assert.ok(Array.from(openReport.invalidatedActions).includes('doneGl'), 'its questions still showing: not done');
  assert.equal(Array.from(openReport.actions).length, 0);
});

// Trailer interchange (TNI 2026-10-28): the steps Progressive's plan gives an intake asking for it
// ($50,000, one Dry Van trailer), as the helpers after "+" see them (openInterchange done). Its Done
// is verified as general liability's: the section's questions gone and the row keeping the limit.
function interchangePlan(info = {}) {
  const record = {
    applicant: { name: 'Synthetic Expediter LLC' }, garaging: { state: 'FL' }, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [],
    trailers: [{ type: 'Dry Van' }], trailerInfo: { interchange: true, interchangeLimit: '$50,000', ...info }, priorInsurance: [], coverage: { cargo: false, gl: false }, claims: {},
  };
  return buildPlan(record, progressive, {})
    .filter((s) => s.section?.id === 'interchange' || s.field?.startsWith('NonOwnedTrailerPhysicalDamageInput.') || ['interchangeTile', 'doneInterchange'].includes(s.action))
    .map((s) => (s.kind === 'action' ? { ...s, afterActions: [] } : s));
}
const INTERCHANGE_LIMIT_SAID = '$50k with a $1,000 Deductible';
// The section's lists as the live page drew them (test/fixtures/progressive/interchange: shapes only).
const INTERCHANGE_LAYOUT = JSON.parse(fs.readFileSync(new URL('./fixtures/progressive/interchange/coverages-rates.json', import.meta.url), 'utf8'));
function addInterchangeList(h, q, value = '', { from = ['open', 'closed'] } = {}) {
  const shape = from.flatMap((part) => INTERCHANGE_LAYOUT[part].fields).find((f) => f.q === q);
  const field = addExtText(h, 'c', q, { caption: shape.caption, ref: shape.ref, value, required: shape.req });
  const records = shape.opts.map((label) => ({ get: () => label }));
  Object.assign(field.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records, isLoading: () => false } });
  return field;
}

test('trailer interchange: the tile once the number is in, and Done verified as a closed section that keeps the limit', async () => {
  // The number in, no limit yet: the intake's trailer tile is clicked, marked to confirm.
  const tiles = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addInterchangeList(tiles, '21C0', '1');
  const tile = addButton(tiles, 'Dry Freight Trailer');
  tile.onclick = () => { tile._clicked = true; addInterchangeList(tiles, '21DD', ''); };
  const other = addButton(tiles, 'Flatbed Trailer');
  other.onclick = () => { other._clicked = true; };
  const tilesReport = await tiles.kit.fill(interchangePlan(), { maxRounds: 4 });
  assert.equal(tile._clicked, true);
  assert.equal(other._clicked, undefined);
  assert.ok(Array.from(tilesReport.actions, (x) => x.id).includes('interchangeTile'));
  assert.ok(tilesReport.checks.some((x) => /TNI's default of 1 non-owned trailer, and the Dry Freight Trailer tile/.test(x.note)), 'the number and tile to confirm');

  // Closed: the row's limit (another question id, one data-model name) and Non-Owned Trailer
  // Physical Damage, no section questions: Done verified, and the confirm item stays with the limit.
  const closed = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addInterchangeList(closed, '21B8', INTERCHANGE_LIMIT_SAID);
  addInterchangeList(closed, '21E5', 'Matching Trailer Interchange Limits');
  const closedButton = addButton(closed, 'Done with this coverage');
  closedButton.onclick = () => { closedButton._clicked = true; };
  const closedReport = await closed.kit.fill(interchangePlan(), { maxRounds: 5 });
  assert.equal(closedButton._clicked, true);
  assert.ok(Array.from(closedReport.actions, (x) => x.id).includes('doneInterchange'));
  assert.ok(!Array.from(closedReport.invalidatedActions).includes('doneInterchange'));
  assert.ok(closedReport.checks.some((x) => /Confirm them with the client/.test(x.note)), 'the confirm item stays with the limit in the row');

  // Still open (the number still showing): clicked, but not done.
  const open = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addInterchangeList(open, '21C0', '1');
  addInterchangeList(open, '21DD', INTERCHANGE_LIMIT_SAID);
  addInterchangeList(open, '21E5', 'Matching Trailer Interchange Limits');
  const openButton = addButton(open, 'Done with this coverage');
  openButton.onclick = () => { openButton._clicked = true; };
  const openReport = await open.kit.fill(interchangePlan(), { maxRounds: 5 });
  assert.equal(openButton._clicked, true);
  assert.ok(Array.from(openReport.invalidatedActions).includes('doneInterchange'), 'its questions still showing: not done');
  assert.ok(!Array.from(openReport.actions, (x) => x.id).includes('doneInterchange'));

  // No limit the fill can give (none on the intake) and none picked: Done waits for the agent's.
  const empty = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addInterchangeList(empty, '21DD', '');
  addInterchangeList(empty, '21E5', 'Matching Trailer Interchange Limits');
  const emptyButton = addButton(empty, 'Done with this coverage');
  emptyButton.onclick = () => { emptyButton._clicked = true; };
  const emptyReport = await empty.kit.fill(interchangePlan({ interchangeLimit: null }), { maxRounds: 5 });
  assert.equal(emptyButton._clicked, undefined, 'Done waits for a limit');
  assert.ok(emptyReport.blocked.some((b) => b.id === 'doneInterchange'));
  assert.ok(emptyReport.noData.some((x) => /without a limit: choose it yourself/.test(x.note)));
});

// A second FL run (2026-10-28): Non-Owned Trailer Physical Damage added by its own "+", under other
// question ids (21EB, 2207): its own number of non-owned trailers, the intake's trailer tile, and a
// limit list in full dollars with no "Matching Trailer Interchange Limits": the interchange limit
// with the $1,000 deductible, in that wording.
// The shared closed-section check (a carrier's `sections`, PR #213): trailer interchange already added and
// closed on the page (by the agent or an earlier fill), no Done showing: its Done counts as done.
test('trailer interchange closed on the page: doneInterchange is done unclicked', async () => {
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addInterchangeList(h, '21B8', '$50k with a $1,000 Deductible');
  addInterchangeList(h, '21E5', 'Matching Trailer Interchange Limits');
  const report = await h.kit.fill(interchangePlan(), { maxRounds: 3 });
  assert.ok(report.actions.some((x) => x.id === 'doneInterchange' && x.alreadyShown && x.text === 'closed on the page'), JSON.stringify(report.actions));
  // Still open (its number on screen): not done.
  const open = harness({ ext: true, search: '?pageName=CoveragesRates' });
  addInterchangeList(open, '21C0', '1');
  addInterchangeList(open, '21DD', '$50k with a $1,000 Deductible');
  const openReport = await open.kit.fill(interchangePlan(), { maxRounds: 3 });
  assert.ok(!openReport.actions.some((x) => x.id === 'doneInterchange'));
});

test('non-owned trailer physical damage under other ids: the number, the tile, and the matching full-dollar limit', async () => {
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const count = addInterchangeList(h, '21EB', '', { from: ['nonOwnedAlone'] });
  // The limit shows once a tile is picked, as live.
  let limit = null;
  const tile = addButton(h, 'Dry Freight Trailer');
  tile.onclick = () => { tile._clicked = true; tile.remove?.(); limit = addInterchangeList(h, '2207', 'Not selected', { from: ['nonOwnedAlone'] }); };
  const report = await h.kit.fill(interchangePlan(), { maxRounds: 5, overwrite: true });
  assert.equal(count.cmp.getValue(), '1');
  assert.equal(limit?.cmp.getValue(), '$50,000 with a $1,000 Deductible');
  assert.equal(tile._clicked, true);
  assert.ok(report.checks.some((x) => /TNI's default of 1 non-owned trailer/.test(x.note)), 'the number and tile to confirm');
});

// FL live run, 2026-10-28: with general liability asked for, the fill never clicked the "+" in its
// row (the agent did), and every fill on Rates ended where it looked for that "+": its words were
// /^+$/, which doesn't compile. Each coverage row has a "+" (an <a role=button>); GL's is clicked.
test('general liability on the intake: the fill clicks the "+" in its row, not cargo\'s', async () => {
  const record = { applicant: { name: 'Sample Test LLC' }, garaging: {}, operations: {}, drivers: [], vehicles: [], trailers: [], priorInsurance: [], claims: {},
    coverage: { gl: true, glLimit: '$1M/$2M', cargo: false } };
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const clicks = [];
  for (const coverage of ['Motor Truck Cargo', 'General Liability']) {
    const row = new FakeNode('div');
    const plus = new FakeNode('a', { attrs: { role: 'button' } });
    plus.append(new FakeNode('span', { textContent: '+' }));
    plus.onclick = () => {
      clicks.push(coverage);
      h.document.body.append(radioGroup('Does the customer earn 100% of his or her income from for hire trucking operations?',
        ...['Yes', 'No'].map((v) => makeInput({ name: 'glIncome', type: 'radio', value: v, attrs: { fieldref: 'GeneralLiabilityInput.GeneralLiabilityTruckIncome' } }))));
    };
    row.append(new FakeNode('div', { textContent: coverage }), plus);
    h.document.body.append(row);
  }
  const steps = buildPlan(record, progressive).filter((s) => s.kind === 'action' && s.action === 'openGl');
  assert.equal(steps.length, 1);
  const report = await h.kit.fill(steps, { maxRounds: 4 });
  assert.deepEqual(clicks, ['General Liability']);
  assert.deepEqual(Array.from(report.actions, (x) => x.id), ['openGl']);
});

// The maintainer, 2026-10-28 (same FL run): the agent closed Motor Truck Cargo by hand, so the
// fill had no doneCargo of its own, and GL's "+" waited for it. Cargo closed on the page (its row
// keeps the limit, its section's questions gone, no Done showing) is cargo done: GL's "+" is pressed.
test('cargo closed by the agent: cargo counts as done and the fill clicks general liability\'s "+"', async () => {
  const record = { applicant: { name: 'Sample Test LLC' }, garaging: {}, operations: {}, drivers: [], vehicles: [], trailers: [], priorInsurance: [], claims: {},
    coverage: { cargo: true, cargoLimit: '100000', cargoDeductible: '1000', gl: true, glLimit: '$1M/$2M' } };
  const plan = buildPlan(record, progressive);
  const run = async ({ open = false, value = '$100000/$1000' } = {}) => {
    const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
    const clicks = [];
    const limit = addExtText(h, 'U', '2150', { caption: 'Motor Trucking Cargo', ref: 'LineInput.MotorTruckingCargoLimit', value });
    const options = ['Not selected', '$100000/$1000'].map((label) => ({ get: () => label }));
    Object.assign(limit.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => options } });
    if (open) {
      const category = addExtText(h, 'P', '216A', { caption: 'Commodity Type:', ref: 'MTCargoCommodityCategories.MTCargolistOfCommodityCategories', value: 'Consumer Goods' });
      Object.assign(category.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => [{ get: () => 'Consumer Goods' }] } });
    }
    const row = new FakeNode('div');
    const plus = new FakeNode('a', { attrs: { role: 'button' } });
    plus.append(new FakeNode('span', { textContent: '+' }));
    plus.onclick = () => {
      clicks.push('General Liability');
      h.document.body.append(radioGroup('Does the customer earn 100% of his or her income from for hire trucking operations?',
        ...['Yes', 'No'].map((v) => makeInput({ name: 'glIncome', type: 'radio', value: v, attrs: { fieldref: 'GeneralLiabilityInput.GeneralLiabilityTruckIncome' } }))));
    };
    row.append(new FakeNode('div', { textContent: 'General Liability' }), plus);
    h.document.body.append(row);
    const report = await h.kit.fill(plan, { maxRounds: 5, doneActions: [] });
    return { clicks, report };
  };
  let { clicks, report } = await run();
  assert.deepEqual(clicks, ['General Liability'], JSON.stringify(report.blocked));
  assert.ok(report.actions.some((x) => x.id === 'doneCargo' && x.alreadyShown));
  assert.ok(report.actions.some((x) => x.id === 'openGl' && !x.alreadyShown));
  // Cargo's section still open: GL's "+" still waits.
  ({ clicks } = await run({ open: true }));
  assert.deepEqual(clicks, []);
  // Cargo not added: the limit this fill puts in the row adds it, and its section is yet to come.
  ({ clicks, report } = await run({ value: '' }));
  assert.ok(report.filled.some((x) => x.q === '2150'), JSON.stringify(report.filled));
  assert.deepEqual(clicks, []);
});

// One check for every coverage section (sectionClosedOn): general liability closed on the page, by
// the agent, is GL's Done done too; open, or a limit this fill put in, is not.
test('general liability closed by the agent: its Done counts as done, by the same section check', async () => {
  const record = { applicant: { name: 'Sample Test LLC' }, garaging: {}, operations: {}, drivers: [], vehicles: [], trailers: [], priorInsurance: [], claims: {},
    coverage: { cargo: false, gl: true, glLimit: '$1M/$2M' } };
  const plan = buildPlan(record, progressive);
  const intakeLimit = plan.find((s) => s.field === 'LineInput.GeneralLiabilityLimit').value;
  const run = async ({ open = false, value = intakeLimit } = {}) => {
    const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
    const limit = addExtText(h, 'U', '225C', { caption: 'General Liability', ref: 'LineInput.GeneralLiabilityLimit', value });
    const options = ['Not selected', intakeLimit].map((label) => ({ get: () => label }));
    Object.assign(limit.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => options } });
    if (open) {
      const question = 'Does the customer operate businesses other than the for hire trucking operations?';
      h.document.body.append(radioGroup(question, ...['Yes', 'No'].map((answer) => makeInput({ id: `f_P${'A'.repeat(32)}2233_1_1_${answer}`, name: 'string_2233', type: 'radio', value: answer,
        attrs: { fieldref: 'GeneralLiabilityInput.GeneralLiabilityTruckOtherBusiness' } }))));
    }
    const report = await h.kit.fill(plan, { maxRounds: 3, doneActions: [] });
    if (open) assert.ok(report.filled.some((x) => x.path === 'progressive.q21F3'), 'the open section\'s question is found');
    return report;
  };
  const doneHere = (report) => report.actions.some((x) => x.id === 'doneGl' && x.alreadyShown);
  assert.ok(doneHere(await run()));
  assert.ok(!doneHere(await run({ open: true })));
  const filled = await run({ value: '' });
  assert.ok(filled.filled.some((x) => x.path === 'progressive.q21D1'), JSON.stringify(filled.filled));
  assert.ok(!doneHere(filled));
});

test('trusted agent gesture plus input protects the edit and reports no filled answer', async () => {
  const h = harness();
  const edit = makeInput({ id: 'agent-edit', ariaLabel: 'Agent corrected value' });
  const later = makeInput({ id: 'later', ariaLabel: 'Later value' });
  h.document.body.append(edit, later);
  let injected = false;
  h.document._onAddEvent = (type) => {
    if (type !== 'input' || injected) return;
    injected = true;
    edit.dispatchEvent({ type: 'pointerdown', target: edit, isTrusted: true });
    edit.value = 'agent value';
    edit.dispatchEvent({ type: 'input', target: edit, isTrusted: true });
  };
  const report = await h.kit.fill([
    { id: 'edit-step', selector: '#agent-edit', path: 'agent.edit', kind: 'text', value: 'intake value' },
    { id: 'later-step', selector: '#later', path: 'later', kind: 'text', value: 'should not fill' },
  ], { maxRounds: 4 });
  assert.equal(edit.value, 'agent value');
  assert.equal(later.value, '');
  assert.equal(report.halted, true);
  assert.equal(Array.from(report.protectedKeys).includes('agent-edit'), true);
  assert.equal(report.filled.length, 0);
});

// Codex review on b62188f: the kit's own click on a radio or checkbox fires trusted input/change
// in Chromium. An agent gesture elsewhere just before it is not an edit of that question.
test('during a fill, a trusted change counts as an agent edit only when the gesture was on that control or its label', async () => {
  const run = async (gesture) => {
    const h = harness();
    const notes = makeInput({ id: 'notes', ariaLabel: 'Notes' });
    const box = makeInput({ id: 'cb', type: 'checkbox', ariaLabel: 'Hauls hazmat' });
    const label = new FakeNode('label', { textContent: 'Hauls hazmat', attrs: { for: 'cb' } });
    // The notes come after the checkbox on the page: answered after it, unless its change halted the fill.
    h.document.body.append(label, box, notes);
    box.addEventListener('click', () => {
      gesture({ notes, label, box }).dispatchEvent({ type: 'pointerdown', isTrusted: true });
      box.dispatchEvent({ type: 'change', target: box, isTrusted: true });
    });
    const report = await h.kit.fill([
      { id: 'cb-step', selector: '#cb', path: 'hazmat', kind: 'checkbox', value: true },
      { id: 'notes-step', selector: '#notes', path: 'notes', kind: 'text', value: 'from the intake' },
    ], { maxRounds: 4 });
    return { report, box, notes };
  };
  const elsewhere = await run(({ notes }) => notes);
  assert.equal(elsewhere.report.halted, false, 'a gesture on another field does not halt the fill');
  assert.deepEqual([...elsewhere.report.protectedKeys], []);
  assert.equal(elsewhere.box.checked, true);
  assert.equal(elsewhere.notes.value, 'from the intake');
  const onLabel = await run(({ label }) => label);
  assert.equal(onLabel.report.halted, true, 'a gesture on the checkbox\'s label then a change on it is the agent\'s');
  assert.equal([...onLabel.report.protectedKeys].length, 1);
  assert.equal(onLabel.notes.value, '');
});

test('portal-invalid retained answers are flagged and keep helpers waiting', async () => {
  const h = harness();
  const invalid = makeInput({ id: 'invalid', ariaLabel: 'Retained portal answer', value: 'retained', attrs: { 'aria-invalid': 'true' } });
  h.document.body.append(invalid);
  const helper = addButton(h, 'Lookup VIN');
  helper.onclick = () => { helper._clicked = true; };
  const report = await h.kit.fill([
    { id: 'invalid-step', selector: '#invalid', path: 'vehicle.answer', kind: 'text', value: 'retained' },
    { id: 'helper', kind: 'action', action: 'lookupVin', text: 'Lookup VIN', pages: [], after: ['vehicle.answer'], afterActions: [], afterPages: [], unless: [] },
  ], { maxRounds: 3 });
  assert.equal(report.halted, false);
  assert.equal(helper._clicked, undefined);
  assert.ok(report.failed.some((x) => /invalid/i.test(x.reason)));
});

test('non-int numeric choices do not round a requested amount to a larger option', async () => {
  const h = harness();
  const amount = new SelectNode([
    { text: '$2,000', value: '2000' },
    { text: '$10,000', value: '10000' },
  ], { id: 'amount', ariaLabel: 'Requested deductible' });
  h.document.body.append(amount);
  const report = await h.kit.fill([
    { id: 'amount-step', selector: '#amount', path: 'coverage.amount', kind: 'choice', value: 1000 },
  ], { maxRounds: 1 });
  assert.equal(amount.value, '');
  assert.equal(report.halted, false);
  assert.equal(report.filled.length, 0);
  assert.ok(report.failed.some((x) => x.path === 'coverage.amount'));
});

test('integer radius values still choose a covering band', async () => {
  const h = harness();
  const radius = new SelectNode([
    { text: '500 miles', value: '500' },
    { text: 'More than 500 miles', value: '501' },
  ], { id: 'radius', ariaLabel: 'Farthest distance' });
  h.document.body.append(radius);
  const report = await h.kit.fill([
    { id: 'radius-step', selector: '#radius', path: 'operations.radius', kind: 'int', value: 501 },
  ], { maxRounds: 4 });
  assert.equal(radius.value, '501');
  assert.equal(report.filled.length, 1);
  assert.equal(report.halted, false);
});

test('decoded vehicle values are verified without overwriting a mismatch', async () => {
  const h = harness();
  const make = makeInput({ id: 'make', ariaLabel: 'Make', value: 'Different make' });
  h.document.body.append(make);
  const report = await h.kit.fill([
    { id: 'make-step', selector: '#make', path: 'vehicles[0].make', kind: 'text', value: 'Expected make', verifyOnly: true },
  ]);
  assert.equal(make.value, 'Different make');
  assert.equal(report.halted, false);
  assert.equal(report.filled.length, 0);
  assert.ok(report.failed.some((x) => /differs/.test(x.reason)));
});

test('roadside chooses the first Selected option and preserves an existing selected variant', async () => {
  for (const current of ['', 'second']) {
    const h = harness();
    const roadside = new SelectNode([
      { text: 'Not selected', value: 'none' },
      { text: 'Selected with $100 deductible', value: 'first' },
      { text: 'Selected with $0 deductible', value: 'second' },
    ], { id: 'roadside', ariaLabel: 'Roadside' });
    roadside.value = current;
    h.document.body.append(roadside);
    const report = await h.kit.fill([
      { id: 'roadside-step', selector: '#roadside', path: 'coverage.roadside', kind: 'selected-option', value: 'Selected' },
    ], { replaceChoices: true });
    assert.equal(roadside.value, current || 'first');
    assert.equal(report.halted, false);
  }
});

test('Print/Send cannot send email even when the delivery checkbox is otherwise ignored', async () => {
  const h = harness();
  const email = makeInput({ id: 'email', type: 'checkbox', ariaLabel: 'Email', checked: true });
  h.document.body.append(email);
  const button = addButton(h, 'Print/Send');
  button.onclick = () => { button._clicked = true; };
  const report = await h.kit.fill([
    { id: 'email-step', selector: '#email', path: 'delivery.email', kind: 'bool', ignore: true },
    { id: 'print', kind: 'action', action: 'printSend', text: '^print/send$', pages: [], after: [], afterActions: [], afterPages: [], unless: [] },
  ]);
  assert.equal(button._clicked, undefined);
  assert.equal(report.halted, false);
  assert.ok(report.blocked.some((b) => b.id === 'printSend' && /email|fax/i.test(b.why)));
});


test('standard business and home ZIP/City controls sharing an intake path remain recognized', async () => {
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  // As the page lays them out: the business address, then the owner's home address.
  addExtText(h, 'P', '27E', { caption: 'Street Address' });
  const business = [addExtText(h, 'P', '284', { caption: 'Zip Code', required: true }), addExtText(h, 'P', '286', { caption: 'City', required: true })];
  addExtText(h, 'U', '2A9', { caption: 'Home Address' });
  const home = [addExtText(h, 'U', '2AE', { caption: 'ZIP Code', required: true }), addExtText(h, 'U', '2B0', { caption: 'City', required: true })];
  const controls = [...home, ...business];
  const record = {
    applicant: { name: 'Example LLC', owner1: 'Test Owner' },
    garaging: { street: '1 Example St', city: 'Example City', zip: '21000' },
    operations: { businessClass: 'Expediter' },
    drivers: [], vehicles: [], trailers: [], priorInsurance: [],
    coverage: { cargo: false, gl: false }, claims: {},
  };
  const report = await h.kit.fill(buildPlan(record, progressive), {});
  assert.equal(report.halted, false);
  assert.equal(report.unknown.length, 0);
  assert.equal(report.filled.filter((x) => /zip|city/i.test(x.name)).length, 4);
  assert.deepEqual(controls.map(({ input }) => input.value), ['21000', 'Example City', '21000', 'Example City']);
});

// Codex on PR #43: the business ZIP/City are found by their data-model names even when the Street
// Address box isn't drawn (an address suggestion collapsed it); the anchor only tells texts apart.
test('business ZIP/City found by name need no Street Address anchor', async () => {
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const business = [addExtText(h, 'P', '284', { caption: 'Zip Code', required: true }), addExtText(h, 'P', '286', { caption: 'City', required: true })];
  const record = { applicant: {}, garaging: { street: '1 Example St', city: 'Example City', zip: '21000' }, operations: {}, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive).filter((s) => ['284', '286'].includes(s.q)), {});
  assert.equal(report.unknown.length, 0);
  assert.deepEqual(business.map(({ input }) => input.value), ['21000', 'Example City']);
});

test('blank optional address detail and blank DOT do not stop standard business-page filling', async () => {
  for (const unit of [null, 'Suite 4']) {
    const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
    const detail = makeInput({ id: 'address-detail', ariaLabel: 'Apt, Building, Floor, Suite, etc.' });
    const street = makeInput({ id: `f_U${'A'.repeat(32)}27E_1_1`, ariaLabel: 'Street address', attrs: { fieldref: 'PrimaryBusinessAddressOutputNonShredded.StreetAddressDup' } });
    const name = makeInput({ id: `f_U${'A'.repeat(32)}230_1_1`, ariaLabel: 'Business name', attrs: { fieldref: 'AccountInput.BusinessName' } });
    const dotNumber = makeInput({ id: `f_U${'A'.repeat(32)}1F3_1_1`, ariaLabel: 'USDOT Number associated with the customer\'s business:', attrs: { fieldref: 'USDOTInput.NumberCollection' } });
    const dot = new SelectNode([
      { text: 'Yes - the customer has a USDOT number', value: 'yes' },
      { text: 'Not Yet - but the customer has applied/will apply for a USDOT number within 60 days', value: 'pending' },
      { text: 'No - and the customer will not have a USDOT number', value: 'no' },
    ], { id: `f_U${'A'.repeat(32)}1ED_1_1`, ariaLabel: 'Does the customer have a USDOT Number?', attrs: { fieldref: 'USDOTInput.Question' } });
    h.document.body.append(detail, street, dot, name, dotNumber);
    const record = {
      // The intake says no USDOT number is coming (a blank 60-day answer would leave the question to the agent).
      applicant: { name: 'Example LLC', dot: null, mcDotWithin60Days: false, owner1: 'Test Owner' },
      garaging: { street: '1 Example St', city: 'Example City', zip: '21000', unit },
      operations: { businessClass: 'Expediter' },
      drivers: [], vehicles: [], trailers: [], priorInsurance: [],
      coverage: { cargo: false, gl: false }, claims: {},
    };
    const report = await h.kit.fill(buildPlan(record, progressive), {});
    assert.equal(report.halted, false);
    assert.equal(report.noData.length, 0);
    assert.equal(detail.value, unit ?? '');
    // No suggestion list on this page: the street alone goes back in, flagged for the agent.
    assert.equal(street.value, '1 Example St');
    assert.ok(report.failed.some((x) => /no address suggestion/.test(x.reason)));
    assert.equal(dot.value, 'no');
    assert.equal(name.value, 'Example LLC');
    assert.equal(dotNumber.value, '');
  }
});

test('For Hire Trucking collapses to a verified summary and the revealed trucker dropdown fills', async () => {
  for (const summary of ['For Hire Trucking', 'Other For-Hire Trucking', '']) {
    const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
    const trucker = new SelectNode([
      { text: 'Other For-Hire Trucking', value: 'other' },
      { text: 'Household Goods Mover', value: 'household' },
    ], { id: `f_U${'A'.repeat(32)}267_1_1`, ariaLabel: 'Type of Trucker', attrs: { fieldref: 'AccountInput.SpecificTruckHaulContractType' } });
    const record = {
      applicant: { name: 'Example LLC', owner1: 'Test Owner' },
      garaging: { street: '1 Example St', city: 'Example City', zip: '21000', unit: null },
      operations: { businessClass: 'Expediter' },
      drivers: [], vehicles: [], trailers: [], priorInsurance: [],
      coverage: { cargo: false, gl: false }, claims: {},
    };
    const business = addExtText(h, 'U', '239', {
      caption: 'Business Type',
      onSet: () => {
        h.document.body.replaceChild(trucker, business.input);
        h.document.body.innerText = `Business\n${summary}\nType of Trucker`;
      },
    });
    const option = { get: (key) => key === 'label' ? 'For Hire Trucking' : 'for-hire' };
    Object.assign(business.cmp, {
      displayField: 'label', valueField: 'id', store: { getRange: () => [option] },
      getRawValue() { return this._value ? 'For Hire Trucking' : ''; },
    });
    const report = await h.kit.fill(buildPlan(record, progressive));
    assert.equal(report.halted, false);
    assert.equal(trucker.value, 'other', 'the revealed dropdown fills either way');
    assert.equal(report.filled.length, summary === 'For Hire Trucking' ? 2 : 1);
    assert.equal(report.failed.length, summary === 'For Hire Trucking' ? 0 : 1, 'a summary that does not match is reported');
  }
});

test('home address takes the first offered option with or without DOT and collapses manual boxes', async () => {
  for (const hasDot of [false, true]) {
    const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
    const record = {
      applicant: { name: 'Example LLC', dot: hasDot ? '1234567' : null, owner1: 'Test Owner' },
      garaging: { street: '10 Test Road', city: 'Example City', zip: '21000', unit: null },
      operations: { businessClass: 'Expediter' },
      drivers: [], vehicles: [], trailers: [], priorInsurance: [],
      coverage: { cargo: false, gl: false }, claims: {},
    };
    const home = { fieldref: refOf('2A5') };
    const manual = makeInput({ id: 'manual-home', name: 'home_2A5', type: 'radio', value: 'Enter a different address', checked: true, attrs: home });
    const primary = makeInput({ id: `f_U${'A'.repeat(32)}2A5_1_1`, name: 'home_2A5', type: 'radio', value: '10 Test Road Example City MD 21000 (Primary Business Address)', attrs: home });
    const usdot = makeInput({ id: 'usdot-home', name: 'home_2A5', type: 'radio', value: '20 Registered Road Example City MD 21000 (USDOT address)', attrs: home });
    const street = makeInput({ id: `f_U${'A'.repeat(32)}2AA_1_1`, ariaLabel: 'Business Owner Home Address Input Non Shredded Address For PB Address' });
    const zip = makeInput({ id: `f_U${'A'.repeat(32)}2AE_1_1`, ariaLabel: 'ZIP Code' });
    const city = makeInput({ id: `f_U${'A'.repeat(32)}2B0_1_1`, ariaLabel: 'City' });
    h.document.body.append(radioGroup('Home Address', ...(hasDot ? [usdot] : []), primary, manual), street, zip, city);
    primary.onclick = () => {
      h.document.body.children = h.document.body.children.filter((node) => ![street, zip, city].includes(node));
    };
    const report = await h.kit.fill(buildPlan(record, progressive), { replaceChoices: true });
    assert.equal(report.halted, false);
    // The first option on the page, whatever it says.
    assert.equal((hasDot ? usdot : primary).checked, true);
    assert.equal((hasDot ? primary : usdot).checked, false);
    assert.equal(manual.checked, false);
    if (!hasDot) assert.equal(street.value, '', 'manual boxes must not be filled before selecting the offered address');
  }
});

test('home address retains manual entry when no address suggestion is offered', async () => {
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const manual = makeInput({ id: `f_U${'A'.repeat(32)}2A5_1_1`, name: 'home_2A5', type: 'radio', value: 'Enter a different address', checked: true, attrs: { fieldref: 'BusinessOwnerHomeAddressInputNonShredded.AddressOptionsForPrimaryBsnsAdrs' } });
  h.document.body.append(radioGroup('Home Address', manual));
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive), { replaceChoices: true });
  assert.equal(report.halted, false);
  assert.equal(manual.checked, true);
  assert.equal(report.filled.length, 0);
});

test('home address uses offered USDOT address when Primary Business Address is absent', async () => {
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const offered = makeInput({ id: `f_U${'A'.repeat(32)}2A5_1_1`, name: 'home_2A5', type: 'radio', value: '10 Test Road Example City MD 21000 (USDOT address)', attrs: { fieldref: 'BusinessOwnerHomeAddressInputNonShredded.AddressOptionsForPrimaryBsnsAdrs' } });
  const manual = makeInput({ id: 'manual-home', name: 'home_2A5', type: 'radio', value: 'Enter a different address', checked: true });
  h.document.body.append(radioGroup('Home Address', offered, manual));
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive), { replaceChoices: true });
  assert.equal(report.halted, false);
  assert.equal(offered.checked, true);
  assert.equal(manual.checked, false);
});

// KY live run, 2026-10-28: the generic street label rule caught this radio, found no option equal
// to the intake's street (Progressive abbreviates "Circle" to "Cir") and left it to the agent. TNI's
// home-address standard: the first option offered.
test('More about the business: Primary Business Address takes the first offered option, not the intake street', async () => {
  const h = harness({ progressive: true, search: '?pageName=MoreAboutBusiness' });
  const record = {
    applicant: { name: 'Example LLC', dot: null, owner1: 'Test Owner' },
    garaging: { street: '1234 Example Circle', city: 'Example City', zip: '40000', state: 'KY', unit: null },
    operations: { businessClass: 'Expediter' },
    drivers: [], vehicles: [], trailers: [], priorInsurance: [],
    coverage: { cargo: false, gl: false }, claims: {},
  };
  const attrs = { fieldref: 'PrimaryBusinessAddressInputNonShredded.AddressOptions' };
  const offered = makeInput({ id: `f_P${'A'.repeat(32)}58_8_1_0`, name: 'string_58', type: 'radio', value: '1234 Example Cir Example City KY 40000', attrs });
  const manual = makeInput({ id: `f_P${'A'.repeat(32)}58_8_1_1`, name: 'string_58', type: 'radio', value: 'Enter a different address', attrs });
  h.document.body.append(radioGroup('Primary Business Address', offered, manual));
  const report = await h.kit.fill(buildPlan(record, progressive));
  assert.equal(report.halted, false);
  assert.equal(offered.checked, true);
  assert.equal(manual.checked, false);
  assert.equal(report.failed.length, 0, 'the street rule no longer tries to match the intake street');
});

// TNI, 2026-10-28: Verify Address after the Primary Business Address pick, once; never with "Enter a
// different address", and not on a page that already says the address was verified.
const VERIFIED = 'PrimaryBusinessAddressOutputNonShredded.VerifyAddressSuccessMessage';
function primaryAddressPage({ offered = true, verified = false } = {}) {
  const h = harness({ progressive: true, search: '?pageName=MoreAboutBusiness' });
  const attrs = { fieldref: 'PrimaryBusinessAddressInputNonShredded.AddressOptions' };
  const radios = [
    ...(offered ? [makeInput({ id: `f_P${'A'.repeat(32)}58_8_1_0`, name: 'string_58', type: 'radio', value: '1234 Example Cir Example City KY 40000', checked: verified, attrs })] : []),
    makeInput({ id: `f_P${'A'.repeat(32)}58_8_1_1`, name: 'string_58', type: 'radio', value: 'Enter a different address', checked: !offered, attrs }),
  ];
  h.document.body.append(radioGroup('Primary Business Address', ...radios));
  const message = () => new FakeNode('div', { attrs: { fieldref: VERIFIED } });
  if (verified) h.document.body.append(message());
  const button = addButton(h, 'Verify Address');
  button.clicks = 0;
  button.onclick = () => {
    button.clicks++;
    h.document.body.append(message());
  };
  const record = { applicant: {}, garaging: { street: '1234 Example Circle' }, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, progressive).filter((s) => s.q === '58' || s.action === 'verifyAddress');
  return { h, radios, button, plan };
}

test('More about the business: Verify Address is pressed once after the first address is picked', async () => {
  const { h, radios, button, plan } = primaryAddressPage();
  assert.equal(plan.length, 2, 'the real plan has the address choice and its Verify Address');
  let report = await h.kit.fill(plan, { maxRounds: 8 });
  assert.equal(radios[0].checked, true);
  assert.equal(button.clicks, 1);
  assert.deepEqual(Array.from(report.actions, (a) => a.id), ['verifyAddress']);
  report = await h.kit.fill(plan, { maxRounds: 8 });
  assert.equal(button.clicks, 1, 'the page says verified: not pressed again');
});

test('More about the business: Verify Address is not pressed on a verified page or with "Enter a different address"', async () => {
  const verified = primaryAddressPage({ verified: true });
  await verified.h.kit.fill(verified.plan, { maxRounds: 8 });
  assert.equal(verified.radios[0].checked, true, 'the verified address stays');
  assert.equal(verified.button.clicks, 0, 'verified before Fill');
  const manual = primaryAddressPage({ offered: false });
  await manual.h.kit.fill(manual.plan, { maxRounds: 8 });
  assert.equal(manual.radios[0].checked, true);
  assert.equal(manual.button.clicks, 0, 'the address boxes are the agent\'s');
});

// Review of #218: "Enter a different address" listed first is no address to pick (nothing fills its
// boxes): left to the agent with a note, and Verify Address waits for them.
test('More about the business: a first option of "Enter a different address" is the agent\'s, with a note', async () => {
  const h = harness({ progressive: true, search: '?pageName=MoreAboutBusiness' });
  const attrs = { fieldref: 'PrimaryBusinessAddressInputNonShredded.AddressOptions' };
  const manual = makeInput({ id: `f_P${'A'.repeat(32)}58_8_1_0`, name: 'string_58', type: 'radio', value: 'Enter a different address', attrs });
  const offered = makeInput({ id: `f_P${'A'.repeat(32)}58_8_1_1`, name: 'string_58', type: 'radio', value: '1234 Example Cir Example City KY 40000', attrs });
  h.document.body.append(radioGroup('Primary Business Address', manual, offered));
  const button = addButton(h, 'Verify Address');
  let clicks = 0;
  button.onclick = () => clicks++;
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, progressive).filter((s) => s.q === '58' || s.action === 'verifyAddress');
  const report = await h.kit.fill(plan, { maxRounds: 8 });
  assert.equal(manual.checked, false);
  assert.equal(offered.checked, false, 'not the second option either: the first is the standard');
  assert.equal(report.filled.length, 0);
  assert.equal(report.failed.length, 0);
  assert.match(report.noData.map((x) => x.note).join(' '), /enter it yourself/);
  assert.equal(clicks, 0);
});

// REC-14 (audit 2026-11-07): an AI apply in a recording read as "a fill started", with no answers.
test('answer() asked with trace says what it does, and by whom; without it, nothing', async () => {
  const h = harness();
  h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
  const said = [];
  const seen = new Set();
  h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
  const commodity = new SelectNode([{ text: 'Select one', value: '' }, { text: 'Consumer Goods', value: 'cg' }], { id: 'commodity', ariaLabel: 'Commodity category' });
  h.document.body.append(commodity);
  const item = (await h.kit.fill([], { maxRounds: 1 })).unknown.find((x) => x.label === 'Commodity category');
  await h.kit.answer([{ key: item.key, label: item.label, value: 'Consumer Goods' }]);
  assert.deepEqual(said, [], 'no recording: nothing said');
  commodity.value = '';
  await h.kit.answer([{ key: item.key, label: item.label, value: 'Consumer Goods' }], null, undefined, { trace: true });
  assert.deepEqual(said.filter((x) => x.what !== 'wait').map((x) => [x.what, x.on ?? null, x.source, x.ok ?? null]),
    [['run', true, 'ai', null], ['answer', null, 'ai', true], ['run', false, 'ai', null]]);
  assert.deepEqual(said.filter((x) => x.what === 'wait').map((x) => x.why), ['answer']);
  assert.equal(said.find((x) => x.what === 'answer').field.label, 'Commodity category');
  // Its wait after it, as a fill's answer says its own (review of PR #434): the report's line.
  const told = said.find((x) => x.what === 'answer').timing;
  assert.equal(told?.settleMs, said.find((x) => x.what === 'wait').ms);
  // Tracing ends with the answers: a later fill without trace says nothing.
  said.length = 0;
  await h.kit.fill([], { maxRounds: 1 });
  assert.deepEqual(said, []);
});

test('unfamiliar questions carry their options for the AI, and answer() puts in a choice and marks it purple', async () => {
  const h = harness();
  const commodity = new SelectNode([
    { text: 'Select one', value: '' },
    { text: 'Consumer Goods', value: 'cg' },
    { text: 'Building Materials', value: 'bm' },
  ], { id: 'commodity', ariaLabel: 'Commodity category' });
  h.document.body.append(commodity);
  const report = await h.kit.fill([], { maxRounds: 1 });
  const item = report.unknown.find((x) => x.label === 'Commodity category');
  assert.deepEqual([...item.options], ['Consumer Goods', 'Building Materials']);
  assert.equal(item.current, null);

  const [ok] = await h.kit.answer([{ key: item.key, label: item.label, value: 'Consumer Goods' }]);
  assert.equal(ok.ok, true);
  assert.equal(commodity.value, 'cg');
  assert.equal(commodity.getAttribute('data-rater-autofill'), 'ai');
  assert.ok(commodity.style.outline.includes('#7c3aed'));

  const [gone] = await h.kit.answer([{ key: 'missing', label: 'Nope', value: 'Yes' }]);
  assert.equal(gone.ok, false);
  assert.match(gone.reason, /no longer on this page/);
  const [bad] = await h.kit.answer([{ key: item.key, label: item.label, value: 'Livestock' }]);
  assert.equal(bad.ok, false);
  assert.equal(commodity.value, 'cg');
});

test('AI banner lists pending selections at the bottom of the page and markKey re-marks a field', async () => {
  const h = harness();
  const field = new SelectNode([{ text: 'Yes', value: 'y' }, { text: 'No', value: 'n' }], { id: 'tow', ariaLabel: 'Tows for others' });
  h.document.body.append(field);
  h.kit.aiBanner(['Tows for others: No']);
  const banner = h.document.body.children.find((c) => c.id === 'rater-autofill-ai-banner');
  assert.ok(banner, 'banner added');
  assert.match(banner.children[0].textContent, /AI selected 1 answer/);
  h.kit.aiBanner([]);
  assert.equal(h.document.body.children.some((c) => c.id === 'rater-autofill-ai-banner'), false);
  const report = await h.kit.fill([], { maxRounds: 1 });
  const key = report.unknown[0].key;
  assert.equal(h.kit.markKey(key, 'Tows for others', 'needs', 'AI choice rejected'), true);
  assert.equal(field.getAttribute('data-rater-autofill'), 'needs');
  assert.equal(h.kit.markKey('nope', 'x', 'needs', 'n'), false);
});

// Design review, good-to-have #3: step 3 listed what's left by kind (unfamiliar, failed, missing,
// …), so its order changed between fills and didn't follow the page. Each item carries its
// field's place on the page, read at the end of the fill (a question revealed above the others
// counts); an item without a field (a helper to click by hand) has none.
test('report items carry the place of their field on the page, in document order', async () => {
  const h = harness();
  const first = makeInput({ id: 'first', ariaLabel: 'Unfamiliar one' });
  const checked = makeInput({ id: 'checked', ariaLabel: 'Filled with a check' });
  const missing = makeInput({ id: 'missing', ariaLabel: 'Missing answer' });
  const bad = new SelectNode([{ text: '', value: '' }, { text: 'Yes', value: 'y' }, { text: 'No', value: 'n' }], { id: 'bad', ariaLabel: 'Bad choice' });
  const required = makeInput({ id: 'required', ariaLabel: 'Required unfamiliar', required: true });
  h.document.body.append(first, checked, missing, bad, required);
  // Answering one draws a new question above them all.
  checked.addEventListener('change', () => {
    if (h.document.getElementById('revealed')) return;
    const revealed = makeInput({ id: 'revealed', ariaLabel: 'Revealed above' });
    revealed.parentElement = h.document.body;
    revealed.ownerDocument = h.document;
    h.document.body.children.unshift(revealed);
  });
  const report = await h.kit.fill([
    { id: 'checked', selector: '#checked', path: 'a', kind: 'text', value: 'x', warn: 'Check it.' },
    { id: 'missing', selector: '#missing', path: 'b', kind: 'text', value: null },
    { id: 'bad', selector: '#bad', path: 'c', kind: 'choice', value: 'Maybe' },
    { id: 'tile', kind: 'action', action: 'tile', label: 'Vehicle tile', text: 'Add vehicle', pages: [], after: [], afterActions: [], afterPages: [], unless: [], missing: 'Click the vehicle tile yourself.' },
  ], { maxRounds: 6 });
  const at = (list, label) => list.find((x) => x.label === label)?.order;
  assert.deepEqual([at(report.unknown, 'Revealed above'), at(report.unknown, 'Unfamiliar one'), at(report.checks, 'Filled with a check'),
    at(report.noData, 'Missing answer'), at(report.failed, 'Bad choice'), at(report.leftRequired, 'Required unfamiliar'), at(report.unknown, 'Required unfamiliar')],
  [0, 1, 2, 3, 4, 5, 5]);
  const tile = report.noData.find((x) => x.label === 'Vehicle tile');
  assert.ok(tile, 'the helper is left for the agent');
  assert.equal('order' in tile, false, 'a helper has no field on the page');
});

// "Show on page" in step 3 (good-to-have #3): the field comes into view and its mark is ringed for
// a moment, then put back as it was. Nothing on the page changes: no value, no click, no focus,
// no event.
test('reveal scrolls a field into view and rings its mark briefly, changing nothing on the page', async () => {
  const h = harness();
  const field = new SelectNode([{ text: '', value: '' }, { text: 'Yes', value: 'y' }], { id: 'tow', ariaLabel: 'Tows for others' });
  const closed = makeInput({ id: 'closed', ariaLabel: 'In a section closed since' });
  h.document.body.append(field, closed);
  const report = await h.kit.fill([], { maxRounds: 1 });
  const keyOf = (label) => report.unknown.find((x) => x.label === label).key;
  const outline = field.style.outline;
  assert.ok(outline, 'marked by the fill');
  field.style.boxShadow = 'inset 0 0 1px red';
  const scrolled = [];
  const touched = [];
  field.scrollIntoView = (options) => scrolled.push(options);
  field.focus = () => touched.push('focus');
  field.click = () => touched.push('click');
  field.dispatchEvent = (event) => { touched.push(event.type); return true; };
  assert.equal(h.kit.reveal(keyOf('Tows for others'), 'Tows for others'), true);
  assert.deepEqual(scrolled.map((o) => ({ ...o })), [{ block: 'center' }]);
  assert.match(field.style.boxShadow, /^0 0 0 4px /);
  assert.equal(field.style.outline, outline, 'its mark stays');
  // Shown again while ringed: what was there before is still what comes back.
  h.kit.reveal(keyOf('Tows for others'), 'Tows for others');
  await new Promise((r) => setTimeout(r, 1600));
  assert.equal(field.style.boxShadow, 'inset 0 0 1px red');
  // A shadow the page sets meanwhile is the page's: left as it is.
  h.kit.reveal(keyOf('Tows for others'), 'Tows for others');
  field.style.boxShadow = 'page shadow';
  await new Promise((r) => setTimeout(r, 1600));
  assert.equal(field.style.boxShadow, 'page shadow');
  assert.deepEqual([field.value, touched], ['', []], 'no value, click, focus or event');
  // Not on screen now (a section closed since the fill) or not on the page: not found here.
  closed._visible = false;
  assert.equal(h.kit.reveal(keyOf('In a section closed since'), 'In a section closed since'), false);
  assert.equal(h.kit.reveal('nope', 'x'), false);
  assert.equal(closed.style.boxShadow, undefined);
});

// The side panel reads back what the page shows for answers it lists. Reading changes nothing:
// no value, mark, click, focus or event.
test('readBack reports what each field shows now, row by row, and changes nothing on the page', () => {
  const h = harness({ ext: true });
  const text = makeInput({ id: 'dot', ariaLabel: 'USDOT number', value: '1234567' });
  const list = new SelectNode([{ text: 'Select one', value: '' }, { text: 'Yes', value: 'y' }, { text: 'No', value: 'n' }], { id: 'tow', ariaLabel: 'Tows for others', value: 'n' });
  const ticked = makeInput({ id: 'federal', ariaLabel: 'Federal filing', type: 'checkbox', checked: true });
  const unticked = makeInput({ id: 'state', ariaLabel: 'State filing', type: 'checkbox' });
  const blank = makeInput({ id: 'blank', ariaLabel: 'Empty box' });
  h.document.body.append(text, list, ticked, unticked, blank);
  // Rows of one question: one key, told apart by their labels.
  const first = addExtText(h, 'U', '3C01', { caption: '2021 FORD TRANSIT 350', value: '45000' });
  const second = addExtText(h, 'P', '3C01', { caption: '2019 ISUZU NPR HD', value: '30000' });
  const keys = new Map(h.kit.signature().split('\n').map((line) => line.split('|')).map(([key, label]) => [label, key]));
  assert.equal(keys.get('2021 FORD TRANSIT 350'), keys.get('2019 ISUZU NPR HD'), 'the rows share a key');
  const elements = [text, list, ticked, unticked, blank, first.input, second.input];
  const touched = [];
  for (const el of elements) {
    el.focus = () => touched.push('focus');
    el.click = () => touched.push('click');
    el.dispatchEvent = (event) => { touched.push(event.type); return true; };
  }
  const values = () => elements.map((el) => [el.value, el.checked, el.getAttribute('data-rater-autofill'), el.style.outline]);
  const before = values();
  const ask = (label) => ({ key: keys.get(label), label });
  const read = h.kit.readBack([
    ask('USDOT number'), ask('Tows for others'), ask('Federal filing'), ask('State filing'), ask('Empty box'),
    ask('2019 ISUZU NPR HD'), ask('2021 FORD TRANSIT 350'), { key: 'not-on-this-page', label: 'Elsewhere' },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(read)), [
    { key: keys.get('USDOT number'), label: 'USDOT number', shown: '1234567', empty: false },
    { key: keys.get('Tows for others'), label: 'Tows for others', shown: 'No', empty: false },
    { key: keys.get('Federal filing'), label: 'Federal filing', shown: 'checked', empty: false },
    { key: keys.get('State filing'), label: 'State filing', shown: 'unchecked', empty: true },
    { key: keys.get('Empty box'), label: 'Empty box', shown: '', empty: true },
    { key: keys.get('2019 ISUZU NPR HD'), label: '2019 ISUZU NPR HD', shown: '30000', empty: false },
    { key: keys.get('2021 FORD TRANSIT 350'), label: '2021 FORD TRANSIT 350', shown: '45000', empty: false },
  ].map((x) => ({ ...x, agrees: null })), 'the unknown key is left out; no steps, no judgement');
  // With the steps that filled them, the kit judges as fill does (audit 2026-10-10): an address the
  // page wrote in its own format agrees; a box holding something else doesn't.
  const steps = [
    { id: 'addr', kind: 'address-suggest', value: '5001 Sheridan Street Davenport, IA, USA' },
    { id: 'dot', kind: 'text', value: '7654321' },
  ];
  const judged = h.kit.readBack([{ ...ask('USDOT number'), stepId: 'addr' }, { ...ask('USDOT number'), stepId: 'dot' }, { ...ask('Empty box'), stepId: 'addr' }, { ...ask('Tows for others'), stepId: 'gone' }], steps);
  assert.deepEqual(JSON.parse(JSON.stringify(judged.map((x) => x.agrees))), [true, false, false, null]);
  assert.deepEqual(values(), before, 'no value or mark changed');
  assert.deepEqual(touched, [], 'no click, focus or event');
});

test('home address box: whole address typed, first suggestion picked, ZIP/city then checked', async () => {
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const address = makeInput({ id: `f_U${'A'.repeat(32)}2A9_1_1`, ariaLabel: 'Home Address' });
  const zip = makeInput({ id: `f_U${'A'.repeat(32)}2AE_1_1`, ariaLabel: 'ZIP Code' });
  const city = makeInput({ id: `f_U${'A'.repeat(32)}2B0_1_1`, ariaLabel: 'City' });
  h.document.body.append(address, zip, city);
  // The page's suggestion list: appears after typing; picking an entry fills ZIP and city.
  address.addEventListener('keyup', () => {
    const pick = (text, z) => {
      const item = new FakeNode('li', { textContent: text, role: 'option' });
      item.onclick = () => { address.value = text; zip.value = z; city.value = 'Springfield'; };
      return item;
    };
    h.document.body.append(pick('125 MAPLE LEAF DR APT 4, SPRINGFIELD IL 62704', '62704'), pick('125 MAPLE LEAF CT, SPRINGFIELD IL 62711', '62711'));
  });
  const record = {
    applicant: {}, garaging: { street: '125 Maple Leaf Dr', unit: 'Apt 4', city: 'Springfield', state: 'IL', zip: '62704' },
    operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {},
  };
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 8 });
  assert.equal(address.value, '125 MAPLE LEAF DR APT 4, SPRINGFIELD IL 62704');
  assert.equal(zip.value, '62704');
  assert.ok(report.filled.some((x) => /home address/i.test(x.name)));
  assert.equal(report.failed.length, 0);
  assert.ok(!report.kept.some((x) => x.differs), 'suggested ZIP/city agree with the intake');
});

test('home address box without a suggestion stays flagged across fills until corrected', async () => {
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const address = makeInput({ id: `f_U${'A'.repeat(32)}2A9_1_1`, ariaLabel: 'Home Address' });
  h.document.body.append(address);
  const record = { applicant: {}, garaging: { street: '1 Nowhere Rd', city: 'X', state: 'IL', zip: '60000' }, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const fill = () => h.kit.fill(buildPlan(record, progressive), { maxRounds: 3 });
  for (const pass of [1, 2]) {
    const report = await fill();
    const failed = report.failed.find((x) => /home address/i.test(x.name));
    assert.equal(failed?.code, 'address.no-suggestion', `fill ${pass}`);
    assert.match(failed.reason, /no address suggestion/);
    assert.equal(address.getAttribute('data-rater-autofill'), 'failed');
    assert.ok(!report.kept.some((x) => x.q === '2A9'));
  }
  address.value = '1 Nowhere Road';
  const corrected = await fill();
  assert.equal(corrected.failed.length, 0);
  assert.ok(corrected.kept.some((x) => x.q === '2A9'));
});

test('Add Vehicle inside the Add menu: the menu is opened first, then Add Vehicle clicked', async () => {
  const h = harness({ progressive: true, search: '?pageName=VehicleSummary' });
  const add = addButton(h, 'Add');
  const addVehicle = addButton(h, 'Add Vehicle');
  addVehicle._visible = false;
  add.onclick = () => { addVehicle._visible = true; add._opened = (add._opened ?? 0) + 1; };
  addVehicle.onclick = () => { addVehicle._clicked = true; h.context.location.search = '?pageName=MostCommonVehicles'; };
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [{ type: 'Van', vin: '1FTBR3X87MKA12345' }], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 4 });
  assert.equal(add._opened, 1);
  assert.equal(addVehicle._clicked, true);
  assert.deepEqual(Array.from(report.actions, (x) => x.id), ['addVehicle:0:menu', 'addVehicle:0']);
});

// TNI, 2026-10-28 (until then For Hire Trucking first): General Freight Trucking, else For Hire
// Trucking; an option only mentioning For Hire Trucking in its description is never picked.
test('business type list picks General Freight Trucking when offered, else For Hire Trucking, never another business', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const lists = [
    [['For Hire Trucking Haul goods for others.', 'General Freight Trucking Haul general goods (processed food, miscellaneous dry goods, etc.).'], /^General Freight Trucking/],
    [['For Hire Trucking Haul goods for others.'], /^For Hire Trucking/],
    [['Auto Haulers Haul autos for a fee (For Hire Trucking).'], null],
    // Two options beginning with General Freight Trucking: the agent's, never For Hire Trucking in
    // its place (Claude review of PR #220).
    [['For Hire Trucking Haul goods for others.', 'General Freight Trucking Haul general goods.', 'General Freight Trucking (Local) Haul general goods nearby.'], null],
  ];
  for (const [offered, want] of lists) {
    const h = harness({ progressive: true, search: '?pageName=BECAPopup' });
    const names = ['Expediters/Hotshotters Express delivery of packages or time sensitive materials over a 50-mile radius.', ...offered];
    const radios = names.map((value, i) => makeInput({ id: i ? `bt-${i}` : `f_U${'A'.repeat(32)}36_1_1`, name: 'bt_36', type: 'radio', value }));
    h.document.body.append(radioGroup('Business Type Label', ...radios));
    const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 3 });
    const picked = radios.find((r) => r.checked)?.value ?? null;
    assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
    if (want) { assert.match(picked, want); continue; }
    assert.equal(picked, null, 'never "Auto Haulers" for its description');
    assert.match(report.noData.find((x) => x.path === 'progressive.q36')?.note ?? '', /neither General Freight Trucking nor For Hire Trucking/);
  }
});

// KY live run, 2026-10-28: the popup opened with no result list until a word was typed into its own
// Business Type box and its Search pressed; the fill typed nothing, and "continue did not take".
// Now: "Trucking" in the popup's box (never the page's behind it), the popup's Search (never the
// page's), then the pick from the list it shows. IN and OH show the list at once: nothing typed.
test('the business type popup with no list: Trucking typed in its own box, its own Search pressed, then the pick', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  for (const listShown of [false, true]) {
    const h = harness({ progressive: true, search: '?pageName=BECAPopup' });
    const box = (q) => makeInput({ id: `f_b${'B'.repeat(32)}${q}_1_1`, name: `string_${q}|`, ariaLabel: 'Business Type', attrs: { fieldref: 'BECAInput.BusinessTypeTextBox' } });
    const pageBox = box('284');
    const pageSearch = new FakeNode('button', { textContent: 'Search' });
    pageSearch.onclick = () => { pageSearch._clicked = (pageSearch._clicked ?? 0) + 1; };
    const pageRow = new FakeNode('div', { textContent: 'Business Type' });
    pageRow.append(pageBox, pageSearch);
    const popup = new FakeNode('div', { className: 'x-window becaPopupPage', textContent: 'Business Type Selection' });
    const popupBox = box('1D');
    const popupSearch = new FakeNode('button', { textContent: 'Search' });
    const radios = [];
    const drawList = () => {
      for (const value of ['Auto Haulers Haul autos for a fee.', 'General Freight Trucking Haul general goods (processed food, miscellaneous dry goods, etc.).']) {
        radios.push(makeInput({ id: radios.length ? `bt-${radios.length}` : `f_U${'A'.repeat(32)}36_1_1`, name: 'string_36', type: 'radio', value, attrs: { fieldref: 'BECAInput.BusinessTypeLabel' } }));
      }
      popup.append(radioGroup('Business Type Label', ...radios));
    };
    popupSearch.onclick = () => { popupSearch._clicked = (popupSearch._clicked ?? 0) + 1; if (popupBox.value === 'Trucking') drawList(); };
    popup.append(popupBox, popupSearch);
    if (listShown) drawList();
    h.document.body.append(pageRow, popup);
    const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 6 });
    assert.equal(pageBox.value, '', 'the page\'s box behind the popup is never typed into');
    assert.equal(pageSearch._clicked, undefined, 'the page\'s Search is never pressed');
    assert.equal(popupBox.value, listShown ? '' : 'Trucking');
    assert.equal(popupSearch._clicked, listShown ? undefined : 1);
    assert.match(radios.find((r) => r.checked)?.value ?? '', /^General Freight Trucking/);
    assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
    assert.equal(report.unknown.length, 0, JSON.stringify(report.unknown));
  }
  // Another class (TNI, 2026-11-05): searched all the same, so the list is there for Luna's
  // suggestion, and nothing in it picked by the fill.
  const h = harness({ progressive: true, search: '?pageName=BECAPopup' });
  const other = becaPopup(h.document.body);
  const report = await h.kit.fill(buildPlan({ ...record, operations: { businessClass: 'Flat Bed/Step Deck', whatHaul: 'Rebar' } }, progressive), { maxRounds: 6 });
  assert.equal(other.box.value, 'Trucking');
  assert.equal(other.search._clicked, 1);
  assert.deepEqual(other.picked(), { common: null, all: null });
  assert.equal(other.cont._clicked, undefined);
  const left = report.noData.find((x) => x.path === 'progressive.q36');
  assert.ok(left && !left.manualOnly, 'left for Luna\'s suggestion, never the agent\'s alone');
  assert.match(left.note ?? '', /The AI assistant suggests the closest business/);
});

// AZ live recording, 2026-11-05: Progressive's business type popup (no list until searched, as KY's;
// COMMON TYPES' General Freight Trucking, q33, above the full list, q36, as OH's), with its own
// Continue. `root` gets it; the returned parts say what was typed, pressed and picked.
function becaPopup(root, { onContinue = null } = {}) {
  const popup = new FakeNode('div', { className: 'downLayout pageStyle-1 becaPopupPage', textContent: 'What does the business do?' });
  const box = makeInput({ id: `f_b${'B'.repeat(32)}1D_1_1`, name: 'string_1D|', ariaLabel: 'Business Type', attrs: { fieldref: 'BECAInput.BusinessTypeTextBox' } });
  const search = new FakeNode('button', { textContent: 'Search' });
  const cont = new FakeNode('button', { textContent: 'Continue' });
  const common = [];
  const all = [];
  search.onclick = () => {
    search._clicked = (search._clicked ?? 0) + 1;
    if (box.value !== 'Trucking' || all.length) return;
    common.push(makeInput({ id: `f_b${'B'.repeat(32)}33_1_1_0`, name: 'string_33', type: 'radio', value: 'General Freight Trucking Haul general goods (processed food, miscellaneous dry goods, etc.).', attrs: { fieldref: 'BECAInputNonShredded.BusinessLabelForGeneralFreight' } }));
    for (const value of ['Auto Haulers Haul autos for a fee.', 'General Freight Trucking Haul general goods (processed food, miscellaneous dry goods, etc.).']) {
      all.push(makeInput({ id: all.length ? `bt-${all.length}` : `f_b${'B'.repeat(32)}36_1_1_0`, name: 'string_36', type: 'radio', value, attrs: { fieldref: 'BECAInput.BusinessTypeLabel' } }));
    }
    cont.remove();
    popup.append(radioGroup('COMMON TYPES', ...common), radioGroup('Business Type Label', ...all), cont);
  };
  cont.onclick = () => { cont._clicked = (cont._clicked ?? 0) + 1; cont._visible = false; onContinue?.(); };
  popup.append(box, search, cont);
  root.append(popup);
  return { box, search, cont, picked: () => ({ common: common.find((r) => r.checked)?.value ?? null, all: all.find((r) => r.checked)?.value ?? null }) };
}

// AZ live recording, 2026-11-05: the popup is a frame of its own, which showed Business Owner Info's
// address as the fill began there and the popup's a moment later. That frame's fill found its page
// gone and stopped; nothing filled the popup, and the agent typed, searched and pressed its
// Continue. Now the frame's fill begins again on the popup, and its Search and Continue are pressed
// in the frame.
test('AZ: the business type popup in a frame of its own is searched, picked and continued there', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Freight Hauler' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  for (const lateAddress of [true, false]) {
    const h = harness({ progressive: true, search: `?pageName=${lateAddress ? 'BusinessOwnerInfo' : 'BECAPopup'}` });
    h.context.top = { location: { origin: 'https://synthetic.example', pathname: '/rater', search: '?pageName=BECAPopup', hash: '' } };
    let popup = null;
    const open = () => { h.context.location.search = '?pageName=BECAPopup'; popup = becaPopup(h.document.body); };
    if (lateAddress) h.context.setTimeout(open, 150);
    else open();
    const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 10, expectPage: 'BECAPopup' });
    assert.ok(popup, 'the popup was drawn');
    assert.equal(popup.box.value, 'Trucking', `lateAddress=${lateAddress}: the frame's fill typed the search word`);
    assert.equal(popup.search._clicked, 1, 'the popup\'s Search pressed in its frame');
    assert.match(popup.picked().all ?? '', /^General Freight Trucking/);
    assert.equal(popup.picked().common, null, 'COMMON TYPES left alone: the pick is the full list\'s');
    assert.equal(popup.cont._clicked, 1, 'the popup\'s Continue pressed in its frame, once');
    assert.ok(report.actions.some((a) => a.id === 'businessTypePopupContinue'));
    assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  }
});

// Only a frame that turned into the top's own page begins again: one that turned into another page
// stops as before (its page is gone, and that page gets a fill of its own).
test('a frame that turns into another page than the top\'s does not begin again', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Freight Hauler' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  h.context.top = { location: { origin: 'https://synthetic.example', pathname: '/rater', search: '?pageName=VehicleSummary', hash: '' } };
  let popup = null;
  h.context.setTimeout(() => { h.context.location.search = '?pageName=BECAPopup'; popup = becaPopup(h.document.body); }, 150);
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 10 });
  assert.equal(popup.box.value, '');
  assert.equal(report.navigatedTo, 'BECAPopup');
});

// A fill begun again is still the fill of the page the panel asked for (Claude review of #288): where
// the top moved on too while the frame's fill waited, the fill begun again finds the top on another
// page than `expectPage` and fills, marks and clicks nothing (`pageMoved`).
test('a frame\'s fill begun again keeps the page the panel asked for', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Freight Hauler' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const top = { location: { origin: 'https://synthetic.example', pathname: '/rater', search: '?pageName=BusinessOwnerInfo', hash: '' } };
  h.context.top = top;
  let popup = null;
  h.context.setTimeout(() => { top.location.search = '?pageName=BECAPopup'; h.context.location.search = '?pageName=BECAPopup'; popup = becaPopup(h.document.body); }, 150);
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 10, expectPage: 'BusinessOwnerInfo' });
  assert.equal(report.pageMoved, 'BECAPopup');
  assert.equal(popup.box.value, '');
  assert.equal(popup.search._clicked, undefined);
  assert.equal(popup.cont._clicked, undefined);
});

// CodeRabbit review of #288: the agent's own business in the full list is theirs, and no fill sets
// General Freight Trucking under COMMON TYPES beside it.
test('the agent\'s business type in the popup\'s list stays, and COMMON TYPES isn\'t picked beside it', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Freight Hauler' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const h = harness({ progressive: true, search: '?pageName=BECAPopup' });
  const popup = becaPopup(h.document.body);
  popup.box.value = 'Trucking';
  popup.search.onclick();
  const agents = h.document.body.querySelectorAll?.('input[name="string_36"]') ?? [];
  const auto = [...agents].find((r) => /^Auto Haulers/.test(r.value)) ?? null;
  assert.ok(auto, 'the list is drawn');
  auto.checked = true;
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 6, skip: ['ref:BECAInput.BusinessTypeLabel'] });
  assert.match(popup.picked().all ?? '', /^Auto Haulers/, 'the agent\'s pick');
  assert.equal(popup.picked().common, null, 'nothing beside it');
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
});

// TNI, 2026-11-05: a class with no exact business goes to Luna, from the page's own list. The item the
// fill leaves reaches Luna's request with the list's options (never blocked as the agent's alone), and
// Luna's evidence holds the intake's business class, what they haul and the rule for the closest pick.
test('a business type with no exact match reaches Luna with the list, the class and what they haul', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Flat Bed/Step Deck', whatHaul: 'Rebar and steel pipe' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const h = harness({ progressive: true, search: '?pageName=BECAPopup' });
  becaPopup(h.document.body);
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 6 });
  const { items, blocked } = collectItems([report]);
  const asked = items.find((x) => x.rulePath === null && /Business Type Label/.test(x.label));
  assert.ok(asked, `the business type is Luna's to suggest: ${JSON.stringify(blocked.map((x) => [x.label, x.why]))}`);
  assert.ok(asked.options.some((o) => /^General Freight Trucking/.test(o)) && asked.options.some((o) => /^Auto Haulers/.test(o)), 'from the page\'s own list');
  const sources = Object.values(evidenceFor({ record, carrier: 'progressive', page: 'BECAPopup', active: {} }).sources);
  assert.ok(sources.some((x) => x.path === 'operations.businessClass' && x.value === 'Flat Bed/Step Deck'));
  assert.ok(sources.some((x) => x.path === 'operations.whatHaul' && x.value === 'Rebar and steel pipe'));
  assert.ok(sources.some((x) => x.basis === 'tni_rule' && /best match the intake's business class and what they haul/.test(x.rule)));
});

// The popup's Continue is pressed only after a pick the fill made itself: a class the list names
// outright (Auto Hauler: Auto Haulers, TNI 2026-11-05) gets the pick, and, being a class TNI's
// standards weren't validated for, review mode: the search word is a check for the agent, which holds
// the popup's Continue as it holds the page's. One left for Luna's suggestion never gets it, even
// once a business is picked (Luna's, or the agent's): that pick is the agent's to approve and the
// popup theirs to close.
test('the business type popup\'s Continue follows the fill\'s own pick only', async () => {
  const record = (businessClass) => ({ applicant: {}, garaging: {}, operations: { businessClass }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} });
  const own = harness({ progressive: true, search: '?pageName=BECAPopup' });
  const ownPopup = becaPopup(own.document.body);
  const ownReport = await own.kit.fill(buildPlan(record('Auto Hauler'), progressive), { maxRounds: 10 });
  assert.match(ownPopup.picked().all ?? '', /^Auto Haulers/);
  assert.ok(ownReport.checks.some((x) => x.path === 'progressive.q1D'), 'review mode: the search word is the agent\'s to confirm');
  assert.equal(ownPopup.cont._clicked, undefined, 'held by that check, as Continue is');
  const left = harness({ progressive: true, search: '?pageName=BECAPopup' });
  const leftPopup = becaPopup(left.document.body);
  await left.kit.fill(buildPlan(record('Hotshot'), progressive), { maxRounds: 6 });
  assert.equal(leftPopup.search._clicked, 1, 'searched, for the list Luna suggests from');
  assert.equal(leftPopup.picked().all, null);
  const picked = [...(left.document.body.querySelectorAll?.('input[name="string_36"]') ?? [])].find((r) => /^General Freight Trucking/.test(r.value));
  picked.checked = true;
  await left.kit.fill(buildPlan(record('Hotshot'), progressive), { maxRounds: 6, skip: ['ref:BECAInput.BusinessTypeLabel'] });
  assert.equal(leftPopup.cont._clicked, undefined, 'a pick the fill didn\'t make: the popup is the agent\'s to close');
});

// The popup drawn in the page itself (KY): the page's "Ok, start quote." behind it is never pressed
// as the page's Continue (AZ live recording, 2026-11-05: pressed there to no effect, once per fill),
// and the popup's own Continue is the helper's once the pick is in.
test('with the business type popup open, the page\'s Continue behind it is never pressed', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Freight Hauler' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const h = harness({ progressive: true, search: '?pageName=BECAPopup' });
  const start = addButton(h, 'Ok, start quote.');
  start.onclick = () => { start._clicked = (start._clicked ?? 0) + 1; };
  const popup = becaPopup(h.document.body);
  await h.kit.fill(buildPlan(record, progressive), { maxRounds: 10, advance: progressive.advance });
  assert.equal(start._clicked, undefined, 'the page\'s Continue behind the popup');
  assert.match(popup.picked().all ?? '', /^General Freight Trucking/);
  assert.equal(popup.cont._clicked, 1);
});

// Audit ENG-01 (the maintainer, 2026-11-07: automatic Continue only on recognized pages). Progressive's
// advance was a denylist: a page it added or renamed, with a button reading Continue, was continued.
// Now only the pages its advance lists are; any other is answered and its Continue left to the agent,
// and the report says so (`unlisted`).
test('Progressive: Continue only on the pages its advance lists, never on a page it doesn\'t know', async () => {
  const run = async (page) => {
    const h = harness({ progressive: true, search: `?pageName=${page}` });
    const next = addButton(h, 'Continue');
    next.onclick = () => { next._clicked = true; };
    const report = await h.kit.fill([], { maxRounds: 2, advance: advanceFor(progressive) });
    return { clicked: !!next._clicked, report };
  };
  assert.ok(progressive.advance.pages.length >= 12);
  for (const page of progressive.advance.pages) {
    const { clicked, report } = await run(page);
    assert.equal(clicked, true, `${page}: a known page is still continued`);
    assert.equal(report.unlisted, undefined, page);
  }
  for (const page of ['PaymentDetails', 'AdditionalDetailsNew', 'BindConfirm', 'Synthetic']) {
    const { clicked, report } = await run(page);
    assert.equal(clicked, false, `${page}: an unknown page is never continued`);
    assert.equal(report.unlisted, true, `${page}: the report says the page isn't listed`);
    assert.equal(report.advanced, undefined, page);
    assert.equal(report.advanceDue, undefined, `${page}: no retry of the fill to continue`);
  }
  // The known exceptions stay fenced, and aren't reported as unknown.
  for (const page of progressive.advance.exceptPages) {
    const { clicked, report } = await run(page);
    assert.deepEqual([clicked, report.unlisted], [false, undefined], page);
  }
  // An unknown page with nothing that would be clicked: nothing to say.
  const bare = harness({ progressive: true, search: '?pageName=PaymentDetails' });
  assert.equal((await bare.kit.fill([], { maxRounds: 2, advance: advanceFor(progressive) })).unlisted, undefined);
});

// The same for AmWINS' one-address application: Save & Continue only on the steps its advance lists.
test('AmWINS: Save & Continue only on the steps its advance lists, never on a step it doesn\'t know', async () => {
  const run = async (step) => {
    const h = harness({ adapter: 'amwins', pathname: '/application/businessauto' });
    h.document.body.append(new FakeNode('h3', { textContent: step }));
    const next = addButton(h, 'Save & Continue');
    next.onclick = () => { next._clicked = true; };
    const report = await h.kit.fill([], { maxRounds: 2, advance: advanceFor(amwins) });
    return { clicked: !!next._clicked, report };
  };
  assert.deepEqual(amwins.advance.steps, ['Insured Info', 'Drivers', 'Vehicles', 'Coverages']);
  for (const step of amwins.advance.steps) {
    const { clicked, report } = await run(step);
    assert.equal(clicked, true, `${step}: a known step is still continued`);
    assert.equal(report.unlisted, undefined, step);
  }
  for (const step of ['Underwriting', 'Loss History', 'Payment']) {
    const { clicked, report } = await run(step);
    assert.equal(clicked, false, `${step}: never continued`);
    assert.equal(report.unlisted, true, step);
  }
  // No step heading read: not continued either.
  const blank = harness({ adapter: 'amwins', pathname: '/application/businessauto' });
  const next = addButton(blank, 'Save & Continue');
  next.onclick = () => { next._clicked = true; };
  await blank.kit.fill([], { maxRounds: 2, advance: advanceFor(amwins) });
  assert.equal(!!next._clicked, false);
});

// LA live run, 2026-10-28: New Customer's business description (q93) is a list of some 1,200
// business names; the agent typed a word and picked from the narrowed list. Now the fill searches
// for "Trucking" and picks General Freight Trucking, else For Hire Trucking, among the results only.
test('LA business description: Trucking searched for, then General Freight Trucking, else For Hire Trucking, never another business', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const cases = [
    [['Accountant', 'Auto Hauler (For Hire Trucking)', 'For Hire Trucking', 'General Freight Hauler', 'Long Haul Trucking', 'Livery (For Hire)'], 'For Hire Trucking'],
    [['Accountant', 'Auto Hauler (For Hire Trucking)', 'For Hire Trucking', 'General Freight Trucking', 'Long Haul Trucking'], 'General Freight Trucking'],
    [['Accountant', 'Auto Hauler (For Hire Trucking)', 'Less Than Truckload Carrier (For Hire)', 'Long Haul Trucking'], null],
  ];
  for (const [all, want] of cases) {
    const h = harness({ ext: true, search: '?pageName=NewCustomer' });
    const field = addExtText(h, 'a', '93', { required: true });
    let records = all.map((label) => ({ get: () => label }));
    const searches = [];
    Object.assign(field.cmp, {
      displayField: 'label', valueField: 'label', store: { getRange: () => records, isLoading: () => false },
      doQuery: (query) => { searches.push(query); records = all.filter((x) => x.toLowerCase().includes(query.toLowerCase())).map((label) => ({ get: () => label })); },
    });
    const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 3 });
    assert.equal(searches[0], 'Trucking', 'the agent\'s word, before any pick');
    assert.equal(field.cmp.getValue(), want ?? '');
    assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
    if (want) assert.ok(report.filled.some((x) => x.path === 'progressive.q93'));
    else assert.match(report.noData.find((x) => x.path === 'progressive.q93')?.note ?? '', /neither General Freight Trucking nor For Hire Trucking/);
  }
});

test('an empty unfamiliar question keeps Continue from being clicked, even when not marked required', async () => {
  for (const answered of [false, true]) {
    const h = harness({ search: '?pageName=MoreAboutBusiness' });
    const odd = new SelectNode([{ text: '', value: '' }, { text: 'Yes', value: 'y' }, { text: 'No', value: 'n' }], { id: 'odd', ariaLabel: 'Some new optional question' });
    if (answered) odd.value = 'n';
    const next = addButton(h, 'Continue');
    next.onclick = () => { next._clicked = true; };
    h.document.body.append(odd);
    const report = await h.kit.fill([], { maxRounds: 2, advance: { text: '^continue$' } });
    assert.equal(!!next._clicked, answered, answered ? 'answered: Continue' : 'unanswered: wait for the agent');
    assert.equal(report.blockers.some((b) => /Some new optional question/.test(b)), !answered);
  }
});

test('a ZIP+4 from the carrier agrees with the intake ZIP', async () => {
  const h = harness();
  const zip = makeInput({ id: 'zip', ariaLabel: 'Zip code where the vehicle is located', value: '17101-1234' });
  h.document.body.append(zip);
  const report = await h.kit.fill([{ id: 'zip-step', selector: '#zip', path: 'garaging.zip', kind: 'text', value: '17101' }], { maxRounds: 1 });
  assert.ok(!report.kept.some((x) => x.differs), 'not "the page says something different"');
  assert.equal(report.blockers.length, 0);
});

test('Recalculate is skipped (not waited for) when the rates are current, and Print goes ahead', async () => {
  const h = harness({ progressive: true, search: '?pageName=CoveragesRates' });
  h.document.body.innerText = 'Total premium: $4,321.00';
  const print = addButton(h, 'Print, Email, Fax');
  print.onclick = () => { print._clicked = true; };
  const report = await h.kit.fill([
    { id: 'recalc', kind: 'action', action: 'recalculate', text: '^recalculate$', pages: ['CoveragesRates'], after: [], afterActions: [], afterPages: [], unless: [], needsRecalculation: true },
    { id: 'print', kind: 'action', action: 'print', text: '^print, email, fax$', pages: ['CoveragesRates'], after: [], afterActions: [], afterPages: [], unless: [], needsPremium: true },
  ], { maxRounds: 3 });
  assert.equal(print._clicked, true);
  assert.ok(!report.blocked.some((b) => b.id === 'recalculate'));
});

test('a helper that waited earlier in the fill and was clicked later does not keep Continue waiting', async () => {
  const h = harness({ search: '?pageName=AddVehicle' });
  const vin = makeInput({ id: 'vin', ariaLabel: 'VIN' });
  const lookup = addButton(h, 'Lookup VIN');
  lookup.onclick = () => { lookup._clicked = true; };
  const next = addButton(h, 'Continue');
  next.onclick = () => { next._clicked = true; };
  h.document.body.append(vin);
  const report = await h.kit.fill([
    { id: 'vin-step', selector: '#vin', path: 'vehicles[0].vin', kind: 'text', value: '1FTBR3X87MKA12345' },
    { id: 'lookup', kind: 'action', action: 'lookupVin:0', text: '^lookup vin$', pages: [], after: ['vehicles[0].vin'], afterActions: [], afterPages: [], unless: [], immediate: true },
  ], { maxRounds: 6, advance: { text: '^continue$' } });
  assert.equal(lookup._clicked, true);
  assert.equal(report.blocked.length, 0);
  assert.equal(next._clicked, true, 'nothing left: Continue');
});

// SC live run (2026-10-19), second vehicle: Progressive looked the VIN up by itself once it was
// typed and the Look up button went away, yet the panel still said "Buttons waiting: lookupVin
// (waiting for vehicles[1].vin)".
test('a lookup whose button the page took away once the VIN was typed is not left waiting', async () => {
  const h = harness({ search: '?pageName=AddVehicle' });
  const vin = makeInput({ id: 'vin', ariaLabel: 'VIN' });
  const lookup = addButton(h, 'Lookup VIN');
  vin.addEventListener('change', () => { lookup.remove(); });
  h.document.body.append(vin);
  const report = await h.kit.fill([
    { id: 'vin-step', selector: '#vin', path: 'vehicles[1].vin', kind: 'text', value: '1FTBR3X87MKA12345' },
    { id: 'lookup', kind: 'action', action: 'lookupVin:1', text: '^lookup vin$', pages: [], after: ['vehicles[1].vin'], afterActions: [], afterPages: [], unless: [], immediate: true },
  ], { maxRounds: 6 });
  assert.equal(vin.value, '1FTBR3X87MKA12345');
  assert.equal(report.blocked.length, 0, report.blockers.join(' | '));
  assert.ok(!report.blockers.some((b) => /lookupVin/.test(b)), 'Continue isn\'t held by it');
  // Done by the page, not clicked: recorded like a result already shown, so a helper that follows
  // it on a later page (Add Trailer after every vehicle's lookup) doesn't wait for it (review of PR #98).
  assert.equal(JSON.stringify(report.actions.filter((x) => x.id === 'lookupVin:1').map((x) => x.alreadyShown)), '[true]');
});

test('each filled answer carries its timing and side effects (revealed / removed / changed)', async () => {
  const h = harness();
  const first = makeInput({ id: 'first', ariaLabel: 'First question' });
  const second = makeInput({ id: 'second', ariaLabel: 'Second question' });
  // Answering the first reveals a new question, like a Progressive follow-up.
  first.addEventListener('change', () => { if (!h.document.body.children.some((n) => n.id === 'follow')) h.document.body.append(makeInput({ id: 'follow', ariaLabel: 'Follow-up' })); });
  h.document.body.append(first, second);
  const report = await h.kit.fill([
    { id: 'a', selector: '#first', path: 'x.first', kind: 'text', value: 'one' },
    { id: 'b', selector: '#second', path: 'x.second', kind: 'text', value: 'two' },
  ], { maxRounds: 4 });
  const [a, b] = ['x.first', 'x.second'].map((p) => report.filled.find((x) => x.path === p));
  assert.ok(a.timing.ms >= 0 && a.timing.settleMs >= 0);
  assert.equal(a.timing.revealed, 1, 'the follow-up question appeared');
  assert.equal(b.timing.revealed + b.timing.removed + b.timing.changed, 0, 'independent answer');
});

test('Google address autocomplete (hidden .pac-item list): first suggestion picked with arrow down + enter', async () => {
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const street = makeInput({ id: `f_U${'A'.repeat(32)}27E_1_1`, ariaLabel: 'Street Address', attrs: { fieldref: 'PrimaryBusinessAddressOutputNonShredded.StreetAddressDup' } });
  const zip = makeInput({ id: `f_U${'A'.repeat(32)}284_1_1`, ariaLabel: 'Zip Code', attrs: { fieldref: 'PrimaryBusinessAddressInput.ZipCode' } });
  const city = makeInput({ id: `f_U${'A'.repeat(32)}286_1_1`, ariaLabel: 'City', attrs: { fieldref: 'PrimaryBusinessAddressInput.City' } });
  h.document.body.append(street, zip, city);
  // Google keeps its list hidden while the box isn't focused; the items exist anyway.
  const container = new FakeNode('div', { className: 'pac-container' });
  container._visible = false;
  h.document.body.append(container);
  street.addEventListener('input', () => {
    for (const t of ['5001 Sheridan Street Davenport, IA, USA', '5001 Sheridan Road Sunol, CA, USA']) {
      const item = new FakeNode('div', { className: 'pac-item', textContent: t });
      item._visible = false;
      container.append(item);
    }
  });
  let downs = 0;
  street.addEventListener('keydown', (e) => {
    if (e.keyCode === 40) downs++;
    if (e.keyCode === 13 && downs) { street.value = '5001 Sheridan St'; zip.value = '52806'; city.value = 'Davenport'; }
  });
  const record = { applicant: {}, garaging: { street: '5001 Sheridan St', city: 'Davenport', state: 'IA', zip: '52806' }, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 8 });
  assert.equal(street.value, '5001 Sheridan St');
  assert.equal(zip.value, '52806');
  assert.equal(report.failed.length, 0);
  assert.ok(!report.kept.some((x) => x.differs));
});

async function googleClickFallback(takenStreet) {
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const street = makeInput({ id: `f_U${'A'.repeat(32)}27E_1_1`, ariaLabel: 'Street Address', attrs: { fieldref: 'PrimaryBusinessAddressOutputNonShredded.StreetAddressDup' } });
  const zip = makeInput({ id: `f_U${'A'.repeat(32)}284_1_1`, ariaLabel: 'Zip Code', attrs: { fieldref: 'PrimaryBusinessAddressInput.ZipCode' } });
  const city = makeInput({ id: `f_U${'A'.repeat(32)}286_1_1`, ariaLabel: 'City', attrs: { fieldref: 'PrimaryBusinessAddressInput.City' } });
  h.document.body.append(street, zip, city);
  const container = new FakeNode('div', { className: 'pac-container' });
  container._visible = false;
  h.document.body.append(container);
  let clicked = 0;
  // Offer suggestions ONLY when fallback (street-only, no comma) is typed; ignore ArrowDown+Enter so click fallback must run.
  street.addEventListener('input', () => {
    if (street.value.includes(',')) return;
    const item = new FakeNode('div', { className: 'pac-item', textContent: '5001 Sheridan Street Davenport, IA 52806' });
    item._visible = false;
    item.click = () => {
      clicked++;
      street.value = takenStreet;
      zip.value = '52806';
      city.value = 'DAVENPORT';
    };
    container.append(item);
  });
  const record = { applicant: {}, garaging: { street: '5001 Sheridan St', city: 'Davenport', state: 'IA', zip: '52806' }, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 8 });
  assert.equal(clicked, 1, 'fallback retry must click .pac-item when ArrowDown+Enter leaves el.value === fallback');
  return { street, zip, report };
}

test('Google address autocomplete (.pac-item) after fallback retry clicks the suggestion when arrow+enter is ignored', async () => {
  const { street, zip, report } = await googleClickFallback('5001 SHERIDAN ST');
  assert.equal(street.value, '5001 SHERIDAN ST');
  assert.equal(zip.value, '52806');
  assert.equal(report.failed.length, 0);
});

test('Google address autocomplete: the click fallback rejects a different house number', async () => {
  const { street, report } = await googleClickFallback('5002 SHERIDAN ST');
  assert.equal(street.value, '5002 SHERIDAN ST');
  assert.equal(report.failed.find((x) => x.q === '27E')?.code, 'address.no-suggestion');
  assert.ok(!report.filled.some((x) => x.q === '27E'));
});

// Fill audit, 2026-12-22. Google's list as the keyboard drives it: each ArrowDown goes one down, Enter
// takes that one (the driver sent one ArrowDown whichever suggestion it had matched, and matched a house
// number anywhere in the text: "5001" in "15001 …").
function googleSuggestions(suggestions, { visible = false, redraw = false, garaging = { street: '5001 Sheridan St', city: 'Davenport', state: 'IA', zip: '52806' } } = {}) {
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const box = (q, label, ref) => makeInput({ id: `f_U${'A'.repeat(32)}${q}_1_1`, ariaLabel: label, attrs: { fieldref: ref } });
  const streetBox = () => box('27E', 'Street Address', 'PrimaryBusinessAddressOutputNonShredded.StreetAddressDup');
  let street = streetBox();
  const zip = box('284', 'Zip Code', 'PrimaryBusinessAddressInput.ZipCode');
  const city = box('286', 'City', 'PrimaryBusinessAddressInput.City');
  h.document.body.append(street, zip, city);
  const container = new FakeNode('div', { className: 'pac-container' });
  container._visible = visible;
  h.document.body.append(container);
  let at = -1;
  street.addEventListener('input', () => {
    if (container.children.length) return;
    for (const s of suggestions) {
      const item = new FakeNode('div', { className: 'pac-item', role: 'option' });
      item._visible = visible;
      item.append(new FakeNode('span', { className: 'pac-item-query', textContent: s.query }),
        new FakeNode('span', { textContent: s.secondary }));
      container.append(item);
    }
  });
  street.addEventListener('keydown', (e) => {
    if (e.keyCode === 40) at++;
    const s = suggestions[at];
    if (e.keyCode !== 13 || !s) return;
    if (redraw) {
      const replacement = streetBox();
      h.document.body.replaceChild(replacement, street);
      street = replacement;
    }
    street.value = s.street;
    zip.value = s.zip;
    city.value = s.city;
  });
  const record = { applicant: {}, garaging, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  return { get street() { return street; }, zip, city, fill: (options = {}) => h.kit.fill(buildPlan(record, progressive), { maxRounds: 8, ...options }) };
}
const RIGHT = { query: '5001 Sheridan Street', secondary: 'Davenport, IA, USA', street: '5001 Sheridan St', zip: '52806', city: 'Davenport' };
const WRONG_STATE = { query: '5001 Sheridan Road', secondary: 'Sunol, CA, USA', street: '5001 Sheridan Rd', zip: '94586', city: 'Sunol' };
const WRONG_NUMBER = { query: '15001 Sheridan Avenue', secondary: 'Moline, IL, USA', street: '15001 Sheridan Ave', zip: '61265', city: 'Moline' };

test('Google address autocomplete: the suggestion for this address is taken wherever it is in the list', async () => {
  for (const other of [
    WRONG_NUMBER, WRONG_STATE,
    { ...RIGHT, secondary: 'Ames, IA, USA', zip: '50010', city: 'Ames' },
  ]) {
    const page = googleSuggestions([other, RIGHT]);
    const report = await page.fill();
    assert.deepEqual([page.street.value, page.zip.value, page.city.value], ['5001 Sheridan St', '52806', 'Davenport'], other.secondary);
    assert.equal(report.failed.length, 0, other.secondary);
    assert.ok(!report.kept.some((x) => x.differs), other.secondary);
  }
});

test('Google address autocomplete: a visible wrong-state suggestion cannot be picked as a generic option', async () => {
  const page = googleSuggestions([WRONG_STATE], { visible: true });
  for (const pass of [1, 2]) {
    const report = await page.fill();
    assert.equal(page.street.value, '5001 Sheridan St');
    assert.equal(report.failed.find((x) => x.q === '27E')?.code, 'address.no-suggestion', `fill ${pass}`);
  }
});

test('Google address autocomplete: an exact town cannot promote a different street', async () => {
  const alternate = { ...RIGHT, secondary: 'Riverdale, IA, USA', city: 'Riverdale' };
  for (const street of ['5001 Sherman Street', '5001 Sheridan Road']) {
    const wrong = { ...RIGHT, query: street, street };
    const page = googleSuggestions([alternate, wrong]);
    const report = await page.fill();
    assert.equal(page.street.value, RIGHT.street);
    assert.ok(report.filled.some((x) => x.q === '27E'));
    const onlyWrong = googleSuggestions([wrong]);
    const rejected = await onlyWrong.fill();
    assert.equal(rejected.failed.find((x) => x.q === '27E')?.code, 'address.no-suggestion');
    assert.equal(onlyWrong.street.value, RIGHT.street);
  }
});

test('Google address autocomplete: the house number includes its letter, even after a place name', async () => {
  const garaging = { street: '12A Main St', city: 'Davenport', state: 'IA', zip: '52806' };
  const right = { ...RIGHT, query: '12a Main Street', street: '12A MAIN ST' };
  for (const wrong of [
    { ...RIGHT, query: '12B Main St', street: '12B Main St' },
    { ...RIGHT, query: 'Main Plaza', secondary: '12 Main St, Davenport, IA, USA', street: '12 Main St' },
  ]) {
    const page = googleSuggestions([wrong, right], { garaging });
    const report = await page.fill();
    assert.equal(page.street.value, right.street);
    assert.equal(report.failed.length, 0);
  }
});

test('Google address autocomplete: a different letter on the selected house number fails verification', async () => {
  const garaging = { street: '12A Main St', city: 'Davenport', state: 'IA', zip: '52806' };
  const page = googleSuggestions([{ ...RIGHT, query: '12A Main Street', street: '12B Main St' }], { garaging });
  const report = await page.fill();
  assert.equal(report.failed.find((x) => x.q === '27E')?.code, 'address.no-suggestion');
  assert.ok(!report.filled.some((x) => x.q === '27E'));
});

test('Google address autocomplete: verify a reformatted street even when the number is unchanged', async () => {
  const wrong = googleSuggestions([{ ...RIGHT, street: '5001 Sherman St' }]);
  assert.equal((await wrong.fill()).failed.find((x) => x.q === '27E')?.code, 'address.no-suggestion');
  const right = googleSuggestions([{ ...RIGHT, street: '5001 Sheridan Street Davenport, IA, USA' }]);
  assert.ok((await right.fill()).filled.some((x) => x.q === '27E'));
});

test('Google address autocomplete: verify the replacement box and keep its rejected value flagged', async () => {
  const page = googleSuggestions([{ ...RIGHT, street: '5002 Sheridan St' }], { redraw: true });
  const original = page.street;
  for (const pass of [1, 2]) {
    const report = await page.fill();
    assert.notEqual(page.street, original);
    assert.equal(page.street.value, '5002 Sheridan St');
    assert.equal(report.failed.find((x) => x.q === '27E')?.code, 'address.no-suggestion', `fill ${pass}`);
    assert.ok(![...report.filled, ...report.kept].some((x) => x.q === '27E'));
  }
  page.street.value = '5001 SHERIDAN STREET';
  assert.ok((await page.fill()).kept.some((x) => x.q === '27E'));
  const correct = googleSuggestions([RIGHT], { redraw: true });
  assert.ok((await correct.fill({ batch: true })).filled.some((x) => x.q === '27E'));
});

test('Google address autocomplete: prefer the whole town over a street name or part of another town', async () => {
  for (const [street, other] of [['123 York Road', 'Dover'], ['123 Main St', 'New York'], ['123 Main St', 'Yorktown']]) {
    const garaging = { street, city: 'York', state: 'PA', zip: '17401' };
    const row = (city) => ({ ...garaging, city, query: street, secondary: `${city}, PA, USA` });
    const page = googleSuggestions([row(other), row('York')], { garaging });
    const report = await page.fill();
    assert.equal(page.city.value, 'York', other);
    assert.equal(report.failed.length, 0, other);
  }
});

test('Google address autocomplete: a wrong street stays rejected across fills until the agent corrects it', async () => {
  const page = googleSuggestions([{ ...RIGHT, street: '5002 Sheridan St' }]);
  for (const pass of [1, 2]) {
    const report = await page.fill();
    assert.equal(page.street.value, '5002 Sheridan St');
    assert.equal(report.failed.find((x) => x.q === '27E')?.code, 'address.no-suggestion', `fill ${pass}`);
    assert.ok(!report.kept.some((x) => x.q === '27E'));
  }
  page.street.value = '5001 SHERIDAN STREET';
  const corrected = await page.fill();
  assert.equal(page.street.value, '5001 SHERIDAN STREET');
  assert.equal(corrected.failed.length, 0);
  assert.ok(corrected.kept.some((x) => x.q === '27E'));
});

test('Google address autocomplete: with no suggestion for this address none is taken, and the street is the agent\'s', async () => {
  const page = googleSuggestions([WRONG_NUMBER]);
  const report = await page.fill();
  assert.equal(page.street.value, '5001 Sheridan St', 'the intake\'s street, as typed');
  assert.deepEqual([...report.failed.map((x) => x.code)], ['address.no-suggestion']);
  assert.match(report.failed[0].reason, /none of the page's address suggestions/);
});

test('Google address autocomplete: a suggestion Google names in its own way is still taken', async () => {
  // The town as Google calls it, or a place's name before the address: no other suggestion fits better.
  for (const [query, secondary] of [
    ['5001 Sheridan Street', 'Riverdale, IA, USA'],
    ['5001 Sheridan Street NW', ''],
    ['Sheridan Plaza', '5001 Sheridan Street, Davenport, IA, USA'],
  ]) {
    const page = googleSuggestions([{ ...RIGHT, query, secondary }]);
    const report = await page.fill();
    assert.equal(page.zip.value, '52806', query);
    assert.equal(report.failed.length, 0, query);
  }
});

test('labels: our own mark tooltip and a date picker calendar are never taken as the question', async () => {
  const h = harness();
  const wrapper = new FakeNode('div');
  const field = makeInput({ id: 'agnecyName' });
  wrapper.append(field);
  h.document.body.append(wrapper);
  // A first fill marks the unfamiliar field with our tooltip.
  await h.kit.fill([], { maxRounds: 1 });
  assert.match(field.getAttribute('title') ?? '', /^Rater Autofill:/);
  const again = await h.kit.fill([], { maxRounds: 1, keepMarks: true });
  assert.equal(again.unknown[0].label, 'agnecy name', 'falls back to the field id, not our tooltip');
});

test('type-ahead list (select2): types the search, picks the single result that matches; several or none go to the agent', async () => {
  for (const [results, expectOk] of [[['484122 - General freight trucking, long-distance, less-than-truckload (LTL)', '484121 - General freight trucking, long-distance, truckload'], true], [['484110 - Local'], false]]) {
    const h = harness();
    const select = new SelectNode([{ text: '', value: '' }], { id: 'classCodeAndDescription', ariaLabel: 'Classification' });
    const container = new FakeNode('span', { className: 'select2 select2-container' });
    const opener = new FakeNode('span', { className: 'select2-selection' });
    container.append(opener);
    h.document.body.append(select, container);
    opener.addEventListener('mousedown', () => {
      const search = makeInput({ className: 'select2-search__field' });
      search.className = 'select2-search__field';
      search.addEventListener('keyup', () => {
        for (const text of results) {
          const li = new FakeNode('li', { className: 'select2-results__option', textContent: text });
          li.addEventListener('mouseup', () => { select.append(new FakeNode('option', { textContent: text })); select.options = [...select.options, { text, value: text.slice(0, 6) }]; select.value = text.slice(0, 6); });
          h.document.body.append(li);
        }
      });
      h.document.body.append(search);
    });
    const report = await h.kit.fill([{ id: 'cls', selector: '#classCodeAndDescription', path: 'x.cls', kind: 'search-select', value: '484122', search: '484122' }], { maxRounds: 3 });
    if (expectOk) assert.equal(report.filled.length, 1, JSON.stringify(report.failed));
    else assert.match(report.failed[0].reason, /no confident match/);
  }
});

// Audit 2026-11-07, ENG-08; the maintainer, 2026-11-07: an option match the engine isn't sure of is
// a check item (amber), never green. A yes/no answer is Yes or No (or an alias) only, and the
// fallbacks match whole words.
const choiceSelect = (h, id, texts, value = '') => {
  const select = new SelectNode([{ text: '', value: '' }, ...texts.map((text) => ({ text, value: text }))], { id, ariaLabel: id, value });
  h.document.body.append(select);
  return select;
};

// W48-05: Progressive's Add Trailer Make list without the intake's make is the agent's, with the
// rule's note, and Not Listed is never picked for them; a listed make is still picked.
test('a trailer make the list lacks is the agent\'s with its note, never Not Listed; a listed one is picked', async () => {
  const rule = progressive.rules.find((r) => r.field === 'RiskInput.MakeCode');
  const step = (value) => ({ id: 'make', selector: '#make', path: 'trailers[0].make', name: 'Make', kind: 'choice', value, unofferedNote: rule.unofferedNote });
  const h = harness();
  const select = choiceSelect(h, 'make', ['Great Dane', 'Wabash', 'Not Listed']);
  const report = await h.kit.fill([step('ACME TRAILERWORKS')], { maxRounds: 3 });
  assert.equal(select.value, '', 'Not Listed stays the agent\'s pick');
  assert.deepEqual([report.failed.length, report.filled.length], [0, 0]);
  assert.deepEqual(plain(report.noData.map((x) => [x.note, x.manualOnly])), [[rule.unofferedNote, true]]);
  const listed = harness();
  const wabash = choiceSelect(listed, 'make', ['Great Dane', 'Wabash', 'Not Listed']);
  assert.equal((await listed.kit.fill([step('WABASH')], { maxRounds: 3 })).filled.length, 1);
  assert.equal(wabash.value, 'Wabash');
});

// W53-11 (TNI, 2026-12-19): a personal-auto liability limit below every limit the state's list offers
// (25/50/25 where MI, TX and GA start higher) takes the list's lowest, as a TNI standard replacing the
// intake's limit, named in the report. Never a limit missing from the middle or above the top, never
// "None", and only for a step that asks for it (`belowMinimum`).
test('a split liability limit below every offered one takes the lowest offered, as a TNI standard the report names', async () => {
  const step = (value, extra = {}) => ({ id: 'bipd', selector: '#bipd', path: 'coverage.liabilityLimit', name: 'BI/PD liability limit', kind: 'choice', value, source: 'derived', belowMinimum: true, ...extra });
  const h = harness();
  const select = choiceSelect(h, 'bipd', ['None', '30/60/25', '50/100/25', '50/100/50', '100 CSL']);
  const report = await h.kit.fill([step('25/50/25')], { maxRounds: 6 });
  assert.equal(select.value, '30/60/25');
  assert.deepEqual([report.failed.length, report.filled.length], [0, 1]);
  const done = report.filled[0];
  assert.deepEqual([done.standard, done.source], [true, 'standard']);
  assert.match(done.said, /25\/50\/25.*below every limit.*TNI standard.*30\/60\/25/);
  // The agent sees it as a check naming the intake's limit it replaced, beside the standard's mark.
  assert.deepEqual(plain(report.checks.map((x) => [x.name, x.standard, /25\/50\/25.*30\/60\/25/.test(x.note)])), [['BI/PD liability limit', true, true]]);
  // A list priced in a different last figure (MI: 25/50/27.5) is the same case.
  const mi = harness();
  const miSelect = choiceSelect(mi, 'bipd', ['25/50/27.5', '50/100/27.5', '100/300/100', '100 CSL']);
  assert.equal((await mi.kit.fill([step('25/50/25')], { maxRounds: 6 })).filled.length, 1);
  assert.equal(miSelect.value, '25/50/27.5');
  // Counterexamples: the limit offered is picked as before; one missing from the middle, one above
  // the top, a list of nothing but None, and a step that doesn't ask for it, are left unanswered.
  const exact = harness();
  const exactSelect = choiceSelect(exact, 'bipd', ['30/60/25', '25/50/25', '50/100/50']);
  assert.equal((await exact.kit.fill([step('25/50/25')], { maxRounds: 6 })).filled[0].standard, false);
  assert.equal(exactSelect.value, '25/50/25');
  for (const [texts, value, extra] of [
    [['30/60/25', '100/300/100'], '50/100/50', {}],
    [['30/60/25', '50/100/25'], '250/500/250', {}],
    [['None', '100 CSL'], '25/50/25', {}],
    [['30/60/25', '50/100/25'], '25/50/25', { belowMinimum: false }],
    // Below in one figure, above in another: not below every limit.
    [['30/40/25', '50/100/25'], '25/50/25', {}],
  ]) {
    const hh = harness();
    const sel = choiceSelect(hh, 'bipd', texts);
    const rep = await hh.kit.fill([step(value, extra)], { maxRounds: 6 });
    assert.equal(sel.value, '', `${texts.join(', ')} for ${value}: nothing is picked`);
    assert.deepEqual([rep.filled.length, rep.failed.length], [0, 1], texts.join(', '));
  }
});

// W53-04: GEICO PA's "Do you currently have auto insurance?" offered only "No, <reason>": No is the agent's
// alone, with the rule's note and no reason picked; a plain "No" in the list is still picked.
test('GEICO PA currently insured: No with only "No, <reason>" options is the agent\'s; a plain No is picked', async () => {
  const rule = geicoPa.rules.find((r) => r.field === 'GiveCurrentAutoInsuranceStatus');
  const uninsured = { priorInsurance: [{ currentlyInsured: false, carrier: null, limit: null, insuredFor: null, expiration: null }], notes: { text: null } };
  const note = rule.unofferedNote(uninsured);
  assert.ok(note);
  const step = { id: 'ins', selector: '#ins', path: 'priorInsurance[0].currentlyInsured', name: 'Do you currently have auto insurance?', kind: 'choice', value: 'No', unofferedNote: note, exactOnly: rule.exactOnly };
  const h = harness();
  const select = choiceSelect(h, 'ins', ['Yes', 'No, I haven\'t needed insurance', 'No, I was deployed (Military/Government)']);
  const report = await h.kit.fill([step], { maxRounds: 3 });
  assert.equal(select.value, '', 'no reason is picked');
  assert.deepEqual([report.failed.length, report.filled.length], [0, 0]);
  assert.deepEqual(plain(report.noData.map((x) => [x.note, x.manualOnly])), [[note, true]]);
  // Even a list with a single "No, <reason>" never has its one reason picked for the agent.
  const single = harness();
  const one = choiceSelect(single, 'ins', ['Yes', 'No, I haven\'t needed insurance']);
  const rep1 = await single.kit.fill([step], { maxRounds: 3 });
  assert.deepEqual([one.value, rep1.filled.length, rep1.failed.length, rep1.noData.length], ['', 0, 0, 1]);
  const plainNo = harness();
  const withNo = choiceSelect(plainNo, 'ins', ['Yes', 'No, I haven\'t needed insurance', 'No']);
  assert.equal((await plainNo.kit.fill([step], { maxRounds: 3 })).filled.length, 1);
  assert.equal(withNo.value, 'No');
});

test('a yes/no answer never takes an option only beginning with the word: "No" is not "Not sure", "None" or "Not applicable"', async () => {
  for (const other of ['Not sure', 'None', 'Not applicable']) {
    const h = harness();
    const select = choiceSelect(h, 'q', ['Yes', other]);
    const report = await h.kit.fill([{ id: 'q', selector: '#q', path: 'x.q', name: 'Question', kind: 'bool', value: false }], { maxRounds: 3 });
    assert.equal(select.value, '', `"${other}" is not No`);
    assert.equal(report.filled.length, 0);
    assert.match(report.failed[0]?.reason ?? '', /no option matches/);
  }
  // Yes and No themselves, and an explicit alias, still match (and are no check).
  const h = harness();
  const plain = choiceSelect(h, 'plain', ['Yes', 'No', 'Not sure']);
  const aliased = choiceSelect(h, 'aliased', ['Yes', 'Not applicable']);
  const report = await h.kit.fill([
    { id: 'plain', selector: '#plain', path: 'x.plain', name: 'Plain', kind: 'bool', value: false },
    { id: 'aliased', selector: '#aliased', path: 'x.aliased', name: 'Aliased', kind: 'bool', value: false, choiceAliases: ['Not applicable'] },
  ], { maxRounds: 3 });
  assert.deepEqual([plain.value, aliased.value], ['No', 'Not applicable']);
  assert.equal(report.checks.length, 0);
});

test('a choice\'s fallbacks match whole words, and an option matched by one is filled and checked (amber), naming how and what', async () => {
  const h = harness();
  const caravan = choiceSelect(h, 'caravan', ['Caravan', 'Box Truck']);
  const tower = choiceSelect(h, 'tower', ['Tower', 'Box Truck']);
  const box = choiceSelect(h, 'box', ['Box Truck (Straight)', 'Tractor']);
  const cargo = choiceSelect(h, 'cargo', ['Trucking - Hazmat', 'Towing']);
  const exact = choiceSelect(h, 'exact', ['Box Truck', 'Box Truck (Straight)']);
  const report = await h.kit.fill([
    { id: 'caravan', selector: '#caravan', path: 'x.caravan', name: 'Van type', kind: 'choice', value: 'Van' },
    { id: 'tow', selector: '#tower', path: 'x.tow', name: 'Tow', kind: 'choice', value: 'Tow' },
    { id: 'box', selector: '#box', path: 'x.box', name: 'Vehicle type', kind: 'choice', value: 'Box Truck' },
    { id: 'cargo', selector: '#cargo', path: 'x.cargo', name: 'Operations', kind: 'choice', value: 'Hazmat' },
    { id: 'exact', selector: '#exact', path: 'x.exact', name: 'Exact type', kind: 'choice', value: 'Box Truck' },
  ], { maxRounds: 4 });
  assert.deepEqual([caravan.value, tower.value], ['', ''], '"Van" is no word of "Caravan", nor "Tow" of "Tower"');
  assert.equal(box.value, 'Box Truck (Straight)');
  assert.equal(cargo.value, 'Trucking - Hazmat');
  assert.equal(exact.value, 'Box Truck');
  const checked = Object.fromEntries(report.checks.map((x) => [x.path, x]));
  assert.deepEqual(Object.keys(checked).sort(), ['x.box', 'x.cargo'], 'the exact answer is no check');
  assert.equal(checked['x.box'].matched, 'prefix');
  assert.match(checked['x.box'].note, /no option reads exactly "Box Truck", so "Box Truck \(Straight\)" was chosen, the only one beginning with it/);
  assert.equal(checked['x.cargo'].matched, 'contains');
  assert.match(checked['x.cargo'].note, /"Trucking - Hazmat" was chosen, the only one containing it/);
  assert.equal(report.filled.find((x) => x.path === 'x.box')?.matched, 'prefix', 'the filled item says how too');
  assert.equal(box.getAttribute('data-rater-autofill'), 'needs', 'marked amber on the page');
  // The next fill finds it held: kept, and checked again.
  const again = await h.kit.fill([{ id: 'box', selector: '#box', path: 'x.box', name: 'Vehicle type', kind: 'choice', value: 'Box Truck' }], { maxRounds: 3 });
  assert.equal(again.kept.length, 1);
  assert.match(again.checks[0]?.note ?? '', /the page's "Box Truck \(Straight\)" was kept, the only one beginning with it/);
});

test('Progressive\'s current BI limit: the intake\'s "State Minimum" fills "State Minimum or less" as its alias, with no check', async () => {
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [{ type: 'Commercial Auto', carrier: 'Acme Mutual', limit: 'State Minimum', expiration: '12/01/2099' }], coverage: {}, claims: {} };
  const planned = buildPlan(record, progressive).find((s) => s.q === '95');
  const h = harness();
  const select = choiceSelect(h, 'bi', ['Physical Damage Only', 'State Minimum or less', '$25,000 person/$50,000 accident']);
  const report = await h.kit.fill([{ ...planned, selector: '#bi', field: undefined, ask: undefined, pages: undefined }], { maxRounds: 3 });
  assert.equal(select.value, 'State Minimum or less');
  assert.equal(report.filled.length, 1);
  assert.equal(report.filled[0].matched, undefined);
  assert.equal(report.checks.length, 0, 'an alias is exact: green, not amber');
});

test('a type-ahead pick holds its answer by the write\'s rule: one reading exactly so wins, one only containing it is checked', async () => {
  const typeAhead = (h, listed, held, results) => {
    const select = new SelectNode([{ text: '', value: '' }, ...listed.map((text) => ({ text, value: text }))], { id: 'cls', ariaLabel: 'Classification', value: held });
    const container = new FakeNode('span', { className: 'select2 select2-container' });
    const opener = new FakeNode('span', { className: 'select2-selection' });
    container.append(opener);
    h.document.body.append(select, container);
    opener.addEventListener('mousedown', () => {
      const search = makeInput({ className: 'select2-search__field' });
      search.addEventListener('keyup', () => {
        for (const text of results) {
          const li = new FakeNode('li', { className: 'select2-results__option', textContent: text });
          li.addEventListener('mouseup', () => {
            if (!select.options.some((o) => o.value === text)) { const o = new OptionNode(text); select.options.push(o); select.append(o); }
            select.value = text;
          });
          h.document.body.append(li);
        }
      });
      h.document.body.append(search);
    });
    return select;
  };
  const step = { id: 'cls', selector: '#cls', path: 'x.cls', name: 'Classification', kind: 'search-select', value: 'Trucking', search: 'Trucking' };
  // Replace existing answers: "Trucking - Hazmat" beside an option reading "Trucking" is not the answer.
  let h = harness();
  let select = typeAhead(h, ['Trucking', 'Trucking - Hazmat'], 'Trucking - Hazmat', ['Trucking', 'Trucking - Hazmat']);
  let report = await h.kit.fill([step], { maxRounds: 3, overwrite: true });
  assert.equal(select.value, 'Trucking');
  assert.equal(report.checks.length, 0);
  // Only "Trucking - Hazmat" offered: picked as the one containing it, and checked.
  h = harness();
  select = typeAhead(h, [], '', ['Trucking - Hazmat', 'Towing']);
  report = await h.kit.fill([step], { maxRounds: 3 });
  assert.equal(select.value, 'Trucking - Hazmat');
  assert.equal(report.checks[0]?.matched, 'contains');
  // A stale option left in the <select> from an earlier search ("Trucking - Local") is no rival:
  // the write judged the one result among the list's live results (Claude review of PR #360).
  h = harness();
  select = typeAhead(h, ['Trucking - Local'], '', ['Trucking - Hazmat', 'Towing']);
  report = await h.kit.fill([step], { maxRounds: 3 });
  assert.equal(select.value, 'Trucking - Hazmat');
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  assert.equal(report.checks[0]?.matched, 'contains');
});

test('a dropdown with no usable label is found by one of its options', async () => {
  const h = harness();
  const carrier = new SelectNode([{ text: '', value: '' }, { text: 'ALLIANZ', value: 'a' }, { text: 'NO PRIOR', value: 'np' }], { id: 'x1', ariaLabel: 'Delete Coverage' });
  h.document.body.append(carrier);
  await h.kit.fill([{ id: 'np', withOption: 'NO PRIOR', path: 'x.np', kind: 'choice', value: 'NO PRIOR' }], { maxRounds: 2 });
  assert.equal(carrier.value, 'np');
});

test('an answer the page clears or overwrites after it was kept is given again; a step marked replace overwrites a lookup value', async () => {
  const h = harness();
  const year = makeInput({ id: 'licenseYear', ariaLabel: 'License Year (First issued)' });
  const body = makeInput({ id: 'bodyType', ariaLabel: 'Body Type', value: 'STRAIGHT TRUCK' });
  h.document.body.append(year, body);
  let cleared = 0;
  year.addEventListener('change', () => { if (!cleared++) setTimeout(() => { year.value = ''; }, 300); });
  const report = await h.kit.fill([
    { id: 'year', selector: '#licenseYear', path: 'x.year', kind: 'text', value: '1985' },
    { id: 'body', selector: '#bodyType', path: 'x.body', kind: 'text', value: 'Box Truck', replace: true },
  ], { maxRounds: 8 });
  assert.equal(year.value, '1985', 'filled again after the page cleared it');
  assert.equal(body.value, 'Box Truck', "the intake's body type replaces the lookup's");
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  assert.ok(!report.kept.some((x) => x.differs));
});

test('Save & Continue counts as Continue; Save & Exit and Submit never do', async () => {
  for (const [text, expected] of [['Save & Continue', true], ['Save & Exit', false], ['Submit', false]]) {
    const h = harness({ pathname: '/application/businessauto' });
    const button = addButton(h, text);
    button.onclick = () => { button._clicked = true; };
    await h.kit.fill([], { maxRounds: 1, advance: { text: '^(save\\s*(&|and)\\s*continue|save & exit|submit)$' } });
    assert.equal(!!button._clicked, expected, text);
  }
  // Its aria-label or title saying "Save & Continue" again is Continue too: each name is read on
  // its own, so the words don't make "Save" a commit word (CodeRabbit on #491).
  const h = harness({ pathname: '/application/businessauto' });
  const button = addButton(h, 'Save & Continue');
  button.setAttribute('aria-label', 'Save & Continue');
  button.setAttribute('title', 'Save and continue');
  button.onclick = () => { button._clicked = true; };
  await h.kit.fill([], { maxRounds: 1, advance: { text: '^(save\\s*(&|and)\\s*continue)$' } });
  assert.equal(!!button._clicked, true, 'a repeated Save & Continue name');
});

test('a field the page fills itself (emptyNote) is flagged only when it stays empty', async () => {
  for (const value of ['', '14500']) {
    const h = harness();
    const gvw = makeInput({ id: 'gvw', ariaLabel: 'Gross Vehicle Weight (GVW)', value });
    h.document.body.append(gvw);
    const report = await h.kit.fill([{ id: 'gvw', selector: '#gvw', path: 'x.gvw', kind: 'text', ignore: true, emptyNote: 'enter it yourself' }], { maxRounds: 2 });
    assert.equal(report.noData.length, value ? 0 : 1, value || 'empty');
    assert.equal(report.unknown.length, 0);
  }
});

test('a default to confirm (warn) is filled, flagged yellow and holds Continue until the agent changes or dismisses it', async () => {
  const h = harness();
  const marital = new SelectNode([{ text: '', value: '' }, { text: 'SINGLE', value: 'S' }, { text: 'MARRIED', value: 'M' }], { id: 'marital', ariaLabel: 'Marital Status' });
  const next = addButton(h, 'Save & Continue');
  next.onclick = () => { next._clicked = true; };
  h.document.body.append(marital);
  const step = { id: 'm', selector: '#marital', path: 'x.marital', kind: 'choice', value: 'MARRIED', warn: 'Married was picked. Check it.' };
  const first = await h.kit.fill([step], { maxRounds: 3, advance: { text: '^save & continue$' } });
  assert.equal(marital.value, 'M');
  assert.equal(first.checks.length, 1);
  assert.ok(first.blockers.some((b) => /^check: /.test(b)));
  assert.ok(!next._clicked, 'Continue waits for the agent');
  const again = await h.kit.fill([step], { maxRounds: 3, advance: { text: '^save & continue$' } });
  assert.equal(again.checks.length, 1, 'still flagged on a later fill while it is our default');
  assert.ok(!next._clicked);
  await h.kit.fill([step], { maxRounds: 3, skip: [again.checks[0].key], advance: { text: '^save & continue$' } });
  assert.ok(next._clicked, 'dismissed (or changed) by the agent: Continue');
});

// Audit 2026-11-07, LIVE-01: a live row says where its answer came from (`source`), so the panel
// tags the agent's own default while the fill runs, as the report does.
test('progress rows carry each answer\'s source', async () => {
  const run = async (source) => {
    const h = harness();
    const a = makeInput({ id: 'a', ariaLabel: 'First' });
    const b = makeInput({ id: 'b', ariaLabel: 'Second' });
    h.document.body.append(a, b);
    let during = null;
    b.addEventListener('change', () => { during = h.kit.progress(); });
    await h.kit.fill([
      { id: 'a', selector: '#a', path: 'x.a', kind: 'text', value: 'one', source, standard: false },
      { id: 'b', selector: '#b', path: 'x.b', kind: 'text', value: 'two', source: 'intake' },
    ], { maxRounds: 2 });
    return Array.from(during.rows, (r) => [r.key, r.source]);
  };
  assert.deepEqual(await run('agent-default'), [['a', 'agent-default']]);
  assert.deepEqual(await run('intake'), [['a', 'intake']]);
});

// Audit 2026-11-07, LIVE-08: progress says how far the fill has got on the page, the questions
// judged and the fields read, so the panel's bar can say "about 1 of 2".
test('progress says how many questions the fill has judged of the fields it read', async () => {
  const h = harness();
  const a = makeInput({ id: 'a', ariaLabel: 'First' });
  const b = makeInput({ id: 'b', ariaLabel: 'Second' });
  h.document.body.append(a, b);
  let during = null;
  a.addEventListener('change', () => { during = h.kit.progress(); });
  await h.kit.fill([
    { id: 'a', selector: '#a', path: 'x.a', kind: 'text', value: 'one' },
    { id: 'b', selector: '#b', path: 'x.b', kind: 'text', value: 'two' },
  ], { maxRounds: 2 });
  assert.equal(during.seen, 2);
  assert.ok(during.judged >= 0 && during.judged < 2, JSON.stringify(during));
});


// Live review 2026-10-09: a long fill had no way to stop it. The panel's Stop halts it the way an
// agent edit does: what is in stays, nothing more is filled, and Continue isn't clicked.
test('Stop halts a running fill after the answer going in; progress counts what is in', async () => {
  const h = harness();
  const a = makeInput({ id: 'a', ariaLabel: 'First' });
  const b = makeInput({ id: 'b', ariaLabel: 'Second' });
  const c = makeInput({ id: 'c', ariaLabel: 'Third' });
  const next = addButton(h, 'Continue');
  next.onclick = () => { next._clicked = true; };
  h.document.body.append(a, b, c);
  let during = null;
  b.addEventListener('change', () => { during = h.kit.progress(); assert.equal(h.kit.stop(), true); });
  assert.equal(h.kit.progress(), null, 'no fill running');
  assert.equal(h.kit.stop(), false, 'nothing to stop');
  const steps = [['a', 'one'], ['b', 'two'], ['c', 'three']].map(([id, value]) => ({ id, selector: `#${id}`, path: `x.${id}`, kind: 'text', value }));
  const report = await h.kit.fill(steps, { maxRounds: 3, advance: { text: '^continue$' } });
  assert.equal(during?.filled, 1);
  assert.equal(a.value, 'one');
  assert.equal(c.value, '', 'nothing after Stop is filled');
  assert.equal(report.halted, true);
  assert.match(report.reason, /You stopped the fill/);
  assert.ok(!next._clicked, 'Continue is not clicked');
  assert.equal(h.kit.progress(), null, 'the fill is over');
});

// W53-01: Chrome keeps a page the agent left frozen (back/forward cache), its fill with it. Back brought
// both to life, and the fill went on: on AmWINS' start page it opened a second application.
test('a fill stops as its page is put away frozen, and goes on when the page is only leaving', async () => {
  for (const persisted of [true, false]) {
    const h = harness();
    /** @type {((e: { persisted: boolean }) => void)[]} */
    const listeners = [];
    const win = h.context.window;
    win.addEventListener = (type, fn) => { if (type === 'pagehide') listeners.push(fn); };
    win.removeEventListener = (type, fn) => { if (type === 'pagehide') listeners.splice(listeners.indexOf(fn), 1); };
    const a = makeInput({ id: 'a', ariaLabel: 'First' });
    const b = makeInput({ id: 'b', ariaLabel: 'Second' });
    h.document.body.append(a, b);
    a.addEventListener('change', () => { for (const fn of [...listeners]) fn({ persisted }); });
    const steps = [['a', 'one'], ['b', 'two']].map(([id, value]) => ({ id, selector: `#${id}`, path: `x.${id}`, kind: 'text', value }));
    const report = await h.kit.fill(steps, { maxRounds: 3 });
    assert.equal(a.value, 'one');
    assert.equal(b.value, persisted ? '' : 'two', persisted ? 'nothing is written after the page was put away' : 'the fill goes on');
    assert.equal(report.halted, persisted);
    assert.equal(listeners.length, 0, 'the listener goes with the fill');
  }
});

// Audit 2026-11-07 (ENG-02, LIVE-05): after Stop, the kit kept waiting for a quiet page for up to
// the wait's limit (15 s after an answer, 60 s around a helper), the dock saying it was stopping
// after the answer going in. Every wait of the kit's ends at its next wake once the fill stops.
test('Stop during a wait on a page that stays busy ends the fill within one wake, and nothing more is written', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  // The first answer's request never ends: the wait after it would run its whole 15 s.
  let busy = false;
  h.context.Ext.Ajax.isLoading = () => busy;
  let stoppedAt = null;
  addExtText(h, 'a', '2BA1', { onSet: () => {
    busy = true;
    setTimeout(() => { stoppedAt = clock.Date.now(); assert.equal(h.kit.stop(), true); }, 1000);
  } });
  const { input: second } = addExtText(h, 'b', '2BA2');
  const next = addButton(h, 'Continue');
  next.onclick = () => { next._clicked = true; };
  const report = await h.kit.fill([
    { id: 'one', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'First', kind: 'text', value: 'Yes' },
    { id: 'two', q: '2BA2', field: fieldOf('2BA2'), path: 'progressive.q2BA2', name: 'Second', kind: 'text', value: 'No' },
  ], { maxRounds: 3, advance: { text: '^continue$' } });
  const after = clock.Date.now() - stoppedAt;
  assert.ok(stoppedAt != null);
  assert.ok(after <= 100, `the fill ended ${after} ms after Stop`);
  assert.equal(report.halted, true);
  assert.match(report.reason, /You stopped the fill/);
  assert.equal(second.value, '', 'nothing after Stop is written');
  assert.ok(!next._clicked, 'Continue is not clicked');
  assert.equal(h.kit.progress(), null, 'the fill is over');
});

// Audit 2026-11-07, UX-03: a panel closed while it filled left the fill running, and a fill begun
// from the reopened panel ran beside it in the same frame, its Stop reaching only the new one. A
// fill that begins stops the one still running there; the worker's stopRun stops its run only.
test('a fill that begins stops one still running in its frame; stopRun stops only its own run', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  let busy = true;
  h.context.Ext.Ajax.isLoading = () => busy;
  const { input } = addExtText(h, 'a', '2BA1');
  const steps = [{ id: 'one', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'First', kind: 'text', value: 'Yes' }];
  // The orphan: waiting for the page to begin.
  const orphan = h.kit.fill(steps, { maxRounds: 3, run: 'old' });
  let second = null;
  setTimeout(() => { second = h.kit.fill(steps, { maxRounds: 3, run: 'new' }); }, 500);
  const left = await orphan;
  assert.equal(left.halted, true, 'the fill left running stops');
  assert.match(left.reason, /You stopped the fill/);
  // The new fill began only once the old one had ended (CodeRabbit on #478: two fills in one frame
  // shared its waits and cleanup); a moment later it runs.
  assert.equal(h.kit.progress(), null, 'not begun while the old one ran');
  await new Promise((r) => setTimeout(r, 100));
  // The worker's stop for the old run: the new fill keeps going.
  assert.equal(h.kit.stopRun('old'), false);
  assert.equal(h.kit.progress() != null, true, 'the new fill still runs');
  assert.equal(h.kit.stopRun('new'), true);
  const report = await second;
  assert.equal(report.halted, true);
  assert.equal(input.value, '', 'neither wrote anything');
  // A run stopped before it begins here halts as it starts.
  busy = false;
  assert.equal(h.kit.stopRun('later'), false);
  const late = await h.kit.fill(steps, { maxRounds: 3, run: 'later' });
  assert.equal(late.halted, true);
  assert.equal(input.value, '');
});

// CodeRabbit on #478: two fills waiting on the same one to end both began, the second over the first,
// so stopRun could no longer reach the first. Each takes over in turn: the newest is the one running.
test('two fills waiting on the same stopped fill take over in turn; only the newest runs', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  h.context.Ext.Ajax.isLoading = () => true;
  addExtText(h, 'a', '2BA1');
  const steps = [{ id: 'one', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'First', kind: 'text', value: 'Yes' }];
  const orphan = h.kit.fill(steps, { maxRounds: 3, run: 'old' });
  let b = null;
  let c = null;
  setTimeout(() => { b = h.kit.fill(steps, { maxRounds: 3, run: 'b' }); c = h.kit.fill(steps, { maxRounds: 3, run: 'c' }); }, 500);
  assert.equal((await orphan).halted, true);
  await new Promise((r) => setTimeout(r, 200));
  const first = await b;
  assert.equal(first.halted, true, 'the first to begin is stopped by the one after it');
  assert.match(first.reason, /You stopped the fill/, 'stopped, not left to wait out the page');
  assert.equal(h.kit.stopRun('b'), false, 'b has ended');
  assert.equal(h.kit.stopRun('c'), true, 'c is the one running, and stopRun reaches it');
  assert.equal((await c).halted, true);
  assert.equal(h.kit.progress(), null);
});

// CodeRabbit on #478: a fill whose first wait for the page threw left itself `running`, so every
// fill after it waited out the takeover and failed. It lets go as it throws.
test('a fill whose first wait throws is no longer running; the next fill begins at once', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  let broken = true;
  h.context.Ext.Ajax.isLoading = () => { if (broken) throw new Error('page script gone'); return false; };
  const { input } = addExtText(h, 'a', '2BA1');
  const steps = [{ id: 'one', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'First', kind: 'text', value: 'Yes' }];
  await assert.rejects(h.kit.fill(steps, { maxRounds: 3, run: 'thrown' }), /page script gone/);
  assert.equal(h.kit.progress(), null, 'not running');
  broken = false;
  const t0 = clock.Date.now();
  const report = await h.kit.fill(steps, { maxRounds: 3, run: 'next' });
  assert.ok(clock.Date.now() - t0 < 5000, `began at once, ${clock.Date.now() - t0} ms`);
  assert.ok(!report.halted, "not halted");
  assert.equal(input.value, 'Yes');
});

// CodeRabbit on #478: after a helper's fill left its settled page, the next fill's fresh-page check
// asks the page (Ext.Ajax.isLoading) before its first wait; one that threw there left it running.
test('a fill whose fresh-page check throws is no longer running either', async () => {
  const h = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
  addButton(h, 'Cargo Van').onclick = () => {
    h.context.location.search = '?pageName=AddVehicle';
    addExtText(h, 'c', '2BA1');
  };
  const tile = { id: 'tile', kind: 'action', action: 'vehicleTile:0', text: '^Cargo Van$', unique: true, label: 'Vehicle type', missing: 'Pick the vehicle yourself.',
    path: 'action.vehicleTile', name: 'Click vehicleTile', pages: [], after: [], afterActions: [], afterPages: [], unless: [] };
  const abs = { id: 'abs', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' };
  assert.equal((await h.kit.fill([tile], { maxRounds: 3 })).navigatedTo, 'AddVehicle');
  // The page's next call throws once: the fresh-page check's.
  let throwOnce = true;
  h.context.Ext.Ajax.isLoading = () => { if (throwOnce) { throwOnce = false; throw new Error('page script gone'); } return false; };
  await assert.rejects(h.kit.fill([abs], { maxRounds: 2 }), /page script gone/);
  assert.equal(throwOnce, false, 'it threw in the fresh-page check');
  assert.equal(h.kit.progress(), null, 'not running');
});

// Fill audit, 2026-12-22: Chrome gives a call that rejects no result and no error, as it does a page
// that left, so a fill that threw after answering was told "Nothing was filled or clicked".
test('a fill something throws in midway returns what it did, halted, with the error', async () => {
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const a = addExtText(h, 'U', '230', { ref: 'Test.A', caption: 'First question' });
  const b = addExtText(h, 'U', '231', { ref: 'Test.B', caption: 'Second question', row: '1_2' });
  // The first answer redraws the page: the second question's component has lost its input.
  const set = a.cmp.setValue;
  a.cmp.setValue = function (v) { set.call(this, v); b.cmp.getValue = () => 'x'; b.cmp.getRawValue = () => { throw new TypeError('Cannot read properties of null'); }; };
  const plan = [{ id: 'a', field: 'Test.A', path: 'x.a', name: 'A', kind: 'text', value: 'one' }, { id: 'b', field: 'Test.B', path: 'x.b', name: 'B', kind: 'text', value: 'two' }];
  const report = await h.kit.fill(plan, { maxRounds: 4 });
  assert.equal(a.input.value, 'one');
  assert.deepEqual([...report.filled.map((x) => x.stepId)], ['a']);
  assert.equal(report.halted, true);
  assert.match(report.reason, /hit an error on this page and stopped/);
  assert.match(report.crashed, /Cannot read properties of null/);
  assert.ok(report.blockers.includes(report.reason), 'nothing continues past it');
  assert.ok(report.timeline.length, 'with what it did before the error');
  assert.equal(h.kit.progress(), null, 'and it is no longer running');
});

test('a Progressive crash during verification reports the pending write as unverified', async () => {
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const a = addExtText(h, 'U', '230', { ref: 'Test.A', caption: 'First question' });
  const set = a.cmp.setValue;
  a.cmp.setValue = function (v) {
    set.call(this, v);
    h.context.Ext.Ajax.isLoading = () => { throw new Error('verification failed'); };
  };
  const report = await h.kit.fill([{ id: 'a', field: 'Test.A', path: 'x.a', name: 'A', kind: 'text', value: 'private answer' }]);
  assert.equal(a.input.value, 'private answer');
  assert.equal(report.crashed, 'verification failed');
  assert.equal(report.halted, true);
  assert.equal(report.filled.length, 0);
  assert.deepEqual(plain(report.failed.map((x) => x.stepId)), ['a']);
  assert.match(report.failed[0].reason, /check/i);
  const events = fillEvents([report], { carrier: 'progressive', page: 'BusinessOwnerInfo', view: 't1', overwrite: false, ms: 1, redact: (s) => s });
  assert.deepEqual(events.filter((e) => e.type === 'fill_field').map((e) => [e.path, e.result]), [['x.a', 'failed']]);
  assert.doesNotMatch(JSON.stringify(events), /private answer/);
});

test('a Progressive verification crash invalidates only the actions dependent on the original Rates write', async () => {
  for (const [page, next] of [['CoveragesRates', 'CoveragesRates'], ['CoveragesRates', 'Drivers'], ['BusinessOwnerInfo', 'CoveragesRates']]) {
    const h = harness({ ext: true, search: '?pageName=' + page });
    const a = addExtText(h, 'U', '230', { ref: 'Test.A', caption: 'Cargo limit' });
    const set = a.cmp.setValue;
    a.cmp.setValue = function (v) {
      set.call(this, v);
      h.context.Ext.Ajax.isLoading = () => {
        h.context.location.search = '?pageName=' + next;
        throw new Error('redraw during verification');
      };
    };
    const doneActions = ['recalculate', 'print', 'printSend', 'doneCargo', 'doneGl', 'paymentPlan'];
    const plan = [{ id: 'limit', field: 'Test.A', path: 'coverage.cargoLimit', name: 'Cargo limit',
      section: { id: 'cargo', part: 'section' }, kind: 'text', value: '75000' }];
    const report = await h.kit.fill(plan, { doneActions });
    assert.equal(a.input.value, '75000');
    assert.equal(report.crashed, 'redraw during verification');
    assert.deepEqual(plain(report.failed.map((x) => x.stepId)), ['limit']);
    assert.equal(report.filled.length, 0);
    assert.deepEqual(plain(report.invalidatedActions), page === 'CoveragesRates' ? ['recalculate', 'print', 'printSend', 'doneCargo'] : []);
    if (page !== next) continue;
    h.context.Ext.Ajax.isLoading = () => false;
    a.cmp.setValue = set;
    const clicked = [];
    const helpers = buildPlan({}, { id: 'synthetic', useGenericRules: false, rules: [], actions: [
      { id: 'recalculate', text: '^recalculate$' }, { id: 'print', text: '^print$' }, { id: 'doneGl', text: '^finish gl$' },
    ] });
    for (const name of ['Recalculate', 'Print', 'Finish GL']) addButton(h, name).onclick = () => clicked.push(name);
    const retry = await h.kit.fill([...plan, ...helpers], { doneActions: doneActions.filter((id) => !report.invalidatedActions.includes(id)) });
    assert.equal(retry.filled.length, 0, 'the page kept the first write');
    assert.deepEqual(clicked, ['Recalculate', 'Print']);
  }
});

test('a crash cannot split a client value at the message limit before the panel redacts it', async () => {
  const h = harness();
  const email = 'dispatch230@a-long-company.example';
  const message = 'x'.repeat(170) + ' ' + email;
  const add = h.document.addEventListener;
  h.document.addEventListener = function (type, ...rest) {
    if (type === 'click') throw new Error(message);
    return add.call(this, type, ...rest);
  };
  const report = await h.kit.fill([]);
  assert.ok(report.halted && report.crashed);
  const redact = redactor(redactionTerms({ applicant: { email } }));
  const logged = redact('kit error: ' + report.crashed).slice(0, 200);
  assert.doesNotMatch(logged, /dispatch230/);
});

test('a crash waiting for Continue halts without a retry unless the page actually changed', async () => {
  for (const moved of [false, true]) {
    const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
    addExtText(h, 'c', '2BA1');
    const cont = addButton(h, 'Continue');
    cont.onclick = () => {
      if (moved) h.context.location.search = '?pageName=AddVehicle';
      h.context.Ext.Ajax.isLoading = () => { throw new Error('server wait failed'); };
    };
    const report = await h.kit.fill([{ id: 'abs', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'Anti-lock brakes', kind: 'text', value: 'Yes' }],
      { maxRounds: 3, advance: { text: '^continue$', byForm: true } });
    assert.equal(report.crashed, 'server wait failed');
    assert.equal(report.halted, !moved);
    assert.equal(report.advanced, moved ? 'Continue' : undefined);
    if (!moved) assert.equal(report.advanceKey, undefined);
  }
});

test('an AmWINS crash keeps the starting step and only a known new heading counts as a move', async () => {
  for (const next of ['Vehicles', 'Edit driver', 'Drivers']) {
    const h = harness({ adapter: 'amwins', pathname: '/application/businessauto' });
    const heading = new FakeNode('h2', { textContent: 'Drivers' });
    const city = makeInput({ id: 'city', ariaLabel: 'City' });
    h.document.body.append(heading, city);
    city.addEventListener('change', () => {
      heading.textContent = next;
      h.document.body.append(new FakeNode('h3', { textContent: 'Confirm changes' }));
      city.getClientRects = () => { throw new Error('old form detached'); };
    });
    const report = await h.kit.fill([{ id: 'city', selector: '#city', path: 'driver.city', name: 'City', kind: 'text', value: 'Omaha' }],
      { batch: true, layoutSteps: amwins.layoutSteps });
    assert.equal(report.crashed, 'old form detached');
    assert.equal(report.stepKey, 'Drivers');
    assert.equal(report.halted, next !== 'Vehicles', next);
    assert.equal(report.navigatedStep, next === 'Vehicles' ? 'Vehicles' : undefined);
  }
});

test('a crash while GEICO redraws Drivers keeps the report under Vehicles', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const bar = geicoBar(h, 'Vehicles');
  const zip = geicoBox('GiveZip', 1, '5-Digit ZIP Code');
  h.document.body.append(zip);
  zip.addEventListener('change', () => {
    bar.go('Drivers & Incidents');
    zip.getClientRects = () => { throw new Error('old form detached'); };
  });
  const report = await h.kit.fill([{ id: 'zip', field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'text', value: '68102' }],
    { layoutSteps: geico.layoutSteps });
  assert.equal(report.crashed, 'old form detached');
  assert.equal(report.halted, false);
  assert.equal(report.stepKey, 'Vehicles');
  assert.equal(report.navigatedStep, 'Drivers & Incidents');
});

test('a fill something throws in after the page moved on is not halted, so the next page fills', async () => {
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const a = addExtText(h, 'U', '230', { ref: 'Test.A', caption: 'First question' });
  const set = a.cmp.setValue;
  // The answer moves the page on, and what is still drawn of the old one can't be read.
  a.cmp.setValue = function (v) {
    set.call(this, v);
    h.context.location.search = '?pageName=AddVehicle';
    a.cmp.getRawValue = () => { throw new TypeError('Cannot read properties of null'); };
    a.cmp.getValue = () => 'one';
  };
  const report = await h.kit.fill([{ id: 'a', field: 'Test.A', path: 'x.a', name: 'A', kind: 'text', value: 'one' }], { maxRounds: 4 });
  assert.match(report.crashed, /Cannot read properties of null/);
  assert.equal(report.halted, false, 'a halted fill would pause the next page\'s');
  assert.equal(h.kit.progress(), null);
});

// Fill audit, 2026-12-22: a fill that ended before its rounds kept its request listener and its hidden
// selectors, and one that threw between its first wait and its rounds stayed `running`.
test('a fill lets go of all it holds however it ends', async () => {
  const listeners = (h) => { let on = 0; h.context.Ext.Ajax.on = () => { on++; }; h.context.Ext.Ajax.un = () => { on--; }; return () => on; };
  const plan = [{ id: 'a', field: 'Test.A', path: 'x.a', name: 'A', kind: 'text', value: 'one' }, { id: 'h', selector: '#later', hidden: true, path: 'x.h', name: 'Later', kind: 'text', value: 'two' }];
  const page = () => {
    const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
    addExtText(h, 'U', '230', { ref: 'Test.A', caption: 'First question' });
    const later = makeInput({ id: 'later', ariaLabel: 'Later question' });
    later._visible = false;
    h.document.body.append(later);
    return { h, on: listeners(h), read: h.kit.signature() };
  };
  // A stop page, and a Stop while the page settles.
  for (const [name, options, during] of [['stop page', { stopPages: ['BusinessOwnerInfo'] }], ['Stop at the start', {}, (h) => h.kit.stop()]]) {
    const { h, on, read } = page();
    const fill = h.kit.fill(plan, { maxRounds: 2, ...options });
    during?.(h);
    assert.equal((await fill).halted, true, name);
    assert.equal(on(), 0, `${name}: its request listener is off`);
    assert.equal(h.kit.signature(), read, `${name}: hidden questions are hidden again`);
  }
  // A throw between the first wait and the rounds: the next fill begins at once.
  const { h, on } = page();
  const real = h.document.addEventListener;
  h.document.addEventListener = function (type, ...rest) { if (type === 'click') { h.document.addEventListener = real; throw new Error('boom'); } return real.call(this, type, ...rest); };
  assert.match((await h.kit.fill(plan, { maxRounds: 2 })).crashed, /boom/);
  assert.equal(on(), 0);
  const t0 = clock.Date.now();
  assert.ok((await h.kit.fill(plan, { maxRounds: 2 })).filled.some((x) => x.stepId === 'a'));
  assert.ok(clock.Date.now() - t0 < 5000, `began at once, ${clock.Date.now() - t0} ms`);
});

test('Stop while the fill waits for a busy page to begin keeps its reason and ends at once', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  h.context.Ext.Ajax.isLoading = () => true;
  const { input } = addExtText(h, 'a', '2BA1');
  const t0 = clock.Date.now();
  setTimeout(() => h.kit.stop(), 500);
  const report = await h.kit.fill([{ id: 'one', q: '2BA1', field: fieldOf('2BA1'), path: 'progressive.q2BA1', name: 'First', kind: 'text', value: 'Yes' }], { maxRounds: 3 });
  assert.ok(clock.Date.now() - t0 <= 600, `the fill ended ${clock.Date.now() - t0} ms after it began`);
  assert.equal(report.halted, true);
  assert.match(report.reason, /You stopped the fill/, 'not "still waiting on its server"');
  assert.equal(input.value, '');
});

// Audit 2026-11-07 (ENG-12): each wait is bounded, but a fill going through many had no end but
// Stop. After 5 minutes in all it stops as on Stop, and says why.
test('a fill stops once it has run 5 minutes in all, and the report says so', async () => {
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  // Each answer's request keeps the page busy 14 s: 30 answers would take 7 minutes.
  let busyUntil = 0;
  h.context.Ext.Ajax.isLoading = () => clock.Date.now() < busyUntil;
  const questions = Array.from({ length: 30 }, (_, i) => `2B${String(i).padStart(2, '0')}`);
  const fields = questions.map((q, i) => addExtText(h, String.fromCharCode(97 + (i % 26)) + i, q, { onSet: () => { busyUntil = clock.Date.now() + 14000; } }));
  const next = addButton(h, 'Continue');
  next.onclick = () => { next._clicked = true; };
  const t0 = clock.Date.now();
  const report = await h.kit.fill(questions.map((q) => ({ id: q, q, field: fieldOf(q), path: `progressive.q${q}`, name: q, kind: 'text', value: 'Yes' })), { maxRounds: 60, advance: { text: '^continue$' } });
  const ran = clock.Date.now() - t0;
  assert.ok(ran >= 300000 && ran <= 300100, `the fill ran ${ran} ms`);
  assert.equal(report.halted, true);
  assert.equal(report.outOfTime, true);
  assert.match(report.reason, /ran for 5 minutes and stopped there/);
  const answered = fields.filter((f) => f.input.value === 'Yes').length;
  assert.ok(answered > 15 && answered < 30, `${answered} answered before the time ran out`);
  assert.ok(!next._clicked, 'Continue is not clicked');
  assert.equal(h.kit.progress(), null, 'the fill is over');
});

// CodeRabbit on #398: a frame's fill begun again on the top's page (Arizona's popup) kept the time
// it had left, not a new 5 minutes.
test('a frame\'s fill begun again keeps the time it had left', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Freight Hauler' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  h.context.top = { location: { origin: 'https://synthetic.example', pathname: '/rater', search: '?pageName=BECAPopup', hash: '' } };
  // The page waits on its server 4 s as the fill begins, and the popup draws meanwhile; then it
  // waits again, 20 s.
  const t0 = clock.Date.now();
  let busyUntil = t0 + 4000;
  h.context.Ext.Ajax.isLoading = () => clock.Date.now() < busyUntil;
  h.context.setTimeout(() => { h.context.location.search = '?pageName=BECAPopup'; becaPopup(h.document.body); }, 3900);
  h.context.setTimeout(() => { busyUntil = t0 + 24000; }, 4100);
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 10, budgetMs: 5000 });
  const ran = clock.Date.now() - t0;
  assert.equal(report.outOfTime, true);
  assert.ok(ran >= 5000 && ran <= 5100, `the fill ran ${ran} ms of its 5 s`);
});

test('Stop while an address box waits for its suggestions: nothing is picked and no fallback is written', async () => {
  const h = harness();
  const address = makeInput({ id: 'addr', ariaLabel: 'Home Address' });
  h.document.body.append(address);
  // The page never offers a suggestion: the driver would wait 4 s, then type the street back.
  const t0 = clock.Date.now();
  setTimeout(() => h.kit.stop(), 500);
  const report = await h.kit.fill([{ id: 'addr', selector: '#addr', path: 'x.addr', kind: 'address-suggest', value: '125 Maple Leaf Dr, Springfield IL 62704', fallback: '125 Maple Leaf Dr' }], { maxRounds: 3 });
  assert.ok(clock.Date.now() - t0 <= 600, `the fill ended ${clock.Date.now() - t0} ms after it began`);
  assert.equal(report.halted, true);
  assert.notEqual(address.value, '125 Maple Leaf Dr', 'the fallback is not written after Stop');
  assert.equal(report.filled.length, 0);
});

test('Stop while a list waits for its options (a plain list, select2\'s search, Progressive\'s combo): nothing is picked, at once', async () => {
  const stopIn = (h, ms) => { const t0 = clock.Date.now(); setTimeout(() => h.kit.stop(), ms); return () => clock.Date.now() - t0; };
  // A plain list still loading (one placeholder option): the fill would wait 6 s for it.
  {
    const h = harness();
    const list = new SelectNode([{ text: '', value: '' }], { id: 'odd', ariaLabel: 'Body type' });
    h.document.body.append(list);
    setTimeout(() => { list.options = [...list.options, { text: 'Box', value: 'box' }]; }, 2000);
    const took = stopIn(h, 500);
    const report = await h.kit.fill([{ id: 'body', selector: '#odd', path: 'x.body', kind: 'choice', value: 'Box' }], { maxRounds: 3 });
    assert.ok(took() <= 600, `the plain list: the fill ended ${took()} ms in`);
    assert.deepEqual([report.halted, list.value, report.filled.length], [true, '', 0]);
  }
  // A select2 type-ahead whose server never answers: 6 s for its results.
  {
    const h = harness();
    const select = new SelectNode([{ text: '', value: '' }], { id: 'classCodeAndDescription', ariaLabel: 'Classification' });
    const container = new FakeNode('span', { className: 'select2 select2-container' });
    const opener = new FakeNode('span', { className: 'select2-selection' });
    container.append(opener);
    h.document.body.append(select, container);
    opener.addEventListener('mousedown', () => {
      const search = makeInput({ className: 'select2-search__field' });
      search.className = 'select2-search__field';
      h.document.body.append(search);
    });
    const took = stopIn(h, 500);
    const report = await h.kit.fill([{ id: 'cls', selector: '#classCodeAndDescription', path: 'x.cls', kind: 'search-select', value: '484122', search: '484122' }], { maxRounds: 3 });
    assert.ok(took() <= 600, `select2: the fill ended ${took()} ms in`);
    assert.deepEqual([report.halted, select.value, report.filled.length], [true, '', 0]);
  }
  // Progressive's combo whose list fills only later (cargo commodities): 6 s for it.
  {
    const h = harness({ ext: true, search: '?pageName=NewCustomer' });
    const field = addExtText(h, 'a', '93');
    let records = [];
    Object.assign(field.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records, isLoading: () => false }, doQuery: () => {} });
    setTimeout(() => { records = [{ get: () => 'Trucking' }]; }, 3000);
    const took = stopIn(h, 500);
    const report = await h.kit.fill([{ id: 'desc', q: '93', field: fieldOf('93'), path: 'progressive.q93', name: 'Business description', kind: 'choice', value: 'Trucking' }], { maxRounds: 3 });
    assert.ok(took() <= 600, `Progressive's combo: the fill ended ${took()} ms in`);
    assert.deepEqual([report.halted, field.cmp.getValue() ?? '', report.filled.length], [true, '', 0]);
  }
});

// Bitwarden comparison (2026-10-22): the page the panel asked to fill is checked as the fill starts.
// Another one in the top frame is left alone: nothing filled, and the marks of an earlier fill stay.
test('a fill meant for another page than the top frame shows fills nothing and names the page found', async () => {
  const h = harness({ progressive: true, search: '?pageName=Drivers' });
  const a = makeInput({ id: 'a', ariaLabel: 'First' });
  h.document.body.append(a);
  const step = { id: 'a', selector: '#a', path: 'x.a', kind: 'text', value: 'one' };
  const same = await h.kit.fill([step], { maxRounds: 3, expectPage: 'Drivers' });
  assert.deepEqual([same.pageMoved, same.filled.length, a.value], [undefined, 1, 'one']);
  const marked = a.getAttribute('data-rater-autofill');
  assert.ok(marked);
  a.value = 'changed';
  const moved = await h.kit.fill([step], { maxRounds: 3, expectPage: 'Vehicles' });
  assert.deepEqual([moved.pageMoved, moved.filled.length, moved.halted, a.value, a.getAttribute('data-rater-autofill')], ['Drivers', 0, false, 'changed', marked]);
});

// Review 2026-10-22: every half second each frame sent its whole list. It sends the rows after those
// the panel has from that list (by its id), and a list the panel has no count for whole.
test('progress sends only the rows the panel has not seen from its list', async () => {
  const h = harness();
  const inputs = ['a', 'b', 'c'].map((id) => makeInput({ id, ariaLabel: id.toUpperCase() }));
  h.document.body.append(...inputs);
  const seen = [];
  inputs[1].addEventListener('change', () => {
    const first = h.kit.progress();
    const again = h.kit.progress({ [first.list]: first.rows.length });
    const ahead = h.kit.progress({ [first.list]: 9 });
    const other = h.kit.progress({ 'another:1': 1 });
    // Read in the page's realm: compared as plain data.
    seen.push(...[first, again, ahead, other].map((x) => JSON.parse(JSON.stringify(x))));
  });
  const steps = inputs.map((el) => ({ id: el.id, selector: `#${el.id}`, path: `x.${el.id}`, kind: 'text', value: el.id }));
  await h.kit.fill(steps, { maxRounds: 3 });
  const [first, again, ahead, other] = seen;
  assert.match(first.list, /^\w+:\d+$/);
  assert.deepEqual([first.filled, first.since, first.rows.map((r) => r.label)], [1, 0, ['A']]);
  assert.deepEqual([again.list, again.filled, again.since, again.rows], [first.list, 1, 1, []], 'nothing new');
  assert.deepEqual([ahead.since, ahead.rows.length], [0, 1], 'more than the list holds: the list whole');
  assert.deepEqual([other.since, other.rows.length], [0, 1], 'a count for another list: this list whole');
});

test('batch mode answers every visible question in one round and still checks each answer', async () => {
  const h = harness();
  const a = makeInput({ id: 'a', ariaLabel: 'First' });
  const b = makeInput({ id: 'b', ariaLabel: 'Second' });
  const c = makeInput({ id: 'c', ariaLabel: 'Third' });
  h.document.body.append(a, b, c);
  c.addEventListener('change', () => { c.value = 'something else'; });
  const steps = [['a', 'one'], ['b', 'two'], ['c', 'three']].map(([id, value]) => ({ id, selector: `#${id}`, path: `x.${id}`, kind: 'text', value }));
  const report = await h.kit.fill(steps, { maxRounds: 6, batch: true });
  assert.deepEqual([a.value, b.value], ['one', 'two']);
  assert.equal(report.filled.length, 2);
  assert.equal(report.failed.length, 1, 'a page that rejects an answer is still reported');
  assert.ok(report.rounds <= 4, `rounds: ${report.rounds}`);
});

// The rules' order jumped up and down the page (GEICO mock, Business & Owner Info: the business
// name, 14th on the page, first, then the owner's name at the top). A rule found by its wording
// (the label pass) came after every other, wherever its question was.
test('answers given one at a time go down the page, and what an answer reveals under it comes next', async () => {
  const h = harness();
  const topRow = new FakeNode('div');
  const top = makeInput({ id: 'top', ariaLabel: 'Top' });
  topRow.append(top);
  const middle = makeInput({ id: 'middle', ariaLabel: 'Middle' });
  const bottom = makeInput({ id: 'bottom', ariaLabel: 'Bottom' });
  h.document.body.append(topRow, middle, bottom);
  // The top answer draws a follow-up right under its question, above the middle one.
  const follow = makeInput({ id: 'follow', ariaLabel: 'Follow-up' });
  top.addEventListener('change', () => { if (!follow.parentElement) topRow.append(follow); });
  const report = await h.kit.fill([
    { id: 'bottom', selector: '#bottom', path: 'x.bottom', kind: 'text', value: 'three' },
    { id: 'middle', re: '^middle$', path: 'x.middle', kind: 'text', value: 'two' },
    { id: 'follow', selector: '#follow', path: 'x.follow', kind: 'text', value: 'revealed' },
    { id: 'top', selector: '#top', path: 'x.top', kind: 'text', value: 'one' },
  ], { maxRounds: 10 });
  assert.deepEqual(plain(report.filled.map((x) => x.path)), ['x.top', 'x.follow', 'x.middle', 'x.bottom']);
  assert.deepEqual([top.value, follow.value, middle.value, bottom.value], ['one', 'revealed', 'two', 'three']);
});

// AmWINS' driver rules give the names and license number before gender, marital status and the
// license year, which sit between them on the page: a batch round's answers land together, so it
// keeps the order its rules are written in.
// CodeRabbit on #398: an answer whose page handler holds the thread past the fill's deadline, in a
// batch round: no answer more goes in, before the timer gets to run.
test('a batch round gives no answer more once the page held it past the fill\'s time', async () => {
  const h = harness();
  const fields = ['first', 'second', 'third'].map((id) => makeInput({ id, ariaLabel: id }));
  h.document.body.append(...fields);
  fields[0].addEventListener('input', () => clock.advance(6000));
  const report = await h.kit.fill(fields.map((f) => ({ id: f.id, selector: `#${f.id}`, path: `x.${f.id}`, kind: 'text', value: 'v' })), { maxRounds: 4, batch: true, budgetMs: 5000 });
  assert.deepEqual(fields.map((f) => f.value), ['v', '', ''], JSON.stringify(report.filled.map((x) => x.path)));
  assert.equal(report.outOfTime, true);
});

// CodeRabbit on #398: every click and write the cursor makes outside an answer (a unit group, a
// helper's menu, a helper, a nudge, Continue) reads the deadline just before it, as apply does for
// answers, so a choice that ran past it presses nothing more.
test('every press and nudge of the cursor reads the fill\'s deadline just before it', () => {
  const lines = CURSOR_SOURCE.split('\n');
  const acts = lines.map((l, i) => [l, i]).filter(([l]) => /pressButton\(|adapter\(\)\.reselect\(widget|setNativeValue\(pair\.control/.test(l) && !/^\s*\/\//.test(l));
  assert.ok(acts.length >= 6, `${acts.length} sites`);
  for (const [l, i] of acts) assert.ok(lines.slice(Math.max(0, i - 14), i + 1).some((x) => x.includes('thisFill.timeUp()')), `line ${i + 1}: ${l.trim()}`);
});

test('a batch round keeps the order its rules are written in', async () => {
  const h = harness();
  const gender = makeInput({ id: 'gender', ariaLabel: 'Gender' });
  const license = makeInput({ id: 'license', ariaLabel: 'License number' });
  h.document.body.append(gender, license);
  const report = await h.kit.fill([
    { id: 'license', selector: '#license', path: 'x.license', kind: 'text', value: 'H0000000' },
    { id: 'gender', selector: '#gender', path: 'x.gender', kind: 'text', value: 'MALE' },
  ], { maxRounds: 4, batch: true });
  assert.deepEqual(plain(report.filled.map((x) => x.path)), ['x.license', 'x.gender']);
});

test('an answer the page marks invalid after another change is picked again, then left to the agent if it stays invalid', async () => {
  for (const sticky of [false, true]) {
    const h = harness();
    const limit = makeInput({ id: 'limit', ariaLabel: 'Liability limit' });
    const pip = makeInput({ id: 'pip', ariaLabel: 'PIP' });
    h.document.body.append(limit, pip);
    let sets = 0;
    limit.addEventListener('change', () => { sets++; if (!sticky) limit.setAttribute('aria-invalid', 'false'); });
    pip.addEventListener('change', () => { limit.setAttribute('aria-invalid', 'true'); });
    const report = await h.kit.fill([
      { id: 'l', selector: '#limit', path: 'x.limit', kind: 'text', value: '$1M' },
      { id: 'p', selector: '#pip', path: 'x.pip', kind: 'text', value: '$10k' },
    ], { maxRounds: 10 });
    if (!sticky) {
      assert.ok(sets >= 2, 'limit given again after PIP invalidated it');
      assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
    } else assert.ok(report.failed.some((x) => x.key === 'limit'), 'still invalid: the agent\'s');
  }
});

test('rates helpers wait while the liability limit differs from the intake; a limit the agent set counts as resolved', async () => {
  for (const agentSet of [false, true]) {
    const h = harness({ progressive: true, search: '?pageName=CoveragesRates' });
    const limit = makeInput({ id: 'liab-limit', ariaLabel: 'Liability limit', value: '500k CSL' });
    h.document.body.append(limit);
    h.document.body.innerText = 'Rates changed **** — please recalculate';
    const recalc = addButton(h, 'Recalculate');
    recalc.onclick = () => { recalc._clicked = true; h.document.body.innerText = 'Total premium: $12,345.67'; };
    const report = await h.kit.fill([
      { id: 'limit', selector: '#liab-limit', path: 'coverage.autoLiabLimit', kind: 'text', value: '1M CSL' },
      { id: 'recalc', kind: 'action', action: 'recalculate', text: '^recalculate$', pages: ['CoveragesRates'], after: ['coverage.autoLiabLimit'], afterActions: [], afterPages: [], unless: [], needsRecalculation: true, verify: 'premium' },
    ], { maxRounds: 4, skip: agentSet ? ['liab-limit'] : [] });
    assert.equal(!!recalc._clicked, agentSet, agentSet ? 'the agent chose the limit: Recalculate' : 'limit differs from the intake: Recalculate waits');
    if (!agentSet) {
      assert.ok(report.blocked.some((b) => b.id === 'recalculate' && /waiting for coverage\.autoLiabLimit/.test(b.why)), 'says what it waits for');
      assert.ok(report.blockers.some((b) => /^button: recalculate \(waiting for coverage\.autoLiabLimit\)$/.test(b)));
    }
  }
});

test('a DOT lookup listing the matching business name twice still counts as one match', async () => {
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const field = addExtText(h, 'c', '22F', { caption: 'Business Name', required: true });
  const records = ['Sample Test LLC', 'Sample Test, LLC', 'Enter a different Business Name'].map((label) => ({ get: () => label }));
  Object.assign(field.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records } });
  const record = { applicant: { name: 'Sample Test LLC', dot: '12345678' }, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, progressive).filter((s) => s.q === '22F'), {});
  assert.equal(field.cmp.getValue(), 'Sample Test LLC');
  assert.ok(!report.noData.some((x) => x.reviewOnly), 'not reported as a different identity');
  assert.equal(report.failed.length, 0);
});

// TNI 2026-10-20 (W43-01): Business Owner Info once Verify USDOT found the number: "belongs to the
// customer's business" (q20F) and the Business Name choice (q22F) listing the lookup's registered
// name. `shown`: when the page draws that name: before the fill ('first'), right after the Yes
// ('yes'), that many ms after it, or when a later question is answered ('later'). `later`: what
// the page does when each of its later questions is answered (one function per question; each is
// drawn once the one before it is answered), which gives the page rounds after these. `address`:
// the registered Business Address choice (q277) is on the page too.
const BELONGS = 'Does this USDOT Number belong to the customer\'s business?';
async function belongsPage({ applicant = { name: 'Sample Test LLC' }, registered = null, shown = 'first', busy = false, already = '', invalid = false, address = false, later = null, options = {} } = {}) {
  const choices = (field, labels) => {
    const records = labels.map((label) => ({ get: () => label }));
    Object.assign(field.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records } });
  };
  // A supported class: Continue would be clicked if nothing held it.
  const record = { applicant: { dot: '12345678', ...applicant }, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  let name = null;
  const showName = () => {
    if (!registered || name) return;
    name = addExtText(h, 'c', '22F', { caption: 'Business Name', required: true });
    choices(name, [registered, 'Enter a different Business Name']);
  };
  if (shown === 'first') showName();
  // Progressive may show the registered name only once "belongs" is Yes.
  const onSet = (_, v) => {
    if (v !== 'Yes') return;
    if (shown === 'yes') showName();
    else if (typeof shown === 'number') {
      // `busy`: as on Progressive, the name comes with the server's answer, the page busy until then.
      if (busy) { const until = clock.Date.now() + shown; h.context.Ext.Ajax.isLoading = () => clock.Date.now() < until; }
      setTimeout(showName, shown);
    }
  };
  const belongs = addExtText(h, 'd', '20F', { caption: BELONGS, required: true, value: already, onSet });
  choices(belongs, ['Yes', 'No']);
  if (invalid) belongs.input.setAttribute('aria-invalid', 'true');
  const plan = buildPlan(record, progressive).filter((s) => ['20F', '22F', ...(address ? ['277'] : [])].includes(s.q));
  const addressField = address ? addExtText(h, 'f', '277', { caption: 'Business Address', required: true }) : null;
  if (addressField) choices(addressField, ['100 Sample Street', 'Enter a different address']);
  const laters = [].concat(later ?? []);
  const questions = laters.map((then, i) => addExtText(h, `e${i}`, `E0${i}`, { caption: `Synthetic later question ${i + 1}`,
    onSet: () => { then({ belongs, address: addressField, showName }); if (questions[i + 1]) h.document.body.append(questions[i + 1].input); } }));
  for (const q of questions.slice(1)) q.input.remove();
  questions.forEach((q, i) => plan.push({ id: `later${i}`, selector: `#${q.id}`, path: `test.later${i}`, name: `Later question ${i + 1}`, kind: 'text', value: 'later' }));
  const next = addButton(h, 'Continue');
  next.onclick = () => { next._clicked = true; };
  const report = await h.kit.fill(plan, options);
  const held = (re) => report.blockers.some((b) => b.includes(BELONGS) && re.test(b));
  return { belongs: belongs.cmp.getValue(), name: name?.cmp.getValue() ?? null, report, held, continued: !!next._clicked,
    own: (list, label = BELONGS) => list.filter((x) => x.label === label) };
}
const identity = (x) => x.reviewOnly && /differs from the intake/.test(x.note);

// The registered name differs from the intake's, before or after the Yes: then it and the Business
// Name are the agent's, and Continue waits. With no name on the intake to check, it's the agent's
// too, and an answer already on the page (Progressive never pre-selects one) is kept.
test('USDOT belongs: Yes when the registered name matches or is not shown; a different name, none to check, or an answer there is the agent\'s', async () => {
  // The registered name matches, or isn't shown: TNI's standard Yes.
  for (const registered of [null, 'Sample Test LLC']) {
    const r = await belongsPage({ registered });
    assert.equal(r.belongs, 'Yes', `registered name ${registered ?? 'not shown'}`);
    assert.ok(r.report.filled.some((x) => x.standard && x.label === BELONGS), 'filled as TNI\'s standard');
    assert.equal(r.report.blockers.length, 0, r.report.blockers.join(' | '));
  }
  // A different registered name shown first: neither is answered; this question holds Continue.
  let r = await belongsPage({ registered: 'Another Carrier Inc' });
  assert.deepEqual([r.belongs, r.name], ['', '']);
  assert.equal(r.own(r.report.noData).filter(identity).length, 1);
  assert.ok(r.held(/./), r.report.blockers.join(' | '));
  // Shown only after the Yes: the Yes stays on the page, but it is the agent's to verify too, and
  // the Business Name isn't picked.
  r = await belongsPage({ registered: 'Another Carrier Inc', shown: 'yes' });
  assert.equal(r.belongs, 'Yes');
  assert.ok(!r.report.filled.some((x) => x.label === BELONGS), 'not reported as filled');
  assert.equal(r.own(r.report.noData).filter(identity).length, 1);
  assert.equal(r.name, '');
  assert.equal(r.own(r.report.noData, 'Business Name').filter(identity).length, 1);
  assert.ok(r.held(/./), r.report.blockers.join(' | '));
  // No business or owner name on the intake: nothing to compare, so not answered.
  r = await belongsPage({ applicant: {}, registered: 'Another Carrier Inc', shown: 'yes' });
  assert.equal(r.belongs, '');
  assert.ok(r.own(r.report.noData).some((x) => x.manualOnly && /no business or owner name/.test(x.note ?? '')));
  assert.ok(r.held(/./), r.report.blockers.join(' | '));
  // An answer already there is a person's, also where Progressive's pre-selected choices are replaced.
  r = await belongsPage({ registered: 'Sample Test LLC', already: 'No', options: { replaceChoices: true } });
  assert.equal(r.belongs, 'No');
  assert.ok(r.own(r.report.checks).some((x) => /already has another answer/.test(x.note)));
  assert.ok(r.held(/./), r.report.blockers.join(' | '));
});

// Review of PR #102: the paths around those answers never turn them into a filled Yes, or move
// one the agent has made their own.
test('USDOT belongs: an invalid answer, a late registered name and an agent edit keep the identity check', async () => {
  // A person's "No" the page marks invalid is still kept, never replaced by the standard Yes.
  let r = await belongsPage({ registered: 'Sample Test LLC', already: 'No', invalid: true, options: { replaceChoices: true } });
  assert.equal(r.belongs, 'No');
  assert.ok(!r.report.filled.some((x) => x.label === BELONGS), 'not reported as filled');
  assert.equal(r.own(r.report.failed).length, 1);
  assert.ok(r.own(r.report.checks).some((x) => /already has another answer/.test(x.note)));
  // Answers the identity check left to the agent once a different name showed, then marked invalid:
  // flagged once, not given again (each try listed them again).
  const invalidAfter = ({ belongs, address }) => { for (const field of [belongs, address]) field.input.setAttribute('aria-invalid', 'true'); };
  r = await belongsPage({ registered: 'Another Carrier Inc', shown: 'later', address: true, later: [({ showName }) => showName(), invalidAfter] });
  assert.equal(r.belongs, 'Yes');
  for (const label of [BELONGS, 'Business Address']) {
    assert.equal(r.own(r.report.noData, label).filter(identity).length, 1, `${label}: ${JSON.stringify(r.own(r.report.noData, label))}`);
    assert.equal(r.own(r.report.noData, label).length, 1, label);
    assert.equal(r.own(r.report.failed, label).length, 1, label);
  }
  // A registered name drawn while the fill waits before Continue: the Yes is the agent's to
  // verify, and Continue isn't clicked. (300 ms after the Yes: past its answer's 150 ms wait,
  // within the 250 ms before Continue.)
  r = await belongsPage({ registered: 'Another Carrier Inc', shown: 300, options: { advance: { text: '^continue$' } } });
  assert.equal(r.continued, false, r.report.blockers.join(' | '));
  assert.equal(r.own(r.report.noData).filter(identity).length, 1);
  assert.ok(r.held(/^needs you/), r.report.blockers.join(' | '));
  // Drawn 600 ms after the Yes, with the server's answer: the page is busy until then, so the fill
  // waits for it and the Yes is the agent's to verify (review of PR 284: the wait before Continue
  // is shorter now).
  r = await belongsPage({ registered: 'Another Carrier Inc', shown: 600, busy: true, options: { advance: { text: '^continue$' } } });
  assert.equal(r.continued, false, r.report.blockers.join(' | '));
  assert.equal(r.own(r.report.noData).filter(identity).length, 1);
  assert.ok(r.held(/^needs you/), r.report.blockers.join(' | '));
  // The agent changed the Yes before a different name showed: their answer stays theirs, not a
  // "needs you" item.
  const edit = ({ belongs, showName }) => {
    belongs.input.dispatchEvent({ type: 'pointerdown', target: belongs.input, isTrusted: true });
    belongs.cmp._value = 'No';
    belongs.input.value = 'No';
    belongs.input.dispatchEvent({ type: 'change', target: belongs.input, isTrusted: true });
    showName();
  };
  r = await belongsPage({ registered: 'Another Carrier Inc', shown: 'later', later: edit });
  assert.equal(r.belongs, 'No');
  assert.equal(r.report.halted, true);
  assert.equal(r.own(r.report.noData).length, 0, JSON.stringify(r.own(r.report.noData)));
});

test('AI answers refuse changed values, options, sections and page snapshots', async () => {
  const h = harness();
  const field = new SelectNode([
    { text: 'Select one', value: '' }, { text: 'Consumer Goods', value: 'cg' }, { text: 'Building Materials', value: 'bm' },
  ], { id: 'commodity', ariaLabel: 'Commodity category' });
  h.document.body.append(field);
  const report = await h.kit.fill([], { maxRounds: 1 });
  const item = report.unknown.find(x => x.label === 'Commodity category');
  const expected = { kind: item.controlKind, section: item.section || null, options: [...item.options], current: item.current };
  const answer = { key: item.key, label: item.label, value: 'Consumer Goods', expected };
  const snapshot = h.kit.decisionSnapshot();
  field.value = 'bm';
  const [changed] = await h.kit.answer([answer], [snapshot]);
  assert.equal(changed.ok, false);
  assert.equal(field.value, 'bm', 'manual choice is preserved');
  const [valueChanged] = await h.kit.answer([answer]);
  assert.equal(valueChanged.ok, false);
  field.value = '';
  const [optionsChanged] = await h.kit.answer([{ ...answer, expected: { ...expected, options: ['Other'] } }]);
  assert.equal(optionsChanged.ok, false);
  const [sectionChanged] = await h.kit.answer([{ ...answer, expected: { ...expected, section: 'Other vehicle' } }]);
  assert.equal(sectionChanged.ok, false);
  const [fresh] = await h.kit.answer([answer], [h.kit.decisionSnapshot()]);
  assert.equal(fresh.ok, true);
  assert.equal(field.value, 'cg');
});

test('fields that reappear already answered (a step shown again) are never counted as the agent\'s edits', () => {
  const h = recorderHarness();
  const existing = makeInput({ id: 'existing', ariaLabel: 'Existing question', value: 'before' });
  h.document.body.append(existing);
  h.context.__raterRecorder.rebaseline();
  h.trusted(existing);
  // The agent clicks Prev: the earlier step comes back with its saved answers, and they edit one field.
  h.document.body.append(makeInput({ id: 'restored', ariaLabel: 'Restored question', value: 'saved answer' }));
  existing.value = 'after';
  h.tick();
  const changes = h.sent.filter((m) => m.event === 'field_changes').flatMap((m) => m.changes);
  assert.equal(changes.find((c) => c.key === 'existing')?.agent, true, 'a real edit is still the agent\'s');
  assert.equal(changes.find((c) => c.key === 'restored')?.agent, false, 'reappearing with a value is the page');
});

test('a capture keeps up to 250 choices per question and says when a list was cut', () => {
  const h = harness();
  const long = new SelectNode(Array.from({ length: 300 }, (_, i) => ({ text: `Business type ${i + 1}`, value: `b${i}` })), { id: 'bizType', ariaLabel: 'Business type list' });
  const short = new SelectNode([{ text: 'Yes', value: 'Y' }, { text: 'No', value: 'N' }], { id: 'hazmat', ariaLabel: 'Hazmat' });
  h.document.body.append(long, short);
  const byId = Object.fromEntries(h.kit.capture(null, []).controls.map((c) => [c.id, c]));
  assert.equal(byId.bizType.options.length, 250);
  assert.equal(byId.bizType.options.at(-1), 'Business type 250');
  assert.equal(byId.bizType.optionsTruncated, true);
  assert.deepEqual([...byId.hazmat.options], ['Yes', 'No']);
  assert.equal(byId.hazmat.optionsTruncated, undefined);
});

test('a capture only reads the page: no DOM writes, events, focus, values or widget calls', () => {
  const h = harness({ ext: true });
  const { cmp } = addExtText(h, 'a', '2B9D', { caption: 'Farthest distance', value: '500 miles' });
  const state = new SelectNode([{ text: '', value: '' }, { text: 'Florida', value: 'FL' }], { id: 'garageState', ariaLabel: 'Garaging state', value: 'FL' });
  const name = makeInput({ id: 'dba', ariaLabel: 'Doing business as', value: 'typed text' });
  const group = new FakeNode('fieldset', { id: 'hazmatGroup', role: 'radiogroup', ariaLabel: 'Hauls hazmat?' });
  const yes = makeInput({ type: 'radio', name: 'hazmat', value: 'Yes', checked: true });
  const no = makeInput({ type: 'radio', name: 'hazmat', value: 'No' });
  group.append(yes, no);
  h.document.body.append(state, name, group);
  addButton(h, 'Continue');

  // Everything a page (or a session-replay script watching it) could see change.
  const look = () => JSON.stringify(h.document.querySelectorAll('*').map((n) => [n.tagName, n.id, n.className, n.value, n.checked,
    n.disabled, n._textContent, [...n._attrs], Object.entries(n.style), n.children.length]));
  const before = look();
  const writes = [];
  const spy = (target, names) => names.forEach((m) => {
    const original = target[m];
    target[m] = function (...args) { writes.push(m); return original.apply(this, args); };
  });
  const methods = ['append', 'remove', 'replaceChild', 'setAttribute', 'removeAttribute', 'dispatchEvent', 'click', 'focus', 'blur', 'addEventListener'];
  const saved = methods.map((m) => [m, FakeNode.prototype[m]]);
  spy(FakeNode.prototype, methods);
  spy(cmp, ['setValue', 'fireEvent']);
  Object.assign(cmp, { validate: () => writes.push('validate'), isValid: () => { writes.push('isValid'); return true; }, focus: () => writes.push('cmp.focus') });
  try {
    const page = h.kit.capture([{ id: 'state', path: 'garaging.state', kind: 'choice', value: 'Florida' }], ['typed text']);
    assert.ok(page.controls.length >= 4, `captured ${page.controls.length} controls`);
    assert.ok(!JSON.stringify(page).includes('typed text'), 'typed text is never captured');
  } finally {
    saved.forEach(([m, fn]) => { FakeNode.prototype[m] = fn; });
  }
  assert.deepEqual(writes, [], 'capture called something that changes the page');
  assert.equal(look(), before, 'the page looks exactly as before');
});

test('a fill reports each combo\'s choices under the key the recorder gives its changes', async () => {
  const h = harness({ ext: true, search: '?pageName=AddVehicle' });
  // ExtJS combos as Duck Creek draws them: the input in a trigger wrap with an arrow trigger.
  const combo = (question, caption, labels) => {
    const id = `f_c${'A'.repeat(32)}${question}_1_1`;
    const input = makeInput({ id, ariaLabel: caption });
    const cmp = extCmp(id, input, { caption });
    const records = labels.map((label) => ({ get: () => label }));
    Object.assign(cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records } });
    h.context.Ext._components.set(id, cmp);
    const wrap = new FakeNode('div', { className: 'x-form-trigger-wrap' });
    wrap.append(input, new FakeNode('div', { className: 'x-form-trigger x-form-arrow-trigger' }));
    h.document.body.append(wrap);
    return input;
  };
  const model = combo('2C1A', 'Model', ['', 'Transit 150', 'Transit 350', 'Transit 350']);
  combo('2C1B', 'Agent of record', ['Pat Agent']);
  addExtText(h, 'c', '2C1C', { caption: 'Stated amount' });
  const report = await h.kit.fill([], { maxRounds: 1 });
  const key = h.context.__raterFieldKey(model, { q: '2C1A' });
  assert.deepEqual(JSON.parse(JSON.stringify(report.choices)), [[key, ['Transit 150', 'Transit 350']]],
    'combos only, without agency staff lists');

  const recorder = recorderHarness(h.document, { adapter: 'progressive' });
  const choices = new Map(report.choices.map(([k, options]) => [k, new Set(options)]));
  const logged = () => {
    const change = recorder.sent.filter((m) => m.event === 'field_changes').flatMap((m) => m.changes).at(-1);
    assert.equal(change.key, key);
    assert.equal(change.combo, true);
    return fieldChangeEvent(change, { record: { vehicles: [{ model: 'Transit 350' }] }, filled: new Map(), redact: redactor([]), choices });
  };
  recorder.trusted(model);
  model.value = 'Trans';
  recorder.tick();
  const typed = logged();
  assert.deepEqual([typed.kind, typed.change, 'to' in typed], ['text', 'entered', false], 'a search is not logged');
  recorder.trusted(model);
  model.value = 'Transit 350';
  recorder.tick();
  const picked = logged();
  assert.deepEqual([picked.kind, picked.from, picked.to], ['text', undefined, undefined], 'the typed search on the other side still is not');
  assert.deepEqual(picked.matchesIntake, ['vehicles[0].model']);
  recorder.trusted(model);
  model.value = 'Transit 150';
  recorder.tick();
  const repicked = logged();
  assert.deepEqual([repicked.kind, repicked.from, repicked.to], ['select', 'Transit 350', 'Transit 150']);
});

test('a kit left in the page by another build (an extension reload or update) is replaced', () => {
  const h = harness();
  const old = h.kit;
  vm.runInNewContext(PAGEKIT, h.context);
  assert.equal(h.context.__raterKit, old, 'the same build is reused');
  old.build = 'older-build';
  h.context.__raterFieldKey.build = 'older-build';
  const oldKey = h.context.__raterFieldKey;
  vm.runInNewContext(FIELD_KEY, h.context);
  vm.runInNewContext(PAGEKIT, h.context);
  assert.notEqual(h.context.__raterKit, old);
  assert.notEqual(h.context.__raterFieldKey, oldKey);
  assert.equal(h.context.__raterKit.build, 'source');
});

test('on a carrier stop page (Progressive DeclinationNotice) the kit fills and clicks nothing', async () => {
  const step = { id: 'zip-step', selector: '#zip', path: 'garaging.zip', kind: 'text', value: '17101' };
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const [action] = buildPlan(record, { id: 'synthetic', useGenericRules: false, rules: [], actions: [{ id: 'go', text: '^go$' }] }).filter((s) => s.kind === 'action');
  for (const page of ['DeclinationNotice', 'BusinessOwnerInfo']) {
    const h = harness({ progressive: true, search: `?pageName=${page}` });
    const zip = makeInput({ id: 'zip', ariaLabel: 'Zip code' });
    const go = addButton(h, 'Go');
    const next = addButton(h, 'Continue');
    let clicks = 0;
    go.onclick = () => clicks++;
    next.onclick = () => clicks++;
    h.document.body.append(zip);
    const report = await h.kit.fill([step, action], { maxRounds: 3, advance: { text: '^continue$' }, stopPages: Object.keys(progressive.stopPages) });
    if (page === 'DeclinationNotice') {
      assert.equal(report.halted, true);
      assert.match(report.reason, /stopped this quote/);
      assert.equal(zip.value, '', 'nothing typed');
      assert.equal(clicks, 0, 'no helper and no Continue');
      assert.deepEqual([...report.filled, ...report.actions], []);
    } else {
      // Any other page fills as before.
      assert.equal(report.halted, false);
      assert.equal(zip.value, '17101');
    }
  }
});

test('a capture names the step on screen from its visible headings', () => {
  const h = harness();
  h.document.body.append(new FakeNode('h3', { textContent: 'Vehicles' }), makeInput({ id: 'vin', ariaLabel: 'VIN' }));
  assert.equal(h.kit.capture(null, []).step, 'Vehicles');
});

test('a capture keeps the messages on screen and any open dropdown list, never a staff list', () => {
  const h = harness();
  const vehicleType = makeInput({ id: 'type', ariaLabel: 'Vehicle type', attrs: { 'aria-controls': 'typeList' } });
  const producer = makeInput({ id: 'producer', ariaLabel: 'Producer', attrs: { 'aria-controls': 'producerList' } });
  const list = (id, items) => {
    const l = new FakeNode('ul', { id, role: 'listbox' });
    l.append(...items.map((t) => new FakeNode('li', { role: 'option', textContent: t })));
    return l;
  };
  h.document.body.append(vehicleType, producer, list('typeList', ['Cargo Van', 'Box Truck']), list('producerList', ['JANE DOE-1']),
    new FakeNode('div', { role: 'alert', textContent: 'VIN for Jordan Avery is not valid' }));
  const page = h.kit.capture(null, ['Jordan Avery']);
  assert.deepEqual(JSON.parse(JSON.stringify(page.openLists.map((l) => [l.label, l.options]))), [['Vehicle type', ['Cargo Van', 'Box Truck']], ['Producer', []]]);
  assert.deepEqual([...page.messages], ['VIN for [client] is not valid']);
});

test('a capture takes typed text out of messages, and keeps no choices of a list whose question is unknown', () => {
  const h = harness({ ext: true });
  const vin = makeInput({ id: 'vin', ariaLabel: 'VIN', value: '1HGBH41JXMN109186' });
  const phone = makeInput({ id: 'phone', ariaLabel: 'Phone', value: '555 201 0199' });
  const orphan = new FakeNode('div', { id: 'boundlist-1', className: 'x-boundlist' });
  orphan.append(new FakeNode('li', { className: 'x-boundlist-item', textContent: 'JANE DOE-1' }));
  const owned = new FakeNode('div', { id: 'boundlist-2', className: 'x-boundlist' });
  owned.append(new FakeNode('li', { className: 'x-boundlist-item', textContent: 'Cargo Van' }));
  h.context.Ext._components.set('boundlist-2', { pickerField: { dctCaption: 'Vehicle type', queryMode: 'local' } });
  // A lookup filled from what was typed (a remote store): its results are not kept.
  const lookup = new FakeNode('div', { id: 'boundlist-3', className: 'x-boundlist' });
  lookup.append(new FakeNode('li', { className: 'x-boundlist-item', textContent: '12 Corrected Rd, Tampa' }));
  h.context.Ext._components.set('boundlist-3', { pickerField: { dctCaption: 'Garaging address', queryMode: 'remote' } });
  // Text typed into a combo the page treats as a choice is taken out of messages too.
  const { input: business } = addExtText(h, 'c', '2D1', { caption: 'Business name' });
  business.value = 'Corrected Hauling Co';
  h.document.body.append(vin, phone, orphan, owned, lookup,
    new FakeNode('div', { role: 'alert', textContent: 'VIN 1HGBH41JXMN109186 not found; call 555 201 0199' }),
    new FakeNode('div', { role: 'alert', textContent: 'No match for CORRECTED  hauling co' }));
  const page = h.kit.capture(null, []);
  assert.deepEqual([...page.messages], ['VIN [typed] not found; call [typed]', 'No match for [typed]']);
  assert.deepEqual(JSON.parse(JSON.stringify(page.openLists.map((l) => [l.label, l.options]))),
    [[null, []], ['Vehicle type', ['Cargo Van']], ['Garaging address', []]]);
});

test('typed text is taken out of messages from boxes question discovery skips: search boxes, editable regions', () => {
  const h = harness();
  const search = makeInput({ id: 'lookup', type: 'search', ariaLabel: 'Find a customer', value: 'Rivera Logistics' });
  const notes = new FakeNode('div', { attrs: { contenteditable: 'true' }, textContent: 'Dock at 4 Pier Rd' });
  h.document.body.append(search, notes,
    new FakeNode('div', { role: 'alert', textContent: 'No customer named rivera logistics; check Dock at 4 Pier Rd' }));
  assert.deepEqual([...h.kit.capture(null, []).messages], ['No customer named [typed]; check [typed]']);
});

// W49-03: page captures scrub non-intake VINs/addresses and suppress dynamic client labels/options
// on GEICO USDOT verify, driver license number, registered owner, and AmWINS product-copy.
test('a capture scrubs non-intake VINs/addresses and dynamic client controls without over-redacting (W49-03)', () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const vinField = new SelectNode([{ text: '$1,000,000', value: '1M' }], { id: 'Id_GiveLiability_1', ariaLabel: '2022 FORD TRANSIT (1HGCM82633A004352) Liability', value: '1M' });
  const owner = new SelectNode([{ text: 'Robert Taylor', value: '1' }, { text: 'Apex Freight LLC', value: '2' }], { id: 'Id_GiveRegisteredOwner_2', ariaLabel: 'Registered Owner', value: '1' });
  const dl = makeInput({ id: 'Id_GiveDriverLicenseNumber_3', ariaLabel: "Robert Taylor's Driver's License Number" });
  const verify = gdsRadios('GiveExtendUsDotVerifyBusinessAddress', 12, "USDOT Information APEX FREIGHT LLC 4521 OCEAN BLVD, STE 2 MIAMI BEACH, FL, 33139 Is this the customer's business?", [['Yes', 'Yes'], ['No', 'No']]);
  const copy = new SelectNode([{ text: 'BOP - Apex Freight LLC 742 Evergreen Terrace', value: 'BOP' }], { id: 'product-copy', name: 'product-copy', ariaLabel: 'APEX FREIGHT LLC 742 Evergreen Terrace Product', value: 'BOP' });
  h.document.body.append(vinField, owner, dl, verify.group, copy);
  const page = h.kit.capture(null, []);
  const byKey = Object.fromEntries(page.controls.map((c) => [c.ref || c.id, c]));
  assert.equal(byKey.GiveLiability.label, '2022 FORD TRANSIT ([client]) Liability');
  assert.deepEqual([...byKey.GiveLiability.options], ['$1,000,000']);
  assert.deepEqual([...byKey.GiveRegisteredOwner.options], []);
  assert.equal(byKey.GiveRegisteredOwner.selected, undefined);
  assert.equal(byKey.GiveDriverLicenseNumber.label, "[client]'s Driver's License Number");
  assert.equal(byKey.GiveExtendUsDotVerifyBusinessAddress.label, "USDOT Information [client] Is this the customer's business?");
  assert.deepEqual([...byKey.GiveExtendUsDotVerifyBusinessAddress.options], ['Yes', 'No']);
  assert.equal(byKey['product-copy'].label, 'Product');
  assert.deepEqual([...byKey['product-copy'].options], []);
  assert.equal(byKey['product-copy'].selected, undefined);
  const serialized = JSON.stringify(page.controls);
  for (const leak of ['1HGCM82633A004352', 'Robert', 'Taylor', 'APEX', 'Apex', '4521', 'OCEAN', 'MIAMI', '33139', 'Evergreen']) {
    assert.ok(!serialized.includes(leak), `capture leaked "${leak}": ${serialized}`);
  }
});

// Progressive renumbered every question on 2026-10-07 (Agent Code 18F became 1C6, Type of Trucker
// 267 became 29E, and 267 became Business Name). Questions are found by their data-model name or
// their text, so the same page with other numbers fills the same way, and no answer goes to the
// question that now has an old number.
test('Progressive questions are found by name or text: renumbered, the same answers go to the same questions', async () => {
  const record = {
    applicant: { name: 'Example LLC', dot: null, owner1: 'Test Owner' },
    garaging: { street: '1 Example St', city: 'Example City', zip: '21000', unit: null },
    operations: { businessClass: 'Expediter' },
    drivers: [], vehicles: [], trailers: [], priorInsurance: [],
    coverage: { cargo: false, gl: false }, claims: {},
  };
  const page = (shift) => {
    const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
    const id = (q) => (parseInt(q, 16) + shift).toString(16).toUpperCase();
    const agent = addExtText(h, 'U', id('18F'), { caption: 'Agent Code', value: 'AGENT-1', ref: refOf('18F') });
    const name = addExtText(h, 'U', id('230'), { caption: 'Business Name', ref: refOf('230') });
    const trucker = new SelectNode([{ text: 'Other For-Hire Trucking', value: 'other' }, { text: 'Household Goods Mover', value: 'hhg' }],
      { id: `f_U${'A'.repeat(32)}${id('267')}_1_1`, ariaLabel: 'Type of Trucker', attrs: { fieldref: refOf('267') } });
    h.document.body.append(trucker);
    addExtText(h, 'U', id('27E'), { caption: 'Street Address', ref: refOf('27E') });
    const zip = addExtText(h, 'U', id('284'), { caption: 'Zip Code', ref: refOf('284') });
    const city = addExtText(h, 'U', id('286'), { caption: 'City', ref: refOf('286') });
    return { h, agent, name, trucker, zip, city };
  };
  const results = [];
  for (const shift of [0, 0x37]) {
    const p = page(shift);
    const report = await p.h.kit.fill(buildPlan(record, progressive), {});
    assert.equal(report.halted, false);
    assert.deepEqual(Array.from(report.unknown, (x) => x.label), [], `nothing unfamiliar with shift ${shift}`);
    results.push([p.agent.input.value, p.name.input.value, p.trucker.value, p.zip.input.value, p.city.input.value]);
  }
  assert.deepEqual(results[0], ['AGENT-1', 'Example LLC', 'other', '21000', 'Example City']);
  assert.deepEqual(results[1], results[0]);
});

test('an old question number now on another question gets nothing from the rule written for it', async () => {
  // Live on 2026-10-07: 267 (the rule "Type of trucker") is Business Name, 2BB (owner date of
  // birth) is the business Zip Code.
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const name = addExtText(h, 'U', '267', { caption: 'Business Name', ref: refOf('230') });
  addExtText(h, 'U', '2B5', { caption: 'Street Address', ref: refOf('27E') });
  const zip = addExtText(h, 'U', '2BB', { caption: 'Zip Code', ref: refOf('284') });
  const record = {
    applicant: { name: 'Example LLC', owner1: 'Test Owner' },
    garaging: { street: '1 Example St', city: 'Example City', zip: '21000' },
    operations: { businessClass: 'Expediter' },
    drivers: [{ first: 'Test', last: 'Owner', dob: '01/02/1980' }], vehicles: [], trailers: [], priorInsurance: [],
    coverage: { cargo: false, gl: false }, claims: {},
  };
  const report = await h.kit.fill(buildPlan(record, progressive), {});
  assert.equal(name.input.value, 'Example LLC');
  assert.equal(zip.input.value, '21000');
  assert.ok(!report.filled.some((x) => ['progressive.q267', 'progressive.q2BB'].includes(x.path)), 'the old numbers answer nothing');
});

test('a step with only a question number finds nothing', async () => {
  const h = harness({ ext: true });
  const field = addExtText(h, 'U', '3A01', { caption: 'Some question' });
  const report = await h.kit.fill([{ id: 'n', q: '3A01', path: 'synthetic.n', kind: 'text', value: 'x' }], { maxRounds: 2 });
  assert.equal(field.input.value, '');
  assert.equal(report.filled.length, 0);
  assert.equal(report.unknown.length, 1);
});

test('the cargo row and the cargo section both read "Motor Trucking Cargo": each gets the cargo answer', async () => {
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const limits = ['Not selected', '$100k with a $1,000 Deductible'].map((label) => ({ get: () => label }));
  const row = addExtText(h, 'c', '2150', { caption: 'Motor Trucking Cargo' });
  const section = addExtText(h, 'c', '216F', { caption: 'Motor Trucking Cargo' });
  for (const f of [row, section]) Object.assign(f.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => limits } });
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: { cargo: true, cargoLimit: 100000, cargoDeductible: 1000 }, claims: {} };
  const plan = buildPlan(record, progressive).filter((s) => ['2150', '216F'].includes(s.q));
  const report = await h.kit.fill(plan, { maxRounds: 4 });
  assert.equal(row.cmp.getValue(), '$100k with a $1,000 Deductible');
  assert.equal(section.cmp.getValue(), '$100k with a $1,000 Deductible');
  assert.equal(report.unknown.length, 0);
});

// Fable on PR #43: a field found by its data-model name whose question reads differently now is
// answered but flagged; a known wording on a field whose data-model name isn't the rule's is a
// probable rename, left with the agent; a text rule never takes a field another rule knows by name.
test('a reworded question is answered and flagged; a renamed field is reported and left; names beat texts', async () => {
  const record = {
    applicant: { name: 'Example LLC', owner1: 'Test Owner' }, garaging: { street: '1 Example St', city: 'Example City', zip: '21000' },
    operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: {},
  };
  const plan = buildPlan(record, progressive).filter((s) => ['230', '233'].includes(s.q));
  // Business Name under its data-model name, with new wording: answered, and the agent checks it.
  let h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const name = addExtText(h, 'U', '267', { caption: 'Legal Business Name', ref: refOf('230') });
  let report = await h.kit.fill(plan, {});
  assert.equal(name.input.value, 'Example LLC');
  assert.equal(report.reworded.length, 1);
  assert.ok(report.checks.some((x) => /wording of this question changed/.test(x.note)));
  assert.equal(name.input.getAttribute('data-rater-autofill'), 'needs');
  // The same wording under another data-model name: probably renamed, so nothing is typed.
  h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const renamed = addExtText(h, 'U', '267', { caption: 'Business Name', ref: 'AccountInput.LegalBusinessName' });
  report = await h.kit.fill(plan, {});
  assert.equal(renamed.input.value, '');
  assert.deepEqual(Array.from(report.renamed, (x) => [x.name, x.now]), [['Business / sole proprietor name', 'AccountInput.LegalBusinessName']]);
  assert.equal(renamed.input.getAttribute('data-rater-autofill'), 'needs');
  assert.ok(Array.from(report.unknown, (x) => x.label).includes('Business Name'), 'left for the agent');
  // A page adapter that can't read the new name (GEICO's id shape, 2026-11-12): `now` is the masked
  // shape of the box's id, tagged so it isn't read as a parsed name, and never holds its digits.
  h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const unread = addExtText(h, 'U', '267', { caption: 'Business Name', ref: 'AccountInput.LegalBusinessName' });
  unread.input.removeAttribute('fieldref');
  report = await h.kit.fill(plan, {});
  assert.equal(report.renamed.length, 1);
  assert.match(report.renamed[0].now, /^id:/);
  assert.ok(!/\d/.test(report.renamed[0].now));
  // DBA Name's box known by name; a text rule reading "DBA Name" can't take it.
  h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const dba = addExtText(h, 'U', '26A', { caption: 'DBA Name', ref: refOf('233') });
  report = await h.kit.fill([...plan, { id: 'text-dba', q: '9999', ask: ['DBA Name'], pages: ['BusinessOwnerInfo'], path: 'synthetic.dba', kind: 'text', value: 'NOPE' }], {});
  assert.equal(dba.input.value, '');
  assert.equal(report.unknown.length, 0);
});

// OK live run, 2026-10-07: what Progressive's Rates says, in its own words. "Total premium amount
// $… per year" is a current premium; "please "recalculate"" / "Recalculate to see coverage cost"
// are out-of-date rates.
test("Progressive's premium and stale-rates wording are recognized", async () => {
  const good = premiumHarness({ recalcResult: 'Total premium amount $12,815.00 per year including Electronic Funds Transfer (EFT) discount' });
  good.h.document.body.innerText = 'The coverages have changed, please "recalculate" to see your rate.';
  await good.h.kit.fill(coverageActionPlan(), { maxRounds: 4 });
  assert.equal(good.recalc._clicked, true, 'quoted "recalculate" is out of date');
  assert.equal(good.bill._clicked, true, '"Total premium amount $…" is a current premium');
  const cost = premiumHarness({ recalcResult: 'Total premium amount $9,000.00 per year' });
  cost.h.document.body.innerText = 'Recalculate to see coverage cost';
  await cost.h.kit.fill(coverageActionPlan(), { maxRounds: 4 });
  assert.equal(cost.recalc._clicked, true);
  assert.equal(cost.bill._clicked, true);
});

test('ZIP+4 on either side is the same ZIP', async () => {
  for (const [page, intake] of [['74129-1234', '74129'], ['74129', '74129-1234'], ['74129-5678', '74129-1234']]) {
    const h = harness({ ext: true, search: '?pageName=AddVehicle' });
    const zip = addExtText(h, 'U', '2B92', { caption: 'Zip code where the vehicle is located', value: page });
    const report = await h.kit.fill([{ id: 'zip', q: '2B92', field: fieldOf('2B92'), path: 'garaging.zip', kind: 'text', value: intake }], { maxRounds: 2 });
    assert.equal(report.kept.some((x) => x.differs), false, `${page} vs ${intake}`);
    assert.equal(zip.input.value, page, 'left as the page has it');
  }
  const h = harness({ ext: true, search: '?pageName=AddVehicle' });
  addExtText(h, 'U', '2B92', { caption: 'Zip code where the vehicle is located', value: '74130' });
  const report = await h.kit.fill([{ id: 'zip', q: '2B92', field: fieldOf('2B92'), path: 'garaging.zip', kind: 'text', value: '74129-1234' }], { maxRounds: 2 });
  assert.equal(report.kept.some((x) => x.differs), true, 'another ZIP still differs');
});

test('Continue is not clicked on a page whose questions have not drawn yet', async () => {
  const plan = [{ id: 'name', q: '230', field: fieldOf('230'), pages: ['BusinessOwnerInfo'], path: 'applicant.name', kind: 'text', value: 'Example LLC' }];
  const empty = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const start = addButton(empty, 'Ok, start quote.');
  start.onclick = () => { start._clicked = true; };
  await empty.kit.fill(plan, { maxRounds: 2, advance: { text: '^(continue|ok,? start quote\\.?)\\W*$' } });
  assert.equal(start._clicked, undefined, 'nothing drawn yet: no Continue');
  // A list page with no questions of its own still continues.
  const list = harness({ ext: true, search: '?pageName=DriverSummary' });
  const next = addButton(list, 'Continue');
  next.onclick = () => { next._clicked = true; };
  await list.kit.fill(plan, { maxRounds: 2, advance: { text: '^(continue|ok,? start quote\\.?)\\W*$' } });
  assert.equal(next._clicked, true);
});

test('a button that shows only once the page took an answer: the answer is picked again, once', async () => {
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const commodity = new SelectNode([{ text: '', value: '' }, { text: 'Other Consumer Goods', value: 'ocg' }],
    { id: `f_c${'A'.repeat(32)}21AB_1_1`, attrs: { fieldref: 'MTCargoCommodityCategories.MTCargoListOfCommodities' } });
  commodity.value = 'ocg';
  h.document.body.append(commodity);
  let picks = 0;
  commodity.addEventListener('change', () => { picks++; if (picks === 1) { const done = addButton(h, 'Done with this coverage'); done.onclick = () => { done._clicked = true; h.done = done; }; } });
  const plan = [
    { id: 'commodity', q: '216B', field: 'MTCargoCommodityCategories.MTCargoListOfCommodities', path: 'progressive.q216B', kind: 'choice', value: 'Other Consumer Goods', section: { id: 'cargo', part: 'section' } },
    { id: 'done', kind: 'action', action: 'doneCargo', text: '^done with this coverage$', pages: ['CoveragesRates'], after: ['progressive.q216B'], afterAny: [], afterActions: [], afterPages: [], unless: [], nudge: 'progressive.q216B' },
  ];
  await h.kit.fill(plan, { maxRounds: 6 });
  assert.equal(picks, 1, 'picked again once');
  assert.equal(h.done?._clicked, true, 'then Done');
  // On ExtJS the re-pick hands the select listeners the picked record, as a real pick does.
  const x = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const list = addExtText(x, 'c', '216B', { caption: ' ', value: 'Other Consumer Goods' });
  const records = ['', 'Other Consumer Goods'].map((label) => ({ label, get: () => label }));
  Object.assign(list.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records } });
  const got = [];
  list.cmp.on('select', (cmp, rec) => { got.push(rec); if (rec?.label === 'Other Consumer Goods') { const done = addButton(x, 'Done with this coverage'); done.onclick = () => { done._clicked = true; x.done = done; }; } });
  await x.kit.fill(plan, { maxRounds: 6 });
  assert.equal(got.length, 1);
  assert.equal(got[0], records[1], 'the record, not its value');
  assert.equal(x.done?._clicked, true);
});

// FL live run, 2026-10-28 (cargo $100k/$1k, general freight): Rates fills whose reports never
// reached the panel left openCargo and addCargoCommodity out of its done helpers, so the next fill
// pressed "+" again (inside the open section, the commodity list's own add) and Add a commodity
// again: one empty commodity row per fill, which the agent removed with "x". The page decides now:
// an open cargo section is not opened again, and a commodity row there is never joined by another.
test('Progressive cargo: Add a commodity adds the one row the intake needs, never a second', async () => {
  const record = { applicant: {}, garaging: { state: 'FL' }, operations: { businessClass: 'Freight Hauler', whatHaul: 'General freight' }, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: { cargo: true, ntl: false }, claims: { hasClaims: false } };
  const plan = buildPlan(record, progressive).filter((s) => ['openCargo', 'addCargoCommodity'].includes(s.action));
  assert.equal(plan.length, 2);
  // Rates with the cargo section open: its question, a commodity row (or none), the "-" that closes
  // the row, the commodity list's "+" and its Add a commodity.
  const page = ({ row }) => {
    const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
    const cargo = new FakeNode('div', { textContent: 'Motor Truck Cargo' });
    cargo.append(new FakeNode('button', { textContent: '-' }),
      makeInput({ name: 'mobileHomes', type: 'radio', value: 'No', attrs: { fieldref: 'MotorTruckingCargoInput.MTCargoMobileHomesQuestion' } }));
    if (row) {
      for (const [ref, text] of [['MTCargoCommodityCategories.MTCargolistOfCommodityCategories', 'Consumer Goods'], ['MTCargoCommodityCategories.MTCargoListOfCommodities', 'Other Consumer Goods']]) {
        const list = new SelectNode([{ text: '', value: '' }, { text, value: 'x' }], { attrs: { fieldref: ref } });
        if (row === 'filled') list.value = 'x';
        cargo.append(list);
      }
    }
    const plus = cargo.append(new FakeNode('button', { textContent: '+' }));
    const add = cargo.append(new FakeNode('button', { textContent: 'Add a commodity' }));
    h.document.body.append(cargo);
    const presses = [];
    plus.addEventListener('click', () => presses.push('+'));
    add.addEventListener('click', () => presses.push('Add a commodity'));
    return { h, presses };
  };
  // The fill after one whose report was lost (no done helpers), with the row filled or blank.
  for (const row of ['filled', 'blank']) {
    const { h, presses } = page({ row });
    const report = await h.kit.fill(plan, { maxRounds: 4 });
    assert.deepEqual(presses, [], `a ${row} row: nothing pressed`);
    assert.equal(report.actions.length, 0, `a ${row} row: nothing clicked`);
  }
  // The section open with no commodity row yet: Add a commodity, once, as before.
  const { h, presses } = page({ row: null });
  await h.kit.fill(plan, { maxRounds: 4, doneActions: ['openCargo'] });
  assert.deepEqual(presses, ['Add a commodity']);
});

test('a question whose wording carries a date is not flagged as reworded when the date moves', async () => {
  // An expediter: outside the supported classes the standard No would be a check item (review mode).
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: { hasClaims: false } };
  const plan = buildPlan(record, progressive).filter((s) => ['28F5', '299D'].includes(s.q));
  const h = harness({ progressive: true, search: '?pageName=AddDriver' });
  const yesNo = (ref, question) => radioGroup(question, ...['Yes', 'No'].map((value) => makeInput({ name: `r_${ref}`, type: 'radio', value, attrs: { fieldref: ref } })));
  const accidents = yesNo('DriverInput.AnyAccidentsViolationsPastExpYears', 'Has this driver had any accidents, claims or violations in the past 3 years? (since 11/2023)');
  const defensive = yesNo('DriverInput.DefensiveDriverDiscount', 'Defensive Driver Discount');
  h.document.body.append(accidents, defensive);
  const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  assert.equal(report.reworded.length, 0);
  assert.equal(report.checks.length, 0);
  assert.equal(accidents.children.find((r) => r.checked)?.value, 'No');
  assert.equal(defensive.children.find((r) => r.checked)?.value, 'No', 'defensive driver discount: standard No');
  assert.equal(report.unknown.length, 0);
});

// Agents' quotes on 0.9.26, 2026-11-02 (W45-01): Snapshot Pro and the telematics question were
// unfamiliar and held Continue. Now Snapshot Pro is a named agent's question, telematics the
// intake's ELD answer, and the same field asking about dashcams is never answered from the ELD.
// The Smart Haul email box is the agent's own address: with Progressive's whole plan and a client
// email on the record, no rule types the client's email into it.
test('More About Business: telematics from the ELD box, Snapshot Pro, dashcams and the Smart Haul email the agent\'s, none unfamiliar (W45-01)', async () => {
  const record = { applicant: { email: 'client@example.test' }, garaging: {}, operations: { businessClass: 'Expediter', usesEld: true }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: { hasClaims: false } };
  const plan = buildPlan(record, progressive);
  for (const [device, picked] of [['telematics device(s)', 'Yes'], ['dashcam(s)', null]]) {
    const h = harness({ progressive: true, search: '?pageName=MoreAboutBusiness' });
    const yesNo = (ref, question) => {
      const radios = ['Yes', 'No'].map((value) => makeInput({ name: `r_${ref}`, type: 'radio', value, attrs: { fieldref: ref } }));
      h.document.body.append(radioGroup(question, ...radios));
      return radios;
    };
    const snapshot = yesNo('TelematicsInput.EnrollInSnapshotProInd', 'Does the customer want to save 15% by participating in Snapshot Pro?');
    const devices = yesNo('TelematicsInput.MandatoryExistingDevices', `Does the customer have ${device} in their vehicle(s)?`);
    const email = makeInput({ name: 'smartHaulEmail', type: 'text', ariaLabel: 'Email address provided:', attrs: { fieldref: 'PolicyInput.SmartHaulEmail' } });
    h.document.body.append(email);
    const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
    assert.equal(devices.find((r) => r.checked)?.value ?? null, picked, device);
    assert.equal(snapshot.find((r) => r.checked)?.value ?? null, null, 'Snapshot Pro: the agent\'s');
    assert.equal(email.value, '', 'the Smart Haul email: never the client\'s');
    assert.equal(report.unknown.length, 0, device);
    const notes = [...report.noData, ...report.checks].map((x) => x.note).join(' ');
    assert.match(notes, /Snapshot Pro/, device);
    assert.match(notes, /your own email/, device);
  }
});

// TNI, 2026-11-13, W48-10 (agents' quotes on 0.9.31 and 0.9.40: Progressive's vendor question after
// the telematics Yes was unfamiliar and required): the intake's ELD brand when the list names that
// vendor (case, punctuation, spacing and Inc / LLC aside), else the agent's with the brand quoted;
// never Other, Undecided or a near name. Asked about a dashcam, the agent's.
const TELEMATICS_VENDORS = ['Geotab', 'Samsara', 'Undecided (Participating Dashcam)', 'Big Road', 'Blue Ink Tech (BIT)', 'EZLogz', 'ELD Mandate', 'Garmin International',
  'J.J. Keller & Associates', 'Linxup', 'Motive', 'Omnitracs, LLC', 'Rand McNally', 'SmartDrive', 'Transflo', 'Truck X', 'Trucker Path', 'T-Mobile', 'Verizon Connect', 'Verizon Connect - Fleetmatics', 'Other'];
const ELD_PROVIDERS = ['Motive (formerly KeepTruckin)', 'Geotab', 'Omnitracs, LLC', 'Big Road', 'Blue Ink Tech (BIT)', 'E Z Logz', 'ELD Mandate', 'Garmin International', 'J.J. Keller & Associates',
  'Linxup', 'Rand McNally', 'Samsara', 'SmartDrive', 'Transflo', 'Truck X', 'Trucker Path', 'T-Mobile', 'Verizon Connect', 'Verizon Connect - Fleetmatics', 'Other'];
async function fillVendor({ eldBrand, caption = 'Please select the customer\'s telematics vendor.', options = TELEMATICS_VENDORS, shown = true }) {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter', usesEld: true, eldBrand }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: { hasClaims: false } };
  const plan = buildPlan(record, progressive).filter((s) => s.field === 'PolicyInput.ELDProvider');
  const h = harness({ ext: true, search: '?pageName=MoreAboutBusiness' });
  const vendor = shown ? addExtText(h, 'v', '133', { caption, ref: 'PolicyInput.ELDProvider', required: true }) : null;
  if (vendor) Object.assign(vendor.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => options.map((label) => ({ get: () => label })) } });
  const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  return { picked: vendor?.cmp.getValue() ?? null, report, needs: report.noData.map((x) => x.note).join(' ') };
}

test('Progressive More About Business: the telematics vendor is the intake\'s ELD brand when listed, else the agent\'s with the brand quoted (W48-10)', async () => {
  for (const [eldBrand, picked, options, caption] of [
    ['Motive', 'Motive'], ['samsara', 'Samsara'], ['Omnitracs', 'Omnitracs, LLC'], ['Geotab Inc.', 'Geotab'], ['BigRoad', 'Big Road'], ['Verizon Connect', 'Verizon Connect'],
    // Progressive's ELD-provider wording of the same question, and its list's names.
    ['Motive', 'Motive (formerly KeepTruckin)', ELD_PROVIDERS, 'Please select the customer\'s Electronic Logging Device (ELD) provider from the following list:'],
    ['EZLogz', 'E Z Logz', ELD_PROVIDERS, 'Please select the customer\'s Electronic Logging Device (ELD) provider from the following list:'],
  ]) {
    const r = await fillVendor({ eldBrand, options, caption });
    assert.equal(r.picked, picked, eldBrand);
    assert.deepEqual([r.report.filled.length, r.report.noData.length, r.report.unknown.length, r.report.checks.length], [1, 0, 0, 0], eldBrand);
  }
  // Not listed by that name (a near name, a former name, a misspelling): the agent's, the brand quoted, nothing picked.
  for (const eldBrand of ['Garmin', 'KeepTruckin', 'Verizon', 'JJ Keller', 'Samsara ELD', 'Acme Logs']) {
    const r = await fillVendor({ eldBrand });
    assert.equal(r.picked, '', eldBrand);
    assert.match(r.needs, new RegExp(`doesn't list the intake's ELD brand "${eldBrand}"`), eldBrand);
    assert.deepEqual([r.report.filled.length, r.report.unknown.length], [0, 0], eldBrand);
    assert.ok(r.report.noData.every((x) => x.manualOnly), eldBrand);
  }
  // No brand, or one that names no vendor: never Other or Undecided on our own.
  for (const [eldBrand, note] of [[null, /no ELD brand/], ['Other', /ELD brand is "Other"/], ['Undecided', /ELD brand is "Undecided"/]]) {
    const r = await fillVendor({ eldBrand });
    assert.equal(r.picked, '', String(eldBrand));
    assert.match(r.needs, note, String(eldBrand));
    assert.deepEqual([r.report.filled.length, r.report.unknown.length], [0, 0], String(eldBrand));
  }
  // Asked about a dashcam: the agent's, even with the intake's ELD brand listed.
  const dashcam = await fillVendor({ eldBrand: 'Motive', caption: 'Please select the customer\'s dashcam vendor.' });
  assert.equal(dashcam.picked, '');
  assert.match(dashcam.needs, /dashcam vendor/);
  assert.deepEqual([dashcam.report.filled.length, dashcam.report.unknown.length], [0, 0]);
  // The telematics question answered No: no vendor question, nothing flagged.
  const none = await fillVendor({ eldBrand: 'Motive', shown: false });
  assert.deepEqual([none.report.filled.length, none.report.noData.length, none.report.unknown.length, none.report.leftRequired.length, none.report.checks.length], [0, 0, 0, 0, 0]);
});

// KY live run, 2026-10-26 (W44-32): Progressive asked the defensive driver discount about an Armed
// Forces course, with No pre-selected; the fill kept it but held Continue on a reworded check, and the
// agent confirmed No. That wording is now one of the rule's: TNI's No, no check.
test('the defensive driver discount asked about an Armed Forces course is TNI\'s No, not a reworded check (W44-32)', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: { hasClaims: false } };
  const plan = buildPlan(record, progressive).filter((s) => s.q === '299D');
  for (const preset of [null, 'No']) {
    const h = harness({ progressive: true, search: '?pageName=AddDriver' });
    const radios = ['Yes', 'No'].map((value) => makeInput({ name: 'r_defensive', type: 'radio', value, checked: value === preset, attrs: { fieldref: 'DriverInput.DefensiveDriverDiscount' } }));
    h.document.body.append(radioGroup('Has this driver completed an approved United States Armed Forces defensive driving course within the last 3 years?', ...radios));
    const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
    assert.equal(radios.find((r) => r.checked)?.value, 'No', String(preset));
    assert.deepEqual([report.reworded.length, report.checks.length, report.unknown.length], [0, 0, 0], String(preset));
  }
});

// TNI, 2026-10-26 (answer to PR question, W44-32): the Armed Forces wording is No also when the notes
// mention a defensive driving course that isn't said to be military. The old wording keeps such a
// course the agent's, and a military course stays the agent's in either wording.
test('a civilian defensive driving course in the notes: the Armed Forces wording stays TNI\'s No, the old wording the agent\'s', async () => {
  const ARMED = 'Has this driver completed an approved United States Armed Forces defensive driving course within the last 3 years?';
  const fillWith = async (question, notes) => {
    const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: { hasClaims: false }, notes: { text: notes } };
    const h = harness({ progressive: true, search: '?pageName=AddDriver' });
    const radios = ['Yes', 'No'].map((value) => makeInput({ name: 'r_defensive', type: 'radio', value, attrs: { fieldref: 'DriverInput.DefensiveDriverDiscount' } }));
    h.document.body.append(radioGroup(question, ...radios));
    const report = await h.kit.fill(buildPlan(record, progressive).filter((s) => s.q === '299D'), { maxRounds: 4, replaceChoices: true });
    return { picked: radios.find((r) => r.checked)?.value ?? null, report, theirs: [...report.noData, ...report.checks].map((x) => x.note).join(' ') };
  };
  const civilian = 'Driver took a defensive driving course last year.';
  const armed = await fillWith(ARMED, civilian);
  assert.equal(armed.picked, 'No');
  assert.deepEqual([armed.report.reworded.length, armed.report.checks.length, armed.report.noData.length, armed.report.unknown.length], [0, 0, 0, 0]);
  const old = await fillWith('Defensive Driver Discount', civilian);
  assert.equal(old.picked, null, 'the old wording: the agent\'s');
  assert.match(old.theirs, /defensive driving course/);
  const military = await fillWith(ARMED, 'Completed the Army defensive driving course in 2024.');
  assert.equal(military.picked, null, 'a military course: the agent\'s');
  assert.match(military.theirs, /Army defensive driving course/);
});

// W48-04 (0.9.40, 2 quotes): with "accidents, claims or violations?" Yes, Add Driver draws a row per
// incident (its date, DateOfIncidentDup while the row is new and DateOfIncident once Progressive took
// one, and the incident type). They were unfamiliar questions. They are the client's facts: the
// agent's, each with a note quoting the claims box's notes, never filled from them.
test('Progressive\'s incident rows on Add Driver are the agent\'s facts, never filled from the claims notes (W48-04)', async () => {
  const record = (claims) => ({ applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims });
  const fillRows = async (claims, rows) => {
    const h = harness({ ext: true, search: '?pageName=AddDriver' });
    // As the live page draws them (usage log, 0.9.40): the data-model name and the question.
    const LIVE = { '29C3': ['AccidentsViolationsInput.DateOfIncidentDup', 'Date of Incident'], '29C5': ['AccidentsViolationsInput.DateOfIncident', 'Date of Incident'], '29C7': ['AccidentsViolationsInput.IncidentInput', 'Incident'] };
    const fields = rows.map(([q, row, value = '']) => addExtText(h, 'd', q, { row, value, required: true, ref: LIVE[q][0], caption: LIVE[q][1] }));
    const report = await h.kit.fill(buildPlan(record(claims), progressive), { maxRounds: 3 });
    const incident = (list) => list.filter((x) => /^29C/.test(x.q ?? ''));
    return { report, fields, unknown: incident(report.unknown), filled: incident(report.filled), left: incident(report.noData) };
  };
  // A first row the agent dated and typed, and a new second row.
  const claims = { hasClaims: true, notes: 'Rear-ended on 3/2/2024; speeding ticket 2025' };
  const two = await fillRows(claims, [['29C5', '6_1', '03/02/2024'], ['29C7', '6_1', 'Accident - Not At Fault'], ['29C3', '6_2'], ['29C7', '6_2']]);
  assert.deepEqual(plain(two.unknown), [], 'no incident row is unfamiliar');
  assert.deepEqual(plain(two.filled), []);
  assert.deepEqual(two.fields.map((f) => f.cmp.getValue()), ['03/02/2024', 'Accident - Not At Fault', '', ''], 'nothing typed from the claims notes');
  assert.equal(two.left.length, 4, 'each row\'s date and type are the agent\'s');
  assert.ok(two.left.every((x) => x.manualOnly && /Rear-ended on 3\/2\/2024; speeding ticket 2025/.test(x.note)), 'with the claims notes quoted');
  assert.deepEqual(collectItems([two.report]).items.filter((x) => /^29C/.test(x.q ?? '')), [], 'never the AI\'s');
  // A Yes without notes: still the agent's, said so.
  const bare = await fillRows({ hasClaims: true, notes: null }, [['29C3', '6_1'], ['29C7', '6_1']]);
  assert.deepEqual([bare.unknown.length, bare.filled.length, bare.left.length], [0, 0, 2]);
  assert.match(bare.left[0].note, /claims box gives no details/);
  // No claims: Progressive draws no rows, and nothing about incidents is left for the agent.
  const none = await fillRows({ hasClaims: false, notes: null }, []);
  assert.deepEqual([none.unknown.length, none.filled.length, none.left.length], [0, 0, 0]);
});

// KY live run, 2026-10-26 (W44-32): Progressive's anti-theft list (no caption of its own) was
// unfamiliar and required, with nothing selected; the agent picked None. TNI: None when Progressive
// hasn't selected one, and its own choice (the VIN lookup's) kept as it is, without a check, also with
// Replace existing answers; Progressive's other pre-selected answers are still replaced.
test('Progressive\'s anti-theft device: None when nothing is selected, Progressive\'s own choice kept (keepPreset, W44-32)', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [{ type: 'Van' }], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, progressive, { vehicles: 0 }).filter((s) => s.q === '2CFA');
  assert.equal(plan.length, 1);
  for (const overwrite of [false, true]) {
    for (const [current, kept] of [['', 'None'], ['Anti-Theft Device 2', 'Anti-Theft Device 2'], ['None', 'None']]) {
      const h = harness({ ext: true, search: '?pageName=AddVehicle' });
      const list = addExtText(h, 'c', '2CFA', { caption: ' ', ref: 'RiskInputNonShredded.AntiTheftDeviceAgentOptions', required: true, value: current });
      const records = ['', 'None', 'Anti-Theft Device 1', 'Anti-Theft Device 2', 'Anti-Theft Device 3'].map((label) => ({ get: () => label }));
      Object.assign(list.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records } });
      const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true, overwrite });
      const where = `${current || 'empty'}${overwrite ? ', replace existing answers' : ''}`;
      assert.equal(list.cmp.getValue(), kept, where);
      assert.equal(report.filled.length, current ? 0 : 1, where);
      assert.deepEqual([report.checks.length, report.unknown.length, report.leftRequired.length, report.blockers.length], [0, 0, 0, 0], where);
    }
  }
});

// The same rule when Progressive selects a device a moment after the fill gave None (a late answer
// from its VIN lookup): Progressive's choice is kept, not overwritten with None again (PR #196 review).
test('Progressive\'s anti-theft device selected by the page after the fill gave None: its choice is kept, not given None again (keepPreset)', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [{ type: 'Van' }], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, progressive, { vehicles: 0 }).filter((s) => s.q === '2CFA');
  // 20 ms: while the fill is still on the page (this harness's pages settle at once).
  for (const [overwrite, ms] of [[false, 20], [true, 20]]) {
    const h = harness({ ext: true, search: '?pageName=AddVehicle' });
    let late = false;
    const list = addExtText(h, 'c', '2CFA', { caption: ' ', ref: 'RiskInputNonShredded.AntiTheftDeviceAgentOptions', required: true, value: '',
      onSet: (cmp, v) => {
        if (v !== 'None' || late) return;
        late = true;
        setTimeout(() => { cmp._value = 'Anti-Theft Device 2'; cmp.el.dom.value = cmp._value; }, ms);
      } });
    const records = ['', 'None', 'Anti-Theft Device 1', 'Anti-Theft Device 2', 'Anti-Theft Device 3'].map((label) => ({ get: () => label }));
    Object.assign(list.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => records } });
    const report = await h.kit.fill(plan, { maxRounds: 6, replaceChoices: true, overwrite });
    const where = `${ms} ms${overwrite ? ', replace existing answers' : ''}`;
    assert.equal(list.cmp.getValue(), 'Anti-Theft Device 2', where);
    assert.deepEqual([report.filled.length, report.failed.length, report.checks.length], [0, 0, 0], `${where}: ${JSON.stringify(report.failed)}`);
  }
});

// FL live recording, 2026-11-04: a box truck's VIN lookup left the gross vehicle weight empty, and
// no step named it (ignored as the lookup's), so the panel never showed it. TNI: the lookup's weight
// kept as it is, else the list's first option. The live page's question id (2C41) isn't the
// rule's (2BB4, an older capture's): the step finds it by its wording.
test('Progressive\'s gross vehicle weight and annual mileage, each on its own: the list\'s first option when the VIN lookup left it empty, its own choice kept (keepPreset)', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Freight Hauler' }, drivers: [], vehicles: [{ type: 'Box Truck' }], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
  const all = buildPlan(record, progressive, { vehicles: 0 });
  const plan = all.filter((s) => s.q === '2BB4' || s.q === '2BCB');
  assert.equal(plan.length, 2);
  const lists = {
    gvw: { q: '2C41', caption: 'What is the gross vehicle weight?', ref: 'RiskInput.GrossWeight', options: ['', '19,501 to 26,000', '26,001 to 33,000', '45,001 or more'] },
    miles: { q: '2BCB', caption: 'Annual Mileage', ref: 'RiskInput.AnnualMileage', options: ['', '8,000 - 11,999', '12,000 - 15,999', '16,000 - 19,999'] },
  };
  // The FL run: the lookup selected the mileage and left the weight empty; and the other ways round.
  const cases = [[null, '16,000 - 19,999'], ['26,001 to 33,000', null], [null, null], ['26,001 to 33,000', '16,000 - 19,999']];
  for (const overwrite of [false, true]) {
    for (const [gvw, miles] of cases) {
      const h = harness({ ext: true, search: '?pageName=AddVehicle' });
      const made = {};
      for (const [key, current] of [['gvw', gvw], ['miles', miles]]) {
        const l = lists[key];
        made[key] = addExtText(h, 'c', l.q, { caption: l.caption, ref: l.ref, required: true, value: current ?? '' });
        Object.assign(made[key].cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => l.options.map((label) => ({ get: () => label })) } });
      }
      const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true, overwrite });
      const where = `GVW ${gvw ?? 'empty'}, mileage ${miles ?? 'empty'}${overwrite ? ', replace existing answers' : ''}`;
      assert.equal(made.gvw.cmp.getValue(), gvw ?? '19,501 to 26,000', where);
      assert.equal(made.miles.cmp.getValue(), miles ?? '8,000 - 11,999', where);
      assert.equal(report.filled.length, (gvw ? 0 : 1) + (miles ? 0 : 1), where);
      assert.deepEqual([report.checks.length, report.unknown.length, report.leftRequired.length, report.blockers.length], [0, 0, 0, 0], where);
    }
  }
});

// AmWINS' vehicle rows after Import Valid Records: each row shows a VIN, in the import's order,
// not the intake's. A step with a `witness` takes the row whose VIN is its unit's; a unit whose
// VIN is on no row (rejected by the import) or on two stays the agent's, named without its VIN.
// (The harness matches simple selectors only, so the rows' controls are found by data-id alone.)
function vehicleRows(h, vins) {
  const panel = new FakeNode('div', { id: 'vehiclesPanel' });
  const rows = vins.map((vin, i) => {
    const row = new FakeNode('div', { className: 'app-rp-section', attrs: { 'data-id': String(i) } });
    const box = new FakeNode('div');
    const vinInput = makeInput({ ariaLabel: 'VIN', value: vin, attrs: { 'data-id': 'vin' } });
    const body = makeInput({ ariaLabel: 'Body Type', attrs: { 'data-id': 'bodyType' } });
    box.append(vinInput, body);
    row.append(box);
    panel.append(row);
    return { row, vin: vinInput, body };
  });
  h.document.body.append(panel);
  return rows;
}
const VINS = ['1FTBR3X87MKA00001', '1FTBR3X87MKA00002', '1FTBR3X87MKA00003'];
const witnessPlan = (vins = VINS) => vins.flatMap((vin, i) => [
  { id: `vin${i}`, selector: '[data-id="vin"]', path: `vehicles[${i}].vin`, kind: 'text', value: vin, trustPage: true, name: 'VIN', witness: { selector: '[data-id="vin"]', path: `vehicles[${i}].vin`, value: vin } },
  { id: `body${i}`, selector: '[data-id="bodyType"]', path: `amwins.q${i}`, kind: 'text', value: ['Box Truck', 'Cargo Van', 'Pickup Truck'][i], name: 'Body type', witness: { selector: '[data-id="vin"]', path: `vehicles[${i}].vin`, value: vin } },
]);

test('rows in another order than the intake: each unit\'s answers land on the row with its VIN', async () => {
  const h = harness();
  const rows = vehicleRows(h, [VINS[2], VINS[1], VINS[0]]);
  const report = await h.kit.fill(witnessPlan(), { maxRounds: 8 });
  assert.deepEqual(rows.map((r) => r.body.value), ['Pickup Truck', 'Cargo Van', 'Box Truck']);
  assert.equal(report.filled.length, 3, JSON.stringify(report.failed));
  assert.equal(report.noData.length, 0);
  assert.ok(!report.kept.some((x) => x.differs), 'the VIN the page shows is the intake\'s: kept, no flag');
  assert.deepEqual(rows.map((r) => r.vin.value), [VINS[2], VINS[1], VINS[0]], 'trustPage: the page\'s VIN stays');
  assert.equal(report.blockers.length, 0);
});

test('a VIN the import rejected has no row: that unit stays the agent\'s, named without its VIN; the others fill', async () => {
  const h = harness();
  const rows = vehicleRows(h, [VINS[0], VINS[2]]);
  const plan = witnessPlan();
  // A vehicle whose VIN isn't on the intake either: that is said instead.
  plan.push({ id: 'body3', selector: '[data-id="bodyType"]', path: 'amwins.q3', kind: 'text', value: 'Van', name: 'Body type', witness: { selector: '[data-id="vin"]', path: 'vehicles[3].vin', value: null } });
  const report = await h.kit.fill(plan, { maxRounds: 8 });
  assert.deepEqual(rows.map((r) => r.body.value), ['Box Truck', 'Pickup Truck']);
  assert.deepEqual(Array.from(report.noData, (x) => `${x.label}: ${x.note}`), [
    'Vehicle 2: the row for vehicle 2 (its VIN) wasn\'t found; check the rows and answer its questions yourself.',
    'Vehicle 4: the intake has no VIN for vehicle 4; check the rows and answer its questions yourself.',
  ], 'one note per unit, no VIN in it');
  assert.ok(!JSON.stringify(report.noData).includes(VINS[1]));
  assert.ok(report.blockers.some((b) => /needs you: Vehicle 2/.test(b)), report.blockers.join(' | '));
  assert.equal(report.failed.length, 0);
});

test('two rows with one VIN, or rows without VINs (before the import), give that unit no row', async () => {
  let h = harness();
  let rows = vehicleRows(h, [VINS[0], VINS[1], VINS[1]]);
  let report = await h.kit.fill(witnessPlan(VINS.slice(0, 2)), { maxRounds: 6 });
  assert.deepEqual(rows.map((r) => r.body.value), ['Box Truck', '', '']);
  assert.deepEqual(Array.from(report.noData, (x) => x.label), ['Vehicle 2']);
  // Rows not yet imported show no VIN: nothing is typed into any of them.
  h = harness();
  rows = vehicleRows(h, ['', '', '']);
  report = await h.kit.fill(witnessPlan(), { maxRounds: 6 });
  assert.deepEqual(rows.map((r) => r.body.value), ['', '', '']);
  assert.deepEqual(Array.from(report.noData, (x) => x.label), ['Vehicle 1', 'Vehicle 2', 'Vehicle 3']);
  // Without rows on the page (another step of the application) nothing is said.
  h = harness();
  report = await h.kit.fill(witnessPlan(), { maxRounds: 3 });
  assert.equal(report.noData.length, 0);
});

test('a row showing a VIN the intake doesn\'t have: left as it is, one check naming its place, Continue held', async () => {
  const h = harness();
  const extra = '1FTBR3X87MKA00099';
  const rows = vehicleRows(h, [VINS[0], VINS[1], VINS[2], extra]);
  const report = await h.kit.fill(witnessPlan(), { maxRounds: 8 });
  assert.deepEqual(rows.map((r) => r.body.value), ['Box Truck', 'Cargo Van', 'Pickup Truck', ''], 'the extra row is never answered');
  assert.equal(rows[3].vin.value, extra, 'nor changed');
  assert.equal(report.unknown.length, 0, 'its questions are known ones, not unfamiliar');
  assert.equal(report.noData.length, 0);
  assert.deepEqual(Array.from(report.checks, (x) => x.label), ['Vehicle row 4 on the page']);
  assert.ok(!JSON.stringify(report.checks).includes('00099'), 'no client value in the check');
  assert.ok(report.blockers.includes('check: Vehicle row 4 on the page'), report.blockers.join(' | '));
  // A blank row next to the imported ones (not imported yet) is no vehicle: nothing to check.
  const h2 = harness();
  vehicleRows(h2, [VINS[0], VINS[1], VINS[2], '']);
  const plain = await h2.kit.fill(witnessPlan(), { maxRounds: 8 });
  assert.equal(plain.checks.length, 0);
  assert.equal(plain.blockers.length, 0, plain.blockers.join(' | '));
});

test('extra-row acknowledgement survives redraw and reorder, holds Continue until confirmed', async () => {
  const h = harness();
  const extra = '1FTBR3X87MKA00099';
  const rows = vehicleRows(h, [...VINS, extra]);
  const next = addButton(h, 'Continue');
  let advances = 0;
  next.onclick = () => advances++;
  const options = { maxRounds: 8, advance: { text: '^Continue$' } };
  const held = await h.kit.fill(witnessPlan(), options);
  const key = held.checks[0].key;
  assert.ok(key, 'the check must expose a dismissible acknowledgement key');
  assert.ok(!key.includes(extra), 'the key contains no VIN');
  assert.equal(advances, 0);
  rows[0].row.parentElement.remove();
  const redrawn = vehicleRows(h, [extra, VINS[2], VINS[0], VINS[1]]);
  const heldAgain = await h.kit.fill(witnessPlan(), options);
  assert.equal(heldAgain.checks[0].key, key, 'same vehicle, new DOM and position');
  assert.equal(advances, 0);
  const accepted = await h.kit.fill(witnessPlan(), { ...options, skip: [key] });
  assert.equal(accepted.checks.length, 0);
  assert.equal(accepted.blockers.length, 0, accepted.blockers.join(' | '));
  assert.equal(advances, 1);
  assert.equal(redrawn[0].vin.value, extra);
  assert.equal(redrawn[0].body.value, '', 'acknowledgement does not answer the extra vehicle');
  redrawn[0].vin.value = '1FTBR3X87MKA00098';
  const replaced = await h.kit.fill(witnessPlan(), { ...options, skip: [key] });
  assert.equal(replaced.checks.length, 1);
  assert.notEqual(replaced.checks[0].key, key, 'a replacement vehicle needs its own decision');
  assert.equal(advances, 1);
});

test('extra-row acknowledgement is separate for duplicates and expires in a new document', async () => {
  const extra = '1FTBR3X87MKA00099';
  const h = harness();
  const rows = vehicleRows(h, [...VINS, extra]);
  const first = await h.kit.fill(witnessPlan(), { maxRounds: 8 });
  const key = first.checks[0].key;
  assert.ok(key);
  rows[0].row.parentElement.remove();
  vehicleRows(h, [...VINS, extra, extra]);
  const duplicates = await h.kit.fill(witnessPlan(), { maxRounds: 8, skip: [key] });
  assert.equal(duplicates.checks.length, 2, 'a duplicate invalidates the earlier single-row decision');
  const keys = Array.from(duplicates.checks, x => x.key);
  assert.equal(new Set(keys).size, 2, 'each extra row has its own acknowledgement');
  const partial = await h.kit.fill(witnessPlan(), { maxRounds: 8, skip: [keys[0]] });
  assert.equal(partial.checks.length, 1);
  assert.equal(partial.checks[0].key, keys[1]);
  const accepted = await h.kit.fill(witnessPlan(), { maxRounds: 8, skip: keys });
  assert.equal(accepted.checks.length, 0);
  const fresh = harness();
  vehicleRows(fresh, [...VINS, extra, extra]);
  const newDocument = await fresh.kit.fill(witnessPlan(), { maxRounds: 8, skip: keys });
  assert.equal(newDocument.checks.length, 2, 'old quote acknowledgements never apply in another document');
  assert.ok(newDocument.checks.every(x => !keys.includes(x.key)));
});

test('extra-row acknowledgement expires after removal even if the same VIN returns', async () => {
  const extra = '1FTBR3X87MKA00099';
  const h = harness();
  const rows = vehicleRows(h, [...VINS, extra]);
  const first = await h.kit.fill(witnessPlan(), { maxRounds: 8 });
  const skip = [first.checks[0].key];
  rows[3].row.remove();
  const removed = await h.kit.fill(witnessPlan(), { maxRounds: 8, skip });
  assert.equal(removed.checks.length, 0);
  rows[0].row.parentElement.append(rows[3].row);
  const returned = await h.kit.fill(witnessPlan(), { maxRounds: 8, skip });
  assert.equal(returned.checks.length, 1, 'returning vehicle requires a new decision');
  assert.notEqual(returned.checks[0].key, skip[0]);
});

test('duplicate extra-row acknowledgement follows its DOM row and redraw needs fresh confirmation', async () => {
  const extra = '1FTBR3X87MKA00099';
  const h = harness();
  const rows = vehicleRows(h, [...VINS, extra, extra]);
  const first = await h.kit.fill(witnessPlan(), { maxRounds: 8 });
  const skip = [first.checks[0].key];
  const otherKey = first.checks[1].key;
  const panel = rows[0].row.parentElement;
  rows[3].row.remove();
  panel.append(rows[3].row);
  const reordered = await h.kit.fill(witnessPlan(), { maxRounds: 8, skip });
  assert.equal(reordered.checks.length, 1);
  assert.equal(reordered.checks[0].label, 'Vehicle row 4 on the page', 'the unreviewed row is still blocked');
  assert.equal(reordered.checks[0].key, otherKey);
  panel.remove();
  vehicleRows(h, [...VINS, extra, extra]);
  const redrawn = await h.kit.fill(witnessPlan(), { maxRounds: 8, skip: [...skip, otherKey] });
  assert.equal(redrawn.checks.length, 2, 'same-VIN duplicates cannot be identified across DOM replacement');
});

// A helper verified by what it shows: `revealed` (a question appeared or an answer changed since
// the click) and `{ appears }` (more of a selector than before). Nothing shown: unclicked and
// tried again, twice; then the agent is told to do it.
const revealAction = (verify) => ({ id: 'look', kind: 'action', action: 'lookupVin:0', baseAction: 'lookupVin', path: 'action.lookupVin', name: 'Click lookupVin', text: '^look ?up( vin)?$', pages: [], after: [], afterActions: [], afterPages: [], unless: [], immediate: true, verify });

test('verify revealed: a question appearing or an answer changing counts; a redraw of the same page does not', async () => {
  let h = harness();
  let vin = makeInput({ id: 'vin', ariaLabel: 'VIN', value: VINS[0] });
  h.document.body.append(vin);
  let button = addButton(h, 'Lookup VIN');
  button.onclick = () => { button._clicks = (button._clicks ?? 0) + 1; h.document.body.append(makeInput({ id: 'year', ariaLabel: 'Year', value: '2022' })); };
  let report = await h.kit.fill([revealAction('revealed')], { maxRounds: 4 });
  assert.deepEqual(Array.from(report.actions, (a) => a.id), ['lookupVin:0']);
  assert.equal(button._clicks, 1);
  assert.equal(report.blockers.length, 0);
  // A changed answer (the decoded weight) counts too.
  h = harness();
  const weight = makeInput({ id: 'gvw', ariaLabel: 'Gross vehicle weight', value: '' });
  h.document.body.append(weight);
  button = addButton(h, 'Lookup VIN');
  button.onclick = () => { weight.value = '14500'; };
  report = await h.kit.fill([revealAction('revealed')], { maxRounds: 4 });
  assert.deepEqual(Array.from(report.actions, (a) => a.id), ['lookupVin:0']);
  // The same questions redrawn with the same answers: no result. Three clicks, then the agent's,
  // and the page's other questions still fill around it.
  h = harness();
  vin = makeInput({ id: 'vin', ariaLabel: 'VIN', value: VINS[0] });
  const zip = makeInput({ id: 'zip', ariaLabel: 'Zip code where the vehicle is located' });
  h.document.body.append(vin, zip);
  button = addButton(h, 'Lookup VIN');
  button.onclick = () => {
    button._clicks = (button._clicks ?? 0) + 1;
    const fresh = makeInput({ id: 'vin', ariaLabel: 'VIN', value: vin.value });
    h.document.body.replaceChild(fresh, vin);
    vin = fresh;
  };
  report = await h.kit.fill([revealAction('revealed'), { id: 'zip', selector: '#zip', path: 'garaging.zip', kind: 'text', value: '21000', name: 'ZIP' }], { maxRounds: 8 });
  assert.equal(button._clicks, 3, 'clicked, and tried twice more');
  assert.equal(report.actions.length, 0);
  assert.equal(zip.value, '21000', 'the rest of the page fills around the helper left to the agent');
  assert.equal(report.filled.length, 1);
  assert.ok(report.blockers.includes('button: lookupVin:0'), report.blockers.join(' | '));
  assert.deepEqual(Array.from(report.noData, (x) => [x.label, x.note]), [['lookupVin', 'Clicked three times, but the page never showed its result: do it yourself, then fill again.']]);
  assert.ok(report.invalidatedActions.includes('lookupVin:0'));
});

// A lookup the agent ran before Fill (Codex on PR #66): its result already shows for the VIN on
// the page, so it is done without a click; a click alone never counts.
const shownPlan = (vin) => [
  { id: 'vin', selector: '#vin', path: 'vehicles[0].vin', kind: 'text', value: vin, name: 'VIN' },
  { id: 'year', selector: '#year', path: 'vehicles[0].year', kind: 'text', value: '2022', name: 'Year', verifyOnly: true },
  { id: 'make', selector: '#make', path: 'vehicles[0].make', kind: 'text', value: 'Freightliner', name: 'Make', verifyOnly: true },
  { id: 'model', selector: '#model', path: 'vehicles[0].model', kind: 'text', value: 'Cascadia', name: 'Model', verifyOnly: true },
  { ...revealAction('revealed'), after: ['vehicles[0].vin'], shownBy: { all: ['vehicles[0].year', 'vehicles[0].make', 'vehicles[0].model'], any: [], answered: true } },
];
const decodedPage = (h, { vin = VINS[0], year = '2022', make = 'FREIGHTLINER', model = 'CASCADIA', yearAttrs = {} } = {}) => {
  const els = {
    vin: makeInput({ id: 'vin', ariaLabel: 'VIN', value: vin }),
    year: makeInput({ id: 'year', ariaLabel: 'Year', value: year, attrs: yearAttrs }),
    make: makeInput({ id: 'make', ariaLabel: 'Make', value: make }),
    model: makeInput({ id: 'model', ariaLabel: 'Model', value: model }),
  };
  h.document.body.append(els.vin, els.year, els.make, els.model);
  return els;
};

test('verify revealed: a lookup already shown for the VIN on the page is done without a click', async () => {
  const h = harness();
  decodedPage(h);
  const button = addButton(h, 'Lookup VIN');
  button.onclick = () => { button._clicks = (button._clicks ?? 0) + 1; };
  const report = await h.kit.fill(shownPlan(VINS[0]), { maxRounds: 8 });
  assert.equal(button._clicks ?? 0, 0, 'not clicked again');
  assert.deepEqual(Array.from(report.actions, (a) => [a.id, a.alreadyShown]), [['lookupVin:0', true]]);
  assert.equal(report.blockers.length, 0, report.blockers.join(' | '));
  assert.equal(report.noData.length, 0);
});

// A verified result doesn't require the helper's button to remain clickable afterwards.
for (const buttonState of ['absent', 'disabled']) {
  test(`verify revealed: an already-shown lookup with its button ${buttonState} records completion before Continue`, async () => {
    const h = harness();
    decodedPage(h);
    if (buttonState === 'disabled') {
      const lookup = addButton(h, 'Lookup VIN');
      lookup.disabled = true;
      lookup.onclick = () => { throw new Error('a disabled lookup must never be clicked'); };
    }
    const next = addButton(h, 'Continue');
    next.onclick = () => { next._clicks = (next._clicks ?? 0) + 1; };
    const report = await h.kit.fill(shownPlan(VINS[0]), { maxRounds: 8, advance: { text: '^Continue$' } });
    assert.deepEqual(Array.from(report.actions, (a) => [a.id, a.alreadyShown]), [['lookupVin:0', true]], 'kept for the origin unit and later helper prerequisites');
    assert.equal(report.blockers.length, 0, report.blockers.join(' | '));
    assert.equal(report.advanced, 'Continue');
    assert.equal(next._clicks, 1);
  });
}

test('verify revealed: an absent lookup with a shown result still waits for its prerequisites', async () => {
  const h = harness();
  decodedPage(h);
  const plan = shownPlan(VINS[0]);
  plan.at(-1).afterActions = ['required-helper'];
  const next = addButton(h, 'Continue');
  next.onclick = () => { throw new Error('Continue must wait for the prerequisite'); };
  const report = await h.kit.fill(plan, { maxRounds: 8, advance: { text: '^Continue$' } });
  assert.equal(report.actions.length, 0);
  assert.ok(report.blockers.some((b) => /required-helper clicked/.test(b)), report.blockers.join(' | '));
  // The same wait, by kind (what tells a lookup the page did itself at the end of the fill).
  assert.ok(report.blocked.some((b) => JSON.stringify(b.waits) === JSON.stringify([{ action: 'required-helper' }])), JSON.stringify(report.blocked));
  assert.equal(report.advanced, undefined);
});

test('verify revealed: an already-shown decode that is not the intake vehicle is named for the agent', async () => {
  // The agent looked up another VIN, then typed this one without looking it up again: the lookup
  // counts as shown, but the decoded make that isn't the intake's is flagged for the agent.
  const h = harness();
  decodedPage(h, { make: 'VOLVO' });
  addButton(h, 'Lookup VIN');
  const report = await h.kit.fill(shownPlan(VINS[0]), { maxRounds: 8 });
  assert.deepEqual(Array.from(report.actions, (a) => a.id), ['lookupVin:0']);
  assert.deepEqual(Array.from(report.failed, (x) => [x.label, x.reason]), [['Make', 'The looked-up value differs from the intake. Check the VIN.']]);
});

test('verify revealed: a decoded vehicle that is not this VIN\'s, or not decoded yet, is still clicked', async () => {
  // The fill typed the VIN (the box was empty): the year/make/model already on the page are no
  // result for it. The click that redraws them unchanged is no result either.
  let h = harness();
  let els = decodedPage(h, { vin: '' });
  let button = addButton(h, 'Lookup VIN');
  // oxlint-disable-next-line no-self-assign -- deliberate: the lookup writes the year back
  button.onclick = () => { button._clicks = (button._clicks ?? 0) + 1; els.year.value = els.year.value; };
  let report = await h.kit.fill(shownPlan(VINS[0]), { maxRounds: 8 });
  assert.equal(els.vin.value, VINS[0]);
  assert.equal(button._clicks, 3, 'clicked, and tried twice more');
  assert.equal(report.actions.length, 0);
  assert.ok(report.blockers.some((b) => b.startsWith('button: lookupVin:0')), report.blockers.join(' | '));
  assert.deepEqual(Array.from(report.noData, (x) => x.label), ['lookupVin']);
  // Model not decoded yet: clicked, and the decoded model is its result.
  h = harness();
  els = decodedPage(h, { model: '' });
  button = addButton(h, 'Lookup VIN');
  button.onclick = () => { button._clicks = (button._clicks ?? 0) + 1; els.model.value = 'CASCADIA'; };
  report = await h.kit.fill(shownPlan(VINS[0]), { maxRounds: 8 });
  assert.equal(button._clicks, 1);
  assert.deepEqual(Array.from(report.actions, (a) => [a.id, !!a.alreadyShown]), [['lookupVin:0', false]]);
  assert.equal(report.blockers.length, 0, report.blockers.join(' | '));
});

test('verify revealed: a USDOT already verified for the number on the page is done without a click', async () => {
  const dotPlan = [
    { id: 'dot', selector: '#dot', path: 'applicant.dot', kind: 'text', value: '1234567', name: 'USDOT' },
    { id: 'belongs', selector: '#belongs', path: 'progressive.q20F', kind: 'text', value: null, name: 'USDOT belongs to the business' },
    { ...revealAction('revealed'), action: 'verifyDot', baseAction: 'verifyDot', path: 'action.verifyDot', text: '^verify( us)?( ?dot)?( number)?$', after: ['applicant.dot'], shownBy: { all: [], any: ['progressive.q20F'], answered: false } },
  ];
  // The record's question shows: done, unclicked.
  let h = harness();
  h.document.body.append(makeInput({ id: 'dot', ariaLabel: 'USDOT number', value: '1234567' }), makeInput({ id: 'belongs', ariaLabel: 'Does this USDOT Number belong to the business?' }));
  let button = addButton(h, 'Verify');
  button.onclick = () => { button._clicks = (button._clicks ?? 0) + 1; };
  let report = await h.kit.fill(dotPlan, { maxRounds: 8 });
  assert.equal(button._clicks ?? 0, 0);
  assert.deepEqual(Array.from(report.actions, (a) => [a.id, a.alreadyShown]), [['verifyDot', true]]);
  // No record question yet: clicked, and the question it shows is its result.
  h = harness();
  h.document.body.append(makeInput({ id: 'dot', ariaLabel: 'USDOT number', value: '1234567' }));
  button = addButton(h, 'Verify');
  button.onclick = () => { button._clicks = (button._clicks ?? 0) + 1; h.document.body.append(makeInput({ id: 'belongs', ariaLabel: 'Does this USDOT Number belong to the business?' })); };
  report = await h.kit.fill(dotPlan, { maxRounds: 8 });
  assert.equal(button._clicks, 1);
  assert.deepEqual(Array.from(report.actions, (a) => [a.id, !!a.alreadyShown]), [['verifyDot', false]]);
});

test('verify revealed: a click that redraws the result unchanged counts when it shows for this VIN', async () => {
  // Before the click the year showed a stale error (not a result yet); the redraw clears it and
  // shows the same decoded vehicle.
  const h = harness();
  const els = decodedPage(h, { yearAttrs: { 'aria-invalid': 'true' } });
  const button = addButton(h, 'Lookup VIN');
  button.onclick = () => {
    button._clicks = (button._clicks ?? 0) + 1;
    const fresh = makeInput({ id: 'year', ariaLabel: 'Year', value: els.year.value });
    h.document.body.replaceChild(fresh, els.year);
    els.year = fresh;
  };
  const report = await h.kit.fill(shownPlan(VINS[0]), { maxRounds: 8 });
  assert.equal(button._clicks, 1, 'clicked once, and its result accepted');
  assert.deepEqual(Array.from(report.actions, (a) => [a.id, !!a.alreadyShown]), [['lookupVin:0', false]]);
  assert.ok(!report.blockers.includes('button: lookupVin:0'), report.blockers.join(' | '));
});

test('verify { appears }: more matching elements than before the click, or any when there were none', async () => {
  let h = harness();
  let button = addButton(h, 'Lookup VIN');
  button.onclick = () => h.document.body.append(makeInput({ id: 'year', ariaLabel: 'Year', value: '2022', attrs: { 'data-id': 'decoded' } }));
  let report = await h.kit.fill([revealAction({ appears: '[data-id="decoded"]' })], { maxRounds: 4 });
  assert.deepEqual(Array.from(report.actions, (a) => a.id), ['lookupVin:0']);
  h = harness();
  h.document.body.append(makeInput({ id: 'row0', ariaLabel: 'Row', attrs: { 'data-id': 'decoded' } }));
  button = addButton(h, 'Lookup VIN');
  button.onclick = () => { button._clicks = (button._clicks ?? 0) + 1; };
  report = await h.kit.fill([revealAction({ appears: '[data-id="decoded"]' })], { maxRounds: 8 });
  assert.equal(button._clicks, 3);
  assert.equal(report.actions.length, 0);
  assert.ok(report.blockers.includes('button: lookupVin:0'));
  assert.equal(report.noData.length, 1);
});


test('the real USDOT plan recognizes an already shown no-record result', async () => {
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  h.document.body.append(makeInput({ id: 'dot', ariaLabel: "USDOT Number associated with the customer's business:", value: '1234567', attrs: { fieldref: 'USDOTInput.NumberCollection' } }));
  const question = 'Did the customer obtain their USDOT Number within the last 60 days?';
  const yes = makeInput({ name: 'sixtyDay', type: 'radio', value: 'Yes', checked: true, attrs: { fieldref: 'USDOTInput.SixtyDayQuestion' } });
  const no = makeInput({ name: 'sixtyDay', type: 'radio', value: 'No', attrs: { fieldref: 'USDOTInput.SixtyDayQuestion' } });
  h.document.body.append(radioGroup(question, yes, no));
  const button = addButton(h, 'Verify DOT');
  let clicks = 0;
  button.onclick = () => clicks++;
  const record = { applicant: { dot: '1234567' }, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, progressive).filter((s) => s.path === 'applicant.dot' || s.q === '21E' || s.action === 'verifyDot');
  assert.equal(plan.length, 3, 'the real plan supplies DOT, its no-record result and helper');
  const report = await h.kit.fill(plan, { maxRounds: 8 });
  assert.equal(clicks, 0, 'matching DOT with an already visible result needs no retry');
  assert.deepEqual(Array.from(report.actions, (a) => [a.id, a.alreadyShown]), [['verifyDot', true]]);
  assert.ok(!report.blockers.some((b) => b.startsWith('button: verifyDot')), 'the completed lookup creates no helper blocker');
  // TNI 2026-10-19: the 60-day answer is its standard Yes, already chosen here.
  assert.equal(report.noData.length, 0, 'the 60-day question has TNI\'s standard answer');
});

test('extra-row acknowledgement survives an unrelated step with no visible witnesses', async () => {
  const h = harness({ pathname: '/application/businessauto' });
  const rows = vehicleRows(h, [...VINS, '1FTBR3X87MKA00099']);
  const elsewhere = makeInput({ id: 'otherStep', ariaLabel: 'Other step answer' });
  elsewhere._visible = false;
  h.document.body.append(elsewhere);
  const plan = [...witnessPlan(), { id: 'other', selector: '#otherStep', path: 'workflow.other', kind: 'text', value: 'done' }];
  const first = await h.kit.fill(plan, { maxRounds: 8 });
  const skip = [first.checks[0].key];
  assert.equal((await h.kit.fill(plan, { maxRounds: 8, skip })).checks.length, 0);
  for (const row of rows) { row.vin._visible = false; row.body._visible = false; }
  elsewhere._visible = true;
  const otherStep = await h.kit.fill(plan, { maxRounds: 8, skip });
  assert.equal(otherStep.checks.length, 0);
  assert.equal(elsewhere.value, 'done');
  for (const row of rows) { row.vin._visible = true; row.body._visible = true; }
  elsewhere._visible = false;
  const returned = await h.kit.fill(plan, { maxRounds: 8, skip });
  assert.equal(returned.checks.length, 0, 'the unchanged extra vehicle remains acknowledged');
  assert.equal(returned.blockers.length, 0, returned.blockers.join(' | '));
  const held = await h.kit.fill(plan, { maxRounds: 8 });
  assert.equal(held.checks[0].key, skip[0], 'the opaque key survives the step change');
});

test('one intake vehicle value targets its VIN behind an extra quote row with the real AmWINS plan', async () => {
  const h = harness({ pathname: '/application/businessauto' });
  const extra = '1FTBR3X87MKA00099';
  const rows = vehicleRows(h, [extra, VINS[0]]);
  const values = rows.map(({ row }, i) => {
    const value = makeInput({ id: i === 0 ? 'marketValue' : 'costNew1', ariaLabel: 'Vehicle value', attrs: { 'data-id': 'costNew' } });
    // This small DOM replay handles simple selectors. Support the real descendant selector
    // here so the expanded carrier plan is exercised unchanged, including its first-row id.
    value.matches = (selector) => selector === '#vehiclesPanel [data-id="costNew"]' || matchesSelector(value, selector);
    row.children[0].append(value);
    return value;
  });
  const record = { applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [{ vin: VINS[0], value: 45000 }], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, amwins).filter((s) => s.path === 'vehicles[0].value' && s.witness);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].witness.value, VINS[0]);
  const report = await h.kit.fill(plan, { maxRounds: 8 });
  assert.equal(values[1].value, '45000', 'the matching later vehicle gets its value');
  assert.equal(values[0].value, '', 'the unmatched first row is untouched');
  assert.equal(rows[0].vin.value, extra);
  assert.equal(report.noData.length, 0, 'the vehicle row was found');
  assert.equal(report.checks.length, 1, 'the extra vehicle still requires review');
});

// W53-11: Coverages is filled several times a quote, each time from a fresh plan that still says 25/50/25
// while the page holds the minimum the last fill took: it stays an answer (no failure, still a standard),
// and an answer the agent changed since is left alone.
test('a limit taken as the state\'s minimum holds on the next fills, and the agent\'s later change is kept', async () => {
  const step = () => ({ id: 'bipd', selector: '#bipd', path: 'coverage.liabilityLimit', name: 'BI/PD liability limit', kind: 'choice', value: '25/50/25', source: 'derived', replace: true, belowMinimum: true });
  const h = harness();
  const select = choiceSelect(h, 'bipd', ['None', '30/60/25', '50/100/25', '50/100/50']);
  const first = await h.kit.fill([step()], { maxRounds: 6, replaceChoices: true });
  assert.deepEqual([select.value, first.filled.length, first.failed.length], ['30/60/25', 1, 0]);
  const second = await h.kit.fill([step()], { maxRounds: 6, replaceChoices: true });
  assert.deepEqual(plain([select.value, second.failed.length, second.noData.length, second.leftRequired.length]), ['30/60/25', 0, 0, 0]);
  assert.equal([...second.filled, ...second.kept].every((x) => x.standard), true, 'still read as the standard, never as the intake\'s answer');
  assert.equal(second.checks.length, 1, 'and still said to the agent');
  select.value = '50/100/50';
  const third = await h.kit.fill([step()], { maxRounds: 6, replaceChoices: true, skip: ['bipd'] });
  assert.deepEqual(plain([select.value, third.failed.length, third.filled.length]), ['50/100/50', 0, 0]);
});

// W52-07 and W53-10 (TNI, 2026-12-19): Progressive PA's Email/Print menu takes the insurance quote with all
// bill plans, and its one-option mailing address (Agency default) is left as the page has it, not a
// required question. Without that option the agent picks. Nothing is printed, sent or emailed.
test('Progressive PA print menu: the all-bill-plans quote is selected, Agency default is left, nothing is clicked', async () => {
  // The whole plan, its Email/Print helper included: only the two print-menu questions are answered here.
  const plan = buildPlan({ applicant: {}, garaging: {}, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, notes: {} }, progressivePa, {});
  const page = (menu) => {
    const h = harness({ progressive: true, search: '?pageName=PrintAA' });
    const radios = menu.map((value) => makeInput({ name: 'r_print', type: 'radio', value, attrs: { fieldref: 'PrintAA.PrintMenuSelect' } }));
    const buttons = ['Print', 'Send', 'Email', 'Email/Print'].map((textContent) => { const b = new FakeNode('button', { textContent }); b.clicks = 0; b.addEventListener('click', () => { b.clicks += 1; }); return b; });
    const mailing = new SelectNode([{ text: 'Agency default', value: 'default' }], { id: 'mail', ariaLabel: 'Mailing address', attrs: { fieldref: 'PrintAA.AlternateAddress', 'aria-required': 'true' }, value: '' });
    h.document.body.append(radioGroup('1. Select documents to include', ...radios), mailing, ...buttons);
    return { h, radios, buttons, mailing };
  };
  const ok = page(['Insurance quote (with selected bill plan)', 'Insurance quote (with all bill plans)', 'Document set , Additional options displayed when selected. At least one required.']);
  const report = await ok.h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  assert.deepEqual(ok.radios.map((r) => r.checked), [false, true, false]);
  assert.equal(ok.mailing.value, '', 'Agency default is not picked: the page\'s own stays');
  assert.deepEqual(plain([report.leftRequired.length, report.failed.length, report.unknown.length, report.filled.length]), [0, 0, 0, 1]);
  assert.deepEqual(ok.buttons.map((b) => b.clicks), [0, 0, 0, 0], 'nothing printed, sent or emailed');
  assert.equal(report.filled.find((x) => /Print menu/.test(x.name))?.standard, true);
  // The option isn't offered: the agent's, with the rule's note, and no other document picked.
  const none = page(['Insurance quote (with selected bill plan)', 'Document set , Additional options displayed when selected. At least one required.']);
  const rep = await none.h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  assert.deepEqual(none.radios.map((r) => r.checked), [false, false]);
  assert.deepEqual(plain(rep.noData.map((x) => [/pick the documents yourself/.test(x.note), x.manualOnly])), [[true, true]]);
});

// W53-10: on Business & Owner Info the radio asking "Business Address" has Progressive's primary business
// address field name, so the first-option rule (q58) answers it, as it did before; its wording is known
// now, so it isn't flagged as reworded. The text rule q277 (registered USDOT address) stays out of its way.
test('Business Address on Business & Owner Info is answered by the first-option rule without a reworded flag (W53-10)', async () => {
  const record = { applicant: { dot: '12345678', name: 'Sample Test LLC' }, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, progressive).filter((s) => ['58', '277'].includes(s.q));
  const run = async (question) => {
    const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
    const radios = ['[client] (USDOT Address)', 'Enter a different address'].map((value) => makeInput({ name: 'r_addr', type: 'radio', value, attrs: { fieldref: 'PrimaryBusinessAddressInputNonShredded.AddressOptions' } }));
    h.document.body.append(radioGroup(question, ...radios));
    const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
    return { report, radios };
  };
  const { report, radios } = await run('Business Address');
  assert.deepEqual([radios.map((r) => r.checked), report.reworded.length, plain(report.filled.map((x) => x.path))], [[true, false], 0, ['progressive.q58']]);
  // The same field under another wording is still flagged.
  assert.equal((await run('Where is the business?')).report.reworded.length, 1);
});

// W53-10: the accident prevention course wording Progressive's Add Driver has always had is a known
// wording of the defensive driver discount rule, not a reworded question; another wording still is.
test('the accident prevention course question is not taken for reworded; another wording is (W53-10)', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: { hasClaims: false } };
  const plan = buildPlan(record, progressive, {}).filter((s) => s.q === '299D');
  const yesNo = (ref, question) => radioGroup(question, ...['Yes', 'No'].map((value) => makeInput({ name: `r_${ref}`, type: 'radio', value, attrs: { fieldref: ref } })));
  const run = async (question) => {
    const h = harness({ progressive: true, search: '?pageName=AddDriver' });
    h.document.body.append(yesNo('DriverInput.DefensiveDriverDiscount', question));
    return h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  };
  const known = await run('Has this driver completed an approved accident prevention course?');
  assert.deepEqual([known.reworded.length, known.filled.length], [0, 1]);
  const other = await run('Has this driver completed a course nobody listed?');
  assert.equal(other.reworded.length, 1);
});

// An answer read from a value the agent corrected in the panel (plan.js `edited`, from the intake's
// agentEdited) says so on its filled item, for the usage log; the others don't (audit 2026-11-07, DATA-14).
test('a filled answer that read the agent\'s correction is marked edited; the others are not', async () => {
  const h = harness({ progressive: true, search: '?pageName=AddDriver' });
  const yesNo = (ref, question) => radioGroup(question, ...['Yes', 'No'].map((value) => makeInput({ name: `r_${ref}`, type: 'radio', value, attrs: { fieldref: ref } })));
  h.document.body.append(yesNo('DriverInput.AnyAccidentsViolationsPastExpYears', 'Has this driver had any accidents, claims or violations in the past 3 years?'), yesNo('DriverInput.DefensiveDriverDiscount', 'Defensive Driver Discount'));
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: { hasClaims: false } };
  const plan = buildPlan(record, progressive, {}, { edited: ['claims.hasClaims'] }).filter((s) => ['28F5', '299D'].includes(s.q));
  assert.deepEqual([...new Set(plan.map((s) => `${s.q} ${!!s.edited}`))].sort(), ['28F5 true', '299D false']);
  const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  const qOf = (x) => plan.find((s) => s.id === x.stepId)?.q;
  assert.deepEqual([...new Set(report.filled.map((x) => `${qOf(x)} ${!!x.edited}`))].sort(), ['28F5 true', '299D false']);
  // CodeRabbit on #480: a carrier choice the fill keeps (it differs, and choices aren't replaced) isn't
  // the agent's correction, so it isn't marked edited.
  const k = harness({ progressive: true, search: '?pageName=AddDriver' });
  const group = yesNo('DriverInput.AnyAccidentsViolationsPastExpYears', 'Has this driver had any accidents, claims or violations in the past 3 years?');
  k.document.body.append(group);
  const yes = [...k.document.querySelectorAll('input[type=radio]')].find((r) => r.value === 'Yes');
  yes.checked = true;
  const kept = await k.kit.fill(plan.filter((s) => s.q === '28F5'), { maxRounds: 4 });
  assert.ok(kept.kept.length, JSON.stringify({ filled: kept.filled.length, failed: kept.failed }));
  assert.ok([...kept.kept, ...kept.filled].every((x) => !x.edited), 'the kept choice is not marked edited');
});

// Answer provenance (plan.js `source`): a standard answer is reported as such, so the panel can tag
// it; in review mode (a business class the rules weren't written for) it is a check item that holds
// Continue, and an intake answer is neither.
test('the fill report says which answers are TNI standards; review mode makes them check items', async () => {
  const fillBoth = async (businessClass) => {
    const h = harness({ progressive: true, search: '?pageName=AddDriver' });
    const yesNo = (ref, question) => radioGroup(question, ...['Yes', 'No'].map((value) => makeInput({ name: `r_${ref}`, type: 'radio', value, attrs: { fieldref: ref } })));
    h.document.body.append(yesNo('DriverInput.AnyAccidentsViolationsPastExpYears', 'Has this driver had any accidents, claims or violations in the past 3 years?'), yesNo('DriverInput.DefensiveDriverDiscount', 'Defensive Driver Discount'));
    const record = { applicant: {}, garaging: {}, operations: { businessClass }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: { hasClaims: false } };
    const plan = buildPlan(record, progressive).filter((s) => ['28F5', '299D'].includes(s.q));
    const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
    // Report items carry the control's own q (none on these synthetic controls): name them by step.
    const qOf = (x) => plan.find((s) => s.id === x.stepId)?.q;
    for (const x of [...report.filled, ...report.checks]) x.q = qOf(x);
    return report;
  };
  const ok = await fillBoth('Expediter');
  assert.deepEqual([...ok.filled].map((x) => [x.q, x.standard]).sort(), [['28F5', false], ['299D', true]]);
  assert.equal(ok.checks.length, 0);
  const review = await fillBoth('Dump Truck');
  assert.deepEqual([...review.filled].map((x) => [x.q, x.standard]).sort(), [['28F5', false], ['299D', true]], 'still filled');
  assert.deepEqual([...review.checks].map((x) => x.q), ['299D'], 'the standard is a check item; the intake answer is not');
  assert.match(review.checks[0].note, /^Review mode: the business class "Dump Truck" isn't validated for Progressive; confirm this standard answer\.$/);
  assert.ok(review.blockers.some((b) => /^check: /.test(b)), 'Continue waits');
});

// SC live run (2026-10-19): the claims box answered neither Yes nor No and Progressive had No
// selected for every driver; each driver's question went to the agent and to Luna. TNI's standard
// No now keeps the page's No (an automatic fill doesn't replace answers) with nothing left to the
// agent; notes that mention a ticket still leave it to the agent.
test('a blank claims answer is TNI\'s standard No: the page\'s No is kept, not a needs-you item', async () => {
  const fillClaims = async (claims) => {
    const h = harness({ progressive: true, search: '?pageName=AddDriver' });
    const no = makeInput({ name: 'r_claims', type: 'radio', value: 'No', attrs: { fieldref: 'DriverInput.AnyAccidentsViolationsPastExpYears' } });
    no.checked = true;
    h.document.body.append(radioGroup('Has this driver had any accidents, claims or violations in the past 5 years? (since 11/2021)',
      makeInput({ name: 'r_claims', type: 'radio', value: 'Yes', attrs: { fieldref: 'DriverInput.AnyAccidentsViolationsPastExpYears' } }), no));
    const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [{ first: 'Test', last: 'Driver' }], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims };
    return h.kit.fill(buildPlan(record, progressive).filter((s) => s.q === '28F5'), { maxRounds: 4 });
  };
  const standard = await fillClaims({ hasClaims: null, notes: 'Financed' });
  assert.deepEqual([standard.noData.length, standard.kept.length, standard.kept[0]?.standard], [0, 1, true]);
  assert.ok(!standard.blockers.some((b) => /^needs you/.test(b)), 'nothing for the agent (or Luna)');
  const mentioned = await fillClaims({ hasClaims: null, notes: 'One speeding ticket in 2024' });
  assert.equal(mentioned.noData.length, 1, 'a ticket in the notes: the agent\'s');
  assert.match(mentioned.noData[0].note, /speeding ticket/);
});

// W46-09: after Submit, AmWINS' "Thank you for the submission!" offers to copy the submission to
// another product (`#product-copy`: BOP/Package, General Liability Only, Property Only, Workers'
// Compensation). Not a quote question: it was counted as unfamiliar in 11 quotes. Left as it is.
test('AmWINS\' copy-to-another-product box after Submit is left as the page has it, not unfamiliar (W46-09)', async () => {
  const h = harness({ adapter: 'amwins', pathname: '/application/businessauto' });
  const product = new SelectNode(['BOP/Package', 'General Liability Only', 'Property Only', 'Workers\' Compensation'], { id: 'product-copy', name: 'product-copy', ariaLabel: 'Product', value: 'BOP/Package' });
  h.document.body.append(product);
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
  const report = await h.kit.fill(buildPlan(record, amwins), { maxRounds: 2 });
  assert.equal(product.value, 'BOP/Package');
  assert.deepEqual(plain([...report.unknown, ...report.filled, ...report.leftRequired].filter((x) => /product/i.test(`${x.label} ${x.key}`))), []);
  // A nearby box the rule must not take: another "Product" select, under another id, is still
  // reported as a question without a rule.
  const other = harness({ adapter: 'amwins', pathname: '/application/businessauto' });
  other.document.body.append(new SelectNode(['', 'Business Auto', 'Trucking'], { id: 'product-type', name: 'product-type', ariaLabel: 'Product', value: '' }));
  const unknown = (await other.kit.fill(buildPlan(record, amwins), { maxRounds: 2 })).unknown;
  assert.deepEqual(plain(unknown.map((x) => [x.label, x.key])), [['Product', 'product-type']]);
});

// W48-04 (0.9.31, 1 quote): "Any prior loss?" Yes shows Loss History (#lossHistroyPanel), a row per
// loss with no labelled fields: date of occurrence, coverage type, description, date of claim,
// amounts paid and reserved, subrogation and claim open. They were unfamiliar questions. They are
// the client's facts: the agent's, each with a note quoting the claims box's notes, never filled.
test('AmWINS\' Loss History rows are the agent\'s facts, never filled from the claims notes (W48-04)', async () => {
  const lossRow = (n) => {
    const row = new FakeNode('div', { className: 'app-rp-section', attrs: { 'data-id': String(n) } });
    const yesNo = (id) => {
      const table = new FakeNode('table', { attrs: { 'data-id': id } });
      table.append(...[['1', 'Yes'], ['0', 'No']].map(([value], i) => makeInput({ type: 'radio', name: `${id}_${n}_`, id: `${id}_${n}_${i}_`, value })));
      return table;
    };
    row.append(
      makeInput({ attrs: { 'data-id': 'dateOfOccurrence' } }),
      new SelectNode(['', 'GENERAL LIABILITY', 'PROPERTY', 'AUTOMOBILE', 'PACKAGE', 'UMBRELLA'], { attrs: { 'data-id': 'coverageType' } }),
      makeInput({ attrs: { 'data-id': 'description' } }), makeInput({ attrs: { 'data-id': 'dateOfClaim' } }),
      makeInput({ attrs: { 'data-id': 'amounthPaid' } }), makeInput({ attrs: { 'data-id': 'amountReserved' } }),
      yesNo('subrogation'), yesNo('claimOpen'));
    return row;
  };
  const fillLosses = async (claims, rows) => {
    const h = harness({ adapter: 'amwins', pathname: '/application/businessauto' });
    const panel = new FakeNode('div', { id: 'lossHistroyPanel' });
    panel.append(...Array.from({ length: rows }, (_, n) => lossRow(n)));
    if (rows) h.document.body.append(panel);
    const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims };
    const report = await h.kit.fill(buildPlan(record, amwins), { maxRounds: 2 });
    return { report, filled: report.filled.length, left: report.noData };
  };
  const two = await fillLosses({ hasClaims: true, notes: 'Cargo claim 2024, $8,000 paid' }, 2);
  assert.deepEqual(plain(two.report.unknown), [], 'no Loss History field is unfamiliar');
  assert.equal(two.filled, 0, 'nothing filled from the claims notes');
  assert.equal(two.left.length, 16, 'each row\'s eight fields are the agent\'s');
  // The Yes / No groups, by their name read as words, as the live page reads them (0.9.31).
  assert.deepEqual(plain(two.left.filter((x) => x.controlKind === 'radio').map((x) => [x.label, x.how])),
    [['subrogation 0', 'label'], ['claim open 0', 'label'], ['subrogation 1', 'label'], ['claim open 1', 'label']]);
  assert.ok(two.left.every((x) => x.manualOnly && /Cargo claim 2024, \$8,000 paid/.test(x.note)), 'with the claims notes quoted');
  assert.deepEqual(collectItems([two.report]).items, [], 'never the AI\'s');
  // No prior loss: the panel isn't shown, and nothing about losses is left for the agent.
  const none = await fillLosses({ hasClaims: false, notes: null }, 0);
  assert.deepEqual([none.report.unknown.length, none.filled, none.left.length], [0, 0, 0]);
});

// Codex on c31942e: a fact the intake doesn't give reaches the report as the agent's (manualOnly),
// so the AI assistant leaves it (ai/common.js collectItems).
test('AmWINS review mode confirms differing retained standard choices before Continue', async () => {
  const run = async (businessClass) => {
    const h = harness({ pathname: '/application/businessauto' });
    // A step Save & Continue is clicked on (advance `steps`).
    h.document.body.append(new FakeNode('h3', { textContent: 'Insured Info' }));
    const nonprofit = radioGroup('Is non profit', ...['Yes', 'No'].map((value) => makeInput({ name: 'isNonProfit', type: 'radio', value, checked: value === 'Yes' })));
    const waiver = new SelectNode(['', 'NONE', 'BROAD'], { id: 'waiverType', ariaLabel: 'Waiver type', value: 'BROAD' });
    h.document.body.append(nonprofit, waiver);
    const next = addButton(h, 'Save & Continue');
    next.onclick = () => { next._clicked = true; };
    const record = { applicant: {}, garaging: {}, operations: { businessClass }, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
    const plan = buildPlan(record, amwins).filter((s) => s.re === '^is non profit$' || s.selector === '#waiverType');
    assert.equal(plan.length, 2, 'the real carrier plan supplies both standard choices');
    const options = { maxRounds: 3, advance: amwins.advance };
    const report = await h.kit.fill(plan, options);
    const retained = () => [nonprofit.children.find((r) => r.checked)?.value, waiver.value];
    assert.deepEqual(retained(), ['Yes', 'BROAD'], 'carrier answers are retained');
    assert.equal(report.filled.length, 0);
    return { h, plan, next, options, report, retained };
  };
  const supported = await run('Expediter');
  assert.equal(supported.report.checks.length, 0, 'supported-class behavior is unchanged');
  assert.ok(supported.next._clicked);
  const review = await run('Dump Truck');
  assert.equal(review.report.checks.length, 2, 'both differing standards need confirmation');
  assert.ok(review.report.checks.every((x) => x.standard && /^Review mode:/.test(x.note) && x.key));
  assert.ok(review.report.blockers.some((b) => /^check:/.test(b)));
  assert.ok(!review.next._clicked, 'Continue waits');
  assert.deepEqual(collectItems([review.report]).items, [], 'confirmation checks are not AI choices');
  const again = await review.h.kit.fill(review.plan, review.options);
  assert.equal(again.checks.length, 2, 'a new fill does not acknowledge them');
  const keys = again.checks.map((x) => x.key);
  const partial = await review.h.kit.fill(review.plan, { ...review.options, skip: [keys[0]] });
  assert.equal(partial.checks.length, 1, 'acknowledging or manually editing one choice protects only it');
  assert.ok(!review.next._clicked);
  await review.h.kit.fill(review.plan, { ...review.options, skip: keys });
  assert.deepEqual(review.retained(), ['Yes', 'BROAD'], 'acknowledgements preserve the retained values');
  assert.ok(review.next._clicked, 'Continue follows explicit acknowledgements');
  const ignored = await run('Dump Truck');
  const ignoredReport = await ignored.h.kit.fill(ignored.plan.map((s) => ({ ...s, ignore: true })), ignored.options);
  assert.equal(ignoredReport.checks.length, 0, 'deliberate ignore rules remain ignored');
  assert.deepEqual(ignored.retained(), ['Yes', 'BROAD']);
});

test('a fact step is reported manualOnly and kept from the AI', async () => {
  const h = harness({ progressive: true, search: '?pageName=MoreAboutBusiness' });
  const yesNo = (ref, question) => radioGroup(question, ...['Yes', 'No'].map((value) => makeInput({ name: `r_${ref}`, type: 'radio', value, attrs: { fieldref: ref } })));
  h.document.body.append(yesNo('MoreBusinessInput.HasContinuousCoverage', 'Has the customer had continuous coverage?'));
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, progressive).filter((s) => s.q === '83');
  assert.equal(plan.length, 1);
  const report = await h.kit.fill(plan, { maxRounds: 2 });
  assert.equal(report.filled.length, 0);
  assert.equal(report.noData.length, 1);
  assert.equal(report.noData[0].manualOnly, true);
  const ai = collectItems([report]);
  assert.deepEqual(ai.items, [], 'never sent to the AI');
  assert.equal(ai.blocked.length, 1);
});

test('an invalid retained client fact stays manual-only across duplicate report rows', async () => {
  const h = harness({ progressive: true, search: '?pageName=MoreAboutBusiness' });
  const question = 'Has the customer had continuous coverage?';
  const yes = makeInput({ name: 'continuous', type: 'radio', value: 'Yes', checked: true,
    attrs: { fieldref: 'MoreBusinessInput.HasContinuousCoverage', 'aria-invalid': 'true' } });
  const no = makeInput({ name: 'continuous', type: 'radio', value: 'No',
    attrs: { fieldref: 'MoreBusinessInput.HasContinuousCoverage' } });
  h.document.body.append(radioGroup(question, yes, no));
  h.document.body.append(new SelectNode(['', 'Yes', 'No'], { id: 'unfamiliar', ariaLabel: 'Synthetic unfamiliar choice' }));
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
  const plan = buildPlan(record, progressive).filter((s) => s.q === '83');
  assert.equal(plan.length, 1);
  const report = await h.kit.fill(plan, { maxRounds: 2 });
  assert.equal(report.failed.length, 1, 'the invalid prefill is reported before missing intake data');
  assert.equal(report.noData.length, 1);
  assert.equal(report.failed[0].key, report.noData[0].key);
  assert.equal(report.failed[0].label, report.noData[0].label);
  assert.equal(report.noData[0].manualOnly, true, 'the real carrier plan leaves the fact to the agent');
  assert.equal(yes.checked, true, 'the retained page value is preserved');
  assert.ok(report.blockers.length, 'the agent still must resolve the invalid/missing fact');
  const ai = collectItems([report]);
  assert.deepEqual(ai.items.map((x) => x.label), ['Synthetic unfamiliar choice'], 'only the unrelated choice may reach Luna');
  assert.equal(ai.blocked.length, 1);
  assert.equal(ai.blocked[0].manualOnly, true);
  assert.match(ai.blocked[0].why, /client fact.*agent/);
});

// Codex reproduction (2026-10-08): an agent edit during the wait before Continue halted the fill,
// and Continue was clicked all the same.
test('an agent edit during the wait before Continue stops the Continue and is a blocker', async () => {
  const h = harness({ ext: true, search: '?pageName=Synthetic' });
  const { input } = addExtText(h, 'a', '1234', { ref: 'Test.foo', caption: 'Synthetic question', value: 'wanted' });
  const button = addButton(h, 'Continue');
  let clicks = 0;
  button.onclick = () => { clicks++; };
  // The page settles twice: on arrival, and before Continue. The agent edits during the second.
  let settles = 0;
  h.context.MutationObserver = class {
    constructor() {
      if (++settles === 2) setTimeout(() => {
        input.dispatchEvent({ type: 'pointerdown', target: input, isTrusted: true });
        input.value = 'the agent\'s answer';
        input.dispatchEvent({ type: 'input', target: input, isTrusted: true });
      }, 10);
    }
    observe() {}
    disconnect() {}
  };
  const plan = [{ id: 'field', q: '1234', field: 'Test.foo', path: 'test.answer', name: 'Synthetic question', ask: ['Synthetic question'], kind: 'text', value: 'wanted' }];
  const report = await h.kit.fill(plan, { maxRounds: 3, advance: { text: 'Continue' } });
  assert.equal(settles, 2);
  assert.equal(report.halted, true);
  assert.equal(clicks, 0, 'no Continue after a halt');
  assert.equal(report.advanced, undefined);
  assert.ok(report.blockers.includes(report.reason), `blockers: ${report.blockers.join(' | ')}`);
  assert.deepEqual([...report.protectedKeys], ['ref:Test.foo']);
  assert.equal(input.value, 'the agent\'s answer');
});

// A late server response during the wait before Continue rewrote an answer the fill had given: the
// answer is the agent's to check (no retry), and Continue is not clicked.
test('an answer the carrier rewrites during the wait before Continue fails, and Continue waits', async () => {
  const run = async (rewriteAt) => {
    const h = harness({ ext: true, search: '?pageName=Synthetic' });
    addExtText(h, 'b', '1233', { ref: 'Test.earlier', caption: 'Earlier question', value: 'kept' });
    const { input, cmp } = addExtText(h, 'a', '1234', { ref: 'Test.foo', caption: 'Synthetic question' });
    const button = addButton(h, 'Continue');
    let clicks = 0;
    button.onclick = () => { clicks++; };
    // Every settle builds an observer; the wait before Continue is the one before the wait after it
    // (on a page that waits on its server the fill waits for its Continue to be done).
    let settles = 0;
    h.context.MutationObserver = class {
      constructor() { if (++settles === rewriteAt) setTimeout(() => cmp.setValue('carrier value'), 10); }
      observe() {}
      disconnect() {}
    };
    const plan = [
      { id: 'earlier', q: '1233', field: 'Test.earlier', path: 'test.earlier', name: 'Earlier question', ask: ['Earlier question'], kind: 'text', value: 'kept' },
      { id: 'field', q: '1234', field: 'Test.foo', path: 'test.answer', name: 'Synthetic question', ask: ['Synthetic question'], kind: 'text', value: 'wanted' },
    ];
    const report = await h.kit.fill(plan, { maxRounds: 3, advance: { text: 'Continue' } });
    return { report, clicks, settles, input };
  };
  // Nothing changes: the answer stays filled and Continue is clicked.
  const control = await run(0);
  assert.equal(control.clicks, 1);
  assert.equal(control.report.advanced, 'Continue');
  assert.deepEqual(Array.from(control.report.filled, (x) => x.key), ['ref:Test.foo']);
  assert.equal(control.input.value, 'wanted');
  // The carrier rewrites it during that last wait.
  const { report, clicks, settles, input } = await run(control.settles - 1);
  assert.equal(settles, control.settles - 1, 'no Continue, so no wait after it');
  assert.equal(clicks, 0, 'no Continue over a changed answer');
  assert.equal(report.advanced, undefined);
  assert.equal(report.halted, false);
  assert.equal(input.value, 'carrier value', 'not given again');
  assert.equal(report.filled.length, 0);
  const failed = report.failed.find((x) => x.key === 'ref:Test.foo');
  assert.ok(failed, 'moved to failed');
  assert.equal(failed.reason, 'The carrier changed this answer after it was filled; check it.');
  assert.equal(failed.label, 'Synthetic question');
  assert.equal(failed.order, 1, 'its place on the page, after the earlier question');
  assert.ok(report.blockers.includes('failed: Synthetic question'), `blockers: ${report.blockers.join(' | ')}`);
  assert.equal(input.getAttribute('data-rater-autofill'), 'failed');
});

// Check answers before Continue (the panel's `hold`): a done page is held for the agent; Looks
// right sends the page's receipt as they saw it, and Continue is clicked only while the page still
// matches it. A page changed since is held again, with no click.
test('with hold, Continue waits for the receipt the agent approved, and a changed page is held again', async () => {
  const h = harness({ ext: true, search: '?pageName=Synthetic' });
  addExtText(h, 'a', '1234', { ref: 'Test.foo', caption: 'Synthetic question' });
  // A question the plan has no rule for, already answered on the page (not a blocker).
  const other = addExtText(h, 'b', '1235', { ref: 'Test.other', caption: 'Other question', value: 'carrier' });
  const button = addButton(h, 'Continue');
  let clicks = 0;
  button.onclick = () => { clicks++; };
  const plan = [{ id: 'field', q: '1234', field: 'Test.foo', path: 'test.answer', name: 'Synthetic question', ask: ['Synthetic question'], kind: 'text', value: 'wanted' }];
  const options = { maxRounds: 3, advance: { text: 'Continue' }, hold: true };

  const first = await h.kit.fill(plan, options);
  assert.equal(first.held, 'check', 'done, and waiting for the agent');
  assert.equal(clicks, 0);
  assert.equal(first.advanced, undefined);
  assert.deepEqual(Array.from(first.filled, (x) => x.key), ['ref:Test.foo']);
  assert.ok(!first.blockers.length, 'held is not a blocker: nothing is left for the agent');

  // The agent approved it; the carrier changed an answer before the click.
  const seen = h.kit.receipt();
  assert.match(seen, /^r1-[0-9a-z]+$/);
  assert.equal(h.kit.receipt(), seen, 'the same page, the same receipt');
  other.cmp.setValue('changed by the carrier');
  assert.notEqual(h.kit.receipt(), seen);
  const changed = await h.kit.fill(plan, { ...options, confirmed: seen });
  assert.equal(changed.held, 'changed');
  assert.equal(clicks, 0, 'no Continue for a page the agent did not see');

  // Approved again as it is now: Continue.
  const approved = await h.kit.fill(plan, { ...options, confirmed: h.kit.receipt() });
  assert.equal(approved.held, undefined);
  assert.equal(approved.advanced, 'Continue');
  assert.equal(clicks, 1);
});

// Audit 2026-10-10: a fill also reads collapsed fields it has rules for (`hidden`: AmWINS' prior
// carriers); Looks right's receipt, taken outside a fill, didn't. The receipt is the page as the
// agent sees it either way, so Looks right can continue such a page.
test('the receipt is the same inside a fill and out when a hidden rule\'s field is collapsed', async () => {
  const h = harness({ ext: true, search: '?pageName=Synthetic' });
  addExtText(h, 'a', '1234', { ref: 'Test.foo', caption: 'Synthetic question' });
  const prior = makeInput({ id: 'prior', ariaLabel: 'Prior carrier', value: 'NO PRIOR' });
  prior._visible = false;
  h.document.body.append(prior);
  const button = addButton(h, 'Continue');
  let clicks = 0;
  button.onclick = () => { clicks++; };
  const plan = [
    { id: 'field', q: '1234', field: 'Test.foo', path: 'test.answer', name: 'Synthetic question', ask: ['Synthetic question'], kind: 'text', value: 'wanted' },
    { id: 'prior', selector: '#prior', hidden: true, kind: 'text', value: 'NO PRIOR', name: 'Prior carrier', standard: true, source: 'standard' },
  ];
  const options = { maxRounds: 3, advance: { text: 'Continue' }, hold: true };
  assert.equal((await h.kit.fill(plan, options)).held, 'check');
  const approved = await h.kit.fill(plan, { ...options, confirmed: h.kit.receipt() });
  assert.equal(approved.held, undefined);
  assert.equal(clicks, 1);
});

// Audit 2026-10-10: Stop pressed while the panel still prepared (before fill() began here) was
// lost, and the fill ran to the end and could click Continue. Stop with the fill's run id is kept
// until that fill starts, which then halts at once; another fill isn't affected.
test('a Stop for a fill that hasn\'t begun here halts it as it starts', async () => {
  const h = harness({ ext: true, search: '?pageName=Synthetic' });
  const { input } = addExtText(h, 'a', '1234', { ref: 'Test.foo', caption: 'Synthetic question' });
  const button = addButton(h, 'Continue');
  let clicks = 0;
  button.onclick = () => { clicks++; };
  const plan = [{ id: 'field', q: '1234', field: 'Test.foo', path: 'test.answer', name: 'Synthetic question', ask: ['Synthetic question'], kind: 'text', value: 'wanted' }];
  assert.equal(h.kit.stop('run-1'), false, 'no fill running here yet');
  const stopped = await h.kit.fill(plan, { maxRounds: 3, advance: { text: 'Continue' }, run: 'run-1' });
  assert.equal(stopped.halted, true);
  assert.equal(stopped.reason, 'You stopped the fill. Nothing more was filled or clicked.');
  assert.equal(clicks, 0);
  assert.equal(input.value, '', 'nothing filled');
  const next = await h.kit.fill(plan, { maxRounds: 3, advance: { text: 'Continue' }, run: 'run-2' });
  assert.equal(next.halted, false);
  assert.equal(next.advanced, 'Continue');
  assert.equal(input.value, 'wanted');
});

test('without hold, a done page continues as before; receipt reads only', async () => {
  const h = harness({ ext: true, search: '?pageName=Synthetic' });
  const { input } = addExtText(h, 'a', '1234', { ref: 'Test.foo', caption: 'Synthetic question' });
  const button = addButton(h, 'Continue');
  let clicks = 0;
  button.onclick = () => { clicks++; };
  const plan = [{ id: 'field', q: '1234', field: 'Test.foo', path: 'test.answer', name: 'Synthetic question', ask: ['Synthetic question'], kind: 'text', value: 'wanted' }];
  const before = input.value;
  h.kit.receipt();
  assert.equal(input.value, before, 'receipt changes nothing');
  assert.equal(input.getAttribute('data-rater-autofill'), null);
  const report = await h.kit.fill(plan, { maxRounds: 3, advance: { text: 'Continue' } });
  assert.equal(report.held, undefined);
  assert.equal(report.advanced, 'Continue');
  assert.equal(clicks, 1);
});

test('an agent edit while AI answers go in protects that question and stops the remaining answers', async () => {
  const h = harness();
  const pick = (id, label, options) => new SelectNode([{ text: 'Select one', value: '' }, ...options], { id, ariaLabel: label });
  const commodity = pick('commodity', 'Commodity category', [{ text: 'Consumer Goods', value: 'cg' }, { text: 'Building Materials', value: 'bm' }]);
  const radius = pick('radius', 'Radius', [{ text: 'Local', value: 'l' }, { text: 'Long haul', value: 'lh' }]);
  const notes = makeInput({ id: 'notes', ariaLabel: 'Notes' });
  h.document.body.append(commodity, radius, notes);
  const report = await h.kit.fill([], { maxRounds: 1 });
  const key = (label) => report.unknown.find((x) => x.label === label).key;
  // While the first answer goes in, the agent picks the radius themselves.
  commodity.addEventListener('change', () => {
    if (radius.value) return;
    radius.dispatchEvent({ type: 'pointerdown', target: radius, isTrusted: true });
    radius.value = 'l';
    radius.dispatchEvent({ type: 'change', target: radius, isTrusted: true });
  });
  const results = await h.kit.answer([
    { key: key('Commodity category'), label: 'Commodity category', value: 'Consumer Goods' },
    { key: key('Radius'), label: 'Radius', value: 'Long haul' },
    { key: key('Notes'), label: 'Notes', value: 'from the AI' },
  ]);
  assert.equal(Array.isArray(results), true, 'the panel reads an array');
  assert.deepEqual([...results].map((r) => [r.key, r.ok]), [[key('Commodity category'), true], [key('Radius'), false], [key('Notes'), false]]);
  assert.match(results[1].reason, /agent edit interrupted/);
  assert.match(results[2].reason, /agent edit interrupted/);
  assert.equal(commodity.value, 'cg', 'the answer already in stays in');
  assert.equal(radius.value, 'l', 'the agent\'s pick stays');
  assert.equal(notes.value, '', 'nothing after the edit goes in');
  // Codex review (2026-10-09): the protection rides on the items, which survive the trip to the panel.
  const sent = JSON.parse(JSON.stringify(results));
  assert.deepEqual(sent.map((r) => [r.key, r.protected === true]), [[key('Commodity category'), false], [key('Radius'), true], [key('Notes'), false]]);
  assert.notEqual(radius.getAttribute('data-rater-autofill'), 'failed', 'the agent\'s own answer is not marked as a failed AI answer');
});

test('a question the agent edits while AI answers go in, that was not among them, gets a protected item of its own', async () => {
  const h = harness();
  const pick = (id, label, options) => new SelectNode([{ text: 'Select one', value: '' }, ...options], { id, ariaLabel: label });
  const commodity = pick('commodity', 'Commodity category', [{ text: 'Consumer Goods', value: 'cg' }, { text: 'Building Materials', value: 'bm' }]);
  const radius = pick('radius', 'Radius', [{ text: 'Local', value: 'l' }, { text: 'Long haul', value: 'lh' }]);
  h.document.body.append(commodity, radius);
  const report = await h.kit.fill([], { maxRounds: 1 });
  const key = (label) => report.unknown.find((x) => x.label === label).key;
  commodity.addEventListener('change', () => {
    if (radius.value) return;
    radius.dispatchEvent({ type: 'keydown', target: radius, isTrusted: true });
    radius.value = 'l';
    radius.dispatchEvent({ type: 'change', target: radius, isTrusted: true });
  });
  const results = JSON.parse(JSON.stringify(await h.kit.answer([{ key: key('Commodity category'), label: 'Commodity category', value: 'Consumer Goods' }])));
  assert.deepEqual(results.map((r) => [r.key, r.label, r.ok, r.protected === true]),
    [[key('Commodity category'), 'Commodity category', true, false], [key('Radius'), 'Radius', false, true]]);
  assert.match(results[1].reason, /your answer stays/);
  assert.equal(radius.value, 'l');
});

// Codex reproduction (2026-10-08, AmWINS Underwriting): "Default all answers to No" reset a Yes the
// agent had given, while the report listed that question as skipped.
test('a bulk helper is not clicked while an answer the agent gave is on the page; the other questions still fill one by one', async () => {
  const questions = { subsidiaryToOther: 'subsidiary to other', subsidiary: 'subsidiary', safetyInfo: 'safety info' };
  const build = () => {
    const h = harness();
    const groups = Object.fromEntries(Object.entries(questions).map(([name, label]) => {
      const yes = makeInput({ type: 'radio', name, value: 'Yes' });
      const no = makeInput({ type: 'radio', name, value: 'No' });
      h.document.body.append(radioGroup(label, yes, no));
      return [name, { yes, no }];
    }));
    const button = addButton(h, 'Default all answers to "No"');
    button.onclick = () => { button._clicks = (button._clicks ?? 0) + 1; for (const g of Object.values(groups)) g.no.click(); };
    const plan = [
      ...Object.entries(questions).map(([name, label]) => ({ id: name, path: `amwins.${name}`, re: `^${label}$`, kind: 'bool', value: false, name: label })),
      { id: 'default', kind: 'action', action: 'defaultNo', text: '^default all answers to\\W*no\\W*$', immediate: true, skipIfProtected: true, pages: [], after: [], afterActions: [], afterPages: [], unless: [] },
    ];
    return { h, groups, button, plan };
  };
  // The agent answered Yes to the first question before this fill.
  const guarded = build();
  guarded.groups.subsidiaryToOther.yes.checked = true;
  const report = await guarded.h.kit.fill(guarded.plan, { skip: ['subsidiaryToOther'], batch: true, maxRounds: 6 });
  assert.equal(guarded.button._clicks, undefined, 'the helper would reset the agent\'s answer');
  assert.deepEqual([...report.actions], []);
  assert.equal(guarded.groups.subsidiaryToOther.yes.checked, true);
  assert.deepEqual(['subsidiary', 'safetyInfo'].map((n) => guarded.groups[n].no.checked), [true, true], 'the rules answer the other questions');
  assert.deepEqual([...report.skipped].map((x) => x.key), ['subsidiaryToOther']);
  assert.deepEqual([...report.blockers], [], 'nothing holds Continue: the protected answer is the agent\'s');
  // No answer of the agent's on the page: the helper runs as before.
  const plain = build();
  const run = await plain.h.kit.fill(plain.plan, { batch: true, maxRounds: 6 });
  assert.equal(plain.button._clicks, 1);
  assert.deepEqual([...run.actions].map((a) => a.id), ['defaultNo']);
  assert.deepEqual(Object.keys(questions).map((n) => plain.groups[n].no.checked), [true, true, true]);
});

// TNI, 2026-10-26: answer to PR question (#188, question 20): AmWINS' "hazard exposure" is Yes when
// the intake's hazmat is Yes. "Default all answers to No" answers it No first; the intake's Yes must
// replace that No (AmWINS keeps a differing choice otherwise), and every other answer stays No.
test('AmWINS hazard exposure: the intake\'s hazmat Yes replaces the No that "Default all answers to No" gave; otherwise it stays No', async () => {
  const questions = { hazardExposure: 'Hazard exposure', safetyInfo: 'Safety info' };
  const run = async (hazmat) => {
    const h = harness({ pathname: '/application/businessauto' });
    const groups = Object.fromEntries(Object.entries(questions).map(([name, label]) => {
      const yes = makeInput({ type: 'radio', name, value: 'Yes' });
      const no = makeInput({ type: 'radio', name, value: 'No' });
      h.document.body.append(radioGroup(label, yes, no));
      return [name, { yes, no }];
    }));
    const button = addButton(h, 'Default all answers to "No"');
    button.onclick = () => { button._clicks = (button._clicks ?? 0) + 1; for (const g of Object.values(groups)) g.no.click(); };
    const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Expediter', hazmat }, drivers: [], vehicles: [], trailers: [], priorInsurance: [], coverage: {}, claims: {} };
    const plan = buildPlan(record, amwins).filter((s) => s.re === '^hazard exposure$' || s.re === '^safety info$' || s.action === 'defaultNo');
    assert.equal(plan.length, 3, 'the real carrier plan: both questions and the helper');
    const report = await h.kit.fill(plan, { batch: true, maxRounds: 6 });
    const answer = (name) => (groups[name].yes.checked ? 'Yes' : groups[name].no.checked ? 'No' : '');
    return { clicks: button._clicks, answers: Object.keys(questions).map(answer), report };
  };
  const yes = await run(true);
  assert.equal(yes.clicks, 1, 'the helper still answers the section');
  assert.deepEqual(yes.answers, ['Yes', 'No'], 'the intake\'s hazmat Yes; the other question stays No');
  assert.ok(yes.report.filled.some((x) => /hazard exposure/.test(x.name) && !x.standard), 'reported as the intake\'s answer');
  for (const hazmat of [false, null]) {
    const no = await run(hazmat);
    assert.deepEqual(no.answers, ['No', 'No'], `hazmat ${hazmat}: No`);
  }
});


// A pointer event on an ExtJS option bubbles from a popup outside its combo's DOM subtree.
for (const ownership of ['focused', 'aria-controls', 'aria-owns']) {
  test(`a detached dropdown pick (${ownership}) during AI apply protects the combo and halts later answers`, async () => {
    const h = harness({ ext: true });
    const first = addExtText(h, 'first', '1001', { ref: 'Test.first', caption: 'First' });
    const combo = addExtText(h, 'combo', '1002', { ref: 'Test.combo', caption: 'Combo' });
    const later = addExtText(h, 'later', '1003', { ref: 'Test.later', caption: 'Later' });
    const popup = new FakeNode('div', { id: 'combo-popup', className: 'x-boundlist' });
    const option = new FakeNode('div', { className: 'x-boundlist-item', textContent: 'Agent choice' });
    popup.append(option); h.document.body.append(popup);
    if (ownership === 'focused') h.document.activeElement = combo.input;
    else combo.input.setAttribute(ownership, popup.id);
    first.input.addEventListener('input', () => {
      option.dispatchEvent({ type: 'pointerdown', target: option, isTrusted: true });
      // Focus can move before the input event; ownership must be captured at the gesture.
      h.document.activeElement = later.input;
      combo.cmp.setValue('Agent choice');
      combo.input.dispatchEvent({ type: 'change', target: combo.input, isTrusted: true });
    });
    const results = JSON.parse(JSON.stringify(await h.kit.answer([
      { key: 'ref:Test.first', label: 'First', value: 'AI first' },
      { key: 'ref:Test.combo', label: 'Combo', value: 'AI combo' },
      { key: 'ref:Test.later', label: 'Later', value: 'AI later' },
    ])));
    assert.equal(combo.input.value, 'Agent choice');
    assert.equal(later.input.value, '');
    assert.equal(results.find(r => r.key === 'ref:Test.combo').protected, true);
    assert.match(results.at(-1).reason, /agent edit interrupted/);
  });
}

// select2's markup by release, from its sources: the open list is drawn at the end of the page as
// select2-<id>-results (<id> the <select>'s, less `: . [ ] ,`), its box right after the hidden
// <select>, holding no input, and the dropdown's search box has focus. The box names the open list
// with aria-owns (4.1 also names its shown text, select2-<id>-container, with aria-controls). Up to
// 4.0.8 the list is a tree of treeitems; from 4.0.9 a listbox of options that its search box names
// too (aria-controls), so the guard took that box for the option's control. An option in an optgroup
// sits in a nested list without an id. The pick sends only select2's own jQuery events.
const SELECT2_PAGES = {
  '4.0.5': { tree: true },
  '4.0.13': {},
  '4.1.0': { controls: true },
  '4.0.13, an option in an optgroup': { grouped: true },
  '4.0.13, an id select2 changed': { id: 'model.year' },
};
const select2Page = (h, { tree = false, controls = false, grouped = false, id = 'year' } = {}) => {
  const listId = `select2-${id.replace(/[:.[\],]/g, '')}-results`;
  const year = new SelectNode([{ text: 'Select', value: '' }, { text: '2024', value: '2024' }, { text: '2025', value: '2025' }],
    { id, ariaLabel: 'Year', className: 'select2-hidden-accessible' });
  const box = new FakeNode('span', { className: 'select2 select2-container select2-container--open' });
  box.append(new FakeNode('span', { className: 'select2-selection select2-selection--single', role: 'combobox',
    attrs: { 'aria-owns': listId, ...(controls ? { 'aria-controls': listId.replace(/-results$/, '-container') } : {}) } }));
  const search = makeInput({ type: 'search', className: 'select2-search__field', attrs: tree ? {} : { 'aria-controls': listId } });
  const list = new FakeNode('ul', { id: listId, className: 'select2-results__options', role: tree ? 'tree' : 'listbox' });
  const option = new FakeNode('li', { className: 'select2-results__option', role: tree ? 'treeitem' : 'option', textContent: '2025' });
  if (grouped) {
    const group = new FakeNode('li', { className: 'select2-results__option', role: 'group' });
    const nested = new FakeNode('ul', { className: 'select2-results__options select2-results__options--nested' });
    nested.append(option);
    group.append(nested);
    list.append(group);
  } else list.append(option);
  const dropdown = new FakeNode('span', { className: 'select2-container select2-container--open' });
  dropdown.append(search, list);
  h.document.body.append(year, box, dropdown);
  h.document.activeElement = search;
  return { year, option };
};

// The pointer on an option while the AI answers go in (isTrusted: the agent's, else a script's).
async function select2Pick(markup, isTrusted) {
  const h = harness({ ext: true });
  const first = addExtText(h, 'first', '1001', { ref: 'Test.first', caption: 'First' });
  const { year, option } = select2Page(h, markup);
  const later = addExtText(h, 'later', '1003', { ref: 'Test.later', caption: 'Later' });
  const report = await h.kit.fill([], { maxRounds: 1 });
  const key = (label) => report.unknown.find((x) => x.label === label).key;
  first.input.addEventListener('input', () => {
    option.dispatchEvent({ type: 'pointerdown', target: option, isTrusted });
    // select2 sets the <select> and tells only its jQuery listeners: no input or change event.
    year.value = '2025';
  });
  const results = JSON.parse(JSON.stringify(await h.kit.answer([
    { key: key('First'), label: 'First', value: 'AI first' },
    { key: key('Year'), label: 'Year', value: '2024' },
    { key: key('Later'), label: 'Later', value: 'AI later' },
  ])));
  return { picked: year.value, later: later.input.value, results, year: results.find((r) => r.key === key('Year')) };
}

for (const [release, markup] of Object.entries(SELECT2_PAGES)) {
  test(`a select2 pick by the agent (${release}) protects its list and halts later answers`, async () => {
    const { picked, later, results, year } = await select2Pick(markup, true);
    assert.equal(picked, '2025', 'the agent\'s pick stays');
    assert.equal(year.protected, true);
    assert.equal(later, '');
    assert.match(results.at(-1).reason, /agent edit interrupted/);
  });
}

test('a select2 pick a script pressed (untrusted) is nobody\'s edit', async () => {
  const { later, year } = await select2Pick(SELECT2_PAGES['4.0.13'], false);
  assert.notEqual(year.protected, true);
  assert.equal(later, 'AI later');
});

test('a detached dropdown pick while waiting before Continue stops navigation', async () => {
  const h = harness({ ext: true });
  const combo = addExtText(h, 'combo', '1002', { ref: 'Test.combo', caption: 'Combo', value: 'wanted' });
  const popup = new FakeNode('div', { className: 'x-boundlist' });
  const option = new FakeNode('div', { className: 'x-boundlist-item' });
  popup.append(option); h.document.body.append(popup);
  h.document.activeElement = combo.input;
  const button = addButton(h, 'Continue');
  let clicks = 0, settles = 0;
  button.onclick = () => { clicks++; };
  h.context.MutationObserver = class {
    constructor() {
      if (++settles === 2) setTimeout(() => {
        option.dispatchEvent({ type: 'pointerdown', target: option, isTrusted: true });
        combo.cmp.setValue('Agent choice');
        combo.input.dispatchEvent({ type: 'change', target: combo.input, isTrusted: true });
      }, 10);
    }
    observe() {} disconnect() {}
  };
  const report = await h.kit.fill([{ id: 'combo', field: 'Test.combo', kind: 'text', value: 'wanted', name: 'Combo' }],
    { maxRounds: 2, advance: { text: 'Continue' } });
  assert.equal(clicks, 0);
  assert.equal(report.halted, true);
  assert.ok(report.blockers.includes(report.reason));
  assert.deepEqual([...report.protectedKeys], ['ref:Test.combo']);
  assert.equal(combo.input.value, 'Agent choice');
});

for (const scenario of ['future frame', 'finished frame', 'same frame without edits', 'transport failure', 'transport failure after edit', 'document replacement', 'context invalidation']) {
  test(`AI apply guards across frames: ${scenario}`, async () => {
    const frames = [harness(), harness(), harness()];
    const owners = ['same frame without edits', 'document replacement', 'context invalidation'].includes(scenario) ? [0, 0, 0] : [0, 1, 2];
    const controls = owners.map((owner, i) => {
      const h = frames[owner];
      const select = new SelectNode([{ text: '', value: '' }, { text: 'No', value: 'no' }, { text: 'Yes', value: 'yes' }],
        { id: `choice${i}`, ariaLabel: `Choice ${i}` });
      h.document.body.append(select);
      return select;
    });
    // First apply returns from B and C immediately, while A is waiting for its page to settle.
    // The agent changes B during that wait. C must never receive its planned answer.
    if (scenario === 'future frame' || scenario === 'finished frame' || scenario === 'transport failure after edit') {
      const trigger = scenario === 'finished frame' ? 1 : 0;
      const edited = scenario === 'finished frame' ? 0 : 1;
      controls[trigger].addEventListener('change', () => setTimeout(() => {
        controls[edited].dispatchEvent({ type: 'pointerdown', isTrusted: true });
        controls[edited].value = 'yes';
        controls[edited].dispatchEvent({ type: 'change', isTrusted: true });
      }, 10));
    }
    const pre = frames.map((h, frameId) => ({ frameId, documentId: `doc-${frameId}`, result: h.kit.decisionSnapshot() }));
    const xs = controls.map((el, i) => {
      const field = JSON.parse(pre[owners[i]].result)[1].find(f => f.key === el.id);
      return { ...field, controlKind: field.kind, choice: 'No', autoOk: true };
    });
    const record = {}, intake = { record };
    const state = { filling: false, intake, active: {}, tab: { id: 1, url: 'https://synthetic.example/rater' },
      aiCache: new Map(xs.map((x, i) => [`1\n/rater\n${i}`, x])), agentKeys: new Map(), filled: new Map() };
    const ctx = { tabId: 1, page: '/rater', tabUrl: state.tab.url, intake, carrier: { practice: true },
      contextKey: assistContextKey(record, state.active), snapshots: pre };
    if (scenario === 'context invalidation') controls[0].addEventListener('change', () => setTimeout(() => {
      state.intake = { record: { changed: true } };
    }, 10));
    const documents = frames.map((_, i) => `doc-${i}`);
    let dispatches = 0, replacementControls;
    const sandbox = { state, crypto: { randomUUID }, assistContextKey, aiFingerprint: JSON.stringify, pageOf: url => new URL(url).pathname,
      runKit: async (tabId, carrier, func, args = [], frameIds) => {
        // Navigation after the global read, immediately before dispatch: a frameId alone
        // must not authorize writing into the new document, even with identical fields.
        if (/\.answer\(/.test(String(func)) && ++dispatches === 2 && scenario === 'document replacement') {
          frames[0] = harness();
          documents[0] = 'replacement-document';
          replacementControls = controls.map((_, i) => new SelectNode(
            [{ text: '', value: '' }, { text: 'No', value: 'no' }, { text: 'Yes', value: 'yes' }],
            { id: `choice${i}`, ariaLabel: `Choice ${i}` }));
          frames[0].document.body.append(...replacementControls);
        }
        const results = await Promise.all(frames.map(async (h, frameId) => {
          if (frameIds && !frameIds.includes(frameId)) return null;
          h.context.__testArgs = args;
          const result = await vm.runInNewContext(`(${func.toString()})(...__testArgs)`, h.context);
          return { frameId, documentId: documents[frameId], result: JSON.parse(JSON.stringify(result)) };
        }));
        if (scenario.startsWith('transport failure') && /\.answer\(/.test(String(func))) throw new Error('Transport unavailable after answer');
        return results.filter(Boolean);
      },
      tellRecorder: async () => {}, persistAiPending: async () => {}, resumeHeldFill: () => {}, traced: () => false,
      agentKeysQueue: Promise.resolve(), agentKeysStore: { get: async () => [], set: async () => {} },
      usage: { currentSession: () => ({ intakeId: 'scope' }) }, aiSafeText: String, aiRetiredSignatures: new Set() };
    const journalCalls = [];
    sandbox.keepJournal = (tabId) => { journalCalls.push(tabId); };
    const source = PANEL_SOURCE;
    const functions = ['aiActionCurrent', 'canonicalSnapshotMetadata', 'canonicalSnapshotFrame', 'canonicalSnapshots',
      'snapshotsEqual', 'snapshotFingerprint', 'snapshotHashMatches', 'aiSnapshotFields', 'aiSnapshotFieldMatches',
      'aiQuestionHash', 'aiLiveFieldHash', 'aiOriginRecord', 'aiAnswerOrigin', 'aiCurrentAnswerPresent', 'applyAi', 'persistGuardedEdits', 'agentEdited', 'editScope', 'sharedPage', 'ownScope', 'pageEditScope', 'formScoped', 'stepScope', 'tabStep', 'tabMaps', 'stopNoteFor', 'noteChangedAfterDone', 'finishingAction'];
    vm.runInNewContext(functions.map(name => {
      const match = source.match(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
      assert.ok(match, name);
      return source.slice(match.index, source.indexOf('\n}', match.index) + 2);
    }).join('\n') + '\nfunction scheduleLayout() {}', sandbox);
    const applied = await sandbox.applyAi(xs, ctx, 'auto');
    assert.equal(applied, !scenario.startsWith('transport failure'), JSON.stringify(xs.map(x => x.error)));
    if (scenario === 'same frame without edits') {
      assert.deepEqual(controls.map(el => el.value), ['no', 'no', 'no']);
      assert.ok(xs.every(x => x.done === 'auto'), 'later answers use per-field validation after the first changes the snapshot');
    } else if (scenario.startsWith('transport failure')) {
      assert.deepEqual(controls.map(el => el.value), ['no', scenario.endsWith('after edit') ? 'yes' : '', '']);
      if (scenario.endsWith('after edit')) {
        assert.deepEqual([...state.agentKeys.get('/rater')], ['choice1'], 'cleanup preserves edits even when answer transport failed');
        assert.ok(state.agentPageEdits.has('/rater'), 'transport-failure cleanup also records agentPageEdits');
        assert.ok(journalCalls.includes(ctx.tabId), 'transport-failure cleanup persists journal');
      }
      assert.ok(xs.every(x => x.done === 'auto'), 'transport failure retains conservative approval holds');
    } else if (scenario === 'document replacement') {
      assert.deepEqual(replacementControls.map(el => el.value), ['', '', ''], 'no remaining answer is written into the replacement document');
      assert.match(xs[1].error, /page or frame changed/);
      assert.match(xs[2].error, /page or frame changed/);
      assert.equal(xs[1].done, null);
    } else if (scenario === 'context invalidation') {
      assert.deepEqual(controls.map(el => el.value), ['no', '', ''], 'changing intake stops all later dispatches');
      assert.match(xs[1].error, /context changed/);
      assert.equal(xs[0].done, 'auto', 'the sent answer retains its original durable review hold');
      assert.equal(xs[1].done, null);
      assert.equal(state.filled.size, 0, 'the replacement intake bookkeeping is untouched');
    } else {
      assert.deepEqual(controls.map(el => el.value), scenario === 'future frame' ? ['no', 'yes', ''] : ['yes', 'no', ''],
        'the correction stays and future frame C is not answered');
      assert.deepEqual([...state.agentKeys.get('/rater')].sort(), ['choice0', 'choice1']);
      assert.ok(state.agentPageEdits.has('/rater'), 'guarded edits during applyAi record agentPageEdits');
      assert.ok(journalCalls.includes(ctx.tabId), 'guarded edits during applyAi persist journal');
      assert.match(xs[2].error, /agent edit interrupted/);
      assert.equal(xs[2].done, null);
      if (scenario === 'finished frame') assert.equal(xs[0].done, null, 'a correction to an earlier applied answer replaces its AI hold');
    }
    // A completed or failed operation must not leave listeners behind.
    for (const h of frames) assert.equal((h.document._listeners.get('pointerdown') ?? []).length, 0);
  });
}

// ---------------------------------------------------------------------------------------------
// GEICO (sales.geico.com). Its design system (GDS) draws radios and buttons in open shadow roots,
// names a question Id_<data-model name>_<render number> and renumbers it on every redraw, and gives
// its coverage lists only an Id_<uuid>_<n> id that Recalculate regenerates. The fakes below draw them
// as the saved pages do (layouts/geico, never committed); the GEICO mock checks real shadow DOM.

const shadowOf = (host, ...nodes) => { host.attachShadow({ mode: 'open' }).append(...nodes); return host; };

// A GDS radio question: a <gds-radio-button-group> with the question in its [slot=legend] part, and
// per option a <gds-radio-button> named like the question, holding its own <input type=radio> alone
// in its shadow root and its words in a [slot=label] part. A pick shows on the hosts' `checked` (as
// GDS reflects it). Each input is a native group of its own: one picked earlier stays checked, and a
// click on it then changes nothing and tells the page nothing.
function gdsRadios(stem, n, question, options, { checked = null, tooltip = null } = {}) {
  const name = `Id_${stem}_${n}`;
  const group = new FakeNode('gds-radio-button-group', { id: name });
  if (question != null) {
    const legend = new FakeNode('span', { attrs: { slot: 'legend' } });
    legend.append(new FakeNode('span', { textContent: question }));
    if (tooltip) {
      const tip = new FakeNode('gds-tooltip');
      tip.append(new FakeNode('p', { textContent: tooltip }));
      legend.append(tip);
    }
    group.append(legend);
  }
  const hosts = options.map(([value, words], i) => {
    const host = new FakeNode('gds-radio-button', { id: `${name}${i}`, attrs: { name, value } });
    const input = makeInput({ type: 'radio', name, id: `${name}${i}-shadow`, value });
    shadowOf(host, input);
    host.append(new FakeNode('span', { textContent: words, attrs: { slot: 'label' } }));
    const click = input.click.bind(input);
    input.click = () => { const was = input.checked; click(); if (!was) pick(i); };
    host.input = input;
    return host;
  });
  const pick = (i) => {
    hosts.forEach((h, j) => (j === i ? h.setAttribute('checked', '') : h.removeAttribute('checked')));
    group.setAttribute('active-index', String(i));
  };
  group.append(...hosts);
  if (checked != null) { hosts[checked].input.checked = true; pick(checked); }
  return { group, hosts, inputs: hosts.map((h) => h.input) };
}

// A GDS button: its words in the page, a <button> of <slot>s in its shadow root.
function gdsButton(words, { disabled = false } = {}) {
  const host = new FakeNode('gds-button', { textContent: words, attrs: disabled ? { disabled: '' } : {} });
  const button = new FakeNode('button');
  const label = new FakeNode('span');
  label.append(new FakeSlot());
  button.append(new FakeSlot('left-visual'), label, new FakeSlot('right-visual'));
  shadowOf(host, button);
  return { host, button };
}

// An event as a listener on the document gets it from inside shadow roots: its target the host in
// the page, its composedPath() from the element itself out.
function composedEvent(type, el, { isTrusted = true } = {}) {
  const path = [];
  for (let n = el; n; n = n instanceof FakeShadowRoot ? n.host : n.parentElement ?? n.parentNode ?? null) path.push(n);
  const target = path.find((n) => !(n instanceof FakeShadowRoot) && n.getRootNode() === n.ownerDocument) ?? el;
  return { type, bubbles: true, isTrusted, target, composedPath: () => path };
}

// The kit's arrays come from its own realm (vm): compared as plain data.
const plain = (v) => JSON.parse(JSON.stringify(v));

const geicoRecord = () => ({ applicant: {}, garaging: {}, operations: {}, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} });

test('GEICO field keys: the data-model name without its render number, a filing box by its box, coverage lists by name or row', () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const key = (el) => h.context.__raterFieldKey(el);
  assert.equal(h.context.__raterFieldKey.version, 5);
  const year = new SelectNode(['2024'], { id: 'Id_GiveYear_81515', name: 'Id_GiveYear_81515' });
  // A radio option's input id adds its option digit and -shadow; its name doesn't.
  const radio = makeInput({ type: 'radio', name: 'Id_GiveVehicleOrTrailer_36353', id: 'Id_GiveVehicleOrTrailer_363531-shadow', value: 'No' });
  const vin = makeInput({ id: 'Id_GiveVinPreQuote_25322', name: 'Id_GiveVinPreQuote_25322maskedField' });
  // The boxes of one checkbox group share a name; only the id says which box.
  const boxes = ['FederalLiability', 'MCS90', 'StateFiling'].map((box) => makeInput({ type: 'checkbox', name: 'Id_AddFilings_123', id: `checkbox-Id_AddFilings_123-${box}` }));
  h.document.body.append(year, radio, vin, ...boxes);
  assert.deepEqual([year, radio, vin, ...boxes].map(key), ['ref:GiveYear', 'ref:GiveVehicleOrTrailer', 'ref:GiveVinPreQuote',
    'ref:AddFilings.FederalLiability', 'ref:AddFilings.MCS90', 'ref:AddFilings.StateFiling']);
  assert.equal(h.context.__raterFieldKey.dataName(year), 'GiveYear');
  // A redraw renumbers it: the same key, so an agent's edit stays protected.
  assert.equal(key(makeInput({ type: 'radio', name: 'Id_GiveVehicleOrTrailer_90210', id: 'Id_GiveVehicleOrTrailer_902100-shadow' })), 'ref:GiveVehicleOrTrailer');
  // Not GEICO's shape: its id, as before.
  for (const id of ['Id_GiveYear', 'Id_GiveYear_12_extra', 'id_GiveYear_12', 'Id_1Year_12']) assert.equal(key(makeInput({ id })), id);
  // The owner's boxes on Business & Owner Info (2026-11-12, W48-01): _Applicant_ before the number
  // is the same name. No other qualifier is, nor GEICO's containers (Id_Chip_Eligible_<n>).
  const applicant = [
    makeInput({ id: 'Id_GiveFirstName_Applicant_84175', name: 'Id_GiveFirstName_Applicant_84175' }),
    makeInput({ id: 'Id_GiveDateOfBirth_Applicant_42748' }),
    makeInput({ type: 'radio', id: 'Id_GiveOwnerYesNo_Applicant_123450-shadow' }),
    makeInput({ id: 'Id_GiveSsn_Applicant_31337', name: 'Id_GiveSsn_Applicant_31337maskedField' }),
    makeInput({ type: 'checkbox', id: 'checkbox-Id_AddFilings_Applicant_123-MCS90' }),
  ];
  assert.deepEqual(applicant.map(key), ['ref:GiveFirstName', 'ref:GiveDateOfBirth', 'ref:GiveOwnerYesNo', 'ref:GiveSsn', 'ref:AddFilings.MCS90']);
  for (const id of ['Id_GiveFirstName_CoApplicant_84175', 'Id_GiveFirstName_Driver_84175', 'Id_GiveFirstName_Applicant', 'Id_GiveFirstName_Applicant_1_2', 'Id_Chip_Eligible_7']) assert.equal(key(makeInput({ id })), id);
  // Progressive's data-model names and AmWINS' rows are their own adapters', keyed as before there.
  assert.equal(harness({ progressive: true }).context.__raterFieldKey(makeInput({ id: `f_c${'A'.repeat(32)}22F_1_2`, attrs: { fieldref: 'RiskInput.VIN' } })), 'ref:RiskInput.VIN@2');
  assert.equal(harness({ adapter: 'amwins' }).context.__raterFieldKey(makeInput({ type: 'checkbox', name: 'medicalPaymentExclude', id: 'medicalPaymentExclude1_0_' })), 'medicalPaymentExclude#2');

  // Quote & Coverages as drawn after each Recalculate: every list a new uuid and number.
  const coverages = () => {
    const box = new FakeNode('div');
    const lists = [];
    for (const coverage of ['Liability Coverage', 'Motor Truck Cargo']) {
      const id = `Id_${randomUUID()}_${10000 + lists.length}`;
      const legend = new FakeNode('gds-label-legend', { attrs: { element: 'label', for: id } });
      const tip = new FakeNode('gds-tooltip');
      tip.append(new FakeNode('p', { textContent: 'What this coverage pays for' }));
      legend.append(new FakeNode('span', { textContent: coverage }), tip);
      const list = new SelectNode(['Please Select'], { id });
      box.append(legend, list);
      lists.push(list);
    }
    // Per-vehicle rows, labelled with the vehicle, its VIN and its premium: never in a key.
    for (const vin of ['1FTBR3X87MKA12345', '1FTBR3X80MKA12399']) {
      for (const coverage of ['COMP', 'COLL']) {
        const list = new SelectNode(['Not Included'], { id: `Id_${randomUUID()}_${20000 + lists.length}_${coverage}`, ariaLabel: `2022 FORD TRANSIT ${vin} $123.00` });
        box.append(list);
        lists.push(list);
      }
    }
    const value = makeInput({ id: `Id_${randomUUID()}_30000_CustomizationValue` });
    value.name = value.id;
    const bare = new SelectNode(['Other'], { id: `Id_${randomUUID()}_40000` });
    box.append(value, bare);
    return { box, lists: [...lists, value], bare };
  };
  const first = coverages();
  h.document.body.append(first.box);
  const keys = first.lists.map(key);
  assert.deepEqual(keys, ['cov:liability coverage', 'cov:motor truck cargo', 'cov:COMP#1', 'cov:COLL#1', 'cov:COMP#2', 'cov:COLL#2', 'cov:CustomizationValue#1']);
  assert.equal(key(first.bare), first.bare.id, 'no coverage name and no label of its own: its id, as before');
  assert.equal(h.context.__raterFieldKey.dataName(first.lists[0]), null);
  // A label of its own that names a vehicle is no coverage's name: never in a key.
  const named = new SelectNode(['Not Included'], { id: `Id_${randomUUID()}_50000` });
  const vehicle = new FakeNode('label', { textContent: '2022 FORD TRANSIT 1FTBR3X87MKA12345', attrs: { for: named.id } });
  first.box.append(vehicle, named);
  assert.equal(key(named), named.id);
  first.box.remove();
  const recalculated = coverages();
  h.document.body.append(recalculated.box);
  assert.deepEqual(recalculated.lists.map(key), keys, 'new ids, the same keys');
});

test('GEICO radios: in page order among the other fields, asked by their legend, each option by its words', () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const zip = makeInput({ id: 'Id_GiveInitialZipCode_11111', name: 'Id_GiveInitialZipCode_11111', ariaLabel: '5-Digit ZIP Code' });
  const kind = gdsRadios('GiveVehicleOrTrailer', 36353, 'What would the customer like to add?', [['Yes', 'Vehicle'], ['No', 'Trailer']], { tooltip: 'A trailer has no engine of its own.' });
  // Two pay-plan lists share their data-model name and have no legend: two questions, named by it.
  const plans = [52525, 52526].map((n) => gdsRadios('GivePayPlanV2', n, null, [['GEICO_PP_1Pay', 'Pay In Full']], { checked: n === 52525 ? 0 : null }));
  const year = new SelectNode(['2024'], { id: 'Id_GiveYear_81515', name: 'Id_GiveYear_81515', ariaLabel: 'Year' });
  // An amount box whose only words are its "$" sign; a box that isn't GEICO's keeps its "$".
  const amount = makeInput({ id: 'Id_GiveCostNew_22222', name: 'Id_GiveCostNew_22222', ariaLabel: '$' });
  const other = makeInput({ id: 'amount', ariaLabel: '$' });
  const state = new SelectNode(['NE'], { id: 'Id_GiveDriverLicenseState_33333', name: 'Id_GiveDriverLicenseState_33333', ariaLabel: '<span class="name">Driver</span>\'s **License State**' });
  h.document.body.append(zip, kind.group, ...plans.map((p) => p.group), year, amount, other, state);
  const page = h.kit.capture(null, []);
  assert.deepEqual(plain(page.controls.map((c) => [c.ref ?? null, c.kind, c.label])), [
    ['GiveInitialZipCode', 'text', '5-Digit ZIP Code'],
    ['GiveVehicleOrTrailer', 'radio', 'What would the customer like to add?'],
    ['GivePayPlanV2', 'radio', 'give pay plan v2'],
    ['GivePayPlanV2', 'radio', 'give pay plan v2'],
    ['GiveYear', 'select', 'Year'],
    ['GiveCostNew', 'text', 'give cost new'],
    [null, 'text', '$'],
    ['GiveDriverLicenseState', 'select', "Driver's License State"],
  ]);
  assert.deepEqual(plain(page.controls[1].options), ['Vehicle', 'Trailer']);
  assert.deepEqual(plain(page.controls.slice(1, 4).map((c) => c.selected)), ['', 'Pay In Full', '']);
});

// The saved pages show each option's input checked like its host, but each input is a native group
// of its own: after Yes then No, Yes's input may stay checked while its host isn't. The page shows
// the hosts.
test('a GEICO radio is read from its hosts: a stale inner input neither passes for the answer nor blocks the click', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const observed = [];
  h.context.MutationObserver = class { observe(_, options) { observed.push(options); } disconnect() {} };
  const team = gdsRadios('TeamDrivingOrSlipSeatingYesNo', 36353, 'Do any vehicles require team driving or slip seating?', [['Yes', 'Yes'], ['No', 'No']], { checked: 0 });
  team.inputs[1].checked = true;
  h.document.body.append(team.group);
  const step = { id: 'team', field: 'TeamDrivingOrSlipSeatingYesNo', path: 'operations.teamDriving', name: 'Team driving', kind: 'bool', value: false };
  const report = await h.kit.fill([step], { maxRounds: 4, replaceChoices: true });
  assert.deepEqual(team.hosts.map((x) => x.hasAttribute('checked')), [false, true], 'the page shows No');
  assert.deepEqual(plain(report.filled.map((x) => [x.key, x.shown])), [['ref:TeamDrivingOrSlipSeatingYesNo', 'No']]);
  assert.deepEqual(plain([...report.failed, ...report.kept]), []);
  assert.deepEqual(plain(h.kit.readBack([{ key: 'ref:TeamDrivingOrSlipSeatingYesNo' }]).map((x) => x.shown)), ['No']);
  const again = await h.kit.fill([step], { maxRounds: 3, replaceChoices: true });
  assert.deepEqual(plain(again.kept.map((x) => x.key)), ['ref:TeamDrivingOrSlipSeatingYesNo'], 'Yes\'s stale input is not the answer');
  assert.deepEqual(plain(again.filled), []);
  // The wait after an answer sees the hosts change (a pick redraws nothing).
  assert.ok(observed.some((o) => o.attributes && String(o.attributeFilter) === 'checked,active-index'));
});

test('an agent click on a GEICO radio during a fill is the agent\'s edit: protected, and the fill stops', async () => {
  for (const on of ['input', 'words']) {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    const team = gdsRadios('TeamDrivingOrSlipSeatingYesNo', 36353, 'Do any vehicles require team driving or slip seating?', [['Yes', 'Yes'], ['No', 'No']]);
    const zip = makeInput({ id: 'Id_GiveZip_11111', name: 'Id_GiveZip_11111', ariaLabel: '5-Digit ZIP Code' });
    h.document.body.append(team.group, zip);
    let injected = false;
    h.document._onAddEvent = (type) => {
      if (type !== 'input' || injected) return;
      injected = true;
      // The agent picks No on its input, or on its words (the host's [slot=label] part). At the
      // document both events name the host; composedPath() names the element.
      const gesture = on === 'input' ? team.inputs[1] : team.hosts[1].children.find((c) => c.getAttribute('slot') === 'label');
      h.document._dispatch(composedEvent('pointerdown', gesture));
      team.inputs[1].click();
      h.document._dispatch(composedEvent('input', team.inputs[1]));
    };
    const report = await h.kit.fill([
      { id: 'team', field: 'TeamDrivingOrSlipSeatingYesNo', path: 'operations.teamDriving', name: 'Team driving', kind: 'bool', value: true },
      { id: 'zip', field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'text', value: '68102' },
    ], { maxRounds: 4, replaceChoices: true });
    assert.equal(report.halted, true, on);
    assert.deepEqual([...report.protectedKeys], ['ref:TeamDrivingOrSlipSeatingYesNo'], on);
    assert.deepEqual(team.hosts.map((x) => x.hasAttribute('checked')), [false, true], `${on}: the agent's No stays`);
    assert.equal(zip.value, '', `${on}: nothing more is filled`);
  }
});

test('GEICO buttons: a gds-button by its words, not when its host is disabled; progress links never; add icons by token', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const progress = new FakeNode('div', { id: 'progressIndicator' });
  const bar = new FakeNode('gds-progress-bar', { attrs: { value: '100', max: '100' } });
  const stepLink = new FakeNode('a', { textContent: 'Vehicles', role: 'button', attrs: { href: '#', tabindex: '0' } });
  bar.append(stepLink);
  progress.append(bar);
  const recalc = gdsButton('Recalculate');
  const print = gdsButton('Print Quote Proposal', { disabled: true });
  const drivers = new FakeNode('div');
  const icon = new FakeNode('span', { attrs: { 'data-testid': 'addIcon', tabindex: '0' } });
  const unreachable = new FakeNode('span', { attrs: { 'data-testid': 'addIcon', tabindex: '-1' } });
  drivers.append(new FakeNode('p', { textContent: 'Add Driver' }), icon);
  h.document.body.append(progress, recalc.host, print.host, drivers, unreachable);
  const clicks = [];
  for (const [id, el] of [['vehicles', stepLink], ['recalculate', recalc.button], ['print', print.button], ['addDriver', icon], ['other', unreachable]]) el.onclick = () => clicks.push(id);
  const actions = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions: [
    { id: 'vehicles', text: '^vehicles$' }, { id: 'recalculate', text: '^recalculate$' }, { id: 'print', text: '^print' },
    { id: 'addDriver', token: 'addIcon', near: 'Add Driver' },
  ] }).filter((s) => s.kind === 'action');
  const report = await h.kit.fill(actions, { maxRounds: 6 });
  assert.deepEqual(clicks.sort(), ['addDriver', 'recalculate']);
  assert.equal(report.actions.find((a) => a.id === 'recalculate')?.text, 'Recalculate');
  assert.deepEqual(plain(h.kit.capture(null, []).buttons), ['Vehicles', 'Recalculate', 'Print Quote Proposal']);
});

test('discarding a form, ordering reports and signing are never clicked, as a helper or as Continue', async () => {
  const words = ['Discard Changes', 'Yes, please discard.', 'Order reports', 'eSignature', 'E-Sign', 'Sign'];
  const h = harness({ pathname: '/quote' });
  const clicks = [];
  for (const [i, text] of words.entries()) {
    const drawn = i % 2 ? gdsButton(text) : null;
    const button = drawn?.button ?? new FakeNode('button', { textContent: text });
    button.onclick = () => clicks.push(text);
    h.document.body.append(drawn?.host ?? button);
  }
  const actions = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions: [
    { id: 'discard', text: 'discard' }, { id: 'yes', text: '^yes' }, { id: 'order', text: '^order reports$' },
    { id: 'esign', text: 'e-?sign' }, { id: 'sign', text: '^sign$' },
  ] }).filter((s) => s.kind === 'action');
  const report = await h.kit.fill(actions, { maxRounds: 6, advance: { text: words.map((w) => `^${w.replace(/\./g, '\\.')}$`).join('|') } });
  assert.deepEqual(clicks, []);
  assert.equal(report.advanced, undefined);
  assert.deepEqual(plain(report.actions), []);
});

// Audit 2026-11-07, CARR-13: the words of a commit button a new carrier or product may use are never
// clicked either, as a helper or as Continue, however loose the pattern; and an icon button a helper
// finds by its token is held to its aria-label and title. GEICO's View More Payment Plans still is.
test('issuing, paying, accepting, agreeing, confirming and finalizing are never clicked; an icon button by its name too', async () => {
  const words = ['Issue Policy', 'Pay Now', 'Make a Payment', 'Accept & Continue', 'I Agree', 'Confirm Quote', 'Finalize Application', 'Complete Purchase', 'Authorize', 'Certify and Continue', 'Attest'];
  const h = harness({ pathname: '/quote' });
  const clicks = [];
  for (const text of words) {
    const button = new FakeNode('button', { textContent: text });
    button.onclick = () => clicks.push(text);
    h.document.body.append(button);
  }
  const icon = new FakeNode('span', { attrs: { 'data-testid': 'goIcon', tabindex: '0', 'aria-label': 'Bind policy' } });
  icon.onclick = () => clicks.push('icon');
  const plans = new FakeNode('button', { textContent: 'View More Payment Plans' });
  plans.onclick = () => clicks.push('plans');
  h.document.body.append(icon, plans);
  const actions = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions: [
    { id: 'any', text: '.' }, { id: 'icon', token: 'goIcon' }, { id: 'plans', text: '^view more payment plans$' },
  ] }).filter((s) => s.kind === 'action');
  const report = await h.kit.fill(actions, { maxRounds: 6, advance: { text: '^(issue|pay|make|accept|i agree|confirm|finali|complete|authori|certify|attest)' } });
  assert.deepEqual([...new Set(clicks)], ['plans'], 'only View More Payment Plans (also by the loose helper)');
  assert.equal(report.advanced, undefined);
});

// Review on PR #491: the advance is held to a button's aria-label and title as a helper is, so a
// Continue whose name is a commit word is never the click that moves the quote on.
test('a Continue button named Bind policy is not the advance; Save & Continue still is', async () => {
  const run = async (buttons, text) => {
    const h = harness({ pathname: '/quote' });
    const clicks = [];
    for (const [words, attrs] of buttons) {
      const button = new FakeNode('button', { textContent: words, attrs });
      button.onclick = () => clicks.push(words);
      h.document.body.append(button);
    }
    const report = await h.kit.fill([], { maxRounds: 2, advance: { text } });
    return [clicks, report.advanced];
  };
  const [refused, advanced] = await run([['Continue', { 'aria-label': 'Bind policy' }], ['Next', { title: 'Submit application' }]], '^(continue|next)$');
  assert.deepEqual(refused, []);
  assert.equal(advanced, undefined);
  const [clicked] = await run([['Save & Continue', { title: 'Continue' }]], '^save & continue$');
  assert.deepEqual(clicked, ['Save & Continue']);
});

// GEICO's add rows and the chooser behind Add Vehicle or Trailer (FL live run, 2026-10-21): a helper
// kept to a container (`within`) clicks only there, and with `moveOn` a Next there (it opens a form,
// no step's move) is clicked, never one elsewhere, nor Cancel, Save, Discard in the same container.
test('a helper kept to a container clicks only there; a Next is clicked only with moveOn inside it', async () => {
  const h = harness({ pathname: '/quote' });
  const chooser = new FakeNode('div', { id: 'chooser' });
  const next = gdsButton('Next');
  const cancel = gdsButton('Cancel');
  const save = gdsButton('Save and Continue');
  chooser.append(next.host, cancel.host, save.host);
  const stepNext = gdsButton('Next');
  const drivers = new FakeNode('li', { className: 'add-state', attrs: { 'data-list': 'drivers' } });
  const incidents = new FakeNode('li', { className: 'add-state', attrs: { 'data-list': 'incidents' } });
  const driverIcon = new FakeNode('span', { attrs: { 'data-testid': 'addIcon', tabindex: '0' } });
  const incidentIcon = new FakeNode('span', { attrs: { 'data-testid': 'addIcon', tabindex: '0' } });
  drivers.append(new FakeNode('p', { textContent: 'Add Driver' }), driverIcon);
  incidents.append(new FakeNode('p', { textContent: 'Add Incident' }), incidentIcon);
  h.document.body.append(stepNext.host, incidents, chooser, drivers);
  const clicks = [];
  for (const [id, el] of [['next', next.button], ['cancel', cancel.button], ['save', save.button], ['stepNext', stepNext.button], ['driver', driverIcon], ['incident', incidentIcon]]) el.onclick = () => clicks.push(id);
  const plan = (actions) => buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions }).filter((s) => s.kind === 'action');
  // Without moveOn, or without a container, Next is never a helper.
  await h.kit.fill(plan([{ id: 'a', text: '^next$', within: '#chooser' }, { id: 'b', text: '^next$', moveOn: true }]), { maxRounds: 4 });
  assert.deepEqual(clicks, []);
  // Cancel and Save in the chooser stay off limits with moveOn.
  await h.kit.fill(plan([{ id: 'c', text: '^cancel$', within: '#chooser', moveOn: true }, { id: 'd', text: '^save', within: '#chooser', moveOn: true }]), { maxRounds: 4 });
  assert.deepEqual(clicks, []);
  // The chooser's Next, and the driver list's "+", not the incidents' (first on the page).
  const report = await h.kit.fill(plan([{ id: 'next', text: '^next$', within: '#chooser', moveOn: true }, { id: 'addDriver', token: 'addIcon', within: 'li.add-state[data-list=drivers]' }]), { maxRounds: 6 });
  assert.deepEqual(clicks.sort(), ['driver', 'next']);
  assert.deepEqual(plain(report.actions.map((a) => a.id)).sort(), ['addDriver', 'next']);
});

// FL live run 4, 2026-10-21 (W43-14): GEICO draws the chooser a moment after "+", with no spinner.
// The fill waited 250 ms of quiet, saw no chooser, and clicked "+" again, three times in 1.4 s, then
// left it to the agent; on vehicle 3 the adds it queued kept GEICO's spinner up for a minute. A
// helper that loads a view is clicked once and its result waited for; one that never shows is the
// agent's, never clicked again.
test('a helper that loads a view is clicked once and its result waited for, not clicked again', async () => {
  const h = harness({ pathname: '/quote' });
  const row = new FakeNode('li', { className: 'add-state' });
  const icon = new FakeNode('span', { attrs: { 'data-testid': 'addIcon', tabindex: '0' } });
  row.append(new FakeNode('p', { textContent: 'Add Vehicle or Trailer' }), icon);
  h.document.body.append(row);
  let clicks = 0;
  icon.onclick = () => {
    clicks += 1;
    setTimeout(() => h.document.body.append(makeInput({ id: 'chooser', ariaLabel: 'What would the customer like to add?' })), 1000);
  };
  const actions = [{ id: 'addVehicle', token: 'addIcon', within: 'li.add-state', loads: true, verify: 'revealed', label: 'Add Vehicle or Trailer' }];
  const plan = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions }).filter((s) => s.kind === 'action');
  let report = await h.kit.fill(plan, { maxRounds: 6 });
  assert.equal(clicks, 1);
  assert.deepEqual(plain(report.actions.map((a) => a.id)), ['addVehicle']);
  assert.deepEqual(plain(report.noData), []);
  // A "+" whose view never comes: clicked once, then the agent's.
  h.document.body.children.splice(0);
  const row2 = new FakeNode('li', { className: 'add-state' });
  const icon2 = new FakeNode('span', { attrs: { 'data-testid': 'addIcon', tabindex: '0' } });
  row2.append(icon2);
  h.document.body.append(row2);
  clicks = 0;
  icon2.onclick = () => { clicks += 1; };
  report = await h.kit.fill(plan, { maxRounds: 6, loadResultMs: 1500 });
  assert.equal(clicks, 1);
  assert.deepEqual(plain(report.noData.map((x) => [x.label, x.note])), [['Add Vehicle or Trailer', 'Clicked once, but the page never showed what it opens: check the page, do it yourself if it isn\'t there, then fill again.']]);
});

// FL live run 4, 2026-10-21 (W43-13): Add Driver was clicked 2 s after the list showed, while GEICO
// still drew it, and its spinner stayed until the agent reloaded. A helper that loads a view waits
// for a page quiet for a second.
test('a helper that loads a view is clicked only once the page has been quiet for a second', async () => {
  const h = harness({ pathname: '/quote' });
  const row = new FakeNode('li', { className: 'add-state' });
  const icon = new FakeNode('span', { attrs: { 'data-testid': 'addIcon', tabindex: '0' } });
  row.append(icon);
  h.document.body.append(row);
  const observers = new Set();
  h.context.MutationObserver = class {
    constructor(fn) { this.fn = fn; }
    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  };
  // GEICO still drawing the list: a change every 300 ms for 1.5 s.
  let lastDraw = clock.Date.now(), clickedAt = null;
  const draw = (n) => { h.document.body.append(new FakeNode('span')); lastDraw = clock.Date.now(); for (const o of observers) o.fn([]); if (n > 1) setTimeout(() => draw(n - 1), 300); };
  setTimeout(() => draw(5), 300);
  icon.onclick = () => {
    clickedAt = clock.Date.now();
    setTimeout(() => h.document.body.append(makeInput({ id: 'chooser', ariaLabel: 'What would the customer like to add?' })), 200);
  };
  const actions = [{ id: 'addVehicle', token: 'addIcon', within: 'li.add-state', loads: true, verify: 'revealed' }];
  const plan = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions }).filter((s) => s.kind === 'action');
  await h.kit.fill(plan, { maxRounds: 6 });
  assert.ok(clickedAt != null, 'clicked');
  assert.ok(clickedAt - lastDraw >= 1000, `clicked ${clickedAt - lastDraw} ms after the page's last change`);

  // One that isn't due (it waits on an answer the agent gives) waits for no quiet page: the fill
  // ends at once, never held for the second (or stopped as still loading on a busy page).
  const g = harness({ pathname: '/quote' });
  const row2 = new FakeNode('li', { className: 'add-state' });
  row2.append(new FakeNode('span', { attrs: { 'data-testid': 'addIcon', tabindex: '0' } }));
  g.document.body.append(row2);
  const waiting = [{ ...actions[0], after: ['geico.qGiveVehicleOrTrailer'] }];
  const plan2 = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions: waiting }).filter((s) => s.kind === 'action');
  const start = clock.Date.now();
  const report = await g.kit.fill(plan2, { maxRounds: 6 });
  assert.equal(report.halted, false, report.reason);
  assert.ok(clock.Date.now() - start < 1000, `the fill took ${clock.Date.now() - start} ms`);
});

test('a one-address unit list: how many units it lists and which of them it shows, within the list only', () => {
  const h = harness({ pathname: '/quote' });
  const list = new FakeNode('ul', { id: 'summaryPage-AddCommercialVehicle' });
  list.append(new FakeNode('li'), new FakeNode('li'), new FakeNode('li', { className: 'add-state' }));
  list.innerText = 'Delivery Van\n1FTBR3X80MKA12345\n2019 RAM 1500\nBox/Straight Truck\n2021 RAM 2500\nAdd Vehicle or Trailer';
  h.document.body.append(list);
  // A VIN elsewhere on the page (the summary panel) isn't the list's.
  h.document.body.innerText = `${list.innerText}\n1FTBR3X80MKA12399`;
  assert.deepEqual(plain(h.kit.unitList('#summaryPage-AddCommercialVehicle', ['1FTBR3X80MKA12345', '1FTBR3X80MKA12399', '', ['Casey', 'Example']])),
    { rows: 2, shown: [true, false, false, false] });
  assert.equal(h.kit.unitList('#summaryPage-AddDriver', []), null, 'not on screen');
  list._visible = false;
  assert.equal(h.kit.unitList('#summaryPage-AddCommercialVehicle', []), null);
});

// FL live run 6, 2026-10-21: GEICO drew the vehicle list, which has no question, seconds after the
// Next that saved a vehicle, and nothing told the panel. The lists the panel read here, on screen
// now with their rows, for the recorder's every poll: selectors and counts only.
test('the unit lists on screen now: those the panel read here, with their rows', () => {
  const h = harness({ pathname: '/quote' });
  const list = new FakeNode('ul', { id: 'summaryPage-AddCommercialVehicle' });
  list.append(new FakeNode('li'), new FakeNode('li', { className: 'add-state' }));
  h.document.body.append(list);
  assert.equal(h.kit.unitListsNow(), '', 'none read yet');
  h.kit.unitList('#summaryPage-AddCommercialVehicle', []);
  h.kit.unitList('#summaryPage-AddDriver', []);
  assert.equal(h.kit.unitListsNow(), '#summaryPage-AddCommercialVehicle:1');
  list.append(new FakeNode('li'));
  assert.equal(h.kit.unitListsNow(), '#summaryPage-AddCommercialVehicle:2', 'a row more');
  list._visible = false;
  assert.equal(h.kit.unitListsNow(), '', 'gone');
});

// Review of PR #282: a list unitList reads inside an open shadow root is one the recorder sees too.
test('the unit lists on screen now include one drawn in an open shadow root', () => {
  const h = harness({ pathname: '/quote' });
  const list = new FakeNode('ul', { id: 'summaryPage-AddDriver' });
  list.append(new FakeNode('li'), new FakeNode('li'));
  const host = new FakeNode('gds-list');
  host.attachShadow({ mode: 'open' });
  host.shadowRoot.append(list);
  h.document.body.append(host);
  assert.equal(h.kit.unitList('#summaryPage-AddDriver', []).rows, 2);
  assert.equal(h.kit.unitListsNow(), '#summaryPage-AddDriver:2');
});

test('a unit added but never entered is said on its list, not on the unit\'s own form drawn at the same address', async () => {
  const unfinished = 'The "+" was clicked for vehicle 2, but no form was filled for it';
  const actions = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions: [
    { id: 'addVehicle', token: 'addIcon', within: 'li.add-state', scope: 'vehicle', doneWhen: (r, a) => [`vehicleEntered:${a.vehicles}`], unfinished },
  ] }, { vehicles: 1 }).filter((s) => s.kind === 'action');
  const run = async ({ list, entered = false, disabled = false }) => {
    const h = harness({ pathname: '/quote' });
    if (list) {
      const row = new FakeNode('li', { className: 'add-state' });
      row.append(new FakeNode('span', { attrs: { 'data-testid': 'addIcon', tabindex: '0', ...(disabled ? { 'aria-disabled': 'true' } : {}) } }));
      h.document.body.append(row);
    }
    const report = await h.kit.fill(actions, { maxRounds: 3, doneActions: ['addVehicle:1', ...(entered ? ['vehicleEntered:1'] : [])] });
    return report.noData.map((x) => x.note);
  };
  assert.deepEqual(plain(await run({ list: true })), [unfinished]);
  assert.deepEqual(plain(await run({ list: false })), [], 'the form, not the list');
  assert.deepEqual(plain(await run({ list: true, entered: true })), []);
  // GEICO greys the "+" out (its unit cap): still the list, still said.
  assert.deepEqual(plain(await run({ list: true, disabled: true })), [unfinished]);
});

test('GEICO spinners keep the page busy while they show', () => {
  for (const id of ['page-load', 'extendedWaiting']) {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    const loader = new FakeNode('div', { id, className: 'loader-container section-loader--show' });
    h.document.body.append(loader);
    assert.equal(h.kit.busy(), true, id);
    // Idle, GEICO leaves it in the page with display:none.
    loader._visible = false;
    assert.equal(h.kit.busy(), false, id);
  }
});

test("GEICO's premium summary and its stale-rates wording are recognized", async () => {
  const good = premiumHarness({ recalcResult: 'Quote\n\n$1,000.00\n\nDue Today\n\n$1,000.00\n\nTotal' });
  good.h.document.body.innerText = 'Quote\n\n$ --.--\n\nDue Today\n\n$ --.--\n\nTotal';
  await good.h.kit.fill(coverageActionPlan(), { maxRounds: 4 });
  assert.equal(good.recalc._clicked, true, '"$ --.--" in place of the amounts is out of date');
  assert.equal(good.bill._clicked, true, '"Quote $… Due Today $… Total" is a current premium');
  const notice = premiumHarness({ recalcResult: 'Please Recalculate Due To Coverage Change\nQuote\n$1,000.00\nDue Today\n$1,000.00\nTotal' });
  notice.h.document.body.innerText = 'Please Recalculate Due To Coverage Change';
  await notice.h.kit.fill(coverageActionPlan(), { maxRounds: 4 });
  assert.equal(notice.recalc._clicked, true);
  assert.equal(notice.bill._clicked, undefined, 'amounts under the recalculate notice are not current');
});

// W43-31 (TNI, 2026-10-21): GEICO's Recalculate is the fill's again, after FL live run 6, where GEICO
// drew its own coverage choices back after each Recalculate the fill clicked at once. It is clicked
// once a quote, on a page quiet for 2 s; after the redraw every answer is checked: the fill's put
// back once, the agent's left, each red, and Print waits for the agent's own Recalculate.
const RATED = 'Quote\n$1,000.00\nDue Today\n$1,000.00\nTotal';
const STALE = 'Please Recalculate Due To Coverage Change\nQuote\n$ --.--\nDue Today\n$ --.--\nTotal';
// GEICO draws its pay plans only once it has rated the quote (the Recalculate's `ratedBy`).
function rate(h) {
  h.document.body.innerText = RATED;
  h.document.body.append(gdsRadios('GivePayPlanV2', 52525, null, [['GEICO_PP_1Pay', 'Pay In Full']], { checked: 0 }).group);
}
function recalcPage({ redraw = () => {}, rows = [], plans = true } = {}) {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  const row = (suffix, options, value) => new SelectNode(options, { id: `Id_${randomUUID()}_${suffix === 'COMP' ? 11111 : suffix === 'COLL' ? 11112 : 11113}_${suffix}`, value });
  const comp = row('COMP', ['$500 deductible', '$1,000 deductible'], '$1,000 deductible');
  const coll = row('COLL', ['$500 deductible', '$1,000 deductible'], '$1,000 deductible');
  const ers = row('ERS', ['I decline this coverage', 'I accept this coverage'], 'I accept this coverage');
  h.document.body.append(comp, coll, ers);
  h.document.body.innerText = STALE;
  const recalc = addButton(h, 'Recalculate');
  const more = addButton(h, 'View More Payment Plans');
  const page = { h, comp, coll, ers, recalc, more, recalcs: 0, clickedAt: null };
  recalc.onclick = () => { page.recalcs++; page.clickedAt = clock.Date.now(); if (plans) rate(h); else h.document.body.innerText = RATED; redraw(page); };
  const showMorePlans = (doc) => {
    const group = doc.querySelector('gds-radio-button-group[id^="Id_GivePayPlanV2_"]');
    if (group) group.append(new FakeNode('gds-radio-button', { attrs: { value: 'GEICO_PP_11Pay' } }));
  };
  more.onclick = () => { more._clicked = (more._clicked ?? 0) + 1; showMorePlans(h.document); };
  const rules = ['COMP', 'COLL', 'ERS', ...rows].map((suffix) => ({ q: suffix, selector: `[id$="_${suffix}"]`, steps: ['Quote & Coverages'], name: suffix, kind: 'choice', source: 'standard',
    value: () => (suffix === 'ERS' ? 'I accept this coverage' : suffix === 'FT' ? 'Not Included' : '$1,000 deductible') }));
  page.plan = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules, actions: geico.actions.filter((a) => ['recalculate', 'morePayPlans'].includes(a.id)) });
  return page;
}

test('GEICO\'s Recalculate: once nothing is left, on a page quiet for 2 s, then every answer is checked (W43-31)', async () => {
  // GEICO puts back its own choice for the fill's comprehensive and the agent's road service.
  const p = recalcPage({ redraw: ({ comp, ers }) => { comp.value = '$500 deductible'; ers.value = 'I decline this coverage'; } });
  const observers = new Set();
  p.h.context.MutationObserver = class {
    constructor(fn) { this.fn = fn; }
    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  };
  // GEICO still saving the last answers: a change every 300 ms for 1.5 s.
  let lastDraw = clock.Date.now();
  const draw = (n) => { p.h.document.body.append(new FakeNode('span')); lastDraw = clock.Date.now(); for (const o of observers) o.fn([]); if (n > 1) setTimeout(() => draw(n - 1), 300); };
  setTimeout(() => draw(5), 300);
  const report = await p.h.kit.fill(p.plan, { skip: ['cov:ERS#1'], maxRounds: 12 });
  assert.equal(p.recalcs, 1);
  assert.ok(p.clickedAt - lastDraw >= 2000, `clicked ${p.clickedAt - lastDraw} ms after the page's last change`);
  // The fill's comprehensive put back, the agent's road service left as GEICO drew it; both red.
  assert.deepEqual([p.comp.value, p.coll.value, p.ers.value], ['$1,000 deductible', '$1,000 deductible', 'I decline this coverage']);
  assert.deepEqual(plain(report.failed.map((x) => x.key)), ['cov:COMP#1', 'cov:ERS#1', null]);
  assert.match(report.failed[0].reason, /changed this answer when it recalculated \(to "\$500 deductible"\), and the fill put it back: click Recalculate yourself/);
  assert.match(report.failed[1].reason, /changed your answer when it recalculated \(it was "I accept this coverage"\)/);
  assert.match(report.failed[2].reason, /changed 2 answers when it recalculated .* the fill clicks it once a quote/);
  // Clicked once, kept clicked (the panel's done helpers); View More Payment Plans waits for the agent.
  assert.deepEqual(plain(report.actions.map((x) => x.id)), ['recalculate']);
  assert.ok(!report.invalidatedActions.includes('recalculate'));
  assert.equal(p.more._clicked, undefined);
  // The next fill, the premium out of date again: never clicked again.
  p.h.document.body.innerText = STALE;
  const again = await p.h.kit.fill(p.plan, { skip: ['cov:ERS#1'], doneActions: ['recalculate'], maxRounds: 6 });
  assert.equal(p.recalcs, 1);
  assert.deepEqual(plain(again.actions.map((x) => x.id)), []);
});

test('GEICO\'s Recalculate: answers kept, the fill goes on; never clicked again after a later answer; its premium not shown, the agent\'s (W43-31)', async () => {
  const kept = recalcPage();
  const report = await kept.h.kit.fill(kept.plan, { maxRounds: 12 });
  assert.deepEqual([kept.recalcs, kept.more._clicked], [1, 1]);
  assert.deepEqual(plain(report.failed), []);
  assert.deepEqual(plain(report.actions.map((x) => x.id)), ['recalculate', 'morePayPlans']);
  // An answer after it (a fire and theft row drawn as View More Payment Plans opens, the premium out
  // of date again): answered, and Recalculate not due again in this fill.
  const later = recalcPage({ rows: ['FT'] });
  const ft = new SelectNode(['', 'Not Included', '$500 deductible'], { id: `Id_${randomUUID()}_11114_FT`, value: '' });
  later.more.onclick = () => {
    later.more._clicked = 1;
    later.h.document.querySelector('gds-radio-button-group[id^="Id_GivePayPlanV2_"]')?.append(new FakeNode('gds-radio-button', { attrs: { value: 'GEICO_PP_11Pay' } }));
    later.h.document.body.append(ft);
    later.h.document.body.innerText = STALE;
  };
  const after = await later.h.kit.fill(later.plan, { maxRounds: 12 });
  assert.deepEqual(plain(after.filled.map((x) => x.key)), ['cov:FT#1']);
  assert.equal(later.recalcs, 1);
  assert.ok(!after.invalidatedActions.includes('recalculate'));
  // GEICO never shows a current premium: one red item, and not clicked again.
  const unrated = recalcPage({ redraw: ({ h }) => { h.document.body.innerText = STALE; } });
  const stale = await unrated.h.kit.fill(unrated.plan, { maxRounds: 12 });
  assert.equal(unrated.recalcs, 1);
  assert.deepEqual(plain(stale.failed.map((x) => [x.key, x.label])), [[null, 'Recalculate']]);
  assert.match(stale.failed[0].reason, /no current premium/);
  assert.deepEqual(plain(stale.actions.map((x) => x.id)), ['recalculate']);
  // 2026-10-26 (NTL, TX): the stale-rates notice gone and a total shown, but GEICO drew no pay plans
  // (nor coverage premiums) until the agent recalculated. Not rated: one red item, and View More
  // Payment Plans not clicked.
  const noPlans = recalcPage({ plans: false });
  const unplanned = await noPlans.h.kit.fill(noPlans.plan, { maxRounds: 12 });
  assert.equal(noPlans.recalcs, 1);
  assert.deepEqual(plain(unplanned.failed.map((x) => [x.key, x.label])), [[null, 'Recalculate']]);
  assert.match(unplanned.failed[0].reason, /click Recalculate yourself/);
  assert.equal(noPlans.more._clicked, undefined);
  // Something left for the agent: not clicked at all.
  const open = recalcPage();
  open.comp.value = '';
  const waiting = await open.h.kit.fill(open.plan.map((s) => (s.q === 'COMP' ? { ...s, value: null, note: 'Pick it yourself.' } : s)), { maxRounds: 6 });
  assert.equal(open.recalcs, 0);
  assert.ok(waiting.blocked.some((x) => x.id === 'recalculate' && /nothing left for you/.test(x.why)));
});

// Review of #140: GEICO drew its own values 9 to 14 s after the fill's Recalculate (FL run 6), later
// than the first check. The answers are watched until 15 s after the click before View More Payment
// Plans; a change then is put back and red, as one at once. And only the changed answer leaves the
// filled list: another field with its key keeps its entry.
test('GEICO\'s Recalculate: a redraw seconds later is caught before View More; only the changed answer\'s entry goes (review of #140)', async () => {
  const late = recalcPage({ redraw: ({ comp }) => { setTimeout(() => { comp.value = '$500 deductible'; }, 9000); } });
  const report = await late.h.kit.fill(late.plan, { maxRounds: 12 });
  assert.equal(late.recalcs, 1);
  assert.equal(late.comp.value, '$1,000 deductible', 'put back');
  assert.deepEqual(plain(report.failed.map((x) => x.key)), ['cov:COMP#1', null]);
  assert.match(report.failed[0].reason, /changed this answer when it recalculated \(to "\$500 deductible"\), and the fill put it back/);
  assert.equal(late.more._clicked, undefined, 'View More Payment Plans waits for the agent');
  assert.deepEqual(plain([...report.filled, ...report.kept].map((x) => x.key)).sort(), ['cov:COLL#1', 'cov:ERS#1']);
  // Nothing changes: View More Payment Plans once the watch is over, not before.
  const quietPage = recalcPage();
  let moreAt = null;
  quietPage.more.onclick = () => { quietPage.more._clicked = 1; moreAt = clock.Date.now(); };
  await quietPage.h.kit.fill(quietPage.plan, { maxRounds: 12 });
  assert.equal(quietPage.more._clicked, 1);
  assert.ok(moreAt - quietPage.clickedAt >= 15000, `View More clicked ${moreAt - quietPage.clickedAt} ms after Recalculate`);
  // Two boxes with one field key (ref:GiveFoo), each its own step: GEICO changes the second; the
  // first stays filled.
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  const first = new SelectNode(['A', 'B'], { id: 'Id_GiveFoo_11', value: '' });
  const second = new SelectNode(['A', 'B'], { id: 'Id_GiveFoo_22', value: '' });
  h.document.body.append(first, second);
  h.document.body.innerText = STALE;
  const recalc = addButton(h, 'Recalculate');
  recalc.onclick = () => { rate(h); second.value = 'B'; };
  const rules = [['first', '#Id_GiveFoo_11'], ['second', '#Id_GiveFoo_22']].map(([name, selector]) => ({ q: name, selector, steps: ['Quote & Coverages'], name, kind: 'choice', source: 'standard', value: () => 'A' }));
  const plan = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules, actions: geico.actions.filter((a) => a.id === 'recalculate') });
  const shared = await h.kit.fill(plan, { maxRounds: 12 });
  assert.deepEqual(plain(shared.filled.map((x) => [x.key, x.name])), [['ref:GiveFoo', 'first']]);
  assert.deepEqual(plain(shared.failed.map((x) => [x.key, x.name])), [['ref:GiveFoo', 'second'], [null, 'recalculate']]);
});

// FL live run, 2026-10-28 (TNI): the fill set GEICO's coverages and clicked Recalculate, View More
// Payment Plans and Print Quote Proposal without opening Motor Truck General Liability, a card that
// opens only by its chevron; the agent opened it and answered its questions. With GL on the intake,
// the card is opened first, its questions get TNI's answers and the intake's limit, and Recalculate
// waits for them; a card the agent opened already isn't clicked (its chevron would close it).
function glCardPage({ expanded = false } = {}) {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  const card = new FakeNode('li', { id: 'Id_MotorTruckGeneralLiabilityEligibilityComboActivityData_33590', className: `expandable-form${expanded ? ' expanded' : ''}` });
  const icon = new FakeNode('span', { className: 'expandable-form-control', attrs: { 'data-testid': 'editIcon', tabindex: '0' } });
  card.append(new FakeNode('p', { className: 'h4', textContent: 'Motor Truck General Liability' }), icon);
  h.document.body.append(card);
  h.document.body.innerText = STALE;
  const recalc = addButton(h, 'Recalculate');
  const page = { h, card, icon, order: [], radios: {}, limit: null };
  const QUESTIONS = [['GiveMotorTruckGeneralLiabilityCoverageRequired', 'Does the customer need Motor Truck General Liability?'],
    ['GiveIncomeOnlyFromTruckingOperation', 'Does all of the customer\'s income come from their for-hire trucking operations?'],
    ['GiveOperateFromWarehouseOrOtherAccessiblePremises', 'Does the customer operate a warehouse, facility, or other premises that their customers have access to?'],
    ['GiveInvolvedInAnySetupOrInstallation', 'Does the customer\'s business do any setup or installation?'],
    ['GiveOperateOrInvolvedInAnyWayForOilGasProduction', 'Is the customer involved in any operations related to oil and gas production or fracking processes, including transportation of materials to and from production locations?']];
  const open = () => {
    // GEICO's own No on "need it" (its pre-selection), the four follow-ups unanswered, and the limit.
    QUESTIONS.forEach(([stem, question], i) => {
      const r = gdsRadios(stem, 57395 + i, question, [['Yes', 'Yes'], ['No', 'No']], { checked: i === 0 ? 1 : null });
      page.radios[stem] = r;
      card.append(r.group);
    });
    const id = `Id_${randomUUID()}_56864`;
    // Its words beside it (GEICO's label is in gds-label-legend's shadow root; here an aria-label).
    const field = new FakeNode('div', { className: 'form-field' });
    const legend = new FakeNode('gds-label-legend', { attrs: { element: 'label', for: id } });
    legend.append(new FakeNode('span', { textContent: 'Motor Truck General Liability' }));
    page.limit = new SelectNode([{ text: 'Please Select', value: '' }, '$1,000,000/$1,000,000 aggregate', '$1,000,000/$2,000,000 aggregate'], { id, ariaLabel: 'Motor Truck General Liability' });
    field.append(legend, page.limit);
    card.append(field);
  };
  if (expanded) open();
  icon.onclick = () => { page.order.push('chevron'); card.className = 'expandable-form expanded'; open(); };
  recalc.onclick = () => { page.order.push('recalculate'); rate(h); };
  const record = { ...geicoRecord(), operations: { businessClass: 'Freight Hauler' }, coverage: { gl: true, glLimit: '$1M/$2M' } };
  page.plan = buildPlan(record, geico, {}).filter((s) => (s.kind === 'action' ? ['openGl', 'recalculate'].includes(s.action)
    : s.steps?.includes('Quote & Coverages') && /^(GL: |Motor truck general liability)/.test(s.name)));
  return page;
}

test('GEICO Quote & Coverages: Motor Truck General Liability opened and answered before Recalculate (FL, 2026-10-28)', async () => {
  const p = glCardPage();
  const report = await p.h.kit.fill(p.plan, { maxRounds: 20, replaceChoices: true });
  assert.deepEqual(p.order, ['chevron', 'recalculate'], 'the card first, once; Recalculate after its answers');
  assert.deepEqual(plain(report.actions.map((x) => x.id)), ['openGl', 'recalculate']);
  const answer = (stem) => p.radios[stem].hosts.find((x) => x.hasAttribute('checked'))?.getAttribute('value') ?? null;
  assert.deepEqual(['GiveMotorTruckGeneralLiabilityCoverageRequired', 'GiveIncomeOnlyFromTruckingOperation', 'GiveOperateFromWarehouseOrOtherAccessiblePremises',
    'GiveInvolvedInAnySetupOrInstallation', 'GiveOperateOrInvolvedInAnyWayForOilGasProduction'].map(answer), ['Yes', 'Yes', 'No', 'No', 'No']);
  assert.equal(p.limit.value, '$1,000,000/$2,000,000 aggregate');
  assert.deepEqual(plain(report.noData), []);
  // Opened by the agent already: not clicked again (it would close), and Recalculate still follows.
  const open = glCardPage({ expanded: true });
  const again = await open.h.kit.fill(open.plan, { maxRounds: 20, replaceChoices: true });
  assert.deepEqual(open.order, ['recalculate']);
  assert.equal(open.limit.value, '$1,000,000/$2,000,000 aggregate');
  assert.ok(!again.actions.some((x) => x.id === 'openGl' && !x.alreadyShown));
});

test('GEICO Quote & Coverages: Recalculate waits for the GL limit the agent must choose, and says so', async () => {
  const p = glCardPage();
  p.plan = buildPlan({ ...geicoRecord(), operations: { businessClass: 'Freight Hauler' }, coverage: { gl: true, glLimit: '$2M/$4M' } }, geico, {}).filter((s) => (s.kind === 'action' ? ['openGl', 'recalculate'].includes(s.action)
    : s.steps?.includes('Quote & Coverages') && /^(GL: |Motor truck general liability)/.test(s.name)));
  const report = await p.h.kit.fill(p.plan, { maxRounds: 20, replaceChoices: true });
  assert.deepEqual(p.order, ['chevron']);
  assert.ok(report.noData.some((x) => /\$2M\/\$4M"? general liability limit, which GEICO doesn't list/.test(x.note)), JSON.stringify(plain(report.noData)));
  assert.ok(report.blocked.some((b) => b.id === 'recalculate' && /geico\.qGeneralLiabilityLimit/.test(b.why)), JSON.stringify(plain(report.blocked)));
});

// 2026-10-22, 5 automatic fills of 5: GEICO rated the fill's Recalculate 13 to 19 s after the click,
// its loader up only 3 s in, and drew its own liability, UM, road service and cargo. The fill had
// already failed the click as unrated, so nothing was put back. Its premium is waited for, and the
// redraw is checked.
test('GEICO\'s Recalculate rated 18 s after the click, nothing busy for 3 s: its premium is waited for, and what GEICO changed is put back (2026-10-22)', async () => {
  const slow = recalcPage({ redraw: ({ h, comp }) => {
    h.document.body.innerText = STALE;
    const loader = new FakeNode('div', { id: 'page-load', className: 'loader-container' });
    setTimeout(() => h.document.body.append(loader), 3000);
    setTimeout(() => { loader._visible = false; rate(h); comp.value = '$500 deductible'; }, 18000);
  } });
  const report = await slow.h.kit.fill(slow.plan, { maxRounds: 12 });
  assert.equal(slow.recalcs, 1);
  assert.equal(slow.comp.value, '$1,000 deductible', 'put back');
  assert.deepEqual(plain(report.failed.map((x) => x.key)), ['cov:COMP#1', null]);
  assert.match(report.failed[0].reason, /changed this answer when it recalculated \(to "\$500 deductible"\), and the fill put it back/);
  assert.match(report.failed[1].reason, /changed an answer when it recalculated/);
  assert.equal(slow.more._clicked, undefined, 'View More Payment Plans waits for the agent');
});

// Audit 2026-11-07 (LIVE-05): Stop during GEICO's redraw after the premium showed (the `rated` wait,
// up to a minute on a page that stays busy) ends it too (the maintainer, 2026-11-07): nothing is put
// back, nothing more is clicked.
test('GEICO\'s Recalculate: Stop while the page redraws after its premium ends the wait at once, nothing put back', async () => {
  let stoppedAt = null;
  const p = recalcPage({ redraw: ({ h, comp }) => {
    comp.value = '$500 deductible';
    // GEICO's loader, a second in, never going: the wait after the premium would last its minute.
    setTimeout(() => h.document.body.append(new FakeNode('div', { id: 'page-load', className: 'loader-container' })), 1000);
    setTimeout(() => { stoppedAt = clock.Date.now(); h.kit.stop(); }, 3000);
  } });
  p.h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
  const said = [];
  const seen = new Set();
  p.h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
  const report = await p.h.kit.fill(p.plan, { maxRounds: 12, trace: true });
  const after = clock.Date.now() - stoppedAt;
  assert.ok(stoppedAt != null && after <= 100, `the fill ended ${after} ms after Stop`);
  assert.equal(p.recalcs, 1);
  assert.deepEqual(plain(said.filter((x) => x.what === 'wait' && x.why === 'rated').map((x) => x.ended)), ['stopped']);
  assert.equal(report.halted, true);
  assert.match(report.reason, /You stopped the fill/);
  assert.equal(p.comp.value, '$500 deductible', 'nothing put back after Stop');
  assert.equal(p.more._clicked, undefined, 'nothing more clicked');
});

test('GEICO\'s Recalculate: Stop while the fill puts GEICO\'s changes back ends the put-back after the answer going in', async () => {
  const p = recalcPage({ redraw: ({ comp, coll }) => { comp.value = '$500 deductible'; coll.value = '$500 deductible'; } });
  // The agent stops as the first answer goes back in.
  p.comp.addEventListener('change', () => p.h.kit.stop());
  const report = await p.h.kit.fill(p.plan, { maxRounds: 12 });
  assert.equal(p.recalcs, 1);
  assert.deepEqual([p.comp.value, p.coll.value], ['$1,000 deductible', '$500 deductible'], 'the second is not put back after Stop');
  assert.equal(report.halted, true);
  assert.match(report.reason, /You stopped the fill/);
  assert.equal(p.more._clicked, undefined);
});

// W43-41 (FL, 2026-10-22): after the fill's Recalculate, the liability limit, UM, road service and
// cargo were marked red as changed by GEICO and put back, while the agent saw the right values the
// whole time. The answers were read 250 ms after the premium showed. GEICO's own requests could
// still be running, and a value drawn a moment later by itself counted as a change.
test('GEICO\'s Recalculate: a value the page draws back by itself, once its requests are done, isn\'t a change (W43-41)', async () => {
  const run = async ({ backAfter, request = null }) => {
    const p = recalcPage({ redraw: ({ comp }) => {
      comp.value = '$500 deductible';
      setTimeout(() => { comp.value = '$1,000 deductible'; }, backAfter);
    } });
    const t0 = clock.Date.now();
    let observer = null;
    p.h.context.performance = { now: () => clock.Date.now() - t0 };
    p.h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} };
    const applied = [];
    p.comp.addEventListener('change', () => applied.push(p.comp.value));
    // GEICO's request for the value, finishing just before it is drawn.
    if (request != null) p.recalc.onclick = ((click) => () => { click(); setTimeout(() => observer?.fn({ getEntries: () => [{ initiatorType: 'xmlhttprequest', name: 'https://synthetic.example/api/lookup/coverage', responseEnd: clock.Date.now() - t0 }] }), request); })(p.recalc.onclick);
    const report = await p.h.kit.fill(p.plan, { maxRounds: 12 });
    return { failed: plain(report.failed.map((x) => x.key)), applied, comp: p.comp.value, more: p.more._clicked ?? 0, recalcs: p.recalcs };
  };
  // Drawn back 1.5 s after the premium showed: no red, nothing put back, View More Payment Plans next.
  assert.deepEqual(await run({ backAfter: 1500 }), { failed: [], applied: [], comp: '$1,000 deductible', more: 1, recalcs: 1 });
  // Drawn back 3 s in, just after GEICO's request finished: the same.
  assert.deepEqual(await run({ backAfter: 3000, request: 2900 }), { failed: [], applied: [], comp: '$1,000 deductible', more: 1, recalcs: 1 });
  // Still GEICO's value once the page is quiet: a change, put back and red, as before.
  const kept = await run({ backAfter: 60000 });
  assert.deepEqual(kept.failed, ['cov:COMP#1', null]);
  assert.deepEqual(kept.applied, ['$1,000 deductible']);
});

// The same runs: GEICO sends each coverage change to its server half a second after it is picked,
// and draws nothing meanwhile. The agent's own Recalculates were rated in about 2 s and kept every
// answer. Recalculate waits until none of the page's own requests has finished for 2 s, for 30 s at most.
test('GEICO\'s Recalculate waits until the page\'s own requests stop finishing, for 30 s at most (2026-10-22)', async () => {
  const run = async ({ own = 0, every = 1000, other = false, stopAfter = null }) => {
    const p = recalcPage();
    let observer = null;
    const t0 = clock.Date.now();
    p.h.context.performance = { now: () => clock.Date.now() - t0 };
    p.h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} };
    const finished = (name) => observer?.fn({ getEntries: () => [{ initiatorType: 'xmlhttprequest', name, responseEnd: clock.Date.now() - t0 }] });
    let lastOwn = null;
    let done = false;
    const tick = (n) => {
      if (p.recalcs || done) return;
      if (n < own) { finished('https://synthetic.example/api/lookup/coverage'); lastOwn = clock.Date.now(); }
      if (other) finished('https://analytics.example/collect');
      if (n < own || other) setTimeout(() => tick(n + 1), every);
    };
    setTimeout(() => tick(0), 100);
    if (stopAfter) setTimeout(() => p.h.kit.stop(), stopAfter);
    const report = await p.h.kit.fill(p.plan, { maxRounds: 12 });
    done = true;
    return { recalcs: p.recalcs, sinceLast: lastOwn == null ? null : p.clickedAt - lastOwn, sinceStart: p.clickedAt - t0, ended: clock.Date.now() - t0, halted: report.halted };
  };
  // GEICO's server working through ten changes, one a second: clicked 2 s after the last.
  const queued = await run({ own: 10 });
  assert.equal(queued.recalcs, 1);
  assert.ok(queued.sinceLast >= 2000 && queued.sinceLast < 3000, `clicked ${queued.sinceLast} ms after the last request finished`);
  // Another site's requests (analytics) hold nothing.
  const others = await run({ other: true, every: 500 });
  assert.ok(others.sinceStart < 5000, `clicked ${others.sinceStart} ms in`);
  // The page's own, never ending: clicked once the wait has lasted 30 s.
  const endless = await run({ own: Infinity });
  assert.equal(endless.recalcs, 1);
  assert.ok(endless.sinceStart >= 30000 && endless.sinceStart < 35000, `clicked ${endless.sinceStart} ms in`);
  // Stopped during the wait: nothing clicked, and the fill ends at once.
  const stopped = await run({ own: Infinity, stopAfter: 5000 });
  assert.deepEqual([stopped.recalcs, stopped.halted], [0, true]);
  assert.ok(stopped.ended < 6000, `ended ${stopped.ended} ms in`);
});

// GEICO live run, 2026-10-28 (3 vehicles, session 6231): on a slow page the Sprinter's comprehensive
// was reset while GEICO still worked on the collision answered before it, and the tries given at once
// were reset too. GEICO offers collision, rental and road service only once comprehensive is set, so
// each of them failed as well, the agent dismissed them, and the next fill recalculated and printed
// without the Sprinter's physical damage. An answer the page didn't keep is given again once the page
// and its own requests are quiet; one that never takes is one item for its vehicle, and what needs it
// waits behind it, Recalculate held.
function dependentCoverages({ busyUntil = 3000, never = false } = {}) {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  const t0 = clock.Date.now();
  let observer = null;
  h.context.performance = { now: () => clock.Date.now() - t0 };
  h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} };
  const finished = () => observer?.fn({ getEntries: () => [{ initiatorType: 'xmlhttprequest', name: 'https://synthetic.example/api/coverage', responseEnd: clock.Date.now() - t0 }] });
  // GEICO's server still saving the answers before (one request finishing every 500 ms).
  const tick = () => { if (clock.Date.now() - t0 < busyUntil) { finished(); setTimeout(tick, 500); } };
  setTimeout(tick, 100);
  const row = (suffix, options, value) => new SelectNode(options, { id: `Id_${randomUUID()}_2${suffix.length}${suffix.charCodeAt(0)}_${suffix}`, value });
  const offer = (sel, options) => { sel.options = options.map((o) => new OptionNode(o, o)); };
  const comp = row('COMP', ['Not Included', '$500 deductible', '$1,000 deductible'], 'Not Included');
  const coll = row('COLL', ['Not Included', 'Not Included'], 'Not Included');
  const rental = row('Rental', ['Not Included', 'Not Included'], 'Not Included');
  const ers = row('ERS', ['I decline this coverage'], 'I decline this coverage');
  const page = { h, comp, coll, rental, ers, picks: 0, recalcs: 0 };
  // GEICO offers collision once comprehensive is set, and rental and road service once collision is.
  const draw = () => {
    offer(coll, comp.value === 'Not Included' ? ['Not Included', 'Not Included'] : ['Not Included', '$500 deductible', '$1,000 deductible']);
    const both = comp.value !== 'Not Included' && coll.value !== 'Not Included';
    offer(rental, both ? ['Not Included', '$40 Per Day, $1,200 Max'] : ['Not Included', 'Not Included']);
    offer(ers, both ? ['I decline this coverage', 'I accept this coverage'] : ['I decline this coverage']);
  };
  // A comprehensive picked while the page is still busy (or always, `never`) is reset 100 ms later.
  comp.addEventListener('change', () => {
    page.picks++;
    if (never || clock.Date.now() - t0 < busyUntil) setTimeout(() => { comp.value = 'Not Included'; draw(); }, 100);
    else draw();
  });
  coll.addEventListener('change', draw);
  h.document.body.append(comp, coll, rental, ers);
  h.document.body.innerText = STALE;
  const recalc = addButton(h, 'Recalculate');
  recalc.onclick = () => { page.recalcs++; rate(h); };
  const rules = [
    { q: 'COMP', selector: '[id$="_COMP"]', name: 'Comprehensive', value: '$1,000 deductible' },
    { q: 'COLL', selector: '[id$="_COLL"]', name: 'Collision', value: '$1,000 deductible', needs: ['COMP'] },
    { q: 'Rental', selector: '[id$="_Rental"]', name: 'Rental reimbursement (TNI: $40 Per Day, $1,200 Max)', value: '$40 Per Day, $1,200 Max', needs: ['COMP', 'COLL'] },
    { q: 'ERS', selector: '[id$="_ERS"]', name: 'Emergency road service (TNI: accepted)', value: 'I accept this coverage', needs: ['COMP', 'COLL'] },
  ].map(({ value, ...r }) => ({ ...r, steps: ['Quote & Coverages'], kind: 'choice', source: 'standard', value: () => value }));
  page.plan = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules, actions: geico.actions.filter((a) => a.id === 'recalculate') });
  return page;
}

test('a coverage the page reset while busy is given again once the page and its requests are quiet, and what needs it follows (GEICO, 2026-10-28)', async () => {
  const p = dependentCoverages();
  const report = await p.h.kit.fill(p.plan, { maxRounds: 30, replaceChoices: true });
  assert.deepEqual([p.comp.value, p.coll.value, p.rental.value, p.ers.value], ['$1,000 deductible', '$1,000 deductible', '$40 Per Day, $1,200 Max', 'I accept this coverage']);
  assert.deepEqual(plain(report.failed), []);
  assert.deepEqual(plain(report.noData), []);
  assert.deepEqual(plain(report.filled.map((x) => x.key)), ['cov:COMP#1', 'cov:COLL#1', 'cov:Rental#1', 'cov:ERS#1']);
  // Picked once while GEICO was busy, then once it was quiet.
  assert.equal(p.picks, 2);
  assert.equal(p.recalcs, 1);
});

test('a coverage that never sticks is one needs-you item for its vehicle; what needs it isn\'t failed, and Recalculate waits (GEICO, 2026-10-28)', async () => {
  const p = dependentCoverages({ never: true });
  const report = await p.h.kit.fill(p.plan, { maxRounds: 30, replaceChoices: true });
  // Three tries, each once the page was quiet.
  assert.equal(p.picks, 3);
  assert.deepEqual(plain(report.failed), []);
  assert.deepEqual(plain(report.noData.map((x) => x.key)), ['cov:COMP#1']);
  assert.equal(report.noData[0].note, 'Comprehensive didn\'t stick on the page (tried 3 times, each once the page was quiet). This vehicle\'s collision, rental reimbursement and emergency road service depend on it, so the fill left them too. Set its comprehensive yourself, then fill again.');
  assert.deepEqual(plain(report.filled), []);
  assert.deepEqual([p.coll.value, p.rental.value, p.ers.value], ['Not Included', 'Not Included', 'I decline this coverage']);
  assert.equal(p.recalcs, 0);
  assert.ok(report.blocked.some((x) => x.id === 'recalculate' && /nothing left for you/.test(x.why)));
  // The agent marks it done (its field theirs): nothing behind it is failed or listed, and the page
  // goes on as before a dismissal.
  const next = await p.h.kit.fill(p.plan, { maxRounds: 30, replaceChoices: true, skip: ['cov:COMP#1'] });
  assert.deepEqual(plain(next.failed), []);
  assert.deepEqual(plain(next.noData), []);
  assert.equal(p.picks, 3);
  assert.equal(p.recalcs, 1);
});

// 2026-10-23 (every Recalculate trace, and the live recording): GEICO asks its server every 2.0 s,
// about 0.3 s each, the whole time a quote is open. Recalculate's 2 s without a request finishing
// came only when a beat ran a few ms late: clicked 18.3 s after the last answer. A request on that
// steady beat isn't waited for; the page's other requests are, and so is one between two beats at
// the beat's own address (a save).
test('GEICO\'s Recalculate doesn\'t wait out the page\'s steady 2 s beat, only its other requests (2026-10-23)', async () => {
  const run = async ({ saves = [] } = {}) => {
    const p = recalcPage();
    // The quote has been open 10 s when the fill starts (performance time 10000).
    const t0 = clock.Date.now() - 10000;
    const now = () => clock.Date.now() - t0;
    p.h.context.performance = { now };
    const entry = (path, start, end) => ({ initiatorType: 'xmlhttprequest', name: `https://synthetic.example${path}?t=${Math.round(start)}`, startTime: start, responseEnd: end });
    const BEAT = '/api/session/check';
    const past = [];
    let next = 1000;
    for (; next + 300 <= now(); next += 2003) past.push(entry(BEAT, next, next + 300));
    let observer = null;
    p.h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() { this.fn({ getEntries: () => past }); } };
    let done = false;
    const beat = (s) => setTimeout(() => { if (done || p.recalcs) return; observer?.fn({ getEntries: () => [entry(BEAT, s, s + 300)] }); beat(s + 2003); }, s + 300 - now());
    beat(next);
    const started = clock.Date.now();
    let lastSave = null;
    for (const { path, at } of saves) {
      setTimeout(() => { observer?.fn({ getEntries: () => [entry(path, now() - 200, now())] }); lastSave = clock.Date.now(); }, at);
    }
    const report = await p.h.kit.fill(p.plan, { maxRounds: 12 });
    done = true;
    return { recalcs: p.recalcs, sinceStart: p.clickedAt - started, sinceSave: lastSave == null ? null : p.clickedAt - lastSave, trace: plain(report.recalcTrace) };
  };
  // The beat alone: clicked once the page is quiet (2 s), not after 18 s or 30 s.
  const beat = await run();
  assert.equal(beat.recalcs, 1);
  assert.ok(beat.sinceStart >= 2000 && beat.sinceStart < 5000, `clicked ${beat.sinceStart} ms in`);
  // The trace marks the beat's requests, from the fourth on (three alike make the beat).
  assert.deepEqual(beat.trace.requests.map((r) => r[2] ?? 0), [0, 0, 1, 1, 1]);
  // Two coverage saves: clicked 2 s after the last, as before.
  const saves = await run({ saves: [{ path: '/api/coverage/save', at: 500 }, { path: '/api/coverage/save', at: 1500 }] });
  assert.ok(saves.sinceSave >= 2000 && saves.sinceSave < 3000, `clicked ${saves.sinceSave} ms after the last save`);
  // A request at the beat's own address between two beats still counts.
  const between = await run({ saves: [{ path: '/api/session/check', at: 1500 }] });
  assert.ok(between.sinceSave >= 2000 && between.sinceSave < 3000, `clicked ${between.sinceSave} ms after the request between beats`);
});

// W43-44 (TNI, 2026-10-22; W43-41 again on the build with its fix): after the fill's Recalculate,
// GEICO drew its own liability, UM, heavy-vehicle road service and cargo, though the request carried
// the fill's values; the agent's own Recalculate kept them. GEICO's button sets its own part of the
// request after an await, which its React applies in time only while an event is still being
// dispatched: the fill's, a script's click, went out without it (171 entries, the agent's 172). The
// kit asks the page's own world to press the buttons it presses (src/content/page-press.js takes a
// `rater-press`), and clicks itself only where nothing takes it. What the page did after the
// Recalculate is kept for the usage log (`recalcTrace`), with how it was pressed.
const PressEvent = class {
  constructor(type, init = {}) { Object.assign(this, { type, bubbles: !!init.bubbles, composed: !!init.composed, cancelable: !!init.cancelable, defaultPrevented: false, isTrusted: false }); }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
};
// The page's world for `els`: `taker` 'page' clicks 5 ms after a press and says so, 'late' clicks after
// its 1 s wait and says it was late, null takes nothing. Each click is noted with who made it.
function pressTaker(h, els, taker) {
  h.context.CustomEvent = PressEvent;
  const clicks = [];
  let byPage = false;
  for (const [name, el] of Object.entries(els)) {
    const click = el.click.bind(el);
    el.click = () => { clicks.push(`${name} by ${byPage ? 'page' : 'kit'}`); click(); };
    el.addEventListener('rater-press', (e) => {
      if (!taker) return;
      e.preventDefault();
      setTimeout(() => {
        byPage = true;
        try { el.click(); } finally { byPage = false; }
        el.dispatchEvent({ type: taker === 'late' ? 'rater-pressed-late' : 'rater-pressed', target: el });
      }, taker === 'late' ? 1000 : 5);
    });
  }
  return clicks;
}
test('GEICO\'s buttons are pressed from the page\'s own world where it takes the press, and its Recalculate is traced (W43-44)', async () => {
  const run = async ({ taker = 'page', redraw } = {}) => {
    const p = recalcPage({ redraw });
    p.comp.value = '';
    let observer = null;
    const t0 = clock.Date.now();
    p.h.context.performance = { now: () => clock.Date.now() - t0 };
    p.h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} };
    // One of the page's own requests, finished as the fill starts.
    setTimeout(() => observer?.fn({ getEntries: () => [{ initiatorType: 'xmlhttprequest', name: 'https://synthetic.example/api/lookup/coverage', startTime: 0, responseEnd: clock.Date.now() - t0 }] }), 100);
    const clicks = pressTaker(p.h, { recalc: p.recalc, more: p.more }, taker);
    const report = await p.h.kit.fill(p.plan, { maxRounds: 12 });
    return { p, report, clicks, trace: plain(report.recalcTrace) };
  };
  // Taken: the page's world clicks Recalculate and View More Payment Plans, the kit neither.
  const page = await run();
  assert.equal(page.p.recalcs, 1);
  assert.deepEqual(page.clicks, ['recalc by page', 'more by page']);
  assert.deepEqual(plain(page.report.actions.map((x) => x.id)), ['recalculate', 'morePayPlans']);
  assert.equal(page.trace.press, 'page');
  assert.ok(page.trace.requests.some(([start, end]) => start < 0 && end < 0), 'the page\'s request, before the click');
  // Its wait for the browser's event ran out: clicked there, and the trace says it was late.
  const late = await run({ taker: 'late' });
  assert.deepEqual([late.p.recalcs, late.clicks[0], late.trace.press], [1, 'recalc by page', 'late']);
  // Nothing takes it (no page script: another carrier, or a page the side panel didn't reach): the
  // kit clicks, once, as before.
  const kit = await run({ taker: null });
  assert.deepEqual([kit.p.recalcs, kit.clicks[0], kit.trace.press], [1, 'recalc by kit', 'kit']);
  // GEICO's own value drawn after the click: put back and red, as before; the trace says when the
  // premium showed and what the page showed.
  const drawn = await run({ redraw: ({ comp }) => { comp.value = '$500 deductible'; } });
  assert.deepEqual(plain(drawn.report.failed.map((x) => x.key)), ['cov:COMP#1', null]);
  const t = drawn.trace;
  assert.equal(t.action, 'recalculate');
  assert.ok(t.premiumMs >= 0 && t.ms >= t.premiumMs);
  const comp = t.answers.find((x) => x.key === 'cov:COMP#1');
  assert.deepEqual([comp.shown, comp.seen.map(([, v]) => v), comp.putBack, comp.agents], ['$1,000 deductible', ['$500 deductible', '$1,000 deductible'], true, false]);
  assert.ok(comp.seen[0][0] >= 0 && comp.seen[0][0] <= t.premiumMs + 600, `first seen ${comp.seen[0][0]} ms after the click`);
  // Nothing changed: every answer traced with no value after the click, nothing put back.
  assert.deepEqual(plain(page.report.failed), []);
  assert.ok(page.trace.answers.every((x) => !x.seen.length && !x.putBack));
});

// Continue too: pressed by the page's world where it takes the press.
test('Continue is pressed from the page\'s own world where it takes the press (W43-44)', async () => {
  for (const taker of ['page', null]) {
    const h = harness();
    const next = addButton(h, 'Continue');
    const clicks = pressTaker(h, { next }, taker);
    const report = await h.kit.fill([], { maxRounds: 4, advance: { text: '^Continue$' } });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(report.advanced, 'Continue');
    assert.deepEqual(clicks, [`next by ${taker ?? 'kit'}`]);
  }
});

// The developer recording (docs/developer-recording.md): a fill asked with `trace` says what it
// does as `rater-trace` events, a JSON string each, for the trace to keep; one without says nothing,
// and fills the same.
test('a fill asked with trace says its run, answers, waits and presses; without it, nothing (developer recording)', async () => {
  const run = async (trace) => {
    const h = harness();
    h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail, cancelable: !!init.cancelable }); } };
    // The fake document hands a document's own event to its listeners twice: each kept once.
    const events = new Set();
    h.document.addEventListener('rater-trace', (e) => events.add(e));
    const years = new SelectNode([{ text: '', value: '' }, { text: '3', value: '3' }], { id: 'yrsInBusiness', ariaLabel: 'Years in Business' });
    h.document.body.append(years);
    const next = addButton(h, 'Continue');
    let continued = 0;
    next.addEventListener('click', () => { continued++; });
    const plan = [{ id: 'years', path: 'applicant.yearsInBusiness', selector: '#yrsInBusiness', kind: 'choice', value: '3', name: 'Years in business' }];
    const report = await h.kit.fill(plan, { maxRounds: 4, advance: { text: '^Continue$' }, ...(trace ? { trace: true } : {}) });
    return { report, said: [...events].map((e) => JSON.parse(e.detail)), value: years.value, continued };
  };
  const traced = await run(true);
  const quiet = await run(false);
  assert.deepEqual(quiet.said, [], 'no recording: nothing dispatched');
  assert.deepEqual([traced.value, traced.continued, traced.report.advanced, traced.report.filled.length], [quiet.value, quiet.continued, quiet.report.advanced, quiet.report.filled.length], 'the same fill either way');
  assert.deepEqual([traced.value, traced.continued], ['3', 1]);
  const what = traced.said.map((x) => x.what);
  assert.deepEqual([what[0], what.at(-1)], ['run', 'run']);
  assert.deepEqual([traced.said[0].on, traced.said[0].steps, traced.said.at(-1).on, traced.said.at(-1).filled], [true, 1, false, 1]);
  const answer = traced.said.find((x) => x.what === 'answer');
  assert.deepEqual([answer.field.label, answer.stepKind, answer.ok, typeof answer.applyMs, typeof answer.timing?.settleMs], ['Years in Business', 'choice', true, 'number', 'number']);
  assert.ok(!('kind' in answer), 'never the trace event\'s own kind');
  const wait = traced.said.find((x) => x.what === 'wait' && x.why === 'answer');
  assert.deepEqual([wait.quietMs, wait.maxMs, wait.ended, typeof wait.ms, typeof wait.start], [150, 3000, 'quiet', 'number', 'number']);
  assert.deepEqual(traced.said.filter((x) => x.what === 'press').map((x) => [x.button.text, x.how]), [['Continue', 'kit']]);
  assert.ok(traced.said.every((x) => typeof x.t === 'number'));
  // The next fill without `trace` says nothing, though the last one traced.
  const h = harness();
  h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
  const after = new Set();
  h.document.addEventListener('rater-trace', (e) => after.add(e));
  await h.kit.fill([], { maxRounds: 2, trace: true });
  const before = after.size;
  await h.kit.fill([], { maxRounds: 2 });
  assert.ok(before > 0);
  assert.equal(after.size, before);
});

// GEICO's Print Quote Proposal (2026-10-23): pressed from the page's own world, it opened nothing on
// four runs (one left 12 minutes); a kit's click opened the proposal on all 11 runs before that press.
// It is clicked by the kit (`kitClick`), while the page's world presses the step's other buttons.
test('GEICO\'s Print Quote Proposal is clicked by the kit, View More Payment Plans pressed from the page\'s own world (2026-10-23)', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  h.document.body.append(new SelectNode(['9 Payments', '11 Payments'], { id: `Id_${randomUUID()}_11114_PAY`, value: '11 Payments' }));
  const payGroup = gdsRadios('GivePayPlanV2', 52525, null, [['GEICO_PP_1Pay', 'Pay In Full']], { checked: 0 }).group;
  h.document.body.append(payGroup);
  h.document.body.innerText = RATED;
  const more = addButton(h, 'View More Payment Plans');
  more.onclick = () => { payGroup.append(new FakeNode('gds-radio-button', { attrs: { value: 'GEICO_PP_11Pay' } })); };
  const print = addButton(h, 'Print Quote Proposal');
  const clicks = pressTaker(h, { more, print }, 'page');
  const rules = [{ q: 'GivePayPlanV2', selector: '[id$="_PAY"]', steps: ['Quote & Coverages'], name: 'pay plan', kind: 'choice', source: 'standard', value: () => '11 Payments' }];
  const plan = buildPlan(geicoRecord(), { id: 'geico', useGenericRules: false, rules, actions: geico.actions.filter((a) => ['morePayPlans', 'printProposal'].includes(a.id)) });
  const report = await h.kit.fill(plan, { maxRounds: 8 });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(plain(report.actions.map((x) => x.id)), ['morePayPlans', 'printProposal']);
  assert.deepEqual(clicks, ['more by page', 'print by kit']);
});

// The page's own world (src/content/page-press.js): a `rater-press` is taken, and the button is
// clicked inside the volume change the browser dispatches for an audio element never added to the
// page (an event in progress as the button's await resumes, as with a mouse click); once, however
// often the script is injected (a copy injected again replaces the one before); after a second
// anyway when that event never comes, said late.
test('the page\'s own world presses a button inside an event the browser dispatches, once (W43-44)', async () => {
  const source = fs.readFileSync(new URL('../src/content/page-press.js', import.meta.url), 'utf8');
  const setup = ({ volumeEvent = true } = {}) => {
    const document = new EventTarget();
    let dispatching = null;
    document.createElement = (tag) => {
      const media = new EventTarget();
      media.tag = tag;
      let volume = 1;
      Object.defineProperty(media, 'volume', {
        get: () => volume,
        set: (v) => {
          if (v === volume) return;
          volume = v;
          // The browser queues it: dispatched later, from no script of the page's.
          if (volumeEvent) setTimeout(() => { dispatching = 'volumechange'; try { media.dispatchEvent(new Event('volumechange')); } finally { dispatching = null; } }, 0);
        },
      });
      return media;
    };
    const context = { document, CustomEvent, Event, EventTarget, setTimeout, clearTimeout };
    context.window = context;
    vm.runInNewContext(source, context);
    vm.runInNewContext(source, context);
    const button = new EventTarget();
    const clicks = [];
    const said = [];
    button.click = () => clicks.push(dispatching);
    for (const type of ['rater-pressed', 'rater-pressed-late']) button.addEventListener(type, () => said.push(type));
    // The kit's ask, dispatched on the button (here the document hears it as the page's would).
    const press = () => {
      const e = new CustomEvent('rater-press', { bubbles: true, composed: true, cancelable: true });
      document.dispatchEvent(Object.defineProperty(e, 'composedPath', { value: () => [button, document] }));
      return e.defaultPrevented;
    };
    return { press, clicks, said };
  };
  const live = setup();
  assert.equal(live.press(), true, 'taken');
  assert.deepEqual(live.clicks, [], 'not clicked during the kit\'s own dispatch');
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepEqual(live.clicks, ['volumechange'], 'once, inside the browser\'s event, though injected twice');
  assert.deepEqual(live.said, ['rater-pressed']);
  // No volume change from the browser: clicked after a second anyway, and said late.
  const silent = setup({ volumeEvent: false });
  assert.equal(silent.press(), true);
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepEqual(silent.clicks, [null]);
  assert.deepEqual(silent.said, ['rater-pressed-late']);
});

// W43-32 (TNI, 2026-10-21): with no 11 Payments among the plans View More Payment Plans shows (TX:
// Pay In Full, 4 Payments Bi-Monthly Plan, 9 Payments), the plan with the most payments offered,
// named in the report; Print follows it.
function payPlanPage({ installments, inFull = true, checked = null }) {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  const groups = [...(inFull ? [gdsRadios('GivePayPlanV2', 52525, null, [['GEICO_PP_1Pay', 'Pay In Full']], { checked: checked == null ? 0 : null })] : []), gdsRadios('GivePayPlanV2', 52526, null, installments, { checked })];
  h.document.body.append(...groups.map((g) => g.group));
  h.document.body.innerText = RATED;
  const more = addButton(h, 'View More Payment Plans');
  const print = addButton(h, 'Print Quote Proposal');
  more.onclick = () => {
    more._clicked = true;
    groups[0].group.append(new FakeNode('gds-radio-button', { attrs: { value: 'GEICO_PP_Extra' } }));
  };
  print.onclick = () => { print._clicked = true; };
  const carrier = { ...geico, rules: geico.rules.filter((r) => r.field === 'GivePayPlanV2'), actions: geico.actions.filter((a) => ['morePayPlans', 'printProposal'].includes(a.id)) };
  return { h, groups, more, print, plan: buildPlan({ ...geicoRecord(), operations: { businessClass: 'Expediter' } }, carrier, {}) };
}

test('GEICO\'s pay plan: 11 Payments, else the plan with the most payments offered, named; Print follows (W43-32)', async () => {
  const tx = payPlanPage({ installments: [['GEICO_PP_4Pay', '4 Payments Bi-Monthly Plan'], ['GEICO_PP_9Pay', '9 Payments']] });
  const report = await tx.h.kit.fill(tx.plan, { maxRounds: 12 });
  assert.equal(tx.groups[1].hosts[1].hasAttribute('checked'), true, '9 Payments picked');
  assert.deepEqual(plain(report.filled.map((x) => [x.key, x.shown, x.said])), [['ref:GivePayPlanV2', '9 Payments',
    'The page doesn\'t offer "11 Payments" here: the fill picked "9 Payments", the plan with the most payments GEICO offers.']]);
  assert.deepEqual(plain(report.noData), []);
  assert.deepEqual([tx.more._clicked, tx.print._clicked], [true, true]);
  // All three in one list, as the TX run read them: the same pick.
  const one = payPlanPage({ inFull: false, installments: [['GEICO_PP_1Pay', 'Pay In Full'], ['GEICO_PP_4Pay', '4 Payments Bi-Monthly Plan'], ['GEICO_PP_9Pay', '9 Payments']] });
  const single = await one.h.kit.fill(one.plan, { maxRounds: 12 });
  assert.deepEqual(plain(single.filled.map((x) => x.shown)), ['9 Payments']);
  assert.equal(one.print._clicked, true);
  // 11 Payments offered: that one, nothing said.
  const fl = payPlanPage({ installments: [['GEICO_PP_9Pay', '9 Payments'], ['GEICO_PP_11Pay', '11 Payments']] });
  const usual = await fl.h.kit.fill(fl.plan, { maxRounds: 12 });
  assert.deepEqual(plain(usual.filled.map((x) => [x.shown, x.said ?? null])), [['11 Payments', null]]);
  assert.equal(fl.print._clicked, true);
  // View More Payment Plans clicked by an earlier fill (GEICO may have drawn the plans again since):
  // not every plan may be shown, so it stays the agent's, and Print waits...
  const earlier = payPlanPage({ inFull: false, installments: [['GEICO_PP_1Pay', 'Pay In Full'], ['GEICO_PP_4Pay', '4 Payments Bi-Monthly Plan']] });
  const left = await earlier.h.kit.fill(earlier.plan, { doneActions: ['morePayPlans'], replaceChoices: true, maxRounds: 8 });
  assert.deepEqual(plain(left.filled), []);
  assert.match(left.noData[0].note, /doesn't offer "11 Payments"/);
  assert.equal(earlier.print._clicked, undefined);
  // ...unless the page already shows the plan with the most payments (review of #140: the TX fill
  // after Print, or Fill this page, the 9 Payments the first fill picked): it agrees, nothing left.
  const after = payPlanPage({ installments: [['GEICO_PP_4Pay', '4 Payments Bi-Monthly Plan'], ['GEICO_PP_9Pay', '9 Payments']], checked: 1 });
  const again = await after.h.kit.fill(after.plan, { doneActions: ['morePayPlans', 'printProposal'], replaceChoices: true, maxRounds: 8 });
  assert.deepEqual(plain([again.noData, again.failed, again.checks, again.actions]), [[], [], [], []]);
  assert.equal(after.groups[1].hosts[1].hasAttribute('checked'), true, 'still 9 Payments');
});

test('a list taking several choices reads as all its picks, and an answer not offered leaves them', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const goods = new SelectNode(['Sand', 'Gravel', 'Steel'], { id: 'Id_GiveMtcHaulingCommoditiesCollect_44444', name: 'Id_GiveMtcHaulingCommoditiesCollect_44444', ariaLabel: 'Select up to four commodities' });
  goods.multiple = true;
  goods.options[0].selected = goods.options[1].selected = true;
  Object.defineProperty(goods, 'selectedOptions', { get: () => goods.options.filter((o) => o.selected) });
  h.document.body.append(goods);
  const report = await h.kit.fill([{ id: 'goods', field: 'GiveMtcHaulingCommoditiesCollect', path: 'operations.commodities', name: 'Commodities', kind: 'choice', value: 'Timber' }], { maxRounds: 3, replaceChoices: true });
  assert.deepEqual(plain(report.failed.map((x) => [x.key, x.reason, x.current])), [['ref:GiveMtcHaulingCommoditiesCollect', 'no option matches "Timber"', 'Sand; Gravel']]);
  assert.deepEqual(goods.options.map((o) => !!o.selected), [true, true, false]);
  assert.equal(goods.value, '');
});

test('a GEICO coverage list\'s hidden stand-in for its current choice is never the option picked', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const comp = new SelectNode([{ text: 'Not Included', value: '' }, { text: 'Not Included', value: 'Not Included' }, { text: '$100 deductible', value: '$100 deductible' }],
    { id: `Id_${randomUUID()}_97546_COMP` });
  comp.options[0].hidden = true;
  h.document.body.append(comp);
  const report = await h.kit.fill([{ id: 'comp', selector: '[id$="_COMP"]', path: 'vehicles[0].comp', name: 'Comprehensive', kind: 'choice', value: 'Not Included' }], { maxRounds: 3, replaceChoices: true });
  assert.equal(comp.value, 'Not Included', 'the real option, not the stand-in');
  assert.deepEqual(plain(report.filled.map((x) => [x.key, x.shown])), [['cov:COMP#1', 'Not Included']]);
});

test('a search box that is an address question is a question; a site search or a list\'s filter box is not', () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const street = makeInput({ type: 'search', id: 'Id_GiveStreet_12121', name: 'Id_GiveStreet_12121', ariaLabel: 'Street address', attrs: { 'aria-autocomplete': 'list', 'aria-controls': 'address-dropdown-list' } });
  const site = makeInput({ type: 'search', id: 'site-search', ariaLabel: 'Search' });
  const filter = makeInput({ type: 'search', className: 'select2-search__field', ariaLabel: 'Search the list', attrs: { 'aria-autocomplete': 'list', 'aria-controls': 'select2-year-results' } });
  h.document.body.append(street, site, filter);
  assert.deepEqual(plain(h.kit.capture(null, []).controls.map((c) => c.ref)), ['GiveStreet']);
});

// FL live run 3, 2026-10-21 (W43-09): GEICO's street offers its own suggestions, drawn in the address
// wrapper's shadow root as <gds-dropdown-list-item type="address"> ("listitem", not "option"; GEICO's
// script), a click on one picking it. The fill types the intake's address and picks the suggestion
// with its house number and ZIP; none, and the street alone is left for the agent.
const GEICO_ADDRESS = { ...geicoRecord(), trailers: [], trailerInfo: {}, notes: {},
  applicant: { name: 'Synthetic Freight LLC' }, garaging: { street: '1 Test Way', unit: null, city: 'Testville', state: 'NE', zip: '68000' } };
function geicoStreetPage(suggest, { prefilled = '' } = {}) {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Business & Owner Info');
  const street = geicoBox('GiveStreet', 501, 'Street address', { type: 'search', attrs: { 'aria-autocomplete': 'list', 'aria-controls': 'address-dropdown-list' } });
  street.value = prefilled;
  const zip = geicoBox('GiveZip', 502, '5-Digit ZIP Code');
  const wrapper = new FakeNode('gds-address-auto-complete-wrapper');
  wrapper.attachShadow({ mode: 'open' });
  wrapper.append(street);
  h.document.body.append(wrapper, zip);
  const typed = [];
  street.addEventListener('input', () => {
    typed.push(street.value);
    setTimeout(() => {
      const list = new FakeNode('gds-dropdown-list', { id: 'address-dropdown-list', role: 'listbox' });
      for (const [line, z] of suggest) {
        const item = new FakeNode('gds-dropdown-list-item', { textContent: line, role: 'listitem', attrs: { type: 'address' } });
        item.onclick = () => { street.value = line.split(',')[0]; zip.value = z; list.remove(); };
        list.append(item);
      }
      wrapper.shadowRoot.append(list);
    }, 200);
  });
  return { h, street, zip, typed };
}

test('GEICO\'s street: the intake\'s address typed, the suggestion with its house number and ZIP picked; none, and it is the agent\'s', async () => {
  const fill = (p) => p.h.kit.fill(buildPlan(GEICO_ADDRESS, geico), { maxRounds: 8, replaceChoices: true });
  // Another town's first: the one with the intake's ZIP is picked.
  let p = geicoStreetPage([['1 TEST WAY, OTHERTOWN, NE 68999 US', '68999'], ['1 TEST WAY, TESTVILLE, NE 68000 US', '68000']]);
  let report = await fill(p);
  assert.deepEqual(p.typed, ['1 Test Way, Testville, NE 68000']);
  assert.deepEqual([p.street.value, p.zip.value], ['1 TEST WAY', '68000']);
  assert.deepEqual(plain(report.filled.filter((x) => x.key === 'ref:GiveStreet').map((x) => x.shown)), ['1 TEST WAY, TESTVILLE, NE 68000 US']);
  assert.deepEqual(plain([report.failed, report.kept.filter((x) => x.differs)]), [[], []]);
  // No suggestion with the intake's house number: the street alone, marked for the agent.
  p = geicoStreetPage([['12 TEST WAY, TESTVILLE, NE 68000 US', '68000']]);
  report = await fill(p);
  assert.equal(p.street.value, '1 Test Way');
  assert.match(report.failed.find((x) => x.key === 'ref:GiveStreet').reason, /none of the page's address suggestions has the intake's house number and ZIP/);
  assert.equal(p.street.getAttribute('data-rater-autofill'), 'failed');
  // A later fill: still the agent's while the box holds what the fill left, nothing typed again.
  const typedBefore = p.typed.length;
  report = await fill(p);
  assert.deepEqual([p.typed.length, p.street.value], [typedBefore, '1 Test Way']);
  assert.match(report.failed.find((x) => x.key === 'ref:GiveStreet').reason, /no address suggestion was picked/);
  // GEICO's own street (from its USDOT record) with the intake's house number: kept, nothing typed.
  p = geicoStreetPage([], { prefilled: '1 TEST WAY' });
  report = await fill(p);
  assert.deepEqual([p.typed, p.street.value, report.failed.length, report.kept.filter((x) => x.differs).length], [[], '1 TEST WAY', 0, 0]);
  // Another house number: kept and flagged, never typed over.
  p = geicoStreetPage([], { prefilled: '99 OTHER RD' });
  report = await fill(p);
  assert.deepEqual([p.typed, p.street.value], [[], '99 OTHER RD']);
  assert.deepEqual(plain(report.kept.filter((x) => x.differs).map((x) => x.key)), ['ref:GiveStreet']);
});

// FL live run 3, 2026-10-21 (W43-12): Search Products shows the products (`lob-selection` boxes) and a
// USDOT box of its own. The rule that named the products also named the header search, and a selector
// rule answers its first match only: both were left unfamiliar.
test('GEICO\'s gateway: Commercial Auto/Trucking ticked, no other product, the Search Products USDOT box from the intake', async () => {
  const page = () => {
    const h = harness({ pathname: '/' });
    const header = ['Policy', 'Quote'].map((v) => makeInput({ type: 'radio', name: 'header-search-type', id: `header-search-type-${v}`, value: v, ariaLabel: v }));
    const search = makeInput({ id: 'search-input-id', name: 'search-input', ariaLabel: 'Policy / quote search bar' });
    const zip = makeInput({ id: 'start-quote-zip', name: 'zip', ariaLabel: 'Zip Code' });
    const products = ['auto', 'commercial', 'cycle', 'umbrella'].map((v) => makeInput({ type: 'checkbox', name: 'lob-selection', id: v, attrs: { value: v } }));
    const usdot = makeInput({ id: 'start-quote-usdot', name: 'usdot', ariaLabel: 'USDOT Number' });
    const dashboard = makeInput({ id: 'dashboard-usdot', name: 'usdot', ariaLabel: 'USDOT number' });
    h.document.body.append(...header, search, zip, ...products, usdot, dashboard);
    return { h, products, zip, usdot, dashboard };
  };
  const record = { ...GEICO_ADDRESS, applicant: { name: 'Synthetic Freight LLC', dot: '1234567' } };
  let p = page();
  let report = await p.h.kit.fill(buildPlan(record, geico), { maxRounds: 4 });
  assert.deepEqual(p.products.map((b) => b.checked), [false, true, false, false]);
  assert.deepEqual([p.zip.value, p.usdot.value, p.dashboard.value], ['68000', '1234567', '1234567']);
  assert.deepEqual(plain([report.unknown, report.failed, report.advanced ?? null]), [[], [], null]);
  // No USDOT on the intake: its boxes as they are; Commercial Auto/Trucking still ticked.
  p = page();
  report = await p.h.kit.fill(buildPlan({ ...record, applicant: { name: 'Synthetic Freight LLC', dot: null } }, geico), { maxRounds: 4 });
  assert.deepEqual([p.products.map((b) => b.checked), p.usdot.value, p.dashboard.value], [[false, true, false, false], '', '']);
  assert.deepEqual(plain(report.unknown), []);
});

// W43-28 (TNI, 2026-10-21): GEICO's Start New Quote window opened with the last quote's ZIP on 4 of 5
// quotes; the fill kept it and flagged "differs: Zip Code", and the agent typed the intake's. A ZIP
// the page carried over is replaced; one the agent typed (the panel's skip) never is.
test('GEICO\'s gateway: a Start New Quote ZIP the page carried over is replaced with the intake\'s, one the agent typed is kept (W43-28)', async () => {
  const page = (value) => {
    const h = harness({ pathname: '/' });
    const zip = makeInput({ id: 'start-quote-zip', name: 'zip', ariaLabel: 'Zip Code', value });
    h.document.body.append(zip);
    return { h, zip };
  };
  const plan = buildPlan(GEICO_ADDRESS, geico);
  let p = page('30012');
  let report = await p.h.kit.fill(plan, { maxRounds: 4 });
  assert.equal(p.zip.value, '68000');
  const key = report.filled.find((x) => x.path === 'garaging.zip')?.key;
  assert.ok(key, 'the ZIP is filled');
  assert.deepEqual(plain([report.kept, report.checks, report.failed]), [[], [], []]);
  // Already the intake's: nothing typed again.
  p = page('68000');
  report = await p.h.kit.fill(plan, { maxRounds: 4 });
  assert.deepEqual([p.zip.value, report.filled.length, report.kept.length], ['68000', 0, 1]);
  // The agent's own ZIP (typed, or its flag marked done): left as it is, not flagged.
  p = page('68005');
  report = await p.h.kit.fill(plan, { maxRounds: 4, skip: [key] });
  assert.equal(p.zip.value, '68005');
  assert.deepEqual(plain([report.filled, report.checks, report.kept.filter((x) => x.differs)]), [[], [], []]);
});

// W43-35 (TNI, 2026-10-21): GEICO lists the cities it knows for the ZIP (GA: one city and OTHER) and
// picks one. The intake's city not among them failed ("failed: City" on Business & Owner Info and
// Vehicles), and the agent kept GEICO's: now GEICO's is kept, with a check naming the intake's.
test('GEICO\'s City: one the list doesn\'t have leaves GEICO\'s, with a check naming the intake\'s; one it has is picked (W43-35)', async () => {
  const run = async (step, options, value, label = 'City') => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, step);
    // On Vehicles, a vehicle's form (its VIN question) holds the parking address.
    if (step === 'Vehicles') h.document.body.append(gdsRadios('YesNoPreQuoteHaveFullVinActivity', 41205, 'Do you have the VIN handy?', [['Yes', 'Yes'], ['No', 'No']]).group);
    const city = geicoList('GiveCity', 41207, label, options, { value });
    h.document.body.append(city);
    const report = await h.kit.fill(buildPlan(GEICO_ADDRESS, geico), { maxRounds: 4, replaceChoices: !!geico.replaceChoices });
    const mine = (list) => plain(list.filter((x) => x.key === 'ref:GiveCity'));
    return { city: city.value, report, checks: mine(report.checks), failed: mine(report.failed), kept: mine(report.kept), filled: mine(report.filled) };
  };
  for (const step of ['Business & Owner Info', 'Vehicles']) {
    const r = await run(step, ['', 'CONYERS', 'COVINGTON', 'OTHER'], 'CONYERS');
    assert.equal(r.city, 'CONYERS', step);
    assert.deepEqual([r.failed, r.filled, r.kept.length], [[], [], 1], step);
    assert.equal(r.checks.length, 1, step);
    assert.match(r.checks[0].note, /no "Testville".*"CONYERS" is left as it is\. Check it\./, step);
    // The maintainer, 2026-11-09 (a GEICO recording held every vehicle on "check: City", ORLANDO
    // the only city and selected): the ZIP's one city (but OTHER) is kept with nothing to check.
    const only = await run(step, ['', 'CONYERS', 'OTHER'], 'CONYERS');
    assert.deepEqual([only.city, only.failed, only.filled, only.kept.length, only.checks], ['CONYERS', [], [], 1, []], step);
    assert.ok(!only.report.checks.length && !only.report.noData.some((x) => x.key === 'ref:GiveCity'), step);
    // The page's case or spacing doesn't bring the check back.
    assert.deepEqual((await run(step, ['', ' Conyers ', 'OTHER'], ' Conyers ')).checks, [], step);
    // Reworded by GEICO, the one city keeps its check, with the wording warning (review of #537).
    const reworded = await run(step, ['', 'CONYERS', 'OTHER'], 'CONYERS', 'Town where the business is');
    assert.equal(reworded.checks.length, 1, step);
    assert.match(reworded.checks[0].note, /wording of this question changed.*"CONYERS" is left as it is\. Check it\./, step);
  }
  // The intake's city listed: picked over GEICO's.
  let r = await run('Business & Owner Info', ['', 'CONYERS', 'TESTVILLE', 'OTHER'], 'CONYERS');
  assert.deepEqual([r.city, r.filled.length, r.checks, r.failed], ['TESTVILLE', 1, [], []]);
  // No city of GEICO's to keep: still a failure, the agent's to pick.
  r = await run('Business & Owner Info', ['', 'CONYERS', 'OTHER'], '');
  assert.deepEqual([r.city, r.checks, r.failed.length], ['', [], 1]);
  assert.match(r.failed[0].reason, /no option matches "Testville"/);
  // GEICO's OTHER is no city (review of #141): not kept, still a failure.
  for (const other of ['OTHER', 'Other city']) {
    r = await run('Business & Owner Info', ['', 'CONYERS', other], other);
    assert.deepEqual([r.city, r.checks, r.kept, r.failed.length], [other, [], [], 1], other);
    assert.match(r.failed[0].reason, /no option matches "Testville"/);
  }
});

test('marks go where the agent looks: a GEICO option on its host, a select2 list on its drawn box', async () => {
  const h = harness({ pathname: '/quote' });
  const kind = gdsRadios('GiveVehicleOrTrailer', 36353, 'What would the customer like to add?', [['Yes', 'Vehicle'], ['No', 'Trailer']]);
  const year = new SelectNode(['2024'], { id: 'Id_GiveYear_81515', name: 'Id_GiveYear_81515', ariaLabel: 'Year', className: 'select2-hidden-accessible' });
  const drawn = new FakeNode('span', { className: 'select2 select2-container' });
  const selection = new FakeNode('span', { className: 'select2-selection select2-selection--single' });
  drawn.append(selection);
  h.document.body.append(kind.group, year, drawn);
  await h.kit.fill([], { maxRounds: 1 });
  const marks = (els) => els.map((x) => x.getAttribute('data-rater-autofill'));
  assert.deepEqual(marks(kind.hosts), ['needs', 'needs']);
  assert.deepEqual(marks(kind.inputs), [null, null]);
  assert.deepEqual(marks([selection, year]), ['needs', 'needs']);
  assert.equal(h.kit.clear(), 4);
});

// GEICO's steps all share /quote. The step on screen is the progress bar's part under way
// (#progressIndicator: a <gds-progress-bar> per step, value 100 done, 50 under way, 0 to come),
// while the title ("GEICO <step>") names it too. `go(step)` moves both, as the agent's Next does.
const GEICO_STEPS = ['Business Class & USDOT', 'Business & Owner Info', 'Vehicles', 'Drivers & Incidents',
  'Additional Business Info', 'Quote & Coverages', 'Final Quote Details', 'MVR & CLUE', 'Payment Information'];
function geicoBar(h, current, { title } = {}) {
  const box = new FakeNode('div', { id: 'progressIndicator' });
  const group = new FakeNode('gds-progress-bar-group');
  const bars = GEICO_STEPS.map((name) => {
    const bar = new FakeNode('gds-progress-bar', { attrs: { max: '100' } });
    bar.append(new FakeNode('span', { textContent: name }));
    return bar;
  });
  group.append(...bars);
  box.append(group);
  h.document.body.append(box);
  const go = (step, { title: shown = `GEICO ${step}` } = {}) => {
    const at = GEICO_STEPS.indexOf(step);
    bars.forEach((bar, i) => bar.setAttribute('value', String(i < at ? 100 : i === at ? 50 : 0)));
    h.document.title = shown;
  };
  go(current, { title });
  return { bars, go };
}

// A GEICO text box or list: named Id_<data-model name>_<render number>.
const geicoBox = (stem, n, ariaLabel, props = {}) => makeInput({ id: `Id_${stem}_${n}`, name: `Id_${stem}_${n}`, ariaLabel, ...props });
const geicoList = (stem, n, ariaLabel, options, props = {}) => new SelectNode(options, { id: `Id_${stem}_${n}`, name: `Id_${stem}_${n}`, ariaLabel, ...props });

// PA live run, 2026-10-26 (W44-32): an intake "Box Truck" was the agent's, who picked Box/Straight
// Truck. TNI: GEICO's Box Truck where it offers one, else its Box/Straight Truck (shown so, valued
// "Straight Truck").
test('GEICO\'s vehicle type for an intake box truck: Box Truck where offered, else Box/Straight Truck (W44-32)', async () => {
  const record = { ...geicoRecord(), operations: { businessClass: 'Expediter' }, vehicles: [{ type: 'Box Truck', year: 2021, make: 'FORD', model: 'F-650', vin: null }] };
  const step = buildPlan(record, geico, { vehicles: 0 }).find((s) => s.field === 'GiveOtherVehicleType' && s.value != null);
  assert.deepEqual([step.value, step.choiceAliases, step.standard], ['Box Truck', ['Box/Straight Truck'], true]);
  const LIST = ['Please Select', 'Full Size Van', 'Delivery Van', 'Pickup Truck', { text: 'Box/Straight Truck', value: 'Straight Truck' }, 'Flatbed Truck', 'Tractor'];
  for (const [options, picked] of [[LIST, 'Straight Truck'], [[...LIST, 'Box Truck'], 'Box Truck']]) {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    const list = geicoList('GiveOtherVehicleType', 7, 'Which of the following best describes the customer\'s vehicle?', options, { required: true });
    h.document.body.append(list);
    const report = await h.kit.fill([{ ...step, steps: null, whenShown: null, waitFor: null }], { maxRounds: 2, replaceChoices: true });
    assert.equal(list.value, picked);
    assert.equal(report.failed.length, 0);
  }
});

// TNI, 2026-11-03 (W45-04): an expediter's more detailed description is Other For-Hire Trucking,
// else Expediters, else General Freight, else the agent's. A freight hauler's has no fallback.
test('GEICO\'s more detailed description for an expediter: Other For-Hire Trucking, else Expediters, else General Freight (W45-04)', async () => {
  const LIST = ['Please Select', 'Auto Hauler', 'Expediters', 'General Freight', 'Other For-Hire Trucking'];
  const without = (...names) => LIST.filter((o) => !names.includes(o));
  const fillWith = async (businessClass, options) => {
    const record = { ...geicoRecord(), operations: { businessClass } };
    const step = buildPlan(record, geico).find((s) => s.field === 'GiveSecondaryBusinessDescription');
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    const list = geicoList('GiveSecondaryBusinessDescription', 7, 'Please give us a little more information about what the customer\'s business does.', options, { required: true });
    h.document.body.append(list);
    await h.kit.fill([{ ...step, steps: null, whenShown: null, waitFor: null }], { maxRounds: 2, replaceChoices: true });
    return list.value;
  };
  for (const [options, picked] of [[LIST, 'Other For-Hire Trucking'], [without('Other For-Hire Trucking'), 'Expediters'],
    [without('Other For-Hire Trucking', 'Expediters'), 'General Freight'], [without('Other For-Hire Trucking', 'Expediters', 'General Freight'), '']]) {
    assert.equal(await fillWith('Expediter', options), picked, options.join(', '));
  }
  // A general freight hauler is never offered GEICO's Expediters.
  assert.equal(await fillWith('Freight Hauler', without('Other For-Hire Trucking')), '');
});

test('GEICO\'s step is its progress bar\'s part under way while the title names it too; pages without a bar read their headings', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  // GEICO's headings read "Dashboard" on every step: never the step.
  h.document.body.append(new FakeNode('h1', { textContent: 'Dashboard' }));
  const bar = geicoBar(h, 'Vehicles');
  assert.equal(h.kit.step(), 'Vehicles');
  assert.equal(h.kit.capture(null, []).step, 'Vehicles');
  assert.equal((await h.kit.fill([], { maxRounds: 1 })).stepKey, 'Vehicles');
  // Mid-redraw the title and the form were seen to be one step's and the bar another's: no step.
  bar.go('Vehicles', { title: 'GEICO Business & Owner Info' });
  assert.equal(h.kit.step(), '');
  assert.equal((await h.kit.fill([], { maxRounds: 1 })).stepKey, '');
  // Two parts under way, or none: no step either.
  bar.go('Vehicles');
  bar.bars[3].setAttribute('value', '50');
  assert.equal(h.kit.step(), '');
  for (const b of bar.bars) b.setAttribute('value', '100');
  assert.equal(h.kit.step(), '');
  // No bar (AmWINS): the visible headings, as before.
  const plainPage = harness({ adapter: 'amwins' });
  plainPage.document.body.append(new FakeNode('h3', { textContent: 'Vehicles' }), new FakeNode('h3', { textContent: 'Drivers' }));
  assert.equal(plainPage.kit.step(), 'Vehicles / Drivers');
});

test('GEICO steps: a rule kept to a step answers only there, a rule kept to none anywhere, and with no step named nothing kept to one', async () => {
  const plan = [
    { id: 'owner', field: 'GiveFirstName', steps: ['Business & Owner Info'], path: 'applicant.firstName', name: 'Owner first name', kind: 'text', value: 'Pat' },
    { id: 'driver', field: 'GiveFirstName', steps: ['Drivers & Incidents'], path: 'drivers[0].firstName', name: 'Driver first name', kind: 'text', value: 'Sam' },
    { id: 'zip', field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'text', value: '68102' },
  ];
  const run = async (step, title) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, step, { title });
    const first = geicoBox('GiveFirstName', 40001, 'First Name');
    const zip = geicoBox('GiveZip', 40002, '5-Digit ZIP Code');
    h.document.body.append(first, zip);
    const report = await h.kit.fill(plan, { maxRounds: 6 });
    return { first: first.value, zip: zip.value, report };
  };
  let r = await run('Business & Owner Info');
  assert.deepEqual([r.first, r.zip], ['Pat', '68102']);
  r = await run('Drivers & Incidents');
  assert.deepEqual([r.first, r.zip], ['Sam', '68102']);
  // No rule for it on this step: the first name is unfamiliar here, never the owner's or a driver's.
  r = await run('Vehicles');
  assert.deepEqual([r.first, r.zip], ['', '68102']);
  assert.deepEqual(plain(r.report.unknown.map((x) => x.key)), ['ref:GiveFirstName']);
  // The bar says Drivers & Incidents and the title another step: the step can't be read, and a plan
  // kept to steps does nothing there, not even its rules kept to none (see the unread-step test).
  r = await run('Drivers & Incidents', 'GEICO Vehicles');
  assert.deepEqual([r.first, r.zip, r.report.stepKey, r.report.halted], ['', '', '', true]);
  assert.deepEqual(plain(r.report.filled), []);
});

// Live, 2026-11-12 (W48-01): Business & Owner Info drew the owner's boxes Id_GiveFirstName_Applicant_
// <n>, Id_GiveLastName_Applicant_<n> and Id_GiveDateOfBirth_Applicant_<n>. Read as no name, all three
// were unfamiliar ("page changed") and the agent typed them in 4 of 4 quotes.
test('GEICO\'s owner boxes named _Applicant_ are the owner\'s rules\' on Business & Owner Info, a driver\'s box still the driver\'s (W48-01)', async () => {
  const plan = [
    { id: 'first', field: 'GiveFirstName', steps: ['Business & Owner Info'], path: 'applicant.firstName', name: 'Owner first name', kind: 'text', value: 'Pat' },
    { id: 'last', field: 'GiveLastName', steps: ['Business & Owner Info'], path: 'applicant.lastName', name: 'Owner last name', kind: 'text', value: 'Lane' },
    { id: 'dob', field: 'GiveDateOfBirth', steps: ['Business & Owner Info'], path: 'applicant.dob', name: 'Owner date of birth', kind: 'text', value: '01/02/1980' },
    { id: 'driver', field: 'GiveFirstName', steps: ['Drivers & Incidents'], path: 'drivers[0].firstName', name: 'Driver first name', kind: 'text', value: 'Sam' },
  ];
  // The rules GEICO's carrier config gives these boxes on that step are the ones named here.
  const owners = buildPlan(geicoRecord(), geico).filter((s) => s.steps?.includes('Business & Owner Info') && !s.whenShown && !s.unlessShown).map((s) => s.field);
  for (const field of ['GiveFirstName', 'GiveLastName', 'GiveDateOfBirth']) assert.ok(owners.includes(field), field);
  const run = async (step, boxes) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, step);
    const els = boxes.map(([id, label]) => makeInput({ id, name: id, ariaLabel: label }));
    h.document.body.append(...els);
    const report = await h.kit.fill(plan, { maxRounds: 6 });
    return { values: els.map((el) => el.value), report };
  };
  let r = await run('Business & Owner Info', [['Id_GiveFirstName_Applicant_84175', 'Business Owner First Name'],
    ['Id_GiveLastName_Applicant_87466', 'Business Owner Last Name'], ['Id_GiveDateOfBirth_Applicant_42748', 'Date of Birth']]);
  assert.deepEqual(r.values, ['Pat', 'Lane', '01/02/1980']);
  assert.deepEqual(plain(r.report.unknown), []);
  assert.deepEqual(plain(r.report.filled.map((x) => x.key)).sort(), ['ref:GiveDateOfBirth', 'ref:GiveFirstName', 'ref:GiveLastName']);
  // Another qualifier is no owner's box: unfamiliar, never filled with the owner's name.
  r = await run('Business & Owner Info', [['Id_GiveFirstName_CoApplicant_84176', 'First Name']]);
  assert.deepEqual(r.values, ['']);
  assert.deepEqual(plain(r.report.unknown.map((x) => x.key)), ['Id_GiveFirstName_CoApplicant_84176']);
  // A driver's own box on Drivers & Incidents is the driver's, as before.
  r = await run('Drivers & Incidents', [['Id_GiveFirstName_59097', 'First Name']]);
  assert.deepEqual(r.values, ['Sam']);
});

test('GEICO forms: a vehicle form\'s rules answer beside its own question, a trailer form\'s beside the trailer wording, a form showing neither neither', async () => {
  const carrier = { id: 'synthetic', useGenericRules: false, rules: [
    { field: 'GiveYear', steps: ['Vehicles'], whenShown: { field: 'YesNoPreQuoteHaveFullVinActivity', unit: 'vehicles' }, path: 'vehicles[].year', name: 'Vehicle year', kind: 'choice' },
    { field: 'GiveYear', steps: ['Vehicles'], whenShown: { field: 'GiveOtherVehicleType', label: '\\btrailer\\b', unit: 'trailers' }, path: 'trailers[].year', name: 'Trailer year', kind: 'choice' },
    // The owner's driver form (GEICO draws it) has no relationship question; an added driver's has.
    { field: 'GiveFirstName', steps: ['Drivers & Incidents'], unlessShown: { field: 'GiveDriverRelationshipToBusiness' }, name: 'Owner first name', value: () => 'Pat' },
    { field: 'GiveFirstName', steps: ['Drivers & Incidents'], whenShown: { field: 'GiveDriverRelationshipToBusiness', unit: 'drivers' }, path: 'drivers[].firstName', name: 'Driver first name' },
  ] };
  const record = { ...geicoRecord(), vehicles: [{ year: '2022' }], trailers: [{ year: '2019' }], drivers: [{ firstName: 'Sam' }] };
  const plan = buildPlan(record, carrier, { vehicles: 0, trailers: 0, drivers: 0 });
  const vehicleStep = async (kind) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Vehicles');
    if (kind === 'vehicle') h.document.body.append(gdsRadios('YesNoPreQuoteHaveFullVinActivity', 85493, 'Do you have the VIN handy?', [['Yes', 'Yes'], ['No', 'No']]).group);
    if (kind !== 'neither') h.document.body.append(geicoList('GiveOtherVehicleType', 85494, `Which of the following best describes the customer's ${kind}?`, ['Box Truck', 'Flatbed']));
    const year = geicoList('GiveYear', 85495, 'Year', ['2019', '2022']);
    h.document.body.append(year);
    const report = await h.kit.fill(plan, { maxRounds: 6 });
    return { year: year.value, report };
  };
  let r = await vehicleStep('vehicle');
  assert.equal(r.year, '2022');
  assert.deepEqual(plain(r.report.unitForm), { list: 'vehicles', id: 'Id_YesNoPreQuoteHaveFullVinActivity_85493' });
  r = await vehicleStep('trailer');
  assert.equal(r.year, '2019');
  assert.deepEqual(plain(r.report.unitForm), { list: 'trailers', id: 'Id_GiveOtherVehicleType_85494' });
  r = await vehicleStep('neither');
  assert.equal(r.year, '');
  assert.deepEqual(plain(r.report.unknown.map((x) => x.key)), ['ref:GiveYear']);
  assert.equal(r.report.unitForm, null);

  const driverStep = async (added) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Drivers & Incidents');
    const first = geicoBox('GiveFirstName', 34001, 'First Name');
    h.document.body.append(first);
    if (added) h.document.body.append(geicoList('GiveDriverRelationshipToBusiness', 34002, 'Relationship to the business', ['Employee', 'Spouse']));
    await h.kit.fill(plan, { maxRounds: 6 });
    return first.value;
  };
  assert.equal(await driverStep(false), 'Pat');
  assert.equal(await driverStep(true), 'Sam');
});

// The forms of GEICO's vehicles share /quote and are drawn one at a time: the panel binds each to
// the vehicle a fill answered on it (report.unitForm, by its first question's element name, whose
// number is new with each form) and passes the bindings back (fill `units`).
const VEHICLE_FORM = { field: 'YesNoPreQuoteHaveFullVinActivity', label: null, unit: 'vehicles' };
const GEICO_VINS = ['1FTBR3X87MKA12345', '1FTBR3X80MKA12399'];
const vehicleFormPlan = (i) => [
  { id: `vin${i}`, field: 'GiveVinPreQuote', steps: ['Vehicles'], whenShown: VEHICLE_FORM, path: `vehicles[${i}].vin`, name: 'VIN', kind: 'text', value: GEICO_VINS[i] },
  { id: `year${i}`, field: 'GiveYear', steps: ['Vehicles'], whenShown: VEHICLE_FORM, path: `vehicles[${i}].year`, name: 'Vehicle year', kind: 'choice', value: '2022' },
];
function geicoVehicleForm(h, n) {
  const marker = gdsRadios('YesNoPreQuoteHaveFullVinActivity', n, 'Do you have the VIN handy?', [['Yes', 'Yes'], ['No', 'No']]);
  const vin = makeInput({ id: `Id_GiveVinPreQuote_${n + 1}`, name: `Id_GiveVinPreQuote_${n + 1}maskedField`, ariaLabel: 'VIN', required: true });
  const year = geicoList('GiveYear', n + 2, 'Year', ['2021', '2022'], { required: true });
  const form = new FakeNode('div');
  form.append(marker.group, vin, year);
  h.document.body.append(form);
  return { form, marker, vin, year, id: `Id_YesNoPreQuoteHaveFullVinActivity_${n}` };
}
const geicoUnits = (active, bound, count = 2) => ({
  active: { vehicles: active, drivers: 0, trailers: 0 }, count: { vehicles: count, drivers: 1, trailers: 0 }, bound: { vehicles: bound, drivers: {}, trailers: {} },
});

test('a GEICO unit form that may be another vehicle\'s is held: nothing typed, one check naming the vehicle by its place, its questions not unfamiliar', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  const a = geicoVehicleForm(h, 85493);
  // A new form, nothing bound yet: vehicle 1's, filled, and named for the panel to bind.
  let report = await h.kit.fill(vehicleFormPlan(0), { maxRounds: 6, units: geicoUnits(0, {}) });
  assert.deepEqual([a.vin.value, a.year.value], [GEICO_VINS[0], '2022']);
  assert.deepEqual(plain([report.unitForm, report.unitHeld]), [{ list: 'vehicles', id: a.id }, null]);
  const held = (r) => {
    assert.deepEqual(plain([...r.filled, ...r.unknown, ...r.leftRequired, ...r.noData, ...r.failed]), []);
    assert.equal(r.checks.length, 1);
    assert.equal(r.checks[0].key, 'ref:YesNoPreQuoteHaveFullVinActivity');
    for (const vin of GEICO_VINS) assert.ok(!JSON.stringify(plain(r)).includes(vin), 'never its VIN');
    return r.checks[0].note;
  };

  // The picker moved to vehicle 2 while vehicle 1's form is still on screen: that form is vehicle 1's.
  a.vin.value = ''; a.year.value = '';
  report = await h.kit.fill(vehicleFormPlan(1), { maxRounds: 6, units: geicoUnits(1, { [a.id]: 0 }) });
  assert.deepEqual([a.vin.value, a.year.value], ['', '']);
  assert.deepEqual(plain([report.unitForm, report.unitHeld]), [null, { list: 'vehicles', id: a.id }]);
  // Only the agent can tell whose it is: the note says both ways out.
  assert.match(held(report), /^This form was filled for vehicle 1, and the panel has vehicle 2 picked: if it is vehicle 1's, pick vehicle 1 in the panel, then Fill again; if it is vehicle 2's, correct its answers yourself\.$/);
  assert.equal(a.marker.hosts[0].getAttribute('data-rater-autofill'), 'needs', 'marked on its first question');

  // Vehicle 1 saved, the next form drawn: the follow-up fill for vehicle 1 (the picker unchanged)
  // would put vehicle 1's VIN on what is likely vehicle 2's form.
  a.form.remove();
  const b = geicoVehicleForm(h, 37768);
  report = await h.kit.fill(vehicleFormPlan(0), { maxRounds: 6, units: geicoUnits(0, { [a.id]: 0 }) });
  assert.deepEqual([b.vin.value, b.year.value], ['', '']);
  assert.deepEqual(plain([report.unitForm, report.unitHeld]), [null, { list: 'vehicles', id: b.id }]);
  assert.match(held(report), /^This form may be another vehicle's than vehicle 1, which was filled on an earlier form: pick the vehicle this form is about in the panel/);
  // One vehicle on the intake: no other to pick.
  report = await h.kit.fill(vehicleFormPlan(0), { maxRounds: 6, units: geicoUnits(0, { [a.id]: 0 }, 1) });
  assert.match(held(report), /\. The intake lists one vehicle: answer this form yourself\.$/);
  // Marked done in the panel (its first question the agent's): still held, without the check.
  report = await h.kit.fill(vehicleFormPlan(0), { maxRounds: 6, units: geicoUnits(0, { [a.id]: 0 }, 1), skip: ['ref:YesNoPreQuoteHaveFullVinActivity'] });
  assert.deepEqual([b.vin.value, b.year.value], ['', '']);
  assert.deepEqual(plain([report.unitHeld, report.checks, report.unknown]), [{ list: 'vehicles', id: b.id }, [], []]);
  // The agent picks vehicle 2: the new form is its.
  report = await h.kit.fill(vehicleFormPlan(1), { maxRounds: 6, units: geicoUnits(1, { [a.id]: 0 }) });
  assert.deepEqual([b.vin.value, b.year.value], [GEICO_VINS[1], '2022']);
  assert.deepEqual(plain([report.unitForm, report.unitHeld]), [{ list: 'vehicles', id: b.id }, null]);
  assert.deepEqual(plain(report.checks), []);
});

test('a GEICO unit form drawn during a fill is held for the rest of it: the unit it began on was answered on the earlier one', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  const a = geicoVehicleForm(h, 85493);
  let b = null;
  // Its last answer saves the vehicle, and the next form is drawn (in place of a click on Next).
  a.year.addEventListener('change', () => { if (!b) { a.form.remove(); b = geicoVehicleForm(h, 37768); } });
  const report = await h.kit.fill(vehicleFormPlan(0), { maxRounds: 6, units: geicoUnits(0, {}) });
  assert.equal(a.vin.value, GEICO_VINS[0]);
  assert.ok(b);
  assert.deepEqual([b.vin.value, b.year.value], ['', '']);
  assert.deepEqual(plain([report.unitForm, report.unitHeld]), [{ list: 'vehicles', id: a.id }, { list: 'vehicles', id: b.id }]);
});

// GEICO's Add Driver form (its relationship question is only there) and its trailer form.
const ADD_DRIVER_FORM = { field: 'GiveDriverRelationshipToBusiness', label: null, unit: 'drivers' };
const TRAILER_FORM = { field: 'GiveOtherVehicleType', label: '\\btrailer\\b', unit: 'trailers' };
// What the panel passes as `skipBy` for GEICO (sidepanel fillSkipBy): the agent's edits by the step,
// active unit or form they were made on.
const geicoSkipBy = ({ steps = {}, units = {}, forms = {} } = {}) => ({
  steps, units: { vehicles: [], trailers: [], drivers: [], ...units }, forms,
  stepUnits: { Vehicles: 'vehicles', 'Drivers & Incidents': 'drivers' },
});

test('GEICO skipBy: an edit made on a step protects its field there only; the same name on another step still fills', async () => {
  const plan = [
    { id: 'owner', field: 'GiveLastName', steps: ['Business & Owner Info'], path: 'applicant.owner1.last', name: 'Owner last name', kind: 'text', value: 'Lane' },
    { id: 'driver', field: 'GiveLastName', steps: ['Drivers & Incidents'], whenShown: ADD_DRIVER_FORM, path: 'drivers[0].last', name: 'Driver last name', kind: 'text', value: 'Lane' },
    { id: 'zip', field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'text', value: '68102' },
  ];
  const run = async (step, options) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, step);
    const last = geicoBox('GiveLastName', 40001, 'Last Name');
    const zip = geicoBox('GiveZip', 40002, '5-Digit ZIP Code');
    h.document.body.append(last, zip);
    if (step === 'Drivers & Incidents') h.document.body.append(geicoList('GiveDriverRelationshipToBusiness', 40003, 'What is their relationship to the business?', ['Owner', 'Employee']));
    const report = await h.kit.fill(plan, { maxRounds: 6, units: geicoUnits(0, {}), ...options });
    return { last: last.value, zip: zip.value, report };
  };
  // The agent corrected the owner's last name and the business ZIP on Business & Owner Info.
  const skipBy = geicoSkipBy({ steps: { 'Business & Owner Info': ['ref:GiveLastName', 'ref:GiveZip'] } });
  let r = await run('Business & Owner Info', { skipBy });
  assert.deepEqual([r.last, r.zip], ['', '']);
  assert.deepEqual(plain(r.report.skipped.map((x) => x.key)).sort(), ['ref:GiveLastName', 'ref:GiveZip']);
  // The added driver's last name and another step's ZIP still come from the intake.
  r = await run('Drivers & Incidents', { skipBy });
  assert.deepEqual([r.last, r.zip], ['Lane', '68102']);
  assert.deepEqual(plain(r.report.skipped), []);
  assert.deepEqual(plain(r.report.unitForm), { list: 'drivers', id: 'Id_GiveDriverRelationshipToBusiness_40003' });
  // `skip` (edits made where no step was read) applies on every step, as before.
  r = await run('Drivers & Incidents', { skipBy, skip: ['ref:GiveZip'] });
  assert.deepEqual([r.last, r.zip], ['Lane', '']);
});

test('GEICO skipBy on a unit step: a vehicle form gets the active vehicle\'s edits, a trailer form the active trailer\'s, each form its own', async () => {
  const plan = [
    { id: 'vyear', field: 'GiveYear', steps: ['Vehicles'], whenShown: VEHICLE_FORM, path: 'vehicles[1].year', name: 'Vehicle year', kind: 'choice', value: '2022' },
    { id: 'tyear', field: 'GiveYear', steps: ['Vehicles'], whenShown: TRAILER_FORM, path: 'trailers[0].year', name: 'Trailer year', kind: 'choice', value: '2019' },
  ];
  const run = async (kind, skipBy) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Vehicles');
    if (kind === 'vehicle') h.document.body.append(gdsRadios('YesNoPreQuoteHaveFullVinActivity', 85493, 'Do you have the VIN handy?', [['Yes', 'Yes'], ['No', 'No']]).group);
    h.document.body.append(geicoList('GiveOtherVehicleType', 85494, `Which of the following best describes the customer's ${kind}?`, ['Box Truck', 'Flatbed']));
    const year = geicoList('GiveYear', 85495, 'Year', ['2019', '2022']);
    h.document.body.append(year);
    await h.kit.fill(plan, { maxRounds: 6, units: geicoUnits(1, {}), skipBy });
    return year.value;
  };
  // The agent corrected vehicle 2's year (its form, no VIN): the trailer form's year still fills.
  const vehicleEdit = geicoSkipBy({ units: { vehicles: ['ref:GiveYear'] } });
  assert.equal(await run('vehicle', vehicleEdit), '');
  assert.equal(await run('trailer', vehicleEdit), '2019');
  // A trailer's edit protects the trailer form's year, never a vehicle's.
  const trailerEdit = geicoSkipBy({ units: { trailers: ['ref:GiveYear'] } });
  assert.equal(await run('trailer', trailerEdit), '');
  assert.equal(await run('vehicle', trailerEdit), '2022');
  // An edit filed under a form applies on that form only.
  const formEdit = geicoSkipBy({ forms: { Id_GiveOtherVehicleType_85494: ['ref:GiveYear'] } });
  assert.equal(await run('trailer', formEdit), '');
  assert.equal(await run('vehicle', formEdit), '2022');
  // Edits of another step don't apply here.
  assert.equal(await run('vehicle', geicoSkipBy({ steps: { 'Business & Owner Info': ['ref:GiveYear'] } })), '2022');
});

test('GEICO skipBy on a unit step with no unit form on screen: the step\'s own edits, never a unit\'s', async () => {
  const plan = [{ id: 'count', field: 'GiveNumberOfUnits', steps: ['Vehicles', 'Drivers & Incidents'], path: 'operations.units', name: 'Number of units', kind: 'text', value: '2' }];
  const run = async (step, skipBy) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, step);
    const box = geicoBox('GiveNumberOfUnits', 1, 'How many?');
    h.document.body.append(box);
    await h.kit.fill(plan, { maxRounds: 6, units: geicoUnits(0, {}), skipBy });
    return box.value;
  };
  // The owner's own driver form asks Add Driver's questions: the picked driver's edits aren't the owner's.
  for (const step of ['Vehicles', 'Drivers & Incidents']) {
    assert.equal(await run(step, geicoSkipBy({ units: { vehicles: ['ref:GiveNumberOfUnits'], drivers: ['ref:GiveNumberOfUnits'] } })), '2', step);
    assert.equal(await run(step, geicoSkipBy({ steps: { [step]: ['ref:GiveNumberOfUnits'] } })), '', step);
  }
});

test('GEICO skipBy on a held form: only an edit filed under that form dismisses its check, never the active unit\'s; its own edits stay once its unit is picked', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  // Vehicle 1 was filled on an earlier form; the next form is on screen and the picker is still on vehicle 1.
  const earlier = 'Id_YesNoPreQuoteHaveFullVinActivity_85493';
  const b = geicoVehicleForm(h, 37768);
  const marker = 'ref:YesNoPreQuoteHaveFullVinActivity';
  const fill = (skipBy) => h.kit.fill(vehicleFormPlan(0), { maxRounds: 6, units: geicoUnits(0, { [earlier]: 0 }), skipBy });
  // Vehicle 1's edits (its first question, on its own form and as vehicle 1) never answer this form's check.
  let report = await fill(geicoSkipBy({ units: { vehicles: [marker] }, forms: { [earlier]: [marker] } }));
  assert.deepEqual(plain([report.unitHeld, report.checks.map((x) => x.key)]), [{ list: 'vehicles', id: b.id }, [marker]]);
  assert.deepEqual([b.vin.value, b.year.value], ['', '']);
  assert.equal(b.marker.hosts[0].getAttribute('data-rater-autofill'), 'needs');
  // Dismissed on this form: still held, without the check.
  report = await fill(geicoSkipBy({ forms: { [b.id]: [marker] } }));
  assert.deepEqual(plain([report.unitHeld, report.checks]), [{ list: 'vehicles', id: b.id }, []]);
  assert.deepEqual([b.vin.value, b.year.value], ['', '']);
  // The agent picks a year on the held form, then picks vehicle 2: their choice stays, the rest fills.
  b.year.value = '2021';
  report = await h.kit.fill(vehicleFormPlan(1), { maxRounds: 6, replaceChoices: true, units: geicoUnits(1, { [earlier]: 0 }), skipBy: geicoSkipBy({ forms: { [b.id]: ['ref:GiveYear'] } }) });
  assert.deepEqual([b.vin.value, b.year.value], [GEICO_VINS[1], '2021']);
  assert.deepEqual(plain([report.unitForm, report.unitHeld]), [{ list: 'vehicles', id: b.id }, null]);
});

test('a GEICO unit form is bound only when the plan answers it: the owner-listed Add Driver binds nothing, and the driver picked next fills it', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Drivers & Incidents');
  const first = geicoBox('GiveFirstName', 34001, 'First Name');
  h.document.body.append(first, geicoList('GiveDriverRelationshipToBusiness', 34002, 'What is their relationship to the business?', ['Owner', 'Employee']));
  const id = 'Id_GiveDriverRelationshipToBusiness_34002';
  const note = 'The panel\'s driver is the owner, whom GEICO already lists: pick the driver this form is for in the panel, then Fill again.';
  const driverPlan = (i, value) => [{ id: `first${i}`, field: 'GiveFirstName', steps: ['Drivers & Incidents'], whenShown: ADD_DRIVER_FORM, path: `drivers[${i}].first`, name: 'Driver first name', kind: 'text', value, note: value == null ? note : null }];
  const units = (active, bound) => ({ active: { vehicles: 0, drivers: active, trailers: 0 }, count: { vehicles: 1, drivers: 2, trailers: 0 }, bound: { vehicles: {}, drivers: bound, trailers: {} } });
  // The picker on the owner: every answer is a note, so the form is nobody's yet.
  let report = await h.kit.fill(driverPlan(0, null), { maxRounds: 6, units: units(0, {}) });
  assert.equal(first.value, '');
  assert.deepEqual(plain([report.unitForm, report.unitHeld, report.checks]), [null, null, []]);
  assert.deepEqual(plain(report.noData.map((x) => x.note)), [note]);
  // The agent picks driver 2: the form is not held, and is now driver 2's.
  report = await h.kit.fill(driverPlan(1, 'Sam'), { maxRounds: 6, units: units(1, {}) });
  assert.equal(first.value, 'Sam');
  assert.deepEqual(plain([report.unitForm, report.unitHeld, report.checks]), [{ list: 'drivers', id }, null, []]);
});

test('a GEICO form filled for one driver while the panel has another picked: the note says both ways out', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Drivers & Incidents');
  const first = geicoBox('GiveFirstName', 34001, 'First Name');
  h.document.body.append(first, geicoList('GiveDriverRelationshipToBusiness', 34002, 'What is their relationship to the business?', ['Owner', 'Employee']));
  const id = 'Id_GiveDriverRelationshipToBusiness_34002';
  const plan = [{ id: 'first2', field: 'GiveFirstName', steps: ['Drivers & Incidents'], whenShown: ADD_DRIVER_FORM, path: 'drivers[2].first', name: 'Driver first name', kind: 'text', value: 'Sam' }];
  const units = { active: { vehicles: 0, drivers: 2, trailers: 0 }, count: { vehicles: 1, drivers: 3, trailers: 0 }, bound: { vehicles: {}, drivers: { [id]: 1 }, trailers: {} } };
  const report = await h.kit.fill(plan, { maxRounds: 6, units });
  assert.equal(first.value, '');
  assert.deepEqual(plain([report.unitHeld, report.checks.map((x) => [x.name, x.note])]), [{ list: 'drivers', id }, [['driver 3',
    'This form was filled for driver 2, and the panel has driver 3 picked: if it is driver 2\'s, pick driver 2 in the panel, then Fill again; if it is driver 3\'s, correct its answers yourself.']]]);
});

// The questions that start GEICO's forms (fill plan `whenShown.unit`), as the panel's plan gives them.
const TRAILER_YEAR = { id: 'tyear', field: 'GiveYear', steps: ['Vehicles'], whenShown: TRAILER_FORM, path: 'trailers[0].year', name: 'Trailer year', kind: 'choice', value: '2019' };
const trailerForm = (h, n) => {
  const type = geicoList('GiveOtherVehicleType', n, 'Which of the following best describes the customer\'s trailer?', ['Flatbed', 'Dry Van']);
  const year = geicoList('GiveYear', n + 1, 'Year', ['2019', '2022']);
  const form = new FakeNode('div');
  form.append(type, year);
  h.document.body.append(form);
  return { form, type, year, id: `Id_GiveOtherVehicleType_${n}` };
};

test('unitFormsNow names the unit forms on screen between fills, by the markers a fill here was given, element names only', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  const zipOnly = [{ id: 'zip', field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'text', value: '68102' }];
  // No fill has said which questions start a form: the kit can't tell.
  assert.equal(h.kit.unitFormsNow(), null);
  const a = geicoVehicleForm(h, 85493);
  // A plan with no unit forms (Progressive's, AmWINS') tells it nothing.
  await h.kit.fill(zipOnly, { maxRounds: 2 });
  assert.equal(h.kit.unitFormsNow(), null);
  await h.kit.fill([...vehicleFormPlan(0), TRAILER_YEAR], { maxRounds: 6, units: geicoUnits(0, {}) });
  assert.equal(a.vin.value, GEICO_VINS[0]);
  assert.deepEqual(plain(h.kit.unitFormsNow()), [{ list: 'vehicles', id: a.id, blank: true }]);
  assert.ok(!JSON.stringify(plain(h.kit.unitFormsNow())).includes(GEICO_VINS[0]), 'never a value');
  // Vehicle 1 saved, the agent opens the trailer form: named before any fill has read it, also
  // after a fill whose plan has no unit forms.
  a.form.remove();
  const t = trailerForm(h, 51200);
  await h.kit.fill(zipOnly, { maxRounds: 2 });
  assert.deepEqual(plain(h.kit.unitFormsNow()), [{ list: 'trailers', id: t.id, blank: true }]);
  // A vehicle form's type list reads "…vehicle?": not the trailer form.
  t.type.setAttribute('aria-label', 'Which of the following best describes the customer\'s vehicle?');
  assert.deepEqual(plain(h.kit.unitFormsNow()), []);
  // No form on screen (the owner check under Vehicles): none.
  t.form.remove();
  assert.deepEqual(plain(h.kit.unitFormsNow()), []);
  // It never throws: a page it can't read gives no answer.
  h.document.querySelectorAll = () => { throw new Error('unreadable'); };
  assert.equal(h.kit.unitFormsNow(), null);
});

test('GEICO skipBy is read again each round: a form drawn partway through a fill gets its own edits, never the previous form\'s', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  const a = geicoVehicleForm(h, 85493);
  let b = null;
  // Its last answer saves the vehicle, and the next form is drawn (in place of a click on Next).
  a.year.addEventListener('change', () => { if (!b) { a.form.remove(); b = geicoVehicleForm(h, 37768); } });
  // The agent answered vehicle 1's first question (its VIN handy?) themselves.
  const marker = 'ref:YesNoPreQuoteHaveFullVinActivity';
  const report = await h.kit.fill(vehicleFormPlan(0), { maxRounds: 6, units: geicoUnits(0, {}), skipBy: geicoSkipBy({ units: { vehicles: [marker] } }) });
  assert.equal(a.vin.value, GEICO_VINS[0]);
  assert.ok(b);
  assert.deepEqual([b.vin.value, b.year.value], ['', '']);
  // The new form is held: its check and mark are there, vehicle 1's edit doesn't answer them.
  assert.deepEqual(plain([report.unitForm, report.unitHeld]), [{ list: 'vehicles', id: a.id }, { list: 'vehicles', id: b.id }]);
  assert.deepEqual(plain(report.checks.map((x) => [x.key, x.name])), [[marker, 'vehicle 1']]);
  assert.equal(b.marker.hosts[0].getAttribute('data-rater-autofill'), 'needs');
  assert.ok(!report.skipped.some((x) => x.key === marker), 'not skipped on the new form');
});

test('GEICO skipBy on a unit step with no unit form (the owner check under Vehicles): every step\'s edits apply, no unit\'s', async () => {
  const OWNER_CHECK = { field: 'GiveSocialSecurityNumber' };
  const plan = [
    { id: 'owner', field: 'GiveLastName', steps: ['Business & Owner Info'], path: 'applicant.owner1.last', name: 'Owner last name', kind: 'text', value: 'Lane' },
    { id: 'ownerAgain', field: 'GiveLastName', steps: ['Vehicles'], whenShown: OWNER_CHECK, path: 'applicant.owner1.last', name: 'Owner last name', kind: 'text', value: 'Lane' },
    { id: 'zipAgain', field: 'GiveZip', steps: ['Vehicles'], whenShown: OWNER_CHECK, path: 'garaging.zip', name: 'Business ZIP', kind: 'text', value: '68102' },
    { id: 'units', field: 'GiveNumberOfUnits', steps: ['Vehicles'], whenShown: OWNER_CHECK, path: 'operations.units', name: 'Number of units', kind: 'text', value: '2' },
    ...vehicleFormPlan(0),
  ];
  const run = async (skipBy, { form = false } = {}) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Vehicles');
    const last = geicoBox('GiveLastName', 61001, 'Business Owner Last Name');
    const zip = geicoBox('GiveZip', 61002, '5-Digit ZIP Code');
    const count = geicoBox('GiveNumberOfUnits', 61003, 'How many?');
    h.document.body.append(last, zip, count, geicoBox('GiveSocialSecurityNumber', 61004, 'Business Owner Social Security Number'));
    if (form) geicoVehicleForm(h, 85493);
    const report = await h.kit.fill(plan, { maxRounds: 6, units: geicoUnits(0, {}), skipBy });
    return { values: [last.value, zip.value, count.value], skipped: plain(report.skipped.map((x) => x.key)).sort() };
  };
  // The owner's last name corrected on Business & Owner Info: not typed over where GEICO asks it again.
  const corrected = geicoSkipBy({ steps: { 'Business & Owner Info': ['ref:GiveLastName'], 'Quote & Coverages': ['ref:GiveZip'] }, units: { vehicles: ['ref:GiveNumberOfUnits'], drivers: ['ref:GiveZip'] } });
  let r = await run(corrected);
  assert.deepEqual(r.values, ['', '', '2']);
  assert.deepEqual(r.skipped, ['ref:GiveLastName', 'ref:GiveZip']);
  // Another unit's edits don't apply here.
  r = await run(geicoSkipBy({ units: { drivers: ['ref:GiveLastName'] } }));
  assert.deepEqual(r.values, ['Lane', '68102', '2']);
  // With a vehicle form on screen, other steps' edits stay theirs (its questions are the form's).
  r = await run(corrected, { form: true });
  assert.ok(!r.skipped.includes('ref:GiveLastName') && !r.skipped.includes('ref:GiveZip'));
});

test('a recorder in the kit\'s world names the unit form an agent change was made on, before any fill has read it', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  const a = geicoVehicleForm(h, 85493);
  await h.kit.fill([...vehicleFormPlan(0), TRAILER_YEAR], { maxRounds: 6, units: geicoUnits(0, {}) });
  const recorder = recorderHarness(h.document, { adapter: 'geico' });
  // GEICO's recorder runs in the kit's (isolated) world.
  recorder.context.__raterKit = h.kit;
  const lastChange = () => recorder.sent.filter((m) => m.event === 'field_changes').at(-1);
  // Vehicle 1 saved; the agent opens the trailer form and picks its year at once.
  a.form.remove();
  const t = trailerForm(h, 51200);
  recorder.tick();
  recorder.trusted(t.year);
  t.year.value = '2022';
  recorder.tick();
  let message = lastChange();
  assert.deepEqual(plain(message.changes.map((c) => [c.key, c.agent])), [['ref:GiveYear', true]]);
  assert.deepEqual(plain(message.forms), [{ list: 'trailers', id: t.id, blank: true }]);
  // The owner check under Vehicles: no unit form.
  t.form.remove();
  const last = geicoBox('GiveLastName', 61001, 'Business Owner Last Name');
  h.document.body.append(last, geicoBox('GiveSocialSecurityNumber', 61004, 'Business Owner Social Security Number'));
  recorder.tick();
  recorder.trusted(last);
  last.value = 'Lane';
  recorder.tick();
  message = lastChange();
  assert.deepEqual(plain([message.changes.map((c) => c.key), message.forms]), [['ref:GiveLastName'], []]);
});

test('a GEICO step that can\'t be read (its bar and title disagree): a plan kept to steps does nothing there and reads nothing for its report', async () => {
  const plan = [
    { id: 'owner', field: 'GiveFirstName', steps: ['Business & Owner Info'], path: 'applicant.firstName', name: 'Owner first name', kind: 'text', value: 'Pat' },
    { id: 'zip', field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'text', value: '68102' },
  ];
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const bar = geicoBar(h, 'Quote & Coverages', { title: 'GEICO Final Quote Details' });
  const zip = geicoBox('GiveZip', 1, '5-Digit ZIP Code', { required: true });
  const payPlan = gdsRadios('GivePayPlanV2', 2, 'How would the customer like to pay?', [['GEICO_PP_1Pay', 'Pay In Full'], ['GEICO_PP_12Pay', 'Monthly']]);
  // Enough unfamiliar questions to read as a changed page, were they read.
  const others = [3, 4, 5, 6, 7].map((n) => geicoBox(`GiveUnmapped${n}`, n, `Question ${n}`, { required: true }));
  h.document.body.append(zip, payPlan.group, ...others);
  const next = addButton(h, 'Next');
  next.onclick = () => { next._clicked = true; };
  const report = await h.kit.fill(plan, { maxRounds: 6, advance: { text: '^next$' } });
  assert.deepEqual(plain([report.halted, report.reason, report.stepKey]), [true, 'The step on screen could not be read (the progress bar and the page title disagree): fill again once the page settles.', '']);
  // Said apart from other halts: the panel tries an automatic fill once more instead of pausing them.
  assert.equal(report.stepUnread, true);
  assert.equal(zip.value, '');
  assert.equal(next._clicked, undefined);
  // Nothing of the page is the report's: no unfamiliar question (none for the AI assistant), no
  // required one, no changed page, no marks.
  assert.deepEqual(plain([...report.filled, ...report.unknown, ...report.leftRequired, ...report.noData, ...report.checks, ...report.labels]), []);
  assert.equal(report.pageChanged, false);
  assert.ok(report.blockers.includes(report.reason));
  assert.deepEqual([zip, ...others].map((x) => x.getAttribute('data-rater-autofill')), [null, null, null, null, null, null]);
  // A plan kept to no step has nothing a step decides: it fills there as before.
  const stepless = await h.kit.fill(plan.filter((s) => !s.steps), { maxRounds: 6 });
  assert.deepEqual([stepless.halted, zip.value], [false, '68102']);
  // Once the bar and the title agree, the plan fills.
  zip.value = '';
  bar.go('Quote & Coverages');
  const settled = await h.kit.fill(plan, { maxRounds: 6 });
  assert.deepEqual([settled.halted, settled.stepKey, zip.value, settled.stepUnread], [false, 'Quote & Coverages', '68102', false]);
  assert.equal(settled.unknown.length, 6);
});

test('an adapter step hook (progressive-pa): a fill starting with no step marked halts with stepUnread, and fills once marked', async () => {
  const plan = [
    { id: 'city', field: 'NamedInsured.City', steps: ['Named Insured'], path: 'garaging.city', name: 'City', kind: 'text', value: 'Knoxville' },
  ];
  const h = harness({ adapter: 'progressive-pa', pathname: '/Quote/Index/' });
  const nav = new FakeNode('nav');
  const namedInsured = new FakeNode('a', { className: 'navigation-link', textContent: 'NAMED INSURED' });
  const products = new FakeNode('a', { className: 'navigation-link', textContent: 'PRODUCTS' });
  nav.append(namedInsured, products);
  const city = new InputNode({ id: 'NamedInsured_Embedded_Questions_List_City', ariaLabel: 'City' });
  h.document.body.append(nav, city);
  // No nav link has aria-current yet: stepKey() is '' and the fill halts with stepUnread.
  const unread = await h.kit.fill(plan, { maxRounds: 4 });
  assert.deepEqual(plain([unread.halted, unread.stepUnread, unread.stepKey, city.value]), [true, true, '', '']);
  assert.deepEqual(plain([...unread.filled, ...unread.unknown, ...unread.leftRequired]), []);
  // Once NAMED INSURED carries aria-current="step", the fill runs normally.
  namedInsured.setAttribute('aria-current', 'step');
  const filled = await h.kit.fill(plan, { maxRounds: 4 });
  assert.deepEqual(plain([filled.halted, filled.stepUnread, filled.stepKey, city.value]), [false, false, 'Named Insured', 'Knoxville']);

  // On a document with no step navigation (portal page or helper iframe), step() returns undefined
  // so hasSteps() is false and a stepped-plan fill does not halt with stepUnread.
  const portal = harness({ adapter: 'progressive-pa', pathname: '/home/' });
  const portalCity = new InputNode({ id: 'NamedInsured_Embedded_Questions_List_City', ariaLabel: 'City' });
  portal.document.body.append(portalCity);
  const onPortal = await portal.kit.fill(plan, { maxRounds: 4 });
  assert.deepEqual(plain([onPortal.halted, onPortal.stepUnread, onPortal.stepKey]), [false, false, '']);
});

test('on a step that is the agent\'s (stopSteps) nothing is typed or clicked, also when the agent moves there during the fill', async () => {
  const stopSteps = ['Final Quote Details', 'MVR & CLUE', 'Payment Information'];
  const [go] = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions: [{ id: 'go', text: '^go$' }] }).filter((s) => s.kind === 'action');
  const plan = [
    { id: 'zip', field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'text', value: '68102' },
    { id: 'city', field: 'GiveCity', path: 'garaging.city', name: 'City', kind: 'text', value: 'Omaha' },
    go,
  ];
  const page = (step, title) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    const bar = geicoBar(h, step, { title });
    const zip = geicoBox('GiveZip', 1, '5-Digit ZIP Code');
    const city = geicoBox('GiveCity', 2, 'City');
    const clicks = [];
    for (const text of ['Go', 'Next']) addButton(h, text).onclick = () => clicks.push(text);
    h.document.body.append(zip, city);
    return { h, bar, zip, city, clicks, fill: () => h.kit.fill(plan, { maxRounds: 6, stopSteps, advance: { text: '^next$' } }) };
  };
  const stopped = (p, report, step) => {
    assert.equal(report.halted, true, step);
    assert.equal(report.reason, 'This step is yours: nothing is filled or clicked here.');
    assert.equal(report.stopStep, step);
    assert.equal(report.stepUnread, false, 'a step that is the agent\'s, not one that could not be read');
    assert.deepEqual(p.clicks, [], 'no helper and no Continue');
    assert.equal(p.city.value, '');
  };
  // On it as the fill starts: by the bar and the title, or by the title alone (the bar disagrees).
  for (const [step, title, at] of [['MVR & CLUE', undefined, 'MVR & CLUE'], ['Quote & Coverages', 'GEICO Payment Information', 'Payment Information']]) {
    const p = page(step, title);
    const report = await p.fill();
    stopped(p, report, at);
    assert.equal(p.zip.value, '');
    assert.deepEqual(plain([...report.filled, ...report.actions]), []);
    assert.equal(report.stepKey, title ? '' : step);
    // The AI assistant's answers are not put in there either.
    const answers = await p.h.kit.answer([{ key: 'ref:GiveZip', label: '5-Digit ZIP Code', value: '68102' }]);
    assert.deepEqual(plain(answers.map((x) => [x.ok, x.reason])), [[false, 'This step is yours: nothing is filled or clicked here.']]);
    assert.equal(p.zip.value, '');
  }
  // A kit no fill has told: the panel's stop steps, with the answers.
  const fresh = page('Payment Information');
  const answers = await fresh.h.kit.answer([{ key: 'ref:GiveZip', label: '5-Digit ZIP Code', value: '68102' }], null, null, { stopSteps });
  assert.equal(answers[0].ok, false);
  assert.equal(fresh.zip.value, '');
  // Another step fills and clicks as before.
  const quote = page('Vehicles');
  const report = await quote.fill();
  assert.deepEqual([quote.zip.value, quote.city.value, report.halted], ['68102', 'Omaha', false]);
  assert.deepEqual(quote.clicks, ['Go', 'Next']);
  // The agent clicks Next to MVR & CLUE while the first answer goes in: nothing more there, and
  // nothing of that step is read for the report.
  const moving = page('Quote & Coverages');
  moving.zip.addEventListener('change', () => moving.bar.go('MVR & CLUE'));
  const movedReport = await moving.fill();
  assert.equal(moving.zip.value, '68102');
  stopped(moving, movedReport, 'MVR & CLUE');
  assert.equal(movedReport.stepKey, 'Quote & Coverages', 'the report is the step the fill was on');
  assert.deepEqual(plain(movedReport.labels), []);
});

test('a fill ends when the agent moves to another step: the rest of its plan is not given there, nor is Continue clicked, and that step\'s questions are not its', async () => {
  const plan = [
    { id: 'zip', field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'text', value: '68102' },
    { id: 'city', field: 'GiveCity', path: 'garaging.city', name: 'City', kind: 'text', value: 'Omaha' },
  ];
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const bar = geicoBar(h, 'Vehicles');
  const zip = geicoBox('GiveZip', 1, '5-Digit ZIP Code');
  const city = geicoBox('GiveCity', 2, 'City');
  const next = addButton(h, 'Next');
  next.onclick = () => { next._clicked = true; };
  h.document.body.append(zip, city);
  zip.addEventListener('change', () => {
    bar.go('Drivers & Incidents');
    h.document.body.append(geicoBox('GiveDriverLicenseNumber', 3, 'License number', { required: true }));
  });
  const report = await h.kit.fill(plan, { maxRounds: 6, advance: { text: '^next$' } });
  assert.deepEqual([zip.value, city.value, report.halted], ['68102', '', false]);
  assert.equal(next._clicked, undefined);
  assert.equal(report.stepKey, 'Vehicles');
  assert.deepEqual(plain([...report.unknown, ...report.leftRequired, ...report.noData]), []);
  // The step changes as an answer goes in that the page then drops (a round goes on to its next
  // answer after one not kept): that next answer isn't given on the new step either.
  const dropped = harness({ adapter: 'geico', pathname: '/quote' });
  const droppedBar = geicoBar(dropped, 'Vehicles');
  const zip2 = geicoBox('GiveZip', 1, '5-Digit ZIP Code');
  const city2 = geicoBox('GiveCity', 2, 'City');
  dropped.document.body.append(zip2, city2);
  zip2.addEventListener('change', () => { droppedBar.go('Drivers & Incidents'); zip2.value = ''; });
  await dropped.kit.fill(plan, { maxRounds: 6 });
  assert.equal(city2.value, '');

  // Without a bar (as AmWINS' pages, whose headings change with its dialogs) the fill goes on as
  // before: GEICO's fields with no step bar drawn.
  const amwinsLike = harness({ adapter: 'geico', pathname: '/app' });
  const heading = new FakeNode('h3', { textContent: 'Vehicles' });
  const z = geicoBox('GiveZip', 1, 'ZIP');
  const c = geicoBox('GiveCity', 2, 'City');
  amwinsLike.document.body.append(heading, z, c);
  z.addEventListener('change', () => { heading.textContent = 'Drivers'; });
  await amwinsLike.kit.fill(plan, { maxRounds: 6 });
  assert.deepEqual([z.value, c.value], ['68102', 'Omaha']);
});

test('a helper kept to a step (GEICO\'s Recalculate) is clicked, or the agent\'s, only on that step', async () => {
  const actions = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules: [], actions: [
    { id: 'recalculate', text: '^recalculate$', steps: ['Quote & Coverages'], needsRecalculation: true, verify: 'premium' },
    { id: 'addVehicle', text: '^add vehicle$', steps: ['Vehicles'], missing: 'Add each vehicle yourself.' },
  ] }).filter((s) => s.kind === 'action');
  const run = async (step) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, step);
    // A later step's text can read like the stale premium too.
    h.document.body.innerText = 'Quote $ --.-- Due Today $ --.-- Total';
    const recalc = gdsButton('Recalculate');
    recalc.button.onclick = () => { recalc.clicked = true; h.document.body.innerText = 'Quote $1,000.00 Due Today $1,000.00 Total'; };
    h.document.body.append(recalc.host);
    const report = await h.kit.fill(actions, { maxRounds: 4 });
    return { clicked: !!recalc.clicked, actions: plain(report.actions.map((a) => a.id)), needs: plain(report.noData.map((x) => x.note)) };
  };
  assert.deepEqual(await run('Quote & Coverages'), { clicked: true, actions: ['recalculate'], needs: [] });
  assert.deepEqual(await run('Final Quote Details'), { clicked: false, actions: [], needs: [] });
  assert.deepEqual(await run('Vehicles'), { clicked: false, actions: [], needs: ['Add each vehicle yourself.'] });
});

// FL live run, 2026-10-21: GEICO drew the owner's date of birth and each VIN with their mask as the
// value, and the fill kept them as page values that differ from the intake.
test('a GEICO box showing only its mask has no answer yet: the intake\'s date of birth and VIN go in', async () => {
  for (const [mask, vinMask] of [['MM/DD/YYYY', '_'.repeat(17)], ['__/__/____', '_________________'], ['MM/DD/YY', '']]) {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    const dob = geicoBox('GiveDateOfBirth', 99843, 'Date of Birth');
    dob.value = mask;
    const vin = makeInput({ id: 'Id_GiveVinPreQuote_64606', name: 'Id_GiveVinPreQuote_64606maskedField', ariaLabel: 'vin' });
    vin.value = vinMask;
    // A real value is still kept and flagged.
    const first = geicoBox('GiveFirstName', 1, 'Business Owner First Name');
    first.value = 'Pat';
    h.document.body.append(dob, vin, first);
    const report = await h.kit.fill([
      { id: 'dob', field: 'GiveDateOfBirth', path: 'drivers[0].dob', name: 'Owner date of birth', kind: 'date', value: '04/29/1971' },
      { id: 'vin', field: 'GiveVinPreQuote', path: 'vehicles[0].vin', name: 'VIN', kind: 'text', value: GEICO_VINS[0] },
      { id: 'first', field: 'GiveFirstName', path: 'drivers[0].first', name: 'Owner first name', kind: 'text', value: 'Sam' },
    ], { maxRounds: 4 });
    assert.deepEqual([dob.value, vin.value, first.value], ['04/29/1971', GEICO_VINS[0], 'Pat'], mask);
    assert.deepEqual(plain(report.kept.filter((x) => x.differs).map((x) => x.key)), ['ref:GiveFirstName'], mask);
  }
  // A partly typed date is an answer.
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const dob = geicoBox('GiveDateOfBirth', 99843, 'Date of Birth');
  dob.value = '04/__/____';
  h.document.body.append(dob);
  await h.kit.fill([{ id: 'dob', field: 'GiveDateOfBirth', path: 'drivers[0].dob', name: 'Owner date of birth', kind: 'date', value: '04/29/1971' }], { maxRounds: 3 });
  assert.equal(dob.value, '04/__/____');
});

// FL live run, 2026-10-21: every fill set the liability limit again, GEICO requoted and put its own
// back, and the agent's choices went with it. A choice the page took back is the page's (or the
// agent's, through GEICO's own dialog): kept, flagged, never given again on that step.
test('GEICO Quote & Coverages: a choice an earlier fill gave that the page took back is kept and flagged', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const bar = geicoBar(h, 'Quote & Coverages');
  const comp = new SelectNode(['Not Included', '$500 deductible', '$1,000 deductible'], { id: `Id_${randomUUID()}_20000_COMP`, value: 'Not Included' });
  h.document.body.append(comp);
  const step = { id: 'comp', selector: '[id$="_COMP"]', steps: ['Quote & Coverages'], path: 'geico.qCOMP', name: 'Comprehensive', kind: 'choice', value: '$1,000 deductible' };
  const takenBack = (keys) => ({ steps: ['Quote & Coverages'], keys });
  // The step's first fill: GEICO's pre-selection replaced.
  let report = await h.kit.fill([step], { maxRounds: 3, replaceChoices: true, takenBack: takenBack({}) });
  assert.equal(comp.value, '$1,000 deductible');
  const key = report.filled[0].key;
  assert.equal(key, 'cov:COMP#1');
  // GEICO puts its own back: left as it is, a check for the agent.
  comp.value = 'Not Included';
  report = await h.kit.fill([step], { maxRounds: 3, replaceChoices: true, takenBack: takenBack({ [key]: true }) });
  assert.equal(comp.value, 'Not Included');
  assert.deepEqual(plain(report.filled), []);
  assert.deepEqual(plain(report.checks.map((x) => [x.key, x.note])), [[key, 'The page changed this back after it was filled (Comprehensive): left as it is. Check it.']]);
  // The agent asks to replace answers: given again.
  report = await h.kit.fill([step], { maxRounds: 3, replaceChoices: true, overwrite: true, takenBack: takenBack({ [key]: true }) });
  assert.equal(comp.value, '$1,000 deductible');
  // Another key, or another step: a pre-selection is replaced as before.
  comp.value = 'Not Included';
  await h.kit.fill([step], { maxRounds: 3, replaceChoices: true, takenBack: takenBack({ 'cov:COMP#2': true }) });
  assert.equal(comp.value, '$1,000 deductible');
  comp.value = 'Not Included';
  bar.go('Vehicles');
  await h.kit.fill([{ ...step, steps: ['Vehicles'] }], { maxRounds: 3, replaceChoices: true, takenBack: takenBack({ [key]: true }) });
  assert.equal(comp.value, '$1,000 deductible');
});

// FL live run 4, 2026-10-21 (W43-15): with "Replace existing answers" on, every Fill on Quote &
// Coverages set 9–12 coverages again to the values they already had, once right after Recalculate.
// Replace replaces a different value; one that already is the answer is kept, and nothing fires.
test('Replace existing answers keeps a value that already is the answer, and replaces a different one', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  const comp = new SelectNode(['Not Included', '$500 deductible', '$1,000 deductible'], { id: `Id_${randomUUID()}_20000_COMP`, value: '$1,000 deductible' });
  const coll = new SelectNode(['Not Included', '$500 deductible', '$1,000 deductible'], { id: `Id_${randomUUID()}_20001_COLL`, value: '$500 deductible' });
  const name = makeInput({ id: 'name', ariaLabel: 'Name' });
  name.value = 'Same';
  h.document.body.append(comp, coll, name);
  const changes = [];
  for (const el of [comp, coll, name]) el.addEventListener('change', () => changes.push(el.id));
  const steps = [
    { id: 'comp', selector: '[id$="_COMP"]', steps: ['Quote & Coverages'], path: 'geico.qCOMP', name: 'Comprehensive', kind: 'choice', value: '$1,000 deductible' },
    { id: 'coll', selector: '[id$="_COLL"]', steps: ['Quote & Coverages'], path: 'geico.qCOLL', name: 'Collision', kind: 'choice', value: '$1,000 deductible' },
    { id: 'name', selector: '#name', path: 'applicant.name', name: 'Name', value: 'Same' },
  ];
  const report = await h.kit.fill(steps, { maxRounds: 3, replaceChoices: true, overwrite: true });
  assert.deepEqual(plain(report.filled.map((x) => x.stepId)), ['coll']);
  assert.deepEqual(plain(report.kept.map((x) => x.stepId)), ['comp', 'name']);
  assert.equal(coll.value, '$1,000 deductible');
  assert.equal(comp.value, '$1,000 deductible');
  assert.ok(!changes.includes(comp.id) && !changes.includes('name'), `no event on a value that already is the answer: ${changes}`);
});

// FL live run 3, 2026-10-21: "with Click Continue when its done on, GEICO's should click Next".
// Only on its steps (never Quote & Coverages, whose Next leads to MVR & CLUE), never the chooser's
// Next (the add helpers' own), and per form and button: Vehicles is left by each unit's Next, then
// by Looks Good.
test('a Continue kept to steps, never inside the chooser, and continued per form and button', async () => {
  const advance = { text: '^(next|save and continue)$', steps: ['Business Class & USDOT', 'Vehicles'], notWithin: '[id^="Id_Chooser_"]', byForm: true };
  const plan = [{ id: 'zip', field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'text', value: '68102' }];
  const page = (step, { chooser = false } = {}) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, step);
    h.document.body.append(geicoBox('GiveZip', 1, '5-Digit ZIP Code'));
    const clicks = [];
    const next = gdsButton('Next');
    next.button.onclick = () => clicks.push('Next');
    if (chooser) {
      const box = new FakeNode('div', { id: 'Id_Chooser_123' });
      box.append(next.host);
      h.document.body.append(box);
    } else h.document.body.append(next.host);
    return { h, clicks };
  };
  let p = page('Business Class & USDOT');
  let report = await p.h.kit.fill(plan, { maxRounds: 4, advance });
  assert.deepEqual(plain([p.clicks, report.advanced, report.advanceKey]), [['Next'], 'Next', 'Business Class & USDOT@next']);
  // Continued there already (the panel's doneSteps hold its key): the agent's now.
  p = page('Business Class & USDOT');
  report = await p.h.kit.fill(plan, { maxRounds: 4, advance, doneSteps: ['Business Class & USDOT@next'] });
  assert.deepEqual(plain([p.clicks, report.advanced ?? null]), [[], null]);
  // Not one of its steps (Quote & Coverages), or a step that can't be read: never.
  p = page('Quote & Coverages');
  await p.h.kit.fill(plan, { maxRounds: 4, advance });
  assert.deepEqual(p.clicks, []);
  // The chooser's Next is never Continue.
  p = page('Vehicles', { chooser: true });
  report = await p.h.kit.fill(plan, { maxRounds: 4, advance });
  assert.deepEqual(plain([p.clicks, report.advanced ?? null]), [[], null]);
  // A unit's form: its key names the form, so the next unit's form is continued too.
  const formPage = (n) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Vehicles');
    const f = geicoVehicleForm(h, n);
    const clicks = [];
    const next = gdsButton('Next');
    next.button.onclick = () => clicks.push('Next');
    h.document.body.append(next.host);
    return { h, f, clicks };
  };
  const formPlan = [{ id: 'handy0', field: 'YesNoPreQuoteHaveFullVinActivity', steps: ['Vehicles'], path: 'vehicles[0].vin', name: 'VIN handy', kind: 'radio', value: 'Yes' }, ...vehicleFormPlan(0)];
  const first = formPage(85493);
  report = await first.h.kit.fill(formPlan, { maxRounds: 8, advance, units: geicoUnits(0, {}) });
  assert.equal(report.advanceKey, 'Vehicles@next@Id_YesNoPreQuoteHaveFullVinActivity_85493');
  const second = formPage(37768);
  report = await second.h.kit.fill(formPlan, { maxRounds: 8, advance, units: geicoUnits(0, {}), doneSteps: ['Vehicles@next@Id_YesNoPreQuoteHaveFullVinActivity_85493'] });
  assert.deepEqual(plain([second.clicks, report.advanceKey]), [['Next'], 'Vehicles@next@Id_YesNoPreQuoteHaveFullVinActivity_37768']);
  // Without byForm (AmWINS), a step is continued once, by its name, as before.
  p = page('Business Class & USDOT');
  report = await p.h.kit.fill(plan, { maxRounds: 4, advance: { text: '^next$' } });
  assert.deepEqual(plain([p.clicks, report.advanceKey ?? null]), [['Next'], null]);
});

// TNI, 2026-10-27 (answer to PR question V1): on GEICO, the owner the intake's only driver and not
// driving, the fill adds no driver, and the empty driver list's Looks Good would be clicked. GEICO's
// `noOtherDriver` item, which has no button, is a "needs you" blocker on Drivers & Incidents instead:
// Continue (Looks Good) waits for the agent.
test('GEICO\'s owner the only driver, not driving (V1): a needs-you item on Drivers & Incidents holds Looks Good', async () => {
  const record = { applicant: { owner1: 'Pat Owner', ownerDrives: false, ownerDrivesAnswered: true }, operations: {}, garaging: {}, coverage: {}, claims: {}, notes: {}, priorInsurance: [],
    vehicles: [], trailers: [], drivers: [{ first: 'Pat', last: 'Owner', excluded: null }] };
  const steps = (r) => buildPlan(r, geico, { vehicles: 0, drivers: 0, trailers: 0 }).filter((s) => s.kind === 'action' && s.action === 'noOtherDriver');
  const page = () => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Drivers & Incidents');
    const clicks = [];
    const looksGood = gdsButton('Looks Good');
    looksGood.button.onclick = () => clicks.push('Looks Good');
    h.document.body.append(looksGood.host);
    return { h, clicks };
  };
  // The list holds every unit GEICO's quote has (none): Looks Good is offered (`unitsListed`).
  const advance = advanceFor(geico, true);
  let p = page();
  let report = await p.h.kit.fill(steps(record), { maxRounds: 4, advance });
  assert.match(plain(report.noData)[0]?.note ?? '', /no driver besides the owner, who doesn't drive/);
  assert.ok(report.blockers.includes('needs you: Drivers'), Array.from(report.blockers).join(' | '));
  assert.deepEqual(plain([p.clicks, report.advanced ?? null]), [[], null]);
  // Counterexample: another driver to add, no item: Looks Good is clicked once the list is complete.
  const two = { ...record, drivers: [...record.drivers, { first: 'Casey', last: 'Example', excluded: null }] };
  assert.deepEqual(steps(two), []);
  p = page();
  report = await p.h.kit.fill(steps(two), { maxRounds: 4, advance });
  assert.deepEqual(plain(p.clicks), ['Looks Good']);
});

// GEICO draws a question a moment after an answer (the USDOT record's address check, after the
// USDOT number): with `quietMs`, the fill waits for the page to be quiet before it ends, and a
// question drawn meanwhile that no rule answers holds Continue (the agent's).
test('a Continue with quietMs waits for the page, and a question drawn meanwhile without an answer holds it', async () => {
  const advance = { text: '^next$', steps: ['Business Class & USDOT'], byForm: true, quietMs: 800 };
  const plan = [{ id: 'dot', field: 'GiveDepartmentOfTransportationNumber', path: 'applicant.dot', name: 'USDOT number', kind: 'text', value: '1234567' }];
  const page = (draws) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const dot = geicoBox('GiveDepartmentOfTransportationNumber', 11, 'What is the customer\'s USDOT number?');
    const clicks = [];
    const next = gdsButton('Next');
    next.button.onclick = () => clicks.push('Next');
    h.document.body.append(dot, next.host);
    if (draws) dot.addEventListener('change', () => setTimeout(() => h.document.body.append(gdsRadios('GiveExtendUsDotVerifyBusinessAddress', 12, 'Is this the customer\'s business?', [['Yes', 'Yes'], ['No', 'No']]).group), 200));
    return { h, clicks };
  };
  let p = page(true);
  let report = await p.h.kit.fill(plan, { maxRounds: 6, advance });
  assert.deepEqual(plain([p.clicks, report.advanced ?? null, report.filled.length]), [[], null, 1]);
  assert.ok(report.blockers.some((x) => x.startsWith('unfamiliar: ')), plain(report.blockers).join(' | '));
  // Nothing drawn after the answer: Continue.
  p = page(false);
  report = await p.h.kit.fill(plan, { maxRounds: 6, advance });
  assert.deepEqual(plain([p.clicks, report.advanced]), [['Next'], 'Next']);
});

// FL live run, 2026-10-23: GEICO drew team driving and the hazmat placard a moment after "more about
// the business" was answered, during the wait before Next. The fill never read them, the recorder
// took them as the fill's, and the agent answered them by hand.
const LATE_ADVANCE = { text: '^next$', steps: ['Business Class & USDOT'], byForm: true, quietMs: 800 };
const LATE_PLAN = [
  { id: 'more', field: 'GiveSecondaryBusinessDescription', path: 'x.more', name: 'More about the business', kind: 'text', value: 'Other For-Hire Trucking' },
  { id: 'team', field: 'TeamDrivingOrSlipSeatingYesNo', path: 'operations.teamDriving', name: 'Team driving', kind: 'bool', value: false },
  { id: 'placard', field: 'GiveAnyVehicleNeedHazardousMaterialPlacardYesNo', path: 'operations.hazPlacard', name: 'Hazmat placard', kind: 'bool', value: false },
];
// Business Class & USDOT, where team driving and the placard are drawn 400 ms after "more about the
// business" is answered (with `draws`), once that answer's own wait is over.
async function lateQuestionsFill(draws, { maxRounds = 10 } = {}) {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Business Class & USDOT');
  const more = geicoBox('GiveSecondaryBusinessDescription', 57011, 'Please give us a little more information about what the customer\'s business does.');
  const section = new FakeNode('div');
  const clicks = [];
  const next = gdsButton('Next');
  next.button.onclick = () => clicks.push('Next');
  h.document.body.append(more, section, next.host);
  const drawn = [
    gdsRadios('TeamDrivingOrSlipSeatingYesNo', 56811, 'Do any of your customer\'s vehicles require team driving or slip seating?', [['Yes', 'Yes'], ['No', 'No']]),
    gdsRadios('GiveAnyVehicleNeedHazardousMaterialPlacardYesNo', 36353, 'Do any of the customer\'s vehicles or loads require a hazardous material placard?', [['Yes', 'Yes'], ['No', 'No']]),
  ];
  if (draws) more.addEventListener('change', () => setTimeout(() => section.append(...drawn.map((d) => d.group)), 400));
  const started = clock.Date.now();
  const report = await h.kit.fill(LATE_PLAN, { maxRounds, advance: LATE_ADVANCE });
  return { report, clicks, drawn, ms: clock.Date.now() - started };
}

test('questions drawn while the fill waits for a quiet page are answered before Continue, with one wait', async () => {
  const late = await lateQuestionsFill(true);
  assert.deepEqual(plain(late.report.filled.map((x) => x.stepId)), ['more', 'team', 'placard']);
  assert.deepEqual(late.drawn.map((d) => d.hosts[1].hasAttribute('checked')), [true, true], 'No for both');
  assert.deepEqual(plain([late.clicks, late.report.advanced]), [['Next'], 'Next']);
  // Nothing drawn: the fill's wait for the quiet page is the one before Continue, not a second
  // (1440 ms here with one wait, 2280 ms with two).
  const quiet = await lateQuestionsFill(false);
  assert.deepEqual(plain([quiet.clicks, quiet.report.advanced]), [['Next'], 'Next']);
  assert.ok(quiet.ms < 2 * LATE_ADVANCE.quietMs + 200, `${quiet.ms} ms`);
});

// Review of #162: a fill whose last round was that wait ended without reading what the wait drew,
// and clicked Next with team driving and the placard unanswered. It stops at its round limit, as
// one still answering does, and Continue isn't clicked.
test('a fill whose rounds run out on its wait for a quiet page stops at the round limit, with no Continue', async () => {
  const { report, clicks } = await lateQuestionsFill(true, { maxRounds: 2 });
  assert.deepEqual(plain(report.filled.map((x) => x.stepId)), ['more']);
  assert.deepEqual(plain([clicks, report.advanced ?? null, report.halted, report.reason]),
    [[], null, true, 'Filling reached its round limit. Check the page before retrying.']);
});

// What the fill doesn't wait for itself, Continue's wait still watches: a fill that gave no answers
// (the USDOT number was there already) waits before Continue, and a question drawn meanwhile (the
// agent's own answer just before the fill drew it), which the fill never read, holds Continue.
test('a fill that gave no answers waits before Continue, and a question drawn meanwhile without an answer holds it', async () => {
  const run = async (draws) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const dot = geicoBox('GiveDepartmentOfTransportationNumber', 11, 'What is the customer\'s USDOT number?', { value: '1234567' });
    const clicks = [];
    const next = gdsButton('Next');
    next.button.onclick = () => clicks.push('Next');
    h.document.body.append(dot, next.host);
    // Drawn 0.7 s into the fill: after it read the page, during the wait before Continue.
    if (draws) setTimeout(() => h.document.body.append(gdsRadios('GiveExtendUsDotVerifyBusinessAddress', 12, 'Is this the customer\'s business?', [['Yes', 'Yes'], ['No', 'No']]).group), 700);
    const report = await h.kit.fill([{ id: 'dot', field: 'GiveDepartmentOfTransportationNumber', path: 'applicant.dot', name: 'USDOT number', kind: 'text', value: '1234567' }], { maxRounds: 6, advance: LATE_ADVANCE });
    return plain([clicks, report.advanced ?? null, report.filled.length, report.kept.length]);
  };
  assert.deepEqual(await run(true), [[], null, 0, 1]);
  assert.deepEqual(await run(false), [['Next'], 'Next', 0, 1]);
});

// Review of #162: after the agent's own Next (W43-13) the fill clicks no Continue, so it doesn't wait
// for a quiet page either. GEICO's spinner while it works on their Next kept the fill waiting up to
// 6 s, and the panel's fill for the next step waited on it.
test('after the agent\'s own Next, the fill doesn\'t wait for a quiet page before it ends', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Business Class & USDOT');
  const dot = geicoBox('GiveDepartmentOfTransportationNumber', 11, 'What is the customer\'s USDOT number?');
  const clicks = [];
  const next = gdsButton('Next');
  next.button.onclick = (e) => clicks.push(e?.isTrusted ? 'agent' : 'fill');
  const loader = new FakeNode('div', { id: 'page-load', className: 'loader-container' });
  loader._visible = false;
  h.document.body.append(dot, next.host, loader);
  // The agent's Next a moment after the answer, and GEICO's spinner a moment later while it works on it.
  dot.addEventListener('change', () => {
    setTimeout(() => {
      const event = { type: 'click', target: next.button, isTrusted: true, composedPath: () => [next.button, next.host] };
      next.button.dispatchEvent(event);
      next.button.onclick(event);
    }, 100);
    setTimeout(() => { loader._visible = true; }, 400);
    setTimeout(() => { loader._visible = false; }, 5000);
  });
  const started = clock.Date.now();
  const report = await h.kit.fill([{ id: 'dot', field: 'GiveDepartmentOfTransportationNumber', path: 'applicant.dot', name: 'USDOT number', kind: 'text', value: '1234567' }], { maxRounds: 6, advance: LATE_ADVANCE });
  const ms = clock.Date.now() - started;
  assert.deepEqual(plain([clicks, report.advanced ?? null, report.agentPressed]), [['agent'], null, true]);
  assert.ok(ms < 2000, `${ms} ms`);
});

// FL live run 4, 2026-10-21 (W43-13): the agent clicked Next while GEICO still worked, and a fill
// clicked Next on top of it. A button the agent clicks during a fill is that step's move: the fill
// clicks no Continue and no helper after it.
test('a button the agent clicks during a fill is the step\'s move: the fill clicks no Continue after it', async () => {
  const advance = { text: '^next$', steps: ['Business Class & USDOT'], byForm: true, quietMs: 800 };
  const plan = [{ id: 'dot', field: 'GiveDepartmentOfTransportationNumber', path: 'applicant.dot', name: 'USDOT number', kind: 'text', value: '1234567' }];
  const run = async (press) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const dot = geicoBox('GiveDepartmentOfTransportationNumber', 11, 'What is the customer\'s USDOT number?');
    const clicks = [];
    const next = gdsButton('Next');
    next.button.onclick = (e) => clicks.push(e?.isTrusted ? 'agent' : 'fill');
    // A section heading the agent may open meanwhile (GEICO's gds-accordion: a toggle, no move).
    const heading = new FakeNode('div', { attrs: { role: 'button', 'aria-expanded': 'false' } });
    const toggle = new FakeNode('button', { attrs: { 'aria-expanded': 'false' } });
    h.document.body.append(dot, next.host, heading, toggle);
    const target = { next: next.button, heading, toggle }[press];
    // The agent's click a moment after the answer (GEICO hasn't moved yet).
    dot.addEventListener('change', () => setTimeout(() => {
      const event = { type: 'click', target, isTrusted: true, composedPath: () => (press === 'next' ? [next.button, next.host] : [target]) };
      target.dispatchEvent(event);
      if (press === 'next') next.button.onclick(event);
    }, 200));
    const report = await h.kit.fill(plan, { maxRounds: 6, advance });
    return plain([clicks, report.advanced ?? null, report.agentPressed ?? null, report.blockers.filter((x) => /Continue is yours/.test(x)).length]);
  };
  // Their Next: no Next from the fill, and the panel is told why (a blocker, logged).
  assert.deepEqual(await run('next'), [['agent'], null, true, 1]);
  // A section heading or another toggle moves nothing: the fill's Next as usual.
  for (const press of ['heading', 'toggle']) assert.deepEqual(await run(press), [['fill'], 'Next', null, 0], press);
});

// Where each element is drawn, as a browser lays the page out (the fake DOM has none): a 100×40
// box per element down the page, one marked `_below` under the fold until it is scrolled to, and
// `over.set(el, node)` puts `node` (a dialog, a chat window) over that element.
function drawnPage(h, els) {
  h.context.innerWidth = 1200;
  h.context.innerHeight = 800;
  const over = new Map();
  const scrolled = [];
  els.forEach((el, i) => {
    el.getBoundingClientRect = () => ({ left: 10, top: (el._below && !scrolled.includes(el) ? 2000 : 10) + i * 50, width: 100, height: 40 });
    el.scrollIntoView = (options) => { assert.equal(options?.behavior, 'instant', 'at once: no smooth scroll between the looks'); scrolled.push(el); };
  });
  h.document.elementFromPoint = (x, y) => {
    const el = els.find((e) => {
      const r = e.getBoundingClientRect();
      return x >= r.left && x < r.left + r.width && y >= r.top && y < r.top + r.height;
    });
    return over.get(el) ?? el ?? h.document.body;
  };
  return { over, scrolled };
}

const vinPlan = [
  { id: 'vin-step', selector: '#vin', path: 'vehicles[0].vin', kind: 'text', value: '1FTBR3X87MKA12345' },
  { id: 'lookup', kind: 'action', action: 'lookupVin:0', text: '^lookup vin$', pages: [], after: ['vehicles[0].vin'], afterActions: [], afterPages: [], unless: [], immediate: true },
];

// From comparing the extension with MetaMask's and browser-harness's checks before a click
// (2026-10-22): a script's click reaches a button under a dialog, a message or a chat window, where
// the agent's wouldn't, and the page may not expect it.
test('Continue with something open over it is not clicked, and the report says so', async () => {
  const run = async ({ open = false, below = false } = {}) => {
    const h = harness({ search: '?pageName=AddVehicle' });
    const vin = makeInput({ id: 'vin', ariaLabel: 'VIN' });
    h.document.body.append(vin);
    const next = addButton(h, 'Continue');
    next.onclick = () => { next._clicked = true; };
    next._below = below;
    const { over, scrolled } = drawnPage(h, [vin, next]);
    if (open) over.set(next, h.document.body.append(new FakeNode('div', { className: 'chat-window' })));
    const report = await h.kit.fill(vinPlan.slice(0, 1), { maxRounds: 3, advance: { text: '^continue$' } });
    return plain([!!next._clicked, report.advanced ?? null, report.covered ?? null, report.blockers.filter((b) => /open over Continue/.test(b)).length, scrolled.length]);
  };
  // Under it: looked at again in the middle of the screen, still under it, not clicked.
  assert.deepEqual(await run({ open: true }), [false, null, true, 1, 1]);
  // Nothing over it: clicked as before, nothing scrolled.
  assert.deepEqual(await run(), [true, 'Continue', null, 0, 0]);
  // Below the fold: scrolled to the middle, then clicked.
  assert.deepEqual(await run({ below: true }), [true, 'Continue', null, 0, 1]);
});

test('a helper with something open over it waits, holding Continue, and is clicked once it is closed', async () => {
  const h = harness({ search: '?pageName=AddVehicle' });
  const vin = makeInput({ id: 'vin', ariaLabel: 'VIN' });
  h.document.body.append(vin);
  const lookup = addButton(h, 'Lookup VIN');
  lookup.onclick = () => { lookup._clicked = (lookup._clicked ?? 0) + 1; };
  const next = addButton(h, 'Continue');
  next.onclick = () => { next._clicked = true; };
  const { over } = drawnPage(h, [vin, lookup, next]);
  over.set(lookup, h.document.body.append(new FakeNode('div', { className: 'chat-window' })));
  let report = await h.kit.fill(vinPlan, { maxRounds: 6, advance: { text: '^continue$' } });
  assert.equal(lookup._clicked, undefined, 'not clicked through it');
  assert.deepEqual(plain(report.blocked.map((b) => [b.id, b.why])), [['lookupVin:0', 'something on the page is open over it']]);
  assert.deepEqual(plain(report.coveredHelpers), ['Lookup VIN'], 'named for the panel');
  assert.equal(next._clicked, undefined, 'Continue waits for it');
  // The agent closed it: the next fill clicks the helper, then Continue.
  over.clear();
  report = await h.kit.fill(vinPlan, { maxRounds: 6, advance: { text: '^continue$' } });
  assert.deepEqual(plain([lookup._clicked, report.blocked.length, !!next._clicked, report.coveredHelpers ?? null]), [1, 0, true, null]);
});

// A GEICO button draws its words through a slot: what is at its centre is its own text, in the
// page, or its host. Neither is over it.
test('a button drawn in a shadow root is not covered by its own host or the words its slot shows', async () => {
  for (const at of ['host', 'words']) {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const dot = geicoBox('GiveDepartmentOfTransportationNumber', 11, 'What is the customer\'s USDOT number?');
    const next = gdsButton('');
    const words = new FakeNode('span', { textContent: 'Next' });
    next.host.append(words);
    words.assignedSlot = next.button.children[1].children[0];
    h.document.body.append(dot, next.host);
    const { over } = drawnPage(h, [dot, next.button]);
    over.set(next.button, at === 'host' ? next.host : words);
    const clicks = [];
    next.button.onclick = () => clicks.push('Next');
    const plan = [{ id: 'dot', field: 'GiveDepartmentOfTransportationNumber', path: 'applicant.dot', name: 'USDOT number', kind: 'text', value: '1234567' }];
    const report = await h.kit.fill(plan, { maxRounds: 6, advance: { text: '^next$', steps: ['Business Class & USDOT'], byForm: true } });
    assert.deepEqual(plain([clicks, report.covered ?? null]), [['Next'], null], at);
  }
});

// A custom element as a browser has it before the page defines it (`:not(:defined)`, which the fake
// DOM doesn't match), until `defined()` says it is.
function notDefinedYet(node, defined = () => false) {
  node.matches = (selector) => (selector === ':not(:defined)' ? !defined() : FakeNode.prototype.matches.call(node, selector));
  return node;
}

// GEICO draws its questions with its own components (gds-*, the carrier's `components`): until the
// page's script defines one, nothing of it is drawn, and defining it draws it with no change the kit
// is told of. Each is waited for up to 3 s from when a wait first saw it, so one the page never
// defines holds nothing longer; one that isn't the carrier's (another extension's) isn't waited for.
test('a quiet page is one whose components are all defined, each waited for up to 3 s', async () => {
  const advance = { text: '^next$', steps: ['Business Class & USDOT'], byForm: true, quietMs: 800 };
  const plan = [{ id: 'dot', field: 'GiveDepartmentOfTransportationNumber', path: 'applicant.dot', name: 'USDOT number', kind: 'text', value: '1234567' }];
  const run = async ({ definedAfter = null, tags = ['gds-chat', 'gds-survey'] } = {}) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const dot = geicoBox('GiveDepartmentOfTransportationNumber', 11, 'What is the customer\'s USDOT number?');
    const clicks = [];
    const next = gdsButton('Next');
    next.button.onclick = () => clicks.push('Next');
    // The address check's component, not defined yet, and widgets the page never defines.
    let defined = false;
    const pending = notDefinedYet(new FakeNode('gds-address-check'), () => defined);
    const widgets = tags.map((tag) => notDefinedYet(new FakeNode(tag)));
    h.document.body.append(dot, next.host, ...(definedAfter != null ? [pending] : []), ...widgets);
    if (definedAfter != null) {
      setTimeout(() => {
        defined = true;
        pending.remove();
        h.document.body.append(gdsRadios('GiveExtendUsDotVerifyBusinessAddress', 12, 'Is this the customer\'s business?', [['Yes', 'Yes'], ['No', 'No']]).group);
      }, definedAfter);
    }
    const start = clock.Date.now();
    const report = await h.kit.fill(plan, { maxRounds: 6, advance });
    return { clicks: plain(clicks), advanced: report.advanced ?? null, halted: report.halted, took: clock.Date.now() - start };
  };
  // Defined after 2.5 s, drawing a question without an answer: waited for, and it holds Next.
  const late = await run({ definedAfter: 2500 });
  assert.deepEqual([late.clicks, late.advanced], [[], null]);
  // Never defined: waited for 3 s, all together, then Next as usual.
  const never = await run();
  assert.deepEqual([never.clicks, never.advanced], [['Next'], 'Next']);
  assert.ok(never.took >= 3000 && never.took < 6000, `took ${never.took} ms`);
  // Another extension's elements: not the carrier's, not waited for.
  const other = await run({ tags: ['grammarly-extension', 'grammarly-popups'] });
  assert.deepEqual([other.clicks, other.halted], [['Next'], false]);
  assert.ok(other.took < 3000, `took ${other.took} ms`);
});

// Review of PR 430: a recording's look at the components (lastHeld) started their 3 s from the
// wait's first poll, not from when the page went quiet, so a recorded fill stopped waiting for a
// component sooner than an unrecorded one. Recording a fill doesn't change how long it waits.
test('a recorded fill waits for an undefined component as long as an unrecorded one', async () => {
  const plan = [{ id: 'dot', field: 'GiveDepartmentOfTransportationNumber', path: 'applicant.dot', name: 'USDOT number', kind: 'text', value: '1234567' }];
  const run = async (trace) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
    geicoBar(h, 'Business Class & USDOT');
    h.document.body.append(geicoBox('GiveDepartmentOfTransportationNumber', 11, 'What is the customer\'s USDOT number?'), notDefinedYet(new FakeNode('gds-address-check')));
    // The page keeps drawing for 2 s before it goes quiet.
    const start = clock.Date.now();
    h.context.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return clock.Date.now() - start < 2000 ? [{}] : []; } };
    await h.kit.fill(plan, { maxRounds: 2, ...(trace ? { trace: true } : {}) });
    return clock.Date.now() - start;
  };
  const plainRun = await run(false);
  const traced = await run(true);
  assert.ok(plainRun >= 4500, `unrecorded: ${plainRun} ms, 3 s after the page went quiet`);
  assert.ok(Math.abs(traced - plainRun) < 500, `recorded ${traced} ms, unrecorded ${plainRun} ms`);
});

// A wait with a limit of 3 s (after a helper click, after an answer) and a component that appears
// with it and is never defined: the wait for it ends at the limit, and the page counts as settled.
test('a component never defined doesn\'t make a short wait fail', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const vin = makeInput({ id: 'vin', ariaLabel: 'VIN' });
  h.document.body.append(vin);
  const lookup = addButton(h, 'Lookup VIN');
  lookup.onclick = () => { lookup._clicked = true; h.document.body.append(notDefinedYet(new FakeNode('gds-vin-result'))); };
  // Clicked in its round (not right after the VIN), so the page is waited for after it, 3 s at most.
  const report = await h.kit.fill([vinPlan[0], { ...vinPlan[1], immediate: false }], { maxRounds: 6 });
  assert.deepEqual([lookup._clicked, report.halted, report.reason ?? null], [true, false, null]);
});

// A frame inside the page reads the top's address when it may (the same origin): a fill meant for a
// page the top has left fills nothing there either. One that can't (another origin's) fills.
test('a frame inside the page fills nothing once the top frame shows another page', async () => {
  const plan = [{ id: 'zip-step', selector: '#zip', path: 'garaging.zip', kind: 'text', value: '17101' }];
  const frame = (top) => {
    const h = harness({ progressive: true, search: '?pageName=AddVehicle' });
    h.context.top = top;
    const zip = makeInput({ id: 'zip', ariaLabel: 'Zip code' });
    h.document.body.append(zip);
    return { h, zip };
  };
  const moved = frame({ location: { search: '?pageName=Drivers', pathname: '/rater', hash: '' } });
  let report = await moved.h.kit.fill(plan, { maxRounds: 2, expectPage: 'AddVehicle' });
  assert.deepEqual([report.pageMoved, moved.zip.value], ['Drivers', '']);
  const same = frame({ location: { search: '?pageName=AddVehicle', pathname: '/rater', hash: '' } });
  report = await same.h.kit.fill(plan, { maxRounds: 2, expectPage: 'AddVehicle' });
  assert.deepEqual([report.pageMoved ?? null, same.zip.value], [null, '17101']);
  const other = frame({ get location() { throw new Error('cross-origin'); } });
  report = await other.h.kit.fill(plan, { maxRounds: 2, expectPage: 'AddVehicle' });
  assert.deepEqual([report.pageMoved ?? null, other.zip.value], [null, '17101'], 'another origin: unknown, filled');
});

// FL live run 4, 2026-10-21 (W43-18, TNI): GEICO's pay plan is 11 Payments, one of the plans "View
// More Payment Plans" shows; the fill clicks View More, picks 11 Payments and prints, only once
// nothing on the page is left for the agent (Recalculate before it is the agent's: FL live run 6). `whenOffered`: a choice whose option isn't
// shown yet waits (a helper may show it) instead of failing; `whenClear`: a helper waits until the
// fill has left nothing for the agent.
test('a choice waits for its option to be offered, and a helper waits until nothing is left for the agent', async () => {
  const page = ({ leftOpen }) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Quote & Coverages');
    const plans = gdsRadios('GivePayPlanV2', 31, null, [['GEICO_PP_1Pay', 'Pay In Full'], ['GEICO_PP_9Pay', '9 Payments'], ['GEICO_PP_11Pay', '11 Payments']], { checked: 0 });
    for (const host of plans.hosts.slice(1)) { host._visible = false; host.input._visible = false; }
    const more = new FakeNode('a', { textContent: 'View More Payment Plans', attrs: { href: '#' } });
    const clicks = [];
    more.onclick = () => { clicks.push('more'); for (const host of plans.hosts) { host._visible = true; host.input._visible = true; } };
    const print = gdsButton('Print Quote Proposal');
    print.button.onclick = () => clicks.push('print');
    h.document.body.append(plans.group, more, print.host);
    if (leftOpen) h.document.body.append(gdsRadios('GiveMtcDoesTransportLiveAnimalsYesNo', 32, 'Does the insured transport live animals?', [['Yes', 'Yes'], ['No', 'No']]).group);
    return { h, plans, clicks };
  };
  const rules = [
    { field: 'GivePayPlanV2', path: 'geico.qGivePayPlanV2', name: 'Payment plan (TNI: 11 Payments)', kind: 'choice', source: 'standard', value: () => '11 Payments', whenOffered: true },
    { field: 'GiveMtcDoesTransportLiveAnimalsYesNo', name: 'Cargo: live animals', source: 'fact', note: 'Answer it yourself.' },
  ];
  const actions = [
    { id: 'morePayPlans', text: '^view more payment plans$', whenClear: true },
    { id: 'printProposal', text: '^print quote proposal$', whenClear: true, afterValue: ['geico.qGivePayPlanV2', '^11 payments'] },
  ];
  const plan = () => buildPlan(geicoRecord(), { id: 'geico', useGenericRules: false, rules, actions });
  // A question left for the agent: nothing clicked, and the plan not offered yet is no failure.
  let p = page({ leftOpen: true });
  let report = await p.h.kit.fill(plan(), { maxRounds: 8, replaceChoices: true });
  assert.deepEqual(plain([p.clicks, report.failed, report.noData.map((x) => x.key)]), [[], [], ['ref:GiveMtcDoesTransportLiveAnimalsYesNo']]);
  assert.ok(report.blocked.some((b) => b.id === 'morePayPlans' && /nothing left for you/.test(b.why)), JSON.stringify(report.blocked));
  // Nothing left: View More, 11 Payments, then Print.
  p = page({ leftOpen: false });
  report = await p.h.kit.fill(plan(), { maxRounds: 8, replaceChoices: true });
  assert.deepEqual(plain(p.clicks), ['more', 'print']);
  assert.equal(p.plans.inputs[2].checked, true);
  assert.deepEqual(plain(report.failed), []);
  // Never offered: the agent's, once the fill is done.
  p = page({ leftOpen: false });
  p.h.document.body.children.splice(p.h.document.body.children.indexOf(p.h.document.body.children.find((n) => n.tagName === 'A')), 1);
  report = await p.h.kit.fill(plan(), { maxRounds: 8, replaceChoices: true });
  assert.deepEqual(plain(report.noData.map((x) => [x.key, x.note])), [['ref:GivePayPlanV2', 'The page doesn\'t offer "11 Payments" here: pick it yourself.']]);
  // GEICO hides View More Payment Plans while the premium is out of date, and Recalculate is the
  // agent's (FL live run 6, 2026-10-21): the plan waits for it, not left for the agent.
  const premiumPlan = () => buildPlan(geicoRecord(), { id: 'geico', useGenericRules: false, rules, actions: actions.map((a) => ({ ...a, needsPremium: true })) });
  p = page({ leftOpen: false });
  p.h.document.body.children.splice(p.h.document.body.children.indexOf(p.h.document.body.children.find((n) => n.tagName === 'A')), 1);
  p.h.document.body.innerText = 'Please Recalculate Due To Coverage Change';
  report = await p.h.kit.fill(premiumPlan(), { maxRounds: 8, replaceChoices: true });
  assert.deepEqual(plain([p.clicks, report.noData.map((x) => x.key), report.failed]), [[], [], []]);
});

test('unitFormsNow says whether a unit form is new: its first question unanswered', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  const a = geicoVehicleForm(h, 85493);
  await h.kit.fill(vehicleFormPlan(0), { maxRounds: 6, units: geicoUnits(0, {}) });
  assert.deepEqual(plain(h.kit.unitFormsNow()), [{ list: 'vehicles', id: a.id, blank: true }]);
  a.marker.hosts[0].input.click();
  assert.deepEqual(plain(h.kit.unitFormsNow()), [{ list: 'vehicles', id: a.id, blank: false }]);
});

// FL live run 2, 2026-10-21: GEICO's VIN decode redrew the vehicle form and cleared the type the
// fill had just picked (the Cascadia's Tractor, three times). With `waitFor`, the type waits for the
// decoded year.
test('a step with waitFor is answered only once that question has its answer; one still waiting when the fill ends is reported', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  const year = geicoList('GiveYear', 11, 'Year', ['', '2016']);
  const type = geicoList('GiveOtherVehicleType', 12, 'Which of the following best describes the customer\'s vehicle?', ['', 'Dump Truck', 'Tractor']);
  h.document.body.append(year, type);
  const step = { id: 'type', field: 'GiveOtherVehicleType', path: 'geico.qGiveOtherVehicleType', name: 'Vehicle type', kind: 'choice', value: 'Tractor', waitFor: 'GiveYear' };
  let typeAtDecode = null;
  // The decode answers later, redrawing the form: whatever type was picked before it is cleared.
  setTimeout(() => { typeAtDecode = type.value; year.value = '2016'; type.value = ''; }, 900);
  let report = await h.kit.fill([step], { maxRounds: 30 });
  assert.equal(typeAtDecode, '', 'nothing picked before the decode');
  assert.equal(type.value, 'Tractor');
  assert.deepEqual([report.filled.length, report.failed.length], [1, 0]);

  // The decode never comes before the fill's rounds run out: the type is unanswered, and said so.
  const h2 = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h2, 'Vehicles');
  const type2 = geicoList('GiveOtherVehicleType', 22, 'Which of the following best describes the customer\'s vehicle?', ['', 'Dump Truck', 'Tractor']);
  h2.document.body.append(geicoList('GiveYear', 21, 'Year', ['', '2016']), type2);
  report = await h2.kit.fill([step], { maxRounds: 2 });
  assert.equal(type2.value, '');
  assert.deepEqual(plain(report.failed.map((x) => [x.key, x.reason])), [['ref:GiveOtherVehicleType', 'the page was still working on this question; check it']]);

  // A VIN GEICO doesn't decode: the year stays empty. Answered once the wait runs out, and a later
  // fill of the same form doesn't wait for that year again.
  const h4 = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h4, 'Vehicles');
  const type4 = geicoList('GiveOtherVehicleType', 42, 'Which of the following best describes the customer\'s vehicle?', ['', 'Dump Truck', 'Tractor']);
  h4.document.body.append(geicoList('GiveYear', 41, 'Year', ['', '2016']), type4);
  let started = clock.Date.now();
  report = await h4.kit.fill([step], { maxRounds: 60 });
  assert.equal(type4.value, 'Tractor');
  assert.deepEqual([report.failed.length, clock.Date.now() - started >= 8000], [0, true], 'waited out, then answered');
  type4.value = '';
  started = clock.Date.now();
  report = await h4.kit.fill([step], { maxRounds: 60 });
  assert.equal(type4.value, 'Tractor');
  assert.ok(clock.Date.now() - started < 2000, `the next fill waited ${clock.Date.now() - started} ms`);

  // No such question on the page yet: GEICO draws the decoded year only when its decode comes back
  // (FL live run 3, 2026-10-21), so it is waited for too. One never drawn is waited out, then
  // answered, and not waited for again on that form.
  const h3 = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h3, 'Vehicles');
  const type3 = geicoList('GiveOtherVehicleType', 32, 'Which of the following best describes the customer\'s vehicle?', ['', 'Dump Truck', 'Tractor']);
  h3.document.body.append(type3);
  report = await h3.kit.fill([step], { maxRounds: 3 });
  assert.deepEqual([type3.value, report.failed.length], ['', 1], 'still waiting when its rounds ran out');
  started = clock.Date.now();
  report = await h3.kit.fill([step], { maxRounds: 60 });
  assert.deepEqual([type3.value, report.failed.length, clock.Date.now() - started >= 8000], ['Tractor', 0, true]);
  type3.value = '';
  started = clock.Date.now();
  await h3.kit.fill([step], { maxRounds: 60 });
  assert.equal(type3.value, 'Tractor');
  assert.ok(clock.Date.now() - started < 2000, `the next fill waited ${clock.Date.now() - started} ms`);
});

// FL live run 3, 2026-10-21: the fill typed the VIN and picked Delivery Van at once; GEICO drew the
// decoded year 1.5 s later and cleared the type, distance and personal use. On the semi truck the
// year came in during the fill and the type list was filled again a moment after the fill's last
// look: Tractor was gone, and the agent picked it again.
test('a waitFor question drawn late is waited for; what it redraws a moment later is waited out, and a cleared answer is given again', async () => {
  const typeStep = { id: 'type', field: 'GiveOtherVehicleType', path: 'geico.qGiveOtherVehicleType', name: 'Vehicle type', kind: 'choice', value: 'Tractor', waitFor: 'GiveYear' };
  const distanceStep = { id: 'distance', field: 'GiveFarthestOneWayDistance', path: 'geico.qGiveFarthestOneWayDistance', name: 'Distance', kind: 'choice', value: '101-200', waitFor: 'GiveYear' };
  const TYPES = ['', 'Dump Truck', 'Tractor'];
  // The decode: the year drawn with its value, then (`lag` ms later) the type list drawn anew and
  // the distance emptied.
  const decodingPage = (lag) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Vehicles');
    const type = geicoList('GiveOtherVehicleType', 12, 'Which of the following best describes the customer\'s vehicle?', TYPES);
    const distance = geicoList('GiveFarthestOneWayDistance', 13, 'How far?', ['', '0-100', '101-200']);
    h.document.body.append(type, distance);
    const seen = {};
    setTimeout(() => {
      const year = geicoList('GiveYear', 11, 'Year', ['', '2016']);
      year.value = '2016';
      h.document.body.append(year);
      setTimeout(() => { seen.typeAtRedraw = type.value; type.value = ''; distance.value = ''; }, lag);
    }, 1500);
    return { h, type, distance, seen };
  };
  const p = decodingPage(300);
  const report = await p.h.kit.fill([typeStep, distanceStep], { maxRounds: 60 });
  assert.equal(p.seen.typeAtRedraw, '', 'nothing picked before the redraw');
  assert.deepEqual([p.type.value, p.distance.value, report.failed.length], ['Tractor', '101-200', 0]);

  // The year already in, and the type list drawn anew just after the fill's last answer: the fill's
  // last look, once the page has gone quiet, gives it again.
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  const type = geicoList('GiveOtherVehicleType', 22, 'Which of the following best describes the customer\'s vehicle?', TYPES);
  const year = geicoList('GiveYear', 21, 'Year', ['', '2016']);
  year.value = '2016';
  h.document.body.append(year, type);
  let cleared = 0;
  type.addEventListener('change', () => { if (!cleared++) setTimeout(() => { type.value = ''; }, 300); });
  const again = await h.kit.fill([typeStep], { maxRounds: 60 });
  assert.deepEqual([type.value, cleared, again.filled.length, again.failed.length], ['Tractor', 2, 1, 0]);
  // A plan that waits on nothing takes no last look: an answer cleared after the fill stays for the
  // follow-up, as before.
  const plainPage = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(plainPage, 'Vehicles');
  const plainType = geicoList('GiveOtherVehicleType', 32, 'Which of the following best describes the customer\'s vehicle?', TYPES);
  plainPage.document.body.append(plainType);
  let plainCleared = 0;
  plainType.addEventListener('change', () => { if (!plainCleared++) setTimeout(() => { plainType.value = ''; }, 300); });
  await plainPage.kit.fill([{ ...typeStep, waitFor: null }], { maxRounds: 60 });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual([plainType.value, plainCleared], ['', 1], 'cleared after the fill ended: left to the follow-up');
});

// FL live run 2: a leased vehicle's collision row offers only "Not Included" until its comprehensive
// is chosen, and the fill gave up on rows 1 and 2 before GEICO drew their deductibles.
test('a list whose only option shows twice is still loading: waited for; a full list without the answer fails at once', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  const coll = geicoList('GiveCollision', 41, 'Collision', [{ text: 'Not Included', value: '' }, { text: 'Not Included', value: 'NI' }]);
  h.document.body.append(coll);
  setTimeout(() => { for (const text of ['$500 deductible', '$1,000 deductible']) { const o = new OptionNode(text); coll.options.push(o); coll.append(o); } }, 700);
  const step = { id: 'coll', field: 'GiveCollision', path: 'geico.qCOLL', name: 'Collision', kind: 'choice', value: '$1,000 deductible' };
  let report = await h.kit.fill([step], { maxRounds: 30 });
  assert.equal(coll.value, '$1,000 deductible');
  assert.deepEqual([report.filled.length, report.failed.length], [1, 0]);

  const h2 = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h2, 'Quote & Coverages');
  h2.document.body.append(geicoList('GiveCollision', 51, 'Collision', ['Not Included', '$500 deductible']));
  const t0 = Date.now();
  report = await h2.kit.fill([step], { maxRounds: 30 });
  assert.ok(Date.now() - t0 < 2000, 'no wait');
  assert.deepEqual(plain(report.failed.map((x) => [x.code, x.reason])), [['option.no-match', 'no option matches "$1,000 deductible"']]);
});

// Audit 2026-11-07, LEARN-09: the kit's failures carry a stable code (types.js FailCode), which the
// kit branches on and the usage log keeps, so rewording a message changes neither. Every object the
// kit or a carrier's page code gives with a `reason` key gives a `code` beside it.
test('every failure the fill engine gives carries a code beside its reason', () => {
  const root = new URL('../', import.meta.url);
  const dir = (d) => fs.readdirSync(new URL(d, root)).filter((f) => f.endsWith('.js')).map((f) => `${d}${f}`);
  const files = [...dir('src/kit/'), ...dir('src/kit/drivers/'), ...dir('src/content/carriers/')];
  const codes = fs.readFileSync(new URL('types.js', root), 'utf8').match(/@typedef \{([^}]*)\} FailCode/)[1].match(/'[^']+'/g).map((c) => c.slice(1, -1));
  const missing = [];
  const used = new Set();
  for (const f of files) {
    // Comments out: a typedef or a note names `reason` too.
    const src = fs.readFileSync(new URL(f, root), 'utf8').split('\n').map((l) => (/^\s*(\/\/|\*|\/\*\*)/.test(l) ? '' : l.replace(/\/\/ .*$/, ''))).join('\n');
    for (const m of src.matchAll(/code: (?:\/\*\* @type \{FailCode\} \*\/ \()?'([a-z.-]+)'/g)) used.add(m[1]);
    // `reason` as an object's key (`reason:`, or shorthand), not a value or an argument.
    for (const m of src.matchAll(/(?<![.\w$]|\$\{|:\s{0,3})reason(?=\s*[:,}])/g)) {
      let depth = 0, i = m.index, opener = null;
      for (; i >= 0; i--) {
        const ch = src[i];
        if (ch === '}' || ch === ')') depth++;
        else if (ch === '{' || ch === '(') { if (depth === 0) { opener = ch; break; } depth--; }
      }
      if (opener === '{' && !/\bcode\b/.test(src.slice(i, m.index))) missing.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(missing, [], 'a failure without a code');
  assert.deepEqual([...used].filter((c) => !codes.includes(c)), [], 'a code types.js FailCode does not list');
  // A failure that still comes back without a code is `kit.uncoded`, never the kit's own error
  // (`kit.exception`), so it isn't counted as a defect (Claude on PR #402).
  const kit = ['src/kit/cursor.js', 'src/kit/pagekit.js'].map((f) => fs.readFileSync(new URL(f, root), 'utf8')).join('\n');
  assert.equal(/code \?\? 'kit\.exception'/.test(kit), false);
  assert.equal((kit.match(/code \?\? 'kit\.uncoded'/g) ?? []).length, 2);
});

// REC-09 (audit 2026-11-07): an agent's fill said nothing of its waits; only a recording did.
test('a fill tallies its waits by what they were for, as counts and ms only, recorded or not', async () => {
  const h = harness();
  const commodity = new SelectNode([{ text: 'Select one', value: '' }, { text: 'Consumer Goods', value: 'cg' }], { id: 'commodity', ariaLabel: 'Commodity category' });
  h.document.body.append(commodity);
  const report = await h.kit.fill([{ id: 'c', name: 'Commodity', label: 'Commodity category', value: 'Consumer Goods' }], { maxRounds: 2 });
  const waits = plain(report.waits);
  assert.ok(waits && Object.keys(waits).length >= 1, 'it waited, and says so');
  for (const [why, w] of Object.entries(waits)) {
    assert.match(why, /^[a-z-]{1,20}$/);
    assert.deepEqual(Object.keys(w).sort(), ['limit', 'ms', 'n', 'slack']);
    assert.ok(Object.values(w).every(Number.isSafeInteger) && w.n > 0 && w.limit <= w.n && w.slack <= w.ms, JSON.stringify(w));
  }
  // The tally ends with the fill (review of PR #476): the next fill's counts are its own, as on a
  // page that never filled.
  const total = (r) => Object.values(r.waits ?? {}).reduce((n, w) => n + w.n, 0);
  const again = await h.kit.fill([], { maxRounds: 1 });
  const fresh = harness();
  fresh.document.body.append(new SelectNode([{ text: 'Select one', value: '' }, { text: 'Consumer Goods', value: 'cg' }], { id: 'commodity', ariaLabel: 'Commodity category', value: 'cg' }));
  assert.equal(total(again), total(await fresh.kit.fill([], { maxRounds: 1 })));
});

// Review of PR #476: a wait that ran to its limit in a fill not recorded was left out of its tally.
test('a fill not recorded tallies a wait that ran to its limit too', async () => {
  const h = harness();
  const mask = new FakeNode('div', { className: 'x-loading-mask' });
  mask.setAttribute('class', 'x-loading-mask');
  h.document.body.append(mask);
  const report = await h.kit.fill([], { maxRounds: 1 });
  const waits = Object.values(plain(report.waits) ?? {});
  assert.ok(waits.some((w) => w.limit >= 1), JSON.stringify(report.waits));
  assert.ok(waits.every((w) => w.limit <= w.n));
});

// FL live run 5, 2026-10-21 (W43-21): GEICO cleared the business description when the agent
// answered the USDOT record question, and the next fill gave it again a second later: the page
// showed For Hire Trucking, but GEICO's Next refused it ("Please make a selection"). An answer an
// earlier fill gave that the page has since reset is given again only on a page quiet for a second.
test('an answer the page reset since an earlier fill is given again only once the page has been quiet for a second', async () => {
  const run = async (filledBefore, scope = null) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const description = new SelectNode([{ text: 'Please select', value: '' }, { text: 'For Hire Trucking', value: 'FHT' }], { id: 'Id_GivePrimaryBusinessDescription_11', ariaLabel: 'Please choose what best describes the customer\'s business.' });
    h.document.body.append(description);
    const observers = new Set();
    h.context.MutationObserver = class {
      constructor(fn) { this.fn = fn; }
      observe() { observers.add(this); }
      disconnect() { observers.delete(this); }
    };
    // GEICO still redrawing after the agent's answer: a change every 300 ms for 1.2 s.
    let lastDraw = clock.Date.now(), setAt = null;
    const draw = (n) => { h.document.body.append(new FakeNode('span')); lastDraw = clock.Date.now(); for (const o of observers) o.fn([]); if (n > 1) setTimeout(() => draw(n - 1), 300); };
    setTimeout(() => draw(4), 500);
    description.addEventListener('change', () => { setAt ??= clock.Date.now(); });
    const plan = [{ id: 'desc', field: 'GivePrimaryBusinessDescription', path: 'geico.qGivePrimaryBusinessDescription', name: 'Business description', kind: 'choice', value: 'For Hire Trucking', scope }];
    await h.kit.fill(plan, { maxRounds: 6, filledBefore });
    return { given: description.value, after: setAt - lastDraw };
  };
  const reset = await run(['ref:GivePrimaryBusinessDescription']);
  assert.equal(reset.given, 'FHT');
  assert.ok(reset.after >= 1000, `given again ${reset.after} ms after the page's last change`);
  // A question no fill answered before is answered as soon as the page settles, as before.
  const first = await run([]);
  assert.equal(first.given, 'FHT');
  assert.ok(first.after < 1000, `first answer waited ${first.after} ms`);
  // A vehicle's, driver's or trailer's question: the next unit's form reuses the keys, so an
  // earlier fill's key is no reset there.
  const nextUnit = await run(['ref:GivePrimaryBusinessDescription'], 'vehicle');
  assert.equal(nextUnit.given, 'FHT');
  assert.ok(nextUnit.after < 1000, `next unit's answer waited ${nextUnit.after} ms`);
});

// FL live run 5, 2026-10-21 (W43-23, TNI): GEICO's "Select up to four commodities" is a list taking
// several choices (a select2 <select multiple>). An answer names its options by their texts joined
// by "; ": exactly those are picked, each must be offered, and the same picks in any order agree.
class MultiSelectNode extends SelectNode {
  constructor(options, props = {}) { super(options, props); this.multiple = true; }
  get selectedOptions() { return this.options.filter((o) => o.selected); }
}
test('a list taking several choices gets exactly the answer\'s options, each offered', async () => {
  const page = (picked = []) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Quote & Coverages');
    const list = new MultiSelectNode(['Consumer Goods - Other Consumer Goods', 'Refrigerated Goods - Dairy', 'Refrigerated Goods - Frozen Seafood', 'Aircraft/Auto/Boats - Automobiles'],
      { id: 'Id_GiveMtcHaulingCommoditiesCollect_30463', ariaLabel: 'Select up to four commodities the customer hauls the most' });
    for (const o of list.options) o.selected = picked.includes(o.text);
    let changes = 0;
    list.addEventListener('change', () => { changes += 1; });
    h.document.body.append(list);
    return { h, list, changes: () => changes };
  };
  const step = (value) => [{ id: 'commodities', field: 'GiveMtcHaulingCommoditiesCollect', path: 'geico.qGiveMtcHaulingCommoditiesCollect', name: 'Cargo commodities', kind: 'choice', value }];
  const picked = (list) => list.options.filter((o) => o.selected).map((o) => o.text);
  let p = page();
  let report = await p.h.kit.fill(step('Refrigerated Goods - Dairy; Refrigerated Goods - Frozen Seafood'), { maxRounds: 4 });
  assert.deepEqual(picked(p.list), ['Refrigerated Goods - Dairy', 'Refrigerated Goods - Frozen Seafood']);
  assert.deepEqual([report.filled.length, report.failed.length, p.changes()], [1, 0, 1]);
  // One not offered: nothing picked, and the agent is told which.
  p = page();
  report = await p.h.kit.fill(step('Refrigerated Goods - Dairy; Consumer Goods - Pharmaceuticals (Over The Counter)'), { maxRounds: 4 });
  assert.deepEqual(picked(p.list), []);
  assert.match(report.failed[0]?.reason ?? '', /no option matches "Consumer Goods - Pharmaceuticals \(Over The Counter\)"/);
  // Already the answer, in another order: kept, nothing fired.
  p = page(['Refrigerated Goods - Frozen Seafood', 'Refrigerated Goods - Dairy']);
  report = await p.h.kit.fill(step('Refrigerated Goods - Dairy; Refrigerated Goods - Frozen Seafood'), { maxRounds: 4 });
  assert.deepEqual([report.kept.length, report.filled.length, p.changes()], [1, 0, 0]);
  // One option (an AI suggestion the agent approves is one option): that one.
  p = page();
  await p.h.kit.fill(step('Aircraft/Auto/Boats - Automobiles'), { maxRounds: 4 });
  assert.deepEqual(picked(p.list), ['Aircraft/Auto/Boats - Automobiles']);
  // A disabled option isn't offered: nothing picked.
  p = page();
  p.list.options[1].disabled = true;
  report = await p.h.kit.fill(step('Refrigerated Goods - Dairy; Refrigerated Goods - Frozen Seafood'), { maxRounds: 4 });
  assert.deepEqual(picked(p.list), []);
  assert.match(report.failed[0]?.reason ?? '', /no option matches "Refrigerated Goods - Dairy"/);
  // An option whose own text has "; " in it is one pick, given and read back as one.
  p = page();
  const both = new OptionNode('Building Materials; Lumber');
  p.list.options.push(both);
  p.list.append(both);
  report = await p.h.kit.fill(step('Building Materials; Lumber; Refrigerated Goods - Dairy'), { maxRounds: 4 });
  assert.deepEqual(picked(p.list), ['Refrigerated Goods - Dairy', 'Building Materials; Lumber']);
  assert.deepEqual([report.filled.length, report.failed.length], [1, 0]);
  report = await p.h.kit.fill(step('Refrigerated Goods - Dairy; Building Materials; Lumber'), { maxRounds: 4 });
  assert.deepEqual([report.kept.length, report.filled.length], [1, 0]);
});

// FL live run 5, 2026-10-21 (W43-24, TNI): "Is this the customer's business?" under GEICO's USDOT
// record is Yes when the record shows the intake's house number, street and ZIP (`labelHas`).
test('an answer given only when the question\'s own text shows the intake\'s words', async () => {
  const run = async (record) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const verify = gdsRadios('GiveExtendUsDotVerifyBusinessAddress', 12, `ACME FREIGHT LLC ${record} Is this the customer's business?`, [['Yes', 'Yes'], ['No', 'No']]);
    h.document.body.append(verify.group);
    const plan = [{ id: 'verify', field: 'GiveExtendUsDotVerifyBusinessAddress', path: 'geico.qGiveExtendUsDotVerifyBusinessAddress', name: 'USDOT record is the client\'s business', kind: 'bool', value: true,
      labelHas: ['4521', 'Ocean', '33139'], labelNote: 'Check GEICO\'s USDOT record against the client\'s business, then answer it yourself.' }];
    const report = await h.kit.fill(plan, { maxRounds: 3 });
    return [verify.hosts.map((x) => x.input.checked), report.noData.map((x) => x.note)];
  };
  assert.deepEqual(plain(await run('4521 OCEAN BLVD, MIAMI BEACH, FL 33139')), [[true, false], []]);
  // Another house number, street or ZIP: the agent's.
  for (const record of ['4523 OCEAN BLVD, MIAMI BEACH, FL 33139', '4521 COLLINS AVE, MIAMI BEACH, FL 33139', '4521 OCEAN BLVD, MIAMI, FL 33140', '14521 OCEAN BLVD, FL 33139']) {
    assert.deepEqual(plain(await run(record)), [[false, false], ['Check GEICO\'s USDOT record against the client\'s business, then answer it yourself.']], record);
  }
});

// W43-46 (TNI, 2026-10-22): live GEICO draws the record one element per line with nothing between
// them, so the legend's text ran the business name into the house number ("ACME FREIGHT LLC4521
// OCEAN BLVD") and the record was never recognised (7 of 7 quotes). The lines are read apart.
test('GEICO USDOT record drawn line by line is matched with its lines apart', async () => {
  const run = async (lines, { textNodes = false } = {}) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const verify = gdsRadios('GiveExtendUsDotVerifyBusinessAddress', 12, null, [['Yes', 'Yes'], ['No', 'No']]);
    const legend = new FakeNode('span', { attrs: { slot: 'legend' } });
    const record = new FakeNode('span');
    if (textNodes) {
      // <span>ACME FREIGHT LLC<br>4521 OCEAN BLVD<br>…</span>: text nodes split by <br>, glued in textContent.
      record.textContent = lines.join('');
      record.childNodes = lines.flatMap((line, i) => [...(i ? [new FakeNode('br')] : []), { nodeType: 3, nodeValue: line }]);
    } else {
      for (const line of lines) record.append(new FakeNode('span', { textContent: line }));
    }
    legend.append(new FakeNode('span', { textContent: 'USDOT Information' }), record);
    verify.group.append(legend);
    h.document.body.append(verify.group);
    const plan = [{ id: 'verify', field: 'GiveExtendUsDotVerifyBusinessAddress', path: 'geico.qGiveExtendUsDotVerifyBusinessAddress', name: 'USDOT record is the client\'s business', kind: 'bool', value: true,
      labelHas: ['4521', 'Ocean', '33139'], labelNote: 'Check GEICO\'s USDOT record against the client\'s business, then answer it yourself.' }];
    const report = await h.kit.fill(plan, { maxRounds: 3 });
    return plain([verify.hosts.map((x) => x.input.checked), report.noData.length]);
  };
  const lines = ['ACME FREIGHT LLC', '4521 OCEAN BLVD, STE 2', 'MIAMI BEACH, FL, 33139'];
  assert.deepEqual(await run(lines), [[true, false], 0]);
  assert.deepEqual(await run(lines, { textNodes: true }), [[true, false], 0]);
  // Another house number, street or ZIP on the record stays the agent's, read either way.
  for (const other of [['ACME FREIGHT LLC', '4523 OCEAN BLVD', 'MIAMI BEACH, FL, 33139'], ['ACME FREIGHT LLC', '4521 COLLINS AVE', 'MIAMI BEACH, FL, 33139'], ['ACME FREIGHT LLC', '4521 OCEAN BLVD', 'MIAMI, FL, 33140']]) {
    assert.deepEqual(await run(other), [[false, false], 1], other.join(' / '));
    assert.deepEqual(await run(other, { textNodes: true }), [[false, false], 1], other.join(' / '));
  }
  // A house number really glued to other words on one line is still not the intake's number.
  assert.deepEqual(await run(['ACME FREIGHT LLC4521 OCEAN BLVD', 'MIAMI BEACH, FL, 33139']), [[false, false], 1]);
});

// FL live run 5, 2026-10-21 (W43-25): on the gateway's Search Products window Commercial
// Auto/Trucking was ticked, but another product's box was listed as unfamiliar. Each of the other
// products' boxes is known and left alone, and Commercial Auto is the only one ticked.
test('GEICO Search Products: Commercial Auto ticked, every other product known and left alone', async () => {
  const run = async (ids) => {
    const h = harness({ pathname: '/dashboard' });
    const boxes = ids.map((id) => makeInput({ type: 'checkbox', id, name: 'lob-selection', value: id }));
    h.document.body.append(...boxes);
    const plan = buildPlan({ ...geicoRecord(), garaging: { zip: '33139' } }, geico).filter((s) => !s.steps?.length);
    const report = await h.kit.fill(plan, { maxRounds: 3 });
    return plain([boxes.map((b) => b.checked), report.unknown.map((x) => x.key)]);
  };
  // The window as saved (NE): four products.
  assert.deepEqual(await run(['auto', 'commercial', 'cycle', 'umbrella']), [[false, true, false, false], []]);
  // More boxes than those (a product added, the window drawn twice): each known, none ticked again.
  assert.deepEqual(await run(['auto', 'commercial', 'cycle', 'umbrella', 'renters', 'commercial']), [[false, true, false, false, false, false], []]);
  // The window drawn twice with five products: ten boxes, still none unfamiliar.
  const five = ['auto', 'commercial', 'cycle', 'umbrella', 'renters'];
  assert.deepEqual(await run([...five, ...five]), [[false, true, false, false, false, false, false, false, false, false], []]);
});

// FL live run 6, 2026-10-21: GEICO's select2 lists take a pick only from select2's own events
// (select2:select, select2:unselect), never from a change of the hidden <select>: the commodity set
// on it showed, but GEICO never asked for the cargo limit, and the business description set so was
// refused at Next. A select2 list is picked as the agent picks: opened, the option's text typed in
// its search box, and the one result reading exactly that clicked. `took` is what GEICO received;
// `unlisted` options the list never shows (GEICO filtering them out). A slow page (W52-03): `drops`
// presses it ignores before one opens the list, `drawsAfter` ms between the list marked open and its
// dropdown drawn; `presses` counts the presses that reached it.
function geicoSelect2(h, select, { unlisted = [], drops = 0, drawsAfter = 0 } = {}) {
  select.className = 'select2-hidden-accessible';
  const took = [];
  const typed = [];
  const container = new FakeNode('span', { className: 'select2 select2-container' });
  const selection = new FakeNode('span', { className: `select2-selection select2-selection--${select.multiple ? 'multiple' : 'single'}` });
  const rendered = new FakeNode('ul', { className: 'select2-selection__rendered' });
  const inline = select.multiple ? makeInput({ type: 'search', className: 'select2-search__field' }) : null;
  selection.append(rendered);
  container.append(selection);
  h.document.body.append(select, container);
  let dropdown = null;
  const chips = () => {
    rendered.children = [];
    for (const o of select.options.filter((x) => (select.multiple ? x.selected : x.value === select.value))) {
      const chip = new FakeNode('li', { className: 'select2-selection__choice', attrs: { title: o.text }, textContent: o.text });
      const remove = new FakeNode('span', { className: 'select2-selection__choice__remove', textContent: '×' });
      remove.addEventListener('click', () => { o.selected = false; took.push(`-${o.text}`); chips(); });
      chip.append(remove);
      rendered.append(chip);
    }
    if (inline) rendered.append(inline);
  };
  const close = () => { dropdown?.remove(); dropdown = null; container.className = 'select2 select2-container'; if (inline) inline.value = ''; };
  const show = (term) => {
    const list = dropdown.querySelector(`#select2-${select.id}-results`);
    list.children = [];
    for (const o of select.options) {
      if (!o.value || unlisted.includes(o.text) || !o.text.toLowerCase().includes(term.toLowerCase())) continue;
      const li = new FakeNode('li', { className: 'select2-results__option', textContent: o.text, attrs: { 'aria-selected': String(select.multiple ? !!o.selected : o.value === select.value) } });
      li.addEventListener('mouseup', () => {
        if (select.multiple) o.selected = true; else select.value = o.value;
        took.push(o.text);
        chips();
        close();
      });
      list.append(li);
    }
  };
  let presses = 0;
  let drawing = false;
  // A press on a list already open (or opening) closes it, as select2 does; typing in a list's own
  // box only opens it.
  const press = () => {
    presses += 1;
    if (presses <= drops) return;
    if (dropdown || drawing) { drawing = false; close(); return; }
    open();
  };
  const open = () => {
    if (dropdown || drawing) return;
    container.className = 'select2 select2-container select2-container--open';
    if (drawsAfter) { drawing = true; clock.setTimeout(() => { if (drawing) { drawing = false; draw(); } }, drawsAfter); return; }
    draw();
  };
  const draw = () => {
    dropdown = new FakeNode('span', { className: 'select2-container select2-container--open' });
    const box = select.multiple ? null : makeInput({ type: 'search', className: 'select2-search__field' });
    if (box) { dropdown.append(box); box.addEventListener('input', () => { typed.push(box.value); show(box.value); }); }
    dropdown.append(new FakeNode('ul', { id: `select2-${select.id}-results`, className: 'select2-results__options' }));
    h.document.body.append(dropdown);
    show('');
  };
  if (inline) inline.addEventListener('input', () => { typed.push(inline.value); open(); show(inline.value); });
  selection.addEventListener(select.multiple ? 'click' : 'mousedown', press);
  chips();
  return { took, typed, get presses() { return presses; } };
}

test('GEICO select2 lists: the option typed in its search box and its one result clicked, never set on the hidden list', async () => {
  // A list of one choice (the business description): only "For Hire Trucking" is clicked, though
  // a longer description holds those words too.
  let h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Business Class & USDOT');
  const description = geicoList('GivePrimaryBusinessDescription', 64504, 'Please choose what best describes the customer\'s business.',
    [{ text: 'Please Select', value: '' }, { text: 'Food Truck', value: '311' }, { text: 'For Hire Trucking', value: '412' }, { text: 'For Hire Trucking (Local Moving)', value: '413' }]);
  let geicoSide = geicoSelect2(h, description);
  const describe = [{ id: 'desc', field: 'GivePrimaryBusinessDescription', path: 'geico.qGivePrimaryBusinessDescription', name: 'Business description', kind: 'choice', value: 'For Hire Trucking' }];
  let report = await h.kit.fill(describe, { maxRounds: 3 });
  assert.deepEqual(plain([geicoSide.typed, geicoSide.took, description.value, report.filled.length, report.failed]), [['For Hire Trucking'], ['For Hire Trucking'], '412', 1, []]);
  // Already the answer: nothing typed or clicked.
  report = await h.kit.fill(describe, { maxRounds: 3 });
  assert.deepEqual(plain([geicoSide.took, report.kept.length]), [['For Hire Trucking'], 1]);

  // A list taking several choices (the commodities): each typed and clicked; one already picked
  // that the answer doesn't name is taken off by its × first.
  const commodityList = (id) => new MultiSelectNode(['Consumer Goods - Other Consumer Goods', 'Consumer Goods - Pharmaceuticals (Over The Counter)', 'Refrigerated Goods - Dairy', 'Aircraft/Auto/Boats - Automobiles'],
    { id, ariaLabel: 'Select up to four commodities the customer hauls the most' });
  const step = (value) => [{ id: 'commodities', field: 'GiveMtcHaulingCommoditiesCollect', path: 'geico.qGiveMtcHaulingCommoditiesCollect', name: 'Cargo commodities', kind: 'choice', value }];
  const picked = (list) => list.options.filter((o) => o.selected).map((o) => o.text);
  h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  let commodities = commodityList('Id_GiveMtcHaulingCommoditiesCollect_76286');
  commodities.options[3].selected = true;
  geicoSide = geicoSelect2(h, commodities);
  report = await h.kit.fill(step('Consumer Goods - Other Consumer Goods; Refrigerated Goods - Dairy'), { maxRounds: 4, overwrite: true });
  assert.deepEqual(plain([geicoSide.typed, geicoSide.took]), [['Consumer Goods - Other Consumer Goods', 'Refrigerated Goods - Dairy'],
    ['-Aircraft/Auto/Boats - Automobiles', 'Consumer Goods - Other Consumer Goods', 'Refrigerated Goods - Dairy']]);
  assert.deepEqual(plain([picked(commodities), report.filled.length, report.failed]), [['Consumer Goods - Other Consumer Goods', 'Refrigerated Goods - Dairy'], 1, []]);

  // An option the list doesn't show when typed: nothing clicked, and the agent is told.
  h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  commodities = commodityList('Id_GiveMtcHaulingCommoditiesCollect_30463');
  geicoSide = geicoSelect2(h, commodities, { unlisted: ['Consumer Goods - Other Consumer Goods'] });
  report = await h.kit.fill(step('Consumer Goods - Other Consumer Goods'), { maxRounds: 3 });
  assert.deepEqual(plain([geicoSide.took, picked(commodities)]), [[], []]);
  assert.match(report.failed[0]?.reason ?? '', /didn't show "Consumer Goods - Other Consumer Goods" when it was typed/);
});

// W52-03 (0.9.45, 2026-12-08): on two slow GEICO fills the business description's search box
// hadn't opened within 3 s ("the list's search box didn't open; pick it yourself"); the next fill
// picked it. A press the page dropped is made once more; a list select2 already marked open is
// drawing its dropdown, and a second press would close it, so it is waited for.
test('a slow select2 list: a dropped press is made once more, a list still drawing is waited for, never pressed shut', async () => {
  const describe = [{ id: 'desc', field: 'GivePrimaryBusinessDescription', path: 'geico.qGivePrimaryBusinessDescription', name: 'Business description', kind: 'choice', value: 'For Hire Trucking' }];
  const page = (options) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const list = geicoList('GivePrimaryBusinessDescription', 64504, 'Please choose what best describes the customer\'s business.',
      [{ text: 'Please Select', value: '' }, { text: 'Food Truck', value: '311' }, { text: 'For Hire Trucking', value: '412' }]);
    return { h, list, side: geicoSelect2(h, list, options) };
  };

  // The first press dropped: pressed again after 3 s, then picked.
  let { h, list, side } = page({ drops: 1 });
  let report = await h.kit.fill(describe, { maxRounds: 3 });
  assert.deepEqual(plain([side.presses, side.took, list.value, report.failed]), [2, ['For Hire Trucking'], '412', []]);

  // Marked open at once, its dropdown drawn 4.5 s later: one press only, then picked.
  ({ h, list, side } = page({ drawsAfter: 4500 }));
  report = await h.kit.fill(describe, { maxRounds: 3 });
  assert.deepEqual(plain([side.presses, side.took, list.value, report.failed]), [1, ['For Hire Trucking'], '412', []]);

  // Never opens: two presses, nothing picked, and the agent is told.
  ({ h, list, side } = page({ drops: 99 }));
  report = await h.kit.fill(describe, { maxRounds: 1 });
  assert.equal(side.presses, 2);
  assert.deepEqual(plain([side.took, list.value]), [[], '']);
  assert.equal(report.failed[0]?.code, 'widget.unavailable');
});

// The fill's own select2 pick is a script's press, typing and click (untrusted): never the agent's,
// also as the agent presses the list's box (opening a list picks nothing).
test('the fill\'s own select2 pick is nobody\'s edit, also as the agent presses the list\'s box', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Business Class & USDOT');
  const description = geicoList('GivePrimaryBusinessDescription', 64504, 'Please choose what best describes the customer\'s business.',
    [{ text: 'Please Select', value: '' }, { text: 'Food Truck', value: '311' }, { text: 'For Hire Trucking', value: '412' }]);
  const side = geicoSelect2(h, description);
  const box = h.document.querySelector('.select2-selection');
  let agentPresses = 0;
  box.addEventListener('mousedown', (e) => {
    if (e.isTrusted) return;
    agentPresses += 1;
    box.dispatchEvent({ type: 'pointerdown', target: box, isTrusted: true });
  });
  const describe = [{ id: 'desc', field: 'GivePrimaryBusinessDescription', path: 'geico.qGivePrimaryBusinessDescription', name: 'Business description', kind: 'choice', value: 'For Hire Trucking' }];
  const report = await h.kit.fill(describe, { maxRounds: 3, replaceChoices: true });
  assert.deepEqual(plain([agentPresses, side.took, description.value, report.halted, report.protectedKeys, report.filled.length]),
    [1, ['For Hire Trucking'], '412', false, [], 1]);
});

// W43-37, Progressive Add Driver (FL, 2026-10-22): the form for the driver Progressive already had
// ("Questions about <first driver>") got the second driver's license state, CDL and number, the one
// the panel still had selected from another quote tab.
test('a driver form that names its driver is filled only for that driver', async () => {
  const unitName = (active) => ({ list: 'drivers', text: '^questions about (.+)$', names: [['JORDAN', 'SAMPLE'], ['CASEY', 'EXAMPLE']], active, label: ['Jordan Sample', 'Casey Example'][active] });
  const page = (heading) => {
    const h = harness();
    const license = makeInput({ id: 'license', ariaLabel: 'License number' });
    h.document.body.append(license);
    if (heading != null) h.document.body.innerText = `Driver\n${heading}\nLicense number`;
    return { h, license };
  };
  const plan = (i) => [{ id: 'license-step', selector: '#license', path: `drivers[${i}].license`, kind: 'text', value: `D${i}` }];

  let { h, license } = page('Questions about Jordan A. Sample');
  let report = await h.kit.fill(plan(1), { formUnit: unitName(1), maxRounds: 3 });
  assert.equal(report.halted, true);
  assert.equal(report.unitMismatch, true);
  assert.match(report.reason, /This form is for Jordan A\. Sample, not Casey Example: nothing was filled\. Pick Jordan A\. Sample in the panel/);
  assert.equal(license.value, '', 'nothing filled');
  assert.deepEqual(plain(report.unitNamed), { list: 'drivers', index: 0 });

  ({ h, license } = page('Questions about Jordan A. Sample'));
  report = await h.kit.fill(plan(0), { formUnit: unitName(0), maxRounds: 3 });
  assert.equal(report.halted, false);
  assert.equal(license.value, 'D0');
  assert.deepEqual(plain(report.unitNamed), { list: 'drivers', index: 0 }, 'the driver the form named, for the entered mark');

  ({ h, license } = page('Questions about Morgan Placeholder'));
  report = await h.kit.fill(plan(0), { formUnit: unitName(0), maxRounds: 3 });
  assert.equal(report.halted, true);
  assert.match(report.reason, /The intake has no driver by that name: fill the form yourself\./);
  assert.equal(license.value, '');
  assert.deepEqual(plain(report.unitNamed), { list: 'drivers', index: null });

  // A new driver's blank form names no one.
  ({ h, license } = page(null));
  report = await h.kit.fill(plan(1), { formUnit: unitName(1), maxRounds: 3 });
  assert.equal(report.halted, false);
  assert.equal(license.value, 'D1');
  assert.equal(report.unitNamed, undefined);
});

// W43-38, Progressive Add Driver (2026-10-22): the second driver's form still showed the first
// driver's name and date of birth, which the fill had given; they were kept as differing.
test('an answer the fill gave for another unit is replaced with this unit\'s, never the agent\'s or the page\'s', async () => {
  const h = harness();
  const first = makeInput({ id: 'first', ariaLabel: 'First name', value: 'Jordan' });
  const birth = makeInput({ id: 'birth', ariaLabel: 'Date of birth', value: '01/02/1970' });
  const city = makeInput({ id: 'city', ariaLabel: 'City', value: 'Springfield' });
  const last = makeInput({ id: 'last', ariaLabel: 'Last name', value: 'Sample' });
  h.document.body.append(first, birth, city, last);
  const report = await h.kit.fill([
    { id: 'first-step', selector: '#first', path: 'drivers[1].first', kind: 'text', value: 'Casey' },
    { id: 'birth-step', selector: '#birth', path: 'drivers[1].dob', kind: 'text', value: '03/04/1980' },
    { id: 'city-step', selector: '#city', path: 'drivers[1].city', kind: 'text', value: 'Shelbyville' },
    { id: 'last-step', selector: '#last', path: 'drivers[1].last', kind: 'text', value: 'Example' },
  ], {
    maxRounds: 3,
    skip: ['last'],
    // A form that names its unit (`unitNames`), here a new driver's not named yet: elsewhere the
    // answer is kept and flagged.
    formUnit: { list: 'drivers', text: '^questions about (.+)$', names: [], active: 1, label: 'Casey Example' },
    givenBefore: {
      first: { path: 'drivers[0].first', shown: 'Jordan' },
      // The agent changed it after the fill gave it.
      birth: { path: 'drivers[0].dob', shown: '05/06/1975' },
      // Another list's answer.
      city: { path: 'vehicles[0].city', shown: 'Springfield' },
      // The agent's edit on this page.
      last: { path: 'drivers[0].last', shown: 'Sample' },
    },
  });
  assert.equal(first.value, 'Casey', 'the first driver\'s answer, as the fill gave it, is replaced');
  assert.equal(birth.value, '01/02/1970', 'not what the fill gave: kept');
  assert.equal(city.value, 'Springfield', 'another list: kept');
  assert.equal(last.value, 'Sample', 'the agent\'s: kept');
  assert.ok(report.filled.some((x) => x.path === 'drivers[1].first'));
  assert.ok(!report.filled.some((x) => x.path !== 'drivers[1].first'));
});




// W43-40, Progressive Vehicle Summary (2026-10-22, every vehicle added): the fill clicked nothing,
// held nothing, and said nothing; the agent clicked Continue.
test('a page with nothing left but no Continue to click says Continue is due; the next fill clicks the one drawn since', async () => {
  const addVehicle = { id: 'action:addVehicle:0', kind: 'action', action: 'addVehicle:2', baseAction: 'addVehicle', path: 'action.addVehicle', name: 'Click addVehicle', pages: ['VehicleSummary'], text: '^add vehicle$' };
  const h = harness({ ext: true, search: '?pageName=VehicleSummary' });
  let report = await h.kit.fill([addVehicle], { maxRounds: 2, advance: { text: '^continue$' }, doneActions: ['addVehicle:2'] });
  assert.equal(report.advanced, undefined);
  assert.equal(report.advanceDue, 'none');
  assert.equal(report.notDrawn, undefined, 'a page only a helper is for has no questions to wait for');
  assert.equal(report.blockers.length, 0);
  const next = addButton(h, 'Continue');
  next.onclick = () => { next._clicked = true; };
  report = await h.kit.fill([addVehicle], { maxRounds: 2, advance: { text: '^continue$' }, doneActions: ['addVehicle:2'] });
  assert.equal(report.advanced, 'Continue');
  assert.equal(report.advanceDue, undefined);
  // Held for the agent's check (Let me look before Continue): found, not due.
  const held = harness({ ext: true, search: '?pageName=VehicleSummary' });
  addButton(held, 'Continue');
  report = await held.kit.fill([], { maxRounds: 2, advance: { text: '^continue$' }, hold: true });
  assert.equal(report.held, 'check');
  assert.equal(report.advanceDue, undefined);
  // Held by something left for the agent: not due.
  const left = harness({ ext: true, search: '?pageName=VehicleSummary' });
  left.document.body.append(new SelectNode([{ text: '', value: '' }, { text: 'Yes', value: 'y' }], { id: 'odd', ariaLabel: 'Some new question', required: true }));
  report = await left.kit.fill([], { maxRounds: 2, advance: { text: '^continue$' } });
  assert.ok(report.blockers.length);
  assert.equal(report.advanceDue, undefined);
});

// W43-42, Progressive Business Owner Info (2026-10-22): the arrival fill ran before the page drew
// its questions and the panel said "No questions found on this page."
test('a page the plan has questions for that shows none yet is reported not drawn, and never continued', async () => {
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const next = addButton(h, 'Continue');
  next.onclick = () => { next._clicked = true; };
  const report = await h.kit.fill([{ id: 'name', path: 'applicant.name', kind: 'text', value: 'Sample Freight', pages: ['BusinessOwnerInfo'], label: '^business name$' }], { maxRounds: 2, advance: { text: '^continue$' } });
  assert.equal(report.fields, 0);
  assert.equal(report.notDrawn, true);
  assert.equal(!!next._clicked, false);
  assert.equal(report.advanceDue, undefined);
});

// Ambiguous Continue, log only (weekly review, report 03): findAdvanceButton presses the first visible
// match in document order; another separate button reading as Continue is counted, never a reason to
// press another one or none. Counts and flags, no button words.
test('a Continue with another separate Continue on the page is pressed as before, and the report counts the other', async () => {
  const press = async (build, advance = { text: '^continue$' }) => {
    const h = harness({ ext: true, search: '?pageName=VehicleSummary' });
    const buttons = build(h);
    for (const b of buttons) b.onclick = () => { b._clicked = (b._clicked ?? 0) + 1; };
    const report = await h.kit.fill([], { maxRounds: 2, advance });
    return { report, clicked: buttons.map((b) => b._clicked ?? 0), seen: report.ambiguousContinue ? plain(report.ambiguousContinue) : null };
  };
  // Two separate Continue buttons: the first is pressed, as on main; the pair is counted.
  let r = await press((h) => [addButton(h, 'Continue'), addButton(h, 'Continue')]);
  assert.deepEqual([r.clicked, r.report.advanced], [[1, 0], 'Continue']);
  assert.deepEqual(r.seen, { n: 2, dialog: 0, form: 0, pair: 1, clickedDialog: false }, 'both outside any form, the same words: a pair');
  // A top and bottom bar of one form, the same words: a pair.
  r = await press((h) => {
    const form = new FakeNode('form');
    const top = new FakeNode('button', { textContent: 'Continue' });
    const bottom = new FakeNode('button', { textContent: 'Continue' });
    form.append(top, bottom);
    h.document.body.append(form);
    return [top, bottom];
  });
  assert.deepEqual([r.clicked, r.seen], [[1, 0], { n: 2, dialog: 0, form: 0, pair: 1, clickedDialog: false }]);
  // Another form's Continue.
  r = await press((h) => {
    const one = new FakeNode('form');
    const two = new FakeNode('form');
    const a = new FakeNode('button', { textContent: 'Continue' });
    const b = new FakeNode('button', { textContent: 'Continue' });
    one.append(a);
    two.append(b);
    h.document.body.append(one, two);
    return [a, b];
  });
  assert.deepEqual([r.clicked, r.seen], [[1, 0], { n: 2, dialog: 0, form: 1, pair: 0, clickedDialog: false }]);
  // A confirmation dialog's Continue earlier in the DOM: it is the one pressed, as on main, and said so.
  r = await press((h) => {
    const dialog = new FakeNode('div', { role: 'dialog' });
    const inDialog = new FakeNode('button', { textContent: 'Continue' });
    dialog.append(inDialog);
    h.document.body.append(dialog);
    return [inDialog, addButton(h, 'Continue')];
  });
  assert.deepEqual([r.clicked, r.seen], [[1, 0], { n: 2, dialog: 1, form: 0, pair: 0, clickedDialog: true }]);
  // The dialog's Continue after the page's: the page's is pressed, the dialog's is counted.
  r = await press((h) => {
    const page = addButton(h, 'Continue');
    const dialog = new FakeNode('div', { attrs: { 'aria-modal': 'true' } });
    const inDialog = new FakeNode('button', { textContent: 'Continue' });
    dialog.append(inDialog);
    h.document.body.append(dialog);
    return [page, inDialog];
  });
  assert.deepEqual([r.clicked, r.seen], [[1, 0], { n: 2, dialog: 1, form: 0, pair: 0, clickedDialog: false }]);
  // A nested pair (a link wrapping its button) is one button; so is a single Continue: nothing logged.
  r = await press((h) => {
    const outer = new FakeNode('a', { textContent: 'Continue' });
    const inner = new FakeNode('button', { textContent: 'Continue' });
    outer.append(inner);
    h.document.body.append(outer);
    return [outer, inner];
  });
  assert.deepEqual([r.clicked, r.report.ambiguousContinue], [[0, 1], undefined]);
  // So is a button host and the button in its shadow root (contains() stops at the root): the host
  // is pressed, as on main, and nothing logged. Two such hosts are two buttons.
  const hosted = (h) => {
    const host = new FakeNode('x-button', { role: 'button', textContent: 'Continue' });
    const inner = new FakeNode('button', { textContent: 'Continue' });
    host.attachShadow({ mode: 'open' }).append(inner);
    h.document.body.append(host);
    return [host, inner];
  };
  r = await press((h) => hosted(h));
  assert.deepEqual([r.clicked, r.report.ambiguousContinue], [[1, 0], undefined]);
  r = await press((h) => [...hosted(h), ...hosted(h)]);
  assert.deepEqual([r.clicked, r.seen], [[1, 0, 0, 0], { n: 2, dialog: 0, form: 0, pair: 1, clickedDialog: false }]);
  // More Continues than the log keeps (a long pager of Next links): counted up to 50, not dropped;
  // the others at most 49, as n counts the one pressed.
  r = await press((h) => Array.from({ length: 60 }, () => addButton(h, 'Continue')));
  assert.deepEqual([r.clicked.indexOf(1), r.clicked.filter(Boolean).length, r.seen], [0, 1, { n: 50, dialog: 0, form: 0, pair: 49, clickedDialog: false }]);
  r = await press((h) => [addButton(h, 'Continue')]);
  assert.deepEqual([r.clicked, r.report.ambiguousContinue], [[1], undefined]);
  // A second button that is not Continue, or is disabled, or hidden by `notWithin`, is no other.
  r = await press((h) => [addButton(h, 'Continue'), addButton(h, 'Back'), addButton(h, 'Continue', { disabled: true })]);
  assert.deepEqual([r.clicked, r.report.ambiguousContinue], [[1, 0, 0], undefined]);
  r = await press((h) => {
    const chooser = new FakeNode('div', { id: 'Id_Chooser_1' });
    const inside = new FakeNode('button', { textContent: 'Continue' });
    chooser.append(inside);
    h.document.body.append(chooser);
    return [inside, addButton(h, 'Continue')];
  }, { text: '^continue$', notWithin: '[id^="Id_Chooser_"]' });
  assert.deepEqual([r.clicked, r.report.ambiguousContinue], [[0, 1], undefined], 'GEICO\'s chooser Next stays out, as before');
});

// AZ live recording, 2026-11-05: the business type's Search opened its popup 2.6 s after the click
// (its first request 0.3 s after it). The fill's wait after the click had ended by then, and it
// pressed "Ok, start quote." while the popup loaded. Now the Search waits for the page it opens
// (BECAPopup), and the fill ends there: that page gets a fill of its own.
test('the business type Search waits for its popup, and Continue is never pressed while it loads', async () => {
  const record = { applicant: {}, garaging: {}, operations: { businessClass: 'Freight Hauler' }, drivers: [], vehicles: [], priorInsurance: [], coverage: {}, claims: {} };
  const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const row = new FakeNode('div', { textContent: 'Business Type' });
  const box = makeInput({ id: `f_b${'B'.repeat(32)}284_1_1`, name: 'string_284|', ariaLabel: 'Business Type', attrs: { fieldref: 'BECAInput.BusinessTypeTextBox' } });
  const search = new FakeNode('button', { textContent: 'Search' });
  search.onclick = () => {
    search._clicked = (search._clicked ?? 0) + 1;
    h.context.setTimeout(() => { h.context.location.search = '?pageName=BECAPopup'; becaPopup(h.document.body); }, 2600);
  };
  row.append(box, search);
  h.document.body.append(row);
  const start = addButton(h, 'Ok, start quote.');
  start.onclick = () => { start._clicked = (start._clicked ?? 0) + 1; };
  const report = await h.kit.fill(buildPlan(record, progressive), { maxRounds: 10, advance: progressive.advance });
  assert.equal(search._clicked, 1, 'pressed once, never again while its popup loads');
  assert.equal(start._clicked, undefined, 'the page\'s Continue never pressed while the popup loads');
  assert.equal(report.navigatedTo, 'BECAPopup', 'the fill ends on the popup, which gets a fill of its own');
  assert.ok(report.actions.some((a) => a.id === 'businessTypeSearch'));

  // CodeRabbit review of #290: stopped while the popup loads, the fill ends then, not when the wait
  // for the popup would have run out (`loadResultMs`, 20 s).
  const late = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
  const lateRow = new FakeNode('div', { textContent: 'Business Type' });
  const lateSearch = new FakeNode('button', { textContent: 'Search' });
  lateSearch.onclick = () => { lateSearch._clicked = true; late.context.setTimeout(() => late.kit.stop(), 1000); };
  lateRow.append(makeInput({ id: `f_b${'B'.repeat(32)}284_1_1`, name: 'string_284|', ariaLabel: 'Business Type', attrs: { fieldref: 'BECAInput.BusinessTypeTextBox' } }), lateSearch);
  late.document.body.append(lateRow);
  const lateStart = addButton(late, 'Ok, start quote.');
  lateStart.onclick = () => { lateStart._clicked = true; };
  const began = late.context.Date.now();
  const stopped = await late.kit.fill(buildPlan(record, progressive), { maxRounds: 10, advance: progressive.advance });
  assert.equal(lateSearch._clicked, true);
  assert.equal(stopped.halted, true);
  assert.ok(late.context.Date.now() - began < 5000, `ended ${late.context.Date.now() - began} ms in, with the stop`);
  assert.equal(lateStart._clicked, undefined);
});

// W44-03, Progressive Business Owner Info in KY and OH (2026-10-26, 0.9.25 code): the arrival fill
// read no field, clicked the business type's Search (the only thing it could do on the page before it
// drew its questions), and that click let "Ok, start quote." go with every question unanswered: the
// check above held only where nothing was clicked. The page's helpers wait for its questions, and a
// fill that read none on its page is never continued, whatever it clicked.
test('a helper on a page the plan has questions for waits until they show, and an undrawn page is never continued', async () => {
  const search = { id: 'action:businessTypeSearch', kind: 'action', action: 'businessTypeSearch', baseAction: 'businessTypeSearch', path: 'action.businessTypeSearch', name: 'Click businessTypeSearch', pages: ['BusinessOwnerInfo'], text: '^search$',
    after: [], afterAny: [], unless: [], unlessActions: [], afterActions: [], afterPages: [], heldBy: [], doneWhen: [], settledByPages: [] };
  const name = { id: 'name', path: 'applicant.name', kind: 'text', value: 'Sample Freight', pages: ['BusinessOwnerInfo'], label: '^business name$' };
  const advance = { text: '^(continue|ok,? start quote\\.?)\\W*$' };
  const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const button = addButton(h, 'Search');
  button.onclick = () => { button._clicked = (button._clicked ?? 0) + 1; };
  const start = addButton(h, 'Ok, start quote.');
  start.onclick = () => { start._clicked = true; };
  let report = await h.kit.fill([name, search], { maxRounds: 2, advance });
  assert.equal(report.fields, 0);
  assert.equal(button._clicked, undefined, 'nothing clicked on the undrawn page');
  assert.equal(report.actions.length, 0);
  assert.equal(report.notDrawn, true, 'said still drawing, so the panel fills it again in a moment');
  assert.equal(!!start._clicked, false);
  // Drawn: the helper runs, as before.
  h.document.body.append(makeInput({ id: 'name', ariaLabel: 'Business name' }));
  report = await h.kit.fill([name, search], { maxRounds: 3, advance });
  assert.equal(button._clicked, 1);
  assert.equal(report.notDrawn, undefined);
  // A page of tiles the plan also has questions for (Most Common Vehicles; the MD layout draws no
  // field there): its pick (`onBlankPage`) is clicked, as before.
  const tiles = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
  const van = addButton(tiles, 'Cargo Van');
  van.onclick = () => { van._clicked = true; };
  const tile = { ...search, id: 'action:vehicleTile', action: 'vehicleTile:0', baseAction: 'vehicleTile', path: 'action.vehicleTile', name: 'Click vehicleTile', pages: ['MostCommonVehicles'], text: '^cargo van$', onBlankPage: true };
  report = await tiles.kit.fill([{ ...name, pages: ['AddVehicle', 'MostCommonVehicles'] }, tile], { maxRounds: 2 });
  assert.equal(van._clicked, true);
  assert.equal(report.notDrawn, undefined);
});

// The panel's live list said "Working…" through every wait (the maintainer, 2026-10-23). progress()
// says what the fill waits on (`phase`): null while it answers; 'reading' the page as it begins,
// 'waiting' for the page after an answer, a 'helper' it clicked, the 'premium', or 'continue'.
test('progress says what the fill waits on, and nothing while it answers', async () => {
  const h = harness();
  const a = makeInput({ id: 'a', ariaLabel: 'A' });
  h.document.body.append(a);
  const seen = [];
  a.addEventListener('change', () => seen.push(JSON.parse(JSON.stringify(h.kit.progress()))));
  await h.kit.fill([{ id: 'a', selector: '#a', path: 'x.a', kind: 'text', value: 'a' }], { maxRounds: 3 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].phase, null, 'answering');
  assert.equal(h.kit.progress(), null, 'the fill is over');
  // Each long wait names itself before it begins.
  assert.match(CURSOR_SOURCE, /phase\('reading'\);[^]{0,400}try \{\s+const sig = signature\(\);[^]{0,500}const fresh = [^\n]*pageBusy\(\)[^\n]*\n\s+settled = await settle\(\{ quietMs: fresh \? START_SETTLED_QUIET_MS : 400, maxMs: 15000, why: 'start', since: !!sig && visible \}\);\s+\} catch \(e\) \{ releaseEditGuard\(\); clearTimeout\(budget\); if \(running === thisFill\) running = null; throw e; \}\s+phase\(null\);/);
  assert.match(CURSOR_SOURCE, /phase\('premium'\);\s+const until = Date\.now\(\) \+ LOAD_MS;/);
  assert.match(CURSOR_SOURCE, /phase\(hold && confirmed == null \? 'waiting' : 'continue'\);\s+if \(serverBacked\) await settle/);
  assert.match(CURSOR_SOURCE, /if \(thisRound\.helperClicked\) phase\('helper', state\.pendingAction\?\.label \?\? state\.report\.actions\.at\(-1\)\?\.text \?\? null\);/);
  assert.match(CURSOR_SOURCE, /report\.rounds = round \+ 1;\s+phase\(null\);/, 'a new round answers again');
  assert.match(CURSOR_SOURCE, /phase: running\.phase \?\? null, itemsAt:/);
});

// Review of PR #170: the phase test read the kit's source. Run: as the fill begins, progress() says
// it is reading the page; once it is over, nothing.
test('progress says the fill is reading the page as it begins', async () => {
  const h = harness();
  const a = makeInput({ id: 'a', ariaLabel: 'A' });
  h.document.body.append(a);
  const fill = h.kit.fill([{ id: 'a', selector: '#a', path: 'x.a', kind: 'text', value: 'a' }], { maxRounds: 3 });
  const early = h.kit.progress();
  assert.deepEqual(JSON.parse(JSON.stringify([early.filled, early.phase])), [0, { name: 'reading', what: null }]);
  const report = await fill;
  assert.equal(report.filled.length, 1);
  assert.equal(h.kit.progress(), null);
});

// Live recording, 2026-10-24 (Progressive, Let me look before Continue on): Progressive keeps a hidden
// frame loaded with Business Owner Info's address for the whole quote. On every later page the kit in
// that frame found none of the page's questions and said the page wasn't drawn yet (notDrawn), and the
// panel took the top frame's held Continue for "No questions found on this page" and filled the page
// once more. A frame loaded with another page's address has none of this page's questions to wait for.
test('a frame loaded with another page\'s address never says the page isn\'t drawn', async () => {
  const plan = [{ id: 'name', selector: '#name', path: 'applicant.name', kind: 'text', value: 'X', pages: ['BusinessOwnerInfo'] }];
  const frame = (topPage) => {
    const h = harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' });
    h.context.top = { location: { origin: 'https://synthetic.example', pathname: '/rater', search: `?pageName=${topPage}`, hash: '' } };
    return h;
  };
  const stale = await frame('VehicleSummary').kit.fill(plan, { maxRounds: 2 });
  assert.equal(stale.notDrawn, undefined, 'the hidden frame keeps another page\'s address: not this page\'s questions');
  const same = await frame('BusinessOwnerInfo').kit.fill(plan, { maxRounds: 2 });
  assert.equal(same.notDrawn, true, 'a frame of the page itself, with none of its questions drawn yet');
  const top = await harness({ progressive: true, search: '?pageName=BusinessOwnerInfo' }).kit.fill(plan, { maxRounds: 2 });
  assert.equal(top.notDrawn, true, 'the top frame, as before');
});

// Review of PR #170 (Cursor): with Let me look before Continue on and nothing approved yet, the kit said
// 'continue' through the wait before Continue, and the dock read "Clicking Continue…" though the fill
// holds Continue for Looks right. That wait is the page's ('waiting'); 'continue' only where the fill
// may click it.
test('progress says continue only where the fill may click Continue', async () => {
  const phases = async (options) => {
    const h = harness({ ext: true, search: '?pageName=Synthetic' });
    addExtText(h, 'a', '1234', { ref: 'Test.foo', caption: 'Synthetic question' });
    addButton(h, 'Continue');
    const plan = [{ id: 'field', q: '1234', field: 'Test.foo', path: 'test.answer', name: 'Synthetic question', ask: ['Synthetic question'], kind: 'text', value: 'wanted' }];
    const seen = new Set();
    let on = true;
    const poll = () => { const p = h.kit.progress(); if (p?.phase) seen.add(p.phase.name); if (on) setTimeout(poll, 50); };
    poll();
    const report = await h.kit.fill(plan, { maxRounds: 3, advance: { text: 'Continue' }, ...options });
    on = false;
    return { seen: [...seen], report };
  };
  const held = await phases({ hold: true });
  assert.equal(held.report.held, 'check');
  assert.equal(held.seen.includes('continue'), false, `held: ${held.seen.join(', ')}`);
  const clicked = await phases({});
  assert.equal(clicked.report.advanced, 'Continue');
  assert.ok(clicked.seen.includes('continue'), `continued: ${clicked.seen.join(', ')}`);
});


// `onlyIf` (the maintainer, 2026-10-26, GEICO TX live run: Medical Payments listed only Not
// Included): the answer is given only when one of its conditions holds, here its own list offering
// no limit (no choice with an amount); a list with a limit is the agent's alone, with the rule's
// note. A placeholder doesn't count as a choice.
test('a choice with onlyIf is answered only when its list offers no limit', async () => {
  const run = async (options) => {
    const h = harness();
    const med = new SelectNode(options, { id: 'med', ariaLabel: 'Medical Payments (MED)' });
    h.document.body.append(med);
    const rules = [{ selector: '#med', name: 'Medical payments', kind: 'choice', source: 'standard', value: () => 'Not Included', onlyIf: [{ limit: false }], onlyNote: 'Pick one yourself.' }];
    const report = await h.kit.fill(buildPlan({}, { id: 'test', useGenericRules: false, rules }), { maxRounds: 4 });
    return { med, report };
  };
  let { med, report } = await run([{ text: 'Please Select', value: '' }, { text: 'Not Included', value: 'NI' }]);
  assert.equal(med.value, 'NI');
  assert.deepEqual(plain(report.noData), []);
  ({ med, report } = await run([{ text: 'Please Select', value: '' }, { text: 'Not Included', value: 'NI' }, { text: '$5,000', value: '5000' }]));
  assert.equal(med.value, '', 'a limit listed: left as it is');
  assert.deepEqual(plain(report.noData.map((x) => [x.note, x.manualOnly])), [['Pick one yourself.', true]]);
});

// A condition with a `value` (TNI, 2026-10-26, W44-26: GEICO's Medical Payments is $5,000, Not
// Included where its list offers no limit; Basic PIP $2,500, I decline where Medical Payments lists
// a limit): the first condition that holds gives the answer, read from the lists on the page, and a
// later fill agrees with what it gave (kept, never "a later server response changed this answer").
test('a choice with onlyIf answers the value of the condition that holds, and a later fill agrees with it', async () => {
  const list = (options, id) => new SelectNode(['Please Select', ...options].map((t) => ({ text: t, value: t === 'Please Select' ? '' : t })), { id, ariaLabel: id });
  const rules = [
    { q: 'A', selector: '#a', name: 'A', kind: 'choice', source: 'standard', value: () => '$5,000', onlyIf: [{ limit: true }, { limit: false, value: 'Not Included' }] },
    { q: 'B', selector: '#b', name: 'B', kind: 'choice', source: 'standard', value: () => '$2,500', onlyIf: [{ path: 'test.qA', limit: true, value: 'I decline' }, { path: 'test.qA', limit: false }] },
  ];
  const plan = buildPlan({}, { id: 'test', useGenericRules: false, rules });
  const run = async (a, b) => {
    const h = harness();
    const lists = [list(a, 'a'), list(b, 'b')];
    h.document.body.append(...lists);
    const first = await h.kit.fill(plan, { maxRounds: 4 });
    const again = await h.kit.fill(plan, { maxRounds: 4 });
    return { values: lists.map((x) => x.value), first: plain(first.filled.map((x) => x.name)), again: plain([again.filled.length, again.kept.length, again.failed.length, again.noData.length]) };
  };
  // A offers a limit: its own answer, and B the value of A's limit condition.
  let r = await run(['Not Included', '$500', '$5,000'], ['I decline', '$2,500']);
  assert.deepEqual(r.values, ['$5,000', 'I decline']);
  assert.deepEqual(r.first, ['A', 'B']);
  assert.deepEqual(r.again, [0, 2, 0, 0], 'the next fill keeps both');
  // A offers none: A's no-limit value, and B its own.
  r = await run(['Not Included'], ['I decline', '$2,500']);
  assert.deepEqual(r.values, ['Not Included', '$2,500']);
  assert.deepEqual(r.again, [0, 2, 0, 0], 'the next fill keeps both');
});

// TNI, 2026-10-26, W44-26 (the maintainer: "Always add medical payments at $5K, there is no medical
// payments, choose PIP"; GEICO offering both: "MedPay $5K, PIP yok"), replacing the morning's "If
// there is personal injury protection available, we always prefer PIP": Medical Payments $5,000
// wherever GEICO offers it, PIP declined beside it, and PIP $2,500 where GEICO offers no medical
// payments. GEICO's own rules, on a Quote & Coverages with a Print that waits until nothing is left
// for the agent (`whenClear`). What is left to the agent here is manual only, never the AI's.
test('GEICO: Medical Payments $5,000 wherever offered and PIP declined beside it; PIP $2,500 without it; Florida keeps its PIP', async () => {
  const rules = geico.rules.filter((r) => r.q === 'MedicalPayments' || r.q === 'BasicPip');
  assert.equal(rules.length, 2);
  const actions = [{ id: 'printProposal', text: '^print quote proposal$', whenClear: true }];
  const run = async ({ med, pip, state = 'TX', pipHas = '' }) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Quote & Coverages');
    const list = (options, ariaLabel, id, has = '') => new SelectNode(['Please Select', ...options].map((t) => ({ text: t, value: t === 'Please Select' ? '' : t })), { id, ariaLabel, value: has });
    const medList = med && list(med, 'Medical Payments (MED)', 'Id_med_11');
    const pipList = pip && list(pip, 'Basic Personal Injury Protection', 'Id_pip_12', pipHas);
    const print = gdsButton('Print Quote Proposal');
    const clicks = [];
    print.button.onclick = () => clicks.push('print');
    h.document.body.append(...[medList, pipList].filter(Boolean), print.host);
    const plan = buildPlan({ ...geicoRecord(), garaging: { state } }, { id: 'geico', useGenericRules: false, rules, actions });
    const report = await h.kit.fill(plan, { maxRounds: 8 });
    const first = [...clicks];
    // A later fill agrees with what this one gave (nothing failed as changed since).
    const again = await h.kit.fill(plan, { maxRounds: 4 });
    return { med: medList?.value ?? null, pip: pipList?.value ?? null, clicks: first, left: plain(report.noData.concat(report.failed).map((x) => [x.label, x.manualOnly])),
      notes: plain(report.noData.map((x) => x.note)), againFailed: plain(again.failed.map((x) => x.label)) };
  };
  const NE = ['Not Included', '$500', '$1,000', '$2,000', '$5,000'];
  // GEICO's Nebraska page (no PIP): Medical Payments $5,000, and Print.
  let r = await run({ med: NE, pip: null, state: 'NE' });
  assert.deepEqual([r.med, r.left, r.clicks, r.againFailed], ['$5,000', [], ['print'], []], 'NE: $5,000 medical payments');
  // Both offered: Medical Payments $5,000, PIP declined.
  r = await run({ med: NE, pip: ['I decline', '$2,500'] });
  assert.deepEqual([r.med, r.pip, r.left, r.clicks, r.againFailed], ['$5,000', 'I decline', [], ['print'], []], 'medical payments over PIP');
  // The TX run: Medical Payments lists only Not Included (GEICO offers none there), so PIP $2,500.
  r = await run({ med: ['Not Included'], pip: ['I decline', '$2,500'] });
  assert.deepEqual([r.med, r.pip, r.left, r.clicks, r.againFailed], ['Not Included', '$2,500', [], ['print'], []], 'the TX run');
  // Counterexample: a page offering no Medical Payments at all takes PIP $2,500.
  r = await run({ med: null, pip: ['I decline', '$2,500'] });
  assert.deepEqual([r.pip, r.left, r.clicks], ['$2,500', [], ['print']]);
  // Medical Payments limits without $5,000: the agent's at once (Print waits); PIP still declined.
  r = await run({ med: ['Not Included', '$500', '$1,000'], pip: ['I decline', '$2,500'] });
  assert.deepEqual([r.med, r.pip, r.clicks, r.left], ['', 'I decline', [], [['Medical Payments (MED)', true]]]);
  assert.match(r.notes[0], /doesn't list \$5,000 medical payments/);
  // Medical Payments offered, but GEICO offers no PIP decline (a state where PIP is required): PIP is
  // the agent's at once, never a limit TNI doesn't name.
  r = await run({ med: NE, pip: ['$10,000/No deductible'] });
  assert.deepEqual([r.med, r.pip, r.clicks, r.left], ['$5,000', '', [], [['Basic Personal Injury Protection', true]]]);
  assert.match(r.notes[0], /basic personal injury protection/);
  // No Medical Payments, PIP limits without $2,500: PIP is the agent's at once, as before.
  r = await run({ med: ['Not Included'], pip: ['I decline', '$5,000', '$10,000'] });
  assert.deepEqual([r.med, r.pip, r.clicks, r.left], ['Not Included', '', [], [['Basic Personal Injury Protection', true]]]);
  // Medical Payments with no choice at all: the agent's, said so.
  r = await run({ med: [], pip: ['I decline', '$2,500'] });
  assert.deepEqual([r.pip, r.left], ['$2,500', [['Medical Payments (MED)', true]]]);
  // Florida requires PIP: Medical Payments $5,000 there too (no longer Not Included: the 2026-10-21
  // answer), and Basic PIP kept as GEICO has it.
  r = await run({ med: NE, pip: ['$10,000/No deductible'], pipHas: '$10,000/No deductible', state: 'FL' });
  assert.deepEqual([r.med, r.pip, r.left, r.clicks, r.againFailed], ['$5,000', '$10,000/No deductible', [], ['print'], []], 'FL');
});

// An agent's own Medical Payments default (src/agent-defaults/, switched off) on GEICO's list: filled
// where GEICO lists it; the agent's where the list lacks it, and where GEICO lists no limit at all
// (TNI's own Not Included there is TNI's fallback, never filled as the agent's default), even with
// Not Included already chosen on the page.
test("GEICO: an agent's Medical Payments default is filled where listed and the agent's where GEICO lists no limit", async () => {
  const rules = geico.rules.filter((r) => r.q === 'MedicalPayments');
  const run = async (options, has = '') => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Quote & Coverages');
    const med = new SelectNode(['Please Select', ...options].map((t) => ({ text: t, value: t === 'Please Select' ? '' : t })), { id: 'Id_med_11', ariaLabel: 'Medical Payments (MED)', value: has });
    h.document.body.append(med);
    const plan = buildPlan({ ...geicoRecord(), garaging: { state: 'TX' } }, { id: 'geico', useGenericRules: false, rules, actions: [] }, {}, { overlay: makeOverlay({ medPay: { value: 2_000 } }, 'geico') });
    const report = await h.kit.fill(plan, { maxRounds: 6 });
    return { med: med.value, outline: med.style.outline, filled: plain(report.filled.map((x) => x.source)), left: plain(report.noData.map((x) => [x.manualOnly, x.note])) };
  };
  let r = await run(['Not Included', '$500', '$1,000', '$2,000', '$5,000']);
  assert.deepEqual([r.med, r.filled, r.left], ['$2,000', ['agent-default'], []], "listed: the agent's amount");
  // Marked on the page in its own colour (teal), apart from TNI's standards (blue) and intake answers (green).
  assert.equal(r.outline, '2px solid #0f766e');
  r = await run(['Not Included', '$500', '$1,000', '$5,000']);
  assert.deepEqual([r.med, r.filled], ['', []], 'not listed: left as it is');
  assert.equal(r.left.length, 1);
  assert.equal(r.left[0][0], true);
  assert.match(r.left[0][1], /doesn't list \$2,000 medical payments/);
  for (const has of ['', 'Not Included']) {
    r = await run(['Not Included'], has);
    assert.deepEqual([r.med, r.filled], [has, []], `no limit listed (${has || 'nothing chosen'}): never Not Included as the agent's default`);
    assert.deepEqual(r.left, [[true, "Your default medical payments of $2,000 isn't offered here: answer it yourself."]]);
  }
});

// Speed (PR 178, 2026-10-26): every wait wakes when its quiet time is over, not on its next 60 ms
// look (main's kit answers here at 420 ms). A fill's first wait is its whole 400 ms from when it
// begins, however long the page was quiet before: a page changes in ways no observer is told of
// (GEICO shows and hides its spinners by their style, and a component draws its shadow root when it
// is defined), so a quiet history the PR first counted read pages the moment such a hold ended.
test("a fill's first wait is its whole 400 ms from when it begins, whatever the page did before", async () => {
  const later = (ms) => new Promise((r) => setTimeout(r, ms));
  const answeredAfter = async (h, options = {}) => {
    const a = makeInput({ id: 'a', ariaLabel: 'A' });
    h.document.body.append(a);
    let answered = null;
    a.addEventListener('change', () => { answered ??= clock.Date.now(); });
    const start = clock.Date.now();
    await h.kit.fill([{ id: 'a', selector: '#a', path: 'x.a', kind: 'text', value: 'a' }], { maxRounds: 3, ...options });
    return answered - start;
  };
  assert.equal(await answeredAfter(harness()), 400, 'just come into the document');
  const quiet = harness();
  await later(1000);
  assert.equal(await answeredAfter(quiet), 400, 'quiet for a second already');
  // GEICO's spinner, shown by its style as the fill begins, gone 100 ms in (its adapter names it).
  const busy = harness({ adapter: 'geico', pathname: '/quote' });
  await later(1000);
  const loader = new FakeNode('div', { id: 'page-load', className: 'loader-container section-loader--show' });
  busy.document.body.append(loader);
  setTimeout(() => { loader._visible = false; }, 100);
  assert.equal(await answeredAfter(busy), 400, 'busy as it began');
  // A GEICO component the page defines 100 ms after the fill begins.
  const parts = harness({ adapter: 'geico', pathname: '/quote' });
  await later(1000);
  let defined = false;
  parts.document.body.append(notDefinedYet(new FakeNode('gds-address-check'), () => defined));
  setTimeout(() => { defined = true; }, 100);
  assert.equal(await answeredAfter(parts), 400, 'a component undefined as it began');
});

// GEICO live run, 2026-10-28 (FL, 4 vehicles and a trailer; synthetic units here): Quote &
// Coverages lists the trailer among the vehicles in its comprehensive, collision and fire and theft
// rows, and only the motor vehicles in rental and road service. The rows' steps took the rows in
// page order, so the trailer took a vehicle's place and the last vehicle's rows were left
// unfamiliar; its rental and road service, whose choices GEICO offers only once that vehicle has
// comprehensive, failed. Each row now goes to the unit it names.
const COVERED = [
  { year: 2018, make: 'Ford', model: 'Transit' },
  { year: 2024, make: 'Ram', model: '2500' },
  { year: 2015, make: 'Freightliner', model: 'Cascadia' },
  { year: 2021, make: 'Ram', model: '3500' },
];
const COVERED_TRAILER = { year: 2017, make: 'Great Dane', model: 'Dry Van', type: 'Dry Van' };
const COVERED_ROWS = ['2018 FORD TRANSIT', '2024 RAM 2500', '2017 Great Dane', '2015 FREIGHTLINER CASCADIA', '2021 RAM 3500'];
// A list whose choices depend on another answer (GEICO's rental after comprehensive).
class GatedSelect extends SelectNode {
  constructor(gate, closed, open, props) { super(open, props); this._gate = gate; this._closed = closed.map((o) => new OptionNode(o.text ?? o, o.value ?? o)); }
  get options() { return !this._gate || this._gate() ? this._open : this._closed; }
  set options(v) { this._open = v; }
}
function coverageRowsPage(units = COVERED_ROWS) {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  // GEICO's lists show their first choice as a blank placeholder ("Not Included", value "").
  const choices = (texts) => [{ text: texts[0], value: '' }, ...texts];
  const DEDUCTIBLES = choices(['Not Included', '$500 deductible', '$1,000 deductible']);
  let n = 10000;
  const rows = {};
  // A row as GEICO draws it, read as one label: the unit's name, then GEICO's words about it.
  const row = (suffix, unit, make, words) => {
    const list = make({ id: `Id_${randomUUID()}_${n++}_${suffix}`, ariaLabel: `${unit} ${words}`, value: '' });
    h.document.body.append(list);
    (rows[suffix] ??= {})[unit] = list;
  };
  for (const suffix of ['COMP', 'COLL', 'FT']) {
    for (const unit of units) row(suffix, unit, (props) => new SelectNode(DEDUCTIBLES, props), 'Coverage is recommended for this vehicle because it is leased or financed');
  }
  const motor = units.filter((u) => !/great dane/i.test(u));
  const comp = (unit) => () => rows.COMP[unit].value === '$1,000 deductible';
  for (const unit of motor.filter((u) => !/cascadia/i.test(u))) {
    row('Rental', unit, (props) => new GatedSelect(comp(unit), choices(['Not Included']), choices(['Not Included', '$40 Per Day, $1,200 Max']), props), 'Comprehensive or fire & theft, and collision coverage are required before adding this coverage.');
    row('ERS', unit, (props) => new GatedSelect(comp(unit), choices(['I decline']), choices(['I decline', 'I accept this coverage']), props), 'Comprehensive or Fire & Theft Coverage is recommended for this vehicle.');
  }
  for (const unit of motor.filter((u) => /cascadia/i.test(u))) row('HVRS', unit, (props) => new SelectNode(choices(['I decline', 'I accept this coverage']), props), '$500 in Labor, $5,000 in Towing');
  const rules = geico.rules.filter((r) => ['COMP', 'COLL', 'FT', 'Rental', 'ERS', 'HVRS'].includes(r.q));
  const record = { ...geicoRecord(), vehicles: COVERED.map((v) => ({ ...v })), trailers: [{ ...COVERED_TRAILER }] };
  const plan = buildPlan(record, { id: 'geico', useGenericRules: false, rules, actions: [] });
  return { h, rows, plan };
}

test('GEICO coverage rows: each row goes to the unit it names, a trailer among the vehicles shifting none (2026-10-28)', async () => {
  const { h, rows, plan } = coverageRowsPage();
  const report = await h.kit.fill(plan, { maxRounds: 40 });
  // Every unit's comprehensive and collision, the trailer's too: TNI's $1,000 deductibles.
  for (const suffix of ['COMP', 'COLL']) {
    for (const [unit, list] of Object.entries(rows[suffix])) assert.equal(list.value, '$1,000 deductible', `${suffix} for ${unit}`);
  }
  // Rental and road service on every motor vehicle, the last one's after its comprehensive.
  for (const [unit, list] of Object.entries(rows.Rental)) assert.equal(list.value, '$40 Per Day, $1,200 Max', `rental for ${unit}`);
  for (const [unit, list] of Object.entries(rows.ERS)) assert.equal(list.value, 'I accept this coverage', `road service for ${unit}`);
  assert.equal(Object.values(rows.HVRS)[0].value, 'I accept this coverage');
  // Fire and theft Not Included on every row, the trailer's too: TNI's standard (2026-10-28).
  for (const [unit, list] of Object.entries(rows.FT)) assert.equal(list.value, 'Not Included', `fire and theft for ${unit}`);
  const trailerFt = report.filled.find((x) => x.label.startsWith('2017 Great Dane') && x.key.startsWith('cov:FT#'));
  assert.equal(trailerFt?.standard, true, 'the trailer\'s fire and theft is filled as a TNI standard');
  assert.deepEqual(plain(report.failed), []);
  assert.deepEqual(plain(report.unknown.map((x) => x.key)), [], 'no coverage row is left unfamiliar');
  assert.deepEqual(plain(report.checks.map((x) => x.key)), []);
});

test('GEICO coverage rows: a row naming no intake unit is named for the agent, never unfamiliar nor another unit\'s', async () => {
  // The quote has a 2012 Kenworth the intake doesn't list, in place of the 2021 Ram 3500.
  const { h, rows, plan } = coverageRowsPage(COVERED_ROWS.map((u) => (u === '2021 RAM 3500' ? '2012 KENWORTH T680' : u)));
  const report = await h.kit.fill(plan, { maxRounds: 40 });
  assert.equal(rows.COMP['2012 KENWORTH T680'].value, '', 'left as it was');
  assert.equal(rows.COMP['2024 RAM 2500'].value, '$1,000 deductible');
  assert.deepEqual(plain(report.unknown.map((x) => x.key)), []);
  const named = plain(report.checks.filter((x) => /2012 KENWORTH/.test(x.label)).map((x) => [x.name, x.note]));
  assert.equal(named.length, 5, JSON.stringify(named));
  for (const [, note] of named) assert.match(note, /matches none of the intake's vehicles and trailers/);
});

// GEICO live run, 2026-10-28 (TX, build 0.9.27): Quote & Coverages came with GEICO's split defaults
// (bodily injury $30,000/$60,000, property damage $25,000, UM $30,000/$60,000, UMPD $25,000). The
// fill read property damage and UMPD as the agent's and set the intake's $1,000,000 CSL, on which
// GEICO took both off the page and drew UM's limits again as CSL, a moment later; UM was tried
// against the split limits shown before ("no option matches"). The report kept both items ("On the
// page now: $25,000", on a page without them) and they held Recalculate until the agent marked them
// done. Scrubbed: GEICO's captions and limits only.
function cslRedrawPage() {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  h.document.body.innerText = STALE;
  let n = 30000;
  // A policy-level list as GEICO draws it: a new uuid each time, captioned by its legend's [for].
  // `box`: drawn again in its place (GEICO's redraw), its old list gone.
  const list = (caption, options, value, box = new FakeNode('div')) => {
    const id = `Id_${randomUUID()}_${n++}`;
    const legend = new FakeNode('gds-label-legend', { attrs: { element: 'label', for: id } });
    legend.append(new FakeNode('span', { textContent: caption }));
    const select = new SelectNode(options, { id, ariaLabel: caption, value });
    for (const old of [...box.children]) old.remove();
    box.append(legend, select);
    return { box, select };
  };
  const UM = 'Uninsured Motorist Bodily Injury (includes Underinsured)';
  const page = {
    h, recalcs: 0,
    liability: list('Liability Coverage', ['Bodily Injury and Property Damage Liability', 'Non-Trucking Liability'], 'Bodily Injury and Property Damage Liability'),
    bi: list('Bodily Injury or Combined Single Limit Liability', ['$30,000/$60,000', '$100,000/$300,000', '$500,000 Combined Single Limit', '$1,000,000 Combined Single Limit'], '$30,000/$60,000'),
    pd: list('Property Damage Liability (PD)', ['$25,000', '$50,000', '$100,000'], '$25,000'),
    // UM no higher than bodily injury: only its split limit while that is $30,000/$60,000.
    um: list(UM, ['$30,000/$60,000'], '$30,000/$60,000'),
    umpd: list('Uninsured Motorist Property Damage (UMPD)', ['$25,000'], '$25,000'),
    med: list('Medical Payments (MED)', [{ text: 'Not Included', value: '' }, '$5,000'], ''),
  };
  for (const k of ['liability', 'bi', 'pd', 'um', 'umpd', 'med']) h.document.body.append(page[k].box);
  // A CSL limit: 200 ms later, property damage and UMPD gone, and UM drawn again with CSL limits.
  let redrawn = false;
  page.bi.select.addEventListener('change', () => {
    if (redrawn || !/combined/i.test(page.bi.select.value)) return;
    redrawn = true;
    setTimeout(() => {
      page.pd.box.remove();
      page.umpd.box.remove();
      page.um = list(UM, ['$100,000 Combined Single Limit', '$300,000 Combined Single Limit', '$500,000 Combined Single Limit'], '$300,000 Combined Single Limit', page.um.box);
    }, 200);
  });
  const recalc = addButton(h, 'Recalculate');
  recalc.onclick = () => { page.recalcs++; rate(h); };
  const record = { ...geicoRecord(), garaging: { state: 'TX' }, coverage: { autoLiability: 'Yes', autoLiabLimit: '$1M CSL' } };
  const rules = geico.rules.filter((r) => ['LiabilityCoverage', 'PropertyDamage', 'UninsuredMotorist', 'UninsuredMotoristPd', 'MedicalPayments'].includes(r.q) || r.ask === 'Bodily Injury or Combined Single Limit Liability');
  page.plan = buildPlan(record, { id: 'geico', useGenericRules: false, rules, actions: geico.actions.filter((a) => a.id === 'recalculate') });
  return page;
}

test('GEICO coverages: a CSL limit takes property damage and UMPD off the page and redraws UM; the report has only what is left, UM given again (2026-10-28)', async () => {
  const p = cslRedrawPage();
  const report = await p.h.kit.fill(p.plan, { replaceChoices: true, maxRounds: 20 });
  // Property damage and UMPD are gone from the page: no item, no blocker, nothing that held Recalculate.
  // (GEICO's pay plans, drawn once rated, are the only question left: no rule for them here.)
  assert.deepEqual(plain([...report.noData, ...report.failed, ...report.checks, ...report.unknown, ...report.leftRequired].map((x) => x.label)), ['give pay plan v2']);
  assert.ok(!report.blockers.some((b) => /Property Damage|UMPD|Uninsured/.test(b)), report.blockers.join(' / '));
  // UM, tried against the split limits before the redraw, is given once more against the CSL ones.
  assert.equal(p.um.select.value, '$100,000 Combined Single Limit');
  assert.deepEqual(plain(report.filled.filter((x) => /Uninsured/.test(x.label)).map((x) => [x.key, x.shown])),
    [['cov:uninsured motorist bodily injury includes underinsured', '$100,000 Combined Single Limit']]);
  assert.equal(p.bi.select.value, '$1,000,000 Combined Single Limit');
  assert.equal(p.med.select.value, '$5,000');
  // Nothing left for the agent: Recalculate clicked, once.
  assert.equal(p.recalcs, 1);
  // The end of the fill read the page once, and that read reconciled the report. Judged at the cursor,
  // property damage and UMPD were never items (nothing to drop), and UM, never failed against the
  // split limits, was given once the cursor reached it (not given again by retryRedrawn).
  assert.deepEqual(plain({ reads: report.reconcile.reads, dropped: report.reconcile.dropped, retried: report.reconcile.retried }), { reads: 1, dropped: 0, retried: 0 });
  assert.ok(report.reconcile.ms >= 0);
});

// TNI, 2026-11-06, W47-03: where GEICO's UM list has split limits only (FL), TNI's $100,000 is
// $100,000/$300,000; a list offering the CSL keeps it. Through the fill's own option selection.
test('GEICO FL UM: $100,000/$300,000 on a split-only list, the CSL kept when offered (W47-03)', async () => {
  const UM = 'Uninsured Motorist Bodily Injury (includes Underinsured)';
  const fillUm = async (options) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Quote & Coverages');
    h.document.body.innerText = STALE;
    const id = `Id_${randomUUID()}_40000`;
    const box = new FakeNode('div');
    const legend = new FakeNode('gds-label-legend', { attrs: { element: 'label', for: id } });
    legend.append(new FakeNode('span', { textContent: UM }));
    const select = new SelectNode(['Please Select', ...options], { id, ariaLabel: UM, value: 'Please Select' });
    box.append(legend, select);
    h.document.body.append(box);
    const record = { ...geicoRecord(), garaging: { state: 'FL' } };
    const plan = buildPlan(record, { id: 'geico', useGenericRules: false, rules: geico.rules.filter((r) => r.q === 'UninsuredMotorist'), actions: [] });
    const report = await h.kit.fill(plan, { replaceChoices: true, maxRounds: 5 });
    return { value: select.value, failed: report.failed.map((x) => x.label) };
  };
  const SPLIT = ['I decline', '$10,000/$20,000', '$25,000/$50,000', '$50,000/$100,000', '$100,000/$300,000'];
  assert.deepEqual(plain(await fillUm(SPLIT)), { value: '$100,000/$300,000', failed: [] });
  assert.deepEqual(plain(await fillUm([...SPLIT, '$100,000 Combined Single Limit'])), { value: '$100,000 Combined Single Limit', failed: [] });
});

// TNI, 2026-11-13, W48-11: a UM list offering neither $100,000 Combined Single Limit nor
// $100,000/$300,000 (VA's starts at $125,000 CSL; IN's UMBI and UIMBI, 0.9.31: "no option matches")
// is the agent's at once, with a note, never a failed fill, and no other amount is picked. Each of
// GEICO's three UM bodily injury questions; FL's split and a list with the CSL are unchanged.
test('GEICO UM without $100,000 in its list: the agent\'s with a note, no other amount picked (W48-11)', async () => {
  const fillUm = async (q, ask, options, state) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Quote & Coverages');
    h.document.body.innerText = STALE;
    const id = `Id_${randomUUID()}_40000`;
    const box = new FakeNode('div');
    const legend = new FakeNode('gds-label-legend', { attrs: { element: 'label', for: id } });
    legend.append(new FakeNode('span', { textContent: ask }));
    const select = new SelectNode(['Please Select', ...options], { id, ariaLabel: ask, value: 'Please Select' });
    box.append(legend, select);
    h.document.body.append(box);
    const record = { ...geicoRecord(), garaging: { state } };
    const plan = buildPlan(record, { id: 'geico', useGenericRules: false, rules: geico.rules.filter((r) => r.q === q), actions: [] });
    const report = await h.kit.fill(plan, { replaceChoices: true, maxRounds: 5 });
    return { value: select.value, failed: report.failed.map((x) => x.label), needs: report.noData.map((x) => [x.note, x.manualOnly]) };
  };
  const VA = ['$125,000 Combined Single Limit', '$300,000 Combined Single Limit', '$500,000 Combined Single Limit', '$750,000 Combined Single Limit', '$1,000,000 Combined Single Limit'];
  const UNOFFERED = /^GEICO doesn't offer \$100,000 (?:uninsured|underinsured) motorist bodily injury.* here \(neither \$100,000 Combined Single Limit nor \$100,000\/\$300,000\): pick the limit yourself\. The fill doesn't pick another amount\.$/;
  for (const [q, ask, state] of [['UninsuredMotorist', 'Uninsured Motorist Bodily Injury (includes Underinsured)', 'VA'],
    ['UninsuredMotoristUmbi', 'Uninsured Motorist Bodily Injury (UMBI)', 'IN'], ['UnderinsuredMotorist', 'Underinsured Motorist Bodily Injury (UIMBI)', 'IN'],
    ['UninsuredMotorist', 'Uninsured Motorist Bodily Injury (includes Underinsured)', 'TX']]) {
    const r = plain(await fillUm(q, ask, VA, state));
    assert.deepEqual([r.value, r.failed, r.needs.length, r.needs[0]?.[1]], ['Please Select', [], 1, true], `${q} ${state}`);
    assert.match(r.needs[0][0], UNOFFERED, `${q} ${state}`);
    // The counterexamples: a list with the CSL keeps it, and a split-only list takes the split (W47-03).
    assert.deepEqual(plain(await fillUm(q, ask, ['$100,000 Combined Single Limit', ...VA], state)), { value: '$100,000 Combined Single Limit', failed: [], needs: [] }, `${q} ${state}`);
    assert.deepEqual(plain(await fillUm(q, ask, ['I decline', '$50,000/$100,000', '$100,000/$300,000'], state)), { value: '$100,000/$300,000', failed: [], needs: [] }, `${q} ${state}`);
  }
});

// What a fill streams to the panel while it runs (progress: the items judged so far, one snapshot a
// round), read as the page takes each answer and every few ms, until `done` settles.
function watchStream(kit, controls, done) {
  const seen = [];
  const look = (at) => { const p = kit.progress(); if (p?.items) seen.push({ at, items: plain(p.items) }); };
  for (const c of controls) c.addEventListener('change', () => look(c.id));
  const timer = setInterval(() => look(null), 2);
  return done.finally(() => clearInterval(timer)).then((report) => ({ report, seen }));
}

// Judged at the cursor (the maintainer, 2026-10-28: the page is answered top to bottom, and what is
// above decides what appears below). GEICO live run, 2026-10-28 (usage session 75b6, 20:23 UTC):
// round by round, Property Damage and UMPD, below the bodily injury limit, were made "not on the
// intake: needs you" before the fill's $1,000,000 CSL above them took them off the page, and UM was
// failed against the split limits drawn before. #226 drops them as the fill ends (reconcile); judged
// at the cursor, no round ever makes them items: they are below the last answer until the page has
// settled after the next one, and by then GEICO has taken them away. Nothing to drop at the end.
test('GEICO coverages judged at the cursor: property damage and UMPD below the CSL limit are never items in any round, UM never failed', async () => {
  const p = cslRedrawPage();
  const fill = p.h.kit.fill(p.plan, { replaceChoices: true, maxRounds: 20 });
  const { report, seen } = await watchStream(p.h.kit, [p.bi.select, p.pd.select, p.um.select, p.umpd.select, p.med.select], fill);
  // Not in the report as the fill ends, and #226's end-of-fill reconciliation (the safety net) had
  // nothing to drop: no round made them items.
  const items = [...report.noData, ...report.failed, ...report.checks, ...report.unknown, ...report.leftRequired];
  assert.ok(!items.some((x) => /Property Damage|UMPD|Uninsured/.test(x.label)), JSON.stringify(plain(items.map((x) => x.label))));
  assert.equal(report.reconcile.dropped, 0, 'no item was made for a question the page then took away');
  assert.equal(report.reconcile.retried, 0, 'UM was never failed against the split limits');
  // Nor streamed to the panel in any round.
  assert.ok(seen.length >= 3, `the panel had the fill's items while it ran (${seen.length} snapshots)`);
  const said = seen.flatMap((s) => s.items.map((x) => x.label));
  assert.ok(!said.some((l) => /Property Damage|UMPD|Uninsured/.test(l)), `streamed: ${[...new Set(said)].join(' / ')}`);
  assert.equal(p.um.select.value, '$100,000 Combined Single Limit');
  assert.equal(p.recalcs, 1);
});

// The cursor, generically: on a page answered top to bottom, a question is judged only once every
// answer above it is in and the page has settled; an answer's own redraw (a question taken away, one
// drawn, 200 ms after it, as GEICO draws them) decides what is below it. At each answer the fill
// gives, nothing below it has an item or a mark yet. The report lists what is left in page order.
test('judged at the cursor: no item or mark below an answer still to give; what an answer removes is never an item; the review list in page order', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const sel = (id, label, options, value = '') => new SelectNode(['', ...options], { id: `Id_${id}_1`, ariaLabel: label, value });
  const kind = sel('GiveKind', 'Kind', ['Owner', 'Renter']);
  const unknown = makeInput({ id: 'Id_GiveNickname_1', ariaLabel: 'Nickname' });
  const landlord = sel('GiveLandlord', 'Landlord', ['Yes', 'No']);
  const size = sel('GiveSize', 'Size', ['Small', 'Large']);
  const color = sel('GiveColor', 'Color', ['Red', 'Blue']);
  const box = new FakeNode('div');
  box.append(kind, unknown, landlord, size, color);
  h.document.body.append(box);
  // Owner: the page takes the nickname and the landlord question away, a moment after the answer,
  // and draws the deed's year in their place.
  const deed = makeInput({ id: 'Id_GiveDeedYear_1', ariaLabel: 'Deed year' });
  kind.addEventListener('change', () => setTimeout(() => {
    unknown.remove();
    landlord.remove();
    box.children.splice(1, 0, deed);
    deed.parentElement = box;
    deed.ownerDocument = h.document;
  }, 200));
  const order = () => [...box.children];
  const plan = [
    { id: 1, field: 'GiveKind', path: 'x.kind', name: 'Kind', kind: 'choice', value: 'Owner' },
    { id: 2, field: 'GiveLandlord', path: 'x.landlord', name: 'Landlord', kind: 'choice', value: null },
    { id: 3, field: 'GiveSize', path: 'x.size', name: 'Size', kind: 'choice', value: 'Large' },
    { id: 4, field: 'GiveColor', path: 'x.color', name: 'Color', kind: 'choice', value: null },
  ];
  // At each answer, the questions below it: none has an item streamed or a mark on the page.
  const below = [];
  for (const c of [kind, size]) c.addEventListener('change', () => {
    const under = order().slice(order().indexOf(c) + 1);
    const p = h.kit.progress();
    below.push({ at: c.id, marked: under.filter((n) => n.getAttribute('data-rater-autofill')).map((n) => n.id),
      items: (p?.items ?? []).filter((x) => under.some((n) => x.key === `ref:${n.id.replace(/^Id_|_1$/g, '')}`)).map((x) => x.key) });
  });
  const { report, seen } = await watchStream(h.kit, [], h.kit.fill(plan, { maxRounds: 10 }));
  assert.deepEqual(below.map((x) => x.at), ['Id_GiveKind_1', 'Id_GiveSize_1'], 'two answers, top to bottom');
  for (const x of below) assert.deepEqual(plain([x.marked, x.items]), [[], []], `nothing below ${x.at} judged while it was given`);
  // What the first answer took away was never an item, streamed or reported.
  const streamed = new Set(seen.flatMap((s) => s.items.map((x) => x.key)));
  assert.ok(!streamed.has('ref:GiveNickname') && !streamed.has('ref:GiveLandlord'), [...streamed].join(' / '));
  assert.equal(report.reconcile.dropped, 0);
  // What is left, in the page's order: the deed's year (drawn by the answer, unfamiliar), then the color.
  const left = [...report.unknown, ...report.noData].sort((a, b) => a.order - b.order);
  assert.deepEqual(plain(left.map((x) => [x.key, x.order])), [['ref:GiveDeedYear', 1], ['ref:GiveColor', 3]]);
  // Each snapshot streamed lists its items in the page's order too.
  for (const s of seen) assert.deepEqual(s.items.map((x) => x.order), s.items.map((x) => x.order).sort((a, b) => a - b));
  assert.deepEqual([kind.value, size.value], ['Owner', 'Large']);
});

test('the review items left on the page say what the page shows now; a gone question is dropped and holds nothing', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const stays = new SelectNode(['', 'A', 'B'], { id: 'Id_GiveStays_1', ariaLabel: 'Stays', value: 'A' });
  const goes = new SelectNode(['', 'X'], { id: 'Id_GiveGoes_1', ariaLabel: 'Goes', value: 'X' });
  const answer = new SelectNode(['', 'Yes', 'No'], { id: 'Id_GiveAnswer_1', ariaLabel: 'Answer', value: '' });
  h.document.body.append(stays, goes, answer);
  // The answer redraws the page: Stays offers C and shows B, Goes is taken away.
  answer.addEventListener('change', () => {
    stays.options.push(new OptionNode('C'));
    stays.value = 'B';
    goes.remove();
  });
  const plan = [
    { id: 1, field: 'GiveStays', path: 'geico.qStays', name: 'Stays', kind: 'choice', value: null },
    { id: 2, field: 'GiveGoes', path: 'geico.qGoes', name: 'Goes', kind: 'choice', value: null },
    { id: 3, field: 'GiveAnswer', path: 'geico.qAnswer', name: 'Answer', kind: 'choice', value: 'Yes' },
  ];
  const report = await h.kit.fill(plan, { maxRounds: 5 });
  assert.equal(answer.value, 'Yes');
  // Read before the answer (A, without C), said as the page has it as the fill ends.
  assert.deepEqual(plain(report.noData.map((x) => [x.key, x.current, x.options])), [['ref:GiveStays', 'B', ['A', 'B', 'C']]]);
  assert.deepEqual(plain(report.blockers), ['needs you: Stays']);
  assert.equal(report.reconcile.dropped, 1);
});

// An answer that went in and whose question a later answer then takes off the page (GEICO: property
// damage answered, then the CSL liability limit removes it) is said `gone`: the panel lists no row for
// it. The answers left say what the page shows now (`now`), in the page's own format.
test('an answer the fill gave whose question a later answer takes off the page is gone; the others show the page', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const pd = new SelectNode(['', '$25,000', '$50,000'], { id: 'Id_GivePd_1', ariaLabel: 'Property Damage Liability (PD)', value: '$25,000' });
  const bi = new SelectNode(['', '$30,000/$60,000', '$1,000,000 Combined Single Limit'], { id: 'Id_GiveBi_1', ariaLabel: 'Bodily Injury or Combined Single Limit Liability', value: '$30,000/$60,000' });
  const zip = makeInput({ id: 'Id_GiveZip_1', ariaLabel: 'Zip Code', value: '' });
  h.document.body.append(pd, bi, zip);
  bi.addEventListener('change', () => { if (/Combined/.test(bi.value)) pd.remove(); });
  // The page writes its own format of the ZIP a moment after it is typed, as GEICO's mask does.
  zip.addEventListener('change', () => { setTimeout(() => { zip.value = `${zip.value}-1234`; }, 50); });
  const plan = [
    { id: 1, field: 'GivePd', path: 'geico.qPd', name: 'Property damage', kind: 'choice', value: '$50,000' },
    { id: 2, field: 'GiveBi', path: 'coverage.autoLiabLimit', name: 'Liability limit', kind: 'choice', value: '$1,000,000 Combined Single Limit' },
    { id: 3, field: 'GiveZip', path: 'garaging.zip', name: 'ZIP', kind: 'zip', value: '21000' },
  ];
  const report = await h.kit.fill(plan, { replaceChoices: true, maxRounds: 6 });
  assert.equal(h.document.getElementById('Id_GivePd_1'), null, 'the liability limit took property damage off the page');
  assert.deepEqual(plain(report.filled.map((x) => [x.key, x.shown, x.gone ?? false, x.now ?? null, x.changed ?? null])), [
    ['ref:GivePd', '$50,000', true, null, null],
    ['ref:GiveBi', '$1,000,000 Combined Single Limit', false, '$1,000,000 Combined Single Limit', null],
    ['ref:GiveZip', '21000', false, '21000-1234', null],
  ]);
  assert.equal(report.reconcile.gone, 1);
  assert.equal(report.reconcile.reads, 1, 'from the end of the fill\'s own read');
});

// A card the page collapses after its questions were answered (GEICO's cargo card after Recalculate,
// in the GEICO mock): its fields are in the page, not shown. Its answers and items stay, off screen
// ('hidden'), saying nothing of what the page shows; the panel's reading says the same (present).
test('answers and items in a section the page closes stay, off screen, with nothing said of the page', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const cargo = new SelectNode(['', 'Yes', 'No'], { id: 'Id_GiveCargo_1', ariaLabel: 'Cargo', value: '' });
  const limit = new SelectNode(['', '$50,000', '$100,000'], { id: 'Id_GiveLimit_1', ariaLabel: 'Cargo limit', value: '' });
  const close = new SelectNode(['', 'Done'], { id: 'Id_GiveClose_1', ariaLabel: 'Close', value: '' });
  h.document.body.append(cargo, limit, close);
  close.addEventListener('change', () => { cargo._visible = false; limit._visible = false; });
  const plan = [
    { id: 1, field: 'GiveCargo', path: 'coverage.cargo', name: 'Cargo', kind: 'choice', value: 'Yes' },
    { id: 2, field: 'GiveLimit', path: 'coverage.cargoLimit', name: 'Cargo limit', kind: 'choice', value: null },
    { id: 3, field: 'GiveClose', path: 'geico.qClose', name: 'Close', kind: 'choice', value: 'Done' },
  ];
  const report = await h.kit.fill(plan, { maxRounds: 6 });
  assert.deepEqual(plain(report.filled.map((x) => [x.key, x.offPage ?? null, x.gone ?? false, x.now ?? null])),
    [['ref:GiveCargo', 'hidden', false, null], ['ref:GiveClose', null, false, 'Done']]);
  assert.deepEqual(plain(report.noData.map((x) => [x.key, x.offPage, x.current])), [['ref:GiveLimit', 'hidden', null]]);
  assert.deepEqual(plain(h.kit.present([{ key: 'ref:GiveLimit', label: 'Cargo limit' }, { key: 'ref:Nothing', label: 'x' }])), [{ key: 'ref:GiveLimit', label: 'Cargo limit', hidden: true }]);
});

// Last in this file: the invariant (assertLive) held over the fills of every test above, not a few.
test('every fill in this file ended with only what is on the page in its report', () => {
  assert.ok(liveChecked.fills >= 500, `${liveChecked.fills} fills checked`);
  assert.ok(liveChecked.items >= 300, `${liveChecked.items} items checked`);
  assert.ok(liveChecked.answers >= 500, `${liveChecked.answers} answers checked`);
});

// And every item of those fills carried a resolution that agrees with it (assertResolved).
test('every report item of this file\'s fills has a resolution that agrees with its list and fields', () => {
  assert.ok(resolutionChecked.items >= 1000, `${resolutionChecked.items} items checked`);
  for (const status of ['answered', 'kept', 'open', 'agent', 'confirm', 'review', 'failed', 'unknown']) assert.ok(resolutionChecked.statuses.has(status), `no item was ${status}`);
});

// Review of PR #282: a date the page rewrites between MM/DD/YYYY and ISO (a date mask) still agrees
// with the answer, and each form keeps its own month and day.
test('loose reads 01/05/1980 and 1980-01-05 as the same date, and keeps month and day apart', async () => {
  const { loose } = await import('../src/kit/text.js');
  for (const same of ['1/5/1980', '01/05/1980', '1980-01-05', '01-05-1980']) assert.equal(loose(same), 'd01051980', same);
  assert.equal(loose('2020-12-20'), loose('12/20/2020'));
  assert.notEqual(loose('1980-05-01'), loose('01/05/1980'), 'May 1 is not January 5');
});

// Review of PR #282 (an independent pass): a control in an open shadow root labelled by an element
// of the page around it (aria-labelledby) keeps that label, as before the kit was split.
test('a control in a shadow root is labelled by the page element its aria-labelledby names', () => {
  const h = harness();
  const label = new FakeNode('span', { id: 'cargoLimitLabel', textContent: 'Cargo limit' });
  const box = new SelectNode(['', '$50,000'], { id: 'limitBox', attrs: { 'aria-labelledby': 'cargoLimitLabel' } });
  const host = new FakeNode('gds-select');
  host.attachShadow({ mode: 'open' });
  host.shadowRoot.append(box);
  h.document.body.append(label, host);
  const c = h.kit.capture(null, []).controls.find((x) => x.id === 'limitBox');
  assert.match(String(c?.label ?? ''), /Cargo limit/);
});

// Audit 2026-11-07 (ENG-14): a design system's components switched to closed shadow roots would
// hide the whole page from the kit. In an extension's isolated world (GEICO's kit) Chrome hands
// the kit a closed root (chrome.dom.openOrClosedShadowRoot): its controls are read and filled.
test('a control in a closed shadow root is read and filled where Chrome gives the kit the root', async () => {
  const page = (dom) => {
    const h = harness();
    if (dom) h.context.chrome = { dom: { openOrClosedShadowRoot: (el) => el.shadowRoot ?? el._closedRoot ?? null } };
    const box = new SelectNode(['', '$50,000', '$100,000'], { id: 'limitBox', ariaLabel: 'Cargo limit' });
    const host = new FakeNode('gds-select');
    host.attachShadow({ mode: 'closed' }).append(box);
    h.document.body.append(host);
    return { h, box };
  };
  const step = { id: 'cargo', selector: '#limitBox', path: 'coverage.cargoLimit', name: 'Cargo limit', kind: 'choice', value: '$100,000' };
  const { h, box } = page(true);
  assert.ok(h.kit.capture(null, []).controls.some((x) => x.id === 'limitBox'), 'read through the closed root');
  const report = await h.kit.fill([step], { maxRounds: 3 });
  assert.equal(box.value, '$100,000');
  assert.equal(report.filled.length, 1);
  // Without chrome.dom (the page's own world) a closed root stays closed: nothing is read there.
  const closed = page(false);
  assert.ok(!closed.h.kit.capture(null, []).controls.some((x) => x.id === 'limitBox'));
});

// Review of PR #282 (an independent pass): while a fill runs in the frame, present() reads the
// fill's own hidden-but-fillable fields, not the panel's list, as before the kit was split.
test('present during a fill keeps the fill\'s hidden fields it may fill', async () => {
  const h = harness();
  const secret = makeInput({ id: 'secret', ariaLabel: 'Secret' });
  secret._visible = false;
  const name = makeInput({ id: 'name', ariaLabel: 'Name' });
  h.document.body.append(secret, name);
  let during = null;
  const look = () => { during ??= plain(h.kit.present([{ key: 'secret', label: 'Secret' }])); };
  name.addEventListener('input', look);
  name.addEventListener('change', look);
  await h.kit.fill([
    { id: 'name', selector: '#name', path: 'x.name', kind: 'text', value: 'Sam' },
    { id: 'secret', selector: '#secret', path: 'x.secret', kind: 'text', value: 's', hidden: true },
  ], { maxRounds: 2 });
  assert.ok(during, 'present ran during the fill');
  assert.equal(during[0]?.hidden, undefined, 'the fill may fill it: present sees the control');
});

// Audit 2026-11-07 (LEARN-07): an agent edit the panel never heard (closed, on another tab, a page
// the recorder wasn't in) left no mark, and the next fill on Progressive or GEICO (replaceChoices)
// took the agent's choice for a pre-selection and put its own back. A choice a fill on this tab gave
// that now shows otherwise isn't the extension's: kept and flagged.
// What a fill gave, as the panel keeps it for the tab's next fills (rememberFill, fillOptions).
const givenBy = (...reports) => Object.fromEntries(reports.flatMap((r) => r.filled).map((x) => [x.key, { path: x.path ?? null, shown: x.shown ?? null }]));

test('a choice an earlier fill gave that now shows otherwise is kept and flagged, not replaced', async () => {
  const h = harness();
  const radius = new SelectNode(['', '0-50 miles', '51-200 miles', '201+ miles'], { id: 'radius', value: '' });
  const years = new SelectNode(['', '1', '3', '5+'], { id: 'years', value: '' });
  h.document.body.append(radius, years);
  const plan = [
    { id: 'radius', selector: '#radius', path: 'operations.radius', name: 'Radius', kind: 'choice', value: '0-50 miles' },
    { id: 'years', selector: '#years', path: 'business.years', name: 'Years in business', kind: 'choice', value: '5+' },
  ];
  const first = await h.kit.fill(plan.slice(0, 1), { maxRounds: 3, replaceChoices: true });
  assert.equal(radius.value, '0-50 miles');
  const givenBefore = givenBy(first);
  // The agent changes the radius with no panel to hear it; the page pre-selects the years.
  radius.value = '201+ miles';
  years.value = '1';
  let report = await h.kit.fill(plan, { maxRounds: 3, replaceChoices: true, givenBefore });
  assert.equal(radius.value, '201+ miles', 'what was changed after the fill stays');
  assert.equal(years.value, '5+', 'a pre-selection no fill gave is replaced, as before');
  assert.deepEqual(plain(report.checks.map((x) => [x.stepId, x.note])), [['radius', 'This was changed after it was filled (Radius): left as it is. Check it.']]);
  assert.ok(!report.filled.some((x) => x.stepId === 'radius'));
  // Replace existing answers: the agent asks for it, so it is given again.
  await h.kit.fill(plan, { maxRounds: 3, replaceChoices: true, overwrite: true, givenBefore });
  assert.equal(radius.value, '0-50 miles');
  // Still what the fill gave, with the intake now saying otherwise: the fill's own, given anew.
  await h.kit.fill([{ ...plan[0], value: '51-200 miles' }], { maxRounds: 3, replaceChoices: true, givenBefore });
  assert.equal(radius.value, '51-200 miles');
  // Given for another rule's path (another vehicle's): not this one's, replaced as before.
  radius.value = '201+ miles';
  const elsewhere = Object.fromEntries(Object.entries(givenBefore).map(([key, x]) => [key, { ...x, path: 'vehicles[1].radius' }]));
  await h.kit.fill(plan.slice(0, 1), { maxRounds: 3, replaceChoices: true, givenBefore: elsewhere });
  assert.equal(radius.value, '0-50 miles');
});

test('a value an earlier fill gave that a rule replaces (`replace`) is kept once it shows otherwise', async () => {
  const h = harness();
  const state = new SelectNode(['', 'Florida', 'Georgia'], { id: 'mailingState', value: 'Georgia' });
  h.document.body.append(state);
  const step = { id: 'state', selector: '#mailingState', path: 'garaging.state', name: 'Mailing state', kind: 'choice', value: 'Florida', replace: true };
  const first = await h.kit.fill([step], { maxRounds: 3 });
  assert.equal(state.value, 'Florida', 'the page\'s own value, which no fill gave, is replaced');
  state.value = 'Georgia';
  const report = await h.kit.fill([step], { maxRounds: 3, givenBefore: givenBy(first) });
  assert.equal(state.value, 'Georgia');
  assert.equal(report.checks[0]?.note, 'This was changed after it was filled (Mailing state): left as it is. Check it.');
});

// Review of PR #374: a fill reports a list's several picks in the answer's order ("Gravel; Sand"),
// the page reads them back in its own ("Sand; Gravel"): the same picks, not an edit.
test('a list\'s several picks read back in another order are what the fill gave; other picks are an edit', async () => {
  const h = harness();
  const goods = new SelectNode(['Sand', 'Gravel', 'Steel'], { id: 'goods' });
  goods.multiple = true;
  Object.defineProperty(goods, 'selectedOptions', { get: () => goods.options.filter((o) => o.selected) });
  h.document.body.append(goods);
  const step = { id: 'goods', selector: '#goods', path: 'operations.commodities', name: 'Commodities', kind: 'choice', value: 'Gravel; Sand' };
  const first = await h.kit.fill([step], { maxRounds: 3, replaceChoices: true });
  assert.deepEqual(plain(first.filled.map((x) => x.shown)), ['Gravel; Sand']);
  // The intake now says otherwise: the fill's own picks, given anew.
  let report = await h.kit.fill([{ ...step, value: 'Steel' }], { maxRounds: 3, replaceChoices: true, givenBefore: givenBy(first) });
  assert.deepEqual(goods.options.map((o) => !!o.selected), [false, false, true]);
  assert.deepEqual(plain(report.checks), []);
  // Picks the agent changed are kept and flagged.
  for (const o of goods.options) o.selected = o.text !== 'Gravel';
  report = await h.kit.fill([step], { maxRounds: 3, replaceChoices: true, givenBefore: givenBy(first) });
  assert.deepEqual(goods.options.map((o) => !!o.selected), [true, false, true]);
  assert.equal(report.checks[0]?.note, 'This was changed after it was filled (Commodities): left as it is. Check it.');
});

// The maintainer, 2026-11-07: on GEICO's Quote & Coverages too, an answer the fill gave that shows
// otherwise now is kept and flagged, by the agent's Fill this page as well, also where the panel's
// keys of the tab's answers don't name it (a panel opened again knows it from the kept reports only).
test('on the steps where the page takes answers back, an answer showing otherwise is kept by every fill', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  const comp = new SelectNode(['Not Included', '$500 deductible', '$1,000 deductible'], { id: `Id_${randomUUID()}_20000_COMP`, value: 'Not Included' });
  h.document.body.append(comp);
  const step = { id: 'comp', selector: '[id$="_COMP"]', steps: ['Quote & Coverages'], path: 'geico.qCOMP', name: 'Comprehensive', kind: 'choice', value: '$1,000 deductible' };
  const first = await h.kit.fill([step], { maxRounds: 3, replaceChoices: true });
  comp.value = 'Not Included';
  let report = await h.kit.fill([step], { maxRounds: 3, replaceChoices: true, takenBack: { steps: ['Quote & Coverages'], keys: {} }, givenBefore: givenBy(first) });
  assert.equal(comp.value, 'Not Included');
  assert.deepEqual(plain(report.checks.map((x) => x.note)), ['This was changed after it was filled (Comprehensive): left as it is. Check it.']);
  // Replace existing answers gives it again.
  report = await h.kit.fill([step], { maxRounds: 3, replaceChoices: true, overwrite: true, takenBack: { steps: ['Quote & Coverages'], keys: {} }, givenBefore: givenBy(first) });
  assert.equal(comp.value, '$1,000 deductible');
});

// The recorder is paused as a fill begins, but the kit's own edit guard came on only after the
// fill's first wait for the page (up to 15 s on a page waiting on its server): an agent's pick in
// that wait was neither the recorder's nor the guard's, and the fill put its own choice over it.
test('an agent edit while the fill waits for the page to settle is protected, and the fill stops', async () => {
  const h = harness();
  const radius = new SelectNode(['', '0-50 miles', '51-200 miles'], { id: 'radius', value: '' });
  const years = new SelectNode(['', '1', '3', '5+'], { id: 'years', value: '' });
  h.document.body.append(radius, years);
  let observers = 0;
  h.context.MutationObserver = class {
    constructor() {
      // The first wait is the fill's start: the agent picks the radius meanwhile.
      if (++observers === 1) setTimeout(() => {
        radius.dispatchEvent({ type: 'pointerdown', target: radius, isTrusted: true });
        radius.value = '51-200 miles';
        radius.dispatchEvent({ type: 'change', target: radius, isTrusted: true });
      }, 10);
    }
    observe() {} disconnect() {}
  };
  const report = await h.kit.fill([
    { id: 'radius', selector: '#radius', path: 'operations.radius', name: 'Radius', kind: 'choice', value: '0-50 miles' },
    { id: 'years', selector: '#years', path: 'business.years', name: 'Years in business', kind: 'choice', value: '5+' },
  ], { maxRounds: 3, replaceChoices: true });
  assert.equal(radius.value, '51-200 miles', 'the agent\'s pick stays');
  assert.equal(years.value, '', 'an edit during a fill stops it, as later in the fill');
  assert.equal(report.halted, true);
  assert.equal(report.reason, 'An agent edit interrupted filling. Review before resuming.');
  assert.equal(report.protectedKeys.length, 1);
});

// An ExtJS combo's pick sets its box with no input or change event (2026-10-20): during a fill the
// edit guard never heard it, the paused recorder neither, and the agent's pick was nobody's.
test('a detached list pick that fires no input or change event still stops the fill, and the box stays the agent\'s', async () => {
  const h = harness({ ext: true });
  const combo = addExtText(h, 'combo', '1002', { ref: 'Test.combo', caption: 'Combo', value: 'wanted' });
  const popup = new FakeNode('div', { className: 'x-boundlist' });
  const option = new FakeNode('div', { className: 'x-boundlist-item' });
  popup.append(option); h.document.body.append(popup);
  h.document.activeElement = combo.input;
  const button = addButton(h, 'Continue');
  let clicks = 0, settles = 0;
  button.onclick = () => { clicks++; };
  h.context.MutationObserver = class {
    constructor() {
      if (++settles === 2) setTimeout(() => {
        option.dispatchEvent({ type: 'pointerdown', target: option, isTrusted: true });
        combo.cmp.setValue('Agent choice');
      }, 10);
    }
    observe() {} disconnect() {}
  };
  const report = await h.kit.fill([{ id: 'combo', field: 'Test.combo', kind: 'text', value: 'wanted', name: 'Combo' }],
    { maxRounds: 2, advance: { text: 'Continue' } });
  assert.equal(clicks, 0);
  assert.equal(report.halted, true);
  assert.deepEqual([...report.protectedKeys], ['ref:Test.combo']);
  assert.equal(combo.input.value, 'Agent choice');
});

// Audit 2026-11-07 (ENG-07): a live fill that halted or failed an answer came back without the
// waits, presses and answers that led there; only a developer recording had them. Every fill keeps
// them, value free, and one that halts or fails an answer carries the last of them (`timeline`).
test('a fill that fails an answer carries its timeline, value free, without a recording; one that does not, none', async () => {
  const run = async (plan) => {
    const h = harness();
    h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
    const events = new Set();
    h.document.addEventListener('rater-trace', (e) => events.add(e));
    h.document.body.append(new SelectNode([{ text: '', value: '' }, { text: '3', value: '3' }], { id: 'yrsInBusiness', ariaLabel: 'Years in Business' }));
    h.document.body.append(new SelectNode([{ text: '', value: '' }, { text: 'Owner', value: 'O' }], { id: 'role', ariaLabel: 'Role' }));
    addButton(h, 'Continue');
    const report = await h.kit.fill(plan, { maxRounds: 4, advance: { text: '^Continue$' } });
    return { report, said: events.size, kit: h.kit };
  };
  const years = { id: 'years', path: 'applicant.yearsInBusiness', selector: '#yrsInBusiness', kind: 'choice', value: '3', name: 'Years in business' };
  const role = { id: 'role', path: 'applicant.role', selector: '#role', kind: 'choice', value: 'Secret Value Partner', name: 'Role' };
  const failed = await run([years, role]);
  assert.ok(failed.report.failed.length || failed.report.halted, JSON.stringify({ failed: failed.report.failed, noData: failed.report.noData }));
  assert.equal(failed.said, 0, 'no recording: nothing dispatched');
  const timeline = failed.report.timeline;
  assert.ok(Array.isArray(timeline) && timeline.length, 'its timeline');
  const answer = timeline.find((e) => e.what === 'answer');
  assert.deepEqual([answer.label, answer.kind, answer.ok, typeof answer.ms, typeof answer.at], ['Years in Business', 'choice', true, 'number', 'number']);
  assert.ok(timeline.some((e) => e.what === 'wait' && e.why === 'answer' && e.ended === 'quiet'));
  assert.ok(!JSON.stringify(timeline).includes('Secret Value'), 'never an answer');
  assert.deepEqual(failed.kit.timeline(), timeline, 'the kit hands it to the panel too');
  const clean = await run([years]);
  assert.equal(clean.report.timeline, undefined, 'a fill with nothing failed carries none');
});

// Audit 2026-11-07 (ENG-18): a write focuses its field and blurs it, so an automatic fill that
// wrote while the agent typed in another field took their next keystrokes. The write waits until
// they pause, and their field has its focus back after it.
test('a write waits while the agent types in another field, and gives that field its focus back', async () => {
  const h = harness();
  const notes = makeInput({ id: 'notes', ariaLabel: 'Notes' });
  const years = new SelectNode([{ text: '', value: '' }, { text: '3', value: '3' }], { id: 'yrsInBusiness', ariaLabel: 'Years in Business' });
  h.document.body.append(years, notes);
  for (const el of [notes, years]) {
    el.focus = () => { h.document.activeElement = el; };
    el.blur = () => { if (h.document.activeElement === el) h.document.activeElement = h.document.body; };
  }
  let wroteAt = null;
  years.addEventListener('change', () => { wroteAt ??= clock.Date.now(); });
  // The agent is in Notes, typing: a key now and another a second later.
  notes.focus();
  const key = () => notes.dispatchEvent({ type: 'keydown', key: 'a', target: notes, isTrusted: true });
  key();
  const started = clock.Date.now();
  setTimeout(key, 1000);
  const report = await h.kit.fill([{ id: 'years', path: 'applicant.yearsInBusiness', selector: '#yrsInBusiness', kind: 'choice', value: '3', name: 'Years in business' }], { maxRounds: 3 });
  assert.equal(years.value, '3', JSON.stringify(report.failed));
  assert.ok(wroteAt - started >= 2500, `written ${wroteAt - started} ms in, while the agent typed`);
  assert.equal(h.document.activeElement, notes, 'their field has its focus back');
  // Nobody typing: written at once, and focus where the write leaves it.
  const quiet = harness();
  const box = new SelectNode([{ text: '', value: '' }, { text: '3', value: '3' }], { id: 'yrsInBusiness', ariaLabel: 'Years in Business' });
  quiet.document.body.append(box);
  let at = null;
  box.addEventListener('change', () => { at ??= clock.Date.now(); });
  const t0 = clock.Date.now();
  await quiet.kit.fill([{ id: 'years', path: 'applicant.yearsInBusiness', selector: '#yrsInBusiness', kind: 'choice', value: '3', name: 'Years in business' }], { maxRounds: 3 });
  assert.equal(box.value, '3');
  assert.notEqual(at, null, 'the quiet write dispatched change');
  assert.ok(at - t0 < 1000, `${at - t0} ms`);
});

// CodeRabbit on #435: the agent edits a question while an AI answer waits for them to stop typing
// elsewhere. The answer isn't written after the wait: the edit stops it, as one before it would.
test('an agent edit while an answer waits on their typing stops that answer', async () => {
  const h = harness();
  const pick = (id, label, options) => new SelectNode([{ text: 'Select one', value: '' }, ...options], { id, ariaLabel: label });
  const commodity = pick('commodity', 'Commodity category', [{ text: 'Consumer Goods', value: 'cg' }, { text: 'Building Materials', value: 'bm' }]);
  const radius = pick('radius', 'Radius', [{ text: 'Local', value: 'l' }, { text: 'Long haul', value: 'lh' }]);
  const notes = makeInput({ id: 'notes', ariaLabel: 'Notes' });
  h.document.body.append(commodity, radius, notes);
  for (const el of [notes, commodity, radius]) {
    el.focus = () => { h.document.activeElement = el; };
    el.blur = () => { if (h.document.activeElement === el) h.document.activeElement = h.document.body; };
  }
  const report = await h.kit.fill([], { maxRounds: 1 });
  const key = (label) => report.unknown.find((x) => x.label === label).key;
  // The agent types in Notes, then picks the radius themselves half a second later.
  notes.focus();
  notes.dispatchEvent({ type: 'keydown', key: 'a', target: notes, isTrusted: true });
  setTimeout(() => {
    radius.dispatchEvent({ type: 'pointerdown', target: radius, isTrusted: true });
    radius.value = 'l';
    radius.dispatchEvent({ type: 'change', target: radius, isTrusted: true });
  }, 500);
  const results = await h.kit.answer([{ key: key('Commodity category'), label: 'Commodity category', value: 'Consumer Goods' }]);
  assert.equal(commodity.value, '', 'nothing written after the edit');
  assert.deepEqual([results[0].ok, results[0].code], [false, 'fill.interrupted']);
  assert.match(results[0].reason, /agent edit interrupted/);
  assert.notEqual(commodity.getAttribute('data-rater-autofill'), 'failed', 'not marked as failed');
  assert.equal(radius.value, 'l', 'the agent\'s pick stays');
});

// CodeRabbit on #435: the agent edits a question while a list (a plain one, or select2) waits for its
// options. The wait sees that edit too: nothing is picked, and the answer reports the interruption.
test('an agent edit while an answer list waits for its options (plain, select2) stops it before the pick', async () => {
  for (const select2 of [false, true]) {
  const h = harness();
  const select = new SelectNode([{ text: 'Select one', value: '' }], { id: 'classCodeAndDescription', ariaLabel: 'Classification' });
  const container = new FakeNode('span', { className: 'select2 select2-container' });
  container.append(new FakeNode('span', { className: 'select2-selection' }));
  if (select2) select.className = 'select2-hidden-accessible';
  const radius = new SelectNode([{ text: 'Select one', value: '' }, { text: 'Local', value: 'l' }, { text: 'Long haul', value: 'lh' }], { id: 'radius', ariaLabel: 'Radius' });
  h.document.body.append(select, container, radius);
  const report = await h.kit.fill([], { maxRounds: 1 });
  const key = report.unknown.find((x) => x.label === 'Classification')?.key;
  assert.ok(key, JSON.stringify(report.unknown.map((x) => x.label)));
  // Its options come 2 s later; the agent picks the radius themselves half a second in.
  setTimeout(() => { select.options = [...select.options, { text: 'Trucking', value: 't' }]; }, 2000);
  setTimeout(() => {
    radius.dispatchEvent({ type: 'pointerdown', target: radius, isTrusted: true });
    radius.value = 'l';
    radius.dispatchEvent({ type: 'change', target: radius, isTrusted: true });
  }, 500);
  const t0 = clock.Date.now();
  const results = await h.kit.answer([{ key, label: 'Classification', value: 'Trucking' }]);
  assert.ok(clock.Date.now() - t0 < 1500, `ended ${clock.Date.now() - t0} ms in`);
  assert.equal(select.value, '', 'nothing picked after the edit');
  assert.deepEqual([results[0].ok, results[0].code], [false, 'fill.interrupted']);
  assert.equal(radius.value, 'l', "the agent's pick stays");
  }
});

// CodeRabbit on #435: the agent moves to another field while a write is under way. That field keeps
// the focus: it is given back only where the write left it.
test('a field the agent moved to during a write keeps the focus', async () => {
  const h = harness();
  const notes = makeInput({ id: 'notes', ariaLabel: 'Notes' });
  const other = makeInput({ id: 'other', ariaLabel: 'Other' });
  const years = new SelectNode([{ text: '', value: '' }, { text: '3', value: '3' }], { id: 'yrsInBusiness', ariaLabel: 'Years in Business' });
  h.document.body.append(years, notes, other);
  for (const el of [notes, other, years]) {
    el.focus = () => { h.document.activeElement = el; };
    el.blur = () => { if (h.document.activeElement === el) h.document.activeElement = h.document.body; };
  }
  notes.focus();
  // As the answer goes in, the agent clicks into Other.
  years.addEventListener('change', () => { other.focus(); });
  await h.kit.fill([{ id: 'years', path: 'applicant.yearsInBusiness', selector: '#yrsInBusiness', kind: 'choice', value: '3', name: 'Years in business' }], { maxRounds: 3 });
  assert.equal(years.value, '3');
  assert.equal(h.document.activeElement, other, 'the field they moved to keeps it');
});

// Review of #475: an answer on Rates re-arms its coverage's Done by the step's `section` (any cargo
// question, reefer breakdown included; a question of GL's or interchange's open section).
test('Progressive: an answer on Rates re-arms the Done of its coverage section', async () => {
  const { buildPlan } = await import('../src/plan.js');
  const { progressive } = await import('../src/carriers/progressive.js');
  const { context } = harness({ ext: true });
  const made = context.__raterAdapter.create({});
  const rearm = (step) => Array.from(made.rearm('CoveragesRates', step)).filter((id) => id.startsWith('done'));
  const record = { applicant: { name: 'Synthetic LLC' }, garaging: { state: 'FL' }, operations: { businessClass: 'Expediter' }, drivers: [], vehicles: [],
    trailers: [{ type: 'Dry Van' }], trailerInfo: { interchange: true, interchangeLimit: '$50,000' }, priorInsurance: [],
    coverage: { cargo: true, cargoLimit: 100000, cargoDeductible: 1000, reeferBreakdown: true, gl: true }, claims: {} };
  const plan = buildPlan(record, progressive, {});
  const byQ = (q) => plan.find((s) => s.q === q);
  assert.deepEqual(rearm(byQ('216A')), ['doneCargo'], 'a cargo section question');
  assert.deepEqual(rearm(byQ('216F')), ['doneCargo'], 'the cargo limit');
  assert.deepEqual(rearm(byQ('215C')), ['doneCargo'], 'reefer breakdown');
  assert.deepEqual(rearm(byQ('21D1')), [], "GL's limit: not its section");
  assert.deepEqual(rearm(plan.find((s) => s.section?.id === 'gl' && s.section.part === 'section')), ['doneGl']);
  assert.deepEqual(rearm(byQ('21BE')), ['doneInterchange']);
  assert.deepEqual(rearm(byQ('21DD')), [], "interchange's limit: not its section");
  assert.deepEqual(Array.from(made.rearm('Drivers', byQ('216A'))), []);
});

// Audit 2026-11-07, ENG-16: every assign compiled each rule's patterns again (and an option rule's
// on every option), several times a round. Each pattern is compiled once for the kit's life.
test('a rule\'s text pattern is compiled once, however often the fill assigns it', async () => {
  let made = 0;
  const Counted = new Proxy(RegExp, { construct(target, args) { if (args[0] === 'years in business') made++; return Reflect.construct(target, args); } });
  const h = harness({ globals: { RegExp: Counted } });
  const years = new SelectNode([{ text: '', value: '' }, { text: '3', value: '3' }], { id: 'yrs', ariaLabel: 'Years in business' });
  h.document.body.append(years);
  const plan = [{ id: 'years', path: 'applicant.yearsInBusiness', re: 'years in business', kind: 'choice', value: '3', name: 'Years in business' }];
  await h.kit.fill(plan, { maxRounds: 3 });
  assert.equal(years.value, '3', 'the rule found its question by its text');
  await h.kit.fill(plan, { maxRounds: 3 });
  assert.equal(made, 1, `compiled ${made} times over two fills`);
});

// Issues #584, #585: a fill on a premium page records the current premium on its report before
// clicking out of the page (bill plan, Print, Continue) or as the fill ends, so the panel logs
// quote_premium even when navigation or a new tab beats captureLayout.
test('fill report carries the current premium across Recalculate -> billPlan/Print navigation, and omits stale or non-premium pages (#584, #585)', async () => {
  // 1. Progressive: stale -> Recalculate -> billPlan navigates to ChangePaymentPlan in one fill.
  const plan = () => [
    { id: 'limit', selector: '#liab-limit', path: 'coverage.autoLiabLimit', kind: 'text', value: '1M CSL' },
    { id: 'recalc', kind: 'action', action: 'recalculate', text: '^recalculate$', pages: ['CoveragesRates'], after: ['coverage.autoLiabLimit'], afterActions: [], afterPages: [], unless: [], needsRecalculation: true, verify: 'premium', waitRequired: true },
    { id: 'bill', kind: 'action', action: 'billPlan', text: '^(view )?bill(ing)?( plan)? options?$', pages: ['CoveragesRates'], after: ['coverage.autoLiabLimit'], afterAny: [], afterActions: [], afterPages: [], unless: [], needsPremium: true, waitRequired: true },
  ];
  const nav = premiumHarness({ recalcResult: 'Total premium amount $12,815.00 per year including EFT' });
  nav.bill.onclick = () => {
    nav.bill._clicked = true;
    nav.h.context.location.search = '?pageName=ChangePaymentPlan';
    nav.h.document.body.innerText = 'Choose your payment plan';
  };
  const r1 = await nav.h.kit.fill(plan(), { maxRounds: 6, premiumPages: ['CoveragesRates'] });
  assert.equal(Array.from(r1.actions, (x) => x.id).join(','), 'recalculate,billPlan');
  assert.equal(r1.navigatedTo, 'ChangePaymentPlan');
  assert.deepEqual(plain(r1.premium), { total: 12815, termMonths: 12, dueToday: null, payments: null, payment: null });

  // 2. Progressive: back from ChangePaymentPlan with current EFT rate, straight to Print (no recalculate).
  const p = premiumHarness();
  p.h.document.body.innerText = 'Total premium amount $12,500.00 per year including Electronic Funds Transfer (EFT) discount';
  const printBtn = addButton(p.h, 'Print, Email, Fax');
  printBtn.onclick = () => {
    printBtn._clicked = true;
    p.h.context.location.search = '?pageName=PrintEmailFax';
    p.h.document.body.innerText = 'Print, Email or Fax your quote';
  };
  const printPlan = [{ id: 'print', kind: 'action', action: 'print', text: '^print,?\\s*email,?\\s*fax$', pages: ['CoveragesRates'], after: [], afterActions: ['billPlan'], afterPages: ['ChangePaymentPlan'], unless: [], waitRequired: true }];
  const r2 = await p.h.kit.fill(printPlan, { maxRounds: 4, doneActions: ['recalculate', 'billPlan'], visitedPages: ['ChangePaymentPlan'], premiumPages: ['CoveragesRates'] });
  assert.equal(r2.navigatedTo, 'PrintEmailFax');
  assert.deepEqual(plain(r2.premium), { total: 12500, termMonths: 12, dueToday: null, payments: null, payment: null });

  // 3. Stale page (recalculate leaves rates out of date): no premium.
  const stale = premiumHarness({ recalcResult: 'Rates changed **** — please recalculate' });
  const r3 = await stale.h.kit.fill(plan(), { maxRounds: 6, premiumPages: ['CoveragesRates'] });
  assert.equal(r3.premium, undefined);

  // 4. Page starts current, a coverage change makes it stale before ending without recalculating: no premium.
  const turnedStale = harness({ progressive: true, search: '?pageName=CoveragesRates' });
  const sel = new SelectNode([{ text: '$750,000', value: '750' }, { text: '$1,000,000', value: '1000' }], { id: 'cov', ariaLabel: 'Liability', value: '750' });
  turnedStale.document.body.append(sel);
  turnedStale.document.body.innerText = 'Total premium amount $11,000.00 per year';
  sel.addEventListener('change', () => { turnedStale.document.body.innerText = 'Total premium amount **** per year\nPlease recalculate'; });
  const openBtn = addButton(turnedStale, '+');
  openBtn.onclick = () => { openBtn._clicked = true; };
  const r4 = await turnedStale.kit.fill([
    { id: 'open', kind: 'action', action: 'openCargo', text: '^\\+$', pages: ['CoveragesRates'], after: [], afterActions: [], afterPages: [], unless: [] },
    { id: 'cov', selector: '#cov', path: 'coverage.autoLiabLimit', kind: 'choice', value: '$1,000,000' },
  ], { maxRounds: 4, replaceChoices: true, premiumPages: ['CoveragesRates'] });
  assert.equal(r4.premium, undefined, 'pre-change premium cleared once the page turned stale');

  // 5. Non-premium page or carrier with no premiumPages: no premium.
  const other = harness({ progressive: true, search: '?pageName=AddVehicle' });
  other.document.body.innerText = 'Total premium amount $12,815.00 per year';
  const r5 = await other.kit.fill([], { maxRounds: 2, premiumPages: ['CoveragesRates'] });
  assert.equal(r5.premium, undefined);
  const noPages = premiumHarness();
  noPages.h.document.body.innerText = 'Total premium amount $12,815.00 per year';
  const r6 = await noPages.h.kit.fill([], { maxRounds: 2, premiumPages: [] });
  assert.equal(r6.premium, undefined);

  // 6. GEICO on Quote & Coverages: recalculates and clicks Print Quote Proposal.
  const g = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(g, 'Quote & Coverages');
  g.document.body.innerText = '12 Month Total Premium: $ --.--\nPlease Recalculate Due To Coverage Change';
  const gRecalc = gdsButton('Recalculate');
  const gPrint = gdsButton('Print Quote Proposal');
  g.document.body.append(gRecalc.host, gPrint.host);
  gRecalc.button.onclick = () => {
    gRecalc.clicked = true;
    g.document.body.innerText = '12 Month Total Premium: $101,287.00\nDue Today $16,908.71\n10 Additional Payments of $8,437.83';
  };
  gPrint.button.onclick = () => { gPrint.clicked = true; };
  const gPlan = [
    { id: 'recalc', kind: 'action', action: 'recalculate', text: '^recalculate$', pages: [], steps: ['Quote & Coverages'], after: [], afterActions: [], afterPages: [], unless: [], needsRecalculation: true, verify: 'premium' },
    { id: 'print', kind: 'action', action: 'printProposal', text: '^print quote proposal$', pages: [], steps: ['Quote & Coverages'], after: [], afterActions: [], afterPages: [], unless: [], needsPremium: true },
  ];
  const r7 = await g.kit.fill(gPlan, { maxRounds: 6, premiumPages: ['Quote & Coverages'] });
  assert.equal(Array.from(r7.actions, (x) => x.id).join(','), 'recalculate,printProposal');
  assert.deepEqual(plain(r7.premium), { total: 101287, termMonths: 12, dueToday: 16908.71, payments: 10, payment: 8437.83 });
});

// Review of #592 (Blocking #1a): openCargo snapshots an initial rate, reveals a coverage field
// whose answer turns rates stale, and the page moves on (VehicleSummary) before finishFill.
test('mid-fill premium snapshot is cleared when a later answer turns rates stale and page moves on (#584, #585)', async () => {
  const h = harness({ progressive: true, search: '?pageName=CoveragesRates' });
  h.document.body.innerText = 'Total premium amount $11,000.00 per year';
  const openBtn = addButton(h, '+');
  openBtn.onclick = () => {
    openBtn._clicked = true;
    const sel = new SelectNode([{ text: '$750,000', value: '750' }, { text: '$1,000,000', value: '1000' }], { id: 'cov-m', ariaLabel: 'Liability', value: '750' });
    sel.addEventListener('change', () => {
      h.document.body.innerText = 'Total premium amount **** per year\nPlease recalculate';
      clock.setTimeout(() => { h.context.location.search = '?pageName=VehicleSummary'; }, 20);
    });
    h.document.body.append(sel);
  };
  const r = await h.kit.fill([
    { id: 'open', kind: 'action', action: 'openCargo', text: '^\\+$', pages: ['CoveragesRates'], after: [], afterActions: [], afterPages: [], unless: [] },
    { id: 'cov', selector: '#cov-m', path: 'coverage.autoLiabLimit', kind: 'choice', value: '$1,000,000' },
  ], { maxRounds: 6, replaceChoices: true, premiumPages: ['CoveragesRates'] });
  assert.equal(r.navigatedTo, 'VehicleSummary');
  assert.equal(r.premium, undefined, 'pre-answer rate must be cleared when answer turns rates stale and page moves on');
});

// Review of #592 (Blocking #1b): GEICO Recalculate resets an agent's skipped answer without DOM
// put-back, leaving a non-stale rate on screen for the reset value.
test('rejected GEICO rate after Recalculate resets an agent answer is not reported (#584, #585)', async () => {
  const g = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(g, 'Quote & Coverages');
  const lim = new SelectNode([{ text: '$750,000', value: '750' }, { text: '$1,000,000', value: '1000' }], { id: 'Id_GiveLimit_1', name: 'Id_GiveLimit_1', ariaLabel: 'Liability', value: '750' });
  g.document.body.append(lim);
  g.document.body.innerText = 'Quote $ --.-- Due Today $ --.-- Total\nPlease Recalculate Due To Coverage Change';
  const recalc = gdsButton('Recalculate');
  g.document.body.append(recalc.host);
  recalc.button.onclick = () => {
    recalc.clicked = true;
    lim.value = '1000';
    g.document.body.innerText = 'Quote $1,827.00 Due Today $1,827.00 Total';
  };
  const plan = [
    { id: 'lim', field: 'GiveLimit', path: 'coverage.autoLiabLimit', kind: 'choice', value: '$1,000,000', steps: ['Quote & Coverages'] },
    { id: 'recalc', kind: 'action', action: 'recalculate', text: '^recalculate$', pages: [], steps: ['Quote & Coverages'], after: [], afterActions: [], afterPages: [], unless: [], needsRecalculation: true, verify: 'premium', once: true, keepAnswers: true, quietMs: 20 },
  ];
  const r = await g.kit.fill(plan, { maxRounds: 6, skip: ['ref:GiveLimit'], premiumPages: ['Quote & Coverages'] });
  assert.ok(r.failed.some((x) => x.code === 'answer.changed'), 'answersKept flagged the reset agent answer');
  assert.equal(r.premium, undefined, 'rejected rate after GEICO reset an agent answer must not be reported');
});

// Review of #592 (Blocking #1c): GEICO openCargo snapshots initial rate, reveals a field whose
// answer turns rates stale, and the agent moves into stop step Final Quote Details before finishFill.
test('mid-fill premium snapshot is cleared when GEICO reaches a stop step (#584, #585)', async () => {
  const g = harness({ adapter: 'geico', pathname: '/quote' });
  const bar = geicoBar(g, 'Quote & Coverages');
  g.document.body.innerText = 'Quote $1,777.00 Due Today $1,777.00 Total';
  const open = gdsButton('Open Cargo');
  g.document.body.append(open.host);
  open.button.onclick = () => {
    open.clicked = true;
    const sel = new SelectNode([{ text: '$750,000', value: '750' }, { text: '$1,000,000', value: '1000' }], { id: 'Id_GiveLimit_2', name: 'Id_GiveLimit_2', ariaLabel: 'Liability', value: '750' });
    sel.addEventListener('change', () => {
      g.document.body.innerText = 'Quote $ --.-- Due Today $ --.-- Total\nPlease Recalculate Due To Coverage Change';
      clock.setTimeout(() => {
        g.document.title = 'GEICO Final Quote Details';
        bar.textContent = 'Final Quote Details';
      }, 20);
    });
    g.document.body.append(sel);
  };
  const r = await g.kit.fill([
    { id: 'open', kind: 'action', action: 'openCargo', text: '^open cargo$', pages: [], steps: ['Quote & Coverages'], after: [], afterActions: [], afterPages: [], unless: [] },
    { id: 'lim', field: 'GiveLimit', path: 'coverage.autoLiabLimit', kind: 'choice', value: '$1,000,000', steps: ['Quote & Coverages'] },
  ], { maxRounds: 6, replaceChoices: true, stopSteps: ['Final Quote Details'], premiumPages: ['Quote & Coverages'] });
  assert.equal(r.stopStep, 'Final Quote Details');
  assert.equal(r.premium, undefined, 'stale rate must be cleared when fill reaches a stop step mid-fill');
});

// Review of #592 (Blocking #2): CoveragesRates with advance + hold (checkBeforeContinue): rates
// are current when rounds end, then turn stale during settle({ why: 'continue' }) while hold skips
// pressButton.
test('rate turning stale during settle(continue) is cleared when Continue is held (#584, #585)', async () => {
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const input = makeInput({ id: 'hold-cov', ariaLabel: 'Liability', value: '1M CSL' });
  h.document.body.append(input);
  h.document.body.innerText = 'Total premium amount $11,000.00 per year';
  const contBtn = addButton(h, 'Continue');
  contBtn.onclick = () => { contBtn._clicked = true; };
  // Fire after start settle (400 ms) and initial finishFill snapshot, during settle({ why: 'continue' }).
  clock.setTimeout(() => { h.document.body.innerText = 'Total premium amount **** per year\nPlease recalculate'; }, 500);
  const r = await h.kit.fill([
    { id: 'cov', selector: '#hold-cov', path: 'coverage.autoLiabLimit', kind: 'text', value: '1M CSL' },
  ], { maxRounds: 4, hold: true, advance: { text: '^continue$', pages: ['CoveragesRates'] }, premiumPages: ['CoveragesRates'] });
  assert.equal(r.held, 'check');
  assert.equal(contBtn._clicked, undefined);
  assert.equal(r.premium, undefined, 'rate that turned stale during settle(continue) must not survive when Continue is held');
});

// Issue #585 (live recordings 20261119-1859-d8b2, 20261104-1707-f7c2): on CoveragesRates, pressing
// "+" for Motor Truck Cargo (and General Liability, Trailer Interchange) starts an
// /Express/Default.aspx XHR (~1 s) without setting Ext.Ajax.isLoading() or showing a mask. Before
// this fix, settle({ why: 'round' }) ended quiet at 250 ms and the fill exited with blockers
// waiting on doneCargo before the section's questions drew. Now the same fill waits for the section
// to appear, answers it, and finishes Done, Recalculate and the bill plan.
test('Progressive CoveragesRates: "+" waits for a ~1 s unmasked request to draw cargo, answers it, and reaches Done, Recalculate and bill plan (#585)', async () => {
  const record = {
    applicant: { name: 'Synthetic Freight LLC' }, garaging: { state: 'FL' },
    operations: { businessClass: 'Freight Hauler', whatHaul: 'General freight' },
    drivers: [], vehicles: [], trailers: [], priorInsurance: [], claims: { hasClaims: false },
    coverage: { autoLiabLimit: '$1 million CSL', cargo: true, cargoLimit: '100000', cargoDeductible: '1000', ntl: false },
  };
  const plan = buildPlan(record, progressive, {});
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const t0 = clock.Date.now();
  let observer = null;
  h.context.performance = { now: () => clock.Date.now() - t0 };
  h.context.PerformanceObserver = class { constructor(fn) { this.fn = fn; observer = this; } observe() {} };
  const clicks = [];
  const addCombo = (q, { caption, ref, options, value = '' }) => {
    const f = addExtText(h, 'c', q, { caption, ref, value });
    const recs = options.map((label) => ({ get: () => label }));
    Object.assign(f.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => recs, isLoading: () => false } });
    return f;
  };
  const addYesNo = (ref, question) => {
    const group = radioGroup(question, ...['Yes', 'No'].map((value) => makeInput({ name: `r_${ref}`, type: 'radio', value, attrs: { fieldref: ref } })));
    h.document.body.append(group);
    return group;
  };
  addCombo('1D97', { caption: 'Bodily Injury and Property Damage Liability', ref: 'LineInput.RBIPDLimit', options: ['Not selected', '$1 million CSL'], value: '$1 million CSL' });
  h.document.body.innerText = 'The coverages have changed, please "recalculate" to see your rate.';

  const cargoRow = new FakeNode('div');
  const plus = new FakeNode('a', { attrs: { role: 'button' } });
  plus.append(new FakeNode('span', { textContent: '+' }));
  cargoRow.append(new FakeNode('div', { textContent: 'Motor Truck Cargo' }), plus);
  h.document.body.append(cargoRow);

  const recalc = addButton(h, 'Recalculate');
  recalc.onclick = () => { clicks.push('recalculate'); h.document.body.innerText = 'Total Premium: $4,200.00'; };
  const billPlan = addButton(h, 'View bill plan options');
  billPlan.onclick = () => { clicks.push('billPlan'); h.context.location.search = '?pageName=ChangePaymentPlan'; };

  // "+" starts a ~1.1 s XHR with pageBusy() === false; only when it returns do the cargo questions draw.
  plus.onclick = () => {
    clicks.push('openCargo');
    const started = clock.Date.now() - t0;
    setTimeout(() => {
      observer?.fn({ getEntries: () => [{ initiatorType: 'xmlhttprequest', name: 'https://synthetic.example/Express/Default.aspx', startTime: started, responseEnd: clock.Date.now() - t0 }] });
      plus.remove();
      const mobile = addYesNo('MotorTruckingCargoInput.MTCargoMobileHomesQuestion', 'Does the customer require cargo coverage for mobile/modular homes and buildings?');
      const docs = addYesNo('MotorTruckingCargoInput.MTCargoBusinessDocumentsQuestion', 'Does the customer require cargo coverage for business documents or non-negotiable securities?');
      const addCommodity = addButton(h, 'Add a commodity');
      addCommodity.onclick = () => {
        clicks.push('addCargoCommodity');
        const cat = addCombo('216A', { caption: 'Commodity Type:', ref: 'MTCargoCommodityCategories.MTCargolistOfCommodityCategories', options: ['', 'Consumer Goods'] });
        const item = addCombo('216B', { caption: 'Commodity:', ref: 'MTCargoCommodityCategories.MTCargoListOfCommodities', options: ['', 'Other Consumer Goods'] });
        addCombo('216F', { caption: 'Motor Trucking Cargo', ref: 'LineInput.MotorTruckingCargoLimit', options: ['Not selected', '$100k with a $1,000 Deductible'] });
        const done = addButton(h, 'Done with this coverage');
        done.onclick = () => {
          clicks.push('doneCargo');
          mobile.remove(); docs.remove(); addCommodity.remove(); cat.input.remove(); item.input.remove(); done.remove();
        };
      };
    }, 1100);
  };

  const report = await h.kit.fill(plan, { maxRounds: 25, replaceChoices: true });
  assert.deepEqual(clicks, ['openCargo', 'addCargoCommodity', 'doneCargo', 'recalculate', 'billPlan']);
  assert.deepEqual(plain(report.actions.map((a) => a.id)), ['openCargo', 'addCargoCommodity', 'doneCargo', 'recalculate', 'billPlan']);
  assert.ok(report.filled.some((x) => x.path === 'progressive.q2158' && x.shown === 'No'), 'mobile homes answered in the same fill');
  assert.ok(report.filled.some((x) => x.path === 'progressive.q215A' && x.shown === 'No'), 'business documents answered in the same fill');
  assert.ok(report.filled.some((x) => x.q === '216A' && x.shown === 'Consumer Goods'), 'category answered in the same fill');
  assert.ok(report.filled.some((x) => x.q === '216B' && x.shown === 'Other Consumer Goods'), 'commodity answered in the same fill');
  assert.ok(report.filled.some((x) => x.shown === '$100k with a $1,000 Deductible'), 'cargo limit answered in the same fill');
  assert.deepEqual(plain(report.blockers), []);
  assert.equal(report.navigatedTo, 'ChangePaymentPlan');

  // Same gap on General Liability and Trailer Interchange (live recording 20261104-1707-f7c2):
  // their "+" starts a ~1 s unmasked XHR too, and the same fill waits and answers the opened question.
  for (const [label, coverage, extra, questionRef, questionText, expected] of [
    ['General Liability', { cargo: false, gl: true, glLimit: '$1M/$2M', ntl: false }, {}, 'GeneralLiabilityInput.GeneralLiabilityTruckIncome', 'Does the customer earn 100% of his or her income from for hire trucking operations?', 'Yes'],
    ['Trailer Interchange', { cargo: false, gl: false, ntl: false }, { trailers: [{ type: 'Dry Van' }], trailerInfo: { interchange: true, interchangeLimit: '$50,000' } }, 'TrailerInterchangeInput.InterchangeAgreement', 'Does the customer have an interchange agreement requiring trailer interchange coverage?', 'Yes'],
  ]) {
    const rec = { ...record, coverage: { ...record.coverage, ...coverage }, ...extra };
    const sub = harness({ ext: true, search: '?pageName=CoveragesRates' });
    const subLiab = addExtText(sub, 'c', '1D97', { caption: 'Bodily Injury and Property Damage Liability', ref: 'LineInput.RBIPDLimit', value: '$1 million CSL' });
    Object.assign(subLiab.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => [{ get: () => '$1 million CSL' }], isLoading: () => false } });
    const row = new FakeNode('div');
    const btn = new FakeNode('a', { attrs: { role: 'button' } });
    btn.append(new FakeNode('span', { textContent: '+' }));
    row.append(new FakeNode('div', { textContent: label }), btn);
    sub.document.body.append(row);
    let pressed = 0;
    btn.onclick = () => {
      pressed += 1;
      setTimeout(() => {
        btn.remove();
        sub.document.body.append(radioGroup(questionText, ...['Yes', 'No'].map((value) => makeInput({ name: `r_${questionRef}`, type: 'radio', value, attrs: { fieldref: questionRef } }))));
      }, 1100);
    };
    const subReport = await sub.kit.fill(buildPlan(rec, progressive, {}), { maxRounds: 10, replaceChoices: true });
    assert.equal(pressed, 1, `${label}: "+" clicked once`);
    assert.ok(subReport.filled.some((x) => x.shown === expected), `${label}: first section question answered in the same fill`);
  }
});

// Issue #585: if cargo's "+" starts a request that fails or the page never draws the cargo section,
// the fill must click once, end within its limits (no hang), leave Continue unclicked, and report
// both the unrevealed opener and the downstream Rates blockers.
test('Progressive CoveragesRates: a "+" whose section never appears clicks once and ends with blockers (no hang)', async () => {
  const record = {
    applicant: { name: 'Synthetic Freight LLC' }, garaging: { state: 'FL' },
    operations: { businessClass: 'Freight Hauler', whatHaul: 'General freight' },
    drivers: [], vehicles: [], trailers: [], priorInsurance: [], claims: { hasClaims: false },
    coverage: { autoLiabLimit: '$1 million CSL', cargo: true, cargoLimit: '100000', cargoDeductible: '1000', ntl: false },
  };
  const plan = buildPlan(record, progressive, {});
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const liab = addExtText(h, 'c', '1D97', { caption: 'Bodily Injury and Property Damage Liability', ref: 'LineInput.RBIPDLimit', value: '$1 million CSL' });
  Object.assign(liab.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => [{ get: () => '$1 million CSL' }], isLoading: () => false } });
  h.document.body.innerText = 'The coverages have changed, please "recalculate" to see your rate.';

  const row = new FakeNode('div');
  const plus = new FakeNode('a', { attrs: { role: 'button' } });
  plus.append(new FakeNode('span', { textContent: '+' }));
  let clicks = 0;
  plus.onclick = () => { clicks += 1; };
  row.append(new FakeNode('div', { textContent: 'Motor Truck Cargo' }), plus);
  h.document.body.append(row);

  addButton(h, 'Recalculate');
  addButton(h, 'View bill plan options');
  const cont = addButton(h, 'Continue');
  cont.onclick = () => { cont._clicked = true; };

  const report = await h.kit.fill(plan, { maxRounds: 10, replaceChoices: true, advance: progressive.advance });
  assert.equal(clicks, 1, 'clicked once, never retried');
  assert.equal(report.halted, false, 'ended cleanly within limits');
  assert.ok(!report.actions.some((a) => a.id === 'openCargo'), 'unverified opener is not reported as completed');
  assert.ok(report.invalidatedActions.includes('openCargo'));
  assert.ok(report.noData.some((x) => x.label === 'Motor truck cargo' && /Clicked once, but the page never showed what it opens/.test(x.note)), JSON.stringify(report.noData));
  assert.ok(report.blocked.some((b) => b.id === 'openCargo'), JSON.stringify(report.blocked));
  assert.ok(report.blocked.some((b) => b.id === 'recalculate' && /doneCargo clicked/.test(b.why)), JSON.stringify(report.blocked));
  assert.ok(report.blocked.some((b) => b.id === 'billPlan' && /doneCargo clicked/.test(b.why)), JSON.stringify(report.blocked));
  assert.equal(cont._clicked, undefined, 'Continue is not clicked while cargo never opened');
  assert.equal(report.advanced, undefined);
});

// Review of PR #593: when General Liability is already open on Rates without 'openGl' in
// doneActions (agent clicked "+" before Fill, or a slow open landed after an earlier fill) and
// q21D1 is not yet answered, Progressive has swapped "+" for "-". `openGl.unlessSelector` recognizes
// the open section so no false glAddNote ("add it with +") is reported and no "+" is clicked; and
// an exhausted `loads` helper whose "+" vanished never pushes a duplicate `missing` item either.
test('Progressive CoveragesRates: an already-open GL section with q21D1 unanswered reports no false openGl note and clicks no "+"', async () => {
  const record = {
    applicant: { name: 'Synthetic Freight LLC' }, garaging: { state: 'FL' },
    operations: { businessClass: 'Freight Hauler', whatHaul: 'Oil and gas equipment' },
    drivers: [], vehicles: [], trailers: [], priorInsurance: [], claims: { hasClaims: false },
    coverage: { autoLiabLimit: '$1 million CSL', cargo: false, gl: true, glLimit: '$1M/$2M', ntl: false },
  };
  const plan = buildPlan(record, progressive, {});
  const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const clicks = [];
  const glRow = new FakeNode('div');
  const minus = new FakeNode('a', { attrs: { role: 'button' } });
  minus.append(new FakeNode('span', { textContent: '-' }));
  glRow.append(new FakeNode('div', { textContent: 'General Liability' }), minus);
  h.document.body.append(glRow);
  const cargoRow = new FakeNode('div');
  const cargoPlus = new FakeNode('a', { attrs: { role: 'button' } });
  cargoPlus.append(new FakeNode('span', { textContent: '+' }));
  cargoPlus.onclick = () => clicks.push('cargo+');
  cargoRow.append(new FakeNode('div', { textContent: 'Motor Truck Cargo' }), cargoPlus);
  h.document.body.append(cargoRow);
  const income = radioGroup('Does the customer earn 100% of his or her income from for hire trucking operations?',
    ...['Yes', 'No'].map((v) => makeInput({ name: 'glIncome', type: 'radio', value: v, attrs: { fieldref: 'GeneralLiabilityInput.GeneralLiabilityTruckIncome' } })));
  const oilGas = radioGroup('Does the customer haul to or from oil and gas fields?',
    ...['Yes', 'No'].map((v) => makeInput({ name: 'glOilGas', type: 'radio', value: v, attrs: { fieldref: 'GeneralLiabilityInput.GeneralLiabilityTruckOilAndGas' } })));
  h.document.body.append(income, oilGas);

  const report = await h.kit.fill(plan, { maxRounds: 8, replaceChoices: true, doneActions: [] });
  assert.deepEqual(clicks, [], 'no "+" clicked when GL is already open');
  assert.ok(report.filled.some((x) => x.key === 'ref:GeneralLiabilityInput.GeneralLiabilityTruckIncome' && x.shown === 'Yes'));
  assert.ok(!report.noData.some((x) => x.label === 'General liability'), `no false glAddNote: ${JSON.stringify(report.noData)}`);

  // Same with no "+" anywhere on the page (findButton(openGl) is null): still no false glAddNote.
  cargoPlus.remove();
  const noPlusReport = await h.kit.fill(plan, { maxRounds: 8, replaceChoices: true, doneActions: [] });
  assert.ok(!noPlusReport.noData.some((x) => x.label === 'General liability'), `no false glAddNote without "+": ${JSON.stringify(noPlusReport.noData)}`);

  // Exhausted `loads` helper whose button disappeared (swapped for "-") without drawing anything:
  // reports the single unrevealed `loads` item, never a duplicate `missing` item.
  const stale = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const liab = addExtText(stale, 'c', '1D97', { caption: 'Bodily Injury and Property Damage Liability', ref: 'LineInput.RBIPDLimit', value: '$1 million CSL' });
  Object.assign(liab.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => [{ get: () => '$1 million CSL' }], isLoading: () => false } });
  const row2 = new FakeNode('div');
  const plus2 = new FakeNode('a', { attrs: { role: 'button' } });
  plus2.append(new FakeNode('span', { textContent: '+' }));
  plus2.onclick = () => { plus2.remove(); };
  row2.append(new FakeNode('div', { textContent: 'General Liability' }), plus2);
  stale.document.body.append(row2);
  const staleReport = await stale.kit.fill(plan, { maxRounds: 6, replaceChoices: true, doneActions: [] });
  const glNotes = staleReport.noData.filter((x) => x.label === 'General liability');
  assert.equal(glNotes.length, 1, `only the exhausted loads note, no duplicate missing note: ${JSON.stringify(glNotes)}`);
  assert.match(glNotes[0].note, /Clicked once, but the page never showed what it opens/);
});

// TNI, 2026-11-25 (W49-11): GEICO Vehicles GiveAnyAntiTheftDeviceInstalledYesNo keeps GEICO's
// pre-selected Yes/No (also with overwrite/replaceChoices) and leaves a blank field to the agent as
// a client fact (noData, manualOnly, holds Continue, never unfamiliar).
// W49-11 kept GEICO's preset; W50-04 (TNI, 2026-12-03) answers an empty one No, as Progressive's.
test('GEICO Vehicles anti-theft (W49-11, W50-04): keeps pre-selected Yes/No and answers No when blank', async () => {
  const record = { ...geicoRecord(), operations: { businessClass: 'Expediter' }, vehicles: [{ type: 'Box Truck', year: 2021, make: 'FORD', model: 'F-650', vin: null }] };
  const plan = buildPlan(record, geico, { vehicles: 0 });
  const buildPage = (checked) => {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Vehicles');
    const vin = radioGroup('Entering the customer\'s VIN can help speed things up. Do you have it handy?',
      ...['Yes', 'No'].map((v, i) => makeInput({ id: `Id_YesNoPreQuoteHaveFullVinActivity_10${i}-shadow`, name: 'Id_YesNoPreQuoteHaveFullVinActivity_10', type: 'radio', value: v })));
    const anti = radioGroup('Are there any anti-theft devices installed on this vehicle?',
      ...['Yes', 'No'].map((v, i) => makeInput({ id: `Id_GiveAnyAntiTheftDeviceInstalledYesNo_20${i}-shadow`, name: 'Id_GiveAnyAntiTheftDeviceInstalledYesNo_20', type: 'radio', value: v, checked: checked === v })));
    h.document.body.append(vin, anti);
    return { h, anti };
  };
  for (const preset of ['Yes', 'No']) {
    for (const overwrite of [false, true]) {
      const { h, anti } = buildPage(preset);
      const report = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true, overwrite });
      const where = `preset=${preset} overwrite=${overwrite}`;
      assert.equal(report.unknown.length, 0, where);
      assert.ok(report.kept.some((x) => x.key === 'ref:GiveAnyAntiTheftDeviceInstalledYesNo'), where);
      assert.ok(!report.noData.some((x) => x.key === 'ref:GiveAnyAntiTheftDeviceInstalledYesNo'), where);
      assert.ok(!report.filled.some((x) => x.key === 'ref:GiveAnyAntiTheftDeviceInstalledYesNo'), where);
      const selected = anti.querySelectorAll('input').find((el) => el.checked)?.value;
      assert.equal(selected, preset, where);
    }
  }
  const { h, anti } = buildPage(null);
  const blankReport = await h.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  assert.equal(blankReport.unknown.length, 0);
  assert.ok(!blankReport.noData.some((x) => x.key === 'ref:GiveAnyAntiTheftDeviceInstalledYesNo'), JSON.stringify(blankReport.noData));
  const item = blankReport.filled.find((x) => x.key === 'ref:GiveAnyAntiTheftDeviceInstalledYesNo');
  assert.ok(item, `blank anti-theft filled: ${JSON.stringify(blankReport.filled)}`);
  assert.deepEqual([item.source, item.standard], ['standard', true]);
  assert.equal(anti.querySelectorAll('input').find((el) => el.checked)?.value, 'No');
  assert.ok(!blankReport.blockers.some((b) => /anti-theft/i.test(b)), JSON.stringify(blankReport.blockers));
});

// TNI, 2026-12-03 (W50-01 to W50-04): GEICO's Kentucky questions, on pages built from the KY
// layouts the usage log holds (labels and options as GEICO draws them; no client values).
test('GEICO Kentucky (W50-01 to W50-04): PIP kept as GEICO has it, tax exemption and Armed Forces course No, device boxes untouched', async () => {
  const ky = { ...geicoRecord(), garaging: { state: 'KY' }, operations: { businessClass: 'Expediter' } };
  const makeCovSelect = (caption, options, value) => {
    const id = `Id_${randomUUID()}_100`;
    const box = new FakeNode('div');
    const legend = new FakeNode('gds-label-legend', { attrs: { element: 'label', for: id } });
    legend.append(new FakeNode('span', { textContent: caption }));
    const select = new SelectNode(options, { id, ariaLabel: caption, value });
    box.append(legend, select);
    return { box, select };
  };
  // W50-01: Basic PIP ($10,000 with a deductible only, no "I decline" or $2,500) and Additional PIP
  // keep GEICO's preset; neither is left to the agent, so nothing holds Recalculate.
  {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Quote & Coverages');
    const basic = makeCovSelect('Basic Personal Injury Protection', [{ text: 'Please Select', value: '' }, '$10,000/No deductible', '$10,000/$250 deductible', '$10,000/$500 deductible', '$10,000/$1,000 deductible'], '$10,000/$1,000 deductible');
    const extra = makeCovSelect('Additional Personal Injury Protection', [{ text: 'Please Select', value: '' }, 'Not Included', '$10,000 max/$500 wkly lost earnings/$500 wkly rplcmnt scv/$5,000 funeral'], 'Not Included');
    h.document.body.append(basic.box, extra.box);
    const report = await h.kit.fill(buildPlan(ky, geico), { maxRounds: 3, replaceChoices: true });
    assert.equal(report.unknown.length, 0, JSON.stringify(report.unknown));
    assert.deepEqual([basic.select.value, extra.select.value], ['$10,000/$1,000 deductible', 'Not Included']);
    assert.ok(!report.noData.some((x) => /personal injury protection/.test(x.key)), JSON.stringify(report.noData));
    // Outside KY and FL, the same Basic PIP list is still TNI's declined-or-$2,500 answer, which it doesn't offer: the agent's.
    const h2 = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h2, 'Quote & Coverages');
    const basic2 = makeCovSelect('Basic Personal Injury Protection', [{ text: 'Please Select', value: '' }, '$10,000/No deductible', '$10,000/$1,000 deductible'], '$10,000/$1,000 deductible');
    h2.document.body.append(basic2.box);
    const tx = await h2.kit.fill(buildPlan({ ...ky, garaging: { state: 'TX' } }, geico), { maxRounds: 3, replaceChoices: true });
    assert.ok(tx.noData.some((x) => x.key === 'cov:basic personal injury protection'), JSON.stringify(tx.noData));
  }
  // W50-03: the tax exemption question on Business Class & USDOT is No.
  {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Business Class & USDOT');
    const tax = radioGroup('Does your business qualify for and receive tax exemption?',
      ...['Yes', 'No'].map((v, i) => makeInput({ id: `Id_KentuckyTaxExemptionYesNo_24${i}-shadow`, name: 'Id_KentuckyTaxExemptionYesNo_24', type: 'radio', value: v })));
    h.document.body.append(tax);
    const report = await h.kit.fill(buildPlan(ky, geico), { maxRounds: 3, replaceChoices: true });
    assert.equal(report.unknown.length, 0, JSON.stringify(report.unknown));
    assert.equal(tax.querySelectorAll('input').find((el) => el.checked)?.value, 'No');
  }
  // W50-02: the owner's form asks about the Armed Forces course with the owner's name in it: No,
  // found by its field, and not flagged as reworded.
  {
    const rec = { ...ky, applicant: { owner1: 'Amina Kone', ownerDrives: true }, drivers: [{ first: 'Amina', last: 'Kone', dob: '01/02/1980', licenseState: 'KY', cdl: false, excluded: null }] };
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Drivers & Incidents');
    const course = radioGroup('Has Amina Kone completed a defensive driving course provided by the United States Armed Forces in the last 5 years?',
      ...['Yes', 'No'].map((v, i) => makeInput({ id: `Id_YesNoDefensiveDriverCourse_98${i}-shadow`, name: 'Id_YesNoDefensiveDriverCourse_98', type: 'radio', value: v })));
    h.document.body.append(course);
    const report = await h.kit.fill(buildPlan(rec, geico, { drivers: 0 }), { maxRounds: 3, replaceChoices: true });
    assert.equal(report.unknown.length, 0, JSON.stringify(report.unknown));
    assert.equal(course.querySelectorAll('input').find((el) => el.checked)?.value, 'No');
    assert.ok(!report.checks.some((x) => x.key === 'ref:YesNoDefensiveDriverCourse'), JSON.stringify(report.checks));
  }
  // The same field asking about a voluntary defensive driver course (KY layouts too): not TNI's
  // answer, so left to the agent with the rule's note, not filled and not unfamiliar.
  for (const label of ['Has Amina Kone completed a voluntary defensive driver course in the last 5 years?']) {
    const rec = { ...ky, applicant: { owner1: 'Amina Kone', ownerDrives: true }, drivers: [{ first: 'Amina', last: 'Kone', dob: '01/02/1980', licenseState: 'KY', cdl: false, excluded: null }] };
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Drivers & Incidents');
    const course = radioGroup(label,
      ...['Yes', 'No'].map((v, i) => makeInput({ id: `Id_YesNoDefensiveDriverCourse_99${i}-shadow`, name: 'Id_YesNoDefensiveDriverCourse_99', type: 'radio', value: v })));
    h.document.body.append(course);
    const report = await h.kit.fill(buildPlan(rec, geico, { drivers: 0 }), { maxRounds: 3, replaceChoices: true });
    assert.equal(report.unknown.length, 0, JSON.stringify(report.unknown));
    assert.equal(course.querySelectorAll('input').find((el) => el.checked)?.value, undefined, 'never answered');
    const item = report.noData.find((x) => x.key === 'ref:YesNoDefensiveDriverCourse');
    assert.ok(item && /isn't an Armed Forces one/.test(item.note), JSON.stringify(report.noData));
  }
  // W50-04: GEICO's pre-selected Yes and its ticked device boxes stay as GEICO has them, also with
  // Replace existing answers; no box is unfamiliar.
  for (const overwrite of [false, true]) {
    const rec = { ...ky, vehicles: [{ type: 'Box Truck', year: 2021, make: 'FORD', model: 'F-650', vin: null }] };
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Vehicles');
    const vin = radioGroup('Entering the customer\'s VIN can help speed things up. Do you have it handy?',
      ...['Yes', 'No'].map((v, i) => makeInput({ id: `Id_YesNoPreQuoteHaveFullVinActivity_10${i}-shadow`, name: 'Id_YesNoPreQuoteHaveFullVinActivity_10', type: 'radio', value: v })));
    const anti = radioGroup('Are there any anti-theft devices installed on this vehicle?',
      ...['Yes', 'No'].map((v, i) => makeInput({ id: `Id_GiveAnyAntiTheftDeviceInstalledYesNo_20${i}-shadow`, name: 'Id_GiveAnyAntiTheftDeviceInstalledYesNo_20', type: 'radio', value: v, checked: v === 'Yes' })));
    const boxes = [['AlarmSystem', 'Active Alarm', true], ['PassiveSystem', 'Passive Alarm', false], ['ActiveSystem', 'Active Fuel Cut-Off', false], ['RecoverySystem', 'Passive Fuel Cut-Off', false]]
      .map(([box, label, checked]) => makeInput({ id: `checkbox-Id_GiveAntiTheftDevicesMultiSelectorTypeActivity_30-${box}`, name: 'Id_GiveAntiTheftDevicesMultiSelectorTypeActivity_30', ariaLabel: label, type: 'checkbox', checked }));
    h.document.body.append(vin, anti, ...boxes);
    const report = await h.kit.fill(buildPlan(rec, geico, { vehicles: 0 }), { maxRounds: 4, replaceChoices: true, overwrite });
    assert.equal(report.unknown.length, 0, `overwrite=${overwrite}: ${JSON.stringify(report.unknown)}`);
    assert.equal(anti.querySelectorAll('input').find((el) => el.checked)?.value, 'Yes', `overwrite=${overwrite}`);
    assert.deepEqual(boxes.map((b) => b.checked), [true, false, false, false], `overwrite=${overwrite}`);
  }
});

// TNI, 2026-11-25 (W49-12) & W49-13: Stacked PIP (MN), Extended PIP (FL), and per-vehicle cov:UMPD (CO/UT/OH)
// on GEICO Quote & Coverages.
test('GEICO Quote & Coverages (W49-12, W49-13): Stacked/Extended PIP keep preset, per-vehicle UMPD is fact', async () => {
  const makeCovSelect = (caption, options, value, suffix = '') => {
    const id = `Id_${randomUUID()}_100${suffix ? `_${suffix}` : ''}`;
    const box = new FakeNode('div');
    const legend = new FakeNode('gds-label-legend', { attrs: { element: 'label', for: id } });
    legend.append(new FakeNode('span', { textContent: caption }));
    const select = new SelectNode(options, { id, ariaLabel: caption, value });
    box.append(legend, select);
    return { box, select };
  };

  // Stacked PIP (MN): pre-selected No stays kept; empty triggers emptyNote.
  for (const val of ['No', '']) {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Quote & Coverages');
    const sp = makeCovSelect('Stacked PIP', [{ text: '', value: '' }, 'No', 'Yes'], val);
    h.document.body.append(sp.box);
    const rec = { ...geicoRecord(), garaging: { state: 'MN' }, operations: { businessClass: 'Expediter' } };
    const report = await h.kit.fill(buildPlan(rec, geico), { maxRounds: 3, replaceChoices: true });
    assert.equal(report.unknown.length, 0, `Stacked PIP val=${val}`);
    assert.equal(sp.select.value, val, `Stacked PIP val=${val}`);
    assert.equal(report.noData.filter((x) => x.key === 'cov:stacked pip').length, val ? 0 : 1, `Stacked PIP val=${val}`);
  }

  // Extended PIP (FL): pre-selected stays kept; empty triggers emptyNote.
  for (const val of ['Basic', '']) {
    const h = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(h, 'Quote & Coverages');
    const ep = makeCovSelect('Extended PIP', [{ text: '', value: '' }, 'Basic', 'Extended'], val);
    h.document.body.append(ep.box);
    const rec = { ...geicoRecord(), garaging: { state: 'FL' }, operations: { businessClass: 'Expediter' } };
    const report = await h.kit.fill(buildPlan(rec, geico), { maxRounds: 3, replaceChoices: true });
    assert.equal(report.unknown.length, 0, `Extended PIP val=${val}`);
    assert.equal(ep.select.value, val, `Extended PIP val=${val}`);
    assert.equal(report.noData.filter((x) => x.key === 'cov:extended pip').length, val ? 0 : 1, `Extended PIP val=${val}`);
  }

  // Per-vehicle cov:UMPD#1 (CO): reported as client fact (noData, manualOnly, 0 unknown).
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Quote & Coverages');
  const umpd = makeCovSelect('2021 FORD F-650', ['I decline', 'Not Included'], 'Not Included', 'UMPD');
  h.document.body.append(umpd.box);
  const co = { ...geicoRecord(), garaging: { state: 'CO' }, operations: { businessClass: 'Expediter' }, vehicles: [{ type: 'Box Truck', year: 2021, make: 'FORD', model: 'F-650', vin: null }] };
  const coReport = await h.kit.fill(buildPlan(co, geico, { vehicles: 0 }), { maxRounds: 3, replaceChoices: true });
  assert.equal(coReport.unknown.length, 0, `cov:UMPD#1 not unfamiliar: ${JSON.stringify(coReport.unknown)}`);
  const umpdItem = coReport.noData.find((x) => x.key === 'cov:UMPD#1');
  assert.ok(umpdItem, `cov:UMPD#1 in noData: ${JSON.stringify(coReport.noData)}`);
  assert.deepEqual([umpdItem.source, umpdItem.manualOnly], ['fact', true]);
});

// W49-16, W49-18, W49-21: GEICO owner-driver GiveOwnerActiveDriverStatusYesNo, GiveOtherCity on BOI/Vehicles,
// and GiveCustomMake >25 chars guard.
test('GEICO owner-driver (W49-16), GiveOtherCity (W49-18), and GiveCustomMake >25 chars (W49-21)', async () => {
  // W49-16: owner row on Drivers & Incidents (no GiveDriverRelationshipToBusiness).
  const drvRec = {
    ...geicoRecord(),
    applicant: { owner1: 'Amina Kone', ownerDrives: false },
    drivers: [{ first: 'Amina', last: 'Kone', dob: '01/02/1980', licenseState: 'MN', cdl: false, excluded: null }],
  };
  const hDrv = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(hDrv, 'Drivers & Incidents');
  const ownerDrivesRadio = radioGroup('Is the owner a driver on the policy?',
    ...['Yes', 'No'].map((v, i) => makeInput({ id: `Id_GiveOwnerActiveDriverStatusYesNo_50${i}-shadow`, name: 'Id_GiveOwnerActiveDriverStatusYesNo_50', type: 'radio', value: v })));
  hDrv.document.body.append(ownerDrivesRadio);
  const drvReport = await hDrv.kit.fill(buildPlan(drvRec, geico, { drivers: 0 }), { maxRounds: 3, replaceChoices: true });
  assert.equal(drvReport.unknown.length, 0, `no unfamiliar on owner-driver row: ${JSON.stringify(drvReport.unknown)}`);
  assert.equal(ownerDrivesRadio.querySelectorAll('input').find((el) => el.checked)?.value, 'Yes', 'W46-02 unanswered No stays Yes');
  assert.ok(drvReport.checks.some((x) => x.key === 'ref:GiveOwnerActiveDriverStatusYesNo' && /Does the owner drive/.test(x.note)));

  // W49-18: GiveOtherCity filled on BOI and Vehicles when GiveCity selects OTHER; untouched when city is listed.
  for (const step of ['Business & Owner Info', 'Vehicles']) {
    const hCity = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(hCity, step);
    if (step === 'Vehicles') {
      hCity.document.body.append(radioGroup('Entering the customer\'s VIN can help speed things up. Do you have it handy?',
        ...['Yes', 'No'].map((v, i) => makeInput({ id: `Id_YesNoPreQuoteHaveFullVinActivity_11${i}-shadow`, name: 'Id_YesNoPreQuoteHaveFullVinActivity_11', type: 'radio', value: v, checked: v === 'No' }))));
    }
    const cityList = geicoList('GiveCity', 41, 'City', ['OTHER', 'SMALLTOWN'], { value: 'OTHER' });
    const otherCity = geicoBox('GiveOtherCity', 42, 'If other, please enter the city name');
    hCity.document.body.append(cityList, otherCity);
    const cityRec = { ...geicoRecord(), garaging: { city: 'Testville', state: 'MN', zip: '55001' }, vehicles: [{ type: 'Box Truck', vin: null }] };
    const cityReport = await hCity.kit.fill(buildPlan(cityRec, geico, { vehicles: 0 }), { maxRounds: 4, replaceChoices: true });
    assert.equal(cityReport.unknown.length, 0, `${step}: ${JSON.stringify(cityReport.unknown)}`);
    assert.equal(otherCity.value, 'Testville', `${step}: GiveOtherCity filled`);
  }
  // Counterexample: listed city fills GiveCity and never touches GiveOtherCity.
  const hListed = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(hListed, 'Business & Owner Info');
  const listedCity = geicoList('GiveCity', 43, 'City', ['TESTVILLE', 'OTHER'], { value: 'OTHER' });
  hListed.document.body.append(listedCity);
  const listedRec = { ...geicoRecord(), garaging: { city: 'Testville', state: 'MN', zip: '55001' } };
  const listedReport = await hListed.kit.fill(buildPlan(listedRec, geico), { maxRounds: 3, replaceChoices: true });
  assert.equal(listedCity.value, 'TESTVILLE');
  assert.ok(!listedReport.filled.some((x) => x.key === 'ref:GiveOtherCity'));

  // W49-21: GiveCustomMake >25 chars held as noData (0 failed / no answer.too-long); <=25 chars filled.
  for (const [make, expectFill] of [['UTILITY TRAILER MANUFACTURING CO', false], ['GREAT DANE TRAILERS', true]]) {
    const hTr = harness({ adapter: 'geico', pathname: '/quote' });
    geicoBar(hTr, 'Vehicles');
    const trType = geicoList('GiveOtherVehicleType', 60, 'Which of the following best describes the customer\'s trailer?', ['Please Select', 'Dry Freight Trailer'], { value: 'Dry Freight Trailer' });
    const trMake = geicoBox('GiveCustomMake', 61, 'Make', { maxLength: 25 });
    hTr.document.body.append(trType, trMake);
    const trRec = { ...geicoRecord(), trailers: [{ type: 'Dry Van', year: 2020, make, value: 15000 }] };
    const trReport = await hTr.kit.fill(buildPlan(trRec, geico, { trailers: 0 }), { maxRounds: 4, replaceChoices: true });
    assert.equal(trReport.failed.length, 0, `${make}: no answer.too-long failure`);
    if (expectFill) {
      assert.equal(trMake.value, make);
      assert.ok(trReport.filled.some((x) => x.key === 'ref:GiveCustomMake'));
    } else {
      assert.equal(trMake.value, '');
      const held = trReport.noData.find((x) => x.key === 'ref:GiveCustomMake');
      assert.ok(held && held.note.includes(`"${make}"`), JSON.stringify(trReport.noData));
    }
  }
});

// W49-06: Progressive CoveragesRates with duplicate identical Year Make Model vehicles.
// Disambiguates via RiskInput.VIN display divs when present and unique; whenever a true tie
// remains, records the tied rows in namedRows -> unmatchedRows instead of unfamiliar + pageChanged.
test('Progressive CoveragesRates: duplicate identical vehicles disambiguate by VIN and route true ties to unmatchedRows without pageChanged (W49-06)', async () => {
  const comboOpts = (texts) => texts.map((label) => ({ get: () => label }));
  const addCombo = (h, prefix, q, caption, row, opts, { required = true } = {}) => {
    const f = addExtText(h, prefix, q, { caption, row, required });
    Object.assign(f.cmp, { displayField: 'label', valueField: 'label', store: { getRange: () => comboOpts(opts), isLoading: () => false } });
    return f;
  };
  const addVinDisplay = (h, row, vin) => {
    const group = 'A'.repeat(32);
    const div = new FakeNode('div', {
      id: `f_r${group}1F6A_${row}-inputEl`,
      className: 'x-form-display-field x-form-display-field-default',
      textContent: vin,
      attrs: { fieldref: 'RiskInput.VIN' },
    });
    h.document.body.append(div);
    return div;
  };
  const addVehicleSection = (h, row, caption, vin = null) => {
    if (vin) addVinDisplay(h, row, vin);
    const comp = addCombo(h, 'c', '1FCD', caption, row, ['Not selected', '$1,000 Deductible']);
    const coll = addCombo(h, 'c', '1FD2', caption, row, ['Not selected', '$1,000 Deductible']);
    const med = addCombo(h, 'c', '1FE4', caption, row, ['Not selected', '$5,000 per person']);
    const rental = addCombo(h, 'c', '1FF2', caption, row, ['Not selected', '$40 per day, $1,200 max']);
    const roadside = addCombo(h, 'c', '2000', caption, row, ['Not selected', 'Selected']);
    const ft = addCombo(h, 'c', '200F', caption, row, ['Not selected', '$1,000 Deductible']);
    const noEquip = addExtText(h, 'r', '2CE3', { row });
    noEquip.input.type = 'checkbox';
    const acv = addExtText(h, 'r', '2CE8', { row, required: true });
    return { comp, coll, med, rental, roadside, ft, noEquip, acv };
  };
  const ratesRecord = (vehicles) => ({
    applicant: { name: 'Synthetic Fleet LLC' },
    garaging: { state: 'TX' },
    operations: { businessClass: 'Expediter', radius: 'Unlimited' },
    drivers: [],
    trailers: [],
    priorInsurance: [],
    claims: { hasClaims: false },
    coverage: { autoLiabLimit: '$1 million CSL', cargo: false, gl: false, ntl: false },
    vehicles,
  });

  // 1) Duplicate identical Year Make Model vehicles WITH RiskInput.VIN display divs (swapped row order):
  // each row matches its own vehicle cleanly by VIN with zero unknown, zero checks, and pageChanged=false.
  const dupWithVin = ratesRecord([
    { type: 'Van', year: 2025, make: 'RAM', model: 'ProMaster 2500', vin: '1SYNTHETIC0000001', value: 31000 },
    { type: 'Van', year: 2025, make: 'RAM', model: 'ProMaster 2500', vin: '1SYNTHETIC0000002', value: 45000 },
    { type: 'Van', year: 2019, make: 'MERCEDES-BENZ', model: 'Sprinter', vin: '1SYNTHETIC0000003', value: 17000 },
  ]);
  const planVin = buildPlan(dupWithVin, progressive, { vehicles: 0 }).filter((s) => s.kind !== 'action');
  const hVin = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const r1 = addVehicleSection(hVin, '8_1', '2025 RAM PROMASTER 2500', '1SYNTHETIC0000002');
  const r2 = addVehicleSection(hVin, '8_2', '2025 RAM PROMASTER 2500', '1SYNTHETIC0000001');
  const r3 = addVehicleSection(hVin, '8_3', '2019 MERCEDES-BENZ SPRINTER', '1SYNTHETIC0000003');
  const repVin = await hVin.kit.fill(planVin, { maxRounds: 40, replaceChoices: true, pager: progressive.unitPager });
  assert.equal(repVin.halted, false);
  assert.equal(r1.acv.input.value, '45000', 'row 8_1 (VIN 2) gets vehicle 2 ACV');
  assert.equal(r2.acv.input.value, '31000', 'row 8_2 (VIN 1) gets vehicle 1 ACV');
  assert.equal(r3.acv.input.value, '17000', 'row 8_3 (VIN 3) gets vehicle 3 ACV');
  assert.equal(r1.comp.cmp.getValue(), '$1,000 Deductible');
  assert.equal(r2.comp.cmp.getValue(), '$1,000 Deductible');
  assert.equal(r3.comp.cmp.getValue(), '$1,000 Deductible');
  assert.deepEqual(plain(repVin.unknown), [], 'no unfamiliar controls when VIN disambiguates');
  assert.deepEqual(plain(repVin.checks), [], 'no checks when VIN disambiguates');
  assert.deepEqual(plain(repVin.leftRequired), []);
  assert.deepEqual(plain(repVin.noData), []);
  assert.equal(repVin.pageChanged, false);

  // 2) True tie (identical Year Make Model with NO VINs): distinct vehicle fills cleanly, while the
  // 16 tied controls stay untouched and route to unmatchedRows checks — 0 unknown, 0 leftRequired,
  // pageChanged=false, and no false "No row on this page reads as Vehicle ..." note.
  const dupNoVin = ratesRecord([
    { type: 'Van', year: 2025, make: 'RAM', model: 'ProMaster 2500', vin: null, value: 31000 },
    { type: 'Van', year: 2025, make: 'RAM', model: 'ProMaster 2500', vin: null, value: 45000 },
    { type: 'Van', year: 2019, make: 'MERCEDES-BENZ', model: 'Sprinter', vin: null, value: 17000 },
  ]);
  const planNoVin = buildPlan(dupNoVin, progressive, { vehicles: 0 }).filter((s) => s.kind !== 'action');
  const hTie = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const t1 = addVehicleSection(hTie, '8_1', '2025 RAM PROMASTER 2500');
  const t2 = addVehicleSection(hTie, '8_2', '2025 RAM PROMASTER 2500');
  const t3 = addVehicleSection(hTie, '8_3', '2019 MERCEDES-BENZ SPRINTER');
  const repTie = await hTie.kit.fill(planNoVin, { maxRounds: 40, replaceChoices: true, pager: progressive.unitPager });
  assert.equal(repTie.halted, false);
  assert.equal(t3.acv.input.value, '17000', 'distinct vehicle still fills normally');
  assert.equal(t3.comp.cmp.getValue(), '$1,000 Deductible');
  assert.equal(t1.acv.input.value, '', 'tied row 1 ACV is never guessed');
  assert.equal(t2.acv.input.value, '', 'tied row 2 ACV is never guessed');
  assert.equal(t1.comp.cmp.getValue(), '', 'tied row 1 comp is never guessed');
  assert.equal(t2.comp.cmp.getValue(), '', 'tied row 2 comp is never guessed');
  assert.deepEqual(plain(repTie.unknown), [], 'tied rows route to unmatchedRows, never unknown');
  assert.deepEqual(plain(repTie.leftRequired), [], 'tied required fields are not double-flagged as leftRequired');
  assert.deepEqual(plain(repTie.noData), [], 'tied rows present on page do not trigger false missing-unit noData');
  assert.equal(repTie.pageChanged, false, 'tied rows never trigger false pageChanged alert');
  assert.equal(repTie.checks.length, 16, `all 16 tied controls produce unmatchedRows checks: ${repTie.checks.length}`);
  assert.ok(repTie.checks.every((x) => /matches none of the intake's vehicles and trailers \(or two of them alike\)/.test(x.note)));
  assert.equal(t1.acv.input.getAttribute('data-rater-autofill'), 'needs');
  assert.equal(t2.acv.input.getAttribute('data-rater-autofill'), 'needs');

  // 3) True tie when only ONE identical row is on screen (e.g. second vehicle missing or on another
  // page) without VINs, or when intake has duplicate VINs: never guesses which unit owns the row.
  const hSingleTie = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const s1 = addVehicleSection(hSingleTie, '8_1', '2025 RAM PROMASTER 2500');
  const repSingleTie = await hSingleTie.kit.fill(planNoVin, { maxRounds: 20, replaceChoices: true });
  assert.equal(s1.acv.input.value, '', 'single identical row with 2 matching intake units is never guessed');
  assert.equal(repSingleTie.filled.length, 0);
  assert.deepEqual(plain(repSingleTie.unknown), []);
  assert.equal(repSingleTie.pageChanged, false);
  assert.equal(repSingleTie.checks.length, 8);

  const dupSameVin = ratesRecord([
    { type: 'Van', year: 2025, make: 'RAM', model: 'ProMaster 2500', vin: '1SYNTHETIC0000001', value: 31000 },
    { type: 'Van', year: 2025, make: 'RAM', model: 'ProMaster 2500', vin: '1SYNTHETIC0000001', value: 45000 },
  ]);
  const hDupVin = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const d1 = addVehicleSection(hDupVin, '8_1', '2025 RAM PROMASTER 2500', '1SYNTHETIC0000001');
  const d2 = addVehicleSection(hDupVin, '8_2', '2025 RAM PROMASTER 2500', '1SYNTHETIC0000002');
  const repDupVin = await hDupVin.kit.fill(buildPlan(dupSameVin, progressive, { vehicles: 0 }).filter((s) => s.kind !== 'action'), { maxRounds: 20, replaceChoices: true });
  assert.equal(d1.acv.input.value, '', 'duplicate intake VINs never guess');
  assert.equal(d2.acv.input.value, '');
  assert.deepEqual(plain(repDupVin.unknown), []);
  assert.equal(repDupVin.pageChanged, false);

  // 4) Counterexample: distinct-model fleet still matches and fills normally even when one vehicle's
  // intake VIN differs from the page's decoded VIN (e.g. agent fixed a VIN typo on AddVehicle).
  const distinctTypo = ratesRecord([
    { type: 'Van', year: 2025, make: 'RAM', model: 'ProMaster 2500', vin: '1SYNTHETIC000TYPO', value: 31000 },
    { type: 'Van', year: 2019, make: 'MERCEDES-BENZ', model: 'Sprinter', vin: '1SYNTHETIC0000003', value: 17000 },
  ]);
  const hDistinct = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const c1 = addVehicleSection(hDistinct, '8_1', '2025 RAM PROMASTER 2500', '1SYNTHETIC0000001');
  const c2 = addVehicleSection(hDistinct, '8_2', '2019 MERCEDES-BENZ SPRINTER', '1SYNTHETIC0000003');
  const repDistinct = await hDistinct.kit.fill(buildPlan(distinctTypo, progressive, { vehicles: 0 }).filter((s) => s.kind !== 'action'), { maxRounds: 30, replaceChoices: true });
  assert.equal(c1.acv.input.value, '31000', 'distinct model still matches by Year Make Model when VIN differs');
  assert.equal(c2.acv.input.value, '17000');
  assert.deepEqual(plain(repDistinct.unknown), []);
  assert.deepEqual(plain(repDistinct.checks), []);
  assert.equal(repDistinct.pageChanged, false);

  // 5) Paged groups (1-3, 4-5) with identical Year Make Model vehicles on different pages:
  // VIN disambiguates each group's row so neither page steals the other vehicle's ACV.
  const pagedRecord = ratesRecord([
    { type: 'Van', year: 2025, make: 'RAM', model: 'ProMaster 2500', vin: '1SYNTHETIC0000001', value: 31000 },
    { type: 'Van', year: 2019, make: 'MERCEDES-BENZ', model: 'Sprinter', vin: '1SYNTHETIC0000002', value: 17000 },
    { type: 'Semi Truck', year: 2016, make: 'FREIGHTLINER', model: 'Cascadia', vin: '1SYNTHETIC0000003', value: 22000 },
    { type: 'Van', year: 2025, make: 'RAM', model: 'ProMaster 2500', vin: '1SYNTHETIC0000004', value: 45000 },
  ]);
  const pagedPlan = buildPlan(pagedRecord, progressive, { vehicles: 0 }).filter((s) => ['1FCD', '2CE8'].includes(s.q ?? ''));
  const hPaged = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const pages = [
    { text: '1-3', units: [
      { caption: '2025 RAM PROMASTER 2500', vin: '1SYNTHETIC0000001' },
      { caption: '2019 MERCEDES-BENZ SPRINTER', vin: '1SYNTHETIC0000002' },
      { caption: '2016 FREIGHTLINER CASCADIA 125', vin: '1SYNTHETIC0000003' },
    ] },
    { text: '4-5', units: [
      { caption: '2025 RAM PROMASTER 2500', vin: '1SYNTHETIC0000004' },
    ] },
  ];
  const saved = new Map();
  let drawn = [];
  const btns = pages.map((g) => {
    const wrap = new FakeNode('div', { className: 'g-action standard-2' });
    const a = new FakeNode('a', { textContent: g.text, attrs: { role: 'button' } });
    wrap.append(a);
    hPaged.document.body.append(wrap);
    return { wrap, a };
  });
  const drawGroup = (idx) => {
    for (const d of drawn) {
      saved.set(d.vin, { comp: d.comp.cmp.getValue(), acv: d.acv.input.value });
      d.vinDiv.remove();
      d.comp.input.remove();
      d.acv.input.remove();
      hPaged.context.Ext._components.delete(d.comp.id);
      hPaged.context.Ext._components.delete(d.acv.id);
    }
    drawn = pages[idx].units.map((u, n) => {
      const row = `8_${n + 1}`;
      const vinDiv = addVinDisplay(hPaged, row, u.vin);
      const prev = saved.get(u.vin) ?? { comp: '', acv: '' };
      const comp = addCombo(hPaged, 'c', '1FCD', u.caption, row, ['Not selected', '$1,000 Deductible']);
      if (prev.comp) comp.cmp.setValue(prev.comp);
      const acv = addExtText(hPaged, 'r', '2CE8', { row, value: prev.acv, required: true });
      return { vin: u.vin, vinDiv, comp, acv };
    });
    btns.forEach((b, j) => {
      b.wrap.className = j === idx ? 'g-action disabled-action-1' : 'g-action standard-2';
      b.a.setAttribute('tabindex', j === idx ? '-1' : '0');
    });
  };
  btns.forEach((b, j) => { b.a.onclick = () => drawGroup(j); });
  drawGroup(0);
  const repPaged = await hPaged.kit.fill(pagedPlan, { maxRounds: 25, replaceChoices: true, pager: progressive.unitPager });
  for (const d of drawn) saved.set(d.vin, { comp: d.comp.cmp.getValue(), acv: d.acv.input.value });
  assert.equal(repPaged.halted, false);
  assert.equal(saved.get('1SYNTHETIC0000001').acv, '31000', 'page 1-3 ProMaster gets vehicle 1 ACV');
  assert.equal(saved.get('1SYNTHETIC0000004').acv, '45000', 'page 4-5 ProMaster gets vehicle 4 ACV');
  assert.equal(saved.get('1SYNTHETIC0000002').acv, '17000');
  assert.equal(saved.get('1SYNTHETIC0000003').acv, '22000');
  assert.deepEqual(plain(repPaged.unknown), []);
  assert.deepEqual(plain(repPaged.checks), []);
  assert.deepEqual(plain(repPaged.noData), []);
  assert.equal(repPaged.pageChanged, false);

  // 6) Regression (PR #608 review): two tied identical-model rows ("2020 FORD F150") must NOT
  // suppress the missing-row `noData` note for an unrelated missing intake unit sharing the same
  // year and make ("2020 Ford Transit").
  const missingSameYearMake = ratesRecord([
    { type: 'Pickup Truck', year: 2020, make: 'FORD', model: 'F150', vin: null, value: 30000 },
    { type: 'Pickup Truck', year: 2020, make: 'FORD', model: 'F150', vin: null, value: 32000 },
    { type: 'Van', year: 2020, make: 'FORD', model: 'Transit', vin: null, value: 28000 },
    { type: 'Van', year: 2019, make: 'MERCEDES-BENZ', model: 'Sprinter', vin: null, value: 17000 },
  ]);
  const planMissing = buildPlan(missingSameYearMake, progressive, { vehicles: 0 }).filter((s) => s.kind !== 'action');
  const hMissing = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const m1 = addVehicleSection(hMissing, '8_1', '2020 FORD F150');
  const m2 = addVehicleSection(hMissing, '8_2', '2020 FORD F150');
  const m3 = addVehicleSection(hMissing, '8_3', '2019 MERCEDES-BENZ SPRINTER');
  const repMissing = await hMissing.kit.fill(planMissing, { maxRounds: 40, replaceChoices: true, pager: progressive.unitPager });
  assert.equal(repMissing.halted, false);
  assert.equal(m3.acv.input.value, '17000', 'distinct Sprinter fills normally');
  assert.equal(m1.acv.input.value, '', 'tied F150 rows stay untouched');
  assert.equal(m2.acv.input.value, '');
  assert.deepEqual(plain(repMissing.unknown), []);
  assert.equal(repMissing.pageChanged, false);
  assert.deepEqual(Array.from(repMissing.noData, (x) => x.label), ['Vehicle 3'], 'missing 2020 Ford Transit still gets its missing-row note');
  assert.match(repMissing.noData[0].note, /^No row on this page reads as Vehicle 3 \(2020 FORD Transit\)/);
});

// W49-05: Progressive AddDriver swaps DriverInputNonShredded.YearCDLIssuedUI into
// DriverInput.YearCDLIssued upon fill; verification follows the swap cleanly without field.vanished
// or unfamiliar, while non-CDL drivers stay untouched.
test('Progressive AddDriver: CDL year field swap (YearCDLIssuedUI -> DriverInput.YearCDLIssued) verifies cleanly (W49-05)', async () => {
  const cdlRecord = {
    applicant: { name: 'Synthetic Freight LLC' }, garaging: { state: 'FL' },
    operations: { businessClass: 'Freight Hauler' },
    drivers: [{ first: 'Amina', last: 'Kone', dob: '01/02/1980', licenseState: 'FL', licenseNumber: 'F1234567', cdl: true, cdlYear: 2016 }],
    vehicles: [], trailers: [], priorInsurance: [], claims: { hasClaims: false }, coverage: {},
  };
  const plan = buildPlan(cdlRecord, progressive, { drivers: 0 });
  const h = harness({ ext: true, search: '?pageName=AddDriver' });
  let swappedInput = null;
  const ui = addExtText(h, 'c', '295E', {
    caption: 'Year CDL Issued',
    ref: 'DriverInputNonShredded.YearCDLIssuedUI',
    onSet(cmp, val) {
      // Simulate Progressive's server swap removing YearCDLIssuedUI and drawing DriverInput.YearCDLIssued.
      setTimeout(() => {
        ui.input.remove();
        h.context.Ext._components.delete(ui.cmp.id);
        swappedInput = addExtText(h, 'c', '295F', {
          caption: "What year was the Commercial Driver's License (CDL) originally issued?",
          ref: 'DriverInput.YearCDLIssued',
          value: val,
          required: true,
        });
      }, 20);
    },
  });
  const report = await h.kit.fill(plan, { maxRounds: 8, replaceChoices: true });
  assert.equal(report.failed.length, 0, `no field.vanished failure: ${JSON.stringify(report.failed)}`);
  assert.equal(report.unknown.length, 0, `no unfamiliar stop: ${JSON.stringify(report.unknown)}`);
  assert.equal(report.reworded.length, 0, `no false reworded check: ${JSON.stringify(report.reworded)}`);
  assert.equal(swappedInput?.input.value, '2016');
  assert.ok(report.filled.some((x) => x.path === 'drivers[0].cdlYear' && x.shown === '2016'), JSON.stringify(report.filled));

  // If Progressive clears the swapped box on arrival, the fill retries into DriverInput.YearCDLIssued cleanly.
  const h2 = harness({ ext: true, search: '?pageName=AddDriver' });
  let swappedEmpty = null;
  const ui2 = addExtText(h2, 'c', '295E', {
    caption: 'Year CDL Issued',
    ref: 'DriverInputNonShredded.YearCDLIssuedUI',
    onSet() {
      setTimeout(() => {
        ui2.input.remove();
        h2.context.Ext._components.delete(ui2.cmp.id);
        swappedEmpty = addExtText(h2, 'c', '295F', {
          caption: "What year was the Commercial Driver's License (CDL) originally issued?",
          ref: 'DriverInput.YearCDLIssued',
          value: '',
          required: true,
        });
      }, 20);
    },
  });
  const report2 = await h2.kit.fill(plan, { maxRounds: 8, replaceChoices: true });
  assert.equal(report2.failed.length, 0, `re-filled into swapped field cleanly: ${JSON.stringify(report2.failed)}`);
  assert.equal(report2.unknown.length, 0, JSON.stringify(report2.unknown));
  assert.equal(swappedEmpty?.input.value, '2016');

  // Counterexample: non-CDL driver with no CDL year leaves HasCDL=No and never touches CDL year.
  const nonCdlRecord = structuredClone(cdlRecord);
  nonCdlRecord.drivers[0] = { ...nonCdlRecord.drivers[0], cdl: false, cdlYear: null };
  const h3 = harness({ ext: true, search: '?pageName=AddDriver' });
  const hasCdlGroup = radioGroup("Does this driver have a Commercial Driver's License (CDL)?",
    ...['Yes', 'No'].map((v) => makeInput({ name: 'hasCdl', type: 'radio', value: v, attrs: { fieldref: 'DriverInput.HasCDL' } })));
  h3.document.body.append(hasCdlGroup);
  const report3 = await h3.kit.fill(buildPlan(nonCdlRecord, progressive, { drivers: 0 }), { maxRounds: 6, replaceChoices: true });
  assert.equal(report3.failed.length, 0);
  assert.equal(report3.unknown.length, 0);
  assert.ok(report3.filled.some((x) => x.key === 'ref:DriverInput.HasCDL' && x.shown === 'No'));
  assert.ok(!report3.filled.some((x) => x.path === 'drivers[0].cdlYear'));
});

// W49-14: On Progressive BusinessOwnerInfo, B53AnyVehicleRequiresHazardousPlacard can be
// transiently invalid (or reset) during a post-DOB postback; keepWait must wait for quiet without
// double-burning retryOnce, while still failing genuinely invalid hazmat answers.
test('Progressive BusinessOwnerInfo: hazmat placard survives post-DOB transient invalidation and reset, but flags genuine invalid answers (W49-14)', async () => {
  const record = {
    applicant: { name: 'Synthetic Freight LLC', owner1: 'Amina Kone', ownerDrives: true },
    garaging: { state: 'FL' },
    operations: { businessClass: 'Freight Hauler', hazPlacard: false },
    drivers: [{ first: 'Amina', last: 'Kone', dob: '01/02/1980' }],
    vehicles: [], trailers: [], priorInsurance: [], claims: { hasClaims: false }, coverage: {},
  };
  const plan = buildPlan(record, progressive, {});

  // Helper to build an ExtJS radio group for B53AnyVehicleRequiresHazardousPlacard.
  function makeHazmatPage({ transientInvalidMs = 0, resetAfterMs = 0, permanentInvalid = false } = {}) {
    const h = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
    let dobAt = 0;
    addExtText(h, 'c', '2BB', {
      caption: 'Date of Birth',
      ref: 'AccountInput.BusinessOwnerDOB',
      onSet() { dobAt = clock.Date.now(); },
    });
    const groupId = 'rg_hazmat';
    let groupValid = !permanentInvalid;
    const rg = {
      id: groupId,
      dctCaption: 'Do any listed vehicles or the load require a hazardous material placard?',
      dctRequired: true,
      isValid: () => groupValid,
      getActiveError: () => (groupValid ? '' : 'This field is required'),
    };
    const radios = ['Yes', 'No'].map((label, idx) => {
      const id = `f_c${'A'.repeat(32)}2F6_1_1_${idx}`;
      const input = makeInput({ id, name: 'hazmat', type: 'radio', value: label, attrs: { fieldref: 'BCBTUBusQuestions.B53AnyVehicleRequiresHazardousPlacard' } });
      const cmp = {
        id,
        boxLabel: label,
        el: { dom: input },
        up: (t) => (t === 'radiogroup' ? rg : null),
        getValue: () => input.checked,
        setValue: (v) => { input.checked = !!v; },
      };
      input.onclick = () => {
        if (transientInvalidMs > 0) {
          groupValid = false;
          setTimeout(() => { groupValid = true; }, transientInvalidMs);
        }
        if (resetAfterMs > 0 && dobAt > 0) {
          const once = resetAfterMs;
          resetAfterMs = 0;
          setTimeout(() => { input.checked = false; }, once);
        }
      };
      h.context.Ext._components.set(id, cmp);
      return input;
    });
    h.document.body.append(radioGroup(rg.dctCaption, ...radios));
    return { h, radios };
  }

  // Case 1: Transient invalidation (e.g., validation clears at 600 ms while radio already holds "No").
  const transient = makeHazmatPage({ transientInvalidMs: 600 });
  const r1 = await transient.h.kit.fill(plan, { maxRounds: 10, replaceChoices: true });
  assert.equal(r1.failed.length, 0, `transient invalidation must settle cleanly: ${JSON.stringify(r1.failed)}`);
  assert.equal(transient.radios[1].checked, true, 'No stays selected');
  assert.ok(r1.filled.some((x) => x.key === 'ref:BCBTUBusQuestions.B53AnyVehicleRequiresHazardousPlacard' && x.shown === 'No'));

  // Case 2: Post-DOB postback resets radio 50 ms after click, then accepts on retry.
  const reset = makeHazmatPage({ resetAfterMs: 50 });
  const r2 = await reset.h.kit.fill(plan, { maxRounds: 10, replaceChoices: true });
  assert.equal(r2.failed.length, 0, `post-DOB reset retries cleanly: ${JSON.stringify(r2.failed)}`);
  assert.equal(reset.radios[1].checked, true);

  // Counterexample: genuine permanent invalid hazmat answer MUST still fail (never hidden).
  const invalid = makeHazmatPage({ permanentInvalid: true });
  const r3 = await invalid.h.kit.fill(plan, { maxRounds: 10, replaceChoices: true });
  assert.ok(r3.failed.some((x) => x.key === 'ref:BCBTUBusQuestions.B53AnyVehicleRequiresHazardousPlacard'), `real invalid hazmat must fail: ${JSON.stringify(r3.failed)}`);
});

// W49-15: Progressive USDOT-prefill BusinessOwnerInfo & BECAPopup DBA fields (DBAPrefillOptions & DBADup).
test('Progressive BusinessOwnerInfo & BECAPopup: USDOT DBA prefill fields are recognized without renamed/pageChanged or leftRequired (W49-15)', async () => {
  const record = {
    applicant: { name: 'Synthetic Freight LLC', dot: '1234567' }, garaging: { state: 'OH' },
    operations: { businessClass: 'Freight Hauler' },
    drivers: [], vehicles: [], trailers: [], priorInsurance: [], claims: { hasClaims: false }, coverage: {},
  };
  const plan = buildPlan(record, progressive, {});
  for (const pageName of ['BusinessOwnerInfo', 'BECAPopup']) {
    const h = harness({ ext: true, search: `?pageName=${pageName}` });
    const prefillRadios = ['Synthetic DBA', 'Enter a different DBA Name'].map((v) =>
      makeInput({ name: 'dbaPrefill', type: 'radio', value: v, required: true, attrs: { fieldref: 'AccountInputNonShredded.DBAPrefillOptions' } }));
    h.document.body.append(radioGroup('DBA Name', ...prefillRadios));
    const dup = addExtText(h, 'c', '234', { caption: '', ref: 'AccountInputNonShredded.DBADup', required: true });
    const report = await h.kit.fill(plan, { maxRounds: 6, replaceChoices: true });
    assert.equal(report.renamed.length, 0, `${pageName}: no false renamed`);
    assert.equal(report.pageChanged, false, `${pageName}: no false pageChanged`);
    assert.equal(report.unknown.length, 0, `${pageName}: neither DBA field unfamiliar`);
    assert.equal(report.leftRequired.length, 0, `${pageName}: DBADup handled as fact, not leftRequired`);
    assert.equal(dup.input.value, '', `${pageName}: never invents a DBA`);
    assert.ok(prefillRadios.every((r) => !r.checked), `${pageName}: never auto-picks a DBA`);
    assert.ok(report.noData.some((x) => x.key === 'ref:AccountInputNonShredded.DBAPrefillOptions' && x.manualOnly), `${pageName}: DBAPrefillOptions in noData`);
    assert.ok(report.noData.some((x) => x.key === 'ref:AccountInputNonShredded.DBADup' && x.manualOnly), `${pageName}: DBADup in noData`);
  }
  // Counterexample: non-USDOT quote with AccountInput.DBA keeps it ignored and empty.
  const nonDot = harness({ ext: true, search: '?pageName=BusinessOwnerInfo' });
  const dba = addExtText(nonDot, 'c', '233', { caption: 'DBA Name', ref: 'AccountInput.DBA' });
  const rNonDot = await nonDot.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  assert.deepEqual([rNonDot.renamed.length, rNonDot.unknown.length, rNonDot.noData.length], [0, 0, 0]);
  assert.equal(dba.input.value, '');
});

// W49-17 (TNI, 2026-11-25): GA CoveragesRates LineInput.UMPDAddedOnReducedLimit fills "Not selected"
// when offered, and leaves to agent with a note (never fails / never invents a deductible) otherwise.
test('Progressive CoveragesRates: LineInput.UMPDAddedOnReducedLimit picks Not selected when offered, else leaves to agent with note (W49-17)', async () => {
  const record = {
    applicant: { name: 'Synthetic Freight LLC' }, garaging: { state: 'GA' },
    operations: { businessClass: 'Freight Hauler' },
    drivers: [], vehicles: [], trailers: [], priorInsurance: [], claims: { hasClaims: false },
    coverage: { autoLiabLimit: '$1M CSL', cargo: false },
  };
  const plan = buildPlan(record, progressive, {});

  // Offered: picks "Not selected".
  const h1 = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const offered = addExtText(h1, 'c', '1FDE', { caption: 'Uninsured Motorist Property Damage', ref: 'LineInput.UMPDAddedOnReducedLimit' });
  Object.assign(offered.cmp, {
    displayField: 'label', valueField: 'label',
    store: { getRange: () => ['Not selected', 'Included in UMBI CSL limit w/ $250 Deductible', 'Included in UMBI CSL limit w/ $500 Deductible'].map((t) => ({ get: () => t })), isLoading: () => false },
  });
  const r1 = await h1.kit.fill(plan, { maxRounds: 6, replaceChoices: true });
  assert.deepEqual([r1.failed.length, r1.unknown.length, r1.noData.length], [0, 0, 0]);
  assert.equal(offered.input.value, 'Not selected');
  assert.ok(r1.filled.some((x) => x.key === 'ref:LineInput.UMPDAddedOnReducedLimit' && x.standard));

  // Not offered (GA deductibles only): leaves to agent cleanly with manualOnly note, never fails or picks a deductible.
  const h2 = harness({ ext: true, search: '?pageName=CoveragesRates' });
  const unoffered = addExtText(h2, 'c', '1FDE', { caption: 'Uninsured Motorist Property Damage', ref: 'LineInput.UMPDAddedOnReducedLimit', required: true });
  Object.assign(unoffered.cmp, {
    displayField: 'label', valueField: 'label',
    store: { getRange: () => ['Included in UMBI CSL limit w/ $250 Deductible', 'Included in UMBI CSL limit w/ $500 Deductible', 'Included in UMBI CSL limit w/ $1k Deductible'].map((t) => ({ get: () => t })), isLoading: () => false },
  });
  const r2 = await h2.kit.fill(plan, { maxRounds: 6, replaceChoices: true });
  assert.deepEqual([r2.failed.length, r2.unknown.length, r2.leftRequired.length], [0, 0, 0]);
  assert.equal(unoffered.input.value, '', 'never invents a deductible');
  assert.ok(r2.noData.some((x) => x.key === 'ref:LineInput.UMPDAddedOnReducedLimit' && x.manualOnly && /Not selected/i.test(x.note)), JSON.stringify(r2.noData));
});

// W49-22: TellUsWhatHappened DisputeAccidentDriverAtFault & AdditionalDetails LoanLeaseCompany
// are mapped as agent facts, never auto-filled, never unfamiliar.
test('Progressive TellUsWhatHappened & AdditionalDetails: post-MVR dispute and loan company stay agent facts (W49-22)', async () => {
  const record = {
    applicant: { name: 'Synthetic Freight LLC' }, garaging: { state: 'FL' },
    operations: { businessClass: 'Freight Hauler' },
    drivers: [], vehicles: [], trailers: [], priorInsurance: [], claims: { hasClaims: false }, coverage: {},
  };
  const plan = buildPlan(record, progressive, {});

  const h1 = harness({ ext: true, search: '?pageName=TellUsWhatHappened' });
  const dispute = addExtText(h1, 'c', '501', { caption: 'Was this driver at fault?', ref: 'IntegrationAccidentsViolationsInput.DisputeAccidentDriverAtFault', required: true });
  Object.assign(dispute.cmp, {
    displayField: 'label', valueField: 'label',
    store: { getRange: () => ['Yes - Driver was at fault', 'No - Driver was NOT at fault'].map((t) => ({ get: () => t })), isLoading: () => false },
  });
  const r1 = await h1.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  assert.deepEqual([r1.filled.length, r1.failed.length, r1.unknown.length, r1.leftRequired.length], [0, 0, 0, 0]);
  assert.equal(dispute.input.value, '');
  assert.ok(r1.noData.some((x) => x.key === 'ref:IntegrationAccidentsViolationsInput.DisputeAccidentDriverAtFault' && x.manualOnly));

  const h2 = harness({ ext: true, search: '?pageName=AdditionalDetails' });
  const loan = addExtText(h2, 'c', '471', { caption: 'Loan Company', ref: 'AdditionalOtherInterestInput.LoanLeaseCompany', required: true });
  Object.assign(loan.cmp, {
    displayField: 'label', valueField: 'label',
    store: { getRange: () => ['Other', '1ST SECURITY BANK'].map((t) => ({ get: () => t })), isLoading: () => false },
  });
  const r2 = await h2.kit.fill(plan, { maxRounds: 4, replaceChoices: true });
  assert.deepEqual([r2.filled.length, r2.failed.length, r2.unknown.length, r2.leftRequired.length], [0, 0, 0, 0]);
  assert.equal(loan.input.value, '');
  assert.ok(r2.noData.some((x) => x.key === 'ref:AdditionalOtherInterestInput.LoanLeaseCompany' && x.manualOnly));
});

// W49-01 (2026-11-25): GEICO Quote & Coverages (and Vehicles) runs live server lookups and
// React/GDS redraws after coverage changes, select2 picks and add-on toggles that take 3.1–4.9 s
// (21 store quotes / 38 page.unsettled failures and 4 round-wait halts when capped at 3–4 s).
// GEICO's adapter raises settle()'s ceiling for answer/round/list waits to 15 s while fast pages
// still return after quietMs (zero extra delay), genuinely wedged pages still time out cleanly,
// and non-GEICO plain pages keep their 3 s ceiling.
test('GEICO Quote & Coverages: slow recalculation redraws (>3.5 s) settle without page.unsettled while fast pages pay no extra delay (W49-01)', async () => {
  const makeObserver = () => {
    const active = new Set();
    class LiveMutationObserver {
      constructor(cb) { this.cb = cb; this.live = false; }
      observe() { this.live = true; active.add(this); }
      disconnect() { this.live = false; active.delete(this); }
      takeRecords() { return []; }
      fire() { if (this.live) this.cb(); }
    }
    const mutateFor = (ms, every = 100) => {
      if (ms <= 0) return;
      const end = clock.Date.now() + ms;
      const tick = () => {
        for (const o of active) o.fire();
        if (clock.Date.now() + every <= end) setTimeout(tick, every);
      };
      setTimeout(tick, every);
    };
    return { MutationObserver: LiveMutationObserver, mutateFor };
  };

  const runCoverage = async ({ mutateMs, adapter = 'geico' }) => {
    const obs = makeObserver();
    const h = harness({ adapter, pathname: adapter === 'geico' ? '/quote' : '/rater', globals: { MutationObserver: obs.MutationObserver } });
    if (adapter === 'geico') geicoBar(h, 'Quote & Coverages');
    const comp = new SelectNode(['Not Included', '$500 deductible', '$1,000 deductible'], { id: `Id_${randomUUID()}_24001_COMP`, value: 'Not Included' });
    comp.addEventListener('change', () => obs.mutateFor(mutateMs));
    h.document.body.append(comp);
    h.document.body.innerText = STALE;
    let recalcs = 0;
    const recalc = addButton(h, 'Recalculate');
    recalc.onclick = () => { recalcs++; rate(h); };
    const rules = [{ q: 'COMP', selector: '[id$="_COMP"]', ...(adapter === 'geico' ? { steps: ['Quote & Coverages'] } : {}), name: 'Comprehensive', kind: 'choice', source: 'standard', value: () => '$1,000 deductible' }];
    const actions = adapter === 'geico' ? geico.actions.filter((a) => a.id === 'recalculate') : [];
    const plan = buildPlan(geicoRecord(), { id: 'synthetic', useGenericRules: false, rules, actions });
    const report = await h.kit.fill(plan, { maxRounds: 10, replaceChoices: true });
    return { report, comp, recalcs, h, obs };
  };

  // Slow GEICO coverage redraw (4.2 s): settles cleanly, keeps the answer, and does not hold Recalculate.
  const slow = await runCoverage({ mutateMs: 4200 });
  assert.equal(slow.comp.value, '$1,000 deductible');
  assert.deepEqual(plain(slow.report.failed), [], 'no false page.unsettled on 4.2 s GEICO redraw');
  assert.equal(slow.report.filled.length, 1);
  assert.ok(slow.report.filled[0].timing.settleMs >= 4200, `waited through redraw (${slow.report.filled[0].timing.settleMs} ms)`);
  assert.equal(slow.recalcs, 1, 'Recalculate is not held');

  // Counterexample 1: fast GEICO page pays zero extra delay (settles right after quietMs = 150 ms).
  const fast = await runCoverage({ mutateMs: 0 });
  assert.deepEqual(plain(fast.report.failed), []);
  assert.equal(fast.recalcs, 1);
  assert.ok(fast.report.filled[0].timing.settleMs < 500, `fast page paid no extra wait (${fast.report.filled[0].timing.settleMs} ms)`);

  // Counterexample 2: genuinely wedged GEICO page (mutations past 15 s) still fails with page.unsettled and holds Recalculate.
  const stuck = await runCoverage({ mutateMs: 20000 });
  assert.deepEqual(plain(stuck.report.failed.map((x) => [x.key, x.code])), [['cov:COMP#1', 'page.unsettled']]);
  assert.equal(stuck.recalcs, 0, 'Recalculate stays held when page never settles');

  // Counterexample 3: non-GEICO plain HTML page keeps its 3 s answer settle ceiling.
  const plainSlow = await runCoverage({ mutateMs: 3500, adapter: null });
  assert.deepEqual(plain(plainSlow.report.failed.map((x) => x.code)), ['page.unsettled']);

  // Slow GEICO panel/AI answer() (>3.5 s redraw): settles cleanly instead of returning page.unsettled.
  {
    const obs = makeObserver();
    const h = harness({ adapter: 'geico', pathname: '/quote', globals: { MutationObserver: obs.MutationObserver } });
    geicoBar(h, 'Quote & Coverages');
    const sel = new SelectNode(['Not Included', '$1,000 deductible'], { id: `Id_${randomUUID()}_24002_COMP`, value: 'Not Included' });
    sel.addEventListener('change', () => obs.mutateFor(4200));
    h.document.body.append(sel);
    const [res] = await h.kit.answer([{ key: 'cov:COMP#1', label: sel.label ?? 'cov:COMP#1', value: '$1,000 deductible' }]);
    assert.equal(res.ok, true, `panel/AI answer settled on GEICO: ${JSON.stringify(res)}`);
    assert.equal(sel.value, '$1,000 deductible');
  }

  // Slow GEICO add-on chevron toggle (why: 'round' > 3.5 s redraw): settles without halting the fill.
  {
    const obs = makeObserver();
    const h = harness({ adapter: 'geico', pathname: '/quote', globals: { MutationObserver: obs.MutationObserver } });
    geicoBar(h, 'Quote & Coverages');
    const card = new FakeNode('li', { id: 'Id_MotorTruckGeneralLiabilityEligibilityComboActivityData_33590', className: 'expandable-form' });
    const icon = new FakeNode('span', { className: 'expandable-form-control', attrs: { 'data-testid': 'editIcon', tabindex: '0' } });
    card.append(new FakeNode('p', { className: 'h4', textContent: 'Motor Truck General Liability' }), icon);
    h.document.body.append(card);
    icon.onclick = () => {
      card.className = 'expandable-form expanded';
      const r = gdsRadios('GiveMotorTruckGeneralLiabilityCoverageRequired', 57395, 'Does the customer need Motor Truck General Liability?', [['Yes', 'Yes'], ['No', 'No']]);
      card.append(r.group);
      obs.mutateFor(4200);
    };
    const record = { ...geicoRecord(), operations: { businessClass: 'Freight Hauler' }, coverage: { gl: true, glLimit: '$1M/$2M' } };
    const plan = buildPlan(record, geico, {}).filter((s) => (s.kind === 'action' ? s.action === 'openGl' : s.field === 'GiveMotorTruckGeneralLiabilityCoverageRequired'));
    const report = await h.kit.fill(plan, { maxRounds: 8, replaceChoices: true });
    assert.equal(report.halted, false, `round wait settled cleanly: ${report.reason}`);
    assert.deepEqual(plain(report.actions.map((x) => x.id)), ['openGl']);
    assert.equal(report.filled.length, 1);
  }

  // Slow GEICO select2 commodity pick (why: 'list' > 4.5 s redraw): settles without spilling into page.unsettled.
  {
    const obs = makeObserver();
    const h = harness({ adapter: 'geico', pathname: '/quote', globals: { MutationObserver: obs.MutationObserver } });
    geicoBar(h, 'Quote & Coverages');
    const wrap = new FakeNode('div');
    const select = new SelectNode(['Consumer Goods - Other Consumer Goods', 'General Freight'], {
      id: 'Id_GiveMtcHaulingCommoditiesCollect_51234',
      name: 'Id_GiveMtcHaulingCommoditiesCollect_51234',
      className: 'select2-hidden-accessible',
      ariaLabel: 'Select up to four commodities the customer hauls the most',
    });
    select.multiple = true;
    const box = new FakeNode('span', { className: 'select2 select2-container' });
    const selSpan = new FakeNode('span', { className: 'select2-selection select2-selection--multiple' });
    const search = makeInput({ className: 'select2-search__field' });
    selSpan.append(search);
    box.append(selSpan);
    wrap.append(select, box);
    h.document.body.append(wrap);
    const results = new FakeNode('ul', { id: `select2-${select.id}-results` });
    const item = new FakeNode('li', { className: 'select2-results__option', textContent: 'Consumer Goods - Other Consumer Goods' });
    item.addEventListener('click', () => {
      select.options[0].selected = true;
      select.dispatchEvent({ type: 'change', bubbles: true });
      obs.mutateFor(4600);
    });
    results.append(item);
    search.addEventListener('input', () => { if (!results.isConnected) h.document.body.append(results); });
    const plan = [{
      id: 'commodities', path: 'geico.commodities', field: 'GiveMtcHaulingCommoditiesCollect',
      steps: ['Quote & Coverages'], name: 'Commodities', kind: 'choice', source: 'derived',
      value: 'Consumer Goods - Other Consumer Goods',
    }];
    const report = await h.kit.fill(plan, { maxRounds: 6, replaceChoices: true });
    assert.deepEqual(plain(report.failed), [], 'slow select2 list redraw settles without page.unsettled');
    assert.equal(report.filled.length, 1);
    assert.equal(select.options[0].selected, true);
  }
});

test('a crash keeps dispatched helpers but cancels a proposal handoff and an unpressed helper', async () => {
  const h = harness({ pathname: '/quote' });
  const plan = buildPlan({}, { id: 'synthetic', useGenericRules: false, rules: [], actions: [
    { id: 'show', text: '^show details$' },
    { id: 'printProposal', text: '^print quote proposal$', verify: 'download', once: true },
    { id: 'lookup', text: '^lookup$', verify: { appears: '#result' } },
  ] });
  const clicks = [];
  addButton(h, 'Show Details').onclick = () => clicks.push('show');
  const link = new FakeNode('a', { attrs: { href: '/PrintQuote?quote=1', target: '_blank' }, textContent: 'Print Quote Proposal' });
  h.document.body.append(link);
  link.onclick = () => clicks.push('print');
  const lookup = addButton(h, 'Lookup');
  lookup.onclick = () => clicks.push('lookup');
  const matches = lookup.matches;
  lookup.matches = function (selector) {
    if (selector === '#result') throw new Error('snapshot failed');
    return matches.call(this, selector);
  };
  const report = await h.kit.fill(plan, { openDownloadInPanel: true });
  assert.equal(report.crashed, 'snapshot failed');
  assert.deepEqual(clicks, ['show']);
  assert.equal(report.openDocumentUrl, undefined);
  assert.deepEqual(plain(report.actions.map((a) => a.id)), ['show']);
  assert.ok(report.invalidatedActions.includes('printProposal'));
  assert.ok(!report.documentPending);
  const retry = await h.kit.fill(plan.filter((s) => s.action !== 'lookup'), {
    openDownloadInPanel: true, doneActions: report.actions.map((a) => a.id),
  });
  assert.equal(retry.openDocumentUrl, 'https://synthetic.example/PrintQuote?quote=1');
});

test('openDownloadInPanel returns same-origin target=_blank link URLs instead of clicking in MAIN world, and falls back otherwise', async () => {
  const printStep = {
    id: 'action:printProposal', kind: 'action', action: 'printProposal', baseAction: 'printProposal',
    path: 'action:printProposal', name: 'Print Quote Proposal', pages: [], steps: null,
    text: '^print quote proposal$', token: null, near: null, within: null, moveOn: false, loads: false,
    unique: false, label: 'Print Quote Proposal', missing: null, markable: false, heldBy: [],
    resolvedBy: null, settledByPages: [], opener: null, nudge: null, immediate: false, inFrame: false,
    skipIfProtected: false, after: [], afterAny: [], unless: [], unlessSelector: null, doneWhen: [],
    waitRequired: false, whenClear: false, quietMs: null, once: true, keepAnswers: false, reopen: null,
    kitClick: true, onBlankPage: false, unfinished: null, unlessActions: [], afterActions: [],
    afterPages: [], afterValue: null, needsPremium: false, needsRecalculation: false, verify: 'download',
    ratedBy: null, shownBy: null, scope: null, scopeIndex: null, value: null,
  };

  // 1. Shadow <a href="/PrintQuote?quote=1" target="_blank"> inside <gds-button>: with openDownloadInPanel,
  //    returns openDocumentUrl and does not call click() in page world.
  {
    const h = harness({ pathname: '/quote' });
    const host = new FakeNode('gds-button', { attrs: { target: '_blank', href: '/PrintQuote?quote=1' } });
    const sr = host.attachShadow({ mode: 'open' });
    const link = new FakeNode('a', { attrs: { href: '/PrintQuote?quote=1', target: '_blank' }, textContent: 'Print Quote Proposal' });
    let clicked = 0;
    link.onclick = () => { clicked++; };
    sr.append(link);
    h.document.body.append(host);
    const report = await h.kit.fill([printStep], { openDownloadInPanel: true });
    assert.equal(report.openDocumentUrl, 'https://synthetic.example/PrintQuote?quote=1');
    assert.equal(report.openDocumentAction, 'printProposal');
    assert.equal(report.documentPending, true);
    assert.equal(clicked, 0, 'must not click link in MAIN world when handing URL to side panel');
    assert.equal(report.actions.some((a) => a.id === 'printProposal'), true);
  }

  // 2. Without openDownloadInPanel, clicks the link in-page and leaves openDocumentUrl unset.
  {
    const h = harness({ pathname: '/quote' });
    const link = new FakeNode('a', { attrs: { href: '/PrintQuote?quote=2', target: '_blank' }, textContent: 'Print Quote Proposal' });
    let clicked = 0;
    link.onclick = () => { clicked++; };
    h.document.body.append(link);
    const report = await h.kit.fill([printStep], { openDownloadInPanel: false });
    assert.equal(report.openDocumentUrl, undefined);
    assert.equal(report.documentPending, true);
    assert.equal(clicked, 1);
  }

  // 3. Cross-origin, javascript:, non-_blank, or plain <button> without href fall back to pressButton.
  for (const [label, makeEl] of [
    ['cross-origin', () => new FakeNode('a', { attrs: { href: 'https://evil.example/PrintQuote', target: '_blank' }, textContent: 'Print Quote Proposal' })],
    ['javascript', () => new FakeNode('a', { attrs: { href: 'javascript:void(0)', target: '_blank' }, textContent: 'Print Quote Proposal' })],
    ['same-tab', () => new FakeNode('a', { attrs: { href: '/PrintQuote?quote=3' }, textContent: 'Print Quote Proposal' })],
    ['plain-button', () => new FakeNode('button', { textContent: 'Print Quote Proposal' })],
  ]) {
    const h = harness({ pathname: '/quote' });
    const el = makeEl();
    let clicked = 0;
    el.onclick = () => { clicked++; };
    h.document.body.append(el);
    const report = await h.kit.fill([printStep], { openDownloadInPanel: true });
    assert.equal(report.openDocumentUrl, undefined, `${label}: must not set openDocumentUrl`);
    assert.equal(clicked, 1, `${label}: must fall back to pressButton`);
  }
});

test('MostCommonVehicles vehicleTile: an unverified click invalidates doneActions, shows Needs you without notDrawn, and retries on Fill this page', async () => {
  const h = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
  let clicks = 0;
  let shouldNavigate = false;
  addButton(h, 'Cargo Van').onclick = () => {
    clicks++;
    if (shouldNavigate) h.context.location.search = '?pageName=AddVehicle';
  };
  const vinStep = { id: 'vin', path: 'vehicles[0].vin', kind: 'text', value: '1FTBR3X87MKA12345', pages: ['AddVehicle', 'MostCommonVehicles'], label: '^vin$' };
  const tile = {
    id: 'action:vehicleTile:0', kind: 'action', action: 'vehicleTile:0', baseAction: 'vehicleTile',
    path: 'action.vehicleTile', name: 'Click vehicleTile', pages: ['MostCommonVehicles'],
    text: '^Cargo Van$', unique: true, onBlankPage: true, loads: true, quietMs: 250,
    verify: { page: 'AddVehicle' }, label: 'Vehicle type', missing: 'Pick the vehicle yourself.',
    after: [], afterAny: [], unless: [], unlessActions: [], afterActions: [], afterPages: [], heldBy: [], doneWhen: [], settledByPages: [],
  };

  // First fill: Progressive drops the click and stays on MostCommonVehicles.
  const missed = await h.kit.fill([vinStep, tile], { maxRounds: 4, loadResultMs: 600 });
  assert.equal(clicks, 1, 'loads: true clicks once and never blind-retries within the same fill');
  assert.equal(missed.actions.length, 0, 'unverified click is dropped from report.actions');
  assert.deepEqual(plain(missed.invalidatedActions), ['vehicleTile:0'], 'invalidatedActions clears doneActions');
  assert.equal(missed.noData.length, 1, 'surfaces a Needs you item for the agent');
  assert.equal(missed.noData[0].label, 'Vehicle type');
  assert.match(missed.noData[0].note, /Clicked once, but the page never showed what it opens/i);
  assert.equal(missed.notDrawn, undefined, 'page with an unverified-helper blocker must not be flagged notDrawn');

  // Second fill (Fill this page): because doneActions was invalidated, the tile is retried and succeeds.
  shouldNavigate = true;
  const doneActions = []; // panel deleted invalidated vehicleTile:0
  const retried = await h.kit.fill([vinStep, tile], { maxRounds: 4, doneActions, loadResultMs: 600 });
  assert.equal(clicks, 2, 'Fill this page clicks the tile again');
  assert.equal(retried.navigatedTo, 'AddVehicle');
  assert.deepEqual(Array.from(retried.actions, (a) => a.id), ['vehicleTile:0']);
  assert.equal(retried.noData.length, 0);
  assert.equal(retried.blockers.length, 0);
});

test('MostCommonVehicles vehicleTile: waits for a delayed navigation without double-clicking', async () => {
  const h = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
  let clicks = 0;
  addButton(h, 'Cargo Van').onclick = () => {
    clicks++;
    // Progressive navigates ~800 ms after the click (after the 250 ms round settle ends).
    h.context.setTimeout(() => { h.context.location.search = '?pageName=AddVehicle'; }, 800);
  };
  const tile = {
    id: 'action:vehicleTile:0', kind: 'action', action: 'vehicleTile:0', baseAction: 'vehicleTile',
    path: 'action.vehicleTile', name: 'Click vehicleTile', pages: ['MostCommonVehicles'],
    text: '^Cargo Van$', unique: true, onBlankPage: true, loads: true, quietMs: 250,
    verify: { page: 'AddVehicle' }, label: 'Vehicle type', missing: 'Pick the vehicle yourself.',
    after: [], afterAny: [], unless: [], unlessActions: [], afterActions: [], afterPages: [], heldBy: [], doneWhen: [], settledByPages: [],
  };
  const report = await h.kit.fill([tile], { maxRounds: 4, loadResultMs: 2000 });
  assert.equal(clicks, 1, 'waits through delayed navigation instead of clicking twice');
  assert.equal(report.navigatedTo, 'AddVehicle');
  assert.deepEqual(Array.from(report.actions, (a) => a.id), ['vehicleTile:0']);
  assert.equal(report.noData.length, 0);
});

test('loads: true with verify.appears waits for a delayed selector, clicks once, and invalidates when it never appears', async () => {
  const makeAction = () => ({
    id: 'action:addCargoCommodity', kind: 'action', action: 'addCargoCommodity', baseAction: 'addCargoCommodity',
    path: 'action.addCargoCommodity', name: 'Click addCargoCommodity', pages: ['CoveragesRates'],
    text: '^add a commodity$', loads: true, quietMs: 250, verify: { appears: '[fieldref="CommodityRow"]' },
    label: 'Add a commodity',
    after: [], afterAny: [], unless: [], unlessActions: [], afterActions: [], afterPages: [], heldBy: [], doneWhen: [], settledByPages: [],
  });

  // 1. Selector appears ~600 ms after click: waited for and verified without double-clicking.
  {
    const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
    let clicks = 0;
    addButton(h, 'Add a commodity').onclick = () => {
      clicks++;
      h.context.setTimeout(() => {
        h.document.body.append(new FakeNode('div', { attrs: { fieldref: 'CommodityRow' } }));
      }, 600);
    };
    const report = await h.kit.fill([makeAction()], { maxRounds: 4, loadResultMs: 2000 });
    assert.equal(clicks, 1);
    assert.deepEqual(Array.from(report.actions, (a) => a.id), ['addCargoCommodity']);
    assert.equal(report.noData.length, 0);
  }

  // 2. Selector never appears: clicked once, invalidated, and reported as Needs you.
  {
    const h = harness({ ext: true, search: '?pageName=CoveragesRates' });
    let clicks = 0;
    addButton(h, 'Add a commodity').onclick = () => { clicks++; };
    const report = await h.kit.fill([makeAction()], { maxRounds: 4, loadResultMs: 600 });
    assert.equal(clicks, 1);
    assert.equal(report.actions.length, 0);
    assert.deepEqual(plain(report.invalidatedActions), ['addCargoCommodity']);
    assert.equal(report.noData.length, 1);
    assert.equal(report.noData[0].label, 'Add a commodity');
  }
});

test('settledAt shortcut does not skip the 400 ms start settle on blank tile pages or hidden tabs', async () => {
  // 1. Blank tile page (MostCommonVehicles opened by addVehicle): no fields => full 400 ms start wait.
  {
    const h = harness({ ext: true, search: '?pageName=VehicleSummary' });
    h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
    const said = [];
    const seen = new Set();
    h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
    addButton(h, 'Add Vehicle').onclick = () => {
      h.context.location.search = '?pageName=MostCommonVehicles';
      addButton(h, 'Cargo Van');
    };
    const addVeh = {
      id: 'action:addVehicle:0', kind: 'action', action: 'addVehicle:0', baseAction: 'addVehicle',
      path: 'action.addVehicle', name: 'Click addVehicle', pages: ['VehicleSummary'],
      text: '^add vehicle$', loads: true, quietMs: 250, verify: { page: 'MostCommonVehicles' },
      after: [], afterAny: [], unless: [], unlessActions: [], afterActions: [], afterPages: [], heldBy: [], doneWhen: [], settledByPages: [],
    };
    assert.equal((await h.kit.fill([addVeh], { maxRounds: 4, trace: true })).navigatedTo, 'MostCommonVehicles');
    await h.kit.fill([], { maxRounds: 2, trace: true });
    const starts = said.filter((x) => x.what === 'wait' && x.why === 'start');
    assert.equal(starts.at(-1).quietMs, 400, 'blank tile page takes the full 400 ms start settle');
    assert.ok(starts.at(-1).ms >= 400, `start wait actually waited (${starts.at(-1).ms} ms), not 0 ms via since`);
  }

  // 2. Hidden tab on a page with fields opened by a helper: still takes the full 400 ms start wait.
  {
    const h = harness({ ext: true, search: '?pageName=MostCommonVehicles' });
    h.context.CustomEvent = class { constructor(type, init = {}) { Object.assign(this, { type, detail: init.detail }); } };
    const said = [];
    const seen = new Set();
    h.document.addEventListener('rater-trace', (e) => { if (!seen.has(e)) { seen.add(e); said.push(JSON.parse(e.detail)); } });
    addButton(h, 'Cargo Van').onclick = () => {
      h.context.location.search = '?pageName=AddVehicle';
      addExtText(h, 'c', '2BA1');
    };
    const tile = {
      id: 'action:vehicleTile:0', kind: 'action', action: 'vehicleTile:0', baseAction: 'vehicleTile',
      path: 'action.vehicleTile', name: 'Click vehicleTile', pages: ['MostCommonVehicles'],
      text: '^Cargo Van$', onBlankPage: true, loads: true, quietMs: 250, verify: { page: 'AddVehicle' },
      after: [], afterAny: [], unless: [], unlessActions: [], afterActions: [], afterPages: [], heldBy: [], doneWhen: [], settledByPages: [],
    };
    assert.equal((await h.kit.fill([tile], { maxRounds: 4, trace: true })).navigatedTo, 'AddVehicle');
    h.document.visibilityState = 'hidden';
    await h.kit.fill([], { maxRounds: 2, trace: true });
    const starts = said.filter((x) => x.what === 'wait' && x.why === 'start');
    assert.equal(starts.at(-1).quietMs, 400, 'hidden tab takes the full 400 ms start settle');
    assert.ok(starts.at(-1).ms >= 400, `hidden tab waited (${starts.at(-1).ms} ms), not 0 ms via since`);
  }
});

test('GEICO card chevron (openGl): a click that fails to expand clicks once, never double-toggles, invalidates doneActions, and retries on Fill this page', async () => {
  const p = glCardPage();
  let chevronClicks = 0;
  let shouldExpand = false;
  const original = p.icon.onclick;
  p.icon.onclick = () => {
    chevronClicks++;
    if (shouldExpand) original();
  };
  const missed = await p.h.kit.fill(p.plan, { maxRounds: 8, replaceChoices: true, loadResultMs: 600 });
  assert.equal(chevronClicks, 1, 'loads: true clicks toggle chevron once and never double-toggles');
  assert.equal(missed.actions.length, 0);
  assert.deepEqual(plain(missed.invalidatedActions), ['openGl']);
  assert.equal(missed.noData.length, 1);
  assert.equal(missed.noData[0].label, 'Motor Truck General Liability');

  // Fill this page retries openGl and expands the card cleanly.
  shouldExpand = true;
  const retried = await p.h.kit.fill(p.plan, { maxRounds: 20, replaceChoices: true, loadResultMs: 600 });
  assert.equal(chevronClicks, 2);
  assert.deepEqual(plain(retried.actions.map((x) => x.id)), ['openGl', 'recalculate']);
});

test('agentPressed structural halt: clicking Remove mid-fill halts immediately without overwriting shifted rows or misreporting unreached retries', async () => {
  const h = harness({ progressive: true, search: '?pageName=HouseholdMembers' });
  const row0 = makeInput({ id: 'People_Drivers_List_0_FirstName', ariaLabel: 'First Name 1' });
  const row1 = makeInput({ id: 'People_Drivers_List_1_FirstName', ariaLabel: 'First Name 2' });
  const row2 = makeInput({ id: 'People_Drivers_List_2_FirstName', ariaLabel: 'First Name 3' });
  const removeBtn = new FakeNode('button', { textContent: 'Remove' });
  h.document.body.append(row0, row1, row2, removeBtn);

  // When row0 is filled, the agent clicks Remove, which deletes row2 (control count drops 3 -> 2).
  let row1Writes = 0;
  row1.addEventListener('change', () => { row1Writes++; });
  row0.addEventListener('change', () => {
    setTimeout(() => {
      const ev = { type: 'click', target: removeBtn, isTrusted: true, composedPath: () => [removeBtn] };
      removeBtn.dispatchEvent(ev);
      row2.remove();
    }, 30);
  });

  const report = await h.kit.fill([
    { id: 'd0', selector: '#People_Drivers_List_0_FirstName', path: 'drivers[0].first', name: 'Driver 1 first', kind: 'text', value: 'Amina' },
    { id: 'd1', selector: '#People_Drivers_List_1_FirstName', path: 'drivers[1].first', name: 'Driver 2 first', kind: 'text', value: 'Tariq' },
    { id: 'd2', selector: '#People_Drivers_List_2_FirstName', path: 'drivers[2].first', name: 'Driver 3 first', kind: 'text', value: 'Nadia' },
  ], { maxRounds: 8 });

  assert.equal(report.halted, true, 'structural drop after agentPressed halts immediately');
  assert.equal(report.agentPressed, true);
  assert.match(report.reason ?? '', /clicked a button that changed the page/i);
  assert.equal(row1Writes, 0, 'must not overwrite shifted rows after Remove');
  assert.equal(report.failed.filter((x) => x.code === 'answer.not-kept').length, 0);
});

test('agentPressed + step change during an in-flight answer classifies disappeared field as fill.interrupted instead of field.vanished', async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  const bar = geicoBar(h, 'Business Class & USDOT');
  const dot = geicoBox('GiveDepartmentOfTransportationNumber', 11, 'What is the customer\'s USDOT number?');
  const next = gdsButton('Next');
  h.document.body.append(dot, next.host);

  // Agent clicks Next while the answer is settling, moving the SPA to Business Info and removing the field.
  dot.addEventListener('change', () => {
    setTimeout(() => {
      const ev = { type: 'click', target: next.button, isTrusted: true, composedPath: () => [next.button, next.host] };
      next.button.dispatchEvent(ev);
      bar.go('Business Info');
      dot.remove();
    }, 30);
  });

  const report = await h.kit.fill([
    { id: 'dot', field: 'GiveDepartmentOfTransportationNumber', path: 'applicant.dot', name: 'USDOT number', kind: 'text', value: '1234567' },
  ], { maxRounds: 6 });

  assert.equal(report.halted, true);
  assert.equal(report.agentPressed, true);
  assert.equal(report.failed.length, 1);
  assert.equal(report.failed[0].code, 'fill.interrupted');
  assert.equal(report.failed[0].vanished, undefined);
});

test('finishFill preserves answer.not-kept for applied answers reset before an EDIT_HALT, and skips state.refill on BUTTON_HALT', async () => {
  const h = harness();
  const a = new SelectNode(['', 'Yes', 'No'], { id: 'a', value: '' });
  const b = makeInput({ id: 'b', ariaLabel: 'Field B' });
  h.document.body.append(a, b);

  // Field A gets cleared on its first attempt (queued into state.refill + keepWait), then an agent edit on B
  // halts the fill during A's keepWait before A can be retried.
  let aAttempts = 0;
  a.addEventListener('change', () => {
    aAttempts++;
    if (aAttempts === 1) {
      a.value = '';
      setTimeout(() => {
        b.dispatchEvent({ type: 'pointerdown', target: b, isTrusted: true, composedPath: () => [b] });
        b.value = 'agent-val';
        b.dispatchEvent({ type: 'input', target: b, isTrusted: true, composedPath: () => [b] });
        b.dispatchEvent({ type: 'change', target: b, isTrusted: true, composedPath: () => [b] });
      }, 300);
    }
  });

  const report = await h.kit.fill([
    { id: 'a', selector: '#a', path: 'x.a', name: 'Field A', kind: 'choice', value: 'Yes' },
    { id: 'b', selector: '#b', path: 'x.b', name: 'Field B', kind: 'text', value: 'two' },
  ], { maxRounds: 6 });

  assert.equal(report.halted, true);
  const notKept = report.failed.filter((x) => x.code === 'answer.not-kept');
  assert.equal(notKept.length, 1, `reset answer before EDIT_HALT must still report answer.not-kept: ${JSON.stringify(report.failed)}`);
  assert.equal(notKept[0].key, 'a');

  // By contrast, when a destructive BUTTON_HALT removes a row after an answer entered state.refill,
  // finishFill drops the stale refill entry instead of blaming the shifted row.
  const h2 = harness();
  const r0 = new SelectNode(['', 'Yes', 'No'], { id: 'r0', value: '' });
  const r1 = makeInput({ id: 'r1', ariaLabel: 'Row 2' });
  const del = new FakeNode('button', { textContent: 'Remove' });
  h2.document.body.append(r0, r1, del);
  let r0Attempts = 0;
  r0.addEventListener('change', () => {
    r0Attempts++;
    if (r0Attempts === 1) {
      r0.value = '';
      setTimeout(() => {
        del.dispatchEvent({ type: 'click', target: del, isTrusted: true, composedPath: () => [del] });
        r1.remove();
      }, 250);
    }
  });
  const btnReport = await h2.kit.fill([
    { id: 'r0', selector: '#r0', path: 'x.r0', name: 'Row 1', kind: 'choice', value: 'Yes' },
    { id: 'r1', selector: '#r1', path: 'x.r1', name: 'Row 2', kind: 'text', value: 'two' },
  ], { maxRounds: 6 });
  assert.equal(btnReport.halted, true);
  assert.match(btnReport.reason ?? '', /clicked a button that changed the page/i);
  assert.equal(btnReport.failed.filter((x) => x.code === 'answer.not-kept').length, 0);
});

test('agentPressed does not halt when an unrelated unmapped control collapses, only when a targeted control disappears', async () => {
  const h = harness();
  const a = makeInput({ id: 'a', ariaLabel: 'Targeted A' });
  const b = makeInput({ id: 'b', ariaLabel: 'Targeted B' });
  const unrelated = makeInput({ id: 'unrelated', ariaLabel: 'Unrelated optional box' });
  const toggleBtn = new FakeNode('button', { textContent: 'Hide optional notes' });
  h.document.body.append(a, b, unrelated, toggleBtn);

  a.addEventListener('change', () => {
    setTimeout(() => {
      toggleBtn.dispatchEvent({ type: 'click', target: toggleBtn, isTrusted: true, composedPath: () => [toggleBtn] });
      unrelated.remove();
    }, 20);
  });

  const report = await h.kit.fill([
    { id: 'a', selector: '#a', path: 'x.a', name: 'Targeted A', kind: 'text', value: 'one' },
    { id: 'b', selector: '#b', path: 'x.b', name: 'Targeted B', kind: 'text', value: 'two' },
  ], { maxRounds: 6 });

  assert.equal(report.agentPressed, true);
  assert.equal(report.halted, false, 'collapsing unrelated non-targeted controls must not halt the fill');
  assert.equal(b.value, 'two');
});

test('agreesWith && invalidControl reports answer.invalid cleanly once without retrying 3x as answer.not-kept', async () => {
  const h = harness({ progressive: true, search: '?pageName=Coverages' });
  const bipd = new SelectNode(['100/300/100', '25/50/25'], { id: 'bipd', value: '100/300/100' });
  const other = makeInput({ id: 'other', ariaLabel: 'Other field' });
  h.document.body.append(bipd, other);

  let bipdChanges = 0;
  bipd.addEventListener('change', () => {
    bipdChanges++;
    // Page keeps 25/50/25, but flags it invalid due to cross-field UM limit mismatch.
    bipd.setAttribute('aria-invalid', 'true');
  });

  const report = await h.kit.fill([
    { id: 'bipd', selector: '#bipd', path: 'coverage.bipd', name: 'BI/PD', kind: 'choice', value: '25/50/25', replace: true },
    { id: 'other', selector: '#other', path: 'x.other', name: 'Other', kind: 'text', value: 'ok' },
  ], { maxRounds: 8 });

  assert.equal(bipdChanges, 1, 'must not retry 3x when the page kept the answer but marked it invalid');
  const bipdFails = report.failed.filter((x) => x.key === 'bipd');
  assert.equal(bipdFails.length, 1, `expected exactly one answer.invalid entry: ${JSON.stringify(bipdFails)}`);
  assert.equal(bipdFails[0].code, 'answer.invalid');
  assert.equal(report.failed.filter((x) => x.code === 'answer.not-kept').length, 0);
});
