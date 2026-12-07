/**
 * Where the subgraphs are queried, and how old their answer may be.
 *
 * Both subgraphs are published on The Graph Network, and every reader queries them through the
 * Network gateway with an API key. There is no keyless default: Subgraph Studio deleted the
 * versions this file once named on 2026-12-04, and a default that can die silently is worse
 * than a clear error. A caller with no key and no full URL override gets no endpoint, and
 * missingSubgraphError names what to set.
 *
 * Two forms of the same endpoint:
 *
 *   subgraphEndpoints   the key in the URL path. For the browser, whose key is public in the
 *                       bundle, and for the CLI, MCP and alerts, which never print a URL.
 *   subgraphTargets     a URL without the key, and the key in an Authorization header. For
 *                       servers whose URLs can reach traces, logs or published files: the API
 *                       Worker, parity and the snapshots.
 *
 * The local graph-node that `pnpm graph:up` starts is reached through the override each caller
 * passes in, set to the URL localSubgraphUrl builds.
 *
 * Browser safe: reads no environment. The key and the overrides are passed in by the caller.
 */
import type { ChainKey } from "./chains.js"
import type { UtcDay } from "./sef.js"

/**
 * First complete UTC day covered by both Aegis data sources, indexed from their deploy blocks.
 * Verified via eth_getBlockByNumber on 2026-10-28: CONTRACTS.aegisConsensus.deployBlock has
 * timestamp 1791381115 (October 7, 13:51:55 UTC); aegisFrostCoordinator has 1791289120
 * (October 6, 12:18:40 UTC). The first daily attestation row arrives later and is not partial.
 */
export const GNOSIS_AEGIS_FIRST_COMPLETE_DAY: UtcDay = "2026-10-08"

/**
 * The name each subgraph package deploys under on a local graph-node. Read from the
 * `differential` scripts in packages/subgraph-mainnet and packages/subgraph-gnosis, which query
 * these paths.
 */
export const SUBGRAPH_NAMES: Record<ChainKey, string> = {
  mainnet: "safenet/mainnet",
  gnosis: "safenet/gnosis",
}

/** graph-node's own query port. scripts/setup.sh moves it per worktree, in .env.ports. */
export const DEFAULT_GRAPH_NODE_PORT = 8000

/** The query URL of a subgraph on a local graph-node. */
export function localSubgraphUrl(chain: ChainKey, port: number | string = DEFAULT_GRAPH_NODE_PORT): string {
  return `http://127.0.0.1:${port}/subgraphs/name/${SUBGRAPH_NAMES[chain]}`
}

/** Published Network IDs. API keys are supplied by callers, never stored here. */
export const NETWORK_SUBGRAPH_IDS: Record<ChainKey, string> = {
  mainnet: "K1gHS5P5vZU3LApqchuuQxkmZGDDAUavkQUdGDV7Vxs",
  gnosis: "9ZnBWftc6QB4tLn2CeYKTCqZkUrwjUNtH4DXvXHahG8q",
}

/** The gateway query URL of each subgraph, without a key: send the key in an Authorization header. */
export const NETWORK_GATEWAY_URLS: Record<ChainKey, string> = {
  mainnet: `https://gateway.thegraph.com/api/subgraphs/id/${NETWORK_SUBGRAPH_IDS.mainnet}`,
  gnosis: `https://gateway.thegraph.com/api/subgraphs/id/${NETWORK_SUBGRAPH_IDS.gnosis}`,
}

type Resolve = { graphApiKey?: string | undefined; overrides?: Partial<Record<ChainKey, string | undefined>> }

/**
 * The query URL per chain: the override when set and not empty, else the Network gateway with
 * the key in the path when graphApiKey is not blank, else undefined. The key is encoded as one
 * path segment.
 */
export function subgraphEndpoints(options: Resolve = {}): Record<ChainKey, string | undefined> {
  const pick = (chain: ChainKey): string | undefined => {
    const o = options.overrides?.[chain]
    if (o && o.length > 0) return o
    const key = options.graphApiKey?.trim()
    return key ? `https://gateway.thegraph.com/api/${encodeURIComponent(key)}/subgraphs/id/${NETWORK_SUBGRAPH_IDS[chain]}` : undefined
  }
  return { mainnet: pick("mainnet"), gnosis: pick("gnosis") }
}

/** A query URL and the headers that go with it. The URL never carries a key. */
export interface SubgraphTarget {
  url: string
  headers: Record<string, string>
}

/**
 * The same rule as subgraphEndpoints, with the key in a header instead of the URL: the override
 * with no header, else NETWORK_GATEWAY_URLS with `Authorization: Bearer <key>`, else undefined.
 */
export function subgraphTargets(options: Resolve = {}): Record<ChainKey, SubgraphTarget | undefined> {
  const pick = (chain: ChainKey): SubgraphTarget | undefined => {
    const o = options.overrides?.[chain]
    if (o && o.length > 0) return { url: o, headers: {} }
    const key = options.graphApiKey?.trim()
    return key ? { url: NETWORK_GATEWAY_URLS[chain], headers: { Authorization: `Bearer ${key}` } } : undefined
  }
  return { mainnet: pick("mainnet"), gnosis: pick("gnosis") }
}

/**
 * The error for a chain with no endpoint. It names the variables to set; `prefix` is "VITE_" for
 * the web app. `override` is false where the caller reads no URL override, as the API Worker.
 */
export function missingSubgraphError(chain: ChainKey, prefix = "", override = true): Error {
  const variable = `${prefix}SUBGRAPH_URL_${chain.toUpperCase()}`
  return new Error(`No ${chain} subgraph is configured: set ${prefix}GRAPH_API_KEY for The Graph Network gateway` +
    (override ? `, or ${variable} for a full query URL.` : "."))
}

/**
 * The age past which a subgraph answer is not shown as current, in seconds. Age is the time
 * since the timestamp of the last block the subgraph indexed, `_meta.block.timestamp`.
 *
 * graph-node advances `_meta.block` on every block, with or without events, so on a healthy
 * deployment the age stays within a few block times of the head: under a minute on both chains.
 * Fifteen minutes is 75 Mainnet blocks and about 180 Gnosis blocks. That absorbs a slow indexer
 * or a reorg, and still catches a subgraph that has stopped or is resyncing.
 */
export const SUBGRAPH_STALE_AFTER_SECONDS = 15 * 60
