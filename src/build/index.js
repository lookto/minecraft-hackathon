// Challenge 1: creative-mode build bot. Every block is placed by hand, no commands are used.
//
//   node src/build/index.js --from x,y,z --to x,y,z [--design sith] [--size medium] [--seed 7]
//                           [--minutes 30] [--rate 20] [--names Sith_Lord] [--bots 1] [--sparse-water] [--lava]
//
//   --from / --to  the two corners of the area the bots may build in. y = y of the ground surface
//                  block (the build's first layer goes on top of it). The build is centred in it.
//   --design       sith (default) | nexus | castle
//   --rate         cap on blocks per second for each bot (default: no cap). Turn it down if the
//                  server kicks the bot; at 20 or below the placer also moves like a human player.
//   --bots         number of bots in this process (default 1, or the number of --names)
//   --names        user names; default MC_USERNAME or "Builder", numbered when there are several
//   --minutes      time budget. The last 10% is kept for a repair pass and tiers that cannot
//                  finish in time are not started. Without it the bots build until done.
//   --size, --seed passed on to the design (small | medium | large)
//   --lava         sith only: real lava (bot needs lava buckets) instead of glowing glass
//   --sparse-water castle only: every second moat cell gets a water source, the rest fills by itself
//   --clear        empty the area with /fill commands before building (needs op; the only command
//                  the bot ever sends, and only with this switch). Without permission the bot
//                  says so and builds anyway. Clears from the ground surface + 1 upward.
//   --clear-top y  highest y that --clear empties (default: ground + 130)
//   --clear-ground <block>  with --clear: also reset the surface layer (y of --from) to that block
//   --selftest-freeze N  test of the watchdog: N seconds into the build the bot's packets are
//                  dropped, as if its connection hung; the log shows detection, recovery, reconnect
//
// Stuck handling: the placer frees a bot that is thrown back by the server or walled in (hop up,
// side-step, dig out and re-place; see placer.js). On top of that a watchdog here checks every
// 2 s: if a bot has work queued and nothing landed for 20 s it runs that recovery, after another
// 20 s it reconnects the bot. Every step is logged with "[stuck]". See also stuck-test.js.
//
// Connection: MC_HOST, MC_PORT, MC_AUTH, MC_VERSION as in ../common.js.
// Running the same command again after a crash resumes: blocks that are already right are skipped.
const { Vec3 } = require('vec3')
const { createBot, sleep, withTimeout } = require('../common')
const { createScheduler } = require('./scheduler')

const log = (...a) => console.log(`[build ${clock()}]`, ...a)
const T0 = Date.now()
function clock () {
  const s = Math.floor((Date.now() - T0) / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// arguments and plan (shared with verify.js)
// ---------------------------------------------------------------------------

const USAGE = 'usage: node src/build/index.js --from x,y,z --to x,y,z [--design sith|olympus|nexus|castle] [--size small|medium|large] [--seed 7] [--minutes 30] [--rate N] [--names Sith_Lord] [--bots 1] [--sparse-water] [--lava] [--clear [--clear-top y] [--clear-ground block]] [--chant-every 20] [--silent]'

// errors caused by wrong input: printed without a stack trace
function userError (message) {
  const err = new Error(message)
  err.user = true
  return err
}

const FLAGS = ['sparse-water', 'clear', 'lava', 'silent'] // switches without a value

function parseArgs (argv) {
  const raw = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) throw userError(`unexpected argument "${a}"\n${USAGE}`)
    const eq = a.indexOf('=')
    if (eq !== -1) raw[a.slice(2, eq)] = a.slice(eq + 1)
    else if (FLAGS.includes(a.slice(2))) raw[a.slice(2)] = true
    else raw[a.slice(2)] = argv[++i]
  }
  const corner = key => {
    if (raw[key] === undefined) throw userError(`--${key} is required\n${USAGE}`)
    const n = String(raw[key]).trim().split(/[\s,]+/).map(Number)
    if (n.length !== 3 || n.some(v => !Number.isFinite(v))) throw userError(`--${key} must be x,y,z (got "${raw[key]}")`)
    return new Vec3(...n.map(Math.floor))
  }
  const number = (key, def, min) => {
    if (raw[key] === undefined) return def
    const v = Number(raw[key])
    if (!Number.isFinite(v) || v < min) throw userError(`--${key} must be a number >= ${min} (got "${raw[key]}")`)
    return v
  }
  const names = raw.names ? String(raw.names).split(',').map(s => s.trim()).filter(Boolean) : null
  const bots = Math.floor(number('bots', names ? names.length : 1, 1))
  const base = process.env.MC_USERNAME || 'Sith_Lord'
  const all = []
  for (let i = 0; i < bots; i++) all.push((names && names[i]) || (bots === 1 && !names ? base : `${names ? names[0] : base}${i + 1}`))
  return {
    from: corner('from'),
    to: corner('to'),
    bots,
    names: all,
    explicitNames: !!names,
    minutes: number('minutes', null, 0.1),
    design: raw.design || require('./designs').DEFAULT,
    silent: !!raw.silent,
    chantEvery: Math.max(3, Number(raw['chant-every'] || 20)),
    rate: number('rate', 0, 0),
    size: raw.size || 'medium',
    seed: number('seed', 7, -Infinity),
    selftestFreeze: number('selftest-freeze', null, 1),
    clear: !!raw.clear && raw.clear !== 'false',
    clearTop: number('clear-top', null, -64),
    clearGround: raw['clear-ground'] ? String(raw['clear-ground']).replace(/^minecraft:/, '') : null,
    sparseWater: !!raw['sparse-water'] && raw['sparse-water'] !== 'false',
    lava: !!raw.lava && raw.lava !== 'false'
  }
}

