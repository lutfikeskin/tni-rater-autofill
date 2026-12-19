import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { conceptMenu, permittedQuestion } from './extension/policy.mjs';
import { pageFor } from './extension/step.mjs';
import { candidate, exact, identity, outcomes, validVote } from './live.mjs';

const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const validId = (id) =>
  typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);

function validResult(r, menu, hidden) {
  return (
    exact(r, ['concept', 'outcome', 'vote']) &&
    (r.concept === null || (typeof r.concept === 'string' && Object.hasOwn(menu, r.concept))) &&
    typeof r.outcome === 'string' &&
    Object.hasOwn(outcomes, r.outcome) &&
    (hidden && r.vote?.verdict === 'wrong'
      ? exact(r.vote, ['verdict', 'reason', 'correction']) &&
        r.vote.correction === null &&
        [null, 'reader'].includes(r.vote.reason)
      : validVote(r.vote, menu)) &&
    (r.outcome !== 'reader' || r.vote === null)
  );
}

export function validTest(test) {
  if (
    !exact(test, ['id', 'revision', 'carrier', 'page', 'partial', 'rows']) ||
    !validId(test.id) ||
    !Number.isSafeInteger(test.revision) ||
    test.revision < 1 ||
    !['progressive', 'geico', 'amwins'].includes(test.carrier) ||
    typeof test.page !== 'string' ||
    typeof test.partial !== 'boolean' ||
    !Array.isArray(test.rows) ||
    test.rows.length > 500
  )
    return false;
  const { page, stop } = pageFor({
    carrier: test.carrier,
    page: test.page,
    step: test.page,
    frames: [],
  });
  if (page !== test.page) return false;
  const menu = stop ? {} : conceptMenu(test.carrier, page);
  return test.rows.every((row) => {
    if (!exact(row, ['question', 'local', 'luna', 'eligible']) || typeof row.eligible !== 'boolean')
      return false;
    const partial = Array.isArray(row.question?.options) && row.question.options.includes(null);
    if (row.question === null) {
      if (row.eligible) return false;
    } else {
      if (stop || (partial && row.eligible) || !exact(row.question, ['kind', 'label', 'options']))
        return false;
      const q = partial
        ? { ...row.question, options: row.question.options.map((o) => o ?? 'Hidden') }
        : row.question;
      if (!permittedQuestion(q)) return false;
    }
    const allowed = row.question ? menu : {};
    return (
      validResult(row.local, allowed, !row.question) &&
      (row.luna === null ||
        (validResult(row.luna, allowed, !row.question) &&
          (row.eligible || partial || row.question === null)))
    );
  });
}

function sameScan(old, next) {
  const immutable = (t) => [
    t.carrier,
    t.page,
    t.partial,
    t.rows.map((r) => [r.question, r.eligible, r.local.outcome, r.local.concept]),
  ];
  return (
    hash(immutable(old)) === hash(immutable(next)) &&
    old.rows.every(
      (r, i) =>
        !r.luna ||
        (r.luna.concept === next.rows[i].luna?.concept && r.luna.outcome === next.rows[i].luna.outcome),
    )
  );
}

export function proposals(state) {
  const groups = new Map();
  for (const test of state.tests) {
    const { carrier, page } = test;
    for (const [index, row] of test.rows.entries()) {
      if (!row.question || !row.eligible) continue;
      const key = hash(identity(carrier, page, row.question));
      if (!groups.has(key))
        groups.set(key, {
          key,
          carrier,
          page,
          question: row.question,
          sources: [],
          blocked: new Set(),
          concepts: new Set(),
          reader: false,
        });
      const group = groups.get(key);
      for (const engine of ['local', 'luna']) {
        const result = row[engine];
        if (!result?.vote) continue;
        const concept = candidate(result);
        if (concept) group.concepts.add(concept);
        if (result.vote.reason === 'reader') group.reader = true;
        if (['mapping', 'meaning'].includes(result.vote.reason) && result.concept)
          group.blocked.add(result.concept);
        group.sources.push({
          id: test.id,
          index,
          engine,
          concept,
          vote: result.vote,
          original: result.concept,
        });
      }
    }
  }
  const items = [];
  for (const group of groups.values()) {
    const { key, carrier, page, question, concepts, blocked, sources, reader } = group;
    if (!concepts.size) continue;
    const concept = [...concepts][0];
    const conflict =
      reader ||
      concepts.size !== 1 ||
      blocked.has(concept) ||
      !Object.hasOwn(conceptMenu(carrier, page), concept);
    const decision = state.decisions[key];
    const valid =
      decision?.concept === concept &&
      sources.some((s) => s.concept === concept && hash(s) === decision.source);
    const status = conflict ? 'conflict' : valid ? decision.status : 'pending';
    const token = hash([key, sources, status]);
    items.push({
      key,
      token,
      carrier,
      page,
      question,
      concept,
      concepts: [...concepts],
      sources,
      status,
    });
  }
  return items;
}

export function liveStore(directory, save) {
  const folder = join(directory, 'live');
  const file = join(folder, 'tests.json');
  let queue = Promise.resolve();
  async function read() {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { tests: [], decisions: {} };
    }
  }
  function write(action) {
    const next = queue.then(async () => {
      const state = await read();
      const result = action(state);
      if (result.status === 200) {
        await mkdir(folder, { recursive: true, mode: 0o700 });
        await save(file, state);
      }
      return result;
    });
    queue = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  const reject = { status: 400, body: { error: 'Invalid live test data.' } };
  const stale = { status: 409, body: { error: 'The saved test changed. Refresh and try again.' } };
  return {
    async dashboard() {
      const state = await read();
      return { tests: state.tests, items: proposals(state) };
    },
    async library() {
      return proposals(await read())
        .filter((item) => item.status === 'approved')
        .map(({ carrier, page, question, concept }) => ({ carrier, page, question, concept }));
    },
    record(test) {
      if (!validTest(test)) return reject;
      return write((state) => {
        const index = state.tests.findIndex((t) => t.id === test.id);
        const old = state.tests[index];
        const ok = { status: 200, body: { id: test.id, revision: test.revision } };
        if (old) {
          const { createdAt, updatedAt, ...saved } = old;
          if (hash(test) === hash(saved)) return ok;
          if (!sameScan(old, test)) return stale;
        }
        if (test.revision !== (old?.revision ?? 0) + 1) return stale;
        const now = new Date().toISOString();
        const entry = { ...test, createdAt: old?.createdAt ?? now, updatedAt: now };
        if (old) state.tests[index] = entry;
        else state.tests.unshift(entry);
        const retained = new Set(
          proposals(state)
            .filter((item) => ['approved', 'dismissed'].includes(item.status))
            .map((item) => item.key),
        );
        for (const key of Object.keys(state.decisions))
          if (!retained.has(key)) delete state.decisions[key];
        return ok;
      });
    },
    decide(body) {
      if (
        !exact(body, ['key', 'token', 'status']) ||
        !['approved', 'dismissed', 'pending'].includes(body.status)
      )
        return reject;
      return write((state) => {
        const item = proposals(state).find((p) => p.key === body.key);
        if (!item || item.token !== body.token || item.status === 'conflict') return stale;
        const { key, concept } = item;
        if (body.status === 'pending') delete state.decisions[key];
        else
          state.decisions[key] = {
            concept,
            status: body.status,
            source: hash(item.sources.find((s) => s.concept === concept)),
            updatedAt: new Date().toISOString(),
          };
        return { status: 200, body: { saved: true } };
      });
    },
  };
}
