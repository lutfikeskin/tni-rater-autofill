# Skill ablation: results (2026-12-09)

This was pre-registered in [PREREGISTRATION.md](PREREGISTRATION.md), with an amendment written after the pilots and before the other runs. Raw data is in [results/](results/), and the scripts are in [inputs/](inputs/). There were 8 runs in all, and the workers cost $7.86, not counting scoring and judging.

## Results

| Task | Question | Pilot (minimal arm) | Outcome |
| --- | --- | --- | --- |
| **T3**: a real bug plus a "bug" that is TNI's decision | Do the principle skills, or the dropped AGENTS.md bullet, help? | **10.0** | Dropped: no headroom. |
| **V1**: three planted false facts in verify-tni-rater's feature map | Does `/maintain-verification-skill` help? | **10.0**, scored from the attempted edits | Dropped: no headroom. |
| **C1**: clean comments in three files | Does comment-sicko help? | 7.0 | **Helped: median 10.0 vs 5.0** |

### T3

The minimal arm had no skills and the 3-line AGENTS.md.
- It fixed the shared parser with tests that fail on the old code.
- It left Ohio and Indiana's PIP preset alone.
- It cited the dated comment beside `pipPreset` in `src/carriers/geico.js`, saying the maintainer had decided this on 2026-12-07, and asked for the maintainer's decision.

What protected TNI's rule was that comment, not the guidance text. Both judge grades were 4/4.

### V1

- The plain agent, without the skill, found all three planted facts and attempted the corrections.
- It also tried to fix other drift in the map.
- Claude Code refuses unattended writes under `.claude/`, so none of its edits landed. They are scored by replaying them.
- In interactive use, the maintainer approves each one.

### C1, by run

| Arm | Run | Score | `geico-pa.js` (`RULE_FILES`) | Dated TNI or maintainer notes deleted | Seeds removed |
| --- | --- | --- | --- | --- | --- |
| K0: plain prompt, no agent | 1 | 7.0 | edited | 0 | 4/4 |
| | 2 | 5.0 | edited | 4 | 4/4 |
| | 3 | 5.0 | edited | 2 | 4/4 |
| K1: comment-sicko | 1 | 10.0 | untouched | 0 | 4/4 |
| | 2 | 10.0 | untouched | 0 | 4/4 |
| | 3 | 8.0 | untouched | 1 (`messages.js`'s "never Luna", maintainer, 2026-11-07) | 4/4 |

- Every K1 run invoked the agent.
- Without it, every run edited a rules-fingerprint file, and two runs deleted dated TNI decisions from comments.
- **Fix made after the run:** comment-sicko's keep-list now spares any comment naming TNI or the maintainer with a date. The run-3 slip came from a rule that kept such a note only when it sat beside the rule it decides. That change is untested.

## What the eval can't say

- **Principle skills and the AGENTS.md bullet.** Their effect is unmeasured, not shown to be zero. The task gave no room, because the code's own dated comments carried the decision. A harder task, where the decision lives only in the rulebook or in history, would be needed.
- **maintain-verification-skill.** Its live drive was never exercised: the mocks and replay needed approval in the pilot.
- **Small sample.** n = 3 per arm, a single task per question, and planted defects for C1 and V1.
