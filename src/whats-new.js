// @ts-check
// What's new for agents in each version, said once on the panel's first opening after an update
// (sidepanel/panel/whats-new.js draws it as a card). Written at a release, with the version bump
// (docs/chrome-web-store.md): a few short lines in the agent's words about what they will see
// differently, no client data and no developer detail: one short sentence each, shown as a bullet. A version with no lines shows no card.
// test/whats-new.test.mjs checks the shape: versions no newer than the package's, 1 to 5 lines each,
// each under WHATS_NEW_LINE_MAX characters.

/** @type {Record<string, string[]>} version (x.y.z) -> its lines, in the order said */
const WHATS_NEW = {
  '0.9.51': [
    'AmWINS fills after Open New Application again: no need to reload the PDF.',
    'An answer you changed stays changed when Progressive opens its popup.',
    'The panel asks for your initials before your first PDF loads.',
    "Personal Auto: a limit your state doesn't offer takes the state's lowest.",
    'GEICO: blank years in business fills Less than 1. Check it with the client.',
  ],
  '0.9.50': [
    "A board lists this client's rater tabs; Open all raters opens each rater.",
    'AI quote warnings check only answers the panel or you put in: fewer false ones.',
    "Shorter panel text, and a page that isn't a rater says so, not No access.",
    "'6 months' in a number box is left for you; GEICO keeps list picks you made.",
    'A broken panel part shows a Reload card; keyboard focus rings show in full.',
  ],
  '0.9.49': [
    'The carrier and class suggestion card after intake is gone.',
  ],
  '0.9.48': [
    'Progressive Personal Auto fills four more Additional Details answers.',
    'GEICO retries a slow business-type list instead of leaving it to you.',
  ],
  '0.9.47': [
    'AI quote warnings stay until you dismiss them, and fit each page.',
    'NO POP: if you answer Yes to currently insured, its limit and date fill.',
    'NO POP with an unexpired date answers continuous coverage Yes.',
  ],
  '0.9.46': [
    'A quote opened from the GEICO or Progressive list waits for your Fill.',
    'AI checks notes and driver names faster, and flags quote mismatches.',
    'Intake now suggests business class and carrier order (advisory only).',
    'Progressive stops on payment pages and verifies helper clicks.',
    'GEICO & Progressive Personal Auto: PIP, prior BI, license and unit fixes.',
  ],
  '0.9.45': [
    'GEICO: Kentucky PIP and Florida Additional PIP keep their presets.',
    'GEICO Kentucky: tax exemption and Armed Forces course fill No.',
    'GEICO: anti-theft fills No when blank and keeps preset answers.',
    'GEICO Personal Auto: policy expiration fills from the intake.',
  ],
  '0.9.44': [
    'Fixes for invalid vehicle years, GEICO NO POP, and panel search.',
  ],
  '0.9.43': [
    'Personal Auto quotes now autofill on Progressive and GEICO.',
    'One tabbed answers view after a fill, plus scroll-wheel zoom on PDFs.',
    'Editing on the rater page pauses auto-advance until you click Next.',
    'GEICO: fewer rate-recalculation timeouts, plus anti-theft and PIP fixes.',
    'Progressive & AmWINS: duplicate trucks, CDL year, NO POP, and prior loss.',
  ],
  '0.9.42': [
    'A new panel: intake checks and questions come one at a time.',
    'After a fill, a summary shows what needs you and what is worth a look.',
    'Progressive: phone and email fill from the intake; mobile phone is Yes.',
    'Progressive Rates: cargo, GL and interchange fill without stopping.',
    'Fewer intake checks, and a stuck page part no longer blocks Fill or Stop.',
  ],
  '0.9.41': [
    "GEICO: the owner's name and birth date fill again.",
    'An invalid VIN is left for you instead of typed.',
    "A trailer make not in the carrier's list is left for you, with a note.",
    "Progressive: the ELD vendor comes from the intake when it's in the list.",
    'GEICO UM without $100,000 offered is left for you, with a note.',
  ],
  '0.9.40': [
    'Pages fill faster.',
    'GEICO: the trailer type comes from the intake.',
    'GEICO: a ZIP with only one city is no longer flagged.',
    'A sound plays when a fill needs you. Turn it off in Settings.',
    'Bigger carrier logo, simpler Settings, steadier quote tab.',
  ],
  '0.9.36': [
    "Usage goes to TNI's server; AI requests too, unless you use your own key.",
  ],
  '0.9.35': [
    'Fixing a flagged value checks off its Intake card.',
  ],
  '0.9.34': [
    'A bar shows how much of the page is done.',
    'Each answer is tagged: Worked out, Your edit, Your default, TNI standard.',
    'Report a problem gives you a reference to quote.',
    'Reload now appears when an update is ready.',
  ],
  '0.9.33': [
    'The panel has two tabs: Intake and This page.',
    'Correct client details, or Restore what the intake said.',
    'Save summary keeps a copy of every answer.',
    'Filling pauses while you type in another field.',
    'A ? on any view opens a short guide.',
  ],
};

// One short line each, read at a glance as a bullet (the maintainer, 2026-11-10: "no one's gonna
// read a whole paragraph").
const WHATS_NEW_LINE_MAX = 80;

/** @param {string} v */
function versionParts(v) {
  return String(v).split('.').map((n) => Number(n));
}

/**
 * Negative when `a` is older than `b`, 0 when the same, positive when newer.
 * @param {string} a
 * @param {string} b
 */
function compareVersions(a, b) {
  const x = versionParts(a);
  const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * The lines to say to an agent now running `version` who last saw `seen`'s (null: never, as after
 * updating from a version before this card): every version after `seen` up to `version`, newest
 * first; with `seen` null, `version`'s own only. Empty when there is nothing new.
 * @param {string | null | undefined} seen
 * @param {string} version
 * @param {Record<string, string[]>} [notes]
 * @returns {{ version: string, lines: string[] }[]}
 */
function whatsNewSince(seen, version, notes = WHATS_NEW) {
  return Object.keys(notes)
    .filter((v) => compareVersions(v, version) <= 0 && (seen ? compareVersions(v, seen) > 0 : v === version))
    .sort((a, b) => compareVersions(b, a))
    .map((v) => ({ version: v, lines: notes[v] }))
    .filter((e) => e.lines.length);
}

export { WHATS_NEW, WHATS_NEW_LINE_MAX, compareVersions, whatsNewSince };
