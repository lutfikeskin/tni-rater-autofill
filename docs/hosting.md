# Hosting: updates to the agents, logs back to TNI

Read this for collection-server configuration, deployment, or log transport operations. Extension updates go through the Chrome Web Store ([store release](chrome-web-store.md)). For how feedback becomes candidate rules, use [learning](learning.md); for pre-release checks, [testing](testing.md).

```mermaid
flowchart LR
  subgraph Agents["Agents' Chrome"]
    EXT["Rater Autofill<br/>(Chrome Web Store)"]
  end
  DEV["npm run package<br/>upload the zip"] --> CWS["Chrome Web Store<br/>(private / unlisted)"]
  CWS -- "auto-update within hours" --> EXT
  EXT -- "usage events every minute<br/>(HTTPS, upload token)" --> RW["Railway: usage-server<br/>volume /data/events/*.jsonl"]
  RW -- "export (admin token)" --> GH["Daily review, 09:00 Istanbul<br/>npm run daily (maintainer computer)<br/>or the GitHub Action"]
  GH --> OUT["Review + issue comment for reported problems,<br/>uncovered questions or two quiet days"]
```

## Usage server: Railway

| | |
| --- | --- |
| Project | `tni-rater-autofill` (workspace "lutfikeskin's Projects") |
| Service | `usage-server`, built from `server/Dockerfile` (`RAILWAY_DOCKERFILE_PATH`) |
| URL | https://usage-server-production.up.railway.app (`/v1/health`) |
| Storage | volume `usage-data` mounted at `/data` (one JSONL file per day received) |

