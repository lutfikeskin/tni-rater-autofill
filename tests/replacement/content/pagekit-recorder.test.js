import { test } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { progressive } from '../../../src/carriers/progressive.js';
import { fieldChangeEvent, redactor } from '../../../src/usage.js';
import { kitCode } from '../../../scripts/lib/kit.mjs';
import { assertReportResolutions } from '../../../test/resolution-check.mjs';
import { contentScripts, readScripts } from './injected.js';

/** @typedef {import('./helpers.js').RecorderMessage} RecorderMessage */
/** @typedef {import('../../../types.js').FillReport} FillReport */
/** @typedef {import('../../../types.js').FieldKeyReader} FieldKeyReader */
/** @typedef {ReturnType<typeof harness>} Harness */

/** @typedef {{ type: string, target?: FakeNode, bubbles?: boolean, isTrusted?: boolean, defaultPrevented?: boolean }} FakeEvent */
/** @typedef {(event: FakeEvent) => void} Listener */

/**
 * What a node of the fake page is made with.
 * @typedef {object} NodeProps
 * @property {string} [id]
 * @property {string} [name]
 * @property {string} [type]
 * @property {string} [className]
 * @property {boolean} [disabled]
 * @property {boolean} [readOnly]
 * @property {boolean} [required]
 * @property {boolean} [checked]
 * @property {string} [textContent]
 * @property {Record<string, string>} [attrs]
 * @property {string} [ariaLabel]
 * @property {string} [role]
 * @property {string} [value]
 * @property {number} [maxLength]
 */

/** The kit as these tests call it. @typedef {{ fill: (plan: object[], options?: object) => Promise<FillReport>, present: import('../../../types.js').RaterKit['present'], unitFormsNow: () => object[] | null }} Kit */

/**
 * The world the kit runs in: the page's globals, with what the scripts leave there.
 * @typedef {object} KitWorld
 * @property {FieldKeyReader} [__raterFieldKey]
 * @property {Kit} [__raterKit]
 * @property {{ getCmp: (id: string) => ExtComponent | null, Ajax: object, _components: Map<string, ExtComponent> }} [Ext]
 */

/** @typedef {ReturnType<typeof extCmp>} ExtComponent */

const SCRIPTS = await contentScripts();
const RECORDER = readScripts(SCRIPTS.recorder);
// The fill engine as the extension injects it: built from src/kit/ (scripts/lib/kit.mjs).
const PAGEKIT = await kitCode();
const FIELD_KEY = fs.readFileSync('src/content/field-key.js', 'utf8');
// A carrier's page adapter, loaded before the kit as the panel does it (harness `adapter`).
/** @type {Record<string, string>} */
const ADAPTERS = Object.fromEntries(
  ['progressive', 'geico'].map((id) => [
    id,
    fs.readFileSync(`src/content/carriers/${id}.js`, 'utf8'),
  ]),
);

