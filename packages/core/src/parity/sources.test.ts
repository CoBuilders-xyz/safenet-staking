import { test } from "node:test"
import assert from "node:assert/strict"
import { NETWORK_GATEWAY_URLS, localSubgraphUrl } from "../subgraphs.js"
import { querySubgraph, reach, subgraphEndpoint, unreachable } from "./sources.js"

// Node's fetch on a refused connection: a bare "fetch failed", with the reason in `cause`.
const refused = new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8000") })

test("an unreachable subgraph names the chain, the reason and the variable", () => {
  const e = unreachable("subgraph", "gnosis", refused)
  assert.match(e.message, /^could not reach the gnosis subgraph \(connect ECONNREFUSED 127\.0\.0\.1:8000\)/)
  assert.match(e.message, /check GRAPH_API_KEY, and SUBGRAPH_URL_GNOSIS when it is set$/)
})

test("each endpoint family names its own variable", () => {
  assert.match(unreachable("github", "mainnet", refused).message, /the GitHub API .*GITHUB_TOKEN/)
  assert.match(unreachable("sef", "mainnet", refused).message, /SEF's files on raw\.githubusercontent\.com/)
  assert.match(unreachable("rpc", "mainnet", refused).message, /the mainnet RPC .*check MAINNET_RPC_URL/)
  assert.match(unreachable("rpc", "gnosis", refused).message, /check GNOSIS_RPC_URL/)
})

test("an RPC error keeps its first line and never its URL", () => {
  // The address is documentation space and the key is made up.
  const viem = { shortMessage: "HTTP request failed.\nURL: https://rpc.example.org/v2/k3y", message: "long" }
  const e = unreachable("rpc", "gnosis", viem)
  assert.match(e.message, /\(HTTP request failed\.\)/)
  assert.doesNotMatch(e.message, /k3y|example\.org/)
})

test("reach passes an answer through and turns a failure into the named error", async () => {
  assert.equal(await reach("rpc", "mainnet", async () => 7), 7)
  await assert.rejects(reach("subgraph", "mainnet", () => Promise.reject(refused)), /could not reach the mainnet subgraph/)
})

// subgraphEndpoint reads the environment, so each case sets it and puts it back.
function withEnv<T>(values: Record<string, string | undefined>, run: () => T): T {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]))
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  try {
    return run()
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

test("the parity run reads SUBGRAPH_URL_<CHAIN> when it is set, for that chain only, with no key header", () => {
  const override = "https://graph.test/gnosis"
  withEnv({ GRAPH_API_KEY: "test-only-key", SUBGRAPH_URL_MAINNET: undefined, SUBGRAPH_URL_GNOSIS: override }, () => {
    assert.deepEqual(subgraphEndpoint("gnosis"), { url: override, headers: {} })
    assert.deepEqual(subgraphEndpoint("mainnet"), { url: NETWORK_GATEWAY_URLS.mainnet, headers: { Authorization: "Bearer test-only-key" } })
  })
})

test("with no key and no override, the run fails and names both variables", () => {
  withEnv({ GRAPH_API_KEY: "", SUBGRAPH_URL_MAINNET: "", SUBGRAPH_URL_GNOSIS: undefined }, () => {
    for (const chain of ["mainnet", "gnosis"] as const) {
      assert.throws(() => subgraphEndpoint(chain),
        new RegExp(`^Error: No ${chain} subgraph is configured: set GRAPH_API_KEY .* or SUBGRAPH_URL_${chain.toUpperCase()} for a full query URL\\.$`))
    }
  })
})

test("a local URL in the variable points the run at that graph-node as written", () => {
  const local = localSubgraphUrl("mainnet", 8160)
  withEnv({ GRAPH_API_KEY: undefined, SUBGRAPH_URL_MAINNET: local }, () => assert.deepEqual(subgraphEndpoint("mainnet"), { url: local, headers: {} }))
})

test("a query sends the key in the Authorization header, and the URL carries none", async () => {
  const seen: { url: string; auth: string | null }[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") })
    return Response.json({ data: { ok: true } })
  }) as typeof fetch
  try {
    const target = withEnv({ GRAPH_API_KEY: "test-only-key", SUBGRAPH_URL_GNOSIS: undefined }, () => subgraphEndpoint("gnosis"))
    assert.deepEqual(await querySubgraph("gnosis", target, "{ ok }"), { ok: true })
  } finally { globalThis.fetch = real }
  assert.deepEqual(seen, [{ url: NETWORK_GATEWAY_URLS.gnosis, auth: "Bearer test-only-key" }])
})
