/**
 * @typedef {{ id: string, key: string, label: string, section: string | null, answer: string, path: string | null }} GuardianField
 * @typedef {{ id: string, code: string, label: string, severity: 'high' | 'medium', instruction: string, msg: string }} GuardianCheck
 */

/** @type {ReadonlyArray<GuardianCheck>} */
export const COVERAGE_CHECKS = Object.freeze([
  {
    id: 'cov_auto_liability',
    code: 'guardian.cov.auto-liability',
    label: 'Auto liability limit',
    severity: 'high',
    instruction:
      'Does the entered auto liability (BI/PD or CSL) coverage contradict the liability limit requested on the intake or required by TNI carrier rules?',
    msg: 'Entered auto liability coverage may not match the intake request. Confirm the liability limit on the quote.',
  },
  {
    id: 'cov_ntl',
    code: 'guardian.cov.ntl',
    label: 'Non-trucking liability (NTL)',
    severity: 'high',
    instruction:
      'Does the entered quote contradict the intake or notes regarding non-trucking liability (NTL / bobtail) coverage?',
    msg: 'Non-trucking liability (NTL / bobtail) on the quote may conflict with the intake or notes. Verify before quoting.',
  },
  {
    id: 'cov_cargo',
    code: 'guardian.cov.cargo',
    label: 'Motor Truck Cargo',
    severity: 'high',
    instruction:
      'Does the entered Motor Truck Cargo coverage or limit contradict the intake request or notes?',
    msg: 'Motor Truck Cargo coverage or limit may not match the intake request. Verify on the coverage page.',
  },
  {
    id: 'cov_cargo_deductible',
    code: 'guardian.cov.cargo-deductible',
    label: 'Cargo deductible',
    severity: 'medium',
    instruction:
      'Does the entered Motor Truck Cargo deductible contradict the deductible requested on the intake or TNI rules?',
    msg: 'Entered cargo deductible may not match the intake request. Check the deductible.',
  },
  {
    id: 'cov_gl',
    code: 'guardian.cov.gl',
    label: 'General liability (GL)',
    severity: 'medium',
    instruction:
      'Does the entered general liability (GL / CGL) or other business coverage answer contradict the intake or notes?',
    msg: 'General liability (GL) selection on the quote may conflict with the intake or notes. Review GL coverage.',
  },
  {
    id: 'cov_reefer',
    code: 'guardian.cov.reefer',
    label: 'Reefer breakdown',
    severity: 'medium',
    instruction:
      'Does the entered reefer / refrigeration breakdown coverage contradict the intake request, cargo type, or notes?',
    msg: 'Reefer breakdown coverage on the quote may conflict with the intake or notes. Check cargo/reefer options.',
  },
  {
    id: 'cov_trailer_interchange',
    code: 'guardian.cov.trailer-interchange',
    label: 'Trailer interchange',
    severity: 'medium',
    instruction:
      'Does the entered trailer interchange coverage or limit contradict the intake trailer section or notes?',
    msg: 'Trailer interchange coverage or limit may conflict with the intake or notes. Confirm trailer coverage.',
  },
  {
    id: 'cov_physical_damage',
    code: 'guardian.cov.physical-damage',
    label: 'Physical damage',
    severity: 'high',
    instruction:
      'Does the entered physical damage (comprehensive / collision / deductibles) contradict the intake coverage request, stated vehicle values, or notes?',
    msg: 'Physical damage (comprehensive/collision) on the quote may conflict with the intake or notes. Verify vehicle coverages.',
  },
]);

/** @type {ReadonlyArray<GuardianCheck>} */
export const CONTRADICTION_CHECKS = Object.freeze([
  {
    id: 'contradiction_hazmat',
    code: 'guardian.contradiction.hazmat',
    label: 'Hazmat / placards',
    severity: 'high',
    instruction:
      'Do the entered hazardous materials or placard answers contradict the intake operations answers or notes?',
    msg: 'Hazmat or placard answers on the quote may contradict the intake or notes. Verify before continuing.',
  },
  {
    id: 'contradiction_filings',
    code: 'guardian.contradiction.filings',
    label: 'State / federal filings',
    severity: 'high',
    instruction:
      'Do the entered state or federal filing answers (MCS-90, BMC-91, SR-22, UIIA, etc.) contradict the intake operations answers or notes?',
    msg: 'Filing answers on the quote may contradict the intake or notes. Confirm required filings.',
  },
  {
    id: 'contradiction_prior_insurance',
    code: 'guardian.contradiction.prior-insurance',
    label: 'Prior insurance / lapse',
    severity: 'high',
    instruction:
      'Do the entered prior insurance, continuous coverage, or lapse answers contradict the intake priorInsurance section or computed expiration/no-prior flags?',
    msg: 'Prior insurance or continuous coverage answers may contradict the intake. Check prior policy details.',
  },
  {
    id: 'contradiction_ownership',
    code: 'guardian.contradiction.ownership',
    label: 'Vehicle / trailer ownership',
    severity: 'medium',
    instruction:
      'Do the entered vehicle or trailer ownership/financing/lease/registrant answers contradict the intake or notes?',
    msg: 'Vehicle or trailer ownership/lease answers may contradict the intake or notes. Verify ownership details.',
  },
  {
    id: 'contradiction_driver_exclusion',
    code: 'guardian.contradiction.driver-exclusion',
    label: 'Driver exclusion / owner driving',
    severity: 'high',
    instruction:
      'Do the entered driver exclusion or owner-drives answers contradict the intake drivers list, ownerDrives flag, or notes?',
    msg: 'Driver exclusion or owner-driving answers may contradict the intake or notes. Review driver setup.',
  },
  {
    id: 'contradiction_business_class',
    code: 'guardian.contradiction.business-class',
    label: 'Business class / operations',
    severity: 'high',
    instruction:
      'Do the entered business class, for-hire status, cargo type, or operations answers contradict the intake business class, whatHaul, or TNI carrier rules?',
    msg: 'Business class or operations answers on the quote may contradict the intake. Check business classification.',
  },
]);

