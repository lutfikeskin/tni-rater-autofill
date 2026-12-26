// The side panel: rendering the client record.
// One part of the panel; sidepanel.js wires the parts together.
import { sourcePlace } from '../../src/intake-source.js';
import { checkHolds, noNumberEdit, parseEdit } from '../../src/normalize.js';
import { fieldInfo, partsOf, rederive, sectionsOf } from '../../src/product-parts.js';
import { STATES, quotedCarrierPolicy } from '../../src/util.js';
import { get, set } from '../../src/shared/record-paths.js';
import { ownerDrivesAnswered } from '../../src/answers/owner.js';
import * as usage from '../usage-log.js';
import { $, persistUnitForms, state } from './core.js';
import { profileLater, save } from './intake.js';
import { flushPendingTextChanges, pageOf } from './usage.js';
import { intakeEdited, noteStaleFills, renderDock, renderSite, renderSteps, scheduleLayout, scrollBehavior } from './coordinator.js';
import { refreshAnswers } from './fill.js';
import { applyCheckChoice, claimsTextEdited, ntlAnswerEdited, ntlCargoEdited, ntlPrimaryEdited, renderAiSettings, reviewClaimsBox, reviewDriverGender } from './assistant.js';
import { openDetails, openPdf, pdfAvailable, pdfPageSaid } from './pdf-view.js';
import { tabStep } from './scope.js';
import { flushSync } from 'react-dom';
import { CHECKS } from './messages.js';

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
    state.detailsRevealed = new Set();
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
  $('initials-view').hidden = !state.initialsAsk;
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

// Settings closed by Done, Escape or its button: focus on its button (showScreen).
function closeSettings() {
  state.settingsOpen = false;
  showScreen();
  $('settings-btn').focus();
}

// Settings, at `focusId` when given (a setup reminder's field, the assistant's switch, its key).
function openSettings(focusId = null) {
  state.settingsOpen = true;
  showScreen();
  if (!focusId) { $('view').scrollTop = 0; return; }
  // The fold that holds the box is opened first (Home's setup checklist asks for ai-on, in the AI
  // fold, which the agent may have closed).
  if ($('advanced').contains($(focusId))) $('advanced').open = true;
  if ($('assistant').contains($(focusId))) $('assistant').open = true;
  if (focusId === 'ai-openai-key') openKeyForm(true);
  else $(focusId).focus();
  $(focusId).scrollIntoView({ block: 'center', behavior: scrollBehavior() });
}

// The assistant's key in Settings: Add key (or Change) opens the box with the saved key in it, as
// dots, so clearing it and saving removes it; Save or Cancel closes it. The box is drawn open (its
// button says Cancel: settings-view.jsx) before the key is put in it; the key is only ever in the box.
async function openKeyForm(open) {
  flushSync(() => { state.keyFormOpen = open; });
  if (!open) { await renderAiSettings(); return; }
  $('ai-openai-key').value = (await usage.settings()).lunaKey || '';
  $('ai-openai-key').focus();
}

// The step buttons: the quote's view, step 1's checks ('check') or the page's answers ('page').
function setView(view) {
  state.view = view;
  state.pastKey = null;
  showScreen();
  renderSteps();
  $('view').scrollTop = 0;
}

function setChecksAll(all) {
  state.checksAll = !!all;
}

function setAllAnswers(all) {
  state.allAnswers = !!all;
  state.allAnswersFor = all ? state.reportFor : null;
}

