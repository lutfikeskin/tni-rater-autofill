// Save the live quote and its separately retained corrections and checks.
import { KEPT_WORK_PREFIX, keptFresh, keptWorkOf } from '../../../src/kept-work.js';
import { get } from '../../../src/shared/record-paths.js';
import { state } from '../core/state.js';
import { keptWorkLocal, store } from '../core/storage.js';

const keptHeld = new Set();
const holdKeptWork = (intakeId) => { keptHeld.add(intakeId); };

// Each save keeps the agent's corrections and checks on this computer for a day from their last
// change (FLOW-17), or lets them go when there are none left. A save that changed neither (the
// vehicle picked, say) leaves their day as it was.
async function keepKeptWork(intake) {
  if (!intake?.intakeId || keptHeld.has(intake.intakeId)) return;
  const key = `${KEPT_WORK_PREFIX}${intake.intakeId}`;
  const kept = keptWorkOf(intake, get);
  try {
    if (!kept) { await keptWorkLocal.remove([key]); return; }
    const was = (await keptWorkLocal.get(key))?.[key];
    if (keptFresh(was) && JSON.stringify([was.edits, was.checks]) === JSON.stringify([kept.edits, kept.checks])) return;
    await keptWorkLocal.set({ [key]: kept });
  } catch { /* kept in the session as before */ }
}

async function save() {
  await store.set('intake', state.intake);
  await keepKeptWork(state.intake);
  await store.set('active', state.active);
  await store.set('activeTab', state.tab?.id ?? null);
}

export { holdKeptWork, keptHeld, save };
