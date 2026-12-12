import { RequestTooLarge, evidenceFor, scopedIntake, BATCH_SIZE, entityField } from '../common.js';
import {
  MAX_REQUEST_CHARS,
  object,
  request,
  withRows,
  buildRequest,
  pageContext,
  VERIFY_INSTRUCTIONS,
} from './request.js';
export function buildVerification(suggestions, context, { limit = MAX_REQUEST_CHARS } = {}) {
  const proposed = {},
    sources = {},
    sourceIds = new Map();
  for (const x of suggestions.filter((x) => !x.leave)) {
    const cited = x.evidenceSources.map((source) => {
      const fingerprint = JSON.stringify(source);
      if (!sourceIds.has(fingerprint)) {
        const id = `s${sourceIds.size + 1}`;
        sourceIds.set(fingerprint, id);
        sources[id] = source;
      }
      return sourceIds.get(fingerprint);
    });
    proposed[x.id] = {
      label: x.label,
      section: x.section,
      ...entityField(x, context),
      answer: x.choice,
      sourceIds: cited,
    };
  }
  return verificationRequest(
    proposed,
    sources,
    withRows(
      suggestions.filter((x) => !x.leave),
      context,
    ),
    limit,
  );
}

function verificationRequest(proposed, sources, context, limit) {
  const properties = Object.fromEntries(
    Object.keys(proposed).map((id) => [
      id,
      object({ supported: { type: 'boolean' }, gap: { type: 'string' } }),
    ]),
  );
  return request(
    object({ decisions: object(properties) }),
    {
      carrier: context.carrier,
      page: context.page,
      active: context.active ?? {},
      intake: scopedIntake(context.record, context.active ?? {}, context.rows ?? {}),
      sources,
      proposed,
      ...pageContext(context),
    },
    VERIFY_INSTRUCTIONS,
    2048,
    'carrier_review',
    limit,
  );
}

function preflightVerification(items, context, limit) {
  // A decision can cite at most four sources. Bound the largest possible union and
  // answers before paying for proposals, without truncating facts or visible options.
  context = withRows(items, context);
  const ranked = Object.values(evidenceFor(context).sources)
    .sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length)
    .slice(0, items.length * 4);
  const sources = Object.fromEntries(ranked.map((source, i) => [`s${i + 1}`, source]));
  const longestId = `s${ranked.length}`;
  const proposed = Object.fromEntries(
    items.map((x) => [
      x.id,
      {
        label: x.label,
        section: x.section,
        ...entityField(x, context),
        answer: x.options.reduce((longest, option) =>
          JSON.stringify(option).length > JSON.stringify(longest).length ? option : longest,
        ),
        sourceIds: Array(4).fill(longestId),
      },
    ]),
  );
  verificationRequest(proposed, sources, context, limit);
}

// Plan every group before starting paid requests. Split oversized groups without dropping
// options or facts. A question too large even alone is left to the agent (`tooLarge`, by its place
// in `items`) and the group goes on with the next one. A question Luna may not review (invalid, or
// on the never-list) still stops the whole run: collectItems keeps those out, so one here is a
// programming error. `start`: the first question to plan (a plan again at OLD_SERVER_CHARS).
export function requestGroups(items, context, limit, start = 0) {
  const fits = (batch) => {
    try {
      const body = buildRequest(batch, context, { limit });
      preflightVerification(batch, context, limit);
      return body;
    } catch (error) {
      if (error instanceof RequestTooLarge) return error;
      throw error;
    }
  };
  const groups = [],
    tooLarge = [];
  for (let next = start; next < items.length; ) {
    let group = null;
    while (next < items.length && (group?.batch.length ?? 0) < BATCH_SIZE) {
      const batch = [...(group?.batch ?? []), items[next]],
        body = fits(batch);
      if (!(body instanceof RequestTooLarge)) {
        group = { batch, at: [...(group?.at ?? []), next], body };
        next++;
        continue;
      }
      const alone = group ? fits([items[next]]) : body;
      if (!(alone instanceof RequestTooLarge)) break;
      tooLarge.push({ at: next, error: alone });
      next++;
    }
    if (group) groups.push(group);
  }
  return { groups, tooLarge };
}
