# Architecture and project goal

The goal is to transfer the client's requested insurance into the correct carrier fields and entity rows, preserve agent decisions, and expose missing or unsupported information. Filling every visible question is insufficient if a requested coverage was never represented.

## Implemented flow

```mermaid
flowchart TD
    A[Fillable intake PDF] --> B[Structured client record and warnings]
    B --> C[Agent corrections]
    C --> D[Carrier rules and active driver or vehicle]
    D --> E[Fill plan]
    E --> F[Inspect and fill live carrier controls]
    F --> G[Wait, reread and rescan follow-up questions]
    G --> F
    G --> H[Result report and unresolved questions]
    H --> I[Optional AI suggestions and agent decisions]
    H --> J[Usage events and layout captures]
    I --> J
    J --> K[Reviewed improvements and tested releases]
```

The side panel injects the fill engine into the open carrier tab. It works on the live DOM and supported widget APIs, never downloaded HTML as a runtime template. Progressive questions are found by data-model name (`fieldref`) or page text, never by question id, which Progressive renumbers.

These are separate data paths:

- The client record and intake PDF live in Chrome session storage. The agent's corrections and checks of an intake are kept in local storage for 24 hours after their last change, so the same PDF after a browser restart gets them back, and are deleted when another client's PDF loads or the client is cleared ([kept-work.js](../src/kept-work.js)).
- AI requests send unresolved choice questions, options, scoped intake context and relevant TNI rules to the model, with the agent's own key when saved, otherwise through the collection server's proxies, which add TNI's key and store nothing ([AI assistance](ai-assistant.md)).
- Usage events are queued locally and uploaded to the collection server ([Hosting](hosting.md)).

Stored local data has a version ([storage-version.js](../src/storage-version.js)). Upgrades never reset to defaults: corrections, pending approvals and queued events are kept; a failed migration changes nothing more and is retried next open; data from a newer build is left alone. To change a stored shape, add a migration and a saved copy of the version before it to `test/storage-version.test.mjs`.

## Boundaries and known gaps

- The reader extracts named fillable PDF fields, not general document understanding or handwriting.
- Rules compute answers; the browser engine finds controls and checks whether values stick. Carrier acceptance is not semantic correctness.
- Each rule declares its answer's `source`. Facts and attestations the intake lacks are never filled; standards are tagged in the panel and, for a business class outside the carrier's `supportedClasses` (review mode), become check items that hold Continue. See [intake and rules](intake-and-rules.md).
- AI assists unresolved questions and runs an advisory, non-blocking post-fill audit ([guardian.js](../src/ai/guardian.js)); neither guarantees whole-quote correctness.
- Feedback produces review material and candidate rules. There is no automatic model training or rule deployment.
- Separate driver/vehicle records exist, but driver exclusion, per-vehicle coverage intent, and driver-to-vehicle relationships are not fully modeled.
- Arbitrary notes such as a non-trucking-liability request have no complete extraction, confirmation and mapping path; requested-versus-entered coverage is reconciled only by the advisory audit, not corrected or gated.

## Layers and where a change goes

Each layer knows only the one below it, and a carrier's knowledge lives in that carrier's files: a change to one carrier's page or questions touches that carrier's files, and a TNI decision is made in one place.

