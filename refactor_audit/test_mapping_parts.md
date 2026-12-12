# Panel source checks after splitting a module

The proposed [exact diff](panel-parts.patch) starts at `de0948ef`. Every case keeps its file, title, inputs, comparisons and expected values. No production files or mocks change. The helper reads the specified file first, then the immediate JS files in its matching directory in sorted order. JSX entries in the message check still read only their original text. The timeout check separately scans the entire panel tree, including JSX, and still requires the two original paths.

| Existing case and line at de0948ef | Same case after the change |
| --- | --- |
| test/geico-mock-options.test.mjs, lines 10–11, GEICO options equality | Check coordinator and fill parts against the same untouched mock, including both set differences. |
| test/panel-screen.test.mjs, line 413, screen purity and dock phases | Collect phases from the coordinator entry and its parts. Keep screen and types reads and the exact phase comparison. |
| test/panel/state-store.test.jsx, lines 67–72, recording a fill starting and ending | Keep the real store exercise, the original core block and all four ordering checks. Count exactly four starts across fill, coordinator and assistant including their parts. |
| test/sidepanel-safety.test.mjs, line 73, messages in use | Expand only the three JS entries in the same list that have matching folders. Keep the empty unused list and the text checks. |
| test/sidepanel-safety.test.mjs, line 6615, injection and timeout ownership | Scan recursively for timeout deletion. Still require exactly coordinator.js and fill.js. Keep the direct fill.js injection and tab.js poll checks. |
| test/usage.test.mjs, lines 120–121, rule concept and TNI entry | Find all logFill calls across coordinator and fill parts. Keep the minimum of three, plan requirement on each, and keptLogged check. The recording and corrections checks still read their original files. |

## Evidence before application

Two isolated copies at `0f826521` (original production) and `de0948ef` (current) passed typecheck, lint, all 237 Node cases and all three Vitest cases. Names and counts match exactly, with zero skipped. The same changed lines applied to both. Only the safety file's blob IDs and line offsets differ due to the prior approved stylesheet patch. Four deliberate violations in a disposable coordinator submodule caused exactly the four expected failures for an unknown phase, an extra filling start, a missing plan and a third timeout deletion site.

```sh
node --test --test-reporter=tap test/{panel-screen,usage,geico-mock-options,sidepanel-safety}.test.mjs
node_modules/.bin/vitest run test/panel/state-store.test.jsx
npm run typecheck
npm run lint
```

The hash audit must retain the prior stylesheet patch and intermediate safety hash as well as verifying the new patch and final bytes. No test retirement is proposed.
