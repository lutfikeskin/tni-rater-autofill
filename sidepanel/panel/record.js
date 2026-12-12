// The side panel: rendering the client record.
// One part of the panel; sidepanel.js wires the parts together.
import { sourcePlace } from '../../src/intake-source.js';
import { checkHolds, noNumberEdit, parseEdit } from '../../src/normalize.js';
import { fieldInfo, partsOf, rederive, sectionsOf } from '../../src/product-parts.js';
import { STATES, quotedCarrierPolicy } from '../../src/util.js';
import { get, set } from '../../src/shared/record-paths.js';
import { ownerDrivesAnswered } from '../../src/answers/owner.js';
import * as usage from '../usage-log.js';
import { $ } from './core/controls.js';
import { state } from './core/state.js';
import { profileLater } from './intake/profile.js';
import { save } from './intake/save.js';
import { flushPendingTextChanges } from './usage/edits.js';
import { pageOf } from './usage/watch.js';
import { intakeEdited, renderDock, renderSite, renderSteps, scheduleLayout, scrollBehavior } from './coordinator.js';
import { noteStaleFills } from './coordinator/changes.js';
import { refreshAnswers } from './fill.js';
import { applyCheckChoice, claimsTextEdited, ntlAnswerEdited, ntlCargoEdited, ntlPrimaryEdited, reviewClaimsBox, reviewDriverGender } from './assistant.js';
import { pdfAvailable, pdfPageSaid } from './pdf/session.js';
import { flushSync } from 'react-dom';
import { CHECKS } from './messages.js';

import { renderAiSettings } from './usage/settings.js';
import { fieldSaid } from './record/field.js';
import { recordNavigation } from './record/navigation.js';
import { releaseDiscardedForms, releaseUnitForms, renderPickers } from './record/units.js';

const {
  closeSettings, decideLater, openKeyForm, openSettings, openPdf, openDetails, setAllAnswers,
  setChecksAll, setFilter, setView, jumpTo,
} = recordNavigation({
  showScreen, renderAiSettings, refreshAnswers: () => refreshAnswers(), render, renderSections,
  renderSteps: () => renderSteps(),
  scrollBehavior: () => scrollBehavior(),
});

// ---------------------------------------------------------------------------------------------
// Rendering the client record

// The client's header is said as data (state.client), which client-view.jsx draws: the name, the
// garaging state and what the quote is about, the intake PDF's button, and the file tools' question.
let renderedIntake = null;
function render() {
  const has = !!state.intake;
  const currentIntake = has ? (state.intake.intakeId ?? state.intake) : null;
  if (renderedIntake !== currentIntake) {
    renderedIntake = currentIntake;
    state.checksAll = false;
    state.allAnswers = false;
    state.allAnswersFor = null;
  }
  showScreen();
  state.recordingLine = has;
  // Marking a test run (Settings → Advanced) needs an intake to mark: null hides it (settings-view.jsx).
  state.testRun = has ? !!state.intake.test : null;
  if (!has) { state.client = null; return; }
  const { record, stats, fileName } = state.intake;
  const n = (k, one) => `${record[k].length} ${one}${record[k].length === 1 ? '' : 's'}`;
  const st = record.garaging?.state;
  state.client = {
    name: record.applicant.name || record.applicant.owner1 || partsOf(record).unnamed,
    title: `${fileName} · ${stats.filled} answers`,
    // "Maryland · 2 drivers · 1 vehicle".
    meta: [st ? STATES[st] ?? st : null, n('drivers', 'driver'), n('vehicles', 'vehicle'),
      record.trailers.length ? n('trailers', 'trailer') : null].filter(Boolean).join(' · '),
    // The same, drawn with an icon for each count (client-view.jsx); `meta` stays its words.
    counts: { state: st ? STATES[st] ?? st : null, drivers: record.drivers.length, vehicles: record.vehicles.length, trailers: record.trailers.length },
    pdf: pdfAvailable(),
    ask: state.fileConfirm ? state.fileQuestion : null,
  };
  renderWarnings();
  renderSections();
  renderPickers();
  renderSite();
}

