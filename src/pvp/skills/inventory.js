// Inventory and equipment helpers (all synchronous except the equip* functions).
//
//   S.items()                 inventory items (without armour slots / off-hand)
//   S.count(pred|name)        number of items whose name matches
//   S.has(name)
//   S.isLog(n) S.isPlanks(n)  name predicates
//   S.plankUnits()            planks + 4 x logs
//   S.bestWeapon({ axe })     best melee item by DPS (axe: true = prefer axes, for shield users)
//   S.equipWeapon({ axe })    hold it
//   S.equipShield()           shield into the off-hand (true if one is there afterwards)
//   S.equipArmour()           put on the best armour (mineflayer-armor-manager)
//   S.equipBest()             all three
//   S.gear()                  { weapon, shield, armour: [names], armourPoints, tools: [...] } of ourselves
//   S.power(gear, health)     rough fighting strength (DPS x effective hit points), see awareness.js
//   S.scaffoldCount()         blocks we could place (dirt, cobblestone, planks ...)
//   S.scaffoldItem()
const WEAPON_DAMAGE = {
  wooden_sword: 4, golden_sword: 4, stone_sword: 5, copper_sword: 5, iron_sword: 6, diamond_sword: 7, netherite_sword: 8,
  wooden_axe: 7, golden_axe: 7, stone_axe: 9, copper_axe: 9, iron_axe: 9, diamond_axe: 9, netherite_axe: 10
}
const AXE_SPEED = { wooden_axe: 0.8, stone_axe: 0.8, copper_axe: 0.8, iron_axe: 0.9, golden_axe: 1, diamond_axe: 1, netherite_axe: 1 }
const ARMOUR_POINTS = {
  leather: [1, 3, 2, 1], chainmail: [2, 5, 4, 1], copper: [2, 4, 3, 1], iron: [2, 6, 5, 2], golden: [2, 5, 3, 1], diamond: [3, 8, 6, 3], netherite: [3, 8, 6, 3]
}
const ARMOUR_PIECES = ['helmet', 'chestplate', 'leggings', 'boots']
const SCAFFOLD = n => n === 'dirt' || n === 'cobblestone' || n === 'cobbled_deepslate' || n === 'netherrack' || n === 'stone' ||
  n === 'andesite' || n === 'diorite' || n === 'granite' || n === 'tuff' || n.endsWith('_planks')

const weaponDps = name => {
  if (!WEAPON_DAMAGE[name]) return 2 // fist: 1 damage, limited to 2 hits/s by invulnerability frames
  return WEAPON_DAMAGE[name] * (AXE_SPEED[name] || 1.6)
}
function armourPoints (name) {
  if (!name) return 0
  if (name === 'turtle_helmet') return 2
  const i = name.lastIndexOf('_')
  const row = ARMOUR_POINTS[name.slice(0, i)]
  const piece = ARMOUR_PIECES.indexOf(name.slice(i + 1))
  return row && piece >= 0 ? row[piece] : 0
}

module.exports = function (S) {
  const { bot } = S

  S.WEAPON_DAMAGE = WEAPON_DAMAGE
  S.weaponDps = weaponDps
  S.armourPoints = armourPoints
  S.items = () => bot.inventory.items()
  const pred = p => typeof p === 'string' ? n => n === p : p
  S.count = p => S.items().filter(i => pred(p)(i.name)).reduce((s, i) => s + i.count, 0)
  S.has = name => S.items().some(i => i.name === name)
  S.isLog = n => (n.endsWith('_log') || n.endsWith('_stem')) && !n.startsWith('stripped')
  S.isPlanks = n => n.endsWith('_planks')
  S.plankUnits = () => S.count(S.isPlanks) + 4 * S.count(S.isLog)
  S.offhand = () => bot.inventory.slots[45] || null
  S.hasShield = () => S.offhand()?.name === 'shield' || S.has('shield')

  S.bestWeapon = ({ axe = false } = {}) => {
    const score = i => (axe && i.name.endsWith('_axe') ? 100 : 0) + weaponDps(i.name)
    return S.items().filter(i => WEAPON_DAMAGE[i.name]).sort((a, b) => score(b) - score(a))[0] || null
  }

  S.equipWeapon = async (opts) => {
    const weapon = S.bestWeapon(opts)
    if (weapon && bot.heldItem?.name !== weapon.name) await bot.equip(weapon, 'hand').catch(() => {})
    return weapon
  }

  S.equipShield = async () => {
    if (S.offhand()?.name === 'shield') return true
    const shield = S.items().find(i => i.name === 'shield')
    if (!shield) return false
    await bot.equip(shield, 'off-hand').catch(() => {})
    return S.offhand()?.name === 'shield'
  }

  S.equipArmour = async () => {
    try { await S.withTimeout(Promise.resolve(bot.armorManager.equipAll()), 3000, 'armour') } catch {}
  }

  S.equipBest = async (opts) => {
    await S.equipArmour()
    await S.equipShield()
    await S.equipWeapon(opts)
  }

  S.gear = () => {
    const slots = bot.inventory.slots
    const armour = [5, 6, 7, 8].map(i => slots[i]?.name).filter(Boolean)
    return {
      weapon: S.bestWeapon()?.name || null,
      shield: S.hasShield(),
      armour,
      armourPoints: armour.reduce((s, n) => s + armourPoints(n), 0),
      tools: S.items().filter(i => /_(pickaxe|axe|shovel)$/.test(i.name)).map(i => i.name)
    }
  }

  // Rough strength of a fighter: damage per second x effective hit points. Only meant for
  // comparing two players ("am I better equipped?"), not as an exact model.
  S.power = (gear, health = 20) => {
    const reduction = Math.min(0.8, (gear.armourPoints || 0) * 0.04)
    const hp = Math.max(1, health) / (1 - reduction) * (gear.shield ? 1.5 : 1)
    return weaponDps(gear.weapon) * hp
  }
  S.myPower = () => S.power(S.gear(), bot.health)

  S.scaffoldItem = () => S.items().find(i => SCAFFOLD(i.name)) || null
  S.scaffoldCount = () => S.count(SCAFFOLD)
}
