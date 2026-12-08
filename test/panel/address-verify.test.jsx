// @ts-check
import { expect, test, vi } from 'vitest';
import { applyVerifiedAddress, verifyIntakeAddress } from '../../sidepanel/panel/intake.js';

const confirmed = () => ({
  status: /** @type {const} */ ('confirmed'),
  standardized: { street: '100 MAIN ST', unit: null, city: 'FORT WORTH', state: 'TX', zip: '76102' },
  changed: { houseNumber: false, streetName: false },
});

test('applyVerifiedAddress retires parse warnings in place without shifting done indices', () => {
  const intake = {
    intakeId: 'i-1',
    record: { garaging: { street: '100 Main St Fort', unit: null, city: 'Worth', state: 'TX', zip: '76102' } },
    intakeRecord: { garaging: { street: '100 Main St Fort', unit: null, city: 'Worth', state: 'TX', zip: '76102' } },
    warnings: [
      { code: 'dob.missing', path: 'drivers[0].dob', level: 'check', msg: 'Missing DOB' },
      { code: 'address.no-commas', path: 'garaging.city', level: 'check', msg: 'Split an address with no commas' },
      { code: 'vin.invalid', path: 'vehicles[0].vin', level: 'check', msg: 'Bad VIN' },
    ],
    done: [0, 2],
    agentEdited: [],
  };

  expect(applyVerifiedAddress(intake, confirmed())).toBe(true);
  expect(intake.record.garaging).toEqual({ street: '100 MAIN ST', unit: null, city: 'FORT WORTH', state: 'TX', zip: '76102' });
  // Raw intakeRecord stays intact for Restore.
  expect(intake.intakeRecord.garaging.city).toBe('Worth');
  // Warning count and done indices stay intact.
  expect(intake.warnings).toHaveLength(3);
  expect(intake.warnings[1].level).toBe('info');
  expect(intake.warnings[1].msg).toMatch(/^Resolved by USPS standardization:/);
  expect(intake.done).toEqual([0, 2]);
});

test('applyVerifiedAddress never overwrites when agent edited garaging.* and surfaces address.verify checks safely', () => {
  const edited = {
    intakeId: 'i-2',
    record: { garaging: { street: '100 Main St', unit: null, city: 'Fort Worth', state: 'TX', zip: '76102' } },
    warnings: [],
    done: [],
    agentEdited: ['garaging.city'],
  };
  expect(applyVerifiedAddress(edited, confirmed())).toBe(false);
  expect(edited.record.garaging.city).toBe('Fort Worth');

  const unedited = {
    intakeId: 'i-3',
    record: { garaging: { street: '100 Main St', unit: null, city: 'Fort Worth', state: 'TX', zip: '76102' } },
    warnings: [],
    done: [],
    agentEdited: [],
  };
  expect(applyVerifiedAddress(unedited, {
    status: 'missing_unit',
    standardized: { street: '100 MAIN ST', unit: null, city: 'FORT WORTH', state: 'TX', zip: '76102' },
    changed: { houseNumber: false, streetName: false },
  })).toBe(true);
  expect(unedited.record.garaging.street).toBe('100 Main St');
  expect(unedited.warnings).toHaveLength(1);
  expect(unedited.warnings[0]).toMatchObject({ code: 'address.verify', level: 'check' });

  for (const code of ['address.no-city', 'address.no-zip', 'address.unparsed', 'address.city-state-joined']) {
    const missing = {
      intakeId: `i-${code}`,
      record: { garaging: { street: '100 Main St Fort', unit: null, city: 'Worth', state: 'TX', zip: '76102' } },
      warnings: [{ code, path: 'garaging.city', level: 'check', msg: 'Needs review' }],
      done: [],
      agentEdited: [],
    };
    const outcome = applyVerifiedAddress(missing, confirmed());
    expect(outcome).toBe(true);
    expect(missing.warnings[0]).toMatchObject({ code, level: 'check', msg: 'Needs review' });
  }
});

test('verifyIntakeAddress guards against stale intakes and silent server fallbacks', async () => {
  const intake = {
    intakeId: 'i-active',
    record: { garaging: { street: '100 Main St Fort', unit: null, city: 'Worth', state: 'TX', zip: '76102' } },
    warnings: [{ code: 'address.no-commas', path: 'garaging.city', level: 'check', msg: 'Split' }],
    done: [],
    agentEdited: [],
  };
  const persist = vi.fn(async () => {});
  const redraw = vi.fn();
  const syncTab = vi.fn();

  // Stale intake (another PDF loaded before response returned)
  const stale = await verifyIntakeAddress(intake, '100 Main St Fort Worth TX 76102', {
    serverConfig: async () => ({ serverUrl: 'https://srv.test', serverToken: 'tok' }),
    verify: async () => confirmed(),
    getIntake: () => ({ intakeId: 'i-newer' }),
    persist,
    redraw,
    syncTab,
  });
  expect(stale).toBe(false);
  expect(persist).not.toHaveBeenCalled();

  // Silent fallback (null from verify)
  const fallback = await verifyIntakeAddress(intake, '100 Main St Fort Worth TX 76102', {
    serverConfig: async () => ({ serverUrl: 'https://srv.test', serverToken: 'tok' }),
    verify: async () => null,
    getIntake: () => intake,
    persist,
    redraw,
    syncTab,
  });
  expect(fallback).toBe(false);
  expect(persist).not.toHaveBeenCalled();

  // Active intake updates and persists + redraws + syncs tab
  const applied = await verifyIntakeAddress(intake, '100 Main St Fort Worth TX 76102', {
    serverConfig: async () => ({ serverUrl: 'https://srv.test', serverToken: 'tok' }),
    verify: async () => confirmed(),
    getIntake: () => intake,
    persist,
    redraw,
    syncTab,
  });
  expect(applied).toBe(true);
  expect(persist).toHaveBeenCalledTimes(1);
  expect(redraw).toHaveBeenCalledTimes(1);
  expect(syncTab).toHaveBeenCalledTimes(1);
});
