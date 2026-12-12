// Draw, zoom and pan the visible page, keeping marks aligned with the PDF.
import * as pdfjs from '../../../lib/pdf.min.mjs';
import { flushSync } from 'react-dom';
import { state } from '../core/state.js';
import { $ } from '../core/controls.js';
import { intakePdfDocument, pdfPageSaid } from './session.js';

// The public zoom settings and the rationale for fitting the full page are in pdf-view.js.
const PDF_ZOOMS = [1, 1.5, 2, 3, 4];
// An item opens at 200%: 300% showed too little around it (2026-10-10).
const PDF_FOCUS_ZOOM = 2;

async function drawPdf({ focus = false } = {}) {
  const view = state.pdf;
  if (!view) return;
  const draw = ++state.pdfDraw;
  const mark = view.mark?.place.page === view.page ? view.mark : null;
  // The hint over the page for an item marked on it (pdf-sheet-view.jsx says it by its kind).
  const hint = mark ? { kind: mark.kind ?? 'check', label: mark.label, where: pdfPageSaid(mark.place.page, ' on page '), several: mark.place.rects?.length > 1 } : null;
  state.pdfSheet = { ...state.pdfSheet, hint, controls: pdfControls(view) };
  let page;
  try {
    const doc = await intakePdfDocument();
    if (!doc) throw new Error('missing');
    // A new view, so the page count is drawn; not for a draw a newer one or Back replaced.
    if (draw === state.pdfDraw && state.pdf && state.pdf.pages !== doc.numPages) state.pdf = { ...state.pdf, pages: doc.numPages };
    page = await doc.getPage(view.page + 1);
  } catch (e) {
    if (draw !== state.pdfDraw) return;
    const missing = e?.message === 'missing';
    state.pdfSheet = {
      ...state.pdfSheet,
      shown: 'error',
      error: missing
        ? 'This PDF is no longer kept. Load the same file again (Change file); your work stays.'
        : 'Couldn’t show this PDF here. Open it in a new tab instead.',
      hint: null,
      // Nothing to page, zoom or mark; a PDF that isn't kept can't open in a tab either.
      controls: { ...state.pdfSheet.controls, prev: false, next: false, zoomOut: false, fit: false, zoomIn: false, focus: false, tab: !missing },
    };
    return;
  }
  if (draw !== state.pdfDraw || !state.pdf) return;
  state.pdfSheet = { ...state.pdfSheet, controls: pdfControls(state.pdf) };
  // Fit the page to the panel's width, then zoom; drawn sharp on high-density screens.
  const scroll = $('pdf-scroll');
  const fit = Math.max(scroll.clientWidth - 28, 120) / page.getViewport({ scale: 1 }).width;
  const viewport = page.getViewport({ scale: fit * view.zoom });
  const ratio = window.devicePixelRatio || 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  state.pdfTask?.cancel();
  // The form's answers are drawn from its fields (their appearance), as a PDF viewer shows them.
  const task = page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0], annotationMode: pdfjs.AnnotationMode.ENABLE });
  state.pdfTask = task;
  try { await task.promise; } catch { return; /* cancelled by a newer draw */ }
  if (draw !== state.pdfDraw || !state.pdf) return;
  // The page is drawn off screen, then copied onto the sheet's canvas in one go, so the last page
  // stays in view until this one is ready. pdf-sheet-view.jsx draws that canvas once and never sets
  // its size or contents: only this does, so a redraw of the sheet never wipes the page.
  const shown = $('pdf-canvas');
  shown.width = canvas.width;
  shown.height = canvas.height;
  shown.style.width = `${Math.floor(viewport.width)}px`;
  shown.style.height = `${Math.floor(viewport.height)}px`;
  shown.getContext('2d').drawImage(canvas, 0, 0);
  // The copy off screen is let go now, not when it is collected (a page at 400% is a large one).
  canvas.width = canvas.height = 0;
  // One mark per field the answer came from (a derived answer may have read several), drawn before
  // the view moves to them.
  const marks = (mark ? (mark.place.rects ?? [mark.place.rect]) : []).map((rect) => {
    const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(rect);
    return { filled: mark.kind !== 'check', left: Math.min(x1, x2) - 2, top: Math.min(y1, y2) - 2, width: Math.abs(x2 - x1) + 4, height: Math.abs(y2 - y1) + 4 };
  });
  flushSync(() => { state.pdfSheet = { ...state.pdfSheet, shown: 'page', error: null, marks }; });
  if (mark && focus) focusPdfMark();
}

