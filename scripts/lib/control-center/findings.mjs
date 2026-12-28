// Findings in plain words, from the control center's numbers (docs/control-center.md). Each is a
// sentence with the counts it rests on, made only from rows the queries returned; a group under
// MIN_N quotes never makes a finding. `level`: alert (needs action), watch (worth a look), info.

import { MIN_N } from './analytics.mjs';

/**
 * @typedef {{level: 'alert'|'watch'|'info', area: string, report?: string, text: string}} Finding
 */

const pct = (/** @type {number} */ x) => `${Math.round(x * 10) / 10}%`;
const CARRIER = /** @type {Record<string, string>} */ ({ geico: 'GEICO', progressive: 'Progressive', amwins: 'AmWINS', 'geico-pa': 'GEICO personal auto', 'progressive-pa': 'Progressive personal auto' });
export const carrierName = (/** @type {string} */ c) => CARRIER[c] ?? c;
const clip = (/** @type {string} */ s, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const hoursSince = (/** @type {string|null|undefined} */ iso, /** @type {number} */ now) => (iso ? (now - Date.parse(iso)) / 3_600_000 : null);

/**
 * @param {{live?: any, liveFacts?: any, ops?: any, analytics?: any, now?: number}} input
 * @returns {Finding[]}
 */
export function findings({ live, liveFacts, ops, analytics, now = Date.now() }) {
  /** @type {Finding[]} */
  const out = [];
  const rows = (/** @type {string} */ name) => analytics?.results?.[name]?.rows ?? [];

  // The server.
  if (live?.status && live.status !== 'ok') out.push({ level: 'alert', area: 'server', text: `Usage server: ${live.status}${live.detail ? ` (${live.detail})` : ''}.` });
  if (live?.match === 'different') out.push({ level: 'alert', area: 'server', text: 'The deployed usage server is not this checkout\'s server: redeploy after merging (it may drop fields the extension sends).' });
  if (liveFacts) {
    if (liveFacts.errors > 0) out.push({ level: 'alert', area: 'server', text: `${liveFacts.errors} answers were 5xx since the server started (${liveFacts.exceptions} exceptions).` });
    if (liveFacts.freeMB !== null && liveFacts.guardMB && liveFacts.freeMB < liveFacts.guardMB * 2) out.push({ level: 'alert', area: 'server', text: `Disk: ${liveFacts.freeMB} MB free, the guard refuses uploads under ${liveFacts.guardMB} MB.` });
    if (liveFacts.luna?.tokenShare >= 0.8 || liveFacts.luna?.requestShare >= 0.8) out.push({ level: 'watch', area: 'server', text: `Luna has used ${pct(100 * Math.max(liveFacts.luna.tokenShare ?? 0, liveFacts.luna.requestShare ?? 0))} of today's limit.` });
    if (liveFacts.rejected > 0) out.push({ level: 'watch', area: 'server', text: `${liveFacts.rejected} events refused since the server started; top reason: ${liveFacts.rejects[0]?.[0] ?? '?'}.` });
  }

  // Agents' activity.
  const quiet = hoursSince(ops?.lastReceived, now);
  if (quiet !== null && quiet >= 48) out.push({ level: 'alert', area: 'usage', text: `No agent event for ${Math.round(quiet)} hours (last at ${ops.lastReceived}).` });
  for (const a of ops?.alerts ?? []) {
    if (a.kind === 'page-changed') out.push({ level: 'alert', area: 'usage', text: `${carrierName(a.carrier)} ${a.page} reads as changed on ${a.installs} computers (${a.runs} fills) this week: check the layout.` });
    else if (a.kind === 'failed-rise') out.push({ level: 'alert', area: 'usage', text: `${a.build} fails ${a.rate} fields per 100 against ${a.beforeRate} on ${a.before}.` });
    else if (a.kind === 'crashes') out.push({ level: 'alert', area: 'usage', text: `Panel crashes in ${a.crashed} of ${a.sessions} sessions this week.` });
    else if (a.kind === 'lost') out.push({ level: 'alert', area: 'usage', text: `${a.count} events lost before upload this week.` });
  }
  const worstFill = (ops?.fills ?? []).filter((/** @type {any} */ f) => f.filled >= 200).sort((/** @type {any} */ a, /** @type {any} */ b) => b.failedPer100 - a.failedPer100)[0];
  if (worstFill && worstFill.failedPer100 >= 3) out.push({ level: 'watch', area: 'usage', text: `${carrierName(worstFill.carrier)} fails ${worstFill.failedPer100} fields per 100 filled this week (${worstFill.failed} of ${worstFill.filled}).` });

  // The warehouse.
  // '0 so far' and 'thin' (too few quotes on current rules) are no evidence of a fix: they stay watched.
  const RESOLVED = new Set(['fixed', 'improved', 'not seen now']);
  const corrected = rows('topCorrected').filter((/** @type {any} */ r) => {
    if (r.status) {
      if (RESOLVED.has(r.status)) return false;
      if (r.now_autofilled >= MIN_N) return r.now_pct >= 25 || r.status === 'worse';
      return r.autofilled_quotes >= MIN_N && r.corrected_pct >= 25;
    }
    return r.autofilled_quotes >= MIN_N && r.corrected_pct >= 25;
  });
  for (const r of corrected.slice(0, 3)) {
    const rule = r.rule_source ? `, a ${r.rule_source} rule` : '';
    if (r.status && r.now_autofilled >= MIN_N) {
      const on = r.current_version ? ` on ${r.current_version}` : ' on current rules';
      const prev = r.earlier_autofilled >= MIN_N && r.earlier_pct != null
        ? (r.status === 'worse' ? `, up from ${pct(r.earlier_pct)} earlier` : `, ${pct(r.earlier_pct)} earlier`)
        : '';
      out.push({ level: 'watch', area: 'rules', report: 'topCorrected', text: `${carrierName(r.carrier)} “${clip(r.label || '(no label)')}”: agents change autofill's answer on ${pct(r.now_pct)} of quotes${on} (${r.now_corrected} of ${r.now_autofilled})${prev}${rule}.` });
    } else {
      const nowNote = r.status && r.now_autofilled > 0 ? ` (${r.now_corrected} of ${r.now_autofilled}${r.current_version ? ` on ${r.current_version}` : ' on current rules'})` : '';
      out.push({ level: 'watch', area: 'rules', report: 'topCorrected', text: `${carrierName(r.carrier)} “${clip(r.label || '(no label)')}”: agents change autofill's answer on ${pct(r.corrected_pct)} of quotes (${r.corrected_quotes} of ${r.autofilled_quotes})${nowNote}${rule}.` });
    }
  }
  const fixedCorrected = rows('topCorrected').filter((/** @type {any} */ r) => (r.status === 'fixed' || r.status === 'improved') && r.now_autofilled >= MIN_N && r.earlier_autofilled >= MIN_N);
  for (const r of fixedCorrected.slice(0, 2)) {
    const on = r.current_version ? ` on ${r.current_version}` : ' on current rules';
    out.push({ level: 'info', area: 'rules', report: 'topCorrected', text: `${carrierName(r.carrier)} “${clip(r.label || '(no label)')}”: agent changes dropped from ${pct(r.earlier_pct)} (${r.earlier_corrected} of ${r.earlier_autofilled}) to ${pct(r.now_pct)}${on} (${r.now_corrected} of ${r.now_autofilled}).` });
  }
  const fixedLeft = rows('leftToAgent').filter((/** @type {any} */ r) => r.status === 'fixed' && r.earlier_left >= MIN_N && r.now_autofilled >= MIN_N);
  for (const r of fixedLeft.slice(0, 2)) {
    const on = r.current_version ? ` on ${r.current_version}` : ' on current rules';
    out.push({ level: 'info', area: 'rules', report: 'leftToAgent', text: `${carrierName(r.carrier)} “${clip(r.label || '(no label)')}”: autofill now answers it${on} (${r.now_autofilled} quotes, 0 left; was left to the agent on ${r.earlier_left} earlier).` });
  }
  const std = rows('ruleSources').find((/** @type {any} */ r) => r.rule_source === 'standard');
  const intake = rows('ruleSources').find((/** @type {any} */ r) => r.rule_source === 'intake');
  if (std && intake && std.n >= MIN_N && intake.n >= MIN_N && std.corrected_pct > 2 * intake.corrected_pct) {
    out.push({ level: 'info', area: 'rules', report: 'ruleSources', text: `TNI standards are changed ${Math.round((std.corrected_pct / intake.corrected_pct) * 10) / 10}× as often as answers read from the intake (${pct(std.corrected_pct)} of ${std.n} against ${pct(intake.corrected_pct)} of ${intake.n}).` });
  }
  const h2h = rows('headToHead')[0];
  if (h2h?.n >= MIN_N) out.push({ level: 'info', area: 'premiums', text: `On ${h2h.n} quotes priced by both, GEICO came back lower ${h2h.geico_lower} times and Progressive ${h2h.progressive_lower}; the gap's median is ${Math.round((h2h.median_gap_ratio - 1) * 100)}% ($${h2h.median_gap_dollars.toLocaleString('en-US')}).` });
  else if (h2h?.n > 0) out.push({ level: 'info', area: 'premiums', text: `Only ${h2h.n} quotes have annual premiums from both GEICO and Progressive: too few to say which is lower.` });
  const declines = rows('funnel').filter((/** @type {any} */ r) => r.n >= MIN_N).sort((/** @type {any} */ a, /** @type {any} */ b) => b.declined_pct - a.declined_pct)[0];
  if (declines?.declined_pct >= 5) out.push({ level: 'info', area: 'quotes', report: 'funnel', text: `${carrierName(declines.carrier)} declines ${pct(declines.declined_pct)} of the quotes taken to it (${declines.declined} of ${declines.n}).` });
  const states = rows('states').filter((/** @type {any} */ r) => r.n >= MIN_N && r.state !== '(none)').sort((/** @type {any} */ a, /** @type {any} */ b) => b.declined_pct - a.declined_pct)[0];
  if (states?.declined_pct >= 15) out.push({ level: 'watch', area: 'quotes', report: 'states', text: `${states.state} quotes are declined somewhere ${pct(states.declined_pct)} of the time (${states.n} quotes), the most of any state.` });
  const times = rows('quoteTime').filter((/** @type {any} */ r) => r.n >= MIN_N);
  if (times.length >= 2) {
    const sorted = [...times].sort((a, b) => a.median_min - b.median_min);
    out.push({ level: 'info', area: 'quotes', report: 'quoteTime', text: `A done quote takes a median ${sorted[0].median_min} min on ${carrierName(sorted[0].carrier)} and ${sorted.at(-1).median_min} min on ${carrierName(sorted.at(-1).carrier)}.` });
  }
  const noInitials = rows('agents').find((/** @type {any} */ r) => r.agent === '(no initials)');
  const total = rows('agents').reduce((/** @type {number} */ s, /** @type {any} */ r) => s + r.n, 0);
  if (noInitials && total && noInitials.n / total >= 0.1) out.push({ level: 'watch', area: 'agents', text: `${noInitials.n} of ${total} quotes (${pct((100 * noInitials.n) / total)}) carry no agent initials, so they count for no one.` });
  const [newest, before] = rows('versions').filter((/** @type {any} */ r) => r.n >= MIN_N && r.autofilled >= 500);
  if (newest && before) {
    const d = newest.corrected_pct - before.corrected_pct;
    if (Math.abs(d) >= 0.5) out.push({ level: d > 0 ? 'watch' : 'info', area: 'builds', text: `${newest.version} has agents changing ${pct(newest.corrected_pct)} of autofilled answers, ${d > 0 ? 'up' : 'down'} from ${pct(before.corrected_pct)} on ${before.version}.` });
  }
  const sales = rows('sales')[0];
  if (sales?.known_60d >= MIN_N) out.push({ level: 'info', area: 'sales', text: `${pct(sales.sold_60d_pct)} of new clients bought within 60 days of the quote (${sales.sold_60d} of ${sales.known_60d} whose 60 days have passed).` });
  else if (analytics?.ok && rows('overview')[0]?.deals === 0) out.push({ level: 'watch', area: 'sales', text: 'No Bitrix deals in the warehouse: run Pull Bitrix deals, then Rebuild warehouse, for the sales numbers.' });

  // Freshness.
  const built = rows('overview')[0]?.built_at;
  const pulled = ops?.log?.pulledAt;
  if (built && pulled && Date.parse(pulled) - Date.parse(built) > 3_600_000) out.push({ level: 'watch', area: 'data', text: 'The warehouse is older than the last pull: rebuild it for the analytics to include the newest quotes.' });
  if (analytics && !analytics.ok) out.push({ level: 'watch', area: 'data', text: analytics.error });

  const order = { alert: 0, watch: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
