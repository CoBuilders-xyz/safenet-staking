// Subgraph endpoints, per chain. The resolution rule lives in @cobuilders/safenet-core
// (subgraphEndpoints); this passes in what only the build knows.
//
//   VITE_SUBGRAPH_URL_MAINNET / VITE_SUBGRAPH_URL_GNOSIS   win when set, such as the local graph-node
//   VITE_GRAPH_API_KEY                                     The Graph Network gateway when set
//   neither                                                no endpoint
//
// The browser key is public by design: it is in every bundle, restricted to our two subgraphs
// and a spending limit (GRAPH-GATEWAY.md). With no endpoint, the overview reads the contracts and
// says so, and the console names the variable to set.
import { missingSubgraphError, subgraphEndpoints, type ChainKey } from "@cobuilders/safenet-core"

const nonEmpty = (v: string | undefined): string | undefined => (v && v.length > 0 ? v : undefined)

export const SUBGRAPH_URLS: Record<ChainKey, string | undefined> = subgraphEndpoints({
  graphApiKey: import.meta.env.VITE_GRAPH_API_KEY,
  overrides: {
    mainnet: nonEmpty(import.meta.env.VITE_SUBGRAPH_URL_MAINNET),
    gnosis: nonEmpty(import.meta.env.VITE_SUBGRAPH_URL_GNOSIS),
  },
})

for (const chain of ["mainnet", "gnosis"] as const) {
  if (!SUBGRAPH_URLS[chain]) console.warn(missingSubgraphError(chain, "VITE_").message)
}
