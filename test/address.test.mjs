// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { streetLine, streetParts, unitParts, zip5 } from '../src/shared/address.js';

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

test('streetLine formats autocomplete line without trailing unit and with 5-digit ZIP', () => {
  assert.equal(
    streetLine({ garaging: { street: '100 Example St Apt 204', unit: null, city: 'Knoxville', state: 'TN', zip: '37901-1234' } }),
    '100 Example St, Knoxville, TN 37901',
  );
  assert.equal(streetLine({ garaging: { street: null, city: 'Knoxville', state: 'TN', zip: '37901' } }), null);
});
