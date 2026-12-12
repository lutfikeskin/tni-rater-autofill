// @ts-check
import {
  companyName,
  companyStructure,
  companyStructureWarn,
  companyStructureNote,
} from '../../util.js';
import { ntlNoDotFilings } from '../../normalize.js';
import { isExpediter, isFreightHauler, isGeneralFreightHauler } from '../../answers/classes.js';

/** @import { CarrierRule } from '../../../types.js' */

// After a USDOT lookup Progressive offers the registered business name / address as a choice,
// next to "Enter a different …". Agents pick the registered one. Without a USDOT number there is
// no such choice: the manual boxes are the only option and get the intake's values (below and
// in the reviewed address rules).
export const registered = (prefer) => ({
  kind: 'pick-not',
  source: 'standard',
  tni: 'progressive.registered-name',
  value: () => ({ not: '^enter a different', prefer }),
  ignore: (r) => !r.applicant.dot,
});
export const businessNames = (r) =>
  [companyName(r.applicant.name) || r.applicant.owner1].filter(Boolean);
// The classes the for-hire and business-type answers are written for (answers/classes.js); the
// same patterns gate review mode (supportedClasses), so any other class gets both their notes and the review.
export const businessType = (r) =>
  isExpediter(r)
    ? 'For Hire Trucking'
    : isFreightHauler(r)
      ? 'General Freight Hauler'
      : (r.operations.businessClass ?? null);
export const businessAliases = (r) =>
  isGeneralFreightHauler(r) ? ['General Freight Trucking'] : [];
// Search-style business type (TNI, 2026-10-28: KY's Business Type Selection popup and LA's New
// Customer search): for an expediter or a general freight hauler, General Freight Trucking first, For
// Hire Trucking where the list has no General Freight Trucking; neither listed is the agent's, and
// so is any other class. Where the list shows no results yet, "Trucking" is searched for first.
export const searchClass = (r) => isExpediter(r) || isFreightHauler(r);
export const SEARCH_WORD = 'Trucking';
export const searchBusinessType = (r) => (searchClass(r) ? 'General Freight Trucking' : null);
export const searchBusinessSource = (r) => (searchClass(r) ? 'standard' : 'fact');
export const searchBusinessNote = (r) =>
  searchClass(r)
    ? null
    : `Business type for a ${r.operations.businessClass || 'business of this class'}: pick it yourself (the fill picks it for expediters and general freight haulers only).`;
export const SEARCH_UNOFFERED =
  'The business type list shows neither General Freight Trucking nor For Hire Trucking, or several options for it: pick it yourself (TNI takes General Freight Trucking, else For Hire Trucking, for expediters and general freight haulers; never another business).';
// The popup's list (q36) for the other intake classes (TNI, 2026-11-05, after the AZ list of 21
// trucking businesses): the classes it names outright get that business; an auto hauler of scrap or
// salvage isn't one (Progressive's Auto Haulers excludes hauling to scrap or salvage). Any other class
// is left for Luna, which suggests the closest business from the business class and what they haul
// (`progressive.business-type-closest`), and the agent approves it; never a fact only the agent knows.
/** @type {[RegExp, string][]} */
const CLASS_BUSINESS_TYPES = [
  [/^reefer$/i, 'Refrigerated Goods Hauling'],
  [/^auto\s+hauler$/i, 'Auto Haulers'],
  [/^household\s+goods\s+mover$/i, 'Household Movers'],
];
const SCRAP_HAUL = /scrap|salvage|junk/i;
const classBusinessType = (r) => {
  const found =
    CLASS_BUSINESS_TYPES.find(([re]) =>
      re.test(String(r.operations.businessClass ?? '').trim()),
    )?.[1] ?? null;
  return found === 'Auto Haulers' && SCRAP_HAUL.test(String(r.operations.whatHaul ?? ''))
    ? null
    : found;
};
// The popup's pick the fill makes itself: TNI's standard, else the class's own business.
export const popupBusinessType = (r) => searchBusinessType(r) ?? classBusinessType(r);
export const popupBusinessSource = (r) => (searchClass(r) ? 'standard' : 'derived');
export const popupBusinessNote = (r) =>
  popupBusinessType(r)
    ? null
    : `Business type for a ${r.operations.businessClass || 'business of unknown class'}${r.operations.whatHaul ? ` hauling ${r.operations.whatHaul}` : ''}: no exact match. The AI assistant suggests the closest business from the business class and what they haul; check it, or pick it yourself.`;
