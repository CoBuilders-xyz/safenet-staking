import assert from "node:assert/strict"
import { test } from "node:test"
import { NETWORK_GATEWAY_URLS, SEF_DATA, SUBGRAPH_STALE_AFTER_SECONDS, GNOSIS_INDEXED_PROGRAMME } from "@cobuilders/safenet-core"
import { createApp } from "../src/index.js"
import { ENV, GRAPH_API_KEY, HASH, NOW, OTHER, TARGET, graphData, meta, raw, sefRun, upstream, type FixtureOptions } from "./fixtures.js"

function app(options: FixtureOptions = {}) { return createApp({ fetch: upstream(options), ens: async () => null, now: () => NOW }) }
async function get(path: string, options: FixtureOptions = {}) { return app(options).request(`http://api.test/v1/${path}`, {}, ENV) }

test("reference wire contract: bare array, fractional rates, inactive and null preserved, SEF's label kept without ENS", async () => {
  const response = await get("validators")
  assert.equal(response.status, 200)
  // Drop-in compatible with validator-info.json: with no ENS name, the row carries SEF's values.
  assert.deepEqual(await response.json(), [raw])
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*")
  assert.match(response.headers.get("X-Data-Sources")!, /commit/)
  assert.match(response.headers.get("X-Data-Sources")!, /"ens":0,"sef":1,"address":0,"unavailable":0/)
})
test("a confirmed ENS name replaces SEF's label; a failed lookup keeps SEF's label and is disclosed", async () => {
  const resolved = createApp({ fetch: upstream(), ens: async () => "operator.eth", now: () => NOW })
  const r = await resolved.request("http://api.test/v1/validators", {}, ENV)
  assert.equal((await r.json() as typeof raw[])[0]!.label, "operator.eth")
  assert.match(r.headers.get("X-Data-Sources")!, /"ens":1,"sef":0/)
  const failed = createApp({ fetch: upstream(), ens: async () => { throw Error("secret URL must not escape") }, now: () => NOW })
  const f = await failed.request("http://api.test/v1/validators", {}, ENV)
  const body = await f.text()
  assert.equal((JSON.parse(body) as typeof raw[])[0]!.label, raw.label)
  assert.match(f.headers.get("X-Data-Sources")!, /"unavailable":1/)
  assert.doesNotMatch(body + f.headers.get("X-Data-Sources")!, /secret URL/)
})
test("the label is never empty: a blank SEF label without ENS becomes the address", async () => {
  for (const label of ["", "   "]) {
    const response = await get("validators", { rows: [{ ...raw, label }] })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), [{ ...raw, label: raw.address }])
    assert.match(response.headers.get("X-Data-Sources")!, /"sef":0,"address":1/)
  }
})
test("a non-blank SEF label is kept verbatim, padding included", async () => {
  const response = await get("validators", { rows: [{ ...raw, label: "  SEF Operator  " }] })
  assert.equal((await response.json() as typeof raw[])[0]!.label, "  SEF Operator  ")
})
test("ENS wins over a blank SEF label; an empty lookup result falls back to SEF's label", async () => {
  const named = createApp({ fetch: upstream({ rows: [{ ...raw, label: "" }] }), ens: async () => "operator.eth", now: () => NOW })
  assert.equal((await (await named.request("http://api.test/v1/validators", {}, ENV)).json() as typeof raw[])[0]!.label, "operator.eth")
  const empty = createApp({ fetch: upstream(), ens: async () => "", now: () => NOW })
  assert.equal((await (await empty.request("http://api.test/v1/validators", {}, ENV)).json() as typeof raw[])[0]!.label, raw.label)
})
test("a failed lookup and a blank SEF label give the address, and both are counted", async () => {
  const failed = createApp({ fetch: upstream({ rows: [{ ...raw, label: " " }] }), ens: async () => { throw Error() }, now: () => NOW })
  const response = await failed.request("http://api.test/v1/validators", {}, ENV)
  assert.equal((await response.json() as typeof raw[])[0]!.label, raw.address)
  assert.match(response.headers.get("X-Data-Sources")!, /"ens":0,"sef":0,"address":1,"unavailable":1/)
})
test("the detail endpoint carries the same label as the list", async () => {
  const response = await get(`validators/${TARGET}`)
  assert.equal((await response.json() as { label: string }).label, raw.label)
})
test("a row whose label is not a string is malformed, as validator-info.json always carries one", async () => {
  for (const row of [{ ...raw, label: undefined }, { ...raw, label: 7 }, { ...raw, label: null }]) {
    const response = await get("validators", { rows: [row] })
    assert.equal(response.status, 502)
  }
})
test("all six endpoints return actual typed results with provenance", async () => {
  for (const path of ["validators", `validators/${TARGET}`, `validators/${TARGET}/history?window=7d`, `validators/${TARGET}/events`, "system/stats", "health"]) {
    const response = await get(path)
    assert.equal(response.status, 200, path + " " + await response.clone().text())
  }
  const r = await get(`validators/${TARGET}`)
  assert.equal((await r.json() as Record<string, unknown>).totalStaked, "900719925474099300000")
})
test("bad address, query, window and cursor fail before upstream fetches", async () => {
  let fetched = false
  const a = createApp({ fetch: async () => { fetched = true; throw Error() }, now: () => NOW })
  for (const path of ["validators/bad", "validators?bust=1", `validators/${TARGET}/history?window=1d`, `validators/${TARGET}/events?cursor=bad`, `validators/${TARGET}/history?window=7d&window=all`]) {
    assert.equal((await a.request(`http://api.test/v1/${path}`, {}, ENV)).status, 400)
  }
  assert.equal(fetched, false)
})
test("a valid unlisted validator is 404, and absent indexed state is unavailable", async () => {
  assert.equal((await get(`validators/${OTHER}`)).status, 404)
  assert.equal((await get(`validators/${TARGET}`, { graph: () => ({ validator: null }) })).status, 503)
})
test("stale publication, missing/null freshness, indexing errors and stale blocks fail closed", async () => {
  assert.equal((await get("validators", { publication: NOW - SEF_DATA.staleAfterMs - 1 })).status, 503)
  for (const value of [null, { ...meta, hasIndexingErrors: true }, { ...meta, block: { ...meta.block, timestamp: null } }, { ...meta, block: { ...meta.block, timestamp: NOW / 1000 - SUBGRAPH_STALE_AFTER_SECONDS - 1 } }]) {
    const r = await get(`validators/${TARGET}`, { graph: q => ({ ...graphData(q), _meta: value }) })
    assert.ok(r.status >= 500)
    assert.equal(r.headers.get("Cache-Control"), "no-store")
  }
})
test("malformed upstream values and duplicate validators cannot produce successful defaults", async () => {
  for (const rows of [[{ ...raw, commission: "0.05" }], [{ ...raw, is_active: null }], [{ ...raw, participation_rate_14d: 2 }], [raw, raw], []]) {
    assert.equal((await get("validators", { rows })).status, 502)
  }
})
test("history isolates Aegis, keeps null for no ceremonies, and uses signing addresses despite different owners", async () => {
  const r = await get(`validators/${TARGET}/history?window=7d`)
  const d = await r.json() as { programme: string; points: { participation: number | null }[]; signingAddress: string }
  assert.equal(d.programme, GNOSIS_INDEXED_PROGRAMME)
  assert.equal(d.signingAddress, TARGET.toLowerCase())
  assert.equal(d.points.length, 7)
  assert.equal(d.points[0]!.participation, null)
  assert.equal(d.points.at(-1)!.participation, 0.8)
  for (const window of ["30d", "all"]) assert.equal((await get(`validators/${TARGET}/history?window=${window}`)).status, 200)
})
test("Beta-only membership never becomes zero Aegis participation", async () => {
  const r = await get(`validators/${TARGET}/history`, { graph: q => q.includes("query Signers") ? { ...graphData(q), consensuses: [{ programme: GNOSIS_INDEXED_PROGRAMME, validators: [] }] } : graphData(q) })
  assert.equal(r.status, 503)
  assert.match(await r.text(), /participation_unconfirmed/)
})
test("history rejects crossed programmes, impossible attendance and changed snapshots", async () => {
  for (const patch of [{ programme: "beta", attended: "1" }, { programme: GNOSIS_INDEXED_PROGRAMME, attended: "11" }]) {
    const r = await get(`validators/${TARGET}/history`, { graph: q => q.includes("query History") ? { ...graphData(q), validatorDays: [{ date: Math.floor(NOW / 86400_000) * 86400 - 86400, ...patch }] } : graphData(q) })
    assert.equal(r.status, 502)
  }
  const r = await get(`validators/${TARGET}/history`, { graph: q => ({ ...graphData(q), ...(q.includes("query History") ? { _meta: { ...meta, block: { ...meta.block, hash: `0x${"f".repeat(64)}` } } } : {}) }) })
  assert.equal(r.status, 503)
})
test("event cursor is tied to the validator and indexed hash", async () => {
  const cursor = btoa(JSON.stringify({ address: TARGET.toLowerCase(), hash: HASH, stake: "s1", withdrawal: "w1" }))
  let checked = false
  const r = await get(`validators/${TARGET}/events?cursor=${encodeURIComponent(cursor)}`, { graph: (q, v) => {
    if (q.includes("query Events")) { assert.deepEqual(v.block, { hash: HASH }); assert.equal(v.stakeAfter, "s1"); checked = true }
    return graphData(q)
  } })
  assert.equal(r.status, 200)
  assert.equal(checked, true)
  assert.equal((await get(`validators/${OTHER}/events?cursor=${encodeURIComponent(cursor)}`)).status, 400)
})
test("cache expires at source freshness and never stores errors", async () => {
  const entries = new Map<string, Response>()
  let time = NOW
  const a = createApp({ fetch: upstream({ publication: NOW - SEF_DATA.staleAfterMs + 2000 }), ens: async () => null, now: () => time,
    cache: { match: async key => entries.get(String(key instanceof Request ? key.url : key))?.clone(), put: async (key, response) => { entries.set(String(key instanceof Request ? key.url : key), response) } } })
  const one = await a.request("http://api.test/v1/validators", {}, ENV)
  assert.equal(one.headers.get("X-Cache"), "MISS")
  const two = await a.request("http://api.test/v1/validators", {}, ENV)
  assert.equal(two.headers.get("X-Cache"), "HIT")
  time += 2001
  assert.equal((await a.request("http://api.test/v1/validators", {}, ENV)).status, 503)
})
test("health reports dependency degradation and stays uncached", async () => {
  const r = await get("health", { publication: NOW - SEF_DATA.staleAfterMs - 1 })
  assert.equal(r.status, 503)
  assert.equal(r.headers.get("Cache-Control"), "no-store")
  assert.match(await r.text(), /degraded/)
})
test("health rechecks source expiry at completion, including the exact boundary", async () => {
  for (const dependency of ["sef", "subgraphs"]) {
    for (const elapsed of [999, 1000, 2000]) {
      let time = NOW
      const a = createApp({ now: () => time, ens: async () => { time = NOW + elapsed; return null },
        fetch: upstream(dependency === "sef" ? { publication: NOW - SEF_DATA.staleAfterMs + 1000 } : {
          graph: q => ({ ...graphData(q), _meta: { ...meta, block: { ...meta.block,
            timestamp: NOW / 1000 - SUBGRAPH_STALE_AFTER_SECONDS + 1 } } }),
        }) })
      const r = await a.request("http://api.test/v1/health", {}, ENV)
      assert.equal(r.status, elapsed < 1000 ? 200 : 503)
      assert.equal(r.headers.get("Cache-Control"), "no-store")
      const body = await r.json() as { checkedAt: string; failures: { dependency: string; code: string }[] }
      assert.equal(body.checkedAt, new Date(time).toISOString())
      assert.deepEqual(body.failures, elapsed < 1000 ? [] : [{ dependency, code: "stale_upstream" }])
    }
  }
})
test("health and stats share bounded successful reads, then expose an outage after expiry", async () => {
  for (const first of ["health", "system/stats"]) {
    const entries = new Map<string, Response>()
    let time = NOW, queries = 0, offline = false
    const original = upstream()
    const a = createApp({ ens: async () => null, now: () => time,
      fetch: (async (url, init) => {
        if (init?.method === "POST") {
          queries++
          if (offline) throw new Error("upstream unavailable")
        }
        return original(url, init)
      }) as typeof fetch,
      cache: { match: async key => entries.get(String(key instanceof Request ? key.url : key))?.clone(),
        put: async (key, response) => { entries.set(String(key instanceof Request ? key.url : key), response) } } })
    assert.equal((await a.request(`http://api.test/v1/${first}`, {}, ENV)).status, 200)
    offline = true
    for (const route of ["health", "system/stats", "health"]) {
      const r = await a.request(`http://api.test/v1/${route}`, {}, ENV)
      assert.equal(r.status, 200)
      if (route === "health") assert.equal(r.headers.get("Cache-Control"), "no-store")
    }
    assert.equal(queries, 2)
    time += 60_001
    const degraded = await a.request("http://api.test/v1/health", {}, ENV)
    assert.equal(degraded.status, 503)
    assert.match(await degraded.text(), /degraded/)
    assert.equal(queries, 4)
    assert.equal((await a.request("http://api.test/v1/system/stats", {}, ENV)).status, 502)
  }
})
test("upstream exceptions are redacted and GraphQL errors cannot be mistaken for empty results", async () => {
  const a = createApp({ fetch: async () => { throw Error("https://secret.example/token") }, now: () => NOW })
  const r = await a.request("http://api.test/v1/validators", {}, ENV)
  assert.equal(r.status, 502)
  assert.doesNotMatch(await r.text(), /secret|token/)
})

