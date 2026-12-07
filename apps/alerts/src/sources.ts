import { createPublicClient, decodeEventLog, encodePacked, formatUnits, getAddress, http, keccak256, type Address, type Hex } from "viem"
import { CHAINS, CONTRACTS, PUBLIC_RPC_URLS, SUBGRAPH_STALE_AFTER_SECONDS, missingSubgraphError, subgraphEndpoints,
  indexedEvent, stakingAbi, merkleDropAbi, rewardProofPath, resolveRewardsSource, readRewardsFile } from "@cobuilders/safenet-core"
import { mainnetClient } from "./auth.js"
import type { Chronology, RoundEvent } from "./chronology.js"
import type { Env, Subscription, Trigger } from "./types.js"
import { CHRONOLOGY_BATCH_EVENTS, ChronologyRangeCapacity, persistChronologyBatch } from "./archive.js"
import type { Database } from "./db.js"

const abi = [indexedEvent("aegisFrostCoordinator", "SignShared"), indexedEvent("aegisFrostCoordinator", "SignCompleted"),
  indexedEvent("aegisFrostCoordinator", "KeyGenConfirmed"), indexedEvent("aegisConsensus", "ValidatorStakerSet"), indexedEvent("aegisConsensus", "TransactionAttested")]
/** Recognize result-size errors only. Auth, rate limits and transport failures stay failures. */
function isLogRangeLimit(error: unknown): boolean {
  for (let depth = 0; depth < 8 && error instanceof Error; depth++, error = error.cause) {
    if (/query returned more than|too many (?:results|logs)|(?:log response|response|result) size (?:exceeded|too large)|block range[^\n]*(?:exceed|too wide)/i.test(error.message)) return true
  }
  return false
}
/**
 * The Mainnet subgraph: SUBGRAPH_URL_MAINNET when set, else core's Network gateway URL for
 * GRAPH_API_KEY. Throws, naming both, when neither is set. The URL carries the key, so it is
 * never logged, and the Worker samples no traces.
 */
export function mainnetSubgraphUrl(env: Pick<Env, "SUBGRAPH_URL_MAINNET" | "GRAPH_API_KEY">): string {
  const url = subgraphEndpoints({ graphApiKey: env.GRAPH_API_KEY, overrides: { mainnet: env.SUBGRAPH_URL_MAINNET } }).mainnet
  if (!url) throw missingSubgraphError("mainnet")
  return url
}
export async function advanceChronology(env: Env, previous: Chronology, db: Database, holder: string) {
  if (previous.archiveVersion !== 1) throw new Error("Chronology archive migration required")
  const client = createPublicClient({ chain: CHAINS.gnosis, transport: http(env.GNOSIS_RPC_URL || PUBLIC_RPC_URLS.gnosis[0], { timeout: 10_000, retryCount: 1 }) })
  if (await client.getChainId() !== CHAINS.gnosis.id) throw new Error("Gnosis chain mismatch")
  const head = await client.getBlock({ blockTag: "finalized" })
  if (Date.now() / 1000 - Number(head.timestamp) > SUBGRAPH_STALE_AFTER_SECONDS) throw new Error("Gnosis head stale")
  let state = previous
  if (state.hash && (await client.getBlock({ blockNumber: BigInt(state.cursor) })).hash !== state.hash) throw new Error("Finalized checkpoint changed; rebuild required")
  // Bounded backfill per invocation. Never declare the current streak before reaching the head.
  for (let page = 0; page < 10 && BigInt(state.cursor) < head.number; page++) {
    const fromBlock = BigInt(state.cursor) + 1n
    let toBlock = fromBlock + 1999n < head.number ? fromBlock + 1999n : head.number
    for (;;) {
      let logs
      try {
        logs = await client.getLogs({ address: [CONTRACTS.aegisFrostCoordinator.address, CONTRACTS.aegisConsensus.address], fromBlock, toBlock })
      } catch (error) {
        if (!isLogRangeLimit(error) || toBlock === fromBlock) throw error
        toBlock = fromBlock + (toBlock - fromBlock) / 2n
        continue
      }
      // Shrink dense ranges before decoding/hydrating. Commit only complete blocks.
      if (logs.length > CHRONOLOGY_BATCH_EVENTS) {
        if (toBlock === fromBlock) throw new Error("Single block exceeds chronology event capacity")
        toBlock = fromBlock + (toBlock - fromBlock) / 2n
        continue
      }
      const times = new Map<string, number>()
      const events: RoundEvent[] = []
      for (const log of logs) {
        let decoded
        try { decoded = decodeEventLog({ abi, data: log.data, topics: log.topics, strict: true }) } catch { continue }
        const block = log.blockNumber.toString()
        if (!times.has(block)) times.set(block, Number((await client.getBlock({ blockNumber: log.blockNumber })).timestamp))
        const base = { block, index: log.logIndex, time: times.get(block)! }
        const { eventName, args } = decoded
        if (eventName === "SignShared") events.push({ ...base, kind: "share", sid: args.sid, root: args.selectionRoot, participant: args.participant })
        else if (eventName === "SignCompleted") events.push({ ...base, kind: "completed", sid: args.sid, root: args.selectionRoot })
        else if (eventName === "TransactionAttested") events.push({ ...base, kind: "attested", sid: args.signatureId })
        else if (eventName === "ValidatorStakerSet") events.push({ ...base, kind: "member", participant: args.validator, staker: args.staker })
        else if (eventName === "KeyGenConfirmed") events.push({ ...base, kind: "member", participant: args.participant })
      }
      const through = await client.getBlock({ blockNumber: toBlock })
      try {
        state = await persistChronologyBatch(db, holder, state, events, toBlock, through.hash, Number(head.timestamp))
      } catch (error) {
        if (!(error instanceof ChronologyRangeCapacity) || toBlock === fromBlock) throw error
        toBlock = fromBlock + (toBlock - fromBlock) / 2n
        continue
      }
      break
    }
  }
  return { state, current: BigInt(state.cursor) === head.number, time: Number(head.timestamp) }
}
/** `covers` lists every event key one message stands for, `key` first. Absent, the message covers `key` alone. */
export interface Condition { trigger: Trigger; key: string; body: string; covers?: string[] }

