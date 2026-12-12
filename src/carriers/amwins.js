// @ts-check
// AmWINS Admitted Placement, Commercial Lines Business Auto
// (myagency.amwinsadmittedplacement.com/application/businessauto).
//
// A single-page application: one address for the whole application, with steps (Insured Info,
// Drivers, Vehicles, Coverages, underwriting questions) shown one at a time. Fields have stable
// element ids (#ownerDob, #mailingZip, #entityType …), so rules target them by selector; radio
// groups and unlabelled fields are matched by their name read as words ("is non profit").
// Mapped from the first recorded quote (2026-10-02): the answers below are the agent's own on
// that quote. The generic label rules still cover the rest (driver details and the like).
//
// Second quote (2026-10-02): the agent's notes became the rules below (years under own authority,
// class code search, description, NO PRIOR, gender, license year, VIN import, coverages, the
// underwriting questions all No except "other topics", and the disclosure text). The quote stops
// at the declaration: Save & Exit and Submit stay the agent's.
//
// Rule sources (plan.js `source`): `derived` reads the intake, `standard` is TNI's coverage or
// workflow choice (tagged in the panel; a check item in review mode), `fact` / `attestation` is
// never filled (2026-10-09: blank marital status is the agent's;
// 2026-10-19: 1 TO 2 YEARS with the current carrier, no claim-free and no valued loss runs; 2026-10-10: gender is MALE unless set in client details, year licensed birth year + 17; attached equipment follows the intake; additional interest and
// the underwriting questions are No, and a blank years in business is a new venture).
//
// Third quote (2026-10-02): the contact is the client (name and phone), the garage address boxes
// (no ids) are filled from the intake, each "Exclude …" box gets its own rule, "Default all
// answers to No" is clicked on the underwriting step, the second underwriting section is always
// No, Save & Continue is clicked when a step is done, and the quote starts on the Commercial
// Lines dashboard (Auto, risk state, Open New Application).
//
// Saved pages of every step (2026-10-02, layouts/amwins-html, not committed): repeating sections
// (garage, prior carrier years, drivers, vehicles) have no element ids but every field carries a
// stable data-id, so those rules target [data-id=…]. What the page's own script does, read from
// the saved application.cl.bauto.js:
// - "Contact name / Phone / Email" at the top are the AGENCY's (Agency Information); the client's
//   contact is the inspection contact (#inspectionContact*). Single contact Yes hides the
//   accounting and claims contacts.
// - One prior carrier panel per prior year: Years in Business 1-3 gives that many, 4 / 5+ / Lapse
//   three (#priorCarrierCoveragePanel0-2).
// - Import Data only opens a preview; the vehicles are added by its "Import Valid Records" button,
//   which redraws the vehicle rows (VIN, year, make, model, body type, GVW from the decoder) and
//   empties the VIN list. Typing a VIN into a row decodes it too (body type and GVW overwritten).
// - GVW is required unless the body type is a trailer.
// - Filing required Yes shows BMC-91, MCS-90, BMC-32, how long the authority has been active, how
//   long with the current carrier, and "can provide claim-free loss runs"; the DOT / MC boxes
//   show their number fields. How long with the current carrier (answered wherever it shows, a
//   DOT or MC number or not) and claim-free loss runs aren't on the intake: TNI's standards
//   (1 TO 2 YEARS, No).
// - Personal Injury Protection shows for FL HI KS KY MA MI MN NJ NY ND PA UT AR DE MD OR TX NH SD
//   VA WA WI DC. TNI: No, since Medical Payments ($5K) is always offered and preferred (again on
//   2026-10-26, W44-26: Medical Payments $5,000 wherever offered, PIP not selected).
// - The underwriting step ends with Submit (never clicked); the other steps with Save & Continue.

import {
  isLongHaul,
  ntlNoDotFilings,
  ntlDotFilingsHold,
  ntlHeld as held,
  ntlHoldOr as holdOr,
  insurerTenure,
  tenureBand,
} from '../normalize.js';
import { toDate, vinUnreadable } from '../shared/parse.js';
import { streetWithUnit, zipValue } from '../shared/address.js';
import {
  otherNotes,
  noPriorInsurance,
  noProofOfPrior,
  priorPolicyExpired,
  priorInsuranceAssumed,
  priorPolicyNotAuto,
  companyName,
  companyStructure,
  companyStructureWarn,
  companyStructureNote,
  noCargoDeductible,
  CARGO_DEDUCTIBLE_NOTE,
  cargoCommodity,
} from '../util.js';
import { HAZ_HAUL } from '../util.js';
import { driverExcluded, ownerRowExcluded, owner, ownerDobNote } from '../answers/owner.js';
import { STANDARDS, STANDARD_IDS, usd, usdK } from '../standards.js';
import { filingsIntent } from '../answers/filings.js';
import { vehicleValueNote } from '../answers/vehicles.js';
import { incidentRowNote } from '../answers/claims.js';
import {
  EXPEDITING_OR_GENERAL_FREIGHT,
  namesExpeditingOrGeneralFreight,
} from '../answers/classes.js';

// The amount on the page and the one in a changed standard use the same formatting.
/**
 * @param {'medPay' | 'compDeductible' | 'collDeductible'} id
 * @param {string} concept
 * @param {string} selector
 * @param {string} tni
 * @param {string} title
 * @returns {CarrierRule}
 */
function dollarChoice(id, concept, selector, tni, title) {
  const amount = STANDARD_IDS[id]();
  const name = (/** @type {number} */ a) => `${title} (standard: ${usd(a)})`;
  return {
    concept,
    selector,
    tni,
    name: name(amount),
    kind: 'choice',
    source: 'standard',
    value: () => usd(amount),
    std: { id, write: usd, name },
  };
}

// A UM limit as AmWINS lists it: $100K, and from a million $1M or $1.5M (captured layouts), never $1000K.
const umK = (/** @type {number} */ a) => (a >= 1_000_000 ? `$${a / 1_000_000}M` : usdK(a, 'K'));

/** @import { CarrierAction, CarrierConfig, CarrierRule } from '../../types.js' */

const digits = (v) => (v ? String(v).replace(/\D/g, '') || null : null);

const businessPhone = (r) => digits(r.applicant.phone);

// Entity type from the company name, as on Progressive (22D; util.js companyStructure): the last
// word decides LLC or a corporation, no company is a sole proprietor, LLC inside the name is filled
// with a warning, and a name with none of them is the agent's. Partnerships are never guessed.
const ENTITY_TYPES = { llc: 'LLC', corp: 'CORPORATION', sole: 'SOLE PROPRIETOR' };
const entityType = (r) => ENTITY_TYPES[companyStructure(r.applicant.name).structure] ?? null;
const entityTypeNote = (r) => companyStructureNote(r.applicant.name);
const entityTypeWarn = (r) => companyStructureWarn(r.applicant.name);

// Facts the intake doesn't supply are the agent's (plan.js: `source: 'fact'` is never filled).
// `clientFact` marks a client fact the intake may answer: when it doesn't, the agent's too (the AI
// assistant leaves it).

// Permanently attached equipment: any value on the intake is the agent's (AmWINS asks Yes / No and
// details); none given is No, TNI's standard (as Progressive's "no equipment"), and an explicit $0
// on the intake is No derived from it.
const equipment = (r) => (r.operations?.equipVehicle > 0 ? null : false);
const equipmentSource = (r) => (r.operations?.equipVehicle == null ? 'standard' : 'derived');
const equipmentNote = (r) =>
  r.operations?.equipVehicle > 0
    ? `The intake gives $${r.operations.equipVehicle.toLocaleString('en-US')} of attached equipment: answer it (and its details) yourself.`
    : null;

// Owner's full name from their driver row when it carries the owner box's name (progressive.js
// owner `named`: the owner box sometimes has only the first name); a lone middle initial is left out.
// A first row with another name is still the owner's row (TNI, 2026-10-27: answer to PR question V4)
// but gives no name: the owner box's.
const ownerFull = (r) => {
  const o = owner(r);
  const first = o.named?.first ? o.named.first.replace(/\s+[A-Za-z]\.?$/, '') : o.first;
  const name = [first, o.last].filter(Boolean).join(' ');
  return name || r.applicant.owner1 || null;
};

// Years in business: the intake's years in business, else its years under own authority; neither
// is TNI's standard 0, a new venture established this year (2026-10-09). The Intake step warns
// (years-in-business.default), and Luna points out a claims-box line saying how long it has run.
// Years the notes state, with none on the form, are the intake's years in business (normalize.js, W44-09),
// also over years under own authority (TNI, 2026-10-26: answer to PR question).
// A range in the notes whose ends differ ("2-3 years in business") is the agent's, neither New
// Venture nor the authority years (TNI, 2026-10-27: answer to PR question V7). So is any other
// statement of it the reader doesn't take ("a few years", "almost 3 years", figures that disagree):
// TNI, 2026-10-27: round-6 answer 4.
const businessYears = (r) => r.applicant.yearsInBusiness ?? r.applicant.yearsExperience ?? null;
const yearsRange = (r) =>
  r.applicant.yearsInBusiness == null && r.applicant.yearsInBusinessRange === true;
const yearsUnread = (r) =>
  r.applicant.yearsInBusiness == null && r.applicant.yearsInBusinessUnread === true;
const yearsInBusiness = (r) => {
  const n = businessYears(r) ?? 0;
  return n < 1 ? 'New Venture' : n >= 5 ? '5+' : String(n);
};
const yearsSource = (r) =>
  yearsRange(r) || yearsUnread(r) || businessYears(r) != null ? 'derived' : 'standard';
const yearsNote = (r) =>
  yearsRange(r)
    ? 'The notes give years in business as a range: answer it yourself.'
    : yearsUnread(r)
      ? 'The notes say how long the business has run, but not as one number of years: answer it yourself.'
      : null;