// Scrolls the marked items into the middle of the view, with the question's label to their left
// in view too where the panel is wide enough.
function focusPdfMark() {
  const scroll = $('pdf-scroll');
  const marks = [...$('pdf-marks').children];
  if (!marks.length) return;
  const sr = scroll.getBoundingClientRect();
  const boxes = marks.map((m) => m.getBoundingClientRect());
  const top = Math.min(...boxes.map((b) => b.top));
  const bottom = Math.max(...boxes.map((b) => b.bottom));
  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.right));
  scroll.scrollTop += top - sr.top - (scroll.clientHeight - (bottom - top)) / 2;
  // The field's label is printed to its left: show up to a third of the view of it, unless the
  // marks would then run off the right edge.
  const lead = Math.max(14, Math.min(scroll.clientWidth / 3, scroll.clientWidth - (right - left) - 14));
  scroll.scrollLeft += left - sr.left - lead;
}

// What the page and zoom controls say for a view (pdf-sheet-view.jsx draws them): the page of how
// many, which buttons can be used (true: enabled), and the zoom in percent, which the zoom's middle
// button shows and sets back to the page's width.
function pdfControls(view) {
  return {
    pages: view.pages ? `${view.page + 1} / ${view.pages}` : '',
    prev: view.page > 0,
    next: !!view.pages && view.page < view.pages - 1,
    zoomOut: view.zoom > PDF_ZOOMS[0],
    zoomIn: view.zoom < PDF_ZOOMS.at(-1),
    fit: true,
    tab: true,
    focus: true,
    zoom: Math.round(view.zoom * 100),
  };
}

function pdfZoom(zoom, { focus = false, anchor = null } = {}) {
  if (!state.pdf || zoom == null) return;
  // Keep the cursor's point (wheel zoom) or the middle of the view (button zoom) in place.
  const scroll = $('pdf-scroll');
  const ax = anchor ? anchor.x : scroll.clientWidth / 2;
  const ay = anchor ? anchor.y : scroll.clientHeight / 2;
  const keep = [
    scroll.scrollWidth ? (scroll.scrollLeft + ax) / scroll.scrollWidth : 0.5,
    scroll.scrollHeight ? (scroll.scrollTop + ay) / scroll.scrollHeight : 0.5,
  ];
  state.pdf = { ...state.pdf, zoom };
  drawPdf({ focus }).then(() => {
    if (focus || !state.pdf) return;
    scroll.scrollLeft = keep[0] * scroll.scrollWidth - ax;
    scroll.scrollTop = keep[1] * scroll.scrollHeight - ay;
  });
}

// Moving around the PDF: pan by dragging with left-click (anywhere in the page area), and zoom in or
// out toward the cursor with the scroll wheel (with or without Ctrl/⌘). A drag never selects text.
function pdfPan(scroll) {
  let drag = null;
  scroll.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !state.pdf) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: scroll.scrollLeft, top: scroll.scrollTop };
    scroll.setPointerCapture?.(e.pointerId);
    scroll.classList.add('panning');
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    scroll.classList.remove('panning');
  };
  scroll.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    // The button went up where the panel didn't hear it (on the scrollbar, in another window):
    // the drag is over, not carried on under a free mouse.
    if (!(e.buttons & 1)) return end(e);
    scroll.scrollLeft = drag.left - (e.clientX - drag.x);
    scroll.scrollTop = drag.top - (e.clientY - drag.y);
  });
  scroll.addEventListener('pointerup', end);
  scroll.addEventListener('pointercancel', end);
  scroll.addEventListener('lostpointercapture', end);
  let wheelAt = 0;
  scroll.addEventListener('wheel', (e) => {
    if (!state.pdf || !e.deltaY) return;
    e.preventDefault();
    // One step per wheel notch/gesture, without skipping across several zoom levels at once.
    if (Date.now() - wheelAt < 120) return;
    wheelAt = Date.now();
    const rect = scroll.getBoundingClientRect?.();
    const anchor = rect ? { x: e.clientX - rect.left, y: e.clientY - rect.top } : null;
    pdfZoom(e.deltaY < 0 ? PDF_ZOOMS.find((z) => z > state.pdf.zoom) : PDF_ZOOMS.findLast((z) => z < state.pdf.zoom), { anchor });
  }, { passive: false });
}

function pdfPage(step) {
  const view = state.pdf;
  if (!view?.pages) return;
  const next = Math.min(Math.max(view.page + step, 0), view.pages - 1);
  if (next === view.page) return;
  state.pdf = { ...view, page: next };
  $('pdf-scroll').scrollTo(0, 0);
  drawPdf();
}

export { PDF_FOCUS_ZOOM, PDF_ZOOMS, drawPdf, pdfPage, pdfPan, pdfZoom };
