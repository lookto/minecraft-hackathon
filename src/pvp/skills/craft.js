// Crafting.
//
//   S.RECIPES                 what each known item costs: { planks, stick, cobblestone, iron_ingot }
//   S.canCraft(name)          do we hold the materials (logs count as 4 planks, planks as sticks)?
//   S.craft(token, name)      make one: converts logs to planks, makes sticks, finds or places a
//                             crafting table and walks to it. Works for every item in RECIPES
//                             (tools, weapons, shield, furnace, bucket, iron armour) and for any
//                             other item mineflayer knows a recipe for.
//   S.logsToPlanks(keepLogs)  convert logs (all but keepLogs)
//   S.ensureTable(token)      a crafting table block within reach, placing one if needed
//   S.placeItemBlock(name)    put a block item (table, furnace) on the ground next to us
const RECIPES = {
  stick: { planks: 2 }, // gives 4
  crafting_table: { planks: 4 },
  wooden_pickaxe: { planks: 3, stick: 2 },
  wooden_sword: { planks: 2, stick: 1 },
  wooden_axe: { planks: 3, stick: 2 },
  stone_pickaxe: { cobblestone: 3, stick: 2 },
  stone_sword: { cobblestone: 2, stick: 1 },
  stone_axe: { cobblestone: 3, stick: 2 },
  furnace: { cobblestone: 8 },
  shield: { planks: 6, iron_ingot: 1 },
  iron_sword: { iron_ingot: 2, stick: 1 },
  iron_axe: { iron_ingot: 3, stick: 2 },
  iron_pickaxe: { iron_ingot: 3, stick: 2 },
  bucket: { iron_ingot: 3 },
  iron_helmet: { iron_ingot: 5 },
  iron_chestplate: { iron_ingot: 8 },
  iron_leggings: { iron_ingot: 7 },
  iron_boots: { iron_ingot: 4 }
}
const NO_TABLE = new Set(['stick', 'crafting_table'])

