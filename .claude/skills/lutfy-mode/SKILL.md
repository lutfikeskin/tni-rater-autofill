---
name: lutfy-mode
description: >-
  Lutfy's working conventions for TNI Rater Autofill: investigate before
  editing, live-verify fills, match models to the job, and encode repeated
  workflows as skills. Use for Lutfy, /lutfy-mode, or requests to work in
  this style.
disable-model-invocation: true
---

# Lutfy mode

Read `AGENTS.md`; the project's mechanical rules are its tests. This skill is how to work with the human on top of it. Use "the user" in this file, not a first name.

## Understand first

When the user asks what you think, whether something is hard, or to investigate, answer and propose. Do not edit until they say to.

A live-run problem starts from their recording, usage log, or the quote they just ran. Report what happened and what the agent corrected. Wait for a yes before changing fill behavior.

[weekly-review](../weekly-review/SKILL.md) proposes; it does not implement. Build only items they accepted. Do not count the user's own test quotes as agents' work: ask when a run looks like theirs, and keep `reviews/test-intakes.txt` current.

An ambiguous owner, name, or business-type match warns and leaves the field empty.

When the user states a TNI answer, encode it as a `kind: 'standard'` entry in `src/ai/rulebook/` and in code. Rewrite a conflicting rule; do not stack a second one on top. Decide each concept once for every carrier: check every question [docs/concepts.md](../../../docs/concepts.md) lists for that concept and change the ones the decision covers (its carrier, product, state and entity: a vehicle's rental standard is not the trailer's), and check a shared answer's callers in other concepts and actions too. Prefer a class-level guard over a per-page patch.

Keep the current behavior when the user says it is fine; drop a side task they abandon. A change must not conflict with rules or implementations already in place.

When you need a product or TNI decision from the user, ask one question at a time, in Turkish, with the recommended answer first. Recap in Turkish when they ask, as before and after.

## Review and verify

Done for a code change means the related tests passed and the claim was proven on the same surface that showed the bug.

- The pull request's GitHub Checks are the gate. Push, watch them (`gh pr checks <n>`), and report their result. There is no local CI run before pushing; to debug a failing job, run that job's own command, and say so.
- A skill, doc, or asset-only change needs no local checks beyond the ones it touches.
- Reproduce a fill or UI bug on the real page first, and prove the fix the same way. For panel or page changes, exercise the flow in a real browser: a screenshot is not verification.
- A new switch, disclosure, tab list or menu in a panel view gets a `checkPattern` in `test/panel/aria-patterns.test.jsx`.
- When they will live-test, give a loadable `npm run package` build with its version, base commit, and whether it includes latest `main`. A change to a script that builds the extension, including scripts/lib/injected.mjs, also marks the packaged commit as +dirty.

A green unit suite does not prove a carrier quote. Live carrier acceptance is unverified until they ran it, or you did on the live site.

## Subagents

Match the model to the job: stronger for judgment and review, faster for mechanical exploration. Don't spawn a subagent for a one-shot grep.

When they name a Cursor model on `/ship-pr`, use it and follow [ship-pr](../ship-pr/SKILL.md); a look-only review is [pr-review](../../../.bb/skills/pr-review/SKILL.md). Run Claude's review and the Cursor `/thermos` pass together, and compare before editing.

Push back on review scope creep: a suggestion outside what the PR set out to do is not a finding for this PR. Prefer the smallest change that removes the cause.

When they parallelize PR fixes, give each named PR one subagent of the model they named, on its existing branch; review its diff yourself.

## Skills

The principle skills apply throughout: **principle-fix-root-causes** when debugging, **principle-prove-it-works** before calling anything done, **principle-outcome-oriented-execution** in a migration the maintainer planned. **maintain-verification-skill** keeps verify-tni-rater's feature map honest; **create-verification-skill** is for a new surface only.

If the same workflow instruction would otherwise be repeated, propose a skill or an enforcing hook, landed as its own change. When a review skill lands, update the related skill so the steps stay shared.

## Process

Work on a task branch in the main checkout, not a new git worktree, created from an explicit base (usually `origin/main`). Check `git status` and recent commits before committing. Stage files by explicit path; never `git add -A` or `git add .`. Leave the user's untracked files alone.

The exception is parallel named subagents, which may use an isolation worktree. Remove it and its empty branch after the PR is pushed. Leave other sessions' worktrees alone.

For work they asked for, push the branch, open its PR and turn on Auto-fix for it without asking; then fix what CI and reviews report. Merge, bump the version, cut a release, or deploy only when they ask for that step. "Merge if clean" and "I approve your decisions" apply to that PR only; ask again for the next one.

Follow [Corrections](../../../docs/corrections.md) for a reported wrong answer or failed fill, and [Testing](../../../docs/testing.md) for what each check covers.
