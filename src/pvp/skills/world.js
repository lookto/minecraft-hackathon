// World state helpers (synchronous).
//
//   S.timeOfDay()        0..23999 (0 = sunrise, 6000 = noon, 13000 = night falls, 23000 = dawn)
//   S.isNight()          monsters spawn on the surface
//   S.hostilesNear(r)    hostile mob entities within r blocks, nearest first
//   S.inWater() S.inLava()
//   S.submergedSeconds() how long the head has been under water (air lasts 15 s)
//   S.me()               { health, food, pos, onGround, armed, hurtAgo } snapshot of ourselves
//   S.hitsTaken(seconds) how often we lost health in the last seconds
//   S.blockName(pos)
//   S.border()           { x, z, radius } of the world border (a square, half its side), the
//                        smaller of now and where a shrinking border is heading; null = none
//   S.clampXZ(x, z, m)   that point moved inside the border, at least m blocks from its edge
//   S.insideBorder(p, m) p is at least m blocks inside the border
//   S.roomAlong(angle)   blocks from us to the border in that direction (Infinity: no border)
const HOSTILE = new Set([
  'zombie', 'husk', 'drowned', 'zombie_villager', 'skeleton', 'stray', 'bogged', 'creeper', 'spider', 'cave_spider',
  'enderman', 'witch', 'slime', 'phantom', 'pillager', 'vindicator', 'ravager', 'evoker', 'silverfish', 'guardian', 'creaking'
])

module.exports = function (S) {
  const { bot } = S
  let lastHealth = 20
  S.lastHurtAt = 0
  const hurts = []
  bot.on('health', () => {
    if (bot.health < lastHealth) { S.lastHurtAt = Date.now(); hurts.push(Date.now()); if (hurts.length > 40) hurts.shift() }
    lastHealth = bot.health
  })

  // bot.oxygenLevel is garbage on 26.1, so count ourselves how long the head has been under water
  let submergedSince = 0
  bot.on('physicsTick', () => {
    const head = bot.blockAt(bot.entity.position.offset(0, 1.62, 0))
    if (head && head.name === 'water') { if (!submergedSince) submergedSince = Date.now() } else submergedSince = 0
  })
  S.submergedSeconds = () => submergedSince ? (Date.now() - submergedSince) / 1000 : 0

  S.HOSTILE = HOSTILE

  // --- world border: read from the server's packets; outside it hurts and walls stop us --------
  // A shrinking border counts with its final size from the moment it starts to move, so the
  // bot gets inside early instead of racing the wall.
  const wb = { x: 0, z: 0, diameter: 6e7, target: 6e7 }
  const logBorder = () => { if (wb.target < 1e6) S.log(`world border: centre ${Math.round(wb.x)},${Math.round(wb.z)}, side ${Math.round(wb.diameter)}${wb.target !== wb.diameter ? ` -> ${Math.round(wb.target)}` : ''}`) }
  bot._client.on('initialize_world_border', p => { wb.x = p.x; wb.z = p.z; wb.diameter = p.oldDiameter; wb.target = p.newDiameter; logBorder() })
  bot._client.on('world_border_center', p => { wb.x = p.x; wb.z = p.z; logBorder() })
  bot._client.on('world_border_size', p => { wb.diameter = wb.target = p.diameter; logBorder() })
  bot._client.on('world_border_lerp_size', p => { wb.diameter = p.oldDiameter; wb.target = p.newDiameter; logBorder() })
  S.border = () => {
    const side = Math.min(wb.diameter, wb.target)
    return side < 1e6 ? { x: wb.x, z: wb.z, radius: side / 2 } : null
  }
  S.clampXZ = (x, z, margin = 8) => {
    const b = S.border()
    if (!b) return { x, z }
    const r = Math.max(0, b.radius - margin)
    return { x: Math.max(b.x - r, Math.min(b.x + r, x)), z: Math.max(b.z - r, Math.min(b.z + r, z)) }
  }
  S.insideBorder = (p, margin = 0) => {
    const b = S.border()
    return !b || (Math.abs(p.x - b.x) <= b.radius - margin && Math.abs(p.z - b.z) <= b.radius - margin)
  }
  S.roomAlong = angle => {
    const b = S.border()
    if (!b) return Infinity
    const me = bot.entity.position
    const c = Math.cos(angle); const s = Math.sin(angle)
    const tx = c > 1e-6 ? (b.x + b.radius - me.x) / c : c < -1e-6 ? (b.x - b.radius - me.x) / c : Infinity
    const tz = s > 1e-6 ? (b.z + b.radius - me.z) / s : s < -1e-6 ? (b.z - b.radius - me.z) / s : Infinity
    return Math.max(0, Math.min(tx, tz))
  }
  S.hitsTaken = (seconds = 4) => hurts.filter(t => Date.now() - t < seconds * 1000).length
  S.timeOfDay = () => bot.time?.timeOfDay ?? 0
  S.isNight = () => { const t = S.timeOfDay(); return t > 12300 && t < 23500 } // dusk to dawn, with a margin
  S.hostilesNear = (r = 16) => {
    const me = bot.entity.position
    return Object.values(bot.entities)
      .filter(e => e !== bot.entity && HOSTILE.has(e.name) && e.position.distanceTo(me) <= r)
      .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))
  }
  S.blockName = pos => bot.blockAt(pos)?.name || null
  S.inWater = () => !!bot.entity.isInWater
  S.inLava = () => !!bot.entity.isInLava
  S.me = () => ({
    health: bot.health,
    food: bot.food,
    pos: bot.entity.position,
    onGround: bot.entity.onGround,
    armed: !!S.bestWeapon(),
    hurtAgo: (Date.now() - S.lastHurtAt) / 1000
  })
}
