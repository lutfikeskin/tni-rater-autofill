// @ts-check
import { clean, toMoney } from '../../shared/parse.js';

// "$100K/$1K Ded" -> { limit: 100000, deductible: 1000 }. The box takes typed text too, so an amount
// is the deductible by its label ("ded", "deductible"), wherever it is: "$1,000 ded / $100k" and
// "100K w/ 1K ded" are a $100,000 limit and a $1,000 deductible, and "$250K - $2,500 ded" too. Amounts
// without a label are the limit, then the deductible, in their order. Nothing is swapped: a
// deductible not below the limit is said by a check (cargoChecks). A comma right before a "$" parts two
// amounts ("$100,000,$1,000 deductible"); one between digits is the amount's own.
const DED_LABEL = /\bded(?:uctible)?\b\.?/gi;
export function parseLimitDeductible(v) {
  const s = clean(v);
  if (s == null) return { limit: null, deductible: null };
  const parts = s
    .replace(/\bw\/\s*/gi, ' with ')
    .split(/\s*(?:\/|\bwith\b|\s[-–]\s|,\s+|,(?=\$)|;|&|\band\b)\s*/i);
  let deductible = null;
  const plain = [];
  for (const part of parts) {
    const labelled = /\bded(?:uctible)?\b/i.test(part);
    const amount = toMoney(
      part
        .replace(DED_LABEL, '')
        .replace(/\b(?:cargo|limit)\b:?/gi, '')
        .trim(),
    );
    if (amount == null) continue;
    if (labelled) deductible ??= amount;
    else plain.push(amount);
  }
  return { limit: plain[0] ?? null, deductible: deductible ?? plain[1] ?? null };
}

// The cargo checks, at load and after a panel edit (BOX_CHECKS): no limit (naming what the box says,
// when it says something), a deductible not below the limit (never swapped: which is which is the
// agent's), or no deductible.
const dollars = (n) => `$${Number(n).toLocaleString('en-US')}`;
/** @param {any} c  the record's coverage @returns {[string, string, string][]} */
export function cargoChecks(c) {
  const said = c.cargoAsWritten ? `The cargo box says "${c.cargoAsWritten}": ` : '';
  if (c.cargo && !c.cargoLimit) {
    return [
      [
        'cargo-limit.missing',
        'coverage.cargoLimit',
        said
          ? `${said}no cargo limit read from it. Enter the limit.`
          : 'Wants cargo coverage but no limit chosen.',
      ],
    ];
  }
  if (c.cargo && c.cargoDeductible != null && c.cargoDeductible >= c.cargoLimit) {
    return [
      [
        'cargo-limit.implausible',
        'coverage.cargoLimit',
        `${said || 'Cargo: '}the deductible (${dollars(c.cargoDeductible)}) isn't below the limit (${dollars(c.cargoLimit)}). Check which is which.`,
      ],
    ];
  }
  // No deductible: the carriers leave the cargo limit to the agent (TNI, 2026-10-27).
  if (c.cargo && c.cargoDeductible == null)
    return [
      [
        'cargo-deductible.missing',
        'coverage.cargoDeductible',
        'No cargo deductible: usually $1,000 or $2,500.',
      ],
    ];
  return [];
}
