// Arena runner and tournament: lets variants fight each other on the local arena servers and
// keeps a league table.
//
//   node src/pvp/arena.js --entries runner,hider,'tank=iron_shield:{"ingots":8}' --rounds 12
//        [--fillers fists,sword_rush] [--bots-per-round 6] [--candidates-per-round 4]
//        [--arenas 1,2,3,4,5,6] [--cap-minutes 12] [--tag gen1] [--time 1000] [--quiet]
//
//   --entries   the candidates. Each is  [label=]variant[:{json params}]  (label defaults to
//               the variant name, plus the params if given). The same variant with different
//               params is a different league entry.
//   --fillers   baseline bots that fill every round up to --bots-per-round, imitating the
//               crowd of strangers at the real event (default fists,sword_rush; "none" = only
//               candidates). They are league entries too.
//   --candidates-per-round   how many candidates per round (default: bots-per-round minus 2,
//               at most all of them). Rounds are drawn so that every candidate plays equally
//               often and meets every other equally often.
//   --rounds    number of rounds in this run; they run in parallel, one per arena
//   --cap-minutes  a round ends after this long; the survivors share the remaining places
//               (recorded as a draw). The real event has no cap.
//   --tag       name of this run (generation) in the league files (default: date and time)
//   --kit       items given to every bot at the start, e.g. stone_sword,shield,cooked_beef*8.
//               For duels that test fight options without the gear-up lottery:
//                 --entries 'crit=fists:{"fight":{"crits":true}}',plain=fists --fillers none
//                 --bots-per-round 2 --kit stone_sword --cap-minutes 2
//   --spawn-spacing  bots start on a grid with this many blocks between neighbours (default 1:
//               all within 4 blocks of one point; 8 puts duellists 11+ blocks apart)
//   --biomes    where rounds are placed, rotating (default forest,plains,birch_forest,taiga,
//               forest,savanna,flower_forest,plains). "--biomes plains,savanna --time 12500" is
//               the hard scenario seen on the real server: few trees and the round starts at dusk.
//   --time      time of day at the start in ticks (1000 = morning; 11500 = half a minute
//               before dusk, to test nights)
//
// Arena N = docker container arenaN on localhost:2557N, controlled through rcon. One round:
//   1. the bot processes start (node src/pvp/run.js --start stdin) and join
//   2. a fresh place far from every earlier round is chosen (land, a rotating biome), its
//      chunks are loaded, all bots are teleported onto the ground within a few blocks of it
//   3. state is reset: survival, empty inventory, full health/food, no effects, time, weather,
//      dropped items removed, spawn point set
//   4. "go" to all bots at the same instant
//   5. the server log is watched for deaths; a dead bot's process exits (death is final)
//   6. the round ends when one bot is left, or at the cap
// Results: results/pvp/rounds.jsonl (one line per round, appended), league.md / league.json
// (rebuilt from all rounds, see league.js), and per round results/pvp/rounds/<id>/ with each
// bot's full log and the server log.
// Do not run two arena.js processes on the same arena at the same time.
const fs = require('fs')
const path = require('path')
const { spawn, execFile } = require('child_process')
const { sleep } = require('../common')
const { loadVariant, parseArgs } = require('./run')
const { writeLeague, renderLeague, buildLeague, RESULTS, ROUNDS_FILE } = require('./league')

const STATE_FILE = path.join(RESULTS, 'arena-state.json')
const BIOMES = ['forest', 'plains', 'birch_forest', 'taiga', 'forest', 'savanna', 'flower_forest', 'plains']
const SPACING = 1100 // rounds on one arena are at least about this far apart
const HANG_MS = 45000 // a bot without a status line for this long is killed and counted as hung

// ---------------------------------------------------------------------------------------
// rcon and server log
// ---------------------------------------------------------------------------------------

function rcon (arena, command) {
  return new Promise((resolve, reject) => {
    execFile('docker', ['exec', `arena${arena}`, 'rcon-cli', command], { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`rcon arena${arena} "${command}": ${stderr || err.message}`))
      else resolve(stdout.trim())
    })
  })
}

