// Walk simulation over a blueprint: can a player get everywhere on foot?
//
// Model: the player is 0.6 wide and 1.8 tall, moves between the four neighbouring columns and
// stands on a surface: the top of a full block, of a bottom slab (half a block up) or of a stair.
//   strict walk  up at most half a block per move, or one block onto a stair that is not entered
//                from its high side; down at most one block. This is "stairs and slabs only".
//   free walk    additionally jumps one block up and drops up to three.
// Both columns of a move must be clear from their surface up to 1.8 above the higher of the two.
// Fences, walls, panes, bars, chains, lanterns, open trapdoors and furniture block a cell;
// carpets, buttons, levers, torches, banners, candles, veins, plants and cobwebs do not.
// Untouched ground (no entry at y <= -1) is solid; water, lava and dug cells cannot be stood on.
const PASS = /carpet$|button$|^lever$|torch$|banner$|candle$|sculk_vein|wither_rose|dead_bush|cobweb|tulip|poppy|dandelion|bluet|daisy|cornflower|allium|lily_of_the_valley|short_grass|petals|^air$/
const PARTIAL = /_wall$|fence|pane$|iron_bars|chain$|lantern$|trapdoor$|_door$|ladder|skull$|head$|decorated_pot|end_rod|lightning_rod|cluster$|pointed_dripstone|campfire$|cauldron$|^anvil$|lectern$|grindstone$|brewing_stand|^bell$|enchanting_table|flower_pot/
const DIRS = { east: [1, 0], west: [-1, 0], south: [0, 1], north: [0, -1] }

function kindOf (e) {
  if (!e) return 'air'
  if (e.action !== 'place') return 'liquid'
  const n = e.name
  if (/stairs$/.test(n)) return e.props && e.props.half === 'top' ? 'full' : 'stair'
  if (/slab$/.test(n)) return e.props && e.props.type === 'bottom' ? 'slab' : 'full'
  if (PASS.test(n)) return 'pass'
  if (PARTIAL.test(n)) return 'block'
  return 'full'
}

// entries: bp.list(); start: { x, y, z } feet position; half: the plot reaches from -half to +half
function walk (entries, { start, half = 63, waypoints = [] }) {
  const map = new Map()
  for (const e of entries) map.set(`${e.x},${e.y},${e.z}`, e) // a later entry (water after dig) wins
  const kind = (x, y, z) => {
    const e = map.get(`${x},${y},${z}`)
    if (e) return kindOf(e)
    return y <= -1 ? 'full' : 'air'
  }
  const open = (x, y, z) => { const k = kind(x, y, z); return k === 'air' || k === 'pass' }
  const inside = (x, z) => Math.abs(x) <= half && Math.abs(z) <= half

  // surfaces: per column a list of heights in half blocks (h2 = 2 x height of the feet)
  const cols = new Map()
  const addSurface = (x, z, h2, facing) => {
    const first = h2 % 2 === 0 ? h2 / 2 : (h2 + 1) / 2 // lowest cell that has to be free
    if (!open(x, first, z) || !open(x, first + 1, z)) return
    const k = `${x},${z}`
    let c = cols.get(k)
    if (!c) cols.set(k, c = [])
    c.push({ x, z, h2, facing: facing || null, first })
  }
  for (const e of map.values()) {
    if (!inside(e.x, e.z)) continue
    const k = kindOf(e)
    if (k === 'full') addSurface(e.x, e.z, 2 * e.y + 2)
    else if (k === 'slab') addSurface(e.x, e.z, 2 * e.y + 1)
    else if (k === 'stair') addSurface(e.x, e.z, 2 * e.y + 2, e.props && e.props.facing)
  }
  for (let x = -half; x <= half; x++) for (let z = -half; z <= half; z++) if (!map.has(`${x},-1,${z}`)) addSurface(x, z, 0)

  const id = n => `${n.x},${n.z},${n.h2}`
  // clear from the surface of n up to 1.8 above height top2 / 2
  const clearTo = (n, top2) => {
    const last = Math.ceil(top2 / 2 + 1.8) - 1
    for (let y = n.first + 2; y <= last; y++) if (!open(n.x, y, n.z)) return false
    return true
  }
  function moves (a, jump) {
    const out = []
    for (const [dx, dz] of Object.values(DIRS)) {
      const c = cols.get(`${a.x + dx},${a.z + dz}`)
      if (!c) continue
      for (const b of c) {
        const d = b.h2 - a.h2
        if (d > 0) {
          let fine = d <= 1 || (jump && d <= 2)
          if (!fine && d === 2 && b.facing) { const f = DIRS[b.facing]; fine = !(dx === -f[0] && dz === -f[1]) } // not from the high side
          if (!fine) continue
        } else if (-d > (jump ? 6 : 2)) continue
        const top = Math.max(a.h2, b.h2)
        if (clearTo(a, top) && clearTo(b, top)) out.push(b)
      }
    }
    return out
  }
  function flood (jump) {
    const c = cols.get(`${start.x},${start.z}`) || []
    const s = c.find(n => n.h2 === 2 * start.y)
    const seen = new Set()
    if (!s) return seen
    seen.add(id(s))
    const queue = [s]
    while (queue.length) { const a = queue.pop(); for (const b of moves(a, jump)) if (!seen.has(id(b))) { seen.add(id(b)); queue.push(b) } }
    return seen
  }
  const strict = flood(false)
  const free = flood(true)

  // waypoints: the feet may be on the given level or half a block above it (slab, carpet on a slab)
  const points = waypoints.map(w => {
    const c = cols.get(`${w.x},${w.z}`) || []
    const n = c.find(n => n.h2 === 2 * w.y) || c.find(n => n.h2 === 2 * w.y + 1)
    return { ...w, exists: !!n, strict: !!n && strict.has(id(n)), free: !!n && free.has(id(n)) }
  })

  // what the free walk does not reach, grouped into pockets
  let total = 0
  const lost = new Map()
  for (const c of cols.values()) for (const n of c) { total++; if (!free.has(id(n))) lost.set(id(n), n) }
  const pockets = []
  const done = new Set()
  for (const n of lost.values()) {
    if (done.has(id(n))) continue
    const p = { cells: 0, min: [n.x, n.h2 / 2, n.z], max: [n.x, n.h2 / 2, n.z], at: n }
    const queue = [n]; done.add(id(n))
    while (queue.length) {
      const a = queue.pop()
      p.cells++
      const v = [a.x, a.h2 / 2, a.z]
      for (let i = 0; i < 3; i++) { p.min[i] = Math.min(p.min[i], v[i]); p.max[i] = Math.max(p.max[i], v[i]) }
      for (const [dx, dz] of Object.values(DIRS)) {
        for (const b of cols.get(`${a.x + dx},${a.z + dz}`) || []) if (Math.abs(b.h2 - a.h2) <= 2 && lost.has(id(b)) && !done.has(id(b))) { done.add(id(b)); queue.push(b) }
      }
    }
    pockets.push(p)
  }
  pockets.sort((a, b) => b.cells - a.cells)
  // every surface the strict walk reaches, as feet cells
  const reached = []
  for (const c of cols.values()) for (const n of c) if (strict.has(id(n))) reached.push({ x: n.x, y: n.first, z: n.z })
  const nodes = []
  for (const c of cols.values()) for (const n of c) nodes.push({ x: n.x, y: n.h2 / 2, z: n.z, strict: strict.has(id(n)), free: free.has(id(n)) })
  return { total, strict: strict.size, free: free.size, points, pockets, reached, nodes, has: (x, y, z) => { const c = cols.get(`${x},${z}`) || []; const n = c.find(n => n.h2 === 2 * y); return n ? (strict.has(id(n)) ? 'strict' : free.has(id(n)) ? 'free' : 'lost') : null } }
}