/** SAFE has 18 decimals. Whole tokens with at most four decimals, rounded down: "1,000.5 SAFE". */
function safe(amount: bigint): string {
  const [whole, fraction = ""] = formatUnits(amount, 18).split(".") as [string, string?]
  const decimals = fraction.slice(0, 4).replace(/0+$/, "")
  if (whole === "0" && !decimals && amount > 0n) return "less than 0.0001 SAFE"
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${decimals ? `.${decimals}` : ""} SAFE`
}
/** One message for every withdrawal that can be claimed now. It names at most five amounts. */
export function cooldownBody(amounts: bigint[]): string {
  if (amounts.length === 1) return `A withdrawal of ${safe(amounts[0]!)} has finished its cooldown. Open Safenet to review and claim.`
  const named = amounts.slice(0, 5).map(safe)
  const rest = amounts.length - named.length
  const list = rest ? `${named.join(", ")} and ${rest} more` : `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`
  return `${amounts.length} withdrawals have finished their cooldown: ${list}. Open Safenet to review and claim.`
}

// Mainnet finality normally trails by 2–3 epochs (about 13–19 minutes).
// Allow that lag plus margin; the subgraph's 15-minute bound is not a finality bound.
const MAINNET_FINALIZED_MAX_AGE_SECONDS = 30 * 60

export async function walletConditions(env: Env, sub: Subscription): Promise<{ events: Condition[]; validators: Address[]; failed: number }> {
  const wallet = getAddress(sub.wallet)
  const client = mainnetClient(env)
  if (await client.getChainId() !== CHAINS.mainnet.id) throw new Error("Mainnet chain mismatch")
  const block = await client.getBlock({ blockTag: "finalized" })
  if (Date.now() / 1000 - Number(block.timestamp) > MAINNET_FINALIZED_MAX_AGE_SECONDS) throw new Error("Mainnet head stale")
  const events: Condition[] = []
  let failed = 0
  if (sub.triggers.includes("cooldown")) {
    const ready: { key: string; amount: bigint }[] = []
    try {
      // Follow contract queue IDs so two equal withdrawals cannot share a deduplication key.
      const [head] = await client.readContract({ address: CONTRACTS.staking.address, abi: stakingAbi, functionName: "withdrawalQueues", args: [wallet], blockNumber: block.number })
      let id = head
      let count = 0
      while (id !== 0n) {
        if (++count > 1000) throw new Error("Withdrawal queue exceeds poll budget")
        const [amount, claimableAt, , next] = await client.readContract({ address: CONTRACTS.staking.address, abi: stakingAbi, functionName: "withdrawalNodes", args: [wallet, id], blockNumber: block.number })
        if (amount > 0n && claimableAt <= block.timestamp) ready.push({ key: `cooldown:${id}`, amount })
        id = next
      }
    } catch { failed++ }
    // One message for all of them, sent when at least one is new. Each keeps its own key, so a
    // withdrawal already announced does not cause another message by itself. A walk that failed
    // part way still announces what it verified before the failure.
    if (ready.length) events.push({ trigger: "cooldown", key: ready[0]!.key, covers: ready.map(item => item.key), body: cooldownBody(ready.map(item => item.amount)) })
  }
  if (sub.triggers.includes("rewards")) {
    try {
      const bases = env.REWARDS_BASE_URL ? [{ kind: "override" as const, url: env.REWARDS_BASE_URL.replace(/\/$/, "") }] : (await resolveRewardsSource(client)).bases
      const { value: proof } = await readRewardsFile<{ cumulativeAmount: string; merkleRoot: Hex; proof: Hex[] | null }>({
        bases, path: rewardProofPath(wallet), attempt: async (url, signal) => {
          const response = await fetch(url, { signal })
          if (response.status === 404) return null
          if (!response.ok) throw new Error("Reward proof unavailable")
          return response.json()
        },
      })
      if (proof) {
        if (!/^\d+$/.test(proof.cumulativeAmount)) throw new Error("Invalid reward amount")
        if (proof.proof !== null) {
          if (!Array.isArray(proof.proof) || proof.proof.length > 128) throw new Error("Invalid reward proof")
          let leaf = keccak256(encodePacked(["address", "uint256"], [wallet, BigInt(proof.cumulativeAmount)]))
          for (const sibling of proof.proof) {
            if (!/^0x[\da-f]{64}$/i.test(sibling)) throw new Error("Invalid reward proof")
            leaf = keccak256(encodePacked(["bytes32", "bytes32"], leaf.toLowerCase() < sibling.toLowerCase() ? [leaf, sibling] : [sibling, leaf]))
          }
          const [root, claimed] = await Promise.all([
            client.readContract({ address: CONTRACTS.merkleDrop.address, abi: merkleDropAbi, functionName: "merkleRoot", blockNumber: block.number }),
            client.readContract({ address: CONTRACTS.merkleDrop.address, abi: merkleDropAbi, functionName: "cumulativeClaimed", args: [wallet], blockNumber: block.number }),
          ])
          if (leaf.toLowerCase() === root.toLowerCase() && proof.merkleRoot.toLowerCase() === root.toLowerCase() && BigInt(proof.cumulativeAmount) > claimed) {
            events.push({ trigger: "rewards", key: `rewards:${root}:${proof.cumulativeAmount}`, body: "Rewards are claimable. Open Safenet to review the verified reward proof." })
          }
        }
      }
    } catch { failed++ }
  }
  const validators: Address[] = []
  if (sub.triggers.some(t => ["deregistered", "participation", "missed"].includes(t))) {
    try {
      // Pin all pagination to the finalized block, by hash: graph-node returns a null
      // _meta.block.timestamp for a block pinned by number. Verify each position and status on chain.
      let cursor = ""
      for (;;) {
        const response = await fetch(mainnetSubgraphUrl(env), {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ query: `query($wallet: Bytes!, $cursor: ID!, $block: Block_height) {
            _meta(block: $block) { block { number timestamp } hasIndexingErrors }
            delegations(first: 100, orderBy: id, orderDirection: asc, block: $block, where: {staker: $wallet, amount_gt: "0", id_gt: $cursor}) { id validator { id registeredAtBlock firstSeenAtBlock } }
          }`, variables: { wallet: wallet.toLowerCase(), cursor, block: { hash: block.hash } } }),
        })
        if (!response.ok) throw new Error("Delegation index unavailable")
        const json = await response.json() as { errors?: unknown; data?: { _meta: { block: { number: number; timestamp: number | null }; hasIndexingErrors: boolean }; delegations: { id: string; validator: { id: Address; registeredAtBlock: string | null; firstSeenAtBlock: string } }[] } }
        const data = json.data
        if (json.errors || !data || data._meta.hasIndexingErrors || data._meta.block.number !== Number(block.number)
          || typeof data._meta.block.timestamp !== "number" || Number(block.timestamp) - data._meta.block.timestamp > SUBGRAPH_STALE_AFTER_SECONDS) throw new Error("Delegation index stale")
        for (const row of data.delegations) {
          const validator = getAddress(row.validator.id)
          const stake = await client.readContract({ address: CONTRACTS.staking.address, abi: stakingAbi, functionName: "stakes", args: [wallet, validator], blockNumber: block.number })
          if (stake === 0n) continue
          validators.push(validator)
          if (sub.triggers.includes("deregistered")) {
            const registered = await client.readContract({ address: CONTRACTS.staking.address, abi: stakingAbi, functionName: "isValidator", args: [validator], blockNumber: block.number })
            if (!registered) events.push({ trigger: "deregistered", key: `deregistered:${validator}:${row.validator.registeredAtBlock ?? row.validator.firstSeenAtBlock}`, body: `Your validator ${validator} is not registered. Review your delegation.` })
          }
        }
        if (data.delegations.length < 100) break
        cursor = data.delegations.at(-1)!.id
        if (validators.length > 1000) throw new Error("Delegation poll budget exceeded")
      }
    } catch { failed++ }
  }
  return { events, validators, failed }
}
