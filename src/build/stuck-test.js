// Shows the builder getting walled in and freeing itself. Two bots, no commands.
//
//   MC_PORT=25566 node src/build/stuck-test.js <x> <y> <z>
//
// x y z = corner of an empty 36 x 27 plot, y = first air layer above flat ground.
//
// 1. "room":   StuckMason builds a closed room (walls one block thick) around StuckBuilder.
//              The builder is then given work outside. It is NOT stuck: flight hops pass
//              through thin walls, so it simply leaves. Expect no "[stuck]" line.
// 2. "sealed": StuckMason builds a solid 23 x 23 x 23 block (12165 blocks) around the builder,
//              leaving only the two cells it floats in. Eleven blocks of stone in every direction
//              is more than a hop can pass (the server allows at most 9-10 blocks per move).
//              The builder is given work outside and has to notice that its
//              flights are thrown back, dig a shaft upward, put the dug blocks back and
//              carry on. Expect "[stuck]" lines, then 100 % on the read-back.
//
// The watchdog part (a bot whose connection hangs) is shown by the build itself:
//   node src/build/index.js --from ... --to ... --selftest-freeze 20
const { Vec3 } = require('vec3')
const { createBot, sleep } = require('../common')
const { createPlacer } = require('./placer')

const [x0, y0, z0] = process.argv.slice(2, 5).map(Number)
if (![x0, y0, z0].every(Number.isFinite)) {
  console.log('usage: node src/build/stuck-test.js <x> <y> <z>')
  process.exit(1)
}
const B = new Vec3(x0, y0, z0)
const at = (x, y, z) => B.offset(x, y, z)
const area = { min: B.offset(0, 0, 0), max: B.offset(35, 30, 26) }
const T0 = Date.now()
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(5)}s]`, ...a)

async function join (name) {
  const bot = createBot(name, { username: name, exitOnEnd: false })
  await new Promise(resolve => bot.once('spawn', resolve))
  await sleep(1200)
  const placer = createPlacer(bot, { area, cruiseY: B.y + 34, log: (...a) => log(`${name}:`, ...a) })
  return { name, bot, placer }
}

// batches like the scheduler's: 8 x 8 column cells, bottom-up, retried a few times
async function build (who, tasks) {
  const cell = t => Math.floor(t.pos.x / 8) * 1000 + Math.floor(t.pos.z / 8)
  let pending = tasks.slice().sort((a, b) => cell(a) - cell(b) || a.pos.y - b.pos.y)
  for (let pass = 0; pass < 4 && pending.length; pass++) {
    const results = await who.placer.executeMany(pending)
    pending = pending.filter((t, i) => results[i] === 'defer')
  }
  return pending.length
}

const wrong = (bot, tasks) => tasks.filter(t => { const b = bot.blockAt(t.pos); return !b || b.name !== t.name })

async function scenario (title, builder, mason, hover, shell, work) {
  log(`=== ${title} ===`)
  await builder.placer.flyTo(hover)
  await sleep(300)
  log(`StuckBuilder waits at ${hover.floored()}; StuckMason builds ${shell.length} blocks around it`)
  const leftShell = await build(mason, shell)
  await mason.placer.flyTo(new Vec3(hover.x, B.y + 30, B.z + 1))
  await sleep(500)
  log(`walled in (${shell.length - leftShell}/${shell.length} blocks). Now StuckBuilder gets ${work.length} blocks to place outside`)
  const before = { ...builder.placer.stats }
  const started = Date.now()
  let left = await build(builder, work)
  const took = Date.now() - started
  await sleep(1500) // the dug blocks are put back right after the escape
  // repair pass, as the real build does: everything again, correct blocks cost nothing
  left += await build(builder, [...shell, ...work])
  await builder.placer.flyTo(new Vec3(hover.x, B.y + 30, B.z + 1))
  await sleep(1000)
  const all = [...shell, ...work]
  const bad = wrong(builder.bot, all)
  const s = builder.placer.stats
  log(`work done in ${(took / 1000).toFixed(1)} s; recoveries ${s.escapes - before.escapes}, snap-backs ${s.forced - before.forced}, still deferred ${left}`)
  log(`read-back: ${all.length - bad.length}/${all.length} blocks right (${(100 * (all.length - bad.length) / all.length).toFixed(1)} %)` + (bad.length ? `, e.g. ${bad[0].pos} is ${builder.bot.blockAt(bad[0].pos)?.name}` : ''))
  return { ok: bad.length === 0, escapes: s.escapes - before.escapes }
}

async function main () {
  const builder = await join('StuckBuilder')
  const mason = await join('StuckMason')

  // 1. a closed room, walls one block thick: x 29..35, y 0..6, z 7..13, the builder in the middle
  const room = []
  for (let x = 29; x <= 35; x++) {
    for (let y = 0; y <= 6; y++) {
      for (let z = 7; z <= 13; z++) {
        if (x === 29 || x === 35 || y === 0 || y === 6 || z === 7 || z === 13) room.push({ pos: at(x, y, z), name: 'stone_bricks', action: 'place' })
      }
    }
  }
  const pad1 = []
  for (let x = 29; x <= 35; x++) for (let z = 0; z <= 2; z++) pad1.push({ pos: at(x, 0, z), name: 'smooth_quartz', action: 'place' })
  const r1 = await scenario('room: closed, but the walls are thin', builder, mason, at(32.5, 2.1, 10.5), room, pad1)

  // 2. sealed in solid rock: x 2..24, y 0..22, z 4..26, the builder in the two cells in the middle
  const cube = []
  for (let x = 2; x <= 24; x++) {
    for (let y = 0; y <= 22; y++) {
      for (let z = 4; z <= 26; z++) {
        if (x === 13 && z === 15 && (y === 11 || y === 12)) continue
        cube.push({ pos: at(x, y, z), name: 'deepslate_bricks', action: 'place' })
      }
    }
  }
  const pad2 = []
  for (let x = 0; x <= 26; x++) for (let z = 0; z <= 2; z++) pad2.push({ pos: at(x, 0, z), name: 'smooth_quartz', action: 'place' })
  const r2 = await scenario('sealed: eleven blocks of solid stone in every direction', builder, mason, at(13.5, 11.1, 15.5), cube, pad2)

  log(`room:   ${r1.ok && r1.escapes === 0 ? 'PASS' : 'FAIL'} (left through the wall, ${r1.escapes} recoveries needed)`)
  log(`sealed: ${r2.ok && r2.escapes > 0 ? 'PASS' : 'FAIL'} (${r2.escapes} recovery, everything back in place: ${r2.ok})`)
  builder.bot.quit(); mason.bot.quit()
  setTimeout(() => process.exit(r1.ok && r2.ok ? 0 : 1), 500)
}

main().catch(err => { console.log('FAILED', err.stack); process.exit(1) })
