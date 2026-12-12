# Panel composition and test readers

This proposal changes four test files. The [exact diff](panel-wiring.patch) is against `f042f75a`. All ten affected cases keep their names, inputs and expected behavior. No test, import check or timeout check is retired. Paths below are relative to sidepanel/panel.

| Existing case | How it follows the implementation |
|---|---|
| test/boundaries.test.mjs, the engine imports no commercial-auto module but the known ones | Keep exact equality of the full edge set. Move only the origin of the three record imports of owner, normalize and util to record/client.js, and the assistant import of normalize to assistant/requests.js. Each new origin replaces the old one when present. A second origin still fails. |
| test/usage.test.mjs, a fill_field says when its answer read the agent's correction | Read the same derived field assignment directly in record/client.js when present, otherwise in record.js. Keep plan, fallback and standard checks intact. |
| test/sidepanel-safety.test.mjs, the fill injects the recorder whatever the tab is doing | Choose fill/dispatch.js when present, otherwise fill.js. Require unconditional ensureRecorder followed by pause in that file. Keep both tab counts, the recursive scan and exactly two timeout deletion owners, coordinator.js and the chosen file. |
| test/pagekit.test.mjs, AI apply guards across frames, future frame | Extract each named function through the closing brace at its own indentation and require the brace to exist. The original reader assumed column zero. Execute the same functions in the same VM. |
| AI apply guards across frames, finished frame | Same reader, unchanged scenario and assertions. |
| AI apply guards across frames, same frame without edits | Same reader, unchanged scenario and assertions. |
| AI apply guards across frames, transport failure | Same reader, unchanged scenario and assertions. |
| AI apply guards across frames, transport failure after edit | Same reader, unchanged scenario and assertions. |
| AI apply guards across frames, document replacement | Same reader, unchanged scenario and assertions. |
| AI apply guards across frames, context invalidation | Same reader, unchanged scenario and assertions. |

## Isolated checks

On original production at `0f826521` and current production at `f042f75a`, the same changed lines passed 644 of 644 Node cases in identical order, no skips, plus typecheck and lint. Both prior reader patches remain in the current version. This change needs its own exact diff and final SHA-256 checks in addition to the prior intermediate bytes.

```sh
node --test --test-reporter=tap test/{boundaries,usage,pagekit,sidepanel-safety,ai-post-dispatch-failure}.test.mjs
npm run typecheck
npm run lint
```

The separate acyclic draft passed 651 Node and 795 Vitest cases. In that copy, adding the retired assistant import back, discarding derived edits, making recorder injection conditional, adding a third timeout owner and forcing AI application to return false each failed the corresponding assertion in isolation. The original showScreen formatting check still passes as written.
