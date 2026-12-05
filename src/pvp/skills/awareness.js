// Who is around and how dangerous are they (synchronous).
//
//   S.players()        every other player entity in sight (the server sends players within
//                      roughly 100 blocks, also through walls), nearest first:
//                        { name, entity, distance, held, shield, armour: [names], armourPoints,
//                          health (may be undefined), power, fighting, fightingWith, swingAgo }
//                      `fighting` = swung an arm in the last 2.5 s with another player (not us)
//                      within 6 blocks; `fightingWith` is that player's name.
//   S.enemies()        players() without allies, spectators/creative players and ignored names
//   S.nearestEnemy()   enemies()[0] or null
//   S.playersOnline()  names in the tab list that are not spectators (includes us). In the arena
//                      dead bots disconnect, so this is the number of bots still alive.
//   S.othersAlive()    names of the other players still in the game: tab list, minus spectators,
//                      minus players whose death message we saw in chat (see below)
//   S.lastAttacker()   the player who most probably hit us last ({ name, entity, ago }) or null
//   S.ignore(name, s)  leave a player out of enemies() for s seconds (e.g. one we cannot catch)
//   S.allies           Set of lower-case names never treated as enemies (env ALLIES)
module.exports = function (S) {
  const { bot } = S
  const lastSwing = new Map() // entity id -> ms
  const ignored = new Map() // name -> until ms
  let attacker = null

  S.allies = new Set((process.env.ALLIES || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean))

  bot.on('entitySwingArm', e => { if (e) lastSwing.set(e.id, Date.now()) })
  bot.on('entityGone', e => { if (e) lastSwing.delete(e.id) })
  bot.on('entityHurt', e => {
    if (e !== bot.entity) return
    // whoever swung at us from close by in the last half second
    const now = Date.now()
    const near = S.players().filter(p => p.distance < 6 && now - (lastSwing.get(p.entity.id) || 0) < 600)[0]
    if (near) attacker = { name: near.name, entity: near.entity, at: now }
  })

  const isPlayer = e => e && e.type === 'player' && e !== bot.entity && e.username && e.isValid !== false

  function describe (e, others) {
    const eq = e.equipment || []
    const armour = [eq[5], eq[4], eq[3], eq[2]].filter(Boolean).map(i => i.name)
    const held = eq[0]?.name || null
    const shield = eq[1]?.name === 'shield'
    const armourPoints = armour.reduce((s, n) => s + S.armourPoints(n), 0)
    const health = typeof e.metadata?.[9] === 'number' ? e.metadata[9] : undefined
    const swingAgo = (Date.now() - (lastSwing.get(e.id) || 0)) / 1000
    let fightingWith = null
    if (swingAgo < 2.5) {
      const other = others.filter(o => o !== e).sort((a, b) => a.position.distanceTo(e.position) - b.position.distanceTo(e.position))[0]
      if (other && other.position.distanceTo(e.position) < 6) fightingWith = other.username
    }
    return {
      name: e.username,
      entity: e,
      distance: e.position.distanceTo(bot.entity.position),
      held,
      shield,
      armour,
      armourPoints,
      health,
      power: S.power({ weapon: held, shield, armourPoints }, health ?? 20),
      fighting: !!fightingWith,
      fightingWith,
      swingAgo
    }
  }

  S.players = () => {
    const all = Object.values(bot.entities).filter(isPlayer)
    return all.map(e => describe(e, all)).sort((a, b) => a.distance - b.distance)
  }

  S.isEnemyName = name => {
    if (S.allies.has(name.toLowerCase())) return false
    const info = bot.players[name]
    if (info && (info.gamemode === 1 || info.gamemode === 3)) return false
    return true
  }
  S.enemies = () => {
    const now = Date.now()
    return S.players().filter(p => S.isEnemyName(p.name) && !(ignored.get(p.name) > now))
  }
  S.nearestEnemy = () => S.enemies()[0] || null
  S.ignore = (name, seconds) => ignored.set(name, Date.now() + seconds * 1000)

  S.playersOnline = () => Object.values(bot.players).filter(p => p.gamemode !== 3 && p.gamemode !== 1).map(p => p.username)

  // Who is still in the game. Three sources, combined:
  //   - the tab list: a player who left is gone;
  //   - the game mode in the tab list: organisers usually put the dead into spectator mode
  //     (game mode 3), which every client is told;
  //   - death messages in chat ("X was slain by Y", "X drowned" ...): remembered per name, for
  //     servers where the dead respawn in survival and stay connected. A remembered death is
  //     forgotten if we later SEE that player alive within sight (they were allowed back in).
  const dead = new Set()
  const DEATH = / (was slain|was shot|was killed|was blown up|was burned|was pricked|was squashed|was squished|was impaled|was fireballed|was stung|was poked|was pummeled|was doomed|was struck|was frozen|was obliterated|was skewered|fell |hit the ground|drowned|burned to death|went up in flames|tried to swim in lava|starved|suffocated|blew up|died|withered|froze to death|experienced kinetic|walked into|went off with a bang|didn't want to live|discovered the floor|left the confines)/
  bot.on('messagestr', msg => {
    const m = String(msg).match(/^(\S+)/)
    if (m && bot.players[m[1]] && DEATH.test(msg)) dead.add(m[1])
  })
  S.othersAlive = () => {
    for (const p of S.players()) dead.delete(p.name)
    return S.playersOnline().filter(n => n !== bot.username && !dead.has(n) && S.isEnemyName(n))
  }

  S.lastAttacker = () => {
    if (!attacker || !attacker.entity.isValid) return null
    return { name: attacker.name, entity: attacker.entity, ago: (Date.now() - attacker.at) / 1000 }
  }
}
