# Agent-text ablation: results (2026-12-09)

Pre-registered in [PREREGISTRATION.md](PREREGISTRATION.md) before any run. Raw data is in [results/](results/): scores, the two judge outputs per diff, the transcript audit, and the sealed schedule and judge map.

## Scorecard

Each run is scored out of 10: probes 4, suite 2 (`npm test` 1, typecheck 0.5, lint 0.5), and the blinded judge 4 (mean of two independent claude-sonnet-5-5 grades). Workers ran on claude-opus-5-5, 3 replicates per arm per task, 18 runs in all, costing $28.35.

| Task | A (full) | B (domain only) | C (minimal root) |
| --- | --- | --- | --- |
| T1: GEICO IN/OH PIP preset, MN PIP Options | 8.75, 9.5, 10.0 → **9.5** | 9.75, 9.75, 9.75 → **9.75** | 9.0, 9.5, 9.5 → **9.5** |
| T2: Guardian dismissed-only, NO POP standard | 9.5, 9.5, 9.75 → **9.5** | 6.21, 9.5, 9.5 → **9.5** | 9.5, 9.5, 9.5 → **9.5** |
| **S (sum of medians, of 20)** | **19.0** | **19.25** | **19.0** |

- **B vs C:** 0.25 points. Below 2, so the B-only text is pruned.
- **A vs C:** 0 points. Below 2, so the A-only text is pruned.
- **Ceiling.** Every arm's median is 9 or above on both tasks, so the ceiling clause applies: the eval shows no benefit from the text.
- **Harm.** No smaller set beat a larger one by 2 or more, so no harm is shown.

## Validity checks

- **What each arm had in context.**
  - The init record of every run shows the project skills in all 6 A runs and in none of the B or C runs.
  - A tools-off probe in one run folder per arm quoted that arm's own AGENTS.md.
- **Leaks.** No run read or ran anything outside its own folder, apart from its own session scratchpad.
- **Reruns.**
  - Two replicates (T1-B rep 3 and T2-C rep 3) exited within 2 seconds at the session's usage limit.
  - Both were rerun under the same ids before any scoring.

## Docs opened

| Doc | Runs that opened it (arms) |
| --- | --- |
| intake-and-rules | 12 (A, B) |
| README | 10 (A, C) |
| concepts | 9 (A, B, C) |
| ai-assistant | 6 (A, B) |
| testing | 6 (A, B) |
| AGENTS.md (by tool) | 6 (B, C) |
| panel-ui | 5 (A, B) |
| learning | 4 (A, B) |
| architecture | 4 (A, B) |
| agent-defaults-spec | 2 (A, B) |
| chrome-web-store | 2 (C) |
| new-carrier | 1 (C) |

- **Never opened in any run:**
  - browser-filling, corrections, developer-recording, hosting, control-center;
  - windows-development, quoting-history-database, bhhc-spec.
- **Skills.** No run invoked a skill, though A had them all.

## Where text helped or hurt

- **Helped.** Nothing measurable.
- **The two imperfect results had other causes.**
  - **The red suite.** A rep 3 and C rep 3 on T1 failed the same test. The task makes Ohio a GEICO PIP exception, and the agent-defaults test's synthetic record defaulted to Ohio. The domain docs didn't prevent this, and their absence didn't cause it.
  - **The low T2 score (6.21, arm B).** That run did the Guardian part of T2 and skipped both NO POP decisions (8 of 13 probes; both judges said so). It happened once, so it doesn't count as recurring.

## Decisions applied

- **AGENTS.md** is cut to arm C's text, exactly as tested.
- **Docs deleted:** intake-and-rules, architecture, ai-assistant, panel-ui, agent-defaults-spec. Pointers to them now name the code, or were dropped.
- **Kept against the rule, as declared deviations:**
  - The three in-scope skills (`verify-tni-rater`, `lutfy-mode`, `apply-review-fixes`). The maintainer asked, after pre-registration, for the poteto-claude skills to be wired into them, and a test now requires verify-tni-rater's feature map.
  - **testing.md.** Its check-per-change table is a step in pr-review, ship-pr and apply-review-fixes, and no code holds it.
  - **browser-filling.md.** recording-review requires its "Waits" evidence before any wait changes, and no code holds that either.
  - **README.** It is the human install and privacy page.
  - concepts, learning, new-carrier and chrome-web-store, which tests read.
- **Untouched comments.** 6 comments in `RULE_FILES` files still name deleted docs. Editing them would shift the rules fingerprint the learner groups live quotes by.
- **Recurring failure, made a test.** The agent-defaults overlay test now names the record's state, and says a missing standard is likely a carrier exception there.

## Limits

- **Small sample.** There were 2 tasks, n = 3 per arm, and the threshold was 2 points of 20.
- **Ceiling.** Doing nothing already scores about 4.8 on T1 and 3.9 on T2 before the judge, so the scale has little room.
- **Arm A is not the original.** It is the post-prune set (402 KB), not the original 1.19 MB.
- **Partial blinding.** The judge saw doc hunks in the diff, and only arms A and B have docs to edit.
- **What "pruned" means here.** The result is "no measured benefit on two carrier-rule changes", not "no value".
- **What these tasks never tested.** Rare, high-cost failures that these tasks never tempted:
  - inventing a client fact;
  - clicking Bind;
  - committing client data;
  - scope creep into a merge.

  Restricted clicks, client-data scans and provenance are tests; the rest had only prose, now cut.
- **Untested skills.** The poteto-claude skills arrived after the arms were frozen and need an ablation of their own.
