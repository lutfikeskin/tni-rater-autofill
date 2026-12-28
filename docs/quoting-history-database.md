# Quoting history database

The warehouse is a DuckDB file on the maintainer's computer, built from the pulled usage log by `npm run warehouse`, with TNI's sales from Bitrix pulled by `npm run bitrix` ([Sales](#sales)). Nothing is deployed. Quotes from before the intake profile's release have no profile.

Read this when querying the warehouse, changing its tables, or deciding what to add to it. For the usage server, read [hosting](hosting.md); for what each event means, [learning](learning.md).

## What it is for

TNI's business questions about its quoting: which states, business classes and fleets it quotes, how many are new ventures, which coverages and limits clients ask for and which are chosen on each carrier, who insured them before, what the carriers quoted, which quotes the client bought and how soon, and how all of that moves over time. The database is a copy for analysis: the extension never reads it, the JSONL files stay the source of record, and nothing in it is a bound policy.

## The intake profile

Most of the warehouse's columns come from `intake_profile`, which the panel builds from the client record (`intakeProfile` in [usage.js](../src/usage.js)) and the server keeps only in its exact shapes (`PROFILE` in [server/index.mjs](../server/index.mjs), `ID_LIKE` in [usage-schema.js](../src/usage-schema.js)). The session's last profile wins, so an agent's correction in the panel reaches the database.

The line it draws: **the profile describes the business without names, numbers or addresses.** It keeps no name, identification number, address, contact, date of birth, VIN or plate. Where an identifier matters for analysis, it keeps a fact about it instead: whether a USDOT number was given, not the number; a driver's age, not the date of birth. It is pseudonymous, not anonymous: state, fleet, makes and years in business together can still point to one carrier, for example beside public FMCSA records, and free text can name someone the intake doesn't (a shipper). Treat the database as client data.

- **Blank is not No.** Yes/no answers keep `true`, `false`, and `null` when the intake left the question unanswered.
- **DOT and MC** are `given` (a valid number), `other` (something else written, such as "Pending") or `blank`. Read with `dotWithin60Days`: a number given; no number and will have one within 60 days (a new venture); no number and no answer (unknown).
- **Gender** is not on the intake form. It stays null until the agent sets it in the panel, and a driver left unset goes to the carriers as Male, TNI's standard. A null means "sent as Male by TNI's standard", not that the client said so, and a count of men is mostly a count of that assumption.
- **Left out on purpose:** company and owner names, phone, email, street, city, full 5-digit ZIP (only the 3-digit `zip3` prefix is kept for rating territory, maintainer 2026-12-25), USDOT, MC and FEIN numbers, license numbers, dates of birth, VINs, the license plate, the claims box and Additional Notes text. Adding any of these is a decision for the maintainer, not a default, and a new profile field changes what the [privacy policy](../server/privacy.html) and the [store answers](chrome-web-store.md) must describe.

## Design

```mermaid
flowchart LR
  EXT["Extension<br/>(+ intake_profile)"] -- "usage events" --> SRV["usage-server<br/>/data/events/*.jsonl<br/>(source of record)"]
  SRV -- "npm run pull" --> LOCAL["server-data/events/"]
  BX["Bitrix24 deals<br/>(read-only webhook)"] -- "npm run bitrix" --> BXL["server-data/bitrix/deals.json"]
  BXL -- "npm run warehouse" --> DUCK
  LOCAL -- "npm run warehouse<br/>(scripts/lib definitions)" --> DUCK["server-data/warehouse.duckdb<br/>events, quotes, quote_vehicles,<br/>quote_drivers, quote_prior_insurance,<br/>quote_carriers, answers"]
  DUCK --> SQL["duckdb command line"]
```

Four rules shape it.

1. **The JSONL stays the source of record.** Each run builds the whole file again from the pulled log, in seconds. A bug in the warehouse costs a rebuild, never data.
2. **One definition of a quote.** What counts as a quote, a test run, a done quote and a final answer lives in `scripts/lib` ([events.mjs](../scripts/lib/events.mjs), [signals.mjs](../scripts/lib/signals.mjs), [learn.mjs](../scripts/lib/learn.mjs)). The warehouse computes its tables with those functions in Node and writes the rows. Rewriting them in SQL would give the database a second quote count that disagrees with the weekly review.
3. **The database collects nothing itself.** Everything in it came through the usage server as an event, or from the last `npm run bitrix` pull. New data is an extension and server change with its own review.
4. **It stays on the maintainer's computer.** It is one file in git-ignored `server-data/`, with no server, port or password. It holds client data: don't copy, attach or commit it. The one thing that leaves it is `npm run push-sales`: per quote since launch, its initials, times, deal id, stage and outcome, sent to the usage server's [sales page](hosting.md#sales-page).

### Tables

Every table and column is defined once, in `TABLES` in [warehouse.mjs](../scripts/lib/warehouse.mjs), with a note the file keeps as its comment: `DESCRIBE quotes` lists a table's columns, and `SELECT column_name, comment FROM duckdb_columns() WHERE table_name = 'quotes'` gives the notes. Start from `v_quotes`, the quotes that aren't test runs. What the notes can't say:

- **`quotes`** takes state, business class, vehicle types and counts from the profile when there is one, else from the summary logged on load, so a quote from before the profile still has them. A yes/no column is null when the intake left it unanswered, and a group the server dropped (`profile_dropped`) leaves its columns null: missing, not No.
- **`v_ml_features`** uses the vehicle, trailer and driver counts from `quotes`, including the load counts when the profile dropped a list or capped it at 50. Ages and fleet values cover only the available detail rows. Recorded mileage takes precedence for `radius_band`. Otherwise the intake parser recognizes distances and long-haul descriptions such as “Over the road” or “48 contiguous states”. Ranges and non-mile units stay unknown.
- **Prior coverage** uses the recorded expiry month. A dated policy counts toward `has_prior_insurance` and `earliest_prior_expiry`. For “NO POP” the same row must also specify personal or commercial auto and a limit other than “Other”. Incomplete rows stay visible in `quote_prior_insurance` with unknown coverage. Only explicit `none` supplies a No. For current coverage on Progressive and GEICO the full date must also be valid and unexpired (TNI, 2026-12-26).
- **`answers.rule_source`** stays when the agent then changed the answer (`corrected`), so "TNI standards agents correct" is one query. **`answers.rules`** and **`answers.carrier_rules`** hold the fill run's rule fingerprints (`fill_run.rules` / `fill_run.carrierRules`), so the control center can tell a rule fixed on current rules from one still broken. **`answers.value`** is null for typed text, which is never logged; `matches_intake` names the intake fields a typed value matched. `question` is the learner's key, which survives Progressive renumbering its questions.

### Coverage questions (not built)

Each carrier asks for the same coverage in its own words and keys. A map from the carrier's question to one TNI name would turn those into comparable rows:

```sql
-- Written in code (proposed: scripts/lib/warehouse-coverages.mjs), checked by tests, loaded each run.
CREATE TABLE coverage_questions (
  carrier   VARCHAR,
  question  VARCHAR,                        -- answers.question
  coverage  VARCHAR,                        -- auto_liability, cargo_limit, cargo_deductible, gl_limit,
                                            -- um_uim, comp_deductible, collision_deductible, medical_payments,
                                            -- pip, rental, road_service, pay_plan, ...
  PRIMARY KEY (carrier, question)
);

CREATE VIEW coverage_choices AS
SELECT q.session, q.started_at, q.state, q.business_class, a.carrier, c.coverage, a.unit,
       a.value, a.answered_by, a.rule_source, a.corrected
FROM answers a
JOIN coverage_questions c USING (carrier, question)
JOIN v_quotes q USING (session);

-- Questions on a coverage page that the map doesn't name yet: the list to add to it.
CREATE VIEW unmapped_coverage_questions AS
SELECT a.carrier, a.question, min(a.label) AS label, count(DISTINCT a.session) AS quotes
FROM answers a
LEFT JOIN coverage_questions c USING (carrier, question)
WHERE c.coverage IS NULL
  AND (a.page = 'CoveragesRates' OR a.step IN ('Quote & Coverages', 'Coverages'))
GROUP BY 1, 2;
```

The map belongs in code for the same reason the rules do: it is a mapping, it needs review against recorded layouts, and a test catches a broken entry. Matching labels in SQL would quietly merge or split questions when a carrier rewords one. Until it exists, read coverage answers by their page, as the example below does.

## Where it runs

A DuckDB file on the maintainer's computer, the maintainer's choice over Postgres on Railway: there is nothing to provision, pay for or secure (no database service, public endpoint, roles or passwords), and it runs where the log is pulled and the test-run list lives, with the same commit's definitions as the review scripts. It gives up two things: one person on one computer reads it, and it is as fresh as the last `npm run pull`. If several people or an online reporting tool need the history, move to Postgres then: only `writeWarehouse` changes, and the connection string stays out of the repository and logs as the admin token does.

### The command

```bash
npm run pull
npm run warehouse
```

`npm run warehouse` reads `server-data/` and writes `server-data/warehouse.duckdb`, swapping in a new file only once it is whole. From a git worktree, which has no `reviews/`, pass the main checkout's list:

```bash
node scripts/warehouse.mjs server-data --tests <main checkout>/reviews/test-intakes.txt --out <file>
```

- It refuses to run without a test-run list (`--tests <file>`, or `reviews/test-intakes.txt`, which may be empty): a database people query for months should not count the maintainer's test quotes as clients. A line `agent:AD` makes every quote on a computer that ever sent those initials a test run, unless the quote was unmarked as a test in the panel.
- It prints counts only and the commit, never a client value.
- It replaces the file on every run: keep your own queries in `.sql` files, not as views inside it. Close the file in the command line before a rebuild: Windows won't replace a file another program has open.

## Setting it up

1. `npm ci` installs `@duckdb/node-api`, a development dependency the extension and server image don't use.
2. Install the command line: `winget install DuckDB.cli` on Windows, `brew install duckdb` on a Mac, at the version of `@duckdb/node-api` in `package.json` or newer (an older one may not open the file).
3. Open it with `duckdb -readonly server-data/warehouse.duckdb`, so a query can't change it.
4. Backups: the file can be rebuilt. The copy to back up is the usage server's `usage-data` volume ([hosting](hosting.md)), the only full copy of the log.

## Example SQL

`test/warehouse.test.mjs` runs every block in this section against a warehouse built from synthetic events, so a renamed column fails the tests.

Where customers come from, by month. `intakes` counts distinct PDFs, so a client re-quoted from the same PDF counts once.

```sql
SELECT date_trunc('month', started_at)::date AS month,
       coalesce(state, '(none)') AS state,
       count(*) AS quotes,
       count(DISTINCT intake_id) AS intakes
FROM v_quotes
GROUP BY 1, 2
ORDER BY 1, 3 DESC;
```

Business classes, and how many are new ventures or already have their authority:

```sql
SELECT lower(trim(business_class)) AS business_class,
       count(*) AS quotes,
       count(*) FILTER (WHERE dot = 'given') AS dot_given,
       count(*) FILTER (WHERE mc = 'given') AS mc_given,
       count(*) FILTER (WHERE dot <> 'given' AND dot_within_60_days) AS new_venture,
       count(*) FILTER (WHERE dot <> 'given' AND dot_within_60_days IS NULL) AS dot_unknown,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY years_in_business) AS median_years
FROM v_quotes
WHERE profile_source IS NOT NULL
GROUP BY 1
ORDER BY 2 DESC;
```

The fleet: vehicles by type and make, with their age and value.

```sql
SELECT v.kind, v.type, v.make,
       count(*) AS units,
       count(DISTINCT v.session) AS quotes,
       round(avg(extract(year FROM q.started_at) - v.year)) AS avg_age_years,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY v.value) AS median_value
FROM quote_vehicles v
JOIN v_quotes q USING (session)
GROUP BY 1, 2, 3
HAVING count(*) >= 3
ORDER BY 1, 4 DESC;
```

Drivers: age bands, CDLs, marital status and gender by state. The gender columns keep "set" and "not set" apart, since a driver not set went to the carriers as Male by TNI's standard.

```sql
SELECT q.state,
       CASE WHEN d.age < 25 THEN 'under 25' WHEN d.age < 35 THEN '25-34'
            WHEN d.age < 55 THEN '35-54' WHEN d.age IS NOT NULL THEN '55+' ELSE 'unknown' END AS age_band,
       count(*) AS drivers,
       count(*) FILTER (WHERE d.cdl) AS with_cdl,
       count(*) FILTER (WHERE d.excluded) AS excluded,
       count(*) FILTER (WHERE lower(d.marital_status) LIKE 'married%') AS married,
       count(*) FILTER (WHERE d.marital_status IS NULL) AS marital_blank,
       count(*) FILTER (WHERE d.gender = 'FEMALE') AS set_female,
       count(*) FILTER (WHERE d.gender = 'MALE') AS set_male,
       count(*) FILTER (WHERE d.gender IS NULL) AS gender_not_set
FROM quote_drivers d
JOIN v_quotes q USING (session)
GROUP BY 1, 2
ORDER BY 1, 2;
```

Who insured them before, and when those policies expire: a renewal calendar by insurer.

```sql
SELECT p.expires, lower(trim(p.insurer)) AS prior_insurer, count(DISTINCT p.session) AS quotes
FROM quote_prior_insurance p
JOIN v_quotes q USING (session)
WHERE p.expires <> 'none'
GROUP BY 1, 2
ORDER BY 1, 3 DESC;
```

Coverages and limits requested on the intake, by state:

```sql
SELECT state, auto_liab_limit, gl_limit, cargo_limit, count(*) AS quotes
FROM v_quotes
WHERE profile_source IS NOT NULL
GROUP BY 1, 2, 3, 4
ORDER BY 1, 5 DESC;
```

What was chosen on each carrier's coverage page, split by who chose it. Read the split before the total. A limit that is a TNI standard (GEICO's $100,000 uninsured motorist limit, for one) tops the list because TNI chose it, not because clients asked for it. Until the coverage map exists, a question is its carrier's key, with its label beside it.

```sql
SELECT a.carrier, a.question, min(a.label) AS label, a.value AS chosen,
       count(DISTINCT a.session) AS quotes,
       count(DISTINCT a.session) FILTER (WHERE a.answered_by = 'autofill' AND a.rule_source IN ('intake', 'derived')) AS from_intake,
       count(DISTINCT a.session) FILTER (WHERE a.answered_by = 'autofill' AND a.rule_source = 'standard') AS tni_standard,
       count(DISTINCT a.session) FILTER (WHERE a.answered_by = 'agent') AS agent_picked,
       count(DISTINCT a.session) FILTER (WHERE a.answered_by = 'agent' AND a.corrected) AS agent_corrected,
       count(DISTINCT a.session) FILTER (WHERE a.answered_by = 'page') AS carrier_default_left
FROM answers a
JOIN v_quotes q USING (session)
WHERE a.page = 'CoveragesRates' OR a.step IN ('Quote & Coverages', 'Coverages')
GROUP BY a.carrier, a.question, a.value
ORDER BY 1, 2, 5 DESC;
```

Quotes per carrier per week, and how they ended. Hazmat haulers apart, since carriers decline them more:

```sql
SELECT date_trunc('week', q.started_at)::date AS week,
       qc.carrier,
       q.hazmat AS hazmat,
       count(*) AS quotes,
       count(*) FILTER (WHERE qc.outcome = 'done') AS done,
       count(*) FILTER (WHERE qc.outcome = 'declined') AS declined
FROM v_quotes q
JOIN quote_carriers qc USING (session)
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;
```

A question the derived tables don't answer yet can go to the raw events. This one counts PDFs loaded per state. It includes test runs and PDFs never taken to a carrier, which is why the derived tables exist.

```sql
SELECT body->>'state' AS state, count(DISTINCT intake_id) AS pdfs_loaded
FROM events
WHERE type = 'intake_loaded'
GROUP BY 1
ORDER BY 2 DESC;
```

Which build of the definitions made the file, and from what:

```sql
SELECT built_at, commit, dirty, events, quotes, test_quotes, test_list, first_event, last_event
FROM build_info;
```

## Sales

Whether a quoted client bought is in Bitrix24, TNI's CRM. Each client is a deal in the General pipeline, and the agent quotes from the intake PDF attached to the deal. The extension logs that PDF's SHA-256 as `intake_id`, so a quote joins to its deal by hashing the deal's files: the same file byte for byte, with no name, phone or email in the log or the warehouse.

`npm run bitrix` ([bitrix-pull.mjs](../scripts/bitrix-pull.mjs), [lib](../scripts/lib/bitrix.mjs)) pulls the pipeline's deals changed since the last pull, their stage history, non-PII structured deal metadata (opportunity, bound carrier/premium, product, policy type/condition, lead source, rejection/cancellation reason enums, numeric contact and assignee IDs, AOR flag) and a hash of each intake file into git-ignored `server-data/bitrix/deals.json`. These IDs can link records to people in Bitrix. No deal title, contact details, note or file is kept. It only reads: the client refuses any method but `*.list`, `*.get` and `*.fields`, and since Bitrix's CRM permission on a webhook also allows writing, that refusal is the guard.

The webhook URL is a credential: `RATER_BITRIX_WEBHOOK`, or its only line in `~/.config/tni-rater/bitrix-webhook` (chmod 600), beside the admin token. Make it in Bitrix24 under Developer resources, Other, Inbound webhook, with the CRM permission only. It is never printed, and errors name the method, not the URL.

What to know when reading `v_quote_sales`:

- **A deal is reused across policy years.** `client_before` is true when the deal had a qualifying sale before the quote. History is pending if a deal awaits backfill or the last history pull is missing or predates the quote. Without an earlier sale, client_before stays null while history is pending, then becomes false when history is complete. `sold_at` is the first qualifying sale at or after the quote started.
- **`sold_within_60_days` stays null until the result is known.** A negative result requires stage history through day 60. A metadata backfill with `--no-history` leaves `build_info.bitrix_pulled_at` at the last pull that included history. The next normal pull fetches stage moves for new or changed deals marked `history_pending`, including those outside the usual date range.
- **A PDF can match several deals.** Inspect each match in `v_quote_sales`. The single row per quote in `v_ml_features` carries deal fields and outcomes only for a unique match. Ambiguous matches and deals awaiting history stay out of `is_pure_net_new_ca`. That cohort also requires an explicit false AOR flag and excludes the `EXECUTING` stage or `Sold AOR` label even when the flag is false.
- **Only changed deals are pulled.** A deal untouched since before `build_info.bitrix_since` is missing, and so is its sale. A deal deleted in Bitrix stays as last pulled.
- **Not interested for now is an open stage** in Bitrix, not a loss. Whether it counts as lost is a choice for the analysis.
- **Bitrix24 structural caveats & warehouse detox layer (maintainer, 2026-12-25):** Because Bitrix24 is managed externally by IT, the warehouse automatically cleans its structural quirks in **`v_deals_clean`**, **`v_quote_sales`**, and **`v_ml_features`** (pass `--no-history` to `scripts/bitrix-pull.mjs` for fast deal-field backfills when stage history is already up to date):
  - **`Expired & Archived` (stage `21`) automation & manual rescues:** Launched on `2026-10-05` (208 `WON -> 21` moves, 100 more on `10-06`) and `2026-10-15` (207 `WON -> 21` moves), triggered by expiration dates. Wrong/legacy expiration dates swept active policies into stage `21` and caused 199 manual `21 -> WON` rescues across 169 deals (originally sold back to `2024-01`) plus 369 auto-spawned `Renewal` deals (`UF_CRM_1775136112` -> `expired_policy_deal_id`; 65 linked to rescued deals, 32 marked `WON`). `v_deals_clean` and `v_quote_sales` automatically exclude `21 -> WON` rescues (`had_expired_rescue`) and phantom renewals from rescued parents (`is_phantom_renewal`) from clean sales counts. Earlier CRM updates also created a `2026-06-01..15` Renewal pilot (112 deals) and a `2026-07-21` single-day bulk `WON` migration spike (122 deals, flagged `is_bulk_won_migration`, grouped into `bitrix_era`).
  - **Historical CRM wins** include policies later canceled or archived. `ever_real_won` excludes moves from expired back to won, but a phantom renewal or an AOR deal can still have its own win. Use the historical query below to exclude both. For new commercial auto sales specifically, use `is_clean_new_ca_sale`. Bitrix filters for a nonempty policy number in either field and returns only deal IDs for this check. The pull records `has_policy_number` for `is_unlogged_bound` without requesting or storing the number.
  - **Mixed products in Pipeline 0 (`General`):** `Commercial  Auto` (normalized to `'Commercial Auto'` in `product_clean`), `Personal Auto`, `Bobtail insurance` (`'Bobtail'`), and smaller lines share the General pipeline; `contact_id` (numeric ID only) powers `is_pa_ca_contact` (35 Q4 contacts hold both PA and CA deals). Filter `v_ml_features` with **`WHERE is_pure_net_new_ca`** for clean commercial-auto analysis (excludes PA, Bobtail, cross-quoted PA/CA, AOR, renewals, phantom renewals, and prior clients in one flag).
  - **Non-extension carriers & uncaptured sales:** The extension automates Progressive, GEICO and AmWINS (+ PA). Bitrix's `New insurance company` (`UF_CRM_1670578847414`, 20 enums; `UF_CRM_1760694637` `Сarrier` is unused on WON deals) also records commercial sales on `Coverwhale` (CA + Bobtail), `Berkshire`, `Ten4`, `BHHC` and `AUI` whose quoting never enters extension logs. Extension capture of true new CA sales ramped `10.7%` (Oct) -> `49.1%` (Nov) -> `86.7%` (Dec 2026; 95.1% of Dec deals with a PDF in Bitrix). Renewals usually lack a fresh intake PDF (72/90 CA renewals in Q4), and Pipeline 6 (`Customer Service`, ~13.4k deals) holds post-sale servicing/endorsements outside `category 0`.

To count historical sales across products, keep the original sale and exclude phantom renewals and deals without confirmed non-AOR status.

```sql
SELECT deal_id, first_real_won_at
FROM v_deals_clean
WHERE ever_real_won AND NOT is_phantom_renewal AND confirmed_non_aor
ORDER BY deal_id;
```

The next two queries show sales by agent and quotes without a matching deal.

```sql
SELECT agent, count(DISTINCT session) AS quotes, count(DISTINCT deal_id) AS deals,
       count(DISTINCT deal_id) FILTER (WHERE sold_at IS NOT NULL) AS sold_after_quote,
       count(DISTINCT deal_id) FILTER (WHERE client_before) AS already_clients,
       median(days_to_sale) AS median_days_to_sale
FROM v_quote_sales
GROUP BY 1
ORDER BY 2 DESC;
```

```sql
SELECT q.started_at::date AS day, q.agent, count(*) AS quotes_without_deal
FROM v_quotes q
LEFT JOIN quote_deals qd USING (session)
WHERE qd.deal_id IS NULL
GROUP BY 1, 2
ORDER BY 1;
```

## Premiums

The panel logs the premium a carrier page quotes as a `quote_premium` event, read only on the carrier's `premiumPages` ([premium.js](../src/premium.js)); stop steps and practice pages are never read. Whether AmWINS shows a premium before submission is not known. The warehouse keeps every reading in `quote_premiums` and the last per quote and carrier in `v_quote_premium`.

`v_ml_features` pairs each commercial Progressive and GEICO total with its term in months. `best_commercial_premium` and `best_commercial_term_months` are populated only when every available total from those two carriers has the same known, positive term. A single quote with a known term qualifies. Mixed or missing terms leave both fields null.

**It is a quoted premium, never a bound one:** the carrier's figure on screen, before underwriting (on GEICO before the MVR and CLUE reports). Compare it with the printed quote on a few real quotes per carrier before trusting it.

The feature can be removed as one piece (`src/rates.js` stays: the fill engine reads it too): `src/premium.js` and its calls in `sidepanel/panel/coordinator.js` and `src/kit/cursor.js` (`src/kit/adapter.js` keeps its own check without `readPremium`), `quote_premium` in `server/index.mjs`, and the two premium tables in [warehouse.mjs](../scripts/lib/warehouse.mjs).

## Limits

- **Only quotes run through the extension.** Quotes typed by hand, other carriers and renewals done elsewhere never reach the log. Agents can turn uploads off, and a computer whose queue fills drops its oldest events (`usage_lost`).
- **State and 3-digit ZIP prefix (`zip3`) are the finest geography,** by design; that is not anonymity.
- **The intake's word, not the policy's.** The profile is what the client wrote, as corrected in the panel; a value changed later on the carrier's page shows in `answers`.
- **Sold means the Bitrix deal, with `bound_carrier` from Bitrix.** `bound_carrier` records which carrier the deal bound with (`New insurance company`), including carriers outside the extension (`Coverwhale`, `BHHC`, `Berkshire`, `Ten4`). A quote whose PDF is on no deal, or was changed before it was attached, has no sale match either way.
- **A quote is a panel session, not a client.** A client quoted twice is two quotes; a re-saved or edited PDF gets a new `intake_id`.
- **GEICO's coverage keys and premium wording** come from saved pages and early live runs: treat its numbers as provisional until its coverage map is checked against real quotes.
- **History is uneven.** Older builds sent fewer fields (no `step`, `run` or `source`), so early answers often have a null `rule_source`.
- **Final answers are inferred:** a change the recorder didn't see is missed, as in the weekly review.

## Decisions for the maintainer

1. **The profile's open fields:** `whatHaul` as redacted text, the prior insurer's name, drivers' exact age or a band, expiration by month. Every identifier stays out unless TNI decides otherwise.
2. **Who reads it.** The DuckDB command line and the [control center](control-center.md)'s analytics, on the same computer. A reporting tool elsewhere needs Postgres.
3. **Agents' initials** are in `quotes.agent` and `events.agent`, and the sales page shows deals sold per agent. Nobody but the maintainer reads either today; decide whether others see initials or only totals before anyone else does.
4. **A backfill:** whether to build profiles for older quotes from the intake PDFs on the maintainer's computer, matched by fingerprint as `npm run benchmark` does, through the same profile function, marked as backfilled.
5. **Premiums:** compare readings with printed quotes per carrier.
