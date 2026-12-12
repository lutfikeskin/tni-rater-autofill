// List archived UTC days or stream the requested range, optionally compressed.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable, pipeline } from 'node:stream';
import { logLine } from './respond.mjs';

export function exportDays(eventsDir, req, res, url, { done, logged, started, route }) {
  const dayFiles = () =>
    fs
      .readdirSync(eventsDir)
      .filter((n) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n))
      .sort();
  if (url.pathname === '/v1/days') {
    return done(200, {
      days: dayFiles().map((f) => ({
        day: f.slice(0, 10),
        bytes: fs.statSync(path.join(eventsDir, f)).size,
      })),
    });
  }
  const since = url.searchParams.get('since') ?? '0000-00-00';
  const until = url.searchParams.get('until') ?? '9999-99-99';
  if (![since, until].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
    return done(400, { error: 'since/until must be YYYY-MM-DD' });
  // Streamed one day file after another, never the whole history in memory (it reached 236 MB by
  // 2026-12, and a client reading it as one string fails near 512 MB: scout review 2026-12-11),
  // and gzipped for a client that accepts it. Each day is sent as it was when the export began
  // (today's file grows meanwhile), and x-export-bytes says how much that is, so a client can
  // tell an export cut off at a line's end from a whole one.
  const days = dayFiles()
    .filter((f) => f.slice(0, 10) >= since && f.slice(0, 10) <= until)
    .map((f) => ({
      file: path.join(eventsDir, f),
      bytes: fs.statSync(path.join(eventsDir, f)).size,
    }));
  const bytes = days.reduce((n, d) => n + d.bytes, 0);
  const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  res.writeHead(200, {
    'content-type': 'application/x-ndjson',
    'cache-control': 'no-store',
    'x-export-bytes': String(bytes),
    'x-export-days': String(days.length),
    ...(gzip
      ? { 'content-encoding': 'gzip', vary: 'accept-encoding' }
      : { 'content-length': String(bytes) }),
  });
  const body = Readable.from(
    (async function* streamDays() {
      for (const d of days)
        if (d.bytes > 0) yield* fs.createReadStream(d.file, { start: 0, end: d.bytes - 1 });
    })(),
  );
  /** @param {NodeJS.ErrnoException | null} err */
  const sent = (err) => {
    if (err)
      logLine(
        {
          method: req.method,
          route,
          status: 200,
          ms: Date.now() - started,
          since,
          until,
          error: err.code ?? err.name ?? 'error',
        },
        'error',
      );
    else logged(200, { since, until, days: days.length, bytes, gzip });
  };
  if (gzip) pipeline(body, zlib.createGzip(), res, sent);
  else pipeline(body, res, sent);
}
