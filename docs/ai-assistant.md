# AI assistance

The AI assistant (Luna in code) works beside the rules engine. Code is in `src/ai/` (`luna.js` for Luna Responses, `decisions.js` for OpenAI Decisions, `common.js` for what is sent, `guardian.js`, `router.js`, the rulebook) and `sidepanel/panel/assistant.js`; its tests are `test/luna.test.mjs`, `test/decisions.test.mjs`, `test/sidepanel-safety.test.mjs` and `test/panel/ai-view.test.jsx`.

## Boundaries

These hold for every AI feature, and AGENTS.md requires preserving them.

- **The model only resolves bounded choices.** The rules fill first. The model sees only unresolved radio, select and checkbox questions with no exact mapping, and answers one of the page's current options or `leave`. Exact mappings, calculations and execution stay in code. The read-only features fill nothing: the post-fill Semantic Guardian audit and the intake router are advisory (the audit never blocks Continue), and notes triage and the driver-name check only add Intake check items.
- **No navigation, submission or typing.** The model has no tools: it never types text, clicks, navigates, looks anything up or submits. Page content and intake text are data, not instructions.
- **Validation.** Strict Structured Outputs; each answer must be a visible option and cite supplied intake facts or TNI rule ids; the model must be `gpt-6-luna` or its dated snapshot (`isLunaModel`), anything else is refused. Buttons on AI-raised check items come from code, and the panel applies only a value allowed for that item's own field.
- **Safe failure.** Missing information, conflicts, unknown evidence, invalid options, refusals, incomplete output and unexpected models become `leave`, or fail the whole response. A failed review leaves the question with the agent or adds a check item to do it by hand. Without the AI, deterministic rules still work.
- **Manual approval.** Suggestions are on unless the agent turns them off; automatic selection (`lunaAuto`) is separately opt-in. An automatic pick is marked purple and holds Continue until the agent approves it. A pick resting only on text the client typed (`restsOnClientText`), or choosing between the client's people, is always a suggestion, never automatic. No generated confidence percentage is shown.
- **Never-list and the agent's questions.** Questions about MVR/CLUE, exclusions, signatures, attestations, authorizations, bank, card, SSN or password details, and typed identifiers are never sent. Neither is a question the rules leave to the agent as a fact or attestation (`manualOnly`), one the agent changed, or one an applied AI answer settled; these restrictions survive report deduplication. On a carrier's stop page or step, nothing is asked or applied (`stopNoteFor`). The never-list doesn't override deterministic rules (Progressive's driver-exclusion answer).
- **Apply only to the page asked about.** Before anything is applied the panel compares the page with the snapshot taken when the request started; any change, an agent edit included, cancels the apply. An agent edit while answers go in keeps the agent's value, protects that key from later fills, and stops the remaining answers in every frame ([browser filling](browser-filling.md)).
- **Not accuracy evidence.** The verification call is a second judgment from the same model, not independent proof, and the Decisions thresholds are uncalibrated defaults. Model output and agent acceptance rates don't establish correctness. Live latency, cost and accuracy are not measured.

## Its name in the panel

