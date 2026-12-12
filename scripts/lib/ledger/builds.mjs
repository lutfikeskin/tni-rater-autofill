// @ts-check
// Resolve fixes and identify which builds contain them.
import { spawnSync } from 'node:child_process';

/** Compare versions numerically ("0.9.10" after "0.9.9"). */
export function compareVersions(a, b) {
  const parts = (v) =>
    String(v)
      .split('.')
      .map((x) => parseInt(x, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const difference = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/**
 * A fix as builds can be checked against it: its commits (merge commits on main), the manifest
 * version at the newest of them, and the first manifest version after all of them on main (the
 * release that carries it; null while unreleased).
 * @param {string[]} commits
 * @param {{versionAt: (c: string) => string|null, releaseAfter: (c: string) => string|null}} git
 */
export function fixOf(commits, git) {
  if (!commits.length) return null;
  const versions = commits.map((c) => git.versionAt(c));
  const releases = commits.map((c) => git.releaseAfter(c));
  const max = (xs) =>
    xs.some((x) => !x) ? null : xs.reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b));
  return { commits, version: max(versions), release: max(releases) };
}

/**
 * Does a build contain the fix? 'yes', 'no' or 'unknown'. A build with a commit (since 0.9.9;
 * `+dirty`: uncommitted changes on top) contains fix commit F when F is its ancestor; a commit this
 * clone doesn't have, or a build with only a version, is placed by version: at least the first
 * manifest version after F contains it, below F's own version doesn't, F's version itself can't tell
 * (a development copy before the release bump).
 * @param {{version?: string|null, commit?: string|null}} build
 * @param {{isAncestor: (a: string, b: string) => boolean|null}} git  null: a commit it doesn't know
 */
export function buildContains(build, fix, git) {
  if (!fix?.commits?.length) return 'no';
  const commit = build.commit ? String(build.commit).replace(/\+dirty$/, '') : null;
  if (commit) {
    const known = fix.commits.map((f) => git.isAncestor(f, commit));
    if (known.every((x) => x === true)) return 'yes';
    if (known.some((x) => x === false)) return 'no';
  }
  if (!build.version || build.version === '?') return 'unknown';
  if (fix.release && compareVersions(build.version, fix.release) >= 0) return 'yes';
  if (fix.version && compareVersions(build.version, fix.version) < 0) return 'no';
  return 'unknown';
}

export const buildKey = (e) => `${e.v ?? '?'}|${e.channel ?? '?'}|${e.commit ?? ''}`;
export const buildName = (e) =>
  `${e.v ?? '?'} ${e.channel ?? '?'}${e.commit ? ` ${String(e.commit).slice(0, 7)}${String(e.commit).endsWith('+dirty') ? '+dirty' : ''}` : ''}`;

// git's per-repository variables. git sets GIT_DIR for the hooks it runs (the pre-push hook runs the
// tests), and with one set, git acts on that repository whatever its `cwd`.
const GIT_REPO_VARS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_PREFIX',
  'GIT_COMMON_DIR',
];

/** `env` without git's per-repository variables, so a git it runs finds its repository from `cwd`. */
export const gitEnv = (env = process.env) =>
  Object.fromEntries(Object.entries(env).filter(([k]) => !GIT_REPO_VARS.includes(k.toUpperCase())));

/**
 * git as the ledger needs it, in `cwd` (a clone of this repository), against `main` (a ref).
 * Each answer is cached; a commit the clone doesn't have answers null.
 */
export function gitReader(cwd, main = 'origin/main') {
  const run = (...a) =>
    spawnSync('git', a, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: gitEnv(),
    });
  const memo = (f) => {
    const m = new Map();
    return (...a) => {
      const k = a.join(' ');
      if (!m.has(k)) m.set(k, f(...a));
      return m.get(k);
    };
  };
  const resolve = memo((c) => {
    const r = run('rev-parse', '--verify', '--quiet', `${c}^{commit}`);
    return r.status === 0 ? r.stdout.trim() : null;
  });
  const isAncestor = memo((a, b) => {
    if (!resolve(a) || !resolve(b)) return null;
    const r = run('merge-base', '--is-ancestor', a, b);
    return r.status === 0 ? true : r.status === 1 ? false : null;
  });
  const versionAt = memo((c) => {
    const r = run('show', `${c}:manifest.json`);
    try {
      return r.status === 0 ? (JSON.parse(r.stdout).version ?? null) : null;
    } catch {
      return null;
    }
  });
  const releaseAfter = memo((c) => {
    const at = versionAt(c);
    if (!at) return null;
    const r = run(
      'log',
      '--reverse',
      '--ancestry-path',
      '--format=%H',
      `${c}..${main}`,
      '--',
      'manifest.json',
    );
    if (r.status !== 0) return null;
    for (const h of r.stdout.split(/\r?\n/).filter(Boolean)) {
      const v = versionAt(h);
      if (v && compareVersions(v, at) > 0) return v;
    }
    return null;
  });
  return { main, resolve, isAncestor, versionAt, releaseAfter, onMain: (c) => isAncestor(c, main) };
}
