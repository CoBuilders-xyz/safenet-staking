# CLAUDE.md — safenet-staking

A pnpm and Turborepo monorepo. `apps/web` is the Safenet staking interface.
`packages/subgraph-mainnet` and `packages/subgraph-gnosis` index the Safenet contracts on each
chain. `packages/core` holds the constants all of them read.

The authoritative in-repo sources are `packages/core` for every address, start block and ABI, and
`pnpm metrics` for the numbers.

## Non-negotiables

**Never type a hex address, a start block, an event signature, or a programme date anywhere
except `packages/core`.** Import them. This is the single rule that keeps agents from hallucinating
constants that look plausible and are wrong.

**No source file is authoritative for ABIs. Only the chain is.** The deployed Safenet contracts
match neither published branch of `safe-research/safenet`. If `verify:abis` fails, do not "fix"
a signature by reading a git branch. Recover the real signature from the chain.

**State inferences as inferences.** If you have not verified something against a primary source,
say so. Code comments, documentation and git branches go stale. The chain and SEF's published
data are the primary sources.

## Commands

Every package implements the same five. Turborepo fans them out.

| Verb | What it does |
|---|---|
| `pnpm bootstrap` | Runs `scripts/setup.sh`: checks tools, writes `.env.ports`, installs, then links Vercel and pulls `.env.local`. Safe to re-run. **Not `setup`: that is a pnpm builtin that edits your shell rc.** |
| `pnpm dev` | Starts the web app's Vite dev server, type-watches `packages/core`, and regenerates the subgraph manifests and types. |
| `pnpm build` | Builds all packages. |
| `pnpm test` | Unit tests: Vitest in `apps/web`, matchstick in both subgraphs, node:test in `packages/core`, `packages/cli` and `packages/mcp`, and node:test for the root `tools/` through `test:tools`. The `packages/core` tests live under `src` and `scripts`, and its script fails when it finds no test file. `packages/cli` also has Mainnet smoke tests and fork tests that skip here, and `packages/mcp` Mainnet smoke tests; see `test:smoke` and `test:fork`. |
| `pnpm check` | Lint, the browser-safety check, then each package's check. In `apps/web` that first fails if the committed GraphQL types differ from a fresh `pnpm codegen` or if a translation catalogue misses a key, keeps an unused one or changes a placeholder, then lints and type-checks. Run it before every commit. |

This file gives no test counts, because they change with every pull request. Run the suite for
the current count.

Scope to one package with `pnpm --filter <name> check`. The names are
`@cobuilders/safenet-core`, `@cobuilders/safenet-cli`, `@cobuilders/safenet-mcp`,
`@cobuilders/safenet-snapshots`, `@cobuilders/safenet-web`, `@cobuilders/safenet-subgraph-mainnet` and
`@cobuilders/safenet-subgraph-gnosis`.

Specific commands, only where they apply:

| Command | Where | What it proves | Today |
|---|---|---|---|
| `pnpm test:coverage` | root, `packages/cli`, `packages/mcp` | The unit tests of the CLI and the MCP server, without the smoke and fork suites, cover at least 80 percent of their lines, by Node's built-in coverage. A source file no test loads fails the run unless the package names it as unmeasured | works; in the CI `test` job |
| `pnpm verify:abis` | `packages/core` | The high-frequency event signatures still match the chain. It scans a recent window and, when an event is quiet there, widens back in doubling steps to a ceiling of about 11.5 days on Gnosis and 14 on Mainnet. It prints how many blocks ago each event was last seen, and fails only when the ceiling holds no log of it: NO MATCH when the contract emitted other logs, NO ACTIVITY when it emitted none. Since 2026-10-23, a contract of a programme that has ended, as `packages/core` records it, is scanned back from that programme's last block instead of the chain head, and matches as `match (programme ended)` | works |
| `pnpm verify:abis:deep` | `packages/core` | Every signature, including rare events, scanned from each deploy block | needs the archive `MAINNET_RPC_URL` from `pnpm env:pull` |
| `pnpm metrics` | `packages/core` | The 24 metrics, computed against live chains and compared with SEF's published JSON. Writes `packages/core/.metrics/`, which is git-ignored | needs an archive node. With public RPC only, it stopped on a failed Mainnet log range when this file was written |
| `pnpm check:browser` | root | `apps/web/src` reads no `process.env`, and a built bundle contains no value from `.env.local` other than the public `VITE_` ones | works, part of `check` |
| `pnpm test:smoke` | root, `packages/cli`, `packages/mcp` | Each of the six read commands runs against Mainnet through the real entry point; the MCP server, started over stdio, answers `status` and `validators_list` | needs the archive `MAINNET_RPC_URL`; runs nightly. Skipped, with the reason, everywhere else |
| `pnpm test:smoke:web` | root, `apps/web` | A deployment, `SMOKE_URL` or else `PRODUCTION_URL` (`apps/web/e2e/smoke/target.ts`), in Playwright, with no wallet and no mocks: the index answers with the title, the Overview shows a total staked figure that is not "Unavailable", the validators list shows a validator, the Rewards page shows the Programme section without its load error, and `manifest.json` carries `name`, `description` and an `iconPath` that answers as an image; its CORS header only on `PRODUCTION_URL`, the Safe App origin. Fails with a message when neither URL is set | needs `PRODUCTION_URL`; nightly in `nightly.yml`, and alone by a dispatch with `suite: web-smoke`; in `release.yml` on the new CID through Orbitor's gateway, because Filebase sends `default-src 'self'` and the app cannot run there. On 2026-10-27, 3 of 5 passed against production: the Rewards page showed its load error, and the deployed manifest had no `iconPath` yet |
| `availability` | `apps/web`, through `pnpm --filter` | The production deployment at `PRODUCTION_URL` answers with the title of `apps/web/index.html` and serves the entry script its index names. The ENS name through eth.limo serves the same `index.html` and names its CID in `x-ipfs-roots`. Each gateway in `IPFS_GATEWAYS` serves `index.html` of that CID with the same title. The validator API (`VALIDATOR_INFO_URL`) answers `/v1/health` with status "ok" and a non-empty list, and the alerts Worker (`ALERTS_API_URL`) answers `/health` healthy. Writes a table to the job summary | needs `PRODUCTION_URL`, `VALIDATOR_INFO_URL` and `ALERTS_API_URL`; every six hours in `availability.yml`, and on a pull request that changes the check. On 2026-11-27 all 10 checks passed against production |
| `pnpm test:e2e` | `apps/web` | The interface behaves, against mocked RPC. Playwright. Includes axe against WCAG 2.2 AA on every route; a serious or critical violation fails it (`apps/web/ACCESSIBILITY.md`) | runs; one navigation test is intermittently flaky |
| `pnpm test:fork` | `apps/web`, `packages/cli` | Against the real contracts on an Anvil Mainnet fork at a pinned block, each effect checked by reading the chain. `apps/web`: the staking flows in the interface, in Playwright, about 1.5 minutes. `packages/cli`: the five write commands sent for real, then each with `--dry-run`, which must change nothing, in node:test; one of those tests needs no Anvil and also runs under `pnpm test`; about 20 seconds | needs `anvil` and the archive `MAINNET_RPC_URL`; nightly in CI |
| `pnpm fork:up`, `pnpm fork:reset`, `pnpm fork:down` | root | The manual QA fork for Claim & Stake: Anvil on a fork of Mainnet at a pinned block, a test account with SAFE in its wallet and a reward to claim under a root built from every real claimer's proof at the SEF data commit core pins, and the interface, the proofs and the RPC served on one loopback origin for a browser and MetaMask. `up` is idempotent, `reset` reverts to the baseline snapshot, `down` stops only what `up` started. The guide is `docs/manual-qa-fork.md` | works; needs `anvil` and the archive `MAINNET_RPC_URL` |
| `deploy:studio` | each subgraph package, through `pnpm --filter` | The subgraph builds and Studio accepts it as a new version under its slug. Not that it syncs: watch it by deployment hash, then run `differential` with `SUBGRAPH_URL` | works; needs `GRAPH_DEPLOY_KEY` |
| `release:build` | `apps/web`, through `pnpm --filter` | The production bundle builds from `apps/web/build.env` alone, passes the browser-safety check, and packs into `apps/web/release/app.car` with its root CID in `apps/web/release/CID`. Two clean builds give the same CID; `VERIFY.md` has the steps | works; needs no secret |
| `budget:bundle`, `budget:lighthouse` | `apps/web`, through `pnpm --filter` | The built `dist/` is within `apps/web/performance-budget.json`: the bundle sizes, and Lighthouse mobile scores and metrics, the median of three runs per route. `release:build` runs the bundle check. `apps/web/PERFORMANCE.md` explains each limit | works; `budget:lighthouse` needs the network and a Chrome, Playwright's by default |
| `release:pin` | `apps/web`, through `pnpm --filter` | Pinata stores the CAR under the same CID, and each public gateway in `IPFS_GATEWAYS` answers 200 for `index.html` and serves one `.js` file of the release byte for byte. The dedicated gateway in the optional `PINATA_GATEWAY` is checked for information only, for at most two minutes | needs `PINATA_JWT`, and fails when it is empty. Since 2026-11-18 Pinata answers 403 for every CID on a `*.mypinata.cloud` host without a custom domain |
| `pnpm snapshot:build` | root, `packages/snapshots` | Today's snapshot of the validator dataset builds: every figure read at one Mainnet block, one Gnosis block and SEF's latest commits, the chain and the Mainnet subgraph agree to the wei where both hold a figure, and the day is written whole to `packages/snapshots/out/<day>`. Pins nothing | works; needs the archive `MAINNET_RPC_URL` |
| `pnpm snapshot:verify <CID \| directory>` | root, `packages/snapshots` | A snapshot's files, local or fetched by path through a gateway, hash to its CID. Needs no secret | works |
| `snapshot:publish` | `packages/snapshots`, through `pnpm --filter` | Pinata stores the day's CAR and the new date index under the CIDs built here, and both public gateways serve `manifest.json` and `index.json` byte for byte; the dedicated gateway in the optional `PINATA_GATEWAY` is checked for information only. The workflow commits the index to the branch `snapshots` | needs `PINATA_JWT`; runs in `snapshots.yml` |
| `pnpm test:parity` | both subgraph packages | Our deployed subgraphs agree with SEF's published JSON at the instant SEF published it, the commit that last wrote each file: the Mainnet staked total to the wei, and each validator's Gnosis participation rate as the identical double. Four states per chain: PASS, exit 0; FAIL, exit 1, for a real difference, a broken or lagging subgraph, SEF's data over 24 hours old, or an error; STALE, exit 0, when SEF's file is over 9 hours old; NOT COMPARABLE, exit 0, when our deployment cannot answer at SEF's instant, when SEF's window lies after the programme the Gnosis deployment indexes, or when SEF publishes a null rate for a validator. Subgraph URLs from `SUBGRAPH_URL_MAINNET` and `SUBGRAPH_URL_GNOSIS`, else The Graph Network gateway with `GRAPH_API_KEY`; with neither, the run fails and names both | Both chains failed on 21 and 22 October 2026 because SEF's data was over 24 hours old: SEF's update job was off from 21 October until it moved to Aegis on 22 October. Mainnet passes against Studio when SEF's data is fresh. Gnosis is NOT COMPARABLE while this deployment indexes Beta and SEF publishes Aegis rates. Gnosis sums hourly buckets filed by the attestation block from a current query, so Studio keeping about 1,000 blocks of history does not matter; a deployment without the buckets is NOT COMPARABLE. Daily in `parity.yml`, which also fails when a chain wrote no state |

