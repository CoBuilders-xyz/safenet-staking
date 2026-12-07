// Subgraph Studio deleted the versions packages/core once named as the default on 2026-12-04,
// and every reader that fell back to them broke at once. Readers now use The Graph Network
// gateway with a key, or a URL the operator sets. This fails when a tracked file names a Studio
// query endpoint again, so a default that can die silently does not come back.
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "../..")
// Built from parts, so this file does not match itself.
const STUDIO_QUERY_HOST = ["api", "studio", "thegraph", "com"].join(".")

test("no tracked file names a Subgraph Studio query endpoint", () => {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean)
  const hits = files.filter((file) => {
    let text
    try { text = readFileSync(resolve(root, file), "utf8") } catch { return false }
    return text.includes(STUDIO_QUERY_HOST)
  })
  assert.deepEqual(hits, [], `These files name ${STUDIO_QUERY_HOST}. Use the Network gateway (packages/core/src/subgraphs.ts).`)
})