// Settings over everything but the header; otherwise the start screen, or the quote in the view its
// steps picked (step 1's checks, or the page's answers), with the intake PDF in a sheet over it.
// The dock goes away with Settings. Settings closed with keyboard focus in it, however it closed
// (Done, Escape, a new intake loaded), gives focus back to its button in the header, not to the page.
function showScreen() {
  const has = !!state.intake;
  const settings = state.settingsOpen;
  const focusLeft = !settings && !$('settings').hidden && $('settings').contains(document.activeElement);
  $('settings').hidden = !settings;
  $('pdf-view').hidden = !(has && !settings && state.pdf);
  $('details-view').hidden = !(has && !settings && state.detailsOpen && !state.pdf);
  $('summary-view').hidden = !(has && !settings && state.summary && !state.pdf);
  // (The client's name and the checks' All client details row say whether it is open themselves:
  // client-view.jsx, checks-view.jsx.)
  $('home').hidden = settings || has;
  $('quote').hidden = settings || !has;
  $('check-view').hidden = settings || !has || state.view !== 'check';
  $('page-view').hidden = settings || !has || state.view !== 'page';
  $('settings-btn').setAttribute('aria-expanded', String(settings));
  if (focusLeft) $('settings-btn').focus();
  renderDock();
}

// A check the agent sees here. The current insurance being with a carrier the panel quotes
// (prior.carrier-is-quoted) only on that carrier's site: on another carrier's quote it is no
// concern (TNI, 2026-10-27: GEICO's red card on a Progressive quote).
function checkShown(w, intake = state.intake) {
  if (w.level !== 'check') return false;
  if (w.code !== 'prior.carrier-is-quoted') return true;
  const carrier = state.tab?.carrier;
  return !!carrier && quotedCarrierPolicy(intake?.record?.priorInsurance?.[0], carrier.id);
}

// The view an intake opens on (loaded, or restored when the panel reopens): step 1's checks while
// one is still open; else the page's answers.
function firstView(intake) {
  return intake?.warnings?.some((w, i) => checkShown(w, intake) && !intake.done?.includes(i)) ? 'check' : 'page';
}
// Step 1, Intake: one card per thing that looked wrong or missing, with its field to fix,
// Looks right now and where it is on the PDF; then the cleanup notes, and All client details below.
// Said as data (state.checks); checks-view.jsx draws it.
function renderWarnings() {
  const { warnings, done } = state.intake;
  // An `alert` check first, in red: the current commercial auto policy is with the carrier whose
  // site is open (prior.carrier-is-quoted, checkShown; TNI, 2026-10-26: answer to PR question 9).
  // Still a check like the others, no stop (question 19).
  const checks = warnings.map((w, i) => [w, i]).filter(([w]) => checkShown(w)).sort(([a], [b]) => Number(!!b.alert) - Number(!!a.alert));
  const infos = warnings.filter((w) => w.level === 'info');
  const open = checks.filter(([, i]) => !done.includes(i)).length;
  const editable = (path) => path && /\.|\]$/.test(path) && fieldInfo(path, state.intake?.record).label !== path;
  // "See intake" only where the PDF shows the item (an answer only the agent gives: none).
  const pdfLink = (w, label) => {
    const place = sourcePlace(w.path, state.intake);
    return place && pdfAvailable()
      ? { label: CHECKS.seeIntake(pdfPageSaid(place.page, ' · p')), onClick: () => openPdf({ path: w.path, label, kind: 'check' }) }
      : null;
  };
  // A card: the item's number on the intake (`i`), its field's name (`title`, or null) and what it says;
  // a checked one is a row with Undo.
  const cards = checks.map(([w, i]) => {
    const info = editable(w.path) ? fieldInfo(w.path, state.intake?.record) : null;
    const label = info?.label ?? fieldInfo(w.path ?? '', state.intake?.record).label;
    const card = { i, title: info?.label ?? null, msg: w.msg };
    if (done.includes(i)) return { ...card, done: true, said: info ? `${info.label} checked` : 'Checked', undo: () => toggleDone(i, false) };
    // Luna's GL and driver-gender items: their own buttons set the field (the agent's edit) or
    // dismiss the item, in place of the field and Looks right now.
    if (w.choices?.length) return { ...card, choices: w.choices.map((c) => ({ label: c.label, onClick: () => applyCheckChoice(i, c) })), pdf: pdfLink(w, label) };
    const pdf = pdfLink(w, label);
    return { ...card, alert: !!w.alert,
      // The field to fix, named by the card above it; an edit there is the agent's, as in client details.
      field: info ? { ...fieldSaid(w.path, info.kind), path: w.path, label: info.label, rev: state.fieldRevs?.get(w.path) ?? 0, edit: (value) => { agentEdit(w.path, parseEdit(info.kind, value, w.path), info.kind); renderSections(); } } : null,
      lookRight: () => toggleDone(i, true),
      pdf, details: !pdf && w.path && !info ? () => jumpTo(w.path) : null };
  });
  state.checks = {
    title: CHECKS.title(open),
    sub: CHECKS.sub(open),
    open,
    cards,
    // A row like All client details below it, opening its notes in a card joined under it.
    cleanup: infos.map((w) => w.msg),
    later: () => decideLater(),
  };
  renderSteps();
}