test("events page preserves claimed withdrawals and resumes both collections without dropping rows", async () => {
  const stakes = Array.from({ length: 100 }, (_, i) => ({ id: `stake-${String(i).padStart(3, "0")}`, staker: OTHER, amount: "10", blockNumber: "10", timestamp: "100", transactionHash: HASH }))
  const withdrawals = [{ id: "1", staker: OTHER, amount: "20", claimed: true, initiatedAtBlock: "1", initiatedAtTimestamp: "10", initiatedTxHash: HASH, claimedAtBlock: "2", claimedAtTimestamp: "20", claimedTxHash: HASH }]
  const options: FixtureOptions = { graph: (q, v) => {
    if (!q.includes("query Events")) return graphData(q)
    return v.stakeAfter === "" ? { stakes, withdrawals } : { stakes: [{ ...stakes[0], id: "stake-100" }], withdrawals: [] }
  } }
  const r = await get(`validators/${TARGET}/events`, options)
  const first = await r.json() as { nextCursor: string; withdrawals: { claimed: boolean; claimedAtTimestamp: string }[] }
  assert.equal(first.withdrawals[0]!.claimedAtTimestamp, "20")
  const cursor = JSON.parse(atob(first.nextCursor)) as { stake: string; withdrawal: string }
  assert.equal(cursor.stake, "stake-099")
  assert.equal(cursor.withdrawal, "1")
  const next = await get(`validators/${TARGET}/events?cursor=${encodeURIComponent(first.nextCursor)}`, options)
  const second = await next.json() as { nextCursor: string | null; stakes: { id: string }[] }
  assert.equal(second.nextCursor, null)
  assert.equal(second.stakes[0]!.id, "stake-100")
})
test("event pages reject duplicate, unordered, oversized and non-advancing collections", async () => {
  for (const collection of ["stakes", "withdrawals"]) {
    const row = { staker: OTHER, amount: "10", blockNumber: "1", timestamp: "10", transactionHash: HASH,
      claimed: false, initiatedAtBlock: "1", initiatedAtTimestamp: "10", initiatedTxHash: HASH }
    for (const ids of [["b", "b"], ["c", "b"], ["a"], Array.from({ length: 101 }, (_, i) => `b${String(i).padStart(3, "0")}`)]) {
      const cursor = btoa(JSON.stringify({ address: TARGET.toLowerCase(), hash: HASH, stake: "a", withdrawal: "a" }))
      const r = await get(`validators/${TARGET}/events?cursor=${encodeURIComponent(cursor)}`, {
        graph: q => q.includes("query Events") ? { stakes: [], withdrawals: [], [collection]: ids.map(id => ({ ...row, id })) } : graphData(q),
      })
      assert.equal(r.status, 502, `${collection}: ${ids.length} rows`)
      assert.equal(r.headers.get("Cache-Control"), "no-store")
      assert.match(await r.text(), /invalid_upstream/)
    }
  }
})
test("GraphQL partial errors and timeout cannot pass health as successful data", async () => {
  const base = upstream()
  const a = createApp({ fetch: (async (input, init) => init?.method === "POST" ? Response.json({ data: graphData(String(init.body)), errors: [{ message: "private upstream info" }] }) : base(input, init)) as typeof fetch, ens: async () => null, now: () => NOW })
  const r = await a.request("http://api.test/v1/system/stats", {}, ENV)
  assert.equal(r.status, 502)
  assert.doesNotMatch(await r.text(), /private/)
  const b = createApp({ fetch: async () => { throw new DOMException("Timed out", "TimeoutError") }, now: () => NOW })
  assert.equal((await b.request("http://api.test/v1/validators", {}, ENV)).status, 504)
})
test("list metadata cache is shared across routes, and expired entries are not reused", async () => {
  const entries = new Map<string, Response>()
  let publications = 0, time = NOW
  const original = upstream()
  const a = createApp({ fetch: (async (url, init) => { if (String(url) === SEF_DATA.validatorInfoCommits) publications++; return original(url, init) }) as typeof fetch,
    ens: async () => null, now: () => time,
    cache: { match: async key => entries.get(String(key instanceof Request ? key.url : key))?.clone(), put: async (key, response) => { entries.set(String(key instanceof Request ? key.url : key), response) } } })
  await a.request("http://api.test/v1/validators", {}, ENV)
  await a.request(`http://api.test/v1/validators/${TARGET}/events`, {}, ENV)
  assert.equal(publications, 1)
  time += 300_001
  await a.request("http://api.test/v1/validators", {}, ENV)
  assert.equal(publications, 2)
})