// Year established: the intake's, else this year (TNI's standard, as on the recorded quotes).
const yearEstablished = (r) => r.applicant.yearEstablished ?? new Date().getFullYear();
const establishedSource = (r) => (r.applicant.yearEstablished == null ? 'standard' : 'derived');

// Expediters and general freight haulers are 484122 (general freight trucking, long-distance,
// LTL), nature of business TRANSPORTATION, usage FOR HIRE and the for-hire description. Any other
// business class is the agent's for all four (2026-10-09; review mode covers its standards).
// One pattern for these answers and the review-mode gate (supportedClasses, answers/classes.js): a
// class it doesn't match fills in review mode, so a "Freight Hauler" of furniture gets both the notes and the review.
const isFreight = namesExpeditingOrGeneralFreight;
const freightNote = (what) => (r) =>
  isFreight(r)
    ? null
    : `${what} for a ${r.operations.businessClass || 'business of this class'} isn't known: answer it yourself.`;
const classSearch = (r) => (isFreight(r) ? '484122' : null);
// AmWINS lists several results for 484122: the one TNI picks, in full.
const CLASS_484122 = '484122 - General freight trucking, long-distance, less-than-truckload (LTL)';
const classChoice = (r) => (isFreight(r) ? CLASS_484122 : null);
const operationsDescription = (r) =>
  isFreight(r) ? 'Trucking for Hire - Other for hire trucking' : null;

const moneyK = (n) => (n >= 1e6 ? `$${n / 1e6}M` : n >= 1e3 ? `$${n / 1e3}K` : `$${n}`);
// "Any other topics to disclose" text, from the intake, one line per item:
//   Non-Trucking Liability (NTL) - $1M CSL
//   Motor Truck Cargo $100K with $1K Ded - Consumer Goods / Other Consumer Goods
//   More than 500 miles radius of operation
//   Trailer - 2015 Great Dane Dry Van - VIN 1GRAA0621FB700000 - $25K
//   POP Commercial - Progressive - $1M CSL - Exp Date 12/01/2026
// AmWINS has no trailer section, so each intake trailer is a line here, in TNI's format
// (2026-10-08): year, make and type, its VIN and its value; a part the intake lacks is left out.
// So is a year or value the intake couldn't read ("about 25k" stays text, flagged on the Intake step):
// never typed into the answer as it is, and a VIN the intake check flags (vin.invalid), named in the
// answer's warning (disclosureWarn; W48-02).
const number = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const trailerLine = (t) => {
  const value = number(t.value);
  const parts = [
    [number(t.year), t.make, t.type].filter(Boolean).join(' '),
    t.vin && !vinUnreadable(t.vin) ? `VIN ${t.vin}` : null,
    value ? moneyK(value) : null,
  ].filter(Boolean);
  return parts.length ? ['Trailer', ...parts].join(' - ') : null;
};
const disclosure = (r) => {
  const c = r.coverage;
  const lines = [];
  // Non-trucking liability: AmWINS has no option for it the filler knows, so TNI writes it here,
  // first, with the intake's liability limit (the maintainer, 2026-10-26).
  if (c.ntl === true)
    lines.push(['Non-Trucking Liability (NTL)', c.autoLiabLimit].filter(Boolean).join(' - '));
  if (c.cargo && c.cargoLimit) {
    // TNI's commodity, in Progressive's wording (car or auto parts, general freight), else what they haul.
    const fixed = cargoCommodity(r);
    const goods = fixed ? `${fixed.category} / ${fixed.commodity}` : r.operations.whatHaul;
    // No deductible on the intake: left out, for the agent to add (disclosureWarn; TNI, 2026-10-27).
    const ded = noCargoDeductible(r) ? '' : ` with ${moneyK(c.cargoDeductible)} Ded`;
    lines.push(`Motor Truck Cargo ${moneyK(c.cargoLimit)}${ded}${goods ? ` - ${goods}` : ''}`);
  }
  const miles = radius(r);
  if (miles)
    lines.push(
      miles > 500
        ? 'More than 500 miles radius of operation'
        : `${miles} miles radius of operation`,
    );
  for (const t of r.trailers ?? []) {
    const line = trailerLine(t);
    if (line) lines.push(line);
  }
  // The prior policy is disclosed here; the prior-carrier rows are always NO PRIOR (TNI, 2026-10-26,
  // W44-32). With a carrier as before, and without one when proof of prior insurance is assumed from
  // the other boxes (TNI, 2026-10-26, W44-29), the part the intake lacks left out. A remark in the
  // date box is no date: no "Exp Date" (TNI, 2026-10-26: answer to PR question).
  const p = r.priorInsurance?.[0];
  if (p && !noPriorInsurance(p) && !noProofOfPrior(p) && (p.carrier || priorInsuranceAssumed(r))) {
    const kind = /commercial/i.test(p.type ?? '')
      ? 'Commercial'
      : /personal/i.test(p.type ?? '')
        ? 'Personal'
        : p.type;
    const carrier = p.carrier
      ? p.carrier.toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase())
      : null;
    const unavailable =
      /\b(?:pop|proof of prior)(?:\s+(?:insurance|document))?\s+(?:unavailable|missing|not available)\b/i.test(
        otherNotes(r) ?? '',
      );
    const prefix = unavailable ? 'Prior insurance; POP document unavailable' : 'POP';
    lines.push(
      [
        [prefix, kind].filter(Boolean).join(' '),
        carrier,
        p.limit,
        /^\d{2}\/\d{2}\/\d{4}$/.test(p.expiration ?? '') ? `Exp Date ${p.expiration}` : null,
      ]
        .filter(Boolean)
        .join(' - ') + (priorPolicyExpired(r, p) ? ' - EXPIRED; confirm renewal or lapse' : ''),
    );
  }
  return lines.join('\n') || null;
};
// The units whose intake VIN the intake check flags (vin.invalid), named as the agent knows them
// ("vehicle 2 (2019 FORD Transit)") with the VIN as written: never typed (W48-02).
const badVins = (units, label) =>
  (units ?? []).flatMap((u, i) => {
    const problem = u?.vin ? vinUnreadable(u.vin) : null;
    const what = [number(u?.year), u?.make, u?.model].filter(Boolean).join(' ');
    return problem ? [`${label} ${i + 1}${what ? ` (${what})` : ''}: "${u.vin}" ${problem}`] : [];
  });
const badTrailerVinNote = (r) => {
  const bad = badVins(r.trailers, 'trailer');
  return bad.length
    ? `The intake's VIN isn't a valid VIN, so it is left out of its Trailer line (${bad.join('; ')}): correct it in client details, or add it here yourself.`
    : null;
};
const disclosureWarn = (r) =>
  [
    r.coverage.cargo && noCargoDeductible(r)
      ? `${CARGO_DEDUCTIBLE_NOTE} Add the deductible to the Motor Truck Cargo line here.`
      : null,
    badTrailerVinNote(r),
  ]
    .filter(Boolean)
    .join(' ') || null;
// The VIN list Import Data looks up: each intake VIN that looks right, one per line. A VIN the intake
// check flags is left out, and named: the agent's (W48-02).
const vinList = (r) =>
  (r.vehicles ?? [])
    .map((v) => v.vin)
    .filter((vin) => vin && !vinUnreadable(vin))
    .join('\n') || null;
const badVehicleVinNote = (r) => {
  const bad = badVins(r.vehicles, 'vehicle');
  return bad.length
    ? `The intake's VIN isn't a valid VIN, so it isn't looked up (${bad.join('; ')}): correct it in client details, or add that vehicle yourself.`
    : null;
};

// Body type as on the intake: a Van is a Cargo Van.
const bodyType = (r, a) => {
  const t = r.vehicles?.[a.vehicles ?? 0]?.type ?? null;
  return t && /^van$/i.test(t.trim()) ? 'Cargo Van' : t;
};
// Driver gender and year first licensed (TNI 2026-10-10, reversing 2026-10-09): neither is on the
// intake. Gender is TNI's standard MALE unless the agent set the driver's gender (client details or
// an accepted AI suggestion); another value there is the agent's to pick on the page.
const driverOf = (r, a) => r.drivers?.[a.drivers ?? 0] ?? null;
const genderSet = (r, a) => {
  const g = String(driverOf(r, a)?.gender ?? '').trim();
  return !g ? null : /^m(ale)?$/i.test(g) ? 'MALE' : /^f(emale)?$/i.test(g) ? 'FEMALE' : g;
};
const gender = (r, a) => {
  const g = genderSet(r, a);
  return g == null ? 'MALE' : /^(MALE|FEMALE)$/.test(g) ? g : null;
};
const genderNote = (r, a) =>
  gender(r, a) == null
    ? `The driver's gender "${genderSet(r, a)}" in client details isn't MALE or FEMALE: pick it yourself.`
    : null;
// The year first licensed: birth year + 17 (TNI's formula; live run 2026-10-10: a year the agent
// typed was refused and the application went back from Vehicles to Drivers). No readable date of
// birth is the agent's.
const birthYear = (r, a) => {
  const d = toDate(driverOf(r, a)?.dob);
  return d ? Number(d.slice(6)) : null;
};
const licenseYear = (r, a) => (birthYear(r, a) == null ? null : String(birthYear(r, a) + 17));
const licenseYearNote = (r, a) =>
  birthYear(r, a) == null
    ? "The driver's date of birth is missing or unreadable, so the year first licensed (birth year + 17) can't be worked out: answer it yourself."
    : null;
