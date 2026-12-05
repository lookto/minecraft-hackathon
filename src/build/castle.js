// Procedural fairy-tale castle on a crag, designed to be placed block by block by flying bots.
//   tier 1: the castle on its rock plinth: curtain wall with an arcaded wall-walk, four round
//           corner towers, twin-towered gatehouse, keep with corner turrets and a tall spire,
//           cherry trees in the courtyard
//   tier 2 and 3 come from terrain.js: hill, ramp, moat, bridge, path, trees, flowers, lanterns
// Local coordinates: origin = centre, y = 0 is the first layer above the flat ground. The gate
// faces south (+z). The courtyard floor is at y = PH - 1, people walk at y = PH.
const { Blueprint } = require('./blueprint')
const { mulberry32 } = require('../common')
const { addTerrain, tree, picker } = require('./terrain')

const SIZES = {
  // W = half width of the curtain wall square, PH = height of the plinth, extent = half width of
  // the whole footprint including terrain
  small: { W: 15, PH: 3, wallH: 6, towerR: 4, towerH: 11, keep: 4, keepH: 12, spireR: 3, spireH: 7, trees: 9, skirt: 8, moatW: 3, extent: 43, outerTrees: 24, hillTrees: 4, flowerPatches: 14, houses: 0 },
  medium: { W: 22, PH: 6, wallH: 8, towerR: 5, towerH: 14, keep: 6, keepH: 18, spireR: 4, spireH: 10, trees: 13, skirt: 13, moatW: 5, extent: 64, outerTrees: 72, hillTrees: 10, flowerPatches: 30, houses: 4 },
  large: { W: 30, PH: 8, wallH: 10, towerR: 6, towerH: 18, keep: 8, keepH: 24, spireR: 5, spireH: 14, trees: 18, skirt: 16, moatW: 6, extent: 74, outerTrees: 140, hillTrees: 20, flowerPatches: 44, houses: 8 }
}

