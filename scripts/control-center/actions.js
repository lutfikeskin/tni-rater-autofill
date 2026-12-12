import { snap } from './snapshot.js';
import { card } from './display.js';
import { ago, clock, runProgress } from './format.js';
import { esc } from './charts.js';

export function actions(/** @type {string|null} */ shownRun) {
  const runs = snap.runs ?? [];
  const running = runs.find((/** @type {any} */ r) => r.status === 'running');
  const groups = /** @type {[string, string, string][]} */ ([
    ['reads', 'Reads only', 'Change nothing.'],
    ['local', 'Writes this computer', 'server-data or reviews only.'],
    ['remote', 'Changes something outside', 'Asks you to type a word first.'],
  ]);
  const shown = runs.find((/** @type {any} */ r) => r.id === shownRun) ?? runs[0];
  return `<div class="grid">
    ${groups
      .map(([reach, title, note]) =>
        card({
          span: 4,
          title,
          aside: `<span class="fine">${esc(note)}</span>`,
          tone: reach === 'remote' ? 'warn' : undefined,
          body: `<div class="actions-list" data-reach="${reach}">${snap.actions
            .filter((/** @type {any} */ a) => a.reach === reach)
            .map(
              (/** @type {any} */ a) => `
      <div class="action"><span class="action-title">${esc(a.label)}</span><span class="action-does">${esc(a.does)}</span>
      <button class="${reach === 'remote' ? 'danger-ghost' : reach === 'local' ? 'tinted' : 'ghost'}" data-run="${esc(a.id)}" data-confirm="${esc(a.confirm ?? '')}" data-label="${esc(a.label)}" data-does="${esc(a.does)}" ${running ? 'disabled' : ''}>${a.confirm ? 'Run…' : 'Run'}</button></div>`,
            )
            .join('')}</div>`,
        }),
      )
      .join('')}
    ${card({ span: 8, title: shown ? `${shown.label} · ${shown.status}` : 'Output', aside: running ? '<button class="ghost" data-stop="1">Stop</button>' : '', tone: shown?.status === 'failed' ? 'bad' : shown?.status === 'ok' ? 'good' : undefined, body: shown ? `${progressHtml(shown)}<pre class="console" id="console">${consoleHtml(shown.tail)}</pre><p class="fine">Started ${esc(ago(shown.startedAt))}${shown.endedAt ? ` · ended ${esc(ago(shown.endedAt))}` : ''}${shown.code !== null ? ` · exit ${shown.code}` : ''}</p>` : '<p class="empty">Nothing run yet. One action runs at a time.</p>' })}
    ${card({ span: 4, title: 'Runs', body: runs.length ? `<div class="runs">${runs.map((/** @type {any} */ r) => `<button class="run" data-show="${esc(r.id)}"><span class="tag ${r.status === 'ok' ? 'good' : r.status === 'failed' ? 'bad' : r.status === 'running' ? 'warn' : ''}">${esc(r.status)}</span><span>${esc(r.label)}</span><span class="fine">${esc(ago(r.startedAt))}</span></button>`).join('')}</div>` : '<p class="empty">No runs since this server started.</p>' })}
  </div>`;
}

export const elapsed = (/** @type {any} */ r) =>
  (r.endedAt ? Date.parse(r.endedAt) : Date.now()) - Date.parse(r.startedAt);

/** The run's bar, a segment a step, with its sentence and time. */
export function progressHtml(/** @type {any} */ r) {
  const p = runProgress(r);
  return `<div class="progress" id="progress" data-id="${esc(r.id)}">
    <div class="segs" role="progressbar" aria-label="${esc(r.label)}" aria-valuemin="0" aria-valuemax="${p.steps}" aria-valuenow="${p.done}" aria-valuetext="${esc(p.text)}">${Array.from({ length: p.steps }, (_, i) => `<span class="seg ${p.segment(i + 1)}"></span>`).join('')}</div>
    <p class="progress-meta"><span>${esc(p.text)}</span><span class="fine"><span id="elapsed">${clock(elapsed(r))}</span>${r.lastMs ? ` · last time ${clock(r.lastMs)}` : ''}</span></p>
  </div>`;
}

export const consoleHtml = (/** @type {string[]} */ lines) =>
  (lines ?? [])
    .map((l) =>
      l.startsWith('$ ')
        ? `<span class="cmd">${esc(l)}</span>`
        : /\b(error|failed|refus)/i.test(l)
          ? `<span class="err">${esc(l)}</span>`
          : esc(l),
    )
    .join('\n');

/** The sidebar's line for Actions: the running one, its step and time. */
export const actionsNote = (/** @type {any} */ r) =>
  r
    ? `${r.label}${r.steps > 1 ? ` ${runProgress(r).at}/${r.steps}` : ''} · ${clock(elapsed(r))}`
    : 'idle';