// A driver the intake marks excluded ("Excluded" in their license-number box, normalize.js; or set
// in client details). AmWINS asks nothing about excluding a driver, so TNI (2026-10-20) writes
// "(Excluded)" after their license number. With no number to write it after, the box is the agent's.
// The owner's row when the intake says the owner doesn't drive counts too (TNI, 2026-10-26: answer
// to PR question, R1: answers/owner.js driverExcluded): the first row, whatever its name (TNI, 2026-10-27:
// answer to PR question V4); a later row with the owner's name only by its own mark. The owner's row
// marked over a blank box or a Yes stays an excluded driver here (V3: only GEICO leaves it out).
const excludedDriver = (r, a) => driverExcluded(r, driverOf(r, a));
const licenseNumber = (r, a) => {
  const number = driverOf(r, a)?.licenseNumber ?? null;
  return number && excludedDriver(r, a) ? `${number} (Excluded)` : number;
};
const licenseNumberNote = (r, a) =>
  excludedDriver(r, a) && !driverOf(r, a)?.licenseNumber
    ? `${ownerRowExcluded(r, driverOf(r, a)) ? "The intake says the owner doesn't drive, so this driver, the owner, is excluded (TNI)," : 'The intake marks this driver as excluded'} and gives no license number: type their license number yourself, then "(Excluded)" after it.`
    : null;
// Underwriting questions TNI answers No (both sections), by the field names AmWINS uses.
// The second section's vehicle, MVR and conviction questions, and hazard exposure, have their own
// rules below.
// What the boxes left as the page has them are about (src/concepts.js): the agency's, unless named here.
const LEFT_AS_IS = {
  '#effectiveDate': 'quote.effective-date',
  '#expirationDate': 'quote.effective-date',
  '#dba': 'business.dba',
  '#inspectionContactEmail': 'business.contact',
  '#inspectionContactMobilePhone': 'business.contact',
};

// Every standard No keeps its own TNI decision and its exact label pattern.
/**
 * @param {string} concept
 * @param {string} tni
 * @param {string} question
 * @param {string} label
 * @returns {CarrierRule}
 */
function standardNo(concept, tni, question, label) {
  return {
    concept,
    tni,
    name: `${question} (standard: No)`,
    label,
    kind: 'bool',
    source: 'standard',
    value: () => false,
  };
}

// Keep both spellings and the page's question order. These keys are label patterns.
const UNDERWRITING_NO = {
  'subsidiary to other': 'underwriting.subsidiary',
  subsidiary: 'underwriting.subsidiary',
  'safety info': 'underwriting.safety-program',
  'other insurance': 'underwriting.other-insurance',
  'coverage denial': 'underwriting.coverage-denial',
  'past criminal activity': 'underwriting.criminal-activity',
  'criminal activity in past ?5 ?years': 'underwriting.criminal-activity',
  'code vo\\w*ation': 'underwriting.code-violation',
  'finacial default': 'underwriting.financial-default',
  'financial default': 'underwriting.financial-default',
  'finacial judgement': 'underwriting.financial-judgement',
  'financial judgement': 'underwriting.financial-judgement',
  trust: 'underwriting.trust',
  'other venture': 'underwriting.other-venture',
  'own drones': 'underwriting.drones',
  'hire other to operate drones': 'underwriting.drones',
  'use their auto': 'underwriting.use-their-auto',
  'vehicle maintenance program': 'underwriting.maintenance-program',
  'vehicle used by family': 'underwriting.family-use',
  'recruiting method': 'underwriting.driver-recruiting',
  'covered by wc': 'underwriting.workers-comp',
};

// An NTL quote gets no filings and no DOT number (TNI, 2026-10-26, W44-28: "US DOT is not added and
// filings not added if its NTL, in every case"): Filing required No, the DOT box unticked and its
// number never typed, NONE ticked when there is no MC number either; the intake's own No and an MC
// number stay the intake's. The federal filings (shown after a Yes) are then never ticked. NONE is
// accepted also when the client has a USDOT number (TNI, 2026-10-26: answer to PR question).
function filings(r) {
  if (ntlNoDotFilings(r)) return false;
  const required = r.operations.filingsRequired;
  return typeof required === 'boolean' ? required : null;
}
const filingsSource = (r) =>
  ntlNoDotFilings(r) && r.operations.filingsRequired !== false ? 'standard' : 'derived';
const dot = (r) => (ntlNoDotFilings(r) ? null : r.applicant.dot);
const dotSource = (r) => (ntlNoDotFilings(r) && r.applicant.dot ? 'standard' : 'derived');
// (TNI, 2026-10-26: answers to PR questions) NTL with primary auto liability too, or NTL mentioned
// and not answered yet (AmWINS has no NTL question: the claims box, the notes or Luna's flag):
// Filing required, the DOT box, its number, NONE (without an MC number) and the federal filings
// are the agent's, with a note saying why (`ntlDotFilingsHold`). An MC number stays the intake's.
// `held` / `holdOr`: src/normalize.js ntlHeld / ntlHoldOr, shared by the carriers.

// Transporting hazardous material (TNI, 2026-10-26, W44-32), the maintainer: "Hazmat is always no,
// if its not specifically selected" (GEICO's W43-34 rule): the intake's Yes or No; blank is No (standard),
// unless the intake points to hazardous freight: its placard answer is Yes, or what they haul or a
// line of its notes names something that may be hazardous (Progressive's HAZ_HAUL: fuel, propane,
// chemicals…; "non-hazardous" and "no hazmat" don't count). Then it's the agent's, with the reason.
const hazNotesLine = (r) =>
  String(otherNotes(r) ?? '')
    .split('\n')
    .map((s) => s.trim())
    .find((s) => HAZ_HAUL.test(s))
    ?.slice(0, 80) ?? null;
const hazmatNote = (r) => {
  if (typeof r.operations.hazmat === 'boolean') return null;
  if (r.operations.hazPlacard === true)
    return "The intake says a hazardous material placard is required but doesn't say whether they haul hazardous material: answer it yourself.";
  const what = String(r.operations.whatHaul ?? '').trim();
  if (HAZ_HAUL.test(what))
    return `What they haul ("${what.slice(0, 60)}") may be hazardous material, but the intake doesn't answer the hazmat question: answer it yourself.`;
  const line = hazNotesLine(r);
  return line
    ? `The intake doesn't answer the hazmat question, and its notes say "${line}": answer it yourself.`
    : null;
};
const hazmat = (r) =>
  typeof r.operations.hazmat === 'boolean' ? r.operations.hazmat : hazmatNote(r) ? null : false;
const hazmatSource = (r) =>
  typeof r.operations.hazmat === 'boolean' ? 'intake' : hazmatNote(r) ? 'fact' : 'standard';
// General Information "hazard exposure" (storing, treating, discharging, applying, disposing or
// transporting hazardous material; TNI, 2026-10-26: answer to PR question, #188): Yes, the intake's
// answer, when the intake's hazmat answer is Yes. Otherwise TNI's standard No (2026-10-09), also when
// the box is blank and what they haul, the notes or the placard point to hazardous freight: that
// hand-off to the agent is the transporting question's alone. "Default all answers to No" answers it
// No first, so the Yes replaces that No; the standard No replaces nothing, as before.
const hazardExposure = (r) => r.operations.hazmat === true;

// Radius bands: "< 50 MILES", "51 - 100 MILES", "101- 200 MILES", "201 + MILES". Unlimited / long
// haul is the top band.
const radius = (r) => r.operations.radiusMiles ?? (isLongHaul(r.operations.radius) ? 501 : null);

const STEPS = ['Insured Info', 'Drivers', 'Vehicles', 'Coverages', 'Underwriting'];
// The dashboard's address is spelled both ways.
const START_PAGES = ['/commerciallines', '/CommercialLines'];

// Fields in repeating sections, by the data-id the page gives them.
const dataId = (id, within = '') => `${within ? `${within} ` : ''}[data-id="${id}"]`;
const DRIVER = '#driversPanel';
const VEHICLE = '#vehiclesPanel';
// Loss History, shown by "Any prior loss?" Yes: [data-id, what it asks, kind], a step per row up to
// LOSS_ROWS (a row past them stays an unfamiliar question).
const LOSS_HISTORY = '#lossHistroyPanel';
const LOSS_ROWS = 6;
/** @type {[string, string, string][]} */
const LOSS_FIELDS = [
  ['dateOfOccurrence', 'date of occurrence', 'date'],
  ['coverageType', 'coverage type', 'choice'],
  ['description', 'type / description of claim', 'text'],
  ['dateOfClaim', 'date of claim', 'date'],
  ['amounthPaid', 'amount paid', 'text'],
  ['amountReserved', 'amount reserved', 'text'],
  ['subrogation', 'subrogation', 'bool'],
  ['claimOpen', 'claim open', 'bool'],
];
const LOSS_NOTE = incidentRowNote("each loss's details");

// "How long has the insured's current federal operating authority been active?", from the
// intake's years under its own authority ("NEW" there is 0: LESS THAN 1 YEAR; TNI, 2026-10-26:
// answer to PR question).
const authorityAge = (r) => {
  const n = r.applicant.yearsExperience;
  if (n == null) return !r.applicant.mc && !r.applicant.dot ? 'NO AUTHORITY' : null;
  return n < 1
    ? 'LESS THAN 1 YEAR'
    : n < 2
      ? '1 TO 2 YEARS'
      : n < 3
        ? '2 TO 3 YEARS'
        : 'MORE THAN 3 YEARS';
};
// A time with the insurer the intake's notes give beyond the 1 TO 2 YEARS standard (W44-29), and
// its band (TNI, 2026-10-26: answer to PR question): 3 years is 2 TO 3 (not MORE THAN 3); null when
// the time could be in two bands ("since 2023" in 2026), the agent's. Exactly 2 years, the edge
// 1 TO 2 and 2 TO 3 share, takes the upper band, 2 TO 3 YEARS (TNI, 2026-10-26: answer to PR
// question, round 2, R5: a time on a band edge takes the upper band; GEICO keeps exactly 3 at 1-3
// because the decision names 1-3, and 1 TO 2 and 2 TO 3 are both within it). 3 is no edge here:
// MORE THAN 3 doesn't include it. TNI, 2026-10-26 (answer to PR question, round 3, T4): exactly
// 2 years is 2 TO 3 YEARS, the upper band: confirmed.
// An expired policy with a time with the insurer in the notes (any time the notes give, shorter
// ones too): the agent's, as GEICO's years with the insurer is (TNI, 2026-10-26: answer to PR
// question, round 3, T6; until then the band, or 1 TO 2 YEARS). An expired policy isn't current
// (answer 7), so the notes' time may not be with a current carrier. With no time in the notes it
// stays 1 TO 2 YEARS (answer 11: asked whatever the prior insurance). TNI, 2026-10-27 (answer to
// PR question, round 5, V9): confirmed, any time, under 2 years too ("about 1 year": the agent's).
// A General Liability, Cargo or Other policy (not proof of prior, answer 8) with a time with the
// insurer in the notes, any time as for an expired one: the agent's too, as GEICO's years with
// the insurer is (TNI, 2026-10-27: answer to PR question, round 5, V8; until then the band, or
// 1 TO 2 YEARS). With no time in the notes it stays 1 TO 2 YEARS (answer 11); an auto or untyped
// policy with a time keeps its band. A range of years in the notes ("3-5 years") is answered only
// when both ends fall in one band (TNI, 2026-10-27: answer to PR question, round 5, V7).
const AMWINS_TENURE = (n) =>
  n < 2 ? '1 TO 2 YEARS' : n <= 3 ? '2 TO 3 YEARS' : 'MORE THAN 3 YEARS';
