// @ts-check
import { STANDARDS, usd } from '../../standards.js';
import { garagingIs } from '../../answers/state.js';
import { ntlUndecided } from '../../normalize.js';
import { fact } from './questions.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

// TNI's uninsured motorist limit and pay plan on GEICO (FL live run 4, 2026-10-21: W43-17, W43-18).
// Texas lists only split limits for uninsured motorist bodily injury: there TNI's is $100,000/$300,000
// (W43-33, TNI, 2026-10-21).
const UM_SPLIT = '$100,000/$300,000';
const texas = (r) => garagingIs(r, 'TX');
const umLimit = (/** @type {number} */ a) => `${usd(a)} Combined Single Limit`;
const UM_LIMIT = umLimit(STANDARDS.umCsl);
// A state whose list has no combined single limit, only split limits (FL, 2026-11-06: I decline to
// $100,000/$300,000): TNI's $100,000 is $100,000/$300,000 there too (TNI, 2026-11-06, W47-03), the
// Texas split. Tried after the CSL, so a list offering it keeps the CSL. Only TNI's own amount has a
// split here: an agent's other amount drops it, and its CSL missing is the agent's.
const umSplitAlias = (/** @type {number} */ a) => (a === STANDARDS.umCsl ? [UM_SPLIT] : []);
// A list offering neither (VA starts at $125,000 Combined Single Limit; IN's UMBI and UIMBI had
// neither either, 0.9.31): the question is the agent's at once, with this note, never a failed fill,
// and the fill never picks another amount, the lowest offered or any other (TNI, 2026-11-13, W48-11).
const umUnoffered = (/** @type {string} */ what) => (/** @type {number} */ a) =>
  `GEICO doesn't offer ${usd(a)} ${what} here (${
    a === STANDARDS.umCsl ? `neither ${umLimit(a)} nor ${UM_SPLIT}` : `no ${umLimit(a)}`
  }): pick the limit yourself. The fill doesn't pick another amount.`;
const PAY_PLAN = '11 Payments';
// --- Quote & Coverages -------------------------------------------------------------------------

// Non-trucking liability mentioned in the claims box or notes and not yet answered: GEICO's
// liability coverage and its limit are the agent's until they answer it on the Intake step.
// (`ntlUndecided` in normalize.js: the claims box, the notes or Luna's flag; it holds the USDOT and
// filings questions too.)
const ntlQuote = (r) => r.coverage?.ntl === true;
const ntlNote = (r) =>
  ntlUndecided(r)
    ? 'The claims box or notes mention non-trucking liability: set it to Yes or No on the Intake step, then fill this page again.'
    : null;
// "Liability Coverage": Non-Trucking Liability on an NTL quote (the maintainer, 2026-10-26, live run:
// GEICO then asks "under permanent lease?", answered Yes by ntlLease, and draws its NTL limit);
// Bodily Injury and Property Damage Liability for an intake asking for auto liability (Yes, or a
// limit with the box blank). No, or nothing is the agent's; "I don't need Liability Coverage" is
// never picked.
const liabilityType = (r) => {
  const a = String(r.coverage?.autoLiability ?? '').trim();
  if (ntlQuote(r)) return 'Non-Trucking Liability';
  if (ntlNote(r) || /non-?trucking/i.test(a) || /^no$/i.test(a)) return null;
  return /^yes$/i.test(a) || (!a && r.coverage?.autoLiabLimit)
    ? 'Bodily Injury and Property Damage Liability'
    : null;
};
const liabilityNote = (r) =>
  ntlNote(r) ??
  (liabilityType(r)
    ? null
    : /non-?trucking/i.test(r.coverage?.autoLiability ?? '')
      ? "The intake asks for non-trucking liability: pick GEICO's liability coverage yourself."
      : /^no$/i.test(String(r.coverage?.autoLiability ?? '').trim())
        ? 'The intake says no auto liability: answer it yourself.'
        : "The intake doesn't say which liability coverage: answer it yourself.");