/** @type {ReadonlyArray<{ label: string, description: string }>} */
export const RISK_LEVELS = Object.freeze([
  {
    label: 'clean',
    description:
      'Entered quote answers are consistent with the intake, notes, and TNI carrier rules.',
  },
  { label: 'minor', description: 'One minor ambiguity or optional detail worth a quick glance.' },
  {
    label: 'moderate',
    description:
      'At least one entered answer or coverage detail appears inconsistent with the intake.',
  },
  {
    label: 'significant',
    description:
      'Clear coverage mismatch or underwriting contradiction that could misquote the policy.',
  },
  {
    label: 'severe',
    description:
      'Multiple critical coverage or underwriting contradictions that could invalidate the quote.',
  },
]);

/**
 * Topic matchers used to scope Guardian checks to the current page and entered fields so
 * unrelated warnings (e.g. driver exclusion on Business/Vehicles/Coverages pages) are not asked.
 */
const COVERAGE_PAGE_RE =
  /\b(?:coverage|coverages|rate|rates|quote\s*summary|summary|policy\s*coverage)\b/i;
const COVERAGE_FIELD_RE =
  /\b(?:liability|csl|bi\/pd|bodily\s*injury|property\s*damage|cargo|deductible|ntl|non-?trucking|bobtail|general\s*liability|gl|cgl|reefer|refrigerat|trailer\s*interchange|physical\s*damage|comprehensive|collision|uninsured|underinsured|medical\s*payments)\b/i;

/** @type {Record<string, { page: RegExp, path: RegExp, field: RegExp }>} */
const CONTRADICTION_SCOPES = {
  contradiction_hazmat: {
    page: /\b(?:business(?!\s*owner)|operation|cargo|freight|commodity|more\s*about|underwriting|question)\b/i,
    path: /^operations\./,
    field:
      /\b(?:hazmat|hazardous|placard|flammable|explosive|chemical|fuel|cargo|haul|commodity)\b/i,
  },
  contradiction_filings: {
    page: /\b(?:business(?!\s*owner)|more\s*about|filing|authority|underwriting|summary|coverage)\b/i,
    path: /^(?:filings|operations\.(?:filings|interstate|forHire|usdot))/,
    field:
      /\b(?:filing|mcs-?90|bmc-?91|sr-?22|uiia|operating\s*authority|federal|state\s*filing|interstate|for-?hire)\b/i,
  },
  contradiction_prior_insurance: {
    page: /\b(?:more\s*about|prior|insurance\s*history|additional\s*business|underwriting)\b/i,
    path: /^priorInsurance/,
    field:
      /\b(?:prior|currently\s*insured|continuous\s*coverage|lapse|current\s*(?:bodily|auto|policy|insur)|years\s*with)\b/i,
  },
  contradiction_ownership: {
    page: /\b(?:vehicle|vehicles|trailer|trailers|equipment)\b/i,
    path: /^(?:vehicles|trailers)/,
    field:
      /\b(?:owner(?:ship)?|financ|lease|leased|lienholder|loss\s*payee|registrant|titled|vehicle|trailer)\b/i,
  },
  contradiction_driver_exclusion: {
    page: /\b(?:driver|drivers|owner|business\s*owner|operator)\b/i,
    path: /^(?:drivers|applicant\.owner)/,
    field: /\b(?:driver|exclud|exclusion|owner\s*driv|listed\s*driver|operator)\b/i,
  },
  contradiction_business_class: {
    page: /\b(?:start|business(?!\s*owner)|operation|general\s*info|classification)\b/i,
    path: /^operations\./,
    field:
      /\b(?:business\s*class|for-?hire|what\s*haul|cargo\s*type|operation|commodity|trucking|radius|interstate)\b/i,
  },
};

/**
 * @param {string} pageText
 * @param {GuardianField[]} fields
 */
export function selectCoverageChecks(pageText, fields) {
  if (COVERAGE_PAGE_RE.test(pageText)) return COVERAGE_CHECKS;
  const hasCoverageField = fields.some(
    (f) =>
      (f.path && f.path.startsWith('coverage.')) ||
      COVERAGE_FIELD_RE.test(`${f.section ?? ''} ${f.label}`),
  );
  return hasCoverageField ? COVERAGE_CHECKS : [];
}

/**
 * @param {string} pageText
 * @param {GuardianField[]} fields
 */
export function selectContradictionChecks(pageText, fields) {
  return CONTRADICTION_CHECKS.filter((check) => {
    const scope = CONTRADICTION_SCOPES[check.id];
    if (!scope) return true;
    if (scope.page.test(pageText)) return true;
    return fields.some(
      (f) =>
        (f.path && scope.path.test(f.path)) || scope.field.test(`${f.section ?? ''} ${f.label}`),
    );
  });
}
