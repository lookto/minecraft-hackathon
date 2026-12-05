// Furnace work.
//
//   S.ensureFurnace(token)                  a furnace block next to us: finds one within 24 blocks
//                                           or crafts (8 cobblestone, mined if missing) and places it
//   S.smelt(token, { input, count, ms })    smelt up to `count` of item `input` (e.g. 'raw_iron',
//                                           'beef'); fuel = planks/logs/coal/sticks from the
//                                           inventory. Waits at the furnace (10 s per item) and
//                                           returns the number of results taken out. If cancelled
//                                           the items stay in the furnace; the next call collects
//                                           what is finished first.
const FUEL = [['coal', 8], ['charcoal', 8], [n => n.endsWith('_planks'), 1.5], [n => n.endsWith('_log'), 1.5], ['stick', 0.5]]

module.exports = function (S) {
  const { bot, check, sleep, withTimeout } = S
  const findFurnace = () => bot.findBlock({ matching: ['furnace', 'lit_furnace'].map(n => bot.registry.blocksByName[n]?.id).filter(x => x !== undefined), maxDistance: 24 })

  S.ensureFurnace = async (token) => {
    let furnace = findFurnace()
    if (!furnace) {
      if (!S.has('furnace')) {
        if (S.count('cobblestone') < 8 && !(await S.mineStone(token, { count: 8, ms: 60000 }))) return null
        if (!(await S.craft(token, 'furnace'))) return null
      }
      if (!(await S.placeItemBlock('furnace'))) return null
      furnace = findFurnace()
      if (!furnace) return null
    }
    if (furnace.position.distanceTo(bot.entity.position) > 3 && !(await S.gotoNear(token, furnace.position, 2, 15000))) return null
    return findFurnace()
  }

  // One fuel slot = one item type: take the type whose biggest stack covers most of the job.
  function pickFuel (items) {
    let best = null
    for (const [match, perItem] of FUEL) {
      const stack = S.items().filter(i => typeof match === 'string' ? i.name === match : match(i.name)).sort((x, y) => y.count - x.count)[0]
      if (!stack) continue
      const n = Math.min(stack.count, Math.ceil(items / perItem))
      const covers = Math.min(items, n * perItem)
      if (!best || covers > best.covers) best = { item: stack, n, covers }
    }
    return best
  }

  S.smelt = async (token, { input = 'raw_iron', count = 64, ms } = {}) => {
    const block = await S.ensureFurnace(token)
    check(token)
    if (!block) { S.log('no furnace'); return 0 }
    let furnace
    try { furnace = await withTimeout(bot.openFurnace(block), 5000, 'open furnace') } catch (err) { S.log('furnace:', err.message); return 0 }
    let taken = 0
    const take = async () => {
      const out = furnace.outputItem()
      if (out) { try { await furnace.takeOutput(); taken += out.count } catch {} }
    }
    try {
      await take()
      const n = Math.min(count, S.count(input))
      if (n > 0) {
        if (S.count('coal') * 8 < n) await S.ensurePlanks(Math.ceil(n / 1.5)) // 4 planks burn longer than the log they come from
        const burning = furnace.fuel > 0 ? 1 : 0
        const fuel = pickFuel(Math.max(0, n - burning))
        if (!fuel && !furnace.fuelItem() && !burning) { S.log('no fuel'); return taken }
        if (fuel && fuel.n > 0) await furnace.putFuel(fuel.item.type, null, fuel.n)
        await furnace.putInput(bot.registry.itemsByName[input].id, null, n)
      }
      const pending = furnace.inputItem()?.count || 0
      const end = Date.now() + (ms || (pending * 10500 + 4000))
      while (furnace.inputItem() && Date.now() < end) {
        await sleep(500)
        check(token)
      }
      await sleep(300)
      await take()
    } catch (err) {
      if (err instanceof S.Cancelled) throw err
      S.log('smelt failed:', err.message)
    } finally {
      try { furnace.close() } catch {}
    }
    return taken
  }
}
