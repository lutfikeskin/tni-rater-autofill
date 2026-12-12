// @ts-check
import { CARRIERS } from '../carriers.js';

// The rule files whose code the `rules` fingerprint of a fill run covers (in this order), so a
// review can tell which mappings and defaults a quote was filled with when a version number spans
// several copies (audit 2026-10-08, finding 7). The panel's build works it out from them, without
// their comments or formatting (scripts/lib/rules-fingerprint.mjs); the extension never parses.
// Every module the plan, the record's normalization and the carriers import is here
// (test/usage.test.mjs checks the import graph), since each one changes the answers a fill puts on
// the page.
export const RULE_FILES = [
  'src/normalize.js',
  'src/answers/normalize/boxes.js',
  'src/answers/normalize/cargo.js',
  'src/answers/normalize/drivers.js',
  'src/answers/normalize/edit.js',
  'src/answers/normalize/fields.js',
  'src/answers/normalize/liability.js',
  'src/answers/normalize/ownership.js',
  'src/answers/normalize/policies.js',
  'src/answers/normalize/prior.js',
  'src/answers/normalize/radius.js',
  'src/answers/normalize/rederive.js',
  'src/answers/normalize/row-checks.js',
  'src/answers/normalize/tenure.js',
  'src/answers/normalize/units.js',
  'src/answers/normalize/years.js',
  'src/rules.js',
  'src/plan.js',
  'src/plan/actions.js',
  'src/plan/evidence.js',
  'src/plan/redaction.js',
  'src/plan/values.js',
  'src/schema.js',
  'src/util.js',
  'src/standards.js',
  'src/carriers.js',
  'src/carriers/progressive.js',
  'src/carriers/amwins.js',
  'src/carriers/geico.js',
  'src/resolution.js',
  'src/answers/classes.js',
  'src/answers/state.js',
  'src/answers/vehicles.js',
  'src/answers/insurance.js',
  'src/answers/owner.js',
  'src/answers/filings.js',
  'src/answers/claims.js',
  'src/answers/courses.js',
  'src/answers/contact.js',
  'src/quote-state.js',
  'src/states.js',
  'src/shared/parse.js',
  'src/shared/address.js',
  'src/shared/address-merge.js',
  'src/shared/address-parts.js',
  'src/shared/address-words.js',
  'src/shared/record-paths.js',
  'src/carriers/geico-pa.js',
  'src/carriers/progressive-pa.js',
  'src/products/personal-auto/answers.js',
  'src/carriers/geico-pa/actions.js',
  'src/carriers/geico-pa/applicant.js',
  'src/carriers/geico-pa/drivers.js',
  'src/carriers/geico-pa/groups.js',
  'src/carriers/geico-pa/insurance.js',
  'src/carriers/geico-pa/licensing.js',
  'src/carriers/geico-pa/manual-choice.js',
  'src/carriers/geico-pa/providers.js',
  'src/carriers/geico-pa/quote-summary.js',
  'src/carriers/geico-pa/steps.js',
  'src/carriers/geico-pa/vehicles.js',
  'src/carriers/progressive-pa/actions.js',
  'src/carriers/progressive-pa/controls.js',
  'src/carriers/progressive-pa/coverages.js',
  'src/carriers/progressive-pa/details.js',
  'src/carriers/progressive-pa/drivers.js',
  'src/carriers/progressive-pa/insured.js',
  'src/carriers/progressive-pa/prior.js',
  'src/carriers/progressive-pa/vehicles.js',
  'src/carriers/amwins/applicant.js',
  'src/carriers/amwins/business.js',
  'src/carriers/amwins/coverages.js',
  'src/carriers/amwins/disclosure.js',
  'src/carriers/amwins/drivers.js',
  'src/carriers/amwins/filings.js',
  'src/carriers/amwins/insurance.js',
  'src/carriers/amwins/rows.js',
  'src/carriers/amwins/standard-no.js',
  'src/carriers/amwins/underwriting.js',
  'src/carriers/amwins/vehicles.js',
  'src/carriers/geico/account.js',
  'src/carriers/geico/actions.js',
  'src/carriers/geico/activation.js',
  'src/carriers/geico/address.js',
  'src/carriers/geico/business.js',
  'src/carriers/geico/cargo.js',
  'src/carriers/geico/drivers.js',
  'src/carriers/geico/equipment.js',
  'src/carriers/geico/filings.js',
  'src/carriers/geico/gateway.js',
  'src/carriers/geico/history.js',
  'src/carriers/geico/optional-coverages.js',
  'src/carriers/geico/protection.js',
  'src/carriers/geico/questions.js',
  'src/carriers/geico/vehicle-coverages.js',
  'src/carriers/geico/vehicles.js',
  'src/carriers/progressive/actions.js',
  'src/carriers/progressive/active-devices.js',
  'src/carriers/progressive/add-driver.js',
  'src/carriers/progressive/add-vehicle.js',
  'src/carriers/progressive/amounts.js',
  'src/carriers/progressive/applicant.js',
  'src/carriers/progressive/attestations.js',
  'src/carriers/progressive/business.js',
  'src/carriers/progressive/cargo.js',
  'src/carriers/progressive/classification.js',
  'src/carriers/progressive/closing.js',
  'src/carriers/progressive/driver.js',
  'src/carriers/progressive/filings.js',
  'src/carriers/progressive/general-liability.js',
  'src/carriers/progressive/insurance.js',
  'src/carriers/progressive/interchange.js',
  'src/carriers/progressive/liability.js',
  'src/carriers/progressive/operations.js',
  'src/carriers/progressive/optional.js',
  'src/carriers/progressive/ownership.js',
  'src/carriers/progressive/pages.js',
  'src/carriers/progressive/readiness.js',
  'src/carriers/progressive/tiles.js',
  'src/carriers/progressive/trailer.js',
  'src/carriers/progressive/unit-coverages.js',
];
// Only an entry names a carrier. Private modules below it share its fingerprint.
export const RULE_CARRIERS = RULE_FILES.filter((file) =>
  /^src\/carriers\/[^/]+\.js$/.test(file),
).map((file) => file.slice('src/carriers/'.length, -'.js'.length));

/** @param {string} id */
export function carrierRuleModules(id) {
  const root = `src/carriers/${id}`;
  const parts = RULE_FILES.filter((file) => file.startsWith(root + '/'));
  return [root + '.js', ...parts.sort()];
}

// One carrier's own fingerprint (`carrierRules` on fill_run and fill_error; audit 2026-11-07,
// CARR-14): the shared rule files (RULE_FILES but the carriers' modules), that carrier's own modules,
// and its page adapter (`pageAdapter`) when it declares one, which decides the field keys and
// matching. A change to GEICO's rules leaves Progressive's and AmWINS' as they were, so a review
// can group quotes by the carrier's mapping in force; `rules` still covers every carrier.
/** @param {string | { id: string, pageAdapter?: string }} carrier @returns {string[]} */
export const carrierRuleFiles = (carrier) => {
  /** @type {{ id: string, pageAdapter?: string }} */
  const config =
    typeof carrier === 'string'
      ? (CARRIERS.find((c) => c.id === carrier) ?? { id: carrier })
      : carrier;
  return [
    ...RULE_FILES.filter((f) => !f.startsWith('src/carriers/')),
    ...carrierRuleModules(config.id),
    ...(config.pageAdapter ? [config.pageAdapter] : []),
  ];
};
