import { CONCEPTS } from '../../../src/concepts.js';
import { preview } from './engine.mjs';
import { captureTab, pilotRequest } from './browser.mjs';
import { maxBatches, primary, providers, evaluated, threshold } from '../pilot/shared.mjs';

const columns = [...primary, 'raw'];
const elapsed = (start) => Math.min(120000, Math.round(performance.now() - start));
const absent = (outcome, issue) => ({
  outcome,
  issue,
  concept: null,
  observed: 'unknown',
  confidence: null,
  choice: null,
});
function holdReason(row, screen) {
  if (screen.stop) return row.readerError ? 'unconfirmed' : 'manual';
  if (row.readerError) return 'unreadable';
  if (row.reason.startsWith('Repeated question')) return 'repeated';
  if (!Object.keys(screen.menu).length) return 'noMenu';
  return row.shareable ? 'manual' : 'protected';
}
function proposal(row, mapping = null) {
  const concept = mapping?.concept ?? row.concept;
  const outcome = row.readerError
    ? 'reader'
    : row.choice == null
      ? 'ask'
      : row.review
        ? 'confirm'
        : 'answer';
  let issue = null;
  if (outcome === 'ask')
    issue = row.noOption
      ? 'noOption'
      : row.reason.startsWith('Multiple questions')
        ? 'conflict'
        : row.reason.startsWith('Question wording')
          ? 'changed'
          : !concept || concept === 'none'
            ? 'unmatched'
            : row.matchedBy
              ? 'missing'
              : 'ambiguous';
  return {
    ...absent(outcome, issue),
    concept: Object.hasOwn(CONCEPTS, concept) ? concept : null,
    choice: row.choice,
    confidence: mapping?.confidence ?? null,
  };
}
function observedChoice(field) {
  const index = field.observed;
  if (index == null || index < 0) return null;
  if (field.kind === 'checkbox') return index ? 'Checked' : 'Unchecked';
  return field.options[index] ?? null;
}
function update(row, choice, selected = false) {
  if (row.last !== choice) {
    row.changed = true;
    row.selected = false;
  }
  if (selected) row.selected = true;
  row.last = choice;
  row.observed =
    choice == null ? 'none' : row.selected ? 'selected' : row.changed ? 'changed' : 'initial';
  const distinct = new Set();
  for (const k of columns) {
    const r = row.results[k];
    r.observed =
      r.choice == null || choice == null ? 'unknown' : r.choice === choice ? 'same' : 'different';
    if (primary.includes(k) && evaluated(r)) distinct.add(JSON.stringify([r.choice, r.concept]));
  }
  row.disagree = distinct.size > 1;
}

// Narrow wire format. Choice text, PDF content, control identifiers and URL never enter the log.
export function measurement(scan) {
  const { number, page, partial, readMs, localMs } = scan;
  return {
    number,
    page,
    partial,
    readMs,
    localMs,
    rows: scan.rows.map((row) => ({
      slot: row.job?.slot ?? null,
      kind: row.kind,
      observed: row.observed,
      disagree: row.disagree,
      results: Object.fromEntries(
        columns.map((k) => {
          const { outcome, issue, concept, observed, confidence } = row.results[k];
          return [k, { outcome, issue, concept, observed, confidence }];
        }),
      ),
    })),
  };
}

