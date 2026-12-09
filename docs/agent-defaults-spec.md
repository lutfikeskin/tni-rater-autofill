# Spec: agents' own defaults ("My defaults")

Status: **in progress**. On in the unpacked copy; hidden from agents' store build until TNI's managers approve it (`RELEASED_TO_AGENTS`, below). Built in phases: 1 the server, 2 the generic hooks, 3 the module, 4 the review tooling, 5 the Settings page with the quote's question and logging, 6 Advanced (per-carrier amounts and "Ask me"). Not yet: carrier-only coverage standards (which ones is TNI's to list). TNI's answers to the open questions below are pending; the maintainer's provisional choices apply until then.

## Goal

Agents can replace TNI's standard answers with their own, from Settings, without changing how anything else is decided:

1. **TNI defaults** (basic): the shared coverage amounts every carrier fills, set once for all carriers.
2. **Advanced**: the same amounts per carrier, each carrier's own coverage standards, and "Ask me" instead of a filled TNI standard.

A default never answers a question the client answers, or one only the agent may answer.

## Priority order

Highest first; the first with an answer decides.

| # | Who decides | Notes |
| --- | --- | --- |
| 1 | The agent on the page, or in the panel's edit | Answer retention keeps it |
| 2 | `intake` / `derived` | What the client asked for |
| 3 | A rule's own exception: a state or carrier rule whose source isn't `standard`, or a hand-off to the agent (`fact`, `attestation`, physical damage declined in the notes) | A default never reaches these |
| 4 | **Agent default, advanced** (this carrier) | |
| 5 | **Agent default, basic** (all carriers) | |
| 6 | TNI `standard` | |

Two invariants make this safe: a default only replaces a value that plan building already resolved as `standard` (rows 1–3 can't change by construction), and a standard TNI marks `locked` skips rows 4 and 5.

## The new source

- `agent-default` exists only while the module does: core's `SOURCES` in [plan.js](../src/plan.js) doesn't list it; the server accepts it (`FIELD_SOURCES` in `server/agent-defaults.mjs`). The step is filled; it is neither an agent's own source nor `manualOnly`.
- A default equal to TNI's value stays `standard`, so logs don't fill with no-op overrides.
- **Review mode** (a business class not validated for the carrier) treats it like a standard: the step keeps the standard's `reviewRequired`, so Continue waits. No test asserts this yet.
- It has its own tag ("Your default") and its own page colour (teal, neither the standard's blue nor the intake's green); the report shows both amounts ("Med Pay $1,000 (your default; TNI: $5,000)").
- `isStandard` in [resolution.js](../src/resolution.js) stays TNI-only; `isAgentDefault` lives in the module.

## Settings UI

### TNI defaults (basic)

One row per shared coverage amount (UM CSL, Med Pay, comprehensive and collision deductibles, rental), under the profile in force.

- Each row defaults to **Use TNI's**, which stores nothing, so it follows TNI when TNI changes its standard. A pinned row whose TNI value changed since shows "TNI's is now $X".
- **Pick-lists only, no free text.** The basic list (`choices.all`) is what every carrier sells; an amount only some carriers sell goes under Advanced.
- Comp and collision are split because carriers ask them separately, though TNI keeps one `STANDARDS.deductible` for both.

### Advanced

One group per carrier, its purpose said in a line inside it (not a tooltip, which keyboard users never see).

- **Per-carrier amounts**: "As above" by default, every amount that carrier sells, and "TNI's" where the basic row replaces the standard, so one carrier can keep TNI's.
- **Carrier-only coverage standards** (AmWINS towing, GEICO's UM deductible and UM/UIM type, Progressive's MD PIP): not built. Each needs a registry entry, `std` on its rules, and TNI's list of which.
- **Ask me**: offered for the five coverage amounts, per carrier. The step becomes the agent's (`fact`-like, `manualOnly`, with a note, never the AI's).
- **Workflow standards offer only TNI's answer or "Ask me", never a different fixed answer.** They are assumptions about the client (no hazmat, continuously insured); an agent's preset Yes or No would answer for every client without evidence. "Ask me" moves the answer toward the agent, which is never less correct. None is offered today.
- Per-state overrides are not in v1 (open question 3).

## Code design