test("all-history pagination reads beyond 500 days at one snapshot", async () => {
  const time = NOW + 600 * 86400_000
  const firstDay = Math.floor(NOW / 86400_000) * 86400 - 10 * 86400
  const rows = Array.from({ length: 600 }, (_, i) => ({ date: firstDay + i * 86400, programme: GNOSIS_INDEXED_PROGRAMME, attestationCeremonies: "10" }))
  let pages = 0
  const a = createApp({ now: () => time, ens: async () => null, fetch: upstream({ publication: time - 1000, graph: (q, v) => {
    const currentMeta = { ...meta, block: { ...meta.block, timestamp: time / 1000 - 20 } }
    if (!q.includes("query History")) return { ...graphData(q), _meta: currentMeta }
    assert.equal(v.hash, HASH)
    pages++
    const page = rows.filter(row => row.date > Number(v.after)).slice(0, 500)
    return { _meta: currentMeta, consensusDays: page, validatorDays: page.map(row => ({ date: row.date, programme: row.programme, attended: "7" })) }
  } }) })
  const r = await a.request(`http://api.test/v1/validators/${TARGET}/history?window=all`, {}, ENV)
  assert.equal(r.status, 200, await r.clone().text())
  const d = await r.json() as { points: { ceremonies: string; attended: string }[] }
  assert.equal(pages, 2)
  assert.equal(d.points.filter(point => point.ceremonies === "10").length, 600)
  assert.equal(d.points.filter(point => point.attended === "7").length, 600)
})

