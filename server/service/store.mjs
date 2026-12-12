// The durable event log. A receipt is safe only after both the file and directory flush.
import fs from 'node:fs';
import path from 'node:path';
import { COMMON_SHAPES } from './schema.mjs';
import { clean } from './sanitize.mjs';

const MAX_EVENTS_PER_REQUEST = 2000;

export function openEventStore(eventsDir) {
  function flushDirectory() {
    if (process.platform === 'win32') return;
    const dir = fs.openSync(eventsDir, 'r');
    try {
      fs.fsyncSync(dir);
    } finally {
      fs.closeSync(dir);
    }
  }

  // Ids already stored, so retried uploads are ignored. Fine at pilot scale (a few million ids).
  // What it reads is flushed first: a line written before a failed flush is read as stored, and its
  // retry then answered 200 as a duplicate, so it must be on the disk (the review of #425). The
  // folder too, for a day file the failed upload created (on Linux; Windows opens no folder).
  const seen = new Set();
  for (const f of fs.readdirSync(eventsDir).filter((n) => n.endsWith('.jsonl'))) {
    const file = path.join(eventsDir, f);
    const fd = fs.openSync(file, 'r+'); // writable: Windows flushes no read-only handle
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        seen.add(JSON.parse(line).id);
      } catch {
        /* skip a torn last line */
      }
    }
  }
  flushDirectory();

  function store(events) {
    const receivedAt = new Date().toISOString();
    const file = path.join(eventsDir, `${receivedAt.slice(0, 10)}.jsonl`);
    const lines = events.map((e) => JSON.stringify({ ...e, receivedAt })).join('\n');
    if (!lines) return receivedAt;
    // On the disk before the 200 (audit 2026-11-07, SRV-05): the extension deletes its copy on that
    // answer, so a crash between the write and the disk would lose the events for good. A day's
    // first upload creates its file, whose name is in the folder: the folder is flushed too, or the
    // file could be gone after a crash (on Linux, where the server runs; Windows opens no folder).
    // On every upload, not only the one that created the file: one whose folder flush failed was a
    // 500, and its retry finds the file there already (the review of #425).
    const fd = fs.openSync(file, 'a');
    try {
      fs.appendFileSync(fd, `${lines}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    flushDirectory();
    return receivedAt;
  }

  function receive(body, done, counted, countReject) {
    if (!Array.isArray(body?.events)) return done(400, { error: 'body.events must be an array' });
    if (body.events.length > MAX_EVENTS_PER_REQUEST)
      return done(413, { error: `at most ${MAX_EVENTS_PER_REQUEST} events per request` });
    // The request's agent, for events that don't name theirs: in the shape of an event's, or none.
    const agent =
      typeof body.agent === 'string' && COMMON_SHAPES.agent(body.agent) ? body.agent : null;
    const accepted = [];
    const rejected = [];
    let duplicates = 0;
    for (const [i, raw] of body.events.entries()) {
      const { event, error } = clean(raw, agent);
      if (error) {
        rejected.push({ index: i, error });
        continue;
      }
      if (seen.has(event.id)) {
        duplicates++;
        continue;
      }
      seen.add(event.id);
      accepted.push(event);
    }
    let storedAt;
    try {
      storedAt = store(accepted);
    } catch (e) {
      for (const ev of accepted) seen.delete(ev.id);
      return done(
        500,
        { error: 'could not store events' },
        { error: e?.name ?? 'error', code: typeof e?.code === 'string' ? e.code : undefined },
      );
    }
    counted.accepted += accepted.length;
    counted.duplicates += duplicates;
    counted.rejected += rejected.length;
    counted.withDropped += accepted.filter((e) => e.dropped).length;
    if (accepted.length) counted.lastStoredAt = storedAt;
    for (const r of rejected) countReject(r.error);
    done(
      200,
      { accepted: accepted.length, duplicates, rejected },
      { agent, accepted: accepted.length, duplicates, rejected: rejected.length },
    );
  }

  return { receive, size: () => seen.size };
}
