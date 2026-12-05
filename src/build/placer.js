// Placement engine: one instance per bot. Flies to a spot and places / digs / fills
// by hand - no commands. See the numbers at the bottom of this comment for why it
// is built the way it is.
//
//   const placer = createPlacer(bot, { area: { min, max }, cruiseY, log })
//   await placer.execute(task)        -> 'done' | 'defer' | 'skip'
//   await placer.executeMany(tasks)   -> same, one result per task (MUCH faster, see below)
//   await placer.flyTo(vec3)
//   placer.stats                      { placed, dug, skipped, deferred, failed, already }
//
//   placer.unstick(reason)            -> true if the bot is free again (see "stuck" below)
//   placer.reset()                    every queued task resolves 'defer' now
//   placer.health()                   { lastProgress, busy, needsReconnect, forcedRecent }
//   placer.why(task)                  why the task was last deferred / skipped
//
// Optional opts: scaffold (block name, 'cobblestone'), hop (blocks per tick when flying, 6),
// packetsPerTick (100; env PLACER_PPT), reach (5.0; env PLACER_REACH),
// maxPerSecond (cap on place / dig / bucket actions per second for this bot; default no cap;
//   env PLACER_RATE), humanLook (look at the clicked spot and swing the arm for every action;
//   default on when maxPerSecond <= 20).
//
// Measured on vanilla 26.1 (local creative server, non-op bot):
// - The server accepts any number of block_place / block_dig / use_item packets per tick
//   (49 placements in one tick all landed). bot.placeBlock manages ~4 blocks/s because it
//   waits for every block update, so this module writes the packets itself and confirms
//   afterwards with the server's sequence ack + bot.blockAt.
// - Look direction is sent in its own 'look' packet right before the click, so stairs in
//   four different facings can be placed in the same tick.
// - A click lands when the eye is within 6.0 blocks of the nearest point of the clicked
//   block (5.78 ok, 6.09 refused). We stay at <= 5.0.
// - Movement: one position packet per tick, up to 9.5 blocks apart, is accepted. Only the
//   end point of each hop is collision-checked, so a hop may pass through walls, but a
//   hop that ENDS inside a block is snapped back (forcedMove).
//   BUT the server checks the distance per SERVER tick: when two of our packets arrive in
//   the same server tick, two 8-block hops are "moved too quickly" and the bot is thrown
//   back. That happened all the time on long descents and made the first builder look stuck.
//   Hops are therefore 6 blocks (fine for up to 2 packets in one server tick), and after any
//   snap-back the bot flies in 2-block steps for a few seconds.
//
// Stuck handling. Signs: a flight that is snapped back three times, or several snap-backs
// within seconds. Recovery ladder (every step is logged with "[stuck]"):
//   a) hop straight up through whatever is above, to the next free spot, up to cruise height
//   b) the same from a free spot in a neighbouring column
//   c) dig a shaft upward (inside the area only), then put the removed blocks back
//   d) give up: health().needsReconnect is set and the caller should reconnect the bot
// The caller's watchdog can run the same ladder with unstick() when nothing lands.
// Because execute() resolves only after the server confirmed the block, awaiting tasks
// one by one costs a network round trip each (measured 20 blocks/s). Calls may overlap:
// executeMany, or several execute() calls without awaiting, are pipelined in call order
// (measured ~390 blocks/s per bot when a batch is one 8 x 8 column cell, bottom-up).
// stats also carries `already` (correct before we touched it), `moves` and `forced`.
const { Vec3 } = require('vec3')

const DIRS = {
  down: new Vec3(0, -1, 0),
  up: new Vec3(0, 1, 0),
  north: new Vec3(0, 0, -1),
  south: new Vec3(0, 0, 1),
  west: new Vec3(-1, 0, 0),
  east: new Vec3(1, 0, 0)
}
const DIR_ID = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 }
const OPP = { down: 'up', up: 'down', north: 'south', south: 'north', west: 'east', east: 'west' }
const SIDES = ['north', 'south', 'west', 'east']
const ALL = ['down', ...SIDES, 'up']
// Server (notchian) yaw at which the player's horizontal direction is <key>.
const YAW = { south: 0, west: 90, north: 180, east: -90 }

const AIR = /^(air|cave_air|void_air)$/
const REPLACEABLE = /^(air|cave_air|void_air|water|lava|short_grass|tall_grass|fern|large_fern|dead_bush|snow|vine|fire|seagrass|tall_seagrass|light|bubble_column)$/
// Clicking these opens / toggles them instead of placing against them, unless the player sneaks.
// The bot sneaks all the time (see setSneak), so they are only second choice as a click target.
const INTERACTIVE = /chest|barrel|furnace|bookshelf$|decorated_pot$|smoker|crafting_table|_door$|trapdoor$|fence_gate$|button$|lever$|_bed$|anvil$|shulker_box$|hopper$|dispenser$|dropper$|sign$|bell$|lectern$|loom$|grindstone$|stonecutter$|_table$|note_block$|jukebox$|repeater$|comparator$|cake$|candle$|cauldron$|composter$|flower_pot$|^potted_|beacon$|brewing_stand$|daylight_detector$|dragon_egg$|respawn_anchor$|crafter$|command_block$/
// Blocks whose `facing` is the direction the player looks in (most others face the player).
const FACES_LOOK_DIR = /_stairs$|_door$|fence_gate$|_bed$|campfire$/
// Items that become a wall variant when the player looks at a wall: look down for the standing one.
const STANDING = /(torch|banner|sign|head|skull|coral_fan)$/
// Properties the placement controls; anything else (shape, waterlogged, fence sides ...) is derived by the server.
const CHECKED_PROPS = ['facing', 'half', 'type', 'axis', 'hanging', 'face', 'rotation', 'candles', 'attachment']

