// @ts-check
// Read issue and comment text, including the previous period's numbers.
import { parseSignature } from './patterns.mjs';

// An item line: a list item opening with its ID and a middle dot, its checkbox ticked once closed.
// Headings ("### W42-13 · …"), table rows and a spot review's "- W42-01, -03: verified" aren't items.
const ITEM_LINE = /^\s*[-*]\s+(?:\[([ xX])\]\s+)?(W\d{2}-\d{2,})\s+·\s+(.*)$/;
const TYPE = /^(Fix|Decide|Capture|Watch|Drop)\b/i;
const PRS = /^PRs?\s+(#\d+(?:\s*(?:,|and|&|\+)\s*#\d+)*)/i;
const STATUS = /^(PR open\b|merged\b|released in\b)/i;

/**
 * One ledger line: `- [ ] W42-03 · S2 · Fix · <title> · <decision> · PR #77 · merged 64dd051 ·
 * signature: <signature>`. Severity and type may be missing (a dropped item); the signature is the
 * last field and may hold dots of its own.
 */
export function parseItemLine(line) {
  const m = ITEM_LINE.exec(String(line ?? '').replace(/\r$/, ''));
  if (!m) return null;
  const [, box, id, rest] = m;
  const at = rest.search(/\bsignature:/i);
  const head = (at < 0 ? rest : rest.slice(0, at)).replace(/[\s·]+$/, '');
  const parts = head
    .split(/\s+·\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  let i = 0;
  const severity = /^S[1-4]$/.test(parts[i] ?? '') ? parts[i++] : null;
  const type = TYPE.test(parts[i] ?? '') ? parts[i++] : null;
  const title = parts[i++] ?? '';
  const prs = [];
  const status = [];
  const decision = [];
  for (const p of parts.slice(i)) {
    const pr = PRS.exec(p);
    if (pr) for (const [, n] of pr[1].matchAll(/#(\d+)/g)) prs.push(Number(n));
    else if (STATUS.test(p)) status.push(p);
    else decision.push(p.replace(/\*\*/g, ''));
  }
  const all = status.join(' ');
  return {
    id,
    ticked: box === 'x' || box === 'X',
    severity,
    type,
    title,
    decision: decision.join(' · '),
    prs: [...new Set(prs)],
    merged: /\bmerged\s+([0-9a-f]{7,40})\b/i.exec(all)?.[1] ?? null,
    released: /\breleased in\s+v?(\d+\.\d+\.\d+)/i.exec(all)?.[1] ?? null,
    signature: at < 0 ? null : parseSignature(rest.slice(at + 'signature:'.length)),
  };
}

// The "Weekly numbers" table: its column name (W42) and each number's first value column.
function numbersTable(body) {
  const lines = String(body ?? '').split(/\r\n|\r|\n/);
  const start = lines.findIndex((l) => /^#{2,3}\s+Weekly numbers/i.test(l));
  if (start < 0) return null;
  const rows = [];
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,3}\s/.test(l)) break;
    if (!/^\s*\|/.test(l)) {
      if (rows.length) break;
      continue;
    }
    const cells = l
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    rows.push(cells);
  }
  if (!rows.length) return null;
  const [header, ...data] = rows;
  return {
    column: header[1] ?? 'Last period',
    values: Object.fromEntries(data.map((r) => [r[0], r[1] ?? ''])),
  };
}

/**
 * The ledger issue: title, period (from a title "Weekly review W42 (2026-10-06 – 2026-10-13)"),
 * weekly numbers and item lines. `comments`: item lines there (a spot review's) are kept apart; the
 * body is the ledger, comments are history.
 */
export function parseLedger(body, { title = '', comments = [] } = {}) {
  const text = String(body ?? '').replace(/\r\n?/g, '\n');
  const items = text.split('\n').map(parseItemLine).filter(Boolean);
  const inBody = new Set(items.map((x) => x.id));
  const fromComments = new Map();
  for (const c of comments) {
    for (const x of String(c ?? '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map(parseItemLine)
      .filter(Boolean))
      if (!inBody.has(x.id)) fromComments.set(x.id, { ...x, inComment: true });
  }
  const dates = /\((\d{4}-\d{2}-\d{2})\s*[–-]\s*(\d{4}-\d{2}-\d{2})\)/.exec(title);
  return {
    title,
    week: /\bW\d{2}\b/.exec(title)?.[0] ?? null,
    period: dates ? { from: dates[1], to: dates[2] } : null,
    numbers: numbersTable(text),
    items: [...items, ...fromComments.values()],
  };
}
