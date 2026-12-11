import test from 'node:test';
import assert from 'node:assert/strict';
import { panelStore, storeState } from '../sidepanel/panel/state-store.js';

/** @import { PanelState } from '../types.js' */

// These tests use made-up fields (missing, pending, rows, seen) that PanelState rightly doesn't declare.
/** @type {(initial: Record<string, any>) => PanelState & Record<string, any>} */
const storeAny = storeState;

// The panel's `state` (core.js) is a view of the store: the older code reads and assigns it as a
// plain object, and the React views subscribe to the store (React PR 2, 2026-10-31).
test('state reads and assigns the store as a plain object does', () => {
  const reports = new Map();
  const state = storeAny({ filter: 'all', tab: null, reports, active: { drivers: 0 } });
  assert.equal(state.filter, 'all');
  state.filter = 'needs';
  assert.equal(panelStore.getState().filter, 'needs', 'an assignment is the store\'s');
  panelStore.setState({ filter: 'done' });
  assert.equal(state.filter, 'done', 'and the store\'s value is what state reads');
  assert.equal(state.reports, reports, 'the same Map, not a copy');
  Object.assign(state, { tab: { id: 3 }, view: 'page' });
  assert.deepEqual([state.tab, state.view], [{ id: 3 }, 'page']);
  assert.ok('view' in state && !('missing' in state));
  assert.deepEqual(Object.keys(state), ['filter', 'tab', 'reports', 'active', 'view']);
  assert.deepEqual({ ...state.active }, { drivers: 0 });
  delete state.view;
  assert.ok(!('view' in state) && !('view' in panelStore.getState()));
  assert.equal(state.missing, undefined);
  // Review of #243: assigning undefined to a field that isn't there makes it, as on a plain object.
  state.pending = undefined;
  assert.ok('pending' in state && Object.keys(state).includes('pending'));
});

test('an assignment tells the store\'s subscribers once; the same value and a change in place tell no one', () => {
  const state = storeAny({ filter: 'all', rows: [], seen: new Set() });
  const told = [];
  const unsubscribe = panelStore.subscribe((now, before) => told.push([before.filter, now.filter]));
  state.filter = 'needs';
  state.filter = 'needs';
  state.rows.push('answer');
  state.seen.add('key');
  unsubscribe();
  assert.deepEqual(told, [['all', 'needs']]);
  assert.deepEqual(state.rows, ['answer'], 'the change in place is still made');
});

// The panel's `state` is typed as the PanelState types.js declares (report 04, idea 2): a field it
// doesn't declare, or a value of another kind, is an error `npm run typecheck` reports. Were
// storeState to return `any` again, these directives would be unused, which fails the typecheck too.
test('state is typed as PanelState, and a field PanelState doesn\'t declare is a type error', () => {
  const state = storeState({ quoteMove: null });
  // @ts-expect-error -- a misspelled field: PanelState has quoteMove
  state.quoteMov = 3;
  // @ts-expect-error -- pagePending is a { tabId, page } or null, never a page's name
  state.pagePending = 'Vehicles';
  assert.deepEqual([state.quoteMove, Object.keys(state)], [null, ['quoteMove', 'quoteMov', 'pagePending']]);
});