test("health never reuses SEF metadata beyond 60 seconds even when list routes prime the cache", async () => {
  for (const first of ["health", "validators"]) {
    const entries = new Map<string, Response>()
    let time = NOW, offline = false
    const original = upstream()
    const a = createApp({ ens: async () => null, now: () => time,
      fetch: (async (url, init) => {
        if (offline && String(url) === SEF_DATA.validatorInfoCommits) throw new Error("SEF unavailable")
        return original(url, init)
      }) as typeof fetch,
      cache: { match: async key => entries.get(String(key instanceof Request ? key.url : key))?.clone(),
        put: async (key, response) => { entries.set(String(key instanceof Request ? key.url : key), response) } } })
    assert.equal((await a.request(`http://api.test/v1/${first}`, {}, ENV)).status, 200)
    offline = true
    time = NOW + 59_999
    assert.equal((await a.request("http://api.test/v1/health", {}, ENV)).status, 200)
    for (const age of [60_000, 299_000]) {
      time = NOW + age
      const r = await a.request("http://api.test/v1/health", {}, ENV)
      assert.equal(r.status, 503)
      assert.equal(r.headers.get("Cache-Control"), "no-store")
      const body = await r.json() as { failures: { dependency: string }[] }
      assert.ok(body.failures.some(f => f.dependency === "sef"))
    }
  }
})

