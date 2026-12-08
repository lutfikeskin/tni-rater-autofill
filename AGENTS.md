# Project guidance

TNI Rater Autofill is a Chrome MV3 extension that turns an intake PDF into commercial-auto quote answers. The goal is a correct quote reflecting the client's requests, with unresolved decisions visible to the agent. A filled field or accepted carrier value does not prove the answer is correct.

## Working rules

- Keep changes within the requested outcome. Preserve unrelated work; do not turn a correction into a release or another milestone.
- Do not invent client facts or insurance answers. Distinguish missing information, explicit No, and not applicable. A TNI standard is the exception: TNI's own fixed answer may fill a question the intake doesn't answer, and that is not inventing. It counts only as a `standard` rule that [Intake and rules](docs/intake-and-rules.md) records as TNI's; any other answer without intake support is invented. Existing defaults are implementation behavior, not proof they fit every client.
- Preserve agent corrections, answer-retention checks, review blockers, and restrictions on binding, purchasing, submitting, ordering reports, and signing.
- Keep raw carrier HTML/PDFs and client captures in ignored `layouts/`. Scrub committed fixtures; keep client values and credentials out of the repository. Client data reaching TNI's collection server, its logs, or a service the extension calls, such as an AI provider, is not a leak: licensed TNI agents use the extension and TNI runs the server. Credentials stay out of logs.
- Use a task branch (`codex/<topic>` for Codex). Commit, PR, publish, or deploy only within the requested scope; the maintainer merges unless authorized otherwise.
- For code changes, run `npm test` and the affected system's checks below. For documentation-only work, check links, commands, and factual consistency; no release or version bump is needed.
- Type checking is gradual JSDoc on the JavaScript, including the side panel's `.jsx`: no `.ts` files. Two parts are built: the side panel (Vite, `vite.config.js`) and the fill engine injected into carrier pages, from its source under `src/kit/` into one script (`scripts/lib/kit.mjs`, which the package, tests, mocks, replay server and preview all use); everything else runs as written. Every JavaScript file is checked (`checkJs` in both tsconfigs, the `.jsx` with React's types); one that doesn't pass yet starts with `// @ts-nocheck -- <why>` (after a shebang), and fixing its errors takes that line out. Don't add one to new code. `npm run typecheck` checks two programs: the extension (`tsconfig.json`, browser and Chrome types only, so Node's APIs are flagged there) and what runs on Node (`tsconfig.node.json`: `server/`, `scripts/`, `test/` and the Vite configs, with Node's types). The shapes passed between parts (carrier config, plan steps, the fill report, usage events) are typedefs in `types.js` at the repository's root, comments only and outside the package; declare a new one there with what it does. A type used inside one module only stays in that module. Add types with comments only (a `/** @type */ (x)` cast adds parentheses to the code) ([Testing](docs/testing.md)).
- When a change alters behavior, commands, or data that a document below or the README describes, update that document in the same PR. A document describes current behavior: replace a statement that is no longer true instead of adding a dated one beside it. Who decided, when and why belong in the PR and the commit message, and the TNI decision's rulebook entry. Say in the PR which documents changed, or why none needed to.
- For AI integration, prompts, decision policies, or evaluation work, keep exact mappings, calculations, and execution in code; the model only resolves bounded semantic choices. Preserve manual review, provider request validation, safe failure, and restrictions on navigation or submission. Controlled mocks verify integration behavior, not live accuracy or calibrated thresholds.
- This file is the project guidance for every agent; `CLAUDE.md` only imports it. Edit this file, not `CLAUDE.md`.

## Read only for the affected work

Start with the relevant source. Read the matching document when the task affects that system; do not load every document or follow every link by default. Documents identify their related code and tests.

| If the action affects… | Read… |
| --- | --- |
| Project goals, shared boundaries, or general architecture | [Architecture](docs/architecture.md) |
| Working in the maintainer's style, or `/lutfy-mode` | Skill [lutfy-mode](.claude/skills/lutfy-mode/SKILL.md) |
| Driving the packaged extension or carrier mocks to prove a fill | Skill [verify-tni-rater](.claude/skills/verify-tni-rater/SKILL.md) |
| Intake parsing, mappings, defaults, applicability, or state/vehicle/coverage exceptions | [Intake and rules](docs/intake-and-rules.md) |
| Live controls, page changes, helper actions, navigation, or fill verification | [Browser filling](docs/browser-filling.md) |
| What the side panel draws: its views, markup and styles, and how a keyboard or screen-reader user gets it | [Panel UI](docs/panel-ui.md) |
| Learning from new fields, corrections, exceptions, layouts, or usage events | [Learning](docs/learning.md) |
| The developer recording of a quote: its trace, the panel's store, `npm run recording` | [Developer recording](docs/developer-recording.md) |
| Reviewing a recorded quote: whether the recording is enough, where the time went, which waits could be shortened safely | Skill [recording-review](.claude/skills/recording-review/SKILL.md) |
| The weekly review of agents' runs, or implementing the fixes it approved | Skills [weekly-review](.claude/skills/weekly-review/SKILL.md), then [apply-review-fixes](.claude/skills/apply-review-fixes/SKILL.md) |
| Reviewing a pull request and reporting its findings, alone or with a Cursor `/thermos` second opinion | Skill [pr-review](.bb/skills/pr-review/SKILL.md) |
| Fixing a pull request's review findings, or getting it ready to merge | Skill [ship-pr](.claude/skills/ship-pr/SKILL.md) |
| A reported wrong answer, failed fill, or live-run problem | [Corrections](docs/corrections.md) |
| Adding a carrier or expanding supported carrier scenarios | [New carriers](docs/new-carrier.md) |
| AI suggestions, prompts, validation, caching, or approval | [AI assistance](docs/ai-assistant.md) |
| Harnesses, regression coverage, CI, packaging, or release verification | [Testing](docs/testing.md) |
| The quoting history warehouse: its tables, `npm run warehouse`, business-analysis SQL; sales from Bitrix (`npm run bitrix`) and the dashboard's sales page (`npm run push-sales`) | [Quoting history database](docs/quoting-history-database.md), then [Hosting](docs/hosting.md#sales-page) for the page |
| The maintainer's control center (`npm run cc`, `npm run cc:tui`): what it shows, its analytics, the commands it runs | [Control center](docs/control-center.md) |
| Collection-server operation or deployment | [Hosting](docs/hosting.md) |
| Chrome Web Store distribution | [Store release](docs/chrome-web-store.md) |

Dated walkthroughs, reports, generated reviews, and captures are evidence for the scenario they describe, not current global instructions. Proposed capabilities in the focused documents remain proposals until implemented and verified.
