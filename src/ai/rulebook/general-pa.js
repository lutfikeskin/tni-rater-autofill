// @ts-check
// TNI's personal-auto quoting rules as Luna reads them: decided once for every personal-auto
// carrier. Luna gets this part and its carrier's (src/ai/tni-rules.js), never commercial auto's
// general part (USDOT, CDL, cargo, trailer interchange).

/** @import { RulebookPart } from '../../../types.js' */

/** @type {RulebookPart} */
export const generalPa = {
  title: 'TNI (Truckers National Insurance) personal-auto quoting rules for every carrier',
  sections: [
    { heading: 'Every personal-auto carrier', rules: [
      { id: 'general-pa.intake-truth', kind: 'intake', text: 'The intake (the client\'s TNI Personal Auto Insurance Quote Application) is the source of truth for facts about the client. Never invent a fact the intake doesn\'t give.' },
      { id: 'general-pa.standards-first', kind: 'workflow', text: 'Workflow and endorsement questions the intake doesn\'t cover use TNI\'s personal-auto standard answers in these rules. Prefer the TNI rule where one applies.' },
      { id: 'general-pa.middle-initial', kind: 'workflow', text: 'Driver and owner names: when a second name appears in the first-name box (such as a middle name or patronymic), enter the first word in First Name and the second name\'s first letter in Middle Initial.' },
      { id: 'general-pa.liability-below-minimum', kind: 'standard', text: 'Liability limits (GEICO Personal Auto\'s Bodily Injury and Property Damage Liability, Progressive Personal Auto\'s Bodily Injury & Property Damage): when the intake\'s split limit (such as 25/50/25) isn\'t offered because the state\'s list starts higher (seen in MI, TX and GA), the answer is the lowest limit the list offers, the state\'s minimum (TNI standard, 2026-12-19, W53-11), shown to the agent as a standard replacing the intake\'s limit. Only when the intake\'s limit is below every offered limit: a limit missing from the middle of the list or above its top, an unreadable one, or none on the intake stays the agent\'s, and None or a decline option is never the minimum. Not for uninsured or underinsured motorist, personal injury protection, medical payments or deductibles.' },
      { id: 'general-pa.client-facts', kind: 'agent', text: 'A client fact the intake doesn\'t give (incidents/violations, Social Security number, blank year licensed, or an occupation outside clear non-employed statuses) is the agent\'s: leave it.' },
      { id: 'general-pa.agent-decides', kind: 'agent', text: 'The agent decides: MVR and CLUE report orders, anything the client must sign or bind, payment or bank details, and moving between steps.' },
    ] },
  ],
};
