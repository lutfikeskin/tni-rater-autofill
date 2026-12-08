// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeStandardizedAddress, streetLine, streetMatchTokens, streetParts, streetWithUnit, unitParts, zip5, zipNote, zipValue } from '../src/shared/address.js';

test('zip5 extracts 5-digit ZIP and normalizes ZIP+4', () => {
  assert.equal(zip5({ garaging: { zip: '37901' } }), '37901');
  assert.equal(zip5({ garaging: { zip: '37901-1234' } }), '37901');
  assert.equal(zip5({ garaging: { zip: '379011234' } }), '37901');
  assert.equal(zip5({ garaging: { zip: ' 07001 ' } }), '07001');
  assert.equal(zip5({ garaging: { zip: 'ABCDE' } }), null);
  assert.equal(zip5({ garaging: { zip: null } }), null);
  assert.equal(zip5(null), null);
});

test('streetParts strips trailing units only when garaging.unit is blank', () => {
  assert.deepEqual(streetParts({ garaging: { street: '100 Example St Apt 204', unit: null } }), {
    street: '100 Example St',
    unit: 'Apt 204',
  });
  assert.deepEqual(streetParts({ garaging: { street: '100 Example St, Suite 12', unit: '' } }), {
    street: '100 Example St',
    unit: 'Suite 12',
  });
  assert.deepEqual(streetParts({ garaging: { street: '100 Example St Apt 204', unit: 'Unit 9' } }), {
    street: '100 Example St Apt 204',
    unit: 'Unit 9',
  });
  // Streets named like a unit stay whole.
  assert.deepEqual(streetParts({ garaging: { street: '1 Unit Rd', unit: null } }), {
    street: '1 Unit Rd',
    unit: '',
  });
});

test('unitParts strips unit prefixes into type and bare number', () => {
  assert.deepEqual(unitParts({ garaging: { unit: 'Apt 204' } }), { word: 'Apt', type: 'Apartment', number: '204' });
  assert.deepEqual(unitParts({ garaging: { unit: 'Unit 12' } }), { word: 'Unit', type: 'Unit', number: '12' });
  assert.deepEqual(unitParts({ garaging: { unit: 'Suite 100' } }), { word: 'Suite', type: 'Suite', number: '100' });
  assert.deepEqual(unitParts({ garaging: { unit: '#4B' } }), { word: null, type: null, number: '4B' });
  assert.deepEqual(unitParts({ garaging: { unit: 'Apt A' } }), { word: 'Apt', type: 'Apartment', number: 'A' });
  assert.deepEqual(unitParts({ garaging: { unit: 'Penthouse' } }), { word: null, type: null, number: null });
});

test('streetLine formats autocomplete line without trailing unit by default, or with unit when includeUnit is true', () => {
  assert.equal(
    streetLine({ garaging: { street: '100 Example St Apt 204', unit: null, city: 'Knoxville', state: 'TN', zip: '37901-1234' } }),
    '100 Example St, Knoxville, TN 37901',
  );
  assert.equal(
    streetLine({ garaging: { street: '100 Example St', unit: 'Apt 204', city: 'Knoxville', state: 'TN', zip: '37901-1234' } }, { includeUnit: true }),
    '100 Example St Apt 204, Knoxville, TN 37901',
  );
  // ActiveUnits passed as second arg by plan.js leaves includeUnit false.
  assert.equal(
    streetLine({ garaging: { street: '100 Example St', unit: 'Apt 204', city: 'Knoxville', state: 'TN', zip: '37901' } }, /** @type {any} */ ({ vehicles: 0 })),
    '100 Example St, Knoxville, TN 37901',
  );
  assert.equal(streetLine({ garaging: { street: null, city: 'Knoxville', state: 'TN', zip: '37901' } }), null);
});

test('zipValue, zipNote, streetWithUnit, and streetMatchTokens share canonical address parsing', () => {
  assert.equal(zipValue({ garaging: { zip: '37901-1234' } }), '37901');
  assert.equal(zipValue({ garaging: { zip: 'ABCDE' } }), 'ABCDE');
  assert.equal(zipValue({ garaging: { zip: ' ' } }), null);
  assert.equal(zipNote({ garaging: { zip: '37901-1234' } }), null);
  assert.equal(zipNote({ garaging: { zip: 'ABCDE' } }), "The intake's ZIP \"ABCDE\" isn't a 5-digit ZIP: enter it yourself.");
  assert.equal(streetWithUnit({ garaging: { street: '100 Example St', unit: 'Apt 204' } }), '100 Example St Apt 204');
  assert.equal(streetWithUnit({ garaging: { street: '100 Example St Apt 204', unit: null } }), '100 Example St Apt 204');
  assert.equal(streetWithUnit({ garaging: { street: null, unit: null } }), null);
  assert.deepEqual(streetMatchTokens({ garaging: { street: '4521 N. Ocean Blvd', zip: '68000' } }), ['4521', 'Ocean', '68000']);
  assert.deepEqual(streetMatchTokens({ garaging: { street: '100 Avenue of the Americas Suite 5', zip: '68000-1234' } }), ['100', 'of', 'the', 'Americas', '68000']);
  assert.deepEqual(streetMatchTokens({ garaging: { street: '100 Oak Ridge Rd Apt 2', zip: '68000' } }), ['100', 'Oak', 'Ridge', '68000']);
  assert.deepEqual(streetMatchTokens({ garaging: { street: '100 Deer Run', zip: '68000' } }), ['100', 'Deer', 'Run', '68000']);
  assert.deepEqual(streetMatchTokens({ garaging: { street: '100 Route 9', zip: '68000' } }), ['100', 'Route', '9', '68000']);
  assert.deepEqual(streetMatchTokens({ garaging: { street: '100 Main St #4B North', zip: '68000' } }), ['100', 'Main', '68000']);
  assert.equal(streetMatchTokens({ garaging: { street: '12 N St', zip: '68000' } }), null);
});

