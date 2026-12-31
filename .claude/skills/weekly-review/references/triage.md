# Reading the signals

What each source usually means, what to check before concluding, and which layer owns the change (the table in `docs/corrections.md`).

| Signal | Usually means | Check before concluding | Layer · document |
| --- | --- | --- | --- |
| Problem report | The agent's own account; several often share one cause | The build, the fill around it, fixes on `main` since | Any · `docs/corrections.md` |
| Autofill corrected (`vsAutofill: different`) | Wrong mapping, translation or entity, or one client's legitimate exception | The same correction across different intakes? One client's request is not a rule | Mapping or scoped rule · `src/carriers/`, `src/ai/rulebook/` |
| Autofill put back (`vsAutofill: same` from another value) | The carrier overwrote our answer, or undid the agent's edit | Which page and helper ran just before | Browser execution · `docs/browser-filling.md` |
| `option.no-match` | The carrier changed a list, or a rule's value isn't offered for this state or product | The question's options in recent layouts (`npm run layouts`) | Carrier change or rule value |
| `answer.not-kept`, `answer.invalid` | Format (ZIP+4, phone, date), a redraw, or a validation rule | The intake's value shape and what the agent typed | Normalizer or execution |
| `unfamiliar` | No rule claims the question: new, reworded, or deliberately unmapped | New this period? Same text under another name? The same meaning on another carrier (`docs/concepts.md`) shows how TNI answers it | Rule (needs an answer source), or the agent's with a note |
| `leftRequired` | Often a fact or attestation that must stay the agent's | The rule's `source` | Drop if intended; else rule |
| `noData` | The intake doesn't hold the answer | A client fact (stays the agent's) or an intake read gap (the PDF had it)? | Intake reading, or an intake form change for the maintainer |
| Blocker `button: X (waiting for Y)` | A helper's prerequisite never came, so the flow stalls | Did the agent click it by hand? Which page came before? | Browser execution (helpers) |
| `pageChanged`, `reworded`, `renamed`; new questions, answers or follow-ups | The carrier changed the page or added a branch | A capture now; the layouts before and after; its options and when it shows. For `renamed`, the signals' "Renames to review" gives the rule's line and a proposed `fieldAliases` line (or the new id's masked shape): check that the new control is the same question before adding it | Capture, then rule locator and fixtures; Decide for its answer |
| AI errors by build | A request or context problem in that build | Do newer builds still show it? | AI · `src/ai/` |
| AI dismissed or rejected | A wrong suggestion, or a question that needs a rule | The evidence it cited; the question's `source` | AI rulebook or prompt, or a rule after a Decide |
| AI accepted often | A candidate for a plain rule | Only with a TNI standard behind it: acceptance is not correctness | Decide |
| Intake warnings, fields corrected in the panel | The reader or normalizer misreads a form shape | The raw form value's shape | Intake reading · `src/normalize.js` |
| USDOT or MC number or status filled after `id.invalid` | A malformed registration may have counted as present (W53-18) | Match the warning path to the answer, check for a panel correction before the fill and rule out TNI’s independent non-trucking No | Intake reading and shared plan hold |
| Learner: standard, by state, page answer | Agents answer alike | Is it the client's decision (coverage, limits, payment)? | Decide |
| Learner: mapping | Agents type the same intake field | Does the field mean the same thing? | Fix when it does |
| Benchmark: kept answers changed or lost | A rule change alters answers agents accepted | Intended (a decision since) or a regression? | Rule · `docs/learning.md` |
| Fields the server dropped | The usage server is older than the extension | `node scripts/server-check.mjs`; deploy the server first | Infrastructure · `docs/hosting.md` |
| `fill_error` stale, answers on another client's quote | S1 safety | The tab, intake and revision in the fill context | Browser execution or panel |

## Pitfalls

- **Testing versus agents' work.** `channel` `unpacked` or `source` is a development copy; `store` is what agents install, but the maintainer also runs live quotes on development copies. Test runs are recognized by intake, not by channel. An intake quoted many times in a short time is probably a test: ask.
- **Old events lack fields.** A field an older build didn't send is "unknown", not "absent"; [learning](../../../../docs/learning.md) says which version added what.
- **Question ids are not identities.** Carriers renumber questions (Progressive across a whole flow; GEICO's `Id_<Name>_<n>` on every redraw). Identify a question by its data-model name (`ref:`) or its text on its page, as the reports do; the learner and the review group GEICO's and AmWINS' questions by page, step and label.
- **`[client]` and masked numbers** are redaction placeholders: "Co[client]ges" is "Coverages" with a client word redacted.
- **One-address applications** (AmWINS, GEICO) name steps, not pages: `page › step`. A step heading can carry counts ("My Incomplete Submissions 3"). GEICO's step is its progress bar's, and none is named while the page title disagrees.
- **GEICO quote outcomes.** A GEICO quote counts as done once it reaches one of the agent's stop steps (a `fill_run` with blocker `stop: <step>`; on Progressive's stop page that means declined). Reaching Final Quote Details means it was rated; whether the agent then finished it with GEICO isn't in the log.
- **Intended agent questions.** Facts and attestations (`source: 'fact'`, `'attestation'`, `clientFact` without an answer) are left to the agent on purpose. "More agent work" there is a Decide item at most (an intake form question, a TNI standard), never a silent default.