test("GitHub secret authenticates only GitHub API metadata, the Graph key only the gateway, and neither enters responses or caches", async () => {
  const github: string[] = [SEF_DATA.validatorInfoCommits, SEF_DATA.updateRuns]
  for (const token of [undefined, "fixture-only-github-credential"]) {
    for (const route of ["validators", "health"]) {
      const original = upstream(), seen = new Map<string, string | null>(), cached: string[] = []
      const a = createApp({ ens: async () => null, now: () => NOW,
        fetch: (async (input, init) => {
          seen.set(String(input), new Headers(init?.headers).get("Authorization"))
          return original(input, init)
        }) as typeof fetch,
        cache: { match: async () => undefined, put: async (_key, response) => { cached.push(await response.text()) } },
      })
      const response = await a.request(`http://api.test/v1/${route}`, {}, { ...ENV, GITHUB_TOKEN: token })
      assert.equal(response.status, 200)
      // Checked after the response: a failed assertion inside fetch would read as an upstream failure.
      assert.ok(seen.size >= 3)
      for (const url of github) assert.ok(seen.has(url))
      for (const [url, authorization] of seen) {
        const gateway = Object.values(NETWORK_GATEWAY_URLS).includes(url)
        assert.equal(authorization, github.includes(url) && token ? `Bearer ${token}` : gateway ? `Bearer ${GRAPH_API_KEY}` : null)
        assert.ok(!url.includes(GRAPH_API_KEY))
      }
      assert.doesNotMatch(await response.text() + JSON.stringify([...response.headers]) + cached.join(""),
        new RegExp(`fixture-only-github-credential|${GRAPH_API_KEY}`))
    }
  }
})

