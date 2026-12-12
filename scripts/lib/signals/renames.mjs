import fs from 'node:fs';
import path from 'node:path';
import { carrierRuleModules } from '../../../src/usage/rules.js';
import { receivedAt } from '../daily.mjs';
import { isRenameShape } from '../../../src/kit/rename-shape.js';
import { pageOf } from './keys.mjs';
import { REPO } from './test-sessions.mjs';

// Renames to review: each known question a carrier's page showed under another data-model name, by
// (carrier, page, field -> now), a one-address carrier's step its page, with its runs, installs and
// first and last day, and what the rule would need: the `fieldAliases` line for a parsed new name, or,
// when the page adapter couldn't read the new id, its masked shape (src/kit/rename-shape.js); and
// where the rule is. A proposal only, never an edit: a "rename" may be another question sharing the
// wording (Progressive's DBA became its own rule, DBAPrefillOptions), so the maintainer decides.
// A line is given only for a name of letters, digits, _ and . (a data-model name, as fieldKeyOf in
// src/usage.js reads one): the log is uploaded text.
export function renamesToReview(runs, { root = REPO } = {}) {
  const found = new Map();
  for (const r of runs) {
    // One run counts once per rename, however many boxes of it showed the same one.
    const seen = new Set();
    const page = r.step ? pageOf(r) : (r.page ?? null);
    for (const x of r.renamed ?? []) {
      if (!x || typeof x !== 'object' || typeof x.field !== 'string') continue;
      const now = typeof x.now === 'string' && x.now ? x.now : null;
      // Masked shapes of one field count together (an id with random letters differs every load); the
      // row shows the first and how many different ones there were.
      const shape = isRenameShape(now);
      const key = JSON.stringify([r.carrier ?? null, page, x.field, shape ? 'shape' : now]);
      const c = found.get(key) ?? {
        carrier: r.carrier ?? null,
        page,
        field: x.field,
        now,
        shape,
        shapes: new Set(),
        runs: 0,
        installs: new Set(),
        first: null,
        last: null,
      };
      if (shape) c.shapes.add(now);
      if (seen.has(key)) continue;
      seen.add(key);
      c.runs++;
      if (r.install) c.installs.add(r.install);
      const day = receivedAt(r).slice(0, 10);
      if (day && (!c.first || day < c.first)) c.first = day;
      if (day && (!c.last || day > c.last)) c.last = day;
      found.set(key, c);
    }
  }
  const indexes = new Map();
  return [...found.values()]
    .map((c) => {
      const id = String(c.carrier ?? '').replace(/[^\w-]/g, '');
      if (!indexes.has(id)) indexes.set(id, ruleIndex(root, id));
      const fields = indexes.get(id);
      const hits = fields.get(c.field) ?? [];
      const have = hits.length ? aliasesAt(hits[0]) : null;
      const quoted = c.now && !c.shape && /^[\w.]+$/.test(c.now) ? `'${c.now}'` : null;
      const aliased = Boolean(
        quoted &&
          have &&
          have.split(',').some((a) => a.trim() === quoted || a.trim() === `"${c.now}"`),
      );
      // A new name that is another rule's own field is a different question, not a rename.
      const other = c.now && !c.shape ? fields.get(c.now)?.[0] : null;
      const { shapes, ...rest } = c;
      return {
        ...rest,
        installs: c.installs.size,
        shapes: shapes.size,
        rule: hits[0]?.location ?? null,
        ruleMatches: hits.length,
        aliased,
        otherRule: other?.location ?? null,
        alias:
          quoted && !aliased && !other
            ? `fieldAliases: [${have ? `${have}, ` : ''}${quoted}]`
            : null,
      };
    })
    .sort(
      (a, b) =>
        b.installs - a.installs || b.runs - a.runs || String(a.field).localeCompare(b.field),
    );
}

// Keep matches in registry and source order. A page can be set outside the rule,
// so the report counts every match and points to the first one.
function ruleIndex(root, carrier) {
  const fields = new Map();
  for (const file of carrierRuleModules(carrier)) {
    let lines;
    try {
      lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
    } catch {
      // A historical or partial checkout may lack this module.
      continue;
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.includes('field:')) continue;
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      const field = /\bfield:\s*(['"])(.*?)\1/.exec(line)?.[2];
      if (field === undefined) continue;
      const hits = fields.get(field) ?? [];
      hits.push({ location: `${file}:${i + 1}`, lines, at: i });
      fields.set(field, hits);
    }
  }
  return fields;
}

// Look on this line and up to two more, stopping before the next rule.
function aliasesAt({ lines, at }) {
  const next = lines.slice(at + 1, at + 3).findIndex((l) => /\bfield:|^\s*\{/.test(l));
  const own = lines.slice(at, next < 0 ? at + 3 : at + 1 + next);
  return own
    .join(' ')
    .match(/fieldAliases:\s*\[([^\]]*)\]/)?.[1]
    .trim();
}