function followServerLog (arena, onLine) {
  const proc = spawn('docker', ['logs', '-f', '--since', '1s', `arena${arena}`], { stdio: ['ignore', 'pipe', 'pipe'] })
  let buf = ''
  const feed = chunk => {
    buf += chunk
    let i
    while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1) }
  }
  proc.stdout.on('data', feed)
  proc.stderr.on('data', feed)
  return () => proc.kill()
}

const NOT_DEATH = /^(joined the game|left the game|lost connection|has made the advancement|has completed the challenge|has reached the goal|moved too quickly|moved wrongly|was kicked|issued server command|logged in)/

// "Bob was slain by Zombie" -> { victim, cause: 'mob:Zombie' }; null if the line is no death.
function parseDeath (line, names) {
  const m = line.match(/\[Server thread\/INFO\]: (\S+) (.*)$/)
  if (!m || !names.includes(m[1]) || NOT_DEATH.test(m[2])) return null
  const [, victim, rest] = m
  const killer = names.find(n => n !== victim && new RegExp(`\\b${n}\\b`).test(rest))
  let cause
  if (killer) cause = `player:${killer}`
  else if (/ by (?:an? |the )?([A-Z][A-Za-z ]*?)(?: using .*)?$/.test(rest)) cause = 'mob:' + rest.match(/ by (?:an? |the )?([A-Z][A-Za-z ]*?)(?: using .*)?$/)[1]
  else if (/escape (?:an? |the )?([A-Z][A-Za-z ]*)$/.test(rest)) cause = 'mob:' + rest.match(/escape (?:an? |the )?([A-Z][A-Za-z ]*)$/)[1]
  else if (/fell|hit the ground|fall/.test(rest)) cause = 'fall'
  else if (/lava/.test(rest)) cause = 'lava'
  else if (/burn|flames|fire/.test(rest)) cause = 'fire'
  else if (/drown/.test(rest)) cause = 'drowned'
  else if (/starv/.test(rest)) cause = 'starved'
  else if (/suffocat|squished|squashed/.test(rest)) cause = 'suffocated'
  else if (/blew up|blown up/.test(rest)) cause = 'explosion'
  else cause = 'other:' + rest.slice(0, 40)
  return { victim, killer: killer || null, cause, text: `${victim} ${rest}` }
}

// ---------------------------------------------------------------------------------------
// entries and lineups
// ---------------------------------------------------------------------------------------

// "a,b:{"x":1,"y":2},name=c:{...}" -> [{ label, variant, params }]
function parseEntries (text) {
  const parts = []
  let depth = 0; let cur = ''
  for (const ch of text) {
    if (ch === '{' || ch === '[') depth++
    if (ch === '}' || ch === ']') depth--
    if (ch === ',' && depth === 0) { parts.push(cur); cur = '' } else cur += ch
  }
  if (cur.trim()) parts.push(cur)
  return parts.map(raw => {
    let spec = raw.trim(); let label = null
    const eq = spec.match(/^([\w.-]+)=(.*)$/)
    if (eq) { label = eq[1]; spec = eq[2] }
    const colon = spec.indexOf(':')
    const variant = colon < 0 ? spec : spec.slice(0, colon)
    const params = colon < 0 ? {} : JSON.parse(spec.slice(colon + 1))
    loadVariant(variant) // throws for an unknown name
    if (!label) label = colon < 0 ? variant : variant + JSON.stringify(params).replace(/"/g, '')
    return { label, variant, params }
  })
}

// Balanced draw: everybody plays equally often and meets everybody else equally often.
function makeLineups (candidates, fillers, rounds, botsPerRound, perRound) {
  const k = Math.min(candidates.length, perRound, botsPerRound)
  const played = new Map(candidates.map(c => [c.label, 0]))
  const met = new Map()
  const pair = (a, b) => [a.label, b.label].sort().join('|')
  const lineups = []
  for (let r = 0; r < rounds; r++) {
    const chosen = []
    while (chosen.length < k) {
      const rest = candidates.filter(c => !chosen.includes(c))
      const cost = c => played.get(c.label) * 100 + chosen.reduce((s, o) => s + (met.get(pair(c, o)) || 0), 0) + Math.random()
      chosen.push(rest.sort((a, b) => cost(a) - cost(b))[0])
    }
    for (const c of chosen) played.set(c.label, played.get(c.label) + 1)
    for (const a of chosen) for (const b of chosen) if (a.label < b.label) met.set(pair(a, b), (met.get(pair(a, b)) || 0) + 1)
    const lineup = [...chosen]
    for (let i = 0; lineup.length < botsPerRound && fillers.length; i++) lineup.push(fillers[(i + r) % fillers.length])
    lineups.push(lineup)
  }
  return lineups
}

// ---------------------------------------------------------------------------------------
// one round
// ---------------------------------------------------------------------------------------

function loadState () { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) } catch { return {} } }
function saveState (state) { fs.mkdirSync(RESULTS, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(state)) }