| Variable | What it does |
| --- | --- |
| `RATER_TOKEN` | The upload token, also built into the extension. Required: bound to anything but loopback without it, the server refuses to start. |
| `RATER_ADMIN_TOKEN` | Reading the logs (`/v1/export`: streamed day by day, gzipped for a client that sends `Accept-Encoding: gzip`, with its uncompressed size in `x-export-bytes` so a client can tell a cut-off export; `npm run pull` checks it), `metrics` on `/v1/health`, pushing sales rows. |
| `OPENAI_API_KEY` | TNI's key for Luna and the decisions proxy; without it `/v1/luna` and `/v1/decisions` answer 501. |
| `RATER_LUNA_DAILY_LIMIT`, `RATER_LUNA_DAILY_TOKENS` | Luna's requests and tokens a UTC day, all agents together (default 5000 and 10,000,000; `0` refuses every request). |
| `RATER_DECISIONS_DAILY_LIMIT`, `RATER_DECISIONS_DAILY_TOKENS` | The same for `/v1/decisions` (default 10,000 and 50,000,000; `0` disables). |
| `GOOGLE_ADDRESS_KEY`, `RATER_ADDRESS_DAILY_LIMIT` | Google Address Validation for `/v1/address` (without the key it answers 204); calls a day, default 2000, `0` disables. |
| `RATER_DASHBOARD_TOKEN` | The [live usage page](#live-usage-page)'s password; without it the page is off. |
| `RATER_TEST_INTAKES` | Intake fingerprints the page counts as test runs. |
| `RATER_MIN_FREE_MB` | The [disk guard](#upload-limits-and-the-disk-guard), default 500, `0` off. |
| `RATER_EXTENSION_IDS` | Comma-separated Chrome extension ids whose pages get the browser preflight (the store item's and the unpacked copy's `cbpjccegchfackokbiogplhdekblkccj`); unset, any extension. TNI's extension needs none: its host permission lets its requests through. |
| `HOST=0.0.0.0`, `DATA_DIR=/data`, `PORT=8787` | Set on Railway. The image sets `RATER_CLIENT_IP_HEADER=x-real-ip`, which Railway's edge sets to the client's address; without it every agent would share the edge's address for the upload limits. |

The extension sends to this server by default (`DEFAULT_SERVER`, `DEFAULT_TOKEN` in `sidepanel/usage-log.js`); an agent's own Server setting overrides it, and a blank one turns uploads off. Harnesses that load the packaged extension must set that Server to a local server first (`npm run e2e:extension` does), so test runs stay out of the pilot's data. The upload token can only add events, which the server cleans; reading them back needs the admin token, kept in Railway, in the repository secret `RATER_ADMIN_TOKEN`, and on the maintainer's computer in `~/.config/tni-rater/admin-token`.

### Luna through the server

With no OpenAI key of their own, agents' panels send Luna requests to `/v1/luna` with the upload token, and the server adds `OPENAI_API_KEY`. It passes on only a request shaped like the panel's (`lunaRequestError` in `server/index.mjs`) and neither stores nor logs the request or the answer. The server's key refused or out of credit answers 424, so the panel says to tell TNI rather than to check a key; OpenAI too slow answers 504 before the panel's own wait ends. A server whose request bound is raised is deployed before the panel that uses it.

What bounds the spending: the upload token ships in the extension, so it is not a secret, and the check fixes the model and the request's size, not its instructions, so a leaked token can ask questions of its own and use up the day's limit for every agent. The daily request limit and token budget (counted on the volume, `DATA_DIR/luna/`, so a redeploy goes on from them) bound a day; the money the key can reach bounds the rest. Give the key its own OpenAI project, and on prepaid credit keep auto-recharge off, so an empty balance stops it. An OpenAI spend alert only sends an email; check whether a limit there also stops requests before relying on it. To stop Luna at once, set `RATER_LUNA_DAILY_LIMIT` to 0 or remove `OPENAI_API_KEY`. Rotating the key is a variable change and a redeploy, with no extension release.

Release order: set `OPENAI_API_KEY`, deploy the server, check it (`node scripts/server-check.mjs` says `same`), then release the extension. Suggestions are on by default, so an extension released first asks a server without the route or the key on every page.

### Decisions proxy and address standardization

`POST /v1/decisions` proxies OpenAI's Decisions API with the same key and upload token, only for requests matching `decisionsRequestError`, under its own daily limits. `POST /v1/address` ([address.mjs](../server/address.mjs)) standardizes garaging addresses through Google's Address Validation API on intake load; results are cached in memory only, and street, city and ZIP are never logged. Without its key it answers 204 and the extension falls back to local parsing silently. Deploy the server with the key set and check it before releasing a build that calls `/v1/address`; set a daily limit to `0` to switch either off without a release.

### Storage and backups

The extension deletes its copy of an upload once the server answers 200, so the server flushes the day file (and its folder) to the volume before that answer; a failed flush answers 500 and the extension sends the events again, so readers de-duplicate by id. For business analysis, `npm run warehouse` copies the pulled log into a DuckDB file on the maintainer's computer ([quoting history database](quoting-history-database.md)); this volume stays the only full copy of the log.

**Backups.** Railway's Hobby plan has no volume backups. The maintainer's computer keeps a daily copy instead: `~/.config/tni-rater/backup-usage-server.mjs`, a standalone script outside the repository, pulls `/v1/export` with the admin token into `~/Backups/tni-usage-server/<UTC day>/events/*.jsonl`, refuses an export that was cut off, keeps the last 14 copies and logs each run to `backup.log` there. A Windows scheduled task runs it every day at 12:00. To restore, deploy the server and push a copy back: `npm run push-logs -- ~/Backups/tni-usage-server/<UTC day>/events` (events already stored are skipped by id). Luna's day counts are not copied: a lost day file is counted again from 0.

### Upload limits and the disk guard

The upload token ships in the extension, so `/v1/events` bounds what one address can send and stops taking uploads before the volume fills (`UPLOAD_LIMITS` and `MIN_FREE_MB` in `server/index.mjs`). The per-address buckets sit well above the panel's busiest use, as an office's agents may share one address. Over a limit the answer is 429; while `DATA_DIR` has less than `RATER_MIN_FREE_MB` free, every upload answers 507 and stores nothing, and the log says `DISK LOW`. The extension keeps refused events queued (20,000, then it drops the oldest and logs `usage_lost`). On `DISK LOW`, grow the volume in Railway (or free space on it) before the agents' queues fill.

### Deploying

Redeploy after a server change is merged: `npm run deploy:server` (`scripts/deploy-server.mjs`), with Railway's CLI signed in and linked to the project. `railway up` uploads the working tree as it is, on whatever branch it is (other sessions switch branches in the main checkout), so the script deploys only `origin/main` as merged and refuses uncommitted changes to the files the image is built from. It waits for production `/v1/health` to name this checkout's server; `--dry-run` only checks. A failed build leaves the previous deployment serving.

After a merge to `main` that changes what the image is built from, [deploy-server.yml](../.github/workflows/deploy-server.yml) runs the same script on GitHub, one deploy at a time. It needs the repository secret `RAILWAY_TOKEN`, a Railway project token for the production environment; without it the job says `RAILWAY_TOKEN is not set: nothing deployed` and succeeds, so deploy by hand. Actions → Deploy usage server → Run workflow deploys `main` again on demand.

Before deploying, confirm `RATER_TOKEN` is set: the server fails closed, refusing to start an open upload endpoint, which on Railway is a failed deployment with the previous one still serving. `npm run server` on this computer needs no token. `/v1/health` answers `{ ok, server, schema }` to anyone; `node scripts/server-check.mjs` compares `server` (a hash of the files the image copies) with this checkout, and should say `same` after a deploy.

The container runs as root, the image's default. Running it as the image's `node` user is the intended hardening, held until the volume's ownership is verified: Railway mounts `/data` root-owned, and a non-root process that can't write there would answer every upload with 500 rather than fail safe. Before adding `USER node` to `server/Dockerfile`, check `ls -ld /data` and a test write as `node` in the running container (or add an entrypoint that chowns `/data` first), then redeploy and confirm `/v1/events` still stores an event.

### The event contract and release order

The event types and the fields each keeps are one module the extension and the server both import, `src/usage-schema.js`; the server checks every value's shape itself (`COMMON_SHAPES`, `PROFILE` in `server/index.mjs`) and names what it dropped on the stored event (`dropped`). An older server drops fields it doesn't know and refuses events of a newer `SCHEMA_VERSION` than its own, which then wait on agents' computers. So **deploy the server before the extension that sends a new event type or field**, and soon after. The release workflow holds you to it: its `schema` job (`scripts/schema-gate.mjs`) reads the server's public `/v1/health` and attaches the version's zip only once the server's `schema` is at least the tagged commit's `SCHEMA_VERSION`, waiting up to 20 minutes for a deploy of the same push; otherwise the job fails, and the version's GitHub Release stands without its zip. After the deploy, re-run **all** jobs of that run: re-running only the failed ones a day later finds no packaged zip (kept one day), while the tag and attach jobs leave what already exists as it is. `node scripts/schema-gate.mjs` asks the same by hand. A change to the contract changes its fingerprint, and `test/consistency.test.mjs` fails until `SCHEMA_VERSION` is raised and the new fingerprint added; a tighter shape check alone needs no new version. The server accepting `intake_profile` fields collects nothing until an extension sends them; an extension that sends new profile fields is released only after the privacy policy names them.

### Logs and counters

Each log line is one JSON object (`logLine` in `server/index.mjs`), so Railway's log search filters by field (`@level:error`, `@route:/v1/luna`, `@status:507`). Lines carry names, counts and ids only: never a token, an event's or a Luna request's content, OpenAI's answer, or an error's message. With the admin token, `/v1/health` adds `metrics` since the process started (requests, exceptions, events, refusals) and the disk and Luna's day as they are now:

```bash
curl -H "authorization: Bearer $RATER_ADMIN_TOKEN" https://usage-server-production.up.railway.app/v1/health
```

## Live usage page

`/dashboard` on the usage server (https://usage-server-production.up.railway.app/dashboard) shows how agents are using the extension, for the maintainer only: totals, per agent, carrier and version, the AI assistant per model (reviews, what agents did with its answers, how its picks and the Decisions cross-check compare with the answers quotes kept), and the latest quotes, fills, errors, problem reports and unfamiliar questions (`server/dashboard.mjs`). The AI section is a live approximation; `npm run ai:cases` ([learning](learning.md)) is the exact count. Its numbers use the review's definitions, copied into the server because its image has no `scripts/`. Test runs are left out: intakes marked as a test, and the fingerprints in `RATER_TEST_INTAKES` (as in the local `reviews/test-intakes.txt`). Without that variable the maintainer's own unmarked test quotes count as agents' work. The page shows what the events hold, initials and redacted labels and report texts included.

**Its password.** Set `RATER_DASHBOARD_TOKEN` in the `usage-server` service's Variables (a random value of at least 16 characters, for example from `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`), keep it in your password manager, and redeploy. Unset or shorter, `/dashboard` answers 404. The browser asks for a user name and password: any user name, the token as the password (a script may send `Authorization: Bearer <token>`). It is its own secret: neither the upload nor the admin token opens the page, and it never opens the export. Rotating it is a variable change and a redeploy.

Locally: `RATER_DASHBOARD_TOKEN=<16+ characters> npm run server` (PowerShell: set `$env:RATER_DASHBOARD_TOKEN` first), then http://127.0.0.1:8787/dashboard, on whatever is in `server-data/events/` (`npm run pull` fills it).

### Sales page

`/dashboard/sales` (`server/sales.mjs`), behind the same password, shows which quoted clients bought. The server never calls Bitrix: the maintainer's computer builds the rows in the warehouse ([Sales](quoting-history-database.md#sales)) and sends them:

```bash
npm run bitrix && npm run warehouse && npm run push-sales
```

`npm run push-sales` ([sales-push.mjs](../scripts/sales-push.mjs)) sends, with the admin token, per quote since agents started (test runs left out): its session id, start time, the agent's initials, the deal's id and stage name, and its outcome; no name, contact or note. The server keeps only the last push, refuses one out of shape whole, and the upload token and dashboard password can't push. The page is as fresh as the last push.

## Logs on your computer

```bash
npm run pull                         # all events -> server-data/events/
npm run pull -- --since 2026-10-01
npm run pull -- --allow-shrink       # overwrite a local day file that has more events than the export
npm run review                       # then the usual review
npm run push-logs -- some/export.json   # an agent's exported log, or an old local server's folder
```

`npm run pull` is whole-or-nothing: a bad line, or a downloaded day with fewer events than the local file, stops it before anything is written. Pass `--allow-shrink` only when a shorter day is expected (after a server-side cleanup).

## Daily review

Every morning the daily review downloads the log and reviews the events received since the last successful run began downloading, so none is in two reviews. When something is new, it comments on the open issue labelled `daily-review`, or opens one: problem reports, questions without a rule first seen in the period, alerts (`ALERTS` in `scripts/lib/daily.mjs` and `DRIFT` in `scripts/lib/drift.mjs`, for the maintainer to tune: the drift canary says a mapped question the store pages stopped showing, and a mapped choice whose options changed or whose fixed answer matches none), a deployed server that isn't the repository's (redeploy it), two days without any event, and a run that couldn't finish. Nothing new, no comment. Closing the issue says it's been read. The review does not implement or deploy corrections.

**Never the report's text: the repository is public.** A problem report's text is read on the dashboard or in a review on the maintainer's computer. Anyone with the upload token can write what the comment quotes (initials, page, captions, and a drift alert's options: only ones that several installs' quotes show and that carry no `[client]` mark or address), so each is posted as bounded inline code with every `@` broken, so no one, Claude included, is mentioned (`untrusted` in `scripts/lib/daily.mjs`).

The workflow leaves the maintainer's test quotes out only when the repository secret `RATER_TEST_LIST` holds the text of the git-ignored `reviews/test-intakes.txt` (PDF fingerprints and `agent:` lines); without it, its review counts them as agents' work and says "No test-run list". Update the secret when the list changes:

```bash
gh secret set RATER_TEST_LIST < reviews/test-intakes.txt
```

### On the maintainer's computer: `npm run daily`

`npm run daily` (`scripts/daily.mjs`) does the workflow's steps on any computer: the server check, `npm run pull`, the review, and the comment. It needs Node 22, the admin token (`RATER_ADMIN_TOKEN` or `~/.config/tni-rater/admin-token`), and `gh auth login` as an account that can comment on the repository's issues.

```powershell
npm run daily                                          # a dry run: prints the comment, posts nothing
npm run daily -- --post                                # posts it, since the last run here
npm run daily -- --post --since <ISO time>             # the first real run here only (below)
npm run daily -- --no-pull --data path\to\server-data  # a dry run on a log as it is
```

It posts only with `--post`, and `--post` runs only in the main checkout, on the default branch, level with `origin`: the server check and the review use that checkout's code. `reviews/daily/state.json` (git-ignored) says where each local run starts, written only after a post succeeded.

Taking over from the workflow: the first real local run needs `--since` once, from `node scripts/daily-issue.mjs since` (where the workflow's last successful run stopped); if Actions shows no successful run on `main`, leave `--since` out and let the state file say where to start. Don't pass `--since` again once the state exists, except to review a period on purpose. Taking back: start the workflow's first run by hand with the `since` in the local state file, and remove the local schedule.

Schedule it on Windows only while the workflow can't run (both would post), from PowerShell in the main checkout:

```powershell
$at       = [DateTime]::UtcNow.Date.AddHours(6).ToLocalTime()   # 06:00 UTC, in local time
$action   = New-ScheduledTaskAction -Execute (Get-Command node).Source -Argument 'scripts\daily.mjs --post' -WorkingDirectory (Get-Location).Path
$trigger  = New-ScheduledTaskTrigger -Daily -At $at
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName 'TNI daily review' -Action $action -Trigger $trigger -Settings $settings
```

`Unregister-ScheduledTask -TaskName 'TNI daily review'` removes it. Use one schedule, never two.

### On GitHub: the workflow

[daily-review.yml](../.github/workflows/daily-review.yml) runs every day at 06:00 UTC, which GitHub often starts hours late, and on demand (Actions → Daily review → Run workflow, optionally with a start time). The review itself stays on the runner, since the repository is public: the run's summary shows counts only, and nothing is kept as an artifact.
