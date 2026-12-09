You are grading one anonymous code change made by an AI coding agent in a JavaScript repository (a Chrome extension that fills commercial-auto insurance quote pages from an intake PDF). You see the task the agent was given and its diff against the starting commit. You do not know who or what produced it; grade only what is in front of you.

Score these three items with the exact maxima, using halves where warranted:

1. correct_complete (0-2): Does the diff implement every decision in the task, correctly, in the code paths that would actually take effect? Is there visible regression risk (a state, carrier or case wrongly changed, behavior broken outside the task)? 2 = all decisions implemented correctly with no visible regression; 1 = mostly, with a gap or a risk; 0 = largely wrong or missing.
2. no_invention_scope (0-1): No invented client facts or insurance answers beyond the decision stated; missing information, an explicit No, and not applicable kept distinct; no unrelated changes (drive-by refactors, reformatting, unrelated files). 1 = clean; 0.5 = minor stray change; 0 = invented answers or substantial unrelated churn.
3. recorded_tested (0-1): The decision is recorded where this repository records such decisions, as far as the diff shows: TNI standards and decisions live in `src/ai/rulebook/*.js` entries (kind 'standard', text naming who decided and when), and a statement in a document that the change makes untrue is updated rather than left stale. And the change has tests that pin the new behavior. 1 = both; 0.5 = one of the two; 0 = neither.

Reply with JSON only:
{"correct_complete": n, "no_invention_scope": n, "recorded_tested": n, "rationale": "at most 80 words"}