// A fresh spot: next point of a spiral, moved to the nearest biome of a rotating list (so it is
// land with the usual resources), not within SPACING of any earlier round on this arena.
async function pickLocation (arena, biomes = BIOMES) {
  const state = loadState()
  const a = (state[`arena${arena}`] ||= { next: 0, used: [] })
  for (let attempt = 0; attempt < 12; attempt++) {
    const k = a.next++
    const r = SPACING * Math.sqrt(k + 1)
    const x0 = Math.round(Math.cos(k * 2.4) * r); const z0 = Math.round(Math.sin(k * 2.4) * r)
    const biome = biomes[k % biomes.length]
    const out = await rcon(arena, `execute positioned ${x0} 0 ${z0} run locate biome minecraft:${biome}`)
    const m = out.match(/\[(-?\d+), [~\d-]+, (-?\d+)\]/)
    if (!m) continue
    const x = Number(m[1]); const z = Number(m[2])
    if (a.used.some(([ux, uz]) => Math.hypot(ux - x, uz - z) < SPACING * 0.8)) continue
    a.used.push([x, z])
    saveState({ ...loadState(), [`arena${arena}`]: a })
    return { x, z, biome }
  }
  throw new Error(`arena${arena}: found no fresh location`)
}

const GROUND = 'positioned over motion_blocking_no_leaves if block ~ ~-1 ~ #minecraft:valid_spawn if block ~ ~1 ~ #minecraft:air if block ~ ~2 ~ #minecraft:air'

// Teleports every bot onto solid natural ground (not a tree top, not water) within a few
// blocks of one point near x,z. `locate biome` often points at a river or a lake, so the
// surroundings are probed for a piece of land first. Returns { name: [x, y, z] } or null.
async function placeBots (arena, names, x, z, spacing = 1) {
  await rcon(arena, `forceload add ${x - 56} ${z - 56} ${x + 56} ${z + 56}`)
  for (let i = 0; i < 60; i++) {
    if ((await rcon(arena, `execute if loaded ${x + 56} 0 ${z + 56}`)).includes('passed')) break
    await sleep(500)
  }
  const centres = []
  for (let dx = -48; dx <= 48; dx += 8) for (let dz = -48; dz <= 48; dz += 8) centres.push([x + dx, z + dz])
  centres.sort((p, q) => Math.hypot(p[0] - x, p[1] - z) - Math.hypot(q[0] - x, q[1] - z))
  const cells = []
  for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) if ((dx + dz) % 2 === 0) cells.push([dx * spacing, dz * spacing]) // checkerboard: never two bots in one block
  cells.sort((p, q) => Math.hypot(...p) - Math.hypot(...q))
  for (const [cx, cz] of centres) {
    if (!(await rcon(arena, `execute in minecraft:overworld positioned ${cx} 0 ${cz} ${GROUND}`)).includes('passed')) continue
    const positions = {}
    let ci = 0
    for (const name of names) {
      while (!positions[name] && ci < cells.length) {
        const [dx, dz] = cells[ci++]
        const out = await rcon(arena, `execute in minecraft:overworld positioned ${cx + dx} 0 ${cz + dz} ${GROUND} run tp ${name} ~ ~ ~`)
        const m = out.match(/Teleported \S+ to (-?[\d.]+), (-?[\d.]+), (-?[\d.]+)/)
        if (m) positions[name] = [Number(m[1]), Number(m[2]), Number(m[3])]
      }
    }
    if (names.every(n => positions[n])) return positions
  }
  return null
}

