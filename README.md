# TNI Rater Autofill

A Chrome extension that reads a client's **TNI Commercial Insurance Quote Application** or **TNI Personal Auto Insurance Quote Application** (the fillable PDFs) and fills carrier rater pages from it: Progressive (Commercial Auto and Personal Auto), AmWINS, and GEICO (Commercial Auto and Personal Auto). Optional AI assistance (OpenAI GPT-6 Luna) helps choose among a carrier's existing radio, select and checkbox options when the rules leave a choice unresolved.

The extension fills supported fields, reports unresolved questions, and preserves agent corrections. It can click a carrier's Continue or Save & Continue when that is enabled and no review blockers remain; **it never binds, buys, or submits the application**, never orders reports and never signs. Some carrier defaults replace prefilled choices, so the agent reviews the result: a filled field is not proof of a correct answer.

For development, [AGENTS.md](AGENTS.md) holds the project guidance ([CLAUDE.md](CLAUDE.md) imports it) and routes each kind of change to its document. The [architecture guide](docs/architecture.md) separates implemented behavior from the project's remaining goals and lists known gaps.

Starting on a new Windows computer: follow [Windows development](docs/windows-development.md).

## Install

Agents install it from its private Chrome Web Store listing ([docs/chrome-web-store.md](docs/chrome-web-store.md)). For development:

1. Run `npm ci` once, then `npm run package`. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick `dist/tni-rater-autofill`. That copy has a fixed extension ID, so its settings, including the OpenAI key, survive removing and loading it again.
3. Pin the extension, then click its icon to open the side panel.
4. After the next `npm run package`, click the extension's reload button and reopen the side panel. Open carrier pages need no refresh. For panel-only edits, `npm run panel` (or `npm run panel:watch`) rebuilds the panel in that copy without packaging again.
5. Open **Settings** (the gear) and finish setup: your initials, the AI assistant on or off, and the usage server. **Server** defaults to TNI's central collection server, or the one an organization's policy sets ([managed setup](docs/chrome-web-store.md#managed-setup-an-agencys-google-admin-console)). For local development, set it to `http://localhost:8787` and start `npm run server`. Mark a practice quote under **Settings → Advanced, for setup only → This intake is a test run** (unpacked copy only), or list the PDF's fingerprint in `reviews/test-intakes.txt`, so the weekly review leaves it out.

## Using it

Agents' guide to the side panel is [sidepanel/guide.html](sidepanel/guide.html), opened from the **?** on each panel view. In short: load the intake PDF in the panel, open the carrier's quote, and press **Fill this page**; what is left for the agent is marked on the page and listed in the panel.

## Data and privacy

- **Intake.** The loaded intake and the PDF stay in Chrome's session storage, cleared when Chrome closes or the agent clears the client. The agent's corrections and checks are also kept locally for 24 hours so the same PDF reloaded after a restart gets them back.
- **AI assistant.** On by default through TNI's usage server (which adds TNI's OpenAI key), or with the agent's own key, which stays in this device's extension settings and is never logged. Unresolved choice questions, their options, relevant TNI rules and the active intake facts go to OpenAI; identifier fields are removed and the client's names, dates of birth, address, contact and ID numbers are replaced by `[client]` where they appear as written in the intake. Luna never types free-text answers; report orders, exclusions, signatures, payment fields and typed identifiers stay the agent's; automatic picks hold Continue until the agent approves them. What is sent in clear, the limits and the evaluation: [AI assistance](docs/ai-assistant.md).
- **Usage log.** While an intake is loaded, the extension records how it is used on quote pages so mappings can improve from real quotes; the panel shows "Recording usage" and Settings explains it. Client names, numbers, addresses, anything typed into text boxes, screenshots, keystrokes and other websites are never recorded, apart from what an agent types into a problem report, the business profile, and a quote summary the agent saves. **Tell agents in writing before rollout**: several states require notice of electronic monitoring of employees. The event reference and the collection limits are in [learning](docs/learning.md).

## Development

```bash
npm ci
npm test
npm run typecheck
npm run package
```

Use Node.js 22 (also used in CI). [Testing](docs/testing.md) says which checks a change needs; the pull request's GitHub Checks run the full set.

- **Try the fill engine without the extension:** `npm run replay`, then open `http://localhost:8792/test/replay/`.
- **Preview the side panel** beside a practice carrier page: `npm run preview`, then open `http://127.0.0.1:5180`.
- **Carrier mocks and replays** (`npm run mock:amwins`, `npm run mock:geico`, `npm run mock:progressive-pa`, `npm run mock:geico-pa`, `npm run mock:luna`, `npm run e2e`, `npm run e2e:extension`, `npm run test:intakes`): what each proves and what it doesn't are in [Testing](docs/testing.md). A mock or replay pass is not live carrier acceptance.
- **A new carrier, or page captures** (`npm run captures`, Alt+Shift+C in the panel): [New carriers](docs/new-carrier.md). Developer recordings of a quote (`npm run recording`): [Developer recording](docs/developer-recording.md).
- **Collection server** (`npm run server`, plain Node on `127.0.0.1:8787`; it refuses a non-loopback host without `RATER_TOKEN`) and deployment: [Hosting](docs/hosting.md).
- **Weekly review of agents' runs** (`npm run review`, `npm run signals`, `npm run ledger`, `npm run benchmark`): the `weekly-review` and `apply-review-fixes` skills in `.claude/skills/`, and [learning](docs/learning.md). A consistent answer across agents isn't always a correct one, and agreement with past agents isn't proof.
- **Quoting history** (`npm run warehouse`; it holds client data and stays on this computer): [Quoting history database](docs/quoting-history-database.md).
- **Control center** (`npm run cc`, `npm run cc:tui`): [Control center](docs/control-center.md).
- **Daily review and releases:** updates reach agents through the Chrome Web Store ([Store release](docs/chrome-web-store.md)); usage logs go to TNI's server and a daily review builds the report (`npm run daily` locally; [Hosting](docs/hosting.md)).

Code layout and where a change goes: [Architecture](docs/architecture.md). Rules and TNI's standard answers: [Intake and rules](docs/intake-and-rules.md). A reported wrong answer or failed fill: [Corrections](docs/corrections.md).

## Status

| Carrier and product | Checked by | Checked live |
| --- | --- | --- |
| Progressive Commercial Auto | unit tests, `npm run e2e -- --fixtures` (committed per-state layouts) | mapped from live quotes across several states |
| AmWINS Business Auto | unit tests, `npm run mock:amwins`, `npm run e2e:extension` | its fixture was saved from the live site |
| GEICO Commercial Auto | unit tests, `npm run mock:geico` | run on live quotes (Florida, Texas, Pennsylvania) |
| Progressive Personal Auto | unit tests, `npm run mock:progressive-pa` | — |
| GEICO Personal Auto | unit tests, `npm run mock:geico-pa` | — |

- **Not done:** div-based custom dropdowns on non-ExtJS sites; scanned or handwritten intakes.
- **To confirm:** each carrier's portal terms for agent-side autofill.
- **Progressive, still to capture:** vehicle-type tiles not seen yet (Tanker, Dump Truck, Other, the exact Reefer Truck tile name); column headers for per-vehicle coverages; other states (CA, NY, TX have their own questions), trailer types other than Flatbed, Dry Van and Reefer, hazmat, several drivers and vehicles, tractor.
