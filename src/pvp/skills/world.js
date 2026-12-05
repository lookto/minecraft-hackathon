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
