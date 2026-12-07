// Getting out of trouble: running, and terrain tricks.
//
//   S.flee(token, { from, distance, ms })   run until `from` (entity or position, default: the
//                                           nearest enemy) is `distance` blocks away. true if so.
//   S.pillarUp(token, { height, ms })       jump-place a 1x1 tower under ourselves; returns the
//                                           number of blocks gained. Needs S.scaffoldCount() blocks.
//   S.digIn(token, { depth })               dig straight down and close the shaft above the head.
//                                           true when sealed (S.dugIn is then true until we move)
//   S.wallIn(token)                         place blocks around and above us at ground level
//   S.fillBucket(token, 'water'|'lava')     UNTESTED: fill an empty bucket at the nearest source
//   S.placeLiquid(token, 'water'|'lava', block)   UNTESTED: empty the bucket onto `block`
module.exports = function (S) {
  const { bot, Vec3, goals, check, sleep, withTimeout } = S
  S.dugIn = false

  S.flee = async (token, { from, distance = 48, ms = 20000 } = {}) => {
    const end = Date.now() + ms
    let turn = 0
    while (Date.now() < end) {
      check(token)
      const threat = from || S.nearestEnemy()?.entity
      if (!threat) return true
      const tp = threat.position || threat
      const me = bot.entity.position
      if (threat.isValid === false || tp.distanceTo(me) >= distance) return true
      const angle = Math.atan2(me.z - tp.z, me.x - tp.x) + turn
      const to = S.clampXZ(me.x + Math.cos(angle) * 24, me.z + Math.sin(angle) * 24, 6) // along the border when it is in the way
      if (Math.hypot(to.x - me.x, to.z - me.z) < 6) { if (Math.abs(turn) > 6) return false; turn = turn > 0 ? -(turn + 0.8) : -turn + 0.8; continue }
      const ok = await S.goto(token, new goals.GoalNearXZ(Math.round(to.x), Math.round(to.z), 3), 6000, { stuckMs: 1500, mode: 'travel' })
      if (!ok && bot.entity.position.distanceTo(me) < 6) turn = turn > 0 ? -(turn + 0.8) : -turn + 0.8
      else turn = 0
    }
    return false
  }

  async function place (ref, face, ms = 1500) {
    const item = S.scaffoldItem()
    if (!item) return false
    try {
      if (bot.heldItem?.name !== item.name) await bot.equip(item, 'hand')
      await withTimeout(bot.placeBlock(ref, face), ms, 'place')
      return true
    } catch { return false }
  }
  const solid = pos => bot.blockAt(pos)?.boundingBox === 'block'

  S.pillarUp = async (token, { height = 8, ms = 25000 } = {}) => {
    const end = Date.now() + ms
    let built = 0
    bot.pathfinder.setGoal(null)
    bot.clearControlStates()
    await bot.look(bot.entity.yaw, -Math.PI / 2, true)
    while (built < height && Date.now() < end) {
      check(token)
      if (!S.scaffoldItem()) break
      await S.waitFor(() => bot.entity.onGround, 1000, token)
      const base = bot.entity.position.floored()
      const ref = bot.blockAt(base.offset(0, -1, 0))
      if (!ref || ref.boundingBox !== 'block' || solid(base.offset(0, 2, 0))) break
      bot.setControlState('jump', true)
      const up = await S.waitFor(() => bot.entity.position.y >= base.y + 1.02, 800, token)
      bot.setControlState('jump', false)
      if (!up) break
      if (await place(ref, new Vec3(0, 1, 0), 800)) built++
      await S.waitFor(() => bot.entity.onGround, 800, token)
    }
    bot.setControlState('jump', false)
    return built
  }

  S.digIn = async (token, { depth = 3 } = {}) => {
    bot.pathfinder.setGoal(null)
    bot.clearControlStates()
    const top = bot.entity.position.floored()
    let down = 0
    for (let i = 0; i < depth; i++) {
      check(token)
      const feet = bot.entity.position.floored()
      const below = bot.blockAt(feet.offset(0, -1, 0))
      const under = bot.blockAt(feet.offset(0, -2, 0))
      // never open a cave, water or lava under our feet
      if (!below || below.boundingBox !== 'block' || !under || under.boundingBox !== 'block') break
      if (!(await S.dig(token, below))) break
      await S.waitFor(() => bot.entity.onGround && bot.entity.position.y < feet.y - 0.5, 1500, token)
      down++
    }
    if (down < 2) return false
    await sleep(400) // let the dug blocks fall into our hands
    const lid = top.offset(0, -1, 0) // the cell just below the surface
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ref = bot.blockAt(lid.offset(dx, 0, dz))
      if (ref?.boundingBox !== 'block') continue
      if (await place(ref, new Vec3(-dx, 0, -dz))) { S.dugIn = true; return true }
    }
    return false
  }

  S.wallIn = async (token) => {
    bot.pathfinder.setGoal(null)
    bot.clearControlStates()
    const feet = bot.entity.position.floored()
    let placed = 0
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (const dy of [0, 1]) {
        check(token)
        const cell = feet.offset(dx, dy, dz)
        if (solid(cell)) continue
        const ref = bot.blockAt(cell.offset(0, -1, 0))
        if (ref?.boundingBox === 'block' && await place(ref, new Vec3(0, 1, 0))) placed++
      }
    }
    // the roof hangs on a third block on top of one of the walls
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (solid(feet.offset(0, 2, 0))) break
      const side = bot.blockAt(feet.offset(dx, 1, dz))
      if (!solid(feet.offset(dx, 2, dz)) && side?.boundingBox === 'block') await place(side, new Vec3(0, 1, 0))
      const ref = bot.blockAt(feet.offset(dx, 2, dz))
      if (ref?.boundingBox === 'block' && await place(ref, new Vec3(-dx, 0, -dz))) placed++
    }
    const closed = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => solid(feet.offset(dx, 0, dz)) && solid(feet.offset(dx, 1, dz))) && solid(feet.offset(0, 2, 0))
    if (closed) S.dugIn = true
    return closed
  }

  S.fillBucket = async (token, kind = 'water') => {
    if (!S.has('bucket')) return false
    const src = bot.findBlock({ matching: b => b.name === kind && b.metadata === 0, maxDistance: 32 })
    if (!src) return false
    if (!(await S.gotoNear(token, src.position, 3, 20000))) return false
    await bot.equip(S.items().find(i => i.name === 'bucket'), 'hand')
    await bot.lookAt(src.position.offset(0.5, 0.5, 0.5), true)
    bot.activateItem()
    await sleep(400)
    bot.deactivateItem()
    return S.has(`${kind}_bucket`)
  }

  S.placeLiquid = async (token, kind, block) => {
    const bucket = S.items().find(i => i.name === `${kind}_bucket`)
    if (!bucket || !block) return false
    check(token)
    await bot.equip(bucket, 'hand')
    await bot.lookAt(block.position.offset(0.5, 1, 0.5), true)
    bot.activateItem()
    await sleep(400)
    bot.deactivateItem()
    return !S.has(`${kind}_bucket`)
  }
}
