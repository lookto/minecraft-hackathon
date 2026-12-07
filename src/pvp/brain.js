// The shared loop that drives every variant.
//
// A variant's brain has one function, tick(), called four times a second. It looks at the
// world (through the synchronous skills) and returns an INTENT: a named job.
//
//   return ctx.do.job('gear', token => S.gearStone(token))
//   return ctx.do.fight(enemy.entity, { crits: true })
//
// The loop compares the intent's name with the job that is running:
//   same name      -> nothing happens, the job carries on
//   different name -> the running job is cancelled (its token), the new one starts
//   null/undefined -> the running job carries on; if none is running the bot idles
// When a job ends by itself the next tick() decides again (returning the same intent
// restarts it). So tick() must be cheap, must not await, and should be stable: flip-flopping
// between two intents cancels work every 250 ms. Use ctx.jobAge() / ctx.last() / ctx.state for
// hysteresis.
//
// ctx given to variant.create(bot, S, ctx):
//   ctx.params            the variant's params with command line overrides applied
//   ctx.do.job(name, fn)  intent for any skill: fn(token) -> promise
//   ctx.do.fight(entity, opts)   melee until it is gone (opts override params.fight, see
//                         skills/combat.js); a target we cannot catch is ignored for 20 s
//   ctx.do.flee(entity|pos, { distance, ms })
//   ctx.do.eat()
//   ctx.do.idle()
//   ctx.do.border()       back inside the world border when at or past its edge, or null
//   ctx.do.survive()      the common reflexes (ctx.do.border() first), or null: come up for air, eat when hungry and
//                         nobody is close, step away from a creeper, fight a monster in our
//                         face (one at a time) or, while unarmed, move away from it ('evade')
//   ctx.target(enemies)   whom to fight: the current opponent while close, else the nearest
//   ctx.cornered()        the enemy who is hitting us from close by (or whom we are already
//                         fighting at close range), else null. Check it before anything else.
//   ctx.fighting()        name of the player we are fighting right now, or null
//   ctx.jobName()         name of the running job or null
//   ctx.jobAge()          seconds it has been running
//   ctx.last(name)        { value, error, at (ms), took (ms) } of the last finished job of that name
//   ctx.elapsed()         seconds since "go" (the start of the preparation)
//   ctx.fightAllowed()    players may be attacked (fight phrase seen); before that
//                         ctx.do.fight on a player flees instead and ctx.cornered() is null
//   ctx.sinceFight()      seconds since fighting was allowed, 0 before
//   ctx.state             a plain object for the variant's own notes
//   ctx.log(...)          log line;  ctx.event(type, data) structured line for the arena runner
const { Cancelled } = require('./skills')
const { withTimeout } = require('../common')

const TICK_MS = 250

