# Graph Network gateway (COB-566)

Every reader queries the two subgraphs on The Graph Network gateway, with an API key. Core
`packages/core/src/subgraphs.ts` resolves each chain independently:

1. A nonempty full URL override, such as a local graph-node.
2. The Network gateway, using the caller's nonblank API key.
3. Nothing. The reader fails, or shows the data as unavailable, and names the variables to set.

There is no keyless default and no fallback to Subgraph Studio. Studio deleted the versions core
once named on 2026-12-04, and every reader that fell back to them broke at once.
`tools/__tests__/subgraph-endpoints.test.mjs` fails when a tracked file names a Studio query
endpoint again.

| Chain | Network subgraph ID |
|---|---|
| Mainnet | `K1gHS5P5vZU3LApqchuuQxkmZGDDAUavkQUdGDV7Vxs` |
| Gnosis | `9ZnBWftc6QB4tLn2CeYKTCqZkUrwjUNtH4DXvXHahG8q` |

## Where the key goes

| Reader | Key from | Sent |
|---|---|---|
| Web app | `VITE_GRAPH_API_KEY`, or `VITE_SUBGRAPH_URL_MAINNET` / `VITE_SUBGRAPH_URL_GNOSIS` | in the URL path. The browser key is public by design |
| CLI, MCP | `GRAPH_API_KEY`, or `SUBGRAPH_URL_MAINNET` | in the URL path. They never print a URL |
| Alerts Worker | `GRAPH_API_KEY`, or `ALERTS_SUBGRAPH_URL_MAINNET` | in the URL path. The Worker samples no traces |
| API Worker | `GRAPH_API_KEY` only | in an `Authorization: Bearer` header. Cloudflare's traces can keep a URL, so the URL carries none |
| Parity, snapshots | `GRAPH_API_KEY`, or `SUBGRAPH_URL_MAINNET` / `SUBGRAPH_URL_GNOSIS` for parity | in a header. A snapshot publishes the URL it read, without the key |

`subgraphEndpoints` builds the path form and `subgraphTargets` the header form. Core never reads
environment variables: each caller passes the key in.

A failed gateway query is an error. The web app shows its unavailable state, the CLI and MCP
report the reward periods as unavailable and read claims and withdrawals from RPC logs, and
parity and snapshots fail with one sentence. No reader retries another provider.

## Operator settings

1. In The Graph Studio API-key settings, use **Assign Subgraphs** to restrict the key to the two
   IDs above. Set **USD 20/month** as the spending limit. Set **no domain allowlist**: any IPFS
   gateway, Vercel or tailnet origin may query. The browser key is public and permanent in an
   IPFS release. Billing must be funded: with no gateway, nothing reads the subgraphs.
2. GitHub organization secret **GRAPH_API_KEY**. The Release build maps it to
   **VITE_GRAPH_API_KEY**. Parity, Snapshots, the Nightly CLI and MCP smoke steps and the Workers
   deploy pass it only to the steps that query. Pull-request CI uses no real key; do not expose
   credentials to pull-request code.
3. Vercel project Settings → Environment Variables: set **VITE_GRAPH_API_KEY** for **Preview**
   (and **Development** only if desired). Without it, a preview reads no subgraph. Full overrides
   always take priority.
4. CLI/MCP launch environment: set **GRAPH_API_KEY** from your secret manager for reward periods
   from the subgraph. Without it, the periods are unavailable and the rest of the history comes
   from RPC logs.
5. Release reproducibility requires the same public browser key as the original build.
   `release:build` accepts only `VITE_GRAPH_API_KEY` in addition to committed `build.env`.
   It ignores other shell VITE values and all .env files. See [VERIFY.md](VERIFY.md).

For local tests, use a synthetic key. For live gateway verification, load the real key into a
short-lived process environment and redact request URLs and provider errors. Never commit a key
or log a keyed endpoint. A gateway-enabled production bundle contains the public key by design;
a no-key or synthetic-key QA bundle must not contain it.