// Block light without the sky: lanterns, shroomlight, torches and the like, spreading through
// everything that is not a full opaque block. Candles are placed unlit and give nothing.
const EMIT = [[/^lantern$|shroomlight|campfire$|^beacon$|^lava$|sea_lantern|glowstone|froglight|^torch$|^wall_torch$|end_rod/, 15], [/soul_lantern|soul_torch|soul_wall_torch|crying_obsidian|soul_campfire/, 10], [/redstone_torch|redstone_wall_torch|enchanting_table/, 7], [/sculk_catalyst/, 6], [/amethyst_cluster/, 5], [/magma_block/, 3]]
function lightMap (entries) {
  const map = new Map()
  let min = [Infinity, Infinity, Infinity]; let max = [-Infinity, -Infinity, -Infinity]
  for (const e of entries) { map.set(`${e.x},${e.y},${e.z}`, e); const v = [e.x, e.y, e.z]; min = min.map((m, i) => Math.min(m, v[i])); max = max.map((m, i) => Math.max(m, v[i])) }
  min = min.map(v => v - 1); max = max.map(v => v + 2)
  const size = max.map((m, i) => m - min[i] + 1)
  const idx = (x, y, z) => ((x - min[0]) * size[1] + (y - min[1])) * size[2] + (z - min[2])
  const opaque = new Uint8Array(size[0] * size[1] * size[2])
  const level = new Uint8Array(opaque.length)
  let queue = []
  for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) for (let y = min[1]; y <= -1; y++) opaque[idx(x, y, z)] = 1 // the ground
  for (const e of map.values()) {
    const i = idx(e.x, e.y, e.z)
    const k = kindOf(e)
    opaque[i] = k === 'liquid' ? 0 : (k === 'full' && !/glass|leaves|^beacon$/.test(e.name)) || k === 'stair' || k === 'slab' ? 1 : 0
    const src = e.action === 'lava' ? 15 : e.action === 'place' ? (EMIT.find(([re]) => re.test(e.name)) || [0, 0])[1] : 0
    if (src) { level[i] = src; queue.push([e.x, e.y, e.z]) }
  }
  while (queue.length) {
    const next = []
    for (const [x, y, z] of queue) {
      const l = level[idx(x, y, z)] - 1
      if (l <= 0) continue
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const a = x + dx; const b = y + dy; const c = z + dz
        if (a < min[0] || a > max[0] || b < min[1] || b > max[1] || c < min[2] || c > max[2]) continue
        const j = idx(a, b, c)
        if (opaque[j] || level[j] >= l) continue
        level[j] = l; next.push([a, b, c])
      }
    }
    queue = next
  }
  const inBox = (x, y, z) => x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1] && z >= min[2] && z <= max[2]
  return {
    at: (x, y, z) => inBox(x, y, z) ? level[idx(x, y, z)] : 0,
    roofed: (x, y, z) => { for (let b = y + 2; b <= max[1]; b++) if (opaque[idx(x, b, z)]) return true; return false }
  }
}

module.exports = { walk, kindOf, lightMap }
