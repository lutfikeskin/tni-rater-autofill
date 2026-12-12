# Panel source loader review

**Proposed only.** [Exact patch](panel-source.patch) for
[test/panel-source.mjs](../test/panel-source.mjs) at line 9. It inserts 23 lines
and removes zero. No test, assertion, import, mock, manifest or production file
changes in this review. This addendum leaves the [approved mapping](test_mapping.md)
intact. Approval would cover the loader insertion alone, with the original hash
kept and the exact approved diff and resulting hash checked separately.

## One-to-one case mapping

The [625-row inventory](panel-source-cases.tsv) pairs each existing path, line,
column and runtime title with the same case and gives both proposed-loader results.
These are **all** cases in the five importing files. Some only share a file with
a consumer. Their inclusion avoids guessing which cases use a helper indirectly.
All five files are byte-identical across the two revisions. No case is removed,
renamed, merged, skipped or added.

| Importing file and lookup | Cases | Same behavior and assertions retained |
|---|---:|---|
| [ai-post-dispatch-failure](../test/ai-post-dispatch-failure.test.mjs#L11) | 3 | Extract named functions by matching braces. Exercise the post-dispatch block, reload, rejection and confirmation. |
| [consistency](../test/consistency.test.mjs#L184) | 20 | Match the same `aiDecisionEvent` function body. |
| [pagekit](../test/pagekit.test.mjs#L6595) | 429 | Find the named panel functions in the same source string and run the same VM scenarios, including transport failures. |
| [sidepanel-safety](../test/sidepanel-safety.test.mjs#L44) | 166 | Keep named functions, contiguous slices and text checks. The additional lookups at lines 1152 and 5612 also use the same string. |
| [storage-version](../test/storage-version.test.mjs#L108) | 7 | Check migration before wiring, the storage lock and restricted logging. Keep the direct usage-log check. |

## File mapping and order

Keep the existing 21 required paths first, from `env.js` through
`sidepanel/sidepanel.js`, including the current entry point. Append immediate
`.js` children of the nine directories below in row order, sorted by filename
within each directory, then `wire.js` if present. The old UTF-8 read and newline
join stay unchanged. This order is for test lookup only. It does not change
runtime imports or execution.

The [projection](architecture/projection.tsv) gives these 44 planned additions.
Paths are relative to `sidepanel/panel/` except the entry point. Each name in
the right column has a `.js` extension.

| Original, still required | Appended under | Planned names in lookup order |
|---|---|---|
| core.js | core/ | completion, edits, journal, origins, pending, recovery, snapshots, storage |
| intake.js | intake/ | address, recovery |
| record.js | record/ | edits, sections |
| usage.js | usage/ | text |
| coordinator.js | coordinator/ | dock, history, layout, notices, options, ownership, site, sound, stale, timeline, views, watch |
| fill.js | fill/ | capture, checks, documents, edit, kit, report, rows, unit |
| dev-recording.js | recording/ | moments |
| assistant.js | assistant/ | apply, audit, claims, events, names, settings, view |
| pdf-view.js | pdf/ | client, draw |
| sidepanel/sidepanel.js | panel root | wire |

The directory rule includes future immediate `.js` children even if unimported.
It does not check reachability. The other eleven required paths have no new
search locations. The loader ignores JSX, nested files and unrelated folders,
including `guardian/`, whose original module was outside the list.

## Remaining constraints

- [Usage](../test/usage.test.mjs#L147) still reads `plan-for.js`, `core.js`
  and `record.js` directly for edited values, `onPlanEdits` and derived fields.
  [Held intakes](../test/sidepanel-safety.test.mjs#L4495) still reads the
  section beginning with `const FILLS_HELD` directly from `core.js`.
- First-match lookups can bind to an earlier declaration. Keep extracted names
  unique and keep slices together, including `samePage` through the watch marker,
  `JOURNAL_PREFIX` through `journalOf`, `REPORTS_PREFIX` through `reportsQueue`,
  `TAB_RECORDS_SESSION_KEY` through `FNV_OFFSET` and the turn sound block.
  Moving only one boundary could change what the VM evaluates.
- The fixture checks file discovery. Actual module moves still require their own
  full suite and behavior checks. No approval to rewrite direct reads, change
  fixtures or remove tests is requested here.

## Results on the original and current code

Two local clones with full Git history received only the proposed insertion.
The only tracked diff in either clone matched the patch byte for byte.
`0f826521` is the approved Phase 2 tree. Its production paths match
`98ca1566` before the refactor, excluding the measurement scripts. Both use
the previously approved test discovery configuration. The tests ran in order
using the two commands from `npm test` plus the characterization suite. A
second Node reporter recorded each runtime name, location, outcome, skip and
todo marker. Comparing those records as multisets found 625 matching cases
with no duplicate keys, failures, skips or todos in either set.

| Proposed loader on | Node | Vitest | Characterization | Total | Typecheck and lint |
|---|---:|---:|---:|---:|---|
| Original `0f826521` | 2,033/2,033 | 925/925 | 23/23 | 2,981/2,981 | Passed |
| Current `e1edbaf3` | 2,032/2,032 | 945/946 | 23/23 | 3,000/3,001 | Passed |

**Current-clone failure.** The frozen [intake switch, failure branch](../tests/replacement/panel/safety-06.test.js#L847)
timed out at 5 seconds. It runs under Vitest and does not import this Node
loader. The 625 mapped cases all ran under Node. No test was retried, changed
or reconfigured to clear the failure.

In a separate copy of `e1edbaf3` with its unmodified loader, a diagnostic
loaded the two fixture PDFs with a pending fill. It controlled when the second
file supplied its bytes. Sampling at tick boundaries first missed the start
of a poll by 100 ms. Observing the first scheduled poll directly gave these
simulated times, in milliseconds from the second load.

| File released | First stop poll | Fill still active at 5,000 | Fill released |
|---:|---:|---|---:|
| 0 | 0 | No | 4,000 |
| 1,200 | 1,200 | Yes | 5,200 |

The [load path](../sidepanel/panel/intake.js#L33) prepares the PDF before
[starting the four-second stop wait](../sidepanel/panel/coordinator.js#L336).
The test advances 50 ticks of 100 ms from the start of loading, then waits
without advancing time. This reproduces a timing gap. The failing run had no
timestamp for that poll, so its specific cause is unconfirmed.

Earlier disposable source archives lacked Git history. The ledger pipe case
at [json-pipe.test.mjs](../test/json-pipe.test.mjs#L64) failed in both with
`No HEAD or main in this clone.` All other cases passed in those archives,
including the same 625 cases. The table reports the separate clones with
history. Both ledger cases passed there.

## Byte and discovery checks

Before adding any simulated paths, the existing and proposed loaders produced
identical file lists and source strings within each revision.

| Revision | UTF-8 bytes | SHA-256 of the source string from either loader |
|---|---:|---|
| `0f826521` | 620,303 | `512b85ef2521ba2c5438f20936264a974ab0504810642818de44a985d5f554c0` |
| `e1edbaf3` | 619,107 | `c5a30f3a15c79411b26e0870a57b89b5873f4e1330ab1a97e9782fd2dd5697a5` |

In a disposable copy of each panel, create the 44 paths in reverse order
with distinct comment markers. Assert that the resulting 65 paths are unique,
the original 21 remain first and all 44 follow in the order above. Compare the
whole string with the UTF-8 contents of those paths joined by one newline.
Both copies passed. Five controls stayed out of the result, under
`sidepanel/panel/` — `guardian/evidence.js`, `misc/other.js`,
`core/private/unknown.js`, `core/detail.jsx` and `core/example.css`. A separate
copy missing the required original paths still failed with `ENOENT`.

| Review artifact | SHA-256 |
|---|---|
| Frozen helper | `5819d9264bba85492aabf2752b5cab2f614a58125947c683d365a7ff7b60263d` |
| Proposed helper | `b6ddc0a623b7eae456b8ba81eb2b2c47ebd68bf911f2aa22bffcdd27626adb65` |
| Zero-context patch | `cc1de11bce76a8560b182bd0771b27214cd527ee8401bdc17ab596360e80a985` |
| Case inventory | `f4b20696e8f15a025c5924aa8aca461f116cf37b87b3c9fdfdce09207b47837f` |

Check applicability without changing the checkout with
`git apply --check --unidiff-zero refactor_audit/panel-source.patch`.
