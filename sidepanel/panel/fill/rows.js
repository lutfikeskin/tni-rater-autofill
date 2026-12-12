// Keep the source, DOM reference and redraw state of an answer row.
import { sourcePlace } from '../../../src/intake-source.js';
import { fieldInfo } from '../../../src/product-parts.js';
import { get } from '../../../src/shared/record-paths.js';
import { state } from '../core/state.js';
import { pdfAvailable, pdfPageSaid } from '../pdf/session.js';
import { answerRecord } from '../report-rows.js';
import { flushSync } from 'react-dom';
import { SOURCE } from '../messages.js';

// The node React drew for each row (report-view.jsx), for the focus and scrolling that follow a
// change. The AI's card on an item's row is on its record (`aiCard`, renderAi), drawn with the row.
const rowNodes = new WeakMap();

// An answer's row (answerRecord) with where it came from, as the row says it (answerSource).
function answerOf(row) {
  const rec = answerRecord(row);
  rec.source = answerSource(rec);
  return rec;
}

// Where an answer came from, as its row says it, worked out as the row is made: its source tag
// (none for one from the intake, the usual source, said to screen readers only: `quiet`, so the
// others stand out), the title and quote its row opens to, and its place on the intake PDF (See in
// intake): the field an answer came from, or those a derived one was worked out from. A TNI
// standard is no intake fact; no place while the PDF isn't kept.
function answerSource(rec) {
  const { kind } = rec;
  const pdfHere = pdfAvailable();
  const paths = [].concat(rec.from ?? rec.path ?? []);
  const place = ['intake', 'derived', 'edited'].includes(kind) && pdfHere && state.intake && paths.length ? sourcePlace(paths, state.intake) : null;
  // The words are SOURCE's (messages.js); the tag's kind (its color) is decided here.
  const { tag: words, open } = SOURCE;
  const tag = {
    intake: { kind: 'intake', ...words.intake(place ? pdfPageSaid(place.page, ' p.') : null) },
    derived: { kind: 'derived', ...words.derived },
    standard: { kind: 'standard', ...words.standard },
    own: { kind: 'own', ...words.own },
    edited: { kind: 'you', ...words.edited },
    page: rec.standard ? { kind: 'standard', ...words.pageStandard } : { kind: 'page', ...words.page },
    clicked: { kind: 'clicked', ...words.clicked },
    yours: { kind: 'you', ...words.yours },
    changed: { kind: 'page', ...words.changed },
  }[kind];
  const known = (path) => Boolean(path && (fieldInfo(path, state.intake?.record).label !== path || get(state.intake?.record ?? {}, path) !== undefined));
  const said = (path) => `${fieldInfo(path, state.intake?.record).label}: ${SOURCE.value(get(state.intake?.record ?? {}, path))}`;
  const quoteFrom = (from, path) => (from?.length ? from.map(said).join(' · ') : known(path) ? said(path) : SOURCE.answer(rec.value));
  // The row's tag already says where a non-intake answer came from: its open row doesn't say it again.
  const [title, quote] = {
    intake: [open.intake(place ? pdfPageSaid(place.page, ', page ') : null), quoteFrom(rec.from, rec.path)],
    derived: [null, (rec.from ?? []).map(said).join(' · ')],
    standard: [null, SOURCE.answer(rec.value)],
    own: [null, open.ownQuote(rec.value)],
    edited: [null, quoteFrom(rec.from, rec.path)],
    page: [null, open.page[1]],
    clicked: [null, `“${rec.value}”`],
    yours: [null, open.yours[1]],
    changed: [null, open.changed[1]],
  }[kind];
  return { tag: kind === 'intake' ? null : tag, quiet: kind === 'intake' ? tag.title : null, title, quote, place,
    seeTitle: kind === 'edited' ? SOURCE.see.edited : kind === 'derived' ? SOURCE.see.derived : SOURCE.see.other };
}

// A row's record changed: the report's list draws it again (report-view.jsx), that row only. Only
// the report that holds the row is drawn again (`drawn`), not every report the panel keeps (audit
// 2026-11-07, LIVE-09); `rowsDrawn` tells the lists to look. A row no kept report holds: every
// list is (`rowsAll`), as before.
function drawRow(rec) {
  rec.v = (rec.v ?? 0) + 1;
  const entry = state.reportFor?.list?.includes(rec) ? state.reportFor : [...(state.reports?.values() ?? [])].find((e) => e.list?.includes(rec));
  drawList(entry);
}
function drawList(entry) {
  if (entry) entry.drawn = (entry.drawn ?? 0) + 1;
  else state.rowsAll = (state.rowsAll ?? 0) + 1;
  state.rowsDrawn = (state.rowsDrawn ?? 0) + 1;
}
// drawRow, drawn before it returns: for the focus or scrolling that follows.
function drawRowNow(rec) { flushSync(() => drawRow(rec)); }

export { rowNodes, drawRow, drawRowNow, drawList, answerOf };
