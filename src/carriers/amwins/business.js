// @ts-check
import { isLongHaul } from '../../normalize.js';
import { namesExpeditingOrGeneralFreight } from '../../answers/classes.js';

export const digits = (v) => (v ? String(v).replace(/\D/g, '') || null : null);
// Expediters and general freight haulers are 484122 (general freight trucking, long-distance,
// LTL), nature of business TRANSPORTATION, usage FOR HIRE and the for-hire description. Any other
// business class is the agent's for all four (2026-10-09; review mode covers its standards).
// One pattern for these answers and the review-mode gate (supportedClasses, answers/classes.js): a
// class it doesn't match fills in review mode, so a "Freight Hauler" of furniture gets both the notes and the review.
export const isFreight = namesExpeditingOrGeneralFreight;
export const freightNote = (what) => (r) =>
  isFreight(r)
    ? null
    : `${what} for a ${r.operations.businessClass || 'business of this class'} isn't known: answer it yourself.`;
// Radius bands: "< 50 MILES", "51 - 100 MILES", "101- 200 MILES", "201 + MILES". Unlimited / long
// haul is the top band.
export const radius = (r) =>
  r.operations.radiusMiles ?? (isLongHaul(r.operations.radius) ? 501 : null);