module.exports = function (S) {
  const { bot, Vec3, check, withTimeout } = S
  S.RECIPES = RECIPES

  const have = material => material === 'planks' ? S.plankUnits() : S.count(material)

  S.canCraft = name => {
    const r = RECIPES[name]
    if (!r) return false
    let planks = S.plankUnits()
    for (const [m, n] of Object.entries(r)) {
      if (m === 'planks') planks -= n
      else if (m === 'stick') { const missing = Math.max(0, n - S.count('stick')); planks -= Math.ceil(missing / 4) * 2 } else if (have(m) < n) return false
    }
    return planks >= 0
  }

  // Ask the server for the real inventory. Needed around crafting in the 2x2 inventory grid:
  // it ends on an unconfirmed click, and a craft started on a stale picture of the inventory
  // leaves a single plank in the grid, which comes out as a button.
  async function syncInventory () {
    try { await withTimeout(bot._syncWindow(bot.inventory), 1500, 'sync') } catch {
      bot.removeAllListeners(`setWindowItems:${bot.inventory.id}`) // the abandoned wait would leak a listener
      await S.sleep(300)
    }
  }

  async function rawCraft (name, table) {
    const item = bot.registry.itemsByName[name]
    if (!item) return false
    if (!table) await syncInventory()
    const recipe = bot.recipesFor(item.id, null, 1, table)[0]
    if (!recipe) return false
    const before = S.count(name)
    try {
      await withTimeout(bot.craft(recipe, 1, table), 5000, `craft ${name}`)
    } catch (err) {
      S.log(`craft ${name} failed: ${err.message}`)
      await clearGrid()
      return S.count(name) > before
    }
    for (let i = 0; i < 4; i++) {
      await syncInventory()
      if (S.count(name) > before) return true
      await S.sleep(200)
    }
    S.log(`craft ${name}: result did not arrive`)
    await clearGrid()
    return false
  }

  // put back whatever a failed craft left in the 2x2 grid
  async function clearGrid () {
    for (const slot of [1, 2, 3, 4]) {
      if (bot.inventory.slots[slot]) { try { await withTimeout(bot.putAway(slot), 1000, 'putAway') } catch {} }
    }
    await syncInventory()
  }

  S.logsToPlanks = async (keepLogs = 0) => {
    const plankNames = Object.keys(bot.registry.itemsByName).filter(S.isPlanks)
    for (let i = 0; i < 16 && S.count(S.isLog) > keepLogs; i++) {
      let made = false
      for (const n of plankNames) if (await rawCraft(n, null)) { made = true; break }
      if (!made) break
    }
  }

  S.ensurePlanks = ensurePlanks
  async function ensurePlanks (n) {
    for (let i = 0; i < 8 && S.count(S.isPlanks) < n && S.count(S.isLog) > 0; i++) {
      const before = S.count(S.isPlanks)
      await S.logsToPlanks(S.count(S.isLog) - 1)
      if (S.count(S.isPlanks) === before) break
    }
    return S.count(S.isPlanks) >= n
  }

  const findTable = () => bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 24 })

  S.placeItemBlock = async (name) => {
    const feet = bot.entity.position.floored()
    const put = async ground => {
      const item = S.items().find(i => i.name === name)
      if (!item) return false
      try {
        await bot.equip(item, 'hand')
        await withTimeout(bot.placeBlock(ground, new Vec3(0, 1, 0)), 3000, `place ${name}`)
        return true
      } catch { return false }
    }
    const AIRY = new Set(['air', 'cave_air', 'short_grass', 'tall_grass', 'fern', 'snow'])
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
      for (const dy of [-1, 0, -2]) {
        const ground = bot.blockAt(feet.offset(dx, dy, dz))
        const above = bot.blockAt(feet.offset(dx, dy + 1, dz))
        if (ground?.boundingBox !== 'block' || !AIRY.has(above?.name)) continue
        if (await put(ground)) return true
      }
    }
    // in a tunnel there is no free spot: dig a niche into the wall next to us
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const wall = bot.blockAt(feet.offset(dx, 0, dz))
      const ground = bot.blockAt(feet.offset(dx, -1, dz))
      if (wall?.boundingBox !== 'block' || ground?.boundingBox !== 'block' || !bot.canDigBlock(wall)) continue
      if (!(await S.dig(null, wall))) continue
      if (await put(ground)) return true
    }
    return false
  }

  S.ensureTable = async (token) => {
    let table = findTable()
    if (!table) {
      if (!S.has('crafting_table')) {
        if (!(await ensurePlanks(4))) return null
        if (!(await rawCraft('crafting_table', null))) return null
      }
      if (!(await S.placeItemBlock('crafting_table'))) return null
      table = findTable()
      if (!table) return null
    }
    const p = table.position
    if (p.distanceTo(bot.entity.position) > 3 && !(await S.gotoNear(token, p, 2, 15000))) return null
    return table
  }

  S.craft = async (token, name) => {
    check(token)
    const r = RECIPES[name] || {}
    // the table first: it costs planks itself
    let table = null
    if (!NO_TABLE.has(name) && !S.isPlanks(name)) {
      table = await S.ensureTable(token)
      check(token)
      if (!table) return false
    }
    const sticksMissing = Math.max(0, (r.stick || 0) - S.count('stick'))
    const planksNeeded = (r.planks || 0) + Math.ceil(sticksMissing / 4) * 2
    if (planksNeeded && !(await ensurePlanks(planksNeeded))) return false
    // sticks at the table if we are at one: mineflayer synchronises the table window properly,
    // the 2x2 inventory grid is flaky. One retry.
    for (let i = 0; i < 3 && S.count('stick') < (r.stick || 0); i++) if (!(await rawCraft('stick', table)) && i === 2) return false
    check(token)
    const ok = await rawCraft(name, table) || await rawCraft(name, table)
    if (ok) S.log(`crafted ${name}`)
    return ok
  }
}
