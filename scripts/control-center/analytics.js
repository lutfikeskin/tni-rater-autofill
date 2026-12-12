import { snap } from './snapshot.js';
import {
  n0,
  MIN_N,
  noWarehouse,
  table,
  barTd,
  legend,
  rowsOf,
  analyticCard,
  scaleNote,
} from './display.js';
import { ago, money, pct } from './format.js';
import { esc, meter, range, sparkline, splitBar, stackedColumns } from './charts.js';

export function analytics() {
  if (!snap.analytics?.ok) return noWarehouse();
  const prem = rowsOf('premiums');
  const premMax = Math.max(1, ...prem.map((/** @type {any} */ r) => r.p75 ?? 0));
  const qt = rowsOf('quoteTime');
  const qtMax = Math.max(1, ...qt.map((/** @type {any} */ r) => r.p75_min ?? 0));
  const h = rowsOf('headToHead')[0];
  const ver = [...rowsOf('versions')].reverse();
  return `<div class="grid">
    ${analyticCard(
      'weekly',
      `${scaleNote(Math.max(0, ...rowsOf('weekly').map((/** @type {any} */ r) => r.quotes ?? 0)), 'quotes in the busiest week')}${stackedColumns(
        rowsOf('weekly').map((/** @type {any} */ r) => ({
          label: `Week of ${r.week}`,
          parts: [
            { name: 'done on a carrier', value: r.done_somewhere, tone: 'good' },
            { name: 'declined', value: r.declined_somewhere, tone: 'bad' },
            {
              name: 'neither',
              value: Math.max(0, r.quotes - r.done_somewhere - r.declined_somewhere),
              tone: 'muted',
            },
          ],
        })),
      ).replace('class="chart"', 'class="chart tall"')}
      ${legend([
        ['good', 'done somewhere'],
        ['bad', 'declined'],
        ['muted', 'other'],
      ])}
      ${table(
        rowsOf('weekly').slice(-6).reverse(),
        [
          ['week', 'Week'],
          ['quotes', 'Quotes', 'n'],
          ['carrier_rows', 'Carrier rows', 'n'],
          ['done_somewhere', 'Done', 'n'],
          ['declined_somewhere', 'Declined', 'n'],
          ['agents', 'Agents', 'n'],
        ],
        { nKey: 'quotes' },
      )}`,
      7,
    )}
    ${analyticCard(
      'headToHead',
      h
        ? `
      <div class="kpi-row"><div class="kpi"><span class="eyebrow">Quotes priced by both</span><span class="kpi-value">${n0(h.n)}</span></div>
      <div class="kpi"><span class="eyebrow">Median gap</span><span class="kpi-value">${h.median_gap_ratio ? pct((h.median_gap_ratio - 1) * 100) : '–'} <small>${money(h.median_gap_dollars)}</small></span></div></div>
      <div class="vs"><span>GEICO lower · ${n0(h.geico_lower)}</span>${splitBar([
        { name: 'GEICO lower', value: h.geico_lower, tone: 'standard' },
        { name: 'tied', value: h.tied, tone: 'faint' },
        { name: 'Progressive lower', value: h.progressive_lower, tone: 'own' },
      ])}<span>${n0(h.progressive_lower)} · Progressive lower</span></div>
      ${h.n < MIN_N ? `<p class="fine thin">Fewer than ${MIN_N} quotes: a hint, not a finding.</p>` : ''}`
        : '<p class="empty">No quote has both premiums.</p>',
      5,
    )}
    ${analyticCard(
      'autofill',
      `${legend([
        ['brand', 'autofill'],
        ['agent', 'agent'],
        ['muted', 'page default'],
        ['faint', 'not seen'],
      ])}
      ${table(rowsOf('autofill'), [
        ['carrier', 'Carrier', 'carrier'],
        ['n', 'Answers', 'n'],
        [
          'n',
          '',
          (/** @type {any} */ _v, /** @type {any} */ r) =>
            barTd(
              splitBar([
                { name: 'autofill', value: r.autofill, tone: 'brand' },
                { name: 'agent', value: r.agent, tone: 'agent' },
                { name: 'page default', value: r.page_default, tone: 'muted' },
                { name: 'not seen', value: r.unseen, tone: 'faint' },
              ]),
            ),
        ],
        ['autofill_pct', 'Autofill', 'rate'],
        ['corrected', 'Changed', 'n'],
        ['corrected_pct', 'Changed %', 'rate'],
      ])}`,
      7,
    )}
    ${analyticCard(
      'ruleSources',
      table(rowsOf('ruleSources'), [
        ['rule_source', 'Rule'],
        ['n', 'Autofilled', 'n'],
        ['corrected', 'Changed', 'n'],
        ['corrected_pct', 'Changed %', 'rate'],
        [
          'corrected_pct',
          '',
          (/** @type {number} */ v) =>
            barTd(
              meter(
                v /
                  Math.max(
                    ...rowsOf('ruleSources').map((/** @type {any} */ r) => r.corrected_pct || 0),
                    1,
                  ),
                { tone: 'warn', title: pct(v) },
              ),
            ),
        ],
        ['quotes', 'Quotes', 'n'],
      ]),
      5,
    )}
    ${analyticCard(
      'topCorrected',
      table(
        rowsOf('topCorrected'),
        [
          ['carrier', 'Carrier', 'carrier'],
          ['label', 'Question'],
          ['rule_source', 'Rule'],
          ['corrected_quotes', 'Changed on', 'n'],
          ['autofilled_quotes', 'Autofilled on', 'n'],
          ['corrected_pct', 'Share', 'rate'],
          [
            'corrected_pct',
            '',
            (/** @type {number} */ v) =>
              barTd(meter(v / 100, { tone: v >= 25 ? 'bad' : 'warn', title: pct(v) })),
          ],
        ],
        { nKey: 'autofilled_quotes' },
      ),
      7,
    )}
    ${analyticCard(
      'leftToAgent',
      table(
        rowsOf('leftToAgent'),
        [
          ['carrier', 'Carrier', 'carrier'],
          ['label', 'Question'],
          ['quotes', 'Quotes', 'n'],
          ['agent_answered', 'By agent', 'n'],
        ],
        { nKey: 'quotes' },
      ),
      5,
    )}
    ${analyticCard(
      'premiums',
      `${table(prem, [
        ['carrier', 'Carrier', 'carrier'],
        ['n', 'Quotes', 'n'],
        ['median', 'Median', 'money'],
        [
          'median',
          `Middle half (to ${money(premMax)})`,
          (/** @type {any} */ _v, /** @type {any} */ r) =>
            barTd(range(r, premMax, { unit: money })),
        ],
        ['median_per_unit', 'Per unit', 'money'],
      ])}`,
      6,
    )}
    ${analyticCard(
      'quoteTime',
      table(qt, [
        ['carrier', 'Carrier', 'carrier'],
        ['n', 'Done', 'n'],
        ['median_min', 'Median min', 'n'],
        [
          'median_min',
          `Middle half (to ${qtMax} min)`,
          (/** @type {any} */ _v, /** @type {any} */ r) =>
            barTd(
              range({ p25: r.p25_min, median: r.median_min, p75: r.p75_min }, qtMax, {
                unit: (x) => `${x} min`,
                tone: 'brand',
              }),
            ),
        ],
      ]),
      6,
    )}
    ${analyticCard(
      'states',
      table(rowsOf('states'), [
        ['state', 'State'],
        ['n', 'Quotes', 'n'],
        ['done_pct', 'Done', 'rate'],
        ['declined_pct', 'Declined', 'rate'],
        [
          'declined_pct',
          '',
          (/** @type {number} */ v) =>
            barTd(meter(v / 100, { tone: v >= 15 ? 'bad' : 'warn', title: `${pct(v)} declined` })),
        ],
      ]),
      4,
    )}
    ${analyticCard(
      'classes',
      table(rowsOf('classes'), [
        ['business_class', 'Class'],
        ['n', 'Quotes', 'n'],
        ['done_pct', 'Done', 'rate'],
        ['declined_pct', 'Declined', 'rate'],
        ['median_best_premium', 'Best premium', 'money'],
      ]),
      4,
    )}
    ${analyticCard(
      'fleet',
      table(rowsOf('fleet'), [
        ['units', 'Units'],
        ['n', 'Quotes', 'n'],
        ['done_pct', 'Done', 'rate'],
        ['declined_pct', 'Declined', 'rate'],
        ['median_best_premium', 'Best premium', 'money'],
        ['median_per_unit', 'Per unit', 'money'],
      ]),
      4,
    )}
    ${analyticCard(
      'authority',
      table(rowsOf('authority'), [
        ['authority', 'Authority'],
        ['n', 'Quotes', 'n'],
        ['done_pct', 'Done', 'rate'],
        ['declined_pct', 'Declined', 'rate'],
        ['n_geico', 'On GEICO', 'n'],
        ['geico_declined_pct', 'GEICO declined', 'rate'],
      ]),
      6,
    )}
    ${analyticCard(
      'versions',
      `${sparkline(
        ver.map((/** @type {any} */ r) => r.corrected_pct),
        { label: 'Share of autofilled answers changed, per build' },
      )}
      ${table(rowsOf('versions'), [
        ['version', 'Build'],
        ['channel', 'Channel'],
        ['n', 'Quotes', 'n'],
        ['autofilled', 'Autofilled', 'n'],
        ['corrected_pct', 'Changed %', 'rate'],
        ['first_day', 'First quote'],
      ])}`,
      6,
    )}
    ${analyticCard(
      'agents',
      table(rowsOf('agents'), [
        ['agent', 'Agent'],
        ['n', 'Quotes', 'n'],
        ['done_pct', 'Done', 'rate'],
        ['corrected_pct', 'Changed %', 'rate'],
        ['n_on_deal', 'On a deal', 'n'],
        ['sold_after_quote', 'Sold after', 'n'],
        ['last_quote', 'Last quote', (/** @type {string} */ v) => `<td>${esc(ago(v))}</td>`],
      ]),
      6,
    )}
  </div>`;
}
