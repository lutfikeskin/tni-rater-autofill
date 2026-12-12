---
name: ship-pr
description: Take named TNI Rater Autofill pull requests to ready-to-merge - review only their diffs (with the Claude GitHub review, a pr-review report, and any Cursor or second-session reviews), verify each finding against the code, fix the real ones with tests that fail on the old code, push, confirm every GitHub Checks job passed on the pushed head, post a review comment, and hand back a verified / not-verified checklist. Use when asked to fix a PR's review findings or get PRs ready to merge; a review that only reports, with or without a Cursor /thermos second opinion, is the pr-review skill's. It never merges, bumps the version, releases or deploys until the maintainer confirms that step in chat.
---

# Getting a pull request ready to merge

The outcome is each named PR with its real findings fixed and proven, every job of its GitHub Checks green on what was pushed, a review comment saying what was verified, and a checklist for the maintainer. Then stop: **merging waits for the maintainer's confirmation in chat**, given for that PR after the checklist. "Fix and merge" still stops at the checklist the first time.

Read `AGENTS.md` first and follow it. Approved weekly-review items (`W42-03`) go through the apply-review-fixes skill instead; this skill is for PRs.

## 0. Scope

- Work only on the PRs the maintainer named. For "the related PRs" or "the rest", list the candidates (`gh pr list --state open`) with one line each on why they're related, and wait for the maintainer to pick.
- Stacked PRs: fix from the bottom up and rebase the children after each push.
- Work on a branch in the main checkout, not a new worktree. Leave the maintainer's untracked files alone. If tracked files have uncommitted changes that aren't yours, stop and ask before switching branches.

```bash
gh pr checkout <n>
git status --short          # no tracked changes before you start
```

## 1. Review the diff

- Read the PR (`gh pr view <n>`, `gh pr diff <n>`). Review only that diff and the code it calls.
- Collect the other reviews: the Claude GitHub review and any Cursor or second-session reviews (`gh api --paginate repos/{owner}/{repo}/pulls/<n>/comments`, `gh pr view <n> --comments`), skipping resolved threads.
- A pr-review report (in the chat, or its saved `pr-<n>-review.md`) is one of them, with its Cursor child's answer: at the head it names, carry its verdicts into step 2; at a later head, verify them again.
- When the maintainer asks for a Cursor or `/thermos` second opinion no pr-review report holds, start the Cursor child as pr-review's step 3 says, with this checkout as its `--environment`, and wait for its whole answer (`bb thread output <id>`) before step 2: no file changes while it reads.
- Add your own independent pass: the code-review skill or a subagent given the diff, not your conclusions.
- Look especially for:
  - a filled field treated as a correct answer, an invented client fact or insurance answer, or missing information, an explicit No and not applicable treated as one;
  - agent edits, retained-value checks or review blockers weakened, the never-click or never-advance limits widened, or anything that binds, purchases, submits, orders reports or signs;
  - client data in code, fixtures or the PR body, credentials in code or logs, or raw carrier HTML or PDFs outside the ignored `layouts/`;
  - an exact mapping or calculation handed to the model, or provider request validation, manual review or safe failure removed;
  - POSIX-only code (Windows is the main platform), stale documents, or a panel view that fails `test/panel/`;
  - a test loosened, skipped or rewritten to mirror the change, or a baseline accepted (`npm run e2e -- --update`) without the changed pages explained;
  - lint turned off instead of fixed: a new `oxlint-disable` without a `-- <why>` that holds, or `.oxlintrc.json` rules weakened or its `ignorePatterns` widened.

## 2. Verify each finding

For every finding from every reviewer, read the code it points to and decide: **real** (with the concrete input that goes wrong), **not real** (why the code is already right), or **needs the maintainer** (an insurance answer, client fact or product decision). Don't fix what you can't show going wrong. Report findings that need the maintainer as questions; don't guess them.

Push back on scope creep. Reviewers, especially subagents and second models, suggest refactors, extra features and defensive code beyond the PR. A suggestion outside what the PR set out to do is **not real** for this PR, even when it is a fair idea: say why in the comment and list it as a possible follow-up. Disagree with a finding when the code is right; a reviewer's confidence is not evidence.

## 3. Fix the real findings

Follow `docs/corrections.md` and the document for the layer.

1. **Test first.** Write the smallest test that reproduces the finding and see it **fail for the right reason** on the PR's code before the fix; keep that output. A finding with no possible test (wording, documentation) says so.
2. **Fix the layer that owns the cause**, not the symptom (the **principle-fix-root-causes** skill), and add the nearby counterexample when a rule's reach changes.
3. **Update documents** the change makes stale, in the same PR.
4. **Prefer the smallest change that removes the cause**, not a rewrite or a broader cleanup to satisfy the reviewer. Don't touch what the findings didn't name; report a problem found on `main` separately.

## 4. Verify

Check the real artifact, not a proxy or a reviewer's say-so (the **principle-prove-it-works** skill). When the maintainer asks for a comment pass on the PR, spawn the `comment-sicko` agent on its diff and review what it deleted before pushing.

```bash
npm test                    # the unit tests, plus the focused checks docs/testing.md names for what changed
```

The PR's GitHub Checks run the full set after the push and are the gate; no local CI run is needed. Add the comparisons apply-review-fixes step 3 lists for the layers touched. A check that already fails on the base branch is reported as such, with its output, not fixed silently. A check that didn't run is a failure, not a pass.

## 5. Push and comment

```bash
git push                                             # the pre-push hook runs no checks
git fetch origin && git rev-parse HEAD origin/<branch>   # both the same: the push landed
gh pr checks <n> --watch                              # every job passed on that head
```

Never push with `--no-verify` unless the maintainer said so (and then say so in the report). A failed job is fixed and pushed again, reproduced locally with the job's own command when its log isn't enough. Don't dispatch `windows-smoke.yml` unless asked. If Actions didn't run or failed for runner reasons, say so: the PR is not ready until its Checks passed.

Then post one comment on the PR (`gh pr review <n> --comment --body-file <file>`): the findings and what was decided for each, the tests added (and that each failed before the fix), the local `npm test` result, the GitHub Checks state (each job, on which head), and what remains unverified. No client data.

## 6. Hand back and wait

Report per PR, then stop:

- **Findings**: real and fixed (test name), not real (why), needs the maintainer (the question).
- **Checks**: local `npm test`, focused checks and comparisons with results; every GitHub Checks job on the pushed head (the run URL), or which didn't run or failed and why.
- **Verified how**: unit, replay or mock, packaged extension, or live carrier page. Live carrier behaviour is unverified unless it was run on the live site.
- **Test manually**: exactly what to check on the live site, and the absolute path of a build to load if the maintainer asked for one (`npm run package`). Load the unpacked directory from dist so Chrome uses the bundled recorder and trace scripts.
- **Merge order** for stacked or overlapping PRs.

Then ask whether to merge. Do nothing further until the maintainer answers.

## 7. Only after the maintainer confirms

- **Merge** only the PRs confirmed, in the stated order: `gh pr merge <n> --merge` (the repository keeps merge commits). Rebase a child whose base just merged, push, and wait for its Checks again before merging it.
- **Version bump, store package, release or deploy** only when the maintainer asks for that step itself. Merged to `main` is not yet with the agents; say so.
- Afterwards, delete the merged branches you created (locally and on origin) and leave `main` checked out and up to date. Never delete a branch with commits not merged or pushed elsewhere; list them instead.
