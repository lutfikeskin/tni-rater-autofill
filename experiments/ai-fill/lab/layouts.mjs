import { readFileSync, readdirSync } from 'node:fs';
import { RATERS } from '../../../src/carriers.js';

const normalize = (value) => value.trim().toLowerCase().replace(/\s+/g, ' ');
const list = (value) => (value == null ? [] : Array.isArray(value) ? value : [value]);

function readLayouts() {
  const dir = new URL('../../../test/fixtures/progressive/', import.meta.url);
  return readdirSync(dir)
    .sort()
    .flatMap((file) => {
      const match = /^progressive_([A-Z]{2})_.*\.json$/.exec(file);
      if (!match) return [];
      const { pages } = JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
      return Object.entries(pages).flatMap(([page, data]) =>
        data.fields
          .filter((f) => f.ref && f.caption && !f.hidden && !f.disabled && f.opts?.length >= 2)
          .map((f) => ({
            state: match[1],
            expected: f.ref,
            input: { page, label: f.caption, kind: f.kind, options: f.opts },
          })),
      );
    });
}

function exact({ page, label }, peers, rules) {
  const same = (x) => normalize(x) === normalize(label);
  const candidates = rules.filter((r) => list(r.page).includes(page) && list(r.ask).some(same));
  if (!candidates.length) return { reason: 'No exact question' };
  if (candidates.length > 1 || peers.filter((f) => f.page === page && same(f.label)).length > 1)
    return { reason: 'Ambiguous question' };
  const [r] = candidates;
  return r.field ? { ref: r.field, ignored: !!r.ignore } : { reason: 'No reference on rule' };
}

const signature = ({ page, label, kind, options }) =>
  JSON.stringify([page, normalize(label), kind, options.map(normalize).sort()]);

// Hold one state out at a time. The test reference is available only to the scorer.
function transfer(input, peers, training) {
  const key = signature(input);
  const refs = new Set(training.filter((r) => signature(r.input) === key).map((r) => r.expected));
  if (!refs.size) return { reason: 'Unseen layout' };
  if (refs.size !== 1 || peers.filter((f) => signature(f) === key).length !== 1)
    return { reason: 'Ambiguous layout' };
  return { ref: [...refs][0] };
}

export function layoutSurvey(examples = readLayouts()) {
  const rules = RATERS.find((c) => c.id === 'progressive').rules;
  const states = [...new Set(examples.map((x) => x.state))];
  const rows = states.flatMap((state) => {
    const train = examples.filter((r) => r.state !== state);
    const test = examples.filter((r) => r.state === state);
    const peers = test.map((e) => e.input);
    return test.map(({ input, expected }) => {
      const rule = exact(input, peers, rules);
      const reuse = transfer(input, peers, train);
      return {
        state,
        page: input.page,
        label: input.label,
        kind: input.kind,
        options: input.options.length,
        expected,
        rule,
        reuse,
      };
    });
  });
  return { states, distinct: new Set(rows.map((r) => r.expected)).size, rows };
}
