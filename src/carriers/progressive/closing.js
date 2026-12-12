// @ts-check
import { onPage } from './pages.js';

/** @import { CarrierRule } from '../../../types.js' */

/**
 * @param {string} q
 * @param {string} ask
 * @param {boolean} selected
 * @returns {CarrierRule}
 */
function deliveryMethod(q, ask, selected) {
  return {
    concept: 'quote.print',
    q,
    tni: 'progressive.print',
    source: 'standard',
    ask,
    name: selected ? `${ask} (standard)` : `${ask} (standard: unchecked)`,
    kind: 'bool',
    value: () => selected,
  };
}

/** @type {CarrierRule[]} */
export const closingRules = [
  // --- Bill plan options (ChangePaymentPlan) ---------------------------------------------------
  ...onPage('ChangePaymentPlan', [
    {
      concept: 'quote.policy-term',
      q: '3E96',
      field: 'ChangePaymentPlanPage.PolicyTerm',
      ask: 'Policy length',
      name: 'Policy length (preserve prefilled value)',
      ignore: true,
    },
    {
      concept: 'quote.payment',
      q: '3E97',
      field: 'ChangePaymentPlanPage.PaymentType',
      ask: 'How will the customer pay?',
      name: 'Installment plan (preserve prefilled value)',
      ignore: true,
    },
    {
      concept: 'quote.payment',
      q: '3E98',
      tni: 'progressive.payment-method',
      source: 'standard',
      field: 'BillingInfoInput.BillPlanEFTInd',
      ask: 'Payment method',
      name: 'Payment method (standard: automatic payments from checking account)',
      kind: 'choice',
      value: () => 'Automatic payments from checking account',
      // Its option reads the method, then Progressive's tagline ("… checking account Save with lower fees – and a discount if eligible!").
      matchStart: true,
    },
    {
      concept: 'quote.payment',
      q: '3EA4',
      field: 'BillingInfoInput.TwelveMonthBillPlanOnUI',
      name: 'Payment schedule detail (preserve prefilled value)',
      ignore: true,
    },
  ]),

  // --- Print (PrintEmailFax) ---------------------------------------------------------------

  ...onPage('PrintEmailFax', [
    {
      concept: 'quote.print',
      q: '32B0',
      tni: 'progressive.print',
      source: 'standard',
      withOption: 'Insurance Quote (with all bill plans)',
      name: 'Documents (standard: insurance quote)',
      kind: 'choice',
      value: () => 'Insurance Quote (with all bill plans)',
    },
    {
      concept: 'quote.print',
      q: '32C8',
      ask: 'Welcome Letter Closing Message',
      name: 'Welcome letter closing message (optional)',
      ignore: true,
    },
    deliveryMethod('32CC', 'Print', true),
    {
      concept: 'quote.print',
      q: '32CE',
      ask: 'Agent Fax Cover Page',
      name: 'Agent Fax Cover Page (preserve portal selection)',
      ignore: true,
    },
    // Unticked when Progressive ticked them: the agent's Print/Send must only open the PDF, never
    // send the quote (Codex on PR #43). A box the agent ticked is theirs (agent edits are kept).
    deliveryMethod('32D0', 'Email', false),
    deliveryMethod('32DD', 'Fax', false),
  ]),

  // --- Save Quote (SaveQuote) ------------------------------------------------------------------
  // The agent saves the quote for the client: its contact boxes are theirs.
  ...onPage('SaveQuote', [
    {
      concept: 'quote.save',
      q: '2D42',
      ask: 'Business Name',
      name: "Save Quote contact details (the agent's)",
      ignore: true,
    },
    {
      concept: 'quote.save',
      q: '2D4C',
      ask: 'Primary Phone Number',
      name: "Save Quote contact details (the agent's)",
      ignore: true,
    },
    // The phone's other two boxes have no question text: they're named after the phone check on them.
    {
      concept: 'quote.save',
      q: '2D4E',
      label: 'invalid phone number',
      each: true,
      name: "Save Quote contact details (the agent's)",
      ignore: true,
    },
    {
      concept: 'quote.save',
      q: '2D50',
      label: 'invalid phone number',
      each: true,
      name: "Save Quote contact details (the agent's)",
      ignore: true,
    },
    {
      concept: 'quote.save',
      q: '2D55',
      ask: 'Customer Email Address',
      name: "Save Quote contact details (the agent's)",
      ignore: true,
    },
  ]),

  // --- Post-MVR accident dispute (TellUsWhatHappened) ------------------------------------------
  ...onPage('TellUsWhatHappened', [
    {
      concept: 'driver.claims',
      source: 'fact',
      field: 'IntegrationAccidentsViolationsInput.DisputeAccidentDriverAtFault',
      ask: 'Was this driver at fault?',
      kind: 'choice',
      name: "Disputed accident driver at fault (the agent's)",
      note: "Whether the driver was at fault in a disputed MVR accident isn't on the intake: answer it yourself.",
    },
  ]),

  // --- Finish & buy (AdditionalDetails) --------------------------------------------------------
  ...onPage('AdditionalDetails', [
    {
      concept: 'quote.agency',
      q: '396',
      label: 'agent of record',
      name: 'Agent of Record (preserve prefilled value)',
      ignore: true,
    },
    {
      concept: 'business.ein',
      q: '3E3',
      label: 'employer identification',
      name: 'Employer Identification Number (finish flow; agent review)',
      ignore: true,
    },
    {
      concept: 'quote.reports',
      q: '450',
      label: '\\b(mvr|clue)\\b',
      name: 'Order MVR/CLUE reports',
      note: 'Agent decision — not filled',
    },
    {
      concept: 'vehicle.loan-lease',
      q: '471',
      source: 'fact',
      field: 'AdditionalOtherInterestInput.LoanLeaseCompany',
      ask: 'Loan Company',
      kind: 'choice',
      name: "Loan company (the agent's)",
      note: "The lienholder / loan company name isn't on the commercial intake: pick it yourself.",
    },
  ]),
];
