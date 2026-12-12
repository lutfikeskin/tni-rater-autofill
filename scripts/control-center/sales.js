import { snap } from './snapshot.js';
import {
  n0,
  when,
  carrier,
  MIN_N,
  noWarehouse,
  card,
  table,
  barTd,
  legend,
  rowsOf,
  analyticCard,
  scaleNote,
} from './display.js';
import { ago, pct } from './format.js';
import { esc, meter, stackedColumns } from './charts.js';

export function sales() {
  if (!snap.analytics?.ok) return noWarehouse();
  const s = rowsOf('sales')[0];
  const ov = rowsOf('overview')[0];
  if (!s?.on_a_deal)
    return `<div class="grid">${card({ span: 12, title: 'No Bitrix deals in this warehouse', tone: 'warn', body: '<p class="read">Actions → Pull Bitrix deals, then Rebuild warehouse (or Refresh everything).</p>' })}</div>`;
  const weeks = [...rowsOf('salesWeekly')].reverse();
  const sold = [...rowsOf('bitrixSold')].reverse();
  const openRow = (/** @type {string} */ session) =>
    `<td class="act"><button class="ghost small" data-lookup="${esc(session)}" title="This deal's last quote: what was filled, by whom, and its timeline">Records</button></td>`;
  return `<div class="grid">
    ${analyticCard(
      'sales',
      `
      <div class="kpi-row">
        <div class="kpi"><span class="eyebrow">Quotes on a deal</span><span class="kpi-value">${n0(s.on_a_deal)}<small>of ${n0(s.quotes)} · ${n0(s.deals)} clients</small></span></div>
        <div class="kpi"><span class="eyebrow">Bought after the quote</span><span class="kpi-value">${n0(s.sold_after_quote)}<small>quotes</small></span></div>
        <div class="kpi"><span class="eyebrow">Bought within 60 days</span><span class="kpi-value">${pct(s.sold_60d_pct)}<small>${n0(s.sold_60d)} of ${n0(s.known_60d)} whose 60 days passed</small></span></div>
        <div class="kpi"><span class="eyebrow">Median days to sale</span><span class="kpi-value">${n0(s.median_days_to_sale)}</span></div>
        <div class="kpi"><span class="eyebrow">Already clients</span><span class="kpi-value">${n0(s.client_before)}<small>renewals, re-quotes</small></span></div>
      </div>
      <p class="fine">Bitrix pulled ${esc(ago(ov?.bitrix_pulled_at))}${ov?.bitrix_pulled_at ? ` (${esc(when(ov.bitrix_pulled_at))})` : ''}: a sale after that isn't here yet. Actions → Pull Bitrix deals, then Rebuild warehouse.</p>
      ${s.known_60d < MIN_N ? `<p class="fine thin">The 60-day rate rests on ${n0(s.known_60d)} clients: too few yet for a finding.</p>` : ''}`,
      12,
    )}
    ${analyticCard(
      'salesWeekly',
      weeks.length
        ? `
      ${scaleNote(Math.max(0, ...weeks.map((/** @type {any} */ r) => r.new_clients ?? 0)), 'new clients in the busiest week')}
      ${stackedColumns(
        weeks.map((/** @type {any} */ r) => ({
          label: `Week of ${r.week}`,
          parts: [
            { name: 'bought after the quote', value: r.sold, tone: 'good' },
            { name: 'not yet', value: Math.max(0, r.new_clients - r.sold), tone: 'muted' },
          ],
        })),
      ).replace('class="chart"', 'class="chart tall"')}
      <div class="axis-labels"><span>${esc(weeks[0]?.week ?? '')}</span><span>week the quote started, ${esc(snap.timeZone)}</span><span>${esc(weeks.at(-1)?.week ?? '')}</span></div>
      ${legend([
        ['good', 'bought after the quote'],
        ['muted', 'not yet'],
      ])}
      ${table(
        rowsOf('salesWeekly').slice(0, 6),
        [
          ['week', 'Week'],
          ['new_clients', 'New clients', 'n'],
          ['sold', 'Bought', 'n'],
          [
            'sold',
            'Share',
            (/** @type {number} */ v, /** @type {any} */ r) =>
              `<td class="n rate">${r.new_clients ? pct((100 * v) / r.new_clients) : '–'}</td>`,
          ],
          ['existing_clients', 'Existing clients', 'n'],
        ],
        { nKey: 'new_clients' },
      )}`
        : '<p class="empty">No quoted deals yet.</p>',
      7,
    )}
    ${analyticCard(
      'salesStages',
      table(
        rowsOf('salesStages'),
        [
          ['stage_name', 'Stage now'],
          [
            'kind',
            'Kind',
            (/** @type {string} */ v) =>
              `<td><span class="tag ${v === 'success' ? 'good' : v === 'failure' || v === 'apology' ? 'bad' : ''}">${esc(v === 'success' ? 'sold' : v === 'failure' ? 'lost' : v === 'apology' ? 'canceled' : 'open')}</span></td>`,
          ],
          ['deals', 'Clients', 'n'],
          [
            'deals',
            '',
            (/** @type {number} */ v) =>
              barTd(
                meter(
                  v / Math.max(1, ...rowsOf('salesStages').map((/** @type {any} */ r) => r.deals)),
                  { tone: 'brand', title: `${n0(v)} clients` },
                ),
              ),
          ],
        ],
        { nKey: 'deals' },
      ),
      5,
    )}
    ${analyticCard(
      'bitrixSold',
      sold.length
        ? `
      ${scaleNote(Math.max(0, ...sold.map((/** @type {any} */ r) => r.sold ?? 0)), 'policies sold in the busiest week')}
      ${stackedColumns(
        sold.map((/** @type {any} */ r) => ({
          label: `Week of ${r.week}`,
          parts: [
            { name: 'quoted with the tool first', value: r.quoted_by_tool, tone: 'brand' },
            {
              name: 'no quote of its PDF',
              value: Math.max(0, r.sold - r.quoted_by_tool),
              tone: 'muted',
            },
          ],
        })),
      ).replace('class="chart"', 'class="chart tall"')}
      <div class="axis-labels"><span>${esc(sold[0]?.week ?? '')}</span><span>week sold, ${esc(snap.timeZone)}</span><span>${esc(sold.at(-1)?.week ?? '')}</span></div>
      ${legend([
        ['brand', 'quoted with the tool first'],
        ['muted', 'no quote of its PDF'],
      ])}`
        : '<p class="empty">No sales in the pulled weeks.</p>',
      6,
    )}
    ${analyticCard(
      'salesAgents',
      table(rowsOf('salesAgents'), [
        ['agent', 'Agent'],
        ['n', 'New clients', 'n'],
        ['sold', 'Bought', 'n'],
        [
          'sold',
          'Share',
          (/** @type {number} */ v, /** @type {any} */ r) =>
            `<td class="n rate">${r.n ? pct((100 * v) / r.n) : '–'}</td>`,
        ],
        [
          'sold_60d_pct',
          'In 60 days',
          (/** @type {number} */ v, /** @type {any} */ r) =>
            `<td class="n rate${r.known_60d < MIN_N ? ' thin' : ''}"${r.known_60d < MIN_N ? ` title="Over ${n0(r.known_60d)} clients: a hint, not a finding"` : ''}>${pct(v)}</td>`,
        ],
        ['known_60d', 'Of', 'n'],
        ['median_days_to_sale', 'Median days', 'n'],
      ]),
      6,
    )}
    ${analyticCard(
      'salesRecent',
      table(
        rowsOf('salesRecent').slice(0, 12),
        [
          ['deal_id', 'Deal', (/** @type {number} */ v) => `<td class="mono">${esc(v)}</td>`],
          ['sold_at', 'Sold', (/** @type {string} */ v) => `<td>${esc(when(v))}</td>`],
          ['agents', 'Agents'],
          [
            'carriers',
            'Carriers',
            (/** @type {string} */ v) =>
              `<td>${esc(
                String(v ?? '–')
                  .split(', ')
                  .map(carrier)
                  .join(', '),
              )}</td>`,
          ],
          ['days_from_first_quote', 'Days', 'n'],
          [
            'client_before',
            'Client',
            (/** @type {boolean} */ v) =>
              `<td>${v ? '<span class="tag">renewal</span>' : '<span class="tag good">new</span>'}</td>`,
          ],
          ['session', '', openRow],
        ],
        { nKey: '_' },
      ),
      6,
    )}
    ${analyticCard(
      'salesByCarrier',
      table(rowsOf('salesByCarrier'), [
        ['carrier', 'Carrier', 'carrier'],
        ['outcome', 'Outcome'],
        ['n', 'Quotes', 'n'],
        ['sold_after_quote', 'Bought', 'n'],
        ['sold_pct', 'Share', 'rate'],
        ['median_days_to_sale', 'Median days', 'n'],
      ]),
      6,
    )}
    ${analyticCard(
      'salesOpen',
      table(
        rowsOf('salesOpen'),
        [
          ['deal_id', 'Deal', (/** @type {number} */ v) => `<td class="mono">${esc(v)}</td>`],
          ['stage_name', 'Stage'],
          ['last_quote', 'Last quote', (/** @type {string} */ v) => `<td>${esc(when(v))}</td>`],
          ['days_since_quote', 'Days', 'n'],
          ['agents', 'Agents'],
          ['quotes', 'Quotes', 'n'],
          ['best_premium', 'Best premium', 'money'],
          ['session', '', openRow],
        ],
        { nKey: '_' },
      ),
      12,
    )}
  </div>`;
}