const longerTenure = (r) => {
  const t = insurerTenure(r);
  return t && t.years >= 2 ? t : null;
};
const expiredWithTenure = (r) => priorPolicyExpired(r, r.priorInsurance?.[0]) && !!insurerTenure(r);
const notAutoWithTenure = (r) => priorPolicyNotAuto(r.priorInsurance?.[0]) && !!insurerTenure(r);
const withCurrentCarrier = (r) => {
  if (expiredWithTenure(r) || notAutoWithTenure(r)) return null;
  const t = longerTenure(r);
  return t ? tenureBand(t, AMWINS_TENURE) : '1 TO 2 YEARS';
};
const withCurrentCarrierNote = (r) =>
  withCurrentCarrier(r)
    ? null
    : expiredWithTenure(r)
      ? `The intake's current policy has expired, and its notes give the time with the insurer ("${insurerTenure(r)?.line.slice(0, 80)}"): pick it yourself.`
      : notAutoWithTenure(r)
        ? `The intake's current insurance is ${String(r.priorInsurance[0].type).trim().slice(0, 30)}, not proof of prior insurance, and its notes give the time with the insurer ("${insurerTenure(r)?.line.slice(0, 80)}"): pick it yourself.`
        : `The intake's notes give the time with the current carrier ("${longerTenure(r)?.line.slice(0, 80)}"), and more than one of AmWINS' bands could fit it: pick it yourself.`;
// Federal filings from the intake's "which filings", read as every carrier reads them (filingsIntent,
// src/answers/filings.js; TNI, 2026-11-07, the maintainer): a federal liability filing ticks BMC-91
// and MCS-90 (MCS-90 comes with it), a cargo filing BMC-32. A cargo-only request ("Federal BMC-34",
// "Federal cargo filing") ticks only BMC-32 and leaves whether a liability filing is needed to the
// agent; a box that doesn't say which, or names only an SR-22 or FR-44, leaves them to the agent.
// Each one left is the agent's (`fact`) with a note. Only with Filing required Yes: the page shows
// the boxes then.
const filingsIntentOf = (r) => (filings(r) ? filingsIntent(r.operations.filingsWhich) : null);
const federalLiability = (r) => filingsIntentOf(r)?.liability ?? null;
const federalCargo = (r) => filingsIntentOf(r)?.cargo ?? null;
const filingsQuoted = (r) =>
  `"${String(r.operations.filingsWhich ?? '')
    .trim()
    .slice(0, 40)}"`;
/** @param {'liability' | 'cargo'} which */
const federalFilingNote = (which) => (r) => {
  const intent = filingsIntentOf(r);
  if (!intent || intent[which] != null) return null;
  if (intent.open === 'cargo-conflict')
    return `The intake's filings (${filingsQuoted(r)}) both ask for a cargo filing and rule one out: answer it yourself.`;
  if (intent.open === 'cargo')
    return `The intake's filings (${filingsQuoted(r)}) name a cargo filing, which isn't a liability filing: whether BMC-91 and MCS-90 are needed is yours to answer.`;
  if (intent.open === 'sr-fr-only')
    return `The intake names only ${filingsQuoted(r)}, which isn't a federal filing: answer it yourself.`;
  return String(r.operations.filingsWhich ?? '').trim()
    ? `The intake's filings (${filingsQuoted(r)}) don't say which federal filing: answer it yourself.`
    : 'The intake says a federal filing is required but not which: answer it yourself.';
};
const liabilityNote = federalFilingNote('liability');
const cargoNote = federalFilingNote('cargo');

// Vehicle Coverages: one row per vehicle (#vehicleCoveragesPanel, the same 0-based data-id as
// its vehicle's row), each with an "Exclude …" box per coverage. The boxes are found by their
// data-id; the label is the fallback, and the page misspells it (Exlude Towing & Labor, Exlucde
// Transportation Expense/ Rental Reimbursement). TNI: nothing is excluded. The intake has no
// per-vehicle (or per-coverage) answer for these six, so there is no client "not requested" to
// turn into an exclusion. "Exclude Waiver of Collision" only shows with waiver Yes (ours is No).
const VEHICLE_COVERAGES = '#vehicleCoveragesPanel';
const EXCLUSIONS = [
  ['medicalPaymentExclude', 'Medical Payments', 'medical'],
  ['uninsuredMotoristsExclude', 'Uninsured Motorists', 'uninsured'],
  ['comprehensiveDeductibleExclude', 'Comprehensive', 'comprehensive'],
  ['collisionDeductibleExclude', 'Collision', 'collision'],
  ['towingAndLaborReimbursementExclude', 'Towing & Labor', 'towing'],
  ['transportationExpenseReimbursementExclude', 'Rental Reimbursement', 'transportation|rental'],
];

// "Is a Federal Filing Required?" (the intake's own Yes or No: `filings`) left blank on the intake:
// TNI's No when the intake doesn't ask for filings (TNI, 2026-10-26, W44-32: "Your recommendations
// good", the "No unless the intake says otherwise" of W43-34). Filings named in its which-filings
// box or a line of its notes naming a filing leave it to the agent, quoted. An SR-22 alone (the
// intake's SR-22 box) doesn't: it is a state filing, and the question asks about a federal one (TNI,
// 2026-10-26: answer to PR question). A Non-Trucking quote is W44-28's, never this standard.
// Nor does a which-filings box or a notes line naming only an SR-22 or FR-44, state filings, with
// words that only describe them ("state", "filing": "Owner needs an SR-22 filing", "Filings: SR22 /
// FR-44") (TNI, 2026-10-26: answer to PR question, R16). One naming anything federal (MCS-90, BMC-91,
// BMC-34, BMC-32, "federal" or "fed", ICC, MC, interstate, FMCSA, BOC-3, UCR, authority) or another filing
// (a Form E or H, "other filings") beside it still leaves a blank to the agent.
// These are state filings too, so No with the box blank, the same `standard` (TNI, 2026-10-26: answer
// to PR question, T9): beside an SR-22 or FR-44, a Form E or H ("SR-22 and Form E": `FORM_EH`),
// the client's MC number on the same line ("SR-22, MC 123456"; an MC filing, "MC 123456 filing", stays
// federal) and a bare "filings" joined by "and", "&", "+", "plus", a comma or a slash ("SR-22 and
// filings", "SR-22 for the owner and filings"; "other filings" stays another); and a state filing or
// intrastate alone, with no SR-22 or FR-44 named ("State filing", "Intrastate"). Anything federal
// beside them still leaves a blank to the agent.
// And these, the cases T9 left to the agent, are state filings too: No with the box blank, the same
// `standard` (TNI, 2026-10-27: answer to PR question V12): a Form E or H with no SR-22 or FR-44 named
// ("Form E", "Needs a Form H filing", "State filing and Form E": `FORM_EH`); a lone "State" in the
// which-filings box (`LONE_STATE`; "State" in any other phrase, "State and federal filings" or "United
// States DOT", isn't); a state filing or intrastate beside the client's MC number ("State filing, MC
// 123456": `MC_NUMBER`); a bare or "additional" "filings" before or after the SR-22 or FR-44 ("Filings
// and SR-22": `FILINGS_AND_SR_FR`; "SR-22 and additional filings"). Anything federal beside them
// (MCS-90, BMC-91, "federal", interstate, an MC filing, the list above) and "other filings" still leave
// a blank to the agent. FR-44 counts as SR-22 throughout (TNI, 2026-10-27: answer to PR question V13).
const FILING_WORDS =
  /\bfilings?\b|\bbmc[\s-]?\d+|\bmcs[\s-]?90\b|\bform\s+[eh]\b|\bsr[\s-]?22\b|\bfr[\s-]?44\b/i;
const SR_FR = /\bsr[\s-]?22\b|\bfr[\s-]?44\b/i;
const SR_FR_NAMED =
  /(?:\bfilings?\s*(?:needed|required)?\s*:\s*)?(?:\bstate\s+)?\b(?:sr[\s-]?22|fr[\s-]?44)\b(?:\s+(?:state\s+)?filings?\b)?|\bstate\s+filings?\b/gi;
