// @ts-check
import {
  interchangeRequested,
  interchangeLimitPick,
  interchangeLimitRaised,
  interchangeLimitNote as sharedLimitNote,
  interchangeLimitSource as sharedLimitSource,
  interchangeTrailerType,
  interchangeTypeSaid,
} from '../../util.js';
import { TRAILER_TILES } from './tiles.js';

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
const INTERCHANGE_LIMITS = [15, 20, ...Array.from({ length: 23 }, (_, i) => 30 + i * 10)].map(
  (k) => k * 1000,
);
const interchangePick = (r) => interchangeLimitPick(r, INTERCHANGE_LIMITS);
export const interchangeLimit = (r) =>
  interchangePick(r) ? `$${interchangePick(r).amount / 1000}k with a $1,000 Deductible` : null;
export const interchangeLimitNote = (r) => sharedLimitNote(r, INTERCHANGE_LIMITS, 'Progressive');
export const interchangeLimitSource = (r) => sharedLimitSource(r, INTERCHANGE_LIMITS);
// The trailer type tile: the intake's trailers' type, by Add Trailer's tiles; no type, two types,
// or one without a tile is the agent's pick.
export const interchangeTile = (r) => interchangeTrailerType(r, TRAILER_TILES);
const interchangeTileSaid = (r) =>
  interchangeTypeSaid(r, TRAILER_TILES, {
    carrier: 'Progressive',
    what: 'tile',
    shown: (tile) => tile.replace(/^\^|\$$/g, ''),
  });
// Marked to confirm (TNI, 2026-10-28: rare, so the interruption is fine): on the number while the
// section is open, and on the limit, which stays in the row once Done; the next limit up too.
// Non-Owned Trailer Physical Damage matches the interchange limit (TNI, 2026-10-28): "Matching
// Trailer Interchange Limits" where offered, else (a second FL run, 2026-10-28: its list wrote the
// amounts in full, "$50,000 with a $1,000 Deductible") the same limit with the $1,000 deductible.
export const nonOwnedPdAliases = (r) =>
  interchangePick(r)
    ? [`$${interchangePick(r).amount.toLocaleString('en-US')} with a $1,000 Deductible`]
    : [];
export const interchangeConfirm = (r) =>
  interchangeRequested(r)
    ? `Trailer interchange: TNI's default of 1 non-owned trailer, and ${interchangeTileSaid(r)}. Confirm them with the client (Edit coverage questions in the Trailer Interchange row changes them).`
    : null;
export const interchangeLimitWarn = (r) =>
  [interchangeLimitRaised(r, INTERCHANGE_LIMITS, 'Progressive'), interchangeConfirm(r)]
    .filter(Boolean)
    .join(' ') || null;

// Progressive's business type (and, for trucking, the type of trucker) for what the intake
// calls the business. Expediters are "For Hire Trucking" / "Other For-Hire Trucking".
