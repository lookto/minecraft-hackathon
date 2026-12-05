// Compares the world with the blueprint. Joins as one bot, flies over the build so its chunks
// load, and checks every blueprint entry with bot.blockAt. Places nothing, uses no commands.
//
//   node src/build/verify.js --from x,y,z --to x,y,z [--design sith] [--size medium] [--seed 7] [--sparse-water] [--lava] [--names Verifier]
//
// Use the same --from/--to/--design/--size/--seed as for the build. Exit code 1 if more than 1% of the
// entries are wrong (blocks in chunks that never loaded count as wrong).
const { Vec3 } = require('vec3')
const { createBot, sleep, withTimeout } = require('../common')
const { parseArgs, plan } = require('./index')

const log = (...a) => console.log('[verify]', ...a)
const STRIDE = 32 // distance between stops; fine for a server view distance of 4 chunks or more
const LIMIT = 0.01

// null = entry is right, otherwise a short description of what is there instead
function mismatch (task, block, above) {
  if (task.action === 'dig') {
    // a moat cell (floods: true) holds water afterwards, so anything that is not solid counts as dug
    return block.boundingBox === 'block' ? `${block.name} (should be dug out)` : null
  }
  if (task.action === 'lava') return block.name === 'lava' ? null : block.name
  if (task.action === 'water') {
    if (block.name === 'water') return null
    const p = block.getProperties ? block.getProperties() : {}
    return p.waterlogged === true || p.waterlogged === 'true' ? null : block.name
  }
  if (block.name !== task.name) {
    if (task.fill && block.boundingBox === 'block') return null // foundation in ground that was already solid
    // the game turns covered grass into dirt by itself
    if (task.name === 'grass_block' && block.name === 'dirt' && above && above.boundingBox === 'block') return null
    return block.name
  }
  if (task.props) {
    const have = block.getProperties ? block.getProperties() : {}
    const wrong = Object.entries(task.props).filter(([k, v]) => String(have[k]) !== String(v))
    if (wrong.length) return `${block.name}[${wrong.map(([k]) => `${k}=${have[k]}`).join(',')}]`
  }
  return null
}

const want = t => t.action === 'dig' ? 'air' : t.name + (t.props ? `[${Object.entries(t.props).map(([k, v]) => `${k}=${v}`).join(',')}]` : '')

