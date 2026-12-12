// A card above the page's answers (or in them): what's wrong or different, in the panel's own
// words, never the page's. `tone`: '' (red: the carrier stopped the quote, a fill failed, the
// quote's state differs), 'warn', 'info' or 'quiet' (a step that is the agent's). `actions`: its
// buttons, { label, className, onClick }. Drawn by IssueCard (cards-view.jsx): the cards above the
// answers there, the panel's other notes and a report's cards by notes-view.jsx.
function issueSaid({ tone = '', title, text = null, notes = [], sections = [], compare = [], actions = [], role = 'status' }) {
  // `sections`: bulleted lists, each with an optional heading (What's new); only on a card that has them.
  return { tone, title, text, notes, ...(sections.length ? { sections } : {}), compare, actions: actions.filter(Boolean), role };
}

export { issueSaid };
