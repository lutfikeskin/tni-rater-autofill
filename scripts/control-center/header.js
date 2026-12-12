import { $, snap } from './snapshot.js';
import { n0, rowsOf } from './display.js';
import { ago, dur } from './format.js';
import { esc } from './charts.js';
import { actionsNote } from './actions.js';
import { look, short } from './quote.js';

// ——— frame ———

export function head() {
  const live = snap.live;
  const lf = snap.liveFacts;
  const ops = snap.ops;
  const parts = [];
  if (snap.offline)
    parts.push('<span><span class="dotmark"></span>Offline: no usage server</span>');
  else if (live)
    parts.push(
      `<span><span class="dotmark ${live.status === 'ok' ? (live.match === 'different' ? 'warn' : 'good') : 'bad'}"></span>Usage server ${esc(live.status === 'ok' ? (live.match === 'different' ? 'differs from this checkout' : 'healthy') : live.status)}</span>`,
    );
  if (ops) parts.push(`<span>Last agent event ${esc(ago(ops.lastReceived))}</span>`);
  if (ops?.log) parts.push(`<span>Log pulled ${esc(ago(ops.log.pulledAt))}</span>`);
  const ov = rowsOf('overview')[0];
  parts.push(
    `<span>${ov?.built_at ? `Warehouse built ${esc(ago(ov.built_at))}` : 'No warehouse'}</span>`,
  );
  if (ov?.bitrix_pulled_at)
    parts.push(`<span>Bitrix pulled ${esc(ago(ov.bitrix_pulled_at))}</span>`);
  $('#ctx').innerHTML = parts.join('');
  $('#tz').textContent = snap.timeZone;
  const running = (snap.runs ?? []).find((/** @type {any} */ r) => r.status === 'running');
  $('#rule').classList.toggle('busy', !!running);
  const f = snap.findings ?? [];
  const alerts = f.filter((/** @type {any} */ x) => x.level === 'alert').length;
  const note = (
    /** @type {string} */ id,
    /** @type {string} */ text,
    /** @type {string} */ state = '',
  ) => {
    $(`#note-${id}`).textContent = text;
    $(`#tab-${id}`).dataset.state = state;
  };
  note(
    'overview',
    alerts ? `${alerts} need action` : `${f.length} findings`,
    alerts ? 'bad' : f.length ? 'warn' : 'good',
  );
  const sl = rowsOf('sales')[0];
  note(
    'sales',
    sl?.on_a_deal ? `${n0(sl.sold_after_quote)} bought after a quote` : 'no Bitrix',
    sl?.on_a_deal ? '' : 'warn',
  );
  note('lookup', look.record ? `quote ${short(look.session)}` : 'by intake PDF');
  note(
    'analytics',
    snap.analytics?.ok ? `${n0(rowsOf('overview')[0]?.quotes)} quotes` : 'no warehouse',
    snap.analytics?.ok ? '' : 'warn',
  );
  const week = (ops?.totals ?? []).find((/** @type {any} */ x) => x.window === '7d');
  note('usage', ops ? `${n0(week?.quotes)} quotes this week` : 'no log', ops ? '' : 'warn');
  note(
    'server',
    snap.offline
      ? 'offline'
      : live?.status === 'ok'
        ? live.match === 'different'
          ? 'differs: redeploy'
          : `up ${dur(lf.uptimeS)}`
        : (live?.status ?? '…'),
    live?.status === 'ok' && live.match !== 'different' ? 'good' : snap.offline ? '' : 'bad',
  );
  note('actions', actionsNote(running), running ? 'warn' : '');
}
