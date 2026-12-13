// @ts-check
import vm from 'node:vm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { kitCode } from '../../scripts/lib/kit.mjs';
import '../../src/content/field-key.js';
import { findButton } from '../../src/kit/actions.js';
import { actionSteps } from '../../src/plan/actions.js';

/** @import { FillOptions, FillReport, RaterKit, ActiveUnits, ClientRecord } from '../../types.js' */
/** @typedef {Omit<RaterKit, 'fill'> & {
 *   fill: (plan: object[], options?: FillOptions) => Promise<FillReport>,
 *   dispose?: () => void
 * }} Kit */

const code = await kitCode();
const field = {
  id: 'sample',
  path: 'demo.sample',
  kind: 'text',
  selector: '#sample',
  value: 'demo',
};
const hiddenPlan = [{ ...field, hidden: true }];
const advance = { text: '^Continue$', pages: [location.pathname] };

/** @returns {Kit} */
function inject() {
  vm.runInThisContext(code);
  return globalThis.__raterKit;
}

/** @param {Element} el */
function show(el) {
  Object.defineProperty(el, 'getClientRects', { value: () => [new DOMRect(0, 0, 100, 20)] });
}

/** @param {Promise<FillReport>} fill */
async function complete(fill) {
  await vi.advanceTimersByTimeAsync(16000);
  return fill;
}

/** @type {Set<() => void>} */
const listeners = new Set();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('__raterAdapter', {
    shared: {
      step: () => 'Example',
      onRequest: /** @param {() => void} fn */ (fn) => listeners.add(fn),
      offRequest: /** @param {() => void} fn */ (fn) => listeners.delete(fn),
    },
  });
  document.body.innerHTML = '<input id="sample" aria-label="Example">';
});

