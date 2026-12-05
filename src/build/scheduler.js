// Shared work queue for several builder bots. No mineflayer in here, so it can be tested offline.
//
// Tasks ({ pos, action, tier, late, ... }) are cut into work units:
//   unit = tier x phase x 8x8 column cell x height band
//   phase: 0 normal blocks and digging, 1 things that hang from above (chains, hanging lanterns),
//          2 `late` blocks, 3 water, 4 lava
//
// Order and dependencies:
//   - tiers are worked strictly one after the other (a finished tier is a finished-looking build)
//   - inside a tier a unit is claimable when the bands below it in the same cell and phase are
//     finished (hanging things: the bands ABOVE it), and all earlier phases in its cell and the
//     8 cells around it are finished
//   - a unit of normal blocks must also be connected: it touches the ground, or a unit next to it
//     (sharing a block face) is finished. Wide floors and roofs therefore grow outward from their
//     walls instead of being visited while nothing can be placed there. If nothing connected is
//     left, the rest is handed out anyway (hovering parts are built with scaffolding or given up).
//   - inside a unit the blocks are ordered so that each one has a neighbour that is placed before
//     it (bottom-up where possible); hanging things go top-down
//   - a free bot gets the nearest claimable unit, preferring cells that are at least two cells away
//     from every other working bot; it never gets a cell another bot is working in
//
// 'defer' results stay in the unit. The unit is parked and offered again after other work has
// progressed, each time after a longer wait (retryMs x 3^visits) unless nothing else is left to do.
// The rest of a unit is given up after `maxRounds` visits in a row without a single task resolved,
// or when those fruitless visits have cost more than `wasteMs` in total. What was given up is
// reported as one line per cause when the tier ends (giveUpSummary), not per unit.
const PHASE = { NORMAL: 0, HANG: 1, LATE: 2, WATER: 3, LAVA: 4 }

function phaseOf (task) {
  if (task.action === 'lava' || task.name === 'lava') return PHASE.LAVA
  if (task.action === 'water') return PHASE.WATER
  if (task.late) return PHASE.LATE
  if (task.action === 'dig') return PHASE.NORMAL
  const p = task.props || {}
  if (/chain$/.test(task.name || '') && (p.axis === undefined || p.axis === 'y')) return PHASE.HANG
  if (String(p.hanging) === 'true') return PHASE.HANG
  return PHASE.NORMAL
}

