import { snap } from './snapshot.js';
import { n0, card, table } from './display.js';
import { ago, dur } from './format.js';
import { esc, meter, sparkline } from './charts.js';

export function server() {
  const lf = snap.liveFacts;
  const live = snap.live;
  const gh = snap.github;
  const hist = snap.liveHistory ?? [];
  const luna = lf?.luna;
  return `<div class="grid">
    ${card({
      span: 4,
      title: 'Health',
      tone: live && live.status !== 'ok' ? 'bad' : undefined,
      body: lf
        ? `
      <div class="list">
        <div class="list-row"><span><span class="dotmark ${live.status === 'ok' ? 'good live' : 'bad'}"></span>Status</span><b>${esc(live.status)}</b></div>
        <div class="list-row"><span>Deployed server</span><b>${live.match === 'same' ? '<span class="tag good">this checkout</span>' : live.match === 'different' ? '<span class="tag bad">different: redeploy</span>' : '<span class="tag">unknown</span>'}</b><span class="sub mono">${esc(live.server ?? '')}</span></div>
        <div class="list-row"><span>Up since</span><b>${esc(dur(lf.uptimeS))}</b><span class="sub">${esc(lf.startedAt)}</span></div>
        <div class="list-row"><span>Requests · 5xx · exceptions</span><b class="num">${n0(lf.requests)} · ${n0(lf.errors)} · ${n0(lf.exceptions)}</b></div>
        <div class="list-row"><span>Events accepted · duplicates · refused</span><b class="num">${n0(lf.accepted)} · ${n0(lf.duplicates)} · ${n0(lf.rejected)}</b><span class="sub">since the last restart; last stored ${esc(ago(lf.lastStoredAt))}</span></div>
      </div>`
        : `<p class="read">${esc(snap.offline ? 'Offline.' : (live?.detail ?? 'Not read yet.'))}</p>`,
    })}
    ${card({
      span: 4,
      title: 'Room and budget',
      body: lf
        ? `
      <div class="kpi"><span class="eyebrow">Disk free on the volume</span><span class="kpi-value">${n0(lf.freeMB)}<small>MB · uploads refused under ${n0(lf.guardMB)}</small></span></div>
      ${meter(lf.freeMB && lf.guardMB ? Math.min(1, lf.guardMB / lf.freeMB) : 0, { tone: lf.freeMB < lf.guardMB * 2 ? 'bad' : 'brand', title: 'The guard against what is free' })}
      <p class="fine">The bar is the guard's share of the free space: full means uploads stop.</p>
      ${
        luna
          ? `<div class="kpi"><span class="eyebrow">Luna today (${esc(luna.day ?? '')})</span><span class="kpi-value">${n0(luna.requests)}<small>of ${n0(luna.limit)} requests</small></span></div>
      ${meter(luna.requestShare, { tone: luna.requestShare >= 0.8 ? 'bad' : 'brand' })}
      <div class="kpi"><span class="eyebrow">Tokens</span><span class="kpi-value">${n0(luna.tokens)}<small>of ${n0(luna.budget)}</small></span></div>
      ${meter(luna.tokenShare, { tone: luna.tokenShare >= 0.8 ? 'bad' : 'brand' })}`
          : '<p class="fine">Luna is off on the server (no OpenAI key).</p>'
      }`
        : '<p class="empty">Not read.</p>',
    })}
    ${card({
      span: 4,
      title: 'Polls',
      body: `
      <h3>Events accepted between polls</h3>${sparkline(
        hist.map((/** @type {any} */ p) => p.accepted),
        { label: 'Accepted per poll' },
      )}
      <h3>Answer time (ms)</h3>${sparkline(
        hist.map((/** @type {any} */ p) => p.ms),
        { tone: 'good', label: 'Answer time per poll' },
      )}
      <p class="fine">${hist.length} polls kept since this page's server started; every ${Math.round((snap.livePollMs ?? 15000) / 1000)} s.</p>`,
    })}
    ${card({
      span: 6,
      title: 'Requests by route',
      body: lf
        ? table(
            lf.routes,
            [
              ['route', 'Route'],
              ['total', 'Requests', 'n'],
              ['refused', '4xx', 'n'],
              ['errors', '5xx', 'n'],
            ],
            { nKey: '_' },
          ) +
          (lf.rejects.length
            ? `<h3>Refusal reasons</h3>${table(
                lf.rejects.map(([k, v]) => ({ k, v })),
                [
                  ['k', 'Reason'],
                  ['v', 'Events', 'n'],
                ],
                { nKey: '_' },
              )}`
            : '')
        : '<p class="empty">Not read.</p>',
    })}
    ${card({
      span: 6,
      title: 'GitHub',
      aside: gh?.ok ? `<span class="fine">${n0(gh.openIssues)} open issues</span>` : '',
      body: gh?.ok
        ? `
      <h3>Pull requests</h3>
      <div class="list">${gh.prs.map((/** @type {any} */ p) => `<div class="list-row"><span>#${p.number} ${esc(p.title)}</span><span class="tag ${p.checks === 'passing' ? 'good' : p.checks === 'failing' ? 'bad' : p.checks === 'running' ? 'warn' : ''}">${esc(p.checks)}</span><span class="sub">${esc(p.branch)}${p.draft ? ' · draft' : ''}${p.review ? ` · ${esc(p.review.toLowerCase().replace(/_/g, ' '))}` : ''} · ${esc(ago(p.updatedAt))}</span></div>`).join('') || '<p class="empty">No open pull requests.</p>'}</div>
      <h3>Review issues</h3>
      <div class="list">${gh.reviewIssues.map((/** @type {any} */ i) => `<div class="list-row"><span>#${i.number} ${esc(i.title)}</span><span class="tag ${i.kind === 'daily' ? 'warn' : 'blue'}">${esc(i.kind)}</span><span class="sub">updated ${esc(ago(i.updatedAt))}</span></div>`).join('') || '<p class="empty">None open: every review has been read.</p>'}</div>
      <h3>Workflow runs</h3>
      <div class="list">${gh.runs.map((/** @type {any} */ r) => `<div class="list-row"><span>${esc(r.name)} · ${esc(r.branch)}</span><span class="tag ${r.conclusion === 'success' ? 'good' : r.conclusion === 'failure' ? 'bad' : r.status !== 'completed' ? 'warn' : ''}">${esc(r.conclusion ?? r.status)}</span><span class="sub">${esc(r.event)} · ${esc(ago(r.createdAt))}</span></div>`).join('')}</div>`
        : `<p class="read">${esc(snap.offline ? 'Offline.' : (gh?.error ?? 'Not read yet.'))}</p>`,
    })}
  </div>`;
}