`turbo run <task>` with no package implementing the task reports a success while running nothing.
A green tick over a suite that does not exist is worse than a red one: a failure gets fixed, a
false pass gets believed. So `test:e2e` and `test:smoke:web` first run `tools/require-task.mjs`,
which fails unless some package implements the task; both pass because `apps/web` implements them. Put the same guard
in front of any new root task before its first suite lands, and remove it only once the real
suite exists, as `test:parity` did when both subgraph packages implemented it.

`scripts/setup.sh` writes per-worktree ports into `.env.ports` at the repository root, so two
worktrees can run the same thing at once. The e2e suite starts Vite on `E2E_PORT` and, outside CI,
reuses a server already listening there; `apps/web/e2e/ports.ts` reads `E2E_PORT` from
`.env.ports`, so the port holds from the root and from inside `apps/web`. The web fork suite
starts Anvil on `ANVIL_PORT` and its own Vite on `FORK_PORT`, and never reuses either. The CLI fork
suite starts its own Anvil on `CLI_ANVIL_PORT`, so both suites can run at once. `pnpm dev` reads
`WEB_PORT` the same way, in `apps/web/vite.config.ts`, and the subgraph `differential` scripts
read `GRAPH_NODE_PORT`. A value exported in the shell wins over the file, and `turbo.json`
passes `E2E_PORT` and `WEB_PORT` through Turborepo's strict environment mode, and `ANVIL_PORT`,
`CLI_ANVIL_PORT`, `FORK_PORT` and `MAINNET_RPC_URL` for `test:fork`. The manual QA fork reads
`QA_ANVIL_PORT`, `QA_WEB_PORT` and `QA_PROXY_PORT` the same way, in
`apps/web/scripts/fork-env/settings.ts`, and runs through `pnpm --filter`, not Turborepo. Without
`.env.ports`, as in CI, the e2e suite uses 5174, the web fork suite 5178 and Anvil 8545, the CLI
fork suite Anvil 8546, the manual QA fork 8547, 5179 and 5180, and `pnpm dev` uses Vite's default.

