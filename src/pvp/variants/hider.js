// Let the others kill each other: run far, gear up out of sight for as long as the hunt trigger
// says, then come back and hunt. The trigger is the experiment: by clock, by gear, by the
// number of players left, or any combination (whichever comes first).
const params = {
  runDistance: 300,
  // --- when to switch to hunting (latched; any trigger that is set can fire) ---
  huntAfter: 600, // seconds since the start; 0 = the clock never triggers
  huntGear: ['iron_sword', 'shield'], // hunt once all of these are owned; [] = gear never triggers
  huntArmour: 0, // ... and at least this many armour pieces are worn
  huntWhenOthers: 1, // hunt when at most this many OTHER players are alive; -1 = never
  // --- while hiding ---
  gearList: ['shield', 'iron_sword', 'iron_helmet', 'iron_boots', 'iron_chestplate', 'bucket'], // made in this order, as iron is found
  planks: 28, // wood taken underground (shield, fuel, tables)
  food: 8, // food items to stock
  avoidRange: 24, // move away from players closer than this
  shelter: 'dig', // how to wait when there is nothing left to do: 'dig' | 'pillar'
  pillarHeight: 10,
  nightShelter: true, // dig in from dusk to dawn (also while hunting)
  nightFightRange: 12, // ... but fight players who come this close
  // --- hunting ---
  chaseRange: 160,
  // Duels with equal gear (stone swords, 10 each, results/pvp/league.md tags duel-*):
  //   shield held up 10:0 against none; jump crits 10:0 against none; reach 5.5 against 3.5: 8:2
  //   with swords, 6:2 with fists; reach 4.5: 6:4; strafing 5:5 (no effect, left off).
  // reach 5.5 uses the vanilla server's tolerance (measured: hits land at 5.5, not at 6.5).
  // If the event server is stricter those far hits just do not land; set reach 3.5 then.
  fight: { shield: true, crits: true, reach: 5.5 }
}

module.exports = {
  name: 'hider',
  description: 'run 300 blocks, gear up out of sight (stone, then iron: shield, sword, armour), hunt when the trigger fires (clock / gear / players left)',
  params,
  create (bot, S, ctx) {
    const p = ctx.params
    const st = ctx.state
    st.tries = {} // gear item -> failed attempts
    const sheltered = () => st.shelterAt && st.shelterAt.distanceTo(bot.entity.position) < 1.5
    const shelter = how => ctx.do.job('shelter', async token => {
      let ok = how === 'dig' ? await S.digIn(token) : (await S.pillarUp(token, { height: p.pillarHeight })) >= 4
      // the ground would not do (cave or water below): wall ourselves in, or up a pillar
      if (!ok && how === 'dig') ok = (S.scaffoldCount() >= 11 && await S.wallIn(token)) || (await S.pillarUp(token, { height: p.pillarHeight })) >= 4
      if (ok) st.shelterAt = bot.entity.position.clone()
      return ok
    })
    // Night on the surface belongs to the monsters: wait in a sealed hole. Mining goes on,
    // that is below ground anyway. Returns an intent, or null by day / when underground.
    function night () {
      if (!p.nightShelter || !S.isNight()) return null
      if (sheltered()) return ctx.do.idle()
      if (S.underground()) return null
      const last = ctx.last('shelter')
      if (!last || last.value !== false || Date.now() - last.at > 20000) return shelter('dig')
      return null
    }
    function trigger () {
      if (p.huntAfter > 0 && ctx.elapsed() > p.huntAfter) return 'clock'
      const armour = S.gear().armour.length
      if (p.huntGear.length && p.huntGear.every(S.owns) && armour >= p.huntArmour) return 'gear'
      if (p.huntWhenOthers >= 0 && ctx.elapsed() > 20 && S.othersAlive().length <= p.huntWhenOthers) return 'field'
      return null
    }
    return {
      tick () {
        // the spawn brawl is the biggest risk: a "punch the nearest" bot that picks us keeps up
        // with us, so hit back after its first punch instead of collecting more of them
        const cornered = ctx.cornered({ hits: 1, grace: 3 })
        if (cornered) return ctx.do.fight(cornered.entity)
        if (!st.ran) {
          if (ctx.last('run')) st.ran = true
          else return ctx.do.job('run', token => S.travelFrom(token, S.spawnPoint, { distance: p.runDistance, ms: 150000 }))
        }
        const stone = (S.hasStoneSword() && S.hasStonePickaxe()) || ctx.last('gear')?.value === false
        if (!st.hunting && stone) {
          const why = trigger()
          if (why) { st.hunting = true; ctx.log(`hunting (${why})`); ctx.event('hunt', { trigger: why, others: S.othersAlive().length }) }
        }
        const enemy = ctx.target()

        if (st.hunting) {
          // by night only fight who comes to us: in the league the first night (10 minutes
          // in) killed more armed bots than players did, creepers at full health included
          const dark = (!enemy || enemy.distance > p.nightFightRange) && night()
          if (dark) return ctx.do.survive() || dark
          if (S.submergedSeconds() > 7 || ctx.jobName() === 'surface') { const r = ctx.do.survive(); if (r) return r } // air before glory
          if (enemy && !st.contact) { st.contact = true; ctx.event('contact', { enemy: enemy.name, distance: Math.round(enemy.distance) }) }
          if (enemy && enemy.distance < p.chaseRange) return ctx.do.fight(enemy.entity)
          return ctx.do.survive() || ctx.do.job('roam', token => S.roam(token, { food: p.food }))
        }

        // hiding: keep away from everybody. (Sheltering when somebody comes close was tried and
        // dropped: bots see players through walls, and two hiders that met dug in side by side
        // and waited for each other forever.)
        if (ctx.jobName()?.startsWith('flee:') && ctx.jobAge() < 25) return null // finish the escape, no dithering at the edge of avoidRange
        if (enemy && enemy.distance < p.avoidRange) return ctx.do.flee(enemy.entity, { distance: p.avoidRange + 40, ms: 25000 })
        const reflex = ctx.do.survive()
        if (reflex) return reflex
        if (!stone) return ctx.do.job('gear', token => S.gearStone(token, { pickaxe: true, planks: p.planks }))
        const dark = night()
        if (dark) return dark
        // food whenever animals are around (retried every two minutes), it decides long games
        const lastFood = ctx.last('food')
        if (S.foodCount() < p.food && !S.underground() && (!lastFood || lastFood.value || Date.now() - lastFood.at > 120000)) {
          return ctx.do.job('food', token => S.huntFood(token, { want: p.food }))
        }
        // use the time: the next piece of iron gear (mining keeps us underground, out of sight)
        const next = p.gearList.find(n => !S.owns(n) && (st.tries[n] || 0) < 3)
        if (next) {
          const name = `iron:${next}`
          const last = ctx.last(name)
          if (last && last.value === false && last.at !== st.counted) { st.counted = last.at; st.tries[next] = (st.tries[next] || 0) + 1 }
          const need = S.RECIPES[next].iron_ingot
          return ctx.do.job(name, token => S.gearIron(token, { ingots: need, want: [next], ms: 240000 }))
        }
        // nothing left to do: stay out of sight
        if (!sheltered() && ctx.last('shelter')?.value !== false) return shelter(p.shelter)
        return ctx.do.idle()
      }
    }
  }
}
