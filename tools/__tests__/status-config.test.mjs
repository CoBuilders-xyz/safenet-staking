// ops/status/config.yaml names values that packages/core owns. YAML cannot import them, so this
// fails when core moves one and the status page still checks the old: a subgraph ID, a gateway,
// the ENS name, a public RPC. It also holds the retention limits and the disk check to the files
// beside the configuration. ci.yml's status-config job proves Gatus accepts the file.
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import {
  IPFS_GATEWAYS,
  NETWORK_SUBGRAPH_IDS,
  PUBLIC_RPC_URLS,
  WEB_ENS_NAME,
} from "../../packages/core/src/index.ts"

const status = (file) => readFileSync(resolve(import.meta.dirname, "../../ops/status", file), "utf8")
const config = status("config.yaml")
const urls = [...config.matchAll(/^\s*url: (\S+)$/gm)].map((m) => m[1])

test("checks each subgraph on the Network gateway, by the IDs core publishes", () => {
  for (const id of Object.values(NETWORK_SUBGRAPH_IDS)) {
    assert.ok(urls.includes(`https://gateway.thegraph.com/api/subgraphs/id/${id}`), id)
  }
  const gateway = urls.filter((u) => u.startsWith("https://gateway.thegraph.com/"))
  assert.deepEqual(new Set(gateway), new Set(Object.values(NETWORK_SUBGRAPH_IDS).map((id) => `https://gateway.thegraph.com/api/subgraphs/id/${id}`)))
})

// Studio deleted the versions core once named on 2026-12-04, and every reader now uses the Network
// gateway. A check on Studio would keep the page red.
test("checks no Studio deployment", () => {
  // Built from parts: subgraph-endpoints.test.mjs fails when a tracked file names this host.
  const studioHost = ["api", "studio", "thegraph", "com"].join(".")
  assert.ok(!config.includes(studioHost), "config.yaml names a Studio host")
})

test("checks each IPFS gateway in core, through the ENS name", () => {
  for (const gateway of IPFS_GATEWAYS) {
    assert.ok(urls.includes(`${gateway}/ipns/${WEB_ENS_NAME}/index.html`), gateway)
  }
  assert.ok(urls.includes(`https://${WEB_ENS_NAME}.limo/`))
})

test("reads finalized blocks from the first public RPC of each chain in core", () => {
  for (const chain of ["mainnet", "gnosis"]) {
    assert.ok(urls.includes(PUBLIC_RPC_URLS[chain][0]), chain)
  }
})

test("carries no secret, only the names Gatus expands", () => {
  const names = new Set([...config.matchAll(/\$\{([A-Z_]+)\}/g)].map((m) => m[1]))
  assert.deepEqual(names, new Set(["GATUS_SQLITE_PATH", "PORT", "SLACK_WEBHOOK_URL", "ALERT_WEBHOOK_URL", "ALERT_WEBHOOK_KEY", "GRAPH_API_KEY"]))
  // The gateway key travels in a header: a check's URL is shown on the page and sent in alert
  // payloads. Only the on-call webhook, which is no check, is a URL from the environment.
  assert.deepEqual(urls.filter((u) => u.includes("$")), ["${ALERT_WEBHOOK_URL}"])
})

// Gatus's defaults are 100 results and 50 events. The weekly export computes downtime from the
// events and the page shows the results, so a missing key would shorten both without an error.
test("sets both retention limits Gatus has, above its defaults", () => {
  const limit = (key) => Number(config.match(new RegExp(`^ {2}${key}: (\\d+)$`, "m"))?.[1])
  assert.ok(limit("maximum-number-of-results") > 100)
  assert.ok(limit("maximum-number-of-events") > 50)
})

// The disk check spans four files: Gatus reads a URL that start.sh serves, from a script the
// Dockerfile installs under the name in that URL.
test("reads the disk usage where the image serves it, and warns at 80 %", () => {
  const [, address, name] = config.match(/^\s*url: http:\/\/(127\.0\.0\.1:\d+)\/cgi-bin\/(\S+)$/m) ?? []
  assert.ok(address, "config.yaml has no loopback check")
  assert.ok(status("start.sh").includes(`/busybox httpd -p ${address} `), "start.sh serves another address")
  assert.ok(status("Dockerfile").includes(`disk-usage.sh /www/cgi-bin/${name}\n`), "the Dockerfile installs another name")
  assert.ok(status("disk-usage.sh").includes('\\"used_percent\\":%d'), "disk-usage.sh answers no used_percent")
  // Gatus reads a number it cannot find as 0, and 0 is under 80: has() must come with the limit.
  assert.match(config, /^ {6}- "has\(\[BODY\]\.used_percent\) == true"\n {6}- "\[BODY\]\.used_percent < 80"$/m)
})

// The page carries its logo as a data URI, so that it needs nothing from the web app to show it.
// The line is a copy of the web app's icon: this fails when the icon changes and the copy does not.
test("shows the web app's icon as the logo, and its favicons by their public paths", () => {
  const web = (file) => resolve(import.meta.dirname, "../../apps/web/public", file)
  const logo = `data:image/png;base64,${readFileSync(web("apple-touch-icon.png")).toString("base64")}`
  assert.ok(config.includes(`\n  logo: ${logo}\n`), `ui.logo is not apps/web/public/apple-touch-icon.png. Write:\n  logo: ${logo}`)
  // Exactly these three keys under ui.favicon, each the web app's own file on the origin of
  // ui.link.
  const origin = config.match(/^ {2}link: (https:\/\/\S+)$/m)?.[1]
  assert.ok(origin, "config.yaml has no ui.link")
  const block = config.match(/^ {2}favicon:\n((?: {4}\S.*\n|\n)+)/m)?.[1] ?? ""
  assert.deepEqual(block.split("\n").map((line) => line.trim()).filter(Boolean), [
    `default: ${origin}/favicon.ico`,
    `size16x16: ${origin}/favicon-16x16.png`,
    `size32x32: ${origin}/favicon-32x32.png`,
  ])
  for (const file of ["favicon.ico", "favicon-16x16.png", "favicon-32x32.png"]) {
    assert.ok(existsSync(web(file)), `apps/web/public has no ${file}`)
  }
})
