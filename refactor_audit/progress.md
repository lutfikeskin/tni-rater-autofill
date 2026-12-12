# Progress

The [Phase 4 results](final/report.md) cover the production tree at `561b8df0`.
The earlier proposals below describe their own review dates. See the
[final counts](final/files.tsv) for the complete list of 613 tracked files.

## Revised goal

| Commit | Scope | Checks | Code lines | Tokens |
|---|---|---|---:|---:|
| `157175d4` | Freeze 664 new cases on the original production code. All original tests remain. | 2,349 Node, 926 Vitest and 23 characterization passed. Hashes, typecheck and lint passed. | 89,056 | 655,098 |
| `54fad500` | Retire 317 approved cases, unused setup and one empty file. | 2,033 Node, 925 Vitest and 23 characterization passed, zero skipped. Frozen bytes, discovery diff, typecheck and lint passed. | 89,056 | 655,098 |

The [scope change](README.md#current-review) excludes six frozen mock scripts from
the old baseline. It contributes zero savings. Counts above are carried forward
from identical production files. The maintainer approved [Phase 3](architecture.md)
after `0f826521`, simplifying before splitting.

## Phase 3

The fixed counter sees one additional, pre-existing untracked source file,
`.agents/skills/verify-tni-rater/scripts/doctor.mjs`. It matches the tracked
`.claude` doctor byte for byte. The local totals include both copies and exclude
only the six frozen mock scripts. The original targets remain unchanged.
The control measurement before any production edit differed from the baseline
only by this file. The tracked comparison isolates the effect of the code edits.

| Commit | Change | Local LOC | Local tokens | Tracked LOC | Tracked tokens | Checks |
|---|---|---:|---:|---:|---:|---|
| `0f826521` | Pre-edit control | 89,205 | 656,357 | 89,056 | 655,098 | Baseline plus 149 lines and 1,259 tokens from the local doctor |
| `ddf68d13` | Share license evidence and age calculation, GEICO PA | 89,169 | 656,169 | 89,020 | 654,910 | 2,981 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `008840c5` | REVERTED — indirect discount reads | 88,881 | 654,189 | 88,732 | 652,930 | Frozen check passed, 2,032 Node passed, one provenance failure. Suite stopped there. Package, all 11 browser jobs and drift passed. |
| `74df7ce3` | Revert to the tree at ddf68d13 | 89,169 | 656,169 | 89,020 | 654,910 | 2,981 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `af540a02` | REVERTED — explicit intake reads | 88,901 | 654,247 | 88,752 | 652,988 | Frozen check passed, 2,033 Node passed, 924 Vitest passed, one focus failure. Suite stopped there. Package, 11 browser jobs and drift passed. |
| `ea67fdb8` | Restore the tree at ddf68d13 | 89,169 | 656,169 | 89,020 | 654,910 | 2,981 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `fe0ccb1b` | Unify model requests and UTC counters | 89,052 | 655,425 | 88,903 | 654,166 | 2,981 passed, frozen check, types and lint passed. Skill drift flagged the server launch example. |
| `0d695235` | Local provider verification instructions | 89,052 | 655,425 | 88,903 | 654,166 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `61a3ddf7` | Validate optional event fields in drop order | 88,883 | 654,342 | 88,734 | 653,083 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `3b05c41c` | Share dashboard access guards and bounded JSON reads | 88,863 | 654,203 | 88,714 | 652,944 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `b0171aa3` | Separate nine service modules from the server entry point | 89,038 | 655,131 | 88,889 | 653,872 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `e4b37163` | Share PA name controls, discount decisions and rule builders | 88,742 | 653,025 | 88,593 | 651,766 | 2,981 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `02ef1131` | Unify live and offline quote membership and period counts | 88,736 | 652,623 | 88,587 | 651,364 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `deeda720` | Separate dashboard summaries, archive reader and HTML output | 88,745 | 652,740 | 88,596 | 651,481 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `96fa2b25` | Type-check weekly events and share counts | 88,740 | 652,503 | 88,591 | 651,244 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `2de4d91f` | Split weekly reporting into focused modules | 88,831 | 653,028 | 88,682 | 651,769 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `761be080` | Share weekly headings and ranking layout | 88,794 | 652,931 | 88,645 | 651,672 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `80bee29b` | Consolidate panel styles and remove two unused selectors | 88,763 | 652,757 | 88,614 | 651,498 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `4754ba78` | Share and separate control center styles behind one response | 88,758 | 652,728 | 88,609 | 651,469 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `15dd47d2` | Unify proposal evidence and batching, separate validation and presentation | 88,750 | 652,580 | 88,601 | 651,321 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `4b8180e2` | Share AI review inputs and validation. Fresh package passed 109 Luna checks | 88,703 | 651,935 | 88,554 | 650,676 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `e13c0ab1` | Split Guardian policy and request builder. Fresh package passed 109 Luna checks | 88,688 | 651,908 | 88,539 | 650,649 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `8868d6e9` | Split Decisions into eight focused modules. Fresh package passed 109 Luna checks | 88,712 | 652,000 | 88,563 | 650,741 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `99e949c1` | Unify provider retries and safe errors. Fresh package passed 109 Luna checks | 88,670 | 651,879 | 88,521 | 650,620 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `91ff5420` | Separate Luna workflows. Fresh package passed 109 Luna checks | 88,694 | 652,116 | 88,545 | 650,857 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `68abbd9f` | Separate usage summaries, matching and validation | 88,712 | 652,221 | 88,563 | 650,962 | 2,981 passed, frozen check, types and lint passed. Additional skill drift check flagged the comment review guidance for src/usage.js. |
| `837f5692` | Update fingerprint documentation | 88,712 | 652,221 | 88,563 | 650,962 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `ab2d0297` | Shared answer reconstruction and learner decisions | 88,680 | 651,811 | 88,531 | 650,552 | 2,981 passed, frozen check, types, lint, skill drift passed |
| `54a44db1` | Freeze 18 carrier cases while keeping both original checks | 88,680 | 651,811 | 88,531 | 650,552 | 2,999 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `4e2f2b32` | Enforce the additional freeze and publish the carrier mapping | 88,680 | 651,811 | 88,531 | 650,552 | 2,999 passed, frozen check, types, lint, skill drift passed |
| `d3fa268c` | Apply approved carrier test replacements | 88,680 | 651,811 | 88,531 | 650,552 | 2,998 passed, frozen check, types, lint, skill drift passed |
| `427e9708` | Track private rule ownership in fingerprints and field rename reports | 88,691 | 651,886 | 88,542 | 650,627 | 2,998 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `5abd55b3` | Share personal-auto answer provenance and VIN fallback | 88,521 | 650,797 | 88,372 | 649,538 | 2,998 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `f9234991` | Freeze nested rule checks and weekly report link coverage | 88,521 | 650,797 | 88,372 | 649,538 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `fc5e74b4` | Split both personal-auto carriers into ordered steps | 88,643 | 651,360 | 88,494 | 650,101 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `4aae9b69` | Share AmWINS question patterns and standard choices | 88,541 | 650,940 | 88,392 | 649,681 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `1c68b9cd` | Separate AmWINS rule groups, disclosures and row binding | 88,589 | 651,283 | 88,440 | 650,024 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `32acbbce` | Separate the fingerprint registry and pin the exact two-line checklist diff | 88,590 | 651,296 | 88,441 | 650,037 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `7b52b7e2` | Share GEICO coverage choices and equipment calculations | 88,507 | 650,971 | 88,358 | 649,712 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `2e7fb877` | Split commercial GEICO into quote steps and coverage modules | 88,649 | 651,842 | 88,500 | 650,583 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `3a07a0fe` | Share report totals and type the answer-key replay rows | 88,637 | 651,709 | 88,488 | 650,450 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `cbae4a78` | Separate key validation and scoring from sheet preparation | 88,656 | 651,803 | 88,507 | 650,544 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `785c67d9` | Share saved decisions and offline form components | 88,634 | 651,769 | 88,485 | 650,510 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `6bbd623f` | Separate counted offline sheet styles, draft, editor and table | 88,668 | 654,764 | 88,519 | 653,505 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `73e523e8` | Consolidate warehouse profile fields and SQL declarations | 88,639 | 654,684 | 88,490 | 653,425 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `7984730f` | Separate schema and row conversion from database writing | 88,643 | 654,721 | 88,494 | 653,462 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `df78dd9f` | Simplify ledger evidence and count distinct sessions | 88,641 | 654,599 | 88,492 | 653,340 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `f21c62cd` | Separate parsing, build checks, trends and Markdown | 88,656 | 654,670 | 88,507 | 653,411 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `cc725098` | Share recording event tests and answer tallies | 88,630 | 654,478 | 88,481 | 653,219 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `71020bad` | Initial recording split, reverted | 88,662 | 654,728 | 88,513 | 653,469 | Frozen hashes passed. Node 2,031 passed, 1 failed (trace wait label scan). Suite stopped. Measurement and skill drift passed. |
| `e14e7597` | Revert the recording split and restore cc725098 exactly | 88,630 | 654,478 | 88,481 | 653,219 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `a07daa6a` | Share original wait-label table, reverted | 88,665 | 654,763 | 88,516 | 653,504 | Frozen hashes and 2,032 Node tests passed. Vitest 945 passed, one timed out in panel safety. Suite stopped. Measurement and skill drift passed. |
| `734d005d` | Revert after panel timeout and verify the original tree | 88,630 | 654,478 | 88,481 | 653,219 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `85ebd6b8` | Keep both recording Markdown renderers with the wait labels | 88,661 | 654,728 | 88,512 | 653,469 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `07631135` | Share fill snapshots and stop and recalculation handling | 88,642 | 654,557 | 88,493 | 653,298 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `ac956b50` | First cursor split, reverted | 88,993 | 657,141 | 88,844 | 655,882 | Frozen check, Node 2,032, characterization 23, typecheck, lint, skills, package and all 11 browser jobs passed. Vitest 945 passed and one timed out in safety-06:847 after 5,015 ms. |
| `a22821aa` | Restore the pre-split cursor and verify the full original run | 88,642 | 654,557 | 88,493 | 653,298 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `2571541b` | Revised cursor split, reverted | 88,965 | 657,156 | 88,816 | 655,897 | Hashes, Node 2,032, characterization 23, typecheck, lint, skills, package and all 11 browser jobs passed. Vitest 945 passed and safety-06:847 timed out at 5,018 ms. |
| `ab106ebe` | Restore verified cursor after second timeout | 88,642 | 654,557 | 88,493 | 653,298 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `f3bfc017` | Read PDF locations alongside intake hashing | 88,644 | 654,567 | 88,495 | 653,308 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `8a0d4a7a` | Share Progressive vehicle and trailer rules and explicit booleans | 88,586 | 654,306 | 88,437 | 653,047 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `026da073` | Separate Progressive page rules and answer policies | 88,807 | 655,389 | 88,658 | 654,130 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `3d2a9eed` | Share intake and edit warnings for drivers and units | 88,730 | 654,729 | 88,581 | 653,470 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `7023d403` | Separate intake parsing, validation and edit policies | 88,886 | 655,486 | 88,737 | 654,227 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `033ff765` | Separate guarded cursor operations from fill scheduling and answer policy | 89,203 | 658,071 | 89,054 | 656,812 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `535fca7a` | Separate DOM readers and share committed input events | 89,232 | 658,187 | 89,083 | 656,928 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `d8b71efb` | Share VIN and caption rankings and isolate option matching | 89,234 | 657,954 | 89,085 | 656,695 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `6e363ed2` | Share plan resolution, reverted | 89,201 | 657,665 | 89,052 | 656,406 | 2,032 Node, 945/946 Vitest, 23 characterization. Frozen check, types, lint, drift, package and all browser jobs passed. New Quote storage mismatch |
| `be49415e` | Restore d8b71efb source exactly | 89,234 | 657,954 | 89,085 | 656,695 | 2,032 Node, 944/946 Vitest and one unhandled error, 23 characterization. Frozen check, types, lint, drift, package and 11 browser jobs passed |
| `1fc7a14e` | Scope delayed writes and redraws, reverted | 89,239 | 657,997 | 89,090 | 656,738 | 2,031/2,032 Node, 936 Vitest passed with one suite failing to load, 23 characterization passed. Frozen check, types, lint and drift passed |
| `7a8fc1e9` | Restore the original panel after the failed context change | 89,234 | 657,954 | 89,085 | 656,695 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `eecf4825` | Keep delayed writes and redraws bound to the originating panel | 89,240 | 658,023 | 89,091 | 656,764 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `392ebc5d` | Share list storage and tab-record operations | 89,150 | 657,380 | 89,001 | 656,121 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `aca92f4c` | Share typed plan values and action scope indexing | 89,117 | 657,091 | 88,968 | 655,832 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `e1edbaf3` | Separate plan actions, evidence, typed values and redaction | 89,127 | 657,147 | 88,978 | 655,888 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `4aea3557` | Review only, map 625 panel cases and propose a loader patch | 89,127 | 657,147 | 88,978 | 655,888 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `3e237de2` | Share street vocabulary and canonical address comparisons | 89,069 | 656,985 | 88,920 | 655,726 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `51f4024f` | First address split, reverted | 89,078 | 657,042 | 88,929 | 655,783 | 2,031/2,032 Node. Fingerprint sample rejects wildcard exports. 946 Vitest, 23 characterization, frozen check, types, lint, skill drift, package and 11 browser jobs passed. |
| `43697b7a` | Restore the checked address vocabulary change | 89,069 | 656,985 | 88,920 | 655,726 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `27de76b5` | Split address parsing, carrier presentation, vocabulary and verification with named exports | 89,087 | 657,059 | 88,938 | 655,800 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `e5e7e5bd` | First shared display helpers, reverted | 89,044 | 656,686 | 88,895 | 655,427 | 2,032 Node and 945/946 Vitest. Inactive-window capture reported a status at safety-04:2535. Frozen check, 23 characterization, types, lint and skill drift passed. |
| `3c9a0ed3` | Restore address split after capture case failed | 89,087 | 657,059 | 88,938 | 655,800 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `e5e67a43` | Keep Dock fallback scoped to the originating windows API | 89,088 | 657,068 | 88,939 | 655,809 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `33c7bd12` | Share evaluator checks and review scoring, reverted | 89,040 | 656,448 | 88,891 | 655,189 | 3,001 passed, hashes, types and lint passed. Skill drift flagged the live command reference in the Luna guide. |
| `66195e1b` | Restore evaluator and verify original production tree | 89,088 | 657,068 | 88,939 | 655,809 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `5b77ff29` | Evaluator plus offline guide section, reverted | 89,040 | 656,448 | 88,891 | 655,189 | 3,000 passed, 1 failed. The fifth guide heading failed agent-rules line 196. Frozen check, types, lint and skill drift passed. |
| `bd1c970f` | Restore original evaluator and four-section guide | 89,088 | 657,068 | 88,939 | 655,809 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `735f9968` | Share provider scoring and case validation with offline guide | 89,040 | 656,448 | 88,891 | 655,189 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `35387122` | Separate evaluation modules and keep original CLI imports | 89,088 | 656,623 | 88,939 | 655,364 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `492d6e34` | Share personal auto field reads and vehicle answers | 89,067 | 656,451 | 88,918 | 655,192 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `20a6ecc7` | Separate personal auto field access, drivers, vehicles and policy assembly | 89,091 | 656,717 | 88,942 | 655,458 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `174dc362` | Share control center formatting, labels and action status | 89,034 | 656,319 | 88,885 | 655,060 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `008aa61d` | Separate terminal views and primitives from screen state and keys | 89,068 | 656,761 | 88,919 | 655,502 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `72e30898` | Separate daily alert calculation, share event timestamps and prepare quote readers | 89,075 | 656,802 | 88,926 | 655,543 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `00f29962` | Separate control center web tabs with shared snapshot and navigation | 89,193 | 657,597 | 89,044 | 656,338 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `7b572f44` | Share native input listeners and assistant switch rows | 89,173 | 657,470 | 89,024 | 656,211 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `8d7f8443` | Separate Settings controls and recording footer | 89,183 | 657,544 | 89,034 | 656,285 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `2fc287c5` | Share fixture parsing and whole-token privacy matching | 89,170 | 657,568 | 89,021 | 656,309 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `e41ff958` | Pin the approved 23-line panel loader insertion | 89,170 | 657,568 | 89,021 | 656,309 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `81dab23c` | Split fixture builder and keep all six original exports | 89,237 | 657,906 | 89,088 | 656,647 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `169c395a` | REVERTED — extension harness with a declaration file | 89,249 | 657,990 | 89,100 | 656,731 | Frozen check passed. 2,031 Node passed, one tracked TypeScript rule failed. 946 Vitest, 23 characterization, types, lint and drift passed. Package, AmWINS, reversed and panel passed before interruption. |
| `32287341` | Restore 81dab23c after the tracked declaration failure | 89,237 | 657,906 | 89,088 | 656,647 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `350f62f2` | Share typed browser harness probes in JavaScript | 89,246 | 657,932 | 89,097 | 656,673 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `c70a7a1c` | Split extension harness and keep launch controls at entry | 89,349 | 658,482 | 89,200 | 657,223 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `68eef918` | Isolate panel state and frame readiness | 89,355 | 658,524 | 89,206 | 657,265 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `39f661e4` | Separate recorder attachment and page identity | 89,357 | 658,560 | 89,208 | 657,301 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `7f1e19b6` | REVERTED — isolate kit calls | 89,361 | 658,600 | 89,212 | 657,341 | 2,032 Node, 945/946 Vitest, 23 characterization. Intake switch timed out. Frozen check, types, lint, skill drift, package and all 11 browser jobs passed |
| `f2374f9c` | Restore previous kit path and preserve timeout evidence | 89,357 | 658,560 | 89,208 | 657,301 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `66f4e405` | Compute both intake fingerprints concurrently | 89,361 | 658,574 | 89,212 | 657,315 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `bd662fce` | Share the page-kit build check and missing-frame retry | 89,351 | 658,518 | 89,202 | 657,259 | 3,001 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| `dbce1c15` | Separate core storage and recovery from startup | 89,423 | 658,911 | 89,274 | 657,652 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `005c0f67` | Separate intake saving and reporting from loading | 89,433 | 659,110 | 89,284 | 657,851 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `195206a5` | Separate retained reports from live rendering | 89,429 | 659,283 | 89,280 | 658,024 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `870328a1` | REVERTED — PDF session and reset split | 89,469 | 659,495 | 89,320 | 658,236 | 2,032 Node, 945/946 Vitest, 23 characterization. Defaults PDF failure case timed out. Hashes, typecheck, lint, skill drift, package and three extension jobs passed |
| `0ba390cb` | Restore public save path and preserve failed defaults case | 89,429 | 659,283 | 89,280 | 658,024 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `c80ee672` | Freeze the exact stylesheet loader and its verified inputs | 89,429 | 659,283 | 89,280 | 658,024 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `858f369b` | Separate PDF session and sheet while preserving public save calls | 89,473 | 659,510 | 89,324 | 658,251 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `a64e108d` | Separate recorder edits and share the settle timer | 89,486 | 659,562 | 89,337 | 658,303 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `bb417bba` | Consolidate controls and split panel styles | 89,474 | 659,447 | 89,325 | 658,188 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `de0948ef` | Separate panel startup from event wiring | 89,468 | 659,519 | 89,319 | 658,260 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `5873bc44` | Separate record navigation, field controls and unit pickers | 89,531 | 659,687 | 89,382 | 658,428 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `59b626aa` | Decouple settings display from AI actions | 89,528 | 659,759 | 89,379 | 658,500 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `501fad77` | Freeze the approved module readers and hashes | 89,528 | 659,759 | 89,379 | 658,500 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `88ad27dd` | Separate assistant decisions and evidence | 89,589 | 660,295 | 89,440 | 659,036 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `5d118dc1` | Keep PDF drawing out of the record import cycle | 89,588 | 660,342 | 89,439 | 659,083 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `c9269aca` | Isolate quote state, fill options and status models | 89,641 | 660,993 | 89,492 | 659,734 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `e3f6cb52` | Compose quote workflow controllers | 89,771 | 662,008 | 89,622 | 660,749 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `f042f75a` | Separate manual fill and report actions | 89,934 | 663,077 | 89,785 | 661,818 | 3,001 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `7a1ac87b` | Propose panel and injected script reader checks only | 89,934 | 663,077 | 89,785 | 661,818 | 3,001 passed, frozen check, types, lint, skill drift passed |
| `b6d754a5` | Protect the nested product boundary and deployed import tree | 89,934 | 663,077 | 89,785 | 661,818 | 3,003 passed, frozen check, types, lint, skill drift passed |
| `4a874cbb` | Compare the tracked branch and isolated proposal, with a new module map | 89,934 | 663,077 | 89,785 | 661,818 | 3,003 passed, frozen check, types, lint, skill drift passed |
| `4d5462c1` | Freeze the approved panel wiring readers | 89,934 | 663,077 | 89,785 | 661,818 | 3,003 passed, frozen check, types, lint, skill drift passed |
| `ca3c47c5` | Remove the panel controller import cycle | 90,115 | 663,610 | 89,966 | 662,351 | 3,003 passed, frozen check, types, lint, skill drift, package and three extension jobs passed |
| `b7267c9e` | Freeze injection readers and Windows normalization | 90,145 | 663,875 | 89,996 | 662,616 | 3,003 passed, frozen check, types, lint, skill drift passed |
| `9d21e3e5` | Share option and input validation across eight CLIs | 90,094 | 663,109 | 89,945 | 661,850 | 3,003 passed, frozen check, types, lint, skill drift passed |
| `561b8df0` | Build recorder and trace from focused modules | 90,138 | 663,329 | 89,989 | 662,070 | 3,003 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |
| Phase 4 report | Record measurements and review for the same production tree | 90,138 | 663,329 | 89,989 | 662,070 | 3,003 passed, frozen check, types, lint, skill drift passed |

The license change matched the original on 587 synthetic driver/date cases
for each of two public decisions, 248 rules and 81 generated plans. The
comparison used the committed personal-auto PDF fixture and deliberately
missing, invalid, boundary and populated values. For the first commit the
paired median times changed by −0.16% for buildPlan, +1.31% for assign and
+0.19% for resolveItems. Timed 13 alternating pairs after warmup, 100 plans
or 800 smaller operations per sample. These are local microbenchmarks.

In `008840c5`, indexing a driver by discount name hid the property reads
from the frozen field audit (`test/provenance.test.mjs:254`). It flagged
`drivers[].matureCourse` for GEICO PA. The revert restored the exact tree of
`ddf68d13`. The revised version passes each actual field read to a common
Yes/No rule and keeps all 29 provenance tests intact. Against the original,
248 GEICO PA rules, 370 Progressive PA rules and 81 plans per carrier matched.
The same paired timings on the revised version were +0.49%, +1.19%, +1.44%
for GEICO PA and +1.12%, +2.25%, −0.75% for Progressive PA. A preliminary
GEICO PA assign timing under concurrent browser load was +19.94%. Only
compare quiet runs of the same revision before drawing conclusions.

In `af540a02` all 2,033 Node cases passed, including provenance. Vitest
reported 924 passes and one failure in `safety-04.test.js:2535`. The
capture shortcut in an unfocused window set a message instead of leaving
the status null. All 71 cases in that file passed separately against the
original production tree at `0f826521`. The cause remains unconfirmed.
The change was reverted. For subsequent checks the full suite runs before
the browser jobs to avoid resource contention. No retry, test change or
configuration change was added. The temporary driver printed a shell error
after the failed run's final skill check because its schedule was edited
while it was running. Individual exit codes for all jobs were already recorded.

The server request change preserved all 43 existing server exports and
matched daily counter files byte for byte. Using a local fake provider and
a temporary directory per instance, 17 alternating pairs of five HTTP
requests after four warmups measured +3.36% on Luna and −2.37% on Decisions.
Larger synthetic batches hit the existing Decisions request limit and were
discarded. No limits were changed. The drift report identified the tracked
verification guide through its mention of `npm run server`. Its new example
covers local verification of both independently metered routes.

The optional-field change matched response payloads for 15,807 synthetic
events. It matched all 38,815 stored rows, including the benchmark batches,
apart from the server-assigned receipt times. Cases covered omitted fields,
null, booleans, counts, unreasonable numbers, strings, arrays and nested
objects. Whole quote summaries were left to the existing shape tests.
Paired median times for 400-event batches (19 alternating pairs, four warmups)
changed by −0.88% for fill_field, +0.33% for ai_context and +1.87% for fill_run.

Browser evidence lives under the ignored
`reviews/verify-tni-rater/2026-12-12-<short-commit>/` folders. Each carrier
run checks both AmWINS orders, GEICO, GEICO PA, Progressive PA, Progressive
fixtures and renumbering, Luna, unpacked panel, advanced defaults and store ZIP.

### Personal auto rules at e4b37163

The original 618 rules, 162 plans and 587 pairs of license decisions
matched. GEICO PA's paired medians changed by +0.13%, +0.52%, −0.12%
and Progressive PA's by +0.65%, +1.45%, +0.10% for plan, assign and resolve.
All 71 tests in safety-04 passed separately before the complete suite.
The added name builder shares the four controls for the named insured and
household rows, preserving their distinct missing and optional behavior.

| Source | Original LOC | Current LOC | Original tokens | Current tokens |
|---|---:|---:|---:|---:|
| src/carriers/geico-pa.js | 2,024 | 1,827 | 12,010 | 10,455 |
| src/carriers/progressive-pa.js | 1,614 | 1,465 | 9,791 | 8,941 |
| src/products/personal-auto/answers.js | 261 | 275 | 2,617 | 2,728 |
| **Total** | **3,899** | **3,567** | **24,418** | **22,124** |

### Server split at b0171aa3

| Module in server/ | Responsibility | LOC | Tokens |
|---|---|---:|---:|
| index.mjs | Startup, dependency wiring and route dispatch | 378 | 2,707 |
| service/capacity.mjs | Per-address limits and disk guard | 95 | 656 |
| service/export.mjs | List days and stream event ranges | 65 | 566 |
| service/pages.mjs | Authenticate and serve usage and sales pages | 97 | 664 |
| service/provider.mjs | Forward allowed requests and meter daily usage | 206 | 1,399 |
| service/requests.mjs | Model request contracts and limits | 149 | 1,139 |
| service/respond.mjs | Request lifecycle, bounded input, CORS, metrics and error handling | 204 | 1,385 |
| service/sanitize.mjs | Reject invalid events and drop invalid optional fields | 249 | 2,428 |
| service/schema.mjs | Event shapes and allowed values | 308 | 2,404 |
| service/store.mjs | Duplicate detection and durable receipts | 95 | 725 |
| **Total** | **Originally 1,977 lines and 15,111 tokens** | **1,846** | **14,073** |

The split adds 175 lines after simplifying away 306. Net savings are 131
lines and 1,038 tokens. The entry point still exposes all 43 names. The
comparison checked function names and arities, the formatted bodies of
exported functions except createServer, and serialized constants except
SERVER_HASH. The latter tracks the new Docker COPY list, tested by the
existing deployment and server tests. The static snapshot sees re-exports
and more than one file referring to the same paths. The set of 11 distinct
route strings, all runtime probes, environment names, flags, manifest and
package scripts matched. No deployment was performed.

The same synthetic event comparison matched after splitting. Paired
timings versus the original were −1.07% and −2.74% for the two model routes
and −2.45%, +1.44%, +2.27% for the three upload batches. All 142 targeted
tests passed before the full run.

### Shared reporting logic at 02ef1131

The server and offline review now share the definition of a quote, test
mark precedence and local-test page exclusion. Each caller still validates
its own inputs. Only the offline review applies a maintainer matcher.
A fixed set of 4,160 synthetic events produced the same session IDs, ordering,
three reporting windows with and without tests, and six byte-identical HTML
pages. Computing the receipt cutoff once per period reduced the median time
for summarize from 9.11 to 4.35 ms in 17 alternating pairs after three warmups.
The update to the tracked weekly-review guide explains how to reconcile
different test lists across the two reports.

### Reporting checks

The dashboard split retains the six HTML outputs and the same test marking,
period filters and archive ordering. The weekly report split preserves all 14
exports at the original path. Six reports from 3,840 synthetic events matched
original JSON and Markdown byte for byte. Across 19 alternating pairs after
four warmups, the median computation took 9.84 ms versus 10.05 ms originally.
The renderer shares heading and ranking formatting while keeping custom safety
and failure messages separate. The same comparison includes empty lists,
per-quote counts and builds.

### Control center styles

The six sheets follow the original cascade. Their boundaries fall at the section
headings so that a table rule stays with the table, and action styles stay with
the console. PostCSS matched all 305 selector contexts after grouping common
badge and chart styles. The existing `/app.css` route serves the six counted
sources together, using the original path allowlist. A trial with six browser
imports took 6.9 ms versus 6.0 ms on an empty offline snapshot (+15%), so it
was discarded. The combined response took 6.1 ms versus 5.9 ms (+3.4%,
median of 23 alternating pairs after five warmups). Chromium matched layout
and style samples on 1,851 elements across seven tabs at widths of 375, 850
and 1,440 pixels after transitions finished. These are local measurements.

### Offline proposals

The common batch handles one candidate at a time. Provider-specific validation,
token counters and hybrid fallback remain separate. The original and current
entry modules agreed on 14 exports and 480 request and limit cases from 120
synthetic candidates. For each of Luna, Decisions and hybrid, a 75-candidate
batch with stubbed replies, missing fields, Error and non-Error failures gave
the same results, call counts, token totals and Markdown. Request construction
took a median of 23.29 ms versus 30.42 ms in 19 alternating pairs after three
warmups. No provider or external data was used.

### AI review inputs

The reviewers now share unit identity, blank-field guidance, eligible first
names, redacted note lines and the evidence behind them. Both providers
retain their original request formats. The Decisions reviewer and Guardian
also share the object and probability checks. Comparing with the original on
90 synthetic records matched 720 results including property order, ten prompt
hashes across the five carriers and the shapes of 92 existing exports. Median
time for all 720 results was 25.76 ms versus 25.28 ms over 17 alternating
pairs after three warmups (+1.9%). Inputs include blank and explicit values,
unread years, ranges, ambiguous surnames, multiple units and long notes.

### Guardian checks

The request builder now prepares the redactor once and sends the same checks
in the same order. The response uses one loop for two finding categories
with separate thresholds. Of 156 synthetic response cases, 18 were accepted
and 138 were rejected identically to the original, including missing and
duplicate answers, invalid probabilities and threshold overrides. The broader
720 comparisons still matched, with a +1.6% median time difference.

### Decisions review

The new single-call helper checks the page before and after verification and
retains metering on rejected responses. The separate page batch loop keeps its
split-on-size behavior, trace and capture handling. Note and verification
questions use ordered data in the counted request modules. Adding verification
to the synthetic comparison brought it to 810 matching results, including
serialized prompt text and order. Median time was 29.72 ms versus 29.83 ms
across 17 alternating pairs after three warmups.

### Provider transport

Compared the original and shared HTTP code with 616 simulated calls. Both APIs
matched on request destination, method, headers, body length, delays, response
reads, proxy availability and returned values or error type, status and text.
Cases cover direct, proxied, tokenless and unconfigured calls, small through
oversized bodies, old server refusals, different retry headers, broken JSON,
invalid models and network failures. No network was used for the comparison.
Median 2.38 ms versus 2.41 ms over 17 alternating pairs after three warmups.

### Luna module split

A pre-commit trace test and typecheck identified a missing response decoder
import in the recording path. After adding it, all 129 focused cases passed.
The 810 result comparisons, 616 HTTP cases and 156 Guardian cases matched.
The first two paired timing comparisons were 0.7% and 1.0% faster. The
original public modules retain their exports, and sibling implementations
now import their specific dependencies directly. The assistant-name literal
scan was also applied to all 25 AI files outside the rulebook. The only hit
was the pre-existing provider label in unchanged `providers.js`.

### Usage log

The original event module retains all event type declarations and the
commercial prior-policy check. A pre-commit attempt to move the list of
rule files conflicted with the frozen new-carrier issue template. The list
and docs therefore stay in place. Matching now walks the intake once, stops
at the five-path cap and never collects ignored note values. Run totals and
field events reuse the same frame lists. Matched all 29 existing exports,
48 synthetic profiles, 624 comparisons and 96 event arrays including repeated
kept fields. Profile construction was 1.6% slower, matching 26.1% faster and
fill event creation 7.4% faster in 21 alternating pairs after six warmups.

### Learning from final answers

The learner, benchmark and answer key use one definition of a recorded choice.
The learner ranks results once per decision and handles unresolved questions
directly. It no longer counts every suggestion list before and after a question.
Repeated layout fields and corrections from older rules use linear scans.
Type checking now covers the entire learner and final answer reconstruction.

Compared with the original on 5,760 synthetic events from 192 sessions, all
question identities and final answer maps matched. All 45 combinations of rule
filter, support and threshold gave identical JSON including order. The sample
covers all seven suggestion families and undecided questions. Median elapsed
time was 7.35 ms before and 7.18 ms after in 25 alternating pairs after six
warmups. The 84 focused tests passed.

### Carrier tests awaiting approval

The [mapping addendum](test_mapping_carriers.md) covers one provenance case
and the commercial list assertion inside a package case. Original files, CI
and prior manifests are unchanged. The extra manifest matches both the
original-code run and the frozen commit. The additional check uses both Git
and SHA-256, leaving all previous checks intact.

At `54a44db1` the suite comprised 2,033 Node cases, 943 Vitest cases and
23 characterization cases. The packaged extension passed the standard,
advanced-defaults and store ZIP runs. All 109 Luna checks passed. Both
Progressive replays matched each of the nine original layout results,
including 670 fills and 21 failed field fills across 895 questions per mode.
The harness found no regressions. The failures already appear in the
[original replay](baseline/e2e/e2e-fixtures.log) and
[renumbered replay](baseline/e2e/e2e-fixtures-renumber.log).

The accompanying mapping and freeze check commit changes only audit files.
Its comparison point is the same 88,680 lines and 651,811 tokens locally
(88,531 and 650,552 tracked). Compare the two measured files.csv outputs
byte for byte after that commit.

### Approved carrier test changes

The [two approved changes](test_mapping_carriers.md) were applied to the
original files after verifying all 18 replacements at `54a44db1`. All 42
remaining Node cases in those files passed, as did all 18 replacements and
the original field perturbation check. The original manifest is unchanged.
The hash check now also reconstructs the retained test files from the verified
original blobs using only the approved ranges.

### Ownership of private carrier files

Only root entry files identify carriers. The private module list now supplies
both the package fingerprint and the weekly report's source lookup. Both
consumers visit the entry first and private files in lexical order. The
existing filesystem read fallback stays limited to reading a missing or
unreadable source, one file at a time. No code moves between carriers here.

Before any module move, the build fingerprint and all five carrier hashes
matched the previous checkout. The weekly report matched 300 rename results
on the real repository and 300 with no source tree, including aliases,
conflicts, multiplicity and exact source locations. Eager alias extraction
cost 27% extra for one field, so only requested fields are parsed for aliases.
Across 25 alternating pairs after six warmups the final median changes were
−2.7%, −66.2% and −94.8% for one, five and 50 requests respectively.
101 targeted Node and 18 carrier replacement cases passed.

### Personal-auto answer simplification

Both carriers retain separate controls, evidence and wording. The shared
constructors keep a derived answer distinct from a recorded standard and an
unresolved client fact. The same vehicle year, make and model rule now takes
the carrier locator. Progressive's deductible proposal uses the shared
resolver's existing raw value, source, note and missing-row flag. GEICO's
prior-limit table preserves the six ordered matchers and their exact labels.

The original and revised modules agreed on 16,604 separate input cases across
duration wording, coverage limits, carriers, occupations, education, ownership
and dates. Both carrier configurations matched across 618 rules, 162 plans,
587 license evidence pairs and both lookup reports. Median changes in plan
building, control assignment and report resolution were +0.22%, +0.02% and
+0.40% on GEICO PA and +1.24%, +1.74% and +0.69% on Progressive PA over 13
alternating pairs. All 19 targeted provenance and fingerprint checks passed.

### Regression checks for private carrier modules

Both Progressive runs at `5abd55b3` matched all nine layouts, including the existing 670 of 895 filled and 21 failed fields in each mode. The failures are recorded in the original fixtures. All 11 browser jobs passed.

Three supplemental cases in `tests/replacement/rule-modules.test.js` passed against the unchanged production tree at `0f826521`, the shared helpers and the proposed personal-auto split. They exercise the weekly report's exact source locations, conflict detection and duplicate counts, and extend the assistant-name and shared-helper checks into nested modules. The original cases remain frozen. The new file has its own SHA-256 manifest.

### Personal-auto modules

GEICO PA now composes applicant, insurance, vehicles, drivers, licensing, groups and quote summary. Separate modules supply step definitions, actions, provider choices and manual-choice notes. Progressive PA composes insured, drivers, vehicles, details, prior insurance and coverages, with separate controls and actions. Both original entry points keep the same 14 exports and function arities. Registering the 19 files in `RULE_FILES` changed the global hash and only these two carrier hashes. The weekly report still finds all 46 literal field names and links to the right source line, including the applicant match first for three fields shared with drivers.

Before committing, compared 618 rules, 162 plans, 587 licensing pairs and 16,604 answer cases with the original production tree. All matched. Alternating 13 batches on the personal-auto fixture gave median changes for plan, assignment and resolution of +1.28%, −0.42%, −0.04% for GEICO and +1.07%, +0.73%, −0.43% for Progressive. 129 targeted Node and 22 Vitest cases passed. Dated decision checks found no losses.

### Repeated AmWINS rules

The question patterns and concepts now share one ordered lookup. Standard No answers retain their individual names, label patterns and rulebook IDs. Vehicle imports use one list for the four trusted fields. Dollar choices use the existing standard IDs for both their current value and the labels shown on changes. Explicit true, false and unknown filing answers stay distinct.

In an isolated copy, the fixed measurement fell from 1,362 to 1,260 lines and 8,033 to 7,613 tokens. Compared all 189 rules, 181 plans and 720 row selector and standard override results against `98ca1566`. They matched, with a +0.05% difference in the median of 13 alternating plan batches. The 364 targeted Node tests and 22 Vitest cases passed. The preceding personal-auto browser jobs matched all nine Progressive layouts in both modes.

### AmWINS module boundaries

The old entry retains the quote flow, actions, stop conditions and rule order. Applicant, filings, insurance, drivers, vehicles, coverages and underwriting each own their questions. Disclosure builds the agent's text. Business supplies shared evidence, rows handles repeated selectors and VIN matching, and standard-no constructs only fixed No decisions. Both special vehicle selectors are normalized before choosing their panel. Every original TNI note remains with the implementation. Dated references also identify the relevant steps at the entry point.

The comparison against the original covered 189 rules, 181 plans and 720 row selector and amount cases. No differences. Median plan time changed by −3.60% on the paired batches. Only the global and AmWINS fingerprints changed. Typecheck, lint, 364 targeted Node tests and 22 Vitest cases passed.

### Fingerprint registry and approved issue checklist

The maintainer approved updating lines 22 and 23 of `.github/ISSUE_TEMPLATE/new-carrier.md`. The [exact diff](new-carrier-checklist.patch) points to the registry and provenance files. The previous constraint on moving this registry is resolved. The baseline manifest remains unchanged. The freeze check verifies the original hash from Git, the exact two-line change and the new hash. Every other path under `.github` remains frozen. It also anchors the three supplemental tests and their manifest to `f9234991`.

`src/usage/rules.js` now owns file order and private carrier membership. The package and weekly reporter import it directly. `src/usage.js` re-exports the four names and retains its event declarations. Both global and per-carrier fingerprints matched the previous tree. Compared all 30 usage exports and function arities. Pre-commit checks in the Git checkout passed all 128 targeted Node cases and 21 Vitest cases, including the two Git checks unavailable in a source archive. Typecheck and lint passed.

### GEICO coverage choices and equipment evidence

Replaced three parallel tables and a nested selector chain with eight named coverage rows. Each keeps its original concept, applicability and prerequisites. Injury limits for the separate UMBI and UIMBI lists share formatting. The combined list retains its Texas exception. PIP helpers distinguish the unconditional stacked preset from state-specific presets. Vehicle and trailer amounts and warnings share a calculation without conflating an explicit zero, a missing amount, customization notes or multiple units. Typed the three previous unbounded parameters using ClientRecord and gateway tuples.

Compared 190 rules, 181 plans and 131,808 calculations for 24 questions against `98ca1566`. Also checked all 85 literal field references with fresh names and collisions, all matched. The initial 13-pair timing during concurrent Chromium startup was +10.37%. Before accepting this change I measured on an idle host with four warm-up pairs and 31 alternating pairs of 300 plans each. The medians were 895.874 and 897.609 microseconds (+0.19%). The early prototype had dropped a UM decision comment and the formatter attached another to a ternary. Both were restored before committing and the dated-note check passed. 369 targeted Node cases, 22 Vitest cases, lint and typecheck passed.

### Commercial GEICO modules

The entry point controls the quote sequence. Activation names forms and steps, actions defines transitions, and questions supplies common answer and note helpers. Gateway, business, account, drivers, vehicles and history own the matching questions. Address, equipment and filings interpret shared evidence. Protection, vehicle-coverages, cargo and optional-coverages provide their own ordered lists. The largest unit is 390 code lines. Combining helpers with their callers reduced the draft from 23 private modules to 16. The design adds lines relative to the previous simplification.

All 108 original dated TNI or maintainer comment lines were found verbatim in the new sources. Tested 85 field names with fresh destinations and again with existing ones. Preserved the first hit for 20 repeated names, including owner identity before driver fields and activation selectors before their corresponding controls. Verified all reported locations contain the field and belong to the carrier. Only its own and the full-build hashes changed. All 190 rules, 181 plans and 131,808 calculations matched the original. With the browsers idle, 31 alternating batches of 300 plans gave 910.322 versus 908.795 microseconds (−0.17%). The 369 targeted Node cases, 22 Vitest cases, typecheck and lint passed.

### Replay reports and review rows

Shared the grouping and ranking of question totals via `scripts/lib/review-questions.mjs` while preserving the two different blank-answer labels, count fields and secondary sort keys. The sheet now tallies each answer as it renders that cell. The benchmark and key share the row type and no longer use file-wide type suppressions. Replay detail stays non-enumerable.

Against `2e7fb877`, compared exported names and arities, replay results including private detail, question reports, sheet models and standalone HTML using only the sample PDF and synthetic quotes. Covered 1,061 rows, 213 questions and 1,056 cells in all five groups, including reversed order, a subset and empty input. Serialized outputs matched. An early ranking draft was 11.7% slower and was discarded. The selected version initializes groups once and skips sorting single pairs. Median changes across 21 alternating pairs were −5.05% for the sheet, +8.05% for the key report and +0.74% for the agent report. These are local microbenchmarks, with the key report closest to the limit.

### Answer-key modules

The old import path prepares the review sheet and re-exports the existing key API. `scripts/lib/key/entries.mjs` validates keys and resolves quote cells. `scripts/lib/key/score.mjs` depends on those entries for verdicts and score comparisons. All original runtime names and arities were present. The same 1,061-row comparison against `2e7fb877` passed, including the output bytes of both reports and the HTML. The three median timing changes were −2.14%, +6.52% and +1.48% respectively. This split adds import and re-export lines.

### Simplify offline key review

Share the proposal reset, loaded-answer metadata, saved-answer construction, question captions, fact rows and refresh path. The two option lists still treat overflow differently. A separately confirmed quote continues to override a listed answer, and state restrictions only accompany value answers.

Compared two disposable Chromium contexts offline using the original sheet from `2e7fb877` and the revised one. Checked rendered text, dimensions, field values and local storage at eight stages (open, section C confirmation, individual edits, hiding confirmed rows, reload, save, load and invalid key). All matched, including three dialogs and a byte-identical 1,400-byte download under a fixed clock. The synthetic label containing script tags remained inert. All 19 answer-key tests passed before commit.

### Standalone sheet assets

`answer-key-sheet.html` owns the document and page events. `sheet/theme.css` styles it. The three independently readable JS assets export functions for draft state and storage, single-answer editing and table rendering. The sheet supplies the dependencies directly. The two script blocks remain the JSON model and the offline program, now an inline ES module. The existing three storage catches moved from the HTML into `sheet/draft.js`. The JS-only scanner will see them for the first time.

The first browser comparison caught changed section C wording, and a frozen source check required retaining the existing model binding. Both were corrected in the temporary copy. All eight Chromium comparisons, three dialogs and the identical download passed after the split. Escaped three successive model payloads including marker text, replacement metacharacters and a closing script tag. No data crossed exports.

Repeated disk reads made 26-cell generation 167% slower in a draft. The process now caches the static template on first use. Only a process restart picks up edits to the asset files. Review data is inserted afresh on each call. Across 21 alternating pairs of 35 warm calls, export time changed −47.88% for 26 cells and −1.76% for 1,056 cells. The first call still reads five files. The HTML is no longer byte-identical as source, but preserves its offline format, data and interactions.

### Warehouse profile and column declarations

Group the 38 profile fields once by source. Use the existing intake-profile field list and unit cap from `src/usage-schema.js`. Keep the order, two- and three-item column shapes, explicit null notes, SQL types and individual comments. Reuse the validated vehicle list and use the shared event type with optional premium fields. Removed the file-wide type opt-out.

Checked all 13 tables, three views and 117 SQL statements against `2e7fb877`. Compared both row functions including serialized order for 201 synthetic batches, including empty, missing and malformed values and arrays of 0, 1, 49, 50, 51 and 100 units. All matched. In 21 alternating pairs on a 1,050-event fixture the derived rows took 0.45% longer and stored event rows 1.01% longer. All nine DuckDB and enrichment tests passed.

### Warehouse modules

`scripts/lib/warehouse.mjs` writes the file and preserves the public imports. `warehouse/schema.mjs` owns the ordered table definitions, views and SQL. `warehouse/rows.mjs` uses those definitions to convert events. The split retained every public name and arity and repeated the 201-batch comparison with identical results and median time changes of −0.28% for derived rows and +1.76% for event rows. All nine warehouse tests passed in the isolated checkout.

### Ledger evidence and counts

Use the server event schema directly, including the same agent-default fields. Count distinct builds and distinct sessions in two sets. The report never needed a separate set of sessions per build. Count test-only activity from the two existing sets, and share evidence text and decision construction. Preserve build order, the unknown-build category and the distinction between a symptom and a missing expected event. Keep the ledger's version semantics separate from the signals report. Restore typechecking, including the sum selector and the optional issue date.

All 25 ledger tests passed. Compared 653 results to `2e7fb877` including 144 version pairs, past and current weekly metrics, 480 combinations of evidence and test cohorts and four complete Markdown strings. All matched, including serialized field order. The median for 75 item judgments on 800 events fell 8.10% across 21 alternating pairs.

### Ledger modules

The original module judges evidence and keeps the public API. The parser uses the signature matcher. The build reader handles local Git history. The Markdown report depends on weekly trend definitions. No child imports the entry point. Original exports and arities and all 653 ledger comparisons still matched. Median judgment time fell 9.24% versus `2e7fb877`. The largest file is 161 lines.

### Recording report simplification

Share the kit event predicates and one-line normalization. Count kept answers while recording the last attempt, collect press names once, and reuse wait durations. The distinct predicates still let old recordings with only a start or duration contribute where they did before. Use the project's trace and manifest types in place of the loose annotations.

An early comparison draft omitted the final period on identical button sequences. The frozen check caught it and the wording was restored before committing. All 33 recording tests passed. Against `2e7fb877` compared 36 synthetic recordings, their full report text, summary JSON and the mutations to event objects. All matched. All 1,296 ordered comparisons also matched. For a 582-event recording the report and summary medians changed −0.19% and −2.63%. Comparing the 1,296 pairs took 4.12% less time, each measured over 21 alternating samples.

### Recording modules and verification history

The first split moved the wait descriptions. The frozen check in `test/trace.test.mjs:483` reads the dictionary in `scripts/lib/recording.mjs`. Reverted `71020bad`, verified that `e14e7597` restored the exact tree of `cc725098` and ran the full checks successfully. The second split retained the actual dictionary. All Node and trace tests passed. The intake switch and failed transport case at `tests/replacement/panel/safety-06.test.js:847` timed out after five seconds. The panel test uses both fake timers and real event-loop turns. It has no identified dependency on the CLI recording report. A separate kit test job overlapped that run. The cause is unproven. Reverted `a07daa6a` and verified the exact restored tree at `734d005d`. No changes to tests, configuration, timeouts or retry behavior.

The revised split keeps both Markdown renderers with their shared wait dictionary. Input reads ZIP or directory data and parses the CLI. Event predicates and formatting support the action, outcome and timing modules. The timeline orders events and associates actions and waits. The summary module returns just the numeric and event data. The original malformed JSON line handler moved to input. The 60 trace and recording tests, 36 synthetic recording comparisons and 1,296 pairwise comparisons passed before commit. Report, summary and comparison timing changes were −0.79%, +0.34% and −3.66%. Run the post-commit suite without parallel verification jobs.

### Cursor simplification

Both the answer pass and the check for newly revealed controls now take the same snapshot. Four recalculation failures share their action metadata, retaining each reason, code and the point of premium invalidation. A matching run reuses the ordinary stop operation only after the scoped check. A stop step discovered during the final wait applies the same halt policy as one found between rounds.

The page kit, trace and plan-hook tests passed together (465). Compared complete reports from both injected bundles with 20 synthetic text controls and independent virtual clocks starting at the same time. A shared advancing test clock had made the second run see 100 ms of prior activity, so each instance got its own clock with all waits compared. The two report sequences matched including durations. Median changes over 21 alternating pairs were −0.03% for batch fills and +0.06% for sequential fills. No guards, phase transitions or deadlines moved.

### Intake-switch timeout during cursor verification

The 467 focused checks passed on the first split. Both Progressive browser reports matched the baseline on all nine layouts. The full run hit the same 5-second timeout as a07daa6a in the failure branch of the intake-switch case. It substitutes the page kit in `safety-06-helpers.js`. The 50 advances of 100 ms share a 5,000 ms virtual window with a 4,000 ms stop wait that starts only after PDF reads, two hashes and storage. The run alone does not establish which step delayed it. The independent checks that follow Vitest in check.sh ran separately. Reverted the whole production change and kept the results. No timeout, timer or test changed.

### Cursor lifetime and round scheduling

The revised split moves scheduling and final-page reconciliation into the rounds module. It receives typed fill options, the run, page, answer snapshots and guarded operations. The entry owns cancellation, deadline checks and all actual presses. The flat `src/kit/cursor-*.js` layout keeps every module inside the existing source scans for wait labels, failure codes and carrier independence. Dated decisions are indexed from the entry and retained in place with the relevant code. The six catch sites, six inline JSDoc any references and eleven properties containing any move without additions.

The 21 files total 3,655 formatted lines (+323 from 07631135). The largest are the entry at 409 and the scheduler at 341. All 467 focused checks passed. Complete reports matched the original on 20 synthetic controls with virtual clocks. For 21 alternating pairs of four fills after warmup, batch medians were 22.25 and 21.98 ms and sequential 74.93 and 74.74 ms. An isolated diagnostic of both intake-switch cases in a temporary copy of 07631135 measured 100 ms on the simulated clock from load start to the stop wait. The earlier timeout remains unexplained.

After the new split, the same intake-switch case again timed out. Both Progressive jobs matched baseline on every layout. Reverted the production diff. In a separate pre-split diagnostic copy, adding timing measurements to the loader did not reproduce the timeout. The instrumentation referenced a helper unavailable to a different test that extracts the loader by source, so the diagnostic run failed there and is excluded from verification evidence. The checked-in loader, tests and configurations are unchanged.

### Overlap independent intake reads

The maintainer required the intake-switch test to remain frozen. Its 50 simulated 100 ms steps include PDF preparation, and the four-second stop wait starts after preparation. Real Web Crypto completion can take several turns of the event loop. This explains a possible timeout without proving the timing of the three earlier failures.

After validating the form, start the existing optional location read on a private copy while the existing summary computes both SHA-256 hashes in order. Keep the storage read after the summary and wait for the locations before changing any intake state. A failed location read still yields null. Neither the stop deadline nor the test clock changed.

A standalone Node probe compared the two operations in series and overlapped, alternating order, five warmups then 101 pairs per checked-in fixture. All summaries and locations matched exactly. Median milliseconds and maximum setImmediate turns until both settled were as follows.

| Synthetic intake | Serial ms | Overlapped ms | Serial turns, max | Overlapped turns, max |
|---|---:|---:|---:|---:|
| Multi-vehicle | 4.093 | 3.805 | 97 | 3 |
| October | 2.166 | 2.041 | 128 | 3 |
| Sample | 3.297 | 3.175 | 70 | 4 |

The 53 tests in the two focused panel files passed in a disposable checkout. These timings measure the independent reads, not total loading time or a guarantee of scheduling.

### Progressive rule simplification

Share vehicle indexing, the comprehensive and collision deductible fields, and the three delivery controls. Only a real boolean supplies the ELD and filings answers. The old ELD helper walked a string path for a single field. The new read uses the field directly. Preserve trailer scope at its existing call site, glass aliases only for comprehensive cover, and distinctions between missing and false.

All 255 rules, 181 plans and applicable action predicates compared equal to the original with synthetic record variations. Both weekly lookup probes matched for 135 fields, including conflicts. Of the five carrier fingerprints, only Progressive changed. All 30 usage exports matched. Median plan time in 31 alternating pairs of 300 calls was 1,081.655 µs before and 1,079.671 µs after.

### Progressive private modules

The original entry assembles the rules and still exports the carrier configuration. The 25 adjacent modules cover individual page groups and shared answer policies. The fingerprint registry and learning guide enumerate the same paths. Dated decisions move with their rules, with pointers in the entry.

The split matched all 255 rules, 181 plans and applicable action conditions, the original 30 usage exports and the 135 weekly field lookups with and without conflicts. Only the Progressive fingerprint changed among the five carriers. The line-based weekly signal still treats the two UM fields together as before. The formatter is unchanged. Median time for building one plan was 1,051.886 µs originally and 1,055.012 µs after the split (+0.30%, 31 alternating pairs of 300).

### Shared driver and unit validation

The form reader and edit checks now share birth dates, names, CDL evidence, VIN warnings and model-year bounds. Row checks resolve the original PDF row once. The two name boxes still own each other's warnings, as do the CDL answer and its year. A missing VIN at load and an empty string entered later still take their respective paths. The test for identical load and edit checks remains frozen.

A differential probe compared 36 public exports and arities, 420 synthetic forms (varying row positions, dates, prior insurance, ownership, VINs, and explicit negatives) and 6,300 sequential edits with the original. It compared records, warnings in order, recomputed paths and completed warning indices after each edit. All matched. The median per form was 31.453 µs originally and 32.381 µs after cleanup (+2.95%, 31 alternating pairs of 420). All five fingerprints cover normalization. The raw count changed from 2,157 to 2,080 formatted code lines in this file.

### Commercial intake parsing and edits

The entry validates the PDF form, constructs the record and controls warning order. Fifteen modules under `src/answers/normalize/` separate field identity, driver and unit rows, prior policies, business duration, insurance tenure, ownership, radius, cargo, liability, policy checks, edits, row checks, box checks and rederivation. All 36 original exports remain available. The new modules stay on the commercial side of the existing product boundary and in the shared fingerprint registry. The original decisions remain beside their checks.

The split passed the same 420 intake and 6,300 edit comparisons. The paired median was 41.801 µs originally and 34.539 µs after splitting. The older code's timing varied across runs, so this is a regression check only. The focused runs covered 184 Node and 15 Vitest cases. An initial diagnostic command incorrectly passed a Vitest file to Node's runner. The proper Vitest run covered it unchanged.

### Typed page actions and the fill scheduler

After the intake read change, the frozen intake-switch test passed on each subsequent commit. The cursor now supplies its scheduler with a typed set of operations on the active fill. It owns the deadlines and button presses. Other modules handle the page snapshot, eligibility, answer passes, unit holds, redraws, blockers and post-click observations. The externally visible entry stays in place. The original six catch sites and the existing type annotations were carried over. No new suppression was added.

The 21 files total 3,649 formatted lines. The largest are the cursor entry (403), scheduler (341) and answer passes (282). The focused preflight passed 468 tests. In a virtual-clock comparison to the original bundle, all 20 fields were filled and the entire reports matched in batch and sequential modes. Median times per four fills in 21 alternating pairs were 21.488 vs 21.488 ms in batch and 73.182 vs 73.504 ms sequentially (+0.44%).

### DOM inspection and input events

The DOM entry keeps page and step detection, signatures and receipts. Its imports separate tree traversal, labels, control collection, reading values and writing native events. Text writes, multi-select and address fallback share the ordered bubbling input and change events. The autocomplete driver shares its value setter but retains its focus, InputEvent, key and suggestion sequence. Radio captions and raw required labels remain distinct. Shadow host checks share one helper.

All 468 focused checks passed. The original DOM, apply and address entry points retain 56, 40 and one export respectively. A cross-import comparison used driver names and function signatures, and checked the weak collections by constructor because each import creates new instances. Twenty-control fill reports matched in both modes. Median times per four fills were 21.393 vs 21.387 ms batch and 72.842 vs 73.383 ms sequential (+0.74%).

### Locator assignments, vehicle rows and options

One caption pass finds the best rows. The same VIN and caption comparisons now resolve both unique matches and genuine ties. A missing unit sharing only part of a caption still gets its own review item. The old independent scans in vehicleRow, matchedVehicleRow and tiedVehicleRows were consolidated, with the named-row restriction retained. The locator still returns an array with its original metadata properties. The final read represents an unavailable assignment separately and still gives the identity check an empty list on a departed page.

The focused checks passed 468 cases. The original and new locator exports, signatures, returned methods and assignments agreed over 10,000 deterministic cases with 6,910 assignments, 6,449 tied units and 26,700 unmatched rows. Scenarios included exact and partial captions, same- and different-VIN rivals, missing IDs, duplicate IDs and missing units. Median time for 2,000 assignments in 21 paired samples fell from 13.994 to 9.286 ms. The three locator files total 585 measured lines.

### Plan resolution

The same typed reader now resolves literal and client-specific fields. A callback keeps its receiver and can return undefined or null deliberately. Path lists and action scopes share the same indexing functions. The separate rule and action defaults, explicit driver and trailer suffixes and the special qualified vehicle case stay intact. Expanding a single rule now returns its descriptor directly to flatMap without allocating a one-item array.

The complete plans, errors and redaction terms matched the original for 181 variants per commercial carrier and local page and 81 per personal carrier. Twelve separate comparisons covered callback receivers, literal and computed missing values and 84 actions with mixed scopes. The first draft slowed the generic-only local page by 13.29% and 18.90% in two timings. Removing the single-item allocation brought the paired 21-sample medians to −5.77% Progressive, +2.41% GEICO, −2.59% AmWINS, −1.28% GEICO PA, +8.62% Progressive PA and −2.61% local. The dedicated generic-only check (31 samples of 1,000) was +0.76%.

### New Quote isolation

Reverted `6e363ed2` after the assertion at `tests/replacement/panel/safety-08.test.js:2553` found an intake with the earlier USDOT edit “none yet” in the next panel. The earlier case sets that text on line 491. Its agent edit schedules a profile save after 15 seconds. The frozen harness removes intervals and listeners when closing a panel, and leaves the pending timeout. The second panel then has a different global Chrome API. The observed session payload is consistent with that timer firing while New Quote is running.

An isolated two-context experiment reproduced the failure on parent `d8b71efb`, with no plan changes. Schedule a profile update on a synthetic intake, replace the global API with another fake browser containing a second intake, then advance 15,001 ms. Session identifiers were [absent, first], kept work went to the first local area and usage events went to the second. This demonstrates the mechanism in the test environment. It does not establish a leak between live browser installations. Frozen files and the 15-second delay were untouched. The progressive fixture results in both modes agreed per layout with baseline.

### Scope queued writes and usage refreshes to the originating panel

The restore at `be49415e` was byte-identical to `d8b71efb` outside progress.md. Its two failures were different. In safety-04 the close assertion at 1230 observed zero calls instead of one and the manual capture at 2401 timed out after 5 seconds. The one-minute system load was 16.88 on 10 logical CPUs just after Vitest. Load may affect the timings. The cause of these two failures remains unconfirmed. An additional unhandled error in safety-02 was a 5-second usage redraw attempting to set a detached view's input. Browser jobs passed with identical fixture results. Reverting this restoration would reintroduce the failed step, so the next change starts on the restored tree.

Two synthetic probes in an isolated archive used separate panel instances. For the first, the delayed edit described above now leaves session IDs [first, second], saves the active tab to the first, and writes the usage log only to the first local area. For the second, invoking the registered refresh after replacing the Settings view reproduced the null input exception on the old code. The update now draws the current agent in a connected pane, retires its redraw timer when detached and ignores detached results after asynchronous reads. The one-minute upload interval, profile delay, privacy checks, waits and errors on a live view are unchanged. Both probes passed. The focused usage tests passed 29 cases with localhost access, and 166 sidepanel safety cases passed. No frozen file, timeout, retry or runner setting changed.

The first implementation `1fc7a14e` introduced two regressions. The Home checklist VM runs renderHealth with its arguments and no pane binding. A component imports core in extension mode without a Chrome object present. The earlier 166-case check covered a draft that passed the pane in the argument. Switching it to module scope without rechecking that draft caused the first error. Eagerly accessing chrome.storage.session caused the second. The independent Vitest invocation ran after Node failed, which otherwise prevents Vitest from starting. Neither check was changed. Reverted to the exact production tree from `be49415e`.

The corrected version passes the originating Settings pane into renderHealth with the upload state. It retains the original session area when present, falling back to the existing late Chrome lookup when imported before the API is present. The restored tree was green before this step. Both independent delayed-work probes, the 10 component checks previously unable to load, and 166 Node panel cases including Home passed on this exact draft, as did types and lint.

### Panel storage

The AI pending list, test intakes and agent edit keys now use a typed list store. The edit keys still wait for session initialization. The helper and unit stores use the same per-intake, per-tab key, enumeration and removal logic. Their names, empty results and deletion rules are preserved. In particular the preview retains an empty list of completed actions and Chrome removes its key. Both discard empty unit forms. The older Chrome fallback still reads all keys only when getKeys is absent. The session lock, nonce and queue ordering remain. The intake age map stays separate. The existing declaration says numbers, while pruneAgentRecords actually writes ISO text and calls Date.parse on it. Neither the public type nor the data format changed.

All 45 ordered snapshots agreed byte for byte with the previous storage behavior in a two-version probe across preview, legacy Chrome and current Chrome. It covered a stale nonce, unrelated data, both empty cases, two tabs, similar and colon-containing intake IDs, writes, pruning and scoped clear. Also checked all 166 original Node panel cases and ran typecheck and lint. The intermediate formatted count drops from 1,564 to 1,474 lines in core.js.

### Resume plan resolution

After the panel changes passed the full gate, reapplied the typed resolution change described above. The source matches the proposal in `6e363ed2` byte for byte. The new integrated tree once again matched the original buildPlan and redaction outputs on 886 cases (181 each on three commercial carriers and the local page, 81 each on the two personal carriers) and all 12 separate receiver and scope comparisons. The earlier failed check remains recorded.

### Plan modules

The entry retains field planning, per-rule recovery, classification and the public exports. Four leaves in src/plan handle actions, indexed paths and typed values, rule-read evidence and redaction. Actions import the values helper. The existing evidence proxy and its fallback moved with their purpose. The TNI decision dated 2026-10-21 is next to the action policy, with a pointer in the entry. The five plan files measure 388, 87, 12, 51 and 62 code lines respectively. Added the four shared paths to RULE_FILES and the matching learning guide. All five carrier fingerprints changed as expected for a shared rule change. The usage entry kept all 30 named exports.

The same 886 full comparisons and 12 callback and scope scenarios agreed, including order, error output, evidence and redaction. Against the original builder, 21 paired median samples gave −0.80% Progressive, −2.09% GEICO, −2.56% AmWINS, −1.57% GEICO PA, −1.25% Progressive PA and −2.69% local. The longer generic-only measurement was +4.32%. The focused checks passed 137 Node and 10 Vitest cases.

### Proposed panel source loader

[Review and results](test_mapping_panel.md) include the [23-line insertion](panel-source.patch) and [625 unchanged cases](panel-source-cases.tsv). The proposal has only been applied in disposable copies. The original clone passed 2,981 tests. In the current clone all mapped cases passed but the separate intake-switch failure branch timed out, for 3,000 of 3,001 overall. The diagnostic reproduced a stop wait extending beyond the simulated five seconds. The repository still uses the original helper and hashes.

### Address vocabulary and comparisons

Parsing, street matching and verified-address checks now share the common street types and directions. Parsing still accepts additional types and treats possible place names separately. ZIP display and warnings use the same trimmed input once. The confirmation branches keep the original messages, order and unit protections.

A seeded comparison against the original checked all 11 public names and arities and deep-compared results for 6,000 generated inputs, including both street display modes, ambiguous cities, malformed ZIPs and verification verdicts. All matched. Over 21 alternating paired batches after five warmups, median parsing time changed +0.79%, merging −4.74% and street matching +1.48%. The two focused Node files passed all seven cases.

### Address modules

Family 37 keeps parsing and readGaraging at the original entry, with re-exports for the remaining functions. The shared street vocabulary warrants a separate leaf because parsing, comparison and carrier display all need different subsets. The dependency order is address.js (222 code lines) → address-merge.js (147, verification decisions) → address-parts.js (77, carrier ZIP, street and unit values) → address-words.js (64, vocabulary). The three new paths join the shared rules fingerprint and its documented list.

The same 6,000-case comparison passed on the split, with paired median changes of +0.35% for parsing, −1.54% for merging and +2.12% for street matching versus the original. The focused run passed 202 Node and three panel cases. All nine Progressive layouts matched baseline by filename, filled count, total and failed count on the preceding simplification, with and without renumbering.

The first address split, `51f4024f`, used a wildcard to expose the eight formatting helpers. The syntax coverage case at test/rules-fingerprint.test.mjs:138 correctly rejected ExportAllDeclaration. The separate remaining jobs and all browser jobs passed. Both Progressive modes matched all nine baseline layouts. Reverted the step and compared the tree to `3e237de2` outside this log. No change to the frozen syntax sample or tests.

### Explicit address exports

The corrected split names all eight re-exported carrier helpers and keeps the AddressRecord type available from the entry. The remaining moves and registry additions are byte-identical to the first draft. The entry now measures 231 code lines, the family 519. All 213 targeted Node tests passed including the frozen fingerprint, graph and unused-export checks. The 6,000-input comparison matched. Median changes versus the original were −10.68% for parseAddress, +3.73% for merging and −1.65% for street matching in the paired diagnostic during other browser work.

### Shared control-center formatting

The web and terminal views now use scripts/control-center/format.js for money, percentages, durations, relative times, clocks and step progress. The terminal keeps compact time units and the pending segment name. The web server allowlists the new JavaScript asset under the same origin, CSP and cache restrictions. No new package.

A fixed clock and four terminal dimensions produced 312 matching screens, states and key outcomes. Chromium matched all seven views at three widths, 1,851 elements in total. A synthetic runner and warehouse returned matching local API requests and 13 matching DOM captures for navigation, refresh, quote filters, escaped values, invalid files, lookup by PDF hash, confirmation and cancellation, progress and live console. The median navigation load in 23 alternating pairs after five warmups was 9.6 ms on the original and 9.8 ms with the formatter (+2.08%). The preceding explicit address split matched all nine baseline Progressive layouts in both modes.

The first shared formatter commit changed scripts/control-center.mjs, scripts/control-center/app.js, scripts/control-center/format.js and scripts/lib/control-center/tui-view.mjs. The frozen panel capture case at tests/replacement/panel/safety-04.test.js:2535 reported a capture status after the synthetic focus changed. Reverted the commit and checked the restoration against `27de76b5` outside the progress log. No feature or test change to work around this failure.

### Dock and inactive-window capture

A standalone reproduction in a disposable checkout at `3c9a0ed3` used the
same Chrome doubles and real five-second Dock fallback as the wired button.
After closing the popup fixture, a second panel correctly ignored the shortcut
in an inactive window. After 5.1 seconds the old fallback removed window 1
from the **second** browser. Its current-window query then rejected and the
existing fallback reported “Open a carrier page to capture its layout.”
This matches the failure at safety-04 line 2535 during `e5e7e5bd`. The
formatter touched no extension code. The original failure lacked a timer trace,
so this establishes a reproducible cause without proving the exact interleaving
of that run. Dock now keeps its initiating windows API across the delay. The
same probe observed one removal in the popup browser, zero in the second and
no inactive capture. The gesture, timeout, handoff guard, focus checks and API
error behavior are unchanged. All frozen files stayed intact.

### Offline AI evaluation

The CLI shares validation of the three case-file envelopes, execution and
scoring for note and name reviews, and measurement of each provider. It keeps
distinct prompts, thresholds, model selection, replay keys, usage bounds and
report shapes. Duplicate IDs are still rejected before indexing, including
invalid sparse input passed programmatically. Type checking now covers this
script. No live model requests were made.

Against the original production tree, 31 exports matched in names, arities
and constant values. The simplified version matched 500 synthetic paired
score, calibration and comparison reports and 75 case file validation shapes.
The median time for a batch of 500 was 11.33 ms vs 11.19 ms (21 alternating
pairs after four warmups). All 22 offline evaluator tests passed in isolation.

The repository's skill drift check resolves `npm run ai:eval` from
the Luna guide to this command. The guide now covers the two offline
evaluation suites (29 tests, all passed) and retains the separate explicit
permission requirement for live use. No drift acknowledgment or exemption
was added. The evaluator bytes match the independently measured draft.

After the split, the same 31 exports, 500 paired outputs and 75 validation
inputs still matched. The paired median was 11.34 ms vs 11.21 ms (+1.16%).
The original command keeps file and environment access, CLI parsing, explicit
live mode and the response cache. Its portable evaluation code lives under
`src/ai/evaluation/` so the command still runs when copied with just `src`.
Page requests, normalized results, page scoring, provider comparison and
claims/name reviews have separate modules. Their imports do not reach the CLI.

The evaluator boundary adds 48 lines and 175 tokens to the simplified
version. With all five modules counted it totals 1,119 lines, unchanged from
the original, and 8,165 tokens, down 445. Its largest file has 329 lines.

### Personal-auto reader

Shared row lookups, vehicle answers and lienholder handling preserve field
names and warning order. A deterministic comparison used both committed PDF
versions and varied names, license data, contradictory and missing answers.
All 1,058 reads matched, inputs stayed unchanged and both public splitters
matched on the edge-case set. On 21 alternating measured pairs after four
warmups, median time per read fell from 49.33 to 44.83 microseconds.
All 14 focused tests passed.

All 11 browser jobs passed for `492d6e34`. Both Progressive fixture runs
matched all nine original layouts (670 of 895 filled, 21 failed fields in
each original and current run). In the split, the public reader assembles
the applicant and policy. Separate modules handle form access, driver rows
and discounts, and vehicle rows and liens. The same 1,058 comparisons passed
with median 45.84 vs 50.06 microseconds. The TNI middle initial decision
stays with the driver reader and is referenced at the original entry point.

The split also passed all 11 browser jobs. Both Progressive runs still
matched each original layout. Counting every module, the personal-auto
reader now has 563 lines versus 560. Its largest part has 242 lines.

### Control center presentation

The web and terminal versions now share tab labels, amount, elapsed time and
percentage formatting, and the rules for reporting step progress. Web digit
shortcuts follow the ordered view registry. The terminal keeps its existing
five-tab order and compact time labels. The HTTP handler serves the added
`/format.js` through the existing asset allowlist.

Before committing, the original and the draft matched on 312 synthetic
terminal screens and keypress outcomes across four window sizes. A local
browser comparison checked 13 steps including navigation, PDF hashing,
escaping, filter changes, action confirmation and cancellation. It matched
DOM output and API requests. No uploaded customer data or real actions were
used. The previous inactive-window failure was isolated to the Dock timer
as recorded above.

The shared presentation step removed 57 lines and 398 tokens after
counting the new formatter and route. The terminal split keeps screen
state, keyboard handling and the public exports in `tui-view.mjs`. Shared
drawing primitives and table layout now support five view modules. The
split matched all 312 screen and keyboard comparisons. The original
presentation annotations moved with their uses (104 occurrences of
`any` across both presentation trees before and after, none added).

### Control center report dependencies

`daily.mjs` still exports its thresholds and alerts and keeps the dated
maintainer decision. Alert calculation is now a separate module so the
control center need not load coverage and layout analysis for each start.
The daily review, control center and live dashboard share the same receipt
time fallback. Agent and recording review instructions identify the new
source of untrusted alert data. No definition of a test session, threshold,
displayed message or escaping policy changed.

Loading carrier indexes only on the first quote made that request take
52.1 ms rather than 18.3 ms in an isolated browser comparison. That draft
was rejected. With a warehouse, readers now load alongside analytics.
The combined web draft matched the original quote JSON for synthetic data.
Medians over 13 alternating pairs in milliseconds were 200.75 → 214.55
for startup, 225.44 → 236.83 for first paint with data, 18.0 → 17.9 for
first lookup and 15.17 → 14.77 for warm lookups. Without a warehouse,
startup took 114.83 vs 123.47 ms. No client warehouse or live endpoint
was used.

### Web control center

`app.js` handles page wiring. Its tab renderers now depend on snapshot
access, display helpers and navigation state. The server enumerates the
static assets and serves the page code together using the existing
Rolldown dependency when installed. With no development packages the
browser can request native modules individually. All source modules and
server changes count. The server reads each source on the next request
so a local edit invalidates the in-memory bundle. No new dependency,
prebuilt output, suppressed error or external request was introduced.

Loading all modules individually in the normal development checkout took
12.5 ms vs 8.2 ms originally, so this was rejected for the normal path.
Chromium on the working tree took 8.2 ms vs 8.0 ms in the paired warm
comparison. Seven tabs across three widths matched all 1,851 measured
elements and styles with no request or page errors. A combined draft had
a stale copy of the earlier terminal renderer. Replacing it in the scratch
checkout with the tested terminal code restored the action display and
all 32 report, control center and characterization checks passed there.

### Settings controls

Text inputs and checkboxes use the same listener setup and cleanup for
native change events. The listener reads the typed property on the element.
The checked state still updates in the layout effect and text stays in the
input until committed. The three assistant options reuse the Filling switch
row, including the automatic-pick row's visibility, disabled state and
specific callback. The 16 component and visual cases and 201 panel,
consistency and guide checks passed before the change was committed.
No original source-check expression, loader or test has changed.

After splitting, Settings keeps the existing switch calls, password field
and recording visibility checks. `settings-inputs.jsx` owns the native
inputs and `recording-line.jsx` owns the recording footer and its mount.
Both old component and mounting imports still work. The same 16 component
and visual cases and 201 structural and behavior cases passed before commit.

### Panel loader review on the Settings revision

In a disposable clone at `8d7f8443` the only change was the [proposed loader](panel-source.patch).
Its zero-context diff matched the saved bytes. The resulting helper matched SHA-256
`b6ddc0a623b7eae456b8ba81eb2b2c47ebd68bf911f2aa22bffcdd27626adb65`.
The second Node reporter recorded the same 625 distinct paths, locations, titles
and pass results as in the [original and first current copies](test_mapping_panel.md).
All 2,032 Node, 946 Vitest and 23 characterization cases passed before typecheck
and lint also passed. The earlier timing failure remains recorded. No branch
helper or intake-switch test was edited for this comparison.

### GEICO fixture builder

Shared tag parsing, whole-token matching, radio state and escaping in the
builder. Kept the two ordered learning passes and separated reading, preparing
forms, recovering captured views and rendering the document. Typechecking
now covers the builder. No mock or saved fixture changed.

Compared with `0f826521` using a synthetic reconstruction from the public
fixture and five synthetic capture files. Both runs refused the same vehicle
and premium collisions. A clean build produced identical 620,459 bytes,
reports, maps, findings and six exported names, including function arities.
Eleven measured alternating pairs after three warmups took 193.22 ms median
original and 170.27 ms revised. The 24 targeted tests passed.

In Chromium, the CLI's `--check` printed the same ten comparisons, four matches
and six differences. The synthetic pages lack portions of their raw originals,
so the comparison is against the original command's output and status 1.
No private capture or live carrier was used. The first temporary invocation
used a symlinked path that bypassed the CLI's entry guard. Canonical paths
were used for both sides of the reported comparison.

The maintainer then approved this exact insertion and its hash audit. Applied
the 23 lines without deletions to `test/panel-source.mjs`. The loader still
produced the same 21 paths and joined contents before the first panel split.
The freeze check verifies the original manifest entry, compares the actual diff
with the reviewed patch, checks the new hash and pins the patch, mapping and
625-case inventory to `4aea3557`. No test case or assertion changed.

The split keeps CLI dispatch, paths and six public exports in
`scripts/geico-fixture.mjs`. Its private modules separate HTML parsing,
field lookup, page descriptions, secret discovery and privacy checks,
scrubbing, view synthesis, build sequencing and the Chromium comparison.
The largest module is 379 lines. The nine files total 1,474, up 54 from
the original after imports and exports. The same synthetic comparison
passed, including both CLI outputs, with 193.36 ms original and 171.66 ms
split median. The 25 targeted checks passed.

### Extension browser harness

Consolidated screenshot pairs, dock readiness, retained-answer selectors
and event log decoding. Kept both wait deadlines, the settings branches
and the priority of the failure messages. Typecheck now covers the script.
The counted declaration file describes fields used only by browser probes.
Updated the review skill to describe the local log and request checks.
The existing host guards and their source checks remain intact.

The 38 focused host, configuration, consistency and skill tests passed.
Before consolidating the final four radio and five driver selectors, local
Chromium with replay passed the TNI-defaults scenario on the cleanup draft
and the personal-defaults scenario on the split draft. Both reported zero
errors and no external requests. The post-commit browser jobs exercise
the shared selectors on the committed revision.

The tracked-file test rejected `scripts/extension-e2e.d.ts` at `169c395a`.
The focused preflight had run before Git knew the new file existed.
The interrupted browser process no longer existed on resume. Only the three
browser checks with recorded success are counted for this rejected change.
The outstanding Vitest, characterization, type and lint jobs passed, as did
the separate drift check. Restored the complete tree from `81dab23c`
apart from this audit log. The next attempt uses JavaScript with JSDoc
and checks the Git index before committing new files.

The restoration passed all 11 browser jobs. Both Progressive runs matched
the nine layout rows of `8d7f8443`, including each failed-field count.
The revised harness keeps its page-specific JSDoc local to JavaScript.
It reuses the edit acknowledgement wait, step snapshots, fill button locator,
radio and driver selectors, screenshots and usage reader. The same VIN and
marital-status assertions run after the respective edits. It retains the
offline browser and request checks, timeouts and failure messages.
The staged preflight passed all 39 tests, typecheck and lint.

The extension command keeps the offline launch, interception, error monitoring,
initial settings, shutdown and outcome reporting. Nine modules own page setup,
recording, filling, retained answers, reports, popup handoff, event checks,
shared waits and screenshots. Each is at most 230 lines. The command is
236 lines and the total is 1,269 versus 1,157 at baseline. The maintainer's
2026-11-09 channel decision remains with setup and is referenced at the call.
The indexed preflight including the host and tracked source checks passed.

### Panel state and frame readiness

Panel initialization and intake loading now call the same `firstUnits`
function. Its old export still works. State-only consumers import the state
owner directly. The frame module owns the ready and stuck document sets,
both deadlines, and late arrivals. The original static panel graph had one
mutually dependent group of 19 files. It is down to 16.

A disposable draft moved the recording subscription too. The recording
test reads the subscription directly in `core.js` and failed. Keeping the
subscription with the other initialization hooks restored the recorded
start, end and fill-kind checks. The final staged preflight passed 668 Node
cases, five state and quote ownership cases, typecheck and lint.

### Recorder attachment

`usage/watch.js` identifies pages, injects the recorder and pauses or
resumes it. The original exports remain in `usage.js`, which keeps the
flush hook and routes incoming messages. Direct readers of the page name
no longer import the event handler. The mutual dependency group fell
from 16 to 13 modules. A discarded draft moved the choice of frame IDs
inside the inject helper. A frozen safety check requires the explicit
choice at the call. The committed version retains that original call,
its frame-disappearance retry and its separate timeout fallback.
All 668 staged Node checks, typecheck and lint passed.

### Kit calls

Isolated the carrier world choice, kit build checks, injection and the
guarded call in `fill/kit.js`. Recording and core use this boundary
directly. Both names remain exported from `fill.js`. Kept frame targeting,
retry conditions, the Stop race, deadline values and missing-result
handling. Replaced two loose JSDoc type arguments with `unknown`. Only
the optional run ID is read from the second argument. The staged
preflight passed 668 cases, including dropped frames and unresponsive
Stop, and typecheck and lint.

The frozen guarded-edits case for the failed answer during an intake
switch exceeded 5 seconds at safety-06.test.js:847. Both fixture jobs
matched the reference on all nine layouts. No test or timeout changed.
Restored the previous tree outside this log and retained the failure.
The timing probe below is separate from the failed run and cannot
attribute the timeout to a particular operation.

### Independent intake hashes

Compute both SHA-256 digests concurrently. The PDF bytes, sorted field-name
string, 16-character version, response shape, locations, storage order and
Stop deadlines are unchanged. Each individual digest failure reached the
caller in an isolated rejection check. The inputs are the already-read
PDF and form fields. The panel does not mutate either during hashing.

In a separate Node process, paired old and proposed summaries with the same
concurrent location read as the loader. Used six warmups, then 121 pairs
per checked-in synthetic fixture, alternating which implementation ran
first. Deep comparisons matched all 363 summary and location pairs. The
last columns count event-loop turns using a recurring setImmediate. These
are scheduling observations, not a guaranteed bound on a real PDF read.

| Fixture | Median ms before | After | Maximum turns before | After |
|---|---:|---:|---:|---:|
| Multi-vehicle | 3.908 | 3.725 | 5 | 1 |
| October | 1.942 | 1.932 | 25 | 1 |
| Sample | 2.867 | 2.828 | 13 | 1 |

The branch preflight passed 72 tests, typecheck and lint. No test,
timer, configuration or retry changed.

### Share frame recovery at the page-kit boundary

Both the build check and the page operation used to catch a vanished
frame, read the eligible frames and repeat the call. The shared helper
only retries a missing frame from a list discovered by the panel, exactly
once. A target supplied by the caller stays fixed. The 4-second build
check, top-frame fallback, separate reinjection for a replaced document
and active run's 3-second Stop deadline remain separate. Original public
imports through fill.js still work.

The 668 focused checks passed. Typecheck and lint passed again after
typing the retry callback to preserve its result. In a separate combined
draft with the independent hashes and core split, 651 focused Node and
764 panel cases passed. The checks for this commit run on its own tree.

### Panel storage and recovery

The core entry now handles initialization and fill holds. It retains all
existing imports for callers via explicit re-exports. Seven modules own
session and local storage, migration and error reporting, the quote
journal, completed fill reports, pending AI decisions, snapshot identity
and reconciliation of rejected answers. Quote ownership and defaults
now depend directly on their state and storage or error handlers.

The original migration failure path still logs only the version when
known and the error name. The rejection result explicitly has no failed
version, so the unchecked wildcard cast can go. A sorted comparison of
moved implementation lines found no other executable changes outside
imports and exports. The storage queue and session identity checks stay
together. The entry is 128 formatted code lines, storage is the largest
part at 385. All 410 original named exports across 43 panel JS modules
were present, 668 focused tests passed and typecheck and lint passed.
The panel's mutually dependent group has 12 members, down from 13.

### Intake persistence and reporting

Edits, fills and AI settings now import the save or logging functions
they use directly. None of those functions imports the PDF loader. The
retained-work hold and day-old comparison stay with the write, and the
profile timer remains a live binding. The profile reads switches from
the same DOM helper extracted from core, including its original JSDoc
annotation. The helper serves many control types. A draft narrowing it
to HTMLElement failed 30 DOM type checks and was discarded.

Anonymous view IDs and problem context now share coordinator/views.js.
The original named exports remain at their previous paths. Compared all
460 names in 50 pre-existing panel JS files. The preflight passed 674
tests, typecheck and lint. Splitting the controls at the same boundary
keeps the new profile module out of the existing dependency cycle.

### Keep report writes independent of panel rendering

Storage, eviction and the restored-tab registry now live in
core/report-store.js. Rebuilding a report from live page data still
belongs to core/completion.js, which also re-exports both write
operations. Fill and coordinator import only the store. Callers of
lower-level helpers now import them directly so loading a helper
does not also import restoration through the core entry point.
All 472 previously exported names in 54 panel JS files remained
available. The 668 focused checks, typecheck and lint passed.
The PDF workflow still connects the two sides of the dependency graph.

### PDF session, sheet and quote reset

Keep the file confirmation and reset flows in pdf-view.js. The PDF
session owns caching, opening in a separate tab, and discarding the
previous PDF.js document when replacing or forgetting bytes. The sheet
owns drawing, navigation, zoom, focus and details. Client messages can
be shown without importing a reset. usage/steps.js processes recorder
step changes independently of the viewer, in the same listener order.

The zoom decision of 2026-10-23 stays verbatim on the public exports
in its original file, referenced from the values in the sheet. The
draft that moved the comment tripped the project note check. The
retained version passed the note check, 668 focused cases, typecheck
and lint. All 476 names at 55 panel JS paths remained available. The
remaining mutually dependent group fell from 12 to seven modules.

The frozen agent-defaults failure test waits for the public pdf-view
keepPdf function to be called. Importing the session implementation
directly bypassed its interception even though the export remained.
The draft above was reverted. The split's focused panel runs missed
the defaults case in tests/replacement/logic. A separate diagnostic
copy routing through the public PDF module passed all 51 targeted
tests covering agent defaults and quote reset. No test was edited.

### Approved stylesheet test reader

The maintainer approved [the exact loader patch](panel-styles.patch)
and its [16-case mapping](test_mapping_styles.md). Applied the reviewed
bytes without editing the proposal. No cases or assertions were retired.
The staged zero-context diff against bd662fce matches the reviewed patch.
The audit verifies the five unchanged original inputs against 98ca1566,
the safety file against its approved retirement commit and hash, and all
seven final paths against both the patch and their hashes. All earlier
manifests remain intact. The 620 staged Node checks, typecheck and lint
passed. This commit changes no production source.

### Restore the public save call while separating PDF responsibilities

The intake loader calls keepPdf through pdf-view.js. For New quote the
loader registers its restart callback through the new onQuoteReload
export. This removes the reverse import. The two assignments of a
nonempty state.intake are in intake.js for a new PDF and sidepanel.js for
a stored session. Both evaluate the registration before assigning it.
The callback runs only on restarting an existing quote, at the same
point after the persistent hold is released. The signed-off zoom and
restart decisions remain at the public entry.

The revised split preserves 476 existing names at 55 panel JS paths.
The 668 Node checks and 51 Vitest defaults and reset cases passed on the
branch before committing, as did typecheck, lint and the dated-notes
check. A separate draft also passed 651 Node and 795 Vitest cases.
The panel graph has one seven-module cycle. Intake and PDF reset are
outside that cycle.

### Settle text edits without loading recorder handlers

Only usage/edits.js owns the pending change, its 4-second timer and the
rules for matching a field to the same session, form, page and agent.
Beginning and extending an edit now arm the same timer at one site.
Non-text edits still log immediately. The beforeLog registration is
still done when usage.js loads. Fill, record and developer recording
can flush without importing the incoming-message handler. The pending
payload now uses RecorderChange and the field event and session types.

The 668 focused Node cases passed along with typecheck and lint.
All 497 names at 59 existing panel JS paths remained available.
The panel's mutual dependency group dropped from seven modules to six.

### Panel styles by component

Grouped identical hover, selected-tab, answer-tag and select rules and
shared the common declarations for check, details and default controls.
Split the resulting stylesheet in cascade order. The existing CSS URL
imports 21 local files covering tokens, base controls, the header, client
tools, steps, carrier board, home, notices, checks, detail fields, page
tools, rows, answer sources, assistant, settings, defaults, access, PDF,
summary, dock and responsive rules. Vite still bundles these for release.

The preflight passed 634 Node cases, typecheck, lint and the dated-note
check. A PostCSS comparison expanded selector lists and found identical
per-property values and importance for all 782 selector contexts including
media queries. Chromium compared all computed properties on 54 elements
in five states at seven widths from 320 to 1024px, including reduced
motion at 380px. All 1,890 snapshots matched. This probe exercised the
changed controls. It is separate from the packaged workflow checks.

The 4,247-line sheet becomes 4,235 lines including the entry imports,
with no part over 381 code lines.

### Panel startup and controls

The panel entry restores the quote, installs the crash reporter and
starts the panel. panel/wire.js connects events and views. Opening a
review row and showing the review list now share the routine that
closes open needs and hides All answers. Opening a need keeps that row
expanded. Listener order, the initial migration and bindings for the
keyboard, window, tabs, settings and recording are unchanged.
The original entry measured 507 lines. The entry now measures 93 and
wiring 408. The staged preflight passed 698 Node checks, typecheck, lint
and the dated-notes check.

### Client record navigation, fields and units

The record module supplies navigation with the screen, section, step, scrolling, AI settings, and answer callbacks. Navigation imports none of the callers. Unit selection uses the same ordered lists of label fields, one formatter and the original empty-label fallback. The field control reads the options once and imports the same state map directly. All 502 existing exports across 61 panel JS files were present in the draft. The preflight passed 668 Node cases, types and lint. This change does not eliminate the existing six-file import cycle. The new files sit outside it.

### Settings display independent of panel actions

The usage and AI controls share one effective settings reader and the setup cards. Display code depends on the issue card model, not the quote coordinator or the assistant. Only connection to the settings pane supplies the DOM element, keeping tokens out of state and the disconnected-pane guards in place. Server edits share the save, upload and refresh sequence. The three logged switches share persistence and still redraw immediately for auto-advance. The exported wireUsage entry binds the pane to the handlers. The cyclic group falls from six files to five. Focused checks in a disposable copy passed 651 Node and 795 Vitest cases.

### Approved panel part reader

The maintainer approved the [six-case mapping](test_mapping_parts.md) and [exact patch](panel-parts.patch). The safety test retains the previously approved style patch, checked at de0948ef, followed by this patch against the working copy. Every intermediate hash remains pinned. The four other test files start at original bytes. All six files match the reviewed disposable checkout byte for byte. No behavior cases, expectations or mocks changed. The preflight passed 698 Node cases plus typecheck and lint.

### Assistant reviews, page decisions and evidence

The new assistant modules own intake reviews, the post-fill guardian, application safeguards, suggestion cards, pending marks and redacted events. Usage and dock code read pending status directly. The entry retains the product-specific NTL decisions and the existing AI-07 note. Repeated warning objects now reuse the same question and message. All 513 previously exported names in 66 panel files remain available. The isolated preflight passed 651 Node and 795 Vitest cases. A draft wrapping applyAi failed seven frame tests because the source reader requires a top-level declaration. The committed design keeps it at module scope. Its follow-up calls and the cards are temporarily in the same import cycle as the remaining panel controllers.

### Remove the record and PDF sheet import cycle

The record navigation actions open the details and PDF sheets using the same render callback as keyboard navigation. Drawing, zoom and pan depend on the PDF session and panel state alone. The existing sheet API restores focus on close and re-exports the same controls. All 526 existing panel JS exports are preserved and record.js adds the two opening actions. The isolated draft passed 651 Node and 795 Vitest cases. Both PDF modules are outside the remaining import cycle.

### Extract independent quote workflow modules

Tab sessions, option resolution, stored reports, premium evidence, post-edit changes, quote state, stop conditions, board labels, Continue decisions and audio cues have focused owners. Callers now import these capabilities or existing announcement, view and issue helpers directly. The build still stamps both rule fingerprints in coordinator.js. The dated Continue and chime decisions are documented there and retained verbatim with the implementation. The ten extracted modules are outside the cyclic group. All 534 panel JS exports remain available. Preflight passed 698 Node cases, types and lint, with 795 Vitest cases in the separate copy. The two initial tab state objects stay separate because the frozen test at sidepanel-safety.test.mjs lines 981–983 requires the full initializer at both sites.

### Quote workflow composition

The coordinator retains both timeout deletion sites, automatic fill execution, stop-before-reset, build fingerprints and existing exports. The dock, visible steps, progress, evidence, site status, layout scheduling, follow-up queue and result handling now receive their callbacks explicitly. All 43 top-level function declarations from the preceding coordinator have identical syntax trees after relocation, ignoring source locations. The separate checks passed 651 Node and 795 Vitest tests and preserved 561 panel exports. The remaining import cycle is confined to the entry modules and assistant application and cards. The full original carrier note now lives with the site status logic.

### Manual fill composition

The fill entry retains unconditional recorder injection, timeout accounting and held-page checks. Active-unit matching, document routing, transitions, field reconciliation, focus, row updates, guarded manual choices, report rendering, actions and developer captures have separate modules. Both the omitted-driver decisions and the Florida Continue decision remain with unit matching. Compared all 53 previously top-level function bodies as syntax trees, with no differences. The draft preserved 569 panel JS exports, passed 651 focused Node cases and 795 Vitest cases. The six remaining cyclic imports still need decoupling.

### Remaining test readers under review

The [panel composition mapping](test_mapping_wiring.md) and [recorder and trace mapping](test_mapping_injected.md) are proposals only. The exact diffs are ordered because two readers are shared. No test, mock or production file changes in this checkpoint.

A separate checkout with both proposed changes and the module drafts measured 612 tracked production files, 90,039 lines and 662,816 tokens. Its largest file was 497 lines. The static JS, JSX and CSS dependency scan found no cycle. The single computed import from the verification doctor goes to scripts/lib/package.mjs, which has no return path. All 1,612 baseline named exports were present, including 121 behind star exports checked at runtime. Original route literals, flags, environment keys, manifest, managed schema and package scripts were retained. The rule fingerprint file list now covers the additional modules. These draft results do not count as a completed Phase 4 or as a reduction.

### Preflight of the separate draft

Used the checked-in synthetic sample PDF and 20 synthetic quote sessions in two local copies. The original and draft benchmark CLI runs saved identical 60-row results, excluding the generated timestamp. The fixed-date normalized record, the full set of carrier plans and the benchmark result also matched. Median time per operation across 21 paired runs changed by +0.2% for normalization, −0.8% for plan generation and +0.3% for replay. On an 80-input synthetic page the recorder poll changed by +0.97% and reinjection by −0.29%, with identical messages. These results describe the separate combined draft and will need checking against the resulting branch once the proposed edits are approved.

The approved panel parts patch is still the final applied test change. A disposable index verified the proposed layers, including the old hashes, exact patch contents and new hashes in sequence. The mock would add one formatted line and eight tokens in the raw measurement, excluded with the other five frozen mocks in the same way on both sides.

### Protect dependencies of split modules

A fresh reviewer inspected the full branch diff and both pending drafts, including 400 matching synthetic carrier plans, and identified gaps in the old entry-only checks. Added two tests without changing any existing case. The first enforces the same three commercial product imports across both entries and the complete plan and usage subtrees. The second follows server imports and re-exports from index.mjs through the files installed at their Docker runtime paths. Both tests passed on original production at `0f826521`, the current branch and the separate draft. In a disposable copy the first caught an additional commercial re-export under plan and the second caught an omitted service/schema.mjs COPY. Their own SHA-256 manifest is now pinned.

The review also identified packaging provenance for the proposed builder and Windows separators in the pending timeout reader. The former belongs with the build change. The proposed test bytes have not been altered.

### Cross-platform review supplement

The [one-line Windows path proposal](windows-reader.patch) follows the two proposed reader patches and remains unapplied. It maps only the timeout ownership assertion in test/sidepanel-safety.test.mjs to itself. Normalize the directory separator returned by the recursive directory scan before comparing the same two exact owners. This keeps additional sites and missing sites visible. The 166 safety cases passed with this edit in the original production copy, current production copy and split draft. The split draft also passed all 166 with Windows separators simulated in the scan. Native Windows was not run.

The draft packaging fix includes the proposed injection builder and other build inputs in dirty-tree detection. Ten individual file changes in a temporary Git repository produced the dirty marker. An unrelated notes file left the stamp clean. No production change was applied to the active branch for these proposals.

### Phase 3 checkpoint at b6d754a5

The [per-file comparison and new module map](evidence/phase3-checkpoint.tsv) gives separate columns for the recorded baseline, tracked branch and an isolated proposal. A zero on an absent path gives no credit for moving code. Both measurements used the original formatter and token counter with the six mock scripts removed at both ends. The tracked branch retains all 269 original paths and adds 328. Including the pre-existing untracked local verification script adds 149 lines and 1,259 tokens to the branch total as in the table above.

| Measured tree | Tracked files | Code | Tokens | Above 500 | Largest |
|---|---:|---:|---:|---:|---:|
| Original | 269 | 89,056 | 655,098 | 43 | 4,278 |
| b6d754a5 | 597 | 89,785 | 661,818 | 2 | 873 |
| Separate proposal, pending approval | 612 | 90,040 | 662,836 | 0 | 497 |

The branch grew by 729 lines and 6,720 tokens. The scripts and server shrank by 538 and 90 lines. Panel and src grew by 459 and 898. Neither tree meets the requested reduction. This checkpoint makes no claim about a minimum achievable size.

The branch still has a mutually dependent group in the panel. The separate proposal composes the record, assistant and fill actions at startup. It builds the recorder and trace from small modules, leaving the same classic scripts at the injection paths. Its 2,138 resolved relative imports, re-exports and CSS references contained no cycles. The one computed import from the tracked doctor resolves to the package helper, which does not import the doctor.

#### Integration checks in the separate copy

The [panel proposal](test_mapping_wiring.md), [injection proposal](test_mapping_injected.md) and Windows path line were applied in order in a temporary checkout only. The frozen checks accepted the intermediate and final byte hashes. The SHA-256 of the zero-context full-index diff for the injection and Windows edits together, including the builder, is `c032bb5fb51d1640aba2e9802ae50a9a19b3536ae76e8cc8fcb4483c2ac62f36`. The Windows patch itself hashes to `e34a77987268fd6e7a0d3f75ce295ca9dbb91f9f9baed5cd5101ef8d3d13a503`.

The split code passed the local GEICO exercise with all 100 expected answers, keeping the protected edits. The first combined check identified a maintainer note moved to fill/dispatch.js and two instructions referring to the package command. The draft now also records the decision in fill.js and describes the unpacked build and dirty stamp in the two guides. The final draft passed 2,032 Node cases, 948 Vitest cases, 23 characterization cases, hashes, typecheck, lint and skill drift. No test was skipped. These results do not replace verification after each branch commit.

#### Branch checks before integration

Resolved the 1,612 baseline export records through imports, aliases, star exports and panel controller return values. All were located. Parameter syntax including defaults matched after ignoring source positions and formatting. The initializer for testIntakes changed from a storage choice to localRecord. Both paths expose get and set and use the same storage key and empty list. Among 998 runtime snapshot entries the sole changed value was RULE_FILES, the approved expansion of the fingerprint inputs. The 97 CLI flag literals, 25 environment keys, 11 distinct route literals, managed schema, manifest, bin and npm scripts matched. This checks literal sets and signatures. It cannot prove every invocation behaves identically.

Compared with original production at 0f826521, all 60 synthetic replay rows matched, including the full carrier plan and fixed-date intake checks. Over 21 paired timing samples, branch median changes were +2.0% for normalization, −0.2% for plans and −0.5% for replay. Native Windows and live carrier traffic were not exercised.

An initial zero-context diff scan and JS syntax tree comparison covered the tracked production paths, including inline HTML scripts. The baseline counter, formatter config, package manifest and lockfile are unchanged. No added ignore directives appeared. Catch clauses fell from 353 to 342 and promise handlers from 107 to 105. The record-read proxy already existed in src/plan.js. Two changed same-line statement pairs in the answer-key sheet also existed in the original with D instead of decisions. Existing any annotations in the moved control center snapshot, quote state and cargo helper were compared with the originals. The final rule-by-rule review remains outstanding.

### Approved panel wiring readers

The maintainer approved the three proposed patches after the checkpoint at 4a874cbb. Applied [panel wiring](panel-wiring.patch) first. The four file hashes match the reviewed copy exactly. The check retains the earlier styles and parts hashes at their respective commits and compares the new exact diff to the approved patch. The [ten cases](test_mapping_wiring.md) retain their expectations. The Windows line is scheduled with the injection readers, after both changes to the shared file.

### Remove the last panel import cycle

The coordinator constructs the client editor, assistant reviews, guarded application, page assistance and manual fill once. Each controller receives callbacks for actions owned by the others. These callbacks run on edits and page events. Entry modules still expose the same actions. The 134 panel JS and JSX files have no remaining import cycle. All 587 pre-change export names across 101 panel JS paths were present, with five additions at the coordinator. All 28 top-level function declarations from the five affected entries matched their prior syntax trees. The 18 boundary and source checks, dated decision scan, typecheck and lint passed in the staged tree.

### Approved injection readers and Windows path normalization

Applied [the approved injection patch](injected-readers.patch) followed by the [one-line separator fix](windows-reader.patch). Their combined diff and all nine file hashes match the independent checkout. This covers six Node readers, the replacement helper, the GEICO mock loader and the counted builder. The checker verifies the old hashes at ca3c47c5 and pins both the complete diff and new bytes. Neither expected answers nor fixture data changed. Only the loader changed in GEICO. Its excluded row is now 1,988 lines and 16,593 tokens compared with 1,987 and 16,585 at baseline. The fixed counter and six excluded paths are unchanged.

### Share command-line value checks

Eight commands use the same first-occurrence lookup and reject a missing value at the point the flag is read. Five also share positional usage paths and the server-data default. Ledger and warehouse retain their distinct error hints. The proposal CLI keeps its own numeric, threshold, provider and unknown-flag validation. The more permissive commands and repeated-option lists still have their own semantics. Compared exit code, stdout and stderr byte-for-byte against 0f826521 for 45 isolated invocations across the eight scripts. These covered absent and duplicate values, another flag as the next argument, invalid dates, missing paths, thresholds and command-specific error priority. No remote operation or user data was needed.

### Separate recording, observation and packaging

The recorder now uses control targeting, field snapshots and page signals from distinct modules. Trace delegates interaction and mutation observation and shares timing, viewport and password checks. Both build into classic scripts at their existing URLs using the same installed builder as the page kit. The kit and recorder share shadow-root resolution and text normalization. Preview, replay and the extension package consume the same builder. The build stamp accounts for changed build scripts, and the two local packaging references reflect the unpacked and dirty build behavior. All 19 paths match the previously checked isolated combination. The 18 source and boundary checks and 132 package, recording, recorder and trace checks passed along with typecheck and lint before commit.

## Phase 4

The final production commit passed 3,003 tests, the frozen checks, types,
lint, guidance drift, packaging and all 11 browser jobs. Two measurements
produced identical CSV bytes. The tracked result is 89,989 code lines and
662,070 tokens, plus 149 lines and 1,259 tokens locally from the existing
untracked doctor. No measured production file exceeds 497 code lines.
The full graph has no cycles. Neither reduction target was reached.

The [independent review and rule audit](final/audit.md) includes follow-up
checks on the three panel returns and all three Store scripts and their
separate maps. The [interface comparison](final/public.tsv) follows all
1,612 original entries. The [benchmarks](final/report.md#timings) include
both the sample replay and recorder hot paths.

## Earlier goal

One row per refactor commit: the full check (`refactor_audit/check.sh`) and the measure
(`node scripts/refactor-audit/measure.mjs`), against the baseline. Targets: code lines ≤ 47,331
(50% of 94,662) and tokens ≤ 419,209 (60% of 698,681).

| Commit | Change | Check | Code lines | vs baseline | Tokens | vs baseline |
|---|---|---|---|---|---|---|
| 80fec6bb | Baseline: audit tooling and characterization tests (no production change) | red: `test/typecheck-config.test.mjs` (new JS outside both tsconfigs) | 94,660 | — | 698,658 | — |
| (this commit) | Audit scripts to `scripts/refactor-audit/`, characterization tests to `test/characterization/` (type fixes only), control-center recording made machine-independent; baseline re-recorded | green | 94,662 | baseline | 698,681 | baseline |
