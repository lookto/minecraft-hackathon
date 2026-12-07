// Navigation with timeouts and stuck detection. All return true when the goal was reached.
//
//   S.goto(token, goal, ms, { stuckMs, mode })   pathfinder goal; gives up when the time is over or
//                                          the bot has not moved for stuckMs (4 s) without digging.
//                                          mode 'travel' = never dig or build on the way
//   S.gotoNear(token, pos, range, ms)
//   S.gotoXZ(token, x, z, ms)
//   S.travel(token, { x, z, ms, reach })   long distance: hops of ~32 blocks, detours around
//                                          obstacles; true once within `reach` (8) blocks
//   S.travelFrom(token, origin, { distance, angle, ms })   get `distance` blocks away from origin
//   S.wander(token, distance, ms)          one random walk
//   S.explore(token, distance, ms)         one leg in a persistent direction (to find resources)
//   S.surface(token)                       swim up for air
//   S.surfaceY(x, z)  S.underground()      ground level of a column; are we below ground
//   S.hunt(token, { centre, ms })          one leg of a search pattern around `centre`
//                                          (default: the round's spawn point), to find players
//   S.collectDrops(token, radius)          pick up item entities nearby
//   S.unstick()                            jump/strafe a moment
//   S.openAngle()                          direction (radians) leading away from visible players
module.exports = function (S) {
  const { bot, goals, sleep, check, withTimeout } = S

  // Two ways of moving: 'default' may dig and build its way (needed to reach ore, drops in
  // holes ...), 'travel' never digs or builds, so it does not stop to punch through a hill.
  const { Movements } = require('mineflayer-pathfinder')
  let made = null
  const getMoves = () => { // built on first use: Movements needs the registry, which exists after login
    if (made) return made
    made = { default: new Movements(bot), travel: new Movements(bot) }
    for (const m of Object.values(made)) { m.allowParkour = true; m.canOpenDoors = true }
    made.travel.canDig = false
    made.travel.allow1by1towers = false
    made.travel.scafoldingBlocks = []
    return made
  }
  Object.defineProperty(S, 'movements', { get: getMoves })

  S.goto = async (token, goal, ms = 15000, { stuckMs = 4000, mode = 'default' } = {}) => {
    check(token)
    S.dugIn = false
    bot.pathfinder.setMovements(getMoves()[mode])
    let lastPos = bot.entity.position.clone()
    let lastMove = Date.now()
    let stuck = false
    const watch = setInterval(() => {
      const p = bot.entity.position
      if (token?.cancelled) return bot.pathfinder.setGoal(null)
      if (p.distanceTo(lastPos) > 0.6 || bot.targetDigBlock) { lastPos = p.clone(); lastMove = Date.now() } else if (Date.now() - lastMove > stuckMs) {
        stuck = true
        bot.pathfinder.setGoal(null)
      }
    }, 250)
    try {
      await withTimeout(bot.pathfinder.goto(goal), ms, 'goto')
      return true
    } catch (err) {
      bot.pathfinder.setGoal(null)
      check(token)
      if (stuck) { if (S.debug) S.log('stuck, wiggling'); await S.unstick() }
      return false
    } finally {
      clearInterval(watch)
    }
  }

  S.gotoNear = (token, pos, range = 2, ms = 15000) => S.goto(token, new goals.GoalNear(pos.x, pos.y, pos.z, range), ms)
  S.gotoXZ = (token, x, z, ms = 15000) => { ({ x, z } = S.clampXZ(x, z, 6)); return S.goto(token, new goals.GoalXZ(Math.round(x), Math.round(z)), ms) }

  S.unstick = async () => {
    const side = Math.random() < 0.5 ? 'left' : 'right'
    bot.setControlState('jump', true)
    bot.setControlState(side, true)
    bot.setControlState('back', true)
    await sleep(500)
    bot.clearControlStates()
  }

  S.travel = async (token, { x, z, ms = 60000, reach = 8, hop = 64 }) => {
    ({ x, z } = S.clampXZ(x, z, 8)) // never aim past the world border
    const end = Date.now() + ms
    let detour = 0
    let mode = 'travel'
    let reachNow = 16 // short first hops: a far goal takes seconds to plan, standing still
    while (Date.now() < end) {
      check(token)
      const p = bot.entity.position
      const dx = x - p.x; const dz = z - p.z
      const left = Math.hypot(dx, dz)
      if (left <= reach) return true
      const angle = Math.atan2(dz, dx) + detour
      const step = Math.min(hop, left, reachNow)
      reachNow *= 2
      // aim at the SURFACE of the target column: a goal without a height lets the pathfinder
      // wander down into caves and ravines on the way (a hider was shot by a cave skeleton so)
      const hopTo = S.clampXZ(p.x + Math.cos(angle) * step, p.z + Math.sin(angle) * step, 6)
      const tx = Math.round(hopTo.x); const tz = Math.round(hopTo.z)
      const ty = S.surfaceY(tx, tz)
      const ok = await S.goto(token, ty === null ? new goals.GoalNearXZ(tx, tz, 3) : new goals.GoalNear(tx, ty, tz, 4),
        Math.min(25000, end - Date.now()), { mode, stuckMs: 2500 })
      const moved = bot.entity.position.distanceTo(p)
      // blocked (cliff, sea, lava): try a growing detour to alternating sides, then allow digging
      if (!ok && moved < step / 3) detour = detour >= 0 ? -(Math.abs(detour) + 0.7) : Math.abs(detour) + 0.7
      else { detour = 0; mode = 'travel' }
      if (Math.abs(detour) > 2.5) { detour = 0; mode = 'default' }
    }
    return false
  }

  // y of the air block on top of the ground at x,z (leaves and logs do not count), null if
  // that column is not loaded
  S.surfaceY = (x, z) => {
    const top = Math.min(250, Math.floor(bot.entity.position.y) + 70)
    for (let y = top; y > top - 140 && y > -60; y--) {
      const b = bot.blockAt(new S.Vec3(x, y, z))
      if (!b) return null
      if (b.boundingBox === 'block' && !b.name.endsWith('_leaves') && !b.name.endsWith('_log')) return y + 1
      if (b.name === 'water') return y + 1
    }
    return null
  }
  // true when there is solid ground (not a tree) somewhere above our head: in a cave or tunnel
  S.underground = () => {
    const p = bot.entity.position.floored()
    const y = S.surfaceY(p.x, p.z)
    return y !== null && y > p.y + 3
  }

  S.travelFrom = async (token, origin, { distance = 150, angle = S.openAngle(), ms = 90000 } = {}) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      check(token)
      const p = bot.entity.position
      const far = Math.hypot(p.x - origin.x, p.z - origin.z)
      if (far >= distance) return true
      // aim a bit beyond; S.travel handles the hops and detours. The world border may come
      // first: then the run ends there (pick a direction with room: S.openAngle does)
      const aim = S.clampXZ(origin.x + Math.cos(angle) * (distance + 10), origin.z + Math.sin(angle) * (distance + 10), 8)
      if (Math.hypot(aim.x - p.x, aim.z - p.z) <= 12) return true
      await S.travel(token, { x: aim.x, z: aim.z, ms: Math.min(30000, end - Date.now()) })
      const q = bot.entity.position
      if (q.distanceTo(p) < 8) angle += (Math.random() < 0.5 ? 1 : -1) * 0.9 // this direction is blocked
    }
    return false
  }

  // Share of sea in a direction (0..1), sampled every 16 blocks up to `far` in the loaded
  // chunks. Swimming is slow and there is no wood out there.
  S.waterAhead = (angle, far = 112) => {
    const me = bot.entity.position
    let wet = 0; let n = 0
    for (let d = 16; d <= far; d += 16) {
      const b = bot.blockAt(new S.Vec3(Math.floor(me.x + Math.cos(angle) * d), 62, Math.floor(me.z + Math.sin(angle) * d)))
      if (!b) continue
      n++
      if (b.name === 'water' || b.name === 'seagrass' || b.name === 'kelp' || b.name === 'kelp_plant' || b.name === 'tall_seagrass') wet++
    }
    return n ? wet / n : 0
  }

  // A direction over land with the most room between us and the players we can see.
  S.openAngle = () => {
    const me = bot.entity.position
    const dirs = S.players().filter(p => p.distance < 64).map(p => Math.atan2(p.entity.position.z - me.z, p.entity.position.x - me.x))
    let best = 0; let bestScore = -Infinity
    for (let i = 0; i < 16; i++) {
      const a = (i + Math.random()) / 16 * Math.PI * 2
      const gap = dirs.length ? Math.min(...dirs.map(d => Math.abs(Math.atan2(Math.sin(a - d), Math.cos(a - d))))) / Math.PI : Math.random() * 0.3
      // the world border close ahead is a dead end: no room to run, cornered against the wall
      const score = gap - 2 * S.waterAhead(a) - 1.5 * (1 - Math.min(S.roomAlong(a), 150) / 150)
      if (score > bestScore) { bestScore = score; best = a }
    }
    return best
  }

  // Keep going in one direction (unlike wander, which circles around): for finding trees,
  // stone, players when there are none here. The heading changes only when the way is blocked.
  let heading = Math.random() * Math.PI * 2
  S.explore = async (token, distance = 48, ms = 20000) => {
    const p = bot.entity.position
    if (S.waterAhead(heading) > 0.5) heading = S.openAngle()
    const ok = await S.travel(token, { x: p.x + Math.cos(heading) * distance, z: p.z + Math.sin(heading) * distance, ms })
    if (bot.entity.position.distanceTo(p) < distance / 3 || S.waterAhead(heading) > 0.5) heading = S.openAngle()
    return ok
  }

  // Swim up for air (also called by the brain's survive reflex).
  S.surface = async (token, ms = 8000) => {
    bot.pathfinder.setGoal(null)
    const end = Date.now() + ms
    bot.setControlState('jump', true)
    try {
      while (S.submergedSeconds() > 0 && Date.now() < end) {
        S.check(token)
        // a flooded pit or tunnel: dig out whatever is above the head, then swim up
        const p = bot.entity.position.floored()
        const roof = [2, 1].map(dy => bot.blockAt(p.offset(0, dy, 0))).find(b => b && b.boundingBox === 'block')
        if (roof && bot.canDigBlock(roof)) { try { await withTimeout(bot.dig(roof), 4000, 'dig up') } catch { try { bot.stopDigging() } catch {} } } else await sleep(150)
        bot.setControlState('jump', true)
      }
    } finally { bot.setControlState('jump', false) }
    return S.submergedSeconds() === 0
  }

  S.wander = async (token, distance = 28, ms = 15000) => {
    const angle = Math.random() * Math.PI * 2
    const p = bot.entity.position
    return S.gotoXZ(token, p.x + Math.cos(angle) * distance, p.z + Math.sin(angle) * distance, ms)
  }

  // Search pattern: back to the centre first (everybody started there), then a widening spiral.
  // The server tells us about every player within about 150 blocks (view distance 10), walls
  // and hills do not matter, so legs 90 blocks apart sweep everything and climbing for a look
  // gains nothing.
  let huntLeg = 0
  S.hunt = async (token, { centre = S.spawnPoint, ms = 60000, spacing = 90 } = {}) => {
    if (!centre) return S.wander(token, 40, ms)
    const leg = huntLeg++
    const radius = leg === 0 ? 0 : spacing * Math.ceil(leg / 6)
    const angle = leg * 2.4 // golden angle: spreads the legs evenly
    return S.travel(token, { x: centre.x + Math.cos(angle) * radius, z: centre.z + Math.sin(angle) * radius, ms, reach: 6 })
  }
  S.resetHunt = () => { huntLeg = 0 }

  S.collectDrops = async (token, radius = 6, max = 8) => {
    await sleep(300)
    for (let i = 0; i < max; i++) {
      check(token)
      const drop = bot.nearestEntity(e => e.name === 'item' && e.position.distanceTo(bot.entity.position) < radius)
      if (!drop) return
      const p = drop.position
      if (!(await S.goto(token, new goals.GoalNear(p.x, p.y, p.z, 0.6), 5000))) return
      await sleep(250)
    }
  }
}
