# Control center

The maintainer's control center: one screen for the usage server, what agents did, the quoting history warehouse's analytics, the repository on GitHub, and the maintenance commands. It comes in two forms on the same data: a web page on this computer (`npm run cc`) and a terminal screen (`npm run cc:tui`). Both run on the maintainer's computer only. Nothing is deployed, and the usage server's own [live usage page](hosting.md#live-usage-page) is unchanged.

Read this when changing what the control center shows or runs. For the warehouse's tables, read [quoting history database](quoting-history-database.md); for the usage server, [hosting](hosting.md).

## Running it

```bash
npm run pull && npm run bitrix && npm run warehouse   # the data it reads (or its Refresh everything action)
npm run cc                                            # http://127.0.0.1:8790
npm run cc:tui                                        # the terminal screen (Node 24 or later, 100×30 or more)
```

Both take the same options:

| Option | Default | What it does |
| --- | --- | --- |
| `--data <dir>` | `server-data` in this checkout | The pulled log, `bitrix/deals.json` and `warehouse.duckdb` |
| `--tests <file>` | `reviews/test-intakes.txt` | The test-run list (`readTestList`); from a git worktree, pass the main checkout's |
| `--tz <zone>` | `America/New_York` | The time zone for weeks and the hour-of-day heat map. Agents' quotes start between 8:00 and 18:00 there. |
| `--port <n>` | `8790` | The web page's port (web only) |
| `--offline` | off | Reads only what is on disk: no usage server, no GitHub |

`npm run cc:tui mcp` while the terminal screen runs starts an MCP server, so an AI agent can read the screen and switch views (`tui/agent`). The agent can't run a command: `allow` refuses every step except a tab change.

The terminal screen needs Node 24 or later because the `tui` package requires it. The web page runs on Node 22, like the rest of the repository. On Node 22 the TUI test is skipped.

## What it reads

Each part refreshes on its own schedule (`createCenter` in [center.mjs](../scripts/lib/control-center/center.mjs)). The screens draw one snapshot of all of them.

| Part | Source | Refreshed |
| --- | --- | --- |
| Usage server ([live.mjs](../scripts/lib/control-center/live.mjs)) | Admin `/v1/health` (requests, exceptions, events, refusals, disk, Luna's day) and whether it runs this checkout's server (`SERVER_HASH`). The token is sent as a header and never shown. | Every 15 s |
| Usage ([ops.mjs](../scripts/lib/control-center/ops.mjs)) | The pulled log's last 31 days. The numbers come from the live usage page's `summarize` ([dashboard.mjs](../server/dashboard.mjs)), plus the daily review's `alerts`, fill results per carrier, and quotes by weekday and hour. Test runs are left out with `testSessionsOf`, its `agent:` lines included. The server's own page can't do that, because it has no `agent:` lines. | Every minute, and after an action that pulls |
| Analytics ([analytics.mjs](../scripts/lib/control-center/analytics.mjs)) | The warehouse, opened read-only and closed after each read, so `npm run warehouse` can replace the file. Each query runs as one SELECT on `v_quotes` or a view built on it. | When the file changes |
| GitHub ([github.mjs](../scripts/lib/control-center/github.mjs)) | `gh pr list`, `gh issue list`, `gh run list` as the maintainer is logged in | Every 2 minutes |
| Findings ([findings.mjs](../scripts/lib/control-center/findings.mjs)) | Sentences built from the parts above | With every snapshot |

### The analytics

Every query is in `ANALYTICS` with a note on how to read it. The web page shows that note and the SQL under each card. Paste the SQL into `duckdb -readonly server-data/warehouse.duckdb` to get the same rows. `test/control-center.test.mjs` runs every query on a warehouse built from synthetic events and checks its numbers against the rows the warehouse was built from.

| Query | Question it answers |
| --- | --- |
| `funnel` | How quotes end on each carrier: done, declined, stopped, and logins in the middle of a quote |
| `weekly` | Quotes per week, done or declined on any carrier. Weeks without quotes show as 0. |
| `autofill`, `ruleSources` | Who gave the final answers (autofill, agent, the page's default), and how often agents change autofill's answer, per carrier and per kind of rule |
| `topCorrected`, `leftToAgent` | The questions agents correct most, and the questions left to them: the next rules to look at |
| `premiums`, `headToHead` | Quoted annual premiums per carrier (median, middle half, per power unit), and which of GEICO and Progressive came back lower on the same quote |
| `quoteTime` | Minutes from first to last event on a carrier, for done quotes |
| `states`, `classes`, `fleet`, `authority` | How quotes go by state, business class, fleet size, and USDOT status (new ventures) |
| `agents`, `versions` | Per agent initials (quotes without initials shown separately) and per build: done share and correction rate |
| `sales`, `salesByCarrier` | Whether the quoted client bought, from the Bitrix tables: 60-day sales only over quotes whose 60 days have passed |

Every rate comes with the count it was taken over. A group under `MIN_N` (10) is greyed out on the screens and never makes a finding. The queries show small groups and say how small they are instead of hiding them. A premium is the figure the carrier showed before underwriting, never a bound one ([premiums](quoting-history-database.md#premiums)).

### The findings

`findings()` turns the numbers into sentences, each with the counts it rests on. Each finding has a level:

- **alert**: the server is down, differs from this checkout, answered 5xx, or is low on disk; no agent event for 48 hours; a daily-review alert.
- **watch**: a question agents correct on 25% or more of 10 or more quotes; a carrier failing 3 or more fields per 100; a state declined 15% or more; quotes without initials; a build whose correction rate moved; a stale warehouse.
- **info**: head-to-head premiums, decline rates, time per carrier, standards against intake answers.

The thresholds are in the code beside each sentence.

## What it runs

`ACTIONS` in [actions.mjs](../scripts/lib/control-center/actions.mjs) is a fixed list of the repository's own scripts. A screen sends only an action's name and never a command line. Only one action runs at a time, because they share `server-data`. Stopping an action ends its current step, and the rest don't run. The run counts as stopped only once its process has exited, so the next action can't start beside it. A stopped action that changes something outside may have partly completed, and its output says so. Output streams to the screen as it comes. Each action is grouped by what it can change:

| Group | Actions |
| --- | --- |
| Reads only | Check deployed server, Deploy check (dry run), Daily review (dry run, last 24 hours), Type check |
| Writes this computer | Refresh everything (pull, Bitrix, warehouse), Pull usage log, Pull Bitrix deals, Rebuild warehouse, Weekly review report, Run tests |
| Changes something outside | Push sales page (`confirm: push`), Daily review post (`post`), Deploy usage server (`deploy`) |

An action that changes something outside runs only after its word is typed in the screen. The runner refuses it without that word too. The scripts keep their own guards: `deploy:server` deploys only origin's default branch as merged, and `daily --post` runs only from the main checkout. Nothing in the list reaches a carrier site, and nothing binds, buys, submits, orders reports or signs.

## The web page

[control-center.mjs](../scripts/control-center.mjs) serves [scripts/control-center/](../scripts/control-center/) (`index.html`, `app.js`, `charts.js`, `app.css`). The page has its own light style rather than the side panel's. Its series colours are blue and orange, and the heat map uses a single blue ramp. Each was checked for colour-blind separation and contrast on the card surface. Green, amber and red only ever mean a state. Findings are grouped by level, and each column chart shows the largest value it is drawn to. The three actions that change something outside have red buttons. Its charts are plain SVG with a `<title>` on every mark. Keys 1 to 5 switch views.

- It listens on `127.0.0.1` only. A request whose `Host` isn't `127.0.0.1:<port>` or `localhost:<port>` is refused, which stops DNS rebinding.
- Every API call carries the token the server put in the page when it started. Another site can neither read that token nor set the header. A cross-site `Origin` is refused.
- The page allows no inline script and no third-party content (`content-security-policy`).
- It holds client data from the warehouse: initials, states, redacted labels and report texts. Keep it on this computer.

## The terminal screen

[control-center-tui.mjs](../scripts/control-center-tui.mjs) runs [tui-view.mjs](../scripts/lib/control-center/tui-view.mjs) with [vercel-labs/tui](https://github.com/vercel-labs/tui) (`tui`, pinned in `devDependencies`). It has the same five views:

- **Overview**: large numbers that count up to their value, quotes per day as a braille chart, the findings, carrier outcomes, and events per poll.
- **Analytics**: a list of the queries, with the selected one's note, table, inline bars and chart.
- **Usage**: the weekday-by-hour heat map, the windows, fill results per carrier, latest activity.
- **Server**: the server's facts, disk and Luna meters, requests by route, GitHub.
- **Actions**: the command list, the typed word for actions that change something outside, and the output.

Motion never shows a number the data doesn't hold. A number that counts up shows its exact value once it is within 0.2% of it, and `motion: false` (the tests) draws values at once.

## Related code and tests

- [scripts/lib/control-center/](../scripts/lib/control-center/): `center.mjs`, `live.mjs`, `ops.mjs`, `analytics.mjs`, `findings.mjs`, `github.mjs`, `actions.mjs`, `tui-view.mjs`
- [scripts/control-center.mjs](../scripts/control-center.mjs), [scripts/control-center-tui.mjs](../scripts/control-center-tui.mjs), [scripts/control-center/](../scripts/control-center/)
- [test/control-center.test.mjs](../test/control-center.test.mjs): the analytics against the warehouse's rows, findings, test-run handling, the runner's guards, the web page's request checks, the usage server reading, and the terminal screen (Node 24)
