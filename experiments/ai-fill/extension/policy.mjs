import { neverReason, manualOnlyReason } from '../../../src/ai/common.js';
import { RATERS } from '../../../src/carriers.js';
import { CONCEPTS } from '../../../src/concepts.js';
import { pageFor } from './step.mjs';
import { applicantRules } from '../../../src/carriers/amwins/applicant.js';
import { driverRules } from '../../../src/carriers/amwins/drivers.js';
import { vehicleRules } from '../../../src/carriers/amwins/vehicles.js';
import { coverageRules } from '../../../src/carriers/amwins/coverages.js';
import { underwritingRules } from '../../../src/carriers/amwins/underwriting.js';

export const amwinsSteps = {
  'Insured Info': applicantRules,
  Drivers: driverRules,
  Vehicles: vehicleRules,
  Coverages: coverageRules,
  Underwriting: underwritingRules,
};

export const origin = 'http://127.0.0.1:8796';
export function allowedTab(url) {
  try {
    const { protocol, hostname, pathname } = new URL(url);
    if (protocol !== 'https:') return false;
    return (
      (/(^|\.)(foragentsonly|progressive)\.com$/.test(hostname) &&
        /^\/Express\/Default\.aspx$/i.test(pathname)) ||
      (hostname === 'sales.geico.com' && /^\/quote(?:\/|$)/i.test(pathname)) ||
      (/(^|\.)amwinsadmittedplacement\.com$/.test(hostname) &&
        /\/application\/businessauto(?:\/|$)/i.test(pathname))
    );
  } catch {
    return false;
  }
}
const risky =
  /@|https?:|www\.|[\u202a-\u202e\u2066-\u2069]|\d{4,}|(?:\d\D{0,3}){6}|[A-Z0-9]{15,}|\b(?:first name|last name|address|client name|business name|insured name|e-?mail|telephone|phone|birth|dob|producer|agent code|applicant|password|zip|license number|driver name|policy number|employee name|llc|inc|corp|ssn|ein|vin|plate|bank|account)\b/i;
const exactKeys = (v, keys) => v && typeof v === 'object' && Object.keys(v).sort().join(',') === keys;
export function permittedQuestion(item) {
  if (
    !exactKeys(item, 'kind,label,options') ||
    !['radio', 'checkbox', 'select', 'text'].includes(item.kind) ||
    !Array.isArray(item.options) ||
    item.options.length > 28
  )
    return false;
  if (['text', 'checkbox'].includes(item.kind) ? item.options.length : item.options.length < 2)
    return false;
  const field = { label: item.label, controlKind: item.kind };
  return (
    [item.label, ...item.options].every(
      (part) =>
        typeof part === 'string' &&
        part.length <= 260 &&
        part.trim() &&
        !Array.from(part).some((c) => c.charCodeAt(0) < 32) &&
        !risky.test(part) &&
        !neverReason({ label: part, controlKind: item.kind }),
    ) && !manualOnlyReason(field)
  );
}

export function validateBatch(batch) {
  if (
    !exactKeys(batch, 'carrier,fields,page') ||
    !['progressive', 'geico', 'amwins'].includes(batch.carrier) ||
    typeof batch.page !== 'string' ||
    !Array.isArray(batch.fields) ||
    !batch.fields.length ||
    batch.fields.length > 8 ||
    !batch.fields.every(permittedQuestion)
  )
    return false;
  const { page, stop } = pageFor({
    carrier: batch.carrier,
    page: batch.page,
    step: batch.page,
    frames: [],
  });
  return !stop && page === batch.page;
}

export function conceptMenu(carrier, page) {
  const rules = RATERS.find((c) => c.id === carrier).rules;
  const ids = new Set(
    rules
      .filter(
        (r) =>
          typeof r.concept === 'string' &&
          CONCEPTS[r.concept] &&
          !r.ignore &&
          !r.verifyOnly &&
          r.source !== 'fact' &&
          r.source !== 'attestation' &&
          (carrier === 'amwins'
            ? amwinsSteps[page]?.includes(r)
            : [].concat(r.steps ?? r.page ?? []).includes(page)),
      )
      .map((r) => r.concept),
  );
  return Object.fromEntries([...ids].map((id) => [id, CONCEPTS[id]]));
}
