// Record effective settings and the redacted business profile for an intake.
import { redactionTerms } from '../../../src/plan.js';
import { agentSettingsEvent, intakeProfile, redactor } from '../../../src/usage.js';
import * as usage from '../../usage-log.js';
import { switchOn } from '../core/controls.js';
import { state } from '../core/state.js';
import { settingsDefaults } from '../agent-defaults/store.js';
import { save } from './save.js';

// The agent's settings, logged whole: when an intake is loaded, when the panel opens on a saved
// one, and when one changes (agentSettingsEvent). Practice pages are no exception: settings
// belong to the agent, not to a page.
// A change with no intake and session open belongs to no quote, so it is not logged. A failure
// here must never reach the caller: the handlers do not await it.
async function logSettings(reason, changed) {
  try {
    if (reason === 'changed' && !(state.intake && usage.currentSession())) return;
    // As in force: a setting the agent never touched is the organization's policy's.
    const saved = await usage.settingsWithPolicy();
    // agent defaults: the quote's own defaults once the agent answered whose they are.
    usage.log(agentSettingsEvent(saved, { overwrite: switchOn('overwrite', 'overwrite'), reason, changed, centralServer: usage.DEFAULT_SERVER, defaults: settingsDefaults() }));
  } catch { /* the settings log is best effort */ }
}

// The client's business as the intake and the agent's corrections describe it, never who the
// client is (intakeProfile): logged when the intake is loaded, PROFILE_DELAY after the agent's last
// correction, and when the panel opens on a saved intake, each time only when it differs from the
// one last logged for this intake (`profileLogged`, saved with it). One still waiting is logged
// before the intake is replaced or cleared, so it stays with its own quote. True when it logged one.
const PROFILE_DELAY = 15_000;
let profileTimer = null;
function logProfile() {
  clearTimeout(profileTimer);
  profileTimer = null;
  if (!state.intake || !usage.currentSession()) return false;
  try {
    const event = intakeProfile(state.intake.record, { redact: redactor(redactionTerms(state.intake.record)) });
    const json = JSON.stringify(event);
    if (json === state.intake.profileLogged) return false;
    state.intake.profileLogged = json;
    usage.log(event);
    return true;
  } catch { return false; /* the profile is best effort */ }
}
function profileLater() {
  clearTimeout(profileTimer);
  profileTimer = setTimeout(() => { if (logProfile()) save(); }, PROFILE_DELAY);
}

export { logProfile, logSettings, profileLater, profileTimer };
