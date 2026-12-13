// Bound PDF retention to the browser session and release superseded PDF.js documents.
import * as pdfjs from '../../../lib/pdf.min.mjs';
import { inExtension } from '../env.js';
import { state } from '../core/state.js';
import { store } from '../core/storage.js';

// Only a panel changing its quote needs this transient barrier. It never goes
// into the intake or the stored session.
/** @typedef {typeof state & { interruptNewQuote?: () => Promise<void> }} IntakeChanges */

// Kept in session storage beside the intake (cleared when Chrome closes, or by Clear this client),
// so a reopened panel can still show it. That storage holds 10 MB in all: a larger PDF is shown
// only until the panel closes.
const PDF_KEY = 'intakePdf';
const PDF_KEEP_MAX = 4 * 1024 * 1024;

// Whether the intake PDF can be shown (this panel read it, or it is kept for the session).
function pdfAvailable() {
  return !!(state.pdfBytes || state.intake?.pdfKept);
}

// "page 2" for an intake of several pages; nothing for a one-page intake (TNI's is one page).
function pdfPageSaid(page, before) {
  return (state.intake?.places?.pages?.length ?? 1) > 1 ? `${before}${page + 1}` : '';
}

function replacePdfBytes(bytes) {
  state.pdfBytes = bytes;
  state.pdfDoc?.doc.then((d) => d.destroy()).catch(() => {});
  state.pdfDoc = null;
}

async function keepPdf(bytes) {
  replacePdfBytes(bytes);
  let kept = false;
  if (bytes.length <= PDF_KEEP_MAX) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    kept = await store.set(PDF_KEY, btoa(text)).then(() => true, () => false);
  }
  if (!kept) await store.remove(PDF_KEY).catch(() => {});
  if (state.intake) state.intake.pdfKept = kept;
}

async function forgetPdf() {
  replacePdfBytes(null);
  state.pdf = null;
  await store.remove(PDF_KEY);
}

async function intakePdfBytes() {
  if (state.pdfBytes) return state.pdfBytes;
  const intake = state.intake;
  const kept = intake?.pdfKept ? await store.get(PDF_KEY) : null;
  if (!kept || state.intake !== intake) return null;
  const text = atob(kept);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return (state.pdfBytes = bytes);
}

async function intakePdfDocument() {
  const bytes = await intakePdfBytes();
  if (!bytes) return null;
  if (state.pdfDoc?.bytes !== bytes) {
    // pdf.js takes the buffer it is given: it gets a copy.
    state.pdfDoc = { bytes, doc: pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise };
  }
  return state.pdfDoc.doc;
}

// Chrome's own PDF viewer, in a tab beside the quote (the panel keeps working on the quote tab).
async function openPdfInTab() {
  const bytes = await intakePdfBytes();
  if (!bytes) return;
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  if (inExtension) await chrome.tabs.create({ url });
  else window.open(url, '_blank', 'noopener');
}

export { forgetPdf, intakePdfBytes, intakePdfDocument, keepPdf, openPdfInTab, pdfAvailable, pdfPageSaid };
