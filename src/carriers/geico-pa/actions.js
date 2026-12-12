// @ts-check
import { INCIDENT_NOTES, notesOf, orderedDrivers } from '../../products/personal-auto/answers.js';
import { MAX_VEHICLES, MAX_DRIVERS, VEHICLES, DRIVERS, INCIDENTS, QUOTE_SUMMARY } from './steps.js';

/** @import { CarrierAction } from '../../../types.js' */

/** @returns {CarrierAction[]} */
export function geicoPaActions() {
  return [
    // Vehicle Information: add extra vehicle columns sequentially (column 1 is row-header; vehicle k is td:nth-of-type(k+1)).
    ...Array.from({ length: MAX_VEHICLES - 1 }, (_, k) => {
      const idx = k + 1;
      const col = idx + 2;
      /** @type {CarrierAction} */
      return {
        id: `addVehicle${idx + 1}`,
        steps: [VEHICLES],
        text: '^add vehicle$',
        immediate: true,
        afterActions: idx > 1 ? [`addVehicle${idx}`] : [],
        when: (r) => (r?.vehicles?.length ?? 0) > idx,
        unlessSelector: `.ssp-grid table.table thead tr td:nth-of-type(${col})`,
        label: `Add vehicle ${idx + 1}`,
        missing: `Click "Add Vehicle" so vehicle ${idx + 1} can be filled.`,
        verify: { appears: `.ssp-grid table.table thead tr td:nth-of-type(${col})` },
      };
    }),
    // Driver Information: wait for Driver 1's Marital Status before clicking Add Driver for Driver 2,
    // because Married auto-spawns the Spouse column (td:nth-of-type(3)) without clicking Add Driver.
    // Deliberately NOT `immediate: true`: an `immediate` action whose `unlessSelector` is already
    // satisfied (revisiting a 2+ column grid) would add its `after` path (`drivers[0].maritalStatus`)
    // to `consumedPaths()` before the field loop, skipping a blank Marital Status on Driver 1.
    ...Array.from({ length: MAX_DRIVERS - 1 }, (_, k) => {
      const idx = k + 1;
      const col = idx + 2;
      /** @type {CarrierAction} */
      return {
        id: `addDriver${idx + 1}`,
        steps: [DRIVERS],
        text: '^add driver$',
        after: idx === 1 ? ['drivers[0].maritalStatus'] : [],
        afterActions: idx > 1 ? [`addDriver${idx}`] : [],
        when: (r) => orderedDrivers(r).length > idx,
        unlessSelector: `.ssp-grid table.table thead tr td:nth-of-type(${col})`,
        label: `Add driver ${idx + 1}`,
        missing: `Click "Add Driver" so driver ${idx + 1} can be filled.`,
        verify: { appears: `.ssp-grid table.table thead tr td:nth-of-type(${col})` },
      };
    }),
    // Select Drivers with Incidents: remind the agent when intake notes mention incidents/violations (D5).
    {
      id: 'incidentsReview',
      steps: [INCIDENTS],
      label: 'Review incidents',
      markable: true,
      onBlankPage: true,
      when: (r) => INCIDENT_NOTES.test(notesOf(r)),
      missing:
        'Intake notes mention an accident, ticket, violation, DUI, or suspension — review and add incidents if applicable before clicking Next.',
    },
    // Quote Summary: expand coverages once (Edit), recalculate when clear, then open Print Quote Proposal (/PrintQuote).
    {
      id: 'editCoverages',
      steps: [QUOTE_SUMMARY],
      text: '^edit$',
      immediate: true,
      once: true,
      unlessSelector: '.coverage-form-field-wrapper select',
      verify: 'revealed',
      label: 'Edit coverages',
    },
    {
      id: 'recalculate',
      steps: [QUOTE_SUMMARY],
      text: '^recalculate$',
      within: 'gds-sticky-bar',
      whenClear: true,
      once: true,
      needsRecalculation: true,
      quietMs: 2000,
      keepAnswers: true,
      reopen: '^edit$',
      verify: 'premium',
      label: 'Recalculate',
    },
    {
      id: 'printProposal',
      steps: [QUOTE_SUMMARY],
      text: '^print quote proposal$',
      whenClear: true,
      once: true,
      kitClick: true,
      needsPremium: true,
      verify: 'download',
      label: 'Print Quote Proposal',
    },
  ];
}