// A virtual clock for the fill engine's waits (sleep, settle, the retry loops that read Date.now()).
// Whenever the event loop would otherwise sit idle (every promise continuation has run and only
// timers remain), it moves to the earliest due timer and fires that one; the next fires on the next
// idle turn, so continuations interleave as they do with real timers, and each polling loop sees
// as many ticks as in real time. A 6 s settle takes microseconds. The engine's context gets this
// clock's setTimeout, clearTimeout and Date.
function virtualClock() {
  let now = Date.now();
  let seq = 0;
  /** @type {NodeJS.Immediate | null} */
  let armed = null;
  /** @type {Map<number, { seq: number, due: number, fn: (...args: unknown[]) => void, args: unknown[] }>} */
  const timers = new Map();
  const fire = () => {
    armed = null;
    let next = null;
    for (const t of timers.values())
      if (!next || t.due < next.due || (t.due === next.due && t.seq < next.seq)) next = t;
    if (!next) return;
    timers.delete(next.seq);
    if (next.due > now) now = next.due;
    arm();
    next.fn(...next.args);
  };
  const arm = () => {
    if (!armed && timers.size) armed = setImmediate(fire);
  };
  class VirtualDate extends Date {
    /** @param {[] | [value: string | number | Date]} args */
    constructor(...args) {
      super(.../** @type {[value: string | number | Date]} */ (args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }
  return {
    Date: VirtualDate,
    /** @param {(...args: unknown[]) => void} fn @param {number} [ms] @param {...unknown} args */
    setTimeout(fn, ms = 0, ...args) {
      const id = ++seq;
      timers.set(id, { seq: id, due: now + Math.max(0, Number(ms) || 0), fn, args });
      arm();
      return id;
    },
    /** @param {number} id */
    clearTimeout(id) {
      timers.delete(id);
    },
  };
}

const clock = virtualClock();

/** @param {FakeNode} node @param {string} selector @returns {boolean} */
function attrSelector(node, selector) {
  const attrs = [
    ...selector.matchAll(/\[\s*([^\]=~*^$|\s]+)(?:\s*([~*^$|]?=)\s*["']?([^\]"']*)["']?)?\s*\]/g),
  ];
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

/** @param {FakeNode} node @param {string} selector @returns {boolean} */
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

/** @param {FakeNode} node @param {string} selector @returns {boolean} */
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
  /** @type {FakeShadowRoot | undefined} */
  parentNode;
  /** @type {FakeShadowRoot | undefined} */
  shadowRoot;

  /** @param {string} tagName @param {NodeProps} [props] */
  constructor(tagName, props = {}) {
    this.tagName = tagName.toUpperCase();
    this.nodeType = 1;
    /** @type {FakeNode[]} */
    this.children = [];
    /** @type {FakeNode | null} */
    this.parentElement = null;
    /** @type {FakeDocument | null} */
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
    /** @type {Map<string, string>} */
    this._attrs = new Map();
    /** @type {Map<string, Listener[]>} */
    this._listeners = new Map();
    this._textContent = props.textContent ?? '';
    /** @type {FakeNode[]} */
    this.labels = [];
    for (const [key, value] of Object.entries(props.attrs ?? {})) this.setAttribute(key, value);
    if (props.ariaLabel) this.setAttribute('aria-label', props.ariaLabel);
    if (props.role) this.setAttribute('role', props.role);
    if (this.id) this.setAttribute('id', this.id);
    if (this.name) this.setAttribute('name', this.name);
    if (this.type) this.setAttribute('type', this.type);
  }

  /** @returns {string} */
  get textContent() {
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  get localName() {
    return this.tagName.toLowerCase();
  }

  set textContent(value) {
    this._textContent = String(value ?? '');
  }

  get attributes() {
    return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
  }

  // Its shadow root when it is in one (top-level shadow children have a parentNode, no
  // parentElement, as in a browser), else its document.
  /** @returns {FakeNode} */
  getRootNode() {
    /** @type {FakeNode} */
    let n = this;
    while (n.parentElement) n = n.parentElement;
    return n.parentNode instanceof FakeShadowRoot ? n.parentNode : (this.ownerDocument ?? this);
  }

  // In the document: up through its parents, a shadow root to its host, to the document.
  get isConnected() {
    for (let n = /** @type {FakeNode | null} */ (this); n; ) {
      if (n instanceof FakeDocument) return true;
      n =
        n.parentElement ??
        (n.parentNode instanceof FakeShadowRoot ? n.parentNode : null) ??
        (n instanceof FakeShadowRoot ? n.host : null);
    }
    return false;
  }

  // An open shadow root (GEICO draws its radios and buttons in them): reached through shadowRoot,
  // never by a querySelectorAll of the page.
  attachShadow() {
    this.shadowRoot = new FakeShadowRoot(this);
    return this.shadowRoot;
  }

  get classList() {
    return { contains: (/** @type {string} */ name) => this.className.split(/\s+/).includes(name) };
  }

  get nextElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get previousElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    const i = siblings.indexOf(this);
    return i > 0 ? siblings[i - 1] : null;
  }

  /** @param {...FakeNode} nodes */
  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue;
      node.parentElement = this;
      // The whole subtree joins this document (a radio group appended with its radios), shadow
      // roots included.
      const adopt = (/** @type {FakeNode} */ n) => {
        n.ownerDocument = this.ownerDocument;
        for (const c of n.children ?? []) adopt(c);
        if (n.shadowRoot) adopt(n.shadowRoot);
      };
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

  /** @param {FakeNode} next @param {FakeNode} old */
  replaceChild(next, old) {
    const i = this.children.indexOf(old);
    if (i < 0) throw new Error('old child is not present');
    next.parentElement = this;
    next.ownerDocument = this.ownerDocument;
    this.children[i] = next;
    old.parentElement = null;
    return old;
  }

  /** @param {string} selector */
  querySelectorAll(selector) {
    /** @type {FakeNode[]} */
    const out = [];
    const visit = (/** @type {FakeNode} */ node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  /** @param {string} selector */
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  /** @param {string} selector */
  matches(selector) {
    return matchesSelector(this, selector);
  }

  /** @param {string} selector */
  closest(selector) {
    for (let node = /** @type {FakeNode | null} */ (this); node; node = node.parentElement)
      if (node.matches(selector)) return node;
    return null;
  }

  /** @param {FakeNode} node */
  contains(node) {
    for (let p = node; p; p = p.parentElement ?? p.parentNode ?? null) if (p === this) return true;
    return false;
  }

  getClientRects() {
    return [{ width: 1, height: 1 }];
  }
  focus() {}
  blur() {}

  /** @param {string} type @param {Listener} fn */
  addEventListener(type, fn) {
    const list = this._listeners.get(type) ?? [];
    list.push(fn);
    this._listeners.set(type, list);
  }

  /** @param {string} type @param {Listener} fn */
  removeEventListener(type, fn) {
    this._listeners.set(
      type,
      (this._listeners.get(type) ?? []).filter((x) => x !== fn),
    );
  }

  /** @param {FakeEvent} event */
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
    this.dispatchEvent({ type: 'click', bubbles: true, isTrusted: false, target: this });
  }

  /** @param {string} name */
  getAttribute(name) {
    if (name === 'id') return this.id || null;
    if (name === 'name') return this.name || null;
    if (name === 'type') return this.type || null;
    return this._attrs.get(name) ?? null;
  }

  /** @param {string} name @param {string} value */
  setAttribute(name, value) {
    value = String(value);
    this._attrs.set(name, value);
    if (name === 'id') this.id = value;
    if (name === 'name') this.name = value;
    if (name === 'type') this.type = value;
  }

  /** @param {string} name */
  removeAttribute(name) {
    this._attrs.delete(name);
  }
  /** @param {string} name */
  hasAttribute(name) {
    return this._attrs.has(name);
  }

  compareDocumentPosition() {
    return 4;
  }
}

class InputNode extends FakeNode {
  /** @param {NodeProps} [props] */
  constructor(props = {}) {
    super('input', props);
    this._value = props.value ?? '';
    this.maxLength = props.maxLength ?? 0;
  }

  get value() {
    return this._value;
  }
  set value(value) {
    this._value = String(value ?? '');
  }
}

class TextareaNode extends InputNode {
  /** @param {NodeProps} [props] */
  constructor(props = {}) {
    super(props);
    this.tagName = 'TEXTAREA';
  }
}

class OptionNode extends FakeNode {
  /** @param {string} text @param {string} [value] */
  constructor(text, value = text) {
    super('option', { textContent: text });
    this.text = text;
    this.value = value;
  }
}

class SelectNode extends FakeNode {
  /** @param {string[]} options @param {NodeProps} [props] */
  constructor(options, props = {}) {
    super('select', props);
    this.options = options.map((o) => new OptionNode(o));
    this._value = props.value ?? '';
    this.append(...this.options);
  }

  get value() {
    return this._value;
  }
  set value(value) {
    this._value = String(value ?? '');
  }
  get selectedOptions() {
    return this.options.filter((o) => o.value === this._value);
  }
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
    this.append(this.head, this.body);
  }

  getRootNode() {
    return this;
  }
  /** @param {string} id */
  getElementById(id) {
    return this.querySelectorAll('*').find((el) => el.id === id) ?? null;
  }
  /** @param {string} tag */
  createElement(tag) {
    const el = new FakeNode(tag);
    el.ownerDocument = this;
    return el;
  }
  createTreeWalker() {
    return { nextNode: () => false, currentNode: /** @type {FakeNode | null} */ (null) };
  }

  /** @param {FakeEvent} event */
  _dispatch(event) {
    for (const fn of this._listeners.get(event.type) ?? []) fn.call(this, event);
  }
}

class FakeShadowRoot extends FakeNode {
  /** @param {FakeNode} host */
  constructor(host) {
    super('#shadow-root');
    this.nodeType = 11;
    this.host = host;
    this.ownerDocument = host.ownerDocument;
  }

  getRootNode() {
    return this;
  }
  /** @param {string} id */
  getElementById(id) {
    return this.querySelectorAll('*').find((el) => el.id === id) ?? null;
  }

  /** @param {...FakeNode} nodes */
  append(...nodes) {
    super.append(...nodes);
    for (const node of nodes)
      if (node) {
        node.parentElement = null;
        node.parentNode = this;
      }
    return nodes.at(-1);
  }
}

/** @param {NodeProps} [props] */
function makeInput(props = {}) {
  return new InputNode(props);
}

/** @param {string} id @param {InputNode} input @param {{ caption?: string, required?: boolean, value?: string }} [options] */
function extCmp(id, input, { caption = 'Synthetic question', required = false, value = '' } = {}) {
  const cmp = {
    id,
    dctCaption: caption,
    dctRequired: required,
    el: { dom: input },
    _value: value,
    /** @type {Map<string, Array<(...args: unknown[]) => void>>} */
    _handlers: new Map(),
    getValue() {
      return this._value;
    },
    getRawValue() {
      return this._value;
    },
    /** @param {string} event @param {(...args: unknown[]) => void} fn */
    on(event, fn) {
      const handlers = this._handlers.get(event) ?? [];
      handlers.push(fn);
      this._handlers.set(event, handlers);
    },
    /** @param {string} event @param {...unknown} args */
    fireEvent(event, ...args) {
      for (const fn of this._handlers.get(event) ?? []) fn(...args);
    },
    /** @param {unknown} next */
    setValue(next) {
      this._value = String(next ?? '');
      this.el.dom.value = this._value;
    },
  };
  return cmp;
}

// `adapter`: the carrier whose page adapter is loaded, as on its tabs (`progressive`, always with
// `ext`, is Progressive's).
/** @param {{ ext?: boolean, progressive?: boolean, adapter?: string | null, pathname?: string, search?: string }} [options] */
function harness({
  ext = false,
  progressive = ext,
  adapter = progressive ? 'progressive' : null,
  pathname = '/rater',
  search = '',
} = {}) {
  const document = new FakeDocument();
  const location = { origin: 'https://synthetic.example', pathname, search };
  /** @type {KitWorld & Record<string, unknown>} */
  const context = {
    document,
    location,
    URL,
    URLSearchParams,
    crypto,
    window: null,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    NodeFilter: { SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
    CSS: {
      escape: (/** @type {unknown} */ value) => String(value).replace(/[^a-z0-9_-]/gi, '\\$&'),
    },
    getComputedStyle: () => ({ visibility: 'visible' }),
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    Event: class {
      /** @param {string} type @param {{ bubbles?: boolean }} [init] */
      constructor(type, init = {}) {
        this.type = type;
        this.bubbles = !!init.bubbles;
        this.isTrusted = false;
      }
    },
    FocusEvent: class {
      /** @param {string} type */
      constructor(type) {
        this.type = type;
      }
    },
    HTMLInputElement: InputNode,
    HTMLTextAreaElement: TextareaNode,
    HTMLSelectElement: SelectNode,
    // The engine waits on the virtual clock (see virtualClock): its sleep() and every Date.now() loop.
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Date: clock.Date,
  };
  context.window = context;
  context.top = context;
  if (ext) {
    /** @type {Map<string, ExtComponent>} */
    const components = new Map();
    context.Ext = {
      getCmp: (id) => components.get(id) ?? null,
      Ajax: { isLoading: () => false },
      _components: components,
    };
  }
  vm.runInNewContext(FIELD_KEY, context, { filename: 'src/content/field-key.js' });
  if (adapter)
    vm.runInNewContext(ADAPTERS[adapter], context, {
      filename: `src/content/carriers/${adapter}.js`,
    });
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
const REVIEW_LISTS = /** @type {const} */ ([
  'unknown',
  'failed',
  'noData',
  'leftRequired',
  'checks',
]);

/** @param {FillReport} report @param {object[]} [plan] */
function assertResolved(report, plan = []) {
  assertReportResolutions(report, plan, 'pagekit');
}

/** @param {Kit} kit @param {FillReport} report @param {Array<{ hidden?: boolean, selector?: string }>} [plan] */
function assertLive(kit, report, plan = []) {
  if (!report?.reconcile || report.advanced) return;
  const items = [
    ...REVIEW_LISTS.flatMap((k) => report[k] ?? []),
    ...(report.kept ?? []).filter((x) => x.differs),
  ].filter((x) => x.key != null && !String(x.key).startsWith('extra-row:') && !x.offPage);
  const hidden = (plan ?? []).filter((s) => s.hidden && s.selector).map((s) => s.selector);
  const live = kit.present(
    items.map((x) => ({ key: x.key, label: x.label ?? null })),
    hidden,
  );
  for (const x of items) {
    const now = live.find((y) => y.key === x.key && y.label === (x.label ?? null));
    assert.ok(now, `the report's "${x.label}" (${x.key}) is on the page as the fill ends`);
    // Rows of one question sharing the key and the label: the report knows its row by its rule, the
    // page read alone only that the question is there.
    if ('current' in x && !now.shared)
      assert.deepEqual(x.current, now.current, `what "${x.label}" shows is the page's now`);
    if ('options' in x)
      assert.deepEqual(
        [...x.options],
        [...now.options],
        `what "${x.label}" offers is the page's now`,
      );
  }
  // The answers the panel lists (filled, and kept as the page had them): each not `gone` is on the
  // page (or known off screen), and what it says the page shows (`now`) is what its field shows.
  const answers = [
    ...(report.filled ?? []),
    ...(report.kept ?? []).filter((x) => !x.differs),
  ].filter(
    (x) => x.key != null && !String(x.key).startsWith('extra-row:') && !x.offPage && !x.gone,
  );
  const shown = kit.present(
    answers.map((x) => ({ key: x.key, label: x.label ?? null })),
    hidden,
  );
  for (const x of answers) {
    const now = shown.find((y) => y.key === x.key && y.label === (x.label ?? null));
    assert.ok(
      now,
      `the answer "${x.label}" (${x.key}) is on the page as the fill ends, or said gone`,
    );
    if (!now.shared)
      assert.equal(x.now, now.shown, `the answer "${x.label}" shows what the page shows now`);
  }
}

// `adapter`: the carrier whose page adapter goes into the recorder's world too, as the panel does.
/** @param {FakeDocument} [document] @param {{ adapter?: string | null }} [options] */
function recorderHarness(document = new FakeDocument(), { adapter = null } = {}) {
  /** @type {RecorderMessage[]} */
  const sent = [];
  /** @type {{ type: string, fn: Listener }[]} */
  const listeners = [];
  /** @type {(() => void) | undefined} */
  let tick;
  /** @type {{ __raterRecorder?: import('./helpers.js').RecorderApi, __raterKit?: Kit } & Record<string, unknown>} */
  const context = {
    document,
    location: {
      origin: 'https://synthetic.example',
      pathname: '/rater',
      search: '?pageName=AddVehicle',
    },
    window: null,
    NodeFilter: { SHOW_TEXT: 4 },
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    URLSearchParams,
    /** @param {string} type @param {Listener} fn */
    addEventListener(type, fn) {
      listeners.push({ type, fn });
    },
    setInterval: (/** @type {() => void} */ fn) => {
      tick = fn;
      return 1;
    },
    clearInterval() {},
    chrome: {
      runtime: {
        id: 'synthetic-extension',
        sendMessage: (/** @type {RecorderMessage} */ message) => {
          sent.push(message);
          return Promise.resolve();
        },
        onMessage: { addListener() {} },
      },
    },
  };
  context.window = context;
  context.top = context;
  if (adapter)
    vm.runInNewContext(ADAPTERS[adapter], context, {
      filename: `src/content/carriers/${adapter}.js`,
    });
  vm.runInNewContext(FIELD_KEY, context, { filename: 'src/content/field-key.js' });
  for (const { file, code } of RECORDER) vm.runInNewContext(code, context, { filename: file });
  // A real (trusted) click or key press by the agent.
  return {
    context,
    document,
    sent,
    tick: () => tick?.(),
    trusted: (/** @type {FakeNode} */ target) =>
      listeners
        .filter((l) => l.type === 'pointerdown')
        .forEach(({ fn }) => fn({ type: 'pointerdown', isTrusted: true, target })),
  };
}

// A Progressive field as the live page draws it: the question the rule written from this id
// finds (its data-model name, else its question text), unless the test says otherwise.
/** @param {string} question */
function liveIdentity(question) {
  const rule = progressive.rules.find((r) => r.q === question);
  return { ref: rule?.field, caption: [rule?.ask ?? []].flat()[0] };
}

/** @param {Harness} h @param {string} prefix @param {string} question @param {{ ref?: string, caption?: string, row?: string, value?: string, required?: boolean }} [options] */
function addExtText(h, prefix, question, options = {}) {
  const live = liveIdentity(question);
  options = { ...options, ref: options.ref ?? live.ref, caption: options.caption ?? live.caption };
  const group = 'A'.repeat(32);
  const id = `f_${prefix}${group}${question}_${options.row ?? '1_1'}`;
  // Duck Creek's data-model name on the input: how a rule finds the field (never its number).
  const input = makeInput({
    id,
    ariaLabel: options.caption ?? `Question ${question}`,
    value: options.value ?? '',
    attrs: { fieldref: options.ref ?? `Test.${question}` },
  });
  const cmp = extCmp(id, input, options);
  h.context.Ext._components.set(id, cmp);
  h.document.body.append(input);
  return { input, cmp, id };
}

/** @param {FakeNode} host @param {...FakeNode} nodes */
const shadowOf = (host, ...nodes) => {
  host.attachShadow().append(...nodes);
  return host;
};

// A GDS radio question: a <gds-radio-button-group> with the question in its [slot=legend] part, and
// per option a <gds-radio-button> named like the question, holding its own <input type=radio> alone
// in its shadow root and its words in a [slot=label] part. A pick shows on the hosts' `checked` (as
// GDS reflects it). Each input is a native group of its own: one picked earlier stays checked, and a
// click on it then changes nothing and tells the page nothing.
/** @param {string} stem @param {number} n @param {string} question @param {[value: string, words: string][]} options */
function gdsRadios(stem, n, question, options) {
  const name = `Id_${stem}_${n}`;
  const group = new FakeNode('gds-radio-button-group', { id: name });
  const legend = new FakeNode('span', { attrs: { slot: 'legend' } });
  legend.append(new FakeNode('span', { textContent: question }));
  group.append(legend);
  const hosts = options.map(([value, words], i) => {
    const host = new FakeNode('gds-radio-button', { id: `${name}${i}`, attrs: { name, value } });
    const input = makeInput({ type: 'radio', name, id: `${name}${i}-shadow`, value });
    shadowOf(host, input);
    host.append(new FakeNode('span', { textContent: words, attrs: { slot: 'label' } }));
    const click = input.click.bind(input);
    input.click = () => {
      const was = input.checked;
      click();
      if (!was) pick(i);
    };
    return host;
  });
  const pick = (/** @type {number} */ i) => {
    hosts.forEach((h, j) =>
      j === i ? h.setAttribute('checked', '') : h.removeAttribute('checked'),
    );
    group.setAttribute('active-index', String(i));
  };
  group.append(...hosts);
  return { group, hosts };
}

// The kit's arrays come from its own realm (vm): compared as plain data.
/** @template T @param {T} v @returns {T} */
const plain = (v) => JSON.parse(JSON.stringify(v));

// GEICO's steps all share /quote. The step on screen is the progress bar's part under way
// (#progressIndicator: a <gds-progress-bar> per step, value 100 done, 50 under way, 0 to come),
// while the title ("GEICO <step>") names it too.
const GEICO_STEPS = [
  'Business Class & USDOT',
  'Business & Owner Info',
  'Vehicles',
  'Drivers & Incidents',
  'Additional Business Info',
  'Quote & Coverages',
  'Final Quote Details',
  'MVR & CLUE',
  'Payment Information',
];

/** @param {Harness} h @param {string} current */
function geicoBar(h, current) {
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
  const at = GEICO_STEPS.indexOf(current);
  bars.forEach((bar, i) => bar.setAttribute('value', String(i < at ? 100 : i === at ? 50 : 0)));
  h.document.title = `GEICO ${current}`;
}

// A GEICO text box or list: named Id_<data-model name>_<render number>.
/** @param {string} stem @param {number} n @param {string} ariaLabel @param {NodeProps} [props] */
const geicoBox = (stem, n, ariaLabel, props = {}) =>
  makeInput({ id: `Id_${stem}_${n}`, name: `Id_${stem}_${n}`, ariaLabel, ...props });

/** @param {string} stem @param {number} n @param {string} ariaLabel @param {string[]} options @param {NodeProps} [props] */
const geicoList = (stem, n, ariaLabel, options, props = {}) =>
  new SelectNode(options, { id: `Id_${stem}_${n}`, name: `Id_${stem}_${n}`, ariaLabel, ...props });

// The forms of GEICO's vehicles share /quote and are drawn one at a time: the panel binds each to
// the vehicle a fill answered on it (report.unitForm, by its first question's element name, whose
// number is new with each form) and passes the bindings back (fill `units`).
const VEHICLE_FORM = {
  field: 'YesNoPreQuoteHaveFullVinActivity',
  label: /** @type {string | null} */ (null),
  unit: 'vehicles',
};

const GEICO_VINS = ['1FTBR3X87MKA12345', '1FTBR3X80MKA12399'];

/** @param {number} i */
const vehicleFormPlan = (i) => [
  {
    id: `vin${i}`,
    field: 'GiveVinPreQuote',
    steps: ['Vehicles'],
    whenShown: VEHICLE_FORM,
    path: `vehicles[${i}].vin`,
    name: 'VIN',
    kind: 'text',
    value: GEICO_VINS[i],
  },
  {
    id: `year${i}`,
    field: 'GiveYear',
    steps: ['Vehicles'],
    whenShown: VEHICLE_FORM,
    path: `vehicles[${i}].year`,
    name: 'Vehicle year',
    kind: 'choice',
    value: '2022',
  },
];

/** @param {Harness} h @param {number} n */
function geicoVehicleForm(h, n) {
  const marker = gdsRadios('YesNoPreQuoteHaveFullVinActivity', n, 'Do you have the VIN handy?', [
    ['Yes', 'Yes'],
    ['No', 'No'],
  ]);
  const vin = makeInput({
    id: `Id_GiveVinPreQuote_${n + 1}`,
    name: `Id_GiveVinPreQuote_${n + 1}maskedField`,
    ariaLabel: 'VIN',
    required: true,
  });
  const year = geicoList('GiveYear', n + 2, 'Year', ['2021', '2022'], { required: true });
  const form = new FakeNode('div');
  form.append(marker.group, vin, year);
  h.document.body.append(form);
  return { form, marker, vin, year, id: `Id_YesNoPreQuoteHaveFullVinActivity_${n}` };
}

/** @param {number} active @param {Record<string, number>} bound @param {number} [count] */
const geicoUnits = (active, bound, count = 2) => ({
  active: { vehicles: active, drivers: 0, trailers: 0 },
  count: { vehicles: count, drivers: 1, trailers: 0 },
  bound: { vehicles: bound, drivers: {}, trailers: {} },
});

const TRAILER_FORM = { field: 'GiveOtherVehicleType', label: '\\btrailer\\b', unit: 'trailers' };

// The questions that start GEICO's forms (fill plan `whenShown.unit`), as the panel's plan gives them.
const TRAILER_YEAR = {
  id: 'tyear',
  field: 'GiveYear',
  steps: ['Vehicles'],
  whenShown: TRAILER_FORM,
  path: 'trailers[0].year',
  name: 'Trailer year',
  kind: 'choice',
  value: '2019',
};

/** @param {Harness} h @param {number} n */
const trailerForm = (h, n) => {
  const type = geicoList(
    'GiveOtherVehicleType',
    n,
    "Which of the following best describes the customer's trailer?",
    ['Flatbed', 'Dry Van'],
  );
  const year = geicoList('GiveYear', n + 1, 'Year', ['2019', '2022']);
  const form = new FakeNode('div');
  form.append(type, year);
  h.document.body.append(form);
  return { form, type, year, id: `Id_GiveOtherVehicleType_${n}` };
};

test('anonymous radio options share one answer key while separate groups stay distinct', async () => {
  const h = harness();
  const groups = ['First question', 'Second question'].map((label, i) => {
    const group = new FakeNode('fieldset', {
      id: `anonymousGroup${i}`,
      role: 'radiogroup',
      ariaLabel: label,
    });
    const yes = makeInput({ type: 'radio', value: 'Yes' });
    const no = makeInput({ type: 'radio', value: 'No' });
    group.append(yes, no);
    h.document.body.append(group);
    return { yes, no };
  });
  const keyOf = (/** @type {FakeNode} */ el) => h.context.__raterFieldKey(el);
  assert.equal(keyOf(groups[0].yes), keyOf(groups[0].no));
  assert.notEqual(keyOf(groups[0].yes), keyOf(groups[1].yes));
  const recorder = recorderHarness(h.document);
  recorder.trusted(groups[0].no);
  groups[0].no.checked = true;
  recorder.tick();
  const edit = recorder.sent
    .filter((m) => m.event === 'field_changes')
    .flatMap((m) => m.changes)
    .find((c) => c.agent);
  assert.equal(
    edit?.key,
    keyOf(groups[0].yes),
    'the non-first option uses the fill engine group key',
  );
  const plan = ['First question', 'Second question'].map((label, i) => ({
    id: `question${i}`,
    path: `question${i}`,
    re: `^${label}$`,
    kind: 'bool',
    value: /** @type {boolean | null} */ (null),
    name: label,
  }));
  const report = await h.kit.fill(plan, { skip: [edit.key], maxRounds: 3 });
  assert.equal(report.noData.length, 1);
  assert.equal(report.noData[0].key, keyOf(groups[1].yes));
});

test('recorder reports uppercase Duck Creek question ids from the executed parser', () => {
  const h = recorderHarness(undefined, { adapter: 'progressive' });
  const input = makeInput({
    id: `f_U${'B'.repeat(32)}2D0A_1_1`,
    ariaLabel: 'Synthetic recorder field',
    value: 'before',
  });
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

test("fields that reappear already answered (a step shown again) are never counted as the agent's edits", () => {
  const h = recorderHarness();
  const existing = makeInput({ id: 'existing', ariaLabel: 'Existing question', value: 'before' });
  h.document.body.append(existing);
  h.context.__raterRecorder.rebaseline();
  h.trusted(existing);
  // The agent clicks Prev: the earlier step comes back with its saved answers, and they edit one field.
  h.document.body.append(
    makeInput({ id: 'restored', ariaLabel: 'Restored question', value: 'saved answer' }),
  );
  existing.value = 'after';
  h.tick();
  const changes = h.sent.filter((m) => m.event === 'field_changes').flatMap((m) => m.changes);
  assert.equal(
    changes.find((c) => c.key === 'existing')?.agent,
    true,
    "a real edit is still the agent's",
  );
  assert.equal(
    changes.find((c) => c.key === 'restored')?.agent,
    false,
    'reappearing with a value is the page',
  );
});

test("a fill reports each combo's choices under the key the recorder gives its changes", async () => {
  const h = harness({ ext: true, search: '?pageName=AddVehicle' });
  // ExtJS combos as Duck Creek draws them: the input in a trigger wrap with an arrow trigger.
  const combo = (
    /** @type {string} */ question,
    /** @type {string} */ caption,
    /** @type {string[]} */ labels,
  ) => {
    const id = `f_c${'A'.repeat(32)}${question}_1_1`;
    const input = makeInput({ id, ariaLabel: caption });
    const cmp = extCmp(id, input, { caption });
    const records = labels.map((label) => ({ get: () => label }));
    Object.assign(cmp, {
      displayField: 'label',
      valueField: 'label',
      store: { getRange: () => records },
    });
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
  assert.deepEqual(
    JSON.parse(JSON.stringify(report.choices)),
    [[key, ['Transit 150', 'Transit 350']]],
    'combos only, without agency staff lists',
  );

  const recorder = recorderHarness(h.document, { adapter: 'progressive' });
  const choices = new Map(report.choices.map(([k, options]) => [k, new Set(options)]));
  const logged = () => {
    const change = recorder.sent
      .filter((m) => m.event === 'field_changes')
      .flatMap((m) => m.changes)
      .at(-1);
    assert.equal(change.key, key);
    assert.equal(change.combo, true);
    return fieldChangeEvent(change, {
      record: { vehicles: [{ model: 'Transit 350' }] },
      filled: new Map(),
      redact: redactor([]),
      choices,
    });
  };
  recorder.trusted(model);
  model.value = 'Trans';
  recorder.tick();
  const typed = logged();
  assert.deepEqual(
    [typed.kind, typed.change, 'to' in typed],
    ['text', 'entered', false],
    'a search is not logged',
  );
  recorder.trusted(model);
  model.value = 'Transit 350';
  recorder.tick();
  const picked = logged();
  assert.deepEqual(
    [picked.kind, picked.from, picked.to],
    ['text', undefined, undefined],
    'the typed search on the other side still is not',
  );
  assert.deepEqual(picked.matchesIntake, ['vehicles[0].model']);
  recorder.trusted(model);
  model.value = 'Transit 150';
  recorder.tick();
  const repicked = logged();
  assert.deepEqual(
    [repicked.kind, repicked.from, repicked.to],
    ['select', 'Transit 350', 'Transit 150'],
  );
});

test("a recorder in the kit's world names the unit form an agent change was made on, before any fill has read it", async () => {
  const h = harness({ adapter: 'geico', pathname: '/quote' });
  geicoBar(h, 'Vehicles');
  const a = geicoVehicleForm(h, 85493);
  await h.kit.fill([...vehicleFormPlan(0), TRAILER_YEAR], {
    maxRounds: 6,
    units: geicoUnits(0, {}),
  });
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
  h.document.body.append(
    last,
    geicoBox('GiveSocialSecurityNumber', 61004, 'Business Owner Social Security Number'),
  );
  recorder.tick();
  recorder.trusted(last);
  last.value = 'Lane';
  recorder.tick();
  message = lastChange();
  assert.deepEqual(plain([message.changes.map((c) => c.key), message.forms]), [
    ['ref:GiveLastName'],
    [],
  ]);
});
