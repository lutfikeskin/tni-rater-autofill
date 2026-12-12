// @ts-check
import { explicitBoolean } from './attestations.js';

// Progressive's telematics field asks about telematics devices or about dashcams (W45-01).
export const TELEMATICS_DEVICES = {
  field: 'TelematicsInput.MandatoryExistingDevices',
  label: 'telematics',
};
export const DASHCAMS = { field: 'TelematicsInput.MandatoryExistingDevices', label: 'dashcam' };
// Its vendor question, shown after a Yes there, asks for the telematics vendor or the ELD
// provider, or for the dashcam vendor (W48-10).
export const ELD_VENDOR = {
  field: 'PolicyInput.ELDProvider',
  label: 'telematics vendor|electronic logging device|\\beld\\b',
};
export const DASHCAM_VENDOR = { field: 'PolicyInput.ELDProvider', label: 'dashcam' };
// TNI, 2026-11-13, W48-10: the vendor is the intake's ELD brand when Progressive lists that
// vendor (the same name, case, punctuation, spacing and Inc / LLC aside: `matchName`); no brand, or
// one Progressive doesn't list, is the agent's, with the brand quoted. Never Other, Undecided or a
// near vendor on our own: an intake brand reading so is the agent's too.
const eldBrand = (r) => String(r.operations?.eldBrand ?? '').trim() || null;
const notAVendor = (brand) =>
  /^(other|undecided|none|n ?a|unknown|not sure)\b/.test(
    String(brand)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim(),
  );
export const eldVendor = (r) => (eldBrand(r) && !notAVendor(eldBrand(r)) ? eldBrand(r) : null);
export const eldVendorNote = (r) =>
  !eldBrand(r)
    ? "The intake gives no ELD brand: choose the customer's telematics vendor yourself."
    : eldVendor(r)
      ? null
      : `The intake's ELD brand is "${eldBrand(r)}", not a vendor to pick: choose the customer's telematics vendor yourself.`;
export const eldVendorUnoffered = (r) =>
  `Progressive doesn't list the intake's ELD brand "${eldBrand(r)}": choose the customer's telematics vendor yourself (not Other or a similar name unless the client confirms it).`;

export const usesEld = (r) => explicitBoolean(r?.operations?.usesEld);
export const eldNote = (r) =>
  usesEld(r) == null ? 'The intake does not answer the ELD question.' : null;