const TALL = /_fence$|_wall$|fence_gate$/
const EYE = 1.62
const HALF_W = 0.3
const HEIGHT = 1.8
const key = p => `${p.x},${p.y},${p.z}`
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function createPlacer (bot, opts = {}) {
  const Item = require('prismarine-item')(bot.registry)
  const log = opts.log || (() => {})
  const area = {
    min: new Vec3(Math.min(opts.area.min.x, opts.area.max.x), Math.min(opts.area.min.y, opts.area.max.y), Math.min(opts.area.min.z, opts.area.max.z)).floored(),
    max: new Vec3(Math.max(opts.area.min.x, opts.area.max.x), Math.max(opts.area.min.y, opts.area.max.y), Math.max(opts.area.min.z, opts.area.max.z)).floored()
  }
  const cruiseY = opts.cruiseY
  let cruise = cruiseY // raised when the bot finds itself inside something at that height
  const HOP = Math.min(9, Number(process.env.PLACER_HOP || opts.hop || 6))
  const PPT = Number(process.env.PLACER_PPT || opts.packetsPerTick || 100)
  const REACH = Number(process.env.PLACER_REACH || opts.reach || 5.0) // hard limit for a click (server: 6.0)
  const HOVER_REACH = REACH - 1 // how close a hover spot must be to the target cell
  const WATER_REACH = 4.3 // the bucket ray-casts from the eye, server range 5.0 in creative
  const SCAFFOLD = opts.scaffold || 'cobblestone'
  const MAX_PER_SECOND = Number(process.env.PLACER_RATE || opts.maxPerSecond || 0) // 0 = no cap
  const HUMAN = opts.humanLook ?? (MAX_PER_SECOND > 0 && MAX_PER_SECOND <= 20)
  const LOOKAHEAD = 32
  // The server allows 10 blocks of net movement per tick; more than 5 move packets in one
  // server tick are fine as long as that holds.
  const INSTANT_HOP = Number(process.env.PLACER_INSTANT_HOP || 5)
  const INSTANT_PER_TICK = Number(process.env.PLACER_INSTANT ?? opts.instantMoves ?? 2)
  const SETTLE_GRACE = 60 // ms after the server ack before a missing block counts as failed
  const SETTLE_TIMEOUT = 2500

  const stats = { placed: 0, dug: 0, skipped: 0, deferred: 0, failed: 0, already: 0, moves: 0, forced: 0, escapes: 0, reasons: {} }
  const queue = [] // jobs waiting to be fired, in order
  const inflight = [] // jobs fired, waiting for the server
  const overlay = new Map() // key -> { name, solid }: what a fired but unconfirmed job will leave behind
  const badSpots = new Map() // key -> expiry: hover cells the server threw us out of
  let seq = 1
  let acked = 0
  let spent = 0 // packets written this tick
  let forcedCount = 0
  let nextAction = 0 // earliest time the next action may go out (maxPerSecond)
  let instantMoves = 0 // position packets we wrote ourselves this tick
  let running = null
  let closed = false
  let epoch = 0 // bumped by reset(): work started before it must stop
  let slowUntil = 0 // fly carefully until then
  let firedCount = 0
  let escaping = null
  let lastProgress = Date.now()
  let needsReconnect = false
  const forcedTimes = []
  const whyMap = new WeakMap() // task -> reason of its last defer / skip
  const yawFix = new Map() // block name -> { yaw: degrees to add to the look, flip: look up instead of down }, learned from a wrong first try

  // --- low level ----------------------------------------------------------

  const inArea = p => p.x >= area.min.x && p.x <= area.max.x && p.y >= area.min.y && p.y <= area.max.y && p.z >= area.min.z && p.z <= area.max.z

  function write (name, data) {
    spent++
    bot._client.write(name, data)
  }

  // Resolves after the next physics tick, i.e. after mineflayer sent our position.
  // Physics pauses while the chunk under the bot is not loaded, hence the timer.
  function tick () {
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); bot.removeListener('physicsTick', done); resolve() }
      const timer = setTimeout(done, 150)
      bot.once('physicsTick', done)
    })
  }

  async function budget (n) {
    if (spent + n > PPT) await tick()
    if (!MAX_PER_SECOND) return
    const wait = nextAction - Date.now()
    if (wait > 0) await sleep(wait)
  }

  // books `n` actions against the maxPerSecond cap
  function charge (n = 1) {
    if (MAX_PER_SECOND) nextAction = Math.max(nextAction, Date.now()) + n * 1000 / MAX_PER_SECOND
  }

  // human mode: face the spot that is about to be clicked
  function lookAtPoint (pt) {
    const d = pt.minus(eyeOf(bot.entity.position))
    look(Math.atan2(-d.x, d.z) * 180 / Math.PI, -Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180 / Math.PI)
  }
  const swing = () => { if (HUMAN) write('arm_animation', { hand: 0 }) }

  const onTick = () => { spent = 0; instantMoves = 0; settle() }
  const onAck = packet => { if (packet.sequenceId > acked) acked = packet.sequenceId; settle() }
  const onForced = () => {
    const now = Date.now()
    forcedCount++; stats.forced++
    forcedTimes.push(now)
    while (forcedTimes.length && forcedTimes[0] < now - 6000) forcedTimes.shift()
    slowUntil = now + 8000
    bot.entity.velocity.set(0, 0, 0)
    if (process.env.PLACER_DEBUG && lastSet) {
      const w = lastSet
      const cells = []
      for (let x = Math.floor(w.x - 0.32); x <= Math.floor(w.x + 0.32); x++) for (let z = Math.floor(w.z - 0.32); z <= Math.floor(w.z + 0.32); z++) for (let y = Math.floor(w.y) - 1; y <= Math.floor(w.y + 1.8); y++) { const blk = bot.blockAt(new Vec3(x, y, z)); if (blk && blk.name !== 'air') cells.push(`${blk.name}@${x},${y},${z}`) }
      log(`debug: snapped back to ${bot.entity.position} (wanted ${w}; hop ${lastHop.toFixed(1)}; around the wanted spot: ${cells.join(' ') || 'air only'})`)
    }
  }
  const onEnd = () => {
    closed = true
    for (const f of inflight.splice(0)) finish(f.job, 'defer', 'disconnected')
    for (const job of queue.splice(0)) finish(job, 'defer', 'disconnected')
  }
  bot.on('physicsTick', onTick)
  bot._client.on('acknowledge_player_digging', onAck)
  bot.on('forcedMove', onForced)
  bot.once('end', onEnd)
  bot.creative.startFlying()
  bot.entity.velocity.set(0, 0, 0)
  setSneak(true)

  // hotbar as an LRU cache of items
  const hotbar = [] // slot -> { name, used }
  let clock = 0
  function hold (name) {
    let slot = hotbar.findIndex(h => h && h.name === name)
    if (slot === -1) {
      slot = hotbar.length < 9 ? hotbar.length : hotbar.reduce((best, h, i) => (h.used < hotbar[best].used ? i : best), 0)
      const item = new Item(bot.registry.itemsByName[name].id, 1)
      // not bot.creative.setInventorySlot: it waits 400 ms, and with waitTimeout 0 it locks the slot for good
      write('set_creative_slot', { slot: 36 + slot, item: Item.toNotch(item) })
      bot.inventory.updateSlot(36 + slot, item)
      hotbar[slot] = { name, used: 0 }
    }
    hotbar[slot].used = ++clock
    if (bot.quickBarSlot !== slot) { spent++; bot.setQuickBarSlot(slot) }
  }

  // Sneaking makes a click on a chest, barrel, lever ... place the held block instead of using it.
  function setSneak (on) {
    write('player_input', { inputs: { forward: false, backward: false, left: false, right: false, jump: false, shift: on, sprint: false } })
  }
  // for the clicks that are meant to use the block: open a trapdoor, add a candle, light it
  function useBlock (p) {
    setSneak(false)
    click(p, 'up')
    setSneak(true)
  }

  const look = (yaw, pitch) => write('look', { yaw, pitch, flags: { onGround: false, hasHorizontalCollision: false } })

  function click (ref, face, cursorY) {
    const f = DIRS[face]
    write('block_place', {
      hand: 0,
      location: ref,
      direction: DIR_ID[face],
      cursorX: 0.5 + f.x * 0.5,
      cursorY: f.y === 0 && cursorY !== undefined ? cursorY : 0.5 + f.y * 0.5,
      cursorZ: 0.5 + f.z * 0.5,
      insideBlock: false,
      worldBorderHit: false,
      sequence: seq++
    })
    swing()
    charge()
  }

  function dig (p) { // instant in creative
    if (HUMAN) lookAtPoint(p.offset(0.5, 0.5, 0.5))
    write('block_dig', { status: 0, location: p, face: 1, sequence: seq++ })
    swing()
    charge()
  }

  // --- world model --------------------------------------------------------

  function solidAt (p) {
    const o = overlay.get(key(p))
    if (o) return o.solid
    const b = bot.blockAt(p)
    return !!b && b.boundingBox === 'block'
  }

  function nameAt (p) {
    const o = overlay.get(key(p))
    if (o) return o.name
    const b = bot.blockAt(p)
    return b ? b.name : null
  }

  // Can `p` be clicked to place `itemName` next to it?
  function refUsable (p, itemName, anyKind, dir, cursorY) {
    const o = overlay.get(key(p))
    if (o) {
      // an unconfirmed block: if it fails, the click would put our block at p itself, so p must be ours to build on
      if (!o.solid || !inArea(p) || (!anyKind && INTERACTIVE.test(o.name))) return false
      return !(o.name === itemName && /_slab$/.test(itemName))
    }
    const b = bot.blockAt(p)
    if (!b || b.boundingBox !== 'block' || (!anyKind && INTERACTIVE.test(b.name))) return false
    // clicking a single slab with the same slab merges into it instead of placing next to it
    // (a side click in the slab's own half, or a click on its flat outer face, does not merge)
    if (b.name === itemName && /_slab$/.test(itemName) && b.getProperties().type !== 'double') {
      const top = b.getProperties().type === 'top'
      if (dir === 'up') return !top
      if (dir === 'down') return top
      if (dir && cursorY !== undefined) return top ? cursorY > 0.5 : cursorY < 0.5
      return false
    }
    return true
  }

  const eyeOf = feet => new Vec3(feet.x, feet.y + EYE, feet.z)

  // distance from a point to the nearest point of block cell c
  function distToCell (pt, c) {
    const dx = Math.max(c.x - pt.x, 0, pt.x - c.x - 1)
    const dy = Math.max(c.y - pt.y, 0, pt.y - c.y - 1)
    const dz = Math.max(c.z - pt.z, 0, pt.z - c.z - 1)
    return Math.sqrt(dx * dx + dy * dy + dz * dz)
  }

  const bodyHitsCell = (feet, c, pad = 0.02) =>
    feet.x + HALF_W + pad > c.x && feet.x - HALF_W - pad < c.x + 1 &&
    feet.y + HEIGHT + pad > c.y && feet.y - pad < c.y + 1 &&
    feet.z + HALF_W + pad > c.z && feet.z - HALF_W - pad < c.z + 1

  // Is the player box at `feet` clear of solid blocks (and of the cells in `avoid`)?
  function standFree (feet, avoid) {
    const x0 = Math.floor(feet.x - HALF_W - 0.02); const x1 = Math.floor(feet.x + HALF_W + 0.02)
    const y0 = Math.floor(feet.y); const y1 = Math.floor(feet.y + HEIGHT)
    const z0 = Math.floor(feet.z - HALF_W - 0.02); const z1 = Math.floor(feet.z + HALF_W + 0.02)
    const now = Date.now()
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const k = `${x},${y},${z}`
          if (avoid && avoid.has(k)) return false
          const bad = badSpots.get(k)
          if (bad) { if (bad > now) return false; badSpots.delete(k) }
          const o = overlay.get(k)
          if (o ? o.solid : (bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'block')) return false
        }
      }
    }
    // fences, walls and gates are 1.5 blocks high for collisions
    if (feet.y - y0 < 0.5) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          const n = nameAt(new Vec3(x, y0 - 1, z))
          if (n && TALL.test(n)) return false
        }
      }
    }
    return true
  }

  function otherPlayers () {
    const list = []
    for (const id in bot.entities) {
      const e = bot.entities[id]
      if (e !== bot.entity && e.type === 'player' && e.position) list.push(e)
    }
    return list
  }

  // Players and mobs block the placement of solid blocks (a pig under a tree is enough).
  function entityInCell (c) {
    for (const id in bot.entities) {
      const e = bot.entities[id]
      if (e === bot.entity || !e.position || !/^(player|mob|animal|hostile|living|passive|ambient|water_creature)$/.test(e.type)) continue
      const w = (e.width || 0.6) / 2 + 0.1
      const h = e.height || 1.8
      if (e.position.x + w > c.x && e.position.x - w < c.x + 1 && e.position.z + w > c.z && e.position.z - w < c.z + 1 && e.position.y + h > c.y && e.position.y < c.y + 1) return e
    }
    return null
  }
  const playerInCell = c => !!entityInCell(c)

  // nothing solid between the eye and the point we want the bucket ray to hit
  function rayClear (eye, target) {
    const d = target.minus(eye)
    const len = d.norm()
    const steps = Math.ceil(len / 0.05)
    for (let i = 1; i < steps; i++) {
      const p = eye.plus(d.scaled(i / steps)).floored()
      if (solidAt(p)) return false
    }
    return true
  }

  // --- flying -------------------------------------------------------------

  let lastSet = null
  let headYaw; let headPitch // look that the server's head rotation has caught up with
  let lastHop = 0
  function setPos (p) {
    lastHop = bot.entity.position.distanceTo(p)
    lastSet = p
    bot.physics.gravity = 0
    bot.entity.velocity.set(0, 0, 0)
    bot.entity.position.set(p.x, p.y, p.z)
  }

  const careful = () => Date.now() < slowUntil
  // careful mode keeps the hop length (walls and floors must still be passed) but waits two
  // ticks per hop, so that two hops never reach the server in the same tick
  const hopSize = () => HOP

  function legPoints (a, b) {
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / hopSize()))
    const pts = []
    for (let i = 1; i <= n; i++) pts.push(a.plus(b.minus(a).scaled(i / n)))
    return pts
  }

  // A vertical leg next to (or inside) the build: every stop must be in free space. Hops may
  // pass through blocks, so a floor in the way is skipped with a longer hop (up to 9 blocks).
  function verticalPoints (a, b) {
    const pts = []
    const dir = Math.sign(b.y - a.y)
    let cur = a
    for (let guard = 0; guard < 200 && Math.abs(b.y - cur.y) > hopSize(); guard++) {
      let next = null
      for (const d of [0, -0.5, -1, -1.5, -2, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]) {
        const step = Math.min(hopSize() + d, 9)
        if (step < 1 || step >= Math.abs(b.y - cur.y)) continue
        const q = new Vec3(a.x, cur.y + dir * step, a.z)
        if (standFree(q)) { next = q; break }
      }
      cur = next || new Vec3(a.x, cur.y + dir * hopSize(), a.z)
      pts.push(cur)
    }
    pts.push(b)
    return pts
  }

  // A straight flight in hops whose stops are all in free air (a stop in the way is shifted up
  // or down a little), or null. What lies between two stops does not matter.
  function freeLine (a, b) {
    const pts = legPoints(a, b)
    for (let i = 0; i < pts.length - 1; i++) {
      if (standFree(pts[i])) continue
      let moved = null
      for (const dy of [1, -1, 2, -2, 3]) {
        const q = new Vec3(pts[i].x, Math.floor(pts[i].y + dy) + 0.1, pts[i].z)
        if (standFree(q)) { moved = q; break }
      }
      if (!moved) return null
      pts[i] = moved
    }
    return pts
  }

  // Hop offsets for the route search: long hops for open air and for passing walls and floors,
  // single steps for tight interiors.
  const HOP_OFFSETS = []
  for (let dx = -6; dx <= 6; dx += 2) {
    for (let dy = -8; dy <= 8; dy += 2) {
      for (let dz = -6; dz <= 6; dz += 2) {
        const len = Math.hypot(dx, dy, dz)
        if (len > 0 && len <= Math.max(HOP, 8.5)) HOP_OFFSETS.push([dx, dy, dz])
      }
    }
  }
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1], [0, 3, 0], [0, -3, 0]]) HOP_OFFSETS.push([dx, dy, dz])

  // Weighted A* over free spots; every edge is one hop (at most 8.5 blocks, through anything).
  // Finds the way into a room whose ceiling is too thick to drop through, around a tower, etc.
  function searchRoute (from, dest) {
    const free = new Map()
    const isFree = (x, y, z) => {
      const k = `${x},${y},${z}`
      let v = free.get(k)
      if (v === undefined) { v = standFree(new Vec3(x + 0.5, y + 0.1, z + 0.5)); free.set(k, v) }
      return v
    }
    const maxHop = Math.max(HOP, 8.5)
    const h = (x, y, z) => Math.hypot(x + 0.5 - dest.x, y + 0.1 - dest.y, z + 0.5 - dest.z) / 6
    const start = { x: Math.floor(from.x), y: Math.floor(from.y), z: Math.floor(from.z), g: 0, prev: null, real: from }
    const open = [start]
    start.f = h(start.x, start.y, start.z) * 1.6
    const seen = new Map([[`${start.x},${start.y},${start.z}`, 0]])
    for (let n = 0; n < 2500 && open.length; n++) {
      let bi = 0
      for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i
      const cur = open.splice(bi, 1)[0]
      const at = cur.real || new Vec3(cur.x + 0.5, cur.y + 0.1, cur.z + 0.5)
      if (at.distanceTo(dest) <= maxHop) {
        const pts = [dest]
        for (let c = cur; c && c.prev; c = c.prev) pts.unshift(new Vec3(c.x + 0.5, c.y + 0.1, c.z + 0.5))
        return pts
      }
      for (const [dx, dy, dz] of HOP_OFFSETS) {
        const x = cur.x + dx; const y = cur.y + dy; const z = cur.z + dz
        if (y < -63 || y > 317) continue
        const k = `${x},${y},${z}`
        const g = cur.g + 1
        if (seen.has(k) && seen.get(k) <= g) continue
        if (!isFree(x, y, z)) continue
        seen.set(k, g)
        open.push({ x, y, z, g, prev: cur, f: g + h(x, y, z) * 1.6 })
      }
    }
    return null
  }

  function route (from, dest, forceCruise) {
    const d = from.distanceTo(dest)
    if (!forceCruise) {
      if (d <= hopSize()) return [dest]
      const direct = freeLine(from, dest)
      if (direct) return direct
    }
    // into or out of closed rooms: search a chain of hops between free spots
    const found = searchRoute(from, dest)
    if (found) return found
    if (cruise === undefined || (cruise <= from.y && cruise <= dest.y)) return legPoints(from, dest)
    // up, across, down: at the lowest height where the way across is free, at the latest at cruise
    // height (and above it if something was built up there)
    const base = Math.max(from.y, dest.y)
    const alts = forceCruise ? [] : [2, 5, 10, 18, 30, 46].map(k => base + k).filter(y => y < cruise)
    for (let alt = cruise; alt < cruise + 48 && alt <= 317; alt += 4) alts.push(alt)
    for (const alt of alts) {
      const up = new Vec3(from.x, alt, from.z)
      const over = new Vec3(dest.x, alt, dest.z)
      const across = legPoints(up, over)
      if (alt !== alts[alts.length - 1] && !(standFree(up) && across.every(p => standFree(p)))) continue
      return [...(from.y === alt ? [] : verticalPoints(from, up)), ...across, ...verticalPoints(over, dest)]
    }
    return legPoints(from, dest)
  }

  async function chunkReady (p) {
    for (let i = 0; i < 100; i++) {
      if (bot.blockAt(p) || p.y < -64 || p.y > 319) return true
      await sleep(50)
    }
    return false
  }

  async function moveTo (dest, canEscape = true) {
    const myEpoch = epoch
    let last = dest
    for (let attempt = 0; attempt < 4 && !closed; attempt++) {
      const f0 = forcedCount
      let ok = true
      const here = bot.entity.position.clone()
      const pts = route(here, dest, attempt > 0)
      for (const p of pts) {
        if (!(await chunkReady(p))) throw new Error(`chunk at ${p.floored()} not loaded`)
        if (epoch !== myEpoch) throw new Error('aborted')
        last = p
        const short = pts.length === 1 && !careful() && here.distanceTo(p) <= INSTANT_HOP && instantMoves < INSTANT_PER_TICK
        setPos(p); stats.moves++
        if (short) {
          // a small shift between hover spots: tell the server right away instead of waiting for the next tick
          instantMoves++
          write('position', { x: p.x, y: p.y, z: p.z, flags: { onGround: false, hasHorizontalCollision: false } })
          return
        }
        await tick()
        if (careful()) await tick() // never two hops in one server tick
        if (forcedCount !== f0) { ok = false; break }
      }
      if (ok) return
      badSpots.set(key(last.floored()), Date.now() + 10000)
      await sleep(150) // let the correction settle before trying another way
      if (attempt === 2) {
        // three flights in a row were thrown back: that is stuck, not bad luck
        if (!canEscape || !(await escape(`flight to ${dest.floored()} was thrown back 3 times`))) break
      }
    }
    throw new Error(`cannot fly to ${dest.floored()}`)
  }

  // --- stuck: detect, get free, carry on ---------------------------------------

  // Moves and waits long enough for a snap-back to arrive. True if the server accepted it.
  async function tryHop (p) {
    const f0 = forcedCount
    setPos(p); stats.moves++
    for (let i = 0; i < 5; i++) await tick()
    return forcedCount === f0 && bot.entity.position.distanceTo(p) < 0.5
  }

  const describeSpot = () => {
    const p = bot.entity.position
    const inside = bot.blockAt(p.floored())
    const head = bot.blockAt(p.offset(0, 1, 0).floored())
    return `at ${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)} (feet in ${inside ? inside.name : 'unloaded'}, head in ${head ? head.name : 'unloaded'})`
  }

  // nothing above (x, z) from y upwards (as far as the world is loaded)?
  function openAbove (x, y, z) {
    const top = Math.min(319, Math.max(cruiseY ?? y, y) + 48)
    for (let yy = Math.floor(y); yy <= top; yy++) if (solidAt(new Vec3(Math.floor(x), yy, Math.floor(z)))) return false
    return true
  }
  const isOut = p => standFree(p) && openAbove(p.x, p.y + 2, p.z)
  // once out, cruise at least at the height where we found open sky
  function noteFree () {
    const y = bot.entity.position.y
    if (cruise !== undefined && y > cruise) { cruise = Math.ceil(y); log(`[stuck] cruise height raised to y ${cruise}`) }
  }

  // a) climb the column in verified hops through whatever is in between
  async function climb () {
    for (let n = 0; n < 120; n++) {
      const p = bot.entity.position
      if (isOut(p)) return true
      if (p.y > 315) return false
      let next = null
      for (let dy = 4; dy >= 1 && !next; dy -= 0.5) {
        const q = new Vec3(p.x, Math.floor(p.y + dy) + 0.1, p.z)
        if (q.y > p.y + 0.3 && q.y - p.y <= 4.4 && standFree(q)) next = q
      }
      if (!next) return false
      if (!(await tryHop(next))) { badSpots.set(key(next.floored()), Date.now() + 10000); return false }
    }
    return false
  }

  // b) a free spot in a column next to us, then climb from there
  async function sidestep () {
    const p = bot.entity.position
    const spots = []
    for (let dx = -4; dx <= 4; dx++) {
      for (let dz = -4; dz <= 4; dz++) {
        for (let dy = -3; dy <= 4; dy++) {
          if (!dx && !dz) continue
          const q = new Vec3(Math.floor(p.x) + dx + 0.5, Math.floor(p.y) + dy + 0.1, Math.floor(p.z) + dz + 0.5)
          const d = q.distanceTo(p)
          if (d <= 4.4 && standFree(q)) spots.push({ q, score: d - (openAbove(q.x, q.y + 2, q.z) ? 10 : 0) })
        }
      }
    }
    spots.sort((a, b) => a.score - b.score)
    for (const { q } of spots.slice(0, 8)) {
      if (!(await tryHop(q))) { badSpots.set(key(q.floored()), Date.now() + 10000); continue }
      if (await climb()) return true
    }
    return false
  }

  // c) dig a shaft straight up; returns the blocks removed, or null
  async function digOut () {
    const removed = []
    for (let n = 0; n < 200; n++) {
      const p = bot.entity.position
      if (isOut(p)) return removed
      if (p.y > 315) return null
      if (await climb()) return removed
      const feet = new Vec3(p.x, Math.floor(p.y) + 1.1, p.z) // one block up
      const cells = []
      for (let x = Math.floor(feet.x - HALF_W - 0.02); x <= Math.floor(feet.x + HALF_W + 0.02); x++) {
        for (let z = Math.floor(feet.z - HALF_W - 0.02); z <= Math.floor(feet.z + HALF_W + 0.02); z++) {
          for (let y = Math.floor(feet.y); y <= Math.floor(feet.y + HEIGHT); y++) cells.push(new Vec3(x, y, z))
        }
      }
      let dugNow = 0
      for (const c of cells) {
        const b = bot.blockAt(c)
        if (!b || b.boundingBox !== 'block') continue
        if (!inArea(c)) { log(`[stuck] ${c} is outside the build area, not digging there`); return null }
        removed.push({ pos: c, name: b.name, props: b.getProperties() })
        dig(c)
        dugNow++
      }
      if (dugNow) for (let i = 0; i < 4; i++) await tick()
      if (!(await tryHop(feet))) {
        if (!dugNow) return null
        await sleep(200)
      }
    }
    return null
  }

  // The recovery ladder. Resolves true when the bot is in free space again.
  function escape (reason) {
    if (escaping) return escaping
    escaping = (async () => {
      stats.escapes++
      log(`[stuck] ${reason}; ${describeSpot()}`)
      slowUntil = Date.now() + 15000
      await sleep(300) // let pending corrections arrive: from here on our position is the server's
      const start = bot.entity.position.clone()
      if (await climb()) {
        noteFree()
        log(`[stuck] freed: hopped up to ${bot.entity.position.floored()}; resuming`)
        return true
      }
      log('[stuck] no free spot straight above within a hop; trying the columns around')
      if (await sidestep()) {
        noteFree()
        log(`[stuck] freed: moved over and up to ${bot.entity.position.floored()}; resuming`)
        return true
      }
      log('[stuck] no way out by flying; digging a shaft upward')
      const removed = await digOut()
      if (removed) {
        noteFree()
        log(`[stuck] freed: dug out through ${removed.length} block(s) from ${start.floored()} to ${bot.entity.position.floored()}; putting them back and resuming`)
        // bottom-up, once we are out of the way; whatever fails here is left to the repair pass
        removed.sort((a, b) => a.pos.y - b.pos.y)
        setTimeout(() => {
          Promise.all(removed.map(r => execute({ pos: r.pos, name: r.name, props: r.props, action: 'place', restore: true }))).then(res => {
            const bad = res.filter(r => r !== 'done').length
            log(bad ? `[stuck] ${bad} of ${removed.length} dug block(s) could not be put back yet; the repair pass will` : `[stuck] all ${removed.length} dug block(s) are back in place`)
          })
        }, 0)
        return true
      }
      needsReconnect = true
      log('[stuck] could not get free; the bot needs a reconnect')
      return false
    })().catch(err => {
      log(`[stuck] recovery failed: ${err.message}`)
      needsReconnect = true
      return false
    }).finally(() => { escaping = null; forcedTimes.length = 0 })
    return escaping
  }

  // Makes sure the bot hovers somewhere `ok(feet)` holds; picks the spot that also
  // reaches most of the tasks queued next, so the bot moves once per cluster of blocks.
  async function ensureHover (target, avoid, ok, tight) {
    const here = bot.entity.position
    if (standFree(here, avoid) && ok(here)) return true
    const ahead = queue.slice(0, LOOKAHEAD).map(j => j.pos)
    const others = otherPlayers()
    let best = null
    let bestScore = -Infinity
    const r = tight ? 2 : 3
    for (let dy = -2; dy <= 4; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          const feet = new Vec3(target.x + 0.5 + dx, target.y + dy + 0.1, target.z + 0.5 + dz)
          if (!ok(feet)) continue
          if (others.some(e => Math.abs(e.position.x - feet.x) < 1.5 && Math.abs(e.position.z - feet.z) < 1.5 && Math.abs(e.position.y - feet.y) < 2.5)) continue
          const eye = eyeOf(feet)
          let cover = 0
          for (const c of ahead) if (distToCell(eye, c) <= HOVER_REACH && !bodyHitsCell(feet, c)) cover++
          const score = cover * 3 - feet.distanceTo(here) - (dy < 1 ? 2 : 0)
          if (score > bestScore && standFree(feet, avoid)) { best = feet; bestScore = score }
        }
      }
    }
    if (!best) return false
    await moveTo(best)
    const now = bot.entity.position
    return standFree(now, avoid) && ok(now)
  }

  // --- what a task needs --------------------------------------------------

  const liquidOf = task => (task.action === 'lava' || task.name === 'lava' ? 'lava' : task.action === 'water' || task.name === 'water' ? 'water' : null)
  const hasState = (name, state) => !!bot.registry.blocksByName[name]?.states?.some(s => s.name === state)
  const OPENABLE = /(_door|_trapdoor|fence_gate)$/
  const canToggle = name => OPENABLE.test(name) && !/^iron_/.test(name)

  function itemFor (task) {
    if (bot.registry.itemsByName[task.name]) return task.name
    const plain = task.name.replace('wall_', '')
    return bot.registry.itemsByName[plain] ? plain : null
  }

  function propsMatch (block, props, except) {
    if (!props) return true
    const have = block.getProperties()
    for (const k of CHECKED_PROPS) {
      if (k === except) continue
      if (props[k] !== undefined && have[k] !== undefined && String(have[k]) !== String(props[k])) return false
    }
    if (except !== 'open' && props.open !== undefined && canToggle(block.name) && String(have.open) !== String(props.open)) return false
    if (except !== 'lit' && props.lit !== undefined && /candle$/.test(block.name) && String(have.lit) !== String(props.lit)) return false
    return true
  }

  function satisfied (job, cur) {
    const t = job.task
    if (job.action === 'dig') return AIR.test(cur.name) || cur.name === 'water' || cur.name === 'lava'
    if (job.liquid) return cur.name === job.liquid && cur.stateId === bot.registry.blocksByName[job.liquid].minStateId // level 0 = source
    if (cur.name === t.name) return propsMatch(cur, t.props)
    return !!t.fill && cur.boundingBox === 'block'
  }

  // Where to click and where to look. `refs` lists the neighbours (relative to the block)
  // that may be clicked, best first.
  function placement (job) {
    const { name } = job.task
    const p = job.task.props || {}
    let refs = ALL
    let yaw; let pitch; let cursorY
    let head = false
    if (/_stairs$/.test(name) || /_slab$/.test(name)) {
      const top = (p.half || p.type) === 'top'
      refs = [top ? 'up' : 'down', ...SIDES]
      cursorY = top ? 0.75 : 0.25
      if (YAW[p.facing] !== undefined) { yaw = YAW[p.facing]; pitch = 0 }
    } else if (/trapdoor$/.test(name) && YAW[p.facing] !== undefined) {
      // against a wall the trapdoor's facing is the clicked face; on a floor / ceiling it faces the player
      const top = p.half === 'top'
      refs = [OPP[p.facing], top ? 'up' : 'down']
      cursorY = top ? 0.75 : 0.25
      yaw = YAW[OPP[p.facing]]; pitch = 0
    } else if (/_door$/.test(name)) {
      refs = ['down']
      if (YAW[p.facing] !== undefined) { yaw = YAW[p.facing]; pitch = 0 }
    } else if (/bell$/.test(name) && p.attachment) {
      refs = p.attachment === 'ceiling' ? ['up'] : p.attachment === 'floor' ? ['down'] : SIDES
    } else if (hasState(name, 'face')) { // buttons, levers, grindstone
      const face = p.face || 'wall'
      const f = YAW[p.facing] !== undefined ? p.facing : 'north'
      if (face === 'wall') { refs = [OPP[f]]; yaw = YAW[OPP[f]]; pitch = 0 } else { refs = [face === 'floor' ? 'down' : 'up']; yaw = YAW[f]; pitch = face === 'floor' ? 90 : -90 }
    } else if (p.axis) {
      refs = p.axis === 'y' ? ['down', 'up'] : p.axis === 'x' ? ['west', 'east'] : ['north', 'south']
    } else if (hasState(name, 'hanging')) { // lanterns (not sea_lantern, jack_o_lantern: they have no such state)
      const hanging = String(p.hanging) === 'true'
      refs = [hanging ? 'up' : 'down']
      yaw = 0; pitch = hanging ? -90 : 90
    } else if ((/wall_/.test(name) || /ladder$/.test(name)) && YAW[p.facing] !== undefined) {
      refs = [OPP[p.facing]] // the wall it hangs on
      yaw = YAW[OPP[p.facing]]; pitch = 0
    } else if (hasState(name, 'rotation')) { // standing banners and signs: 16 directions from the yaw
      refs = ['down']
      yaw = (Number(p.rotation) || 0) * 22.5 - 180; pitch = 60
    } else if (STANDING.test(name)) {
      refs = ['down']
      yaw = 0; pitch = 90
    } else if (p.facing === 'up' || p.facing === 'down') {
      refs = [OPP[p.facing], ...ALL.filter(d => d !== OPP[p.facing])]
      yaw = 0; pitch = p.facing === 'up' ? 90 : -90
      head = true
    } else if (YAW[p.facing] !== undefined) {
      if (FACES_LOOK_DIR.test(name)) yaw = YAW[p.facing]
      else { yaw = YAW[OPP[p.facing]]; refs = [OPP[p.facing], ...ALL.filter(d => d !== OPP[p.facing])]; head = true }
      pitch = 0
    }
    // some blocks turn the look into a facing their own way (anvils: 90 degrees); learned on the first miss
    const fix = yawFix.get(name) || { yaw: 0, flip: false }
    job.fix = fix
    if (yaw !== undefined) {
      yaw += fix.yaw
      if (fix.flip && Math.abs(pitch) === 90) pitch = -pitch // observers face where the player looks, pistons the other way
    }
    return { refs, yaw, pitch, cursorY, head }
  }

  // Picks the neighbour to click. With allowScaffold, an empty neighbour that can itself
  // be placed against is filled with a temporary block.
  function chooseRef (job, plan, item, allowScaffold, eye) {
    const { pos } = job
    for (const anyKind of [false, true]) { // plain blocks first, then chests, barrels and the like
      for (const d of plan.refs) {
        const ref = pos.plus(DIRS[d])
        if (!refUsable(ref, item, anyKind, d, plan.cursorY)) continue
        if (eye && distToCell(eye, ref) > REACH) continue
        return { ref, face: OPP[d] }
      }
    }
    if (!allowScaffold || job.task.scaffold === false || !bot.registry.itemsByName[SCAFFOLD]) return null
    const here = bot.entity.position
    for (const d of plan.refs) {
      const cell = pos.plus(DIRS[d])
      if (!inArea(cell) || overlay.has(key(cell))) continue
      const b = bot.blockAt(cell)
      if (!b || !AIR.test(b.name)) continue
      if ((eye && bodyHitsCell(here, cell)) || playerInCell(cell)) continue
      if (eye && distToCell(eye, cell) > REACH) continue
      for (const d2 of ALL) {
        if (d2 === OPP[d]) continue // that is the block we are trying to place
        const support = cell.plus(DIRS[d2])
        if (!refUsable(support, SCAFFOLD)) continue
        if (eye && distToCell(eye, support) > REACH) continue
        return { ref: cell, face: OPP[d], scaffold: { cell, support, face: OPP[d2] } }
      }
    }
    return null
  }

  // --- job life cycle -----------------------------------------------------

  function finish (job, result, why) {
    if (job.finished) return
    job.finished = true
    if (result === 'skip') stats.skipped++
    else if (result === 'defer') stats.deferred++
    else lastProgress = Date.now()
    if (result !== 'done') {
      why = why || 'unknown'
      stats.reasons[why] = (stats.reasons[why] || 0) + 1
      whyMap.set(job.task, why)
    }
    job.resolve(result)
  }

  function fired (job, extra) {
    if (job.finished) return
    firedCount++
    inflight.push({ job, seq: seq - 1, at: Date.now(), ackAt: 0, ...extra })
  }

  // Called on every tick and every server ack: read the world back.
  function settle () {
    if (!inflight.length) return
    const now = Date.now()
    for (let i = inflight.length - 1; i >= 0; i--) {
      const f = inflight[i]
      const { job } = f
      const cur = bot.blockAt(job.pos)
      const scaffoldLeft = f.scaffold && bot.blockAt(f.scaffold)?.name === SCAFFOLD
      if (cur && satisfied(job, cur) && !scaffoldLeft) {
        inflight.splice(i, 1)
        overlay.delete(job.k)
        if (job.action === 'dig') stats.dug++
        else stats.placed++
        finish(job, 'done')
        continue
      }
      if (acked >= f.seq && !f.ackAt) f.ackAt = now
      if (!(f.ackAt && now - f.ackAt >= SETTLE_GRACE) && now - f.at < SETTLE_TIMEOUT) continue
      inflight.splice(i, 1)
      overlay.delete(job.k)
      if (scaffoldLeft) { dig(f.scaffold) } // never leave scaffolding behind
      if (job.tries < 1) {
        job.tries++
        // came out facing the wrong way: turn the look by the difference from now on
        const want = job.task.props && job.task.props.facing
        const got = cur && cur.name === job.task.name ? cur.getProperties().facing : undefined
        const used = job.fix || { yaw: 0, flip: false }
        if (YAW[want] !== undefined && YAW[got] !== undefined && want !== got) {
          yawFix.set(job.task.name, { yaw: (used.yaw + YAW[want] - YAW[got] + 720) % 360, flip: used.flip })
        } else if ((want === 'up' && got === 'down') || (want === 'down' && got === 'up')) {
          yawFix.set(job.task.name, { yaw: used.yaw, flip: !used.flip })
        }
        queue.unshift(job) // retry before anything that may depend on it
        pump()
      } else {
        stats.failed++
        if (process.env.PLACER_DEBUG) log(`debug: ${job.action} ${job.task.name || ''} ${JSON.stringify(job.task.props || {})} at ${job.pos} did not land (now ${cur ? cur.name + JSON.stringify(cur.getProperties()) : 'unloaded'})`)
        finish(job, 'defer', cur && cur.name === job.task.name ? 'placed but in the wrong state' : 'did not land')
      }
    }
  }

  async function processJob (job) {
    const { task, pos } = job
    // an earlier job on the same position must settle first
    for (let i = 0; overlay.has(job.k) && i < 60; i++) await tick()
    if (job.finished) return

    let cur = bot.blockAt(pos)
    if (!cur) {
      await moveTo(new Vec3(pos.x + 0.5, Math.max(cruiseY ?? pos.y + 3, pos.y + 3), pos.z + 0.5))
      await chunkReady(pos)
      cur = bot.blockAt(pos)
      if (!cur) return finish(job, 'defer', 'chunk not loaded')
    }
    const isDoorTop = job.action === 'place' && /_door$/.test(task.name) && task.props && task.props.half === 'upper'
    if (isDoorTop) {
      // the top half appears when the bottom half is placed
      const below = key(pos.offset(0, -1, 0))
      for (let i = 0; overlay.has(below) && i < 60; i++) await tick()
      cur = bot.blockAt(pos)
      if (job.finished || !cur) return finish(job, 'defer', 'chunk not loaded')
    }
    if (satisfied(job, cur)) {
      if (!job.tries) stats.already++
      else if (job.action === 'dig') stats.dug++
      else stats.placed++
      return finish(job, 'done')
    }
    if (isDoorTop) return finish(job, 'defer', 'door top needs its bottom half')
    const avoid = new Set([job.k])
    const tight = job.tries > 0
    const reachOk = feet => distToCell(eyeOf(feet), pos) <= (tight ? HOVER_REACH - 1 : HOVER_REACH)

    if (job.action === 'dig') {
      if (!(await ensureHover(pos, null, reachOk, tight))) return finish(job, 'defer', 'no free spot to hover within reach')
      await budget(1)
      if (job.finished) return
      dig(pos)
      overlay.set(job.k, { name: 'air', solid: false })
      return fired(job)
    }

    if (job.liquid) {
      const floor = pos.offset(0, -1, 0)
      if (!solidAt(floor)) return finish(job, 'defer', `no floor under the ${job.liquid}`) // basin not built yet
      if (cur.boundingBox === 'block') {
        if (task.fill) return finish(job, 'done')
        return finish(job, 'defer', `a block is where the ${job.liquid} should go`)
      }
      const hit = new Vec3(pos.x + 0.5, pos.y, pos.z + 0.5) // centre of the floor's top face
      const aimOk = feet => {
        const eye = eyeOf(feet)
        return eye.y > hit.y + 0.3 && eye.distanceTo(hit) <= WATER_REACH && rayClear(eye, hit)
      }
      if (!(await ensureHover(pos, null, aimOk, tight))) return finish(job, 'defer', 'no free spot to hover within reach')
      await budget(3)
      if (job.finished) return
      const d = hit.minus(eyeOf(bot.entity.position))
      const yaw = Math.atan2(-d.x, d.z) * 180 / Math.PI
      const pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180 / Math.PI
      hold(job.item)
      if (HUMAN) look(yaw, pitch)
      write('use_item', { hand: 0, sequence: seq++, rotation: { x: yaw, y: pitch } })
      charge()
      return fired(job)
    }

    // ---- place a block
    const item = job.item
    const plan = placement(job)
    // wait for later tasks of this batch as long as any of them still lands; then scaffold or defer
    const lastChance = queue.length === 0 || (job.postponed > 0 && job.postMark === firedCount) || job.postponed >= 40
    const first = cur.name === task.name ? null : chooseRef(job, plan, item, lastChance)
    if (cur.name !== task.name && !first) {
      // nothing to place against yet: later tasks of this batch may provide it
      if (!lastChance) { job.postponed++; job.postMark = firedCount; queue.push(job); return }
      return finish(job, 'defer', 'nothing to place it against')
    }
    const targetSolid = bot.registry.blocksByName[task.name].boundingBox === 'block'
    const blocker = targetSolid && entityInCell(pos)
    if (blocker) { // another player or an animal stands there; it will have moved on by the retry
      return finish(job, 'defer', `${blocker.username || blocker.name || blocker.type} in the way`)
    }
    let hoverOk = reachOk
    if (first && first.scaffold) {
      // do not hover where the scaffold block goes, and stay within reach of what it rests on
      avoid.add(key(first.scaffold.cell))
      hoverOk = feet => reachOk(feet) && distToCell(eyeOf(feet), first.scaffold.support) <= REACH - 0.2
    }
    if (!(await ensureHover(pos, avoid, hoverOk, tight))) return finish(job, 'defer', 'no free spot to hover within reach')
    if (plan.head && (headYaw !== plan.yaw || headPitch !== plan.pitch)) {
      // pistons, observers, dispensers ... take their facing from the head rotation, which the
      // server only updates in its own tick: look first, click two ticks later
      look(plan.yaw, plan.pitch)
      headYaw = plan.yaw; headPitch = plan.pitch
      await tick(); await tick(); await tick()
    }
    await budget(6)
    if (job.finished) return

    // decide again from where we are now; from here on nothing awaits, so it all goes out in one tick
    cur = bot.blockAt(pos)
    if (!cur) return finish(job, 'defer', 'chunk not loaded')
    if (satisfied(job, cur)) { stats.already++; return finish(job, 'done') }
    const props = task.props || {}
    const isCandle = /candle$/.test(task.name)
    const wantCandles = isCandle ? Number(props.candles) || 1 : 0
    const wantLit = isCandle && String(props.lit) === 'true'
    if (cur.name === task.name) {
      // the right block in the wrong state: some states can be fixed with one more click
      const have = cur.getProperties()
      let fixed = false
      if (/_slab$/.test(task.name) && props.type === 'double') {
        hold(item); click(pos, have.type === 'top' ? 'down' : 'up'); fixed = true
      } else if (canToggle(task.name) && props.open !== undefined && propsMatch(cur, props, 'open')) {
        hold(item); useBlock(pos); fixed = true // a click on a door opens / closes it
      } else if (isCandle && Number(have.candles) <= wantCandles && !(String(have.lit) === 'true' && !wantLit)) {
        hold(item)
        for (let n = Number(have.candles); n < wantCandles; n++) useBlock(pos)
        if (wantLit && String(have.lit) !== 'true') { hold('flint_and_steel'); useBlock(pos) }
        fixed = true
      }
      if (fixed) {
        overlay.set(job.k, { name: task.name, solid: targetSolid })
        return fired(job)
      }
    }
    const choice = chooseRef(job, plan, item, lastChance, eyeOf(bot.entity.position))
    if (!choice) return finish(job, 'defer', 'nothing to place it against')
    if (!REPLACEABLE.test(cur.name)) {
      if (task.fill && cur.boundingBox === 'block') return finish(job, 'done')
      dig(pos)
    }
    if (choice.scaffold) {
      hold(SCAFFOLD)
      click(choice.scaffold.support, choice.scaffold.face)
    }
    hold(item)
    if (plan.yaw !== undefined) { look(plan.yaw, plan.pitch); if (!plan.head) headYaw = undefined }
    else if (HUMAN) lookAtPoint(choice.ref.offset(0.5 + DIRS[choice.face].x * 0.5, 0.5 + DIRS[choice.face].y * 0.5, 0.5 + DIRS[choice.face].z * 0.5))
    click(choice.ref, choice.face, plan.cursorY)
    if (/_slab$/.test(task.name) && props.type === 'double') click(pos, 'up')
    for (let n = 1; n < wantCandles; n++) useBlock(pos)
    if (wantLit) { hold('flint_and_steel'); useBlock(pos) }
    if (canToggle(task.name) && String(props.open) === 'true') useBlock(pos)
    if (choice.scaffold) dig(choice.scaffold.cell)
    overlay.set(job.k, { name: task.name, solid: targetSolid })
    fired(job, { scaffold: choice.scaffold ? choice.scaffold.cell : null })
  }

  function pump () {
    if (running) return running
    running = (async () => {
      while (queue.length && !closed) {
        if (forcedTimes.length >= 5 && !escaping) await escape(`thrown back ${forcedTimes.length} times within 6 s`)
        const job = queue.shift()
        if (!job) break
        try {
          await processJob(job)
        } catch (err) {
          if (job.finished) continue
          stats.failed++
          if (process.env.PLACER_DEBUG) log(`debug: ${job.task.name || job.action} at ${job.pos}: ${err.message}`)
          finish(job, 'defer', /^cannot fly/.test(err.message) ? 'flight there failed' : /aborted/.test(err.message) ? 'aborted' : /chunk/.test(err.message) ? 'chunk not loaded' : `error: ${err.message}`)
        }
      }
    })().finally(() => { running = null; if (queue.length && !closed) pump() })
    return running
  }

  // --- public -------------------------------------------------------------

  function execute (task) {
    return new Promise(resolve => {
      const pos = task.pos.floored()
      const job = { task, pos, k: key(pos), resolve, tries: 0, postponed: 0, finished: false, item: null, action: 'place', liquid: null, fix: null }
      if (closed) return finish(job, 'defer', 'disconnected')
      if (!inArea(pos)) return finish(job, 'skip', 'outside the build area') // hard guard: never touch anything outside the area
      const action = task.action || 'place'
      if (action === 'dig') job.action = 'dig'
      else if (action === 'place' || action === 'water' || action === 'lava') {
        job.liquid = liquidOf(task)
        if (job.liquid) {
          job.action = 'liquid'
          job.item = `${job.liquid}_bucket`
        } else {
          job.item = itemFor(task)
          if (!job.item || !bot.registry.blocksByName[task.name]) return finish(job, 'skip', 'no item for this block')
        }
      } else return finish(job, 'skip', 'unknown action')
      queue.push(job)
      pump()
    })
  }

  const executeMany = tasks => Promise.all(tasks.map(execute))

  async function flyTo (dest) {
    while (running || escaping) await (running || escaping) // do not fight with queued work over the position
    await moveTo(dest)
  }

  // Everything queued or waiting for the server resolves 'defer' now.
  function reset () {
    epoch++
    overlay.clear()
    for (const f of inflight.splice(0)) finish(f.job, 'defer', 'aborted')
    for (const job of queue.splice(0)) finish(job, 'defer', 'aborted')
  }

  // For the caller's watchdog: drop the queue and run the recovery ladder.
  async function unstick (reason) {
    reset()
    for (let i = 0; running && i < 40; i++) await sleep(50)
    return escape(reason || 'asked to get unstuck')
  }

  const health = () => ({ lastProgress, busy: queue.length + inflight.length > 0, needsReconnect, forcedRecent: forcedTimes.length })

  function close () {
    bot.removeListener('physicsTick', onTick)
    bot._client.removeListener('acknowledge_player_digging', onAck)
    bot.removeListener('forcedMove', onForced)
    bot.removeListener('end', onEnd)
    onEnd()
  }

  return { execute, executeMany, flyTo, stats, close, reset, unstick, health, why: task => whyMap.get(task) }
}

module.exports = { createPlacer }
