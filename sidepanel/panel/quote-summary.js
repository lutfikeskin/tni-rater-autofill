// @ts-check
// The quote summary (audit 2026-11-07, UX-05): every answer of the quote in one place, per carrier
// and page, with where it came from, then what the agent overrode, what the AI decided and what was
// marked done without an answer. Read from the pages' reports (state.reports: their row records,
// report-rows.js) and the intake, as they are when it is opened; it reads nothing from, and changes
// nothing on, a carrier page. `summaryHtml` writes it as one HTML file, which Save summary puts in
// Downloads. No DOM but the download.
// One part of the panel; sidepanel.js wires the parts together.
import { fieldInfo } from '../../src/product-parts.js';
import { STATES } from '../../src/util.js';
import { get } from '../../src/shared/record-paths.js';
import * as usage from '../usage-log.js';
import { $, state } from './core.js';
import { showScreen } from './record.js';
import { reportTitle } from './report-model.js';
import { rowHead } from './report-rows.js';
import { flushSync } from 'react-dom';

/** @import { QuoteSummary, QuoteSummaryRow } from '../../types.js' */

// Where a summary row's answer came from, as the summary says it: the report's own tags (fill.js
// answerSource), and what happened to an item left for the agent.
const SOURCES = {
  intake: 'Intake',
  derived: 'Worked out',
  standard: 'TNI standard',
  own: 'Your default',
  edited: 'Your edit',
  ai: 'AI',
  you: 'You',
  page: 'On the page',
  clicked: 'Clicked',
  changed: 'Changed on the page',
  marked: 'Marked done',
  pending: 'AI picked, not approved',
  open: 'Left for you',
};

// The order the sources are counted in on a page's line (most of a quote first).
const SOURCE_ORDER = Object.keys(SOURCES);

// An answer as the summary writes it; an intake field the agent emptied is "Blank", not "—" (missing).
const blank = (v) => v == null || v === '';
const said = (v) => (v === true ? 'Yes' : v === false ? 'No' : v == null || v === '' ? '—' : String(v));

/**
 * One row of a page's report (report-rows.js answerRecord or needRecord) as the summary lists it, or
 * null for one that holds nothing now (a question gone from the page).
 * @param {any} rec
 * @returns {QuoteSummaryRow | null}
 */
function summaryRow(rec) {
  if (rec.gone) return null;
  const head = rowHead(rec, rec.source?.tag ?? null);
  if (rec.type === 'answer') {
    const source = rec.kind === 'page' && rec.standard ? 'standard' : rec.kind === 'yours' ? 'you' : rec.kind;
    return { label: String(rec.label ?? ''), value: said(head.value), source, sourceSaid: SOURCES[source] ?? String(source),
      note: rec.changed ? String(rec.changed) : null };
  }
  const why = rec.x?.why ? String(rec.x.why) : null;
  const label = String(rec.label ?? '');
  if (rec.settled === 'marked') return { label, value: 'Marked done', source: 'marked', sourceSaid: SOURCES.marked, note: why };
  if (rec.settled === 'ai') {
    const mine = head.tag?.kind === 'you';
    return { label, value: said(head.value), source: mine ? 'you' : 'ai', sourceSaid: mine ? SOURCES.you : head.tag?.text ?? SOURCES.ai, note: why };
  }
  if (rec.settled) return { label, value: said(head.value), source: 'you', sourceSaid: head.tag?.title ?? SOURCES.you, note: why };
  if (rec.pending) return { label, value: said(head.value), source: 'pending', sourceSaid: SOURCES.pending, note: why };
  const rejected = rec.ai?.rejected ? 'The AI’s answer was rejected.' : null;
  return { label, value: rec.wait ?? 'Left for you', source: 'open', sourceSaid: SOURCES.open, note: [why, rejected].filter(Boolean).join(' ') || null };
}

