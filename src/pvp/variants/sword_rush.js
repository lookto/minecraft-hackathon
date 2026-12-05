// The original bot: step away from the spawn crowd, rush a stone sword right there, then hunt.
const params = {
  prepSeconds: 150, // go fighting with whatever we have after this long
  chaseRange: 48, // once armed, attack players up to this far away
  fleeTimes: 4, // how often to run from players while gearing up ...
  fleeRange: 20, // ... when they come closer than this
  fleeDistance: 45,
  fight: {}
}

module.exports = {
  name: 'sword_rush',
  description: 'gear to a stone sword next to the spawn (about 45-70 s), then hunt the nearest player',
  params,
  create (bot, S, ctx) {
    const p = ctx.params
    const st = ctx.state
    st.flights = 0
    return {
      tick () {
        const gearFailed = ctx.last('gear')?.value === false
        const ready = S.hasStoneSword() || gearFailed || ctx.elapsed() > p.prepSeconds
        const enemy = ctx.target()
        const hurt = S.me().hurtAgo < 4

        if (enemy) {
          // unarmed we only fight when cornered: a stone sword does 5x fist damage
          const engage = ready ? enemy.distance < p.chaseRange : (enemy.distance < 3.5 || (hurt && enemy.distance < 8))
          if (engage) return ctx.do.fight(enemy.entity)
          if (!ready && enemy.distance < p.fleeRange && st.flights < p.fleeTimes) {
            const flee = ctx.do.flee(enemy.entity, { distance: p.fleeDistance, ms: 12000 })
            if (ctx.jobName() !== flee.name) st.flights++
            return flee
          }
        }
        const reflex = ctx.do.survive()
        if (reflex) return reflex
        if (!ready) return ctx.do.job('gear', token => S.gearStone(token, { pickaxe: false, ms: p.prepSeconds * 1000 }))
        return ctx.do.job('roam', token => S.roam(token))
      }
    }
  }
}