// "Decide later and fill" / "Check the rest later": switches to the page view without starting a
// fill on its own; when keyboard focus was inside the panel, moves focus to the dock's enabled
// primary button instead of leaving it on #screen-title.
function decideLater() {
  const hadFocus = document.hasFocus() && !!document.activeElement && document.activeElement !== document.body;
  flushSync(() => setView('page'));
  if (!hadFocus) return;
  const dock = $('dock');
  if (!dock || dock.hidden) return;
  dock.querySelector('.dock-body > button.primary:not([hidden]):not(:disabled)')?.focus();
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

// The feed's tabs: Needs ('needs'), Worth a look ('worth'), or All ('all'), whose answers are read
// back from the page when inspecting filled answers (refreshAnswers).
function setFilter(filter) {
  state.filter = filter;
  renderSteps();
  if (filter === 'worth' || filter === 'all' || filter === 'done') refreshAnswers();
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
  const revealed = state.detailsRevealed ??= new Set();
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
    const allEmpty = empty === fields;
    const showSection = revealed.has(section.id);
    if (!showSection) hidden += empty;
    if (filtering) {
      // A row the filter keeps shows though the intake leaves it blank; an item's title stays with its rows.
      const titleHit = section.title.toLowerCase().includes(query);
      const kept = rows.filter((row) => !row.path || ((!editedOnly || row.edited) && (!query || titleHit || row.label.toLowerCase().includes(query))))
        .map((row) => (row.path ? { ...row, empty: false } : row))
        .filter((row, n, all) => row.path || (all[n + 1] && all[n + 1].path));
      if (kept.some((row) => row.path)) sections.push({ id: section.id, title: section.title, open: true, allEmpty: false, flags: flags.length, hiddenSaid: null, rows: kept });
      continue;
    }
    const hideEmpty = !state.showEmpty && !showSection;
    const open = !state.detailsClosed.has(section.id) && !(allEmpty && hideEmpty);
    sections.push({ id: section.id, title: section.title, open, allEmpty, revealed: showSection, flags: flags.length,
      hiddenSaid: empty && hideEmpty ? (allEmpty ? 'not on form' : `${empty} empty`) : null, rows });
  }
  if (query) {
    const rank = (text) => {
      const label = text.toLowerCase();
      if (label === query) return 0;
      if (label.split(/\W+/).includes(query)) return 1;
      return label.startsWith(query) ? 2 : label.includes(query) ? 3 : 4;
    };
    const best = (section) => Math.min(rank(section.title), ...section.rows.filter((r) => r.path).map((r) => rank(r.label)));
    sections.sort((a, b) => best(a) - best(b));
  }
  state.details = {
    sections,
    showEmpty: state.showEmpty,
    toggle: filtering || (!hidden && !state.showEmpty) ? null : state.showEmpty ? 'Hide empty fields' : `Show ${hidden} empty field${hidden === 1 ? '' : 's'}`,
    fold: (id, open) => {
      if (filtering) return;
      const blank = !state.showEmpty && sections.some((s) => s.id === id && s.allEmpty);
      if (!open && blank && !revealed.has(id)) return;
      if (open) state.detailsClosed.delete(id); else state.detailsClosed.add(id);
      // Keep the other blanks visible after the first edit, until the agent folds the section.
      if (open) {
        if (!blank || revealed.has(id)) return;
        revealed.add(id);
      } else if (!revealed.delete(id)) return;
      renderSections();
    },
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
  state.detailsRevealed?.clear();
  flushSync(renderSections);
  $('details-empty').focus();
}

// An intake field's box as data: its `id` in client details, the `control` ('select', 'textarea' or
// 'input'), the `value` it shows, a select's `options` ([value, text]), and whether the intake leaves
// it `blank`. In client details (fieldRow, details-view.jsx) and on a check card (checks-view.jsx).
function fieldSaid(path, kind) {
  const value = get(state.intake.record, path);
  const said = { id: `f-${path.replace(/[^\w]/g, '_')}`, value: value == null ? '' : String(value), blank: value == null };
  if (kind === 'bool') return { ...said, control: 'select', options: [['', '—'], ['true', 'Yes'], ['false', 'No']] };
  if (kind === 'textarea') return { ...said, control: 'textarea' };
  if (kind === 'state' || fieldInfo(path, state.intake?.record).options) {
    // The intake form's dropdown, its options in client details too. Its boxes also take typed
    // text, so a value off the list stays, as written, among the options.
    const options = kind === 'state' ? Object.keys(STATES) : fieldInfo(path, state.intake?.record).options;
    const shown = value == null ? null : String(value);
    return { ...said, control: 'select', options: [['', '—'],
      ...(shown != null && !options.includes(shown) ? [[shown, shown]] : []),
      ...options.map((o) => [o, o])] };
  }
  return { ...said, control: 'input', maxLength: kind === 'state' ? 2 : 200 };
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

// "Show in client details": the drawer opens at the field, which is focused and flashed. A field
// hidden as empty, or in a folded section, is brought out first.
function jumpTo(path) {
  flushSync(openDetails);
  const info = fieldInfo(path, state.intake?.record);
  const sectionId = info.section?.id ?? sectionsOf(state.intake?.record).find((s) => s.id === path || s.list === path)?.id;
  let section = $('sections').querySelector(`.section[data-id="${sectionId}"]`);
  if (!section) return;
  let row = $('sections').querySelector(`.field[data-path="${CSS.escape(path)}"]`) ?? section;
  if (!state.showEmpty && row.classList.contains('empty') && !row.classList.contains('flagged')) {
    state.showEmpty = true;
    flushSync(renderSections);
    section = $('sections').querySelector(`.section[data-id="${sectionId}"]`);
    row = $('sections').querySelector(`.field[data-path="${CSS.escape(path)}"]`) ?? section;
  }
  if (section instanceof HTMLDetailsElement) section.open = true;
  row.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
  if (row.classList.contains('field')) {
    row.classList.add('pulse');
    row.querySelector('input, select, textarea')?.focus({ preventScroll: true });
    setTimeout(() => row.classList.remove('pulse'), 1500);
  }
}

// The intake lists the page in front is about one of, or adds the next of: Progressive's vehicle
// and trailer pages and their list, Add Driver and the driver list; GEICO's Vehicles (vehicles and
// trailers) and Drivers & Incidents steps. None elsewhere: a business page isn't about a driver,
// and AmWINS shows every driver and every vehicle on one page.
function unitListsHere(carrier = state.tab?.carrier, page = pageOf(state.tab?.url), step = tabStep(carrier)) {
  if (!carrier) return [];
  const lists = new Set();
  if (carrier.vehiclePages?.includes(page) || carrier.vehicleList === page || (step && carrier.vehicleSteps?.includes(step))) lists.add('vehicles');
  if (carrier.trailerPages?.includes(page) || carrier.trailerList === page || (step && carrier.vehicleSteps?.includes(step))) lists.add('trailers');
  if (carrier.driverPage === page || carrier.driverList === page || (step && carrier.driverSteps?.includes(step))) lists.add('drivers');
  return [...lists];
}

// Which driver / vehicle / trailer the page is about (only when the intake has several, and only
// on a page about one of them: unitListsHere), as a compact choice each at the top of the page view.
// Said as data (state.pickers: the list, what it is, each one's name, the one picked); checks-view.jsx
// draws them.
function renderPickers() {
  if (!state.intake) return;
  const { record } = state.intake;
  const here = unitListsHere();
  /** @type {['drivers' | 'vehicles' | 'trailers', string, (it: any) => string][]} */
  const specs = [
    ['drivers', 'Driver', (d) => [d.first, d.last].filter(Boolean).join(' ')],
    ['vehicles', 'Vehicle', (v) => [v.year, v.make, v.model].filter(Boolean).join(' ')],
    ['trailers', 'Trailer', (t) => [t.year, t.make, t.type].filter(Boolean).join(' ')],
  ];
  const pickers = specs
    .filter(([list]) => here.includes(list) && (record[list] ?? []).length > 1)
    .map(([list, what, describe]) => ({ list, what, names: record[list].map((it, i) => `${i + 1}. ${describe(it) || what}`), active: state.active[list] ?? null }));
  // Said again only when what it shows changes.
  if (JSON.stringify(pickers) !== JSON.stringify(state.pickers ?? [])) state.pickers = pickers;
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

// The unit forms on screen as the agent discarded their changes (GEICO's "Yes, Discard Changes"; the
// recorder sends the forms with the click): a form's unit was never saved from it, so it no longer
// holds that unit (unitForms). The next blank form is filled for it, and the list's "+" adds it, unless
// the list already shows it (W44-05, PA 2026-10-26: the van's discarded form kept the van bound, so the
// next blank form was filled as the box truck and the van was never added). Its other marks stay: a
// unit a list showed while bound is still on the quote.
function releaseDiscardedForms(forms) {
  let released = false;
  for (const { list, id } of forms) {
    if (!id || !Object.hasOwn(state.unitForms?.[list] ?? {}, id)) continue;
    delete state.unitForms[list][id];
    released = true;
  }
  if (released) persistUnitForms(state.tab?.id, state.unitForms);
}

// Picking vehicle (driver, trailer) `index` in the panel: the forms bound to it (unitForms) are
// let go, so the form on the page now can be filled for it (pagekit holds a form while the active
// unit was filled on another one). Other units' forms stay theirs, the one on the page too: picking
// the next vehicle before saving this one must not type the next vehicle into it. (The kit binds
// only a form it answered something on, so the owner's Add Driver, which GEICO already lists and
// the kit leaves empty, never holds the next driver back.)
function releaseUnitForms(list, index) {
  const forms = state.unitForms?.[list];
  if (!forms) return;
  const gone = Object.keys(forms).filter((id) => forms[id] === index);
  for (const id of gone) delete forms[id];
  if (gone.length) persistUnitForms(state.tab?.id, state.unitForms);
}

export { agentEdit, checkShown, closeSettings, decideLater, firstView, jumpTo, openKeyForm, openSettings, pickUnit, releaseDiscardedForms, render, renderPickers, renderSections, renderWarnings, setAllAnswers, setChecksAll, setFilter, setView, showEmpty, showScreen, toggleDone };