// An intake field as the summary names it: its label, with which driver, vehicle or trailer
// ("Driver 2: Date of birth"), by the record's product's own labels.
function fieldSaid(path, record) {
  const unit = /^(drivers|vehicles|trailers)\[(\d+)\]/.exec(path);
  const label = fieldInfo(path, record)?.label ?? path;
  return unit ? `${{ drivers: 'Driver', vehicles: 'Vehicle', trailers: 'Trailer' }[unit[1]]} ${Number(unit[2]) + 1}: ${label}` : label;
}

// What a page's report says instead of answers, or above them: its fill halted, the agent stopped
// it, it found nothing to fill.
function pageSaid(entry) {
  if (entry.error) return String(entry.error);
  if (entry.stopped) return 'You stopped the fill. What went in stays.';
  if (entry.halted) return 'The fill stopped short on this page.';
  return entry.notice ? String(entry.notice) : null;
}

/**
 * The quote's summary, from the reports of the tabs still open and the intake. `quoteStates`: the
 * tabs' quote states (coordinator.js stateIssue), for the ones the agent said were right.
 * @param {{ reports?: Map<string, any>, intake?: any, quoteStates?: Map<number, any>, intakeId?: string | null, at?: Date, version?: string }} from
 * @returns {QuoteSummary}
 */
function quoteSummary({ reports = new Map(), intake = null, quoteStates = new Map(), intakeId = null, at = new Date(), version = '' } = {}) {
  const record = intake?.record ?? {};
  const g = record.garaging ?? {};
  /** @type {QuoteSummary['carriers']} */
  const carriers = [];
  // One group per tab, in the order its first page was filled; a carrier's second tab is named so.
  for (const entry of reports.values()) {
    if (!entry?.carrier) continue;
    let group = carriers.find((c) => c.tabId === entry.tabId);
    if (!group) {
      const nth = carriers.filter((c) => c.id === entry.carrier.id).length + 1;
      group = { id: String(entry.carrier.id), name: `${entry.carrier.name}${nth > 1 ? ` (tab ${nth})` : ''}`, tabId: entry.tabId, practice: !!entry.carrier.practice, pages: [] };
      carriers.push(group);
    }
    const rows = (entry.list ?? []).map(summaryRow).filter(Boolean);
    /** @type {Record<string, number>} */
    const counts = {};
    for (const r of rows) counts[r.source] = (counts[r.source] ?? 0) + 1;
    group.pages.push({ title: reportTitle(entry) || String(entry.page ?? 'Page'), at: new Date(entry.at ?? at).toISOString(), said: pageSaid(entry),
      counts: SOURCE_ORDER.filter((k) => counts[k]).map((k) => ({ source: k, sourceSaid: SOURCES[k], n: counts[k] })), rows });
  }
  const placed = carriers.flatMap((c) => c.pages.flatMap((p) => p.rows.map((r) => ({ ...r, carrier: c.name, page: p.title }))));
  // The agent's corrections to the intake, what they answered or changed on a page, their own
  // defaults, and a quote state they kept though the intake says another.
  const edits = (intake?.agentEdited ?? []).map((path) => ({ kind: 'edit', carrier: null, page: null, label: fieldSaid(path, intake?.record),
    value: blank(get(record, path)) ? 'Blank' : said(get(record, path)), said: 'Corrected in the panel' }));
  const states = [...quoteStates].filter(([, p]) => p?.dismissed && p.dismissed === `${intakeId}|${p.code}`).map(([tabId, p]) => ({ kind: 'state',
    carrier: carriers.find((c) => c.tabId === tabId)?.name ?? p.carrier ?? null, page: null,
    label: 'Quote state', value: STATES[p.code] ?? String(p.code), said: `Kept, though the intake says ${STATES[g.state] ?? g.state ?? 'another state'}` }));
  const onPages = placed.filter((r) => ['you', 'changed', 'own', 'edited'].includes(r.source))
    .map((r) => ({ kind: r.source, carrier: r.carrier, page: r.page, label: r.label, value: r.value, said: r.sourceSaid }));
  return {
    client: { name: record.applicant?.name || record.applicant?.owner1 || 'Unnamed business', fileName: intake?.fileName ?? null, state: STATES[g.state] ?? g.state ?? null },
    at: at.toISOString(),
    version,
    carriers,
    overrides: [...edits, ...states, ...onPages],
    ai: placed.filter((r) => r.source === 'ai' || r.source === 'pending' || /AI’s answer was rejected/.test(r.note ?? '')),
    marked: placed.filter((r) => r.source === 'marked'),
    open: placed.filter((r) => r.source === 'open').length,
    answers: placed.filter((r) => !['open', 'marked', 'pending'].includes(r.source)).length,
  };
}