async function toggleDone(i, isDone) {
  const w = state.intake.warnings[i];
  usage.log({ type: 'warning_checked', code: w.code, path: w.path, checked: isDone });
  // Looks right on "Does the owner drive?" confirms the intake's No: the owner is quoted as excluded
  // (W46-02: answers/owner.js ownerNoPending). Undo takes it back, unless the agent set Owner drives themselves.
  if (ownerDrivesAnswered(state.intake, { check: { i, done: isDone } })) intakeEdited();
  const done = new Set(state.intake.done);
  if (isDone) done.add(i); else done.delete(i);
  state.intake.done = [...done];
  await save();
  flushSync(renderWarnings);
  renderSections();
  // Keyboard focus stays where the agent was: on the row's Undo (full list), the next open card's
  // first control (focus mode), or the view tabs.
  const row = document.querySelector(`#warnings [data-check="${i}"]`);
  (row?.querySelector('button') ?? document.querySelector('#warnings :is(input, select, textarea, button)') ?? $('step-fill') ?? $('step-check'))?.focus();
}

function openFlags(prefix) {
  const { warnings, done } = state.intake;
  return warnings.filter((w, i) => checkShown(w) && !done.includes(i) && w.path && (w.path === prefix || w.path.startsWith(`${prefix}.`) || w.path.startsWith(`${prefix}[`)));
}

