// Leave the spawn brawl first: sprint far away, gear up in peace, come back armed.
const params = {
  runDistance: 200, // blocks from the spawn before stopping to gear up (players are visible to bots up to ~160)
  dangerRange: 14, // while unarmed, run from players closer than this
  chaseRange: 64, // once armed, attack players up to this far away
  fight: { crits: true }
}

module.exports = {
  name: 'runner',
  description: 'sprint 200 blocks from the spawn, gear to a stone sword undisturbed, then come back and hunt',
  params,
  create (bot, S, ctx) {
    const p = ctx.params
    const st = ctx.state
    return {
      tick () {
        // being punched while running or gearing: hit back, running only means taking hits
        const cornered = ctx.cornered()
        if (cornered) return ctx.do.fight(cornered.entity)
        if (!st.ran) {
          if (ctx.last('run') && !ctx.last('run').error) st.ran = true
          else return ctx.do.job('run', token => S.travelFrom(token, S.spawnPoint, { distance: p.runDistance, ms: 120000 }))
        }
        const ready = S.hasStoneSword() || ctx.last('gear')?.value === false
        const enemy = ctx.target()

        if (enemy && ready && enemy.distance < p.chaseRange) return ctx.do.fight(enemy.entity)
        if (enemy && !ready && enemy.distance < p.dangerRange) return ctx.do.flee(enemy.entity, { distance: 40 })
        const reflex = ctx.do.survive()
        if (reflex) return reflex
        if (!ready) return ctx.do.job('gear', token => S.gearStone(token, { pickaxe: false }))
        return ctx.do.job('roam', token => S.roam(token))
      }
    }
  }
}
