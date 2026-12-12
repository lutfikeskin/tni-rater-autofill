// Display text shared by the terminal and web control centers. The terminal
// has room for fewer characters and rounds counts to whole numbers.
export const LABELS = /** @type {Record<string, string>} */ ({
  overview: 'Overview',
  sales: 'Sales',
  lookup: 'Quote lookup',
  analytics: 'Analytics',
  usage: 'Usage',
  server: 'Server & repo',
  actions: 'Actions',
});

export const money = (/** @type {unknown} */ n) =>
  typeof n === 'number' && Number.isFinite(n) ? `$${Math.round(n).toLocaleString('en-US')}` : '–';

export const pct = (/** @type {unknown} */ n) =>
  typeof n === 'number' && Number.isFinite(n) ? `${Math.round(n * 10) / 10}%` : '–';

export function ago(/** @type {string|null|undefined} */ iso, now = Date.now(), compact = false) {
  if (!iso) return '–';
  const seconds = (now - Date.parse(iso)) / 1000;
  if (!Number.isFinite(seconds)) return '–';
  if (seconds < 90) return 'just now';
  if (seconds < 5400) return `${Math.round(seconds / 60)}${compact ? 'm' : ' min'} ago`;
  if (seconds < 172800) return `${Math.round(seconds / 3600)}${compact ? 'h' : ' h'} ago`;
  return `${Math.round(seconds / 86400)}${compact ? 'd' : ' days'} ago`;
}

export function dur(/** @type {number} */ seconds) {
  const hours = Math.floor(seconds / 3600);
  if (seconds >= 86400)
    return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`;
  if (seconds >= 3600) return `${hours}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 60)}m`;
}

/** m:ss, or h:mm:ss from an hour. */
export function clock(/** @type {number} */ ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const end = String(seconds % 60).padStart(2, '0');
  if (!hours) return `${minutes}:${end}`;
  return `${hours}:${String(minutes).padStart(2, '0')}:${end}`;
}

/**
 * The commands print only when a step finishes. Show the current step
 * without counting any part of it until it finishes.
 * @param {{ label: string, status: string, step?: number, steps?: number, stepNames?: string[] }} run
 */
export function runProgress(run) {
  const steps = Math.max(1, run.steps ?? 1);
  const at = Math.max(1, Math.min(steps, run.step ?? 1));
  const name = run.stepNames?.[at - 1] ?? run.label;
  const done = run.status === 'ok' ? steps : at - 1;
  let text;
  if (run.status === 'ok') {
    text = steps > 1 ? `All ${steps} steps done` : 'Done';
  } else if (run.status === 'running') {
    text = steps > 1 ? `Step ${at} of ${steps}: ${name}` : `${name}…`;
  } else {
    const reason = run.status === 'failed' ? 'Failed' : 'Stopped';
    const prefix = steps > 1 ? `step ${at} of ${steps}: ` : '';
    text = `${reason} at ${prefix}${name}`;
  }
  function segment(/** @type {number} */ step, pending = '') {
    if (run.status === 'ok' || step < at) return 'done';
    if (step > at) return pending;
    if (run.status === 'running') return 'now';
    return run.status === 'failed' ? 'bad' : 'halt';
  }
  return { steps, at, done, text, segment };
}
