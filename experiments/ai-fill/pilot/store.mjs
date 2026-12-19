import { randomUUID } from 'node:crypto';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CONCEPTS } from '../../../src/concepts.js';
import { conceptMenu, validateBatch } from '../extension/policy.mjs';
import { pageFor } from '../extension/step.mjs';
import { exact } from '../live.mjs';
import { compareBatch, models } from './providers.mjs';
import {
  primary,
  providers,
  issues,
  feedback,
  knownCarriers,
  votes,
  outcomes,
  choices,
  evaluated,
  maxBatches,
} from './shared.mjs';

const uuid = (s) => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const ok = (body) => ({ status: 200, body });
const bad = (status = 400, error = 'Invalid pilot data.') => ({ status, body: { error } });
const integer = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const has = (o, s) => typeof s === 'string' && Object.hasOwn(o, s);
const now = () => new Date().toISOString();
const validStep = (carrier, page) =>
  typeof page === 'string' && pageFor({ carrier, page, step: page, frames: [] }).page === page;
const columns = [...primary, 'raw'];
function validScan(scan, run) {
  if (
    !exact(scan, ['number', 'page', 'partial', 'readMs', 'localMs', 'rows']) ||
    !integer(scan.number, 499) ||
    !validStep(run.carrier, scan.page) ||
    typeof scan.partial !== 'boolean' ||
    ![scan.readMs, scan.localMs].every((n) => integer(n, 120000)) ||
    !Array.isArray(scan.rows) ||
    scan.rows.length > 500
  )
    return false;
  return scan.rows.every((row) => {
    if (
      !exact(row, ['kind', 'slot', 'observed', 'disagree', 'results']) ||
      !['radio', 'checkbox', 'select', 'text'].includes(row.kind) ||
      !['none', 'initial', 'changed', 'selected'].includes(row.observed) ||
      typeof row.disagree !== 'boolean' ||
      !exact(row.results, columns)
    )
      return false;
    const group = run.groups.find((g) => g.number === Math.floor(row.slot / 8));
    if (
      row.slot !== null &&
      (!integer(row.slot, maxBatches * 8 - 1) ||
        !group ||
        group.page !== scan.page ||
        !group.labels[row.slot % 8])
    )
      return false;
    return columns.every((key) => {
      const r = row.results[key];
      return (
        exact(r, ['outcome', 'issue', 'concept', 'observed', 'confidence']) &&
        has(outcomes, r.outcome) &&
        (r.issue === null || has(issues, r.issue)) &&
        (r.concept === null || has(CONCEPTS, r.concept)) &&
        choices.includes(r.observed) &&
        (r.confidence === null ||
          (Number.isFinite(r.confidence) && r.confidence >= 0 && r.confidence <= 1))
      );
    });
  });
}

