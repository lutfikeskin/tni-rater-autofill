// @ts-check
// TNI's quoting rules as Luna reads them: one part for every carrier (rulebook/general.js) and one
// per carrier (rulebook/<carrier>.js), each entry a short rule with an id. Luna gets the general part
// and its own carrier's (rulebookFor); a carrier without a part gets none.
//
// The fill engine follows the same rules (src/carriers/*.js), and the `standard` entries here
// are the record of which answers are TNI's. A `standard` entry is a TNI answer that a carrier rule fills with
// `source: 'standard'` and names in `tni` (or a carrier action does); every rule that can be
// `standard` names an entry of the general part or its own carrier's part. test/rulebook.test.mjs
// checks both ways, so a new standard changes the code and this rulebook together. The bake-off task
// (test/bakeoff/instructions.md) is a separate, hand-kept copy for its one practice course, scored
// against its own answer key; nothing checks its text against this rulebook.
//
// The entries are the first sources of every page review, in this order, so each carrier's requests
// share the same start for the provider's prompt cache: keep ids and wording stable. An edit changes
// Luna's promptHash (src/ai/luna.js) by itself, which the usage log records with each review; bump
// POLICY_VERSION only for a change to the safety contract (it retires pending approval holds).
import { general } from './rulebook/general.js';
import { generalPa } from './rulebook/general-pa.js';
import { progressive } from './rulebook/progressive.js';
import { amwins } from './rulebook/amwins.js';
import { geico } from './rulebook/geico.js';
import { geicoPa } from './rulebook/geico-pa.js';
import { progressivePa } from './rulebook/progressive-pa.js';

/** @import { RulebookEntry, RulebookPart } from '../../types.js' */

export const GENERAL = general;
export const GENERAL_PA = generalPa;
/** @type {Record<string, RulebookPart>} */
export const CARRIER_PARTS = { progressive, amwins, geico, 'geico-pa': geicoPa, 'progressive-pa': progressivePa };
const PA_CARRIERS = new Set(['progressive-pa', 'geico-pa']);

/** Which general rulebook part applies to a carrier. @param {string} carrier */
export const generalFor = (carrier) => (PA_CARRIERS.has(carrier) ? generalPa : general);

// The general part's entries, then the carrier's. Luna reads each entry's text only, not its
// section heading (the headings would add about 3,000 characters on Progressive). `rewrite`: a hook
// given each entry, whose returned entry Luna reads instead (a plan overlay that changes an answer
// changes the rulebook entry stating it, docs/agent-defaults-spec.md); none leaves them as written.
/**
 * @param {string} carrier
 * @param {{ rewrite?: ((entry: RulebookEntry) => RulebookEntry) | null }} [options]
 * @returns {RulebookEntry[]}
 */
export function rulebookFor(carrier, { rewrite = null } = {}) {
  const part = Object.hasOwn(CARRIER_PARTS, carrier) ? CARRIER_PARTS[carrier] : null;
  if (!part) return [];
  const entries = [generalFor(carrier), part].flatMap((p) => p.sections.flatMap((s) => s.rules));
  return rewrite ? entries.map((entry) => rewrite(entry)) : entries;
}
