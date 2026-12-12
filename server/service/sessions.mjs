// Session membership shared by the live dashboard and the offline review.
// Callers normalize page names, validate their own test lists and choose
// whether the maintainer's installations identify additional test sessions.
export const isCarrierEvent = (e) => !!e.carrier && e.carrier !== 'test';

function carrierSessions(events) {
  return new Set(events.filter((e) => isCarrierEvent(e) && e.session).map((e) => e.session));
}

// A PDF loaded and never taken to a carrier is no quote. Include all events
// in the lookup so a quote whose fills came later still counts.
export function quoteSessions(events) {
  const sessions = carrierSessions(events);
  return new Set(
    events
      .filter((e) => e.type === 'intake_loaded' && sessions.has(e.session))
      .map((e) => e.session),
  );
}

// Drop the local test page. Keep the rest of a mixed session if the agent
// also worked on a real carrier. Intake events have no carrier of their own.
export function carrierEvents(all) {
  const onTest = new Set(
    all.filter((e) => e.carrier === 'test' && e.session).map((e) => e.session),
  );
  const onCarrier = carrierSessions(all);
  return all
    .filter((e) => e.carrier !== 'test' && (!onTest.has(e.session) || onCarrier.has(e.session)))
    .sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
}

export function markedTests(events, prefixes, maintainer) {
  const listed = (event) =>
    event.intakeId &&
    prefixes.some((prefix) => String(event.intakeId).toLowerCase().startsWith(prefix));
  const tests = new Set();
  const marks = new Map();
  for (const event of events) {
    if (!event.session) continue;
    if (event.type === 'intake_marked') marks.set(event.session, event.test === true);
    if (event.type !== 'intake_loaded') continue;
    if (event.test === true || listed(event) || maintainer?.(event)) tests.add(event.session);
  }
  // Apply each session's final mark after all loads, including a mark
  // that precedes a repeated load. Set iteration order matters to callers.
  for (const [session, test] of marks) {
    if (test) tests.add(session);
    else tests.delete(session);
  }
  return tests;
}

// One answer per session, page, view and question. Preserve label text for
// historical events without a stable key or question code.
export const answerOnce = (e) => `${e.session}|${e.page}|${e.view ?? ''}|${e.key ?? e.q ?? ''}|${e.label ?? ''}`;