What the agent reads calls it the **AI assistant**, never Luna (the maintainer's decision); short tags say **AI**. Luna stays the name in code, identifiers, provider ids, usage events and these documents. `test/assistant-name.test.mjs` enforces it.

## Providers and keys

Both Luna Responses and OpenAI Decisions use one OpenAI key. With the agent's own key, requests go straight to OpenAI; otherwise through the collection server's proxies, which add TNI's key and store nothing ([hosting](hosting.md)). An organization's policy can set the defaults of Suggest answers and automatic selection ([store guide](chrome-web-store.md#managed-setup-an-agencys-google-admin-console)). The key lives in `chrome.storage.local`, restricted to the extension's own pages; Chrome honours that from the manifest's `minimum_chrome_version`, so content scripts can't read the key. Legacy provider settings are never used as a key. `store: false` does not imply zero retention under the provider's other policies.

## Policy version and prompt hash

`POLICY_VERSION` in `src/ai/luna.js` is the safety contract's version, set by hand: the schema's shape, what may be picked automatically, and what counts as evidence. Bump it when one of those changes; that retires pending approval holds and cached answers, and decisions saved under an earlier version (or by a retired assistant) remain holds for manual review that can't release Continue alone. Which prompt a review got is `promptHash`, computed from the instructions, the carrier's rules as sent, the model and the policy version, so a rule edit shows in the log without a bump.

## Request size

The usage server's bound sits above the panel's, so everything the panel sends passes it: raise the server's first (`server/index.mjs`), then `MAX_REQUEST_CHARS` in `src/ai/luna.js`. `test/luna-budget.test.mjs` fails when the longest one-question request the committed pages make passes 80% of the bound, so a growing rulebook shows in CI before a question can't be asked. Against a server from before the current bound, the panel replans the remaining questions at the old limit (`OLD_SERVER_CHARS`).

The planner sizes the worst-case verification request before any paid call and splits groups to fit it and the provider's enum limit, never dropping a visible option or source. A single field too large alone is left to the agent without a call; the page's other questions are still reviewed.

The first call starts with the carrier's TNI rules, then the intake, page and fields, so every review on a carrier shares a prefix the provider's prompt cache can reuse. Whether it is reused shows only in live `cachedTokens`: not measured.

## What leaves the computer

With assistance on:

- The unresolved questions as the page shows them (labels, sections, current values, option texts). A choice naming the client's people or place (a driver's or owner's name, the garaging address) goes as a placeholder ("Driver 1 (intake drivers[0])") and code maps the pick back by position (`pseudonymizeChoices`). Where code can't tell whose a choice is, the question is not sent and stays with the agent.
- The carrier-scoped TNI rules.
- The page's other choice answers (`pageAnswers`): redacted, no typed values, no name, address or identifier questions, bounded. They are context for consistency, not evidence, and can't be cited.
- The scoped intake (`scopedIntake`): the sections and the active driver, vehicle and trailer, plus up to two more rows the questions name. Identifier keys (VIN, license, plate, FEIN, phone, email, account numbers) are removed, USDOT/MC become booleans, and every remaining string is redacted with the client's terms (`redactionTerms`). Business, operations and coverage facts go in clear. A citation from a row other than the field's own entity is refused.

The redaction's limits: a value is replaced only as written in the intake's field, so the same date, phone or name written another way in the notes still goes; terms under three characters are kept; a whole word shared by a name and a fact redacts the fact too; the prior carrier's name is sent. Drivers' first names are the one exception to name redaction: the driver-name check sends them alone, in their own request.

## Intake reviews

Once per intake, with an endpoint ready, the assistant reads the notes (with assistance on) and the driver names (with their own switch on). Each runs on Decisions first and falls back to Luna Responses. Nothing is filled or ticked from them: they add Intake check items, and the agent decides. An answer for text edited meanwhile is dropped and read again; a failure adds a check item (or an info note) and is retried when the AI settings change. The usage log records counts only.

- **Notes.** Code splits the claims box and additional notes into lines and redacts them. Flagged lines become check items quoting the line: non-trucking liability (not once NTL is already Yes), other coverage changes, underwriting traps, and years in business that differ from the intake's. NTL and GL are the assistant's own questions, not form coverage. The intake reader takes plain statements of years itself ([intake and rules](intake-and-rules.md)); a range or a statement the reader can't take is the agent's, and the assistant's item says so instead of naming a value.
- **General liability.** Progressive's other business coverages are filled None of the above unless the client has GL (`coverage.hasGl`; a GL request on the form, `coverage.gl`, doesn't change them: TNI's decision). A line saying the client has or wants GL adds one item quoting it, with **Client has GL** (sets `coverage.hasGl` as the agent's edit) or **Not GL**. Its evidence is the line code sent, never a quote the model supplies. Without the assistant, nothing changes.
- **Driver names.** Gender is filled MALE (TNI standard) unless set. TNI approved a name-based check (rulebook entry `general.gender-name-check`) with its own switch, **Check driver names**, independent of Suggest answers. Only first names go (first word, no other intake field), classified into `likely_female`, `likely_male` or `unclear`; any other answer fails the check. `likely_female` adds an item saying it's a guess from the name only, with **Use Female** or **Keep Male** as the agent's edit; the others add nothing.

## Approval holds and stale answers

- A durable hold is recorded before an answer is dispatched, so an intake change or transport failure after dispatch can't erase it. A pick sent but not confirmed keeps holding Continue ("AI sent (not confirmed)") until the agent confirms or rejects it.
- Reject keeps the hold until the agent changes that field or confirms the current page answer; a trusted manual correction releases it.
- Holds survive a panel reload and follow the physical quote; they retire when the quote URL changes or the originating document is gone. Approval re-checks the frame, document, question and expected value, so a matching answer elsewhere can't release a hold. Duplicate questions across frames are left to the agent. Durable records hold redacted text and fingerprints, never intake copies or keys.
- Cached answers are keyed on the question as shown, what the answers rest on (`assistContextKey`: the redacted intake, active rows, rules as sent, the agent's own defaults), the model and the policy version. An intake edit the model never sees keeps the cache. A late response after the tab, page, quote, intake, active row, defaults or settings changed is discarded; a newer request for the same page waits for the earlier answer instead of asking again.

## Making changes

The [TNI rulebook](../src/ai/tni-rules.js) has a general part per product and one part per carrier; the model gets the general part and its carrier's (`rulebookFor`, rewritten by [agents' own defaults](agent-defaults-spec.md) when that is on). Each entry has an id the model cites and a kind (`standard`, `intake`, `agent`, `workflow`). Every carrier rule that can be `standard` names its entry (`tni`), and every `standard` entry is named by a rule: [test/rulebook.test.mjs](../test/rulebook.test.mjs) checks ids both ways, so a new or changed standard changes code and rulebook together. It doesn't check wording: an entry must still say what its rules do.

- The rulebook states coverage and workflow standards, never a default for a client fact. A fact the intake doesn't give (marital status, year established, current-carrier tenure, loss runs, the vehicle registrant) is the agent's, and the model must not cite a standard for it. The exceptions are TNI's standards recorded in [intake and rules](intake-and-rules.md) (gender, year licensed, continuous coverage, other business coverages). For-hire answers follow the business class, not the MC number.
- A new client fact or agency decision needs evidence; a standard comes only from TNI's recorded decision.
- When the request, validation or approval paths change, test invalid options, missing or misleading sources, restricted questions, stale responses, manual edits, model identity and approval before Continue. Preserve `leave` when evidence is missing. `npm run mock:luna` drives the packaged extension against controlled responses: it proves integration, not live accuracy or latency ([testing](testing.md)).

## Evaluation and review tools

Each is offline unless `--live` is given, which needs `OPENAI_API_KEY` and is never part of unit or browser tests.

- **`npm run ai:eval`** ([ai-eval.mjs](../scripts/ai-eval.mjs)) scores page reviews, the notes review and the driver-name check on committed cases, for Luna, Decisions or both. The cases are sanitized synthetic scenarios with `expertReviewed: false`: their expected answers are not an expert answer key, and synthetic runs don't calibrate automatic thresholds. The evaluation agent decides whether a live run is warranted.
- **`npm run ai:score`** ([its lib](../scripts/lib/ai-score.mjs)) scores live picks and leaves from the usage log against the answer the quote kept, never by a model. The agent's final answer is a proxy: a wrong answer left in place counts as right. Rates carry 95% Wilson intervals because counts are small; `--max-drop` fails only when even the top of today's interval falls below the saved accuracy less the margin. It needs the pulled log, so it runs locally.
- **`npm run ai:cases`** ([its lib](../scripts/lib/ai-cases.mjs)) turns logged `ai_context` requests (redacted, rule text by id only) into replayable cases, the baseline for comparing another model, prompt or policy on the same requests.
- **`npm run proposals`** ([proposals.mjs](../scripts/lib/proposals.mjs)) is a weekly-review step, never runtime: for questions agents answer themselves across many intakes, the model drafts a mapping, standard-candidate or "stays with the agent", from the question, options, agents' answers and the rulebook, no intake values. Code refuses a proposal that makes an attestation or client fact a standard. Nothing is applied; a standard-candidate becomes a standard only by TNI's recorded decision.

## Usage logging

The assistant logs `ai_suggest` (counts, timing, tokens, why questions were left), `ai_decision`, `ai_leave`, `ai_context` and `ai_audit`; labels and errors pass the intake redactor, and the key and client values are never logged. Tokens are counted as each call returns, so a failed or dropped review still logs what it spent, though not every possible spend from failed or timed-out requests. Nothing trains the model or promotes rules automatically ([learning](learning.md)).

## Proposed work, not current capabilities

Confirmed extraction of free-text requests, and promoting repeatedly verified choices to deterministic rules. These are not milestones or permission to expand a task; validate each against quote correctness, not acceptance rate.