function startBrain (bot, S, variant, params, { log, event }) {
  let current = null // { name, token, promise, startedAt }
  let busy = false
  let lastLogged = null
  const results = {}
  const notBefore = {} // job name -> ms; throttles jobs that end at once

  const ctx = {
    params,
    log,
    event,
    state: {},
    elapsed: S.elapsed,
    fightAllowed: S.fightAllowed,
    sinceFight: S.sinceFight,
    jobName: () => current?.name || null,
    jobAge: () => current ? (Date.now() - current.startedAt) / 1000 : 0,
    fighting: () => current?.name.startsWith('fight:') ? current.name.slice(6) : null,
    // the enemy to deal with: the one we are already fighting while it stays within `stick`
    // blocks (so two equally near enemies do not make us switch every tick), else the nearest
    // The enemy that forces a fight on us: one within `range` after we took `hits` hits in the
    // last 4 s (running from an attacker of equal speed only means taking hits without giving
    // any), or the one we are already fighting while it stays within 6 blocks. Not during
    // the first `grace` seconds: everybody stands in one spot then, a stray punch is no reason
    // to join the brawl, leaving is better.
    cornered: ({ range = 4.5, hits = 2, grace = 6 } = {}) => {
      if (!S.fightAllowed()) return null // preparation: no PvP, the hider's avoidRange flees instead
      const enemies = S.enemies()
      const current = enemies.find(e => e.name === ctx.fighting() && e.distance < 6)
      if (current) return current
      if (S.sinceFight() < grace || S.hitsTaken(4) < hits) return null
      const attacker = S.lastAttacker()
      return enemies.find(e => e.distance < range && attacker && e.name === attacker.name) || enemies.find(e => e.distance < range) || null
    },
    target: (enemies = S.enemies(), stick = 6) => enemies.find(e => e.name === ctx.fighting() && e.distance < stick) || enemies[0] || null,
    last: name => results[name] || null,
    do: {
      job: (name, run) => ({ name, run }),
      idle: () => ({ name: 'idle', run: () => S.sleep(500) }),
      eat: () => ({ name: 'eat', run: token => S.eat(token) }),
      flee: (from, opts = {}) => ({ name: `flee:${from?.username || from?.name || 'point'}`, run: token => S.flee(token, { from, ...opts }) }),
      // Before the fight phrase a player is never attacked (any variant): move away instead.
      fight: (entity, opts = {}) => entity.type === 'player' && !S.fightAllowed() ? ctx.do.flee(entity, { distance: 40, ms: 15000 }) : ({
        name: `fight:${entity.username || entity.name + '#' + entity.id}`,
        run: async token => {
          const result = await S.fight(token, entity, { ...(params.fight || {}), ...opts })
          if (result === 'gave_up' && entity.username) S.ignore(entity.username, 20)
          return result
        }
      }),
      // outside or at the edge of the world border (it may be shrinking): get well inside
      border: () => {
        if (ctx.jobName() === 'border' || S.insideBorder(bot.entity.position, 3)) return ctx.jobName() === 'border' ? ctx.do.job('border', () => {}) : null
        const b = S.border()
        return ctx.do.job('border', token => S.travel(token, { x: b.x, z: b.z, ms: 30000, reach: Math.max(4, b.radius - 16) }))
      },
      survive: () => {
        const edge = ctx.do.border()
        if (edge) return edge
        if (S.submergedSeconds() > 7 || (ctx.jobName() === 'surface' && S.submergedSeconds() > 0)) return ctx.do.job('surface', token => S.surface(token))
        const creeper = S.hostilesNear(5).find(e => e.name === 'creeper')
        if (creeper) return ctx.do.flee(creeper, { distance: 12, ms: 6000 })
        const enemy = S.nearestEnemy()
        if (S.wantsToEat() && (!enemy || enemy.distance > 12)) return ctx.do.eat()
        const mobs = S.hostilesNear(16).filter(e => e.name !== 'creeper' && e.name !== 'enderman')
        const dist = e => e.position.distanceTo(bot.entity.position)
        // unarmed, a mob is not worth a fight (two of them killed the entry on the real server):
        // get away; the caller may then shelter
        if (!S.me().armed) {
          if (ctx.jobName() === 'evade' && ctx.jobAge() < 6) return ctx.do.job('evade', () => {})
          const near = mobs.find(e => dist(e) < 8)
          return near ? ctx.do.job('evade', token => S.flee(token, { from: near, distance: 24, ms: 8000 })) : null
        }
        // one target until it is dead or gone: switching between two mobs every tick lands no hits
        const cur = (ctx.jobName() || '').match(/^fight:[a-z_]+#(\d+)$/)
        const current = cur && mobs.find(e => String(e.id) === cur[1] && dist(e) < 8)
        const monster = current || mobs.find(e => dist(e) < 5)
        if (monster) return ctx.do.fight(monster, { leash: 12, ms: 20000 })
        // archers do not come to us: charge them, standing still under fire is the worst option
        const archer = mobs.find(e => ['skeleton', 'stray', 'bogged', 'pillager'].includes(e.name) && (S.me().hurtAgo < 5 || dist(e) < 10))
        if (archer) return ctx.do.fight(archer, { leash: 24, ms: 20000 })
        return null
      }
    }
  }

  const brain = variant.create(bot, S, ctx)

  function startJob (intent) {
    const token = S.newToken()
    const job = { name: intent.name, token, startedAt: Date.now() }
    if (intent.name !== lastLogged) log(`-> ${intent.name}`) // repeats (idle, roam legs) are not logged
    lastLogged = intent.name
    job.promise = Promise.resolve()
      .then(() => intent.run(token))
      .then(value => { results[job.name] = { value, at: Date.now(), took: Date.now() - job.startedAt } })
      .catch(err => {
        results[job.name] = { error: err, at: Date.now(), took: Date.now() - job.startedAt }
        if (!(err instanceof Cancelled)) log(`${job.name} failed:`, err?.message || err)
      })
      .finally(() => {
        if (Date.now() - job.startedAt < 400) notBefore[job.name] = Date.now() + 1000
        if (current === job) current = null
      })
    current = job
  }

  async function stopJob () {
    const job = current
    if (!job) return
    job.token.cancelled = true
    bot.pathfinder.setGoal(null)
    try { bot.stopDigging() } catch {}
    S.stopFight()
    await withTimeout(job.promise, 2000, 'stopJob').catch(() => log(`job ${job.name} did not stop in time`))
    if (current === job) current = null
  }

  async function step () {
    if (!bot.entity || bot.health <= 0) return
    const intent = brain.tick()
    if (!intent) return
    if (current && current.name === intent.name) return
    if (notBefore[intent.name] > Date.now()) return
    if (current) await stopJob()
    startJob(intent)
  }

  const timer = setInterval(() => {
    if (busy) return
    busy = true
    step().catch(err => log('tick error:', err?.stack || err)).finally(() => { busy = false })
  }, TICK_MS)

  return { ctx, brain, stop: async () => { clearInterval(timer); await stopJob() } }
}

module.exports = { startBrain }
