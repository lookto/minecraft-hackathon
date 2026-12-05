// A blueprint is a sparse map of local coordinates -> entry.
// Local origin (0,0,0) is the centre of the build, y = 0 is the first air layer above the flat
// ground (the ground surface block is at y = -1).
//
// Entry: { x, y, z, name, props?, action, tier, late?, fill?, floods? }
//   name    plain block name ('stone_bricks'); for action 'dig' it is 'air', for 'water' it is 'water'
//   props   block state that matters for the look ({ facing: 'north', half: 'top' }), values are strings
//   action  'place' | 'dig' (make this position air) | 'water' (a water source from a bucket)
//   tier    1 castle core, 2 terrain, 3 surroundings; a tier is finished before the next starts
//   late    needs support from other blocks, placed after the normal blocks of its tier
//   fill    only place where there is no solid block yet
//   floods  on 'dig' entries of a water basin: the hole fills with water afterwards (either a
//           'water' entry for the same position follows, or neighbouring sources flow in)
//
// A water or lava cell below ground level is listed twice by list(): first as 'dig', then as
// 'water' / 'lava' (action 'lava': a lava source from a bucket, same rules as water).
// That pair is the only case of two entries with the same position.
function parseBlock (spec) {
  if (typeof spec !== 'string') return spec.props ? { name: spec.name, props: { ...spec.props } } : { name: spec.name }
  const i = spec.indexOf('[')
  if (i < 0) return { name: spec }
  const props = {}
  for (const kv of spec.slice(i + 1, spec.lastIndexOf(']')).split(',')) {
    const [k, v] = kv.split('=')
    if (k && v !== undefined) props[k.trim()] = v.trim()
  }
  return { name: spec.slice(0, i), props }
}

class Blueprint {
  constructor () {
    this.blocks = new Map()
    this.tier = 1 // tier given to entries that do not name one
  }

  static key (x, y, z) { return `${x},${y},${z}` }

  // block: 'stone_bricks', 'stone_brick_stairs[half=top,facing=north]' or { name, props }
  set (x, y, z, block, flags = {}) {
    const e = { x, y, z, ...parseBlock(block), action: flags.action || 'place', tier: flags.tier || this.tier }
    if (flags.late) e.late = true
    if (flags.fill) e.fill = true
    if (flags.floods) e.floods = true
    this.blocks.set(Blueprint.key(x, y, z), e)
    return e
  }

  dig (x, y, z, flags = {}) { return this.set(x, y, z, 'air', { ...flags, action: 'dig' }) }

  water (x, y, z, flags = {}) { return this.set(x, y, z, 'water', { ...flags, action: 'water' }) }

  lava (x, y, z, flags = {}) { return this.set(x, y, z, 'lava', { ...flags, action: 'lava' }) }

  get (x, y, z) { return this.blocks.get(Blueprint.key(x, y, z)) }

  delete (x, y, z) { this.blocks.delete(Blueprint.key(x, y, z)) }

  list () {
    const out = []
    for (const e of this.blocks.values()) {
      // the ground has to go before a bucket can be emptied into the cell
      if ((e.action === 'water' || e.action === 'lava') && e.y < 0) out.push({ x: e.x, y: e.y, z: e.z, name: 'air', action: 'dig', tier: e.tier, floods: true })
      out.push(e)
    }
    return out
  }

  bounds () {
    const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
    for (const { x, y, z } of this.blocks.values()) {
      b.min = [Math.min(b.min[0], x), Math.min(b.min[1], y), Math.min(b.min[2], z)]
      b.max = [Math.max(b.max[0], x), Math.max(b.max[1], y), Math.max(b.max[2], z)]
    }
    return b
  }

  // Horizontal extent in local coordinates, for fitting the design into the build area.
  footprint () {
    const { min, max } = this.bounds()
    return { minX: min[0], maxX: max[0], minZ: min[2], maxZ: max[2], width: max[0] - min[0] + 1, depth: max[2] - min[2] + 1 }
  }
}

