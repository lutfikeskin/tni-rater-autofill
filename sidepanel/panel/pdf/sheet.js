// Close either sheet and restore the element that opened it, or a visible step.
import { state } from '../core/state.js';
import { $ } from '../core/controls.js';
import { render, showScreen } from '../record.js';

function closeDetails() {
  if (!state.detailsOpen) return;
  state.detailsOpen = false;
  showScreen();
  const back = state.detailsReturn;
  state.detailsReturn = null;
  (back?.isConnected ? back : $(state.view === 'check' ? 'step-check' : 'step-fill'))?.focus();
}

function closePdf() {
  state.pdf = null;
  state.pdfTask?.cancel();
  render();
  const back = state.pdfReturn;
  state.pdfReturn = null;
  (back?.isConnected ? back : $(state.view === 'check' ? 'step-check' : 'step-fill'))?.focus();
}

export { closeDetails, closePdf };
export { openDetails, openPdf } from '../record.js';
export { PDF_FOCUS_ZOOM, PDF_ZOOMS, drawPdf, pdfPage, pdfPan, pdfZoom } from './canvas.js';
