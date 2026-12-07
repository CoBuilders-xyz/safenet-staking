import { afterEach, expect, it, vi } from "vitest"

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules() })
it("uses the browser gateway key and preserves explicit per-chain overrides", async () => {
  vi.stubEnv("VITE_GRAPH_API_KEY", "test-only-key")
  vi.stubEnv("VITE_SUBGRAPH_URL_MAINNET", "https://override.test/query")
  vi.stubEnv("VITE_SUBGRAPH_URL_GNOSIS", "")
  const { SUBGRAPH_URLS } = await import("../subgraphs")
  expect(SUBGRAPH_URLS.mainnet).toBe("https://override.test/query")
  expect(SUBGRAPH_URLS.gnosis).toBe("https://gateway.thegraph.com/api/test-only-key/subgraphs/id/9ZnBWftc6QB4tLn2CeYKTCqZkUrwjUNtH4DXvXHahG8q")
})
it("has no endpoint without a browser key or override, and names VITE_GRAPH_API_KEY once per chain", async () => {
  vi.stubEnv("VITE_GRAPH_API_KEY", "")
  vi.stubEnv("VITE_SUBGRAPH_URL_MAINNET", "")
  vi.stubEnv("VITE_SUBGRAPH_URL_GNOSIS", "")
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  const { SUBGRAPH_URLS } = await import("../subgraphs")
  expect(SUBGRAPH_URLS).toEqual({ mainnet: undefined, gnosis: undefined })
  expect(warn.mock.calls.map(([m]) => String(m))).toEqual([
    expect.stringMatching(/^No mainnet subgraph is configured: set VITE_GRAPH_API_KEY .* or VITE_SUBGRAPH_URL_MAINNET/),
    expect.stringMatching(/^No gnosis subgraph is configured: set VITE_GRAPH_API_KEY .* or VITE_SUBGRAPH_URL_GNOSIS/),
  ])
  warn.mockRestore()
})
