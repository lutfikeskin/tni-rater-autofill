import { isRenameShape } from '../../src/kit/rename-shape.js';

// Daily alert thresholds and findings shared with the control center.
// The daily job supplies agent events only. See daily.mjs for reporting policy.
export const ALERTS = {
  // A carrier page that reads as changed (a fill_run's pageChanged, or a known question renamed) on
  // at least this many installs: one agent's odd quote is noise, two agents' a redesign.
  pageChangeInstalls: 2,
  // A known question renamed on a carrier's page (a fill_run's renamed) on at least this many
  // installs: said as its own line, for the one install that meets it first, and the page-changed
  // alert above keeps its two. (Proposed, for the maintainer to tune.)
  renameInstalls: 1,
  // The newest version of a channel in the period (store, unpacked) failing more fields per 100
  // filled than that channel's version before it, by at least this many points, with at least
  // minFilled fields filled on each (fewer on the newest: nothing said yet).
  failedRiseBy: 3,
  minFilled: 200,
  // The share of the period's sessions with a crash (client_error), with at least minSessions.
  crashShare: 0.02,
  minSessions: 20,
  // Events the panels lost before uploading them (usage_lost), in all.
  lostEvents: 50,
};

// The alerts in `events` (the period's, test runs left out), each { kind, ... } as commentBody says it.
export function alerts(events, limits = ALERTS) {
  const out = [];
  // fill_run events of a fill (not a stop page's, which fills nothing).
  const runs = events.filter((e) => e.type === 'fill_run' && e.auto !== 'stop');
  const changed = new Map();
  for (const e of runs) {
    if (!(e.pageChanged === true || (Array.isArray(e.renamed) && e.renamed.length > 0))) continue;
    const key = JSON.stringify([e.carrier ?? null, e.page ?? null]);
    const c = changed.get(key) ?? {
      kind: 'page-changed',
      carrier: e.carrier ?? null,
      page: e.page ?? null,
      installs: new Set(),
      runs: 0,
    };
    if (e.install) c.installs.add(e.install);
    c.runs++;
    changed.set(key, c);
  }
  for (const c of changed.values())
    if (c.installs.size >= limits.pageChangeInstalls) out.push({ ...c, installs: c.installs.size });
  // A known question renamed (field -> now), by carrier, page and step (a one-address carrier's
  // page): the weekly review proposes its fieldAliases line (renamesToReview in
  // scripts/lib/signals.mjs); this is the day's heads-up.
  const renamed = new Map();
  for (const e of runs) {
    // One run counts once per rename, however many boxes of it showed it.
    const seen = new Set();
    for (const x of Array.isArray(e.renamed) ? e.renamed : []) {
      if (!x || typeof x !== 'object' || typeof x.field !== 'string') continue;
      const now = typeof x.now === 'string' && x.now ? x.now : null;
      // Masked shapes of one field are one line (an id with random letters differs every load).
      const key = JSON.stringify([
        e.carrier ?? null,
        e.page ?? null,
        e.step ?? null,
        x.field,
        isRenameShape(now) ? 'shape' : now,
      ]);
      if (seen.has(key)) continue;
      seen.add(key);
      const c = renamed.get(key) ?? {
        kind: 'renamed',
        carrier: e.carrier ?? null,
        page: e.page ?? null,
        step: e.step ?? null,
        field: x.field,
        now,
        installs: new Set(),
        runs: 0,
      };
      if (e.install) c.installs.add(e.install);
      c.runs++;
      renamed.set(key, c);
    }
  }
  for (const c of renamed.values())
    if (c.installs.size >= limits.renameInstalls) out.push({ ...c, installs: c.installs.size });
  // Each channel's versions (a developer's unpacked copy is never weighed against agents' store
  // build), the newest first, whatever was filled on it: the newest against the one before it
  // (CodeRabbit on PR #433).
  const channels = new Map();
  for (const e of runs) {
    const channel = e.channel ?? null;
    const versions = channels.get(channel) ?? new Map();
    const v = String(e.v ?? '?');
    const b = versions.get(v) ?? {
      build: `${v}${channel ? ` ${channel}` : ''}`,
      v,
      filled: 0,
      failed: 0,
    };
    b.filled += Number(e.filled) || 0;
    b.failed += Number(e.failed) || 0;
    versions.set(v, b);
    channels.set(channel, versions);
  }
  const version = (v) => v.split('.').map((n) => Number(n) || 0);
  const newer = (a, b) => {
    const x = version(a.v),
      y = version(b.v);
    for (let i = 0; i < Math.max(x.length, y.length); i++)
      if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
    return 0;
  };
  const rate = (b) => Math.round((b.failed / b.filled) * 1000) / 10;
  for (const versions of channels.values()) {
    const [latest, before] = [...versions.values()].sort((a, b) => newer(b, a));
    if (!latest || !before || latest.filled < limits.minFilled || before.filled < limits.minFilled)
      continue;
    if (rate(latest) - rate(before) >= limits.failedRiseBy)
      out.push({
        kind: 'failed-rise',
        build: latest.build,
        rate: rate(latest),
        before: before.build,
        beforeRate: rate(before),
      });
  }
  const sessions = new Set(events.map((e) => e.session).filter(Boolean));
  const crashed = new Set(
    events
      .filter((e) => e.type === 'client_error')
      .map((e) => e.session)
      .filter(Boolean),
  );
  if (sessions.size >= limits.minSessions && crashed.size / sessions.size >= limits.crashShare)
    out.push({ kind: 'crashes', crashed: crashed.size, sessions: sessions.size });
  const lost = events
    .filter((e) => e.type === 'usage_lost')
    .reduce((n, e) => n + (Number(e.count) || 0), 0);
  if (lost >= limits.lostEvents) out.push({ kind: 'lost', count: lost });
  return out;
}
