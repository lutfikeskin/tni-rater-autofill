// Play the completion and turn cues according to the saved switches.
import { switchOn } from '../core/controls.js';
import { state } from '../core/state.js';

// A short chime when the quote is done where TNI stops on the rater (the maintainer, 2026-10-25: "a
// ding when we finish the quote, not just one page"): when the finishing action is clicked on a tab
// where it wasn't done, or was changed or re-armed since (the tab's done actions): by the fill, whose
// report is then the quote done (rememberFill), or by the agent (agentHelperDone). So once a print:
// again after a change on the finishing step and another print, and on a new quote (New quote, Clear:
// the done actions go), not on the same quote printed again, in this panel or one opened again (they
// are kept). Off with Sound when the quote is done (Settings → Filling, `finish-sound`, saved on this
// computer as `finishSound`, never logged). The sound is the maintainer's pick (2026-10-25),
// sidepanel/sounds/quote-done.mp3, played with an audio element: no new permission. True when it was
// started.
function noteQuoteDone() {
  if (!switchOn('finishSound', 'finish-sound')) return false;
  return playChime();
}
// Chrome lets a page make sound once someone has clicked in it: the element is made and loaded on the
// agent's first click in the panel (wireUsage), so it is ready when the quote ends.
function unlockAudio() {
  try {
    if (!state.audio && typeof Audio === 'function') { state.audio = new Audio('sounds/quote-done.mp3'); state.audio.preload = 'auto'; }
  } catch { state.audio = null; }
  return !!state.audio;
}
function playChime() {
  if (!unlockAudio()) return false;
  try {
    state.audio.currentTime = 0;
    // Refused (no click in the panel yet) or unplayable: silent, never an error in the panel.
    state.audio.play()?.catch?.(() => {});
    return true;
  } catch { return false; }
}

// A short "your turn" tone (audit 2026-11-07, LIVE-14): a fill ended with something left for the
// agent (questions, checks, AI picks, a hold, a stop or an error) while they look elsewhere, in another
// app or on another tab (lookingElsewhere), so they know to come back. Once per page of a tab, and
// only with Settings → Filling → Sound when it's your turn on (`turnSound`, saved on this computer,
// never logged; on unless the agent turns it off, the maintainer's default for agents, 2026-11-10). Two short notes made in the panel
// (WebAudio), distinct from the quote-done chime: no sound file, no permission. True when it was asked.
const TURN_SOUND_PHASES = new Set(['needs', 'check', 'ai', 'hold', 'yours', 'stopped-fill', 'error']);
let turnFrom = null;
// `turnPages`: the pages a tone was played for; one whose fill ended with the agent looking at it
// stays eligible. `turnAsking`: the pages being checked now, so two checks never both play.
const turnPages = new Set();
const turnAsking = new Set();
function noteTurn(d) {
  const was = turnFrom;
  turnFrom = d.phase;
  if (was !== 'filling' || !TURN_SOUND_PHASES.has(d.phase) || state.switches?.turnSound === false) return false;
  const tabId = state.tab?.id;
  const page = `${tabId}|${state.tab?.url ?? ''}`;
  if (turnPages.has(page) || turnAsking.has(page)) return false;
  turnAsking.add(page);
  lookingElsewhere(tabId).then((away) => {
    turnAsking.delete(page);
    if (!away || turnPages.has(page)) return;
    turnPages.add(page);
    playTurnTone();
  });
  return true;
}
// Whether the agent is in another app (no Chrome window focused) or on another tab than the quote's.
async function lookingElsewhere(tabId) {
  try {
    const win = await chrome.windows.getLastFocused();
    if (!win?.focused) return true;
    const [active] = await chrome.tabs.query({ active: true, windowId: win.id });
    return active?.id !== tabId;
  } catch { return false; }
}
let turnAudio = null;
function playTurnTone() {
  try {
    if (typeof AudioContext !== 'function') return false;
    turnAudio ??= new AudioContext();
    turnAudio.resume?.()?.catch?.(() => {});
    const t = turnAudio.currentTime;
    [[0, 660], [0.16, 880]].forEach(([at, hz]) => {
      const o = turnAudio.createOscillator();
      const g = turnAudio.createGain();
      o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(0.18, t + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.14);
      o.connect(g).connect(turnAudio.destination);
      o.start(t + at);
      o.stop(t + at + 0.15);
    });
    return true;
  } catch { return false; }
}

export { noteQuoteDone, unlockAudio, noteTurn };
