// Characterization of scripts/lib/control-center/center.mjs (41%) and github.mjs (50%) at
// baseline: the options parser, the checks summary, the GitHub reading with a stand-in gh, and an
// offline center started on an empty data folder.
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { centerOptions, createCenter, DEFAULT_TIME_ZONE } from '../../scripts/lib/control-center/center.mjs';
import { checksOf, readGithub } from '../../scripts/lib/control-center/github.mjs';
import { goldens } from './golden.mjs';

const golden = goldens('control-center');
const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** Replaces machine-specific paths and clock readings with stable names. */
const stable = (value, dir) => JSON.parse(JSON.stringify(value)
  .replaceAll(dir, '<data>').replaceAll(ROOT, '<root>')
  .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<time>'));

test('centerOptions', () => {
  const tries = [
    [],
    ['--data', 'x/data', '--tz', 'Europe/Istanbul', '--port', '9000', '--offline', '--tests', 'x/tests.json'],
    ['--data'],
    ['--data', '--offline'],
    ['--tz', 'Not/AZone'],
  ];
  golden.check('options', tries.map((argv) => {
    try {
      return stable(centerOptions(argv), '/never');
    } catch (e) {
      return e;
    }
  }));
  golden.check('default-tz', DEFAULT_TIME_ZONE);
});

test('checksOf', () => {
  golden.check('checks', [
    checksOf(),
    checksOf([]),
    checksOf([{ conclusion: 'SUCCESS' }, { state: 'success' }]),
    checksOf([{ conclusion: 'success' }, { status: 'in_progress' }]),
    checksOf([{ conclusion: '' }]),
    checksOf([{}]),
    checksOf([{ conclusion: 'failure' }, { status: 'queued' }]),
    checksOf([{ state: 'ERROR' }]),
    checksOf([{ conclusion: 'timed_out' }]),
    checksOf([{ conclusion: 'NEUTRAL' }, { conclusion: 'SKIPPED' }]),
  ]);
});

test('readGithub with a stand-in gh', async () => {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    if (args[0] === 'pr') return [
      { number: 7, title: 'PR seven', headRefName: 'b7', isDraft: true, reviewDecision: 'APPROVED', statusCheckRollup: [{ conclusion: 'SUCCESS' }], updatedAt: '2026-01-01' },
      { number: 8, title: 'PR eight', headRefName: 'b8', isDraft: false, reviewDecision: '', statusCheckRollup: [{ status: 'QUEUED' }], updatedAt: '2026-01-02' },
    ];
    if (args[0] === 'issue') return [
      { number: 1, title: 'Daily', labels: [{ name: 'daily-review' }], updatedAt: '2026-01-03' },
      { number: 2, title: 'Weekly', labels: [{ name: 'weekly-review' }], updatedAt: '2026-01-04' },
      { number: 3, title: 'Other', labels: [], updatedAt: '2026-01-05' },
      { number: 4, title: 'No labels', updatedAt: '2026-01-06' },
    ];
    return Array.from({ length: 11 }, (_, i) => ({ name: `run${i}`, status: 'completed', conclusion: i % 3 === 0 ? 'skipped' : i % 2 ? 'success' : '', headBranch: 'main', createdAt: `2026-01-0${i % 9 + 1}`, event: 'push', databaseId: i }));
  };
  golden.check('github-ok', stable(await readGithub({ run }), '/never'));
  golden.check('github-calls', calls);
  golden.check('github-failed', stable(await readGithub({ run: async () => { throw new Error('gh is not installed'); } }), '/never'));
  golden.check('github-failed-string', stable(await readGithub({ run: async () => { throw 'plain'; } }), '/never'));
});

// The test list is given (`tests`): without one the center reads the main checkout's
// reviews/test-intakes.txt, a local file, and the recording would differ between computers.
test('an offline center on an empty data folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-char-'));
  const tests = path.join(dir, 'test-intakes.txt');
  fs.writeFileSync(tests, '# test runs\nagent: zz\n0123456789abcdef0123\n');
  const center = createCenter({ dataDir: dir, offline: true, tests, timeZone: 'UTC' });
  const parts = [];
  const off = center.on((part) => parts.push(part));
  await center.start();
  const first = center.snapshot();
  await center.refresh();
  off();
  center.stop();
  const shape = (snap) => ({
    keys: Object.keys(snap),
    timeZone: snap.timeZone, offline: snap.offline, livePollMs: snap.livePollMs,
    config: stable(snap.config, dir),
    live: snap.live, liveFacts: snap.liveFacts, liveHistory: snap.liveHistory,
    ops: stable(snap.ops, dir), analytics: stable(snap.analytics, dir), github: snap.github,
    findings: stable(snap.findings, dir), actions: snap.actions, runs: snap.runs, errors: stable(snap.errors, dir),
  });
  golden.check('offline-snapshot', shape(first));
  golden.check('offline-parts', parts.sort());
  golden.check('lookup-no-warehouse', stable(await Promise.resolve(center.lookup('abc')).catch((e) => e), dir));
  fs.rmSync(dir, { recursive: true, force: true });
});
