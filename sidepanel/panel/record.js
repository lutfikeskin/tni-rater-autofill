// Public client actions. The TNI 2026-10-26 and 2026-10-27 rules for prior insurance
// live in record/client.js. Empty rows follow the maintainer's 2026-10-23
// decision in record/details.js.
import { client } from './coordinator.js';

const {
  agentEdit,
  closeSettings,
  decideLater,
  jumpTo,
  openKeyForm,
  openSettings,
  openPdf,
  openDetails,
  pickUnit,
  render,
  renderSections,
  renderWarnings,
  setAllAnswers,
  setChecksAll,
  setFilter,
  setView,
  showEmpty,
  toggleDone,
} = client;
export {
  agentEdit,
  closeSettings,
  decideLater,
  jumpTo,
  openKeyForm,
  openSettings,
  openPdf,
  openDetails,
  pickUnit,
  render,
  renderSections,
  renderWarnings,
  setAllAnswers,
  setChecksAll,
  setFilter,
  setView,
  showEmpty,
  toggleDone,
};
export {
  changedFromRead,
  checkShown,
  firstView,
  followChecks,
  showScreen,
} from './record/client.js';
export { releaseDiscardedForms, renderPickers } from './record/units.js';
