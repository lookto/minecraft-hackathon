// Food.
//
//   S.foodCount()                   edible items we hold
//   S.wantsToEat()                  hungry (or hurt and not full) and food at hand
//   S.eat(token)                    eat the best food item
//   S.huntFood(token, { want, range, ms })   kill livestock nearby until we hold `want` food items
//   S.cookFood(token)               smelt raw meat in a furnace (optional, costs ~10 s per item)
const BAD_FOOD = new Set(['spider_eye', 'pufferfish', 'poisonous_potato', 'rotten_flesh', 'chorus_fruit', 'suspicious_stew'])
const LIVESTOCK = new Set(['cow', 'pig', 'sheep', 'chicken', 'rabbit', 'mooshroom'])
const RAW_MEAT = ['beef', 'porkchop', 'mutton', 'chicken', 'rabbit', 'cod', 'salmon']

module.exports = function (S) {
  const { bot, check, sleep, withTimeout } = S
  const foods = () => S.items().filter(i => bot.registry.foodsByName[i.name] && !BAD_FOOD.has(i.name))

  S.foodCount = () => foods().reduce((s, i) => s + i.count, 0)
  S.wantsToEat = () => foods().length > 0 && (bot.food <= 14 || (bot.food < 20 && bot.health < 14))

  S.eat = async (token) => {
    const food = foods().sort((a, b) => bot.registry.foodsByName[b.name].foodPoints - bot.registry.foodsByName[a.name].foodPoints)[0]
    if (!food) return false
    await bot.equip(food, 'hand')
    check(token)
    try { await withTimeout(bot.consume(), 4000, 'eat'); return true } catch { return false }
  }

  S.huntFood = async (token, { want = 6, range = 32, ms = 45000 } = {}) => {
    const end = Date.now() + ms
    while (S.foodCount() < want && Date.now() < end) {
      check(token)
      const me = bot.entity.position
      const animal = bot.nearestEntity(e => LIVESTOCK.has(e.name) && e.position.distanceTo(me) < range)
      if (!animal) return false
      await S.equipWeapon()
      bot.pvp.attack(animal)
      try {
        for (let i = 0; i < 60 && animal.isValid && bot.pvp.target; i++) { await sleep(250); check(token) }
      } finally {
        if (bot.pvp.target) bot.pvp.forceStop()
      }
      await S.collectDrops(token, 8)
    }
    return S.foodCount() >= want
  }

  S.cookFood = async (token) => {
    let cooked = 0
    for (const raw of RAW_MEAT) if (S.count(raw) > 0) cooked += await S.smelt(token, { input: raw })
    return cooked
  }
}
