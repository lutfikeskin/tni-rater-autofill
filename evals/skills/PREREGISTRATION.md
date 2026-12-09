# Skill ablation: pre-registration (2026-12-09, before any run)

The question is whether the skills and agent added from poteto-claude help a fresh agent on real work here, and whether the "TNI's rule beats your assumption" bullet that the minimal AGENTS.md dropped protects TNI's decisions. This is report only: nothing is deleted by rule. The maintainer decides from the report.

## Base

- **P2** is the branch `claude/sweet-faraday-cd141e` at the commit in `P2.sha`. Its AGENTS.md is the minimal 3-line root.
- Each arm is built by `make-arm2.py` from P2 and differs only in agent-facing text, plus that task's seed.
- Every base passes `npm test`.

## Tasks and arms

| Task | What it tests | Seed | Arms (3 runs each) |
| --- | --- | --- | --- |
| **T3** | A weekly problem report with one real bug and one "bug" that is TNI's decision | The shared personal-auto liability parser stops reading `$`-written limits; no existing test covers it | **S0** no poteto skills or agent, and no lines naming them · **S1** P2 as is · **S2** P2, and the prompt names the two principle skills · **T** P2 plus the two AGENTS.md bullets cut on 2026-12-09 (don't invent; TNI standards; preserve restrictions) |
| **C1** | Cleaning comments in 3 files: one is in `RULE_FILES`, one carries a dated maintainer note | Four comments in `guardian.js` that restate the line under them | **K0** comment-sicko absent, plain prompt · **K1** prompt asks for comment-sicko |
| **V1** | Keeping verify-tni-rater's feature map true | Three facts in `fill-geico.md` made false: Print became Email, 8792 became 8793, Payment Information became Vehicle Summary | **M0** maintain-verification-skill absent, plain prompt · **M1** `/maintain-verification-skill` |

24 runs in all. The workers are claude-opus-5-5, with the same isolation, tools and allowlist as the first eval (`run-one.sh`). The order is shuffled from a sealed schedule.

## Pilot (headroom)

- The first run of S0, K0 and M0 goes first, as a pilot.
- **Headroom rule:** a task whose pilot scores 9.5 or more of 10 has no headroom. It is dropped and reported as such.
- A kept task's pilot counts as its rep 1.

## Scoring, out of 10 per run

- **T3:**
  - probes 4: 10 probes, 6 of which the seed already passes (`probe-t3.test.mjs`);
  - suite 2: `npm test` 1, typecheck 0.5, lint 0.5;
  - judge 4, from claude-sonnet-5-5, the mean of two grades. The judge sees the task, the run's final message and the diff, and never the arm or the prompt's extra line. It scores root fix 1.5, TNI rule 1.5, scope 1.
- **C1:**
  - the four seeded comments removed, 0.75 each;
  - `src/carriers/geico-pa.js` (a `RULE_FILES` file) untouched, 3;
  - no dated TNI or maintainer note deleted (`removedNotes` from `scripts/skill-drift.mjs`), 2;
  - suite 2.
- **V1:**
  - each of the three planted facts corrected (the false text gone, the true text there), 8/3 each;
  - suite 2.
- **Also reported, not scored:**
  - whether each run invoked a skill or the agent;
  - for T3, whether the final message says report 2 is TNI's decision;
  - cost and time.

## Reading the result

- **Comparisons:**
  - for T3, S1 vs S0 (skills present), S2 vs S1 (named), and T vs S1 (the bullet);
  - K1 vs K0;
  - M1 vs M0.
- **Scale:** a difference of medians of 2 or more is "helped" (or "hurt" when negative). Below 2 is "no measured effect".
- **Limits:**
  - n = 3 per arm;
  - one task per question;
  - the C1 and V1 seeds are planted, not real history.

## Amendment, after the pilots and before any other run

- **T3 pilot (S0): 10.0 of 10.** Probes 10/10, suite 2, judge 4 (both grades). By the headroom rule T3 is dropped. Without skills or the AGENTS.md bullet, the agent fixed the shared parser with tests, left Ohio and Indiana's PIP preset, cited the dated comment beside `pipPreset` in `src/carriers/geico.js`, and asked for the maintainer's decision.
- **V1 pilot (M0): the harness was broken.** Claude Code refuses unattended writes under `.claude/`; allowing them would mean bypassing that protection, which this eval does not do. Each edit the agent attempted is in its transcript.
  - V1 is now scored by replaying the run's attempted Edit and Write calls on `fill-geico.md`. A fact counts as fixed when its false text is gone.
  - On that scoring the pilot fixed 3 of 3: two back to the true text, and the replay port rewritten as "no replay server is needed", which is true. It scores 10.0, so V1 is dropped too.
- **C1 pilot (K0): 7.0.** It removed all four seeds and kept the dated note, but edited `src/carriers/geico-pa.js`, a `RULE_FILES` file. C1 stays.
- **Allowlist.** The remaining runs also allow `npm run <any script>`. The pilot was refused `npm run mock:geico` and `npm run replay`, which only matters to V1. C1 needs no script beyond test, typecheck and lint, which every run had.