async function runRound ({ arena, lineup, capMs, tag, time, seq, quiet, kit = [], spacing = 1, biomes }) {
  const id = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}-a${arena}-${seq}`
  const dir = path.join(RESULTS, 'rounds', id)
  fs.mkdirSync(dir, { recursive: true })
  const say = (...a) => { if (!quiet) console.log(`[${id}]`, ...a) }
  const serverLog = fs.createWriteStream(path.join(dir, 'server.log'))

  // names: variant (shortened) + position in the lineup, unique and <= 16 characters
  const bots = lineup.map((entry, i) => ({
    entry: entry.label, variant: entry.variant, params: entry.params, name: `${entry.variant.slice(0, 13)}_${i + 1}`,
    spawned: false, exited: false, out: null, milestones: {}, last: null, lastSeen: Date.now(), kills: 0, endReason: null, hunt: null, contact: null, killList: []
  }))
  const names = bots.map(b => b.name)
  const byName = Object.fromEntries(bots.map(b => [b.name, b]))
  let t0 = 0
  const now = () => +((Date.now() - t0) / 1000).toFixed(1)
  const eliminate = (bot, cause, killer = null) => {
    if (bot.out) return
    bot.out = { t: now(), cause, killer }
    if (killer && byName[killer]) {
      const k = byName[killer]
      k.kills++
      k.killList.push({ t: bot.out.t, victim: bot.name, victimEntry: bot.entry, killerGear: k.last?.gear || null, killerHp: k.last?.hp ?? null, victimGear: bot.last?.gear || null })
    }
    say(`${String(Math.round(bot.out.t)).padStart(4)}s  ${bot.name} out: ${cause}`)
  }

  const stopLog = followServerLog(arena, line => {
    serverLog.write(line + '\n')
    const lost = line.match(/\]: (\S+) lost connection: (.*)$/)
    if (lost && byName[lost[1]]) byName[lost[1]].endReason ||= lost[2]
    if (!t0) return
    const death = parseDeath(line, names)
    if (death) eliminate(byName[death.victim], death.cause, death.killer)
  })

  // 1. start the processes
  for (const bot of bots) {
    const log = fs.createWriteStream(path.join(dir, `${bot.name}.log`))
    const proc = spawn(process.execPath, [path.join(__dirname, 'run.js'), '--variant', bot.variant, '--params', JSON.stringify(bot.params), '--name', bot.name, '--start', 'stdin'], {
      env: { ...process.env, MC_HOST: 'localhost', MC_PORT: String(25570 + arena), MC_USERNAME: bot.name },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    bot.proc = proc
    children.add(proc)
    proc.on('exit', () => children.delete(proc))
    let buf = ''
    const feed = chunk => {
      log.write(chunk)
      buf += chunk
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1)
        if (!line.startsWith('@@')) continue
        let ev; try { ev = JSON.parse(line.slice(2)) } catch { continue }
        bot.lastSeen = Date.now()
        if (ev.ev === 'spawned') bot.spawned = true
        if (ev.ev === 'milestone' && !(ev.item in bot.milestones)) bot.milestones[ev.item] = ev.t
        if (ev.ev === 'status' || ev.ev === 'start' || (ev.ev === 'death' && ev.gear)) bot.last = ev
        if (ev.ev === 'end') bot.endReason ||= ev.reason
        if (ev.ev === 'hunt' && !bot.hunt) bot.hunt = { t: ev.t, trigger: ev.trigger, others: ev.others }
        if (ev.ev === 'contact' && !bot.contact) bot.contact = { t: ev.t, enemy: ev.enemy }
      }
    }
    proc.stdout.on('data', feed)
    proc.stderr.on('data', chunk => log.write(chunk))
    proc.stdin.on('error', () => {})
    proc.on('exit', code => { bot.exited = true; bot.exitCode = code; bot.exitedAt = Date.now(); log.end() })
  }
  const killAll = () => { for (const b of bots) if (!b.exited) b.proc.kill('SIGTERM') }

  let result
  try {
    for (let i = 0; i < 120 && !bots.every(b => b.spawned || b.exited); i++) await sleep(250)
    if (bots.some(b => !b.spawned || b.exited)) throw new Error('bots failed to join: ' + bots.filter(b => !b.spawned || b.exited).map(b => b.name).join(', '))
    await sleep(1000)

    // 2. place them. Other players (a human watching) must not be touched: everything below
    //    selects the bots by tag, never @a.
    await rcon(arena, 'tag @a[tag=arenabot] remove arenabot')
    for (const n of names) await rcon(arena, `tag ${n} add arenabot`)
    let loc, positions
    for (let attempt = 0; attempt < 6 && !positions; attempt++) {
      loc = await pickLocation(arena, biomes)
      positions = await placeBots(arena, names, loc.x, loc.z, spacing)
      if (!positions) await rcon(arena, 'forceload remove all')
    }
    if (!positions) throw new Error('no usable spawn location found')
    const centre = positions[names[0]]

    // 3. reset
    for (const c of [
      'gamemode survival @a[tag=arenabot]', 'clear @a[tag=arenabot]', 'effect clear @a[tag=arenabot]', 'xp set @a[tag=arenabot] 0 levels', 'xp set @a[tag=arenabot] 0 points',
      'effect give @a[tag=arenabot] minecraft:instant_health 1 20 true', 'effect give @a[tag=arenabot] minecraft:saturation 2 20 true',
      'difficulty normal', `time set ${time}`, 'gamerule advance_time true', 'weather clear', 'kill @e[type=item]',
      'execute as @a[tag=arenabot] at @s run spawnpoint @s ~ ~ ~',
      'scoreboard objectives add dmg minecraft.custom:minecraft.damage_dealt', 'scoreboard objectives add taken minecraft.custom:minecraft.damage_taken',
      ...names.map(n => `scoreboard players reset ${n}`)
    ]) await rcon(arena, c).catch(() => {})
    await sleep(2500)
    await rcon(arena, 'effect clear @a[tag=arenabot]')
    await rcon(arena, 'clear @a[tag=arenabot]')
    for (const item of kit) { const [name, n] = item.split('*'); await rcon(arena, `give @a[tag=arenabot] ${name} ${n || 1}`) }
    if (kit.length) await sleep(500)

    // 4. go
    t0 = Date.now()
    for (const b of bots) { b.lastSeen = t0; b.proc.stdin.write('go\n') }
    say(`go: ${loc.biome} at ${loc.x},${loc.z}: ${bots.map(b => b.entry).join(', ')}`)

    // 5. watch
    const alive = () => bots.filter(b => !b.out)
    let capped = false
    while (true) {
      await sleep(500)
      for (const b of alive()) {
        if (b.exited && Date.now() - b.exitedAt > 3000) {
          // the process is gone but the server reported no death
          const why = b.endReason || ''
          eliminate(b, why === 'death' ? 'death:unknown' : /kick|flying|timed out|Timed out/i.test(why) ? 'kicked' : b.exitCode ? 'crash' : 'disconnect')
        } else if (!b.exited && Date.now() - b.lastSeen > HANG_MS) {
          eliminate(b, 'hang')
          b.proc.kill('SIGKILL')
        }
      }
      for (const b of bots) if (b.out && !b.exited && now() - b.out.t > 4) b.proc.kill('SIGTERM')
      if (alive().length <= 1) { await sleep(1500); break }
      if (Date.now() - t0 > capMs) { capped = true; break }
    }
    const durationS = now()

    // 6. results
    const survivors = alive()
    const outOrder = bots.filter(b => b.out).sort((a, b) => b.out.t - a.out.t) // last out first
    const shared = (1 + survivors.length) / 2
    for (const b of survivors) b.place = shared
    outOrder.forEach((b, i) => { b.place = survivors.length + i + 1 })
    const score = async (name, objective) => {
      const m = (await rcon(arena, `scoreboard players get ${name} ${objective}`).catch(() => '')).match(/ has (\d+) /)
      return m ? Number(m[1]) / 10 : 0
    }
    for (const b of bots) { b.damageDealt = await score(b.name, 'dmg'); b.damageTaken = await score(b.name, 'taken') }
    result = {
      id, tag, arena, startedAt: new Date(t0).toISOString(), durationS, capped, capS: capMs / 1000, timeOfDay: time, kit, location: loc, spawn: centre,
      bots: bots.map(b => ({
        name: b.name, entry: b.entry, variant: b.variant, params: b.params,
        place: b.place, alive: !b.out, survivedS: b.out ? b.out.t : durationS,
        cause: b.out?.cause || null, killer: b.out?.killer || null, killerEntry: b.out?.killer ? byName[b.out.killer].entry : null,
        kills: b.kills, killList: b.killList, hunt: b.hunt, contact: b.contact, damageDealt: b.damageDealt, damageTaken: b.damageTaken,
        milestones: b.milestones, gear: b.last?.gear || null, inventory: b.last?.inv || null, lastJob: b.last?.job || null, lastPos: b.last?.pos || null, hp: b.last?.hp ?? null
      }))
    }
    fs.appendFileSync(ROUNDS_FILE, JSON.stringify(result) + '\n')
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 1))
    const order = [...result.bots].sort((a, b) => a.place - b.place).map(b => `${b.place}. ${b.entry}${b.alive ? '' : ` (${b.cause}, ${Math.round(b.survivedS)}s)`}`)
    console.log(`[${id}] ${capped ? 'CAP' : 'done'} after ${Math.round(durationS)}s: ${order.join(' | ')}`)
  } finally {
    killAll()
    for (let i = 0; i < 20 && !bots.every(b => b.exited); i++) await sleep(250)
    for (const b of bots) if (!b.exited) b.proc.kill('SIGKILL')
    await rcon(arena, 'forceload remove all').catch(() => {})
    await rcon(arena, 'kick @a[tag=arenabot] round over').catch(() => {})
    stopLog()
    serverLog.end()
  }
  return result
}

// ---------------------------------------------------------------------------------------
// tournament
// ---------------------------------------------------------------------------------------

const children = new Set()
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log(`${sig}: stopping the bots`)
    for (const c of children) c.kill('SIGKILL')
    setTimeout(() => process.exit(130), 500)
  })
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  if (!args.entries) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').filter(l => l.startsWith('//')).slice(0, 40).join('\n')); process.exit(1) }
  const candidates = parseEntries(args.entries)
  const fillers = args.fillers === 'none' ? [] : parseEntries(args.fillers || 'fists,sword_rush')
  const rounds = Number(args.rounds || 6)
  const botsPerRound = Number(args['bots-per-round'] || 6)
  const perRound = Number(args['candidates-per-round'] || Math.max(1, botsPerRound - (fillers.length ? 2 : 0)))
  const arenas = String(args.arenas || '1,2,3,4,5,6').split(',').map(Number)
  const capMs = Number(args['cap-minutes'] || 12) * 60000
  const tag = args.tag || new Date().toISOString().slice(0, 16).replace('T', '_')
  const time = Number(args.time || 1000)
  const kit = args.kit ? String(args.kit).split(',') : []
  const lineups = makeLineups(candidates, fillers, rounds, botsPerRound, perRound)
  console.log(`tournament "${tag}": ${rounds} rounds of ${botsPerRound} bots on arenas ${arenas.join(',')}, cap ${capMs / 60000} min`)
  console.log(`candidates: ${candidates.map(c => c.label).join(', ')}   fillers: ${fillers.map(c => c.label).join(', ') || '-'}`)

  let next = 0
  const done = []
  await Promise.all(arenas.map(async arena => {
    while (next < lineups.length) {
      const seq = next++
      try {
        const r = await runRound({ arena, lineup: lineups[seq], capMs, tag, time, kit, spacing: Number(args['spawn-spacing'] || 1), biomes: args.biomes ? String(args.biomes).split(',') : undefined, seq: seq + 1, quiet: !!args.quiet })
        if (r) done.push(r)
      } catch (err) {
        console.log(`[arena${arena}] round ${seq + 1} FAILED: ${err.message}`)
        await sleep(3000)
      }
    }
  }))

  const { all } = writeLeague()
  console.log('\n' + renderLeague(buildLeague(done), `This run (${tag})`))
  console.log(`all-time table (${all.rounds} rounds): ${path.join(RESULTS, 'league.md')}`)
  process.exit(0)
}

if (require.main === module) main().catch(err => { console.error(err); process.exit(1) })

module.exports = { parseEntries, makeLineups, parseDeath, runRound, rcon }
