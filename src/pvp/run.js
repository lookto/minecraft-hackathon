// Runs ONE PvP bot with one variant (tactic).
//
//   node src/pvp/run.js --variant <name> [--params '{"runDistance":250}'] [--name BotName]
//                       [--start now|chat|stdin] [--list]
//
//   --variant  file name in src/pvp/variants/ (default: env PVP_VARIANT, else DEFAULT_VARIANT)
//   --params   JSON, merged over the variant's own `params` (also env PVP_PARAMS). Nested
//              objects are merged one level deep, so '{"fight":{"crits":true}}' keeps the
//              other fight options.
//   --name     user name, max 16 characters (default: env MC_USERNAME, else lookto_behind_u)
//   --start    chat  = stand still until the start phrase appears in chat (default; the real
//                      event). Two phrases, any sender, case ignored, whole words:
//                        "start"  the preparation begins: run, hide, gear up; no player is
//                                 attacked (change with --start-phrase / PVP_START_PHRASE)
//                        "tu es"  fighting is allowed from now on (change with --fight-phrase /
//                                 PVP_FIGHT_PHRASE). Seen before "start" it starts both at once.
//              now   = act as soon as the bot has spawned, fighting allowed at once
//              stdin = wait for a line "go" on stdin (the arena runner starts all bots that way)
// Connection: env MC_HOST, MC_PORT, MC_AUTH, MC_VERSION (see ../common.js). ALLIES=a,b are
// never attacked.
//
// Death is final: when the bot dies after the start it logs its state and the process exits.
// Lines starting with "@@" are JSON events for the arena runner (start, status every 5 s,
// milestone = first time an item is owned, death, end).
const fs = require('fs')
const path = require('path')
const readline = require('readline')
const { pathfinder } = require('mineflayer-pathfinder')
const pvp = require('mineflayer-pvp').plugin
const armorManager = require('mineflayer-armor-manager')
const { createBot, sleep, withTimeout } = require('../common')
const { createSkills } = require('./skills')
const { startBrain } = require('./brain')

const DEFAULT_VARIANT = 'hider' // the competition entry: best full-round score in the league
const START_PHRASE = 'start' // the preparation starts when this appears in chat
const FIGHT_PHRASE = 'tu es' // ... and fighting is allowed once this does
// whole words only: "start" must not fire on "restart" or "started"
const said = (line, phrase) => new RegExp(`(^|[^a-z0-9_])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9_])`).test(line)
const VARIANT_DIR = path.join(__dirname, 'variants')
const MILESTONES = /_(sword|pickaxe|axe|helmet|chestplate|leggings|boots)$|^(shield|furnace|iron_ingot|raw_iron|crafting_table|bucket|water_bucket|lava_bucket)$/

function listVariants () {
  return fs.readdirSync(VARIANT_DIR).filter(f => f.endsWith('.js') && !f.startsWith('_')).map(f => f.slice(0, -3)).sort()
}

function loadVariant (name) {
  if (!listVariants().includes(name)) throw new Error(`unknown variant "${name}". Available: ${listVariants().join(', ')}`)
  return require(path.join(VARIANT_DIR, name + '.js'))
}

function mergeParams (defaults = {}, overrides = {}) {
  const out = { ...defaults }
  for (const [k, v] of Object.entries(overrides)) {
    const isObj = x => x && typeof x === 'object' && !Array.isArray(x)
    out[k] = isObj(v) && isObj(out[k]) ? { ...out[k], ...v } : v
  }
  return out
}

function parseArgs (argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue
    const key = argv[i].slice(2)
    args[key] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true
  }
  return args
}