// All client details, one card per section (the drawer), every field editable. Said again after
// an edit as data (state.details); details-view.jsx draws it, keeping the drawer's place and the
// field in focus. Each section folds (state.detailsClosed), and fields the intake leaves blank are
// hidden unless flagged or the agent's own (`agentEdited`, also one they emptied), behind "Show N
// empty fields" (state.showEmpty): the sample intake has 96 fields, a third of them blank, and the
// drawer was too long to scroll (the maintainer, 2026-10-23). A section says how many it hides.
// `keep`: rows shown now that stay shown though blank (a derived value emptied by an edit: agentEdit).
// Audit 2026-11-07, UX-07: the box at the top finds fields by their label or their section's, empty
// ones too (state.detailsQuery); "Your corrections" lists only the fields the agent changed
// (state.detailsEditedOnly). Either opens the sections it lists, folded or not.
function renderSections({ keep = [] } = {}) {
  const { record } = state.intake;
  const shown = new Set((state.details?.sections ?? []).flatMap((s) => s.rows).filter((r) => r.path && !r.empty).map((r) => r.path));
  const query = (state.detailsQuery ?? '').trim().toLowerCase();
  const editedOnly = !!state.detailsEditedOnly;
  const filtering = !!query || editedOnly;
  const editedCount = (state.intake.agentEdited ?? []).length;
  let hidden = 0;
  const sections = [];
  for (const section of sectionsOf(record)) {
    const items = section.list ? record[section.list] ?? [] : [record[section.id]];
    if (section.list && !items.length) continue;
    const flags = openFlags(section.list ?? section.id);
    const rows = [];
    let empty = 0;
    let fields = 0;
    items.forEach((_, idx) => {
      if (section.list) rows.push({ item: `${section.item} ${idx + 1}` });
      for (const [tpl, label, kind = 'text'] of section.fields) {
        const path = tpl.replace('[]', `[${idx}]`);
        const flagged = flags.some((w) => w.path === path);
        const row = fieldRow(path, label, kind, flagged, keep.includes(path) && shown.has(path));
        fields++;
        if (row.empty && !flagged) empty++;
        rows.push(row);
      }
    });
    hidden += empty;
    const allEmpty = empty === fields;
    if (filtering) {
      // A row the filter keeps shows though the intake leaves it blank; an item's title stays with its rows.
      const titleHit = section.title.toLowerCase().includes(query);
      const kept = rows.filter((row) => !row.path || ((!editedOnly || row.edited) && (!query || titleHit || row.label.toLowerCase().includes(query))))
        .map((row) => (row.path ? { ...row, empty: false } : row))
        .filter((row, n, all) => row.path || (all[n + 1] && all[n + 1].path));
      if (kept.some((row) => row.path)) sections.push({ id: section.id, title: section.title, open: true, allEmpty: false, flags: flags.length, hiddenSaid: null, rows: kept });
      continue;
    }
    sections.push({ id: section.id, title: section.title, open: !state.detailsClosed.has(section.id), allEmpty, flags: flags.length,
      hiddenSaid: empty && !state.showEmpty ? (allEmpty ? 'not on form' : `${empty} empty`) : null, rows });
  }
  state.details = {
    sections,
    showEmpty: state.showEmpty,
    toggle: filtering || (!hidden && !state.showEmpty) ? null : state.showEmpty ? 'Hide empty fields' : `Show ${hidden} empty field${hidden === 1 ? '' : 's'}`,
    fold: (id, open) => { if (filtering) return; if (open) state.detailsClosed.delete(id); else state.detailsClosed.add(id); },
    query: state.detailsQuery ?? '',
    editedOnly,
    // Your corrections (n): shown once the agent has changed a field, and while it is on.
    edited: editedCount || editedOnly ? `Your corrections (${editedCount})` : null,
    nothing: filtering && !sections.length ? (editedOnly && !editedCount ? 'You haven\'t corrected any field.' : 'No field matches.') : null,
    search: (text) => { state.detailsQuery = text; flushSync(renderSections); },
    editedToggle: () => { state.detailsEditedOnly = !editedOnly; flushSync(renderSections); },
  };
}

// The drawer's empty fields shown or hidden again (the button in its head); focus stays on it.
function showEmpty(on = !state.showEmpty) {
  state.showEmpty = on;
  flushSync(renderSections);
  $('details-empty').focus();
}

// A field's row in client details, as data: its box (fieldSaid), whether a check flags it, and
// whether it is `empty` (blank on the intake and not the agent's own; `shown` keeps it out), hidden
// unless the empty fields are shown. Its edit is the agent's (agentEdit). A field the agent changed
// is `edited` (the report's "Your edit" tag), with what the intake said (`original`, from the
// record as read: state.intake.intakeRecord) and `restore`, which puts that back (UX-07).
function fieldRow(path, label, kind, flagged, shown = false) {
  const said = fieldSaid(path, kind);
  const edited = !!state.intake.agentEdited?.includes(path);
  const empty = said.blank && !edited && !shown;
  const row = { ...said, path, label, flagged, empty, edited, rev: state.fieldRevs?.get(path) ?? 0, edit: (value) => agentEdit(path, parseEdit(kind, value, path), kind) };
  const read = state.intake.intakeRecord;
  if (!edited || !read) return row;
  const was = get(read, path) ?? null;
  const original = was == null ? 'blank on the form' : kind === 'bool' ? (was ? 'Yes' : 'No') : String(was);
  return { ...row, original, restore: () => restoreField(path, was, kind) };
}

