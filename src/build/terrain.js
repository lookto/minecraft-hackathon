// Terrain and surroundings for the castle, all meant to be placed by hand:
//   tier 2: rock hill around the castle plinth (a one block thick shell, hollow inside), the ramp
//           up to the gate, moat/lake, bridge, winding path
//   tier 3: cottages, trees outside the moat and on the hill, flower patches, lantern posts along
//           the path
// Also exports the tree builder, which the castle uses for its courtyard cherry trees.
const { mulberry32 } = require('../common')

const smoothstep = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t) }
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

// Seeded value noise in 0..1; `channel` gives independent fields. No shared RNG state, so the
// result for a cell does not depend on the order of evaluation.
function makeNoise (seed) {
  const hash = (ix, iz, ch) => {
    let h = (Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(ch * 31 + seed + 1, 1442695041)) >>> 0
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    h ^= h >>> 16
    return (h >>> 0) / 4294967296
  }
  return (x, z, scale, ch = 0) => {
    const fx = x / scale; const fz = z / scale
    const ix = Math.floor(fx); const iz = Math.floor(fz)
    const tx = smoothstep(0, 1, fx - ix); const tz = smoothstep(0, 1, fz - iz)
    const a = hash(ix, iz, ch); const b = hash(ix + 1, iz, ch)
    const c = hash(ix, iz + 1, ch); const d = hash(ix + 1, iz + 1, ch)
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz
  }
}

function picker (rng, table) {
  const total = table.reduce((s, [, w]) => s + w, 0)
  return () => {
    let r = rng() * total
    for (const [name, w] of table) { if ((r -= w) < 0) return name }
    return table[0][0]
  }
}

// ---- trees -------------------------------------------------------------------
// Builds one tree with its trunk base at (x, y, z). Leaves that would not touch the trunk or
// another leaf by a face are dropped, so the whole tree can be placed by hand.
function tree (bp, rng, kind, x, y, z, flags = {}) {
  const leaves = new Map()
  const leaf = (dx, dy, dz) => leaves.set(`${dx},${dy},${dz}`, [dx, dy, dz])
  let th; let log; let leafName
  if (kind === 'spruce') {
    log = 'spruce_log'; leafName = 'spruce_leaves'
    th = 6 + Math.floor(rng() * 3)
    leaf(0, th, 0); leaf(0, th + 1, 0)
    const radii = [1, 2, 1, 2, 3].slice(0, th - 3)
    radii.forEach((r, i) => {
      const dy = th - 1 - i
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (dx * dx + dz * dz <= r * r + 0.5) leaf(dx, dy, dz)
    })
  } else if (kind === 'cherry') {
    log = 'cherry_log'; leafName = 'cherry_leaves'
    th = 4 + Math.floor(rng() * 2)
    for (let dx = -3; dx <= 3; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dz = -3; dz <= 3; dz++) {
          const d = (dx * dx + dz * dz) / 10.5 + (dy * dy) / 5
          if (d <= 1 && (d < 0.7 || rng() > 0.25)) leaf(dx, th + dy, dz)
        }
      }
    }
  } else {
    const birch = kind === 'birch'
    log = birch ? 'birch_log' : 'oak_log'; leafName = birch ? 'birch_leaves' : 'oak_leaves'
    th = (birch ? 5 : 4) + Math.floor(rng() * 3)
    for (let dy = th - 3; dy <= th; dy++) {
      const r = dy >= th - 1 ? 1 : 2
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          const corner = Math.abs(dx) === r && Math.abs(dz) === r
          if (corner && (dy === th || rng() < 0.6)) continue
          leaf(dx, dy, dz)
        }
      }
    }
  }
  // keep only leaves connected to the trunk
  const seen = new Set()
  const queue = []
  for (let dy = 0; dy < th; dy++) queue.push([0, dy, 0])
  while (queue.length) {
    const [dx, dy, dz] = queue.pop()
    for (const [ax, ay, az] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const k = `${dx + ax},${dy + ay},${dz + az}`
      if (leaves.has(k) && !seen.has(k)) { seen.add(k); queue.push(leaves.get(k)) }
    }
  }
  for (const k of seen) {
    const [dx, dy, dz] = leaves.get(k)
    if (dx === 0 && dz === 0 && dy < th) continue
    if (!bp.get(x + dx, y + dy, z + dz)) bp.set(x + dx, y + dy, z + dz, leafName, flags)
  }
  for (let dy = 0; dy < th; dy++) bp.set(x, y + dy, z, log, flags)
}

