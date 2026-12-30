import { partsOf } from '../../src/product-parts.js';
import { stateCode } from '../../src/quote-state.js';
import { STATES } from '../../src/states.js';

// Use the same garaging state as the carrier quote-state warning, even on a rater tab
// where the context line gives way to the carrier and step.
export function clientHeader({ record, stats, fileName }) {
  const code = stateCode(record.garaging?.state);
  const n = (k, one) => `${record[k].length} ${one}${record[k].length === 1 ? '' : 's'}`;
  return {
    name: record.applicant.name || record.applicant.owner1 || partsOf(record).unnamed,
    title: `${fileName} · ${stats.filled} answers`,
    stateCode: Object.hasOwn(STATES, code) ? code : null,
    meta: [n('drivers', 'driver'), n('vehicles', 'vehicle'),
      record.trailers.length ? n('trailers', 'trailer') : null].filter(Boolean).join(' · '),
    counts: { drivers: record.drivers.length, vehicles: record.vehicles.length, trailers: record.trailers.length },
  };
}
