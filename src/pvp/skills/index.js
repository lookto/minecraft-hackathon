// Skill library for the PvP bot. A variant (src/pvp/variants/*.js) decides WHAT to do,
// the skills here know HOW.
//
//   const S = createSkills(bot, { log, event })
//
// Conventions
//   - Every async skill takes a cancel token first: `await S.chopWood(token, { logs: 4 })`.
//     The brain loop (../brain.js) sets token.cancelled when the variant changes its mind; the
//     skill then throws S.Cancelled at its next `S.check(token)`. Never swallow that error.
//   - Every async skill is time-bounded (an `ms` option with a default) and returns a plain
//     result (usually true/false), it does not throw for ordinary failure.
//   - Synchronous helpers (inventory, awareness, world) never block and can be called in tick().
//   - A skill that is not written yet throws S.NotImplemented.
//
// Index (details at the top of each file)
//   inventory.js  items count has bestWeapon equipWeapon equipShield equipArmour equipBest
//                 gear() power() scaffoldCount()
//   nav.js        goto gotoNear gotoXZ travel wander hunt collectDrops unstick
//   world.js      timeOfDay isNight hostilesNear inWater inLava me()
//   awareness.js  players() enemies() nearestEnemy() playersOnline() lastAttacker() ignore()
//   craft.js      craft(name) canCraft(name) ensureTable logsToPlanks placeItemBlock  RECIPES
//   gather.js     dig chopWood mineStone mineIron
//   smelt.js      smelt ensureFurnace
//   food.js       wantsToEat eat huntFood cookFood
//   combat.js     fight (melee wrapper around mineflayer-pvp with options) stopFight
//   escape.js     flee pillarUp digIn wallIn fillBucket placeLiquid
//   plans.js      gearStone gearIron  (the composite gear-up routines)
const { Vec3 } = require('vec3')
const { goals } = require('mineflayer-pathfinder')
const { sleep, withTimeout } = require('../../common')

class Cancelled extends Error {}
class NotImplemented extends Error {
  constructor (what) { super(`not implemented: ${what}`) }
}

function createSkills (bot, { log = console.log, event = () => {} } = {}) {
  const S = {
    bot,
    log,
    event,
    Cancelled,
    NotImplemented,
    Vec3,
    goals,
    sleep,
    withTimeout,
    startedAt: Date.now(), // reset by the brain on "go"
    spawnPoint: null, // where the round started (set by the brain)
    debug: !!process.env.DEBUG,
    newToken: () => ({ cancelled: false }),
    check (token) { if (token && token.cancelled) throw new Cancelled() },
    elapsed: () => (Date.now() - S.startedAt) / 1000,
    // Players may be attacked only from fightAt on (set by run.js when the fight phrase is
    // seen; at "go" when there is no separate fight phrase). null = preparation, no PvP.
    fightAt: null,
    fightAllowed: () => S.fightAt != null,
    sinceFight: () => S.fightAt != null ? (Date.now() - S.fightAt) / 1000 : 0,
    // waits until pred() is true; false on timeout. Polls every 50 ms (one game tick).
    async waitFor (pred, ms, token) {
      const end = Date.now() + ms
      while (Date.now() < end) {
        if (pred()) return true
        await sleep(50)
        S.check(token)
      }
      return pred()
    }
  }
  for (const file of ['inventory', 'world', 'awareness', 'nav', 'craft', 'gather', 'smelt', 'food', 'combat', 'escape', 'plans']) {
    require('./' + file)(S)
  }
  return S
}

module.exports = { createSkills, Cancelled, NotImplemented }