test('mergeStandardizedAddress auto-applies safe canonicalization and flags changes/DPV issues as checks', () => {
  const std = (over = {}) => ({
    status: /** @type {const} */ ('confirmed'),
    standardized: { street: '100 MAIN ST', unit: null, city: 'FORT WORTH', state: 'TX', zip: '76102', ...over.standardized },
    changed: { houseNumber: false, streetName: false, ...over.changed },
  });

  // 1. Comma-less unparsed split gets standardized cleanly and retires parse warnings.
  const applySplit = mergeStandardizedAddress(
    { street: '100 Main St Fort', unit: null, city: 'Worth', state: 'TX', zip: '76102' },
    std(),
    { hasParseWarning: true },
  );
  assert.equal(applySplit.action, 'apply');
  if (applySplit.action === 'apply') {
    assert.deepEqual(applySplit.garaging, { street: '100 MAIN ST', unit: null, city: 'FORT WORTH', state: 'TX', zip: '76102' });
    assert.equal(applySplit.changed, true);
  }

  // 2. Preserves client's unit when API returns confirmed without unit.
  const keepUnit = mergeStandardizedAddress(
    { street: '100 Main St Apt 204', unit: null, city: 'Fort Worth', state: 'TX', zip: '76102' },
    std(),
  );
  assert.equal(keepUnit.action, 'apply');
  if (keepUnit.action === 'apply') assert.equal(keepUnit.garaging.unit, 'Apt 204');

  // 3. Identical values without parse warning -> noop; with parse warning -> apply (to retire warning).
  assert.equal(
    mergeStandardizedAddress({ street: '100 MAIN ST', unit: null, city: 'FORT WORTH', state: 'TX', zip: '76102' }, std()).action,
    'noop',
  );
  const retireOnly = mergeStandardizedAddress(
    { street: '100 MAIN ST', unit: null, city: 'FORT WORTH', state: 'TX', zip: '76102' },
    std(),
    { hasParseWarning: true },
  );
  assert.equal(retireOnly.action, 'apply');
  if (retireOnly.action === 'apply') assert.equal(retireOnly.changed, false);

  // 4. Missing unit, unconfirmed unit, undeliverable, partial -> check (never overwrite).
  for (const status of /** @type {const} */ (['missing_unit', 'unconfirmed_unit', 'undeliverable', 'partial'])) {
    const res = mergeStandardizedAddress({ street: '100 Main St', unit: null, city: 'Fort Worth', state: 'TX', zip: '76102' }, { ...std(), status });
    assert.equal(res.action, 'check', status);
    if (res.action === 'check') assert.equal(res.check.code, 'address.verify');
  }

  // 5. Changed house number or street name -> check (never silently overwrite).
  assert.equal(
    mergeStandardizedAddress({ street: '100 Main St', unit: null, city: 'Fort Worth', state: 'TX', zip: '76102' }, std({ changed: { houseNumber: true } })).action,
    'check',
  );
  assert.equal(
    mergeStandardizedAddress({ street: '100 Main St', unit: null, city: 'Fort Worth', state: 'TX', zip: '76102' }, std({ changed: { streetName: true } })).action,
    'check',
  );
  assert.equal(
    mergeStandardizedAddress({ street: '102 Main St', unit: null, city: 'Fort Worth', state: 'TX', zip: '76102' }, std()).action,
    'check',
  );
  assert.equal(
    mergeStandardizedAddress({ street: '100 Elm St', unit: null, city: 'Fort Worth', state: 'TX', zip: '76102' }, std()).action,
    'check',
  );
  // Changed street name is never bypassed when hasParseWarning is set
  assert.equal(
    mergeStandardizedAddress({ street: '100 Elm St Fort', unit: null, city: 'Worth', state: 'TX', zip: '76102' }, std(), { hasParseWarning: true }).action,
    'check',
  );

  // 6. Missing city or missing ZIP on intake -> check (never silently fill missing client facts).
  assert.equal(
    mergeStandardizedAddress({ street: '100 Main St', unit: null, city: null, state: 'TX', zip: '76102' }, std(), { hasParseWarning: true }).action,
    'check',
  );
  assert.equal(
    mergeStandardizedAddress({ street: '100 Main St', unit: null, city: 'Fort Worth', state: 'TX', zip: null }, std(), { hasParseWarning: true }).action,
    'check',
  );

  // 7. Differing unit -> check on garaging.unit; equivalent unit formatting -> apply.
  const unitDiff = mergeStandardizedAddress(
    { street: '100 Main St', unit: 'Apt 4', city: 'Fort Worth', state: 'TX', zip: '76102' },
    std({ standardized: { unit: 'APT 4B' } }),
  );
  assert.equal(unitDiff.action, 'check');
  if (unitDiff.action === 'check') assert.equal(unitDiff.check.path, 'garaging.unit');

  for (const [curUnit, stdUnit, expectedAction] of [['Apt 4', 'APT 4', 'noop'], ['Suite 200', 'STE 200', 'apply'], ['# 4', 'UNIT 4', 'apply']]) {
    const unitSame = mergeStandardizedAddress(
      { street: '100 Main St', unit: curUnit, city: 'Fort Worth', state: 'TX', zip: '76102' },
      std({ standardized: { unit: stdUnit } }),
    );
    assert.equal(unitSame.action, expectedAction, `${curUnit} vs ${stdUnit}`);
  }
});
