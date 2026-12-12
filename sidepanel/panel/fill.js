// See fill/units.js for the omitted owner-driver rules (TNI 2026-10-26 and 2026-10-27,
// T1 and V3) and the TNI 2026-10-21 Florida decision on Continue (W43-20).
// The maintainer's 2026-11-07 decision is in fill/dispatch.js. If the page
// took an answer back, flag it and preserve the agent's value unless they
// chose Replace existing answers.
import { manual } from './coordinator.js';

const {
  afterFill,
  answeredOnPage,
  appendRows,
  assistAfterFill,
  checkItems,
  clearMarks,
  fillPage,
  liveFrames,
  liveItems,
  lookRight,
  noteLiveItems,
  refreshAnswers,
  renderReport,
  resumeHeldFill,
  rowActs,
  showNextNeed,
  toggleRow,
} = manual;
export {
  afterFill,
  answeredOnPage,
  appendRows,
  assistAfterFill,
  checkItems,
  clearMarks,
  fillPage,
  liveFrames,
  liveItems,
  lookRight,
  noteLiveItems,
  refreshAnswers,
  renderReport,
  resumeHeldFill,
  rowActs,
  showNextNeed,
  toggleRow,
};
export { noteMissingUnit, pickListItem } from './fill/units.js';
export { runKit } from './fill/kit.js';
export { answerOf, drawRow } from './fill/rows.js';
export { captureFromShortcut, capturePage } from './fill/capture.js';
export { openFillDocument } from './fill/documents.js';
export { unitArrival } from './fill/units.js';
export { worldFor } from './fill/kit.js';
