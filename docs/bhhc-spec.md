# Spec: adding BHHC (Berkshire Hathaway Homestate Companies)

Status: **planned (pre-recon)**. Nothing BHHC-related exists in the repository or `layouts/` yet. This holds the decisions and open questions for BHHC (`id: 'bhhc'`); the steps themselves are [new-carrier.md](new-carrier.md)'s, and the general rules (no invented answers, manual facts and attestations, hard stops, scrubbed fixtures) are [AGENTS.md](../AGENTS.md)'s and [intake and rules](intake-and-rules.md)'s.

## v1 scope

BHHC's small-risk rater, **Breeze**, gives indications for 1–10 power units across many classes, is not offered in every state (AL and LA domiciles are ineligible), and routes fleets of 11+ units to BHHC's fleet team outside the rater ([BHHC rater info](https://bhhc.com/commercial-auto/auto-rater-info)). v1 targets **Breeze only, 1–10 power units**; the fleet path is out of scope.

The extension never blocks on eligibility. TNI decided that the agent is **warned** before quoting when an intake falls outside Breeze:

- **Power units:** each intake vehicle counts as one; trailers are not counted. More than 10 vehicles → warning.
- **Domicile:** the state of the intake's **garaging address**; an ineligible one (AL, LA, or a state Breeze does not offer) → warning.
- The warning is a `check`-level intake warning shown only on BHHC's site, modelled on `prior.carrier-is-quoted` ([src/normalize.js](../src/normalize.js)). It lands with the first BHHC rules, and its state list comes from what recon shows Breeze accepts. If Breeze shows its own ineligibility screen, that screen is the carrier's `stopped` screen; the extension invents none.

Until TNI records BHHC standards, BHHC ships with **no** `standard` rules and **no** `supportedClasses`: every question the intake does not answer is the agent's (or Luna's, as a bounded choice).

## Recon safety

Recon runs on a stub before any rule exists, and must not fill, ask Luna, or upload carrier-stamped usage from portal pages (whose text may hold other clients' names the loaded intake's redaction terms don't cover).

- **`autoFillUrl` trap:** a carrier without `autoFillUrl` treats *every* page on its hosts as a quote page (login, dashboard, search), so Fill or an automatic fill would run there. The stub sets `autoFillUrl: /$^/` and no `layoutUrl`, which turns off fills, Luna and background `page_layout` uploads in code. `Alt+Shift+C` capture and Developer `Record` keep working.
- **`recon` flag (decided):** `autoFillUrl` doesn't stop the recorder's `page_view`, `field_change`, `agent_click` and error events, and one carrier-stamped event makes a session a BHHC quote; neither the test-run list nor the dashboard leaves an unmarked recon session out. So a `recon` flag on `CarrierConfig` (its own PR, with the stub) makes the panel log no carrier-stamped events, count no quote page, refuse a manual fill with a note, and hide the "Recording usage" footer, while capture and `Record` keep working. `test/carrier-reports.test.mjs` skips recon carriers. The flag comes off with the first rules, enforced by a test.
- **Hosts, exact:** add only `https://portal.bhhomestate.com/*` to `host_permissions`, never `*.bhhomestate.com` or `bhhc.com`, which would make the workers comp login and the payment sites rater tabs. `hosts` decides which *tabs* are rater tabs and `host_permissions` which *frames* are injected: a cross-origin rater frame (possibly `bhhc.appulate.com`) goes into `host_permissions` only, exactly. A missed frame shows as 0 fields and is fixed by one manifest line.
- **Stub shape:** an inline entry in `CARRIERS` ([src/carriers.js](../src/carriers.js)), not `src/carriers/bhhc.js`, so `RULE_FILES` and the rulebook stay untouched; `product: 'commercial-auto'`, `useGenericRules: false`, `recon: true`, `rules: []`, and no `display`, `premiumPages`, `pageAdapter`, `advance` or `quoteSteps`. Add the recon-stub pattern to [new-carrier.md](new-carrier.md) only when a stub lands on `main`.
- **Recon profile:** an isolated Chrome profile with AI suggestions and automatic fills off, Developer mode on, Server blank, and the intake marked as a test run (belt and braces beside `recon`). Load the intake PDF only after signing in, so the recorder stays off the login page.
- **Scenarios:** 2–3 distinct quotes up to the rate page (for-hire trucker with filings, trailer and cargo; local business auto without filings; multi-vehicle and driver), stopping strictly before MVR/CLUE orders, payment, signatures, binding, Breeze's **bind approved quotes** button and loss-run upload. Capture before and after each branch question, save raw HTML into `layouts/bhhc/`.

Settle before writing rules: the URL and frame topology; stable field keys across redraws (final before the first live fill, so agents' saved corrections never orphan); the world and widget model; page versus single-address step routing; how repeated vehicles, trailers and drivers are drawn; and the stop screens and premium format.

## Decisions for the first rules

- **Rulebook part** `src/ai/rulebook/bhhc.js` lands in the same commit as the first rule in `src/carriers/bhhc.js`, never on the empty stub.
- **Fact hand-offs:** the provenance test needs at least one `fact` or `attestation` rule per rater; it must be a real hand-off seen on Breeze, never one written to pass the test.
- **Page adapter** `src/content/carriers/bhhc.js` only if plain DOM and default field keys don't suffice.
- **Offline harness:** a scrubbing fixture builder (`scripts/bhhc-fixture.mjs`, like [geico-fixture.mjs](../scripts/geico-fixture.mjs)) and `npm run mock:bhhc`, or Progressive-style replays, depending on how the pages are drawn.
- **Same-carrier match (TNI decided):** `CARRIER_NAMES.bhhc` in [src/util.js](../src/util.js) is added with the first rules, not the stub, since an entry turns on the `prior.carrier-is-quoted` check ("may be declined or routed"; filling goes on) for every intake naming BHHC, which TNI wants. Only Berkshire Hathaway Homestate names count; member companies (Cypress, Oak River, Redwood Fire & Casualty, BHHC Special Risks) never do. Proposed shape (`word` is mandatory, because `sameCarrier` calls `editDistance` on it):
  ```js
  bhhc: { name: 'BHHC', word: 'bhhc', words: [['berkshire', 'hathaway', 'homestate'], ['berkshire', 'hathaway', 'home', 'state'], ['bh', 'homestate']] },
  ```
  Never use `homestate` as `word` (nine letters allow two typos, and a bare "Homestate" can mean other insurers), and never match bare `berkshire`, `hathaway` or `cypress` (Berkshire Hathaway GUARD, BH Specialty, GEICO). Test that an intake naming Berkshire Hathaway Homestate gets the check and those others don't.
- **Store permission (maintainer decided):** BHHC is a required `host_permissions` entry like the other carriers. Chrome disables the updated store extension, every carrier with it, on each agent's computer until they accept the new site, so the branch merges only when that release is planned and announced with the one-click step. The manifest `description` names the carriers and needs rewording within 132 characters.
- **Docs no test keeps in sync:** the privacy policy's carrier list ([server/privacy.html](../server/privacy.html)), the store's host justification and listing bullets ([chrome-web-store.md](chrome-web-store.md)), the README's status table, and both CI workflows' mock matrix.
- **Pilot:** mock success does not prove live acceptance; the first live BHHC quote is supervised by the maintainer and reviewed with `npm run recording` and `npm run coverage`.

## Open questions

For the maintainer:

1. **Portal topology:** public sources give `portal.bhhomestate.com` as the commercial-auto login. Does Breeze stay on that host, open another top-level host, or load in a cross-origin frame (possibly `bhhc.appulate.com`)? Hosts that are **not** the rater: `agency.bhhc.com` (workers comp), `myp.bhhc.com` and `policyholder.bhhc.com` (policyholders), `expresspay.bhhc.com` and `quickpay.bhhc.com` (payments).

For TNI (needed before `standard` rules land; does not block recon):

2. **Initial scope within Breeze:** which states, business classes (for-hire trucking, business auto, or both), and coverages should v1 target?
3. **TNI standards on BHHC:** launch intake-only (every non-intake question the agent's or Luna's), or do TNI's shared coverage and workflow standards apply right away?
