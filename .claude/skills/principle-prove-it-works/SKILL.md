---
name: principle-prove-it-works
description: "Apply after completing a task, before declaring done. Verify against the real artifact (run the feature, read the actual value, inspect the diff), not a proxy, self-report, or 'it compiles.'"
---

# Prove It Works

Verify every task output by checking the real thing directly. Do not infer from proxies, self-reports, or "it compiles."

**Why:** Unverified work has unknown correctness. Indirect verification (file mtimes, output freshness, agent self-reports, cached screenshots) feels cheaper than direct observation. Acting on a wrong inference costs far more than checking the source.

Check the real thing, not a proxy:
- Check process liveness directly, not indirectly through derived state
- Read the actual value, not a cached or derived representation
- When verification fails, suspect the observation method before suspecting the system

## In this repository

- A filled field or an accepted carrier value does not prove the answer is correct. Read the plan step the rule produced (its `value`, `source` and note) or the field the fill wrote.
- For a fill, panel or page change, drive the packaged extension the way an agent would with the **verify-tni-rater** skill. A mock or replay pass is mock evidence; say which one you ran.
- A subagent's or another session's "done" is a claim. Check its diff and its test output before repeating it.

## Script the check when you can

The strongest proof is a deterministic script that re-runs the same comparison, not a one-time eyeball. Write the script, run it, and keep its output as an artifact a reviewer can re-run instead of trusting your word. When the check guards a rule that could break again, it belongs in `test/`, not in a scratch file.

Keep the artifact visible for the human, outside the repository unless the work asked for it.

---
Adapted from [poteto-claude](https://github.com/foultre/poteto-claude) (MIT, see [the license](../../licenses/poteto-claude-MIT.txt)).