| Layer | Holds | Where |
| --- | --- | --- |
| Intake | The PDF's fillable fields, detected by form and normalized into the client record | [intake.js](../src/intake.js), [intake-forms.js](../src/intake-forms.js), [normalize.js](../src/normalize.js), [schema.js](../src/schema.js) |
| TNI rules | TNI's decisions for every carrier: standard amounts and the shared helpers that compute answers | [standards.js](../src/standards.js), [util.js](../src/util.js), [src/answers/](../src/answers/), the rulebook's [general part](../src/ai/rulebook/general.js) |
| Carrier mapping | Which carrier question holds which answer, in its wording and options, and its `concept` ([concepts.md](concepts.md)); its steps, helpers and stop pages | `src/carriers/<carrier>.js`, the rulebook's carrier part |
| Plan | The mapping resolved for one client: one step per answer, with its source | [plan.js](../src/plan.js) |
| Fill engine | Finds fields, fills, waits, re-reads and reports, for any page | [src/kit/](../src/kit/), built into [kit.mjs](../scripts/lib/kit.mjs) |
| Carrier page adapter | How only this carrier's pages work: widgets, spinners, page names, step bar, field naming | `src/content/carriers/<carrier>.js` ([browser filling](browser-filling.md#execution)) |
| Panel | Intake, review, agent decisions, AI suggestions; it never touches the carrier's page itself | [sidepanel/panel/](../sidepanel/panel/), wired by [sidepanel.js](../sidepanel/sidepanel.js); every plan through `planFor` in `plan-for.js`; what the panel says in `messages.js`; views in `*-view.jsx` ([Panel UI](panel-ui.md)) |

A carrier's files import only the shared layers, never another carrier's (no test checks this yet). Each plan step and report item carries one resolution ([intake and rules](intake-and-rules.md#resolution)); the panel's review list, the AI's eligibility and the usage log read it.

## Products and adding a new line of business

The extension quotes Commercial Auto and Personal Auto (`progressive-pa`, `geico-pa`). Six seams keep each product a module of its own over the same engine:

- **Product catalog** ([products.js](../src/products.js)): `productOf(record)` falls back to the default product for older saved records.
- **Intake form registry** ([intake-forms.js](../src/intake-forms.js)): detects the PDF form and routes to its normalizer. Products share a record path only where the answer means the same (`applicant`, `garaging`, `drivers`, `vehicles`, `priorInsurance`, `coverage`, `notes`); a product's own answers get their own paths.
- **Product parts** ([product-parts.js](../src/product-parts.js)): what the panel needs of a product comes from that product's code; the panel asks for the loaded intake's product, never a product by name.
- **Carrier product tagging**: every `CarrierConfig` declares `product`.
- **Shared parsers and import rules** ([src/shared/](../src/shared/), [test/boundaries.test.mjs](../test/boundaries.test.mjs)): shared modules import no product's code; the engine and panel import no commercial-auto module except the crossings the test lists as still to move (issue #316); one product's folder never imports another's. `src/ai/` is not checked. What only one product means stays in that product's code, never in a shared module behind a product check.
- **Product-scoped carrier matching**: `carrierForUrl(url, { product })` picks the loaded intake's product's config on a shared host; with none loaded, the first carrier on the host (commercial auto's).

Still commercial-specific, to make product-aware as personal-auto carriers are added: where an answer sits on the PDF ([intake-source.js](../src/intake-source.js)), review-mode `supportedClasses` gating, the helpers in [src/answers/](../src/answers/), the usage event schema ([usage-schema.js](../src/usage-schema.js)), `clearClient` in [pdf-view.js](../sidepanel/panel/pdf-view.js) (keeps the cleared intake's product for the tab until the next tab event), and pre-intake `noteQuoteTab` / `noteNewTab` in [quote-owner.js](../sidepanel/panel/quote-owner.js) (match the first carrier on a shared host).

Splitting a large carrier file into per-step modules under `src/carriers/<id>/` must update `RULE_FILES` / `carrierRuleFiles` in [usage.js](../src/usage.js), so every sub-module stays in the rule-version hash.

## Design direction, not implemented guarantees

Represent confirmed facts with their source and entity identity. Separate shared concepts from carrier wording, then apply explicit state/product/entity conditions and narrow combination exceptions. Conflicts or missing evidence should lead to review. An unseen combination must not become trusted merely because familiar questions matched.

Measure automatic-answer accuracy, the share automated, and whole-quote correctness separately. Use expert-reviewed expected outcomes and held-out scenarios; unchanged answers, AI acceptance, and high field coverage are not accuracy labels. Do not claim a universal 99% success rate from mock results.

Agents' own defaults in place of TNI's standard amounts: [spec](agent-defaults-spec.md). For answer semantics continue to [intake and rules](intake-and-rules.md); for feedback, [learning](learning.md).
