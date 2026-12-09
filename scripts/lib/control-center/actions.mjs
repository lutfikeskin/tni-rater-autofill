// What the control center can run (docs/control-center.md): a fixed list of the repository's own
// commands, never a command line from a screen. Each says what it touches, so the screens can ask
// before anything leaves this computer. One runs at a time (they read and write the same
// server-data), its output kept for the screens and streamed to them as it comes.
//
// Nothing here reaches a carrier site, and nothing binds, buys, submits, orders or signs: the list
// is the maintenance scripts the docs already describe, with the guards they already have
// (deploy:server deploys only origin's default branch as merged; daily --post only from the main
// checkout).

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * @typedef {'reads'|'local'|'remote'} Reach
 *   reads: changes nothing; local: writes this computer's files (server-data, reviews);
 *   remote: changes something outside it (a GitHub comment, the usage server)
 */

/**
 * @typedef {object} ActionSpec
 * @property {string} label
 * @property {string} does  one line: what it does and what it touches
 * @property {Reach} reach
 * @property {string|null} confirm  the word to type before it runs; null: runs on a click
 * @property {(ctx: ActionContext) => string[][]} steps  each an argv run in turn; a failure stops the rest
 * @property {boolean} [refresh]  the data screens read again after it
 */

/**
 * @typedef {object} ActionContext
 * @property {string} dataDir  server-data (absolute)
 * @property {string|null} tests  the test-run list (absolute), or null
 */

const node = (/** @type {string} */ script, /** @type {string[]} */ ...args) => [process.execPath, path.join(ROOT, 'scripts', script), ...args];
const npm = (/** @type {string[]} */ ...args) => ['npm', ...args];
const testsArg = (/** @type {ActionContext} */ c) => (c.tests ? ['--tests', c.tests] : []);
const pull = (/** @type {ActionContext} */ c) => node('logs-pull.mjs', '--out', c.dataDir);
const bitrix = (/** @type {ActionContext} */ c) => node('bitrix-pull.mjs', '--out', path.join(c.dataDir, 'bitrix', 'deals.json'));
const warehouse = (/** @type {ActionContext} */ c) => node('warehouse.mjs', c.dataDir, ...testsArg(c), '--bitrix', path.join(c.dataDir, 'bitrix', 'deals.json'), '--out', path.join(c.dataDir, 'warehouse.duckdb'));

/** @type {Record<string, ActionSpec>} */
export const ACTIONS = {
  refresh: {
    label: 'Refresh everything', reach: 'local', confirm: null, refresh: true,
    does: 'Pull the usage log, pull Bitrix deals (read-only), rebuild the warehouse. Writes server-data only.',
    steps: (c) => [pull(c), bitrix(c), warehouse(c)],
  },
  pull: {
    label: 'Pull usage log', reach: 'local', confirm: null, refresh: true,
    does: 'npm run pull: download every event from the usage server into server-data/events (whole or nothing).',
    steps: (c) => [pull(c)],
  },
  bitrix: {
    label: 'Pull Bitrix deals', reach: 'local', confirm: null, refresh: true,
    does: 'npm run bitrix: read deals, stages and intake hashes (list/get only) into server-data/bitrix.',
    steps: (c) => [bitrix(c)],
  },
  warehouse: {
    label: 'Rebuild warehouse', reach: 'local', confirm: null, refresh: true,
    does: 'npm run warehouse: rebuild server-data/warehouse.duckdb from the pulled log and deals.',
    steps: (c) => [warehouse(c)],
  },
  serverCheck: {
    label: 'Check deployed server', reach: 'reads', confirm: null,
    does: 'Is the usage server running this checkout\'s server/index.mjs?',
    steps: () => [node('server-check.mjs')],
  },
  deployDryRun: {
    label: 'Deploy check (dry run)', reach: 'reads', confirm: null,
    does: 'npm run deploy:server -- --dry-run: says whether a deploy would go ahead. Deploys nothing.',
    steps: () => [node('deploy-server.mjs', '--dry-run')],
  },
  dailyDry: {
    label: 'Daily review (dry run)', reach: 'reads', confirm: null,
    does: 'npm run daily on the data as pulled, over the last 24 hours: prints the comment it would post, posts nothing.',
    steps: (c) => [node('daily.mjs', '--no-pull', '--data', c.dataDir, '--since', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())],
  },
  review: {
    label: 'Weekly review report', reach: 'local', confirm: null,
    does: 'npm run review: writes reviews/review-<date>.md from the pulled log.',
    steps: (c) => [node('review.mjs', c.dataDir, ...testsArg(c))],
  },
  test: {
    label: 'Run tests', reach: 'local', confirm: null,
    does: 'npm test: the node and vitest suites.',
    steps: () => [npm('test')],
  },
  typecheck: {
    label: 'Type check', reach: 'reads', confirm: null,
    does: 'npm run typecheck: both programs.',
    steps: () => [npm('run', 'typecheck')],
  },
  pushSales: {
    label: 'Push sales page', reach: 'remote', confirm: 'push',
    does: 'npm run push-sales: send v_quote_sales (initials, times, deal ids, stages) to the usage server\'s sales page.',
    steps: (c) => [node('sales-push.mjs', '--warehouse', path.join(c.dataDir, 'warehouse.duckdb'))],
  },
  dailyPost: {
    label: 'Daily review (post)', reach: 'remote', confirm: 'post',
    does: 'npm run daily -- --post: pull, review, and comment on the daily-review issue on GitHub. Main checkout only.',
    steps: () => [node('daily.mjs', '--post')],
  },
  deployServer: {
    label: 'Deploy usage server', reach: 'remote', confirm: 'deploy',
    does: 'npm run deploy:server: deploy origin\'s default branch to Railway and wait for it. Refuses anything else.',
    steps: () => [node('deploy-server.mjs')],
  },
};