// Text in HTML.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The summary as one HTML file, styles inline, no scripts: what Save summary saves.
 * @param {QuoteSummary} s
 */
function summaryHtml(s) {
  const when = new Date(s.at).toLocaleString();
  const list = (title, rows, line) => (rows.length ? `<h2>${esc(title)} (${rows.length})</h2><ul>${rows.map((r) => `<li>${line(r)}</li>`).join('')}</ul>` : '');
  const where = (r) => r.kind === 'edit' ? 'Intake edit' : [r.carrier, r.page].filter(Boolean).map(esc).join(' · ');
  const jumps = s.overrides.length ? ['<a href="#overrides">Your overrides</a>'] : [];
  const pages = s.carriers.map((c, ci) => `<h2>${esc(c.name)}${c.practice ? ' (practice page)' : ''}</h2>${c.pages.map((p, pi) => {
    const id = `page-${ci}-${pi}`;
    jumps.push(`<a href="#${id}">${esc(c.name)} · ${esc(p.title)}</a>`);
    return `<section id="${id}">
<h3>${esc(p.title)}</h3>
${p.said ? `<p class="said">${esc(p.said)}</p>` : ''}
${p.counts.length ? `<p class="counts">${p.counts.map((k) => `${esc(k.sourceSaid)}: ${k.n}`).join(' · ')}</p>` : ''}
${p.rows.length ? `<table><thead><tr><th>Question</th><th>Answer</th><th>Source</th></tr></thead><tbody>${p.rows.map((r, i) => {
    const item = `${id}-${i}`;
    if (['pending', 'open'].includes(r.source)) jumps.push(`<a href="#${item}">Needs attention · ${esc(c.name)} · ${esc(p.title)} · ${esc(r.label)}</a>`);
    return `<tr id="${item}" class="${esc(r.source)}"><td>${esc(r.label)}</td><td>${esc(r.value)}${r.note ? `<div class="note">${esc(r.note)}</div>` : ''}</td><td>${esc(r.sourceSaid)}</td></tr>`;
  }).join('')}</tbody></table>` : ''}<a href="#index">Back to index</a></section>`;
  }).join('')}`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Quote summary: ${esc(s.client.name)}</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;color:#1d2731;background:#fff;margin:24px auto;max-width:960px;padding:0 16px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px;border-bottom:1px solid #d5dbe0;padding-bottom:4px}h3{font-size:15px;margin:18px 0 4px}
.meta,.counts,.said,.note{color:#4f5b66;font-size:13px}.said{color:#8a4b00}
table{border-collapse:collapse;width:100%;margin:6px 0}th,td{text-align:left;vertical-align:top;padding:5px 8px;border-bottom:1px solid #e6eaee}th{font-size:12px;color:#4f5b66}
tr.open td,tr.pending td{background:#fff6e5}tr.ai td:last-child{color:#5b3fb5}tr.you td:last-child,tr.edited td:last-child,tr.changed td:last-child{color:#0b5cad}
body{overflow-wrap:anywhere}nav{display:grid;gap:6px}a{color:#005aa9}:target{outline:2px solid #005aa9}
@media(max-width:600px){table,tbody,tr,td{display:block}thead{position:absolute;clip-path:inset(100%)}td{border:0;padding:3px}tr{border-top:1px solid #d5dbe0;padding:5px 0}td:first-child{font-weight:600}td:last-child{color:#4f5b66;font-size:13px}}
</style></head><body>
<h1>Quote summary: ${esc(s.client.name)}</h1>
<p class="meta">${[s.client.state, s.client.fileName, `Saved ${when}`, s.version ? `Rater Autofill ${s.version}` : null].filter(Boolean).map(esc).join(' · ')}</p>
<p class="meta">${s.answers} answer${s.answers === 1 ? '' : 's'} in · ${s.open} left for the agent · ${s.marked.length} marked done without an answer.</p>
<p class="meta">This summary is read from the extension's side panel as it was when saved: what the extension filled and what was left for the agent. It is not a record of what was done on the carrier's site afterwards. The extension never submits, binds or purchases.</p>
<nav id="index" aria-label="Summary index">${jumps.join('')}</nav>
<div id="overrides">${list('Your overrides' , s.overrides, (r) => `${where(r) ? `${where(r)}: ` : ''}<b>${esc(r.label)}</b>: ${esc(r.value)} <span class="note">(${esc(r.said)})</span>`)}
</div>
${list('AI decisions', s.ai, (r) => `${where(r)}: <b>${esc(r.label)}</b>: ${esc(r.value)} <span class="note">(${esc(r.sourceSaid)}${r.note ? `. ${esc(r.note)}` : ''})</span>`)}
${list('Marked done without an answer', s.marked, (r) => `${where(r)}: <b>${esc(r.label)}</b>${r.note ? ` <span class="note">(${esc(r.note)})</span>` : ''}`)}
${pages || '<p>No page of this quote has been filled yet.</p>'}
</body></html>
`;
}

// A file name for the summary: the client's name, then the day and time it was saved.
function summaryFileName(s) {
  const slug = String(s.client.name ?? '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40) || 'client';
  return `quote-summary-${slug}-${s.at.slice(0, 16).replace(/[T:]/g, '-')}.html`;
}

// Save summary: the HTML file in Downloads (as captures and recordings are saved). Returns its name.
function downloadSummary(s) {
  const name = summaryFileName(s);
  const url = URL.createObjectURL(new Blob([summaryHtml(s)], { type: 'text/html' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

// The summary as the panel has it now: the reports of the tabs still open, the intake and its
// corrections, the quote states the agent kept.
function summaryNow() {
  return quoteSummary({ reports: state.reports, intake: state.intake, quoteStates: state.quoteStates, intakeId: usage.currentSession()?.intakeId ?? null,
    version: usage.build().version });
}

// Quote summary, from the finished dock: the sheet over the panel, made from
// what the panel holds as it opens. Focus goes into it and back where it was when it closes.
function openSummary() {
  // Not while the intake is being replaced or reset: the reports may still be the last client's.
  if (!state.intake || state.resetting) return;
  if (!state.summary) state.summaryReturn = document.activeElement;
  flushSync(() => {
    state.detailsOpen = false;
    state.summary = { summary: summaryNow(), saved: null };
  });
  showScreen();
  $('summary-close')?.focus();
}
function closeSummary() {
  if (!state.summary) return;
  state.summary = null;
  showScreen();
  const back = state.summaryReturn;
  state.summaryReturn = null;
  // The dock reuses its secondary button for other actions, including Fill again.
  const opener = back?.matches('#dock-summary, #dock-alt[data-go="summary"]') ? back : null;
  const usable = (el) => !!el?.isConnected && !el.hidden && !el.disabled && el.offsetParent !== null;
  [opener, $('client-card'), $('settings-btn')].find(usable)?.focus();
}

// The summary as TNI's collection server keeps it (quote_summary, server/index.mjs SUMMARY_SHAPE):
// practice pages left out (nothing from them is logged), no tab ids, each text cut to the length
// the server takes. Null when nothing of a quote is left to send.
/** @param {QuoteSummary} s */
function summaryEvent(s) {
  const cut = (v, max) => (v == null ? v : String(v).slice(0, max));
  const practice = new Set(s.carriers.filter((c) => c.practice).map((c) => c.name));
  const row = (r) => ({ label: cut(r.label, 300), value: cut(r.value, 500), source: cut(r.source, 20), sourceSaid: cut(r.sourceSaid, 80), note: cut(r.note, 500),
    ...(r.carrier !== undefined ? { carrier: cut(r.carrier, 80) } : {}), ...(r.page !== undefined ? { page: cut(r.page, 200) } : {}) });
  const real = (r) => !practice.has(r.carrier);
  const carriers = s.carriers.filter((c) => !c.practice).slice(0, 20).map((c) => ({ id: cut(c.id, 20), name: cut(c.name, 80), practice: false,
    pages: c.pages.slice(0, 200).map((pg) => ({ title: cut(pg.title, 200), at: pg.at, said: cut(pg.said, 500),
      counts: pg.counts.map((k) => ({ source: k.source, sourceSaid: cut(k.sourceSaid, 80), n: k.n })), rows: pg.rows.slice(0, 500).map(row) })) }));
  if (!carriers.length) return null;
  const rows = carriers.flatMap((c) => c.pages.flatMap((pg) => pg.rows));
  return {
    client: { name: cut(s.client.name, 200), fileName: cut(s.client.fileName, 200), state: cut(s.client.state, 40) }, at: s.at, version: cut(s.version, 20), carriers,
    overrides: s.overrides.filter(real).slice(0, 2000).map((o) => ({ kind: cut(o.kind, 20), carrier: cut(o.carrier, 80), page: cut(o.page, 200), label: cut(o.label, 300), value: cut(o.value, 500), said: cut(o.said, 200) })),
    ai: s.ai.filter(real).slice(0, 2000).map(row), marked: s.marked.filter(real).slice(0, 2000).map(row),
    open: rows.filter((r) => r.source === 'open').length, answers: rows.filter((r) => !['open', 'marked', 'pending'].includes(r.source)).length,
  };
}

// Save summary: the summary shown, as an HTML file in Downloads, and attached to this quote's usage
// session on TNI's collection server (quote_summary; the maintainer, 2026-11-07), sent with the
// rest of the usage log. Practice pages only: not sent, as nothing from them is.
function saveSummary() {
  const open = state.summary;
  if (!open || state.resetting) return;
  let said;
  try {
    const name = downloadSummary(open.summary);
    said = `Saved ${name} to Downloads. It holds the client’s answers: keep it as you keep their file.`;
  } catch (e) {
    said = `Couldn’t save the summary: ${e?.message ?? e}.`;
  }
  const summary = summaryEvent(open.summary);
  if (!summary) { state.summary = { summary: open.summary, saved: said }; return; }
  const id = crypto.randomUUID();
  const saved = { summary: open.summary, saved: `${said} Preparing the TNI copy…` };
  state.summary = saved;
  return usage.log({ id, type: 'quote_summary', summary }).then(() => {
    if (state.summary !== saved) return;
    state.summary = { ...saved, receipt: { id, file: said } };
    return refreshSummaryReceipt();
  }).catch(() => {
    if (state.summary === saved) state.summary = { ...saved, saved: `${said} TNI delivery unconfirmed.` };
  });
}

// Match a receipt to this save only. A subsequent upload can include unrelated events.
async function refreshSummaryReceipt() {
  const open = state.summary;
  if (!open?.receipt) return;
  const { id, file } = open.receipt;
  const fate = await usage.eventFate(id).catch(() => /** @type {const} */ ('unknown'));
  if (state.summary !== open) return;
  const receipt = {
    queued: 'TNI copy queued for upload.',
    sent: 'TNI received the copy.',
    refused: 'TNI could not accept the copy.',
    unknown: 'TNI delivery unconfirmed.',
  };
  state.summary = { summary: open.summary, saved: `${file} ${receipt[fate]}`,
    ...(fate === 'queued' ? { receipt: open.receipt } : {}) };
}

export { SOURCES, refreshSummaryReceipt, closeSummary, summaryNow, openSummary, saveSummary, summaryEvent, downloadSummary, quoteSummary, summaryFileName, summaryHtml, summaryRow };