// ---- terrain -----------------------------------------------------------------
// P: the size table entry of castle.js. Uses PH (plinth height), skirt, moatW, extent, outerTrees,
// hillTrees, flowerPatches, houses. Every castle block standing on the ground (y = 0) counts as the
// outline the hill grows against.
function addTerrain (bp, P, { seed = 7, sparseWater = false } = {}) {
  const rng = mulberry32((seed ^ 0x5eed7e44) >>> 0)
  const noise = makeNoise(seed)
  const { PH } = P
  const E = P.extent
  const N = 2 * E + 1
  const I = (x, z) => (x + E) * N + (z + E)
  const inside = (x, z) => Math.abs(x) <= E && Math.abs(z) <= E
  const NB4 = [[1, 0], [-1, 0], [0, 1], [0, -1]]

  const ROCK = picker(rng, [['stone', 42], ['andesite', 20], ['cobblestone', 16], ['mossy_cobblestone', 12], ['tuff', 10]])
  const PATH = picker(rng, [['cobblestone', 45], ['mossy_cobblestone', 20], ['andesite', 20], ['stone_bricks', 15]])
  const PATH_SLAB = picker(rng, [['cobblestone_slab', 45], ['mossy_cobblestone_slab', 20], ['andesite_slab', 20], ['stone_brick_slab', 15]])
  const T2 = { tier: 2 }; const T3 = { tier: 3 }; const T3L = { tier: 3, late: true }

  // castle outline and the cells outside of it
  const mask = new Uint8Array(N * N)
  for (const b of bp.list()) if (b.y === 0 && inside(b.x, b.z)) mask[I(b.x, b.z)] = 1
  const ext = new Uint8Array(N * N)
  const stack = [[-E, -E]]
  ext[I(-E, -E)] = 1
  while (stack.length) {
    const [x, z] = stack.pop()
    for (const [dx, dz] of NB4) {
      const nx = x + dx; const nz = z + dz
      if (!inside(nx, nz) || mask[I(nx, nz)] || ext[I(nx, nz)]) continue
      ext[I(nx, nz)] = 1
      stack.push([nx, nz])
    }
  }
  // chamfer distance to the outline
  const dist = new Float32Array(N * N).fill(1e6)
  const relax = (x, z, nx, nz, w) => { if (inside(nx, nz)) dist[I(x, z)] = Math.min(dist[I(x, z)], dist[I(nx, nz)] + w) }
  for (let i = 0; i < N * N; i++) if (mask[i]) dist[i] = 0
  for (let x = -E; x <= E; x++) {
    for (let z = -E; z <= E; z++) { relax(x, z, x - 1, z, 1); relax(x, z, x, z - 1, 1); relax(x, z, x - 1, z - 1, 1.414); relax(x, z, x - 1, z + 1, 1.414) }
  }
  for (let x = E; x >= -E; x--) {
    for (let z = E; z >= -E; z--) { relax(x, z, x + 1, z, 1); relax(x, z, x, z + 1, 1); relax(x, z, x + 1, z + 1, 1.414); relax(x, z, x + 1, z - 1, 1.414) }
  }

  // the gate is on the south side at x = 0: first free cell in front of it
  let zf = 0
  while (zf < E && !(ext[I(0, zf)] && !mask[I(0, zf)])) zf++
  const rampEnd = zf + 2 * PH // first z with ramp height 0
  const ramp = z => clamp(PH - Math.floor((z - zf) / 2), 0, PH)
  const inRamp = (x, z) => Math.abs(x) <= 1 && z >= zf && z <= rampEnd

  // hill foot distance and height field
  const S = new Float32Array(N * N)
  const H = new Int16Array(N * N)
  for (let x = -E; x <= E; x++) {
    for (let z = -E; z <= E; z++) {
      const i = I(x, z)
      if (!ext[i]) continue
      let s = P.skirt * (0.65 + 0.75 * noise(x, z, 24, 1))
      if (z > 0) s += (2 * PH + 2 - s) * (1 - smoothstep(5, 16, Math.abs(x)))
      S[i] = s
      const d = dist[i]
      let h = 0
      if (d < s) {
        const f = Math.pow(1 - d / s, 1.2)
        const peak = PH + 0.4 + 3.4 * (noise(x, z, 11, 2) - 0.5)
        h = Math.round(f * peak * 1.12 + 2.2 * (noise(x, z, 4.5, 3) - 0.5) * Math.min(1, f * 2.5))
        h = clamp(h, 0, PH + 2)
      }
      if (z >= zf && z <= rampEnd + 1) {
        const r = ramp(z); const ax = Math.abs(x)
        if (ax <= 2) h = r
        else if (ax === 3) h = clamp(h, r, r + 1)
        else if (ax === 4) h = clamp(h, Math.max(0, r - 1), r + 2)
        else if (ax === 5) h = clamp(h, Math.max(0, r - 2), r + 3)
      }
      if (Math.abs(x) > E - 2 || Math.abs(z) > E - 2) h = 0
      H[i] = h
    }
  }
  const heightAt = (x, z) => !inside(x, z) ? 0 : mask[I(x, z)] ? Infinity : H[I(x, z)]

  // hill shell: every column reaches down to one below its lowest neighbour, so the surface is
  // closed and every block touches the next one by a face
  const grassTop = new Uint8Array(N * N)
  for (let x = -E; x <= E; x++) {
    for (let z = -E; z <= E; z++) {
      const i = I(x, z)
      const h = H[i]
      if (!ext[i] || h <= 0) continue
      let minN = Infinity
      for (const [dx, dz] of NB4) minN = Math.min(minN, heightAt(x + dx, z + dz))
      const lo = Math.max(0, Math.min(h - 1, minN - 1))
      const steep = h - minN
      const rocky = noise(x, z, 7, 5) > 0.6 || steep >= 2 || (steep === 1 && rng() < 0.3)
      for (let y = lo; y <= h - 1; y++) {
        if (bp.get(x, y, z)) continue
        let name
        if (y === h - 1 && inRamp(x, z)) name = PATH()
        else if (y === h - 1 && !rocky) { name = rng() < 0.07 ? 'moss_block' : 'grass_block'; grassTop[i] = 1 } else name = ROCK()
        bp.set(x, y, z, name, T2)
      }
      // a stair at the front of each tread of the ramp
      if (inRamp(x, z) && z > zf && ramp(z - 1) > h && !bp.get(x, h, z)) bp.set(x, h, z, 'cobblestone_stairs[facing=north,half=bottom]', T2)
    }
  }
  for (let x = -1; x <= 1; x++) if (!bp.get(x, 0, rampEnd)) bp.set(x, 0, rampEnd, 'cobblestone_stairs[facing=north,half=bottom]', T2)

  // moat: a band of varying width just outside the foot of the hill, one block deep
  const wet = new Uint8Array(N * N)
  for (let x = -E + 2; x <= E - 2; x++) {
    for (let z = -E + 2; z <= E - 2; z++) {
      const i = I(x, z)
      if (!ext[i] || H[i] > 0 || bp.get(x, 0, z)) continue
      const w = P.moatW * (0.55 + 0.95 * noise(x, z, 27, 4))
      const d = dist[i]
      if (d >= S[i] + 1.5 && d <= S[i] + 1.5 + w) wet[i] = 1
    }
  }
  const isWet = (x, z) => inside(x, z) && wet[I(x, z)] === 1
  // a single wet cell between dry ones looks like a hole
  for (let pass = 0; pass < 2; pass++) {
    for (let x = -E + 2; x <= E - 2; x++) {
      for (let z = -E + 2; z <= E - 2; z++) {
        let n = 0
        for (const [dx, dz] of NB4) if (isWet(x + dx, z + dz)) n++
        if (isWet(x, z) && n <= 1) wet[I(x, z)] = 0
      }
    }
  }
  for (let x = -E + 2; x <= E - 2; x++) {
    for (let z = -E + 2; z <= E - 2; z++) {
      if (!isWet(x, z)) continue
      let sources = 0
      for (const [dx, dz] of NB4) if (isWet(x + dx, z + dz) && ((x + dx + z + dz) & 1) === 0) sources++
      // sparse: every second cell gets a bucket, the cells between turn into sources by themselves
      if (sparseWater && ((x + z) & 1) === 1 && sources >= 2) bp.dig(x, -1, z, { tier: 2, floods: true })
      else bp.water(x, -1, z, T2)
    }
  }

  // bridge over the moat in front of the ramp
  let zb1 = Infinity; let zb2 = -Infinity
  for (let z = rampEnd; z <= E - 2; z++) {
    for (let x = -2; x <= 2; x++) if (isWet(x, z)) { zb1 = Math.min(zb1, z); zb2 = Math.max(zb2, z) }
  }
  let pathStart = rampEnd + 1
  if (zb2 >= zb1) {
    zb1--; zb2++
    for (let z = zb1; z <= zb2; z++) {
      for (let x = -2; x <= 2; x++) bp.set(x, 0, z, Math.abs(x) === 2 ? 'stone_bricks' : 'spruce_planks', T2)
      const end = z === zb1 || z === zb2
      for (const x of [-2, 2]) {
        bp.set(x, 1, z, end ? 'stone_bricks' : 'stone_brick_wall', T2)
        if (end) bp.set(x, 2, z, 'lantern', { tier: 2, late: true })
      }
    }
    for (let z = rampEnd + 1; z < zb1; z++) for (let x = -1; x <= 1; x++) if (!bp.get(x, 0, z) && !isWet(x, z)) bp.set(x, 0, z, { name: PATH_SLAB(), props: { type: 'bottom' } }, T2)
    pathStart = zb2 + 1
  }

  // winding path from the bridge to the southern edge of the footprint
  const pathX = new Map()
  const amp = Math.min(9, (E - pathStart) * 0.45)
  for (let z = pathStart; z <= E; z++) {
    const u = (z - pathStart) / Math.max(1, E - pathStart)
    const cx = Math.round(amp * Math.sin(u * Math.PI * 1.7) * smoothstep(0, 0.25, u))
    pathX.set(z, cx)
    for (let x = cx - 1; x <= cx + 1; x++) {
      if (inside(x, z) && !isWet(x, z) && !bp.get(x, 0, z) && H[I(x, z)] === 0) bp.set(x, 0, z, { name: PATH_SLAB(), props: { type: 'bottom' } }, T2)
    }
  }
  const nearPath = (x, z, r) => {
    if (z >= zf - 1 && z < pathStart) return Math.abs(x) <= r + 1
    for (let dz = -r; dz <= r; dz++) if (pathX.has(z + dz) && Math.abs(x - pathX.get(z + dz)) <= r + 1) return true
    return false
  }

  // ---- tier 3 ------------------------------------------------------------------
  const meadow = (x, z) => Math.abs(x) <= E - 1 && Math.abs(z) <= E - 1 && ext[I(x, z)] === 1 && H[I(x, z)] === 0 && !isWet(x, z) && !bp.get(x, 0, z)

  // lantern posts: along the path on alternating sides, and on the shoulders of the ramp
  let side = 1
  for (let z = pathStart + 2; z <= E - 2; z += 6) {
    const x = pathX.get(z) + 2 * side
    side = -side
    if (!meadow(x, z)) continue
    bp.set(x, 0, z, 'spruce_fence', T3L); bp.set(x, 1, z, 'spruce_fence', T3L); bp.set(x, 2, z, 'lantern', T3L)
  }
  for (let z = zf + 1; z <= rampEnd; z += 4) {
    for (const x of [-2, 2]) {
      const y = H[I(x, z)]
      if (bp.get(x, y, z) || (y > 0 && !bp.get(x, y - 1, z))) continue
      bp.set(x, y, z, 'cobblestone_wall', T3L); bp.set(x, y + 1, z, 'lantern', T3L)
    }
  }

  // cottages in the meadow: plank walls on a stone footing, log corner posts, steep gabled roof
  const trees = [] // [x, z] of everything trees have to keep away from
  const HOUSES = [
    { wall: 'spruce_planks', post: 'oak_log', roof: 'brick_stairs', ridge: 'bricks' },
    { wall: 'birch_planks', post: 'spruce_log', roof: 'dark_oak_stairs', ridge: 'dark_oak_planks' },
    { wall: 'white_terracotta', post: 'dark_oak_log', roof: 'spruce_stairs', ridge: 'spruce_planks' }
  ]
  const houses = []
  for (let n = 0, tries = 0; n < (P.houses || 0) && tries < 4000; tries++) {
    const cx = Math.round((rng() * 2 - 1) * (E - 7)); const cz = Math.round((rng() * 2 - 1) * (E - 7))
    const rot = rng() < 0.5; const flip = rng() < 0.5 ? 1 : -1
    let ok = houses.every(([hx, hz]) => Math.abs(hx - cx) > 12 || Math.abs(hz - cz) > 12)
    for (let dx = -6; dx <= 6 && ok; dx++) for (let dz = -6; dz <= 6 && ok; dz++) if (!meadow(cx + dx, cz + dz) || nearPath(cx + dx, cz + dz, 0)) ok = false
    if (!ok) continue
    const style = HOUSES[n % HOUSES.length]
    // local frame: ridge along lz, door in the gable at lz = +3
    const at = (lx, ly, lz, block, flags = T3) => { const z = lz * flip; bp.set(cx + (rot ? z : lx), ly, cz + (rot ? lx : z), block, flags) }
    const face = f => { // facing of a stair in the local frame -> world
      const [fx, fz] = { east: [1, 0], west: [-1, 0] }[f]
      const wx = rot ? fz : fx; const wz = rot ? fx : fz
      return wx > 0 ? 'east' : wx < 0 ? 'west' : wz > 0 ? 'south' : 'north'
    }
    for (let lx = -2; lx <= 2; lx++) {
      for (let lz = -3; lz <= 3; lz++) {
        if (Math.abs(lx) !== 2 && Math.abs(lz) !== 3) continue
        const corner = Math.abs(lx) === 2 && Math.abs(lz) === 3
        for (let y = 0; y <= 2; y++) {
          if (lx === 0 && lz === 3 && y <= 1) continue // door
          if (y === 1 && !corner && (lz === 0 || (lz === -3 && lx === 0))) at(lx, y, lz, 'glass_pane')
          else at(lx, y, lz, corner ? style.post : y === 0 ? 'cobblestone' : style.wall)
        }
      }
    }
    for (const lx of [-1, 1]) { at(lx, 0, 0, 'spruce_planks'); at(lx, 1, 0, 'shroomlight') }
    for (const lz of [-3, 3]) { for (let lx = -1; lx <= 1; lx++) at(lx, 3, lz, style.wall); at(0, 4, lz, style.wall) }
    for (let lz = -4; lz <= 4; lz++) {
      for (let i = 0; i < 3; i++) {
        at(-3 + i, 2 + i, lz, { name: style.roof, props: { facing: face('east'), half: 'bottom' } })
        at(3 - i, 2 + i, lz, { name: style.roof, props: { facing: face('west'), half: 'bottom' } })
      }
      at(0, 5, lz, style.ridge)
    }
    at(1, 5, -2, 'cobblestone'); at(1, 6, -2, 'cobblestone'); at(1, 7, -2, 'cobblestone_wall', T3L)
    at(0, 4, 4, { name: 'lantern', props: { hanging: 'true' } }, T3L)
    houses.push([cx, cz]); n++
    for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3], [0, 0]]) trees.push([cx + dx, cz + dz])
  }

  // trees outside the moat, in groves of one kind
  const farFromTrees = (x, z, r) => trees.every(([tx, tz]) => (tx - x) * (tx - x) + (tz - z) * (tz - z) >= r * r)
  for (let n = 0, tries = 0; n < P.outerTrees && tries < P.outerTrees * 60; tries++) {
    const x = Math.round((rng() * 2 - 1) * (E - 4)); const z = Math.round((rng() * 2 - 1) * (E - 4))
    const i = I(x, z)
    if (!meadow(x, z) || dist[i] < S[i] + 1.5 + P.moatW * 1.5 + 3 || nearPath(x, z, 3) || !farFromTrees(x, z, 5.5)) continue
    let clear = true
    for (let dx = -3; dx <= 3 && clear; dx++) for (let dz = -3; dz <= 3 && clear; dz++) if (isWet(x + dx, z + dz)) clear = false
    if (!clear) continue
    const g = noise(x, z, 30, 6) + (rng() - 0.5) * 0.25
    tree(bp, rng, g < 0.4 ? 'spruce' : g < 0.62 ? 'oak' : 'birch', x, 0, z, T3)
    trees.push([x, z]); n++
  }
  // a few small trees on the grassy parts of the hill
  for (let n = 0, tries = 0; n < P.hillTrees && tries < P.hillTrees * 80; tries++) {
    const x = Math.round((rng() * 2 - 1) * (E - 4)); const z = Math.round((rng() * 2 - 1) * (E - 4))
    const i = I(x, z)
    const h = H[i]
    if (!ext[i] || !grassTop[i] || h < 1 || h > PH - 1 || dist[i] < 4 || bp.get(x, h, z) || (z > 0 && Math.abs(x) < 9) || !farFromTrees(x, z, 6)) continue
    tree(bp, rng, rng() < 0.6 ? 'spruce' : 'birch', x, h, z, T3)
    trees.push([x, z]); n++
  }

  // flowers: patches of two kinds in the meadow, single ones on the hill
  const FLOWERS = ['poppy', 'dandelion', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'allium', 'pink_tulip', 'red_tulip', 'white_tulip', 'lily_of_the_valley']
  for (let n = 0, tries = 0; n < P.flowerPatches && tries < P.flowerPatches * 40; tries++) {
    const cx = Math.round((rng() * 2 - 1) * (E - 4)); const cz = Math.round((rng() * 2 - 1) * (E - 4))
    if (!meadow(cx, cz)) continue
    const kinds = [FLOWERS[Math.floor(rng() * FLOWERS.length)], FLOWERS[Math.floor(rng() * FLOWERS.length)], 'short_grass']
    const count = 8 + Math.floor(rng() * 7)
    for (let j = 0; j < count; j++) {
      const x = cx + Math.round((rng() + rng() - 1) * 3.5); const z = cz + Math.round((rng() + rng() - 1) * 3.5)
      if (meadow(x, z)) bp.set(x, 0, z, kinds[Math.floor(rng() * kinds.length)], T3L)
    }
    n++
  }
  for (let x = -E; x <= E; x++) {
    for (let z = -E; z <= E; z++) {
      const i = I(x, z)
      if (!grassTop[i] || rng() > 0.07) continue
      const h = H[i]
      const below = bp.get(x, h - 1, z)
      if (below && below.name === 'grass_block' && !bp.get(x, h, z)) bp.set(x, h, z, rng() < 0.4 ? 'short_grass' : FLOWERS[Math.floor(rng() * FLOWERS.length)], T3L)
    }
  }

  return { zf, rampEnd, bridge: zb2 >= zb1 ? [zb1, zb2] : null, houses: houses.length }
}

module.exports = { addTerrain, tree, makeNoise, picker }
