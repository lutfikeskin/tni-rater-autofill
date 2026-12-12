import { api, $ } from './snapshot.js';
import { navigation } from './navigation.js';
import { when, carrier, card, table } from './display.js';
import { ago } from './format.js';
import { esc } from './charts.js';
import { look, short, outcomeTag, recordView } from './quote.js';

async function sha256(/** @type {File} */ file) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function runLookup(/** @type {string} */ q, /** @type {string|null} */ file = null) {
  Object.assign(look, {
    q,
    file,
    busy: 'Searching the warehouse…',
    error: null,
    result: null,
    record: null,
    session: null,
    filter: 'all',
  });
  drawLookup();
  try {
    const result = await api(`/api/lookup?q=${encodeURIComponent(q)}`);
    if (look.q !== q) return;
    look.result = result;
    const first =
      look.result.quotes.find((/** @type {any} */ x) => x.session === q) ??
      (look.result.quotes.length === 1 ? look.result.quotes[0] : null);
    look.busy = null;
    if (first) return openQuote(first.session);
  } catch (e) {
    look.error = /** @type {Error} */ (e).message;
    look.busy = null;
  }
  drawLookup();
}

export async function openQuote(/** @type {string} */ session) {
  Object.assign(look, {
    session,
    busy: "Reading the quote's records…",
    record: null,
    error: null,
    filter: 'all',
  });
  drawLookup();
  /** @type {any} */
  let record = null;
  /** @type {string|null} */
  let error = null;
  try {
    record = await api(`/api/quote/${encodeURIComponent(session)}`);
  } catch (e) {
    error = /** @type {Error} */ (e).message;
  }
  // Another quote was opened while this one was read: the newer one wins.
  if (look.session !== session) return;
  Object.assign(look, { record, error, busy: null });
  drawLookup();
  document.getElementById('record')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

export function drawLookup() {
  if (navigation.view !== 'lookup') return;
  const box = document.getElementById('look-out');
  if (box) box.innerHTML = lookupOut();
  else $('#view').innerHTML = lookupView();
}

const carriersCell = (/** @type {any[]|null} */ cs) =>
  (cs ?? [])
    .map((c) => `<span class="chip">${esc(carrier(c.carrier))} ${outcomeTag(c.outcome)}</span>`)
    .join(' ') || '–';
const dealsCell = (/** @type {any[]|null} */ ds) =>
  (ds ?? [])
    .map(
      (d) =>
        `<span class="chip mono">${esc(d.deal_id)} <span class="tag ${d.stage_semantics === 'success' ? 'good' : d.stage_semantics === 'failure' ? 'bad' : ''}">${esc(d.stage_name)}</span></span>`,
    )
    .join(' ') || '<span class="fine">no deal</span>';

export function lookupView() {
  return `<div class="grid">
    ${card({
      span: 12,
      title: "Find a quote's records",
      body: `
      <form class="lookup" id="look-form" autocomplete="off">
        <label class="drop" id="drop" for="look-file">
          <input type="file" id="look-file" accept="application/pdf,.pdf" hidden>
          <span class="drop-title">Drop the intake PDF here</span>
          <span class="fine">or click to choose it. It is hashed on this page (SHA-256), and only the hash is looked up: the file goes nowhere.</span>
        </label>
        <div class="lookup-or">
          <label class="fine" for="look-q">or paste an intake SHA-256, a Bitrix deal id, a session or fill run id, or a problem report's reference (8 characters, as the agent saw it)</label>
          <div class="lookup-row"><input id="look-q" class="mono" spellcheck="false" placeholder="a deal id, a session id, or a report like 1A2B3C4D" value="${esc(look.file ? '' : look.q)}"><button class="tinted" type="submit">Look up</button></div>
        </div>
      </form>`,
      read: "The warehouse joins a quote to its intake by the PDF's SHA-256, the same byte for byte: a PDF saved again (printed, re-exported) has another hash and won't match, so try the deal id. Quotes newer than the warehouse's build are not in it yet: Refresh everything (Actions) first.",
    })}
    <div class="span-12" id="look-out">${lookupOut()}</div>
  </div>`;
}

function lookupOut() {
  if (look.busy && !look.result) return `<p class="empty">${esc(look.busy)}</p>`;
  if (look.error && !look.result)
    return card({
      span: 12,
      title: 'Could not look it up',
      tone: 'bad',
      body: `<p class="read">${esc(look.error)}</p>`,
    });
  const r = look.result;
  if (!r) return '<p class="empty">Nothing looked up yet.</p>';
  const built = r.build
    ? `The warehouse was built ${esc(ago(r.build.built_at))} (${esc(when(r.build.built_at))}); its last event is ${esc(when(r.build.last_event))}.`
    : '';
  const what = look.file
    ? `<b>${esc(look.file)}</b> <span class="mono fine">${esc(short(look.q))}</span>`
    : `<span class="mono">${esc(look.q)}</span>`;
  let body;
  if (r.status === 'found') {
    body = `<p class="read">${r.quotes.length} quote${r.quotes.length === 1 ? '' : 's'} found by ${esc(r.matched)} for ${what}. ${built}</p>
      ${table(
        r.quotes,
        [
          [
            'started_at',
            'Started',
            (/** @type {string} */ v) => `<td>${esc(when(v, { year: true }))}</td>`,
          ],
          ['agent', 'Agent'],
          ['version', 'Build'],
          ['state', 'State'],
          ['carriers', 'Carriers', (/** @type {any[]} */ v) => `<td>${carriersCell(v)}</td>`],
          ['deals', 'Bitrix', (/** @type {any[]} */ v) => `<td>${dealsCell(v)}</td>`],
          ['corrected', 'Changed', 'n'],
          ['problems', 'Reports', 'n'],
          [
            'is_test',
            '',
            (/** @type {boolean} */ v) =>
              `<td>${v ? '<span class="tag warn">test run</span>' : ''}</td>`,
          ],
          [
            'session',
            '',
            (/** @type {string} */ v) =>
              `<td class="act"><button class="${v === look.session ? 'tinted' : 'ghost'} small" data-quote="${esc(v)}">${v === look.session ? 'Open' : 'Records'}</button></td>`,
          ],
        ],
        { nKey: '_' },
      )}`;
  } else if (r.status === 'loaded') {
    body = `<p class="read">${what} was loaded in the panel but never taken to a carrier's page, so it is no quote: nothing was filled. ${built}</p>
      ${table(
        r.loaded,
        [
          [
            'loaded_at',
            'Loaded',
            (/** @type {string} */ v) => `<td>${esc(when(v, { year: true }))}</td>`,
          ],
          ['agent', 'Agent'],
          ['version', 'Build'],
          ['session', 'Session', (/** @type {string} */ v) => `<td class="mono">${esc(v)}</td>`],
        ],
        { nKey: '_' },
      )}`;
  } else if (r.status === 'on-deal') {
    const chips = r.deals
      .map(
        (/** @type {any} */ d) =>
          `<span class="chip mono">${esc(d.deal_id)} ${esc(d.stage_name)}</span>`,
      )
      .join(' ');
    body =
      r.query.kind === 'deal'
        ? `<p class="read">Bitrix deal ${chips} has no quote in this warehouse: none of its intake files was quoted with the tool, or the quote used another copy of the PDF. ${built}</p>`
        : `<p class="read">No quote used ${what}, but it sits on ${r.deals.length === 1 ? 'a Bitrix deal' : `${r.deals.length} Bitrix deals`}: ${chips}. It was quoted by hand, or from another copy of the PDF. ${built}</p>`;
  } else {
    body = `<p class="read">This warehouse has nothing for ${what}. ${built}</p><p class="fine">A quote from after the build: Actions → Refresh everything, then look again. A PDF saved again has another hash: try its Bitrix deal id.</p>`;
  }
  const deals =
    r.status === 'found' && r.deals?.length
      ? `<p class="fine">On Bitrix: ${dealsCell(r.deals)}</p>`
      : '';
  const also = r.also
    ? `<p class="read">${what} is also the reference of a problem report, on another quote: <button class="tinted small" data-quote="${esc(r.also.session)}">Open the report's quote</button></p>`
    : '';
  return `<div class="grid">${card({ span: 12, title: r.status === 'found' ? 'Quotes' : 'No quote', tone: r.status === 'found' ? undefined : 'warn', body: also + body + deals })}
    ${look.session ? `<div class="span-12" id="record">${recordView()}</div>` : ''}</div>`;
}

export async function lookFile(/** @type {File|undefined} */ file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    Object.assign(look, { error: `${file.name} is not a PDF.`, result: null, file: null });
    drawLookup();
    return;
  }
  runLookup(await sha256(file), file.name);
}
