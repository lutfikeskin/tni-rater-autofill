import { n0, when, carrier, card, table } from './display.js';
import { money } from './format.js';
import { esc } from './charts.js';

// ——— the quote lookup ———
// Its state lives here, not in the snapshot: the view is drawn from it, and a live update doesn't
// redraw it (render skips the view), so a result being read stays put.

/** @type {{q: string, file: string|null, busy: string|null, error: string|null, result: any, record: any, session: string|null, filter: string}} */
export const look = {
  q: '',
  file: null,
  busy: null,
  error: null,
  result: null,
  record: null,
  session: null,
  filter: 'all',
};

export const short = (/** @type {string|null|undefined} */ id) =>
  id ? `${id.slice(0, 12)}…` : '–';
export const outcomeTag = (/** @type {string} */ o) =>
  `<span class="tag ${o === 'done' ? 'good' : o === 'declined' ? 'bad' : ''}">${esc(o ?? '–')}</span>`;
const FILTERS = /** @type {[string, string][]} */ ([
  ['all', 'All answers'],
  ['changed', 'Changed by the agent'],
  ['left', 'Left to the agent'],
  ['autofill', "Autofill's"],
  ['agent', "The agent's"],
]);

export function recordView() {
  if (look.busy) return `<p class="empty">${esc(look.busy)}</p>`;
  if (look.error)
    return card({
      span: 12,
      title: 'Could not read the quote',
      tone: 'bad',
      body: `<p class="read">${esc(look.error)}</p>`,
    });
  const d = look.record;
  if (!d) return '';
  const q = d.quote ?? {};
  const p = d.profile?.profile ?? {};
  const counts = {
    changed: d.answers.filter((/** @type {any} */ a) => a.corrected).length,
    left: d.answers.filter((/** @type {any} */ a) => a.leftToAgent).length,
  };
  const shown = d.answers.filter(
    (/** @type {any} */ a) =>
      look.filter === 'all' ||
      (look.filter === 'changed' && a.corrected) ||
      (look.filter === 'left' && a.leftToAgent) ||
      (look.filter === 'autofill' && a.by === 'autofill') ||
      (look.filter === 'agent' && a.by === 'agent'),
  );
  const sale = d.sales?.[0];
  const yesNo = (/** @type {unknown} */ v) => (v === true ? 'yes' : v === false ? 'no' : '–');
  const valueTd = (/** @type {any} */ a, /** @type {'filled'|'value'} */ k) =>
    `<td class="${k === 'value' && a.corrected ? 'changed' : ''}">${a.text && a[k] == null ? `<span class="fine">${k === 'value' && a.matches?.length ? `typed · matches ${esc(a.matches.join(', '))}` : 'typed text (not logged)'}</span>` : esc(a[k] ?? '–')}</td>`;
  return `<div class="grid">
    ${card({
      span: 8,
      title: `Quote ${short(d.session)}`,
      aside: `<span class="fine mono" title="Prints the timeline in a terminal">${esc(d.command)}</span>`,
      tone: q.is_test ? 'warn' : undefined,
      body: `
      <div class="kpi-row">
        <div class="kpi"><span class="eyebrow">Started</span><span class="kpi-value small">${esc(when(q.started_at, { year: true }))}</span></div>
        <div class="kpi"><span class="eyebrow">Agent</span><span class="kpi-value small">${esc(q.agent ?? '–')}</span></div>
        <div class="kpi"><span class="eyebrow">Build</span><span class="kpi-value small">${esc(q.version ?? '–')} <small>${esc(q.channel ?? '')}</small></span></div>
        <div class="kpi"><span class="eyebrow">Answers changed</span><span class="kpi-value small">${n0(counts.changed)}<small>of ${n0(d.answers.length)}</small></span></div>
      </div>
      ${q.is_test ? '<p class="fine thin">A test run: left out of every number.</p>' : ''}
      <div class="list">
        ${(q.carriers ?? []).map((/** @type {any} */ c) => `<div class="list-row"><span>${esc(carrier(c.carrier))} ${outcomeTag(c.outcome)}</span><b class="num">${money((q.premiums ?? []).find((/** @type {any} */ x) => x.carrier === c.carrier)?.total)}</b><span class="sub">last page ${esc(c.last_page ?? '–')}${c.logins ? ` · ${n0(c.logins)} logins mid-quote` : ''}</span></div>`).join('') || '<p class="empty">No carrier worked.</p>'}
      </div>
      <p class="fine mono">session ${esc(d.session)} · intake ${esc(q.intake_id ?? '–')}</p>`,
    })}
    ${card({
      span: 4,
      title: 'Bitrix',
      body: sale
        ? `
      <div class="list">${d.sales.map((/** @type {any} */ s) => `<div class="list-row"><span class="mono">Deal ${esc(s.deal_id)}</span><b>${esc(s.stage_name)}</b><span class="sub">${s.client_before ? 'already a client before this quote' : 'new client'}${s.sold_at ? ` · bought ${esc(when(s.sold_at))}, ${n0(s.days_to_sale)} days after the quote` : ' · not bought after this quote'}</span></div>`).join('')}</div>
      ${d.stages.length ? `<h3>Stage history</h3><div class="list">${d.stages.map((/** @type {any} */ s) => `<div class="list-row"><span>${esc(s.stage_name)}</span><span class="fine">${esc(when(s.moved_at, { year: true }))}</span><span class="sub mono">deal ${esc(s.deal_id)}</span></div>`).join('')}</div>` : ''}`
        : '<p class="empty">Its intake PDF is on no Bitrix deal pulled.</p>',
    })}
    ${card({
      span: 12,
      title: 'What the intake said',
      body: `<div class="facts">
      ${[
        ['State', q.state],
        ['Class', q.business_class],
        ['Drivers', q.drivers],
        ['Vehicles', q.vehicles],
        ['Trailers', q.trailers],
        ['Vehicle types', (d.profile?.vehicle_types ?? []).join(', ')],
        ['Coverages asked', (d.profile?.requested ?? []).join(', ')],
        ['Claims', yesNo(d.profile?.has_claims)],
        ['Radius', p.operations?.radiusMiles != null ? `${p.operations.radiusMiles} mi` : null],
        ['Years in business', p.business?.yearsInBusiness],
        ['DOT · MC', p.business ? `${p.business.dot ?? '–'} · ${p.business.mc ?? '–'}` : null],
        ['Owner drives', yesNo(p.business?.ownerDrives)],
      ]
        .map(
          ([k, v]) =>
            `<div><span class="eyebrow">${esc(k)}</span><span>${esc(v === null || v === undefined || v === '' ? '–' : v)}</span></div>`,
        )
        .join('')}
      </div>
      ${
        d.profile?.prior?.length
          ? `<h3>Prior insurance</h3>${table(
              d.profile.prior,
              [
                ['type', 'Type'],
                ['insurer', 'Insurer'],
                ['policy_limit', 'Limit'],
                ['expires', 'Expires'],
              ],
              { nKey: '_' },
            )}`
          : ''
      }
      ${d.profile?.profile_source ? '' : '<p class="fine">This quote predates the intake profile: only the summary logged on load.</p>'}`,
    })}
    ${card({
      span: 12,
      title: 'What was filled',
      aside: `<div class="seg" role="group" aria-label="Show">${FILTERS.map(([k, label]) => `<button class="${look.filter === k ? 'on' : ''}" data-filter="${k}">${esc(label)}${k === 'changed' ? ` · ${counts.changed}` : k === 'left' ? ` · ${counts.left}` : ''}</button>`).join('')}</div>`,
      body: shown.length
        ? `<div class="table-wrap"><table class="answers"><thead><tr><th>Carrier</th><th>Page</th><th>Question</th><th>Autofill put</th><th>Final answer</th><th>By</th><th>Rule</th><th>Note</th></tr></thead><tbody>
      ${shown
        .map(
          (
            /** @type {any} */ a,
          ) => `<tr class="${a.corrected ? 'row-changed' : a.leftToAgent ? 'row-left' : ''}"><td>${esc(carrier(a.carrier))}</td><td class="label" title="${esc(a.page)}">${esc(a.step ?? a.page ?? '–')}</td><td class="label" title="${esc(a.label)}">${esc(a.label ?? '–')}</td>
        ${a.by === 'autofill' || a.corrected ? valueTd(a, 'filled') : '<td class="fine">–</td>'}${valueTd(a, 'value')}
        <td><span class="tag ${a.by === 'autofill' ? 'blue' : a.by === 'agent' ? 'warn' : ''}">${esc(a.by ?? 'not seen')}</span></td><td>${esc(a.rule ?? '–')}</td>
        <td>${a.corrected ? `<span class="tag bad">changed</span> ${esc(a.correction ?? '')}` : a.leftToAgent ? '<span class="tag warn">left to the agent</span>' : ''}</td></tr>`,
        )
        .join('')}
      </tbody></table></div>`
        : '<p class="empty">No answers match.</p>',
      read: "One row per question and unit, as the weekly review reads the quote (finalAnswers): what autofill put, the answer it ended with, and who gave it. Changed: the agent changed autofill's answer. Left to the agent: no rule knew the question, or a required one autofill couldn't answer. Typed text is never logged, so a text answer shows only whether it matched the intake.",
    })}
    ${card({
      span: 6,
      title: 'What the fill could not do',
      tone: d.problems.length || d.errors.length ? 'warn' : undefined,
      body:
        d.problems.length || d.errors.length
          ? `<div class="list">
      ${d.errors.map((/** @type {any} */ e) => `<div class="list-row"><span><span class="tag bad">error</span> ${esc(e.error ?? '')}</span><span class="fine">${esc(when(e.t))}</span><span class="sub">${esc(carrier(e.carrier))} · ${esc(e.page ?? '')}</span></div>`).join('')}
      ${d.problems
        .slice(0, 120)
        .map(
          (/** @type {any} */ x) =>
            `<div class="list-row"><span><span class="tag ${x.result === 'failed' ? 'bad' : 'warn'}">${esc(x.result)}</span> ${esc(x.label ?? '?')}</span><span class="fine">${esc(when(x.t))}</span><span class="sub">${esc(carrier(x.carrier))} · ${esc(x.step ?? x.page ?? '')}${x.reason ? ` · ${esc(x.reason)}` : ''}</span></div>`,
        )
        .join('')}
      </div>`
          : '<p class="empty">Every field the fill tried, it set.</p>',
    })}
    ${card({
      span: 6,
      title: 'Problem reports',
      tone: d.reports.length ? 'bad' : undefined,
      body: d.reports.length
        ? `<div class="list">${d.reports
            .map(
              (/** @type {any} */ r) => `
      <div class="list-row"><span>${esc(r.text || '(no text)')}</span><span class="fine">${esc(when(r.t))}</span><span class="sub">${esc(carrier(r.carrier))} · ${esc(r.page ?? '')}${r.run ? ` · its fill: ${n0(r.run.filled)} filled, ${n0(r.run.failed)} failed, ${n0(r.run.leftRequired)} left${r.run.blockers?.length ? `, held by ${esc(r.run.blockers.join('; '))}` : ''}` : ' · no fill on its page in the 5 minutes before'}</span></div>`,
            )
            .join('')}</div>`
        : '<p class="empty">The agent reported nothing on this quote.</p>',
    })}
    ${card({
      span: 12,
      title: 'Timeline',
      aside: `<span class="fine">${n0(d.timelineTotal)} events${d.timelineTotal > d.timeline.length ? `, first ${n0(d.timeline.length)} shown` : ''}</span>`,
      body: `<details class="timeline"><summary>Show every page, fill, change and click in order</summary>
      <div class="table-wrap"><table><thead><tr><th>Time</th><th class="n">+s</th><th>Carrier</th><th>What</th></tr></thead><tbody>
      ${d.timeline.map((/** @type {any} */ t) => `<tr class="t-${esc(t.type)}"><td class="mono">${esc(when(t.t))}</td><td class="n">${esc(t.gapS.toFixed(1))}</td><td>${esc(carrier(t.carrier))}</td><td class="what">${esc(t.text)}</td></tr>`).join('')}
      </tbody></table></div></details>`,
    })}
  </div>`;
}
