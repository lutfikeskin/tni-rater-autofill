// @ts-check

// The step of a one-address application (AmWINS: Insured Info, Vehicles, …; GEICO: Business Class &
// USDOT, Vehicles, …), whose steps share the page's address: pagekit's `stepKey` (AmWINS' visible
// headings, GEICO's progress bar) on fill events and page layouts, the recorder's reading of the
// same on field changes. Only a heading that is one of the carrier's own step names (`layoutSteps`)
// is sent, as that name: a heading can name the insured, and the tab may still show the previous
// client's quote, whose names the loaded intake's redaction doesn't know (Codex on PR #65). Absent on carriers whose pages have names of their own (audit 2026-10-08).
export function knownStep(carrier, headings) {
  const names = Array.isArray(carrier?.layoutSteps) ? carrier.layoutSteps : [];
  for (const part of String(headings ?? '').split(' / ')) {
    const heading = part.replace(/\s+/g, ' ').trim().toLowerCase();
    const hit = names.find((name) => name.toLowerCase() === heading);
    if (hit) return hit;
  }
  return undefined;
}

// An action handed to the panel has not run yet. A halt in this frame or a sibling
// cancels the handoff before the panel saves the quote's once-only actions.
/** @param {import('../../types.js').FillReport} report */
export function cancelDocument(report) {
  const id = report.openDocumentAction;
  if (!id) return;
  report.actions = report.actions.filter((a) => a.id !== id);
  (report.invalidatedActions ??= []).push(id);
  delete report.openDocumentUrl;
  delete report.documentPending;
  delete report.openDocumentAction;
}