const MAX_LINES = 4000;

/**
 * @typedef {object} Run
 * @property {string} id
 * @property {string} action
 * @property {string} label
 * @property {Reach} reach
 * @property {'running'|'ok'|'failed'|'stopped'} status
 * @property {string} startedAt
 * @property {string|null} endedAt
 * @property {number|null} code
 * @property {string[]} lines  stdout and stderr as they came, the last MAX_LINES
 * @property {number} step  the step running, or the last one run (1-based; 0 before the first)
 * @property {number} steps
 * @property {string[]} stepNames  what each step does, for the screens' progress bar
 * @property {number|null} lastMs  how long the last ok run of this action took, or null: a hint shown beside the bar, never its fill
 */

// The data scripts print only when they are done, so a step has no share to show: the screens fill
// the bar a step at a time. Each step is named by its script; the rest by the action.
/** @type {Record<string, string>} */
const STEP_NAMES = { 'logs-pull.mjs': 'Pull usage log', 'bitrix-pull.mjs': 'Pull Bitrix deals', 'warehouse.mjs': 'Rebuild warehouse' };

/**
 * A runner for ACTIONS: one at a time, each run's output kept and announced.
 * @param {ActionContext & {env?: NodeJS.ProcessEnv, spawnImpl?: typeof spawn, history?: number}} ctx
 */