## Layout

The target layout has ten packages. **Nine exist on `main`.** The rest are listed so the shape is
known, not to suggest they are there:

```
apps/web                    EXISTS   the fork of safe-fndn/safenet-staking-ui, under pnpm. Vitest
                                     unit and Playwright e2e suites.
packages/core               EXISTS   addresses, start blocks, ABIs. The only source of constants.
packages/subgraph-mainnet   EXISTS   staking, withdrawals and rewards on Ethereum Mainnet
packages/subgraph-gnosis    EXISTS   consensus and signing on Gnosis Chain
packages/cli                EXISTS   safenet-cli: the `safenet` binary, six read commands and five
                                     writes with --dry-run, over a library in src/lib/ that the MCP
                                     server imports
packages/mcp                EXISTS   safenet-mcp: an MCP server over stdio, one tool per CLI command.
                                     Calls the shared library, not the CLI binary. Writes are dry
                                     runs unless the operator allows them at start
packages/snapshots          EXISTS   the daily snapshot of the validator dataset on IPFS, its date
                                     index and its verifier; and the CAR, pin and gateway path the
                                     release shares, exported as ./ipfs
tools/                      EXISTS   edit hook, task guard, browser-safety check, metrics report
docs/                       EXISTS   the manual QA fork guide, translations and operational runbook
scripts/setup.sh            EXISTS   what `pnpm bootstrap` runs
docker-compose.yml          EXISTS   local graph-node, postgres and ipfs
graph-node.toml             EXISTS   graph-node config for two chains at once
.github/workflows/          EXISTS   CI

apps/api                    EXISTS   validator REST API, Cloudflare Worker; freshness and HTTP probes
apps/alerts                 EXISTS   signed subscriptions, scheduled poller and delivery, on Cloudflare D1
packages/testing            planned  shared fixtures: anvil, RPC mocks, Playwright helpers
```

Do not infer that a planned package exists because this file names it. Check.

`packages/core`, `packages/cli`, `packages/mcp`, `packages/snapshots`, `apps/api`, `apps/web` and both subgraph
packages each own a `CLAUDE.md`. Alerts configuration and operations are in `apps/alerts/README.md`.
Read the one for the package you are in, not all of them. Run a package's scripts from the root
as `pnpm --filter <name> <script>`.

## Subgraphs

A subgraph manifest carries contract addresses and start blocks, and its ABI files carry event
signatures. So neither is written by hand. `pnpm generate` in each subgraph package writes
`subgraph.yaml` and `abis/` from `packages/core`, and both are git-ignored. `dev`, `build` and
`test` run it first.