// 'stone_brick_stairs[half=top,facing=north]' -> { name, props }
function parseBlockString (s) {
  const m = /^([a-z0-9_:]+)(?:\[(.*)\])?$/.exec(String(s).trim())
  if (!m) return { name: String(s) }
  const out = { name: m[1].replace(/^minecraft:/, '') }
  if (m[2]) {
    out.props = {}
    for (const kv of m[2].split(',')) {
      const [k, v] = kv.split('=').map(x => x.trim())
      if (k) out.props[k] = v
    }
  }
  return out
}

// Accepts both blueprint entry shapes: the old { block: 'name[k=v]', cmdOnly } and the new
// { name, props, action, tier }. Returns { x, y, z, name, props?, action, tier, late?, fill? }.
function normalise (e) {
  let name = e.name
  let props = e.props
  if (name === undefined && e.block !== undefined) ({ name, props } = parseBlockString(e.block))
  else if (typeof name === 'string' && name.includes('[')) {
    const p = parseBlockString(name)
    name = p.name
    props = { ...p.props, ...props }
  }
  let action = e.action || 'place'
  if ((name === 'water' || name === 'lava') && action === 'place') action = name
  if (name === 'air' && action === 'place') action = 'dig'
  if (action === 'water') name = 'water'
  if (action === 'lava') name = 'lava'
  if (action === 'dig') name = 'air'
  const t = { x: e.x, y: e.y, z: e.z, name, action, tier: Number.isFinite(e.tier) ? e.tier : 1 }
  if (props && Object.keys(props).length) t.props = props
  if (e.late) t.late = true
  if (e.fill) t.fill = true
  return t
}

