# Status page

The public status page of Safenet staking, at `status.safenet.cobuilders.xyz` once deployed. It is
[Gatus](https://github.com/TwiN/gatus) v5.38.0, pinned by digest in the `Dockerfile`, with
`config.yaml` from this directory. It checks each production service, most every one to five
minutes, keeps the uptime, alerts Slack and the on-call webhook, and serves the page and a public
API.

The header shows the web app's icon and links to the app. `config.yaml` carries the icon as a
data URI, a copy of `apps/web/public/apple-touch-icon.png`, so the page shows it while the web
app is down. `tools/__tests__/status-config.test.mjs` holds the copy to the file. The browser
tab's icons are the web app's own files, by URL. Gatus takes a URL or a path there and writes it
into an `href`, where its template replaces a data URI with a placeholder.

The Availability workflow (`.github/workflows/availability.yml`) still runs every six hours. It
does what Gatus cannot: it fetches the entry script that the index names, and it reads the CID
from a response header.

## What is checked

| Group | Check | Every | Healthy when | Severity |
|---|---|---|---|---|
| Web | Web app (safenet.cobuilders.xyz) | 1 min | 200, the title, an entry script under `assets/` | P1 |
| Web | Web app via ENS (safenet.cobuilders.eth.limo) | 2 min | the same | P1 |
| Distribution | IPFS gateway Filebase | 5 min | `/ipns/safenet.cobuilders.eth/index.html` answers 200 with the title | P2 |
| Distribution | IPFS gateway Orbitor | 5 min | the same | warning |
| Distribution | npm @cobuilders/safenet-cli, npm @cobuilders/safenet-mcp | 12 h | the registry answers the package's `latest` dist-tag with its name: the package is installable. It does not check which version `beta` names | P2 |
| API | API health | 5 min | `/v1/health` answers 200 with `"status": "ok"` | P1 |
| API | API validators | 2 min | `/v1/validators` answers 200 with a JSON array whose first element has an `address` | P1 |
| Alerts | Alerts health | 2 min | `/health` answers 200 with `"healthy": true` | P1 |
| Indexing | Mainnet subgraph (Network), Gnosis subgraph (Network) | 5 min | the Network gateway answers `_meta` with a block and `hasIndexingErrors: false` | P2 |
| Monitoring | Status page disk | 10 min | `df` gives a share for the volume that holds the status page's own data, and it is under 80 % | warning |

Three suites check correctness. Gatus alerts on them but keeps no uptime for them:

| Group | Suite | Every | Healthy when | Severity |
|---|---|---|---|---|
| Web | ENS and Vercel serve the same release | 5 min | eth.limo serves the same `index.html` as Vercel, byte for byte | P2 |
| Indexing | Mainnet subgraph is fresh | 10 min | the Network subgraph answers at the chain's finalized block, by hash | P2 |
| Indexing | Gnosis subgraph is fresh | 10 min | the same on Gnosis | P2 |

`tools/__tests__/status-config.test.mjs` fails when `packages/core` changes a subgraph ID, a
gateway, the ENS name or a public RPC and `config.yaml` does not follow.

No Studio deployment is checked. Studio deleted the versions `packages/core` once named on
2026-12-04, and every reader now uses the Network gateway. The test fails when `config.yaml` names
Studio.

### How a release is followed

Nothing changes here after a release. No CID is configured:

- The two web checks and the ENS suite compare what the origins serve. A release moves Vercel,
  then the ENS name, so the suite fails only if the two stay on different releases for three runs.
- The gateways resolve `/ipns/safenet.cobuilders.eth`, so they serve the CID the name points at.

### Limits of what Gatus can check

- Gatus reads the status, the body and the time. It cannot read a response header such as
  `x-ipfs-roots`, and it cannot fetch a URL taken from a body, such as the entry script. The
  Availability workflow does both every six hours.
- Gatus cannot compute an age from a timestamp. So freshness uses the chain's finalized block:
  the subgraph must have indexed it. That bounds the lag to finality, about 15 minutes on Mainnet
  and about 3 on Gnosis. The finalized block comes from the first public RPC in `packages/core`.
  When that RPC is down, the freshness suite fails at its first step and sends no alert.
- A gateway check proves that the gateway resolves the ENS name and serves the release. A gateway
  that serves CIDs but cannot resolve ENS names fails it.
- The webhook payload carries no error text. Gatus escapes almost nothing it substitutes, so an
  error message could make the JSON invalid and lose the alert. The page shows the errors.
- When an alert cannot be delivered, Gatus logs the Go error, which names the URL it posted to.
  For Slack, that URL is the webhook and its credential. Treat the Railway logs as secret, and
  rotate the Slack webhook if they leak.
- Every check runs from Railway. A network outage there counts as downtime of every service.
- Gatus cannot read a disk. So `start.sh` also runs a small web server on the loopback interface
  of the container, and `disk-usage.sh` answers the share of `/data` in use, from `df`. Gatus's
  image holds only its binary, so the `Dockerfile` adds busybox for the shell, `df` and the
  server. The check is on the public page, as every Gatus check is.

## Alerts

| Severity | Where | After | Meaning |
|---|---|---|---|
| P1 | Slack and the on-call webhook | 3 failures in a row (2 for API health) | users cannot reach the web app, the API or alerts |
| P2 | On-call webhook | 3 failures in a row (1 for npm) | a supporting service is down: an IPFS gateway, a subgraph, an npm package |
| warning | On-call webhook | 4 failures in a row | Orbitor's gateway, which answers 504 now and then |
| warning | On-call webhook | 2 failures in a row, 10 minutes apart | the status page's volume is 80 % full or more, or its usage cannot be read |

Each alert also goes out when the check recovers, after 2 successes in a row. Gatus waits for the
threshold before it alerts, but the page and the uptime count every failed check.

The on-call webhook receives one JSON object per alert, with the header
`Authorization: Bearer <ALERT_WEBHOOK_KEY>`:

```json
{"source":"safenet-status","severity":"P1","status":"triggered","group":"Web","name":"Web app (safenet.cobuilders.xyz)","url":"https://safenet.cobuilders.xyz/","description":"P1: users cannot reach this service"}
```

`status` is `triggered` or `resolved`. `severity` is `P1`, `P2` or `warning`.

## Environment

Set these on the Railway service. Never write a value in this repository.

| Name | Required | What it is |
|---|---|---|
| `GRAPH_API_KEY` | yes | The Graph gateway key for the subgraph checks. Gatus sends it in a header, never in a URL, so the page and the alerts do not show it |
| `SLACK_WEBHOOK_URL` | in production | A Slack incoming webhook, for P1 alerts. Staging runs without it |
| `ALERT_WEBHOOK_URL` | yes | The on-call webhook, for every alert |
| `ALERT_WEBHOOK_KEY` | yes | The bearer token the on-call webhook expects |
| `GATUS_SQLITE_PATH` | no | The SQLite file. Default `/data/gatus.db`, on the volume |
| `PORT` | no | Railway sets it. Default 8080 |

Without a Slack or on-call webhook URL, Gatus starts and ignores that provider: it logs
`ignoredProviders=[...]` and sends nothing there. A staging service can therefore run with no
Slack webhook. Without `ALERT_WEBHOOK_KEY`, Gatus still posts to the on-call webhook, with an
empty bearer token; set the key so that the webhook accepts the alerts. Without `GRAPH_API_KEY`,
the Network checks and the freshness suites fail. `check-config.sh` starts Gatus with every
variable, then without Slack and the webhook key.

## Deploy on Railway

Railway's settings for the service are in `.railway/railway.ts`: the repository, the branch `main`
and the root directory `ops/status` it deploys from, the Dockerfile build, the health check on
`/health`, and the volume `gatus-volume` at `/data`, 5 GB. It also sets a watch path: once
applied, Railway deploys on a push only when the push changes a file under `ops/status`. Railway
does not read that file on a deploy, and a new service cannot use a `railway.toml`. The Railway
CLI compares the file with the linked project and applies the difference. The file imports
`railway/iac`, which `pnpm install` at the repository root provides. Use a CLI that has
`railway config`; 5.71.0 was used here.

1. Create a project with a service named `gatus`, connect the service to this repository on the
   branch `main`, and set its root directory to `/ops/status`. Railway builds the `Dockerfile` it
   finds there. Railway deploys on a push only when a member of the project has a GitHub account
   with access to the repository. The file names the same repository, branch and root
   directory, so the plan keeps them; whether an apply can make the connection by itself has
   not been tried.
2. Set the variables in [Environment](#environment). The apply in step 4 deploys, and Gatus
   checks at start-up: without `GRAPH_API_KEY`, it records failures of the subgraph checks.
3. In `ops/status`, run `railway link` and choose that project, then `railway config plan`. Read
   the plan: it must set or keep the health check, and add or keep the volume. Stop if it marks
   any change as destructive. Without the volume, a redeploy deletes the uptime history.
4. Run `railway config apply`. Railway redeploys the service. From then on, a deployment goes live
   only once Gatus answers `/health`, and one that does not answer within 60 seconds fails.
   Railway stops the running deployment first, because two cannot mount the volume, so every
   deploy has a short gap.
5. Under Networking, add the custom domain `status.safenet.cobuilders.xyz`. Railway shows a
   CNAME target. At GoDaddy, in the DNS of `cobuilders.xyz`, add a CNAME record with the name
   `status.safenet` and that target. Railway issues the certificate once the record resolves.
6. Set the repository variable `STATUS_URL` to `https://status.safenet.cobuilders.xyz`, for the
   weekly export.

After a change to `.railway/railway.ts`, run the plan and the apply again, and stop if the plan
marks any change as destructive.

Production is the project `safenet-status`, made on 2026-12-14. The apply of that day created
its 5 GB volume and set the builder and the health check, and the service was then connected to
the repository by hand. On 2026-12-14 the plan there, with the file as it is now, showed one
change, the watch path. Until an apply sets it, every push to `main` deploys the page, with the
short gap of step 4. So does the merge of a change to this directory, watch path or not.

Staging is the project `safenet-status-staging`. It is deployed with `railway up` from a
checkout and has no repository, and its volume is 50 GB, Railway's default there. Railway cannot
make a volume smaller. So on staging the plan shows the repository as a change and marks the
size, 50000 to 5000 MB, as destructive: do not apply the file there.

To grow a volume, raise `sizeMB` above the live size, run the plan, and apply only if it marks no
change as destructive. [Disk](#disk) says what the volume holds.

To check a change before it merges, run `bash ops/status/check-config.sh`. It needs Docker and no
secret. CI runs it as the `status-config` job of `ci.yml`.

### Announcements

Gatus can show a notice above the checks, for planned maintenance or an incident. Add a
top-level `announcements` list to `config.yaml`, not under `ui`, then redeploy:

```yaml
announcements:
  - timestamp: 2026-12-01T10:00:00Z
    type: warning # outage, warning, information, operational or none
    message: Planned maintenance of the alerts Worker, 10:00 to 10:30 UTC.
```

## Retention and the uptime record

Gatus v5.38.0 keeps, per check (`storage/store/sql/sql.go`):

- uptime by the hour. Gatus can merge older hourly entries into daily entries, and deletes
  entries after about 30 days. So the page and the API show 30 days at most;
- the last 1,500 results (`maximum-number-of-results`), about a day for a check every minute;
- the last 1,000 changes of state (`maximum-number-of-events`), with no age limit.

Those two keys, under `storage` in `config.yaml`, are the only retention settings Gatus has; its
defaults are 100 and 50. The uptime periods are constants in its source.

### Disk

Gatus deletes a check's oldest rows once it is more than 10 over a limit, so the number of rows
has a ceiling. Measured on staging on 2026-12-14, six days after the first deploy, from inside
the container:

- `gatus.db` 7.9 MB, `gatus.db-wal` 4.2 MB and `gatus.db-shm` 32 KB: 12 MB of files. The WAL was
  at 1,000 pages, where SQLite checkpoints by default;
- `df`: 13.6 MiB used of 45.5 GiB;
- the filesystem had written 2.0 GiB since it was made;
- Railway's disk metric for the same volume: 943 MB. It read 778 MB in the volume's first hour,
  and has grown by about 26 MB a day since.

So Railway's metric does not measure the files, and what it counts was not found out. These are
inferences, not verified:

- The 778 MB matches the inode tables of this filesystem, 3,055,616 inodes of 256 bytes, which
  ext4 writes when a volume is new. `df` shows 1.0 GiB less than the volume's 50,000 MB, which
  fits those tables and a 256 MiB journal.
- The growth may be that journal, written through once. If so, the metric levels off near
  1.05 GB on this volume. If it still grows after 2026-12-20, the cause is something else.
- The files are expected to stay small for a year, because the limits cap the rows. Six days
  were measured, not a year.

The check "Status page disk" reads `df`, the files' view, and warns at 80 %. It does not read
Railway's metric, and what happens to writes when that metric reaches the volume's size is not
known. Look at the metric in Railway after a month of production.

Gatus alone cannot show 12 months. `.github/workflows/uptime-export.yml` runs every Monday and on
demand. It reads the public API at `STATUS_URL` and writes a JSON and a Markdown report as an
artifact. Per check, the report has:

- Gatus's uptime for 24 hours, 7 days and 30 days: successful checks over all checks;
- the share of time healthy, from the changes of state, for the last 8 days, the month to date
  and the previous month, with how much of each window the data covers. Time before the oldest
  change Gatus kept counts as not observed, never as up or down. This figure is an estimate:
  Gatus records no change while it is down itself, so a check keeps its last state through an
  outage of the status page;
- each period of downtime in the last 8 days.

The report flags every row below 95 %, the row "Monitoring / Status page disk" included. That
row is the status page's own disk, not a service: the target does not apply to it.

The 8-day window overlaps the run before by one day, so a run up to a day late loses nothing.
After a missed run, the list of downtime has a gap; the two month windows still cover it.

With the repository variables `CLOUDFLARE_ACCOUNT_ID` and `ALERTS_D1_DATABASE_ID`, and the
repository secret `ALERTS_D1_READ_TOKEN`, a Cloudflare token that can only read D1, the export
also adds the alerts Worker's own poll report (`apps/alerts/README.md`). Without them, the run says
so and skips that part. The report covers the same three windows. It counts a missing five-minute
slot as downtime, so a month in which the Worker was first deployed shows the time before the deploy
as down.

GitHub keeps an artifact for 90 days at most. So the long-term record is the sequence of exports,
and each one must be kept somewhere else within 90 days, for example on the COB-539 issue in
Linear. The workflow writes nothing to the repository.

A red export run opens a `ci-red` issue, as the other scheduled workflows do. It is red until
`STATUS_URL` is set.

## Query budget

At these intervals, the status page sends about 26,000 queries a month to the Network gateway:
two checks every 5 minutes and two freshness queries every 10 minutes. The API's `/v1/health`,
checked every 5 minutes, sends about 17,000 more, from the API Worker's own key.
