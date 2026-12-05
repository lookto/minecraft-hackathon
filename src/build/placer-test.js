// Places a small sample with placer.js and reads the world back.
//
//   MC_PORT=25566 MC_USERNAME=PlacerT node src/build/placer-test.js <x> <y> <z> [clear|bench]
//
// x y z = corner of a 26 x 26 test plot, y = first air layer above flat ground.
//   (no mode)  build the sample and print pass/fail per feature
//   clear      remove everything the test built (and refill the basin with grass)
//   bench      build a 24 x 24 walled yard with mixed materials and print blocks per second
const { Vec3 } = require('vec3')
const { createBot, sleep } = require('../common')
const { createPlacer } = require('./placer')

const [x0, y0, z0] = process.argv.slice(2, 5).map(Number)
const mode = process.argv[5] || 'sample'
if (![x0, y0, z0].every(Number.isFinite)) {
  console.log('usage: node src/build/placer-test.js <x> <y> <z> [clear|bench]')
  process.exit(1)
}
const B = new Vec3(x0, y0, z0)
const at = (x, y, z) => B.offset(x, y, z)
const area = { min: B.offset(0, -1, 0), max: B.offset(25, 12, 25) }
// (the test plot: 26 x 26, 12 high)
const FACINGS = ['north', 'east', 'south', 'west']

const bot = createBot('PlacerT')
bot.once('spawn', async () => {
  try {
    await sleep(1000)
    const placer = createPlacer(bot, { area, cruiseY: B.y + 16, log: console.log })
    await placer.flyTo(at(8.5, 6, 8.5))
    if (mode === 'clear') await clear(placer)
    else if (mode === 'bench') await bench(placer)
    else await sample(placer)
    console.log('stats', JSON.stringify(placer.stats))
  } catch (err) {
    console.log('FAILED', err.stack)
  }
  bot.quit()
  setTimeout(() => process.exit(0), 300)
})

// like the scheduler: run everything, retry deferred tasks a few times
async function runAll (placer, tasks, passes = 4) {
  let pending = tasks
  for (let pass = 0; pass < passes && pending.length; pass++) {
    const results = await placer.executeMany(pending)
    pending = pending.filter((t, i) => results[i] === 'defer')
    if (pending.length) await sleep(300)
  }
  return pending.length
}