function main () {
  const args = parseArgs(process.argv.slice(2))
  if (args.list) {
    for (const n of listVariants()) { const v = loadVariant(n); console.log(`${n.padEnd(14)} ${v.description}\n${' '.repeat(15)}params: ${JSON.stringify(v.params || {})}`) }
    return
  }
  const variantName = args.variant || process.env.PVP_VARIANT || DEFAULT_VARIANT
  const variant = loadVariant(variantName)
  const params = mergeParams(variant.params, JSON.parse(args.params || process.env.PVP_PARAMS || '{}'))
  // default: stand still until the start phrase is said in chat; --start now skips the wait
  const startMode = args.start || process.env.PVP_START || 'chat'
  const startPhrase = String(args['start-phrase'] || process.env.PVP_START_PHRASE || START_PHRASE).trim().toLowerCase()
  const fightPhrase = String(args['fight-phrase'] || process.env.PVP_FIGHT_PHRASE || FIGHT_PHRASE).trim().toLowerCase()

  const bot = createBot('lookto_behind_u', { username: args.name, respawn: false })
  bot.loadPlugin(pathfinder)
  bot.loadPlugin(pvp)
  bot.loadPlugin(armorManager)

  let startedAt = 0
  const t = () => startedAt ? ((Date.now() - startedAt) / 1000).toFixed(1).padStart(6) : '   pre'
  const log = (...a) => console.log(`[${t()} ${bot.username || args.name || ''}]`, ...a)
  const event = (type, data = {}) => console.log('@@' + JSON.stringify({ ev: type, t: startedAt ? +((Date.now() - startedAt) / 1000).toFixed(1) : null, ...data }))
  process.on('unhandledRejection', err => log('unhandled:', err?.message || err))
  process.on('uncaughtException', err => log('uncaught:', err?.stack || err))

  const S = createSkills(bot, { log, event })
  const snapshot = () => {
    const p = bot.entity?.position
    return {
      pos: p ? [Math.round(p.x), Math.round(p.y), Math.round(p.z)] : null,
      hp: Math.round(bot.health ?? 0),
      food: bot.food,
      gear: S.gear(),
      inv: Object.fromEntries(Object.entries(S.items().reduce((m, i) => { m[i.name] = (m[i.name] || 0) + i.count; return m }, {}))),
      hits: S.hitsLanded
    }
  }

  let quitting = false
  function finish (reason, code = 0) {
    if (quitting) return
    quitting = true
    try { event('end', { reason, ...snapshot() }) } catch {}
    // common.js exits with 0 as soon as the connection ends; keep our exit code
    process.once('exit', () => { process.exitCode = code })
    try { bot.quit() } catch {}
    setTimeout(() => process.exit(code), 300)
  }
  // "!reset lookto" in chat: drop everything; the supervisor (index.js) starts a fresh bot that
  // waits for the start phrase again. Works before the start, during a round and after a death.
  const supervised = process.env.PVP_SUPERVISED === '1'
  const resetPhrase = String(args['reset-phrase'] || process.env.PVP_RESET_PHRASE || '!reset lookto').trim().toLowerCase()
  bot.on('messagestr', (text, position) => {
    if (position === 'game_info') return
    const line = String(text).toLowerCase()
    if (bot.username && line.startsWith(`<${bot.username.toLowerCase()}>`)) return
    if (!line.includes(resetPhrase)) return
    log(`reset requested: ${String(text).slice(0, 80)}`)
    finish('reset', 75)
  })
  process.on('SIGTERM', () => finish('terminated'))
  process.on('SIGINT', () => finish('interrupted'))

  let last = null // last snapshot while alive: the inventory is gone by the time 'death' fires
  bot.on('death', () => {
    // Dead on arrival (left over from an earlier round on this server): respawn once and wait
    // for the start like everybody else. The arena runner (stdin mode) resets its bots before
    // "go", so there a death before the start never counts. In every other case death is
    // final, also before the start phrase: the bot never respawns to act again.
    // Out of the round and waiting for a reset: a server with immediate respawn puts the idle
    // body back at spawn where it may be killed again and again. That changes nothing.
    if (process.env.PVP_DEAD === '1') return
    if (!startedAt && (startMode === 'stdin' || Date.now() - joinedAt < 5000)) { setTimeout(() => bot.respawn(), 500); return }
    log('died')
    event('death', last || {})
    // give the server's death message a moment to arrive so we can say who did it
    setTimeout(() => {
      log(`death: ${killedBy ? `killed by ${killedBy}` : ''}${deathCause ? ` (${deathCause})` : ' (no death message seen)'}`)
      if (announce) say(killedBy ? `${killedBy} killed me. Remember that name.` : (deathCause ? `I am dead: ${deathCause}.` : 'I am dead.'))
      setTimeout(() => finish('death', supervised ? 76 : 0), announce ? 400 : 0) // supervised: stay out until "!reset"; arena: just end
    }, announce ? 600 : 0)
  })

  // --- chat announcements: kills, our death and who did it, low health -------------------
  // On by default for the real event; the arena (stdin start) keeps its chat clean.
  // --quiet or PVP_QUIET=1 turns them off. Plain chat only, never a command.
  const announce = startMode !== 'stdin' && !args.quiet && process.env.PVP_QUIET !== '1'
  const LOW_HP = 6 // 3 hearts
  let kills = 0
  let killedBy = null
  let deathCause = null
  let lowArmed = true
  let lastSay = 0
  function say (text) {
    if (!text || text.startsWith('/')) return
    lastSay = Date.now()
    try { bot.chat(text.slice(0, 200)) } catch {}
  }
  // vanilla death messages: "<victim> was slain by <killer>", "... whilst trying to escape <killer>", "<victim> drowned"
  bot.on('messagestr', (text, position) => {
    if (!announce || position === 'game_info' || !bot.username) return
    const line = String(text).trim()
    const me = bot.username
    const m = line.match(/^(\w{1,16}) (.+)$/)
    if (!m || line.startsWith('<') || line.startsWith('[')) return
    const [, victim, rest] = m
    const by = (rest.match(/\b(?:by|escape|fighting) (\w{1,16})/) || [])[1] || null
    if (victim === me) {
      killedBy = by
      deathCause = rest.replace(/\.$/, '')
    } else if (by === me && startedAt) {
      kills++
      log(`killed ${victim}`)
      say(`${victim} has fallen to ${me}. ${kills} down.`)
    }
  })
  bot.on('health', () => {
    if (!announce || !startedAt || bot.health <= 0) return
    if (bot.health > 12) lowArmed = true
    if (bot.health <= LOW_HP && lowArmed && Date.now() - lastSay > 3000) {
      lowArmed = false
      say(`Help! I am down to ${Math.ceil(bot.health / 2)} heart${Math.ceil(bot.health / 2) === 1 ? '' : 's'}!`)
    }
  })

  let joinedAt = Date.now()
  bot.once('spawn', async () => {
    joinedAt = Date.now()
    bot.pathfinder.setMovements(S.movements.default)
    bot.pvp.movements = S.movements.default
    if (process.env.PVP_DEAD === '1') {
      // we died in the last round: stay out (no respawn, no actions) until somebody resets us
      log(`out of the round, waiting for "${resetPhrase}" in chat`)
      return
    }
    if (bot.health <= 0) bot.respawn()
    event('spawned', { name: bot.username, variant: variantName, params })

    // Waiting means standing still, with one exception: outside the world border it hurts, so
    // walk back inside (the brain takes over this check after "go")
    let borderWalk = null
    const borderWatch = setInterval(() => {
      if (borderWalk || !bot.entity || bot.health <= 0 || S.insideBorder(bot.entity.position, 1)) return
      const b = S.border()
      log('outside the world border, walking back in')
      const token = S.newToken()
      borderWalk = { token, done: S.travel(token, { x: b.x, z: b.z, ms: 30000, reach: Math.max(4, b.radius - 12) }).catch(() => {}).finally(() => { borderWalk = null }) }
    }, 1000)
    const stopBorderWatch = async () => {
      clearInterval(borderWatch)
      if (borderWalk) { borderWalk.token.cancelled = true; bot.pathfinder.setGoal(null); await borderWalk.done }
    }
    let fightSeen = false
    let prepping = false // start phrase seen
    if (startMode === 'chat') {
      log(`waiting for "${startPhrase}" in chat (preparation), then "${fightPhrase}" (fighting)`)
      // any chat line counts: a player, the server console (/say) or a system announcement
      await new Promise(resolve => {
        const onMessage = (text, position) => {
          if (position === 'game_info') return // action bar
          const line = String(text).toLowerCase()
          if (line.startsWith(`<${bot.username.toLowerCase()}>`)) return // our own chat
          if (!fightSeen && said(line, fightPhrase)) {
            fightSeen = true
            bot.removeListener('messagestr', onMessage)
            if (prepping) { S.fightAt = Date.now(); log(`fight phrase seen, fighting allowed: ${String(text).slice(0, 80)}`); event('fight') } else log(`fight phrase seen before the start phrase, starting with fighting allowed: ${String(text).slice(0, 80)}`)
            resolve()
          } else if (!prepping && said(line, startPhrase)) {
            prepping = true
            log(`start phrase seen, preparation begins: ${String(text).slice(0, 80)}`)
            resolve()
          }
        }
        bot.on('messagestr', onMessage)
      })
    } else if (startMode === 'stdin') {
      await new Promise(resolve => readline.createInterface({ input: process.stdin }).on('line', line => { if (line.trim() === 'go') resolve() }))
    }
    await stopBorderWatch()
    await withTimeout(bot.waitForChunksToLoad(), 8000, 'chunks').catch(() => {})
    startedAt = Date.now()
    S.startedAt = startedAt
    S.spawnPoint = bot.entity.position.clone()
    if (startMode !== 'chat' || fightSeen) S.fightAt = startedAt
    log(`go (${S.fightAllowed() ? 'fighting allowed' : `preparation, no PvP until "${fightPhrase}"`}): variant ${variantName} ${JSON.stringify(params)}`)
    event('start', { name: bot.username, variant: variantName, ...snapshot() })

    const seen = new Set()
    setInterval(() => {
      if (!bot.entity || bot.health <= 0) return
      for (const i of [...S.items(), ...[5, 6, 7, 8, 45].map(s => bot.inventory.slots[s]).filter(Boolean)]) {
        if (MILESTONES.test(i.name) && !seen.has(i.name)) { seen.add(i.name); log(`milestone: ${i.name}`); event('milestone', { item: i.name }) }
      }
      last = snapshot()
    }, 1000)
    // never sink: whenever nothing steers the bot (idle, crafting, digging) and it is in water, float
    let floating = false
    bot.on('physicsTick', () => {
      const sinking = bot.entity.isInWater && !bot.pathfinder.isMoving()
      if (sinking) { bot.setControlState('jump', true); floating = true } else if (floating) { bot.setControlState('jump', false); floating = false }
    })
    const brain = startBrain(bot, S, variant, params, { log, event })
    setInterval(() => { if (bot.entity && bot.health > 0) event('status', { job: brain.ctx.jobName(), ...snapshot(), players: S.players().length }) }, 5000)
  })
}

if (require.main === module || process.env.PVP_MAIN) main()

module.exports = { listVariants, loadVariant, mergeParams, parseArgs, DEFAULT_VARIANT, sleep }