// Medical Payments and PIP (TNI, 2026-10-26, W44-26; the maintainer: "Always add medical payments
// at $5K, there is no medical payments, choose PIP"; GEICO offering both: "MedPay $5K, PIP yok"),
// replacing that morning's "If there is personal injury protection available, we always prefer PIP"
// and, in Florida, the 2026-10-21 Medical Payments Not Included. In every state Medical Payments is
// $5,000 where GEICO lists limits for it (a list without $5,000 is the agent's at once), and Not
// Included where its only choice is Not Included (GEICO offers none: the TX live run). Outside
// Florida, Basic Personal Injury Protection is GEICO's "I decline" where Medical Payments lists a
// limit, and $2,500 where it lists none or isn't on the page; a list without that answer is the
// agent's at once (one without "I decline" beside medical payments: PIP may be required there).
// Florida requires PIP: its PIP lists (one choice each) are kept as GEICO has them. The other PIP
// lists are the agent's elsewhere. Kentucky requires PIP too: its Basic and Additional Personal
// Injury Protection are kept as GEICO has them (TNI, 2026-12-03, W50-01: as Progressive's KY base
// PIP, "required, Progressive's stays"; GEICO's KY Basic PIP lists only $10,000 with a deductible,
// so the declined or $2,500 answer left it, and Recalculate, waiting on 22 KY quotes).
const MED_PAY = usd(STANDARDS.medPay);
const MED_PATH = 'geico.qMedicalPayments';
const florida = (r) => garagingIs(r, 'FL');
const kentucky = (r) => garagingIs(r, 'KY');
const minnesota = (r) => garagingIs(r, 'MN');
const oregon = (r) => garagingIs(r, 'OR');
const indiana = (r) => garagingIs(r, 'IN');
const ohio = (r) => garagingIs(r, 'OH');
// The states whose Basic PIP, Additional PIP and companion PIP lists (PIP Options, Excluded Work Loss,
// Extended PIP) stay as GEICO has them: FL, IN, KY, MN, OH and OR. TNI's W51-05 decision covers MN and OR;
// the maintainer's 2026-12-07 decisions keep KY's companion lists, and IN and OH, with no warning to the agent.
const pipPreset = (r) =>
  florida(r) || indiana(r) || kentucky(r) || minnesota(r) || ohio(r) || oregon(r);
/** @param {string} name @param {true | ((r: ClientRecord) => boolean)} [kept] */
const pipKept = (name, kept = pipPreset) =>
  kept === true
    ? { ignore: true, emptyNote: `GEICO left ${name} empty: pick it yourself.` }
    : {
        ignore: kept,
        source: (r) => (kept(r) ? null : 'fact'),
        emptyNote: `GEICO left ${name} empty: pick it yourself.`,
      };

// The combined UM list has a Texas exception. These two separately captioned
// bodily injury lists use the standard amount in every state that shows them.
/**
 * @param {string} q
 * @param {string} ask
 * @param {string} title
 * @param {string} what
 * @returns {CarrierRule}
 */
function injuryLimit(q, ask, title, what) {
  const name = (/** @type {number} */ amount) => `${title} (TNI: ${usd(amount)} CSL)`;
  const unofferedNote = umUnoffered(what);
  return {
    concept: 'coverage.um',
    q,
    ask,
    control: 'select',
    tni: 'geico.um',
    name: name(STANDARDS.umCsl),
    kind: 'choice',
    source: 'standard',
    value: () => UM_LIMIT,
    choiceAliases: () => umSplitAlias(STANDARDS.umCsl),
    unofferedNote: unofferedNote(STANDARDS.umCsl),
    std: { id: 'umCsl', write: umLimit, aliases: umSplitAlias, name, unofferedNote },
  };
}

/**
 * @param {string} q
 * @param {string} ask
 * @param {string} name
 * @param {string} description
 * @param {true | ((record: ClientRecord) => boolean)} [keep]
 * @returns {CarrierRule}
 */
function pipChoice(q, ask, name, description, keep = pipPreset) {
  return {
    concept: 'coverage.pip',
    q,
    ask,
    control: 'select',
    name,
    ...pipKept(description, keep),
  };
}

