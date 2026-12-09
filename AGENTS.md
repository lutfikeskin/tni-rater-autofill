# Project guidance

TNI Rater Autofill turns an intake PDF into commercial-auto quote answers on carrier pages. The goal is a correct quote reflecting the client's requests, with every unresolved decision visible to the agent. A filled field or an accepted carrier value does not prove the answer is correct.

Mechanical rules (types, file layout, links, commands, client-data scans, restricted clicks) are tests: `npm test`, `npm run typecheck`, `npm run lint`. [Testing](docs/testing.md) says which mock or replay covers the system you touched. What follows is what no check can catch.

- Don't invent client facts or insurance answers. Keep missing information, an explicit No, and not applicable apart. The one exception is a TNI standard: TNI's own fixed answer, recorded as a `kind: 'standard'` entry in `src/ai/rulebook/` that says who decided and when. Any other answer without intake support is invented, and an existing default is not proof that it fits every client.
- Preserve agent corrections, answer-retention checks, review blockers, and the restrictions on binding, purchasing, submitting, ordering reports and signing.
- AI work: exact mappings, calculations and execution stay in code; the model only resolves bounded semantic choices. Keep manual review, request validation, safe failure, and the limits on navigation and submission. A mock proves the integration, not live accuracy or a threshold.
- Client data stays out of the repository: scrub fixtures, keep raw captures in ignored `layouts/`. TNI's own server, its logs, and services the extension calls may hold it; credentials never go in logs.
- Stay within the requested outcome and preserve unrelated work. Commit, open a PR, publish or deploy only within that scope; the maintainer merges.
- A document describes current behavior. When a change makes a statement in docs/ or the README untrue, replace it in the same PR. Who decided, when and why go in the commit, the PR, and the rulebook entry, not in the doc. Generated reviews and captures are evidence for their own day, not guidance.

Read a document only when the work touches its system:

| System | Document |
| --- | --- |
| Goals, boundaries, overall design | [Architecture](docs/architecture.md) |
| Intake parsing, answer provenance, adding or correcting a rule | [Intake and rules](docs/intake-and-rules.md) |
| Filling live pages, helper actions, navigation, fill verification | [Browser filling](docs/browser-filling.md) |
| The side panel's views, keyboard and screen-reader use | [Panel UI](docs/panel-ui.md) |
| A reported wrong answer or failed fill | [Corrections](docs/corrections.md) |
| A new carrier | [New carriers](docs/new-carrier.md) |
| AI suggestions, Guardian, prompts, validation | [AI assistance](docs/ai-assistant.md) |
| Agent default profiles | [Agent defaults](docs/agent-defaults-spec.md) |
| Usage events and learning from them | [Learning](docs/learning.md) |
| Developer recordings | [Developer recording](docs/developer-recording.md) |
| The quoting-history warehouse and sales data | [Quoting history database](docs/quoting-history-database.md) |
| The control center | [Control center](docs/control-center.md) |
| The collection server | [Hosting](docs/hosting.md) |
| Chrome Web Store releases | [Store release](docs/chrome-web-store.md) |