export function createPilot(directory, save, keys, fetchImpl) {
  const folder = join(directory, 'pilot');
  const active = new Map();
  const path = (id) => join(folder, id + '.json');
  const read = async (id) => JSON.parse(await readFile(path(id), 'utf8'));
  let queue = Promise.resolve();
  function edit(id, action) {
    const next = queue.then(async () => {
      let run;
      try {
        run = await read(id);
      } catch (e) {
        if (e.code === 'ENOENT') return bad(404);
        throw e;
      }
      const result = action(run);
      if (result.status === 200) {
        run.updatedAt = now();
        await save(path(id), run);
      }
      return result;
    });
    queue = next.catch(() => null);
    return next;
  }
  async function dashboard() {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const runs = [];
    for (const f of await readdir(folder)) {
      if (!f.endsWith('.json') || !uuid(f.slice(0, -5))) continue;
      const run = await read(f.slice(0, -5));
      if (
        run.phase === 'running' &&
        (!active.has(run.id) || Date.now() - Date.parse(run.updatedAt) > 90000)
      )
        run.phase = 'interrupted';
      runs.push(run);
    }
    return { runs: runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt)) };
  }
  function vote(body) {
    if (
      !exact(body, ['id', 'number', 'index', 'engine', 'vote']) ||
      !uuid(body.id) ||
      !integer(body.number, 499) ||
      !integer(body.index, 499) ||
      !columns.includes(body.engine)
    )
      return bad();
    const { id, number, index, engine, vote } = body;
    if (
      vote !== null &&
      (!exact(vote, ['verdict', 'reason']) ||
        !has(votes, vote.verdict) ||
        !(vote.verdict === 'wrong' ? has(feedback, vote.reason) : vote.reason === null))
    )
      return bad();
    return edit(id, (run) => {
      const row = run.pages.find((p) => p.number === number)?.rows[index];
      if (!row || !evaluated(row.results[engine])) return bad();
      if (vote) row.votes[engine] = vote;
      else delete row.votes[engine];
      return ok({ votes: row.votes });
    });
  }
  async function handle(body) {
    const ready = !!keys.openai && !!keys.google;
    if (body?.op === 'ready' && exact(body, ['op'])) return ok({ ready, models, maxBatches });
    if (body?.op === 'start') {
      if (
        !exact(body, ['op', 'carrier', 'scenario', 'consent']) ||
        !knownCarriers.includes(body.carrier) ||
        !integer(body.scenario, 99) ||
        !body.scenario ||
        body.consent !== true
      )
        return bad();
      if (!ready) return bad(503, 'Check both local API keys.');
      for (const [key, session] of active)
        if (Date.now() - session.created >= 3 * 3600_000) active.delete(key);
      const id = randomUUID(),
        startedAt = now();
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await save(path(id), {
        id,
        carrier: body.carrier,
        scenario: body.scenario,
        phase: 'running',
        startedAt,
        updatedAt: startedAt,
        models,
        groups: [],
        pages: [],
        readFailures: 0,
      });
      active.set(id, { carrier: body.carrier, created: Date.now(), next: 0, seen: new Set() });
      return ok({ id });
    }
    if (body?.op === 'vote' && exact(body, ['op', 'data'])) return vote(body.data);
    if (!uuid(body?.id) || !active.has(body.id)) return bad(409, 'Start a new session.');
    const { id, op } = body;
    const session = active.get(id);
    if (op === 'end' && exact(body, ['op', 'id'])) {
      active.delete(id);
      return edit(id, (run) => {
        run.phase = 'ended';
        return ok({ ended: true });
      });
    }
    if (
      op === 'pulse' &&
      exact(body, ['op', 'id', 'readFailures']) &&
      integer(body.readFailures, 100000)
    ) {
      return edit(id, (run) => {
        run.readFailures = body.readFailures;
        const ratings = Object.fromEntries(run.pages.map((p) => [p.number, p.rows.map((r) => r.votes)]));
        return ok({ saved: true, ratings });
      });
    }
    if (op === 'scan' && exact(body, ['op', 'id', 'scan'])) {
      return edit(id, (run) => {
        if (!validScan(body.scan, run)) return bad();
        const scan = body.scan;
        const old = run.pages.find((p) => p.number === scan.number);
        if (old && (old.page !== scan.page || old.rows.length !== scan.rows.length)) return bad(409);
        const entry = {
          ...scan,
          time: old?.time ?? now(),
          rows: scan.rows.map((row, i) => ({ ...row, votes: old?.rows[i]?.votes ?? {} })),
        };
        if (old) run.pages[run.pages.indexOf(old)] = entry;
        else run.pages.push(entry);
        return ok({ saved: true });
      });
    }
    if (
      op !== 'compare' ||
      !exact(body, ['op', 'id', 'page', 'fields', 'number']) ||
      body.number !== session.next
    )
      return bad();
    if (session.next >= maxBatches || Date.now() - session.created >= 2 * 3600_000)
      return bad(429, 'Session limit reached.');
    const batch = { carrier: session.carrier, page: body.page, fields: body.fields };
    if (!validateBatch(batch) || !Object.keys(conceptMenu(batch.carrier, batch.page)).length)
      return bad();
    const signatures = batch.fields.map((q) => JSON.stringify([batch.page, q.kind, q.label, q.options]));
    if (new Set(signatures).size !== signatures.length || signatures.some((s) => session.seen.has(s)))
      return bad(409);
    const number = session.next++;
    signatures.forEach((s) => session.seen.add(s));
    const saved = await edit(id, (run) => {
      run.groups.push({
        number,
        page: batch.page,
        labels: batch.fields.map((f) => f.label),
        time: now(),
        samples: null,
      });
      return ok({});
    });
    if (saved.status !== 200 || !active.has(id)) return bad(409);
    const results = await compareBatch(batch, keys, fetchImpl);
    return edit(id, (run) => {
      run.groups.find((g) => g.number === number).samples = Object.fromEntries(
        providers.map((p) => [p, results[p].sample]),
      );
      return ok({ number, results });
    });
  }
  return { handle, dashboard, vote };
}