export const popupBusinessUnoffered = (r) => (searchClass(r) ? SEARCH_UNOFFERED : null);
// The popup's own Business Type box and Search (KY), apart from the page's box and Search behind it.
export const BECA_POPUP = '.becaPopupPage';
export const BECA_POPUP_BOX = `${BECA_POPUP} [fieldref="BECAInput.BusinessTypeTextBox"]`;
// The popup's result list: shown at once in IN and OH, only after a search in KY.
export const BECA_RESULTS = { field: 'BECAInput.BusinessTypeLabel' };
// Other business coverages (MoreAboutBusiness): TNI's standard is none (2026-10-10), unless the
// notes say the customer has general liability: the agent marked that they have it
// (coverage.hasGl, from Luna's claims-box card). Then every one of them is the agent's. GL asked
// for under Requested coverage (coverage.gl) alone keeps the standard (TNI, 2026-10-19, after an
// AR run: "None of the above if it's not mentioned in the notes").
const hasGl = (r) => r.coverage?.hasGl === true;
/** @param {CarrierRule} rule @param {boolean | string} standard @param {string} note @returns {CarrierRule} */
export const otherCoverage = (rule, standard, note) => ({
  ...rule,
  source: (r) => (hasGl(r) ? 'fact' : 'standard'),
  tni: 'progressive.other-coverages',
  value: () => standard,
  note: (r) => (hasGl(r) ? `You marked that the client has general liability: ${note}` : null),
});
export const OTHER_GROUP = {
  AA: 'Other business coverages',
  A7: 'Other business coverages',
  A8: 'Other business coverages',
  A9: 'Other business coverages',
  B2: 'Other business coverages (Progressive bundle)',
  AF: 'Other business coverages (Progressive bundle)',
  B0: 'Other business coverages (Progressive bundle)',
};
// Once For Hire Trucking reveals this question, the agency workflow uses this subtype.
export const truckerType = (r) => (isExpediter(r) ? 'Other For-Hire Trucking' : null);
// The business structure from the company name's last word (util.js companyStructure): LLC / Inc /
// Corp is a corporation, no company a sole proprietor (Progressive then shows no business name
// box). LLC inside the name is filled with a warning; a name with none of them is the agent's.
const STRUCTURES = {
  llc: 'Corporation or LLC / Non-Profit',
  corp: 'Corporation or LLC / Non-Profit',
  sole: 'Individual / Sole Proprietor',
};
export const businessStructure = (r) =>
  STRUCTURES[companyStructure(r.applicant.name).structure] ?? null;
export const businessStructureNote = (r) => companyStructureNote(r.applicant.name);
export const businessStructureWarn = (r) => companyStructureWarn(r.applicant.name);
// Hauls goods for hire: the expediters and freight haulers the rules were written for do. Any other
// business class is the agent's (review mode covers its standard answers).
export const forHire = (r) => (isExpediter(r) || isFreightHauler(r) ? true : null);
export const forHireNote = (r) =>
  forHire(r) == null
    ? `Whether a ${r.operations.businessClass || 'business of this class'} hauls goods for hire isn't known: answer it yourself.`
    : null;
// Has a USDOT number: Yes with one; without one, the intake's 60-day answer decides, and no answer
// is the agent's (2026-10-09; until then "will not" was asserted). "No" in the intake's USDOT box
// (`noDot`) is No too (TNI, 2026-10-26: answer to PR question), unless the 60-day answer says one is coming.
// So are "None" and "N/A" there (R14), also with an MC number on the intake (R12). An MC number with a
// blank USDOT box is the agent's, also with the 60-day No, as on GEICO (the maintainer, 2026-11-07,
// audit CARR-02; until then that No was answered).
// On an NTL quote No, and the number is neither typed nor verified (TNI, 2026-10-26, W44-28: "US DOT
// is not added … if its NTL, in every case"); the intake's own No ("will not have one") stays `derived`.
// This wording is accepted also when the client has a USDOT number (TNI, 2026-10-26: answer to PR
// question).
const USDOT_NO = 'No - and the customer will not have a USDOT number';
const intakeUsdotNo = (r) =>
  !r.applicant.dot &&
  r.applicant.mcDotWithin60Days !== true &&
  ((r.applicant.mcDotWithin60Days === false && !r.applicant.mc) || r.applicant.noDot === true);
export const hasUsdot = (r) =>
  ntlNoDotFilings(r)
    ? USDOT_NO
    : r.applicant.dot
      ? 'Yes - the customer has a USDOT number'
      : r.applicant.mcDotWithin60Days === true
        ? 'Not Yet - but the customer has applied/will apply for a USDOT number within 60 days'
        : intakeUsdotNo(r)
          ? USDOT_NO
          : null;
export const hasUsdotSource = (r) =>
  ntlNoDotFilings(r) && !intakeUsdotNo(r) ? 'standard' : 'derived';
export const dotOnQuote = (r) => !!r.applicant.dot && !ntlNoDotFilings(r);
export const hasUsdotNote = (r) =>
  hasUsdot(r) != null
    ? null
    : r.applicant.mc
      ? 'The intake has an MC number but no USDOT number: answer it yourself.'
      : "The intake has no USDOT number and doesn't say whether one is expected within 60 days: answer it yourself.";