async function main () {
  const opts = parseArgs(process.argv.slice(2))
  const p = plan(opts)
  const name = opts.explicitNames ? opts.names[0] : (process.env.MC_USERNAME || 'Verifier')
  log(`${p.tasks.length} blueprint entries, build x ${p.bounds.min.x}..${p.bounds.max.x} z ${p.bounds.min.z}..${p.bounds.max.z}`)

  const bot = createBot(name, { username: name, exitOnEnd: false })
  let ended = false
  bot.once('end', () => { ended = true })
  await withTimeout(new Promise((resolve, reject) => {
    bot.once('spawn', resolve)
    bot.once('end', r => reject(new Error(`disconnected before spawn (${r})`)))
  }), 45000, 'login')
  await sleep(1500)
  bot.creative.startFlying()
  if (bot.game.gameMode !== 'creative' && bot.game.gameMode !== 'spectator') {
    log(`warning: game mode is ${bot.game.gameMode}; flying over the build may not work`)
  }

  const unchecked = new Set(p.tasks)
  const bad = [] // { task, found }
  function check () {
    for (const t of unchecked) {
      const block = bot.blockAt(t.pos)
      if (!block) continue
      unchecked.delete(t)
      const found = mismatch(t, block, bot.blockAt(t.pos.offset(0, 1, 0)))
      if (found) bad.push({ task: t, found })
    }
  }

  // straight up first, then a lawnmower pattern above the highest block
  const y = p.cruiseY + 2
  const fly = async dest => {
    for (let i = 0; i < 400 && !ended; i++) {
      const pos = bot.entity.position
      const d = pos.distanceTo(dest)
      if (d < 0.5) return
      const step = d <= 24 ? dest : pos.plus(dest.minus(pos).scaled(24 / d))
      await withTimeout(bot.creative.flyTo(step), 8000, 'flyTo').catch(() => {})
    }
  }
  await fly(new Vec3(bot.entity.position.x, y, bot.entity.position.z))
  const stops = []
  const { min, max } = p.bounds
  const xs = []
  for (let x = min.x; x < max.x + STRIDE; x += STRIDE) xs.push(Math.min(x, max.x))
  const zs = []
  for (let z = min.z; z < max.z + STRIDE; z += STRIDE) zs.push(Math.min(z, max.z))
  xs.forEach((x, i) => { for (const z of (i % 2 ? [...zs].reverse() : zs)) stops.push(new Vec3(x + 0.5, y, z + 0.5)) })
  for (const stop of stops) {
    if (ended || !unchecked.size) break
    await fly(stop)
    await withTimeout(bot.waitForChunksToLoad(), 10000, 'chunks').catch(() => {})
    await sleep(500)
    check()
  }
  // a last look after late block updates
  await sleep(1000)
  check()

  // beacons: an iron (or other mineral) 3x3 under it and nothing but glass in the beam
  const BASE = /^(iron|gold|diamond|emerald|netherite)_block$/
  for (const t of p.tasks) {
    if (t.name !== 'beacon' || unchecked.has(t) || bad.some(b => b.task === t)) continue
    let problem = null
    for (let dx = -1; dx <= 1 && !problem; dx++) {
      for (let dz = -1; dz <= 1 && !problem; dz++) {
        const b = bot.blockAt(t.pos.offset(dx, -1, dz))
        if (b && !BASE.test(b.name)) problem = `beacon base has ${b.name} at ${b.position}`
      }
    }
    for (let y = t.pos.y + 1; y <= 319 && !problem; y++) {
      const b = bot.blockAt(new Vec3(t.pos.x, y, t.pos.z))
      if (b && b.name !== 'air' && !/glass/.test(b.name)) problem = `beacon beam blocked by ${b.name} at y ${y}`
    }
    log(`beacon at ${t.pos.x},${t.pos.y},${t.pos.z}: ${problem || 'base complete, beam column clear'}`)
    if (problem) bad.push({ task: t, found: problem })
  }

  const tiers = {}
  const row = tier => (tiers[tier] = tiers[tier] || { total: 0, wrong: 0, unloaded: 0 })
  for (const t of p.tasks) row(t.tier).total++
  for (const b of bad) row(b.task.tier).wrong++
  for (const t of unchecked) row(t.tier).unloaded++

  let wrong = 0
  for (const [tier, s] of Object.entries(tiers).sort((a, b) => a[0] - b[0])) {
    const n = s.wrong + s.unloaded
    wrong += n
    log(`tier ${tier}: ${s.total - n}/${s.total} correct, ${s.wrong} wrong, ${s.unloaded} not loaded (${(100 * n / s.total).toFixed(2)}% mismatch)`)
  }
  const share = wrong / p.tasks.length
  log(`total: ${p.tasks.length - wrong}/${p.tasks.length} correct, ${(100 * share).toFixed(2)}% mismatch`)

  if (bad.length) {
    const kinds = {}
    for (const b of bad) { const k = `${want(b.task)} <- ${b.found}`; kinds[k] = (kinds[k] || 0) + 1 }
    log('most common (wanted <- found): ' + Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${n}x ${k}`).join('; '))
    log(`first ${Math.min(30, bad.length)} mismatches:`)
    for (const b of bad.slice(0, 30)) {
      const t = b.task
      log(`  ${t.pos.x},${t.pos.y},${t.pos.z} tier ${t.tier}: wanted ${want(t)}, found ${b.found}`)
    }
  }
  if (unchecked.size) {
    const t = unchecked.values().next().value
    log(`${unchecked.size} entries were never in a loaded chunk, e.g. ${t.pos.x},${t.pos.y},${t.pos.z}`)
  }

  const ok = share <= LIMIT
  log(ok ? 'OK (at most 1% mismatch)' : 'FAILED (more than 1% mismatch)')
  if (!ended) bot.quit()
  await sleep(500)
  process.exit(ok ? 0 : 1)
}

main().catch(err => {
  console.error(`[verify] ${err.user ? err.message : err.stack}`)
  process.exit(1)
})
