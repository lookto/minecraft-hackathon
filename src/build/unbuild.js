// Removes a design from a plot BY HAND, for servers where the bot may not use /fill (--clear).
//
//   node src/build/unbuild.js --from x,y,z --to x,y,z --design nexus --size large [--names Builder]
//
// Give the same --from/--to/--design/--size/--seed the build was made with. The bot breaks every
// block of that blueprint (instant in creative), plugs and removes its water and lava first so
// nothing spills, and puts grass back where the design replaced the ground surface.
const { createBot, sleep, withTimeout } = require('../common')
const { parseArgs, plan } = require('./index')
const { createPlacer } = require('./placer')

const log = (...a) => console.log('[unbuild]', ...a)
const GROUND = process.env.UNBUILD_GROUND || 'grass_block'

async function main () {
  const opts = parseArgs(process.argv.slice(2))
  const p = plan(opts)
  const name = opts.names[0]
  const bot = createBot(name, { username: name })
  await withTimeout(new Promise(resolve => bot.once('spawn', resolve)), 45000, 'login')
  await sleep(1500)
  if (bot.game.gameMode !== 'creative') throw new Error(`${name} is in ${bot.game.gameMode} mode, creative is needed`)
  bot.creative.startFlying()
  const placer = createPlacer(bot, { area: p.area, cruiseY: p.cruiseY, maxPerSecond: opts.rate || undefined, log: (...a) => log(...a) })

  // one job per position (a moat cell is listed twice in a blueprint)
  const byPos = new Map()
  for (const t of p.tasks) {
    const k = t.pos.toString()
    const fluid = t.action === 'water' || t.action === 'lava'
    const prev = byPos.get(k)
    byPos.set(k, { pos: t.pos, fluid: fluid || (prev && prev.fluid) })
  }
  const jobs = [...byPos.values()]
  const cellKey = j => `${Math.floor(j.pos.x / 8)},${Math.floor(j.pos.z / 8)}`
  const snake = (a, b) => {
    const [ax, az] = [Math.floor(a.pos.x / 8), Math.floor(a.pos.z / 8)]
    const [bx, bz] = [Math.floor(b.pos.x / 8), Math.floor(b.pos.z / 8)]
    return ax - bx || (ax & 1 ? bz - az : az - bz) || b.pos.y - a.pos.y // top-down inside a cell
  }

  async function run (label, tasks) {
    let todo = tasks
    for (let pass = 1; pass <= 4 && todo.length; pass++) {
      const started = Date.now()
      const left = []
      for (let i = 0; i < todo.length; i += 48) {
        const chunk = todo.slice(i, i + 48)
        const results = await withTimeout(placer.executeMany(chunk), 120000, 'batch').catch(() => chunk.map(() => 'defer'))
        results.forEach((r, n) => { if (r === 'defer') left.push(chunk[n]) })
      }
      log(`${label} pass ${pass}: ${todo.length - left.length}/${todo.length} in ${Math.round((Date.now() - started) / 1000)}s`)
      if (left.length === todo.length) break
      todo = left
    }
    return todo.length
  }

  const start = Date.now()
  // 1. fluids: put a block into every source while its basin still stands, the block goes in step 2
  const fluids = jobs.filter(j => j.fluid).sort(snake)
  let failed = await run('plug fluids', fluids.map(j => ({ pos: j.pos, name: 'stone', action: 'place', tier: 1 })))
  // 2. everything above the ground
  const above = jobs.filter(j => j.pos.y > p.groundY).sort(snake)
  failed += await run('break', above.map(j => ({ pos: j.pos, name: 'air', action: 'dig', tier: 1 })))
  // 3. the ground surface the design replaced or dug out
  const ground = jobs.filter(j => j.pos.y <= p.groundY).sort((a, b) => a.pos.y - b.pos.y || snake(a, b))
  failed += await run('restore ground', ground.map(j => ({ pos: j.pos, name: j.pos.y === p.groundY ? GROUND : 'dirt', action: 'place', tier: 1 })))

  log(`done in ${Math.round((Date.now() - start) / 1000)}s, ${failed} position(s) not cleared`, JSON.stringify(placer.stats))
  bot.quit()
  await sleep(500)
  process.exit(failed ? 1 : 0)
}

main().catch(err => { log('FAILED:', err.message); process.exit(1) })
