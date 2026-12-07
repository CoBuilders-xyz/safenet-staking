import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "safenet-api",
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-10-29",
    // Served at safenet-api.<account subdomain>.workers.dev. No custom domain for now.
    workersDev: true,
    env: {
      // The Graph Network gateway key. The Worker sends it in a header and builds the gateway URL
      // from the subgraph IDs in packages/core. cf requires it at every deploy.
      GRAPH_API_KEY: bindings.secret(),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.1 },
    },
  },
})