afterEach(() => {
  /** @type {Kit} */ (globalThis.__raterKit)?.dispose?.();
  delete globalThis.__raterKit;
  document.body.replaceChildren();
  listeners.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('a takeover owns its own trace, timeline and tally, including the first wait', async () => {
  const kit = inject();
  /** @type {Array<{what: string, on?: boolean, ended?: string}>} */
  const events = [];
  /** @param {CustomEvent<string>} event */
  const record = (event) => events.push(JSON.parse(event.detail));
  document.addEventListener('rater-trace', record);
  try {
    const first = kit.fill([], { run: 'first' });
    const second = kit.fill([], { trace: true, run: 'second' });
    const next = await complete(second);
    const prior = await first;
    expect(prior.halted).toBe(true);
    expect(prior.waits?.start?.n).toBe(1);
    expect(next.waits?.start?.n).toBe(1);
    expect(next.halted).toBe(false);
    expect(events.filter((e) => e.what === 'run').map((e) => e.on)).toEqual([true, false]);
    expect(events.filter((e) => e.what === 'wait').map((e) => e.ended)).toEqual(['quiet']);
    expect(kit.timeline().map((e) => e.what)).toEqual(['run', 'wait', 'run']);
  } finally {
    document.removeEventListener('rater-trace', record);
  }
});

test.each([
  ['wrong page', { expectPage: '/different' }],
  ['stop page', { stopPages: [location.pathname] }],
  ['stop step', { stopSteps: ['Example'] }],
  ['stopped during start', { run: 'stop' }],
  ['deadline during start', { budgetMs: 20 }],
])('%s releases request callbacks and hidden field access', async (_, options) => {
  const kit = inject();
  const fill = kit.fill(hiddenPlan, options);
  if ('run' in options) kit.stop(options.run);
  const report = await complete(fill);
  expect(report.halted || report.pageMoved != null).toBe(true);
  expect(kit.progress()).toBeNull();
  expect.soft(listeners.size).toBe(0);
  expect(kit.readBack([{ key: 'sample' }])).toEqual([]);
  vi.stubGlobal('__raterAdapter', { shared: { step: () => 'Different step' } });
  expect(await kit.answer([{ key: 'sample', value: 'unsafe' }])).toMatchObject([
    { ok: false, code: 'field.missing' },
  ]);
});

test.each(['page', 'busy', 'step'])(
  'an exception in %s releases the entire cursor',
  async (hook) => {
    const kit = inject();
    const original = globalThis.__raterAdapter.shared;
    vi.stubGlobal('__raterAdapter', {
      shared: {
        ...original,
        [hook]: () => {
          throw new Error('synthetic page failure');
        },
      },
    });
    const rejected = expect(kit.fill(hiddenPlan)).rejects.toThrow('synthetic page failure');
    await vi.advanceTimersByTimeAsync(500);
    await rejected;
    vi.stubGlobal('__raterAdapter', { shared: original });
    expect.soft(kit.progress()).toBeNull();
    expect.soft(listeners.size).toBe(0);
    expect.soft(kit.readBack([{ key: 'sample' }])).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  },
);

test('an adapter swap during a fill unsubscribes from the adapter that registered', async () => {
  const kit = inject();
  const fill = kit.fill([]);
  expect(listeners.size).toBe(1);
  vi.stubGlobal('__raterAdapter', { shared: {} });
  await complete(fill);
  expect(listeners.size).toBe(0);
});

test('a request hook that subscribes and then throws releases the registered callback', async () => {
  const kit = inject();
  vi.stubGlobal('__raterAdapter', {
    shared: {
      ...globalThis.__raterAdapter.shared,
      /** @param {() => void} fn */
      onRequest(fn) {
        listeners.add(fn);
        throw new Error('registration failed');
      },
    },
  });
  await expect(kit.fill(hiddenPlan)).rejects.toThrow('registration failed');
  expect(kit.progress()).toBeNull();
  expect(listeners.size).toBe(0);
  expect(kit.readBack([{ key: 'sample' }])).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

function trackObservers() {
  const observers = new Set();
  class Observer {
    observe() {
      observers.add(this);
    }
    disconnect() {
      observers.delete(this);
    }
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal('MutationObserver', Observer);
  vi.stubGlobal('PerformanceObserver', Observer);
  return observers;
}

test('a retired idle build disconnects both long-lived observers and rejects stale writes', async () => {
  const observers = trackObservers();
  const old = inject();
  await complete(old.fill([]));
  expect(observers.size).toBe(2);
  old.build = 'previous';
  inject();
  expect(observers.size).toBe(0);
  show(document.querySelector('input'));
  expect(await old.answer([{ key: 'sample', value: 'stale' }])).toMatchObject([
    { ok: false, code: 'page.changed' },
  ]);
  expect((await old.fill([field])).halted).toBe(true);
  expect(document.querySelector('input').value).toBe('');
  expect(observers.size).toBe(0);
});

test('same build is reused, a replacement stops active and queued work and retires watchers', async () => {
  const observers = trackObservers();
  const added = vi.spyOn(document, 'addEventListener');
  const removed = vi.spyOn(document, 'removeEventListener');
  const old = inject();
  expect(inject()).toBe(old);
  const active = old.fill(hiddenPlan, { run: 'active' });
  expect(observers.size).toBe(2);
  const queued = old.fill(hiddenPlan, { run: 'queued' });
  old.answerEdits('begin', 'demo-session');
  old.build = 'previous';
  const current = inject();
  expect(current).not.toBe(old);
  await vi.advanceTimersByTimeAsync(1500);
  expect((await active).halted).toBe(true);
  expect.soft((await queued).halted).toBe(true);
  expect.soft(document.querySelector('input').value).toBe('');
  expect.soft(observers.size).toBe(0);
  expect.soft(old.answerEdits('read', 'demo-session')).toBeNull();
  const stillListening = added.mock.calls.filter(
    ([name, callback]) =>
      name === 'keydown' &&
      !removed.mock.calls.some(([type, fn]) => type === name && fn === callback),
  );
  expect.soft(stillListening).toHaveLength(1);
  expect((await complete(current.fill(hiddenPlan))).halted).toBe(false);
  expect(document.querySelector('input').value).toBe('demo');
});

test('a new build stops an active fill even without a pending takeover', async () => {
  const old = inject();
  const pending = old.fill(hiddenPlan);
  old.build = 'previous';
  inject();
  expect((await complete(pending)).halted).toBe(true);
  expect(document.querySelector('input').value).toBe('');
});

test('a replacement also stops a legacy kit without a disposal hook', () => {
  const stop = vi.fn();
  vi.stubGlobal('__raterKit', { build: 'legacy', version: 99, stop });
  inject();
  expect(stop).toHaveBeenCalledOnce();
});

test('expiring while checking the Continue target reports exactly one blocker and never clicks', async () => {
  document.body.innerHTML = '<button>Continue</button>';
  const button = document.querySelector('button');
  show(button);
  const click = vi.spyOn(button, 'click');
  const end = Date.now() + 300000;
  button.getBoundingClientRect = () => {
    vi.setSystemTime(end);
    return new DOMRect();
  };
  const report = await complete(inject().fill([], { advance }));
  expect(click).not.toHaveBeenCalled();
  expect(report.outOfTime).toBe(true);
  expect(report.reason).toContain('5 minutes');
  expect(report.blockers).toEqual([report.reason]);
});

test('a unique helper counts a shadow host and its one button once, and rejects distinct matches', () => {
  document.body.innerHTML = '<demo-button role="button">Lookup</demo-button>';
  const host = document.body.firstElementChild;
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<button>Lookup</button>';
  show(host);
  show(shadow.firstElementChild);
  const step = { text: '^Lookup$', unique: true };
  expect(findButton(step)).toBe(host);
  const other = document.createElement('button');
  other.textContent = 'Lookup';
  show(other);
  shadow.append(other);
  expect(findButton(step)).toBeNull();
  document.body.append(other);
  expect(findButton(step)).toBeNull();
  other.remove();
  host.setAttribute('aria-disabled', 'true');
  expect(findButton(step)).toBeNull();
});

test.each(['Ready', 'Later'])(
  'afterValue diagnostics reflect the selected option (%s)',
  async (word) => {
    document.body.innerHTML = `<select id="choice"><option>${word}</option></select><button>Lookup</button>`;
    const button = document.querySelector('button');
    show(button);
    show(document.querySelector('select'));
    const click = vi.spyOn(button, 'click');
    const choice = {
      id: 'choice',
      kind: 'select',
      selector: '#choice',
      path: 'demo.choice',
      value: word,
    };
    const action = {
      id: 'lookup',
      kind: 'action',
      action: 'lookup',
      text: '^Lookup$',
      pages: [],
      unless: [],
      after: [],
      afterPages: [],
      afterActions: ['setup'],
      afterValue: [choice.path, '^Ready$'],
    };
    const report = await complete(inject().fill([choice, action]));
    expect(click).not.toHaveBeenCalled();
    const waits = [
      { action: 'setup' },
      ...(word === 'Ready' ? [] : [{ path: choice.path, set: true }]),
    ];
    expect(report.blocked).toMatchObject([{ id: 'lookup', waits }]);
    expect(report.blocked[0].why.includes('demo.choice set')).toBe(word !== 'Ready');
  },
);

test('action and unless keys use the same once-resolved unit scope, honoring explicit suffixes', () => {
  const record = { product: 'sample' };
  const active = { drivers: 2, vehicles: 1, trailers: 3 };
  const scope = vi.fn(
    /** @param {ClientRecord} client @param {ActiveUnits} units @returns {'driver' | null} */
    (client, units) => (client === record && units === active ? 'driver' : null),
  );
  const actions = [
    { id: 'add', text: 'Add', scope, unlessActions: ['skip', 'done:vehicle', 'fixed:4'] },
  ];
  const [action] = actionSteps(
    {
      id: 'demo',
      name: 'Demo',
      product: 'sample',
      hosts: [],
      rules: [],
      useGenericRules: false,
      actions,
    },
    record,
    active,
  );
  expect(scope).toHaveBeenCalledOnce();
  expect(action).toMatchObject({
    action: 'add:2',
    scope: 'driver',
    unlessActions: ['skip:2', 'done:1', 'fixed:4'],
  });
});

test('a value-dependent helper disappearing after another answer still holds Continue', async () => {
  document.body.innerHTML = `
    <select id="choice"><option>Ready</option></select>
    <input id="sample" aria-label="Example">
    <button id="lookup">Lookup</button><button id="next">Continue</button>
  `;
  document.body.querySelectorAll('input, button, select').forEach(show);
  const lookup = document.getElementById('lookup');
  const next = vi.spyOn(document.getElementById('next'), 'click');
  document.querySelector('input').addEventListener('input', () => lookup.remove());
  const action = {
    id: 'lookup',
    kind: 'action',
    action: 'lookup',
    text: '^Lookup$',
    pages: [],
    unless: [],
    immediate: true,
    after: [field.path],
    afterPages: [],
    afterActions: [],
    afterValue: ['demo.choice', '^Ready$'],
  };
  const choice = {
    id: 'choice',
    kind: 'select',
    selector: '#choice',
    path: 'demo.choice',
    value: 'Ready',
  };
  const report = await complete(inject().fill([choice, field, action], { advance }));
  expect(lookup.isConnected).toBe(false);
  expect(report.actions).toEqual([]);
  expect(report.blocked).toMatchObject([{ id: 'lookup', waits: [{ path: field.path }] }]);
  expect(next).not.toHaveBeenCalled();
});

test.each([1, 2])(
  '%i build replacement(s) wait out an in-flight Continue and honor Stop',
  async (count) => {
    document.body.innerHTML = '<button>Continue</button>';
    const button = document.querySelector('button');
    show(button);
    let busy = false;
    const clicked = vi.fn(() => {
      busy = true;
    });
    button.addEventListener('click', clicked);
    vi.stubGlobal('__raterAdapter', { shared: { serverBacked: () => true, busy: () => busy } });
    const old = inject();
    const pending = old.fill([], { advance });
    await vi.advanceTimersByTimeAsync(800);
    expect(clicked).toHaveBeenCalledOnce();
    let current = old;
    for (let i = 0; i < count; i++) {
      current.build = 'previous';
      current = inject();
    }
    const replacement = current.fill([], { advance, run: 'new' });
    await vi.advanceTimersByTimeAsync(500);
    expect(old.progress()).not.toBeNull();
    expect(current.progress()).toBeNull();
    current.stopRun('new');
    busy = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).halted).toBe(true);
    expect((await replacement).halted).toBe(true);
    expect(clicked).toHaveBeenCalledOnce();
  },
);

test('a normal bridge press leaves no late-press listener after a build change', async () => {
  document.body.innerHTML = '<button>Lookup</button>';
  const button = document.querySelector('button');
  show(button);
  button.addEventListener('rater-press', (event) => event.preventDefault());
  const added = vi.spyOn(button, 'addEventListener');
  const removed = vi.spyOn(button, 'removeEventListener');
  const action = {
    id: 'lookup',
    kind: 'action',
    action: 'lookup',
    text: '^Lookup$',
    pages: [],
    unless: [],
    after: [],
    afterPages: [],
    afterActions: [],
    keepAnswers: true,
  };
  const old = inject();
  const pending = old.fill([action]);
  await vi.advanceTimersByTimeAsync(420);
  const late = added.mock.calls.find(([name]) => name === 'rater-pressed-late');
  expect(late).toBeDefined();
  button.dispatchEvent(new CustomEvent('rater-pressed'));
  old.build = 'previous';
  inject();
  await complete(pending);
  expect(removed.mock.calls.some(([name, fn]) => name === late[0] && fn === late[1])).toBe(true);
});