/** @type {CarrierRule[]} */
export const protectionRules = [
  fact('quote.policy-term', 'PolicyTermSliderCollect', 'Policy term'),
  // TNI's 11 Payments (FL live run 4, 2026-10-21, W43-18), one of the plans View More Payment
  // Plans shows (`whenOffered`: waited for until then). Two groups (pay in full and
  // installments, each with its own name): one rule each; the one listing it is answered. Not
  // offered once View More Payment Plans was clicked (TX: Pay In Full, 4 Payments Bi-Monthly
  // Plan, 9 Payments): the plan with the most payments offered, Pay In Full counting one, named
  // in the report (TNI, 2026-10-21, W43-32).
  ...[1, 2].map(
    /** @returns {CarrierRule} */ () => ({
      concept: 'quote.payment',
      field: 'GivePayPlanV2',
      tni: 'geico.pay-plan',
      name: 'Payment plan (TNI: 11 Payments)',
      kind: 'choice',
      source: 'standard',
      value: () => PAY_PLAN,
      each: true,
      whenOffered: true,
      orMost: {
        count: '^(\\d+)\\s+payments?\\b',
        one: '^pay\\s+in\\s+full\\b',
        after: 'morePayPlans',
        name: 'the plan with the most payments GEICO offers',
      },
    }),
  ),
  {
    concept: 'coverage.liability',
    q: 'LiabilityCoverage',
    ask: 'Liability Coverage',
    control: 'select',
    name: 'Liability coverage',
    kind: 'choice',
    source: 'derived',
    value: liabilityType,
    note: liabilityNote,
  },
  // The intake's limit, by its amount ($1M CSL is "$1,000,000 Combined Single Limit"). A split
  // limit, State Minimum or one GEICO doesn't offer finds no option: the agent's, never the next one up.
  {
    concept: 'coverage.liability',
    ask: 'Bodily Injury or Combined Single Limit Liability',
    control: 'select',
    path: 'coverage.autoLiabLimit',
    name: 'Liability limit',
    kind: 'choice',
    ignore: ntlQuote,
    note: (r) =>
      ntlNote(r) ??
      (liabilityType(r) ? null : 'Pick the liability limit yourself, with the liability coverage.'),
  },
  // An NTL quote: the intake's liability limit in GEICO's NTL list (the same choices, $300,000 to
  // $1,000,000 CSL), drawn once the permanent lease is answered.
  {
    concept: 'coverage.ntl',
    ask: 'Non Trucking Liability (NTL)',
    control: 'select',
    path: 'coverage.autoLiabLimit',
    name: "Non-trucking liability limit (the intake's liability limit)",
    kind: 'choice',
    ignore: (r) => !ntlQuote(r),
  },
  // TNI's $100,000 CSL, in every state (FL live run 4, 2026-10-21, W43-17: GEICO pre-selected
  // $750,000); Texas lists only split limits, $100,000/$300,000 there (W43-33), but CSL ones with
  // a CSL liability or NTL (2026-10-26 live run: no split option, UM left at GEICO's $300,000):
  // $100,000 CSL then. Elsewhere a list with split limits only takes $100,000/$300,000 (W47-03); a list
  // without either option (VA) is the agent's at once, with umUnoffered's note, never another
  // amount (TNI, 2026-11-13, W48-11). After NTL is
  // accepted GEICO resets it; GEICO fills one answer a round in page order, so UM comes after. GA and SC caption it "(UMBI)", SC asks underinsured
  // separately: the same limit (W43-33, TNI, 2026-10-21).
  {
    concept: 'coverage.um',
    q: 'UninsuredMotorist',
    ask: 'Uninsured Motorist Bodily Injury (includes Underinsured)',
    control: 'select',
    tni: 'geico.um',
    name: `Uninsured motorist bodily injury (TNI: ${usd(STANDARDS.umCsl)} CSL; TX ${UM_SPLIT})`,
    kind: 'choice',
    source: 'standard',
    value: (r) => (texas(r) ? UM_SPLIT : UM_LIMIT),
    choiceAliases: (r) => (texas(r) ? [UM_LIMIT] : umSplitAlias(STANDARDS.umCsl)),
    unofferedNote: umUnoffered('uninsured motorist bodily injury')(STANDARDS.umCsl),
    // Texas' split is its own exception: the standard amount applies elsewhere only.
    std: {
      id: 'umCsl',
      applies: (r) => !texas(r),
      write: umLimit,
      aliases: umSplitAlias,
      name: (a) => `Uninsured motorist bodily injury (TNI: ${usd(a)} CSL; TX ${UM_SPLIT})`,
      unofferedNote: umUnoffered('uninsured motorist bodily injury'),
    },
  },
  injuryLimit(
    'UninsuredMotoristUmbi',
    'Uninsured Motorist Bodily Injury (UMBI)',
    'Uninsured motorist bodily injury, UMBI',
    'uninsured motorist bodily injury (UMBI)',
  ),
  injuryLimit(
    'UnderinsuredMotorist',
    'Underinsured Motorist Bodily Injury (UIMBI)',
    'Underinsured motorist bodily injury, UIMBI',
    'underinsured motorist bodily injury (UIMBI)',
  ),
  // TNI, 2026-10-27: when a state asks UM/UIM type or deductible (another form of the UM
  // questions), type is Add-On and deductible $1,000; the deductible isn't always shown.
  {
    concept: 'coverage.um',
    q: 'UninsuredMotoristDeductible',
    ask: 'Uninsured Motorist Deductible',
    control: 'select',
    tni: 'geico.um',
    name: 'Uninsured motorist deductible (TNI: $1,000)',
    kind: 'choice',
    source: 'standard',
    value: () => '$1,000',
  },
  {
    concept: 'coverage.um',
    q: 'UmUimType',
    ask: 'UM/UIM Type',
    control: 'select',
    tni: 'geico.um',
    name: 'UM/UIM type (TNI: Add-On)',
    kind: 'choice',
    source: 'standard',
    value: () => 'Add-On',
  },
  // Property damage liability and UMPD stay the agent's (W43-33).
  {
    concept: 'coverage.liability',
    q: 'PropertyDamage',
    ask: 'Property Damage Liability (PD)',
    control: 'select',
    name: 'Property damage liability',
    source: 'fact',
  },
  {
    concept: 'coverage.umpd',
    q: 'UninsuredMotoristPd',
    ask: 'Uninsured Motorist Property Damage (UMPD)',
    control: 'select',
    name: 'Uninsured motorist property damage',
    source: 'fact',
  },
  // FL: kept as GEICO has it (pipKept with florida).
  {
    concept: 'coverage.um',
    q: 'Stacked',
    ask: 'Is Stacked',
    control: 'select',
    name: 'Stacked uninsured motorist',
    ...pipKept('stacked uninsured motorist', florida),
  },
  // Medical Payments $5,000, Not Included where GEICO lists no limit; Basic PIP declined beside
  // medical payments, $2,500 without (TNI, 2026-10-26, W44-26; above). The page kit reads the lists.
  {
    concept: 'coverage.medpay',
    q: 'MedicalPayments',
    ask: 'Medical Payments (MED)',
    control: 'select',
    tni: 'geico.medpay-pip',
    name: `Medical payments (TNI: ${MED_PAY}; Not Included where GEICO offers no limit)`,
    kind: 'choice',
    source: 'standard',
    value: () => MED_PAY,
    onlyIf: [{ limit: true }, { limit: false, value: 'Not Included' }],
    unofferedNote:
      "GEICO doesn't list $5,000 medical payments here: pick it yourself (TNI takes $5,000 medical payments wherever GEICO offers them).",
    std: {
      id: 'medPay',
      write: usd,
      name: (a) => `Medical payments (TNI: ${usd(a)}; Not Included where GEICO offers no limit)`,
      unofferedNote: (a) =>
        `GEICO doesn't list ${usd(a)} medical payments here: pick it yourself (TNI takes ${usd(a)} medical payments wherever GEICO offers them).`,
    },
  },
  {
    concept: 'coverage.pip',
    q: 'BasicPip',
    ask: 'Basic Personal Injury Protection',
    control: 'select',
    tni: 'geico.medpay-pip',
    name: 'Basic personal injury protection (TNI: declined beside medical payments, else $2,500; FL, IN, KY, MN, OH, OR: as GEICO has it)',
    kind: 'choice',
    ignore: pipPreset,
    source: (r) => (pipPreset(r) ? null : 'standard'),
    value: (r) => (pipPreset(r) ? null : '$2,500'),
    onlyIf: (r) =>
      pipPreset(r)
        ? null
        : [
            { path: MED_PATH, limit: true, value: 'I decline' },
            { path: MED_PATH, limit: false },
          ],
    unofferedNote:
      "GEICO doesn't offer the basic personal injury protection answer TNI takes here (I decline beside medical payments, else $2,500): pick it yourself.",
    emptyNote: (r) =>
      pipPreset(r) ? 'GEICO left basic personal injury protection empty: pick it yourself.' : null,
  },
  // Additional PIP and the companion lists below (PIP Options, Excluded Work Loss, Extended PIP) stay as
  // GEICO has them in FL, KY (W50-01 for Basic and Additional; the 2026-12-07 decision for the companion
  // lists), MN and OR (W51-05), and IN and OH (the maintainer, 2026-12-07); elsewhere (DE, KS, TX, NE) they are the agent's.
  pipChoice(
    'AdditionalPip',
    'Additional Personal Injury Protection',
    'Additional personal injury protection (FL, IN, KY, MN, OH, OR: as GEICO has it)',
    'additional personal injury protection',
  ),
  pipChoice('PipOptions', 'PIP Options', 'PIP options', 'the PIP options'),
  pipChoice('ExcludedWorkLoss', 'Excluded Work Loss', 'Excluded work loss', 'excluded work loss'),
  // TNI, 2026-11-25 (W49-12): Stacked PIP (MN, and any state showing it) and Extended PIP (FL)
  // keep GEICO's page preset via pipKept, matching Is Stacked, PIP Options and Excluded Work Loss.
  pipChoice('StackedPip', 'Stacked PIP', 'Stacked PIP', 'stacked PIP', true),
  pipChoice('ExtendedPip', 'Extended PIP', 'Extended PIP', 'extended PIP'),
];
