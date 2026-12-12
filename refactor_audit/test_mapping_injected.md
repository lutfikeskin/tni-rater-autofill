# Reading recorder and trace scripts after a module split

The [exact proposed patch](injected-readers.patch) starts after the separate [panel wiring proposal](panel-wiring.patch). The two proposals share two test files. The wiring proposal changes their later lines. Only two Git blob identifiers differ if the injection change is considered independently. No case is removed. Six Node readers, the Vitest file loader and one mock change the source of their input. No assertion, timeout, route, injected path, fixture or mock response changes.

The added build helper in scripts/lib/injected.mjs is counted production code. It uses the same installed Rolldown and the same unminified, single classic script format as the existing page kit. It disables tree shaking. All implementation modules are counted. The extension still injects field-key.js, recorder.js and, for a recording, trace.js in order after any carrier adapter.

| Original reader | Proposed behavior for every case using it |
|---|---|
| test/geico-pa-adapter.test.mjs | Feed the built recorder to the same isolated world after the same adapter and field key. |
| test/progressive-pa-adapter.test.mjs | Feed the built recorder to the same isolated world after the same adapter and field key. |
| test/pagekit.test.mjs | Read the built recorder for the recorder harness, keeping kit and adapter loading intact. |
| test/recorder.test.mjs | Execute the same built recorder for the initial installation and every reinjection. |
| test/sidepanel-safety.test.mjs | Use that recorder in the existing real AmWINS event test for dates, text and choices. |
| test/trace.test.mjs | Run both built scripts, including reinjection. Scan the entire built trace for forbidden actions. Keep raw version and wait-list checks against the entries. |
| tests/replacement/content/injected.js | Continue to obtain files and order from the real panel. Read built code only at the two exact script paths. Keep raw reads for everything else. The five content suites and the safety-09 helper keep their tests unchanged. |
| scripts/geico-mock.mjs | Import the builder and read the built recorder once. Both isolated worlds use it exactly as before. The fixture, decisions, expectations and click guards stay unchanged. |

## Evidence before approval

In isolated copies of `0f826521` (original production) and `f042f75a`, 738 Node and 166 Vitest cases passed per copy with matching case names, zero skipped, typecheck and lint clean. Each local GEICO browser run reported all 100 answers as expected and retained the protected edits. The helper was the only added production source for these checks. No carrier or recorder implementation was changed in these two runs.

```sh
node --test --test-reporter=tap test/{geico-pa-adapter,progressive-pa-adapter,recorder,trace,pagekit,sidepanel-safety,recording}.test.mjs
node_modules/.bin/vitest run tests/replacement/content tests/replacement/panel/safety-09.test.js
npm run typecheck
npm run lint
npm run mock:geico
```

The same 904 cases also passed on a separate split implementation. Returning no fields in the new snapshot module failed the coalesced text case in both runners. Inserting a click into the new interaction observer failed the read-only checks in both. The preview and replay servers both delivered byte-identical scripts to the builder for all three injections, with matching maps. The unpacked recorder and trace matched the served bytes. The kit gets its normal package stamp.

Approval would pin this complete patch and its output hashes on top of the earlier reader checks. The original replacement and mock manifest remains intact. The six mock scripts stay excluded at both endpoints.
