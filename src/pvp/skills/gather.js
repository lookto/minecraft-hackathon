// Getting raw materials. All return true when the wanted amount is in the inventory.
//
//   S.dig(token, block)                         dig one block with the best tool we hold
//   S.chopWood(token, { planks, ms })           until we hold `planks` plank units (1 log = 4)
//   S.mineStone(token, { count, ms })           until we hold `count` cobblestone (needs a pickaxe)
//   S.mineIron(token, { count, ms, range })     until raw iron + ingots >= count (needs a stone
//                                               pickaxe). The bot knows every block of the loaded
//                                               chunks, so it walks/digs straight to the nearest ore.
//   S.findBlocks(names, range, count)           positions of blocks by name, nearest first
module.exports = function (S) {
  const { bot, goals, check, withTimeout } = S
  const failed = new Map() // "x,y,z" -> ms; targets that did not work out, skipped for a while
  const key = p => `${p.x},${p.y},${p.z}`
  const isFailed = p => failed.get(key(p)) > Date.now()
  const markFailed = (p, seconds = 120) => failed.set(key(p), Date.now() + seconds * 1000)

  S.findBlocks = (names, range = 48, count = 40) => {
    const ids = names.map(n => bot.registry.blocksByName[n]?.id).filter(id => id !== undefined)
    return bot.findBlocks({ matching: ids, maxDistance: range, count }).filter(p => !isFailed(p) && S.insideBorder(p, 1))
  }

  S.dig = async (token, block, ms = 12000) => {
    check(token)
    try {
      const tool = bot.pathfinder.bestHarvestTool(block)
      if (tool) await bot.equip(tool, 'hand')
      await withTimeout(bot.dig(block), ms, 'dig')
      return true
    } catch {
      try { bot.stopDigging() } catch {}
      check(token)
      return false
    }
  }

  const logNames = () => Object.keys(bot.registry.blocksByName).filter(S.isLog)

  async function chopTree (token) {
    const names = logNames()
    const found = S.findBlocks(names, 64, 60)
    if (!found.length) { S.log('no trees in sight'); await S.explore(token, 56); return false }
    const me = bot.entity.position
    // nearest log that is not high up in a canopy, then down to the base of that trunk
    const cost = p => p.distanceTo(me) + 4 * Math.max(0, p.y - me.y - 3)
    found.sort((a, b) => cost(a) - cost(b))
    let base = found[0]
    while (names.includes(bot.blockAt(base.offset(0, -1, 0))?.name)) base = base.offset(0, -1, 0)

    if (!(await S.gotoNear(token, base, 2, 20000))) { markFailed(found[0], 60); return false }
    let chopped = 0
    for (let y = 0; y < 7; y++) {
      const block = bot.blockAt(base.offset(0, y, 0))
      if (!block || !names.includes(block.name)) break
      if (!bot.canDigBlock(block) || !(await S.dig(token, block))) { markFailed(block.position); break }
      chopped++
    }
    await S.collectDrops(token, 6)
    if (!chopped) markFailed(found[0])
    return chopped > 0
  }

  S.chopWood = async (token, { planks = 16, ms = 90000 } = {}) => {
    const end = Date.now() + ms
    while (S.plankUnits() < planks && Date.now() < end) {
      check(token)
      await chopTree(token)
    }
    return S.plankUnits() >= planks
  }

  const AIR = new Set(['air', 'cave_air'])
  const exposed = p => [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].some(([x, y, z]) => AIR.has(bot.blockAt(p.offset(x, y, z))?.name))

  // Walk (or dig) to the nearest block of `names` and mine what is in reach until `enough()`.
  async function mineNearest (token, names, enough, { range, gotoMs, exposedBonus = 6 }) {
    // not next to water or lava: the pit floods and the bot drowns in it (seen in the league)
    const wet = p => {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 2; dy++) for (let dz = -1; dz <= 1; dz++) {
        const n = bot.blockAt(p.offset(dx, dy, dz))?.name
        if (n === 'water' || n === 'lava') return true
      }
      return false
    }
    const found = S.findBlocks(names, range, 80).filter(p => !wet(p))
    if (!found.length) return null
    const me = bot.entity.position
    const cost = p => p.distanceTo(me) + (exposed(p) ? 0 : exposedBonus) + 1.5 * Math.max(0, me.y - p.y)
    found.sort((a, b) => cost(a) - cost(b))
    const target = found[0]
    if (!(await S.gotoNear(token, target, 3, gotoMs))) { markFailed(target, 90); return 0 }
    const ids = names.map(n => bot.registry.blocksByName[n].id)
    let mined = 0
    for (let i = 0; i < 12 && !enough(mined); i++) {
      const block = bot.findBlock({ matching: ids, maxDistance: 4.5, useExtraInfo: b => !isFailed(b.position) })
      if (!block) break
      if (!bot.canDigBlock(block) || !(await S.dig(token, block))) { markFailed(block.position); continue }
      mined++
      await S.collectDrops(token, 5, 3) // at once: later blocks may bury the drop
    }
    await S.collectDrops(token, 6)
    return mined
  }

  S.mineStone = async (token, { count = 3, ms = 90000 } = {}) => {
    const end = Date.now() + ms
    if (!S.items().some(i => i.name.endsWith('_pickaxe'))) return false
    while (S.count('cobblestone') < count && Date.now() < end) {
      check(token)
      const startCount = S.count('cobblestone')
      const mined = await mineNearest(token, ['stone', 'cobblestone'], m => startCount + m >= count + 1, { range: 32, gotoMs: 25000 })
      if (mined === null) { S.log('no stone nearby'); await S.explore(token, 40) }
    }
    return S.count('cobblestone') >= count
  }

  const ironCount = () => S.count('raw_iron') + S.count('iron_ingot')
  S.ironCount = ironCount

  S.mineIron = async (token, { count = 3, ms = 180000, range = 64 } = {}) => {
    const end = Date.now() + ms
    if (!S.items().some(i => /^(stone|iron|diamond|netherite|copper)_pickaxe$/.test(i.name))) return false
    while (ironCount() < count && Date.now() < end) {
      check(token)
      const before = ironCount()
      const mined = await mineNearest(token, ['iron_ore', 'deepslate_iron_ore'], m => before + m >= count,
        { range, gotoMs: Math.min(60000, Math.max(1000, end - Date.now())), exposedBonus: -10 }) // ore in a cave wall means monsters: prefer ore we tunnel to
      if (mined === null) { S.log('no iron ore within', range); await S.explore(token, 48) } else if (mined) S.log(`mined ${mined} iron ore, have ${ironCount()}`)
    }
    return ironCount() >= count
  }
}
