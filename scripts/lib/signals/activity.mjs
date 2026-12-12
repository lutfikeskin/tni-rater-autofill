import { receivedAt } from '../daily.mjs';
import { defaultsInForce } from '../agent-defaults.mjs';
import { mask, build, byVersion, tally, top, topGroups } from './keys.mjs';
/** @import { ReportEvent } from './keys.mjs' */

/** @param {ReportEvent[]} events @param {Set<string>} inPeriod */
export function buildActivity(events, inPeriod) {
  // Builds: which version and copy (store zip, unpacked, repository files) logged the period's events.
  const builds = new Map();
  for (const e of events) {
    const k = build(e);
    const b = builds.get(k) ?? {
      version: e.v ?? '?',
      channel: e.channel ?? '?',
      commits: new Set(),
      rules: new Set(),
      events: 0,
      quotes: new Set(),
      agents: new Set(),
      first: receivedAt(e),
      last: receivedAt(e),
    };
    b.events++;
    if (e.commit) b.commits.add(e.commit);
    if (e.rules) b.rules.add(e.rules);
    if (inPeriod.has(e.session)) b.quotes.add(e.session);
    if (e.agent) b.agents.add(e.agent);
    if (receivedAt(e) < b.first) b.first = receivedAt(e);
    if (receivedAt(e) > b.last) b.last = receivedAt(e);
    builds.set(k, b);
  }

  const versions = [...new Set([...builds.values()].map((b) => b.version))].sort(byVersion);
  return {
    newestVersion: versions.at(-1) ?? null,
    builds: [...builds.values()]
      .sort((a, b) => byVersion(b.version, a.version) || b.events - a.events)
      .map((b) => ({
        ...b,
        commits: [...b.commits].sort(),
        rules: [...b.rules].sort(),
        quotes: b.quotes.size,
        agents: [...b.agents].sort(),
      })),
  };
}

