// Loads usage events for the review scripts from any mix of:
//  - the collection server's data folder (server-data/ or server-data/events/*.jsonl),
//  - JSON-lines files,
//  - "Export log" files from the side panel (rater-usage-*.json).
// Events are de-duplicated by id and sorted by time. Older exports get the export's agent
// initials, and "<Page>-Reload" pages are merged into "<Page>".

import { carrierEvents } from '../../server/service/sessions.mjs';
export { isCarrierEvent, quoteSessions } from '../../server/service/sessions.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { reportsOf } from './carrier-reports.mjs';

function* files(p) {
  const stat = fs.statSync(p);
  if (!stat.isDirectory()) { yield p; return; }
  for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
    const full = path.join(p, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (/\.(jsonl|json)$/i.test(entry.name)) yield full;
  }
}

function readFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.jsonl')) {
    return text.split('\n').filter(Boolean).flatMap((line) => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  }
  const data = JSON.parse(text);
  if (data?.kind !== 'usage-log') return [];
  return (data.events ?? []).map((e) => ({ ...e, agent: e.agent ?? data.agent ?? null }));
}

// Every event in the files once per id, as stored: the quoting history warehouse keeps them all
// (scripts/lib/warehouse.mjs).
export function readEvents(paths) {
  const byId = new Map();
  const noId = [];
  for (const p of paths) {
    for (const f of files(p)) {
      for (const e of readFile(f)) {
        // The same event from the server and from an export: keep when the server received it.
        const prev = e.id ? byId.get(e.id) : null;
        if (e.id) byId.set(e.id, prev?.receivedAt && !e.receivedAt ? { ...e, receivedAt: prev.receivedAt } : e); else noId.push(e);
      }
    }
  }
  return [...byId.values(), ...noId];
}

// `stored`: readEvents(paths), when the caller already read them.
export function loadEvents(paths, stored = readEvents(paths)) {
  const all = stored.map((e) => ({ ...e, page: e.page ? e.page.replace(/-Reload$/, '') : e.page })).filter((e) => e.page !== 'blank');
  return carrierEvents(all);
}

// A layout of a page's questions. A Recalculate's trace (page_layout, reason 'recalculate', W43-44)
// holds the kept answers over time instead, and isn't one.
export const isPageLayout = (e) => e.type === 'page_layout' && e.reason !== 'recalculate';

// session id -> intake_loaded event (state, business class, vehicle types, …)
export function sessionContexts(events) {
  const out = new Map();
  for (const e of events) if (e.type === 'intake_loaded' && e.session) out.set(e.session, e);
  return out;
}

// The quote's own pages (the answer key's and the learner's): not a carrier's login or portal pages,
// nor another product's application; each carrier's in carrier-reports.mjs (quotePage, loginPage).
// A carrier the reports don't know: every page.
export function quotePage(carrier, page) {
  const p = String(page ?? '');
  const r = reportsOf(carrier);
  if (!r) return true;
  return !r.loginPage.test(p) && r.quotePage(p);
}
