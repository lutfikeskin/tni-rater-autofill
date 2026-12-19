# AI Fill comparison

The [Luna Preview extension](extension/README.md) opens a separate read-only quote window. Select a numbered scenario, choose a fillable intake PDF and start a paid session to compare the existing planner, Luna, OpenAI Decisions and Gemini Decision 2. [Live Testing](http://127.0.0.1:8796/#live) shows sessions, metrics, three offline alternatives, manual ratings, diagnostics and an anonymous export. No new session starts automatically. Provider calls require both local keys. Customer answers are calculated in the extension. The separate [manual review dashboard](http://127.0.0.1:8796/#manual) retains individual Luna approvals and the mapping library for the older side panel workflow.

Run `node experiments/ai-fill/server.mjs` from the project root with the repository's Node dependencies installed. Open [AI Fill](http://127.0.0.1:8796/). The local server bundles its own UI in memory. Restart it to pick up edits. The extension, its build and the TNI server have no dependency on this experiment.

The [Field matching lab](lab/README.md) has its own [tab](http://127.0.0.1:8796/#matching), local history, offline baseline, optional paid test and second-customer replay. Use it to see whether a new carrier question belongs to a known TNI concept. The rest of this page describes the original **Answer comparison** tab.

**Run comparison uses OpenAI credits.** Select the carriers and Both, Mapped or Blind. Loading the app, expanding a question, filtering and opening Run history are local reads. If you reload while a comparison is running, the app checks its progress. The latest finished result opens by default. Changing the run settings leaves that result visible until you run again or reopen a saved run.

The server reads `OPENAI_API_KEY` from the process environment or the project's existing `.env`. Without a key you can preview questions and review saved runs. Only the local Node process calls OpenAI. It accepts a mode and carrier IDs from the UI. There is no route for uploading an intake, running a script or opening a carrier website.

## What is compared

[Six synthetic cases](cases.mjs) cover 18 questions. Each expected answer is a draft visible choice or an explicit request for agent review. The review panel shows the intake facts, choices, written rule and rationale. Blank, No and a decision to ask are distinct. Keep the cases synthetic.

[Three readers](readers.mjs) handle the selected steps of the existing saved fixtures under `test/fixtures/`.

| Carrier | Saved input | How the reader finds the question and choices |
| --- | --- | --- |
| Progressive | `progressive/progressive_FL_expediter_van.json` | ExtJS field reference, caption, radio or combo options |
| GEICO | `geico/quote.html` | Step template, radio group, declarative shadow roots and slotted labels |
| AmWINS | `amwins/application.html` | Selected tab, application ID, radio table, row label and connected option labels |

The saved step is treated as active. Readers do not execute page scripts. Missing controls, ambiguous fields and unsupported markup appear separately as reader errors and are withheld from all engines. The scope covers the selected saved questions. It does not test live DOM discovery, dynamic visibility, navigation, edits or carrier acceptance.

- **Existing rules** run the extension's actual `buildPlan`, `createLocator().assign` and option matcher on the extracted controls. The experiment stops before action steps and browser writes.
- **Decisions** uses the existing Decisions client and thresholds. **Luna** uses the existing Responses client and its second evidence check for proposed answers. Each runs its own validations with no cross-provider fallback.
- **Mapped** passes the known intake path when one exists. **Blind** omits the question-to-intake mapping. Both retain the same scoped synthetic intake, carrier context, visible options, TNI rules and local safeguards. The draft key, scenario titles, rationales and planner choices are excluded from both prompts. A field held locally is omitted from the questions sent to the model and counts as asking the agent. Open the row to see which decisions were local.

## Reading the scores

Matches include correct deferrals. A wrong pick is an incorrect option, including a pick where the draft requires review. A missed answer is a deferral where the draft gives an option. The app evaluates the clients' suggestions, including suggestions requiring approval. It never applies them. Reader and engine errors are excluded from accuracy. The latter remain visible in each engine's error column.

Times are medians over successful pages, excluding fixture reading. AI times include network and client checks. This run order alternates by page to reduce first-call bias. Timing, retries and prompt caching can vary. Costs are estimates based on reported usage and the standard GPT-6 Luna rates in [providers.mjs](providers.mjs), including cache reads and writes. See [Decisions](https://developers.openai.com/api/docs/guides/decisions) and [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna). Missing usage is shown as unavailable.

Runs are written atomically to the Git-ignored `.runs/` folder beside this file. New folders and results use owner-only permissions (0700 and 0600). Each JSON file includes its own draft key, evidence, options, results, model settings, elapsed times and usage. The server binds to 127.0.0.1. Anyone with access to the local app can view that history. Stop it with Ctrl+C when finished.

## Offline verification

Run from the repository root. The tests use simulated provider responses and a temporary loopback server with its own history directory.

```sh
node --test experiments/ai-fill/*.test.mjs
node_modules/.bin/tsc -p experiments/ai-fill
npm run lint
```

Use `npm test` and `npm run typecheck` for the existing project. These commands are separate from the experiment checks.