// Entries that could not be placed by hand in building order (tier by tier, normal blocks before
// late ones): a block is supported when it lies on or in the untouched ground, or touches a
// supported block by a face. Returns the unsupported 'place' entries, each with `stage` set.
function unsupported (entries) {
  const NB6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
  const key = e => `${e.x},${e.y},${e.z}`
  const wet = new Set()
  for (const e of entries) if (e.action !== 'place') wet.add(key(e))
  const places = entries.filter(e => e.action === 'place')
  const grounded = e => e.y < 0 || (e.y === 0 && !wet.has(`${e.x},-1,${e.z}`))
  const active = new Map(); const reached = new Set()
  const out = []
  for (const tier of [1, 2, 3]) {
    for (const late of [false, true]) {
      const fresh = places.filter(e => e.tier === tier && !!e.late === late)
      for (const e of fresh) active.set(key(e), e)
      const queue = fresh.filter(e => grounded(e) || NB6.some(([dx, dy, dz]) => reached.has(`${e.x + dx},${e.y + dy},${e.z + dz}`)))
      for (const e of queue) reached.add(key(e))
      while (queue.length) {
        const e = queue.pop()
        for (const [dx, dy, dz] of NB6) {
          const k = `${e.x + dx},${e.y + dy},${e.z + dz}`
          if (active.has(k) && !reached.has(k)) { reached.add(k); queue.push(active.get(k)) }
        }
      }
      for (const e of fresh) if (!reached.has(key(e))) out.push({ ...e, stage: `tier ${tier}${late ? ' late' : ''}` })
    }
  }
  return out
}

// Entries of a later tier that can no longer be reached once the earlier tiers stand: every
// neighbour is the ground or a full block of an earlier tier. (A block at y = -1 has the ground
// on five sides, so a full earlier block on top of it is enough.)
const PARTIAL_BLOCK = /stairs|slab|_wall$|fence|pane$|iron_bars|chain|lantern|carpet|candle|torch|banner|skull|head$|pot$|button|lever|trapdoor|rod$|cluster|cobweb|vein|campfire|anvil|lectern|grindstone|cauldron|brewing_stand|bell$|leaves|glass/
function buried (entries) {
  const map = new Map()
  for (const e of entries) map.set(`${e.x},${e.y},${e.z}`, e)
  const out = []
  for (const e of entries) {
    if (e.action !== 'place' || e.tier === 1) continue
    const shut = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].every(([dx, dy, dz]) => {
      const o = map.get(`${e.x + dx},${e.y + dy},${e.z + dz}`)
      if (!o) return e.y + dy < 0
      if (e.y + dy < 0 && o.action === 'place') return true
      return o.action === 'place' && o.tier < e.tier && !PARTIAL_BLOCK.test(o.name)
    })
    if (shut) out.push(e)
  }
  return out
}

// Every distinct block + state combination a blueprint uses: [{ pattern, count }], most used first.
function patterns (entries) {
  const m = new Map()
  for (const e of entries) {
    const k = e.action !== 'place' ? `(${e.action})` : e.name + (e.props ? '[' + Object.keys(e.props).sort().map(p => `${p}=${e.props[p]}`).join(',') + ']' : '')
    m.set(k, (m.get(k) || 0) + 1)
  }
  return [...m].map(([pattern, count]) => ({ pattern, count })).sort((a, b) => b.count - a.count || (a.pattern < b.pattern ? -1 : 1))
}

// Which group a pattern belongs to, for the people testing block support on the server:
//   confirmed  placed and read back correctly before
//   testing    support is being tested right now
//   cube       a plain full block without state
//   other      not a plain cube and on neither list
const TESTING = /trapdoor|_door\b|ladder|wall_torch|button|^lever|skull|_head|chain|candle|carpet|lectern|anvil|^bell|amethyst_cluster|pointed_dripstone|lightning_rod|grindstone|blast_furnace|^barrel|chiseled_bookshelf|decorated_pot|campfire/
const CONFIRMED = /stairs|slab|polished_basalt|quartz_pillar|_log|hay_block|^(soul_)?lantern|wall_banner|end_rod|fence|pane|wither_rose|dead_bush|tulip|poppy|dandelion|bluet|daisy|cornflower|allium|lily_of_the_valley|short_grass|petals|^\((dig|water)\)/
const NOT_CUBE = /_wall$|iron_bars|torch|cobweb|sculk_vein|cauldron|brewing_stand|enchanting_table|flower_pot|^\(lava\)|^beacon$/
function patternGroup (pattern) {
  if (TESTING.test(pattern)) return 'testing'
  if (CONFIRMED.test(pattern)) return 'confirmed'
  if (pattern.includes('[') || NOT_CUBE.test(pattern)) return 'other'
  return 'cube'
}

module.exports = { Blueprint, parseBlock, unsupported, buried, patterns, patternGroup }
