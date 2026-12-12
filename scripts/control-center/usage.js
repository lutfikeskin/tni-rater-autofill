import { snap } from './snapshot.js';
import { n0, carrier, card, table, barTd } from './display.js';
import { ago } from './format.js';
import { esc, heatmap, meter } from './charts.js';

export function usage() {
  const ops = snap.ops;
  if (!ops)
    return `<div class="grid">${card({ span: 12, title: 'No usage log', tone: 'warn', body: '<p class="read">Pull it: Actions → Pull usage log.</p>' })}</div>`;
  const fills = ops.fills ?? [];
  const maxRate = Math.max(3, ...fills.map((/** @type {any} */ f) => f.failedPer100 ?? 0));
  return `<div class="grid">
    ${card({
      span: 6,
      title: 'The three windows',
      body: table(
        ops.totals,
        [
          ['window', 'Window'],
          ['quotes', 'Quotes', 'n'],
          ['pagesFilled', 'Pages', 'n'],
          ['answersFilled', 'Answers', 'n'],
          ['corrected', 'Changed', 'n'],
          ['byHand', 'By hand', 'n'],
          ['unfamiliar', 'Unfamiliar', 'n'],
          ['problems', 'Reports', 'n'],
          ['testRuns', 'Tests left out', 'n'],
        ],
        { nKey: '_' },
      ),
      read: "The live usage page's numbers (server/dashboard.mjs), on the pulled log: a period is when the server received the events; a page or answer filled again in the same quote counts once. Test runs are left out with the test-run list, its agent: lines included.",
    })}
    ${card({
      span: 6,
      title: `When quotes start (${ops.heat?.timeZone ?? ''})`,
      body: `<div class="heat-wrap"><div class="heat-days">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<span>${d}</span>`).join('')}</div><div>${heatmap(ops.heat?.byWeekdayHour ?? [])}<div class="axis-labels"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div></div></div>
      <div class="heat-scale" aria-hidden="true"><span>fewer</span>${[0, 1, 2, 3, 4, 5].map((l) => `<i class="h${l}"></i>`).join('')}<span>more · busiest hour ${n0(Math.max(0, ...(ops.heat?.byWeekdayHour ?? []).flat()))} quotes</span></div>`,
      read: `Quotes started over the last ${ops.heat?.days ?? 30} days, by the agent's clock, in ${ops.heat?.timeZone ?? ''} (--tz changes it).`,
    })}
    ${card({
      span: 6,
      title: 'Fill results this week',
      body: table(
        fills,
        [
          ['carrier', 'Carrier', 'carrier'],
          ['runs', 'Fills', 'n'],
          ['filled', 'Filled', 'n'],
          ['failed', 'Failed', 'n'],
          ['failedPer100', 'Per 100', 'n'],
          [
            'failedPer100',
            '',
            (/** @type {number} */ v) =>
              barTd(
                meter((v ?? 0) / maxRate, {
                  tone: (v ?? 0) >= 3 ? 'bad' : 'warn',
                  title: `${v} per 100`,
                }),
              ),
          ],
          ['unknown', 'Unfamiliar', 'n'],
          ['pageChanged', 'Page changed', 'n'],
        ],
        { nKey: 'runs' },
      ),
      read: 'fill_run events of the last 7 days, stop pages left out. The daily review alerts when a new build fails 3 or more fields per 100 more than the build before it.',
    })}
    ${card({
      span: 6,
      title: `By agent (${esc(ops.window)})`,
      body: table(
        ops.agents,
        [
          ['key', 'Agent'],
          ['quotes', 'Quotes', 'n'],
          ['answersFilled', 'Answers', 'n'],
          ['corrected', 'Changed', 'n'],
          ['byHand', 'By hand', 'n'],
          ['last', 'Last seen', (/** @type {string} */ v) => `<td>${esc(ago(v))}</td>`],
        ],
        { nKey: '_' },
      ),
      read: 'Events without initials are in no row here; the Analytics view counts their quotes as “(no initials)”.',
    })}
    ${card({
      span: 6,
      title: `By build (${esc(ops.window)})`,
      body: table(
        ops.builds,
        [
          ['key', 'Build'],
          ['quotes', 'Quotes', 'n'],
          ['answersFilled', 'Answers', 'n'],
          ['corrected', 'Changed', 'n'],
          ['last', 'Last seen', (/** @type {string} */ v) => `<td>${esc(ago(v))}</td>`],
        ],
        { nKey: '_' },
      ),
    })}
    ${card({
      span: 6,
      title: 'Latest activity',
      body: `<div class="list">${
        (ops.activity ?? [])
          .slice(0, 14)
          .map(
            (/** @type {any} */ a) => `
      <div class="list-row"><span><span class="tag ${a.kind === 'error' ? 'bad' : a.kind === 'problem' ? 'warn' : a.kind === 'quote' ? 'blue' : ''}">${esc(a.kind)}</span> ${esc(a.what)}</span><span class="fine">${esc(ago(a.t))}</span>
      <span class="sub">${esc([a.agent, carrier(a.carrier), a.page, a.detail].filter((x) => x && x !== '–').join(' · '))}</span></div>`,
          )
          .join('') || '<p class="empty">Nothing in this window.</p>'
      }</div>`,
    })}
    ${card({
      span: 6,
      title: 'Problem reports',
      body: `<div class="list">${
        (ops.problems ?? [])
          .map(
            (/** @type {any} */ p) => `
      <div class="list-row"><span>${esc(p.text || '(no text)')}</span><span class="fine">${esc(ago(p.t))}</span><span class="sub">${esc([p.agent, carrier(p.carrier), p.page, p.build].filter(Boolean).join(' · '))}${p.blockers?.length ? ` · held by ${esc(p.blockers.join(', '))}` : ''}</span></div>`,
          )
          .join('') || '<p class="empty">None this window.</p>'
      }</div>`,
    })}
    ${card({
      span: 6,
      title: 'Questions no rule knew',
      body: table(
        ops.unknown,
        [
          ['carrier', 'Carrier', 'carrier'],
          ['page', 'Page'],
          ['label', 'Question'],
          ['quotes', 'Quotes', 'n'],
          ['last', 'Last', (/** @type {string} */ v) => `<td>${esc(ago(v))}</td>`],
        ],
        { nKey: '_' },
      ),
    })}
  </div>`;
}