// The USDOT or MC box restored (restoreField): its "no number" flag as the intake read it, and the
// note that says it there, or none.
function restoreNoNumber(intake, path) {
  const box = { 'applicant.dot': ['noDot', 'dot.none', 'USDOT'], 'applicant.mc': ['noMc', 'mc.none', 'MC'] }[path];
  const read = intake.intakeRecord?.applicant;
  if (!box || !read || !intake.record.applicant) return;
  const [flag, code, name] = box;
  intake.record.applicant[flag] = read[flag] ?? null;
  const i = intake.warnings.findIndex((w) => w.code === code);
  if (read[flag] && i < 0) intake.warnings.push({ code, path, level: 'info', msg: `${name} #: the client has no ${name} number, as the intake says.` });
  if (!read[flag] && i >= 0) {
    // `done` holds checks by their place: those after it move up one.
    intake.warnings.splice(i, 1);
    intake.done = (intake.done ?? []).filter((d) => d !== i).map((d) => (d > i ? d - 1 : d));
  }
}

// Restore: the intake's own value back in the field, no longer the agent's, and its derived values
// following it again (agentEdit with `restore`). Logged as a correction undone, without the value.
async function restoreField(path, was, kind) {
  await agentEdit(path, was, kind, { restore: true });
  flushSync(renderSections);
}

// The agent's edit of one intake field, from All client details or a check card's button: set
// (synchronously, before anything awaits), marked agentEdited, derived values follow, logged
// without the value, saved, and what Luna read is read again when it changed.
// A derived value that differs from the intake as read (state.intake.intakeRecord); an intake saved by
// an older build, without it, counts every recomputed value.
export function changedFromRead(intake, path) {
  if (!intake.intakeRecord) return true;
  return JSON.stringify(get(intake.record, path) ?? null) !== JSON.stringify(get(intake.intakeRecord, path) ?? null);
}

// The checks on `path` that its new value `value` settles (checkHolds, normalize.js): checked
// (`done`) once one no longer holds, open again once it does; any other check on it is left as it
// was. True when one changed (audit 2026-11-07, DATA-05).
export function followChecks(intake, path, value, year = new Date().getFullYear()) {
  const done = new Set(intake.done ?? []);
  let changed = false;
  (intake.warnings ?? []).forEach((w, i) => {
    if (w.path !== path || w.level !== 'check') return;
    const holds = checkHolds(w.code, value, year);
    if (holds === undefined || holds !== done.has(i)) return;
    if (holds) done.delete(i); else done.add(i);
    changed = true;
  });
  if (changed) intake.done = [...done];
  return changed;
}