const HOUR = 3_600_000
/** The SEF entry of X-Data-Sources. */
async function sefSource(response: Response) {
  return (JSON.parse(response.headers.get("X-Data-Sources")!) as Record<string, unknown>[]).find(s => s.source === "sef")!
}
test("file unchanged, cron alive: an old file commit with a recent successful update run is current", async () => {
  // SEF commits validator-info.json only when a rate changed. Here the last change is 29 hours
  // old and the job last succeeded two hours ago.
  const committed = NOW - 29 * HOUR, ran = NOW - 2 * HOUR - 17 * 60_000
  const options = { publication: committed, run: sefRun(ran) }
  const response = await get("validators", options)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), [raw])
  const source = await sefSource(response)
  assert.equal(source.committedAt, new Date(committed).toISOString())
  assert.equal(source.publishedAt, new Date(ran).toISOString())
  assert.equal(source.publishedBy, "update run")
  // The window ends at the hour of the run that recomputed the rates, not of the old commit.
  const end = Math.floor(ran / HOUR) * HOUR
  assert.deepEqual(source.window, { start: new Date(end - 14 * 24 * HOUR).toISOString(), end: new Date(end).toISOString() })
  const health = await get("health", options)
  assert.equal(health.status, 200)
  assert.deepEqual((await health.json() as { failures: unknown[] }).failures, [])
})
test("a dead cron still goes stale: an old commit and a last run past the threshold fail closed", async () => {
  const committed = NOW - 29 * HOUR
  assert.equal((await get("validators", { publication: committed, run: sefRun(NOW - SEF_DATA.staleAfterMs + 1000) })).status, 200)
  const options = { publication: committed, run: sefRun(NOW - SEF_DATA.staleAfterMs - 1) }
  const response = await get("validators", options)
  assert.equal(response.status, 503)
  assert.equal((await response.json() as { error: { code: string } }).error.code, "stale_upstream")
  assert.equal(response.headers.get("Cache-Control"), "no-store")
  const health = await get("health", options)
  assert.equal(health.status, 503)
  assert.deepEqual((await health.json() as { failures: unknown[] }).failures, [{ dependency: "sef", code: "stale_upstream" }])
})
test("the data expires nine hours after the update run, not after the file commit", async () => {
  const entries = new Map<string, Response>()
  let time = NOW
  const a = createApp({ fetch: upstream({ publication: NOW - 29 * HOUR, run: sefRun(NOW - SEF_DATA.staleAfterMs + 2000) }), ens: async () => null, now: () => time,
    cache: { match: async key => entries.get(String(key instanceof Request ? key.url : key))?.clone(), put: async (key, response) => { entries.set(String(key instanceof Request ? key.url : key), response) } } })
  const one = await a.request("http://api.test/v1/validators", {}, ENV)
  assert.equal(one.status, 200)
  assert.equal(one.headers.get("X-Data-Expires-At"), String(NOW + 2000))
  time += 2001
  assert.equal((await a.request("http://api.test/v1/validators", {}, ENV)).status, 503)
})
test("without a usable update run the file commit time decides, fresh or stale", async () => {
  const unusable: NonNullable<FixtureOptions["run"]>[] = [
    "none", "error", { ...sefRun(NOW - HOUR), conclusion: "failure" }, { ...sefRun(NOW - HOUR), status: "in_progress" },
    { ...sefRun(NOW - HOUR), head_branch: "test-branch" }, { ...sefRun(NOW - HOUR), run_started_at: "not a date" },
    { ...sefRun(NOW - HOUR), run_started_at: null }, sefRun(NOW + 61_000),
  ]
  for (const run of unusable) {
    const stale = await get("validators", { publication: NOW - SEF_DATA.staleAfterMs - 1, run })
    assert.equal(stale.status, 503)
    assert.equal((await stale.json() as { error: { code: string } }).error.code, "stale_upstream")
    const fresh = await get("validators", { publication: NOW - 4 * HOUR, run })
    assert.equal(fresh.status, 200)
    const source = await sefSource(fresh)
    assert.equal(source.publishedAt, new Date(NOW - 4 * HOUR).toISOString())
    assert.equal(source.publishedBy, "file commit")
  }
  // A request that throws, as on a timeout or a refused connection, is the same.
  const original = upstream({ publication: NOW - 4 * HOUR })
  const a = createApp({ ens: async () => null, now: () => NOW,
    fetch: (async (url, init) => { if (String(url) === SEF_DATA.updateRuns) throw new Error("GitHub unavailable"); return original(url, init) }) as typeof fetch })
  const response = await a.request("http://api.test/v1/validators", {}, ENV)
  assert.equal(response.status, 200)
  assert.equal((await sefSource(response)).publishedBy, "file commit")
})
test("a publication between the two GitHub reads never pairs the old file with the new run", async () => {
  // SEF's job pushes its commit before it succeeds: once a read shows the run, the commit exists.
  const ran = NOW - 60_000, pushed = ran + 20_000
  const before = upstream({ publication: NOW - 29 * HOUR, run: sefRun(ran) }), after = upstream({ publication: pushed, run: sefRun(ran) })
  let runSeen = false
  const a = createApp({ ens: async () => null, now: () => NOW,
    fetch: (async (url, init) => { if (String(url) === SEF_DATA.updateRuns) runSeen = true; return (runSeen ? after : before)(url, init) }) as typeof fetch })
  const response = await a.request("http://api.test/v1/validators", {}, ENV)
  assert.equal(response.status, 200)
  const source = await sefSource(response)
  assert.equal(source.committedAt, new Date(pushed).toISOString())
  assert.equal(source.publishedBy, "file commit")
})
test("a file commit newer than the last update run decides", async () => {
  const response = await get("validators", { publication: NOW - HOUR, run: sefRun(NOW - 4 * HOUR) })
  assert.equal(response.status, 200)
  const source = await sefSource(response)
  assert.equal(source.publishedAt, new Date(NOW - HOUR).toISOString())
  assert.equal(source.publishedBy, "file commit")
})

