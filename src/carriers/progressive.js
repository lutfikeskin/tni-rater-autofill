// @ts-check
// Progressive commercial auto, ForAgentsOnly (clpolicy.foragentsonly.com).
//
// The quote flow is an ExtJS 6 + Duck Creek ("DCT") single-page app. A rule finds its question by
// what it is, on its page (onPage): the field's data-model name (`field`, Duck Creek's fieldref,
// "RiskInput.VIN"), else the question's text (`ask`, or the `label` regex). Never by the question
// id in the element id: Progressive renumbered every question on 2026-10-07 (Agent Code 18F became
// 1C6) and ids kept from before named other questions. `q` is the id the rule was written from,
// kept only as the rule's name (its path progressive.q<q>, which logs and reviews use).
// `field` names come from saved pages (layouts/fao-html, IA, 2026-10-02); the rest find their
// question by its text until a layout records its fieldref. Mapped from live MD for-hire
// expediter quotes (captures/progressive/). Questions that exist only in other states or for
// other products are skipped when absent. Unmapped questions require agent review; only
// the narrow, reviewed label rules below are used as fallbacks.
//
// Checked against a full saved IA quote (2026-10-02, layouts/fao-html and fao-pdf, kept local):
// every question shown on Business Owner Info, Most Common Vehicles, Add Vehicle, Vehicle and
// Driver Summary, Add Driver, More About Business, Coverages & Rates and Change Payment Plan has
// a rule here (53 of 53). The saved pages hold no combo option lists (Progressive loads them at
// runtime) and no hidden follow-up questions (it builds those on its server when revealed).
//
// Rules either read a record path, or compute a value with `value(record, active)` when
// Progressive words the answer differently from the intake form. `note` rules are questions the
// agent must answer themselves; they're marked, never filled.
//
// Every rule that computes an answer says where it comes from (`source`, plan.js): `intake`,
// `derived` from intake facts, a TNI `standard` (coverage and workflow choices, the agent's own on
// live quotes, marked "standard" in the panel and check items in review mode), or a `fact` /
// `attestation` the intake doesn't supply, which is never filled and left to the agent with a note.
// A `clientFact` rule (USDOT, loan / lease) is the agent's too, never the AI's, when the intake
// doesn't answer it.

import { companyName, companyStructure, companyStructureWarn, companyStructureNote, sameCarrier, priorPolicyCurrent, currentNoPopAuto, untypedCarrierPolicy, noCargoDeductible, CARGO_DEDUCTIBLE_NOTE, cargoCommodity, carPartsMixedNote } from '../util.js';
import { ownerDrives, ownerDrivesSource, ownerDrivesWarn, ownerDailyOps, ownerDailyOpsSource, driverExcluded, owner, ownerDobNote } from '../answers/owner.js';
import { glRequested, glUnrequested, glAnswer, GL_OIL_GAS, interchangeRequested, interchangeUnrequested, INTERCHANGE_TRAILERS, interchangeLimitPick, interchangeLimitRaised,
  interchangeLimitNote as sharedLimitNote, interchangeLimitSource as sharedLimitSource, interchangeTrailerType, interchangeTypeSaid } from '../util.js';
import { isLongHaul, cdlStandard, cdlAnswer, ntlNoDotFilings, ntlUndecided, ntlDotFilingsHold, ntlHeld as held, ntlHoldOr as holdOr } from '../normalize.js';
import { HAZ_HAUL, otherNotes } from '../util.js';
import { filingsIntent } from '../answers/filings.js';
import { EXPEDITER, FREIGHT_HAULER, isExpediter, isFreightHauler, isGeneralFreightHauler } from '../answers/classes.js';
import { STANDARDS, usd, usdK } from '../standards.js';
import { garagingIs } from '../answers/state.js';
import { registrationDigits } from '../shared/parse.js';
import { streetLine, streetParts, zipValue } from '../shared/address.js';
import { recentModel, vehicleValueNote, vehicleFinancing, vehicleFinancingNote, trailerFinancing, trailerFinancingNote } from '../answers/vehicles.js';
import { incidentRowNote } from '../answers/claims.js';
import { defensiveMention, militaryCourse } from '../answers/courses.js';
import { phoneDigits, phoneNote } from '../answers/contact.js';
import { currentlyInsuredAnswer, currentlyInsuredSource, currentlyInsuredNote, continuousCoverageAnswer, continuousCoverageSource, continuousCoverageNote, priorLimit, priorBoxValue, priorBoxIgnored, priorBoxSource, priorBoxNote } from '../answers/insurance.js';

// The intake's current bodily injury limit in Progressive's words: its "State Minimum" is the
// list's "State Minimum or less" (the maintainer, 2026-11-07), not a fallback match to check.
const priorLimitAliases = (r) => (/^state minimum$/i.test(priorLimit(r) ?? '') ? ['State Minimum or less'] : []);

// TNI's standard coverages (src/standards.js), as Progressive's options write them. The rules'
// `std` (CarrierRule `std`) write any amount the same way; test/std-metadata.test.mjs holds them to
// the rules.
// A million and up as Progressive lists it: "$1 million CSL" (captured layouts), not "$1000k CSL".
const umCsl = (/** @type {number} */ a) => (a >= 1_000_000 ? `$${a / 1_000_000} million CSL` : `${usdK(a)} CSL`);
const deductible = (/** @type {number} */ a) => `${usd(a)} Deductible`;
const rental = (/** @type {{ perDay: number, max: number }} */ r) => `${usd(r.perDay)} per day, ${usd(r.max)} max`;
const medPay = (/** @type {number} */ a) => `${usd(a)} per person`;
const glass = (/** @type {number} */ a) => [`${deductible(a)} w/ $0 Glass Deductible`];
const UM_CSL = umCsl(STANDARDS.umCsl);
const DEDUCTIBLE = deductible(STANDARDS.deductible);
const RENTAL = rental(STANDARDS.rental);
const MED_PAY = medPay(STANDARDS.medPay);

/** @import { CarrierAction, CarrierConfig, CarrierRule } from '../../types.js' */

// Values that Progressive asks the agent to attest to must come from an explicit intake field.
// Keep these helpers conservative: an absent value is a review item, not a reason to guess.
const explicitBoolean = (record, path) => {
  const [head, ...tail] = path.split('.');
  let value = record?.[head];
  for (const part of tail) value = value?.[part];
  return typeof value === 'boolean' ? value : null;
};

// "Is the customer currently insured with Progressive Commercial Auto?" Yes only when the
// intake's current-insurance section is a Progressive *commercial* auto policy, not expired. A
// Progressive personal auto policy doesn't count. Progressive misspelled or with a suffix
// ("Progresive", "Progressive Commercial") is Progressive (sameCarrier; TNI, 2026-10-26, W44-06).
// Without a limit or a usable expiration date too (TNI, 2026-10-26: answer to PR question 9, by
// W44-29's proof of prior: priorPolicyCurrent), TNI's answer, a standard: it used to be No unless
// both were filled. An expired policy stays No. A Progressive policy whose type is left blank is the
// agent's, a `fact` with a note that the type isn't on the intake, dated or undated (TNI,
// 2026-10-26: answer to PR question R9: untypedCarrierPolicy): it used to be No. An expired one of
// no type is No again, `derived`, as any expired Progressive policy: an expired policy isn't current
// (TNI, 2026-10-26: answer to PR question T10: priorPolicyCurrent). The red warning still shows.
const untypedProgressive = (r) => untypedCarrierPolicy(r.priorInsurance?.[0], 'progressive') && priorPolicyCurrent(r);
const insuredWithProgressive = (r) => {
  const p = r.priorInsurance?.[0];
  if (untypedProgressive(r)) return null;
  if (!/commercial\s+auto/i.test(p?.type ?? '')) return false;
  if (currentNoPopAuto(r, p)) return null;
  return sameCarrier(p.carrier, 'progressive') && priorPolicyCurrent(r, p);
};
const insuredWithProgressiveSource = (r) => {
  const answer = insuredWithProgressive(r);
  if (answer === null) return 'fact';
  const p = r.priorInsurance?.[0];
  return answer && !(p.limit && /^\d{2}\/\d{2}\/\d{4}$/.test(p.expiration ?? '')) ? 'standard' : 'derived';
};
const insuredWithProgressiveNote = (r) => (untypedProgressive(r)
  ? 'The intake\'s current policy is with Progressive, but its policy type isn\'t on the intake: answer it yourself.'
  : insuredWithProgressive(r) === null ? 'NO POP does not identify the insurer. Confirm whether the commercial auto policy is with Progressive.' : null);

// After a USDOT lookup Progressive offers the registered business name / address as a choice,
// next to "Enter a different …". Agents pick the registered one. Without a USDOT number there is
// no such choice: the manual boxes are the only option and get the intake's values (below and
// in the reviewed address rules).
const registered = (prefer) => ({ kind: 'pick-not', source: 'standard', tni: 'progressive.registered-name', value: () => ({ not: '^enter a different', prefer }), ignore: (r) => !registrationDigits(r.applicant.dot) });
const businessNames = (r) => [companyName(r.applicant.name) || r.applicant.owner1].filter(Boolean);
// A vehicle or trailer ZIP with none on the intake: Progressive's own value is left as it is,
// and only a field still empty when the fill ends is the agent's.
const noIntakeZip = (r) => !r.garaging?.zip;
const vehicleZipNote = (r) => (noIntakeZip(r) ? 'The intake has no garaging ZIP and Progressive left this empty: enter where the vehicle is kept.' : null);


// "Had the vehicle less than one year": TNI's standard No (2026-10-19), except for a vehicle of this
// model year or later (src/answers/vehicles.js recentModel): that one is the agent's to ask the client.
const ownedUnderYearSource = (r, a) => (recentModel(r, a) ? 'fact' : 'standard');
const ownedUnderYearNote = (r, a) => (recentModel(r, a)
  ? `This vehicle is a ${recentModel(r, a).year} model, so it may have been bought less than a year ago: ask the client and answer it yourself.`
  : null);

// Loan / lease (src/answers/vehicles.js), as Progressive's options write it; null is the agent's.
const LOAN_LEASE = { loan: 'Yes - Loan', lease: 'Yes - Lease', owned: 'No' };
const loanLease = (r) => LOAN_LEASE[vehicleFinancing(r)] ?? null;
const trailerLoanLease = (r) => LOAN_LEASE[trailerFinancing(r)] ?? null;
const trailerValueNote = (r, a) => {
  const v = r.trailers?.[a.trailers ?? 0]?.value;
  return v != null && typeof v !== 'number' ? `The intake's trailer value "${v}" isn't a dollar amount: enter it yourself.` : null;
};

// The trailer's pages carry the vehicle's data-model names (RiskInput.VIN, RiskInput.Radius…):
// the vehicle's questions are never looked for there, and the trailer's only there.
const TRAILER_PAGES = ['MostCommonTrailers', 'AddTrailer'];
/** @param {CarrierRule} rule @returns {CarrierRule} */
const offTrailerPages = (rule) => ({ ...rule, notPages: TRAILER_PAGES });
// Add Trailer's Make list without the intake's make.
const TRAILER_MAKE_UNOFFERED = 'Progressive doesn\'t list the intake\'s trailer make: pick it yourself, the same maker under another spelling if it is listed, else Not Listed (the intake\'s make then goes into Enter Trailer Make).';

// The quote's state is the garaging state (as the quote on Progressive's home page is started).
const isFlorida = (r) => garagingIs(r, 'FL');
const isArkansas = (r) => garagingIs(r, 'AR');
const isTexas = (r) => garagingIs(r, 'TX');
const isMaryland = (r) => garagingIs(r, 'MD');

// A trailer's attached equipment: the intake's amount when it gives one (not "N/A" or 0), else
// none (TNI standard: "Trailer has no equipment").
const trailerEquipment = (r) => (r.trailerInfo?.equipTrailer > 0 ? r.trailerInfo.equipTrailer : null);
// "Trailer has no equipment": TNI's standard with no value on the intake; derived from a value.
const trailerEquipmentSource = (r) => (r.trailerInfo?.equipTrailer == null ? 'standard' : 'derived');

// A driver the intake marks excluded ("Excluded" in their license-number box, normalize.js; or set
// in client details). TNI (2026-10-20): the exclude question is Yes for them. The owner's row when
// the intake says the owner doesn't drive counts too (TNI, 2026-10-26: answer to PR question, R1:
// answers/owner.js driverExcluded). The owner's row is the first, whatever its name (TNI, 2026-10-27: answer
// to PR question V4); a later row with the owner's name is excluded only by its own mark. It stays
// an excluded driver here, also marked over a blank box or a Yes (V3: only GEICO leaves it out).
const excludedDriver = (r, a) => driverExcluded(r, r.drivers?.[a.drivers ?? 0]);