async function agentEdit(path, after, kind, { restore = false } = {}) {
  const before = get(state.intake.record, path);
  set(state.intake.record, path, after);
  // "No" typed into the USDOT or MC box: no number, the box empty with the intake's note (noNumberEdit).
  // The box is said again with the record's value though it may equal the old one (fieldRevs).
  if (noNumberEdit(state.intake, path)) {
    state.fieldRevs?.set(path, (state.fieldRevs.get(path) ?? 0) + 1);
    renderSections({ keep: [path] });
    renderWarnings();
  }
  const edited = new Set(state.intake.agentEdited ?? []).add(path);
  if (restore) edited.delete(path);
  state.intake.agentEdited = [...edited];
  // The agent's own Owner drives answers "Does the owner drive?" (W46-02: answers/owner.js ownerNoPending), and
  // its check is done (answers/owner.js ownerDrivesAnswered).
  // Restored, it is the intake's again and the check is open (ownerDrivesAnswered `restore`).
  if (path === 'applicant.ownerDrives') { ownerDrivesAnswered(state.intake, restore ? { restore: path } : { edit: path }); renderWarnings(); }
  // Whether it was flagged, for the log: before the checks follow the edit.
  const flaggedCodes = state.intake.warnings.filter((w) => w.path === path).map((w) => w.code);
  // A check on this field that its value alone settles follows the edit (checkHolds: a valid date
  // now, a VIN typed in): checked once it no longer holds, open again once it does (audit
  // 2026-11-07, DATA-05), so the agent isn't asked to say Looks right about a fixed value.
  if (followChecks(state.intake, path, after)) renderWarnings();
  // A value derived from this one (radius → miles, claims box → any claims, notes → ownership and
  // years in business, USDOT box → no USDOT) follows the edit, unless the agent set it here
  // themselves, and so do the checks that came with it (normalize.js rederive); its row in the
  // client details shows the new value, shown as it fills in. One that empties stays until the
  // drawer is said again without it (it would go under the agent's eyes as they typed).
  const checks = [...state.intake.warnings];
  const derived = [...rederive(state.intake.record, path, { keep: edited, intake: state.intake })];
  // Restored, the USDOT or MC box's "no number" is the intake's again too (`noDot`, `noMc`, and its
  // note): an empty box alone says nothing about it (CodeRabbit on #474).
  if (restore) restoreNoNumber(state.intake, path);
  if (derived.length) renderSections({ keep: derived });
  // Recomputed from the agent's correction (claims box → any claims): an answer reading them reads
  // the agent's value, for the log's `edited` (CodeRabbit on #480). Kept by the edit they came from
  // (`agentDerivedBy`), so a restore takes back its own and the agent's other edits keep theirs.
  // Only one whose value the correction changed from the intake as read: years in business worked
  // out again from the PDF's own year established is still the parser's (CodeRabbit on #480).
  const followed = derived.filter((p) => changedFromRead(state.intake, p));
  const by = { ...(state.intake.agentDerivedBy ?? {}) };
  if (restore || !followed.length) delete by[path];
  else by[path] = followed;
  state.intake.agentDerivedBy = by;
  state.intake.agentDerived = [...new Set(Object.values(by).flat())];
  if (state.intake.warnings.length !== checks.length || state.intake.warnings.some((w, i) => w !== checks[i])) renderWarnings();
  intakeEdited();
  // Pages already filled with the old value are named for the agent (GAP-01).
  noteStaleFills([path, ...derived]);
  // Log that the agent corrected the intake here (and whether it was flagged), not the value.
  usage.log({ type: 'intake_edit', path, kind, change: restore ? 'restored' : before == null ? 'added' : after == null ? 'cleared' : 'changed', warnings: flaggedCodes });
  profileLater();
  await save();
  // Luna read the claims box against the form's coverages (NTL and GL are its own questions):
  // an edit to either is read again; a driver's first name, for the gender check, likewise.
  const notesEdit = path === 'claims.text' || path === 'notes.text';
  if (notesEdit) claimsTextEdited(state.intake);
  if (['coverage.ntl', 'coverage.autoLiability'].includes(path)) ntlAnswerEdited(state.intake, path);
  if (['coverage.ntl', 'coverage.autoLiability'].includes(path)) ntlPrimaryEdited(state.intake);
  if (['coverage.ntl', 'coverage.cargo', 'coverage.autoLiability'].includes(path)) { ntlCargoEdited(state.intake); await save(); render(); }
  if (notesEdit || (path.startsWith('coverage.') && !['coverage.ntl', 'coverage.gl', 'coverage.hasGl'].includes(path))) reviewClaimsBox({ retry: true });
  if (/^drivers\[\d+\]\.first$/.test(path)) reviewDriverGender({ retry: true });
}

// The agent picks driver (vehicle, trailer) `i` for the page in front.
async function pickUnit(list, i) {
  flushPendingTextChanges();
  // The agent says the form on the page is this one's: the form it was filled on before
  // (unitForms) no longer holds this form back.
  releaseUnitForms(list, i);
  state.active[list] = i;
  renderPickers();
  await save();
  // The page is now about this vehicle or driver: its own layout (a capture waiting for
  // the previous one is dropped).
  scheduleLayout(pageOf(state.tab?.url), 'picked');
}

export { agentEdit, checkShown, closeSettings, decideLater, firstView, jumpTo, openKeyForm, openSettings, openPdf, openDetails, pickUnit, releaseDiscardedForms, render, renderPickers, renderSections, renderWarnings, setAllAnswers, setChecksAll, setFilter, setView, showEmpty, showScreen, toggleDone };