/** @param {ReportEvent[]} all @param {ReportEvent[]} events @param {ReportEvent[]} periodAll */
export function reviewActivity(all, events, periodAll, { from, inPeriod, testSessions, n }) {
  // The AI assistant per build: requests, errors (by text) and decisions.
  const ai = new Map();
  for (const e of events.filter((x) => x.type === 'ai_suggest' || x.type === 'ai_decision')) {
    const a = ai.get(build(e)) ?? { requests: 0, errors: new Map(), decisions: new Map() };
    if (e.type === 'ai_suggest') {
      a.requests++;
      if (e.error) tally(a.errors, mask(e.error));
    } else tally(a.decisions, e.decision ?? '?');
    ai.set(build(e), a);
  }

  // The questions Luna left most (ai_leave: carrier, page, question code or label, why), and the TNI
  // rules its decisions cited, by what the agent did with them (audit 2026-11-07, AI-07). The page
  // keeps one label's questions on two pages apart (CodeRabbit on PR #413); ai_leave carries no step.
  const aiLeft = new Map();
  for (const e of events.filter((x) => x.type === 'ai_leave'))
    tally(
      aiLeft,
      `${e.carrier ?? '?'} · ${e.page ?? '?'} · ${e.q ?? mask(e.label ?? '?')} · ${e.leaveWhy ?? '?'}`,
    );
  const aiRules = new Map();
  for (const e of events.filter((x) => x.type === 'ai_decision' && Array.isArray(x.ruleIds)))
    for (const id of e.ruleIds) tally(aiRules, `${id} · ${e.decision ?? '?'}`);

  // Problem reports with their build and the fill around them (5 minutes either side, same quote).
  const near = (r, e) =>
    e.session === r.session && Math.abs(Date.parse(e.t) - Date.parse(r.t)) <= 5 * 60 * 1000;
  const problems = periodAll
    .filter((e) => e.type === 'problem_report')
    .map((r) => {
      const around = all.filter((e) => near(r, e));
      // The fill the report names (`run`, since the panel sends it), else the last one on its page.
      const lastRun =
        (r.run && all.find((e) => e.type === 'fill_run' && e.run === r.run)) ??
        around.filter((e) => e.type === 'fill_run' && e.page === r.page && e.t <= r.t).at(-1);
      return {
        t: r.t,
        test: testSessions.has(r.session),
        agent: r.agent ?? null,
        view: r.view ?? null,
        run: r.run ?? null,
        version: r.v ?? null,
        channel: r.channel ?? null,
        commit: r.commit ?? null,
        carrier: r.carrier ?? null,
        page: r.page ?? null,
        session: r.session ?? null,
        text: String(r.text ?? '').trim(),
        fillRuns: around.filter((e) => e.type === 'fill_run').length,
        fillErrors: around.filter((e) => e.type === 'fill_error').map((e) => mask(e.error)),
        lastRun: lastRun
          ? {
              blockers: (lastRun.blockerList ?? []).map((x) =>
                mask(typeof x === 'string' ? x : JSON.stringify(x)),
              ),
              advanced: lastRun.advanced ?? null,
              filled: lastRun.filled ?? null,
              unknown: lastRun.unknown ?? null,
            }
          : null,
      };
    });

  // Crashes in the panel (client_error), by build and message; test runs too.
  const crashes = new Map();
  for (const e of periodAll.filter((x) => x.type === 'client_error'))
    tally(
      crashes,
      `${build(e)} · ${e.where ?? 'panel'} · ${mask(e.error)}${e.stack?.[0] ? ` @ ${e.stack[0]}` : ''}`,
    );

  // The settings in force for each quote: its last agent_settings; how many quotes had each on.
  const lastSettings = new Map();
  for (const e of events)
    if (e.type === 'agent_settings' && inPeriod.has(e.session) && e.values)
      lastSettings.set(e.session, e.values);
  const settingsOn = new Map();
  for (const v of lastSettings.values())
    for (const [k, x] of Object.entries(v))
      tally(settingsOn, typeof x === 'boolean' ? (x ? `${k} on` : `${k} off`) : `${k}: ${x}`);

  // agent defaults: the agents' own defaults the period's quotes were filled with.
  // Read from all the events, so a quote of the period whose settings arrived before it keeps them.
  const ownDefaults = defaultsInForce(all, inPeriod);

  // Buttons the agents clicked themselves, per quote; checks they dismissed; where answers came from.
  const clicks = new Map();
  for (const e of events.filter((x) => x.type === 'agent_click')) {
    const k = `${e.carrier} ${e.page}${e.step ? ` › ${e.step}` : ''}: "${mask(e.text)}"`;
    (clicks.get(k) ?? clicks.set(k, new Set()).get(k)).add(e.session);
  }
  const dismissed = new Map();
  for (const e of events.filter((x) => x.type === 'check_dismissed')) {
    const k = `${e.carrier} ${e.page}: "${mask(e.label)}" (${e.mark ?? '?'})`;
    (dismissed.get(k) ?? dismissed.set(k, new Set()).get(k)).add(e.session);
  }
  const sources = new Map();
  const sourceOnce = new Set();
  for (const e of events.filter(
    (x) => x.type === 'fill_field' && x.result === 'filled' && x.source,
  )) {
    const once = `${e.session}|${e.page}|${e.view ?? ''}|${e.key ?? e.q ?? ''}`;
    if (sourceOnce.has(once)) continue;
    sourceOnce.add(once);
    tally(sources, `${e.source}${e.review ? ' (review mode)' : ''}`);
  }
  const platforms = new Map();
  for (const e of events.filter(
    (x) => x.type === 'intake_loaded' && inPeriod.has(x.session) && x.platform,
  ))
    tally(platforms, `${e.platform.os ?? '?'} · Chrome ${e.platform.chrome ?? '?'}`);

  // Events lost on the way: what a computer's log dropped (usage_lost), and gaps in each install's
  // numbers (`seq`) among the events received.
  const lostLocally = periodAll
    .filter((e) => e.type === 'usage_lost')
    .reduce((x, e) => x + (Number(e.count) || 0), 0);
  // Gaps are found over every event received, but counted only when the event after the gap
  // falls in the period, so an old gap does not come back every week.
  const bySeq = new Map();
  for (const e of all) {
    if (!e.install || !Number.isSafeInteger(e.seq)) continue;
    const seqs = bySeq.get(e.install) ?? bySeq.set(e.install, new Map()).get(e.install);
    const at = receivedAt(e);
    if (!seqs.has(e.seq) || at < seqs.get(e.seq)) seqs.set(e.seq, at);
  }
  let missing = 0;
  for (const seqs of bySeq.values()) {
    const sorted = [...seqs].sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < sorted.length; i++)
      if (!from || sorted[i][1] >= from) missing += sorted[i][0] - sorted[i - 1][0] - 1;
  }

  return {
    ai: [...ai]
      .sort((a, b) => byVersion(b[0], a[0]))
      .map(([b, a]) => ({
        build: b,
        requests: a.requests,
        errors: top(a.errors, 5),
        decisions: Object.fromEntries(a.decisions),
      })),
    aiLeft: top(aiLeft, n),
    aiRules: top(aiRules, n),
    problems,
    crashes: top(crashes, n),
    settings: { quotes: lastSettings.size, on: top(settingsOn, 30) },
    ownDefaults,
    agentClicks: topGroups(clicks, n),
    dismissed: topGroups(dismissed, n),
    sources: top(sources, 10),
    platforms: top(platforms, 10),
    lost: { locally: lostLocally, installs: bySeq.size, missingInSeq: missing },
  };
}