`pnpm test` runs the matchstick tests, which feed hand-built events to the handlers and need no
chain. Each package also has a `differential` script. The Mainnet one compares a locally indexed
subgraph with the contracts read directly; the Gnosis one compares it with a `pnpm metrics` run.
Both query a local graph-node by default, or the URL in `SUBGRAPH_URL`. `pnpm graph:up` starts
graph-node, postgres and ipfs through Docker Compose, with ports from `.env.ports` and the archive
RPC from `.env.local`. `pnpm graph:down` stops them and discards the indexed data.

Each package deploys to Subgraph Studio with `deploy:studio`, locally or through the manual
workflow `.github/workflows/subgraphs-deploy.yml`. Its `CLAUDE.md` has the slug and the steps.

## Continuous integration

`.github/workflows/ci.yml` runs four jobs on every pull request and on every push to `main`:
`check`, `test`, `e2e` and `verify-abis`. The `test` job also runs `pnpm test:coverage`.
`nightly.yml` runs the deep ABI scan, the unit tests, both fork suites and the CLI and MCP smoke
tests daily; all but the unit tests need the `MAINNET_RPC_URL` secret, and fail without it. Its
`web-smoke` job runs `pnpm test:smoke:web` against the repository variable `PRODUCTION_URL`, and
fails without it; a dispatch with `suite: web-smoke` runs that job alone. The fork suites stay out
of per-PR CI because every run reads from the archive node. `security.yml` runs a dependency
review on pull requests, skipped until the repository is public, and `pnpm audit` weekly.
`subgraphs-deploy.yml` runs only by hand: it deploys one or both subgraphs to
Studio with the `GRAPH_DEPLOY_KEY` secret. `parity.yml` runs `pnpm test:parity` daily and on
demand against our subgraphs on The Graph Network gateway, with the `GRAPH_API_KEY` secret, writes
the comparison to the job summary, and drives the badge in `README.md`. It stays out of per-PR CI
because its result depends on SEF's data and the deployed subgraphs, not on the code under review.
`snapshots.yml` runs daily at 00:37 UTC and by hand: it builds the day's snapshot with
`MAINNET_RPC_URL`, pins it and the new date index with `PINATA_JWT`, checks
the public gateways, verifies both CIDs through a public gateway, and writes both CIDs to the job summary.
A second job, the only one with write access and running no repository code, commits the index to
the orphan branch `snapshots`. Only a run on `main` writes that branch; a pull request that
changes `packages/snapshots` or the workflow runs credential-free checks and fixture tests only.
Publication uses the exact event commit and requires a schedule or dispatch on `main`. Failed main
snapshot, publication or index jobs call `page-on-red.yml`.
`RELEASING.md` is the operator page for every release and deploy. `release-draft.yml`, by hand
from `main`, creates a draft GitHub Release for one project, with its next version and changes;
publishing the draft creates the tag that starts the project's workflow.
`release.yml` runs when a `web-v*` release is published, on the tagged commit, which must be on
`main`: its `build` job receives no secret but the public Graph browser key, builds from
`apps/web/build.env` and packs `apps/web/release/app.car`; `pin` pins it with `PINATA_JWT` and
checks the public gateways; `smoke` runs the web smoke on the new CID; `publish`, in the protected
`production` environment, uploads the same files to Vercel, moves the Vercel production domain
to them through Vercel's API with `VERCEL_TOKEN`, then sets the ENS contenthash of
`safenet.cobuilders.eth` with `ENS_MANAGER_PRIVATE_KEY` on the resolver the ENS registry names
(`packages/core/src/ens.ts`); on a failure it says which origin moved. By hand, it only builds.
`workers-deploy.yml` runs only by hand, from `main`, through the protected `production`
environment: it tests `apps/api` and `apps/alerts`, applies the alerts D1 migrations and deploys
both Workers with `cf deploy`, on their workers.dev URLs. With `telegram_webhook` on, it then
registers the alerts Worker's Telegram webhook with `TELEGRAM_WEBHOOK_SECRET`; every alerts deploy
reports what Telegram holds. `DEPLOY.md` lists every input.
The release build takes the two service URLs, `VITE_VALIDATOR_INFO_URL` and `VITE_ALERTS_API_URL`,
from repository variables.
`availability.yml` runs the `availability` script of `apps/web` every six hours, on demand, and
on a pull request that changes the check; it writes the table to the job summary and drives the
second badge in `README.md`. It reads the CID for the gateways from what the ENS name serves, so a
release changes nothing in the repository.
The public status page is Gatus, configured in `ops/status/` and deployed on Railway by hand.
`status-config` in `ci.yml` starts the status page's image on that configuration with synthetic
secrets, so a configuration Gatus refuses, or a disk check that reads nothing, cannot merge. `uptime-export.yml` runs weekly and on
demand: it reads the status page's API at the repository variable `STATUS_URL` and keeps the report
as a 90-day artifact. Gatus keeps about 30 days of uptime, so the exports are the long-term record.

