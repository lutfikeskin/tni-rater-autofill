import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { progressive } from '../src/carriers/progressive.js';
import { progressivePa } from '../src/carriers/progressive-pa.js';

// scope.js without its imports (core.js is the panel's whole state), run with an empty one.
const source = fs.readFileSync(new URL('../sidepanel/panel/scope.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export \{[^}]*\};?$/m, '');
const context = vm.createContext({ state: { active: {}, tabSteps: new Map() } });
vm.runInContext(source, context);
const { editScope, pageEditScope, fillSkip } = context;

const active = { vehicles: 0, drivers: 0, trailers: 0 };
const scope = (page, carrier = progressive, a = active) => editScope(page, carrier, undefined, { active: a, shown: null });
const KEY = 'AccountInput.PGRInsuredIndicator';

// W53-02: an agent's answer on Business Owner Info was overwritten 45 s later by the fill on the
// business type popup (BECAPopup), a page of its own over the same form.
test('an agent edit on Business Owner Info protects the answer on the popup, and the reverse', () => {
  const agentKeys = new Map([[scope('BusinessOwnerInfo'), new Set([KEY])]]);
  assert.equal(scope('BECAPopup'), scope('BusinessOwnerInfo'));
  assert.deepEqual([...fillSkip(agentKeys, scope('BECAPopup'), 'BECAPopup', progressive)], [KEY]);
  const fromPopup = new Map([[scope('BECAPopup'), new Set([KEY])]]);
  assert.deepEqual([...fillSkip(fromPopup, scope('BusinessOwnerInfo'), 'BusinessOwnerInfo', progressive)], [KEY]);
});

test('Add Vehicle and Most Common Vehicles share a vehicle\'s edits, per vehicle', () => {
  assert.equal(scope('MostCommonVehicles'), scope('AddVehicle'));
  assert.equal(scope('AddVehicle'), 'AddVehicle|v0');
  assert.notEqual(scope('MostCommonVehicles', progressive, { ...active, vehicles: 1 }), scope('AddVehicle'), 'the next vehicle starts unprotected');
});

test('the same key elsewhere is not protected: other pages, NoHit, other carriers', () => {
  const agentKeys = new Map([[scope('BusinessOwnerInfo'), new Set([KEY])]]);
  for (const page of ['NoHit', 'CoveragesRates', 'AddDriver', 'AddVehicle', 'MoreAboutBusiness']) {
    assert.deepEqual([...fillSkip(agentKeys, scope(page), page, progressive)], [], page);
  }
  assert.equal(scope('BECAPopup', progressivePa), 'BECAPopup', 'a carrier that declares no group keeps its pages apart');
  assert.equal(scope('BECAPopup', { ...progressive, sharedEditPages: undefined }), 'BECAPopup');
});

test('an edit on the popup does not suppress the Business Owner Info page\'s own Continue', () => {
  assert.equal(pageEditScope('BECAPopup', progressive, undefined, { active, shown: null }), 'BECAPopup');
  assert.equal(pageEditScope('BusinessOwnerInfo', progressive, undefined, { active, shown: null }), 'BusinessOwnerInfo');
});