// TNI (2026-10-07): the defensive driver discount is No unless the intake's description box says
// the driver took a course (or the Additional Notes box does); then it's the agent's
// (answers/courses.js defensiveMention). KY's wording asks about an Armed Forces course (W44-32): a
// course the notes mention that isn't said to be military doesn't change its No (TNI, 2026-10-26:
// answer to PR question); one that is stays the agent's (militaryCourse).
const ARMED_FORCES_COURSE = { field: 'DriverInput.DefensiveDriverDiscount', label: 'armed forces' };
// Progressive's telematics field asks about telematics devices or about dashcams (W45-01).
const TELEMATICS_DEVICES = { field: 'TelematicsInput.MandatoryExistingDevices', label: 'telematics' };
const DASHCAMS = { field: 'TelematicsInput.MandatoryExistingDevices', label: 'dashcam' };
// Its vendor question, shown after a Yes there, asks for the telematics vendor or the ELD
// provider, or for the dashcam vendor (W48-10).
const ELD_VENDOR = { field: 'PolicyInput.ELDProvider', label: 'telematics vendor|electronic logging device|\\beld\\b' };
const DASHCAM_VENDOR = { field: 'PolicyInput.ELDProvider', label: 'dashcam' };
// TNI, 2026-11-13, W48-10: the vendor is the intake's ELD brand when Progressive lists that
// vendor (the same name, case, punctuation, spacing and Inc / LLC aside: `matchName`); no brand, or
// one Progressive doesn't list, is the agent's, with the brand quoted. Never Other, Undecided or a
// near vendor on our own: an intake brand reading so is the agent's too.
const eldBrand = (r) => String(r.operations?.eldBrand ?? '').trim() || null;
const notAVendor = (brand) => /^(other|undecided|none|n ?a|unknown|not sure)\b/.test(String(brand).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
const eldVendor = (r) => (eldBrand(r) && !notAVendor(eldBrand(r)) ? eldBrand(r) : null);
const eldVendorNote = (r) => (!eldBrand(r) ? 'The intake gives no ELD brand: choose the customer\'s telematics vendor yourself.'
  : eldVendor(r) ? null : `The intake's ELD brand is "${eldBrand(r)}", not a vendor to pick: choose the customer's telematics vendor yourself.`);
const eldVendorUnoffered = (r) => `Progressive doesn't list the intake's ELD brand "${eldBrand(r)}": choose the customer's telematics vendor yourself (not Other or a similar name unless the client confirms it).`;

// A driver's accidents, claims or violations: the claims box's Yes or No. TNI (2026-10-19, after a
// live run): when it gives neither, No (standard) unless the intake's notes (the claims box's
// other lines, the Additional Notes box) mention one; then it's the agent's. A sentence that only
// denies them ("No claims or violations in the last 5 years", "Clean record", "N/A") is no mention,
// and neither are claim-free, loss runs or a loss payee. An SR-22 (filed after a DUI, driving
// uninsured or too many points) counts as a mention too.
const CLAIM_WORDS = '(?:prior\\s+)?(?:accidents?|claims?|violations?|tickets?|citations?|losses|incidents?)';
const CLAIM_WORD = /\b(?:accidents?|claims?(?![- ]?free)|violations?|tickets?|citations?|infractions?|speeding|reckless|careless|dui|dwi|owi|crash(?:es)?|wrecks?|collisions?|rear[- ]?ended|fender[- ]?benders?|hit[- ]and[- ]run|hit\s+(?:a|an|another|by|someone)|convictions?|convicted|suspen\w*|revoked|revocation|sr[- ]?22|\d+\s*(?:pts?|points?)|points?\s+on|at[- ]fault|totall?ed|incidents?|loss(?:es)?(?!\s*(?:runs?|payees?|payable)))\b/i;
const CLAIM_DENIAL = new RegExp(`^(?:(?:no|none|zero|0|never had(?: any)?)(?:\\s+${CLAIM_WORDS}(?:\\s*(?:,|/|&|or|and|nor)\\s*${CLAIM_WORDS})*)?(?:\\s+(?:in|for|within|during)\\s+(?:the\\s+)?(?:last|past)\\s+\\d+\\s+(?:years?|yrs?))?|n/?a|clean(?:\\s+(?:record|mvr|driving record))?)$`, 'i');
const claimMention = (r) => String(otherNotes(r) ?? '').split(/[\n.;]+/).map((s) => s.trim())
  .find((s) => CLAIM_WORD.test(s) && !CLAIM_DENIAL.test(s))?.slice(0, 80) ?? null;
const claimSignal = (r) => {
  const m = claimMention(r);
  return m ? `the intake's notes mention one ("${m}")` : r.operations?.needSr22 === true ? 'the intake says an SR-22 is needed' : null;
};
const hasClaims = (r) => (typeof r.claims?.hasClaims === 'boolean' ? r.claims.hasClaims : claimSignal(r) ? null : false);
const hasClaimsSource = (r) => (typeof r.claims?.hasClaims === 'boolean' ? 'intake' : claimSignal(r) ? 'derived' : 'standard');
const hasClaimsNote = (r) => (typeof r.claims?.hasClaims !== 'boolean' && claimSignal(r)
  ? `The claims box doesn't start with Yes or No, and ${claimSignal(r)}: answer it yourself.`
  : null);

// The incident rows Yes opens on Add Driver: [q, field, question, what it asks], a step per row up
// to INCIDENT_ROWS (a row past them stays an unfamiliar question).
const INCIDENT_ROWS = 6;
const INCIDENT_FIELDS = [
  ['29C3', 'AccidentsViolationsInput.DateOfIncidentDup', 'Date of Incident', 'date'],
  ['29C5', 'AccidentsViolationsInput.DateOfIncident', 'Date of Incident', 'date'],
  ['29C7', 'AccidentsViolationsInput.IncidentInput', 'Incident', 'type'],
];
const INCIDENT_NOTE = incidentRowNote('each incident\'s date and type');

// Hazardous material placard: the intake's answer. TNI (2026-10-19, after a live run): left blank,
// No (standard) unless the intake says they haul hazardous material, or what they haul names
// something that may be (fuel, propane, chemicals…; "non-hazardous" and "no hazmat" don't count);
// then it's the agent's, with a note saying why.
const hazPlacardNote = (r) => {
  if (typeof r.operations.hazPlacard === 'boolean') return null;
  if (r.operations.hazmat === true) return 'The intake says they haul hazardous material but doesn\'t answer the placard question: answer it yourself.';
  const what = String(r.operations.whatHaul ?? '');
  return HAZ_HAUL.test(what) ? `What they haul ("${what.slice(0, 60)}") may need a placard, but the intake doesn't answer the placard question: answer it yourself.` : null;
};
const hazPlacard = (r) => (typeof r.operations.hazPlacard === 'boolean' ? r.operations.hazPlacard : hazPlacardNote(r) ? null : false);
const hazPlacardSource = (r) => (typeof r.operations.hazPlacard === 'boolean' ? 'intake' : hazPlacardNote(r) ? 'derived' : 'standard');

// Farthest one-way distance: "Unlimited" / long haul becomes 501 miles, which picks "More than
// 500 miles". A trailer goes as far as the vehicle (TNI).
const radiusMiles = (r) => r.operations.radiusMiles ?? (isLongHaul(r.operations.radius) ? 501 : null);

// The vehicle's permanently attached equipment, from the intake (operations.equipVehicle, one
// answer for all the vehicles). None or up to $2,000: TNI's standard band "$0 to $2,000" and
// "Vehicle has no equipment". More: no-equipment No, the amount entered, and the band (whose
// options haven't been seen for a larger amount) is the agent's.
const vehicleEquipment = (r) => (r.operations?.equipVehicle > 0 ? r.operations.equipVehicle : null);
const equipmentOver = (r) => vehicleEquipment(r) > 2000;
const equipment = (r) => (equipmentOver(r) ? null : '$0 to $2,000');
// "Vehicle has no equipment": with no value on the intake (blank or unreadable, such as N/A) it is
// TNI's standard (like the band); a value on the intake ($0 to $2,000: Yes, more: No) is derived
// from it.
const equipmentSource = (r) => (r.operations?.equipVehicle == null ? 'standard' : 'derived');
const equipmentNote = (r) => (equipmentOver(r) ? `The intake's attached equipment value is $${vehicleEquipment(r).toLocaleString('en-US')}: pick the band that covers it yourself.` : null);

const cargo = (r) => {
  const c = r.coverage;
  if (c.cargo === false) return 'Not selected';
  // No deductible on the intake: the agent's (TNI, 2026-10-27; from 2026-10-01 it was $1,000).
  return c.cargoLimit && !noCargoDeductible(r) ? `$${c.cargoLimit}/$${c.cargoDeductible}` : null;
};
// The deductible is a client fact: without it the limit is the agent's alone, never Luna's.
const cargoSource = (r) => (r.coverage.cargo !== false && noCargoDeductible(r) ? 'fact' : 'derived');

// What the intake calls the freight -> Progressive's commodity category and commodity: TNI's
// (cargoCommodity in util.js: car or auto parts, then general freight), else the agent's.
const commodity = cargoCommodity;

// Filings: Yes when the intake says so. On the Filings page the standard answer is "all vehicles on
// this quote" = Yes; ticking Federal makes Progressive tick MCS-90 itself, so MCS-90 is left as the
// page sets it.
const filings = (r) => (r.operations.filingsRequired === true ? true : r.operations.filingsRequired === false ? false : null);
// The Filings page's Federal (a federal liability filing: MCS-90 comes with it) from the intake's
// "which filings", read as every carrier reads them (filingsIntent, src/answers/filings.js; TNI,
// 2026-11-07, the maintainer, audit CARR-01): ticked for a federal liability filing, unticked for
// state filings only. A cargo-only request ("Federal BMC-34"), a box that doesn't say which, or one
// naming only an SR-22 or FR-44 leaves it to the agent (`fact`), with a note. The page shows only
// after filings required Yes, so a blank or No keeps `filings`.
const federalIntent = (r) => (filings(r) === true && !ntlNoDotFilings(r) ? filingsIntent(r.operations.filingsWhich) : null);
const federalFiling = (r) => (ntlNoDotFilings(r) ? false : federalIntent(r) ? federalIntent(r)?.liability ?? null : filings(r));
const filingsQuoted = (r) => `"${String(r.operations.filingsWhich ?? '').trim().slice(0, 40)}"`;
const federalFilingNote = (r) => {
  const intent = federalIntent(r);
  if (!intent || intent.liability != null) return null;
  if (intent.open === 'cargo-conflict') return `The intake's filings (${filingsQuoted(r)}) both ask for a cargo filing and rule one out, so whether "federal" means a liability filing is yours to answer.`;
  if (intent.open === 'cargo') return `The intake's filings (${filingsQuoted(r)}) name a cargo filing, which isn't a liability filing: whether the Federal filing (with MCS-90) is needed is yours to answer.`;
  if (intent.open === 'sr-fr-only') return `The intake names only ${filingsQuoted(r)}, which isn't a federal filing: answer it yourself.`;
  return String(r.operations.filingsWhich ?? '').trim() ? `The intake's filings (${filingsQuoted(r)}) don't say state or federal: answer it yourself.`
    : 'The intake says filings are required but not which: answer it yourself.';
};
// State filings only: Federal is unticked, and the State box is left as the page has it (TNI's
// Filings page standard), so the agent is told to tick it.
const stateOnlyWarn = (r) => (federalIntent(r)?.liability === false && federalIntent(r)?.state
  ? `The intake's filings (${filingsQuoted(r)}) name only a state filing: Federal is left unticked, and Progressive's State box is yours to tick.` : null);
// A blank "filings required" with filings named, or an SR-22 needed (a state filing), is the agent's.
const filingsHint = (r) => (r.operations.filingsRequired != null ? null
  : r.operations.filingsWhich ? `names filings ("${String(r.operations.filingsWhich).slice(0, 40)}")`
    : r.operations.needSr22 === true ? 'says an SR-22 is needed' : null);
const filingsNote = (r) => (ntlNoDotFilings(r) ? null : r.operations.filingsRequired === true && !r.applicant.dot
  ? 'Filings are requested but the intake has no USDOT number; Progressive may not allow filings without one.'
  : filingsHint(r) ? `The intake leaves "filings required" blank but ${filingsHint(r)}: answer it yourself.` : null);
// "Are state or federal filings required?" TNI (2026-10-19, after a live run): left blank on an
// intake with no USDOT or MC number, No (standard), also when the intake says one is coming
// within 60 days (TNI, 2026-10-19; the USDOT question then says "Not Yet"). With either number, No
// too, as on every carrier (TNI, 2026-10-26: answer to PR question, replacing the 2026-10-19 rule
// that left it to the agent), except on a quote that is or may be NTL (W44-28's). Filings named or an
// SR-22 needed leave a blank to the agent. (The Filings page's answers keep `filings`: that page
// shows only after a Yes. `filingsBlankNoNumber` keeps the 2026-10-19 rule's name.)
const filingsBlankNoNumber = (r) => r.operations.filingsRequired == null && (notNtl(r) || (!r.applicant.dot && !r.applicant.mc)) && !filingsHint(r);
// An NTL quote (TNI, 2026-10-26, W44-28: "US DOT is not added and filings not added if its NTL, in
// every case"): No, whatever the intake asks; the intake's own No stays the intake's (`derived`).
// The Federal filing on the Filings page (reached only after a Yes) is No there too.
const ntlNoFilings = (r) => ntlNoDotFilings(r) && r.operations.filingsRequired !== false;
const filingsAsked = (r) => (ntlNoDotFilings(r) || filingsBlankNoNumber(r) ? false : filings(r));
// (TNI, 2026-10-26: answers to PR questions) NTL with primary auto liability too, or NTL mentioned
// and not answered yet: the USDOT and filings questions (`1ED`, `1F3`, `CA`, the Federal filing)
// are the agent's, with a note saying why (`ntlDotFilingsHold`), and Verify USDOT isn't clicked.
// Business Owner Info comes before Rates, so the USDOT number waits for the NTL answer there too.
// `held` / `holdOr`: src/normalize.js ntlHeld / ntlHoldOr, shared by the carriers.
const filingsSource = (r) => (ntlNoFilings(r) || filingsBlankNoNumber(r) ? 'standard' : 'derived');
const usesEld = (r) => explicitBoolean(r, 'operations.usesEld');
const eldNote = (r) => (usesEld(r) == null ? 'The intake does not answer the ELD question.' : null);
const cargoNote = (r) => (r.coverage.cargo === true && !r.coverage.cargoLimit
  ? 'Cargo was requested without a limit; an agent must choose it.'
  : r.coverage.cargo !== false && noCargoDeductible(r) ? CARGO_DEDUCTIBLE_NOTE : null);
// General liability the intake asks for (Requested coverage). TNI (2026-10-20, after an AR run
// that recorded the open section): the "+" in the General Liability row adds it (openGl), its
// questions get TNI's standard answers (glQuestion), the limit is the intake's, else TNI's
// default $1M per occurrence / $2M aggregate (the Intake step warns too: gl-limit.missing), and
// Done with this coverage closes it (doneGl) before the bill plan.
const GL_DEFAULT_LIMIT = '$1M/$2M';
// The intake's limits Progressive offers (it lists $1M/$1M and $1M/$2M only).
const GL_OPTIONS = { '$1M/$2M': '$1,000,000/ $2,000,000 Aggregate' };
// The request, and its section's answers when there is none: util.js (glRequested, glUnrequested).
const glLimitNote = (r) => glUnrequested(r) ?? (r.coverage.glLimit && !GL_OPTIONS[r.coverage.glLimit]
  ? `The intake asks for a ${r.coverage.glLimit} general liability limit, which Progressive doesn't offer ($1M/$1M or $1M/$2M): choose it yourself.`
  : null);
const glLimitWarn = (r) => (!glRequested(r) || r.coverage.glLimit ? null
  : `TNI's default limit, ${GL_DEFAULT_LIMIT} ($1M per occurrence, $2M aggregate), as the intake gives none: confirm it with the client.`);
const glLimit = (r) => GL_OPTIONS[r.coverage.glLimit ?? GL_DEFAULT_LIMIT] ?? null;
// Left to the agent (no GL request, or a limit Progressive doesn't offer): a fact, never Luna's.
const glLimitSource = (r) => (glLimitNote(r) ? 'fact' : r.coverage.glLimit ? 'derived' : 'standard');
const glAddNote = (r) => `The intake asks for general liability: add it with "+" in the General Liability row${glLimit(r) ? `, with ${glLimit(r)}` : ''}, then fill this page again.`;
// A General Liability question no rule knows (its section's five are below): the agent's.
const glNote = () => 'This general liability question isn\'t mapped: answer it yourself.';

// Trailer interchange the intake asks for: TNI's answers on every carrier are util.js's
// (interchangeRequested; the maintainer, 2026-10-28, after an FL run where the agent added it by
// hand). On Progressive: the "+" in the Trailer Interchange row opens it (openInterchange, once
// cargo and GL are done: one "Done with this coverage" at a time); the trailer type is a tile (Add
// Trailer's: TRAILER_TILES), clicked; the limit reads "$50k with a $1,000 Deductible"; Non-Owned
// Trailer Physical Damage is "Matching Trailer Interchange Limits" (standard); then its Done
// (doneInterchange). Without the request nothing runs, and a section the agent opened is theirs.
// The limits Progressive lists: $15k, $20k, then $30k to $250k in $10k steps, each with a $1,000
// or a $2,000 deductible (FL, 2026-10-28). One it doesn't list: the next one up, to confirm (TNI,
// 2026-10-28, for every carrier; until then the agent's).
const INTERCHANGE_LIMITS = [15, 20, ...Array.from({ length: 23 }, (_, i) => 30 + i * 10)].map((k) => k * 1000);
const interchangePick = (r) => interchangeLimitPick(r, INTERCHANGE_LIMITS);
const interchangeLimit = (r) => (interchangePick(r) ? `$${interchangePick(r).amount / 1000}k with a $1,000 Deductible` : null);
const interchangeLimitNote = (r) => sharedLimitNote(r, INTERCHANGE_LIMITS, 'Progressive');
const interchangeLimitSource = (r) => sharedLimitSource(r, INTERCHANGE_LIMITS);
// The trailer type tile: the intake's trailers' type, by Add Trailer's tiles; no type, two types,
// or one without a tile is the agent's pick.
const interchangeTile = (r) => interchangeTrailerType(r, TRAILER_TILES);
const interchangeTileSaid = (r) => interchangeTypeSaid(r, TRAILER_TILES, { carrier: 'Progressive', what: 'tile', shown: (tile) => tile.replace(/^\^|\$$/g, '') });
// Marked to confirm (TNI, 2026-10-28: rare, so the interruption is fine): on the number while the
// section is open, and on the limit, which stays in the row once Done; the next limit up too.
// Non-Owned Trailer Physical Damage matches the interchange limit (TNI, 2026-10-28): "Matching
// Trailer Interchange Limits" where offered, else (a second FL run, 2026-10-28: its list wrote the
// amounts in full, "$50,000 with a $1,000 Deductible") the same limit with the $1,000 deductible.
const nonOwnedPdAliases = (r) => (interchangePick(r) ? [`$${interchangePick(r).amount.toLocaleString('en-US')} with a $1,000 Deductible`] : []);
const interchangeConfirm = (r) => (interchangeRequested(r)
  ? `Trailer interchange: TNI's default of 1 non-owned trailer, and ${interchangeTileSaid(r)}. Confirm them with the client (Edit coverage questions in the Trailer Interchange row changes them).`
  : null);
const interchangeLimitWarn = (r) => [interchangeLimitRaised(r, INTERCHANGE_LIMITS, 'Progressive'), interchangeConfirm(r)].filter(Boolean).join(' ') || null;

// Progressive's business type (and, for trucking, the type of trucker) for what the intake
// calls the business. Expediters are "For Hire Trucking" / "Other For-Hire Trucking".
// The classes the for-hire and business-type answers are written for (answers/classes.js); the
// same patterns gate review mode (supportedClasses), so any other class gets both their notes and the review.
const businessType = (r) => isExpediter(r) ? 'For Hire Trucking' : isFreightHauler(r) ? 'General Freight Hauler' : (r.operations.businessClass ?? null);
const businessAliases = (r) => isGeneralFreightHauler(r) ? ['General Freight Trucking'] : [];
// Search-style business type (TNI, 2026-10-28: KY's Business Type Selection popup and LA's New
// Customer search): for an expediter or a general freight hauler, General Freight Trucking first, For
// Hire Trucking where the list has no General Freight Trucking; neither listed is the agent's, and
// so is any other class. Where the list shows no results yet, "Trucking" is searched for first.
const searchClass = (r) => isExpediter(r) || isFreightHauler(r);
const SEARCH_WORD = 'Trucking';
const searchBusinessType = (r) => (searchClass(r) ? 'General Freight Trucking' : null);
const searchBusinessSource = (r) => (searchClass(r) ? 'standard' : 'fact');
const searchBusinessNote = (r) => (searchClass(r) ? null : `Business type for a ${r.operations.businessClass || 'business of this class'}: pick it yourself (the fill picks it for expediters and general freight haulers only).`);
const SEARCH_UNOFFERED = 'The business type list shows neither General Freight Trucking nor For Hire Trucking, or several options for it: pick it yourself (TNI takes General Freight Trucking, else For Hire Trucking, for expediters and general freight haulers; never another business).';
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
  const found = CLASS_BUSINESS_TYPES.find(([re]) => re.test(String(r.operations.businessClass ?? '').trim()))?.[1] ?? null;
  return found === 'Auto Haulers' && SCRAP_HAUL.test(String(r.operations.whatHaul ?? '')) ? null : found;
};
// The popup's pick the fill makes itself: TNI's standard, else the class's own business.
const popupBusinessType = (r) => searchBusinessType(r) ?? classBusinessType(r);
const popupBusinessSource = (r) => (searchClass(r) ? 'standard' : 'derived');
const popupBusinessNote = (r) => (popupBusinessType(r) ? null
  : `Business type for a ${r.operations.businessClass || 'business of unknown class'}${r.operations.whatHaul ? ` hauling ${r.operations.whatHaul}` : ''}: no exact match. The AI assistant suggests the closest business from the business class and what they haul; check it, or pick it yourself.`);
const popupBusinessUnoffered = (r) => (searchClass(r) ? SEARCH_UNOFFERED : null);
// The popup's own Business Type box and Search (KY), apart from the page's box and Search behind it.
const BECA_POPUP = '.becaPopupPage';
const BECA_POPUP_BOX = `${BECA_POPUP} [fieldref="BECAInput.BusinessTypeTextBox"]`;
// The popup's result list: shown at once in IN and OH, only after a search in KY.
const BECA_RESULTS = { field: 'BECAInput.BusinessTypeLabel' };
// Other business coverages (MoreAboutBusiness): TNI's standard is none (2026-10-10), unless the
// notes say the customer has general liability: the agent marked that they have it
// (coverage.hasGl, from Luna's claims-box card). Then every one of them is the agent's. GL asked
// for under Requested coverage (coverage.gl) alone keeps the standard (TNI, 2026-10-19, after an
// AR run: "None of the above if it's not mentioned in the notes").
const hasGl = (r) => r.coverage?.hasGl === true;
/** @param {CarrierRule} rule @param {boolean | string} standard @param {string} note @returns {CarrierRule} */
const otherCoverage = (rule, standard, note) => ({ ...rule, source: (r) => (hasGl(r) ? 'fact' : 'standard'), tni: 'progressive.other-coverages',
  value: () => standard, note: (r) => (hasGl(r) ? `You marked that the client has general liability: ${note}` : null) });
const OTHER_GROUP = { AA: 'Other business coverages', A7: 'Other business coverages', A8: 'Other business coverages', A9: 'Other business coverages',
  B2: 'Other business coverages (Progressive bundle)', AF: 'Other business coverages (Progressive bundle)', B0: 'Other business coverages (Progressive bundle)' };
// Once For Hire Trucking reveals this question, the agency workflow uses this subtype.
const truckerType = (r) => (isExpediter(r) ? 'Other For-Hire Trucking' : null);
// The business structure from the company name's last word (util.js companyStructure): LLC / Inc /
// Corp is a corporation, no company a sole proprietor (Progressive then shows no business name
// box). LLC inside the name is filled with a warning; a name with none of them is the agent's.
const STRUCTURES = { llc: 'Corporation or LLC / Non-Profit', corp: 'Corporation or LLC / Non-Profit', sole: 'Individual / Sole Proprietor' };
const businessStructure = (r) => STRUCTURES[companyStructure(r.applicant.name).structure] ?? null;
const businessStructureNote = (r) => companyStructureNote(r.applicant.name);
const businessStructureWarn = (r) => companyStructureWarn(r.applicant.name);
// Hauls goods for hire: the expediters and freight haulers the rules were written for do. Any other
// business class is the agent's (review mode covers its standard answers).
const forHire = (r) => (isExpediter(r) || isFreightHauler(r) ? true : null);
const forHireNote = (r) => (forHire(r) == null ? `Whether a ${r.operations.businessClass || 'business of this class'} hauls goods for hire isn't known: answer it yourself.` : null);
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
const intakeUsdotNo = (r) => !r.applicant.dot && r.applicant.mcDotWithin60Days !== true
  && ((r.applicant.mcDotWithin60Days === false && !r.applicant.mc) || r.applicant.noDot === true);
const hasUsdot = (r) => (ntlNoDotFilings(r) ? USDOT_NO : r.applicant.dot ? 'Yes - the customer has a USDOT number'
  : r.applicant.mcDotWithin60Days === true ? 'Not Yet - but the customer has applied/will apply for a USDOT number within 60 days'
    : intakeUsdotNo(r) ? USDOT_NO : null);
const hasUsdotSource = (r) => (ntlNoDotFilings(r) && !intakeUsdotNo(r) ? 'standard' : 'derived');
const dotOnQuote = (r) => !!r.applicant.dot && !ntlNoDotFilings(r);
const hasUsdotNote = (r) => (hasUsdot(r) != null ? null
  : r.applicant.mc ? 'The intake has an MC number but no USDOT number: answer it yourself.'
    : 'The intake has no USDOT number and doesn\'t say whether one is expected within 60 days: answer it yourself.');

// Rates as TNI agents work it: after coverages, wait for a current premium before opening bill
// plan options. Choose automatic payments, return to Rates, then open Print, Email, Fax.
// Recalculate only if stale, both before billing and on return.
// With NTL the whole page is the agent's, Recalculate and Print too, until the
// NTL section has been seen on a live quote (an earlier bill plan visit must not let them run
// while its new questions are open).
// An NTL mention in the claims box the agent hasn't answered yet (Yes or No) is not a No: Rates
// waits for it like for NTL itself.
// Luna's NTL flag for a line the words don't catch ("bobtale", "N.T.L.") counts too (claims.aiNtl):
// `ntlUndecided` in normalize.js, which holds the USDOT and filings questions too.
const notNtl = (r) => r.coverage.ntl !== true && !ntlUndecided(r);
// An NTL quote asking for neither cargo nor general liability: the fill does Rates as on any quote
// (the maintainer, 2026-10-26, live run: NTL, then Done with this coverage, Recalculate, the bill
// plan, Print, Email, Fax, as on a quote without NTL). With cargo or GL too (a check on the
// intake: an NTL client's motor carrier usually covers the cargo), Rates after NTL is the agent's.
const ntlOnly = (r) => r.coverage.ntl === true && r.coverage.cargo !== true && r.coverage?.gl !== true;
const ratesOurs = (r) => notNtl(r) || ntlOnly(r);
// Trailer interchange the intake asks for is added on an NTL quote too (TNI, 2026-10-28: a customer
// can add it to an NTL quote): on NTL alone after NTL's Done, before Rates; with cargo or GL too it
// is the agent's, with the rest of Rates (ntlRates says so).
const interchangeOurs = (r) => interchangeRequested(r) && ratesOurs(r);
const ntlInterchange = (r) => (interchangeRequested(r) ? ', trailer interchange' : '');
// What the rates helpers wait for: cargo, GL and trailer interchange closed, or on an NTL quote its Done; the liability
// limit resolved, or on an NTL quote its NTL limit (Bodily Injury stays Not selected there).
const ratesAfterActions = (r) => (r.coverage.ntl === true ? ['doneNtl', ...(interchangeOurs(r) ? ['doneInterchange'] : [])] : [...(r.coverage.cargo ? ['doneCargo'] : []), ...(r.coverage?.gl === true ? ['doneGl'] : []), ...(interchangeRequested(r) ? ['doneInterchange'] : [])]);
const ratesAfter = (r) => (r.coverage.ntl === true ? [NTL_LIMIT] : ['coverage.autoLiabLimit']);
const ratesAfterAny = (r) => (r.coverage.ntl === true ? [NTL_LIMIT] : ['coverage.autoLiabLimit', 'progressive.q2150', 'progressive.q216F']);
const NTL_LIMIT = 'progressive.q1DF2';
// Trailer interchange's limit: in its section (21DD) and in its row once Done (21B8), one data-model name.
const INTERCHANGE_LIMIT = 'progressive.q21DD';
// Non-Owned Trailer Physical Damage's own number of non-owned trailers (its section added alone).
const NON_OWNED_COUNT = 'progressive.qNP21EB';

