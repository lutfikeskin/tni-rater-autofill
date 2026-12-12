// @ts-check
import { garagingIs } from '../../answers/state.js';
import { umCsl, UM_CSL } from './amounts.js';

/** @import { CarrierRule } from '../../../types.js' */

// The quote's state is the garaging state (as the quote on Progressive's home page is started).
const isFlorida = (r) => garagingIs(r, 'FL');
const isArkansas = (r) => garagingIs(r, 'AR');
const isTexas = (r) => garagingIs(r, 'TX');
const isMaryland = (r) => garagingIs(r, 'MD');

/** @type {CarrierRule[]} */
export const liabilityRules = [
  // The same answer shown again on Rates (NJ), with its own wording: Progressive carries it over.
  // Left as Progressive set it, but a carryover that didn't happen (empty) goes to the agent.
  {
    concept: 'vehicle.loan-lease',
    q: '2007',
    field: 'LoanLeaseInput.Limit',
    ask: 'Loan/Lease',
    name: 'Loan / lease on Rates (carried over from Add Vehicle)',
    ignore: true,
    emptyNote:
      'Loan / lease should carry over from Add Vehicle but is empty here: answer it yourself.',
    scope: 'vehicle',
  },
  // An NTL quote (the maintainer, 2026-10-26, live run): Bodily Injury and Property Damage stays
  // Not selected, the permanent lease question is Yes, and the intake's liability limit goes to
  // the Non-Trucking Liability limit (the same choices). Progressive asks them once Add
  // Non-Trucking Liability instead? is clicked (addNtl, first on the page).
  {
    concept: 'coverage.liability',
    q: '1D97',
    field: 'LineInput.RBIPDLimit',
    ask: 'Bodily Injury and Property Damage Liability',
    path: 'coverage.autoLiabLimit',
    name: 'Liability limit (NTL quote: Not selected)',
    source: (r) => (r.coverage.ntl === true ? 'derived' : 'intake'),
    value: (r) => (r.coverage.ntl === true ? 'Not selected' : r.coverage.autoLiabLimit),
  },
  {
    concept: 'coverage.ntl',
    q: '1DF0',
    tni: 'general.ntl',
    field: 'LineInput.NTLLease',
    label: '^is the customer under permanent lease to a motor carrier',
    name: 'Under permanent lease to a motor carrier (NTL quote, TNI: Yes)',
    kind: 'bool',
    source: 'standard',
    value: () => true,
    ignore: (r) => r.coverage.ntl !== true,
  },
  {
    concept: 'coverage.ntl',
    q: '1DF2',
    field: 'LineInput.NTLLimit',
    label: '^non\\W*trucking liability coverage limit$',
    name: "Non-trucking liability limit (the intake's liability limit)",
    kind: 'choice',
    source: 'derived',
    value: (r) => r.coverage.autoLiabLimit ?? null,
    ignore: (r) => r.coverage.ntl !== true,
  },
  // FL: the CSL already covers property damage; PIP is required, $10k with no deductible (TNI).
  // Changing PIP makes Progressive invalidate the liability limit, which is picked again.
  {
    concept: 'coverage.liability',
    q: '1DB8',
    tni: 'progressive.florida',
    source: 'standard',
    ask: 'Property Damage Liability Only',
    name: 'Property damage liability only (standard: Not Selected)',
    kind: 'choice',
    value: () => 'Not Selected',
  },
  // PIP shares its data-model name across states. TX (TNI, 2026-10-26, W44-26: Medical Payments
  // $5,000 wherever offered, PIP not selected unless the state requires it): Progressive offers
  // medical payments there (1FE4), so PIP is Not Selected, from its list of Not Selected and
  // $2,500 to $25,000. Other states' lists are left as Progressive set them: KY (base PIP is
  // required there, so Progressive's stays), UT (required, "$3k Basic" its only option, no medical
  // payments: it stays) (TNI, 2026-10-26: answers to PR questions) and MD (its own list, 1E7C).
  {
    concept: 'coverage.pip',
    q: '1E8D',
    tni: 'progressive.florida',
    source: 'standard',
    field: 'LineInput.PIPLimit',
    ask: 'Personal Injury Protection',
    name: 'Personal injury protection (FL standard: $10k w/ $0 Deductible; TX: Not Selected; other states: as Progressive set it)',
    kind: 'choice',
    value: (r) => (isFlorida(r) ? '$10k w/ $0 Deductible' : isTexas(r) ? 'Not Selected' : null),
    ignore: (r) => !isFlorida(r) && !isTexas(r),
    emptyNote: (r) =>
      isFlorida(r) || isTexas(r)
        ? null
        : 'Progressive left personal injury protection empty, and TNI has a standard for Florida, Texas and Arkansas only: choose it yourself.',
  },
  // Guest and Optional Personal Injury Protection (KY live run, 2026-10-26: no rule knew them, and
  // Guest PIP was left required and empty): Not selected (TNI, 2026-10-26, W44-32).
  {
    concept: 'coverage.pip',
    q: '1EE4',
    tni: 'progressive.optional-pip',
    source: 'standard',
    field: 'LineInput.GuestPIPLimit',
    ask: 'Guest Personal Injury Protection',
    name: 'Guest personal injury protection (TNI: Not selected)',
    kind: 'choice',
    value: () => 'Not selected',
  },
  {
    concept: 'coverage.pip',
    q: '1EE8',
    tni: 'progressive.optional-pip',
    source: 'standard',
    field: 'LineInput.OptionalPIPLimit',
    ask: 'Optional Personal Injury Protection',
    name: 'Optional personal injury protection (TNI: Not selected)',
    kind: 'choice',
    value: () => 'Not selected',
  },
  // AR (TNI, 2026-10-19, after a live run): personal injury protection is its own control there
  // (PIPInput.Limit, captioned only "Limit", so it was unfamiliar), offering 5k medical, income
  // loss and 5k accidental death alone or together. Progressive picked all three; TNI's standard
  // is 5k Medical and Hospital alone. Other states with this control keep Progressive's choice.
  {
    concept: 'coverage.pip',
    q: '1FB2',
    tni: 'progressive.arkansas-pip',
    source: 'standard',
    field: 'PIPInput.Limit',
    name: 'Personal injury protection, AR (standard: 5k Medical and Hospital; other states: as Progressive set it)',
    kind: 'choice',
    value: (r) => (isArkansas(r) ? '5k Medical and Hospital' : null),
    ignore: (r) => !isArkansas(r),
    emptyNote: (r) =>
      isArkansas(r)
        ? null
        : 'Progressive left personal injury protection empty, and TNI has a standard for Florida, Texas and Arkansas only: choose it yourself.',
  },
  {
    concept: 'coverage.um',
    q: '1DEE',
    tni: 'progressive.um',
    source: 'standard',
    field: 'LineInput.UMUIMBILimit',
    ask: [
      'Uninsured/Underinsured Motorist Bodily Injury',
      'Uninsured/Underinsured Motorist Bodily Injury Coverage Limit',
      'Uninsured Motorist Bodily Injury coverage limit',
    ],
    name: 'Uninsured / underinsured motorist liability',
    kind: 'choice',
    value: () => UM_CSL,
    scope: 'policy',
    std: { id: 'umCsl', write: umCsl },
  },
  // SC (2026-10-07): uninsured and underinsured motorist as BI & PD together, each $100k CSL with
  // the deductible Progressive lists for it (the agent's picks on that quote).
  {
    concept: 'coverage.um',
    q: '1E68',
    tni: 'progressive.um',
    source: 'standard',
    field: 'LineInput.UMBIPDLimit',
    ask: 'Uninsured Motorist Bodily Injury & Property Damage',
    name: `Uninsured motorist BI & PD (standard: ${UM_CSL})`,
    kind: 'choice',
    value: () => `${UM_CSL} w/ $200 Deductible`,
    std: {
      id: 'umCsl',
      write: (a) => `${umCsl(a)} w/ $200 Deductible`,
      name: (a) => `Uninsured motorist BI & PD (standard: ${umCsl(a)})`,
    },
  },
  {
    concept: 'coverage.um',
    q: '1E6C',
    tni: 'progressive.um',
    source: 'standard',
    field: 'LineInput.UIMBIPDLimit',
    ask: 'Underinsured Motorist Bodily Injury & Property Damage',
    name: `Underinsured motorist BI & PD (standard: ${UM_CSL})`,
    kind: 'choice',
    value: () => `${UM_CSL} w/ $0 Deductible`,
    std: {
      id: 'umCsl',
      write: (a) => `${umCsl(a)} w/ $0 Deductible`,
      name: (a) => `Underinsured motorist BI & PD (standard: ${umCsl(a)})`,
    },
  },
  // States that ask UM and UIM separately (PA 1DCA/1DDE, IN and AR 1DBF/1DD8): the same $100k
  // CSL. Uninsured first: AR offers underinsured only up to the uninsured limit (live run
  // 2026-10-19: tried while uninsured was still $1 million, it offered only that, and failed).
  // A fill answers down the page, not in this order: every captured page (IA, IN) lists
  // uninsured above underinsured.
      ...[{ concept: 'coverage.um', q: '1DCA', ask: 'Uninsured Motorist Bodily Injury' }, { concept: 'coverage.um', q: '1DDE', ask: 'Underinsured Motorist Bodily Injury' }, { concept: 'coverage.um', q: '1DBF', field: 'LineInput.UMBILimit' }, { concept: 'coverage.um', q: '1DD8', field: 'LineInput.UIMBILimit' }]
    .map(
    /** @param {CarrierRule} which @returns {CarrierRule} */ (which) => ({
      ...which,
      source: 'standard',
      tni: 'progressive.um',
      name: `Uninsured / underinsured motorist (standard: ${UM_CSL})`,
      kind: 'choice',
      value: () => UM_CSL,
      std: {
        id: 'umCsl',
        write: umCsl,
        name: (a) => `Uninsured / underinsured motorist (standard: ${umCsl(a)})`,
      },
    }),
  ),
  // Pennsylvania first-party benefits: not on the intake means not bought, except medical
  // expense, which PA requires (its lowest, $5,000).
  {
    concept: 'coverage.pip',
    q: '1E66',
    tni: 'progressive.pa-benefits',
    source: 'standard',
    ask: 'Medical Expense Benefits',
    name: 'PA medical expense benefits (required: lowest, $5,000)',
    kind: 'choice',
    value: () => '$5,000',
  },
  ...[
    ['1E69', 'Extraordinary Medical Expense'],
    ['1E6E', 'Income Loss'],
    ['1E71', 'Funeral Expense'],
    ['1E74', 'Accidental Death'],
  ].map(
    /** @returns {CarrierRule} */ ([q, what]) => ({
      concept: 'coverage.pip',
      q,
      source: 'standard',
      tni: 'progressive.pa-benefits',
      ask: `${what} Benefits`,
      name: `PA ${what.toLowerCase()} benefits (not on the intake: Not Selected)`,
      kind: 'choice',
      value: () => 'Not Selected',
    }),
  ),
  // PIP's state choice (MD): its box has no question text and its fieldref isn't recorded yet; it's
  // the list offering "$2,500 Full PIP" (Not selected, $2,500 Full PIP, $2,500 Guest PIP). Its MD
  // page offers no medical payments, so W44-26 takes PIP $2,500 there: "$2,500 Full PIP", not
  // Guest PIP (TNI, 2026-10-26: answer to PR question). Another state showing this list (none
  // captured) keeps Progressive's choice.
  {
    concept: 'coverage.pip',
    q: '1E7C',
    tni: 'progressive.medpay-pip',
    source: 'standard',
    withOption: '$2,500 Full PIP',
    name: 'PIP, MD (standard: $2,500 Full PIP; other states: as Progressive set it)',
    kind: 'choice',
    value: (r) => (isMaryland(r) ? '$2,500 Full PIP' : null),
    ignore: (r) => !isMaryland(r),
  },
];
