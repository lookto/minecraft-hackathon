// Melee: a wrapper around mineflayer-pvp (which follows the target and times the hits to the
// weapon cooldown) with switchable extras.
//
//   const result = await S.fight(token, entity, options)
//
// runs until the target is gone, too far, or the time is up, and returns
//   'gone'     target entity disappeared (dead, or out of sight)
//   'lost'     further away than `leash`
//   'gave_up'  no hit landed for `giveUpMs` (the target runs as fast as we do); the caller may
//              want S.ignore(name, seconds)
//   'timeout'  `ms` over
//
// Options (S.FIGHT_DEFAULTS), every one can be a variant parameter:
//   crits        false  jump so that the hit lands while falling (+50% damage). Only attempted
//                       with weapons whose cooldown is long enough (swords, axes).
//   strafe       false  circle left/right while in reach
//   shield       true   put a shield in the off-hand if we own one and keep it RAISED all the
//                       time: the server accepts sword hits at full damage while blocking
//                       (measured on 26.1), and a raised shield stops every melee hit from the
//                       front. 'dance' = mineflayer-pvp's own handling (lower 100 ms before a
//                       hit, raise 150 ms after), which leaves the shield down most of the time
//                       and was no better than no shield in duels. false = do not use one.
//   axeVsShield  true   hold an axe instead of the sword while the target carries a shield
//                       (an axe hit disables a raised shield for 5 s)
//   reach        3.5    attack when closer than this (distance between feet positions).
//                       Measured on 26.1 vanilla: hits still land at 5.5 blocks, not at 6.5
//                       (the server allows the 3 block reach plus a 3 block tolerance). Other
//                       servers or anti-cheat plugins may be stricter.
//   followRange  2      how close to walk up
//   timing       [0, 2] random extra ticks after the weapon cooldown before the next hit
//                       (negative = hit early with less damage; mineflayer-pvp default is [-2, 2])
//   leash        200    give up when the target is further away
//   giveUpMs     0      0 = chase forever
//   ms           120000
//
//   S.stopFight()   stop immediately (also done automatically when fight() ends)
//   S.hitsLanded    counter of attacks we made (for logs)
const { MaxDamageOffset } = require('mineflayer-pvp/lib/TimingSolver')

const FIGHT_DEFAULTS = {
  crits: false, strafe: false, shield: true, axeVsShield: true, reach: 3.5, followRange: 2, timing: [0, 2], leash: 200, giveUpMs: 0, ms: 120000
}

module.exports = function (S) {
  const { bot, sleep, check } = S
  S.FIGHT_DEFAULTS = FIGHT_DEFAULTS
  S.hitsLanded = 0
  bot.on('attackedTarget', () => { S.hitsLanded++ })

  S.stopFight = () => {
    if (bot.pvp.target) bot.pvp.forceStop()
    bot.clearControlStates()
    try { bot.deactivateItem() } catch {}
  }

  S.fight = async (token, target, options = {}) => {
    const o = { ...FIGHT_DEFAULTS, ...options }
    check(token)
    const targetHasShield = () => target.equipment?.[1]?.name === 'shield'
    const weaponOpts = () => ({ axe: o.axeVsShield && targetHasShield() })
    await S.equipArmour()
    const shielded = o.shield ? await S.equipShield() : false
    await S.equipWeapon(weaponOpts())
    check(token)

    bot.pvp.attackRange = o.reach
    bot.pvp.followRange = o.followRange
    bot.pvp.meleeAttackRate = new MaxDamageOffset(o.timing[0], o.timing[1])
    const critLead = shielded ? 6 : 8 // ticks before the hit at which to jump, so that we are falling when it lands
    let ticks = 0
    let lastHit = Date.now()
    const hold = shielded && o.shield !== 'dance'
    const pluginHasShield = bot.pvp.hasShield
    if (hold) bot.pvp.hasShield = () => false // stops mineflayer-pvp from lowering it around every hit
    let raisedAt = 0
    const raise = () => { raisedAt = Date.now(); bot.activateItem(true) }
    const onHurt = () => { if (hold && Date.now() - raisedAt > 1000) raise() } // hit although blocking: the block was lost (axe, item switch)
    bot.on('health', onHurt)
    const onHit = () => { lastHit = Date.now() }
    const onTick = () => {
      ticks++
      if (!target.isValid || !bot.pvp.target) return
      const dist = target.position.distanceTo(bot.entity.position)
      const close = dist <= o.reach + 0.5
      if (o.crits && close && bot.entity.onGround && bot.pvp.timeToNextAttack === critLead) {
        bot.setControlState('jump', true)
        setTimeout(() => bot.setControlState('jump', false), 120)
      }
      if (o.strafe) {
        const left = close && Math.floor(ticks / 14) % 2 === 0
        bot.setControlState('left', left)
        bot.setControlState('right', close && !left)
      }
      if (hold) {
        if (dist < 10 && (!bot.usingHeldItem || Date.now() - raisedAt > 6000)) raise()
      } else if (shielded && dist < 8 && bot.pvp.timeToNextAttack > 4 && ticks % 10 === 0 && !bot.usingHeldItem) bot.activateItem(true)
    }
    bot.on('physicsTick', onTick)
    bot.on('attackedTarget', onHit)
    try {
      bot.pvp.attack(target)
      const end = Date.now() + o.ms
      let lastWeaponCheck = 0
      while (Date.now() < end) {
        await sleep(100)
        check(token)
        if (!target.isValid) return 'gone'
        if (target.position.distanceTo(bot.entity.position) > o.leash) return 'lost'
        if (o.giveUpMs && Date.now() - lastHit > o.giveUpMs) return 'gave_up'
        if (!bot.pvp.target) bot.pvp.attack(target) // mineflayer-pvp dropped it (e.g. path reset)
        if (Date.now() - lastWeaponCheck > 2000) { lastWeaponCheck = Date.now(); await S.equipWeapon(weaponOpts()) }
      }
      return 'timeout'
    } finally {
      bot.removeListener('physicsTick', onTick)
      bot.removeListener('attackedTarget', onHit)
      bot.removeListener('health', onHurt)
      bot.pvp.hasShield = pluginHasShield
      S.stopFight()
    }
  }
}