const PRINT_EMAIL_FAX = '^print(,? ?[/,]? ?e-?mail)?(,? ?[/,]? ?(and |or )?fax)?$';
// The link under the liability coverage that opens the Non-Trucking Liability section.
const ADD_NTL = '^add non-?trucking liability( instead)?\\??$';
// Later Rates helpers wait while an NTL added on this quote is still there after the agent set it
// back to No (until the page offers Add NTL again).
const NTL_HOLD = ['ntlStillAdded'];
// The open Motor Truck Cargo section, by its fields' data-model names (fieldref): its questions,
// and a commodity row (its category or commodity list, filled or blank). Neither is on the page
// while the section is closed (saved Rates pages, 2026-10).
const CARGO_SECTION = '[fieldref^="MotorTruckingCargoInput."]';
const COMMODITY_ROW = '[fieldref="MTCargoCommodityCategories.MTCargolistOfCommodityCategories"], [fieldref="MTCargoCommodityCategories.MTCargoListOfCommodities"]';
const GL_SECTION = '[fieldref^="GeneralLiabilityInput."]';

// A small, reviewed label fallback for practice layouts and carrier redraws that omit a Duck
// Creek question id. Keep optional contact fields and unvalidated GL out of this list.
/** @type {CarrierRule[]} */
const SAFE_LABEL_RULES = [
  { concept: 'driver.name', path: 'drivers[].first', label: '^(driver )?first name$', not: 'business|company|agent|producer' },
  { concept: 'driver.name', path: 'drivers[].last', label: '^(driver )?last name$', not: 'business|company|agent|producer' },
  { concept: 'driver.dob', path: 'drivers[].dob', label: 'birth|\\bdob\\b' },
  { concept: 'driver.license-state', path: 'drivers[].licenseState', label: '(driver.?s? )?(license|licence|dl) state|state of (the )?(license|licence|dl)' },
  { concept: 'driver.license-number', path: 'drivers[].licenseNumber', label: '(driver.?s? )?(license|licence|dl) (number|no|num|id)', not: 'state|year|date|status|type|class|cdl' },
  // VIN lookup owns these read-only values. Verify them against the intake when present, never
  // type over the server-decoded result.
  { concept: 'vehicle.year', path: 'vehicles[].year', label: '^(vehicle |model |truck )?year$', not: 'trailer', verifyOnly: true, notPages: TRAILER_PAGES },
  { concept: 'vehicle.make', path: 'vehicles[].make', label: '^(vehicle |truck )?make$', not: 'trailer', verifyOnly: true, notPages: TRAILER_PAGES },
  { concept: 'vehicle.model', path: 'vehicles[].model', label: '^(vehicle |truck )?model$', not: 'trailer|year', verifyOnly: true, notPages: TRAILER_PAGES },
  { concept: 'vehicle.vin', path: 'vehicles[].vin', label: '\\bvin\\b|vehicle identification', not: 'trailer', notPages: TRAILER_PAGES },
  { concept: 'vehicle.value', path: 'vehicles[].value', label: 'stated (value|amount)|(vehicle|truck|unit) value|actual cash value|cost new|^value$', not: 'trailer|cargo|equipment', notPages: TRAILER_PAGES },
  { concept: 'business.address', path: 'garaging.street', label: '(street|garaging|mailing|physical|business)? ?address( line)?( 1)?$|^street', not: 'e ?mail|web|\\bip\\b|2|city|state|zip' },
  { concept: 'business.address', path: 'garaging.unit', label: 'address (line )?2|\\bapt\\b|apartment|suite|\\bunit (number|no)\\b|^unit$', ignore: (r) => !r.garaging?.unit },
  { concept: 'business.address', path: 'garaging.city', label: '\\bcity\\b' },
  { concept: 'business.address', path: 'garaging.zip', label: '\\bzip|postal', source: 'derived', value: zipValue },
  { concept: 'operations.radius', path: 'operations.radius', label: 'radius|miles from (garag|home)' },
  { concept: 'operations.hazmat-placard', path: 'operations.hazPlacard', label: 'placard', kind: 'bool', source: hazPlacardSource, tni: 'general.hazmat-placard', value: hazPlacard, note: hazPlacardNote },
  { concept: 'operations.personal-use', path: 'operations.personalUse', label: 'personal use' },
  { concept: 'coverage.liability', path: 'coverage.autoLiabLimit', label: '(auto |bodily injury |combined single |csl )?liability limit|^bi limit|combined single limit', not: 'general|cargo' },
  { concept: 'prior.limit', path: 'priorInsurance[0].limit', label: '(prior|current|previous).*liability.*limit', clientFact: true, source: priorBoxSource, value: priorBoxValue('limit'), choiceAliases: priorLimitAliases, ignore: priorBoxIgnored, note: (r) => priorBoxNote(r, 'limit') },
  { concept: 'prior.expiration', path: 'priorInsurance[0].expiration', label: '(prior|current|previous).*expir|policy expiration', clientFact: true, source: priorBoxSource, value: priorBoxValue('expiration'), ignore: priorBoxIgnored, note: (r) => priorBoxNote(r, 'expiration') },
  { concept: 'coverage.fire-theft', tni: 'progressive.fire-theft', name: 'Fire / theft additional coverage (standard: Not selected)', label: 'fire\\s*/?\\s*theft', kind: 'choice', source: 'standard', value: () => 'Not selected' },
];

// Vehicle picker tile for the intake's vehicle type (a regex on the tile's text). Types not listed
// (Tanker, Dump Truck, Other) are the agent's to pick until we have seen their tiles.
const VEHICLE_TILES = {
  Van: '^Cargo Van$',
  'Semi Truck': '^Truck Tractor$',
  'Box Truck': '^Box Truck$',
  'Pickup Truck': '^Pickup Truck$',
  Flatbed: '^Flatbed Truck$',
  // TNI: a reefer tile only when the business class says Reefer too. Its exact name isn't known yet.
  'Reefer Truck': 'reefer|refrigerat',
};
// Trailer picker tile for the intake's trailer type (Most Common Trailers, TNI 2026-10-07: Dry
// Freight, Flatbed, Refrigerated Dry Freight, Gooseneck, Other / Not Listed). Enclosed, Tanker,
// Lowboy, Step Deck and Other are the agent's to pick.
const TRAILER_TILES = {
  Flatbed: '^Flatbed Trailer$',
  'Dry Van': '^Dry Freight Trailer$',
  Reefer: '^Refrigerated Dry Freight$',
};
const trailerTile = (r, a) => TRAILER_TILES[r.trailers?.[a.trailers ?? 0]?.type] ?? null;
const trailerTileNote = (r, a) => {
  const type = r.trailers?.[a.trailers ?? 0]?.type;
  if (!type) return 'The intake has no trailer type for this trailer: pick it yourself.';
  return TRAILER_TILES[type]
    ? `No tile on this page matches the intake's ${type} trailer: pick it yourself.`
    : `${type} isn't matched to a Progressive trailer tile yet: pick it yourself.`;
};

const isReefer = (r) => /^reefer$/i.test((r.operations.businessClass ?? '').trim());
const vehicleTile = (r, a) => {
  const type = r.vehicles[a.vehicles ?? 0]?.type;
  if (type === 'Reefer Truck' && !isReefer(r)) return null;
  return VEHICLE_TILES[type] ?? null;
};
// Shown when no tile was clicked for this vehicle, so the agent knows to pick it.
const vehicleTileNote = (r, a) => {
  const type = r.vehicles[a.vehicles ?? 0]?.type;
  if (!type) return 'The intake has no vehicle type for this vehicle: pick it yourself.';
  if (type === 'Reefer Truck' && !isReefer(r)) return 'The intake says Reefer Truck but its business class is not Reefer: pick the vehicle yourself.';
  return VEHICLE_TILES[type]
    ? `No tile on this page matches the intake's ${type}: pick the vehicle yourself.`
    : `${type} isn't matched to a Progressive tile yet: pick the vehicle yourself.`;
};

const vehicleTypeNote = (r, a) => {
  const type = r.vehicles[a.vehicles ?? 0]?.type;
  return type
    ? `Progressive's VIN lookup doesn't match the intake's ${type}, so it asks for the vehicle type. Check the intake's vehicle type (and the VIN) and pick it yourself.`
    : 'Progressive asks for the vehicle type after the VIN lookup: pick it yourself.';
};

// A page's questions (its pageName): each question is looked for on its own page only, so "City" on
// Business Owner Info and on NoHit are two questions, and a page's label rules stay on it.
// Pages that show the same questions: the rules of each are declared once for all of them
// (onPage below), and an agent's edit of a question on one protects it on the others (carrier
// `sharedEditPages`; W53-02: the agent set "currently insured with Progressive" to No on Business
// Owner Info and the business type popup filled Yes 45 s later). NoHit isn't one: its owner
// boxes are their own questions (NoHitCredit.*).
const BUSINESS_PAGES = ['BusinessOwnerInfo', 'BECAPopup'];
const VEHICLE_PAGES = ['AddVehicle', 'MostCommonVehicles'];

/** @param {string | string[]} page @param {CarrierRule[]} rules @returns {CarrierRule[]} */
const onPage = (page, rules) => rules.map((rule) => ({ page, ...rule }));