test("noncanonical event cursors fail before cache or upstream access", async () => {
  const cursor = { address: TARGET.toLowerCase(), hash: HASH, stake: "s", withdrawal: "w" }
  const canonical = btoa(JSON.stringify(cursor))
  const variants = [
    btoa(JSON.stringify({ ...cursor, hash: `0x${"A".repeat(64)}` })),
    btoa(JSON.stringify(cursor, null, 2)),
    btoa(JSON.stringify({ hash: HASH, address: cursor.address, stake: "s", withdrawal: "w" })),
    btoa(JSON.stringify({ ...cursor, ignored: true })),
    `${canonical}\n`,
  ]
  if (canonical.endsWith("=")) variants.push(canonical.replace(/=+$/, ""))
  let accesses = 0
  const a = createApp({ fetch: async () => { accesses++; throw Error() },
    cache: { match: async () => { accesses++; return undefined }, put: async () => {} }, now: () => NOW })
  for (const encoded of variants) {
    const response = await a.request(`http://api.test/v1/validators/${TARGET}/events?cursor=${encodeURIComponent(encoded)}`, {}, ENV)
    assert.equal(response.status, 400)
    assert.equal((await response.json() as { error: { code: string } }).error.code, "invalid_cursor")
  }
  assert.equal(accesses, 0)
})

