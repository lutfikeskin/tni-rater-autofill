# Control center

The maintainer's control center: one screen for the usage server, what agents did, the quoting history warehouse's analytics, sales from Bitrix, one quote's records, the repository on GitHub, and the maintenance commands. It is a web page (`npm run cc`) and a terminal screen (`npm run cc:tui`) on the same data, both on the maintainer's computer only. Nothing is deployed, and the usage server's own [live usage page](hosting.md#live-usage-page) is unchanged.

Read this when changing what the control center shows or runs. For the warehouse's tables, read [quoting history database](quoting-history-database.md); for the usage server, [hosting](hosting.md).

## Running it

```bash
npm run pull && npm run bitrix && npm run warehouse   # the data it reads (or its Refresh everything action)
npm run cc                                            # http://127.0.0.1:8790
npm run cc:tui                                        # the terminal screen
```

Options are in the header of [control-center.mjs](../scripts/control-center.mjs). From a git worktree, pass the main checkout's test-run list with `--tests`. The terminal screen needs Node 24 (the `tui` package requires it); the web page runs on Node 22 like the rest of the repository. `npm run cc:tui mcp` lets an AI agent read the terminal screen and switch views, never run a command.

## What it shows

The queries are `ANALYTICS` in [analytics.mjs](../scripts/lib/control-center/analytics.mjs), each with a note on how to read it; the web page shows the note and the SQL, which gives the same rows in `duckdb -readonly server-data/warehouse.duckdb`. The warehouse is opened read-only and closed after each read, so `npm run warehouse` can replace it. Findings are built in [findings.mjs](../scripts/lib/control-center/findings.mjs), thresholds beside each sentence.

- Every rate comes with the count it was taken over. A group under `MIN_N` is greyed out and never makes a finding; small groups are shown and labelled, not hidden.
- `topCorrected` and `leftToAgent` split each question between earlier rules and the carrier's current rules, so a fixed rule stops raising `watch` findings and shows its before-vs-now drop. Current rules are the carrier's newest fingerprint (`answers.carrier_rules`, else `answers.rules`, else the extension version) that at least `MIN_N` quotes ran on, so a stray quote on a newer build or another carrier's change (which moves `rules` but not `carrier_rules`) doesn't move them. An answer carries the fingerprints of the run that filled it. `fixed` needs at least 3 changes on 10+ quotes earlier (15% or more) and 0 on `MIN_N`+ quotes now; `improved`, `worse`, `0 so far` and `not seen now` follow the note on each query. Only `fixed`, `improved` and `not seen now` leave the `watch` findings: `0 so far` and a carrier with too few quotes on its current rules are still watched, since nothing shows the fix held.
- Test runs are left out with the test list, `agent:` lines included, which the server's own page can't do.
- A premium is the figure the carrier showed before underwriting, never a bound one ([premiums](quoting-history-database.md#premiums)).
- The quote lookup ([lookup.mjs](../scripts/lib/control-center/lookup.mjs)) is for a quote the tool may have got wrong. A dropped intake PDF is hashed in the page (SHA-256) and only the hash is sent; a PDF saved again has another hash and won't match. Typed text is never logged, so a text answer shows only the intake fields it matched.

## What it runs

`ACTIONS` in [actions.mjs](../scripts/lib/control-center/actions.mjs) is a fixed list of the repository's own scripts, grouped by what they can change. A screen sends only an action's name, never a command line. One action runs at a time, because they share `server-data`. An action that changes something outside runs only after its word is typed, and the runner refuses it without that word too; the scripts keep their own guards (`deploy:server` deploys only origin's default branch, `daily --post` runs only from the main checkout). Nothing in the list reaches a carrier site, and nothing binds, buys, submits, orders reports or signs.

Both screens show a running action as a bar with one segment per step (Refresh everything has three: pull, Bitrix, warehouse). Done steps fill, the running one slides, a failed one turns red and a stopped one gray. The scripts print only when a step ends, so the bar shows no share within a step. Beside it are the step's name, the elapsed time and, as a hint only, how long the last ok run of the same action took.

## The web page

[control-center.mjs](../scripts/control-center.mjs) serves [scripts/control-center/](../scripts/control-center/) in the TNI Rater design system (the side panel's tokens), light only.

- It listens on `127.0.0.1` only and refuses a request whose `Host` isn't `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding).
- Every API call carries the token the server put in the page; a cross-site `Origin` is refused. The page allows no inline script and no third-party content.
- It holds client data from the warehouse (initials, states, redacted labels, report texts). Keep it on this computer.
