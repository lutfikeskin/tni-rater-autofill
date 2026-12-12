// The control center's state, shared by its web page and its terminal screen
// (docs/control-center.md): the usage server polled, the pulled log summarized, the warehouse's
// analytics, GitHub, the findings, and the action runner. Each part refreshes on its own clock;
// `snapshot()` is everything as it stands, and `on()` says when something changed.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTestList } from '../signals/test-sessions.mjs';
import { liveFacts, liveHistory, readLive } from './live.mjs';
import { opsReader } from './ops.mjs';
import { ANALYTICS, runAnalytics } from './analytics.mjs';
import { readGithub } from './github.mjs';
import { findings } from './findings.mjs';
import { actionList, actionRunner } from './actions.mjs';
import { lookup, quoteReaders, quoteRecord } from './lookup.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEFAULT_TIME_ZONE = 'America/New_York';
const SQLS = Object.fromEntries(Object.entries(ANALYTICS).map(([k, a]) => [k, a.sql]));

/**
 * Reads the control center's command-line options (both screens take the same).
 * @param {string[]} argv
 */
export function centerOptions(argv) {
  /** @param {string} name */
  const opt = (name) => {
    const i = argv.indexOf(`--${name}`);
    if (i < 0) return null;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`--${name} needs a value.`);
    return v;
  };
  const dataDir = path.resolve(opt('data') ?? path.join(ROOT, 'server-data'));
  const tz = opt('tz') ?? DEFAULT_TIME_ZONE;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { throw new Error(`--tz ${tz}: not a time zone.`); }
  return {
    dataDir,
    tests: opt('tests') ? path.resolve(/** @type {string} */ (opt('tests'))) : null,
    timeZone: tz,
    port: Number(opt('port') ?? 8790),
    offline: argv.includes('--offline'),
  };
}

/**
 * @param {{dataDir: string, tests?: string|null, timeZone?: string, offline?: boolean, livePollMs?: number, githubPollMs?: number, opsPollMs?: number}} opts
 *   offline: no usage server or GitHub (the data on disk only)
 */
export function createCenter({ dataDir, tests = null, timeZone = DEFAULT_TIME_ZONE, offline = false, livePollMs = 15_000, githubPollMs = 120_000, opsPollMs = 60_000 }) {
  const list = readTestList({ tests });
  const testFile = list.file;
  const history = liveHistory();
  const readOps = opsReader(dataDir);
  const warehouseFile = path.join(dataDir, 'warehouse.duckdb');
  const runner = actionRunner({ dataDir, tests: testFile });
  /** @type {Set<(part: string) => void>} */
  const listeners = new Set();
  const changed = (/** @type {string} */ part) => { for (const l of listeners) l(part); };

  /** @type {any} */
  const state = { live: null, liveFacts: null, ops: null, analytics: null, github: null, errors: {} };
  let warehouseStamp = '';
  /** @type {NodeJS.Timeout[]} */
  const timers = [];

  const guard = async (/** @type {string} */ part, /** @type {() => Promise<void>|void} */ fn) => {
    try { await fn(); delete state.errors[part]; } catch (e) { state.errors[part] = String(/** @type {any} */ (e)?.message ?? e).slice(0, 200); }
    changed(part);
  };
  const refreshLive = () => guard('live', async () => {
    state.live = history.add(await readLive());
    state.liveFacts = liveFacts(state.live);
  });
  const refreshOps = () => guard('ops', () => { state.ops = readOps({ testIntakes: list.intakes, testAgents: list.agents, timeZone }); });
  const refreshAnalytics = (force = false) => guard('analytics', async () => {
    const stamp = fs.existsSync(warehouseFile) ? String(fs.statSync(warehouseFile).mtimeMs) : 'none';
    if (!force && stamp === warehouseStamp && state.analytics) return;
    warehouseStamp = stamp;
    const [analytics] = await Promise.all([
      runAnalytics(warehouseFile, { timeZone }),
      stamp === 'none' ? null : quoteReaders(),
    ]);
    state.analytics = analytics;
  });
  const refreshGithub = () => guard('github', async () => { state.github = await readGithub(); });

  // After an action that changes the data, read it again.
  runner.on(({ run, done }) => {
    changed('actions');
    if (done && run.status === 'ok' && actionList().find((a) => a.id === run.action)?.refresh) {
      refreshOps();
      refreshAnalytics(true);
    }
  });

  return {
    async start() {
      await Promise.all([offline ? null : refreshLive(), refreshOps(), refreshAnalytics(), offline ? null : refreshGithub()]);
      if (!offline) {
        timers.push(setInterval(refreshLive, livePollMs), setInterval(refreshGithub, githubPollMs));
      }
      timers.push(setInterval(refreshOps, opsPollMs), setInterval(() => refreshAnalytics(), opsPollMs));
      for (const t of timers) t.unref();
    },
    stop() { for (const t of timers) clearInterval(t); runner.stop(); },
    refresh: async () => { await Promise.all([offline ? null : refreshLive(), refreshOps(), refreshAnalytics(true), offline ? null : refreshGithub()]); },
    snapshot() {
      return {
        at: new Date().toISOString(), timeZone, offline, livePollMs,
        config: { dataDir, testList: testFile, testListWarning: list.warning, warehouse: fs.existsSync(warehouseFile) ? { file: warehouseFile, modifiedAt: fs.statSync(warehouseFile).mtime.toISOString() } : null },
        live: state.live, liveFacts: state.liveFacts, liveHistory: history.points(),
        ops: state.ops, analytics: state.analytics ? { ...state.analytics, sqls: SQLS } : null, github: state.github,
        findings: findings({ live: offline ? null : state.live, liveFacts: state.liveFacts, ops: state.ops, analytics: state.analytics }),
        actions: actionList(), runs: runner.runs().map(({ lines, ...r }) => ({ ...r, tail: lines.slice(-200) })),
        errors: state.errors,
      };
    },
    runner,
    /** The quotes an intake hash, deal id, session, fill run or problem report id names (lookup.mjs). */
    lookup: (/** @type {unknown} */ q) => lookup(warehouseFile, q),
    /** Everything the warehouse holds of one quote. */
    quote: (/** @type {string} */ session) => quoteRecord(warehouseFile, session),
    /** @param {(part: string) => void} fn */
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
