// Identify a completed step and open only the document authorized by the carrier.
import { knownStep } from '../../../src/usage.js';
import { stepScope } from '../scope.js';
import { safeDocumentUrl } from '../fill-checks.js';
/** @import { CarrierConfig, FillReport } from '../../../types.js' */

// The step a fill continued from, as its doneSteps entry, or null: scoped by the step as the kit read
// it (the tab's step is noted later), per form and button where the carrier continues a step so
// (advance `byForm`: advanceKey).
/** @param {FillReport[]} frames */
function continuedKey(frames, page, carrier, active) {
  const advanced = frames.find((f) => f.advanced && f.signatureBefore != null);
  return advanced?.stepKey ? stepScope(page, carrier, active, carrier?.layoutSteps ? knownStep(carrier, advanced.stepKey) : undefined) + (advanced.advanceKey ?? advanced.stepKey) : null;
}

// Opens a validated same-origin document/proposal URL returned by a MAIN-world fill
// (`FillReport.openDocumentUrl`) via `chrome.tabs.create`, and always strips `openDocumentUrl`
// from every frame report so it is never persisted or logged.
/**
 * @param {FillReport[]} frames
 * @param {{ carrier?: CarrierConfig | null, tabUrl?: string | null }} [ctx]
 * @returns {string | null}
 */
function openFillDocument(frames, { carrier = null, tabUrl = null } = {}) {
  /** @type {string | null} */
  let raw = null;
  let halted = false;
  for (const f of frames ?? []) {
    if (!f || typeof f !== 'object') continue;
    if (f.halted) halted = true;
    if (raw == null && typeof f.openDocumentUrl === 'string' && f.openDocumentUrl) raw = f.openDocumentUrl;
    delete f.openDocumentUrl;
  }
  if (halted || !raw) return null;
  const url = safeDocumentUrl(raw, carrier, tabUrl);
  if (!url) return null;
  if (globalThis.chrome?.tabs?.create) {
    Promise.resolve(globalThis.chrome.tabs.create({ url })).catch(() => {});
  }
  return url;
}

export { continuedKey, openFillDocument };
