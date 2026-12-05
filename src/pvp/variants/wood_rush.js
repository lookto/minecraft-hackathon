// Fastest possible weapon: a wooden sword needs two logs and no stone (4 damage against 1 for
// a fist). Take it into the spawn brawl while the others are still unarmed; upgrade to stone
// when nobody is around.
const params = {
  chaseRange: 48,
  upgradeWhenAloneFor: 10, // seconds without a player in chaseRange before going for stone
  fight: { crits: true }
}

module.exports = {
  name: 'wood_rush',
  description: 'wooden sword in about 20 s, fight at once, upgrade to stone only when alone',
  params,
  create (bot, S, ctx) {
    const p = ctx.params
    const st = ctx.state
    st.lastSeen = Date.now()
    return {
      tick () {
        const armed = S.me().armed || ctx.last('wood')?.value === false
        const enemy = ctx.target()
        const hurt = S.me().hurtAgo < 4
        if (enemy && enemy.distance < p.chaseRange) st.lastSeen = Date.now()

        if (enemy && (armed ? enemy.distance < p.chaseRange : (enemy.distance < 3.5 && hurt))) return ctx.do.fight(enemy.entity)
        const reflex = ctx.do.survive()
        if (reflex) return reflex
        if (!armed) {
          return ctx.do.job('wood', async token => {
            if (!(await S.chopWood(token, { planks: 8, ms: 60000 }))) return false
            return S.craft(token, 'wooden_sword')
          })
        }
        const alone = (Date.now() - st.lastSeen) / 1000 > p.upgradeWhenAloneFor
        if (!S.hasStoneSword() && (alone || ctx.jobName() === 'gear') && ctx.last('gear')?.value !== false) {
          return ctx.do.job('gear', token => S.gearStone(token, { pickaxe: false, ms: 120000 }))
        }
        return ctx.do.job('roam', token => S.roam(token))
      }
    }
  }
}