// Places the design in the area. Throws with a readable message if it does not fit.
function plan (opts) {
  const { designs, DEFAULT } = require('./designs')
  const design = opts.design || DEFAULT
  if (!designs[design]) throw userError(`unknown --design "${design}" (${Object.keys(designs).join(' | ')})`)
  const bp = designs[design]({ size: opts.size, seed: opts.seed, sparseWater: opts.sparseWater, lava: opts.lava })
  const entries = bp.list().map(normalise)
  if (!entries.length) throw new Error('the design is empty')

  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (const e of entries) {
    lo[0] = Math.min(lo[0], e.x); lo[1] = Math.min(lo[1], e.y); lo[2] = Math.min(lo[2], e.z)
    hi[0] = Math.max(hi[0], e.x); hi[1] = Math.max(hi[1], e.y); hi[2] = Math.max(hi[2], e.z)
  }

  const { from, to } = opts
  if (from.y !== to.y) log(`warning: corners have different y (${from.y} / ${to.y}), using the lower one as ground`)
  const groundY = Math.min(from.y, to.y)
  const minX = Math.min(from.x, to.x); const maxX = Math.max(from.x, to.x)
  const minZ = Math.min(from.z, to.z); const maxZ = Math.max(from.z, to.z)
  const areaW = maxX - minX + 1; const areaD = maxZ - minZ + 1
  const needW = hi[0] - lo[0] + 1; const needD = hi[2] - lo[2] + 1
  if (areaW > 512 || areaD > 512) log(`warning: area is ${areaW}x${areaD}, the rules allow at most 512x512`)
  if (needW > areaW || needD > areaD) {
    throw userError(`the "${opts.size}" design needs ${needW}x${needD} blocks (x by z) but the area is only ${areaW}x${areaD}. ` +
      'Use a larger area or a smaller --size (small | medium | large).')
  }

  // centre the footprint (not the local origin) in the area
  const origin = new Vec3(
    minX + Math.floor((areaW - needW) / 2) - lo[0],
    groundY + 1,
    minZ + Math.floor((areaD - needD) / 2) - lo[2]
  )
  const worldMinY = opts.worldMinY ?? -64
  const worldMaxY = opts.worldMaxY ?? 319
  const area = { min: new Vec3(minX, worldMinY, minZ), max: new Vec3(maxX, worldMaxY, maxZ) }
  const inArea = p => p.x >= area.min.x && p.x <= area.max.x && p.y >= area.min.y && p.y <= area.max.y && p.z >= area.min.z && p.z <= area.max.z

  const tasks = []
  let dropped = 0
  for (const e of entries) {
    const pos = origin.offset(e.x, e.y, e.z)
    if (!inArea(pos)) { dropped++; continue } // cannot happen for x/z after the fit check; y only at the world limits
    const { x, y, z, ...rest } = e
    tasks.push({ ...rest, pos })
  }
  const perTier = {}
  for (const t of tasks) perTier[t.tier] = (perTier[t.tier] || 0) + 1
  return {
    area,
    origin,
    groundY,
    cruiseY: Math.min(worldMaxY, origin.y + hi[1] + 4),
    tasks,
    dropped,
    perTier,
    bounds: { min: origin.offset(lo[0], lo[1], lo[2]), max: origin.offset(hi[0], hi[1], hi[2]) }
  }
}

// ---------------------------------------------------------------------------
// bots
// ---------------------------------------------------------------------------

const TASK_TIMEOUT = 45000 // backstop for a task and the up to 47 queued before it; the watchdog acts earlier
const STALL_MS = 20000 // no block landed for this long although work is queued: the bot is stuck
const MAX_RECONNECTS = 8

function fatal (message) {
  const err = new Error(message)
  err.fatal = true
  return err
}