export function actionRunner({ dataDir, tests, env = process.env, spawnImpl = spawn, history = 20 }) {
  /** @type {Run[]} */
  const runs = [];
  /** @type {Set<(e: {run: Run, line?: string, done?: boolean}) => void>} */
  const listeners = new Set();
  /** @type {import('node:child_process').ChildProcess|null} */
  let child = null;
  // Set by stop(): the run stays running until its process has exited, then ends as stopped.
  let stopping = false;
  let seq = 0;
  const emit = (/** @type {{run: Run, line?: string, done?: boolean}} */ e) => { for (const l of listeners) l(e); };
  const current = () => runs.find((r) => r.status === 'running') ?? null;

  /**
   * Starts an action. Throws when it isn't one, when another is running, or when its word wasn't typed.
   * @param {string} name
   * @param {{confirm?: string}} [opts]
   */
  function start(name, { confirm } = {}) {
    const spec = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : null;
    if (!spec) throw Object.assign(new Error(`No such action: ${name}`), { status: 404 });
    const busy = current();
    if (busy || child) throw Object.assign(new Error(`${busy?.label ?? 'The last action'} is still running.`), { status: 409 });
    if (spec.confirm && confirm !== spec.confirm) throw Object.assign(new Error(`Type "${spec.confirm}" to run ${spec.label}: it changes something outside this computer.`), { status: 428 });
    const argvs = spec.steps({ dataDir, tests });
    const last = runs.find((r) => r.action === name && r.status === 'ok' && r.endedAt);
    /** @type {Run} */
    const run = {
      id: `${Date.now().toString(36)}-${++seq}`, action: name, label: spec.label, reach: spec.reach, status: 'running', startedAt: new Date().toISOString(), endedAt: null, code: null, lines: [], step: 0, steps: argvs.length,
      stepNames: argvs.map((a) => STEP_NAMES[path.basename(a[1] ?? '')] ?? spec.label),
      lastMs: last?.endedAt ? Date.parse(last.endedAt) - Date.parse(last.startedAt) : null,
    };
    runs.unshift(run);
    if (runs.length > history) runs.pop();
    const say = (/** @type {string} */ line) => {
      run.lines.push(line);
      if (run.lines.length > MAX_LINES) run.lines.shift();
      emit({ run, line });
    };
    const finish = (/** @type {Run['status']} */ status, /** @type {number|null} */ code) => {
      run.status = status;
      run.code = code;
      run.endedAt = new Date().toISOString();
      child = null;
      stopping = false;
      emit({ run, done: true });
    };
    const next = () => {
      const argv = argvs[run.step];
      if (!argv) return finish('ok', 0);
      run.step++;
      // The script's path relative to the repository: the screens show commands, not this computer's folders.
      say(`$ ${argv.map((a, i) => (i === 0 && a === process.execPath ? 'node' : path.isAbsolute(a) && a.startsWith(ROOT) ? path.relative(ROOT, a) : a)).join(' ')}`);
      // npm is npm.cmd on Windows, which needs a shell; every argument here is fixed, none typed.
      const p = spawnImpl(argv[0], argv.slice(1), { cwd: ROOT, env: { ...env, FORCE_COLOR: '0' }, shell: argv[0] === 'npm' && process.platform === 'win32' });
      child = p;
      let tail = { out: '', err: '' };
      const lines = (/** @type {'out'|'err'} */ k) => (/** @type {Buffer} */ chunk) => {
        const parts = (tail[k] + chunk.toString('utf8')).split(/\r?\n/);
        tail[k] = parts.pop() ?? '';
        for (const l of parts) say(l);
      };
      p.stdout?.on('data', lines('out'));
      p.stderr?.on('data', lines('err'));
      p.on('error', (e) => { say(`! ${e.message}`); finish(stopping ? 'stopped' : 'failed', null); });
      p.on('close', (code, signal) => {
        for (const k of /** @type {const} */ (['out', 'err'])) if (tail[k]) say(tail[k]);
        tail = { out: '', err: '' };
        if (run.status !== 'running') return;
        if (stopping || signal) return finish('stopped', stopping ? code : null);
        if (code !== 0) return finish('failed', code);
        next();
      });
    };
    next();
    return run;
  }

  return {
    start,
    /**
     * Asks the running action to stop (its current step; the rest don't run). The run ends as stopped
     * only once its process has exited, so no other action can start beside it.
     */
    stop() {
      const r = current();
      if (!r || !child) return false;
      if (stopping) return true;
      stopping = true;
      const line = r.reach === 'remote'
        ? '! Stopping. This step changes something outside this computer and may have partly completed: check it before running it again.'
        : '! Stopping: waiting for the process to exit.';
      r.lines.push(line);
      emit({ run: r, line });
      child.kill('SIGTERM');
      return true;
    },
    current,
    runs: () => runs,
    /** @param {(e: {run: Run, line?: string, done?: boolean}) => void} fn */
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/** The list as the screens show it (no argv: those hold this computer's paths). */
export const actionList = () => Object.entries(ACTIONS).map(([id, a]) => ({ id, label: a.label, does: a.does, reach: a.reach, confirm: a.confirm, refresh: !!a.refresh }));
