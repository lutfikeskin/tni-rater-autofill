// @ts-check
import { isLongHaul } from '../../normalize.js';
import { recentModel, vehicleFinancing, trailerFinancing } from '../../answers/vehicles.js';

/** @import { CarrierRule } from '../../../types.js' */

// A vehicle or trailer ZIP with none on the intake: Progressive's own value is left as it is,
// and only a field still empty when the fill ends is the agent's.
export const noIntakeZip = (r) => !r.garaging?.zip;
export const vehicleZipNote = (r) =>
  noIntakeZip(r)
    ? 'The intake has no garaging ZIP and Progressive left this empty: enter where the vehicle is kept.'
    : null;

// "Had the vehicle less than one year": TNI's standard No (2026-10-19), except for a vehicle of this
// model year or later (src/answers/vehicles.js recentModel): that one is the agent's to ask the client.
export const ownedUnderYearSource = (r, a) => (recentModel(r, a) ? 'fact' : 'standard');
export const ownedUnderYearNote = (r, a) =>
  recentModel(r, a)
    ? `This vehicle is a ${recentModel(r, a).year} model, so it may have been bought less than a year ago: ask the client and answer it yourself.`
    : null;

// Loan / lease (src/answers/vehicles.js), as Progressive's options write it; null is the agent's.
const LOAN_LEASE = { loan: 'Yes - Loan', lease: 'Yes - Lease', owned: 'No' };
export const loanLease = (r) => LOAN_LEASE[vehicleFinancing(r)] ?? null;
export const trailerLoanLease = (r) => LOAN_LEASE[trailerFinancing(r)] ?? null;
export const trailerValueNote = (r, a) => {
  const v = r.trailers?.[a.trailers ?? 0]?.value;
  return v != null && typeof v !== 'number'
    ? `The intake's trailer value "${v}" isn't a dollar amount: enter it yourself.`
    : null;
};

// The trailer's pages carry the vehicle's data-model names (RiskInput.VIN, RiskInput.Radius…):
// the vehicle's questions are never looked for there, and the trailer's only there.
export const TRAILER_PAGES = ['MostCommonTrailers', 'AddTrailer'];
/** @param {CarrierRule} rule @returns {CarrierRule} */
export const offTrailerPages = (rule) => ({ ...rule, notPages: TRAILER_PAGES });
// Add Trailer's Make list without the intake's make.
export const TRAILER_MAKE_UNOFFERED =
  "Progressive doesn't list the intake's trailer make: pick it yourself, the same maker under another spelling if it is listed, else Not Listed (the intake's make then goes into Enter Trailer Make).";

// A trailer's attached equipment: the intake's amount when it gives one (not "N/A" or 0), else
// none (TNI standard: "Trailer has no equipment").
export const trailerEquipment = (r) =>
  r.trailerInfo?.equipTrailer > 0 ? r.trailerInfo.equipTrailer : null;
// "Trailer has no equipment": TNI's standard with no value on the intake; derived from a value.
export const trailerEquipmentSource = (r) =>
  r.trailerInfo?.equipTrailer == null ? 'standard' : 'derived';

// Farthest one-way distance: "Unlimited" / long haul becomes 501 miles, which picks "More than
// 500 miles". A trailer goes as far as the vehicle (TNI).
export const radiusMiles = (r) =>
  r.operations.radiusMiles ?? (isLongHaul(r.operations.radius) ? 501 : null);

// The vehicle's permanently attached equipment, from the intake (operations.equipVehicle, one
// answer for all the vehicles). None or up to $2,000: TNI's standard band "$0 to $2,000" and
// "Vehicle has no equipment". More: no-equipment No, the amount entered, and the band (whose
// options haven't been seen for a larger amount) is the agent's.
export const vehicleEquipment = (r) =>
  r.operations?.equipVehicle > 0 ? r.operations.equipVehicle : null;
export const equipmentOver = (r) => vehicleEquipment(r) > 2000;
export const equipment = (r) => (equipmentOver(r) ? null : '$0 to $2,000');
// "Vehicle has no equipment": with no value on the intake (blank or unreadable, such as N/A) it is
// TNI's standard (like the band); a value on the intake ($0 to $2,000: Yes, more: No) is derived
// from it.
export const equipmentSource = (r) => (r.operations?.equipVehicle == null ? 'standard' : 'derived');
export const equipmentNote = (r) =>
  equipmentOver(r)
    ? `The intake's attached equipment value is $${vehicleEquipment(r).toLocaleString('en-US')}: pick the band that covers it yourself.`
    : null;
