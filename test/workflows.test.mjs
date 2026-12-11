// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8');

// Audit 2026-11-07, QA-13: a failing mock left only log lines, and the Windows run waited for
// someone to dispatch it.
test('a failed mock or replay job keeps what its run left, and the Windows smoke runs nightly', () => {
  const checks = read('checks.yml');
  const browser = checks.slice(checks.indexOf('\n  browser:'));
  assert.match(browser, /- name: Keep what the failed run left\n\s+if: failure\(\)\n\s+uses: actions\/upload-artifact@v4\n\s+with:\n\s+name: \$\{\{ matrix\.name \}\}\n\s+path: \|\n\s+\$\{\{ runner\.temp \}\}\/artifacts\n\s+reviews\/e2e-\*\.md\n\s+retention-days: 7/);
  // The Luna mock writes its screenshots and diagnostics there.
  assert.match(browser, /npm run mock:luna -- "\$RUNNER_TEMP\/artifacts"/);
  // Only the mock and replay jobs keep artifacts.
  assert.equal((checks.match(/upload-artifact/g) ?? []).length, 1);
  const windows = read('windows-smoke.yml');
  assert.match(windows, /on:\n\s+workflow_dispatch:\n\s+schedule:\n\s+- cron: '30 6 \* \* \*'/);
});

test('the Windows smoke runs e2e:extension on both the unpacked copy and the extracted store ZIP', () => {
  const windows = read('windows-smoke.yml');
  const step = windows.slice(
    windows.indexOf('- name: Packaged extension with the Node replay server'),
    windows.indexOf('- run: npm run mock:amwins'),
  );
  assert.equal((step.match(/npm run e2e:extension/g) ?? []).length, 2, 'runs both the unpacked copy and the extracted store ZIP');
  assert.match(step, /\$env:E2E_EXT_DIR\s*=\s*Join-Path \$env:RUNNER_TEMP 'rater-store-package'/);
  assert.match(step, /\$env:E2E_CHANNEL\s*=\s*'store'/);
  assert.match(step, /Remove-Item Env:E2E_EXT_DIR, Env:E2E_CHANNEL/);
});

test('checks.yml runs renumbered Progressive fixtures and unpacked E2E_DEFAULTS=advanced', () => {
  const checks = read('checks.yml');
  const ext = checks.slice(checks.indexOf('\n  extension:'), checks.indexOf('\n  browser:'));
  assert.match(
    ext,
    /npm run e2e:extension\n\s+E2E_DEFAULTS=advanced npm run e2e:extension\n\s+E2E_EXT_DIR="\$RUNNER_TEMP\/rater-store-package" E2E_CHANNEL=store npm run e2e:extension/,
    'runs plain unpacked, E2E_DEFAULTS=advanced unpacked, then store ZIP',
  );
  const browser = checks.slice(checks.indexOf('\n  browser:'));
  assert.match(browser, /run: npm run e2e -- --fixtures\n/);
  assert.match(browser, /run: npm run e2e -- --fixtures --renumber\n/);
});

// Scout review 2026-12-11: merged main was never tested, and the personal-auto mocks ran only by hand.
test('checks.yml runs on every push to main and runs both personal-auto mocks', () => {
  const checks = read('checks.yml');
  assert.match(checks, /on:\n\s+pull_request:\n\s+push:\n\s+branches: \[main\]\n/);
  // A push to main must not cancel the previous main run, and skill drift needs a PR base.
  assert.match(checks, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  assert.match(checks, /skill-drift:\n\s+if: github\.event_name == 'pull_request'/);
  const browser = checks.slice(checks.indexOf('\n  browser:'));
  assert.match(browser, /run: npm run mock:geico-pa\n/);
  assert.match(browser, /run: npm run mock:progressive-pa\n/);
});