function sampleTasks () {
  const groups = {}
  const add = (group, x, y, z, name, props, extra) => {
    (groups[group] = groups[group] || []).push({ pos: at(x, y, z), name, props, action: 'place', ...extra })
  }
  // full blocks: 16 x 16 platform and a wall on it
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) add('full blocks', x, 0, z, (x + z) % 5 ? 'stone_bricks' : 'cobblestone')
  for (let y = 1; y <= 3; y++) for (let x = 2; x <= 13; x++) add('full blocks', x, y, 2, 'stone_bricks')
  // stairs: bottom halves stand on the platform, top halves float (need scaffolding)
  FACINGS.forEach((facing, i) => {
    add(`stairs bottom ${facing}`, 2 + i * 2, 1, 5, 'stone_brick_stairs', { facing, half: 'bottom' })
    add(`stairs top ${facing}`, 2 + i * 2, 1, 8, 'stone_brick_stairs', { facing, half: 'top' })
    // the way the castle uses them: upside-down against the wall, same layer
    add(`stairs top ${facing} on wall`, 3 + i * 2, 3, 3, 'stone_brick_stairs', { facing, half: 'top' })
  })
  add('slab bottom', 2, 1, 11, 'stone_brick_slab', { type: 'bottom' })
  add('slab top', 4, 1, 11, 'dark_prismarine_slab', { type: 'top' })
  add('slab double', 6, 1, 11, 'stone_brick_slab', { type: 'double' })
  add('log axis y', 8, 1, 11, 'oak_log', { axis: 'y' })
  add('log axis x', 10, 1, 11, 'oak_log', { axis: 'x' })
  add('log axis z', 12, 1, 11, 'oak_log', { axis: 'z' })
  // lantern hanging under an arm, one standing on a fence
  for (let y = 1; y <= 3; y++) add('full blocks', 14, y, 12, 'stone_bricks')
  add('full blocks', 14, 3, 11, 'stone_bricks')
  add('lantern hanging', 14, 2, 11, 'lantern', { hanging: 'true' }, { late: true })
  add('fence', 14, 1, 8, 'spruce_fence')
  add('lantern on fence', 14, 2, 8, 'lantern')
  add('end rod on fence', 12, 2, 14, 'end_rod')
  add('fence', 12, 1, 14, 'spruce_fence')
  add('wall banner south', 7, 2, 3, 'red_wall_banner', { facing: 'south' }, { late: true })
  add('wall banner north', 7, 2, 1, 'red_wall_banner', { facing: 'north' }, { late: true })
  add('flower', 17, 0, 14, 'poppy')
  add('short grass', 19, 0, 15, 'short_grass')
  add('pane', 5, 1, 14, 'glass_pane')
  add('floating block (scaffold)', 10, 2, 8, 'stone_bricks')
  // ---- decoration blocks: second platform with a back wall at z = 17
  for (let x = 0; x <= 25; x++) for (let z = 17; z <= 25; z++) add('full blocks', x, 0, z, 'polished_andesite')
  for (let y = 1; y <= 3; y++) for (let x = 0; x <= 9; x++) add('full blocks', x, y, 17, 'stone_bricks')
  const wallItems = [['wall_torch', {}], ['ladder', {}], ['spruce_trapdoor', { half: 'top' }], ['stone_button', { face: 'wall' }], ['lever', { face: 'wall' }], ['oak_wall_sign', {}], ['soul_wall_torch', {}], ['redstone_wall_torch', {}], ['spruce_trapdoor', { half: 'bottom', open: 'true' }]]
  wallItems.forEach(([name, props], i) => add(`on wall: ${name}${props.half ? ' ' + props.half : ''}${props.open ? ' open' : ''} south`, i, 2, 18, name, { ...props, facing: 'south' }, { late: true }))
  // one pillar per kind, the same thing on all four sides
  const around = [['wall_torch', {}, 12], ['stone_button', { face: 'wall' }, 15], ['ladder', {}, 18], ['lever', { face: 'wall' }, 21], ['red_wall_banner', {}, 24]]
  for (const [name, props, px] of around) {
    for (let y = 1; y <= 2; y++) add('full blocks', px, y, 20, 'stone_bricks')
    for (const facing of FACINGS) {
      const d = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }[facing]
      add(`${name} ${facing}`, px + d[0], 2, 20 + d[1], name, { ...props, facing }, { late: true })
    }
  }
  // on the floor, z = 23
  add('lever floor north', 1, 1, 23, 'lever', { face: 'floor', facing: 'north' })
  add('lever floor east', 2, 1, 23, 'lever', { face: 'floor', facing: 'east' })
  add('button floor south', 3, 1, 23, 'stone_button', { face: 'floor', facing: 'south' })
  for (let y = 1; y <= 3; y++) add('full blocks', 6, y, 23, 'stone_bricks')
  add('full blocks', 5, 3, 23, 'stone_bricks')
  add('button ceiling west', 5, 2, 23, 'stone_button', { face: 'ceiling', facing: 'west' }, { late: true })
  add('lever ceiling south', 7, 2, 23, 'lever', { face: 'ceiling', facing: 'south' }, { late: true })
  add('full blocks', 7, 3, 23, 'stone_bricks')
  add('door north', 8, 1, 23, 'oak_door', { facing: 'north', half: 'lower' })
  add('door north', 8, 2, 23, 'oak_door', { facing: 'north', half: 'upper' })
  add('door east open', 10, 1, 23, 'spruce_door', { facing: 'east', half: 'lower', open: 'true' })
  add('door east open', 10, 2, 23, 'spruce_door', { facing: 'east', half: 'upper', open: 'true' })
  add('iron door west', 11, 1, 22, 'iron_door', { facing: 'west', half: 'lower' })
  add('iron door west', 11, 2, 22, 'iron_door', { facing: 'west', half: 'upper' })
  add('trapdoor floor north', 12, 1, 23, 'oak_trapdoor', { facing: 'north', half: 'bottom' })
  add('trapdoor floor east open', 13, 1, 23, 'oak_trapdoor', { facing: 'east', half: 'bottom', open: 'true' })
  add('iron trapdoor floor west', 13, 1, 22, 'iron_trapdoor', { facing: 'west', half: 'bottom' })
  add('candles 3', 14, 1, 23, 'candle', { candles: '3' })
  add('candles 2 lit', 15, 1, 23, 'black_candle', { candles: '2', lit: 'true' })
  add('candle 1 lit', 15, 1, 22, 'candle', { candles: '1', lit: 'true' })
  add('carpet', 16, 1, 23, 'red_carpet')
  add('chain y', 17, 1, 23, 'iron_chain', { axis: 'y' })
  add('chain x', 18, 1, 23, 'iron_chain', { axis: 'x' })
  add('chain z', 20, 1, 23, 'iron_chain', { axis: 'z' })
  add('banner rotation 4', 21, 1, 23, 'black_banner', { rotation: '4' })
  add('banner rotation 8', 22, 1, 23, 'red_banner', { rotation: '8' })
  add('sign rotation 12', 23, 1, 23, 'oak_sign', { rotation: '12' })
  add('torch standing', 24, 1, 23, 'torch')
  add('soul lantern standing', 25, 1, 23, 'soul_lantern', { hanging: 'false' })
  add('sea lantern', 25, 1, 22, 'sea_lantern')
  add('redstone lamp', 25, 1, 21, 'redstone_lamp')
  // blocks that take their facing from where the player looks, z = 25
  add('fence gate east open', 0, 1, 25, 'spruce_fence_gate', { facing: 'east', open: 'true' })
  FACINGS.forEach((facing, i) => add(`furnace ${facing}`, 1 + i, 1, 25, 'furnace', { facing }))
  add('chest west', 6, 1, 25, 'chest', { facing: 'west' })
  add('carved pumpkin south', 8, 1, 25, 'carved_pumpkin', { facing: 'south' })
  add('anvil north', 10, 1, 25, 'anvil', { facing: 'north' })
  add('anvil east', 11, 1, 25, 'anvil', { facing: 'east' })
  add('observer up', 13, 1, 25, 'observer', { facing: 'up' })
  add('observer east', 14, 1, 25, 'observer', { facing: 'east' })
  add('piston down', 16, 1, 25, 'piston', { facing: 'down' })
  add('piston west', 17, 1, 25, 'piston', { facing: 'west' })
  add('barrel up', 19, 1, 25, 'barrel', { facing: 'up' })
  add('lectern north', 21, 1, 25, 'lectern', { facing: 'north' })
  add('glazed terracotta east', 23, 1, 25, 'white_glazed_terracotta', { facing: 'east' })
  add('end rod east', 24, 1, 25, 'end_rod', { facing: 'east' })
  add('iron bars', 25, 1, 25, 'iron_bars')
  // what the sith design uses
  const deco = [['chiseled_bookshelf', { facing: 'north' }], ['chiseled_bookshelf', { facing: 'east' }], ['decorated_pot'], ['skeleton_skull'], ['wither_skeleton_skull'], ['dragon_head'], ['lightning_rod', { facing: 'up' }], ['amethyst_cluster', { facing: 'up' }], ['barrel'], ['campfire'],
    ['grindstone', { face: 'floor', facing: 'north' }], ['grindstone', { face: 'floor', facing: 'east' }], ['bell', { attachment: 'floor' }], ['blast_furnace', { facing: 'south' }], ['polished_blackstone_button', { face: 'floor', facing: 'west' }], ['cobweb'], ['sculk_vein'], ['cauldron'], ['brewing_stand'], ['enchanting_table']]
  deco.forEach(([name, props], i) => add(`${name}${props ? ' ' + Object.values(props).join(' ') : ''}`, i % 10, 1, 21 + Math.floor(i / 10), name, props))
  add('lantern on a barrel', 8, 2, 21, 'lantern')
  add('carpet on a cauldron', 7, 2, 22, 'black_carpet')
  add('candles on a barrel', 8, 1, 20, 'barrel')
  add('candles on a barrel', 8, 2, 20, 'red_candle', { candles: '4' })
  add('wall', 0, 1, 19, 'deepslate_brick_wall')
  add('wall', 1, 1, 19, 'polished_blackstone_brick_wall')
  add('wall', 2, 1, 19, 'polished_blackstone_wall')
  add('lantern on a wall', 2, 2, 19, 'soul_lantern')
  // a chain of five links hanging from an arm, handed over bottom-up, with a lamp under it
  for (let y = 1; y <= 7; y++) add('full blocks', 5, y, 19, 'deepslate_bricks')
  add('full blocks', 6, 7, 19, 'deepslate_bricks')
  for (let y = 2; y <= 6; y++) add('chain hanging down, 5 links', 6, y, 19, 'iron_chain', { axis: 'y' })
  add('lantern under the chain', 6, 1, 19, 'lantern', { hanging: 'true' }, { late: true })
  // lava: 2 x 3 basin, a bucket in every cell (lava has no infinite-source rule)
  for (let x = 24; x <= 25; x++) {
    for (let z = 1; z <= 3; z++) {
      (groups['basin dug'] = groups['basin dug'] || []).push({ pos: at(x, -1, z), name: 'air', action: 'dig', floods: true })
      ;(groups['lava 2x3'] = groups['lava 2x3'] || []).push({ pos: at(x, -1, z), name: 'lava', action: 'water' })
    }
  }
  // 5 x 5 basin dug into the ground, a source in every cell
  for (let x = 18; x <= 22; x++) {
    for (let z = 1; z <= 5; z++) {
      (groups['basin dug'] = groups['basin dug'] || []).push({ pos: at(x, -1, z), name: 'air', action: 'dig', floods: true })
      ;(groups['water 5x5'] = groups['water 5x5'] || []).push({ pos: at(x, -1, z), name: 'water', action: 'water' })
    }
  }
  // sparse basin: sources only on a checkerboard, the rest must fill by the infinite-water rule
  for (let x = 18; x <= 22; x++) {
    for (let z = 9; z <= 13; z++) {
      groups['basin dug'].push({ pos: at(x, -1, z), name: 'air', action: 'dig', floods: true })
      if ((x + z) % 2 === 0) (groups['sparse sources'] = groups['sparse sources'] || []).push({ pos: at(x, -1, z), name: 'water', action: 'water' })
    }
  }
  return groups
}