test("event cursors canonicalize upstream block hash case and resume at that snapshot", async () => {
  const stakes = Array.from({ length: 100 }, (_, i) => ({ id: `s${String(i).padStart(3, "0")}`, staker: OTHER,
    amount: "1", blockNumber: "1", timestamp: "1", transactionHash: HASH }))
  const options: FixtureOptions = { graph: (query, variables) => {
    if (!query.includes("query Events")) return graphData(query)
    if (variables.stakeAfter !== "") assert.deepEqual(variables.block, { hash: HASH })
    return { _meta: { ...meta, block: { ...meta.block, hash: `0x${"A".repeat(64)}` } },
      stakes: variables.stakeAfter === "" ? stakes : [], withdrawals: [] }
  } }
  const first = await get(`validators/${TARGET}/events`, options)
  assert.equal(first.status, 200)
  const { nextCursor } = await first.json() as { nextCursor: string }
  assert.equal((JSON.parse(atob(nextCursor)) as { hash: string }).hash, HASH)
  const next = await get(`validators/${TARGET}/events?cursor=${encodeURIComponent(nextCursor)}`, options)
  assert.equal(next.status, 200)
  assert.equal((await next.json() as { nextCursor: unknown }).nextCursor, null)
})

test("detail preserves nullable registration separately from first observation", async () => {
  for (const registeredAtTimestamp of [null, "1774529219"]) {
    const response = await get(`validators/${TARGET}`, { graph: q => {
      assert.match(q, /registeredAtTimestamp firstSeenAtTimestamp/)
      const data = graphData(q)
      return { ...data, validator: { ...data.validator as Record<string, unknown>, registeredAtTimestamp } }
    } })
    assert.equal(response.status, 200)
    const data = await response.json() as Record<string, unknown>
    assert.equal(data.registeredAtTimestamp, registeredAtTimestamp)
    assert.equal(data.firstSeenAtTimestamp, "1774528907")
  }
})

test("without GRAPH_API_KEY the subgraph routes answer 503 and name it, and old SUBGRAPH_URL_* secrets are ignored", async () => {
  const seen: string[] = []
  const original = upstream()
  const a = createApp({ ens: async () => null, now: () => NOW, fetch: (async (input, init) => {
    seen.push(String(input))
    return original(input, init)
  }) as typeof fetch })
  // What the Worker held before this change: full URLs with a key in the path, as secrets.
  const legacy = { SUBGRAPH_URL_MAINNET: "https://legacy.test/api/old-key/mainnet", SUBGRAPH_URL_GNOSIS: "https://legacy.test/api/old-key/gnosis" }
  const r = await a.request("http://api.test/v1/system/stats", {}, { ...legacy, GRAPH_API_KEY: "" })
  assert.equal(r.status, 503)
  assert.match(JSON.stringify(await r.json()), /no GRAPH_API_KEY/)
  assert.ok(seen.every(url => !url.includes("legacy.test")))
  const ok = await a.request("http://api.test/v1/system/stats", {}, { ...legacy, ...ENV })
  assert.equal(ok.status, 200)
  assert.ok(seen.every(url => !url.includes("legacy.test")))
})