A red run must reach a person. When a job of `nightly.yml`, `parity.yml`, `availability.yml` or
`uptime-export.yml` fails, a last job `page` calls `page-on-red.yml`, which runs `tools/page-on-red.mjs` with
`issues: write`: it opens one issue per workflow, titled "<workflow> is red" and labelled
`ci-red`, with the run link and the failed jobs, or comments on the open one. It never closes an
issue; a person closes it once the cause is fixed. A red availability run on a pull request does
not page.

`cli-binaries.yml` builds `safenet` as a standalone binary on Linux, macOS and Windows, runs each
one alone against Mainnet with `MAINNET_RPC_URL`, or the binary's public endpoints when the secret
is empty, and writes `SHA256SUMS`. On a tag `cli-v<version>`, whose version must be the package's
and not 0.0.0, its `release` job, the only one with `contents: write`, attaches them to the tag's
GitHub Release. On a pull request that changes the build, and by hand, it stops before that job.

`publish.yml` publishes `packages/cli` on a tag `cli-v<version>` and `packages/mcp` on a tag
`mcp-v<version>`, or one of them by hand. Its `pack` job receives no secret: it runs the package's
unit tests, builds and packs it. Its `check` job installs the tarball outside the monorepo and runs
`tools/check-installed-package.mjs` against Mainnet with `MAINNET_RPC_URL`, or, when the secret is
empty, as on a pull request from a fork, through the package's own public endpoints. Its `publish` job sends
that same tarball with `npm publish --provenance --access public --tag <dist-tag>` and GitHub OIDC Trusted Publishing.
No permanent npm token is used. The publish job pins npm@12.2.1.
Augusto manually published beta.0; both npm Trusted Publishers are configured (see RELEASING.md).
It refuses version 0.0.0, a tag whose version differs from the package's,
a dispatch that publishes from a branch other than `main`, and a private repository, from which
npm does not publish with provenance. A dispatch with `publish` off, and every pull request that
changes the workflow or the check, stop before the `publish` job.
The publish step reads the tarball's version: prereleases use their first identifier (`beta`, `alpha`, `rc`), and stable versions use `latest`.
The in-repo CLI/MCP version is `0.1.0-beta.3`.
Publishing beta.3 updates the `beta` tag; it does not change `latest`.
The workflow runs no `npm dist-tag` commands; that Trusted Publisher permission remains disabled.
Use `cli-v0.1.0-beta.3` / `mcp-v0.1.0-beta.3`, or dispatch with `publish=true`, never both for the same version.
Manual dispatch defaults to `publish=false`.

## What happens when you edit

`.claude/settings.json` runs `tools/hook-check.mjs` after every Edit or Write. For a TypeScript
file it runs ESLint with `--fix` on that file, which warns but never blocks. Then it type-checks
that file's package, which **does** block. A type error means an assumption is wrong, so stop and
fix it rather than working around it.

## Feedback loops

| When | What runs | Budget |
|---|---|---|
| After each edit | Lint the file, type-check its package | seconds |
| Before each commit | `pnpm check` | seconds |
| Every pull request | CI: `check`, `test`, `e2e`, `verify-abis` | minutes |

## Secrets

Secrets live in the Vercel project. `pnpm env:pull` writes them to `.env.local` at the repository
root. `pnpm bootstrap` runs it when the Vercel CLI is signed in. Git ignores the file. If you
need a credential, read it from the environment. Never print one, and never write one into a file
that is not `.env.local`. Never give a secret a `VITE_` name: Vite inlines every `VITE_` value
into the public bundle, and `pnpm check:browser` treats those values as public and does not flag
them.
