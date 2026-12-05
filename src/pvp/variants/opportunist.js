// Third-party everything: gear to stone a short way from the spawn, then shadow other players
// from a distance and strike whoever is busy fighting or already wounded.
const params = {
  runDistance: 70,
  dangerRange: 14, // while unarmed, run from players closer than this
  safeRange: 22, // keep at least this far from players we do not want to fight (yet)
  strikeHealth: 11, // attack anybody at or below this health (20 = full)
  advantage: 1.4, // ... or anybody we out-power by this factor
  fight: { crits: true }
}

module.exports = {
  name: 'opportunist',
  description: 'gear to stone, shadow fights from a distance, attack players who are fighting someone else or wounded',
  params,
  create (bot, S, ctx) {
    const p = ctx.params
    const st = ctx.state
    // the best victim right now, or null
    function prey (enemies) {
      const current = enemies.find(e => e.name === ctx.fighting() && e.distance < 8)
      if (current) return current
      const attacker = S.lastAttacker()
      if (attacker && attacker.ago < 3) return enemies.find(e => e.name === attacker.name) || null
      const weak = e => (e.health ?? 20) / 20 * e.power
      const busy = enemies.filter(e => e.fighting || (e.health ?? 20) <= p.strikeHealth).sort((a, b) => weak(a) - weak(b))[0]
      if (busy) return busy
      if (S.playersOnline().length <= 2) return enemies[0] || null
      return enemies.find(e => S.myPower() >= p.advantage * e.power && e.distance < 12) || null
    }
    return {
      tick () {
        const cornered = ctx.cornered()
        if (cornered) return ctx.do.fight(cornered.entity)
        if (!st.ran) {
          if (ctx.last('run') && !ctx.last('run').error) st.ran = true
          else return ctx.do.job('run', token => S.travelFrom(token, S.spawnPoint, { distance: p.runDistance, ms: 60000 }))
        }
        const ready = S.hasStoneSword() || ctx.last('gear')?.value === false
        const enemies = S.enemies()
        const near = enemies[0]

        if (!ready) {
          if (near && near.distance < p.dangerRange) return ctx.do.flee(near.entity, { distance: 40 })
          return ctx.do.survive() || ctx.do.job('gear', token => S.gearStone(token, { pickaxe: false }))
        }
        const victim = prey(enemies)
        if (victim) return ctx.do.fight(victim.entity)
        if (near && near.distance < p.safeRange) return ctx.do.flee(near.entity, { distance: p.safeRange + 8, ms: 8000 })
        const reflex = ctx.do.survive()
        if (reflex) return reflex
        // somebody in sight but nothing to strike yet: follow at a distance and watch
        if (near && near.distance > p.safeRange + 14) return ctx.do.job('shadow', token => S.gotoNear(token, near.entity.position, p.safeRange + 6, 8000))
        if (near) return ctx.do.idle()
        return ctx.do.job('roam', token => S.roam(token))
      }
    }
  }
}
