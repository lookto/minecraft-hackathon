// Out-gear everybody: run, stone tools, then iron for a shield first and an iron sword second
// (3 ingots), more armour if there is time. Fights only with a gear advantage or when cornered.
const params = {
  runDistance: 200,
  planks: 24, // wood to take along: the shield needs 6 planks, the furnace fuel, a second table
  ingots: 3, // ore to collect before smelting
  want: ['shield', 'iron_sword'], // crafted in this order as far as the ingots go
  ironSeconds: 540, // stop looking for iron after this long since the start
  advantage: 1.15, // attack when our power is at least this multiple of theirs (S.power)
  huntAfter: 600, // seconds after which we attack regardless (somebody has to)
  dangerRange: 16, // avoid stronger players closer than this
  chaseRange: 48,
  fight: { shield: true, crits: true }
}

module.exports = {
  name: 'iron_shield',
  description: 'run, stone tools, then iron: shield first, iron sword next; fights only when better equipped or cornered',
  params,
  create (bot, S, ctx) {
    const p = ctx.params
    const st = ctx.state
    return {
      tick () {
        const cornered = ctx.cornered()
        if (cornered) return ctx.do.fight(cornered.entity)
        if (!st.ran) {
          if (ctx.last('run') && !ctx.last('run').error) st.ran = true
          else return ctx.do.job('run', token => S.travelFrom(token, S.spawnPoint, { distance: p.runDistance, ms: 120000 }))
        }
        const stone = (S.hasStoneSword() && S.hasStonePickaxe()) || ctx.last('stone')?.value === false
        const ironDone = p.want.every(S.owns) || ctx.elapsed() > p.ironSeconds || (ctx.last('iron')?.value === false && ctx.elapsed() > p.ironSeconds / 2)
        const enemy = ctx.target()

        if (enemy) {
          const stronger = S.myPower() >= p.advantage * enemy.power
          const must = (ironDone && ctx.elapsed() > p.huntAfter) || S.playersOnline().length <= 2
          if (enemy.distance < p.chaseRange && S.me().armed && (stronger || must)) return ctx.do.fight(enemy.entity)
          if (enemy.distance < p.dangerRange && !stronger) return ctx.do.flee(enemy.entity, { distance: 40 })
        }
        const reflex = ctx.do.survive()
        if (reflex) return reflex
        if (!stone) return ctx.do.job('stone', token => S.gearStone(token, { pickaxe: true, planks: p.planks }))
        if (!ironDone) return ctx.do.job('iron', token => S.gearIron(token, { ingots: p.ingots, want: p.want, ms: Math.max(30, p.ironSeconds - ctx.elapsed()) * 1000 }))
        return ctx.do.job('roam', token => S.roam(token))
      }
    }
  }
}
