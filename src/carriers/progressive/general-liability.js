// @ts-check
import { glRequested, glUnrequested } from '../../util.js';

// General liability the intake asks for (Requested coverage). TNI (2026-10-20, after an AR run
// that recorded the open section): the "+" in the General Liability row adds it (openGl), its
// questions get TNI's standard answers (glQuestion), the limit is the intake's, else TNI's
// default $1M per occurrence / $2M aggregate (the Intake step warns too: gl-limit.missing), and
// Done with this coverage closes it (doneGl) before the bill plan.
const GL_DEFAULT_LIMIT = '$1M/$2M';
// The intake's limits Progressive offers (it lists $1M/$1M and $1M/$2M only).
const GL_OPTIONS = { '$1M/$2M': '$1,000,000/ $2,000,000 Aggregate' };
// The request, and its section's answers when there is none: util.js (glRequested, glUnrequested).
export const glLimitNote = (r) =>
  glUnrequested(r) ??
  (r.coverage.glLimit && !GL_OPTIONS[r.coverage.glLimit]
    ? `The intake asks for a ${r.coverage.glLimit} general liability limit, which Progressive doesn't offer ($1M/$1M or $1M/$2M): choose it yourself.`
    : null);
export const glLimitWarn = (r) =>
  !glRequested(r) || r.coverage.glLimit
    ? null
    : `TNI's default limit, ${GL_DEFAULT_LIMIT} ($1M per occurrence, $2M aggregate), as the intake gives none: confirm it with the client.`;
export const glLimit = (r) => GL_OPTIONS[r.coverage.glLimit ?? GL_DEFAULT_LIMIT] ?? null;
// Left to the agent (no GL request, or a limit Progressive doesn't offer): a fact, never Luna's.
export const glLimitSource = (r) =>
  glLimitNote(r) ? 'fact' : r.coverage.glLimit ? 'derived' : 'standard';
export const glAddNote = (r) =>
  `The intake asks for general liability: add it with "+" in the General Liability row${glLimit(r) ? `, with ${glLimit(r)}` : ''}, then fill this page again.`;
// A General Liability question no rule knows (its section's five are below): the agent's.
export const glNote = () => "This general liability question isn't mapped: answer it yourself.";