// sparseWater: only every second moat cell gets a bucket, the rest are dug and fill by themselves
function castle ({ size = 'medium', seed = 7, sparseWater = false } = {}) {
  const P = SIZES[size] || SIZES.medium
  const { W, wallH, PH } = P
  const y0 = PH // castle floor level
  const bp = new Blueprint()
  const rng = mulberry32(seed)

  const STONE = picker(rng, [['stone_bricks', 62], ['cracked_stone_bricks', 12], ['mossy_stone_bricks', 12], ['andesite', 7], ['cobblestone', 7]])
  const BASE = picker(rng, [['stone', 30], ['cobblestone', 24], ['andesite', 18], ['mossy_cobblestone', 16], ['cracked_stone_bricks', 12]])
  const ROOF = picker(rng, [['dark_prismarine', 78], ['prismarine_bricks', 22]])
  const FLOOR = picker(rng, [['spruce_planks', 70], ['dark_oak_planks', 30]])
  const PATH = picker(rng, [['cobblestone', 45], ['mossy_cobblestone', 20], ['andesite', 20], ['stone_bricks', 15]])
  const GLASS = 'light_blue_stained_glass_pane'
  const LIGHT = 'shroomlight'
  // rough rock below the castle floor, dressed stone above, mixed where they meet
  const wallMat = y => (y < PH - 1 || (y <= PH && rng() < 0.45)) ? BASE() : STONE()

  const put = (x, y, z, b, flags) => bp.set(x, y, z, typeof b === 'function' ? b(y) : b, flags)
  const box = (x1, y1, z1, x2, y2, z2, b, flags) => {
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) put(x, y, z, b, flags)
  }
  const clear = (x1, y1, z1, x2, y2, z2) => {
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) bp.delete(x, y, z)
  }
  const stair = (facing, half = 'bottom', name = 'stone_brick_stairs') => ({ name, props: { facing, half } })
  const LATE = { late: true }
  const HANGING = { name: 'lantern', props: { hanging: 'true' } }
  const inDisc = (dx, dz, r) => dx * dx + dz * dz <= (r + 0.5) * (r + 0.5)
  // calls fn(x, z, dx, dz) for every cell of a disc / ring
  const disc = (cx, cz, r, fn) => {
    const R = Math.ceil(r + 1)
    for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) if (inDisc(dx, dz, r)) fn(cx + dx, cz + dz, dx, dz)
  }
  const ring = (cx, cz, r, fn) => disc(cx, cz, r, (x, z, dx, dz) => { if (!inDisc(dx, dz, r - 1)) fn(x, z, dx, dz) })
  // direction from a ring cell towards the centre, along its dominant axis
  const towards = (dx, dz) => Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'west' : 'east') : (dz > 0 ? 'north' : 'south')
  const DIRS = { south: [0, 1], north: [0, -1], east: [1, 0], west: [-1, 0] }
  const OPPOSITE = { south: 'north', north: 'south', east: 'west', west: 'east' }

  // A window two panes high in a one block thick wall at (x, y, z) looking in direction `out`:
  // sill and hood outside, glowing blocks on a small ledge inside.
  function window (x, y, z, out, { trim = true } = {}) {
    const [ox, oz] = DIRS[out]
    put(x, y, z, GLASS); put(x, y + 1, z, GLASS)
    put(x - ox, y - 1, z - oz, FLOOR)
    put(x - ox, y, z - oz, LIGHT); put(x - ox, y + 1, z - oz, LIGHT)
    if (trim) {
      put(x + ox, y - 1, z + oz, stair(OPPOSITE[out], 'top'))
      put(x + ox, y + 2, z + oz, stair(OPPOSITE[out], 'bottom'))
    }
  }

  // Hollow cone roof with a flag pole on top, slightly concave like a witch's hat.
  function cone (cx, cz, R, yb, h, flagLen) {
    const rad = i => i >= h ? 0 : R * Math.pow(1 - i / h, 1.15)
    for (let i = 0; i < h; i++) {
      const ri = rad(i); const rn = rad(i + 1)
      disc(cx, cz, ri, (x, z, dx, dz) => {
        const covered = i + 1 < h && rn >= 1 && dx * dx + dz * dz <= (rn - 0.5) * (rn - 0.5)
        if (!covered) put(x, yb + i, z, ROOF)
      })
    }
    const top = yb + h
    for (let i = 0; i < 3; i++) put(cx, top + i, cz, 'spruce_fence', LATE)
    put(cx, top + 3, cz, 'end_rod', LATE)
    for (let i = 1; i <= flagLen; i++) for (let j = 1; j <= 2; j++) put(cx + i, top + j, cz, 'red_wool', LATE)
    return top
  }

  // Round tower from yb, h blocks high: wall ring, windows, corbelled eaves, cone roof.
  function tower (cx, cz, r, yb, h, { flagLen = 3, windows = [], windowsFrom = y0, coneK = 2.4 } = {}) {
    const top = yb + h - 1
    for (let y = yb; y <= top; y++) {
      disc(cx, cz, r - 1, (x, z) => bp.delete(x, y, z))
      ring(cx, cz, r, (x, z) => put(x, y, z, wallMat))
    }
    for (let wy = windowsFrom + 3; wy + 4 <= top; wy += 5) {
      for (const out of windows) window(cx + DIRS[out][0] * r, wy, cz + DIRS[out][1] * r, out, { trim: r >= 3 })
    }
    // corbels, a stone ring one block wider than the wall, a slab brim, then the roof
    ring(cx, cz, r + 1, (x, z, dx, dz) => {
      put(x, top - 1, z, stair(towards(dx, dz), 'top'))
      put(x, top, z, STONE)
    })
    ring(cx, cz, r + 2, (x, z) => put(x, top, z, 'dark_prismarine_slab[type=top]'))
    return cone(cx, cz, r + 1.6, top + 1, Math.round(r * coneK) + 1, flagLen)
  }

  // ---- courtyard floor -----------------------------------------------------
  box(-W + 1, PH - 1, -W + 1, W - 1, PH - 1, W - 1, 'grass_block')

  // ---- curtain walls -------------------------------------------------------
  // side: 0 south (+z), 1 north (-z), 2 east (+x), 3 west (-x)
  // t runs along the wall, d is the offset outwards from the wall line.
  // Outer face one block thick; the wall-walk behind it rests on an arcade on the courtyard side.
  const wallCell = (side, t, d) => [[t, W + d], [t, -W - d], [W + d, t], [-W - d, t]][side]
  const inward = ['north', 'south', 'west', 'east']
  const along = [['west', 'east'], ['west', 'east'], ['north', 'south'], ['north', 'south']] // towards -t, +t
  const walk = y0 + wallH - 1
  for (let side = 0; side < 4; side++) {
    for (let t = -W; t <= W; t++) {
      const [x, z] = wallCell(side, t, 0)
      for (let y = 0; y <= walk; y++) put(x, y, z, wallMat)
      const [x1, z1] = wallCell(side, t, -1); const [x2, z2] = wallCell(side, t, -2)
      put(x1, walk, z1, STONE)
      put(x2, walk, z2, STONE)
      const m = ((t % 4) + 4) % 4
      if (m === 0) for (let y = y0; y < walk; y++) put(x2, y, z2, STONE)
      else if (m === 1) put(x2, walk - 1, z2, stair(along[side][0], 'top'))
      else if (m === 3) put(x2, walk - 1, z2, stair(along[side][1], 'top'))
      // overhanging parapet on stair corbels
      const [ox, oz] = wallCell(side, t, 1)
      put(ox, walk, oz, stair(inward[side], 'top'))
      put(ox, walk + 1, oz, STONE)
      if (((t + 102) >> 1) & 1) {
        put(ox, walk + 2, oz, STONE)
        if (t % 8 === 0) put(ox, walk + 3, oz, 'lantern', LATE)
      }
      // buttresses
      if (t % 7 === 0 && Math.abs(t) < W - P.towerR - 1 && (side !== 0 || Math.abs(t) > 8)) {
        for (let y = 0; y < walk - 2; y++) put(ox, y, oz, wallMat)
        put(ox, walk - 2, oz, stair(inward[side], 'bottom'))
      }
    }
  }

  // ---- gatehouse (south) ---------------------------------------------------
  // A hollow box with a tunnel through it, flanked by two slender round turrets.
  const gz1 = W - 2; const gz2 = W + 2
  const gh = wallH + 4; const gTop = y0 + gh - 1
  clear(-4, 0, gz1, 4, walk + 3, gz2)
  for (let x = -4; x <= 4; x++) {
    for (let z = gz1; z <= gz2; z++) {
      const edge = Math.abs(x) === 4 || z === gz1 || z === gz2
      const ax = Math.abs(x)
      for (let y = 0; y <= gTop; y++) {
        if (y < PH - 1) { if (edge && z >= W) put(x, y, z, wallMat) } // below the floor only the outside
        else if (y === PH - 1) { if (edge && z >= W) put(x, y, z, wallMat); else put(x, y, z, ax <= 1 ? PATH : BASE) } else if (y <= y0 + 3) {
          if (ax <= 1) continue // passage
          if (edge || ax === 2) put(x, y, z, wallMat)
        } else if (edge || y === y0 + 4 || y === gTop) put(x, y, z, STONE)
      }
    }
  }
  for (let x = -1; x <= 1; x++) for (let z = gz1; z <= gz2; z++) put(x, PH - 1, z, PATH)
  for (const z of [gz1, gz2]) {
    put(-1, y0 + 3, z, stair('west', 'top'))
    put(1, y0 + 3, z, stair('east', 'top'))
  }
  for (let x = -1; x <= 1; x++) put(x, y0 + 3, gz2 - 1, 'iron_bars', LATE) // raised portcullis
  put(0, y0 + 5, gz2, GLASS); put(0, y0 + 6, gz2, GLASS)
  put(0, y0 + 5, gz2 - 1, LIGHT); put(0, y0 + 6, gz2 - 1, LIGHT)
  put(0, y0 + 4, gz2 + 1, stair('north', 'top'))
  for (let x = -5; x <= 5; x++) {
    for (let z = gz1 - 1; z <= gz2 + 1; z++) {
      if (Math.abs(x) !== 5 && z !== gz1 - 1 && z !== gz2 + 1) continue
      put(x, gTop, z, stair(x === 5 ? 'west' : x === -5 ? 'east' : z > W ? 'north' : 'south', 'top'))
      put(x, gTop + 1, z, STONE)
      if ((x + z + 100) & 1) put(x, gTop + 2, z, STONE)
    }
  }
  // lanterns hang only under full blocks, so their brackets are plain stone
  for (const x of [-2, 2]) { put(x, gTop, gz2 + 1, STONE); put(x, gTop - 1, gz2 + 1, HANGING, LATE) }
  put(0, y0 + 4, gz1 - 1, STONE)
  put(0, y0 + 3, gz1 - 1, HANGING, LATE)

  // ---- corner towers -------------------------------------------------------
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      tower(sx * W, sz * W, P.towerR, 0, PH + P.towerH, { windows: [sx > 0 ? 'east' : 'west', sz > 0 ? 'south' : 'north'] })
    }
  }
  // gate turrets
  for (const sx of [-1, 1]) {
    const top = tower(sx * 5, gz2, 2, 0, PH + gh + 3, { flagLen: 0, coneK: 2.8 })
    put(sx * 5, y0 + 5, gz2 + 3, 'red_wall_banner[facing=south]', LATE)
    put(sx * 5, top - 4 - Math.round(2 * 2.8), gz2 + 2, GLASS)
  }

  // ---- keep ----------------------------------------------------------------
  const k = P.keep; const KH = P.keepH; const kTop = y0 + KH - 1
  box(-k, PH - 1, -k, k, PH - 1, k, FLOOR)
  for (let y = y0; y <= kTop; y++) {
    for (let i = -k; i <= k; i++) {
      put(i, y, -k, STONE); put(i, y, k, STONE); put(-k, y, i, STONE); put(k, y, i, STONE)
    }
  }
  box(-k + 1, y0 + 5, -k + 1, k - 1, y0 + 5, k - 1, FLOOR) // ceiling of the hall
  box(-k + 1, kTop, -k + 1, k - 1, kTop, k - 1, STONE) // roof deck
  const o = Math.floor(k / 2)
  for (let s = 0; s + 5 < KH; s += 6) {
    for (const off of [-o, 0, o]) {
      window(off, y0 + s + 2, -k, 'north'); window(-k, y0 + s + 2, off, 'west'); window(k, y0 + s + 2, off, 'east')
      if (!(s === 0 && off === 0)) window(off, y0 + s + 2, k, 'south')
    }
  }
  clear(-1, y0, k, 1, y0 + 3, k) // door, facing the gate
  put(-1, y0 + 3, k, stair('west', 'top'))
  put(1, y0 + 3, k, stair('east', 'top'))
  for (const x of [-2, 2]) {
    put(x, y0 + 3, k + 1, STONE)
    put(x, y0 + 2, k + 1, HANGING, LATE)
  }
  for (let i = -k - 1; i <= k + 1; i++) {
    for (const [x, z, f] of [[i, -k - 1, 'south'], [i, k + 1, 'north'], [-k - 1, i, 'east'], [k + 1, i, 'west']]) {
      put(x, kTop, z, stair(f, 'top'))
      put(x, kTop + 1, z, STONE)
      if ((i + 100) & 1) put(x, kTop + 2, z, STONE)
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      tower(sx * k, sz * k, 3, y0, KH + 4, { flagLen: 0, windows: [sx > 0 ? 'east' : 'west', sz > 0 ? 'south' : 'north'], coneK: 2.6 })
    }
  }
  // central spire rising from the keep roof
  tower(0, 0, P.spireR, y0 + KH, P.spireH, { flagLen: 5, windows: ['north', 'south', 'east', 'west'], windowsFrom: y0 + KH - 1, coneK: 3.2 })

  // ---- courtyard -----------------------------------------------------------
  for (let z = k + 1; z < gz1; z++) for (let x = -1; x <= 1; x++) put(x, PH - 1, z, PATH)
  for (let z = k + 4; z < gz1 - 2; z += 5) {
    for (const x of [-2, 2]) { put(x, y0, z, 'spruce_fence', LATE); put(x, y0 + 1, z, 'lantern', LATE) }
  }
  const tp = P.trees
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) tree(bp, rng, 'cherry', sx * tp, y0, sz * tp)
  const blooms = ['pink_tulip', 'allium', 'azure_bluet', 'oxeye_daisy', 'short_grass']
  for (let n = 0; n < W * 2; n++) {
    const x = Math.round((rng() * 2 - 1) * (W - 4)); const z = Math.round((rng() * 2 - 1) * (W - 4))
    const below = bp.get(x, PH - 1, z)
    if (below && below.name === 'grass_block' && !bp.get(x, y0, z) && !bp.get(x, y0 + 1, z)) put(x, y0, z, blooms[n % blooms.length], LATE)
  }

  // ---- terrain and surroundings ---------------------------------------------
  addTerrain(bp, P, { seed, sparseWater })

  return bp
}

module.exports = { castle, SIZES }
