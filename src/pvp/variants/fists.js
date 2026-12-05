// The naive opponent: no preparation, punch the nearest player, forever.
const params = {
  fight: { shield: false } // options of skills/combat.js
}

module.exports = {
  name: 'fists',
  description: 'attack the nearest player immediately with bare hands (baseline crowd bot)',
  params,
  create (bot, S, ctx) {
    return {
      tick () {
        const enemy = ctx.target()
        if (enemy) return ctx.do.fight(enemy.entity)
        return ctx.do.survive() || ctx.do.job('search', token => S.hunt(token))
      }
    }
  }
}