function createScheduler (tasks, opts = {}) {
  const CELL = opts.cell || 8
  const BAND = opts.band || 8
  const INNER_ROUNDS = 3
  const CHUNK = opts.chunk || 48 // tasks handed to the placer at once; also how late a stop() takes effect
  const RETRY_MS = opts.retryMs ?? 1500
  const WASTE_MS = opts.wasteMs ?? 6000
  const log = opts.log || (() => {})
  const why = opts.why || (() => null) // task -> reason of its last defer, for the summary
  let maxRounds = opts.maxRounds || 3
  const gaveUp = new Map() // tier -> Map(cause -> { n, names: Map(name -> n), example })
  const reported = new Set() // tiers whose give-up summary was printed in this pass
  let repairing = false
  // asked before a tier after the first is opened: (tier, taskCount) -> boolean
  let mayStartTier = opts.mayStartTier || (() => true)

  const units = []
  const byCell = new Map() // "tier|cx|cz" -> units of that cell in that tier
  const tierStats = new Map() // tier -> { total, done, skipped, gaveUp }
  const cellKey = (tier, cx, cz) => `${tier}|${cx}|${cz}`

  {
    const byId = new Map()
    for (const t of tasks) {
      const tier = t.tier || 1
      const phase = phaseOf(t)
      const cx = Math.floor(t.pos.x / CELL)
      const cz = Math.floor(t.pos.z / CELL)
      const band = Math.floor(t.pos.y / BAND)
      const id = `${tier}|${phase}|${cx}|${cz}|${band}`
      let u = byId.get(id)
      if (!u) {
        u = { id, tier, phase, cx, cz, band, tasks: [], pending: [], state: 'open', owner: null, rounds: 0, wasted: 0, parkedAt: 0, parkMark: 0, sum: [0, 0, 0] }
        byId.set(id, u)
        units.push(u)
        const k = cellKey(tier, cx, cz)
        if (!byCell.has(k)) byCell.set(k, [])
        byCell.get(k).push(u)
      }
      u.tasks.push(t)
      u.sum[0] += t.pos.x; u.sum[1] += t.pos.y; u.sum[2] += t.pos.z
      if (!tierStats.has(tier)) tierStats.set(tier, { total: 0, done: 0, skipped: 0, gaveUp: 0 })
      tierStats.get(tier).total++
    }
    // which unit owns which position (normal blocks only): for connectivity
    const owner = new Map()
    const pk = (x, y, z) => `${x},${y},${z}`
    for (const u of units) if (u.phase === PHASE.NORMAL) for (const t of u.tasks) if (t.action !== 'dig') owner.set(pk(t.pos.x, t.pos.y, t.pos.z), u)
    const groundY = opts.groundY
    const SIX = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]
    for (const u of units) {
      const n = u.tasks.length
      u.centre = { x: u.sum[0] / n + 0.5, y: u.sum[1] / n, z: u.sum[2] / n + 0.5 }
      u.adj = new Set()
      u.grounded = groundY === undefined
      // digging top-down first, then placing bottom-up; rows walked as a snake so the bot moves little
      u.tasks.sort((a, b) => {
        const da = a.action === 'dig' ? 0 : 1; const db = b.action === 'dig' ? 0 : 1
        if (da !== db) return da - db
        if (a.pos.y !== b.pos.y) return (da === 0 || u.phase === PHASE.HANG) ? b.pos.y - a.pos.y : a.pos.y - b.pos.y
        if (a.pos.z !== b.pos.z) return (a.pos.y & 1) ? b.pos.z - a.pos.z : a.pos.z - b.pos.z
        return ((a.pos.y + a.pos.z) & 1) ? b.pos.x - a.pos.x : a.pos.x - b.pos.x
      })
      if (u.phase === PHASE.NORMAL) {
        // order by connectivity: a block goes after one of its neighbours (in this unit, in another
        // unit, or the ground). Repeated sweeps keep the bottom-up snake order where they can.
        const placed = new Set()
        const supported = t => {
          if (t.action === 'dig' || t.fill) return true
          for (const [dx, dy, dz] of SIX) {
            const x = t.pos.x + dx; const y = t.pos.y + dy; const z = t.pos.z + dz
            if (groundY !== undefined && y <= groundY) return true
            const k = pk(x, y, z)
            if (placed.has(k)) return true
            const o = owner.get(k)
            if (o && o !== u) return true
          }
          return false
        }
        for (const t of u.tasks) {
          if (t.action === 'dig' || (groundY !== undefined && t.pos.y - 1 <= groundY)) u.grounded = true
          for (const [dx, dy, dz] of SIX) {
            const o = owner.get(pk(t.pos.x + dx, t.pos.y + dy, t.pos.z + dz))
            if (o && o !== u) u.adj.add(o)
          }
        }
        const out = []
        let rest = u.tasks
        for (let sweep = 0; sweep < 64 && rest.length; sweep++) {
          const next = []
          for (const t of rest) {
            if (supported(t)) { out.push(t); placed.add(pk(t.pos.x, t.pos.y, t.pos.z)) } else next.push(t)
          }
          if (next.length === rest.length) break
          rest = next
        }
        u.tasks = out.concat(rest.filter(t => !placed.has(pk(t.pos.x, t.pos.y, t.pos.z))))
      }
      u.pending = u.tasks.slice()
    }
  }

  const tiers = [...tierStats.keys()].sort((a, b) => a - b)
  const started = new Set() // tiers that were opened
  const skippedTiers = new Set() // tiers refused by mayStartTier
  let tierIdx = -1 // index into tiers of the tier being worked; tiers.length = nothing left
  let stopped = false
  let progress = 0 // number of resolved tasks, used to decide when a parked unit is worth another visit
  const buckets = [] // [{ sec, n }] resolved tasks per second, for the rate

  function resolved (n = 1) {
    progress += n
    const sec = Math.floor(Date.now() / 1000)
    const last = buckets[buckets.length - 1]
    if (last && last.sec === sec) last.n += n
    else buckets.push({ sec, n })
    while (buckets.length > 600) buckets.shift()
  }

  // resolved tasks per second over the last windowMs
  function rate (windowMs = 60000) {
    const now = Date.now() / 1000
    const from = now - windowMs / 1000
    let n = 0
    let first = now
    for (const b of buckets) if (b.sec >= from) { n += b.n; first = Math.min(first, b.sec) }
    const span = Math.max(1, now - first)
    return n / span
  }

  const tierDone = tier => units.every(u => u.tier !== tier || u.state === 'done')

  // one line per cause for everything given up in a tier
  function giveUpSummary (tier) {
    const causes = gaveUp.get(tier)
    if (!causes || !causes.size) return []
    const total = [...causes.values()].reduce((a, c) => a + c.n, 0)
    const lines = [repairing ? `tier ${tier}: ${total} block(s) could not be placed:` : `tier ${tier}: gave up on ${total} block(s) for now (the repair pass tries them again):`]
    for (const [cause, c] of [...causes.entries()].sort((a, b) => b[1].n - a[1].n)) {
      const names = [...c.names.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, k]) => `${k} ${n}`).join(', ')
      lines.push(`  ${c.n} x ${cause}: ${names}${c.names.size > 4 ? ', ...' : ''}; e.g. at ${c.example}`)
    }
    return lines
  }

  function advanceTier () {
    while (tierIdx < tiers.length && (tierIdx < 0 || tierDone(tiers[tierIdx]))) {
      if (tierIdx >= 0 && !reported.has(tiers[tierIdx])) {
        reported.add(tiers[tierIdx])
        for (const line of giveUpSummary(tiers[tierIdx])) log(line)
      }
      tierIdx++
      if (tierIdx >= tiers.length) break
      const tier = tiers[tierIdx]
      const count = tierStats.get(tier).total
      if (tierIdx > 0 && !mayStartTier(tier, count)) {
        for (let i = tierIdx; i < tiers.length; i++) skippedTiers.add(tiers[i])
        log(`tier ${tier} (${count} blocks) is not started; skipped tiers: ${[...skippedTiers].join(', ')}`)
        tierIdx = tiers.length
        break
      }
      started.add(tier)
      log(`starting tier ${tier}: ${count} blocks`)
    }
  }

  function depsDone (u) {
    for (const o of byCell.get(cellKey(u.tier, u.cx, u.cz))) {
      if (o === u || o.state === 'done' || o.phase !== u.phase) continue
      if (u.phase === PHASE.HANG ? o.band > u.band : o.band < u.band) return false
    }
    if (u.phase === 0) return true
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = byCell.get(cellKey(u.tier, u.cx + dx, u.cz + dz))
        if (!list) continue
        for (const o of list) if (o.state !== 'done' && o.phase < u.phase) return false
      }
    }
    return true
  }

  // has something to be placed against: the ground or a finished (or in-progress) unit next to it
  function connected (u) {
    if (u.phase !== PHASE.NORMAL || u.grounded) return true
    for (const o of u.adj) if (o.state === 'done' || o.state === 'active') return true
    return false
  }

  // Returns a unit for this bot or null when there is nothing for it right now.
  function claim (botId, pos) {
    if (stopped) return null
    advanceTier()
    if (tierIdx >= tiers.length) return null
    const tier = tiers[tierIdx]
    const active = units.filter(u => u.state === 'active')
    const others = active.filter(u => u.owner !== botId)
    const now = Date.now()
    let best = null
    let bestScore = Infinity
    let loose = null // nearest claimable unit that is not connected to anything yet
    let looseScore = Infinity
    // is there fresh work? If not, parked units do not have to wait out their back-off
    const fresh = units.some(u => u.tier === tier && u.state === 'open' && depsDone(u) && connected(u))
    for (const u of units) {
      if (u.tier !== tier) continue
      if (u.state === 'parked') {
        const waited = now - u.parkedAt
        const backoff = fresh ? Math.min(20000, RETRY_MS * 3 ** u.rounds) : RETRY_MS
        const ok = waited >= backoff && (progress > u.parkMark || active.length === 0 || waited > 20000)
        if (!ok) continue
      } else if (u.state !== 'open') continue
      if (!depsDone(u)) continue
      let sep = Infinity
      for (const o of others) sep = Math.min(sep, Math.max(Math.abs(o.cx - u.cx), Math.abs(o.cz - u.cz)))
      if (sep === 0) continue
      const dist = Math.hypot(u.centre.x - pos.x, u.centre.z - pos.z) + Math.abs(u.centre.y - pos.y) * 0.5
      // adjacent to another bot only if nothing else is free; parked units after fresh ones
      const score = dist + (sep === 1 ? 1e6 : 0) + (u.state === 'parked' ? 1e5 : 0)
      if (!connected(u)) { if (score < looseScore) { loose = u; looseScore = score } continue }
      if (score < bestScore) { best = u; bestScore = score }
    }
    // nothing connected is left and nobody is working on something that could connect it
    if (!best && loose && active.length === 0) best = loose
    if (best) { best.state = 'active'; best.owner = botId }
    return best
  }

  function finishTask (unit, how) {
    const s = tierStats.get(unit.tier)
    s[how]++
    resolved()
  }

  function close (unit, hadProgress, spentMs = 0) {
    unit.owner = null
    if (!unit.pending.length) { unit.state = 'done'; return }
    if (stopped) { unit.state = 'open'; return }
    unit.rounds = hadProgress ? 0 : unit.rounds + 1
    if (hadProgress) unit.wasted = 0
    else unit.wasted += spentMs
    if (unit.rounds >= maxRounds || unit.wasted > WASTE_MS || unit.abandon) {
      const s = tierStats.get(unit.tier)
      s.gaveUp += unit.pending.length
      resolved(unit.pending.length)
      if (!gaveUp.has(unit.tier)) gaveUp.set(unit.tier, new Map())
      const causes = gaveUp.get(unit.tier)
      for (const t of unit.pending) {
        const cause = unit.abandon || why(t) || 'no reason given'
        if (!causes.has(cause)) causes.set(cause, { n: 0, names: new Map(), example: `${t.pos.x},${t.pos.y},${t.pos.z}` })
        const c = causes.get(cause)
        c.n++
        const name = t.name || t.action
        c.names.set(name, (c.names.get(name) || 0) + 1)
      }
      if (opts.verbose) {
        const t = unit.pending[0]
        log(`gave up on ${unit.pending.length} block(s) in unit ${unit.id}, e.g. ${t.name || t.action} at ${t.pos.x},${t.pos.y},${t.pos.z}`)
      }
      unit.pending = []
      unit.state = 'done'
      return
    }
    unit.state = 'parked'
    unit.parkedAt = Date.now()
    unit.parkMark = progress
  }

  // Runs a claimed unit: exec(task) -> promise of 'done' | 'defer' | 'skip'. The tasks are handed
  // over in chunks of CHUNK without waiting for each result, in order, so a placer that pipelines
  // overlapping calls can work at full speed. A rejection counts as 'defer', except one with
  // err.fatal set (bot gone): the unit goes back to the queue and the error is rethrown.
  async function runUnit (unit, exec) {
    const began = Date.now()
    let hadProgress = false
    let list = unit.pending
    for (let round = 0; round < INNER_ROUNDS; round++) {
      const deferred = []
      let fatal = null
      for (let i = 0; i < list.length && !fatal; i += CHUNK) {
        if (stopped) { deferred.push(...list.slice(i)); break }
        const chunk = list.slice(i, i + CHUNK)
        const results = await Promise.all(chunk.map(task => {
          let promise
          try { promise = Promise.resolve(exec(task)) } catch (err) { promise = Promise.reject(err) }
          return promise.then(result => {
            // counted as they come in, so the progress log is live
            if (result === 'done') { finishTask(unit, 'done'); hadProgress = true } else if (result === 'skip') { finishTask(unit, 'skipped'); hadProgress = true }
            return result
          }, err => {
            if (err && err.fatal) { fatal = fatal || err; return 'defer' }
            stats.errors++
            if (stats.errors <= 20 || stats.errors % 100 === 0) {
              log(`error #${stats.errors} at ${task.pos.x},${task.pos.y},${task.pos.z} (${task.name || task.action}): ${err && err.message}`)
            }
            return 'defer'
          })
        }))
        results.forEach((result, n) => {
          if (result !== 'done' && result !== 'skip') { deferred.push(chunk[n]); if (!fatal) stats.deferrals++ }
        })
        if (fatal) deferred.push(...list.slice(i + CHUNK))
      }
      unit.pending = deferred
      if (fatal) {
        // the bot was lost here. Twice without anything placed in between: not a coincidence
        unit.fatals = hadProgress ? 0 : (unit.fatals || 0) + 1
        if (unit.fatals >= 2) unit.abandon = unit.abandon || 'the bot got stuck or lost its connection there'
        if (unit.abandon) close(unit, false)
        else { unit.state = 'open'; unit.owner = null }
        throw fatal
      }
      if (!deferred.length || stopped || deferred.length === list.length) break
      list = deferred
    }
    close(unit, hadProgress, Date.now() - began)
  }

  // Bot died while holding the unit (only needed when runUnit was not used).
  function release (unit) {
    if (unit.state === 'active') { unit.state = 'open'; unit.owner = null }
  }

  // Second pass over every tier that was started: all tasks again, the placer answers 'done'
  // quickly for blocks that are correct. Tiers that never started stay untouched.
  function startRepair (o = {}) {
    stopped = false
    maxRounds = o.maxRounds || 2
    const allowed = new Set(started)
    mayStartTier = tier => allowed.has(tier)
    gaveUp.clear()
    reported.clear()
    repairing = true
    for (const tier of allowed) {
      const st = tierStats.get(tier)
      if (!st.first) st.first = { done: st.done, skipped: st.skipped, gaveUp: st.gaveUp } // result of the build pass
      Object.assign(st, { done: 0, skipped: 0, gaveUp: 0 })
    }
    for (const u of units) {
      if (!allowed.has(u.tier)) continue
      u.pending = u.tasks.slice()
      u.state = 'open'
      u.owner = null
      u.rounds = 0
      u.wasted = 0
    }
    skippedTiers.clear()
    for (const t of tiers) if (!allowed.has(t)) skippedTiers.add(t)
    tierIdx = -1
    // tier 1 is always opened by advanceTier, even if the first pass never got to claim anything
    if (!allowed.size) tierIdx = tiers.length
  }

  const stats = { errors: 0, deferrals: 0 }

  return {
    claim,
    runUnit,
    release,
    startRepair,
    rate,
    stats,
    giveUpSummary,
    // the watchdog's last resort: what this bot is working on is given up at the next chance
    abandonActive (botId, cause) {
      let n = 0
      for (const u of units) if (u.state === 'active' && u.owner === botId) { u.abandon = cause; n += u.pending.length }
      return n
    },
    // tasks handed to a bot and not resolved yet
    activeTasks () { return units.reduce((n, u) => n + (u.state === 'active' ? u.pending.length : 0), 0) },
    stop () { stopped = true },
    get stopped () { return stopped },
    // nothing left to hand out (all started tiers done, or stopped)
    finished () {
      if (stopped) return true
      advanceTier()
      return tierIdx >= tiers.length
    },
    currentTier () { return tierIdx >= 0 && tierIdx < tiers.length ? tiers[tierIdx] : null },
    // [{ tier, total, done, skipped, gaveUp, state }]
    progress () {
      return tiers.map(tier => {
        const s = tierStats.get(tier)
        const state = skippedTiers.has(tier) ? 'not started' : !started.has(tier) ? 'waiting' : tierDone(tier) ? 'finished' : 'working'
        return { tier, ...s, state }
      })
    },
    // tasks still to resolve in tiers that are or will be worked
    remaining () {
      let n = 0
      for (const tier of tiers) {
        if (skippedTiers.has(tier)) continue
        const s = tierStats.get(tier)
        n += s.total - s.done - s.skipped - s.gaveUp
      }
      return n
    },
    units
  }
}

module.exports = { createScheduler, phaseOf }