async function main () {
  const opts = parseArgs(process.argv.slice(2))
  const p = plan(opts)
  const { createPlacer } = require(process.env.BUILD_PLACER || './placer')
  log(`area x ${p.area.min.x}..${p.area.max.x} z ${p.area.min.z}..${p.area.max.z}, ground y ${p.groundY}`)
  log(`build x ${p.bounds.min.x}..${p.bounds.max.x} y ${p.bounds.min.y}..${p.bounds.max.y} z ${p.bounds.min.z}..${p.bounds.max.z}, local origin at ${p.origin}`)
  log(`${p.tasks.length} blocks: ${Object.entries(p.perTier).map(([t, n]) => `tier ${t}: ${n}`).join(', ')}` + (p.dropped ? ` (${p.dropped} outside the world height dropped)` : ''))
  log(`${opts.bots} bot(s): ${opts.names.join(', ')}` + (opts.minutes ? `, ${opts.minutes} minutes` : ', no time limit'))

  const start = Date.now()
  const hardEnd = opts.minutes ? start + opts.minutes * 60000 : Infinity
  const repairAt = opts.minutes ? start + opts.minutes * 60000 * 0.9 : Infinity
  let phase = 'build'
  let shuttingDown = false

  // --- per-bot state -------------------------------------------------------
  const slots = opts.names.map((name, id) => ({ id, name, bot: null, placer: null, alive: false, gone: null, timeouts: 0, stage: 0, checkFrom: 0, recovering: false, old: { placed: 0, dug: 0, skipped: 0, deferred: 0, failed: 0, already: 0 } }))
  const totals = () => {
    const sum = { placed: 0, dug: 0, skipped: 0, deferred: 0, failed: 0, already: 0 }
    for (const s of slots) {
      for (const k of Object.keys(sum)) sum[k] += (s.old[k] || 0) + ((s.placer && s.placer.stats && s.placer.stats[k]) || 0)
    }
    return sum
  }

  async function connect (slot) {
    const bot = createBot(slot.name, { username: slot.name, exitOnEnd: false })
    await withTimeout(new Promise((resolve, reject) => {
      bot.once('spawn', resolve)
      bot.once('end', reason => reject(new Error(`disconnected before spawn (${reason})`)))
    }), 45000, `${slot.name} login`).catch(err => { try { bot.end() } catch (e) {} throw err })
    await sleep(1500) // game mode and first chunks arrive
    if (bot.game.gameMode !== 'creative') {
      log(`ERROR: ${slot.name} is in ${bot.game.gameMode} mode. The build bots need creative mode and do not use commands to get it. Stopping.`)
      await shutdown(1)
    }
    bot.creative.startFlying() // a bot that spawns in mid-air would fall otherwise
    slot.bot = bot
    slot.placer = createPlacer(bot, { area: p.area, cruiseY: p.cruiseY, maxPerSecond: opts.rate || undefined, log: (...a) => log(`${slot.name}:`, ...a) })
    slot.alive = true
    slot.timeouts = 0
    slot.checkFrom = Date.now()
    slot.gone = new Promise((resolve, reject) => {
      bot.once('end', reason => {
        if (slot.bot !== bot) return
        slot.alive = false
        for (const k of Object.keys(slot.old)) slot.old[k] += (slot.placer.stats && slot.placer.stats[k]) || 0
        slot.oldReasons = slot.oldReasons || {}
        for (const [k, n] of Object.entries(slot.placer.stats.reasons || {})) slot.oldReasons[k] = (slot.oldReasons[k] || 0) + n
        slot.oldEscapes = (slot.oldEscapes || 0) + (slot.placer.stats.escapes || 0)
        slot.oldForced = (slot.oldForced || 0) + (slot.placer.stats.forced || 0)
        slot.placer = null
        reject(fatal(`${slot.name} disconnected (${reason})`))
      })
    })
    slot.gone.catch(() => {})
    log(`${slot.name} joined at ${bot.entity.position.floored()}`)
  }

  async function reconnect (slot) {
    for (let attempt = 1; attempt <= MAX_RECONNECTS; attempt++) {
      await sleep(Math.min(30000, 3000 * attempt))
      if (shuttingDown || sched.finished()) return false
      try {
        await connect(slot)
        return true
      } catch (err) {
        log(`${slot.name}: reconnect ${attempt}/${MAX_RECONNECTS} failed: ${err.message}`)
      }
    }
    log(`${slot.name}: giving up reconnecting, the other bots continue`)
    return false
  }

  // --- watchdog: no block landed although work is queued -----------------------
  // stage 1 (20 s): run the placer's recovery ladder; stage 2 (20 s more): reconnect; then again.
  async function watchdog () {
    if (shuttingDown) return
    for (const slot of slots) {
      if (!slot.alive || slot.recovering || !slot.placer) continue
      const h = slot.placer.health()
      const since = Math.max(h.lastProgress, slot.checkFrom)
      const stalled = Date.now() - since
      if (h.needsReconnect) {
        log(`[stuck] ${slot.name} could not free itself; reconnecting`)
        slot.bot.quit()
        continue
      }
      if (stalled < STALL_MS) { if (h.lastProgress > slot.checkFrom) slot.stage = 0; continue }
      if (!h.busy) {
        // nothing queued in the placer: the scheduler is waiting (parked units) or about to finish
        if (stalled > 30000 && sched.remaining() > 0 && !sched.finished()) {
          log(`${slot.name} has been idle for ${fmt(stalled / 1000)}: ${sched.remaining()} block(s) left are waiting for a retry`)
          slot.checkFrom = Date.now()
        }
        continue
      }
      slot.stage++
      slot.recovering = true
      slot.checkFrom = Date.now()
      const where = slot.bot.entity.position
      const head = `[stuck] ${slot.name}: nothing landed for ${fmt(stalled / 1000)} with work queued, at ${where.x.toFixed(0)},${where.y.toFixed(0)},${where.z.toFixed(0)}, ${h.forcedRecent} snap-back(s) lately`
      try {
        if (slot.stage >= 3) {
          // freed and reconnected already, and still nothing lands: the place is the problem
          const n = sched.abandonActive(slot.id, 'the bot could not work there (stuck)')
          log(`${head}; step ${slot.stage}: giving up the ${n} block(s) of the current unit and moving on`)
          slot.placer.reset()
          slot.stage = 0
        } else if (slot.stage % 2 === 1) {
          log(`${head}; step ${slot.stage}: dropping the queue and freeing the bot`)
          const ok = await withTimeout(Promise.race([slot.placer.unstick(`nothing landed for ${fmt(stalled / 1000)}`), slot.gone]), 30000, 'unstick')
          log(`[stuck] ${slot.name}: ${ok ? 'recovery done, back to work' : 'recovery failed'}`)
          if (!ok && slot.alive) slot.bot.quit()
        } else {
          log(`${head}; step ${slot.stage}: reconnecting the bot`)
          slot.bot.quit()
        }
      } catch (err) {
        log(`[stuck] ${slot.name}: recovery ended with "${err.message}"; reconnecting`)
        try { if (slot.alive) slot.bot.quit() } catch (e) {}
      }
      slot.checkFrom = Date.now()
      slot.recovering = false
    }
  }

  // one task through the placer; rejects with a fatal error when the bot is gone
  async function exec (slot, task) {
    if (!slot.alive) throw fatal(`${slot.name} is not connected`)
    try {
      const result = await withTimeout(Promise.race([slot.placer.execute(task), slot.gone]), TASK_TIMEOUT, 'placer.execute')
      slot.timeouts = 0
      return result
    } catch (err) {
      if (!err.fatal && /^timeout: placer/.test(err.message) && ++slot.timeouts >= 4 && slot.alive) {
        // the watchdog should have caught this long before; a fresh connection is the reliable way out
        log(`[stuck] ${slot.name}: ${slot.timeouts} placements in a row timed out, reconnecting`)
        slot.bot.quit()
        throw fatal(`${slot.name} was stuck`)
      }
      throw err
    }
  }

  async function worker (slot) {
    while (!shuttingDown && !sched.finished()) {
      if (!slot.alive && !(await reconnect(slot))) return
      const unit = sched.claim(slot.id, slot.bot.entity.position)
      if (!unit) { await sleep(300); continue }
      try {
        await sched.runUnit(unit, task => exec(slot, task))
      } catch (err) {
        if (!err.fatal) throw err
        log(`${err.message}; its unit ${unit.id} went back to the queue`)
      }
    }
  }

  // --- optional: empty the plot first ---------------------------------------
  // THE ONLY PLACE WHERE THE BOT SENDS A COMMAND. It is reached only with --clear, and the only
  // command is /fill (air above the ground, or --clear-ground's block on the surface layer).
  // Everything that is built is placed by hand.
  function sendFill (bot, a, b, block) {
    bot.chat(`/fill ${a.x} ${a.y} ${a.z} ${b.x} ${b.y} ${b.z} ${block}`)
  }

  async function clearArea (slot) {
    const { bot } = slot
    const top = Math.min(319, opts.clearTop ?? p.groundY + 130)
    const bottom = p.groundY + 1
    let refused = null
    const onMessage = text => { if (/unknown or incomplete command|unknown command|do not have permission|not permitted|no permission/i.test(String(text))) refused = String(text) }
    bot.on('messagestr', onMessage)
    // boxes of at most 32 x 32 x 32 = 32768 blocks, the limit of one /fill; one stack per 32 x 32 columns
    const stacks = []
    for (let x = p.area.min.x; x <= p.area.max.x; x += 32) {
      for (let z = p.area.min.z; z <= p.area.max.z; z += 32) {
        const x2 = Math.min(x + 31, p.area.max.x); const z2 = Math.min(z + 31, p.area.max.z)
        const air = []
        for (let y = bottom; y <= top; y += 32) air.push({ a: new Vec3(x, y, z), b: new Vec3(x2, Math.min(y + 31, top), z2), block: 'air' })
        stacks.push(air)
      }
    }
    // the surface layer last: grass under a block that is still there would turn to dirt again
    if (opts.clearGround) {
      for (const air of stacks.slice()) stacks.push([{ a: new Vec3(air[0].a.x, p.groundY, air[0].a.z), b: new Vec3(air[0].b.x, p.groundY, air[0].b.z), block: opts.clearGround }])
    }
    // what is still wrong in a box, read from the world (null = a chunk is not loaded)
    const wrongIn = box => {
      let n = 0
      for (let x = box.a.x; x <= box.b.x; x++) {
        for (let z = box.a.z; z <= box.b.z; z++) {
          for (let y = box.a.y; y <= box.b.y; y++) {
            const blk = bot.blockAt(new Vec3(x, y, z))
            if (!blk) return null
            if (box.block === 'air' ? blk.name !== 'air' : blk.name !== box.block) n++
          }
        }
      }
      return n
    }
    log(`clearing x ${p.area.min.x}..${p.area.max.x}, y ${bottom}..${top}, z ${p.area.min.z}..${p.area.max.z} with /fill` + (opts.clearGround ? `, surface layer -> ${opts.clearGround}` : ''))
    const began = Date.now()
    let sent = 0; let cleared = 0; let left = 0; let proven = false
    const cruise = Math.min(319, Math.max(p.cruiseY, top + 2))
    try {
      for (const stack of stacks) {
        // /fill only works in loaded chunks: go and hover over the boxes
        const over = new Vec3((stack[0].a.x + stack[0].b.x + 1) / 2, cruise, (stack[0].a.z + stack[0].b.z + 1) / 2)
        if (Math.hypot(bot.entity.position.x - over.x, bot.entity.position.z - over.z) > 4) {
          await withTimeout(Promise.race([slot.placer.flyTo(over), slot.gone]), 30000, 'fly over the plot').catch(err => log(`clear: ${err.message}`))
        }
        for (let i = 0; i < 40 && stack.some(box => wrongIn(box) === null); i++) await sleep(100)
        let todo = stack.map(box => ({ box, before: wrongIn(box) || 0 })).filter(e => e.before > 0)
        const total = todo.reduce((n, e) => n + e.before, 0)
        for (let attempt = 0; attempt < 3 && todo.length; attempt++) {
          for (const e of todo) {
            sendFill(bot, e.box.a, e.box.b, e.box.block)
            sent++
            await sleep(50)
          }
          for (let i = 0; i < 40; i++) { // up to 4 s for the block updates to arrive
            await sleep(100)
            if (refused || todo.every(e => wrongIn(e.box) === 0)) break
          }
          const still = todo.filter(e => wrongIn(e.box) !== 0)
          if (refused || (!proven && still.length === todo.length && still.every(e => wrongIn(e.box) === e.before))) {
            log(`clear: the server did not run /fill (${refused || 'nothing changed'}). ${slot.name} probably has no permission for commands; building without clearing.`)
            return
          }
          proven = true
          todo = still
        }
        const remaining = todo.reduce((n, e) => n + (wrongIn(e.box) || 0), 0)
        cleared += total - remaining
        left += remaining
      }
      log(`cleared ${cleared} block(s) with ${sent} /fill command(s) in ${fmt((Date.now() - began) / 1000)}` + (left ? `; ${left} block(s) could not be changed` : ''))
    } finally {
      bot.removeListener('messagestr', onMessage)
    }
  }

  // --- scheduler -----------------------------------------------------------
  const sched = createScheduler(p.tasks, {
    log,
    groundY: p.groundY,
    verbose: !!process.env.BUILD_DEBUG,
    why: task => { for (const s of slots) { const w = s.placer && s.placer.why(task); if (w) return w } return null },
    mayStartTier (tier, count) {
      if (!opts.minutes) return true
      const r = workRate()
      const left = (repairAt - Date.now()) / 1000
      const need = r > 0 ? count / r : Infinity
      log(`tier ${tier}: ${count} blocks need about ${fmt(need)} at ${r.toFixed(1)} blocks/s, ${fmt(left)} left before the repair pass`)
      return need <= left
    }
  })

  // real placements per second over the last minute (resumed runs resolve many blocks without placing)
  const samples = [] // [{ t, n }]
  function workRate () {
    const now = Date.now()
    const t = totals()
    samples.push({ t: now, n: t.placed + t.dug })
    while (samples.length > 2 && samples[0].t < now - 60000) samples.shift()
    const a = samples[0]; const b = samples[samples.length - 1]
    const placedRate = b.t > a.t ? (b.n - a.n) / ((b.t - a.t) / 1000) : 0
    return placedRate > 0 ? placedRate : sched.rate()
  }

  function report () {
    const t = totals()
    const rate = workRate()
    const tiers = sched.progress().map(s => {
      const n = s.done + s.skipped + s.gaveUp
      const extra = s.state === 'not started' ? ' (not started)' : s.gaveUp ? ` (${s.gaveUp} given up)` : ''
      return `T${s.tier} ${n}/${s.total}${extra}`
    }).join('  ')
    const remaining = sched.remaining()
    const eta = sched.rate() > 0 ? fmt(remaining / Math.max(rate, 0.01)) : '?'
    const alive = slots.filter(s => s.alive).length
    const timeLeft = opts.minutes ? `, ${fmt((hardEnd - Date.now()) / 1000)} of budget left` : ''
    log(`${phase}: ${tiers} | ${rate.toFixed(1)} blocks/s, placed ${t.placed}, dug ${t.dug}, failed ${t.failed} | ETA ${eta}${timeLeft} | bots ${alive}/${slots.length}`)
  }

  async function shutdown (code) {
    if (shuttingDown) return new Promise(() => {})
    shuttingDown = true
    sched && sched.stop()
    clearInterval(reportTimer)
    clearInterval(deadlineTimer)
    clearInterval(watchdogTimer)
    for (const s of slots) { try { if (s.bot) s.bot.quit() } catch (e) {} }
    await sleep(700)
    process.exit(code)
  }

  process.on('SIGINT', () => {
    if (shuttingDown) process.exit(130)
    log('interrupted, quitting bots')
    summary()
    shutdown(130)
  })
  process.on('SIGTERM', () => { log('terminated, quitting bots'); shutdown(143) })
  // a broken packet from one bot must not take the others down
  process.on('uncaughtException', err => log('uncaught:', err.stack || err.message))
  process.on('unhandledRejection', err => log('unhandled rejection:', (err && err.message) || err))

  function summary () {
    const t = totals()
    const line = (s, total) => `${s.done}/${total} in place, ${s.skipped} skipped, ${s.gaveUp} given up, ${total - s.done - s.skipped - s.gaveUp} not reached`
    for (const s of sched.progress()) {
      if (s.first) log(`  tier ${s.tier}: build pass ${line(s.first, s.total)}; repair pass ${line(s, s.total)}`)
      else log(`  tier ${s.tier}: ${line(s, s.total)} (${s.state})`)
    }
    log(`  placed ${t.placed}, dug ${t.dug}, already there ${t.already}, placer skipped ${t.skipped}, deferred ${t.deferred}, failed ${t.failed}; scheduler: ${sched.stats.deferrals} deferrals, ${sched.stats.errors} errors`)
    const reasons = {}
    let escapes = 0; let forced = 0
    for (const sl of slots) {
      const st = (sl.placer && sl.placer.stats) || {}
      for (const [k, n] of Object.entries({ ...sl.oldReasons, ...{} })) reasons[k] = (reasons[k] || 0) + n
      for (const [k, n] of Object.entries(st.reasons || {})) reasons[k] = (reasons[k] || 0) + n
      escapes += (sl.oldEscapes || 0) + (st.escapes || 0)
      forced += (sl.oldForced || 0) + (st.forced || 0)
    }
    const list = Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} x ${k}`).join('; ')
    if (list) log(`  deferrals by cause: ${list}`)
    log(`  server snap-backs ${forced}, stuck recoveries ${escapes}`)
    if (process.env.BUILD_DEBUG) for (const sl of slots) log('  debug', sl.name, JSON.stringify(sl.placer && sl.placer.stats))
    log(`  total time ${fmt((Date.now() - start) / 1000)}`)
  }

  const reportTimer = setInterval(report, 15000)
  const watchdogTimer = setInterval(() => { watchdog().catch(err => log('watchdog:', err.message)) }, 2000)
  const deadlineTimer = setInterval(() => {
    const now = Date.now()
    if (phase === 'build' && now >= repairAt && !sched.stopped) {
      log('time for the repair pass, stopping the build pass')
      sched.stop()
    } else if (phase === 'repair' && now >= hardEnd && !sched.stopped) {
      log('time is up')
      sched.stop()
    }
  }, 500)

  // --- go ------------------------------------------------------------------
  // join one after the other (servers throttle quick logins from one address)
  const joined = []
  for (const slot of slots) {
    try {
      await connect(slot)
      joined.push(slot)
    } catch (err) {
      log(`${slot.name}: could not join: ${err.message}`)
    }
    if (slot !== slots[slots.length - 1]) await sleep(1000)
  }
  if (!joined.length) {
    log('ERROR: no bot could join')
    return shutdown(1)
  }

  // fly to the build so its chunks are loaded before the first claim
  await Promise.all(joined.map(async slot => {
    const target = new Vec3(
      clamp(p.origin.x + 0.5 + (slot.id % 3 - 1) * 4, p.area.min.x + 0.5, p.area.max.x + 0.5),
      p.cruiseY,
      clamp(p.origin.z + 0.5 + (Math.floor(slot.id / 3) % 3 - 1) * 4, p.area.min.z + 0.5, p.area.max.z + 0.5))
    const far = slot.bot.entity.position.distanceTo(target)
    try {
      await withTimeout(Promise.race([slot.placer.flyTo(target), slot.gone]), 20000 + far * 400, 'fly to the build')
    } catch (err) {
      log(`${slot.name}: ${err.message}`)
    }
  }))

  if (opts.selftestFreeze) {
    setTimeout(() => {
      const slot = slots[0]
      if (!slot.alive) return
      log(`[selftest] dropping every packet ${slot.name} sends from now on (simulated hung connection)`)
      slot.bot._client.write = () => {}
    }, opts.selftestFreeze * 1000)
  }

  if (opts.clear) await clearArea(joined[0])
  else if (opts.clearGround || opts.clearTop !== null) log('--clear-top / --clear-ground do nothing without --clear')

  // The builder recites its design's chant in chat while it works. Plain chat only: a line
  // that looks like a command is never sent.
  const chant = opts.silent ? [] : ((require('./designs').chants || {})[opts.design] || []).filter(l => l && !l.startsWith('/'))
  let chantLine = 0
  const say = () => {
    const slot = slots.find(sl => sl.alive && sl.bot)
    if (!slot || !chant.length || shuttingDown) return
    try { slot.bot.chat(chant[chantLine++ % chant.length]) } catch (e) {}
  }
  const chantTimer = chant.length ? setInterval(say, opts.chantEvery * 1000) : null
  say()

  log('build pass')
  await Promise.all(slots.map(worker))
  if (shuttingDown) return new Promise(() => {})
  report()

  if (!shuttingDown && Date.now() < hardEnd) {
    phase = 'repair'
    log('repair pass: checking every block of the started tiers again')
    sched.startRepair()
    await Promise.all(slots.map(worker))
    if (shuttingDown) return new Promise(() => {})
    report()
  }

  if (chantTimer) {
    clearInterval(chantTimer)
    // end on the last line, once
    const slot = slots.find(sl => sl.alive && sl.bot)
    if (slot) { try { slot.bot.chat(chant[chant.length - 1]) } catch (e) {} await sleep(300) }
  }
  log('finished')
  summary()
  await shutdown(0)
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
function fmt (seconds) {
  if (!Number.isFinite(seconds)) return '?'
  const s = Math.max(0, Math.round(seconds))
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`
}

module.exports = { parseArgs, plan, normalise, parseBlockString }

if (require.main === module) {
  main().catch(err => {
    console.error(`[build] ${err.user ? err.message : err.stack}`)
    process.exit(1)
  })
}
