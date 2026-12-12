// @ts-check
import { vinUnreadable } from '../../shared/parse.js';
import {
  otherNotes,
  noPriorInsurance,
  noProofOfPrior,
  priorPolicyExpired,
  priorInsuranceAssumed,
  noCargoDeductible,
  CARGO_DEDUCTIBLE_NOTE,
  cargoCommodity,
} from '../../util.js';
import { radius } from './business.js';
import { number, badVins } from './vehicles.js';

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
const trailerLine = (t) => {
  const value = number(t.value);
  const parts = [
    [number(t.year), t.make, t.type].filter(Boolean).join(' '),
    t.vin && !vinUnreadable(t.vin) ? `VIN ${t.vin}` : null,
    value ? moneyK(value) : null,
  ].filter(Boolean);
  return parts.length ? ['Trailer', ...parts].join(' - ') : null;
};
export const disclosure = (r) => {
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
const badTrailerVinNote = (r) => {
  const bad = badVins(r.trailers, 'trailer');
  return bad.length
    ? `The intake's VIN isn't a valid VIN, so it is left out of its Trailer line (${bad.join('; ')}): correct it in client details, or add it here yourself.`
    : null;
};
export const disclosureWarn = (r) =>
  [
    r.coverage.cargo && noCargoDeductible(r)
      ? `${CARGO_DEDUCTIBLE_NOTE} Add the deductible to the Motor Truck Cargo line here.`
      : null,
    badTrailerVinNote(r),
  ]
    .filter(Boolean)
    .join(' ') || null;