The feature lives in `src/agent-defaults/` (registry, overlay, entry point with the off switch), `sidepanel/panel/agent-defaults/` (store and Settings view) and `server/agent-defaults.mjs`. Core code gets only generic hooks that know nothing about defaults (`buildPlan`'s `overlay`, the panel's one `planFor()`, `rulebookFor`'s `rewrite`, `tni` on steps); with nothing plugged in each does nothing, so every answer is TNI's. `test/agent-defaults.test.mjs` holds the import boundary, and `test/plan-hooks.test.mjs` fails if a panel file calls `buildPlan` directly, so the plan that fills, the one that logs and the one the AI reads can't disagree.

### Rules: metadata, not rewrites

A standard rule an override may change carries `std`: its registry id, how the carrier writes an amount (`write`, and `name`, `note`, `aliases` where those state it), and where the default applies (`applies`). The rule's own `value` is untouched, so it still gives TNI's answer alone. See `src/agent-defaults/registry.js` (`DefaultEntry` in `types.js`).

- **Exact targets.** An override reaches only rules whose own `std` names its id, never everything sharing a `tni` id or `concept`: those groups are too coarse (GEICO's `geico.medpay-pip` holds Basic PIP beside Med Pay; `geico.um` holds the UM deductible and type beside the limits). A Med Pay or UM amount must never land there.
- **State and carrier exceptions stay TNI's.** A `standard` rule that branches inside its `value` (GEICO's Texas UM split, Florida PIP, Progressive's SC BI & PD) declares `applies`, false where it gives the exception. There the step keeps TNI's answer and gets `defaultInfo` (shown in the report only), **never `note`**: to the page kit a step with a note is the agent's and isn't filled, so Texas' UM would be left blank.
- **Aliases follow the amount.** The page kit tries `choiceAliases` before matching by amount, so an alias left at TNI's amount could pick "$1,000 Deductible w/ $0 Glass Deductible" for a $500 default. The overlay replaces the aliases with `std.aliases(amount)`, or drops them.
- **Held to the rule.** `test/std-metadata.test.mjs` checks, for every fixture and every state, that `std` given TNI's amount reproduces the rule wherever `applies` is true. A wrong `std` or a missing `applies` fails, so the metadata can't drift and removing it changes nothing filled.

### Failure isolation and the off switch

- **A failing overlay never breaks a fill.** A throwing step goes to the agent ("Your default couldn't be applied: answer it yourself") and the error is logged; it never falls back silently to TNI's value, and other steps fill normally.
- **Off switch:** `agentDefaultsOn()` in `src/agent-defaults/index.js`. While off, no overlay or rulebook rewrite is given, the Settings row, the quote's question and the pill are hidden, and nothing new is logged. Stored defaults are kept; a quote answered while off is asked again.
- **Released to agents:** `RELEASED_TO_AGENTS`, `false` until TNI's managers approve. The store build turns the feature on only once it is `true`; any other copy is on unless the developer hides it (Settings → Advanced → **Your defaults (developer only)**). Approval is a release whose PR sets it to `true`.
- **One standard off:** remove its registry entry; a stored default whose id the registry lacks is ignored.

### Removing the feature

1. Delete `src/agent-defaults/`, `sidepanel/panel/agent-defaults/` and `server/agent-defaults.mjs` (with its lines marked `agent defaults` in `server/index.mjs`, its name in `server/Dockerfile` and in `SERVER_HASH`).
2. Delete the wiring lines in `planFor()`, `src/ai/common.js` and usage logging, and `scripts/lib/agent-defaults.mjs` with its uses (marked `agent defaults`).
3. Optionally delete `std` on rules (inert without the module), the `agent-default` style entry and the module's tests.

The generic hooks can stay. Stored `agentDefaults` are unread and harmless.

### Values the carrier doesn't sell

If the page lacks the amount, the step is **left to the agent with a note** ("Your default $1,000 isn't offered here; TNI's is $5,000"), never a silent fallback to TNI's: that would quote something the agent believes they changed. A list condition giving TNI's own answer (GEICO's Medical Payments Not Included where no limit is listed) is dropped for the same reason.

### Cross-field checks (computed per plan, not trusted to the UI)

- **UM can't exceed the auto liability limit**; if it would, UM goes to the agent. Common in practice: a $1M UM default with $750K liability.
- **Dependents follow their prerequisite.** Some TNI answers assume a coverage is TNI's (GEICO's and AmWINS' PIP declined because Med Pay is offered; GEICO's rental behind comp and collision). The registry lists these `dependents`. Because a replaced prerequisite can still fail at fill time (unoffered, UM over liability, a throw), a dependent is the agent's whenever its prerequisite is replaced at all, by a default or "Ask me". Otherwise GEICO's Med Pay could go to the agent, who picks Not Included, while Basic PIP is still declined and the client has neither. The cost is one more question where the default does fill. If that proves a burden, the finer option is a generic `requires` on the step, checked by the page kit at fill time. A dependent the intake answers keeps its answer.
- **Assumptions other code reads are never "Ask me".** An overlay changes plan steps only. Owner drives is read straight from the record (`ownerDrives()` in `src/answers/owner.js`: daily operations, GEICO's driver list and SR-22, Progressive's exclusion), so "Ask me" there would leave all of those answering as if the owner drives. It stays TNI's and is not in the registry; an agent who knows otherwise corrects it in All client details, which every reader sees. A workflow standard may offer "Ask me" only when its assumption reaches nothing but its own step and listed dependents; offering one needs a test proving that for its entry (flipping its intake field changes nothing else on any carrier), so a new reader fails the test instead of silently contradicting the agent.

### AI

The module's `rulebookRewriteFor()` (through `rulebookFor`'s `rewrite`, wired in `evidenceFor`) makes the rulebook state the agent's amounts, so the assistant doesn't contradict a default. An "Ask me" step is `manualOnly`, so the assistant never suggests it. The AI cache key includes a digest of the effective defaults.

### Storage

- `chrome.storage.local` `agentDefaults`: profiles with random ids, each with amounts (and `tniAtPick`), "Ask me" choices and per-carrier picks. Amounts and choices only, no client data.
- **Defaults belong to a profile the agent picks, never to initials.** Two agents may share initials on one computer.
- **Confirmed for every quote.** An active profile is never enough alone: on each new intake, before anything fills, the panel asks "Fill this quote with **Jordan K.**'s defaults?" (**Yes, mine** / **Use TNI's**). Nothing fills until answered; the answer holds for that quote only, and only for the profile, initials and amounts it was given for. **Use TNI's** keeps the profile for next time.
- **Blank initials use TNI's**, without asking; **changing initials** clears the active profile.
- **Always visible.** Once answered, the client strip's teal pill says how many amounts are the agent's, with a popover to switch for this quote. The log carries the overrides, not the profile's name.
- A shape change follows [storage-version.js](../src/storage-version.js).

### Logging and review

- **Server first.** The server must accept `agent-default` and deploy before any extension sends it, or it silently drops `source` from those events.
- Every quote's `agent_settings` logs `defaults` (only the overrides, an empty list after **Use TNI's**), and fill runs carry `defaultsHash` beside the rules fingerprint: the same rules with different defaults fill different answers.
- A correction of an `agent-default` answer is reported apart from one of a TNI standard: it means the agent overrode their own default, not that TNI's rule is wrong.
- The benchmark and answer key replay each quote with its logged defaults (`scripts/lib/agent-defaults.mjs`); otherwise every default reads as "today's rules differ". Developer recordings store the effective defaults.
- Agents' quotes drifting from TNI policy is a business risk, not a technical one: the weekly review lists who overrides what, and TNI can lock a standard.

## Open questions for TNI

Provisional answers are the maintainer's, until TNI answers.

1. May agents override TNI's coverage standards at all, and which should TNI lock? *Provisional: all five shared amounts are open; none locked. A lock is `locked: true` in the registry.*
2. Should "Ask me" be allowed for every workflow standard, or only some? *Provisional: only for the five coverage amounts, in Advanced; no workflow standard (owner drives never).*
3. Per-state defaults in Advanced (a different UM in no-fault states): needed, or later? *Provisional: later.*
4. Profiles per computer, or synced through the collection server? *Provisional: per computer.*
5. Should the weekly review alert when an agent's default differs from TNI's, or only count it? *Provisional: count it, no alert.*
