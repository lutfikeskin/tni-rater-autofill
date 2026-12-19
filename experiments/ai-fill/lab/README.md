# Field matching lab

From the repository root run `node experiments/ai-fill/server.mjs` and open [Field matching](http://127.0.0.1:8796/#matching). This experiment shares the [AI Fill](../README.md) local server and reads the extension's modules. It has no browser write path. The extension does not load it.

## Try it

1. Leave all carriers and scenarios checked. Choose **Offline** and **Run offline test**. Compare the existing planner to matching by exact caption and by catalog wording. No API key is needed.
2. Toggle **Keep existing matches**. Each additional method now runs in the results view only where the saved planner returned no concept and no error. This preserves incorrect existing mappings too. The simulation changes scores without rerunning the methods. Times and costs remain those of the original measurement.
3. Filter to conflicting IDs or wrong mappings and expand a row. Compare the visible question, intake facts, rule, proposed concept, answer and draft. Look for a change of subject, scope or polarity.
4. Clear the filters, find “Does the driver hold a CDL?” under **New IDs and wording** and expand the row. Approve the catalog suggestion. Check **Review library**, then choose **Replay** and **Replay locally**. The same concept now produces No for a different synthetic driver's intake. Rejections defer to the agent. Reviews can be removed. Replay and review never use an API.
5. Open **8-state layouts** for an independent field-identification check. **Run history** reopens earlier measurements, retaining their own results.

## What the tests measure

[The corpus](corpus.mjs) starts with 18 commercial auto questions across six synthetic cases. The [readers](../readers.mjs) extract saved Progressive, GEICO shadow DOM and AmWINS fields. Most changes are made to the extracted controls. The 123 cases across 11 groups include changed identifiers, rewording, changed options, ambiguity, protected actions, ID collisions, three intentionally broken reader inputs and ten fields on an invented carrier. They are related variations of a small set of questions. They do not measure live page navigation, DOM updates or successful submissions.

- **Existing rules** exercise the original read-only [planner and locator](../rules.mjs). The invented carrier has no adapter.
- **Exact labels** use a registry derived from the original questions and their planner concepts, scoped to carrier, step, control kind and normalized caption. Ambiguity and the extension's protected actions stop this path.
- **Catalog** adds local word overlap against TNI descriptions, concept keys, selected intake labels and carrier rule captions. The minimum Dice score of 0.45 and gap of 0.10 are experimental heuristics. They are not calibrated probabilities.
- **Live AI** adds Decisions and Luna as classifiers for fields unresolved after local guards and exact labels. Their only output choices are one of the selected 29 concept keys or no match. Decisions uses the project's confidence threshold. Luna uses a strict response schema. Both validate returned keys and counts. The models do not choose insurance answers.
- **Replay** compares the local methods with exact labels plus saved approvals and rejections on the second profile. A review is scoped to the corpus version, carrier, step, field reference, hint, normalized caption, control kind and sorted choices. Only eligible proposals confirmed by the draft with no scored risk can be approved. The library stores the mapping or rejection and its provenance. Each answer is recalculated.

On a known carrier the proposed concept must resolve to one template in scope. The original rules run against the offered choices. If an option change alters the proposed answer, this path defers unless a TNI decision allows the change. On 2026-12-15 the maintainer approved testing the existing Progressive radius band of 500 miles when the intake says 300 miles and 300 is missing. This exception requires the planner to select the visible 500-mile band. A visible 300-mile choice still wins.

The invented carrier uses ten intake paths, visible choices and the applicable [TNI standards for all carriers](../../../src/ai/rulebook/general.js). The project helpers handle blank CDL, owner confirmation and hazardous material placards. For example, an unconfirmed owner No keeps the owner listed with a warning. A confirmed No stays No. Carrier-specific defaults stay on their own carrier.

The [scorer](scoring.mjs) distinguishes correct concept matches, incorrect matches (including questions with no target), correct answers or deferrals, unnecessary deferrals, skipped agent checks and engine errors. Extraction failures are counted separately. The current suite scores 120 decisions. Earlier runs keep their original draft keys and pending decisions. Draft keys are withheld from the classifiers. Review and replay are a supervised test with prequalified mappings.

The [layout survey](layouts.mjs) masks field references in 386 visible, enabled, choice-based observations across eight saved Progressive states. One method looks up page and caption in the rules. The other holds out each state in turn and looks up a unique page, caption, kind and choice signature in the remaining seven. The reference is used for scoring the held-out state. Repeated fields occur across states. The survey scores field IDs only and never calls an API.

## Cost, storage and tests

**Live AI → Run live test spends OpenAI credits.** The server sends carrier, step, question, kind, offered choices and the concept menu. Intake values, internal references, rule decisions and draft answers stay local. It deduplicates identical field signatures across profiles. The full current selection has 48 unresolved signatures, six batches of eight per provider, 12 requests total. There are no automatic retries. The transport caps each run at 24 requests. Errors remain visible. Usage-based estimates can be unavailable. Measured totals cover method execution, not page extraction or UI time.

Runs and the separate versioned review library are private files in the ignored `experiments/ai-fill/.runs/matching/` directory on this Mac. Anyone with access to the running local app can see them. Stop the server with Ctrl+C. Run `node --test experiments/ai-fill/*.test.mjs` for offline checks using temporary storage and simulated provider responses. See the [parent README](../README.md) for the additional project checks.

## Gemini Decision 2 comparison

Run `node experiments/ai-fill/lab/gemini.mjs --live` from the repository root to spend up to six Google API requests on the fixed synthetic field matching set. The script reads `GEMINI_API_KEY` from the environment or the repository's ignored `.env`. It sends only the same field descriptions, choices and concept menu as the Decisions classifier. It stops on the first error without retrying. No quote, intake, local feedback or saved OpenAI run is sent. Run `node --test experiments/ai-fill/gemini.test.mjs` for offline checks.

The private result in `.runs/gemini/` records the distribution for each unique field and scores both the highest-probability choice and the project's confidence cutoff on the same responses. The [published paid price](https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-decision-2/) is used for estimates. The script runs separately from the app and preview extension.
