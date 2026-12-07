import { test } from "node:test"
import assert from "node:assert/strict"
import {
  DEFAULT_GRAPH_NODE_PORT,
  NETWORK_GATEWAY_URLS,
  SUBGRAPH_NAMES,
  SUBGRAPH_STALE_AFTER_SECONDS,
  localSubgraphUrl,
  missingSubgraphError,
  subgraphEndpoints,
  subgraphTargets,
} from "./subgraphs.js"
import { GNOSIS_SNAPSHOT } from "./gnosis-snapshot.js"

const CHAINS = ["mainnet", "gnosis"] as const
const IDS = { mainnet: "K1gHS5P5vZU3LApqchuuQxkmZGDDAUavkQUdGDV7Vxs", gnosis: "9ZnBWftc6QB4tLn2CeYKTCqZkUrwjUNtH4DXvXHahG8q" }

test("with no key and no override there is no endpoint, in either form", () => {
  for (const options of [undefined, {}, { graphApiKey: "  " }, { graphApiKey: "", overrides: { mainnet: "", gnosis: undefined } }]) {
    assert.deepEqual(subgraphEndpoints(options), { mainnet: undefined, gnosis: undefined })
    assert.deepEqual(subgraphTargets(options), { mainnet: undefined, gnosis: undefined })
  }
})

test("the error for a missing endpoint names the variables to set", () => {
  assert.equal(missingSubgraphError("mainnet").message,
    "No mainnet subgraph is configured: set GRAPH_API_KEY for The Graph Network gateway, or SUBGRAPH_URL_MAINNET for a full query URL.")
  assert.match(missingSubgraphError("gnosis", "VITE_").message, /set VITE_GRAPH_API_KEY .* or VITE_SUBGRAPH_URL_GNOSIS for a full query URL\.$/)
  assert.equal(missingSubgraphError("gnosis", "", false).message, "No gnosis subgraph is configured: set GRAPH_API_KEY for The Graph Network gateway.")
})

test("a key selects the Network gateway: in the path for subgraphEndpoints, in a header for subgraphTargets", () => {
  const paths = subgraphEndpoints({ graphApiKey: " test-only-key " })
  const targets = subgraphTargets({ graphApiKey: " test-only-key " })
  for (const c of CHAINS) {
    assert.equal(paths[c], `https://gateway.thegraph.com/api/test-only-key/subgraphs/id/${IDS[c]}`)
    assert.equal(NETWORK_GATEWAY_URLS[c], `https://gateway.thegraph.com/api/subgraphs/id/${IDS[c]}`)
    assert.deepEqual(targets[c], { url: NETWORK_GATEWAY_URLS[c], headers: { Authorization: "Bearer test-only-key" } })
    assert.ok(!targets[c]!.url.includes("test-only-key"))
  }
  assert.ok(subgraphEndpoints({ graphApiKey: "test/key?#" }).mainnet?.includes("/test%2Fkey%3F%23/subgraphs/id/"))
})

test("an override replaces one chain only, with no key header, and an empty override counts as unset", () => {
  const override = "https://graph.test/mainnet"
  const paths = subgraphEndpoints({ graphApiKey: "test-only-key", overrides: { mainnet: override, gnosis: "" } })
  assert.equal(paths.mainnet, override)
  assert.equal(paths.gnosis, subgraphEndpoints({ graphApiKey: "test-only-key" }).gnosis)
  const targets = subgraphTargets({ graphApiKey: "test-only-key", overrides: { mainnet: override, gnosis: "" } })
  assert.deepEqual(targets.mainnet, { url: override, headers: {} })
  assert.equal(targets.gnosis!.url, NETWORK_GATEWAY_URLS.gnosis)
  assert.deepEqual(subgraphTargets({ overrides: { gnosis: override } }), { mainnet: undefined, gnosis: { url: override, headers: {} } })
})

test("a local override is used as written, so the local graph-node stays reachable", () => {
  const local = localSubgraphUrl("mainnet", "8160")
  assert.equal(local, `http://127.0.0.1:8160/subgraphs/name/${SUBGRAPH_NAMES.mainnet}`)
  assert.equal(localSubgraphUrl("gnosis"), `http://127.0.0.1:${DEFAULT_GRAPH_NODE_PORT}/subgraphs/name/${SUBGRAPH_NAMES.gnosis}`)
  assert.equal(subgraphEndpoints({ overrides: { mainnet: local } }).mainnet, local)
})

test("every chain has a subgraph name", () => {
  assert.deepEqual(Object.keys(SUBGRAPH_NAMES).sort(), ["gnosis", "mainnet"])
})

test("the staleness threshold is a positive number of seconds", () => {
  assert.ok(Number.isInteger(SUBGRAPH_STALE_AFTER_SECONDS) && SUBGRAPH_STALE_AFTER_SECONDS > 0)
})

test("the Gnosis snapshot carries its run date and a consistent window", () => {
  assert.ok(!Number.isNaN(Date.parse(GNOSIS_SNAPSHOT.runAt)))
  const [low, high] = GNOSIS_SNAPSHOT.attestationsPerDayRange
  assert.ok(low <= GNOSIS_SNAPSHOT.attestationsPerDay && GNOSIS_SNAPSHOT.attestationsPerDay <= high)
  assert.ok(GNOSIS_SNAPSHOT.ceremonies.attestations <= GNOSIS_SNAPSHOT.ceremonies.all)
  for (const p of GNOSIS_SNAPSHOT.participation) {
    assert.match(p.address, /^0x[0-9a-fA-F]{40}$/)
    assert.ok(p.rate >= 0 && p.rate <= 1)
  }
})