export function monitor({
  record,
  carrier,
  tabId,
  origin,
  id,
  active,
  onChange,
  request = pilotRequest,
  capture = captureTab,
  interval = 800,
}) {
  const pages = [],
    cache = new Map(),
    fields = new Map(),
    queue = [],
    dirty = new Set();
  let liveScan = null;
  let current = [],
    step = '',
    lastLayout = '',
    previous = '',
    first = [],
    batches = 0,
    readFailures = 0,
    misses = 0;
  let paused = false,
    ending = false,
    ended = false,
    failed = false,
    limit = false,
    unsaved = false,
    notice = '';
  let timer, pulseTimer, worker, writer, reading;
  const started = Date.now();
  const notify = () =>
    onChange({
      pages,
      current,
      step,
      paused,
      ending,
      ended,
      batches,
      limit,
      failed,
      unsaved,
      notice,
      readFailures,
      pending: queue.length + (worker ? 1 : 0),
      all: pages.flatMap((p) => p.rows),
    });
  const api = (op, data = {}) => request({ op, id, ...data });
  function flush() {
    if (!writer && dirty.size) {
      writer = (async () => {
        while (dirty.size) {
          const [scan] = dirty;
          dirty.delete(scan);
          try {
            await api('scan', { scan: measurement(scan) });
            unsaved = false;
          } catch {
            dirty.add(scan);
            unsaved = true;
            break;
          }
        }
      })().finally(() => {
        writer = null;
        notify();
      });
    }
    return writer;
  }
  function resolve(scan) {
    const { screen, frames, units } = scan;
    // A later batch can reveal duplicate concepts on the same page. Wait for all
    // mappings before publishing AI answers that the agent can rate.
    const pending = scan.rows.some(({ job }) => job && !job.answers && !job.errors && !job.excluded);
    for (const key of [...providers, 'raw']) {
      const provider = key === 'raw' ? 'gemini' : key;
      const mappings = screen.rows.map((r) =>
        r.eligible ? cache.get(signature(screen.page, r.question))?.answers?.[provider] : null,
      );
      const weak = (mapping) =>
        key !== 'raw' && mapping?.confidence != null && mapping.confidence < threshold;
      const concepts = {};
      mappings.forEach((m, i) => {
        if (m) concepts[i] = weak(m) ? 'none' : m.concept;
      });
      const result =
        !pending && Object.keys(concepts).length ? preview(record, units, frames, concepts) : null;
      for (const row of scan.rows) {
        const job = row.job;
        if (!job) continue;
        const m = mappings[row.position];
        let value = absent('waiting', 'pending');
        if (job.excluded) value = absent('excluded', job.excluded);
        else if (job.errors?.[provider]) value = absent('error', job.errors[provider]);
        else if (m && result) {
          value = proposal(result.rows[row.position], m);
          if (weak(m)) value.issue = 'low';
        }
        row.results[key] = value;
      }
    }
    for (const row of scan.rows) update(row, row.last);
    dirty.add(scan);
  }
  function recompute(jobs) {
    const affected = new Set(jobs.flatMap((j) => [...j.scans]));
    for (const scan of affected) resolve(scan);
    flush();
    notify();
  }
  function drain() {
    if (worker || paused || ending || !queue.length) return;
    worker = (async () => {
      while (queue.length && !paused && !ending) {
        const jobs = queue.shift();
        if (batches >= maxBatches || failed || Date.now() - started >= 7200000) {
          limit = !failed;
          for (const job of jobs) job.excluded = failed ? 'server' : 'budget';
        } else {
          const number = batches++;
          try {
            const { results } = await api('compare', {
              number,
              page: jobs[0].page,
              fields: jobs.map((j) => j.question),
            });
            jobs.forEach((job, i) => {
              job.slot = number * 8 + i;
              job.answers = Object.fromEntries(providers.map((p) => [p, results[p].answers?.[i]]));
              job.errors = Object.fromEntries(providers.map((p) => [p, results[p].sample.error]));
            });
          } catch {
            failed = true;
            for (const job of jobs) job.errors = Object.fromEntries(providers.map((k) => [k, 'server']));
          }
        }
        recompute(jobs);
      }
    })()
      .catch(() => {
        failed = true;
        notice = 'Could not score a group. Check Live Testing.';
      })
      .finally(() => {
        worker = null;
        notify();
      });
  }
  const signature = (page, q) => JSON.stringify([page, q.kind, q.label, q.options]);
  function choiceChanged(message, sender) {
    if (paused || ending || !liveScan || message?.token !== liveScan.token || sender.tab?.id !== tabId)
      return;
    const { index, selected } = message;
    const frame = liveScan.snapshot.documents.indexOf(sender.documentId);
    if (
      frame < 0 ||
      !Number.isInteger(index) ||
      index < 0 ||
      !Number.isInteger(selected) ||
      selected < 0
    )
      return;
    const { frames } = liveScan.snapshot;
    const control = frames[frame].controls[index];
    if (!control || !['radio', 'checkbox', 'select'].includes(control.kind)) return;
    const choice = observedChoice({ ...control, observed: selected });
    if (choice == null) return;
    const offset = frames.slice(0, frame).reduce((n, f) => n + f.controls.length, 0);
    const row = current[offset + index];
    if (!row) return;
    update(row, choice, true);
    dirty.add(pages[row.number]);
    flush();
    notify();
  }
  function accept(snapshot, readMs, token) {
    const { frames, partial } = snapshot;
    if (frames.some((frame) => frame.carrier !== carrier)) throw Error('Wrong carrier');
    const controls = frames.flatMap((f) => f.controls);
    const values = controls.map(observedChoice);
    const layout = JSON.stringify([active, partial, frames], (k, v) =>
      k === 'observed' ? undefined : v,
    );
    if (previous !== layout) {
      liveScan = null;
      previous = layout;
      first = values;
      return;
    }
    if (layout !== lastLayout) {
      const start = performance.now();
      const screen = preview(record, active, frames);
      const localMs = elapsed(start);
      step = screen.page;
      const scan = {
        number: pages.length,
        page: step,
        partial,
        readMs,
        localMs,
        screen,
        frames,
        units: { ...active },
        rows: [],
      };
      const jobs = [],
        counts = new Map();
      current = screen.rows.map((base, position) => {
        const { question, eligible } = base;
        const qid = signature(step, question);
        const identity = JSON.stringify([
          active,
          qid,
          controls[position].ref,
          controls[position].name,
          eligible,
          base.concept,
          base.choice,
          base.reason,
        ]);
        const occurrence = counts.get(identity) ?? 0;
        counts.set(identity, occurrence + 1);
        const fieldKey = identity + occurrence;
        if (fields.has(fieldKey)) return fields.get(fieldKey);
        let job;
        if (eligible) {
          job = cache.get(qid);
          if (!job) {
            job = { question, page: step, scans: new Set() };
            cache.set(qid, job);
            jobs.push(job);
          }
          job.scans.add(scan);
        }
        const local = proposal(base);
        const reason = holdReason(base, screen);
        if (!eligible && ['ask', 'reader'].includes(local.outcome) && !base.noOption)
          local.issue = reason;
        const results = { local };
        for (const key of [...providers, 'raw']) results[key] = absent('excluded', reason);
        const row = {
          position,
          number: scan.number,
          index: scan.rows.length,
          page: step,
          units: scan.units,
          label: question.label,
          kind: question.kind,
          job,
          results,
          votes: {},
          last: first[position],
          changed: false,
          localReason: base.reason,
        };
        fields.set(fieldKey, row);
        scan.rows.push(row);
        return row;
      });
      lastLayout = layout;
      notice =
        screen.stop ||
        (!controls.length
          ? 'No readable fields on this step.'
          : partial
            ? 'Some frames could not be read.'
            : '');
      if (scan.rows.length || !pages.some((p) => p.page === step && p.partial === partial)) {
        pages.push(scan);
        resolve(scan);
        for (let i = 0; i < jobs.length; i += 8) queue.push(jobs.slice(i, i + 8));
        drain();
      }
      if (pages.length >= 500) {
        paused = true;
        notice = 'Page limit reached. Finish this session.';
      }
    }
    liveScan = { token, snapshot };
    current.forEach((row, i) => {
      if (row.last !== values[i]) {
        update(row, values[i]);
        dirty.add(pages[row.number]);
      }
    });
    flush();
    notify();
  }
  async function tick() {
    if (paused || ending || reading) return;
    if (Date.now() - started >= 7200000) {
      paused = true;
      limit = true;
      notice = 'Two hours elapsed. Finish this session.';
      notify();
      return;
    }
    const start = performance.now();
    reading = (async () => {
      try {
        const token = crypto.randomUUID();
        const snapshot = await capture(tabId, origin, token);
        if (paused || ending) return;
        accept(snapshot, elapsed(start), token);
        if (misses && notice.startsWith('Waiting')) notice = '';
        misses = 0;
      } catch {
        if (ending || paused) return;
        previous = '';
        if (++misses >= 24) {
          paused = true;
          readFailures++;
          notice =
            'Read paused. Return to the same quote tab and resume. Click the extension icon there if access changed.';
        } else notice = 'Waiting for the quote page to settle…';
        notify();
      }
    })();
    await reading;
    reading = null;
    if (!ending && !paused) timer = setTimeout(tick, interval);
  }
  async function pulse() {
    try {
      const { ratings } = await api('pulse', { readFailures });
      if (ratings)
        for (const page of pages)
          page.rows.forEach((row, i) => {
            if (ratings[page.number]?.[i]) row.votes = ratings[page.number][i];
          });
      if (!dirty.size) unsaved = false;
      await flush();
    } catch {
      unsaved = true;
    }
    notify();
  }
  function toggle() {
    if (ending || pages.length >= 500 || notice.startsWith('Save incomplete')) return;
    paused = !paused;
    liveScan = null;
    clearTimeout(timer);
    if (!paused) {
      misses = 0;
      notice = '';
      drain();
      tick();
    }
    notify();
  }
  async function finish() {
    if (ending) return;
    ending = true;
    paused = true;
    liveScan = null;
    globalThis.chrome?.runtime?.onMessage.removeListener(choiceChanged);
    clearTimeout(timer);
    clearInterval(pulseTimer);
    notify();
    await reading;
    const cancelled = queue.splice(0).flat();
    cancelled.forEach((job) => {
      job.excluded = 'cancelled';
    });
    recompute(cancelled);
    await worker;
    await writer;
    await pulse();
    if (!unsaved)
      try {
        await api('end');
        ended = true;
      } catch {
        unsaved = true;
      }
    if (!ended) {
      ending = false;
      notice = 'Save incomplete. Check the local server and finish again.';
    }
    notify();
  }
  return {
    start() {
      globalThis.chrome?.runtime?.onMessage.addListener(choiceChanged);
      pulseTimer = setInterval(pulse, 30000);
      tick();
      notify();
    },
    toggle,
    finish,
    units(next) {
      active = next;
      previous = '';
      current = [];
      notify();
    },
    async vote(row, engine, vote) {
      await flush();
      const data = { id, number: row.number, index: row.index, engine, vote };
      row.votes = (await request({ op: 'vote', data })).votes;
      notify();
    },
  };
}
