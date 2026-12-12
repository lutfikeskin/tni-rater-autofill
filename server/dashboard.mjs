// The maintainer's live usage page (GET /dashboard on the usage server, server/index.mjs): the
// last 24 hours, 7 and 30 days of the events this server stored, in plain server-rendered HTML
// that reloads itself every minute. Behind RATER_DASHBOARD_TOKEN (HTTP Basic, any user name, the
// token as the password); without it the page is off (docs/hosting.md).
//
// The dashboard and offline review share session membership rules. A period
// uses receipt time. A page filled twenty times counts once per quote. Test
// runs are left out unless the page is asked for them (?tests=1).
// The events are already redacted by the extension and cleaned by the server: the page shows
// what they hold (initials, state, business class, redacted labels and reports), nothing more.

import { WINDOWS } from './service/stats.mjs';
import { DAY } from './service/reader.mjs';

export { quoteSessions } from './service/sessions.mjs';
export { aiSummary } from './service/ai-summary.mjs';
export { eventReader } from './service/reader.mjs';
export { WINDOWS, prepare, summarize, testIntakesFrom, testSessions } from './service/stats.mjs';
export const MIN_DASHBOARD_TOKEN = 16;

// --- The page ------------------------------------------------------------------------------------
// Plain HTML and CSS: the server's policy allows no script, so hovering a bar shows its `title`.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const exact = (iso) => (iso ? `${String(iso).slice(0, 16).replace('T', ' ')} UTC` : '');
const fmt = (n) => Number(n ?? 0).toLocaleString('en-US');
const CARRIERS = { progressive: 'Progressive', geico: 'GEICO', amwins: 'AmWINS', 'geico-pa': 'GEICO Personal Auto', 'progressive-pa': 'Progressive Personal Auto' };
const carrierName = (c) => CARRIERS[c] ?? c ?? '';
const PERIOD_NAMES = { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days' };
const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
// "5 min ago", with the exact time on hover.
function ago(iso, now) {
  if (!iso) return '<span class="muted">—</span>';
  const mins = Math.max(0, Math.round((Date.parse(now) - Date.parse(iso)) / 60000));
  const text = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 48 * 60 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
  return `<time title="${esc(exact(iso))}">${text}</time>`;
}
const testTag = (x) => (x.test ? ' <span class="tag warn" title="A test run, shown because test runs are included">test</span>' : '');
const badge = (agent) => `<span class="who" title="Agent">${esc(agent ?? '?')}</span>`;
const where = (x) => esc([carrierName(x.carrier), x.page].filter(Boolean).join(' › '));
// A bar as long as its share of the largest value, with the number beside it.
const bar = (n, max, title) => `<span class="barred"><span class="bar" title="${esc(title)}"><span style="width:${max ? Math.max(2, Math.round((n / max) * 100)) : 0}%"></span></span><b class="num">${fmt(n)}</b></span>`;
const empty = (text) => `<p class="empty">${text}</p>`;

// The figures, with what each means in plain words.
/** @type {[string, string, string][]} */
const TILES = [
  ['pagesFilled', 'Pages filled', 'Carrier pages the extension filled at least one answer on (once per quote).'],
  ['answersFilled', 'Answers filled', 'Questions the extension answered from the intake or TNI\'s standards (once per quote).'],
  ['corrected', 'Answers agents changed', 'Answers the extension filled that the agent then set to something else or cleared.'],
  ['byHand', 'Answered by hand', 'Questions the agent answered where the extension left them blank.'],
  ['reformatted', 'Only reformatted', 'Filled answers the agent retyped in another format, same value.'],
];

function renderChart(s) {
  // Lit: every day the rolling period reaches (the last 24 hours reach into yesterday).
  const firstDay = new Date(Date.parse(s.now) - WINDOWS[s.window] * DAY).toISOString().slice(0, 10);
  const busiest = Math.max(0, ...s.daily.map((d) => d.quotes));
  const max = Math.max(1, busiest);
  const bars = s.daily.map((d) => {
    const inPeriod = d.day >= firstDay;
    return `<span class="col${inPeriod ? ' on' : ''}" title="${esc(d.day)}: ${plural(d.quotes, 'quote')}"><span style="height:${d.quotes ? Math.max(4, Math.round((d.quotes / max) * 100)) : 0}%"></span></span>`;
  }).join('');
  return `<div class="chart"><div class="chart-head"><span>Quotes started per day, last 30 days</span><span class="muted">busiest day: ${plural(busiest, 'quote')}</span></div>
<div class="cols" role="img" aria-label="Quotes started per day over the last 30 days">${bars}</div>
<div class="chart-foot"><span>${esc(s.daily[0]?.day ?? '')}</span><span>highlighted: days in the ${PERIOD_NAMES[s.window].toLowerCase()}</span><span>today</span></div></div>`;
}

function renderPeople(rows, now) {
  if (!rows.length) return empty('No agent activity in this period.');
  const maxQ = Math.max(...rows.map((r) => r.quotes));
  return `<div class="scroll"><table><thead><tr><th>Agent</th><th class="w">Quotes started</th><th class="r">Answers filled</th><th class="r">Changed by agent</th><th class="r">By hand</th><th class="r">Problem reports</th><th>Last active</th></tr></thead><tbody>
${rows.map((r) => `<tr><td>${badge(r.key)}</td><td class="w">${bar(r.quotes, maxQ, `${r.key}: ${plural(r.quotes, 'quote')}`)}</td><td class="r">${fmt(r.answersFilled)}</td><td class="r">${fmt(r.corrected)}</td><td class="r">${fmt(r.byHand)}</td><td class="r">${r.problems ? `<span class="bad">${fmt(r.problems)}</span>` : '0'}</td><td>${ago(r.last, now)}</td></tr>`).join('\n')}
</tbody></table></div>`;
}

const ENGINE_NAMES = { luna: 'Luna', decisions: 'OpenAI Decisions' };
const pct = (n, of) => (of ? `${Math.round((n / of) * 100)}%` : '–');

function renderAi(ai) {
  const rows = ai.engines.filter((r) => r.reviews || r.putIn || r.keptOff || r.groups);
  if (!rows.length) return empty('No AI page reviews in this period.');
  const cell = (n, of, title) => `<td class="r" title="${esc(title)}">${fmt(n)}${of != null ? ` <span class="muted small">${pct(n, of)}</span>` : ''}</td>`;
  const table = `<div class="scroll"><table><thead><tr><th>Model</th><th class="r" title="Page reviews">Reviews</th><th class="r">Failed</th><th class="r" title="Questions asked in reviews that answered">Asked</th><th class="r">Suggested</th><th class="r" title="Answers the agent used or approved, or that went in automatically">Put in</th><th class="r" title="Answers put in that the agent changed later">Changed</th><th class="r" title="Answers the agent turned down">Kept off</th><th class="r" title="Groups logged with what the model saw, for evaluation">Logged</th><th class="r" title="Logged picks that match the answer the quote kept">Right</th></tr></thead><tbody>
${rows.map((r) => `<tr><td class="nowrap"><b>${esc(ENGINE_NAMES[r.engine] ?? r.engine)}</b></td>${cell(r.reviews, null, 'Page reviews (ai_suggest)')}<td class="r">${r.failed ? `<span class="bad">${fmt(r.failed)}</span>` : '0'}</td>${cell(r.questions, null, 'Questions sent in reviews that answered')}${cell(r.suggested, r.questions, 'Questions it suggested an answer for')}${cell(r.putIn, null, 'Its answers the agent used or approved, or that went in automatically')}${cell(r.changedAfter, r.putIn, 'Answers put in that the agent changed later on the same question')}${cell(r.keptOff, null, 'Its answers the agent turned down')}${cell(r.groups, null, `Groups logged with what the model saw (ai_context)${r.truncated ? `; ${r.truncated} without their request (too large)` : ''}`)}${cell(r.right, r.scored, 'Picks that reached the agent and match the answer the quote kept, of those whose quote says')}</tr>`).join('\n')}
</tbody></table></div>`;
  const x = ai.crossCheck;
  const agreed = x.agreed.right + x.agreed.wrong;
  const refused = x.refused.right + x.refused.wrong;
  const cross = agreed + refused
    ? `<p class="help after">OpenAI Decisions double-checked ${plural(agreed + refused, 'of Luna’s picks', 'of Luna’s picks')} whose quote says the answer: it agreed with ${fmt(agreed)} (${pct(x.agreed.right, agreed)} of them right) and refused ${fmt(refused)} (${pct(x.refused.right, refused)} of them were right after all).</p>`
    : '';
  return `${table}${cross}`;
}

function renderShare(rows, nameOf, none) {
  if (!rows.length) return empty(none);
  const max = Math.max(...rows.map((r) => r.quotes));
  return `<ul class="share">${rows.map((r) => `<li><span class="name">${esc(nameOf(r.key))}</span>${bar(r.quotes, max, `${nameOf(r.key)}: ${plural(r.quotes, 'quote')}`)}<span class="muted small">${plural(r.answersFilled, 'answer')} filled</span></li>`).join('')}</ul>`;
}

function activityLine(a) {
  const at = a.page ? ` on <b>${where(a)}</b>` : '';
  if (a.kind === 'quote') return `started a quote${a.detail ? ` <span class="muted">· ${esc(a.detail)}</span>` : ''}`;
  if (a.kind === 'intake') return `loaded an intake <span class="muted">· not on a carrier page yet${a.detail ? ` · ${esc(a.detail)}` : ''}</span>`;
  if (a.kind === 'fill') {
    const f = a.fill;
    const extra = [f.failed && `${fmt(f.failed)} failed`, f.leftRequired && `${fmt(f.leftRequired)} required left to the agent`, f.unknown && `${fmt(f.unknown)} unfamiliar`,
      f.advanced && 'went on to the next page', f.pageChanged && 'the carrier may have changed this page'].filter(Boolean);
    return `${f.auto ? 'auto-filled' : 'filled'} ${plural(f.filled, 'answer')}${at}${extra.length ? ` <span class="muted">· ${esc(extra.join(' · '))}</span>` : ''}`;
  }
  if (a.kind === 'error') return `<span class="bad">hit a fill error</span>${at} <span class="muted">· ${esc(a.what.replace(/^Fill error: /, ''))}</span>`;
  return `<span class="bad">reported a problem</span>${at}`;
}

const STYLE = `
:root{color-scheme:light;--bg:#f4f4f2;--card:#fcfcfb;--fg:#0b0b0b;--fg2:#52514e;--muted:#6f6d67;--line:#e4e3df;--accent:#2a78d6;--accent-soft:#b7d3f6;--track:#eceae6;
  --bad:#c42f2e;--bad-bg:#fbe9e8;--warn:#8a5a00;--warn-bg:#fdf0d2}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--bg:#121211;--card:#1a1a19;--fg:#f0efec;--fg2:#c3c2b7;--muted:#9a988f;--line:#2e2d2b;--accent:#3987e5;--accent-soft:#184f95;--track:#262624;
  --bad:#f08a89;--bad-bg:#3a1d1d;--warn:#f0c26a;--warn-bg:#3a2e14}}
:root[data-theme="dark"]{color-scheme:dark;--bg:#121211;--card:#1a1a19;--fg:#f0efec;--fg2:#c3c2b7;--muted:#9a988f;--line:#2e2d2b;--accent:#3987e5;--accent-soft:#184f95;--track:#262624;
  --bad:#f08a89;--bad-bg:#3a1d1d;--warn:#f0c26a;--warn-bg:#3a2e14}
*{box-sizing:border-box}
body{margin:0;padding:24px 16px 48px;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1180px;margin:0 auto}
a{color:var(--accent)}
.muted{color:var(--muted)}.small{font-size:12px}.bad{color:var(--bad);font-weight:600}
header{display:flex;flex-wrap:wrap;gap:12px 24px;align-items:flex-end;justify-content:space-between;margin-bottom:16px}
h1{font-size:22px;margin:0;letter-spacing:-.01em}
.sub{margin:2px 0 0;color:var(--fg2)}
.controls{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.seg{display:inline-flex;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:999px;padding:3px}
.seg a,.seg b{padding:5px 12px;border-radius:999px;text-decoration:none;color:var(--fg2);white-space:nowrap}
.seg a:hover{background:var(--track)}
.seg b{background:var(--accent);color:#fff;font-weight:600}
.pill{display:inline-block;padding:6px 12px;border-radius:999px;border:1px solid var(--line);background:var(--card);text-decoration:none;color:var(--fg2);white-space:nowrap}
.pill:hover{background:var(--track)}
.note{margin:0 0 16px;color:var(--fg2)}
section{margin-top:28px}
h2{font-size:16px;margin:0 0 2px}
.lead{margin:0 0 10px;color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}
.hero{display:grid;grid-template-columns:minmax(220px,1fr) 3fr;gap:12px}
.label{font-weight:600;color:var(--fg2)}
.big .value{font-size:56px;font-weight:650;line-height:1.05;letter-spacing:-.02em;margin:6px 0}
.help{margin:0 0 10px;color:var(--muted);font-size:12.5px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:12px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column}
.tile .value{font-size:32px;font-weight:650;line-height:1.15;margin:4px 0 2px}
.tile .help{flex:1}
.tile.bad{background:var(--bad-bg);border-color:transparent}.tile.bad .label,.tile.bad .value{color:var(--bad)}
.tile.warn{background:var(--warn-bg);border-color:transparent}.tile.warn .label,.tile.warn .value{color:var(--warn)}
.icon{display:inline-grid;place-items:center;width:16px;height:16px;border-radius:50%;color:var(--card);font-size:11px;font-weight:700}
.tile.bad .icon{background:var(--bad)}.tile.warn .icon{background:var(--warn)}
.windows{display:flex;gap:12px;font-size:12px;color:var(--muted)}.windows b{color:var(--fg2);font-weight:600}.windows .cur b{color:var(--accent)}
.chart{display:flex;flex-direction:column;height:100%}
.chart-head,.chart-foot{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:var(--muted)}
.chart-head span:first-child{font-weight:600;color:var(--fg2);font-size:13px}
.cols{flex:1;min-height:120px;display:flex;align-items:flex-end;gap:2px;margin:10px 0 6px;border-bottom:1px solid var(--line)}
.col{flex:1;height:100%;display:flex;align-items:flex-end}
.col span{display:block;width:100%;background:var(--accent-soft);border-radius:4px 4px 0 0}
.col.on span{background:var(--accent)}
.col:hover span{outline:2px solid var(--fg2)}
.cols2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}
.cols2 section,.cols2>div{margin:0}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
tbody tr:last-child td{border-bottom:0}
th{font-weight:600;color:var(--muted);font-size:12px;white-space:nowrap}
.r{text-align:right;font-variant-numeric:tabular-nums}.w{min-width:200px}.nowrap{white-space:nowrap}.help.after{margin:12px 0 0}
.barred{display:flex;align-items:center;gap:8px}
.bar{display:inline-block;flex:1;max-width:220px;height:8px;background:var(--track);border-radius:4px;overflow:hidden}
.bar span{display:block;height:100%;background:var(--accent);border-radius:4px}
.num{font-variant-numeric:tabular-nums}
.who{display:inline-grid;place-items:center;min-width:34px;height:26px;padding:0 7px;border-radius:999px;background:var(--track);font-weight:650;font-size:12px;letter-spacing:.03em}
.share{list-style:none;margin:0;padding:0}
.share li{display:grid;grid-template-columns:minmax(90px,1fr) 2fr auto;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)}
.share li:last-child{border-bottom:0}.share .name{font-weight:600}
.feed{list-style:none;margin:0;padding:0}
.feed li{display:grid;grid-template-columns:84px 48px 1fr;gap:8px;align-items:center;padding:9px 0;border-bottom:1px solid var(--line)}
.feed li:last-child{border-bottom:0}.feed time{color:var(--muted);font-size:12.5px}
.feed .build{display:block;font-size:11.5px;color:var(--muted)}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--muted);margin-right:6px;vertical-align:middle}
.dot.quote{background:var(--accent)}.dot.problem,.dot.error{background:var(--bad)}
.tag{display:inline-block;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;vertical-align:middle}
.tag.warn{background:var(--warn-bg);color:var(--warn)}
.reports{display:grid;gap:12px}
.report{border-left:4px solid var(--bad)}
.report .meta{display:flex;flex-wrap:wrap;gap:8px;align-items:center;color:var(--muted);font-size:12.5px;margin-bottom:8px}
.report blockquote{margin:0;white-space:pre-wrap;font-size:14.5px}
.report .held{margin-top:8px;font-size:12.5px;color:var(--fg2)}
.empty{margin:0;padding:18px;text-align:center;color:var(--muted)}
footer{margin-top:36px;color:var(--muted);font-size:12px}
@media (max-width:720px){.hero{grid-template-columns:1fr}.big .value{font-size:48px}.feed li{grid-template-columns:72px 1fr}.feed li>.who{display:none}}
`;

/** The page for summarize()'s result. */
export function renderDashboard(s, { refreshSeconds = 60 } = {}) {
  const link = (over) => `?${new URLSearchParams({ window: over.window ?? s.window, ...((over.includeTests ?? s.includeTests) ? { tests: '1' } : {}) })}`;
  const t = s.totals.find((x) => x.window === s.window) ?? s.totals[0];
  const others = (k) => `<div class="windows">${s.totals.map((x) => `<span${x.window === s.window ? ' class="cur"' : ''}>${esc(x.window)} <b>${fmt(x[k])}</b></span>`).join('')}</div>`;
  const when = (iso) => ago(iso, s.now);
  const tile = ([k, label, help], cls = '') => `<div class="tile${t[k] && cls ? ` ${cls}` : ''}"><div class="label">${t[k] && cls ? '<span class="icon" aria-hidden="true">!</span> ' : ''}${label}</div><div class="value">${fmt(t[k])}</div><p class="help">${help}</p>${others(k)}</div>`;
  const testNote = s.includeTests
    ? 'Test runs are <b>included</b> and marked <span class="tag warn">test</span>.'
    : `Test runs are hidden${t.testRuns ? ` (${plural(t.testRuns, 'test quote')} in this period)` : ''}.`;
  const card = (body) => `<div class="card">${body}</div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="${refreshSeconds}"><meta name="robots" content="noindex">
<title>Rater usage</title>
<style>${STYLE}</style></head><body><main>
<header><div><h1>Rater Autofill · live usage</h1>
<p class="sub">Updated ${when(s.now)} (${esc(exact(s.now))}) · refreshes every minute</p></div>
<div class="controls"><nav class="seg" aria-label="Period">${Object.keys(WINDOWS).map((w) => (w === s.window ? `<b>${PERIOD_NAMES[w]}</b>` : `<a href="${esc(link({ window: w }))}">${PERIOD_NAMES[w]}</a>`)).join('')}</nav>
<a class="pill" href="${esc(link({ includeTests: !s.includeTests }))}">${s.includeTests ? 'Hide test runs' : 'Include test runs'}</a>
<a class="pill" href="/dashboard/sales">Sales</a></div></header>
<p class="note">${testNote} A quote is an intake the agent took to a carrier's page. Every number counts by when the server received it; the small numbers under each are the other periods.</p>

<section aria-label="Totals"><div class="hero">
<div class="card big"><div class="label">Quotes started</div><div class="value">${fmt(t.quotes)}</div>
<p class="help">${PERIOD_NAMES[s.window]}: intakes loaded and taken to a carrier.</p>${others('quotes')}</div>
${card(renderChart(s))}</div>
<div class="tiles">${TILES.map((x) => tile(x)).join('')}
${tile(['problems', 'Problem reports', 'Reports agents sent from the panel. Read them below.'], 'bad')}
${tile(['unfamiliar', 'Unfamiliar questions', 'Different questions a fill met that no rule knows yet. Listed at the bottom.'], 'warn')}</div></section>

<section><h2>Agents</h2><p class="lead">${PERIOD_NAMES[s.window]}, by the initials each agent set in the panel.</p>
${card(renderPeople(s.agents, s.now))}</section>

<section class="cols2"><div><h2>Carriers</h2><p class="lead">Quotes that reached each carrier.</p>${card(renderShare(s.carriers, carrierName, 'No carrier pages in this period.'))}</div>
<div><h2>Extension versions</h2><p class="lead">Quotes per version and install (store, unpacked, source).</p>${card(renderShare(s.builds, (k) => k, 'No events in this period.'))}</div></section>

<section><h2>AI assistant</h2><p class="lead">${PERIOD_NAMES[s.window]}: the page reviews of each model, what agents did with its answers, and how its logged picks compare with the answer each quote kept. The exact count, with the cases to try another model on, is <code>npm run ai:cases</code>.</p>
${card(renderAi(s.ai))}</section>

<section><h2>Problem reports</h2><p class="lead">Newest first. What the agent wrote, already scrubbed of client details by the panel.</p>
${s.problems.length ? `<div class="reports">${s.problems.map((p) => `<div class="card report"><div class="meta">${badge(p.agent)}${testTag(p)}<span>${when(p.t)}</span><span>· ${where(p) || 'no page'}</span><span>· ${esc(p.build)}</span></div>
<blockquote>${esc(p.text) || '<span class="muted">(no text)</span>'}</blockquote>${p.blockers.length ? `<div class="held">Held up by: ${esc(p.blockers.join(' · '))}</div>` : ''}</div>`).join('\n')}</div>` : card(empty('No problem reports in this period.'))}</section>

<section><h2>Recent activity</h2><p class="lead">The latest quotes, fills and problems, newest first.</p>
${card(s.activity.length ? `<ul class="feed">${s.activity.map((a) => `<li>${when(a.t)}${badge(a.agent)}<div><span class="dot ${a.kind}"></span>${activityLine(a)}${testTag(a)}<span class="build">${esc(a.build)}</span></div></li>`).join('\n')}</ul>` : empty('Nothing yet in this period.'))}</section>

<section><h2>Unfamiliar questions</h2><p class="lead">Questions on carrier pages that no rule answers yet, once per carrier, page and wording. Newest first.</p>
${card(s.unknown.length ? `<div class="scroll"><table><thead><tr><th>Question</th><th>Where</th><th>Kind</th><th class="r">Times seen</th><th class="r">Quotes</th><th>Last seen</th></tr></thead><tbody>
${s.unknown.map((u) => `<tr><td><b>${esc(u.label) || '<span class="muted">(no label)</span>'}</b></td><td>${where(u)}</td><td class="muted">${esc(u.controlKind ?? '')}</td><td class="r">${fmt(u.seen)}</td><td class="r">${fmt(u.quotes)}</td><td>${when(u.last)}</td></tr>`).join('\n')}
</tbody></table></div>` : empty('None in this period.'))}</section>

<footer>Private page for the maintainer. It shows only what the usage events already keep: initials, state, business class, scrubbed labels and reports.</footer>
</main></body></html>`;
}