const FORM_EH = /\bforms?[\s-]*[eh](?:\s*(?:,|\/|&|\band\b|\bor\b)\s*[eh])?\b(?:\s+filings?\b)?/gi;
const MC_NUMBER = /\bmc\s*(?:#|no\.?|number)?\s*[:-]?\s*\d{3,8}\b(?!\s*filings?\b)/gi;
const SR_FR_AND_FILINGS = /(?:\band\b|&|\+|\bplus\b|,|\/)\s*(?:additional\s+)?filings?\b/gi;
// "filings" before the SR-22 or FR-44, at the start of the line, after punctuation or after a verb:
// "Filings and SR-22", "Needs filings & FR44"; not "Other filings and SR-22" or "MC filings and SR-22".
const FILINGS_AND_SR_FR =
  /(?:^\s*|[,;:.(]\s*|\b(?:needs?|wants?|requires?|with|also)\s+)(?:additional\s+)?filings?\s*(?:\band\b|&|\+|\bplus\b|,|\/)\s*(?=(?:an?\s+)?(?:state\s+)?(?:sr[\s-]?22|fr[\s-]?44)\b)/gi;
const STATE_ONLY = /\bstate\s+filings?\b|\bintra[\s-]?state\b/i;
const LONE_STATE = /^\s*state\s*\.?\s*$/i;
const INTRASTATE_NAMED = /\bintra[\s-]?state(?:\s+filings?)?\b/gi;
const FEDERAL =
  /\bfed(?:eral)?\b|\bicc\b|\bmc\b|\binterstate\b|\bfmcsa\b|\bboc[\s-]?3\b|\bucr\b|\bauthority\b/i;
const onlyStateFilings = (text) => {
  if (LONE_STATE.test(text)) return true;
  const srFr = SR_FR.test(text);
  const state = STATE_ONLY.test(text);
  if (!srFr && !state && !/\bforms?[\s-]*[eh]\b/i.test(text)) return false;
  let t = srFr ? text.replace(FILINGS_AND_SR_FR, ' ').replace(SR_FR_AND_FILINGS, ' ') : text;
  if (srFr || state) t = t.replace(MC_NUMBER, ' ');
  t = t.replace(FORM_EH, ' ');
  return (
    !FEDERAL.test(t) &&
    !FILING_WORDS.test(t.replace(SR_FR_NAMED, ' ').replace(INTRASTATE_NAMED, ' '))
  );
};
const filingLine = (r) =>
  String(otherNotes(r) ?? '')
    .split('\n')
    .map((s) => s.trim())
    .find((s) => FILING_WORDS.test(s) && !onlyStateFilings(s))
    ?.slice(0, 80) ?? null;
const filingsAsked = (r) =>
  r.operations.filingsWhich && !onlyStateFilings(String(r.operations.filingsWhich))
    ? `names filings ("${String(r.operations.filingsWhich).slice(0, 40)}")`
    : filingLine(r)
      ? `its notes say "${filingLine(r)}"`
      : null;
const filingsBlankNo = (r) => filings(r) == null && r.coverage?.ntl !== true && !filingsAsked(r);
const filingRequired = (r) => (filingsBlankNo(r) ? false : filings(r));
// An NTL quote keeps its own No and source (filingsSource, W44-28) (integration of #192 and #196).
const filingRequiredSource = (r) => (filingsBlankNo(r) ? 'standard' : filingsSource(r));
const filingRequiredNote = (r) =>
  filings(r) == null && filingsAsked(r)
    ? `The intake leaves "filings required" blank but ${filingsAsked(r)}: answer it yourself.`
    : null;

// AmWINS shows several repeater rows on one page. Give every row its own values;
// the active-driver picker is for carriers that show one driver page at a time.
/** @param {CarrierRule[]} rules @returns {CarrierRule[]} */
const perRow = (rules) =>
  rules.map(
    /** @returns {CarrierRule} */ (rule) => {
      let panel = rule.selector?.startsWith(DRIVER)
        ? DRIVER
        : rule.selector?.startsWith(VEHICLE) || rule.selector === '#marketValue'
          ? VEHICLE
          : rule.selector?.startsWith(VEHICLE_COVERAGES)
            ? VEHICLE_COVERAGES
            : null;
      if (rule.label === '^permanently attached equipment') panel = VEHICLE;
      if (!panel) return rule;
      const list = panel === DRIVER ? 'drivers' : 'vehicles';
      const selector =
        rule.selector === '#marketValue'
          ? `${VEHICLE} [data-id="costNew"]`
          : rule.label === '^permanently attached equipment'
            ? `${VEHICLE} [data-id="permanentlyAttachedEquipment"] input[type="radio"]`
            : rule.selector;
      // A vehicle's row is the one showing its VIN (the witness), whatever its position: Import
      // Valid Records draws the rows in its own order, and a VIN it rejected has no row (that
      // vehicle's answers stay the agent's). Until the import lands the rows show no VIN, so
      // nothing is typed into a row before it. Drivers and the coverage rows have no VIN: theirs
      // are still the row at the unit's position.
      if (panel === VEHICLE) {
        return {
          ...rule,
          repeat: list,
          witness: { selector: '[data-id="vin"]', path: 'vehicles[].vin' },
          repeatSelector: (r) =>
            r[list].length > 1 ? selector.replace(panel, `${panel} .app-rp-section`) : selector,
        };
      }
      return {
        ...rule,
        repeat: list,
        repeatSelector: (r, a) =>
          r[list].length > 1
            ? selector.replace(panel, `${panel} > .app-rp-section[data-id="${a[list]}"]`)
            : rule.selector || selector,
      };
    },
  );

/** @type {CarrierConfig} */
export const amwins = {
  id: 'amwins',
  name: 'AmWINS',
  product: 'commercial-auto',
  // The quote is started from Commercial Lines (its nav link on the application's pages).
  display: {
    logo: 'assets/raters/amwins.svg',
    portalUrl: 'https://myagency.amwinsadmittedplacement.com/commerciallines',
    product: 'Commercial auto',
    classesSaid: 'expediters and general freight',
  },
  hosts: [/(^|\.)amwinsadmittedplacement\.com$/],
  // What its pages draw that no other carrier does (its loading overlay, a tab per step),
  // injected before the fill engine.
  pageAdapter: 'src/content/carriers/amwins.js',
  // Where page layouts are taken as the agent works without a fill: the application only.
  layoutUrl: /\/application\/businessauto/i,
  // Where fills run (also "Fill this page"): the start page, where the risk state is picked and the
  // application opened, and the application. Never the portal's other pages (audit 2026-10-08).
  autoFillUrl: /\/(commerciallines|application\/businessauto)/i,
  // One address for every step: layouts, fill and field-change events name the step (the visible
  // step heading) only when it is one of these headings (src/usage.js knownStep).
  layoutSteps: STEPS,
  // The same steps, in the application's order, for the side panel's page strip: the step shown
  // is read from its heading (a fill's or the recorder's), not the address.
  quoteSteps: STEPS.map((name) => ({ name, step: name })),
  // The rules below answer these sections row by row; a generic label rule never does. A row the
  // intake doesn't describe stays the agent's: on 2026-10-08 a trailer added by hand as a second
  // vehicle got the first vehicle's body type from the generic "body type" rule.
  // The generic label rules (src/rules.js) fill AmWINS' single questions, never its row sections.
  useGenericRules: true,
  rowSections: [DRIVER, VEHICLE, VEHICLE_COVERAGES],
  // The risk state on the start page (filled from the intake): the panel warns when the one picked
  // isn't the intake's garaging state, e.g. an agent's change (src/quote-state.js).
  quoteState: { pages: START_PAGES, key: 'riskState' },
  // No answer waits on the server (timing of the first three quotes: 0 of 294 answers sent a
  // request): fill a round of answers at a time.
  batch: true,
  // The business classes these rules were written and checked for (expediters and general freight
  // haulers), as isFreight reads them: the class or what they haul names expediting or general
  // freight (a missing class is still review mode).
  supportedClasses: [{ re: EXPEDITING_OR_GENERAL_FREIGHT, whatHaul: true }],
  // Import Data right after the VIN list is filled, before the vehicle boxes, which it fills.
  actions: [
    ...[1, 2, 3].map(
      /** @returns {CarrierAction} */ (index) => ({
        id: `addDriver${index}`,
        text: '^add driver$',
        // The previous driver's row is in and filled (any of its intake answers on the page); not
        // just its license number, which a driver can be missing and would then block every later row.
        when: (r) => r.drivers.length > index,
        afterAny: ['first', 'last', 'dob', 'licenseNumber'].map(
          (f) => `drivers[${index - 1}].${f}`,
        ),
        unlessSelector: `#driversPanel > .app-rp-section[data-id="${index}"]`,
        verify: { appears: `#driversPanel > .app-rp-section[data-id="${index}"]` },
        label: `Add Driver ${index + 1}`,
      }),
    ),
    // Start: the Auto tile opens the risk state box; Open New Application once the state is in.
    {
      id: 'autoApplication',
      page: START_PAGES,
      text: '^auto$',
      unless: ['amwins.riskState'],
      unlessActions: ['openApplication'],
      verify: 'revealed',
      label: 'Auto application',
    },
    {
      id: 'openApplication',
      page: START_PAGES,
      text: '^open new application$',
      after: ['amwins.riskState'],
      loads: true,
      quietMs: 250,
      verify: { page: '/application/businessauto' },
      label: 'Open New Application',
    },
    {
      id: 'importVins',
      text: '^import data$',
      after: ['amwins.vinList'],
      immediate: true,
      verify: { appears: '#vehLookupSuccess.show' },
      label: 'Import Data',
    },
    // Import Data only shows a preview: this adds the vehicles (and redraws their rows).
    // Done only once the rows changed (the VIN and decoded values drawn into them, the list
    // emptied): a click the page didn't take is tried again, then left to the agent.
    {
      id: 'importVinRecords',
      text: '^import valid records$',
      afterActions: ['importVins'],
      immediate: true,
      verify: 'revealed',
    },
    // Underwriting: answers every General Information question No in one go (before the rules
    // below answer them one at a time; "other topics" is set back to Yes afterwards). Not while
    // an answer the agent gave is on the step: it reset a Yes of theirs (reproduced 2026-10-08),
    // and the rules answer the other questions anyway.
    {
      id: 'defaultNo',
      text: '^default all answers to\\W*no\\W*$',
      immediate: true,
      skipIfProtected: true,
    },
  ],
  // Each step ends with Save & Continue (saves the draft, opens the next step) once nothing is
  // left for the agent, only on the steps listed (the maintainer, 2026-11-07, audit ENG-01): a step
  // AmWINS adds or renames is answered and its Save & Continue left to the agent. Underwriting, the
  // declaration step, isn't one: it ends with Submit, and the declaration is the agent's.
  advance: {
    text: '^save\\s*(&|and)\\s*continue$',
    steps: ['Insured Info', 'Drivers', 'Vehicles', 'Coverages'],
  },
  // Where the quote ends (the maintainer, 2026-10-25: "on AmWINS that's when we count it done"): a
  // fill on Underwriting that leaves the agent nothing but the declaration. The panel then says Quote
  // done, the declaration and Submit are the agent's, and chimes once (sidepanel quoteFinished,
  // rememberFill). The declaration is never ticked and Submit never clicked.
  finishedAt: {
    id: 'declaration',
    steps: ['Underwriting'],
    left: ['Declaration'],
    said: 'Tick the declaration, then click Submit',
    sub: '',
  },
  // Every rule of a repeating section is repeated per row (perRow).
  rules: perRow([
    // --- Start (/commerciallines) --------------------------------------------------------------
    {
      concept: 'quote.state',
      name: 'Risk state',
      label: 'select a risk state',
      path: 'amwins.riskState',
      kind: 'state',
      source: 'derived',
      value: (r) => r.garaging?.state ?? null,
    },

    // --- Insured Info --------------------------------------------------------------------------
    // The agency's own details, effective dates and the inspection contact's mobile phone are left
    // as the page has them.
    // Agency Information (#agnecyName, #contactName, #phone, #email are the agency's), website,
    // DBA and policy dates stay as the page has them.
    ...[
      '#agnecyName',
      '#contactName',
      '#phone',
      '#email',
      '#website',
      '#effectiveDate',
      '#expirationDate',
      '#dba',
      '#inspectionContactMobilePhone',
    ].map(
      /** @returns {CarrierRule} */ (selector) => ({
        concept: LEFT_AS_IS[selector] ?? 'quote.agency',
        selector,
        name: `Left as the page has it (${selector.slice(1)})`,
        ignore: true,
      }),
    ),
    // Contact Information: the client's name, office phone and email; single contact stays Yes.
    // The email is the intake's (TNI, 2026-11-19: agents typed the intake's on 10 of 35 quotes);
    // with none on the intake the box is the agent's.
    {
      concept: 'business.contact',
      selector: '#inspectionContactName',
      name: 'Contact name (the owner)',
      source: 'derived',
      value: ownerFull,
    },
    {
      concept: 'business.contact',
      selector: '#inspectionContactOfficePhone',
      name: 'Contact phone',
      source: 'derived',
      value: businessPhone,
    },
    {
      concept: 'business.contact',
      selector: '#inspectionContactEmail',
      name: 'Contact email',
      path: 'applicant.email',
    },
    {
      concept: 'business.name',
      selector: '#name',
      name: 'Named insured (company, else the owner)',
      source: 'derived',
      value: (r) => companyName(r.applicant.name) || ownerFull(r),
    },
    {
      concept: 'owner.name',
      selector: '#ownerName',
      name: 'Owner full name',
      source: 'derived',
      value: ownerFull,
    },
    {
      concept: 'owner.dob',
      selector: '#ownerDob',
      name: 'Owner date of birth',
      kind: 'date',
      source: 'derived',
      clientFact: true,
      value: (r) => owner(r).dob,
      note: ownerDobNote,
    },
    {
      concept: 'business.address',
      selector: '#mailingAddress',
      name: 'Mailing street',
      path: 'garaging.street',
      source: 'derived',
      value: streetWithUnit,
    },
    { concept: 'business.address', selector: '#mailingCity', path: 'garaging.city' },
    // The list has no blank entry: it starts on Alabama, which isn't an answer.
    {
      concept: 'business.address',
      selector: '#mailingState',
      path: 'garaging.state',
      replace: true,
    },
    {
      concept: 'business.address',
      selector: '#mailingZip',
      path: 'garaging.zip',
      source: 'derived',
      value: zipValue,
    },
    {
      concept: 'business.contact',
      selector: '#businessPhone',
      name: 'Business phone',
      source: 'derived',
      value: businessPhone,
    },
    {
      concept: 'business.structure',
      selector: '#entityType',
      name: 'Entity type (from the company name)',
      kind: 'choice',
      source: 'derived',
      clientFact: true,
      value: entityType,
      note: entityTypeNote,
      warn: entityTypeWarn,
    },
    {
      concept: 'business.years',
      selector: '#yrsInBusiness',
      tni: 'amwins.years',
      name: 'Years in business (standard when blank: New Venture)',
      kind: 'choice',
      source: yearsSource,
      value: yearsInBusiness,
      note: yearsNote,
    },
    {
      concept: 'business.years',
      selector: '#yearBusinessEstablished',
      tni: 'amwins.years',
      name: 'Year established (standard when blank: this year)',
      kind: 'int',
      source: establishedSource,
      value: yearEstablished,
    },
    standardNo('business.nonprofit', 'amwins.retail-nonprofit', 'Non-profit', '^is non profit$'),
    {
      concept: 'business.contact',
      tni: 'amwins.contact',
      name: 'Single contact (standard: Yes)',
      label: '^is single contact$',
      kind: 'bool',
      source: 'standard',
      value: () => true,
    },
    {
      concept: 'business.address',
      tni: 'amwins.named-insured',
      name: 'Garage address same as mailing (standard)',
      label: '^same as mailing address',
      kind: 'bool',
      source: 'standard',
      value: () => true,
    },
    // The box doesn't copy the address over: the garage boxes are filled too.
    {
      concept: 'vehicle.garaging',
      selector: dataId('address', '#garagePanel'),
      name: 'Garage street',
      path: 'garaging.street',
      source: 'derived',
      value: streetWithUnit,
    },
    {
      concept: 'vehicle.garaging',
      selector: dataId('city', '#garagePanel'),
      name: 'Garage city',
      path: 'garaging.city',
    },
    {
      concept: 'vehicle.garaging',
      selector: dataId('state', '#garagePanel'),
      name: 'Garage state',
      kind: 'state',
      source: 'derived',
      value: (r) => r.garaging?.state ?? null,
    },
    {
      concept: 'vehicle.garaging',
      selector: dataId('zip', '#garagePanel'),
      name: 'Garage ZIP',
      path: 'garaging.zip',
      source: 'derived',
      value: zipValue,
    },
    {
      concept: 'business.class',
      selector: '#natureOfBusiness',
      name: 'Nature of business (TRANSPORTATION for expediters / general freight)',
      kind: 'choice',
      source: 'derived',
      value: (r) => (isFreight(r) ? 'TRANSPORTATION' : null),
      note: freightNote('The nature of business'),
    },
    {
      concept: 'business.retail-percent',
      selector: '#retailOrServiceOperationPert',
      tni: 'amwins.retail-nonprofit',
      name: 'Retail / service operations % (standard: 0)',
      source: 'standard',
      value: () => '0',
    },
    {
      concept: 'business.class',
      selector: '#classCodeAndDescription',
      name: 'Classification (484122 for expediters / general freight)',
      kind: 'search-select',
      source: 'derived',
      search: classSearch,
      value: classChoice,
      note: freightNote('The classification'),
    },
    {
      concept: 'business.operations-description',
      selector: '#operationDescription',
      name: 'Description of operations (for hire, for expediters / general freight)',
      source: 'derived',
      value: operationsDescription,
      note: freightNote('The description of operations'),
    },
    // Lienholders and lessors are added after the quote (TNI, 2026-10-09).
    standardNo(
      'coverage.additional-insured',
      'amwins.additional-interest',
      'Additional interest',
      '^has additional interest$',
    ),
    {
      concept: 'coverage.waiver-of-subrogation',
      selector: '#waiverType',
      tni: 'amwins.waiver-type',
      name: 'Waiver type (standard: NONE)',
      kind: 'choice',
      source: 'standard',
      value: () => 'NONE',
    },
    // Filing counts: skipped (TNI).
    ...['#stateFillings', '#stateCargoFillings', '#otherFillings'].map(
      /** @returns {CarrierRule} */ (selector) => ({
        concept: 'filings.which',
        selector,
        name: 'Filing count (skipped)',
        ignore: true,
      }),
    ),
    // Prior insurance section only: every carrier dropdown is NO PRIOR (the proof of prior insurance goes in the disclosure).
    // TNI's standard, with prior insurance on the intake too (TNI, 2026-10-26, W44-32).
    // AmWINS rebuilds the year panels when Years in Business changes and on the reload after
    // Save & Continue, collapses them all when there is more than one, and a year can have more
    // than one coverage row. So: every carrier dropdown in a prior-carrier coverage panel (not the hidden
    // template), in page order, visible or collapsed, up to six (live IL run: years 1 and 2 were
    // never filled and the agent set one by hand).
    ...Array.from({ length: 6 }, (_, n) => ({
      concept: 'prior.carrier',
      selector: '#priorCarrierPanel .coveragePanel [data-id="carrierName"]',
      tni: 'amwins.prior-carrier',
      name: `Prior carrier ${n + 1} (standard: NO PRIOR)`,
      kind: 'choice',
      source: 'standard',
      value: () => 'NO PRIOR',
      hidden: true,
    })),
    {
      concept: 'filings.required',
      tni: 'amwins.federal-filing',
      name: 'Filings required (TNI: No when the intake is silent)',
      label: '^filling required$',
      kind: 'bool',
      source: held(filingRequiredSource),
      value: filingRequired,
      note: holdOr(filingRequiredNote),
    },
    // "Does the insured have a DOT or MC number?": the NONE, DOT and MC boxes.
    {
      concept: 'business.usdot',
      selector: '#hasDotNumber',
      tni: 'amwins.ntl',
      name: 'Has a DOT number',
      kind: 'bool',
      source: held(dotSource),
      value: (r) => !!dot(r),
      note: holdOr(),
    },
    {
      concept: 'business.mc',
      selector: '#hasMcNumber',
      name: 'Has an MC number',
      kind: 'bool',
      source: 'derived',
      value: (r) => !!r.applicant.mc,
    },
    {
      concept: 'business.usdot',
      selector: '#noNumber',
      tni: 'amwins.ntl',
      name: 'No DOT / MC number',
      kind: 'bool',
      source: (r) => (r.applicant.mc ? 'derived' : held(dotSource)(r)),
      value: (r) => !dot(r) && !r.applicant.mc,
      note: (r) => (r.applicant.mc ? null : ntlDotFilingsHold(r)),
    },
    {
      concept: 'business.usdot',
      selector: '#dotNumber',
      name: 'DOT number',
      source: held('derived'),
      value: (r) => digits(dot(r)),
      note: holdOr(),
    },
    {
      concept: 'business.mc',
      selector: '#mcNumber',
      name: 'MC number',
      source: 'derived',
      value: (r) => digits(r.applicant.mc),
    },
    // Shown with Filing required Yes.
    {
      concept: 'filings.authority-age',
      selector: '#howLongFederalOperatingAuthorityActive',
      name: 'Federal authority active for (years under own authority)',
      kind: 'choice',
      source: 'derived',
      value: authorityAge,
    },
    {
      concept: 'filings.which',
      name: 'Federal BMC-91',
      label: '^federal bmc91$',
      kind: 'bool',
      source: held((r) => (liabilityNote(r) ? 'fact' : 'derived')),
      value: federalLiability,
      note: holdOr(liabilityNote),
    },
    {
      concept: 'filings.which',
      name: 'Federal liability MCS-90',
      label: '^federal liability mcs90$',
      kind: 'bool',
      source: held((r) => (liabilityNote(r) ? 'fact' : 'derived')),
      value: federalLiability,
      note: holdOr(liabilityNote),
    },
    {
      concept: 'filings.which',
      name: 'Federal cargo BMC-32',
      label: '^federal cargo bmc32$',
      kind: 'bool',
      source: held((r) => (cargoNote(r) ? 'fact' : 'derived')),
      value: federalCargo,
      note: holdOr(cargoNote),
    },
    // The client's insurance history the intake doesn't give. TNI's standards (2026-10-19, after a
    // live run; may change later): 1 TO 2 YEARS with the current carrier and no claim-free loss
    // runs. Valued loss runs: No too (TNI, 2026-10-19, a later AmWINS run: "valued loss runs are
    // always NO").
    // TNI (2026-10-26, W44-29: proof of prior insurance is "1-3 years at least"): 1 TO 2 YEARS
    // stays, and a longer time with the insurer than that the notes give isn't shortened: its band
    // (TNI, 2026-10-26: answer to PR question; the Intake step quotes the line, `prior.tenure`), or
    // the agent's, with the line quoted, when two bands could fit it. No prior insurance on the
    // intake doesn't change it (TNI, 2026-10-26: answer to PR question).
    // Answered wherever the page shows it: with "Is a Federal Filing Required?" Yes, also without a
    // DOT or MC number (TNI, 2026-10-26: answer to PR question, round 2, R7; until then only with a
    // DOT or MC number). Without a filing the page hides it, and hidden fields aren't filled.
    // An expired policy with a time in the notes: the agent's, as on GEICO (TNI, 2026-10-26: answer
    // to PR question, round 3, T6; withCurrentCarrier above).
    {
      concept: 'prior.tenure',
      selector: '#howLongWithCurrentCarrier',
      tni: 'amwins.current-carrier-tenure',
      name: 'How long with the current carrier (standard: 1 TO 2 YEARS)',
      kind: 'choice',
      source: (r) => (!withCurrentCarrier(r) ? 'fact' : longerTenure(r) ? 'derived' : 'standard'),
      value: withCurrentCarrier,
      note: withCurrentCarrierNote,
    },
    standardNo(
      'prior.loss-runs',
      'amwins.loss-runs',
      'Claim-free loss runs',
      '^can provide claim free loss run$',
    ),
    standardNo('prior.loss-runs', 'amwins.loss-runs', 'Valued loss runs', '^valued loss runs$'),
    // Any prior loss: always No on AmWINS, whatever the intake's claims box says (TNI standard,
    // 2026-11-25, W48-12). The Loss History rows below stay mapped as client facts (W48-04) in
    // case the agent switches it to Yes manually.
    standardNo('prior.losses', 'amwins.prior-loss', 'Any prior loss', '^any prior loss$'),
    // Its Loss History rows (#lossHistroyPanel, the page's spelling), one per loss: the client's
    // facts. The intake has only the claims box's text, never read into a date, a type or an amount
    // (W48-04: they were unfamiliar questions). A step per row, up to LOSS_ROWS; with No the panel
    // stays hidden. The boxes by their data-id; the Yes / No groups, which have none, by their name
    // read as words ("subrogation 0", the row last).
    ...LOSS_FIELDS.flatMap(([id, what, kind]) =>
      Array.from(
        { length: LOSS_ROWS },
        /** @returns {CarrierRule} */ () => ({
          concept: 'prior.losses',
          ...(kind === 'bool'
            ? { label: `^${what} \\d+$` }
            : { selector: dataId(id, LOSS_HISTORY) }),
          name: `Loss history: ${what} (the agent's)`,
          kind,
          source: 'fact',
          note: LOSS_NOTE,
        }),
      ),
    ),

    // --- Drivers ---------------------------------------------------------------------------------
    // Names and license number first: they retitle the driver panel; gender, marital status and
    // license year after them. Gender and marital status sit between them on the page: a batch
    // round keeps this order, while answers given one at a time go down the page.
    { concept: 'driver.name', selector: dataId('firstName', DRIVER), path: 'drivers[].first' },
    {
      concept: 'driver.name',
      selector: dataId('middleName', DRIVER),
      name: 'Middle name (only when the intake has one)',
      path: 'drivers[].middle',
      ignore: (r, a) => !r.drivers?.[a.drivers ?? 0]?.middle,
    },
    { concept: 'driver.name', selector: dataId('lastName', DRIVER), path: 'drivers[].last' },
    { concept: 'driver.dob', selector: dataId('dateOfBirth', DRIVER), path: 'drivers[].dob' },
    // An excluded driver's number ends in "(Excluded)" (TNI 2026-10-20, excludedDriver above).
    {
      concept: 'driver.license-number',
      selector: dataId('licenseNumber', DRIVER),
      path: 'drivers[].licenseNumber',
      source: (r, a) => (excludedDriver(r, a) ? 'derived' : 'intake'),
      value: licenseNumber,
      note: licenseNumberNote,
    },
    {
      concept: 'driver.license-state',
      selector: dataId('licenseState', DRIVER),
      path: 'drivers[].licenseState',
    },
    // Gender and the year first licensed aren't on the intake: TNI's standards (2026-10-10; the
    // agent's from 2026-10-09): MALE unless the agent set the driver's gender, and birth year + 17
    // (none without a readable date of birth). Marital status from the intake; none there is the
    // agent's (until 2026-10-09 MARRIED, flagged to confirm).
    {
      concept: 'driver.gender',
      selector: dataId('gender', DRIVER),
      tni: 'general.gender',
      name: 'Gender (standard: MALE unless set in client details)',
      kind: 'choice',
      // A value set but not MALE or FEMALE is the agent's to pick, never the AI's (a fact).
      source: (r, a) =>
        genderSet(r, a) == null ? 'standard' : gender(r, a) == null ? 'fact' : 'derived',
      value: gender,
      note: genderNote,
    },
    {
      concept: 'driver.marital-status',
      selector: dataId('martialStatus', DRIVER),
      name: 'Marital status',
      kind: 'choice',
      path: 'drivers[].maritalStatus',
      clientFact: true,
    },
    {
      concept: 'driver.year-licensed',
      selector: dataId('licenseYear', DRIVER),
      tni: 'general.year-licensed',
      name: 'Year licensed (standard: birth year + 17)',
      source: (r, a) => (birthYear(r, a) == null ? 'fact' : 'standard'),
      value: licenseYear,
      note: licenseYearNote,
    },

    // --- Vehicles --------------------------------------------------------------------------------
    {
      concept: 'quote.attachments',
      name: 'File upload (not used)',
      label: '^select files?',
      ignore: true,
    },
    // After Submit, "Thank you for the submission!" offers to copy it to another product (BOP/Package,
    // GL only, Property, Workers' Comp): not a quote question, left as the page has it (W46-09: it
    // was counted as unfamiliar in 11 quotes, 2026-11-03 – 11-05).
    {
      concept: 'quote.product',
      selector: '#product-copy',
      name: 'Product to copy the submission to (after Submit; left as the page has it)',
      ignore: true,
    },
    {
      concept: 'vehicle.vin',
      selector: '#vehLookupVin',
      path: 'amwins.vinList',
      name: 'VINs to look up (one per line)',
      source: 'derived',
      value: vinList,
      clientFact: true,
      // No VIN left to look up: the list is the agent's; some left: the rest are listed, with the warning.
      note: (r) => (vinList(r) ? null : badVehicleVinNote(r)),
      warn: (r) => (vinList(r) ? badVehicleVinNote(r) : null),
    },
    {
      concept: 'vehicle.garaging',
      selector: dataId('locationNumber', VEHICLE),
      tni: 'amwins.vehicle-location',
      name: 'Vehicle location (standard: the first, the insured)',
      kind: 'first-option',
      source: 'standard',
      value: () => 'first option',
    },
    // VIN, year, make, model come from Import Data (its wording wins). Each row below is found by
    // its VIN (the witness set at the end of this list), so a vehicle the import didn't add has
    // no row and stays the agent's: nothing is typed into a blank row.
    ...['vin', 'year', 'make', 'model'].map(
      /** @returns {CarrierRule} */ (field) => ({
        concept: `vehicle.${field}`,
        selector: dataId(field, VEHICLE),
        path: `vehicles[].${field}`,
        trustPage: true,
      }),
    ),
    {
      concept: 'vehicle.type',
      selector: dataId('bodyType', VEHICLE),
      name: 'Body type (as on the intake)',
      source: 'derived',
      value: bodyType,
      replace: true,
    },
    // From the VIN decoder; required, so flagged only when it stays empty.
    {
      concept: 'vehicle.gvw',
      selector: dataId('grossVehicleWeight', VEHICLE),
      name: 'GVW (from Import Data)',
      ignore: true,
      emptyNote:
        'GVW comes from Import Data / the VIN; it stayed empty, so enter it from the registration.',
    },
    {
      concept: 'vehicle.value',
      selector: '#marketValue',
      path: 'vehicles[].value',
      name: 'Vehicle value',
      note: vehicleValueNote,
    },
    {
      concept: 'operations.for-hire',
      selector: dataId('usageType', VEHICLE),
      name: 'Usage type (For hire, for expediters / general freight)',
      kind: 'choice',
      source: 'derived',
      value: (r) => (isFreight(r) ? 'FOR HIRE' : null),
      note: freightNote('The usage type'),
    },
    {
      concept: 'operations.radius',
      selector: dataId('radius', VEHICLE),
      name: 'Radius',
      kind: 'int',
      source: 'derived',
      value: radius,
    },
    {
      concept: 'vehicle.equipment',
      tni: 'amwins.equipment',
      name: 'Permanently attached equipment (standard: No unless the intake gives a value)',
      label: '^permanently attached equipment',
      kind: 'bool',
      source: equipmentSource,
      clientFact: true,
      value: equipment,
      note: equipmentNote,
    },

    // --- Coverages -------------------------------------------------------------------------------
    {
      concept: 'coverage.liability',
      name: 'CSL liability limit',
      label: '^csl liability limit$',
      path: 'coverage.autoLiabLimit',
    },
    // Uninsured motorists Yes at $100K, rental $40 a day ($1,200) and towing $75: TNI's (recorded
    // 2026-10-26, W44-32: "limits are fine"). Each `std` writes another amount the same way
    // (CarrierRule `std`; test/std-metadata.test.mjs holds it to the rule).
    {
      concept: 'coverage.um',
      tni: 'amwins.um',
      name: 'Uninsured motorists (standard: Yes)',
      label: '^uninsured motorists$',
      kind: 'bool',
      source: 'standard',
      value: () => true,
    },
    {
      concept: 'coverage.rental',
      tni: 'amwins.rental',
      name: `Rental reimbursement (standard: ${usd(STANDARDS.rental.perDay)}/day, ${usd(STANDARDS.rental.max)})`,
      label: 'transportation expense|rental reimbursement',
      kind: 'choice',
      source: 'standard',
      value: () => `${usd(STANDARDS.rental.perDay)} day / ${usd(STANDARDS.rental.max)} total`,
      std: {
        id: 'rental',
        write: (r) => `${usd(r.perDay)} day / ${usd(r.max)} total`,
        name: (r) => `Rental reimbursement (standard: ${usd(r.perDay)}/day, ${usd(r.max)})`,
      },
    },
    {
      concept: 'coverage.um',
      selector: '#uninsuredMotoristsLimit',
      tni: 'amwins.um',
      name: `UM limit (standard: ${usdK(STANDARDS.umCsl, 'K')})`,
      kind: 'choice',
      source: 'standard',
      value: () => usdK(STANDARDS.umCsl, 'K'),
      std: { id: 'umCsl', write: (a) => umK(a), name: (a) => `UM limit (standard: ${umK(a)})` },
    },
    dollarChoice(
      'medPay',
      'coverage.medpay',
      '#medicalPayment',
      'amwins.medpay-pip',
      'Medical payments',
    ),
    dollarChoice(
      'compDeductible',
      'coverage.comp-coll',
      '#comprehensiveDeductible',
      'amwins.comp-coll',
      'Comprehensive deductible',
    ),
    dollarChoice(
      'collDeductible',
      'coverage.comp-coll',
      '#collisionDeductible',
      'amwins.comp-coll',
      'Collision deductible',
    ),
    standardNo(
      'coverage.waiver-of-collision',
      'amwins.waiver-collision',
      'Waiver of collision',
      '^has waiver of collision$',
    ),
    {
      concept: 'coverage.roadside',
      selector: '#towingAndLaborReimbursement',
      tni: 'amwins.towing',
      name: 'Towing and labor (standard: $75)',
      kind: 'choice',
      source: 'standard',
      value: () => '$75',
    },
    // PIP: No whenever Medical Payments is offered, which on AmWINS is always (the Coverages step
    // has #medicalPayment, $5,000 above; TNI, 2026-10-26, W44-26). The page pre-selects Yes, so ours
    // replaces it. The limit box only shows with Yes. The same in every state, no-fault states (FL,
    // NY, MI) too: AmWINS, as the broker, picks the right coverage on its side when it prepares the
    // quote (TNI, 2026-10-26: answer to PR question).
    {
      concept: 'coverage.pip',
      tni: 'amwins.medpay-pip',
      name: 'Personal Injury Protection (standard: No, Medical Payments is offered)',
      label: '^personal injury protection$',
      kind: 'bool',
      source: 'standard',
      value: () => false,
      replace: true,
    },
    {
      concept: 'coverage.pip',
      selector: '#personalInjuryProtectionLimit',
      name: 'Personal Injury Protection limit (only with PIP Yes)',
      ignore: true,
    },
    // Liability auto symbol: 6 only.
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(
      /** @returns {CarrierRule} */ (n) => ({
        concept: 'coverage.auto-symbol',
        selector: `#autoSymbol${n}`,
        tni: 'amwins.auto-symbol',
        name: `Auto symbol ${n}${n === 6 ? ' (standard: 6)' : ' (standard: unticked)'}`,
        group: 'Liability coverage auto symbol',
        kind: 'bool',
        source: 'standard',
        value: () => n === 6,
      }),
    ),
    // Nothing is excluded, on every vehicle's row: one rule per box, repeated per vehicle below.
    ...EXCLUSIONS.map(
      /** @returns {CarrierRule} */ ([id, title, topic]) => ({
        concept: 'coverage.exclusions',
        selector: dataId(id, VEHICLE_COVERAGES),
        tni: 'amwins.no-exclusions',
        name: `Exclude ${title} (standard: No, not excluded)`,
        label: `^ex\\w*de\\b.*(${topic})`,
        not: 'waiver',
        kind: 'bool',
        source: 'standard',
        value: () => false,
      }),
    ),

    // --- Underwriting questions --------------------------------------------------------------------
    // TNI answers this section No (2026-10-09), also when the intake reports claims or leased
    // vehicles; hazardous material is the intake's answer, and blank is No unless the intake points
    // to hazardous freight (hazmat above; TNI, 2026-10-26, W44-32); hazard exposure is Yes when the
    // intake's hazmat is Yes (hazardExposure above; TNI, 2026-10-26: answer to PR question).
    ...[
      ['operations.non-owned-vehicles', 'Vehicles not owned', '^any vehicle not owned$'],
      ['underwriting.leased-to-others', 'Vehicles leased to others', '^vehicle leased$'],
      ['underwriting.mvr-verification', 'MVR verification', '^mvr verification$'],
      [
        'underwriting.unscheduled-vehicles',
        'Owned unscheduled vehicles',
        '^owned unscheduled vehicle$',
      ],
      [
        'underwriting.convictions',
        'Convictions / moving violations',
        '^convictions moving violations$',
      ],
    ].map(([concept, question, label]) =>
      standardNo(concept, 'amwins.underwriting-second', question, label),
    ),
    {
      concept: 'operations.hazmat',
      tni: 'amwins.hazmat',
      name: 'Hazardous material (standard: No unless the intake says otherwise)',
      label: '^transporting hazardous material$',
      kind: 'bool',
      path: 'operations.hazmat',
      source: hazmatSource,
      value: hazmat,
      note: hazmatNote,
    },
    // Hazard exposure: Yes when the intake's hazmat is Yes, otherwise No (hazardExposure above;
    // TNI, 2026-10-26: answer to PR question).
    {
      concept: 'underwriting.hazard-exposure',
      tni: 'amwins.hazard-exposure',
      name: "Underwriting: hazard exposure (standard: No; Yes when the intake's hazmat is Yes)",
      label: '^hazard exposure$',
      kind: 'bool',
      source: (r) => (hazardExposure(r) ? 'intake' : 'standard'),
      value: hazardExposure,
      replace: hazardExposure,
    },
    ...Object.entries(UNDERWRITING_NO).map(([pattern, concept]) =>
      standardNo(
        concept,
        'amwins.underwriting-general',
        `Underwriting: ${pattern.replace(/[?\\]/g, '')}`,
        `^${pattern}$`,
      ),
    ),
    // Foreign operations: No, also when the intake says the client takes loads to Canada
    // (operations.canadaLoads): hauling loads to Canada isn't foreign operations on AmWINS (TNI,
    // 2026-11-07, the maintainer; amwins.foreign-operations), so the rule reads nothing from the record.
    standardNo(
      'underwriting.foreign-operations',
      'amwins.foreign-operations',
      'Underwriting: foreign operations',
      '^foreign operations$',
    ),
    // Yes again after "Default all answers to No".
    {
      concept: 'underwriting.other-disclosures',
      tni: 'amwins.disclose',
      name: 'Other topics to disclose (standard: Yes)',
      label: '^other topic$',
      kind: 'bool',
      source: 'standard',
      value: () => true,
      replace: true,
    },
    {
      concept: 'underwriting.other-disclosures',
      name: 'Disclosure details (from the intake)',
      label: '^disclosure details$',
      source: 'derived',
      value: disclosure,
      warn: disclosureWarn,
    },
    // The declaration is the agent's to make.
    {
      concept: 'quote.declaration',
      selector: '#accept',
      name: 'Declaration',
      kind: 'bool',
      source: 'attestation',
      note: 'The declaration is yours. Then submit.',
    },
  ]),
};