/** @type {CarrierConfig} */
export const progressive = {
  id: 'progressive',
  name: 'Progressive',
  product: 'commercial-auto',
  // The quote is started on the agent home page (quoteState below).
  display: { logo: 'assets/raters/progressive.svg', portalUrl: 'https://www.foragentsonly.com/home/', product: 'Commercial auto', classesSaid: 'expediters and general freight' },
  hosts: [/(^|\.)foragentsonly\.com$/, /(^|\.)progressive\.com$/],
  // ExtJS components are only reachable from the page's own JavaScript world.
  world: 'MAIN',
  // How its Duck Creek pages draw questions (ExtJS components), injected before the fill engine.
  pageAdapter: 'src/content/carriers/progressive.js',
  // Only the quote flow is filled automatically (not the home or quote-search pages).
  autoFillUrl: /\/Express\/Default\.aspx/i,
  // The home page starts a quote with this button (a new tab) and opens an existing one from the
  // quote search's list (also a new tab): only a quote the agent started binds to the intake loaded
  // (TNI, 2026-12-07; quote-owner.js). The start has no bounce through the home page of its own:
  // a started tab that goes back to it or to the sign-in waits for the agent's Fill.
  quoteStartClick: /^\s*add products to quote\s*$/i,
  // The quote's state is picked on the home page (never filled there): the panel warns when it
  // isn't the intake's garaging state (src/quote-state.js).
  quoteState: { pages: ['/home/'], key: 'QuoteStateList' },
  // Live Progressive questions are mapped explicitly below. Generic label fallbacks can
  // turn an unvalidated field (especially optional contact or GL fields) into an assertion.
  useGenericRules: false,
  // The coverage sections Rates adds and closes with "Done with this coverage" (rules tagged
  // `section`, Done helpers `verify: { closed }`): closed, none of the section's questions show and
  // its row keeps the limit; `words`, cargo's row text whose amounts show the intake's limit and
  // deductible; `anyLimit`, any limit counts when the intake gives none.
  sections: {
    cargo: { words: 'motor truck cargo[^\\n]*(?:\\n[^\\n]*){0,2}' },
    gl: { anyLimit: true },
    interchange: { anyLimit: true },
  },
  // The business classes these rules were written and checked for (live for-hire expediter and
  // general freight hauler quotes). Any other class fills in review mode (plan.js supportedClass).
  supportedClasses: [EXPEDITER, FREIGHT_HAULER],
  // Progressive pre-selects some answers (filings No, $750k CSL, manual payments, rental "Not
  // selected"). Those are replaced when ours differ; anything the agent changed is left alone.
  replaceChoices: true,
  // Buttons the filler clicks, in order, each once per quote, only on its page and only once
  // every `after` field has the intended value. `unless`: skip when any of these has a value.
  // `text` is a regex on the button's text, `token` a string in its id/href/onclick.
  // Never clicked, whatever a rule says: Continue, Next, Finish, Buy, Bind, Submit, Save.
  actions: [
    // Done once the page shows the lookup's result (the registered names to pick, or the 60-day
    // question when the number is new): a click without one is tried again, then the agent's.
    // Already showing them for the number on the page (the agent verified it before Fill): done.
    // Never on an NTL quote, whose USDOT number isn't entered (TNI, 2026-10-26, W44-28), nor while the
    // USDOT number is the agent's: NTL with primary auto liability, or NTL not answered yet (TNI,
    // 2026-10-26: answers to PR questions).
    { id: 'verifyDot', page: 'BusinessOwnerInfo', text: '^verify( us)?( ?dot)?( number)?$', after: ['applicant.dot'], immediate: true, verify: 'revealed', shownBy: { any: ['progressive.q20F', 'progressive.q21E', 'progressive.q22F', 'progressive.q277'] }, when: (r) => !ntlNoDotFilings(r) && !ntlDotFilingsHold(r) && (!r.applicant.dot || !!registrationDigits(r.applicant.dot)) },
    // More about the business: Verify Address once Primary Business Address (q58) has Progressive's
    // offered address (TNI, 2026-10-28; the agent clicked it in both live runs). Never with "Enter a
    // different address" chosen (its boxes may be empty), and done once the page says the address
    // was verified (pressed at most once; a page verified before Fill isn't pressed).
    { id: 'verifyAddress', tni: 'progressive.home-address', page: 'MoreAboutBusiness', text: '^verify address$', after: ['progressive.q58'], afterValue: ['progressive.q58', '^(?!enter a different)'], immediate: true, label: 'Verify Address',
      unlessSelector: '[fieldref="PrimaryBusinessAddressOutputNonShredded.VerifyAddressSuccessMessage"]',
      verify: { appears: '[fieldref="PrimaryBusinessAddressOutputNonShredded.VerifyAddressSuccessMessage"]' } },
    // Vehicle summary: "Add a Vehicle" for a vehicle not entered yet (its VIN lookup not done).
    // The vehicles found by the USDOT lookup are listed there too; ours is added with Add Vehicle,
    // which sits in the "Add" menu.
    // The side panel moves the active vehicle to the next one not added yet (vehicleList below);
    // once all are added nothing is left on the page and its Continue is clicked.
    { id: 'addVehicle', page: 'VehicleSummary', text: '^add (a |another )?vehicle$|^add another$', opener: '^add$', unlessActions: ['lookupVin:vehicle'], loads: true, quietMs: 250, verify: { page: 'MostCommonVehicles' }, label: 'Add Vehicle', scope: 'vehicle' },
    // Driver list: Add for each intake driver not entered yet (the side panel moves the active
    // driver, see driverList), then Continue.
    // A driver counts once the list comes back from its page; Add Driver opened and left holds
    // Continue with a note, like a trailer.
    { id: 'addDriver', page: 'DriverSummary', text: '^add (a |another )?driver$|^add another$', opener: '^add$', unlessActions: ['driverEntered'], loads: true, quietMs: 250, verify: { page: 'AddDriver' }, scope: 'driver', label: 'Driver', doneWhen: (r, a) => [`driverEntered:${a.drivers ?? 0}`], unfinished: 'Add Driver was opened, but this intake driver was never entered: add them (Add → Add Driver) before Continue.' },
    // Some states (IN, OH, KY, AZ) show the business type as a box with a Search next to it, which
    // opens the business type list (BECAPopup). That page is waited for (`loads`, verified by the
    // page it opens): the popup came 2.6 s after the click, its first request 0.3 s after it, and
    // the fill's wait had ended by then, so "Ok, start quote." was pressed while it loaded (AZ live
    // recording, 2026-11-05). Clicked once the page has been quiet 250 ms, its requests included.
    { id: 'businessTypeSearch', page: 'BusinessOwnerInfo', text: '^search$', near: 'business type', unless: ['progressive.q36'], loads: true, quietMs: 250, verify: { page: 'BECAPopup' } },
    // KY's popup opens with no result list (TNI, 2026-10-28): "Trucking" is typed into its own
    // Business Type box (q1D), then its own Search pressed, never the page's behind it. Done once the
    // list shows. IN and OH show the list at once: the box isn't typed, so this waits for the pick.
    // AZ draws the popup in a frame of its own (live recording, 2026-11-05): pressed there (`inFrame`).
    { id: 'businessTypePopupSearch', tni: 'progressive.business-type-search', page: 'BECAPopup', text: '^search$', within: BECA_POPUP, after: ['progressive.q1D'], unless: ['progressive.q36'], immediate: true, verify: 'revealed', label: 'Business type: Search', inFrame: true },
    // The popup's own Continue, once the fill picked the business type and left nothing in the popup
    // for the agent: it closes the popup (no step's move: `moveOn` within it), and the page behind
    // takes its Continue on a fill of its own. AZ live recording, 2026-11-05: the agent pressed it in
    // the popup's frame, while the fill pressed the page's "Ok, start quote." behind the popup to no effect.
    // Only after a pick the fill makes itself: one Luna suggests is the agent's to approve, and to close.
    { id: 'businessTypePopupContinue', page: 'BECAPopup', text: '^continue$', within: BECA_POPUP, moveOn: true, after: ['progressive.q36'], whenClear: true, verify: 'gone', label: 'Business type: Continue', when: (r) => !!popupBusinessType(r), inFrame: true },
    // Two tiles matching (two reefer tiles) means it's the agent's pick.
    // A page of tiles: picked even where the page shows no field (onBlankPage; the MD layout has none).
    // Verified by opening AddVehicle (`loads: true, verify: { page }`): a click Progressive drops
    // invalidates `doneActions` and leaves a Needs-you item so Fill this page retries it.
    { id: 'vehicleTile', page: 'MostCommonVehicles', text: vehicleTile, unique: true, onBlankPage: true, loads: true, quietMs: 250, verify: { page: 'AddVehicle' }, label: 'Vehicle type', missing: vehicleTileNote, scope: 'vehicle' },
    // Done once the decoded vehicle shows (year, make, model, the safety boxes): same again.
    // Already decoded for the VIN on the page (the agent looked it up before Fill): done.
    { id: 'lookupVin', page: 'AddVehicle', text: '^look ?up( vin)?$', after: ['vehicles[].vin'], immediate: true, scope: 'vehicle', verify: 'revealed', shownBy: { all: ['vehicles[].year', 'vehicles[].make', 'vehicles[].model'], answered: true } },
    // Trailers, once every vehicle is in: Add Trailer (in the "Add" menu) for the next intake
    // trailer not entered yet (the side panel moves the active trailer, see trailerList), its tile,
    // then its Add Trailer page. When the button can't be found the agent is told, so Continue
    // never leaves an intake trailer out (TN 2026-10-07).
    { id: 'addTrailer', page: 'VehicleSummary', text: '^add (a |another )?trailer$', opener: '^add$', unlessActions: ['trailerEntered:trailer'], afterActions: (r) => (r.vehicles ?? []).map((_, i) => `lookupVin:${i}`), loads: true, quietMs: 250, verify: { page: 'MostCommonTrailers' }, scope: 'trailer', label: 'Trailer', missing: 'Add the intake\'s trailer yourself (Add → Add Trailer).', doneWhen: (r, a) => [`trailerEntered:${a.trailers ?? 0}`], unfinished: 'Add Trailer was opened, but this intake trailer was never entered: add it (Add → Add Trailer) before Continue.', when: (r) => (r.trailers?.length ?? 0) > 0 },
    { id: 'trailerTile', page: 'MostCommonTrailers', text: trailerTile, unique: true, onBlankPage: true, loads: true, quietMs: 250, verify: { page: 'AddTrailer' }, label: 'Trailer type', missing: trailerTileNote, scope: 'trailer', when: (r) => (r.trailers?.length ?? 0) > 0 },
    // Non-trucking liability, once it is Yes (the form's Non-Trucking or the agent's; a claims-box
    // mention alone never clicks it): the link under the liability coverage that opens the NTL
    // section. First in this list, so it comes before cargo. Done only when the link is gone
    // afterwards (a click lost in a redraw stays a blocker). The section's questions are filled (the
    // rules for LineInput.NTLLease and NTLLimit, seen live on 2026-10-26); the rest of Rates as below.
    { id: 'addNtl', page: 'CoveragesRates', text: ADD_NTL, verify: 'gone', immediate: true, when: (r) => r.coverage.ntl === true },
    // NTL added on this quote, then set back to No: the filler doesn't remove it. Never clicked; a
    // "needs you" item on Rates, holding the later Rates helpers, until the page offers Add NTL
    // again (the agent removed it).
    // An NTL mention not answered yet, or an NTL quote with cargo or GL: never clicked, a "needs you"
    // item that keeps Continue for the agent (the rest of Rates waits for their answer, or is theirs).
    // An NTL quote with cargo or GL too: after NTL, Rates is the agent's (Mark done once it is).
    // `markable`: the agent marks it done once the rest of Rates is (no other reminder here is).
    { id: 'ntlRates', page: 'CoveragesRates', label: 'Non-trucking liability', markable: true, when: (r) => r.coverage.ntl === true && !ntlOnly(r),
      missing: (r) => `NTL quote with cargo or general liability: the filler adds NTL with the intake's limit and the permanent lease Yes. Cargo, general liability${ntlInterchange(r)}, the bill plan, Recalculate and Print are yours. Continue yourself when it is done.` },
    // The NTL section closes with its own Done with this coverage, once its limit is in (the
    // maintainer, 2026-10-26, live run: the agent clicked it). The only Done on an NTL-only quote.
    { id: 'doneNtl', page: 'CoveragesRates', waitRequired: true, text: '^done with this coverage$', afterActions: ['addNtl'], after: [NTL_LIMIT], verify: 'gone', label: 'Non-trucking liability: Done with this coverage', when: ntlOnly },
    { id: 'ntlDecide', page: 'CoveragesRates', label: 'Non-trucking liability', when: ntlUndecided,
      missing: () => 'The claims box mentions NTL and Non-trucking liability isn\'t answered: set it to Yes or No on the Intake step, then fill this page again.' },
    { id: 'ntlStillAdded', page: 'CoveragesRates', afterActions: ['addNtl'], resolvedBy: ADD_NTL, label: 'Non-trucking liability', when: (r) => r.coverage.ntl !== true,
      missing: () => 'NTL was added on this quote, but Non-trucking liability is no longer Yes on the intake: remove it on this page yourself, or set it back to Yes.' },
    // The "+" in the Motor Truck Cargo row (every coverage has one).
    // With NTL the cargo helpers are the agent's too (the rest of Rates is, see agentPages).
    // Done without a click once the section is open (its questions or a commodity row on the page):
    // a "+" pressed there again is another one, such as the commodity list's own add.
    // Add a commodity, only while the open section has no commodity row: the intake needs one
    // commodity, so a row already there, filled or blank, is never joined by another (FL live run,
    // 2026-10-28: the fills stopped at general liability's "+", whose pattern didn't compile (PR
    // #213), so their clicks never reached the panel; the next fill pressed the commodity list's "+"
    // as cargo's and Add a commodity again, an empty row each time, and the agent removed them with
    // "x"). The page decides, whatever the panel remembers.
    // Each section-opening "+" on Rates (cargo, GL, trailer interchange) sends an /Express/Default.aspx
    // XHR (~1 s) without setting Ext.Ajax.isLoading() or showing a loading mask: `loads: true` with
    // `verify: 'revealed'` waits for the section's questions to draw (and clicks once) so the same fill
    // answers the section instead of ending at 250 ms with blockers waiting on Done (#585; live
    // recordings 20261119-1859-d8b2 for cargo and 20261104-1707-f7c2 for cargo, GL and interchange).
    { id: 'openCargo', page: 'CoveragesRates', heldBy: NTL_HOLD, text: '^\\+$', near: 'motor truck cargo', unless: ['progressive.q2150', 'progressive.q216F'], unlessSelector: `${CARGO_SECTION}, ${COMMODITY_ROW}`, loads: true, quietMs: 250, verify: 'revealed', label: 'Motor truck cargo', when: (r) => r.coverage.cargo === true && notNtl(r) },
    { id: 'addCargoCommodity', page: 'CoveragesRates', heldBy: NTL_HOLD, text: '^add( another)?( a)? commodity$', afterActions: ['openCargo'], unlessSelector: COMMODITY_ROW, loads: true, quietMs: 250, verify: { appears: COMMODITY_ROW }, label: 'Add a commodity', when: (r) => r.coverage.cargo === true && notNtl(r) },
    // OK (2026-10-07): the commodity was chosen but Done didn't show until the agent chose it again
    // (the category's reload still under way): with no Done, the commodity is chosen again, once.
    { id: 'doneCargo', page: 'CoveragesRates', heldBy: NTL_HOLD, text: '^done with this coverage$', nudge: 'progressive.q216B', afterActions: ['addCargoCommodity'], after: ['progressive.q216A', 'progressive.q216B'], afterAny: ['progressive.q216F', 'progressive.q2150'], verify: { closed: 'cargo' }, unlessActions: ['openGl'], when: (r) => r.coverage.cargo === true && notNtl(r) },
    // General liability on the intake (TNI, 2026-10-20): once cargo is done (one "Done with this
    // coverage" on the page at a time), the "+" in its row opens its section, whose questions and
    // limit fill (glQuestion, glLimit), then its Done closes it. Done waits for the limit and for
    // every required question in the section: one no rule knows stays the agent's. Done only once
    // the section's questions are gone and the row keeps the limit (`verify: { closed: 'gl' }`). Once GL is open,
    // cargo's Done (the same text) is never clicked again (doneCargo's unlessActions). Cargo closed
    // on the page, by the agent or an earlier fill, counts as doneCargo (the maintainer, 2026-10-28;
    // the kit's sectionClosedOn, for `verify: { closed: 'cargo' }` as for GL's).
    // Its text is a regular expression in a string: '^\\+$', as cargo's. Written '^\+$' it read
    // /^+$/, which doesn't compile: every fill on Rates with GL asked for stopped where it looked
    // for this "+" (FL live run, 2026-10-28: the agent added GL and closed cargo by hand).
    { id: 'openGl', page: 'CoveragesRates', heldBy: NTL_HOLD, text: '^\\+$', near: 'general liability', unless: ['progressive.q21D1'], unlessSelector: GL_SECTION, afterActions: (r) => (r.coverage.cargo ? ['doneCargo'] : []), loads: true, quietMs: 250, verify: 'revealed', label: 'General liability', missing: glAddNote, when: (r) => glRequested(r) && notNtl(r) },
    { id: 'doneGl', page: 'CoveragesRates', heldBy: NTL_HOLD, waitRequired: true, text: '^done with this coverage$', afterActions: ['openGl'], after: ['progressive.q21D1'], verify: { closed: 'gl' }, when: (r) => glRequested(r) && notNtl(r) },
    // Trailer interchange on the intake (TNI, 2026-10-28): once cargo and GL are done, the "+" in its
    // row, its questions, the trailer type tile once the number of non-owned trailers is in (a limit
    // on screen means a tile was picked), then its Done once the limit and Non-Owned Trailer
    // Physical Damage are in: verified once its section's questions are gone and the row keeps the
    // limit (`verify: { closed: 'interchange' }`). No tile for the intake's trailers: the agent's pick, said on the
    // number of non-owned trailers (interchangeConfirm).
    { id: 'openInterchange', page: 'CoveragesRates', heldBy: NTL_HOLD, text: '^\\+$', near: 'trailer interchange', unless: [INTERCHANGE_LIMIT, 'progressive.q21BE'], afterActions: (r) => (r.coverage.ntl === true ? ['doneNtl'] : [...(r.coverage.cargo ? ['doneCargo'] : []), ...(glRequested(r) ? ['doneGl'] : [])]), loads: true, quietMs: 250, verify: 'revealed', label: 'Trailer interchange', missing: 'The intake asks for trailer interchange: add it with "+" in the Trailer Interchange row, then fill this page again.', when: interchangeOurs },
    { id: 'interchangeTile', page: 'CoveragesRates', heldBy: NTL_HOLD, text: interchangeTile, unique: true, afterActions: ['openInterchange'], afterAny: ['progressive.q21C0', NON_OWNED_COUNT], unless: [INTERCHANGE_LIMIT, 'progressive.q21E5'], loads: true, quietMs: 250, verify: 'revealed', label: 'Trailer interchange type', when: (r) => interchangeOurs(r) && !!interchangeTile(r) },
    { id: 'doneInterchange', page: 'CoveragesRates', heldBy: NTL_HOLD, waitRequired: true, text: '^done with this coverage$', afterActions: ['openInterchange'], after: [INTERCHANGE_LIMIT, 'progressive.q21E5'], verify: { closed: 'interchange' }, when: interchangeOurs },
    // Rates, as TNI agents work it (the maintainer, 2026-10-23): once cargo and GL are added,
    // Recalculate and wait for the new premium, open the bill plan options and pick automatic
    // payments there, come back (Continue), then Print, Email, Fax. On an NTL quote with cargo or GL
    // they do the rest of the rates page by hand (ntlRates). (The bill plan used to come first and Recalculate after it; with the rates out of
    // date Progressive lays something over View bill plan options, so each waited on the other and
    // the agent clicked both: two live TX recordings, 2026-10-23.)
    // None of the rates helpers run while the liability limit is unresolved (missing, rejected or
    // different from the intake); a limit the agent set themselves counts as resolved.
    // Recalculate only when the rates say they're out of date (needsRecalculation).
    { id: 'recalculate', page: 'CoveragesRates', heldBy: NTL_HOLD, waitRequired: true, text: '^recalculate$', afterActions: ratesAfterActions, after: ratesAfter, afterAny: ratesAfterAny, needsRecalculation: true, verify: 'premium', when: ratesOurs },
    // The bill plan once the premium is current (needsPremium: Recalculate done, or not needed).
    { id: 'billPlan', page: 'CoveragesRates', heldBy: NTL_HOLD, waitRequired: true, needsPremium: true, text: '^(view )?bill(ing)?( plan)? options?$', afterActions: ratesAfterActions, after: ratesAfter, afterAny: ratesAfterAny, loads: true, quietMs: 250, verify: { page: 'ChangePaymentPlan' }, label: 'View bill plan options', when: ratesOurs },
    // Back from the bill plan, Recalculate again only if it's there (the rates out of date: the
    // maintainer, 2026-10-23), else straight to Print, Email, Fax. It follows the bill plan, which
    // waited for a resolved limit, and doesn't re-check it (as Print, below).
    { id: 'recalculateAgain', page: 'CoveragesRates', heldBy: NTL_HOLD, waitRequired: true, text: '^recalculate$', afterActions: ['billPlan'], afterPages: ['ChangePaymentPlan'], needsRecalculation: true, verify: 'premium', when: ratesOurs },
    // Progressive shows Print, Email, Fax (in place of Recalculate) only once the rates are
    // current, so back from the bill plan the button itself is the signal. It doesn't re-check the
    // liability limit: back from the bill plan, the reloaded Rates page failed that check on a
    // limit that was fine (FL and NJ runs: Print, Email, Fax never ran).
    { id: 'print', page: 'CoveragesRates', heldBy: NTL_HOLD, waitRequired: true, text: PRINT_EMAIL_FAX, afterActions: ['billPlan'], afterPages: ['ChangePaymentPlan'], loads: true, quietMs: 250, verify: { page: 'PrintEmailFax' }, label: 'Print, Email, Fax', when: ratesOurs },
    // Print/Send is the agent's (TNI 2026-10-07): Progressive opens the quote PDF in a new window
    // from that click, and Chrome only lets a page open one right after the person's own click, so
    // ours went through without a PDF. The Print page is filled; the panel asks for the click.
  ],
  // The page listing the quote's vehicles: the side panel works on the next intake vehicle not
  // added yet there, so Add Vehicle repeats until all are in, then Continue.
  vehicleList: 'VehicleSummary',
  // Where the quote ends for the fill: Print, Email, Fax on Rates, clicked after the bill plan (its
  // `print` helper). The print page it opens is the agent's: they pick the documents' recipients and
  // press Print/Send themselves. Clicked by the fill or by the agent, Review page says Quote done on
  // Rates, the dock in these words (sidepanel quoteFinished, dockFor), and the quote-done chime sounds
  // (noteQuoteDone). Not on an NTL quote: Rates is the agent's there, and `print` isn't in its plan.
  finishedBy: 'print',
  finishedSaid: 'Print, Email, Fax was clicked',
  // The pages about one vehicle, repeated for each (their Continue is per vehicle).
  vehiclePages: ['MostCommonVehicles', 'AddVehicle'],
  sharedEditPages: [BUSINESS_PAGES, VEHICLE_PAGES],
  // Rates draws three units' coverage columns at a time (FL live run, 2026-10-28: four vehicles and
  // a trailer, "1-3" and "4-5" with an arrow; the shown group's button is disabled, in a
  // disabled-action wrapper): the fill presses each other group to answer every vehicle's and
  // trailer's rows, then its first group again. A unit no row read as is named for the agent.
  unitPager: { pages: ['CoveragesRates'], text: '^\\d+\\s*[-–]\\s*\\d+$', current: '.disabled-action-1' },
  // Trailers are added from the same list; their pages are per trailer, and Add Trailer marks its
  // trailer entered once filled.
  trailerList: 'VehicleSummary',
  trailerPages: TRAILER_PAGES,
  trailerPage: 'AddTrailer',
  // Same for drivers: the AddDriver page marks its driver entered once filled.
  driverList: 'DriverSummary',
  driverPage: 'AddDriver',
  // A driver form Progressive already has a driver for (the first, from Business Owner Info) names
  // them: "Questions about <name>". It is filled only when it names the driver the panel has
  // selected, and the driver it names is the one marked entered (W43-37, FL, 2026-10-22: the first
  // form got the second driver's license state, CDL and number, and the first driver was added
  // again twice). A new driver's blank form names no one.
  unitNames: [{ page: 'AddDriver', list: 'drivers', text: '^questions about (.+)$' }],
  // The quote's steps in order, for the side panel's page strip ("Step 3 of 7"), each with its
  // pages: the 2026-10-01 walkthrough (docs/progressive-live-observations.md) and the carrier
  // notes above. Filings shows only when filings are asked for. A page in none of them (SaveQuote,
  // Quote, AdditionalDetails: where they fall wasn't recorded) gets no step number.
  quoteSteps: [
    // NoHit (the owner not verified) and DeclinationNotice (a stop) follow Business Owner Info.
    { name: 'Business', pages: ['BusinessOwnerInfo', 'BECAPopup', 'NoHit', 'DeclinationNotice'] },
    { name: 'Vehicles', pages: ['MostCommonVehicles', 'AddVehicle', 'VehicleSummary', ...TRAILER_PAGES] },
    { name: 'Drivers', pages: ['AddDriver', 'DriverSummary'] },
    { name: 'More about business', pages: ['MoreAboutBusiness'] },
    { name: 'Filings', pages: ['Filings'] },
    { name: 'Rates', pages: ['CoveragesRates', 'ChangePaymentPlan'] },
    { name: 'Print', pages: ['PrintEmailFax', 'PrintEmailFaxConfirm'] },
  ],
  // Where Progressive quotes its premium (src/premium.js premiumHere).
  premiumPages: ['CoveragesRates'],
  // Pages that need the agent whatever the intake says; the side panel says so at the top.
  agentPages: {
    // Chrome opens the PDF only for the agent's own click (see the actions above).
    PrintEmailFax: 'Click Print/Send yourself to get the quote PDF: Chrome only opens it after your own click. The document and Print are already chosen.',
    // TNI (2026-10-07): an SSN only when the client gave one; the usual fix is the owner's name.
    NoHit: "Progressive couldn't verify the business owner. Adjust the owner's name: removing the middle name and keeping only the first and last name often fixes it. Check the date of birth and home address too (an SSN only if the client gave one), then Continue.",
    CoveragesRates: (r) => (r.coverage?.ntl === true && !ntlOnly(r)
      ? 'Non-trucking liability (NTL) quote with cargo or general liability: the filler adds NTL, answers the permanent lease question Yes, picks the intake\'s limit for NTL and leaves Bodily Injury and Property Damage Liability Not selected. The rest of this page is yours: cargo, general liability, the bill plan, Recalculate and Print.' + (interchangeRequested(r) ? ' The intake asks for trailer interchange too: add it with "+" in its row and fill this page again; the filler answers its questions, and its trailer type tile and Done are yours.' : '')
      : null),
  },
  // Agent pages whose note is a yellow warning box with this title, not a line of text (TNI,
  // 2026-10-26, W44-14: NoHit should get more attention).
  warnPages: { NoHit: 'Owner not verified' },
  // Pages where Progressive stops the quote or where payment begins. Nothing is filled or clicked
  // there (not even on Fill this page) and Luna isn't asked: the panel shows the note and the page
  // is the agent's.
  // DeclinationNotice follows Business Owner Info when the customer already has a Progressive
  // commercial auto policy (2026-10-05; text and buttons only).
  // Payment pages (MakePayment, EnterCardInfo, BillingRBS, BillingPaymentsSummary; W51-03) are
  // agent-owned (`stopped: false`), never carrier refusals, and never upload page layouts. So are
  // the after-sale pages (ContactInfo, HowToPay, OrderIDCard, OrderIDCardConfirm, QuoteSoldConfirm;
  // W53-05): a sale went through them and HowToPay's layout was captured. None is filled today.
  stopPages: {
    DeclinationNotice: 'Progressive says this client already has a commercial auto policy with Progressive. The quote stops here: nothing on this page is filled or clicked. Let the client know; what to do next is yours.',
    MakePayment: { note: 'Payment is yours: nothing on this page is filled or clicked.', stopped: false },
    EnterCardInfo: { note: 'Payment is yours: nothing on this page is filled or clicked.', stopped: false },
    BillingRBS: { note: 'Payment is yours: nothing on this page is filled or clicked.', stopped: false },
    BillingPaymentsSummary: { note: 'Payment is yours: nothing on this page is filled or clicked.', stopped: false },
    ContactInfo: { note: 'Payment is yours: nothing on this page is filled or clicked.', stopped: false },
    HowToPay: { note: 'Payment is yours: nothing on this page is filled or clicked.', stopped: false },
    OrderIDCard: { note: 'Payment is yours: nothing on this page is filled or clicked.', stopped: false },
    OrderIDCardConfirm: { note: 'Payment is yours: nothing on this page is filled or clicked.', stopped: false },
    QuoteSoldConfirm: { note: 'Payment is yours: nothing on this page is filled or clicked.', stopped: false },
  },
  // When a page has nothing left for the agent, its Continue ("Ok, start quote." on page 1) is
  // clicked, only on the pages listed in `pages` (the maintainer, 2026-11-07, audit ENG-01): the
  // quote's pages up to Rates and its bill plan, as the configs, fixtures and recordings know them.
  // A page Progressive adds or renames is answered and its Continue left to the agent.
  // Never on the finish/buy pages.
  // Never on NoHit either: the agent adjusts the owner's details there (agentPages), nor on the
  // Print page, whose next step is the agent's Print/Send. Nor while the business type popup is open
  // (BECAPopup): the page's Continue is behind it, and the popup's own is a helper's
  // (businessTypePopupContinue). `exceptPages` stays as a second fence: none of them is in `pages`.
  advance: {
    text: '^(continue|ok,? start quote\\.?)\\W*$',
    pages: ['BusinessOwnerInfo', 'MostCommonVehicles', 'AddVehicle', 'VehicleSummary', ...TRAILER_PAGES, 'AddDriver', 'DriverSummary',
      'MoreAboutBusiness', 'Filings', 'CoveragesRates', 'ChangePaymentPlan'],
    exceptPages: ['AdditionalDetails', 'SaveQuote', 'Quote', 'PrintEmailFax', 'PrintEmailFaxConfirm', 'NoHit', 'BECAPopup'],
  },
  rules: [
    ...SAFE_LABEL_RULES,
    // --- Named Insured and Business Overview (pageName=BusinessOwnerInfo) ---------------------
    ...onPage(BUSINESS_PAGES, [
      { concept: 'quote.agency', q: '18F', field: 'AgencyInfo.AgencyCodeAgent', ask: 'Agent Code', name: 'Agent code (preserve prefilled value)', ignore: true },
      { concept: 'quote.effective-date', q: '194', field: 'PolicyInput.EffectiveDate', ask: 'When should this Progressive Commercial Auto policy start?', name: 'Policy start date (preserve prefilled value)', ignore: true },
      { concept: 'prior.same-carrier', tni: 'progressive.insured-with-progressive', q: '198', source: insuredWithProgressiveSource, field: 'AccountInput.PGRInsuredIndicator', ask: 'Is the customer currently insured with Progressive Commercial Auto?', name: 'Currently insured with Progressive Commercial Auto', kind: 'bool', value: insuredWithProgressive, note: insuredWithProgressiveNote },
      { concept: 'quote.agency', q: '1CC', field: 'Warehouse.QuoteVendorCode', ask: 'Quote Vendor Code', optional: true, name: 'Quote vendor code (optional)', ignore: true },
      { concept: 'business.usdot', q: '1ED', tni: 'progressive.ntl-usdot-filings', source: held(hasUsdotSource), clientFact: true, field: 'USDOTInput.Question', ask: 'Does the customer have a USDOT Number?', name: 'Has a USDOT number', kind: 'choice', value: hasUsdot, note: holdOr(hasUsdotNote) },
      { concept: 'business.usdot', q: '1F3', field: 'USDOTInput.NumberCollection', ask: 'USDOT Number associated with the customer\'s business:', path: 'applicant.dot', ignore: (r) => !dotOnQuote(r), note: holdOr() },
      // Shown when Verify USDOT finds no record for the number (a brand-new USDOT). TNI's standard
      // Yes (2026-10-19, after a live run): a number the lookup doesn't know yet is a new one.
      { concept: 'business.usdot-new', q: '21E', tni: 'progressive.usdot-60-days', source: 'standard', field: 'USDOTInput.SixtyDayQuestion', ask: 'Did the customer obtain their USDOT Number within the last 60 days?', name: 'USDOT obtained within the last 60 days (standard: Yes)', kind: 'bool', ignore: (r) => !registrationDigits(r.applicant.dot), value: () => true },
      // Asked only after Verify USDOT finds the intake's number. TNI's standard Yes (2026-10-20, after
      // a live run: "This should be always yes, because this question appears only after we insert
      // the DOT number and verify it"; it was the agent's from 2026-10-09). The identity check stays
      // (pagekit businessNames): a registered name that differs from the intake leaves this question
      // and the Business Name choice to the agent, also when it shows only after the Yes. With no
      // business or owner name on the intake there is nothing to check: the agent's to attest.
      // Progressive never pre-selects it, so an answer already there is a person's (`keepChoice`).
      { concept: 'business.usdot-record', q: '20F', tni: 'progressive.usdot-belongs', source: (r) => (businessNames(r).length ? 'standard' : 'attestation'), ask: 'Does this USDOT Number belong to the customer\'s business?', name: 'USDOT number belongs to the business (standard: Yes)', kind: 'bool', ignore: (r) => !registrationDigits(r.applicant.dot), businessNames, keepChoice: true,
        value: () => true,
        note: (r) => (businessNames(r).length ? null : 'The intake has no business or owner name to check the USDOT record against: answer it yourself.') },
      { concept: 'business.usdot-record', q: '22F', ask: 'Business Name', registeredName: true, name: 'Business name (USDOT record)', ...registered(), businessNames },
      { concept: 'business.usdot-record', q: '277', ask: 'Business Address', name: 'Primary business address (USDOT record)', ...registered(), businessNames },
      // Always the first choice offered. When that's "Enter a different address", the address box
      // below gets the whole address and Progressive's first suggestion.
      { concept: 'owner.home-address', q: '2A5', tni: 'progressive.home-address', source: 'standard', field: 'BusinessOwnerHomeAddressInputNonShredded.AddressOptionsForPrimaryBsnsAdrs', ask: 'Home Address', name: 'Owner home address (first option)', kind: 'first-option', value: () => 'first option' },
      // Typed in whenever Progressive shows the box: without a USDOT number, and also with a brand-new
      // one the lookup can't find yet (then there's no registered name to pick).
      { concept: 'business.name', q: '230', source: 'derived', field: 'AccountInput.BusinessName', ask: 'Business Name', path: 'applicant.name', name: 'Business / sole proprietor name', value: (r) => companyName(r.applicant.name) || [owner(r).first, owner(r).last].filter(Boolean).join(' ') || r.applicant.owner1 },
      { concept: 'business.dba', q: '233', field: 'AccountInput.DBA', ask: 'DBA Name', optional: true, name: 'DBA name (always left empty)', ignore: true },
      // USDOT-prefill quotes replace AccountInput.DBA with a radio choice and text box (W49-15):
      // the commercial intake has no DBA field, so never invent or auto-pick one; keep both as
      // known client facts so neither triggers renamed/pageChanged or leftRequired.
      { concept: 'business.dba', source: 'fact', field: 'AccountInputNonShredded.DBAPrefillOptions', ask: 'DBA Name', kind: 'choice', name: 'DBA name (USDOT prefill)',
        note: "Progressive found a DBA name from the USDOT lookup, and the intake doesn't list a DBA: choose it or enter one yourself." },
      { concept: 'business.dba', source: 'fact', field: 'AccountInputNonShredded.DBADup', kind: 'text', name: 'DBA name (USDOT entry)',
        note: "The intake doesn't list a DBA name: enter it yourself if the business uses one." },
      // Owner home address box, shown when there's no registered address to pick ("2AA" after
      // "Enter a different address", "2A9" when there's no choice at all): the whole address,
      // then Progressive's first suggestion, which fills ZIP and city. The ZIP/city rules then
      // check what it filled against the intake.
      { concept: 'owner.home-address', q: '2AA', source: 'derived', label: '^business owner home address input', name: 'Owner home address (with suggestion)', kind: 'address-suggest', value: (r) => streetLine(r, { includeUnit: true }) },
      { concept: 'owner.home-address', q: '2A9', source: 'derived', ask: 'Home Address', name: 'Owner home address (with suggestion)', kind: 'address-suggest', value: (r) => streetLine(r, { includeUnit: true }) },
      { concept: 'owner.home-address', q: '2AE', ask: 'ZIP Code', askAfter: 'Home Address', path: 'garaging.zip', name: 'Owner home ZIP', source: 'derived', value: zipValue },
      { concept: 'owner.home-address', q: '2B0', ask: 'City', askAfter: 'Home Address', path: 'garaging.city', name: 'Owner home city' },
      // Business address boxes, when there's no registered address to pick.
      // Business street with Google's address suggestions, like the home address box: the whole
      // address, then the first suggestion, which fills ZIP and city (checked by their rules).
      { concept: 'business.address', q: '27E', source: 'derived', field: 'PrimaryBusinessAddressOutputNonShredded.StreetAddressDup', ask: 'Street Address', name: 'Business address (with suggestion)', kind: 'address-suggest', value: (r) => streetLine(r, { includeUnit: true }), fallback: (r) => streetParts(r).street },
      { concept: 'business.address', q: '284', field: 'PrimaryBusinessAddressInput.ZipCode', ask: 'Zip Code', askAfter: 'Street Address', path: 'garaging.zip', name: 'Business ZIP', source: 'derived', value: zipValue },
      { concept: 'business.address', q: '286', field: 'PrimaryBusinessAddressInput.City', ask: 'City', askAfter: 'Street Address', path: 'garaging.city', name: 'Business city' },
      // Search-style business type (IN, OH, KY; TNI, 2026-10-28): the result list (BECAPopup q36)
      // gets General Freight Trucking, or For Hire Trucking when the list doesn't have it, for an
      // expediter or a general freight hauler. Options read "<name> <description>": one only
      // mentioning the name ("Auto Haulers … for hire trucking …") is never it (`matchStart`).
      // The popup's own box (q1D, found inside the popup, before the page's box takes the first
      // "Business Type") is left alone while the list shows (typing filters it away: IN, OH); with
      // no list yet (KY) it gets "Trucking", and businessTypePopupSearch presses the popup's Search:
      // for every class (TNI, 2026-11-05), since the list it shows is the one Luna picks from too.
      { concept: 'business.class', q: '1D', tni: 'progressive.business-type-search', source: 'standard', page: 'BECAPopup', selector: BECA_POPUP_BOX, unlessShown: BECA_RESULTS, name: 'Business type search box ("Trucking" until the list shows)', value: () => SEARCH_WORD },
      { concept: 'business.class', q: '1D', page: 'BECAPopup', selector: BECA_POPUP_BOX, whenShown: BECA_RESULTS, name: 'Business type search box (left alone: the list shows)', ignore: true },
      { concept: 'business.class', q: '24D', ask: 'Business Type', control: 'text', each: true, name: 'Business type box (filled by the search)', ignore: true },
      { concept: 'business.class', q: '1D', ask: 'Business Type', control: 'text', each: true, name: 'Business type search box', ignore: true },
      // Above the full list, OH and AZ show General Freight Trucking alone under COMMON TYPES (q33).
      // Left alone: the pick is the full list's (q36), whose agent edit protects that list only, so a
      // fill that also picked here could set General Freight Trucking beside the agent's other
      // business (CodeRabbit review of #288).
      { concept: 'business.class', q: '33', field: 'BECAInputNonShredded.BusinessLabelForGeneralFreight', name: 'Business type (common types: left alone; the full list gets the pick)', ignore: true },
      // The other classes: their own business where the list names it, else Luna's suggestion
      // (classBusinessType, popupBusinessNote).
      { concept: 'business.class', q: '36', tni: 'progressive.business-type-search', source: popupBusinessSource, ask: 'Business Type Label', name: 'Business type (search list: General Freight Trucking, else For Hire Trucking)', kind: 'choice', value: popupBusinessType, choiceAliases: (r) => (searchClass(r) ? ['For Hire Trucking'] : []), matchStart: true, note: popupBusinessNote, unofferedNote: popupBusinessUnoffered },
      // LA's New Customer business description (q93, a list of 1,200 business names; TNI,
      // 2026-10-28): "Trucking" is searched for, then the same pick among its results (General
      // Freight Trucking, else For Hire Trucking; never "Auto Hauler (For Hire Trucking)").
      { concept: 'business.class', q: '93', tni: 'progressive.business-type-search', source: searchBusinessSource, field: 'AccountInput.BusinessDescriptionSearch', ask: 'Business Description Search', name: 'Business description (search "Trucking": General Freight Trucking, else For Hire Trucking)', kind: 'choice', search: (r) => (searchClass(r) ? SEARCH_WORD : null), value: searchBusinessType, choiceAliases: () => ['For Hire Trucking'], matchStart: true, note: searchBusinessNote, unofferedNote: SEARCH_UNOFFERED },
      { concept: 'business.class', q: '239', source: 'derived', ask: ['Business type list', 'Business Type'], control: 'select', name: 'Business type', kind: 'choice', value: businessType, choiceAliases: businessAliases, summaryAfter: (r) => isExpediter(r) ? 'Type of Trucker' : 'How is the customer\'s business structured?' },
      { concept: 'business.structure', q: '22D', source: 'derived', clientFact: true, field: 'AccountInput.BusinessStructure', ask: 'How is the customer\'s business structured?', name: 'Business structure (from the company name)', kind: 'choice', value: businessStructure, note: businessStructureNote, warn: businessStructureWarn },
      { concept: 'operations.for-hire', q: '267', source: 'derived', field: 'AccountInput.SpecificTruckHaulContractType', ask: 'Type of Trucker', name: 'Type of trucker', kind: 'choice', value: truckerType, ignore: (r) => !isExpediter(r) },
      { concept: 'owner.name', q: '295', source: 'derived', field: 'AccountInput.BusinessOwnerName', ask: 'Business Owner\'s Name', name: 'Owner first name', value: (r) => owner(r).first },
      { concept: 'owner.name', q: '296', source: 'derived', field: 'AccountInput.BusinessOwnerMiddleInitial', ask: 'MIMiddle initial', optional: true, name: 'Owner middle initial', value: (r) => owner(r).middle?.[0] ?? null, ignore: true },
      { concept: 'owner.name', q: '297', source: 'derived', field: 'AccountInput.BusinessOwnerLastName', ask: 'Last Name', name: 'Owner last name', value: (r) => owner(r).last },
      { concept: 'owner.name', q: '298', field: 'AccountInput.BusinessOwnerSuffix', ask: 'Suffix', optional: true, name: 'Owner suffix (optional)', ignore: true },
      // The intake's answer; a blank box is TNI's standard Yes, and an owner whose driver row the
      // intake marks excluded is not a driver, No (TNI, 2026-10-26, W44-25: answers/owner.js ownerDrives).
      // The owner's row is the first (TNI, 2026-10-27: answer to PR question V4), so a later row with
      // the owner's name, marked or not, changes nothing: V4 replaces the 2026-10-26 answer that left
      // the owner's name on several rows, only some excluded, to the agent.
      { concept: 'owner.drives', tni: 'general.owner-drives', q: '29F', field: 'AccountInput.DriverInPolicyIndicator', label: 'is a driver on the policy$', name: 'Owner is a driver', kind: 'bool', path: 'applicant.ownerDrives',
        source: ownerDrivesSource, value: ownerDrives, warn: ownerDrivesWarn },
      // Yes when the owner drives and isn't excluded; No otherwise (TNI, 2026-10-27).
      { concept: 'owner.daily-ops', tni: 'general.owner-daily-ops', q: '2D7', field: 'AccountInput.DailyOperations',
        ask: ['The president or CEO is involved in the daily operations of the business.', 'Is the owner involved in the daily operations of the business?'],
        name: 'Owner involved in daily operations (Yes when the owner drives)', kind: 'bool',
        source: ownerDailyOpsSource, value: ownerDailyOps, warn: ownerDrivesWarn },
      { concept: 'owner.dob', tni: 'progressive.owner', q: '2BB', source: 'derived', field: 'AccountInput.BusinessOwnerDOB', ask: 'Date of Birth', name: 'Owner date of birth', kind: 'date', clientFact: true, value: (r) => owner(r).dob, note: ownerDobNote },
      // The intake's phone, in Progressive's three boxes (answers/contact.js), as GEICO and AmWINS
      // get it. The first workflow left these boxes blank as optional; agents then typed the
      // intake's own number into them on 65 of the 88 quotes of 2026-11-03 to 2026-11-17 (the audit
      // of 2026-11-19). No phone on the intake: the agent's; one that isn't a 10-digit US number:
      // the agent's, with a note.
      { concept: 'business.contact', q: '2DB', source: 'derived', field: 'AccountInput.PhoneAreaCodeString', ask: 'Primary Phone Number', name: 'Phone area code', kind: 'text', value: (r) => phoneDigits(r)?.slice(0, 3) ?? null, note: phoneNote },
      { concept: 'business.contact', q: '2DD', source: 'derived', field: 'AccountInput.PhoneThreeDigitsString', ask: 'Three digit prefix of phone', name: 'Phone prefix', kind: 'text', value: (r) => phoneDigits(r)?.slice(3, 6) ?? null, note: phoneNote },
      { concept: 'business.contact', q: '2DF', source: 'derived', field: 'AccountInput.PhoneFourDigitsString', ask: 'Four digit suffix of phone', name: 'Phone line number', kind: 'text', value: (r) => phoneDigits(r)?.slice(6) ?? null, note: phoneNote },
      // Asked since 2026-11-17, required. The intake's one phone box doesn't say which kind of
      // number it holds; TNI's standard is Yes (TNI, 2026-11-19: agents answered Yes on 8 of 8
      // quotes, audit of 2026-11-19).
      { concept: 'business.contact', q: '334', tni: 'progressive.mobile-phone', source: 'standard', field: 'MailingAddressInput.PrimaryPhoneNumberType', ask: 'Is this a mobile phone number?', name: 'Mobile phone number (standard: Yes)', kind: 'bool', value: () => true },
      // The intake's answer; blank: TNI's standard No unless they haul hazmat (hazPlacard, 2026-10-19).
      { concept: 'operations.hazmat-placard', q: '2F6', tni: 'general.hazmat-placard', source: hazPlacardSource, field: 'BCBTUBusQuestions.B53AnyVehicleRequiresHazardousPlacard', ask: 'Do any listed vehicles or the load require a hazardous material placard?', path: 'operations.hazPlacard', name: 'Hazmat placard required (standard: No when the intake leaves it blank)', kind: 'bool', value: hazPlacard, note: hazPlacardNote },
    ]),

    // --- Owner not found by Progressive's lookup (NoHit) ----------------------------------------
    ...onPage('NoHit', [
      // The owner's details again, for a second search. The SSN is never filled.
      // The first name is its first word only, split on spaces ("Mary-Ann" stays whole): TNI's
      // decision (TNI, 2026-10-26, W44-30), after NoHit intakes whose owner first-name box held
      // several words; Progressive's own advice here is to drop the middle name. Only on NoHit:
      // Business Owner Info and the driver forms keep the whole first name. The page arrives with
      // the whole first name from Business Owner Info already in the box, so the first word
      // replaces it (`replace`); an agent's edit on this box stays protected as on any other.
      { concept: 'owner.name', q: '1B7F', source: 'derived', replace: true, field: 'NoHitCredit.FirstName', ask: 'Business Owner\'s Name', name: 'Owner first name (NoHit: its first word)', value: (r) => owner(r).first?.trim().split(/\s+/)[0] || null },
      { concept: 'owner.name', q: '1B80', field: 'NoHitCredit.MiddleInitial', ask: 'MIMiddle initial', optional: true, name: 'Owner middle initial (NoHit, optional)', ignore: true },
      { concept: 'owner.name', q: '1B81', source: 'derived', field: 'NoHitCredit.LastName', ask: 'Last Name', name: 'Owner last name (NoHit)', value: (r) => owner(r).last },
      { concept: 'owner.name', q: '1B82', field: 'NoHitCredit.Suffix', ask: 'Suffix', optional: true, name: 'Owner suffix (NoHit, optional)', ignore: true },
      // The street line only: Progressive keeps the suite/unit (Business Owner Info's line 2) apart,
      // and the street plus unit read as a different address on every quote with a unit.
      { concept: 'owner.home-address', q: '1B84', source: 'derived', field: 'CurrentAddress.Address1', ask: 'Home Address', name: 'Owner home address (NoHit)', value: (r) => streetParts(r).street },
      { concept: 'owner.home-address', q: '1B85', field: 'CurrentAddress.City', ask: 'City', path: 'garaging.city', name: 'Owner home city (NoHit)' },
      { concept: 'owner.home-address', q: '1B89', field: 'CurrentAddress.ZipCode', ask: 'Zip Code', path: 'garaging.zip', name: 'Owner home ZIP (NoHit)', source: 'derived', value: zipValue },
      { concept: 'owner.dob', q: '1B8B', source: 'derived', field: 'NoHitCredit.DOB', ask: 'Date of Birth', name: 'Owner date of birth (NoHit)', kind: 'date', clientFact: true, value: (r) => owner(r).dob, note: ownerDobNote },
      { concept: 'owner.ssn', q: '1B8D', field: 'NoHitCredit.SSN', ask: 'Social Security Number', name: 'Social Security Number (never filled; the agent enters one only if the client gave it)', ignore: true },
    ]),

    // --- More about the business (MoreAboutBusiness) -------------------------------------------
    ...onPage('MoreAboutBusiness', [
      // TNI's home-address standard (q2A5) here too (2026-10-28, after a KY live run): Primary
      // Business Address is always the first option Progressive offers (its own spelling of the
      // address, so never compared with the intake's street). The field claims the radio, which
      // keeps the generic street label rule off it. A first option of "Enter a different address"
      // isn't picked (no rule here fills its boxes): the agent's, with a note (TNI, 2026-10-28).
      { concept: 'business.address', q: '58', tni: 'progressive.home-address', source: 'standard', field: 'PrimaryBusinessAddressInputNonShredded.AddressOptions', ask: ['Primary Business Address', 'Business Address'], name: 'Primary business address (first option)', kind: 'first-option', value: () => 'first option',
        firstNot: '^enter a different', unofferedNote: 'Progressive offers no business address to pick here: choose the Primary Business Address and enter it yourself, then click Verify Address.' },
      // The intake's email, as GEICO gets it. The first workflow left the box blank; agents then
      // typed an email into it on 49 quotes of 2026-11-03 to 2026-11-17, the intake's own on 44
      // (the audit of 2026-11-19).
      { concept: 'business.contact', q: '77', field: 'AccountInput.Email', ask: 'Customer Email Address', path: 'applicant.email', name: 'Customer email' },
      { concept: 'prior.currently-insured', tni: 'progressive.currently-insured', q: '81', source: currentlyInsuredSource, field: 'MoreBusinessInput.HasCurrentInsurancePolicy', ask: 'Is the customer currently insured?', name: 'Currently insured', kind: 'bool', value: currentlyInsuredAnswer, note: currentlyInsuredNote },
      // TNI (2026-10-10; 2026-12-08 for NO POP): Yes when the intake shows the customer currently
      // insured ("more than a year is always Yes"), or for "NO POP" when a valid, unexpired
      // expiration date is on the intake; otherwise the agent's. Yes reveals the current BI limit
      // (95; live run 2026-10-10: left blank until the agent answered this).
      { concept: 'prior.continuous', q: '83', tni: 'progressive.continuous-coverage', source: continuousCoverageSource, field: 'MoreBusinessInput.HasContinuousCoverage', ask: 'Has the customer had continuous coverage?', name: 'Continuous coverage (Yes when currently insured)', kind: 'bool',
        value: continuousCoverageAnswer,
        note: continuousCoverageNote },
      { concept: 'prior.limit', q: '95', field: 'MoreBusinessInput.CurrentLimitsBodilyInjuryCoverage', ask: 'Current Bodily Injury Liability Limit', path: 'priorInsurance[0].limit', kind: 'choice', clientFact: true, source: priorBoxSource, value: priorBoxValue('limit'), choiceAliases: priorLimitAliases,
        ignore: priorBoxIgnored, note: (r) => priorBoxNote(r, 'limit') },
      { concept: 'prior.expiration', q: '9D', field: 'PriorInsurance.ExpirationDate', ask: 'Current Policy Expiration Date', path: 'priorInsurance[0].expiration', clientFact: true, source: priorBoxSource, value: priorBoxValue('expiration'),
        ignore: priorBoxIgnored, note: (r) => priorBoxNote(r, 'expiration') },
      // Other business coverages: TNI's standard None (2026-10-10; the agent's from 2026-10-09),
      // unless the notes say the customer has general liability (hasGl): then all of them are the
      // agent's. A GL request alone keeps None (2026-10-19). The radio version (A2: General Liability / Business Owner's Policy /
      // None) and the checkbox version (IN, PA: two groups, each with its own "None of the above",
      // ticked, and the coverages themselves unticked).
      otherCoverage({ concept: 'prior.other-coverages', q: 'A2', field: 'MoreBusinessInput.OtherBusinessCoverages', ask: 'Does the customer have other coverages for the business?', name: 'Other business coverages (standard: None unless the notes say the client has general liability)', kind: 'choice' },
        'None', 'answer the other business coverages yourself.'),
      otherCoverage({ concept: 'prior.other-coverages', q: 'AA', field: 'MoreBusinessInputNonShredded.OtherBusinessCoveragesNoneInd', ask: 'None of the above', each: true, name: 'Other coverages: None of the above', group: OTHER_GROUP.AA, kind: 'bool' },
        true, 'tick the other business coverages that apply yourself.'),
      otherCoverage({ concept: 'prior.other-coverages', q: 'B2', field: 'MoreBusinessInputNonShredded.ProgressiveBundleNoneInd', ask: 'None of the above', each: true, name: 'Other coverages: None of the above', group: OTHER_GROUP.B2, kind: 'bool' },
        true, 'tick the other business coverages that apply yourself.'),
      ...[['A7', 'Business Owners Policy'], ['A8', 'General Liability'], ['A9', 'Workers\' Compensation'], ['AF', 'Business Owners Policy'], ['B0', 'General Liability']]
        .map(([q, ask]) => otherCoverage({ concept: 'prior.other-coverages', q, ask, each: true, name: `Other coverage: ${ask}`, group: OTHER_GROUP[q], kind: 'bool' },
          false, `tick ${ask} yourself if they have it.`)),
      // TNI, 2026-10-27: No / 0 on every carrier; named AI and waivers are added after the policy starts.
      { concept: 'coverage.additional-insured', q: 'B7', tni: 'general.additional-insured', source: 'standard', field: 'MoreBusinessInput.AdditionalInsuredCount', ask: 'Number of Named Additional Insureds', name: 'Named additional insured count (standard: 0)', value: () => 0 },
      { concept: 'coverage.waiver-of-subrogation', q: 'B8', tni: 'general.additional-insured', source: 'standard', field: 'MoreBusinessInput.WaiverOfSubrogationCount', ask: 'Number of Named Waiver of Subrogation Holders', name: 'Named waiver count (standard: 0)', value: () => 0 },
      { concept: 'coverage.additional-insured', q: 'BE', tni: 'general.additional-insured', source: 'standard', field: 'AccountInput.BlanketAIQuestion', ask: 'Is a Blanket Additional Insured endorsement needed by contract?', name: 'Blanket additional insured (standard: No)', kind: 'bool', value: () => false },
      { concept: 'coverage.waiver-of-subrogation', q: 'C1', tni: 'general.additional-insured', source: 'standard', field: 'AccountInput.BlanketWOSQuestion', ask: 'Is a Blanket Waiver of Subrogation endorsement needed by contract?', name: 'Blanket waiver of subrogation (standard: No)', kind: 'bool', value: () => false },
      { concept: 'filings.required', q: 'CA', tni: 'progressive.filings-required', source: held(filingsSource), field: 'MoreBusinessInput.HasOperatingAuthority', ask: 'Are state or federal filings required?', name: 'Filings required (standard: No when blank)', kind: 'bool', value: filingsAsked, note: holdOr(filingsNote) },
      { concept: 'operations.eld', q: 'D1', source: 'derived', field: 'PolicyInput.ELDHoursOfServiceRecords', ask: 'Is an Electronic Logging Device (ELD) required to record hours of service?', name: 'Electronic logging', kind: 'bool', value: usesEld, note: eldNote },
      // Snapshot Pro / Smart Haul (TNI, 2026-11-03, W45-01; agents' quotes held Continue on these,
      // unknown to any rule). Enrolling is the client's choice: the agent's. The telematics question
      // is the intake's ELD answer; the same field asking about dashcams is the agent's (an ELD isn't
      // a dashcam). Each wording is its own rule, told by the question's text. The Smart Haul email
      // is the agent's own address, where Progressive says when the savings apply: never the client's.
      { concept: 'quote.snapshot-pro', q: '115', source: 'fact', field: 'TelematicsInput.EnrollInSnapshotProInd', ask: 'Does the customer want to save 15% by participating in Snapshot Pro?', name: 'Snapshot Pro enrolment (the agent\'s)', kind: 'bool',
        note: 'Whether the client enrolls in Snapshot Pro is their choice: ask them and answer it yourself.' },
      { concept: 'operations.telematics', q: '117', source: 'derived', clientFact: true, field: 'TelematicsInput.MandatoryExistingDevices', whenShown: TELEMATICS_DEVICES, ask: 'Does the customer have telematics device(s) in their vehicle(s)?', name: 'Telematics devices (from the ELD box)', kind: 'bool', value: usesEld,
        note: (r) => (usesEld(r) == null ? 'The intake does not say whether the vehicles have an ELD: answer the telematics question yourself.' : null) },
      { concept: 'operations.dashcams', q: '13B', source: 'fact', field: 'TelematicsInput.MandatoryExistingDevices', whenShown: DASHCAMS, ask: 'Does the customer have dashcam(s) in their vehicle(s)?', name: 'Dashcams (the agent\'s)', kind: 'bool',
        note: 'Whether the vehicles have dashcams isn\'t on the intake (an ELD isn\'t a dashcam): answer it yourself.' },
      // The vendor Progressive asks for after a Yes above (TNI, 2026-11-13, W48-10; agents' quotes
      // on 0.9.31 and 0.9.40 held it as unknown and required): the intake's ELD brand when the list
      // names that vendor, else the agent's. Asked about a dashcam, the agent's: an ELD isn't a dashcam.
      { concept: 'operations.eld', q: '133', source: 'derived', clientFact: true, field: 'PolicyInput.ELDProvider', whenShown: ELD_VENDOR, ask: ['Please select the customer\'s telematics vendor.', 'Please select the customer\'s Electronic Logging Device (ELD) provider from the following list:'], name: 'Telematics vendor (the intake\'s ELD brand)', kind: 'choice', value: eldVendor, matchName: true,
        note: eldVendorNote, unofferedNote: eldVendorUnoffered },
      { concept: 'operations.dashcams', q: '13D', source: 'fact', field: 'PolicyInput.ELDProvider', whenShown: DASHCAM_VENDOR, ask: 'Please select the customer\'s dashcam vendor.', name: 'Dashcam vendor (the agent\'s)', kind: 'choice',
        note: 'The dashcam vendor isn\'t on the intake (an ELD isn\'t a dashcam): choose it yourself.' },
      { concept: 'quote.agency', q: '135', source: 'fact', field: 'PolicyInput.SmartHaulEmail', ask: 'Email address provided:', name: 'Smart Haul email (the agent\'s own)', kind: 'text',
        note: 'Smart Haul asks for your own email address (Progressive tells you there when the savings apply), not the client\'s: type it yourself.' },
      // The commitments Progressive asks for when it offers no Snapshot Pro (TNI, 2026-11-06, W47-02;
      // agents' quotes of 2026-11-06 held them as unknown and required): agreeing to install dashcams,
      // or Progressive's own devices, within 30 days (one field, two wordings), and the unlabelled
      // consent box beside them. The client's commitments, so the agent's, as Snapshot Pro is.
      { concept: 'quote.telematics-commitment', q: '14A', source: 'fact', field: 'TelematicsInput.MandatoryAgreeToInstall', ask: ['Does the customer agree to purchase and install qualified dashcam(s) in all their vehicle(s) within 30 days?', 'Does the customer agree to install devices, provided by Progressive at no charge, in all vehicle(s) within 30 days?'], name: 'Agrees to install dashcams or devices (the agent\'s)', kind: 'bool',
        note: 'Whether the client agrees to install dashcams or Progressive\'s devices within 30 days is their commitment: ask them and answer it yourself.' },
      { concept: 'quote.telematics-commitment', q: '126', source: 'fact', field: 'PolicyInput.ELDConsentMandatoryTelematics', name: 'Telematics consent box (the agent\'s)', kind: 'bool',
        note: 'Progressive\'s unlabelled consent box beside the dashcam and device questions is the client\'s consent: tick it yourself only if they give it.' },
    ]),

    // --- Filings (pageName=Filings; only reached when filings are required) --------------------
    ...onPage('Filings', [
      // TNI's 2026-10-01 decision, kept as a standard: the quote covers all the customer's vehicles.
      { concept: 'quote.all-vehicles', q: 'F11', tni: 'progressive.filings-page', source: 'standard', field: 'FilingsInput.AllVehiclesUsedOwned', ask: 'Will this quote include all the customer\'s commercially owned and operated vehicles?', name: 'All commercially owned vehicles on this quote (standard: Yes)', kind: 'bool', value: filings },
      { concept: 'filings.which', tni: 'progressive.ntl-usdot-filings', source: held((r) => (ntlNoFilings(r) ? 'standard' : federalFilingNote(r) ? 'fact' : 'derived')), field: 'FilingsInput.FederalOpAuthorityIndicator', label: '^federal( liability)?( filing)?$', name: 'Federal filing', kind: 'bool', value: federalFiling, note: holdOr(federalFilingNote), warn: (r) => (ntlDotFilingsHold(r) ? null : stateOnlyWarn(r)) },
      { concept: 'filings.which', field: 'FilingsInput.MCS90Indicator', label: '^mcs ?-?90$', name: 'MCS-90 (ticked by the page with Federal)', kind: 'bool', ignore: true },
      { concept: 'filings.which', field: 'FilingsInput.StateIndicator', label: '^state( filing)?$', name: 'State filing', kind: 'bool', ignore: true },
    ]),

    // --- Add vehicle (AddVehicle) ----------------------------------------------------------------
    ...onPage(VEHICLE_PAGES, [
      { concept: 'quote.unit-entry', q: '2B00', ask: 'Add Vehicle By', name: 'Vehicle entry method (agent chooses VIN)', ignore: true },
      // GVW: the VIN lookup's choice, kept as it is; when the lookup left it empty, the list's first
      // option (TNI, 2026-11-04, FL live recording: a 2023 International box truck's lookup left it
      // empty and no step named it, so the panel never showed it; the maintainer: "the first option,
      // never empty"). Found by its wording: the live page's question id is 2C41, older captures' 2BB4,
      // and older captures have no data-model name.
      { concept: 'vehicle.gvw', q: '2BB4', tni: 'progressive.gvw', source: 'standard', ask: 'What is the gross vehicle weight?', name: 'Gross vehicle weight (the VIN lookup\'s, else TNI: the first option)', kind: 'first-option', value: () => 'first option', keepPreset: true },
      // Annual mileage, on its own (not tied to GVW): the VIN lookup sometimes selects it and sometimes
      // doesn't. Its choice is kept as it is; when nothing is selected, the list's first option (TNI,
      // 2026-11-04: "if empty, the first; if filled, leave it"). Each vehicle's list starts elsewhere.
      { concept: 'vehicle.annual-mileage', q: '2BCB', tni: 'progressive.annual-mileage', source: 'standard', field: 'RiskInput.AnnualMileage', ask: 'Annual Mileage', name: 'Annual mileage (the VIN lookup\'s, else TNI: the first option)', kind: 'first-option', value: () => 'first option', keepPreset: true },
      // Safety equipment (FL): the VIN lookup answers these; Progressive's answers are kept, and only
      // a box the lookup leaves empty goes to the agent.
      ...[['2BA1', 'Anti-lock brakes', 'Anti-Lock Brakes?', 'RiskInput.AntiLockBrakes'], ['2BAE', 'Driver-side airbag', 'Driver-Side Airbag?', 'RiskInput.Airbag']].map(/** @returns {CarrierRule} */ ([q, name, ask, field]) => ({
        concept: 'vehicle.safety-features', q, field, ask, name: `${name} (from VIN lookup)`, ignore: true, emptyNote: `${name}: comes from the VIN lookup, which left it empty. Answer it yourself.`,
      })),
      // The anti-theft device: Progressive's own choice (the VIN lookup's) when it made one, and None
      // when it didn't (TNI, 2026-10-26, W44-32: "If not selected automatically, no"; KY live run, where
      // the list was unfamiliar and the agent picked None). FL's list (None, Standard, Recovery) and
      // KY's (None, Anti-Theft Device 1 to 3, with no caption of its own) have their own names.
      ...[['2BAC', 'RiskInput.AntiTheftDevice', 'Anti-Theft Device Discount'], ['2CFA', 'RiskInputNonShredded.AntiTheftDeviceAgentOptions', null]].map(/** @returns {CarrierRule} */ ([q, field, ask]) => ({
        concept: 'vehicle.anti-theft', q, field, ...(ask ? { ask } : {}), source: 'standard', tni: 'progressive.anti-theft', name: 'Anti-theft device (Progressive\'s, else TNI: None)', kind: 'choice', value: () => 'None', keepPreset: true,
      })),
      // Asked only when the VIN lookup decodes a vehicle other than the tile picked from the intake's
      // type (TN 2026-10-08: an intake "Van" whose VIN was a truck tractor). The agent's pick, with
      // the mismatch named.
      { concept: 'vehicle.type', field: 'RiskInput.VehicleTypeToDisplay', ask: 'Vehicle Type', name: 'Vehicle type (asked when the VIN lookup disagrees with the tile)', ignore: true, scope: 'vehicle', emptyNote: vehicleTypeNote },
      { concept: 'vehicle.vin', q: '2B20', field: 'RiskInput.VIN', ask: 'Vehicle Identification Number (VIN)', path: 'vehicles[].vin' },
      // No ZIP on the intake: whatever ZIP Progressive put here is left, not asked (TNI, 2026-10-20:
      // "We verified the address through the DOT, so we dont need to see this question every
      // time"); a field still empty after the fill is the agent's, and an intake ZIP still fills.
      { concept: 'vehicle.garaging', q: '2B92', field: 'RiskInput.PrimaryZIP', ask: 'Zip code where the vehicle is located', path: 'garaging.zip', source: 'derived', value: zipValue, ignore: noIntakeZip, emptyNote: vehicleZipNote },
      // "Unlimited" / long haul becomes 501 miles, which picks "More than 500 miles".
      { concept: 'operations.radius', q: '2B9D', source: 'derived', field: 'RiskInput.Radius', ask: 'Farthest one-way distance this vehicle typically travels (90% or more of the time)', name: 'Farthest one-way distance', kind: 'int', value: radiusMiles },
      { concept: 'operations.personal-use', q: '2C05', source: 'derived', field: 'BCBTUVehQuestions.V01Use', ask: 'Is this vehicle used for business, personal or both?', name: 'Business / personal use', kind: 'choice', value: (r) => (r.operations.personalUse === false ? 'Business Only' : r.operations.personalUse ? 'Business & Personal' : null) },
      { concept: 'operations.for-hire', q: '2C1A', source: 'derived', field: 'BCBTUVehQuestions.V03GoodsHaulIndicator', ask: 'Is this vehicle used to haul goods on a For-Hire basis?', name: 'Hauls for hire (expediters and freight haulers)', kind: 'bool', value: forHire, note: forHireNote },
      // Loan / lease: from the intake's vehicle ownership (also read from the claims-box notes);
      // none given is the agent's.
      { concept: 'vehicle.loan-lease', q: '2CA7', source: 'derived', clientFact: true, field: 'RiskInput.OwnLeaseIndicator', ask: 'Is there a loan/lease on this vehicle?', name: 'Loan / lease (from the vehicle ownership)', kind: 'choice', value: loanLease, note: vehicleFinancingNote },
      // NJ: who the vehicle is registered to. Not on the intake: the agent's (2026-10-09).
      { concept: 'vehicle.registrant', q: '2C97', source: 'fact', ask: 'Vehicle Registrant?', name: 'Vehicle registrant', kind: 'choice', note: 'Who the vehicle is registered to isn\'t on the intake: answer it yourself.' },
      // NJ safety equipment boxes: the VIN lookup ticks what the vehicle has; left as Progressive set them.
      ...[['2C2C', 'Anti-Lock Brakes'], ['2C2D', 'Traction Control'], ['2C2E', 'Five MPH Bumpers'], ['2C45', 'Anti-Theft Device 1'], ['2C46', 'Anti-Theft Device 2'], ['2C47', 'Anti-Theft Device 3'], ['2C48', 'Anti-Theft Device 4']]
        .map(/** @returns {CarrierRule} */ ([q, ask]) => ({ concept: /^Anti-Theft/.test(ask) ? 'vehicle.anti-theft' : 'vehicle.safety-features', q, ask, name: `${ask} (from VIN lookup)`, ignore: true })),
      { concept: 'coverage.comp-coll', q: '2CCC', tni: 'progressive.comp-coll', source: 'standard', field: 'RiskInput.CompCollIndicator', ask: 'Does the customer need Comprehensive or Collision coverage to protect this vehicle in an accident or loss?', name: 'Comprehensive / collision (standard: Yes)', kind: 'bool', value: () => true },
      // Found by its text: its data-model name is the trailer's too (kept to the trailer pages).
      // Shown once the band says more than $2,000: the intake's equipment value.
      { concept: 'vehicle.equipment', q: '2CE0', source: 'derived', ask: 'What is the value of the permanently attached equipment?', name: 'Attached equipment amount (from the intake, over $2,000)', kind: 'money', value: vehicleEquipment, ignore: (r) => !equipmentOver(r), scope: 'vehicle' },
      // SC (2026-10-19): whether the insured has had the vehicle less than a year. Not on the intake;
      // TNI's standard No (after a live run, where the agent answered it).
      { concept: 'vehicle.ownership-length', q: '2C06', tni: 'progressive.vehicle-under-year', source: ownedUnderYearSource, field: 'RiskInput.VehicleOwnershipLessThanAYear', ask: 'Has the insured or their hired driver had the vehicle less than one (1) year?', name: 'Had the vehicle less than one year (standard: No)', kind: 'bool', value: () => false, note: ownedUnderYearNote },
      // SC (2026-10-07): how long the insured has had the vehicle. Not on the intake: the agent's (TNI).
      { concept: 'vehicle.ownership-length', q: '2C09', source: 'fact', field: 'RiskInput.LengthOfVehicleOwnershipQuestion', ask: 'How long has the insured or their hired driver had the vehicle?', name: 'How long the insured has had the vehicle (the agent\'s)', note: () => 'How long the insured has had this vehicle isn\'t on the intake: answer it yourself.' },
      // Asked here for the vehicle being added, and on Rates (FL, NC, OH) once per vehicle, where each
      // row gets its own vehicle's answer: the same fields, one rule each (scope: 'vehicle').
      { concept: 'vehicle.equipment', q: '2CCE', tni: 'progressive.equipment', source: 'standard', field: 'RiskInput.PAValueOptions', ask: 'What is the total value of all permanently attached equipment (including aftermarket parts, mounted equipment, and modifications)?', name: 'Attached equipment value (standard: $0 to $2,000 unless the intake gives more)', kind: 'choice', value: equipment, note: equipmentNote, scope: 'vehicle', scopeIndex: (r, a) => a.vehicles ?? 0 },
      { concept: 'vehicle.equipment', q: '2CE3', tni: 'progressive.equipment', source: equipmentSource, field: 'RiskInput.PAValueIndicator', ask: 'Vehicle has no equipment', name: 'Vehicle has no equipment (standard when the intake gives none; up to $2,000 on the intake)', kind: 'bool', value: (r) => !equipmentOver(r), scope: 'vehicle' },
      { concept: 'vehicle.value', q: '2CE8', field: 'RiskInput.NonPAValue', ask: 'If this vehicle was sold today, how much would it be worth (excluding any permanently attached equipment)?', path: 'vehicles[].value', name: 'Vehicle value if sold today', note: vehicleValueNote, scope: 'vehicle' },
    ]).map(offTrailerPages),
    // --- Add trailer (AddTrailer) ------------------------------------------------------------
    // The active trailer's answers (TNI 2026-10-07): the intake's VIN, year, make and value, the
    // vehicle's distance, loan/lease from the trailer ownership, comprehensive/collision Yes and
    // no equipment (or the intake's equipment value). No VIN lookup here. Found on this page only
    // (the names are the vehicle's).
    ...onPage('AddTrailer', [
      // The vehicle anti-theft standard does not apply to trailers. Leave all three safety
      // answers to the agent when blank (TNI, 2026-12-30).
      { concept: 'vehicle.safety-features', field: 'RiskInput.AntiLockBrakes', name: 'Trailer anti-lock brakes', clientFact: true, ignore: true, emptyNote: 'Trailer anti-lock brakes: answer this question.' },
      { concept: 'vehicle.anti-theft', field: 'RiskInput.AntiTheftDevice', name: 'Trailer anti-theft device', clientFact: true, ignore: true, emptyNote: 'Trailer anti-theft device: answer this question.' },
      { concept: 'vehicle.safety-features', field: 'RiskInput.Airbag', name: 'Trailer airbag', clientFact: true, ignore: true, emptyNote: 'Trailer airbag: answer this question.' },
      { concept: 'trailer.vin', q: '2A29', field: 'RiskInput.VIN', ask: 'VIN', path: 'trailers[].vin' },
      { concept: 'trailer.year', q: '2A2A', field: 'RiskInput.Year', ask: 'Year', path: 'trailers[].year', kind: 'choice' },
      // A make Progressive doesn't list is the agent's (W48-05): a spelling of a listed maker is
      // theirs to pick, else Not Listed, never chosen here. Not Listed shows "Enter Trailer Make",
      // which takes the intake's make, this trailer's.
      { concept: 'trailer.make', q: '2A2B', field: 'RiskInput.MakeCode', ask: 'Make', path: 'trailers[].make', kind: 'choice', unofferedNote: TRAILER_MAKE_UNOFFERED },
      { concept: 'trailer.make', q: '2A2C', field: 'RiskInput.OtherMake', ask: 'Enter Trailer Make', path: 'trailers[].make', name: 'Trailer make, typed (shown after Make: Not Listed)' },
      { concept: 'trailer.garaging', q: '2A61', field: 'RiskInput.PrimaryZIP', ask: 'Zip code where the vehicle is located', path: 'garaging.zip', name: 'Trailer ZIP', source: 'derived', value: zipValue, ignore: noIntakeZip, emptyNote: vehicleZipNote },
      { concept: 'operations.radius', q: '2A65', source: 'derived', field: 'RiskInput.Radius', ask: 'Farthest one-way distance this trailer travels for work', name: 'Trailer farthest one-way distance (as the vehicle)', kind: 'int', value: radiusMiles },
      { concept: 'trailer.loan-lease', q: '2AD0', source: 'derived', clientFact: true, field: 'RiskInput.OwnLeaseIndicator', ask: 'Is there a loan/lease on this trailer?', name: 'Trailer loan / lease (from the trailer ownership)', kind: 'choice', value: trailerLoanLease, note: trailerFinancingNote },
      { concept: 'coverage.comp-coll', q: '2AEE', tni: 'progressive.trailers', source: 'standard', field: 'RiskInput.CompCollIndicator', ask: 'Does the customer need Comprehensive or Collision coverage to protect this trailer in an accident or loss?', name: 'Trailer comprehensive / collision (standard: Yes)', kind: 'bool', value: () => true },
      { concept: 'trailer.equipment', q: '2AFF', tni: 'progressive.trailers', source: trailerEquipmentSource, field: 'RiskInput.PAValueIndicator', ask: 'Trailer has no equipment', name: 'Trailer has no equipment (standard when the intake gives no value)', kind: 'bool', value: (r) => trailerEquipment(r) == null },
      { concept: 'trailer.equipment', q: '2AFC', source: 'derived', field: 'RiskInput.PAValue', ask: 'What is the value of the permanently attached equipment?', name: 'Trailer equipment value (from the intake)', kind: 'money', value: trailerEquipment, ignore: (r) => trailerEquipment(r) == null },
      { concept: 'trailer.value', q: '2B04', field: 'RiskInput.NonPAValue', ask: 'If this trailer was sold today, how much would it be worth (excluding any permanently attached equipment)?', path: 'trailers[].value', name: 'Trailer value if sold today', note: trailerValueNote },
    ]).map(/** @returns {CarrierRule} */ (rule) => ({ ...rule, pageOnly: true })),

    // --- Add driver (AddDriver) ------------------------------------------------------------------
    ...onPage('AddDriver', [
      { concept: 'driver.name', q: '2898', field: 'DriverInput.FirstName', ask: 'Name', path: 'drivers[].first' },
      { concept: 'driver.name', q: '2899', source: 'derived', field: 'DriverInput.DriverMiddleInitial', ask: 'MIMiddle initial', optional: true, name: 'Driver middle initial', value: (r, a) => r.drivers[a.drivers ?? 0]?.middle?.[0] ?? null, ignore: true },
      { concept: 'driver.name', q: '289A', field: 'DriverInput.LastName', ask: 'Driver Last Name', path: 'drivers[].last' },
      { concept: 'driver.dob', q: '28A7', field: 'DriverInput.DateOfBirth', ask: 'Date of Birth', path: 'drivers[].dob' },
      { concept: 'driver.license-state', q: '28AC', field: 'DriverInput.LicenseStateDup', ask: 'Driver\'s License State', path: 'drivers[].licenseState' },
      // A blank CDL box on the intake is No (the maintainer, 2026-10-26: TNI's standard; cdlAnswer).
      { concept: 'driver.cdl', q: '28E6', tni: 'general.cdl-blank', field: 'DriverInput.HasCDL', ask: 'Does this driver have a Commercial Driver\'s License (CDL)?', path: 'drivers[].cdl', name: 'Has a CDL (TNI: No when the intake leaves it blank)', kind: 'bool',
        source: (r, a) => (cdlStandard(r.drivers?.[a.drivers ?? 0]) ? 'standard' : 'intake'), value: (r, a) => cdlAnswer(r.drivers?.[a.drivers ?? 0]) },
      { concept: 'driver.license-number', q: '28B9', field: 'DriverInput.DriverLicenseNumber', ask: 'Driver’s License Number', path: 'drivers[].licenseNumber' },
      // FL (2026-10-07): with a CDL, the year it was issued, from the intake; "Year is unknown" is
      // the agent's when the intake has no year. Filling YearCDLIssuedUI causes Progressive to swap
      // it for DriverInput.YearCDLIssued (W49-05): alias both on one rule so verification follows it.
      { concept: 'driver.cdl-year', q: '295E', field: 'DriverInputNonShredded.YearCDLIssuedUI', fieldAliases: ['DriverInput.YearCDLIssued'],
        ask: ['Year CDL Issued', "What year was the Commercial Driver's License (CDL) originally issued?"], path: 'drivers[].cdlYear' },
      { concept: 'driver.cdl-year', q: '2960', field: 'DriverInput.CDLYearUnknow', ask: 'Year is unknown', name: 'CDL year unknown (the agent\'s)', ignore: true },
      // OK (2026-10-07): a defensive driving course discount. TNI's standard: No; a course the
      // intake's description box mentions is the agent's. (299D: the id when it was first seen,
      // after the renumbering.) KY asks it about an Armed Forces course: the same No (TNI, 2026-10-26,
      // W44-32: "Military Stuff NO"; the agent confirmed the fill's No, held as reworded), also with a
      // course in the notes not said to be military (TNI, 2026-10-26: answer to PR question). Each
      // wording is its own rule, told by the question's text (ARMED_FORCES_COURSE).
      { concept: 'driver.defensive-course', q: '299D', tni: 'progressive.defensive-driver', source: 'standard', field: 'DriverInput.DefensiveDriverDiscount', unlessShown: ARMED_FORCES_COURSE,
        // W53-10: the page's own wording since at least 0.9.44 ("Business Address" on BusinessOwnerInfo likewise), not a rewording.
        ask: ['Defensive Driver Discount', 'Has this driver completed an approved accident prevention course?'], name: 'Defensive driver discount (standard: No)', kind: 'bool', value: (r) => (defensiveMention(r) ? null : false), note: (r) => (defensiveMention(r) ? `The intake's notes mention a defensive driving course ("${defensiveMention(r)}"): answer the discount yourself.` : null) },
      { concept: 'driver.defensive-course', q: '299D', tni: 'progressive.defensive-driver', source: 'standard', field: 'DriverInput.DefensiveDriverDiscount', whenShown: ARMED_FORCES_COURSE,
        ask: 'Has this driver completed an approved United States Armed Forces defensive driving course within the last 3 years?', name: 'Armed Forces defensive driving course (standard: No)', kind: 'bool', value: (r) => (militaryCourse(r) ? null : false), note: (r) => (militaryCourse(r) ? `The intake's notes mention a military defensive driving course ("${militaryCourse(r)}"): answer it yourself.` : null) },
      // No: the driver is listed on the intake to be covered. Yes for a driver the intake marks
      // excluded ("Excluded" in the license-number box; TNI 2026-10-20, excludedDriver), and for the
      // owner's row when the intake says the owner doesn't drive (TNI, 2026-10-26: answer to PR
      // question, R1): the first row (TNI, 2026-10-27: answer to PR question V4).
      { concept: 'driver.excluded', q: '28C1', source: 'derived', field: 'DriverInput.DriverExcludedInd', ask: 'Exclude this driver from the policy?', name: 'Exclude driver (No unless the intake marks them excluded)', kind: 'bool', value: excludedDriver },
      // The claims box's Yes or No; neither: TNI's standard No unless the notes mention one (hasClaims, 2026-10-19).
      { concept: 'driver.claims', q: '28F5', tni: 'progressive.claims', source: hasClaimsSource, field: 'DriverInput.AnyAccidentsViolationsPastExpYears', label: '^has this driver had any accidents claims or violations in the past', path: 'claims.hasClaims', name: 'Accidents / claims / violations (standard: No unless the intake says otherwise)', kind: 'bool', value: hasClaims, note: hasClaimsNote },
      // What its Yes opens, one row per incident: the date (DateOfIncidentDup while the row is new,
      // DateOfIncident once Progressive has taken a date) and the incident type. The client's facts:
      // the intake has only the claims box's text, never read into a date or a type (W48-04: they
      // were unfamiliar questions). A step per row, up to INCIDENT_ROWS; with No the rows aren't drawn.
      ...INCIDENT_FIELDS.flatMap(([q, field, ask, what]) => Array.from({ length: INCIDENT_ROWS }, /** @returns {CarrierRule} */ () => ({
        concept: 'driver.claims', q, source: 'fact', field, ask, each: true, name: `Incident ${what} (the agent's)`, note: INCIDENT_NOTE }))),
    ]),

    // --- Coverages and rates (CoveragesRates) ----------------------------------------------------
    ...onPage('CoveragesRates', [
      // The same answer shown again on Rates (NJ), with its own wording: Progressive carries it over.
      // Left as Progressive set it, but a carryover that didn't happen (empty) goes to the agent.
      { concept: 'vehicle.loan-lease', q: '2007', field: 'LoanLeaseInput.Limit', ask: 'Loan/Lease', name: 'Loan / lease on Rates (carried over from Add Vehicle)', ignore: true, emptyNote: 'Loan / lease should carry over from Add Vehicle but is empty here: answer it yourself.', scope: 'vehicle' },
      // An NTL quote (the maintainer, 2026-10-26, live run): Bodily Injury and Property Damage stays
      // Not selected, the permanent lease question is Yes, and the intake's liability limit goes to
      // the Non-Trucking Liability limit (the same choices). Progressive asks them once Add
      // Non-Trucking Liability instead? is clicked (addNtl, first on the page).
      { concept: 'coverage.liability', q: '1D97', field: 'LineInput.RBIPDLimit', ask: 'Bodily Injury and Property Damage Liability', path: 'coverage.autoLiabLimit', name: 'Liability limit (NTL quote: Not selected)',
        source: (r) => (r.coverage.ntl === true ? 'derived' : 'intake'), value: (r) => (r.coverage.ntl === true ? 'Not selected' : r.coverage.autoLiabLimit) },
      { concept: 'coverage.ntl', q: '1DF0', tni: 'general.ntl', field: 'LineInput.NTLLease', label: '^is the customer under permanent lease to a motor carrier', name: 'Under permanent lease to a motor carrier (NTL quote, TNI: Yes)',
        kind: 'bool', source: 'standard', value: () => true, ignore: (r) => r.coverage.ntl !== true },
      { concept: 'coverage.ntl', q: '1DF2', field: 'LineInput.NTLLimit', label: '^non\\W*trucking liability coverage limit$', name: 'Non-trucking liability limit (the intake\'s liability limit)',
        kind: 'choice', source: 'derived', value: (r) => r.coverage.autoLiabLimit ?? null, ignore: (r) => r.coverage.ntl !== true },
      // FL: the CSL already covers property damage; PIP is required, $10k with no deductible (TNI).
      // Changing PIP makes Progressive invalidate the liability limit, which is picked again.
      { concept: 'coverage.liability', q: '1DB8', tni: 'progressive.florida', source: 'standard', ask: 'Property Damage Liability Only', name: 'Property damage liability only (standard: Not Selected)', kind: 'choice', value: () => 'Not Selected' },
      // PIP shares its data-model name across states. TX (TNI, 2026-10-26, W44-26: Medical Payments
      // $5,000 wherever offered, PIP not selected unless the state requires it): Progressive offers
      // medical payments there (1FE4), so PIP is Not Selected, from its list of Not Selected and
      // $2,500 to $25,000. Other states' lists are left as Progressive set them: KY (base PIP is
      // required there, so Progressive's stays), UT (required, "$3k Basic" its only option, no medical
      // payments: it stays) (TNI, 2026-10-26: answers to PR questions) and MD (its own list, 1E7C).
      { concept: 'coverage.pip', q: '1E8D', tni: 'progressive.florida', source: 'standard', field: 'LineInput.PIPLimit', ask: 'Personal Injury Protection', name: 'Personal injury protection (FL standard: $10k w/ $0 Deductible; TX: Not Selected; other states: as Progressive set it)', kind: 'choice',
        value: (r) => (isFlorida(r) ? '$10k w/ $0 Deductible' : isTexas(r) ? 'Not Selected' : null), ignore: (r) => !isFlorida(r) && !isTexas(r),
        emptyNote: (r) => (isFlorida(r) || isTexas(r) ? null : 'Progressive left personal injury protection empty, and TNI has a standard for Florida, Texas and Arkansas only: choose it yourself.') },
      // Guest and Optional Personal Injury Protection (KY live run, 2026-10-26: no rule knew them, and
      // Guest PIP was left required and empty): Not selected (TNI, 2026-10-26, W44-32).
      { concept: 'coverage.pip', q: '1EE4', tni: 'progressive.optional-pip', source: 'standard', field: 'LineInput.GuestPIPLimit', ask: 'Guest Personal Injury Protection', name: 'Guest personal injury protection (TNI: Not selected)', kind: 'choice', value: () => 'Not selected' },
      { concept: 'coverage.pip', q: '1EE8', tni: 'progressive.optional-pip', source: 'standard', field: 'LineInput.OptionalPIPLimit', ask: 'Optional Personal Injury Protection', name: 'Optional personal injury protection (TNI: Not selected)', kind: 'choice', value: () => 'Not selected' },
      // AR (TNI, 2026-10-19, after a live run): personal injury protection is its own control there
      // (PIPInput.Limit, captioned only "Limit", so it was unfamiliar), offering 5k medical, income
      // loss and 5k accidental death alone or together. Progressive picked all three; TNI's standard
      // is 5k Medical and Hospital alone. Other states with this control keep Progressive's choice.
      { concept: 'coverage.pip', q: '1FB2', tni: 'progressive.arkansas-pip', source: 'standard', field: 'PIPInput.Limit', name: 'Personal injury protection, AR (standard: 5k Medical and Hospital; other states: as Progressive set it)', kind: 'choice', value: (r) => (isArkansas(r) ? '5k Medical and Hospital' : null), ignore: (r) => !isArkansas(r), emptyNote: (r) => (isArkansas(r) ? null : 'Progressive left personal injury protection empty, and TNI has a standard for Florida, Texas and Arkansas only: choose it yourself.') },
      { concept: 'coverage.um', q: '1DEE', tni: 'progressive.um', source: 'standard', field: 'LineInput.UMUIMBILimit', ask: ['Uninsured/Underinsured Motorist Bodily Injury', 'Uninsured/Underinsured Motorist Bodily Injury Coverage Limit', 'Uninsured Motorist Bodily Injury coverage limit'], name: 'Uninsured / underinsured motorist liability', kind: 'choice', value: () => UM_CSL, scope: 'policy', std: { id: 'umCsl', write: umCsl } },
      // SC (2026-10-07): uninsured and underinsured motorist as BI & PD together, each $100k CSL with
      // the deductible Progressive lists for it (the agent's picks on that quote).
      { concept: 'coverage.um', q: '1E68', tni: 'progressive.um', source: 'standard', field: 'LineInput.UMBIPDLimit', ask: 'Uninsured Motorist Bodily Injury & Property Damage', name: `Uninsured motorist BI & PD (standard: ${UM_CSL})`, kind: 'choice', value: () => `${UM_CSL} w/ $200 Deductible`,
        std: { id: 'umCsl', write: (a) => `${umCsl(a)} w/ $200 Deductible`, name: (a) => `Uninsured motorist BI & PD (standard: ${umCsl(a)})` } },
      { concept: 'coverage.um', q: '1E6C', tni: 'progressive.um', source: 'standard', field: 'LineInput.UIMBIPDLimit', ask: 'Underinsured Motorist Bodily Injury & Property Damage', name: `Underinsured motorist BI & PD (standard: ${UM_CSL})`, kind: 'choice', value: () => `${UM_CSL} w/ $0 Deductible`,
        std: { id: 'umCsl', write: (a) => `${umCsl(a)} w/ $0 Deductible`, name: (a) => `Underinsured motorist BI & PD (standard: ${umCsl(a)})` } },
      // States that ask UM and UIM separately (PA 1DCA/1DDE, IN and AR 1DBF/1DD8): the same $100k
      // CSL. Uninsured first: AR offers underinsured only up to the uninsured limit (live run
      // 2026-10-19: tried while uninsured was still $1 million, it offered only that, and failed).
      // A fill answers down the page, not in this order: every captured page (IA, IN) lists
      // uninsured above underinsured.
      ...[{ concept: 'coverage.um', q: '1DCA', ask: 'Uninsured Motorist Bodily Injury' }, { concept: 'coverage.um', q: '1DDE', ask: 'Underinsured Motorist Bodily Injury' }, { concept: 'coverage.um', q: '1DBF', field: 'LineInput.UMBILimit' }, { concept: 'coverage.um', q: '1DD8', field: 'LineInput.UIMBILimit' }]
        .map(/** @param {CarrierRule} which @returns {CarrierRule} */ (which) => ({ ...which, source: 'standard', tni: 'progressive.um', name: `Uninsured / underinsured motorist (standard: ${UM_CSL})`, kind: 'choice', value: () => UM_CSL,
          std: { id: 'umCsl', write: umCsl, name: (a) => `Uninsured / underinsured motorist (standard: ${umCsl(a)})` } })),
      // Pennsylvania first-party benefits: not on the intake means not bought, except medical
      // expense, which PA requires (its lowest, $5,000).
      { concept: 'coverage.pip', q: '1E66', tni: 'progressive.pa-benefits', source: 'standard', ask: 'Medical Expense Benefits', name: 'PA medical expense benefits (required: lowest, $5,000)', kind: 'choice', value: () => '$5,000' },
      ...[['1E69', 'Extraordinary Medical Expense'], ['1E6E', 'Income Loss'], ['1E71', 'Funeral Expense'], ['1E74', 'Accidental Death']]
        .map(/** @returns {CarrierRule} */ ([q, what]) => ({ concept: 'coverage.pip', q, source: 'standard', tni: 'progressive.pa-benefits', ask: `${what} Benefits`, name: `PA ${what.toLowerCase()} benefits (not on the intake: Not Selected)`, kind: 'choice', value: () => 'Not Selected' })),
      // PIP's state choice (MD): its box has no question text and its fieldref isn't recorded yet; it's
      // the list offering "$2,500 Full PIP" (Not selected, $2,500 Full PIP, $2,500 Guest PIP). Its MD
      // page offers no medical payments, so W44-26 takes PIP $2,500 there: "$2,500 Full PIP", not
      // Guest PIP (TNI, 2026-10-26: answer to PR question). Another state showing this list (none
      // captured) keeps Progressive's choice.
      { concept: 'coverage.pip', q: '1E7C', tni: 'progressive.medpay-pip', source: 'standard', withOption: '$2,500 Full PIP', name: 'PIP, MD (standard: $2,500 Full PIP; other states: as Progressive set it)', kind: 'choice',
        value: (r) => (isMaryland(r) ? '$2,500 Full PIP' : null), ignore: (r) => !isMaryland(r) },
      // SC (2026-10-07) lists comprehensive with a $0 glass deductible ("$1,000 Deductible w/ $0
      // Glass Deductible"): the same deductible.
      // TNI's standard deductibles (the intake has no deductible field).
      { concept: 'coverage.comp-coll', q: '1FCD', tni: 'progressive.deductibles', source: 'standard', field: 'ComprehensiveInput.Deductible', name: `Comprehensive deductible (standard: ${usd(STANDARDS.deductible)})`, kind: 'choice', value: () => DEDUCTIBLE, choiceAliases: () => glass(STANDARDS.deductible), scope: 'vehicle', scopeIndex: (r, a) => a.vehicles ?? 0,
        std: { id: 'compDeductible', write: deductible, name: (a) => `Comprehensive deductible (standard: ${usd(a)})`, aliases: glass } },
      { concept: 'coverage.comp-coll', q: '1FD2', tni: 'progressive.deductibles', source: 'standard', field: 'CollisionInput.Deductible', name: `Collision deductible (standard: ${usd(STANDARDS.deductible)})`, kind: 'choice', value: () => DEDUCTIBLE, scope: 'vehicle', scopeIndex: (r, a) => a.vehicles ?? 0,
        std: { id: 'collDeductible', write: deductible, name: (a) => `Collision deductible (standard: ${usd(a)})` } },
      { concept: 'coverage.rental', q: '1FF2', tni: 'progressive.rental', source: 'standard', field: 'RentalInput.Limit', name: `Rental reimbursement (standard: ${usd(STANDARDS.rental.perDay)}/day, ${usd(STANDARDS.rental.max)} max)`, kind: 'choice', value: () => RENTAL, scope: 'vehicle', scopeIndex: (r, a) => a.vehicles ?? 0,
        std: { id: 'rental', write: rental, name: (r) => `Rental reimbursement (standard: ${usd(r.perDay)}/day, ${usd(r.max)} max)` } },
      // Offered for a truck tractor next to Rental reimbursement (FL, 2026-10-05). TNI: Not selected.
      { concept: 'coverage.rental-downtime', q: '1FF9', tni: 'progressive.rental-downtime', source: 'standard', field: 'RentalWithDTInput.Limit', name: 'Rental with downtime (TNI: Not selected)', kind: 'choice', value: () => 'Not selected', scope: 'vehicle', scopeIndex: (r, a) => a.vehicles ?? 0 },
      { concept: 'coverage.roadside', q: '2000', tni: 'progressive.roadside', source: 'standard', field: 'RoadsideInput.Limit', name: 'Roadside / towing (first selected option)', kind: 'selected-option', value: () => 'Selected', scope: 'vehicle', scopeIndex: (r, a) => a.vehicles ?? 0 },
      { concept: 'coverage.fire-theft', q: '200F', tni: 'progressive.fire-theft', source: 'standard', field: 'FireAndTheftInput.Deductible', name: 'Additional fire / theft coverage (standard: Not selected)', kind: 'choice', value: () => 'Not selected', scope: 'vehicle', scopeIndex: (r, a) => a.vehicles ?? 0 },
      // One per vehicle (UT 2026-10-07: two vehicles, two rows, no caption on either).
      { concept: 'coverage.umpd', q: '1FDD', tni: 'progressive.umpd', source: 'standard', field: 'UMPDInput.Limit', ask: 'UMPDInput.Limit', name: 'UMPD limit (standard: Not selected)', kind: 'choice', value: () => 'Not selected', scope: 'vehicle' },
      // Policy-level UMPD Added On / Reduced Limit (GA; TNI, 2026-11-25, W49-17): Not selected when
      // offered, else leave to the agent with a note rather than inventing a deductible.
      { concept: 'coverage.umpd', tni: 'progressive.umpd', source: 'standard', field: 'LineInput.UMPDAddedOnReducedLimit', ask: 'Uninsured Motorist Property Damage', name: 'UMPD limit (standard: Not selected when offered)', kind: 'choice', value: () => 'Not selected', scope: 'policy',
        unofferedNote: 'Progressive does not offer "Not selected" for Uninsured Motorist Property Damage here: choose the deductible yourself.' },
      // Per-vehicle medical payments ("$… per person"; the column is labelled with the vehicle):
      // $5,000 wherever Progressive offers it (TNI, 2026-10-26, W44-26).
      { concept: 'coverage.medpay', q: '1FE4', tni: 'progressive.medpay', source: 'standard', field: 'MedicalPaymentInput.Limit', name: `Medical payments per person (standard: ${usd(STANDARDS.medPay)})`, kind: 'choice', value: () => MED_PAY, scope: 'vehicle', scopeIndex: (r, a) => a.vehicles ?? 0,
        std: { id: 'medPay', write: medPay, name: (a) => `Medical payments per person (standard: ${usd(a)})` } },
      { concept: 'coverage.cargo', q: '2158', tni: 'progressive.cargo', source: 'standard', section: { id: 'cargo', part: 'section' }, ask: 'Does the customer require cargo coverage for mobile/modular homes and buildings?', name: 'Cargo for mobile/modular homes (standard: No)', kind: 'bool', value: () => false },
      { concept: 'coverage.cargo', q: '215A', tni: 'progressive.cargo', source: 'standard', section: { id: 'cargo', part: 'section' }, ask: 'Does the customer require cargo coverage for business documents or non-negotiable securities?', name: 'Cargo for business documents (standard: No)', kind: 'bool', value: () => false },
      // TNI: an unselected Reefer option on the intake means this coverage is not requested.
      { concept: 'coverage.reefer-breakdown', q: '215C', source: 'derived', section: { id: 'cargo', part: 'question' }, ask: 'Does the customer require Refrigeration Breakdown coverage?', path: 'coverage.reeferBreakdown', kind: 'bool', value: (r) => r.coverage.reeferBreakdown === true,
        // Its Yes reads "Yes, match Motor Truck Cargo limits" (a yes/no answer takes Yes, No or its aliases only).
        choiceAliases: (r) => (r.coverage.reeferBreakdown === true ? ['Yes, match Motor Truck Cargo limits'] : []) },
      { concept: 'cargo.commodity', q: '216A', source: 'derived', section: { id: 'cargo', part: 'section' }, field: 'MTCargoCommodityCategories.MTCargolistOfCommodityCategories', name: 'Cargo commodity category', kind: 'choice', value: (r) => commodity(r)?.category ?? null, note: carPartsMixedNote },
      { concept: 'cargo.commodity', q: '216B', source: 'derived', section: { id: 'cargo', part: 'section' }, field: 'MTCargoCommodityCategories.MTCargoListOfCommodities', name: 'Cargo commodity', kind: 'choice', value: (r) => commodity(r)?.commodity ?? null },
      // The cargo row's limit (its data-model name), then the cargo section's, which reads the same:
      // with the row's taken, "Motor Trucking Cargo" is left with one field, the section's.
      { concept: 'coverage.cargo', q: '2150', source: cargoSource, section: { id: 'cargo', part: 'limit' }, field: 'LineInput.MotorTruckingCargoLimit', ask: 'Motor Trucking Cargo', name: 'Motor truck cargo summary', kind: 'choice', value: cargo, note: cargoNote },
      { concept: 'coverage.cargo', q: '216F', source: cargoSource, section: { id: 'cargo', part: 'limit' }, ask: 'Motor Trucking Cargo', name: 'Motor truck cargo', kind: 'choice', value: cargo, note: cargoNote },
      // General liability's section (AR live run, 2026-10-20: each question shows once the one
      // before is answered, the limit last). TNI's answers are every carrier's (util.js glAnswer,
      // general.gl): all income from trucking, no premises customers visit, no set-up or
      // installation, no oil and gas work (unless the intake mentions it), no other business. The
      // limit: the intake's, else TNI's default $1M/$2M, marked to confirm (progressive.gl). With no
      // GL on the intake (the agent added it) the section is the agent's. The
      // section's limit and the row's, once Done, share a data-model name: one rule finds either.
      ...[['21EB', 'GeneralLiabilityTruckIncome', 'All income from for-hire trucking (standard: Yes)', true, 'gl.trucking-income'],
        ['21ED', 'GeneralLiabilityTruckOtherPremises', 'Warehouse or premises customers visit (standard: No)', false, 'gl.premises'],
        ['21EF', 'GeneralLiabilityTruckSetup', 'Set-up or installation (standard: No)', false, 'gl.setup-installation'],
        ['21F3', 'GeneralLiabilityTruckOtherBusiness', 'Other businesses than for-hire trucking (standard: No)', false, 'gl.other-business']]
        .map(/** @param {any[]} row @returns {CarrierRule} */ ([q, ref, name, answer, concept]) => ({ concept, q, ...glAnswer(answer), section: { id: 'gl', part: 'section' }, field: `GeneralLiabilityInput.${ref}`, name, kind: 'bool' })),
      { concept: 'gl.oil-gas', q: '21F1', ...GL_OIL_GAS, section: { id: 'gl', part: 'section' }, field: 'GeneralLiabilityInput.GeneralLiabilityTruckOilAndGas', name: 'Oil and gas fields (standard: No unless the intake mentions them)', kind: 'bool' },
      { concept: 'coverage.gl', q: '21D1', tni: 'progressive.gl', source: glLimitSource, section: { id: 'gl', part: 'limit' }, field: 'LineInput.GeneralLiabilityLimit', name: 'General liability limit (the intake\'s; none: TNI\'s default $1M/$2M)', kind: 'choice', value: glLimit, note: glLimitNote, warn: glLimitWarn },
      // Any other General Liability question on Rates stays the agent's (never the AI's), instead
      // of letting generic label matching make an assertion.
      { concept: 'coverage.gl', source: 'fact', name: 'General Liability (manual review)', label: '^general liability', note: glNote },
      // Trailer interchange's section (FL live run, 2026-10-28: each question shows once the one
      // before is answered, the trailer type tiles after the number, the limit after a tile, Non-Owned
      // Trailer Physical Damage after the limit). TNI's rules (2026-10-28): see interchangeRequested.
      // Without the request every one is the agent's (a fact, never Luna's).
      { concept: 'interchange.agreement', q: '21BE', source: (r) => (interchangeRequested(r) ? 'derived' : 'fact'), section: { id: 'interchange', part: 'section' }, field: 'TrailerInterchangeInput.InterchangeAgreement', ask: 'Does the customer have an interchange agreement requiring trailer interchange coverage?', name: 'Interchange agreement requiring trailer interchange coverage (the intake\'s Yes)', kind: 'bool', value: () => true, note: interchangeUnrequested },
      { concept: 'interchange.agreement-on-request', q: '21BF', tni: 'general.trailer-interchange', source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'), section: { id: 'interchange', part: 'section' }, field: 'TrailerInterchangeInput.FurnishAgreement', name: 'Furnish a copy of the interchange agreement on request (standard: Yes)', kind: 'bool', value: () => true, note: interchangeUnrequested },
      { concept: 'interchange.trailer-count', q: '21C0', tni: 'general.trailer-interchange', source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'), section: { id: 'interchange', part: 'section' }, field: 'TrailerInterchangeInput.NoOfNonOwnedTrailers', ask: 'Number of Non-Owned Trailers', name: 'Number of non-owned trailers (TNI\'s default 1, to confirm)', kind: 'choice', value: () => INTERCHANGE_TRAILERS, note: interchangeUnrequested, warn: interchangeConfirm },
      { concept: 'interchange.limit', q: '21DD', tni: 'general.trailer-interchange', source: interchangeLimitSource, section: { id: 'interchange', part: 'limit' }, field: 'TrailerInterchangeInput.Limit', ask: 'Trailer Interchange coverage limit', name: 'Trailer interchange limit (the intake\'s, or the next one up, with a $1,000 deductible)', kind: 'choice', value: interchangeLimit, note: interchangeLimitNote, warn: interchangeLimitWarn },
      { concept: 'interchange.non-owned-trailer-pd', q: '21E5', tni: 'progressive.trailer-interchange', source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'), field: 'NonOwnedTrailerPhysicalDamageInput.Limit', ask: 'Non-Owned Trailer Physical Damage coverage limit', name: 'Non-owned trailer physical damage (standard: Matching Trailer Interchange Limits)', kind: 'choice', value: () => 'Matching Trailer Interchange Limits', choiceAliases: nonOwnedPdAliases, note: interchangeUnrequested },
      // Non-Owned Trailer Physical Damage's own number of non-owned trailers (FL, 2026-10-28: shown
      // when that coverage was added by its own "+", a different data-model name): as interchange's.
      { concept: 'interchange.trailer-count', q: 'NP21EB', tni: 'general.trailer-interchange', source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'), field: 'NonOwnedTrailerPhysicalDamageInput.NumberOfNonOwnedTrailers', name: 'Number of non-owned trailers, non-owned trailer physical damage (TNI\'s default 1, to confirm)', kind: 'choice', value: () => INTERCHANGE_TRAILERS, note: interchangeUnrequested, warn: interchangeConfirm },
    ]),
    // Trailer rows on Rates ("2019 Wilson", TNI 2026-10-07): comprehensive and collision $1,000,
    // rental and fire / theft not selected, no equipment and the trailer's value as on Add Trailer.
    // They carry the vehicle rows' data-model names: each row is found by its trailer's year, make
    // and model, on this page only.
    ...onPage('CoveragesRates', [
      { concept: 'coverage.comp-coll', q: 'TR1FCD', tni: 'progressive.trailer-row', source: 'standard', field: 'ComprehensiveInput.Deductible', name: `Trailer comprehensive deductible (standard: ${usd(STANDARDS.deductible)})`, kind: 'choice', value: () => DEDUCTIBLE, choiceAliases: () => glass(STANDARDS.deductible),
        std: { id: 'compDeductible', write: deductible, name: (a) => `Trailer comprehensive deductible (standard: ${usd(a)})`, aliases: glass } },
      { concept: 'coverage.comp-coll', q: 'TR1FD2', tni: 'progressive.trailer-row', source: 'standard', field: 'CollisionInput.Deductible', name: `Trailer collision deductible (standard: ${usd(STANDARDS.deductible)})`, kind: 'choice', value: () => DEDUCTIBLE,
        std: { id: 'collDeductible', write: deductible, name: (a) => `Trailer collision deductible (standard: ${usd(a)})` } },
      { concept: 'coverage.rental', q: 'TR1FF2', tni: 'progressive.trailer-row', source: 'standard', field: 'RentalInput.Limit', name: 'Trailer rental reimbursement (standard: Not selected)', kind: 'choice', value: () => 'Not selected' },
      { concept: 'coverage.fire-theft', q: 'TR200F', tni: 'progressive.trailer-row', source: 'standard', field: 'FireAndTheftInput.Deductible', name: 'Trailer fire / theft (standard: Not selected)', kind: 'choice', value: () => 'Not selected' },
      { concept: 'trailer.equipment', q: 'TR2CE0', source: 'derived', field: 'RiskInput.PAValue', ask: 'What is the value of the permanently attached equipment?', name: 'Trailer equipment value (from the intake)', kind: 'money', value: trailerEquipment, ignore: (r) => trailerEquipment(r) == null },
      { concept: 'trailer.equipment', q: 'TR2CE3', tni: 'progressive.trailer-row', source: trailerEquipmentSource, field: 'RiskInput.PAValueIndicator', ask: 'Trailer has no equipment', name: 'Trailer has no equipment (standard when the intake gives no value)', kind: 'bool', value: (r) => trailerEquipment(r) == null },
      { concept: 'trailer.value', q: 'TR2CE8', field: 'RiskInput.NonPAValue', ask: 'If this trailer was sold today, how much would it be worth (excluding any permanently attached equipment)?', path: 'trailers[].value', name: 'Trailer value if sold today', note: trailerValueNote },
    ]).map(/** @returns {CarrierRule} */ (rule) => ({ ...rule, scope: 'trailer', pageOnly: true })),

    // --- Bill plan options (ChangePaymentPlan) ---------------------------------------------------
    ...onPage('ChangePaymentPlan', [
      { concept: 'quote.policy-term', q: '3E96', field: 'ChangePaymentPlanPage.PolicyTerm', ask: 'Policy length', name: 'Policy length (preserve prefilled value)', ignore: true },
      { concept: 'quote.payment', q: '3E97', field: 'ChangePaymentPlanPage.PaymentType', ask: 'How will the customer pay?', name: 'Installment plan (preserve prefilled value)', ignore: true },
      { concept: 'quote.payment', q: '3E98', tni: 'progressive.payment-method', source: 'standard', field: 'BillingInfoInput.BillPlanEFTInd', ask: 'Payment method', name: 'Payment method (standard: automatic payments from checking account)', kind: 'choice', value: () => 'Automatic payments from checking account',
        // Its option reads the method, then Progressive's tagline ("… checking account Save with lower fees – and a discount if eligible!").
        matchStart: true },
      { concept: 'quote.payment', q: '3EA4', field: 'BillingInfoInput.TwelveMonthBillPlanOnUI', name: 'Payment schedule detail (preserve prefilled value)', ignore: true },
    ]),

    // --- Print (PrintEmailFax) ---------------------------------------------------------------
    ...onPage('PrintEmailFax', [
      { concept: 'quote.print', q: '32B0', tni: 'progressive.print', source: 'standard', withOption: 'Insurance Quote (with all bill plans)', name: 'Documents (standard: insurance quote)', kind: 'choice', value: () => 'Insurance Quote (with all bill plans)' },
      { concept: 'quote.print', q: '32C8', ask: 'Welcome Letter Closing Message', name: 'Welcome letter closing message (optional)', ignore: true },
      { concept: 'quote.print', q: '32CC', tni: 'progressive.print', source: 'standard', ask: 'Print', name: 'Print (standard)', kind: 'bool', value: () => true },
      { concept: 'quote.print', q: '32CE', ask: 'Agent Fax Cover Page', name: 'Agent Fax Cover Page (preserve portal selection)', ignore: true },
      // Unticked when Progressive ticked them: the agent's Print/Send must only open the PDF, never
      // send the quote (Codex on PR #43). A box the agent ticked is theirs (agent edits are kept).
      { concept: 'quote.print', q: '32D0', tni: 'progressive.print', source: 'standard', ask: 'Email', name: 'Email (standard: unchecked)', kind: 'bool', value: () => false },
      { concept: 'quote.print', q: '32DD', tni: 'progressive.print', source: 'standard', ask: 'Fax', name: 'Fax (standard: unchecked)', kind: 'bool', value: () => false },
    ]),

    // --- Save Quote (SaveQuote) ------------------------------------------------------------------
    // The agent saves the quote for the client: its contact boxes are theirs.
    ...onPage('SaveQuote', [
      { concept: 'quote.save', q: '2D42', ask: 'Business Name', name: 'Save Quote contact details (the agent\'s)', ignore: true },
      { concept: 'quote.save', q: '2D4C', ask: 'Primary Phone Number', name: 'Save Quote contact details (the agent\'s)', ignore: true },
      // The phone's other two boxes have no question text: they're named after the phone check on them.
      { concept: 'quote.save', q: '2D4E', label: 'invalid phone number', each: true, name: 'Save Quote contact details (the agent\'s)', ignore: true },
      { concept: 'quote.save', q: '2D50', label: 'invalid phone number', each: true, name: 'Save Quote contact details (the agent\'s)', ignore: true },
      { concept: 'quote.save', q: '2D55', ask: 'Customer Email Address', name: 'Save Quote contact details (the agent\'s)', ignore: true },
    ]),

    // --- Post-MVR accident dispute (TellUsWhatHappened) ------------------------------------------
    ...onPage('TellUsWhatHappened', [
      { concept: 'driver.claims', source: 'fact', field: 'IntegrationAccidentsViolationsInput.DisputeAccidentDriverAtFault', ask: 'Was this driver at fault?', kind: 'choice', name: 'Disputed accident driver at fault (the agent\'s)',
        note: "Whether the driver was at fault in a disputed MVR accident isn't on the intake: answer it yourself." },
    ]),

    // --- Finish & buy (AdditionalDetails) --------------------------------------------------------
    ...onPage('AdditionalDetails', [
      { concept: 'quote.agency', q: '396', label: 'agent of record', name: 'Agent of Record (preserve prefilled value)', ignore: true },
      { concept: 'business.ein', q: '3E3', label: 'employer identification', name: 'Employer Identification Number (finish flow; agent review)', ignore: true },
      { concept: 'quote.reports', q: '450', label: '\\b(mvr|clue)\\b', name: 'Order MVR/CLUE reports', note: 'Agent decision — not filled' },
      { concept: 'vehicle.loan-lease', q: '471', source: 'fact', field: 'AdditionalOtherInterestInput.LoanLeaseCompany', ask: 'Loan Company', kind: 'choice', name: 'Loan company (the agent\'s)',
        note: "The lienholder / loan company name isn't on the commercial intake: pick it yourself." },
    ]),
  ],
};
