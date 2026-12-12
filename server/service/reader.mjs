// UTC event archives shared by exports and the live dashboard.
import fs from 'node:fs';
import path from 'node:path';

export const DAY = 24 * 60 * 60 * 1000;

// Panel exports have a log time only. Server reports count late uploads on receipt.
export const receivedAt = (e) => e.receivedAt ?? e.t ?? '';

export function dayFiles(eventsDir) {
  return fs
    .readdirSync(eventsDir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name))
    .sort();
}

// The stored events received in the last `days` days (by file, one per UTC day). Day files only
// grow, so each is parsed again only when its size changed.
export function eventReader(eventsDir) {
  const cache = new Map();
  return (days, now = Date.now()) => {
    const first = new Date(now - days * DAY).toISOString().slice(0, 10);
    const files = dayFiles(eventsDir).filter((name) => name.slice(0, 10) >= first);
    for (const f of cache.keys()) if (!files.includes(f)) cache.delete(f);
    // Each event once: a line written before a failed flush is in the files again after its retry
    // (the review of #425), so the first line with an id is the event.
    const ids = new Set();
    const once = (e) => !e?.id || (!ids.has(e.id) && Boolean(ids.add(e.id)));
    return files
      .flatMap((f) => {
        const full = path.join(eventsDir, f);
        const size = fs.statSync(full).size;
        if (cache.get(f)?.size !== size) {
          const events = fs
            .readFileSync(full, 'utf8')
            .split('\n')
            .flatMap((line) => {
              if (!line) return [];
              try {
                return [JSON.parse(line)];
              } catch {
                return [];
              }
            });
          cache.set(f, { size, events });
        }
        return cache.get(f).events;
      })
      .filter(once);
  };
}
