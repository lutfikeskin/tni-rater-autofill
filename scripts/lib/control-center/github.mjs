// The repository on GitHub, for the control center (docs/control-center.md): open pull requests and
// their checks, the open review issues, the last workflow runs. Read through the gh command line
// as the maintainer is logged in; read-only (list commands only). Without gh, or logged out, it
// says so instead.

import { execFile } from 'node:child_process';

/** @param {string[]} args @returns {Promise<any>} */
const gh = (args) => new Promise((resolve, reject) => {
  execFile('gh', args, { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
    if (err) return reject(new Error(/** @type {any} */ (err).code === 'ENOENT' ? 'gh is not installed' : 'gh failed (gh auth status?)'));
    try { resolve(JSON.parse(stdout)); } catch { reject(new Error('gh answered something that is not JSON')); }
  });
});

/**
 * A pull request's checks in one word: the worst of them.
 * @param {{status?: string, conclusion?: string, state?: string}[]} rollup
 */
export function checksOf(rollup = []) {
  if (!rollup.length) return 'none';
  const states = rollup.map((c) => String(c.conclusion || c.state || c.status || '').toUpperCase());
  if (states.some((s) => ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(s))) return 'failing';
  if (states.some((s) => ['IN_PROGRESS', 'QUEUED', 'PENDING', 'WAITING', 'EXPECTED', ''].includes(s))) return 'running';
  return 'passing';
}

/** @param {{run?: typeof gh}} [opts] */
export async function readGithub({ run = gh } = {}) {
  const at = new Date().toISOString();
  try {
    const [prs, issues, runs] = await Promise.all([
      run(['pr', 'list', '--limit', '12', '--json', 'number,title,headRefName,isDraft,reviewDecision,statusCheckRollup,updatedAt']),
      run(['issue', 'list', '--state', 'open', '--limit', '30', '--json', 'number,title,labels,updatedAt']),
      run(['run', 'list', '--limit', '12', '--json', 'name,status,conclusion,headBranch,createdAt,event,databaseId']),
    ]);
    const labelled = (/** @type {any} */ i, /** @type {string} */ name) => (i.labels ?? []).some((/** @type {any} */ l) => l.name === name);
    return {
      at, ok: true,
      prs: prs.map((/** @type {any} */ p) => ({ number: p.number, title: p.title, branch: p.headRefName, draft: !!p.isDraft, review: p.reviewDecision || null, checks: checksOf(p.statusCheckRollup), updatedAt: p.updatedAt })),
      reviewIssues: issues.filter((/** @type {any} */ i) => labelled(i, 'daily-review') || labelled(i, 'weekly-review')).map((/** @type {any} */ i) => ({ number: i.number, title: i.title, kind: labelled(i, 'daily-review') ? 'daily' : 'weekly', updatedAt: i.updatedAt })),
      openIssues: issues.length,
      runs: runs.filter((/** @type {any} */ r) => r.conclusion !== 'skipped').slice(0, 8).map((/** @type {any} */ r) => ({ name: r.name, branch: r.headBranch, status: r.status, conclusion: r.conclusion || null, event: r.event, createdAt: r.createdAt })),
    };
  } catch (e) {
    return { at, ok: false, error: String(/** @type {any} */ (e)?.message ?? e), prs: [], reviewIssues: [], openIssues: null, runs: [] };
  }
}