function check (task) {
  const b = bot.blockAt(task.pos)
  if (!b) return false
  if (task.action === 'dig') return b.name === 'air' || b.name === 'water' || b.name === 'lava'
  if (task.action === 'water') return b.name === task.name && b.getProperties().level === '0'
  if (b.name !== task.name) return false
  const have = b.getProperties()
  return Object.entries(task.props || {}).every(([k, v]) => String(have[k]) === String(v))
}

async function sample (placer) {
  const groups = sampleTasks()
  const tasks = Object.values(groups).flat()
  // supports first, attachments last, bottom-up - roughly what the scheduler does
  const order = t => (t.late ? 2 : 0) + (t.action === 'water' ? 1 : 0) + (t.name === 'water' ? 0.5 : 0)
  tasks.sort((a, b) => order(a) - order(b) || a.pos.y - b.pos.y)
  const started = Date.now()
  const left = await runAll(placer, tasks)
  const secs = (Date.now() - started) / 1000
  console.log(`${tasks.length} tasks in ${secs.toFixed(1)}s (${(tasks.length / secs).toFixed(0)}/s), ${left} still deferred`)
  // outside the area must be refused
  const outside = await placer.execute({ pos: at(-2, 0, 0), name: 'stone_bricks', action: 'place' })
  const unknown = await placer.execute({ pos: at(1, 5, 1), name: 'no_such_block', action: 'place' })
  await placer.flyTo(at(10.5, 8, 10.5))
  await sleep(4000) // let the sparse basin fill
  let fails = 0
  const report = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`) }
  for (const [name, list] of Object.entries(groups)) {
    const bad = list.filter(t => !check(t))
    const detail = bad.length ? `${bad.length}/${list.length} wrong, e.g. ${bad[0].pos}: ${bot.blockAt(bad[0].pos)?.name} ${JSON.stringify(bot.blockAt(bad[0].pos)?.getProperties())} (${placer.why(bad[0]) || 'no reason'})` : `${list.length}`
    report(name, bad.length === 0, detail)
  }
  let sources = 0
  for (let x = 18; x <= 22; x++) for (let z = 9; z <= 13; z++) if (check({ pos: at(x, -1, z), name: 'water', action: 'water' })) sources++
  report('sparse basin all sources', sources === 25, `${sources}/25`)
  report('outside area refused', outside === 'skip' && bot.blockAt(at(-2, 0, 0)).name === 'air', outside)
  report('unknown block refused', unknown === 'skip', unknown)
  let scaffold = 0
  for (let x = -1; x <= 26; x++) for (let y = 0; y <= 12; y++) for (let z = -1; z <= 26; z++) if (bot.blockAt(at(x, y, z))?.name === 'cobblestone' && y > 0) scaffold++
  report('no scaffolding left', scaffold === 0, `${scaffold}`)
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
}

async function bench (placer) {
  const mats = ['stone_bricks', 'cobblestone', 'mossy_stone_bricks', 'andesite', 'spruce_planks', 'dark_oak_planks', 'bricks', 'deepslate_bricks', 'polished_andesite', 'oak_planks', 'stone', 'mossy_cobblestone']
  const tasks = []
  const n = 24
  // work units like the scheduler's: 8 x 8 column cell, bottom-up inside the cell
  for (let cx = 0; cx < n; cx += 8) {
    for (let cz = 0; cz < n; cz += 8) {
      for (let y = 0; y <= 5; y++) {
        for (let x = cx; x < cx + 8; x++) {
          for (let z = cz; z < cz + 8; z++) {
            const edge = x === 0 || z === 0 || x === n - 1 || z === n - 1
            if (y > 0 && !edge) continue
            const name = y === 0 ? mats[(x * 7 + z * 13) % mats.length] : (y === 5 && (x + z) % 2 ? null : mats[(x + y) % 3])
            if (!name) continue
            tasks.push(y === 5
              ? { pos: at(x, y, z), name: 'stone_brick_stairs', props: { facing: FACINGS[(x + z) % 4], half: 'bottom' }, action: 'place' }
              : { pos: at(x, y, z), name, action: 'place' })
          }
        }
      }
    }
  }
  const started = Date.now()
  const left = await runAll(placer, tasks)
  const secs = (Date.now() - started) / 1000
  const wrong = tasks.filter(t => !check(t)).length
  console.log(`bench: ${tasks.length} blocks in ${secs.toFixed(1)}s = ${(tasks.length / secs).toFixed(0)} blocks/s, ${left} deferred, ${wrong} wrong on read-back`)
}

async function clear (placer) {
  const tasks = []
  for (let y = 12; y >= 0; y--) {
    for (let x = 0; x <= 25; x++) {
      for (let z = 0; z <= 25; z++) {
        const b = bot.blockAt(at(x, y, z))
        if (!b || b.name !== 'air') tasks.push({ pos: at(x, y, z), name: 'air', action: 'dig' })
      }
    }
  }
  // the ground layer: put the grass back (placing a block also removes water)
  for (let x = 0; x <= 25; x++) {
    for (let z = 0; z <= 25; z++) {
      const b = bot.blockAt(at(x, -1, z))
      if (!b || b.name !== 'grass_block') tasks.push({ pos: at(x, -1, z), name: 'grass_block', action: 'place' })
    }
  }
  // cell by cell, so the bot does not zigzag across the plot
  const cell = t => Math.floor((t.pos.x - B.x) / 8) * 100 + Math.floor((t.pos.z - B.z) / 8)
  tasks.sort((a, b) => (a.action === 'dig' ? 0 : 1) - (b.action === 'dig' ? 0 : 1) || cell(a) - cell(b) || b.pos.y - a.pos.y)
  const started = Date.now()
  const left = await runAll(placer, tasks)
  console.log(`cleared ${tasks.length} positions in ${((Date.now() - started) / 1000).toFixed(1)}s, ${left} left`)
}
