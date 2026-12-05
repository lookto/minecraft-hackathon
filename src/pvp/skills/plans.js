// Composite gear-up routines, built from the other skills. Safe to cancel and call again: each
// looks at the inventory and continues with whatever is missing.
//
//   S.owns(name)                 in the inventory or worn
//   S.hasStoneSword()            stone sword or any better weapon
//   S.gearStone(token, { pickaxe, axe, planks, ms })
//        wood -> crafting table -> wooden pickaxe -> cobblestone -> stone sword
//        (+ stone pickaxe / stone axe if asked). `planks` = how much wood to collect in the
//        first place (16 = 4 logs is enough for sword + pickaxe + a second table; take 24+
//        if a shield is planned, the iron is usually found underground where no trees grow).
//        About 45-70 s undisturbed. true when everything asked for is there.
//   S.gearIron(token, { ingots, want, ms, range })
//        stone pickaxe -> iron ore (up to `ingots` pieces, within the time budget) -> furnace ->
//        smelt -> craft the `want` list in order, as far as the ingots go
//        (default ['shield', 'iron_sword'] = 3 ingots). true when everything in `want` is owned.
//   S.roam(token, { food })      armed and nobody in sight: pick up drops, stock up to `food`
//                                food items from livestock nearby, else one leg of S.hunt()
module.exports = function (S) {
  const { bot, check } = S
  const BETTER_THAN_STONE = ['stone_sword', 'copper_sword', 'iron_sword', 'diamond_sword', 'netherite_sword', 'stone_axe', 'iron_axe', 'diamond_axe', 'netherite_axe']

  S.owns = name => S.has(name) || [5, 6, 7, 8, 45].some(i => bot.inventory.slots[i]?.name === name)
  S.hasStoneSword = () => BETTER_THAN_STONE.some(S.has)
  const hasPickaxe = (re = /_pickaxe$/) => S.items().some(i => re.test(i.name))
  S.hasStonePickaxe = () => hasPickaxe(/^(stone|copper|iron|diamond|netherite)_pickaxe$/)

  S.gearStone = async (token, { pickaxe = true, axe = false, planks = 16, ms = 240000 } = {}) => {
    const end = Date.now() + ms
    const todo = () => [
      !S.hasStoneSword() && 'stone_sword',
      pickaxe && !S.hasStonePickaxe() && 'stone_pickaxe',
      axe && !S.has('stone_axe') && !S.has('iron_axe') && 'stone_axe'
    ].filter(Boolean)

    async function step () {
      if (!hasPickaxe()) {
        if (S.plankUnits() < Math.max(planks, 9)) return S.chopWood(token, { planks: Math.max(planks, 9), ms: 60000 })
        return S.craft(token, 'wooden_pickaxe')
      }
      const list = todo()
      const cobble = list.reduce((s, n) => s + S.RECIPES[n].cobblestone, 0)
      if (S.count('cobblestone') < S.RECIPES[list[0]].cobblestone) return S.mineStone(token, { count: cobble, ms: 60000 })
      if (!S.canCraft(list[0])) return S.chopWood(token, { planks: S.plankUnits() + 4, ms: 45000 })
      if (await S.craft(token, list[0])) return true
      // most likely no crafting table in reach and no planks left for a new one
      if (S.plankUnits() < 6) await S.chopWood(token, { planks: 8, ms: 45000 })
      return false
    }

    let fails = 0
    while (todo().length && Date.now() < end) {
      check(token)
      const ok = await step()
      check(token)
      if (S.debug) S.log('gearStone step', ok ? 'ok' : 'FAILED', '|', S.items().map(i => `${i.name}x${i.count}`).join(' ') || '-')
      fails = ok ? 0 : fails + 1
      if (fails && fails % 3 === 0) await S.explore(token, 40) // nothing useful here, try elsewhere
    }
    await S.equipWeapon()
    return todo().length === 0
  }

  S.gearIron = async (token, { ingots = 3, want = ['shield', 'iron_sword'], ms = 300000, range = 64 } = {}) => {
    const end = Date.now() + ms
    const left = () => Math.max(1000, end - Date.now())
    const missing = () => want.filter(n => !S.owns(n))
    if (!missing().length) return true
    if (!S.hasStonePickaxe() && !(await S.gearStone(token, { pickaxe: true, ms: Math.min(left(), 120000) }))) return false
    check(token)

    if (S.ironCount() < ingots) await S.mineIron(token, { count: ingots, ms: Math.max(1000, left() - 50000), range })
    check(token)
    if (S.ironCount() === 0) { S.log('found no iron'); return false }

    if (S.count('raw_iron') > 0) {
      const fuelPlanks = Math.ceil(S.count('raw_iron') / 1.5)
      const shieldPlanks = want.includes('shield') && !S.owns('shield') ? 6 : 0
      if (S.plankUnits() < fuelPlanks + shieldPlanks && S.count('coal') === 0) await S.chopWood(token, { planks: fuelPlanks + shieldPlanks + 2, ms: 60000 })
      const n = await S.smelt(token, { input: 'raw_iron' })
      S.log(`smelted ${n} iron`)
      check(token)
    }
    for (const name of missing()) {
      const cost = S.RECIPES[name]
      if (!cost || S.count('iron_ingot') < cost.iron_ingot) continue
      if (!S.canCraft(name)) await S.chopWood(token, { planks: S.plankUnits() + (cost.planks || 0) + 4, ms: 60000 })
      await S.craft(token, name)
      check(token)
    }
    await S.equipBest()
    return missing().length === 0
  }

  S.roam = async (token, { food = 6 } = {}) => {
    await S.equipBest()
    await S.collectDrops(token, 10)
    if (S.foodCount() < food && await S.huntFood(token, { want: food, ms: 30000 })) return true
    return S.hunt(token)
  }
}
