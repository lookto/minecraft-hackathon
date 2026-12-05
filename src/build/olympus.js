// Mount Olympus: a terraced marble mountain with the temple of Zeus on the summit, the places of
// the gods on the terraces, the Underworld and the Labyrinth inside the rock, a harbour at the foot.
//   tier 1: the mountain (cliffs, terraces, parapets, the processional stairs from the plot edge to
//           the summit, piers inside the hollow rock), the temple of Zeus and the seated Zeus
//   tier 2: Underworld, Labyrinth, rock-cut shrines, stoa, theatre, waterfalls, harbour, trireme,
//           colossus and the other large figures
//   tier 3: thrones' symbols, furniture, trees, vineyards, flowers, lamps, small scenes
// Local coordinates: origin = centre of the plot, y = 0 is the first layer above the flat ground.
// South is +z: the avenue starts at (0, 0, 61) and the temple front looks south.
//
// The mountain is a stack of K levels, each Hs high. Level k is a rounded rectangle with a straight
// south front at z = S[k]; people walk on terrace k at y = Hs k. Flight k (terrace k -> k + 1) runs
// along the south front of level k + 1, alternately to the east and to the west.
const { Blueprint, unsupported, buried, patterns, patternGroup } = require('./blueprint')
const { mulberry32 } = require('../common')
const { makeNoise } = require('./terrain')
const { walk, lightMap } = require('./walk')

const LIM = 61
const MAX_Y = 125
const SIZES = {
  // K levels of height Hs; S1: south front of the base; T1: depth of the first terrace;
  // cols: columns along the temple; Hc: their height; zeus: scale of the figure (1 = 22 tall);
  // thick: thickness of the cliffs; under: half width and depth of the Underworld; maze: cells
  small: { K: 5, Hs: 8, S1: 44, T1: 14, cols: 6, Hc: 10, zeus: 0.65, thick: 1, under: [26, 38], maze: 10, density: 0.6 },
  medium: { K: 6, Hs: 10, S1: 46, T1: 14, cols: 6, Hc: 12, zeus: 0.8, thick: 1, under: [46, 90], maze: 18, density: 0.85 },
  large: { K: 6, Hs: 12, S1: 48, T1: 14, cols: 7, Hc: 15, zeus: 1, thick: 2, under: [46, 96], maze: 22, density: 1 }
}
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const NOT_FULL = /stairs|slab|_wall$|fence|pane$|iron_bars|chain|lantern|carpet|candle|torch|banner|skull|head$|pot$|button|lever|trapdoor|rod$|cluster|cobweb|vein|campfire|anvil|lectern|grindstone|cauldron|brewing_stand|bell$|beacon|leaves|tulip|poppy|dandelion|bluet|daisy|cornflower|allium|lily_of_the_valley|chest/
const GODS = [
  ['Hera', 'purple_concrete', 'emerald_block', 'decorated_pot'],
  ['Poseidon', 'prismarine_bricks', 'sea_lantern', { name: 'lightning_rod', props: { facing: 'up' } }],
  ['Demeter', 'hay_block', 'melon', 'composter'],
  ['Athena', 'polished_andesite', 'iron_block', { name: 'lightning_rod', props: { facing: 'up' } }],
  ['Apollo', 'gold_block', 'glowstone', 'note_block'],
  ['Artemis', 'moss_block', 'pearlescent_froglight', 'spruce_leaves'],
  ['Ares', 'redstone_block', 'anvil', 'iron_bars'],
  ['Aphrodite', 'pink_concrete', 'cherry_leaves', 'pearlescent_froglight'],
  ['Hephaestus', 'polished_blackstone', 'magma_block', 'blast_furnace'],
  ['Hermes', 'waxed_copper_block', 'white_wool', 'gold_block'],
  ['Dionysus', 'purple_wool', 'barrel', 'flowering_azalea_leaves'],
  ['Hestia', 'bricks', 'campfire', 'terracotta']
]

function olympus ({ size = 'medium', seed = 7 } = {}) {
  const P = SIZES[size] || SIZES.medium
  const { K, Hs } = P
  const TH = P.thick
  const bp = new Blueprint()
  const rng = mulberry32((seed ^ 0x01795) >>> 0)
  const noise = makeNoise(seed + 311)
  const mod = (a, n) => ((a % n) + n) % n
  const pick = list => list[Math.floor(rng() * list.length)]

  // ---- levels ------------------------------------------------------------------
  const NN = k => -60 + 3 * (k - 1)
  const AA = k => Math.round(55 - 35 * (k - 1) / (K - 1))
  const SK = NN(K) + 5 * P.cols + 10 // the summit is as deep as the temple needs
  const S = [LIM + 1, P.S1, P.S1 - P.T1]
  for (let k = 3; k <= K; k++) S[k] = Math.round(S[2] + (SK - S[2]) * (k - 2) / (K - 2))
  const W = 2 * LIM + 1
  const lv = new Int8Array(W * W)
  const L = (x, z) => Math.abs(x) > LIM || Math.abs(z) > LIM ? 0 : lv[(x + LIM) * W + z + LIM]
  function inLevel (k, x, z) {
    if (z > S[k] || z < NN(k)) return false
    const soft = z < S[k] - 6 // only the south front is straight
    if (Math.abs(x) > AA(k) - (soft ? Math.floor(noise(z, k * 50, 7, k) * 3.99) : 0)) return false
    if (z < NN(k) + Math.floor(noise(x, k * 50, 7, k + 20) * 2.99)) return false
    const r = 9; const cx = AA(k) - r; const cz = NN(k) + r
    return !(Math.abs(x) > cx && z < cz && (Math.abs(x) - cx) ** 2 + (cz - z) ** 2 > r * r)
  }
  // lowest / highest level within Chebyshev distance r
  const low = (x, z, r) => { let m = 99; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) m = Math.min(m, L(x + a, z + b)); return m }
  const high = (x, z, r) => { let m = 0; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) m = Math.max(m, L(x + a, z + b)); return m }
  for (let k = 1; k <= K; k++) {
    const next = []
    for (let x = -LIM; x <= LIM; x++) for (let z = -LIM; z <= LIM; z++) if (inLevel(k, x, z) && (k === 1 || low(x, z, 3) >= k - 1)) next.push((x + LIM) * W + z + LIM)
    for (const i of next) lv[i] = k
  }
  const dLow = (x, z) => { const l = L(x, z); for (let d = 1; d <= 4; d++) if (low(x, z, d) < l) return d; return 5 }
  const dHigh = (x, z) => { const l = L(x, z); for (let d = 1; d <= 4; d++) if (high(x, z, d) > l) return d; return 5 }
  const edge = (x, z) => N4.some(([a, b]) => L(x + a, z + b) < L(x, z))

  // ---- drawing helpers -------------------------------------------------------------
  const key = (x, y, z) => `${x},${y},${z}`
  const carve = new Set() // cells the mountain (tier 1) leaves open: rooms and their doors
  const ok = (x, y, z) => Math.abs(x) <= LIM && Math.abs(z) <= LIM && y >= -1 && y <= MAX_Y
  const put = (x, y, z, b, flags) => { // overwrites the current tier, never an earlier one
    if (!ok(x, y, z) || (bp.tier === 1 && carve.has(key(x, y, z)))) return
    const cur = bp.get(x, y, z)
    if (cur && cur.tier < bp.tier) return
    bp.set(x, y, z, b, flags)
  }
  const add = (x, y, z, b, flags) => { if (!ok(x, y, z) || bp.get(x, y, z) || (bp.tier === 1 && carve.has(key(x, y, z)))) return false; bp.set(x, y, z, b, flags); return true }
  const swap = (x, y, z, name) => { const e = bp.get(x, y, z); if (e && e.action === 'place') { e.name = name; delete e.props } }
  const solid = (x, y, z) => { const e = bp.get(x, y, z); return e ? e.action === 'place' && !NOT_FULL.test(e.name) : y < 0 }
  const free = (x, y, z, h = 2) => { for (let i = 0; i < h; i++) if (bp.get(x, y + i, z)) return false; return true }
  const LATE = { late: true }
  const stairs = (name, facing, half = 'bottom') => ({ name, props: { facing, half } })
  const slab = (name, type = 'bottom') => ({ name, props: { type } })
  const PILLAR = { name: 'quartz_pillar', props: { axis: 'y' } }
  const DARKPILLAR = { name: 'polished_basalt', props: { axis: 'y' } }
  const ROD = { name: 'lightning_rod', props: { facing: 'up' } }
  const hang = name => ({ name, props: { hanging: 'true' } })
  const box = (x1, x2, y1, y2, z1, z2, b, fn = put) => { for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) fn(x, y, z, typeof b === 'function' ? b(x, y, z) : b) }
  // surfaces that are not meant to be walked on: tops of statues, roofs, trees, rigging
  const notFloor = []
  const noFloor = (name, x1, y1, z1, x2, y2, z2) => notFloor.push({ name, min: [Math.min(x1, x2), y1, Math.min(z1, z2)], max: [Math.max(x1, x2), y2, Math.max(z1, z2)] })
  // a figure made of boxes [x1, x2, y1, y2, z1, z2, material]; sx mirrors it, f scales it
  function sculpt (name, ox, oy, oz, list, mats, { sx = 1, sz = 1, f = 1, swapXZ = false } = {}) {
    const lo = v => Math.floor(v * f); const hi = v => Math.ceil(v * f)
    let top = oy; let r = 0
    for (const [x1, x2, y1, y2, z1, z2, m] of list) {
      const mat = mats[m] || m
      for (let x = lo(x1); x <= hi(x2); x++) {
        for (let y = lo(y1); y <= hi(y2); y++) {
          for (let z = lo(z1); z <= hi(z2); z++) {
            const [a, b] = swapXZ ? [z * sz, x * sx] : [x * sx, z * sz]
            put(ox + a, oy + y, oz + b, typeof mat === 'function' ? mat() : mat)
            top = Math.max(top, oy + y); r = Math.max(r, Math.abs(a), Math.abs(b))
          }
        }
      }
    }
    noFloor(name, ox - r, oy + 1, oz - r, ox + r, top + 2, oz + r)
    return top
  }
  const mix = table => { const total = table.reduce((s, [, w]) => s + w, 0); return () => { let r = rng() * total; for (const [n, w] of table) if ((r -= w) < 0) return n; return table[0][0] } }
  const DARKROCK = mix([['stone', 40], ['andesite', 25], ['cobblestone', 12], ['tuff', 13], ['mossy_cobblestone', 10]])
  const WHITEROCK = mix([['calcite', 45], ['diorite', 40], ['white_concrete', 8], ['polished_diorite', 7]])
  const rock = (x, y, z) => {
    if ((y + Math.floor(noise(x + z, y, 9, 3) * 5)) % 6 === 0) return rng() < 0.5 ? 'andesite' : 'smooth_stone' // strata
    return rng() < 0.22 + 0.7 * y / (Hs * K) ? WHITEROCK() : DARKROCK()
  }
  const MARBLE = mix([['quartz_bricks', 60], ['quartz_block', 25], ['smooth_quartz', 15]])
  const UNDER = mix([['deepslate_tiles', 30], ['cobbled_deepslate', 25], ['blackstone', 20], ['smooth_basalt', 15], ['soul_soil', 10]])
  const DEEP = mix([['deepslate', 45], ['cobbled_deepslate', 25], ['blackstone', 20], ['tuff', 10]])
  const MAZE = mix([['stone_bricks', 50], ['mossy_stone_bricks', 25], ['cracked_stone_bricks', 15], ['chiseled_stone_bricks', 10]])
  const BRONZE = mix([['waxed_copper_block', 40], ['waxed_exposed_copper', 35], ['waxed_weathered_copper', 25]])
  const FLOWERS = ['poppy', 'cornflower', 'allium', 'dandelion', 'oxeye_daisy', 'azure_bluet', 'red_tulip', 'pink_tulip']
  const WHITEFLOWERS = ['white_tulip', 'oxeye_daisy', 'lily_of_the_valley', 'azure_bluet']
  const railName = y => y < Hs * 2 + 1 ? 'stone_brick_wall' : 'diorite_wall'

  // ---- plan: what is cut into the rock (known before the mountain is built) --------------
  const noRail = new Set()
  const rooms = [] // { name, cells: Map, yw, yc, ... }
  const cellMap = () => { const m = new Map(); m.put = (x, z) => m.set(`${x},${z}`, [x, z]); return m }
  const openUp = (x, z, y1, y2) => { for (let y = y1; y <= y2; y++) carve.add(key(x, y, z)) }

  // the Underworld: on the ground, inside level 1
  const U = { name: 'Underworld', cells: cellMap(), yw: 0, yc: Hs - 1, zf: S[1] }
  U.x1 = -P.under[0]; U.x2 = P.under[0]; U.z2 = S[1] - TH; U.z1 = Math.max(NN(1) + 5, U.z2 - P.under[1])
  for (let x = U.x1; x <= U.x2; x++) for (let z = U.z1; z <= U.z2; z++) if (low(x, z, TH + 1) >= 1) U.cells.put(x, z)
  for (let x = -10; x <= -6; x++) for (let z = U.z2 - 1; z <= S[1]; z++) { U.cells.put(x, z); openUp(x, z, 0, Math.min(4, Hs - 3)) }
  rooms.push(U)

  // the Labyrinth: on the level of terrace 1, inside level 2
  const M = { name: 'Labyrinth', cells: cellMap(), yw: Hs, yc: 2 * Hs - 1, zf: S[2] }
  M.n = P.maze
  M.z0 = S[2] - TH - 3; if (mod(M.z0, 2)) M.z0--
  M.x0 = 6 - M.n; if (mod(M.x0, 2)) M.x0--
  M.xe = M.x0 + 1 + 2 * Math.floor(M.n / 2) // the entrance column
  for (let i = 1; i < 2 * M.n; i++) for (let j = 1; j < 2 * M.n; j++) M.cells.put(M.x0 + i, M.z0 - j)
  M.cells.put(M.xe, M.z0)
  for (let x = M.xe - 1; x <= M.xe + 1; x++) for (let z = M.z0 + 1; z <= S[2]; z++) { M.cells.put(x, z); if (z > S[2] - TH) openUp(x, z, Hs, Hs + 3) }
  rooms.push(M)

  // rock-cut shrines: a room behind the front of level k + 1, open to terrace k
  const cursor = {}
  function slot (k, side, w) { // the next free centre on that front, or null
    const id = `${k},${side}`
    const flightSide = k % 2 === 0 ? 1 : -1
    const start = cursor[id] !== undefined ? cursor[id] : (side === flightSide ? Hs + 9 : 5)
    let xc = start + w + 1
    while (mod(xc, 8) !== 4) xc++
    if (xc + w + 1 > AA(k + 1) - 6 || k >= K) return null
    cursor[id] = xc + w + 4
    return side * xc
  }
  const shrines = []
  function shrine (name, k, side, w, d, theme) {
    const xc = slot(k, side, w)
    if (xc === null) return null
    const h = Math.min(6, Hs - 4)
    const r = { name, theme, k, xc, w, h, cells: cellMap(), yw: Hs * k, yc: Hs * k + h, zf: S[k + 1] }
    r.z2 = r.zf - TH; r.z1 = r.z2 - d + 1
    for (let x = xc - w; x <= xc + w; x++) for (let z = r.z1; z <= r.z2; z++) { if (low(x, z, TH + 1) < k + 1 && z < r.z2) return null }
    for (let x = xc - w; x <= xc + w; x++) {
      for (let z = r.z1; z <= r.zf; z++) {
        if (z > r.z2 && Math.abs(x - xc) === w) continue // the front keeps a jamb on each side
        r.cells.put(x, z); openUp(x, z, r.yw, r.yw + h - (z > r.z2 ? 2 : 1))
      }
    }
    rooms.push(r); shrines.push(r)
    return r
  }
  shrine('Forge of Hephaestus', 2, -1, 5, 8, 'forge')
  shrine('Shrine of Athena', 2, -1, 3, 6, 'athena')
  shrine('Oracle of Apollo', 2, 1, 3, 6, 'apollo')
  shrine('Shrine of Poseidon', 3, 1, 4, 6, 'poseidon')
  shrine('Shrine of Artemis', 4, -1, 3, 5, 'artemis')
  shrine('Shrine of Hermes', 3, 1, 3, 5, 'hermes')

  // waterfalls down the east and west sides
  const falls = []
  for (const s of [-1, 1]) {
    for (let k = 1; k <= K; k++) {
      for (let z = -23; z <= -21; z++) {
        let xe = 0
        while (L(s * (xe + 1), z) >= k) xe++
        if (!xe) continue
        falls.push({ s, k, z, x: s * xe })
        noRail.add(`${s * xe},${z}`)
      }
    }
  }

  // ---- tier 1: the mountain ---------------------------------------------------------
  bp.tier = 1
  function mountain () {
    for (let x = -LIM; x <= LIM; x++) {
      for (let z = -LIM; z <= LIM; z++) {
        const l = L(x, z)
        if (!l) continue
        const top = Hs * l - 1
        const south = l === K || z > S[l + 1]
        let name
        if (south) name = edge(x, z) || mod(x, 6) === 0 ? 'smooth_stone' : (x + z) & 1 ? 'polished_diorite' : rng() < 0.2 ? 'calcite' : 'diorite'
        else name = noise(x, z, 6, 40 + l) > 0.5 && dLow(x, z) > 1 ? 'grass_block' : rock(x, top, z)
        put(x, top, z, name)
        const m = low(x, z, TH)
        if (m < l) for (let y = m ? Hs * m - 1 : 0; y < top; y++) put(x, y, z, rock(x, y, z))
        // piers carry the terraces from the ground
        if (mod(x, 8) === 0 && mod(z, 8) === 0) {
          for (let y = 0; y < top; y++) { if (carve.has(key(x, y, z))) break; add(x, y, z, y < Hs - 1 ? DARKPILLAR : 'stone_bricks') }
        }
      }
    }
  }

  // flight k: from terrace k (the ground for k = 0) up to terrace k + 1, three wide, with a
  // stepped side wall and a landing
  const flights = []
  function flight (k) {
    const dir = k % 2 === 0 ? 1 : -1
    const base = Hs * k
    const zf = S[k + 1]
    const face = dir > 0 ? 'east' : 'west'
    for (let i = 0; i <= Hs + 2; i++) {
      const x = dir * (2 + i)
      const h = Math.min(i, Hs - 1)
      for (let r = 1; r <= 4; r++) {
        const z = zf + r
        if (i === Hs + 2) { for (let y = base; y <= base + Hs; y++) put(x, y, z, 'stone_bricks'); if (r < 4) put(x, base + Hs + 1, z, railName(base + Hs)); continue }
        for (let y = base; y < base + h; y++) put(x, y, z, r === 4 || y === base + h - 1 ? 'stone_bricks' : rock(x, y, z))
        if (r === 4) { put(x, base + h, z, 'stone_bricks'); put(x, base + h + 1, z, 'chiseled_stone_bricks'); put(x, base + h + 2, z, railName(base + Hs)) } else put(x, base + h, z, i < Hs ? stairs('stone_brick_stairs', face) : 'smooth_stone')
      }
      if (i >= Hs - 1) noRail.add(`${x},${zf}`)
    }
    flights.push({ k, dir, x1: dir * 2, x2: dir * (Hs + 4), z1: zf + 1, z2: zf + 4 })
  }

  function parapets () {
    for (let x = -LIM; x <= LIM; x++) {
      for (let z = -LIM; z <= LIM; z++) {
        const l = L(x, z)
        if (!l || !edge(x, z) || noRail.has(`${x},${z}`)) continue
        add(x, Hs * l, z, railName(Hs * l))
      }
    }
  }

  // ---- tier 1: the temple of Zeus -------------------------------------------------------
  const T = {}
  function temple () {
    const n = P.cols; const Hc = P.Hc
    const y0 = Hs * K
    const zS = S[K] - 5; const zN = zS - 5 * (n - 1) - 7 // outer rows of the steps
    const Y = y0 + 3 // people walk here
    const zs = zS - 3; const zNp = zN + 3 // outer rows of the platform
    Object.assign(T, { Y, zS, zN, zs, zNp, Hc, czS: zs - 6, czN: zNp + 5, ye: Y + Hc + 3 })
    // three steps on all sides, the platform on top
    for (let x = -16; x <= 16; x++) {
      for (let z = zN; z <= zS; z++) {
        const ds = zS - z; const dn = z - zN; const dw = x + 16; const de = 16 - x
        const d = Math.min(ds, dn, dw, de)
        if (d >= 3) { put(x, y0, z, 'stone'); put(x, y0 + 1, z, 'stone'); put(x, y0 + 2, z, mod(x, 5) === 0 || mod(z - zs, 5) === 0 ? 'quartz_bricks' : 'smooth_quartz'); continue }
        for (let y = y0; y < y0 + d; y++) put(x, y, z, 'quartz_block')
        put(x, y0 + d, z, stairs('smooth_quartz_stairs', d === ds ? 'north' : d === dn ? 'south' : d === dw ? 'east' : 'west'))
      }
    }
    // columns, two by two blocks, with a slab capital
    const colX = [-13, -8, -3, 2, 7, 12]
    const colZ = []
    for (let j = 0; j < n; j++) colZ.push(zs - 5 * j)
    T.colZ = colZ
    for (const cx of colX) {
      for (const cz of colZ) {
        if (cx !== -13 && cx !== 12 && cz !== colZ[0] && cz !== colZ[n - 1]) continue
        for (let dx = 0; dx <= 1; dx++) for (let dz = -1; dz <= 0; dz++) for (let y = Y; y < Y + Hc; y++) put(cx + dx, y, cz + dz, y === Y || y === Y + Hc - 1 ? 'chiseled_quartz_block' : PILLAR)
        for (let dx = -1; dx <= 2; dx++) for (let dz = -2; dz <= 1; dz++) add(cx + dx, Y + Hc - 1, cz + dz, slab('smooth_quartz_slab', 'top'))
      }
    }
    // entablature: architrave, frieze with blue triglyphs and gold metopes, cornice
    for (let x = -14; x <= 14; x++) {
      for (let z = zNp - 1; z <= zs + 1; z++) {
        const inside = Math.abs(x) <= 13 && z >= zNp && z <= zs
        if (!inside) { put(x, Y + Hc + 2, z, slab('smooth_quartz_slab', 'top')); continue }
        const outer = Math.abs(x) === 13 || z === zs || z === zNp
        if (!outer && Math.abs(x) < 12 && z < zs - 1 && z > zNp + 1) continue
        const along = Math.abs(x) === 13 ? z : x
        put(x, Y + Hc, z, 'smooth_quartz')
        put(x, Y + Hc + 1, z, !outer ? 'quartz_bricks' : mod(along, 4) === 0 ? 'lapis_block' : mod(along, 4) === 2 ? 'gold_block' : 'chiseled_quartz_block')
        put(x, Y + Hc + 2, z, 'smooth_quartz')
      }
    }
    // cella
    const doorH = Math.min(8, Hc - 3)
    for (let x = -8; x <= 8; x++) {
      for (let z = T.czN; z <= T.czS; z++) {
        if (Math.abs(x) < 8 && z > T.czN && z < T.czS) continue
        for (let y = Y; y <= Y + Hc + 1; y++) {
          if (z === T.czS && Math.abs(x) <= 2 && y < Y + doorH) continue
          put(x, y, z, y === Y ? 'polished_diorite' : y === Y + doorH ? 'chiseled_quartz_block' : MARBLE())
        }
      }
    }
    T.open = { x: 7, z2: T.czN + Math.ceil(14 * P.zeus) + 1 } // no ceiling over the figure
    for (let z = T.czS - 4; z > T.open.z2 + 1; z -= 5) for (const x of [-5, 5]) for (let y = Y; y <= Y + Hc + 1; y++) put(x, y, z, y === Y || y === Y + Hc + 1 ? 'chiseled_quartz_block' : PILLAR)
    // coffered ceiling
    for (let x = -11; x <= 11; x++) {
      for (let z = zNp + 2; z <= zs - 2; z++) {
        if (Math.abs(x) <= T.open.x && z > T.czN && z <= T.open.z2) continue
        add(x, Y + Hc + 2, z, mod(x, 3) === 0 || mod(z, 3) === 0 ? 'quartz_bricks' : 'lapis_block')
      }
    }
  }
  const roofTop = x => { const i = 14 - Math.abs(x); return T.ye + (i >> 1) } // y of the highest roof block
  function roof () {
    const { ye, zs, zNp } = T
    for (let z = zNp - 1; z <= zs + 1; z++) {
      for (let x = -14; x <= 14; x++) {
        const i = 14 - Math.abs(x); const yb = ye + (i >> 1)
        if (i % 2 === 0) { if (i >= 2) put(x, yb - 1, z, 'bricks'); put(x, yb, z, slab('brick_slab')) } else put(x, yb, z, 'bricks')
      }
    }
    // pediments and the trusses behind them
    for (const z of T.colZ.concat([zNp])) {
      const front = z === zs || z === zNp
      for (let x = -13; x <= 13; x++) {
        const i = 14 - Math.abs(x)
        const under = i % 2 === 0 ? ye + (i >> 1) - 2 : ye + (i >> 1) - 1
        for (let y = ye; y <= under; y++) {
          if (!front) { if (Math.abs(x) > T.open.x || z > T.open.z2) add(x, y, z, 'quartz_bricks'); continue }
          const figure = (y === ye && mod(x, 3) === 0 && Math.abs(x) <= 9) || (x === 0 && y <= ye + 3) || (Math.abs(x) === 1 && y === ye + 2)
          put(x, y, z, y === under || y === ye + 6 ? 'smooth_quartz' : figure ? 'gold_block' : 'lapis_block')
        }
      }
    }
    noFloor('roof of the temple', -15, T.Y + 3, zNp - 2, 15, MAX_Y, zs + 2)
  }

  function zeus () {
    const f = P.zeus
    const { Y, czN } = T
    const SKIN = mix([['smooth_quartz', 60], ['bone_block', 25], ['calcite', 15]])
    const mats = { throne: () => rng() < 0.15 ? 'gold_block' : 'polished_diorite', gold: 'gold_block', robe: () => rng() < 0.12 ? 'raw_gold_block' : 'gold_block', skin: SKIN, hair: 'white_concrete' }
    const top = sculpt('Zeus', 0, Y, czN + 1, [
      [-5, 5, 0, 5, 0, 8, 'throne'], [-5, 5, 6, 18, 0, 1, 'throne'], [-5, -5, 6, 8, 2, 8, 'gold'], [5, 5, 6, 8, 2, 8, 'gold'],
      [-4, 4, 6, 8, 2, 10, 'robe'], [-4, -1, 2, 5, 9, 11, 'robe'], [1, 4, 2, 5, 9, 11, 'robe'], [-4, -1, 0, 1, 9, 13, 'skin'], [1, 4, 0, 1, 9, 13, 'skin'],
      [-3, 3, 9, 11, 2, 6, 'robe'], [-3, 3, 12, 16, 2, 6, 'skin'], [-4, 4, 15, 16, 2, 6, 'skin'], [1, 4, 12, 16, 2, 6, 'robe'],
      [-2, 2, 17, 21, 2, 6, 'skin'], [-2, 2, 20, 22, 1, 5, 'hair'], [-2, 2, 15, 17, 6, 7, 'hair'], [-3, 3, 21, 21, 1, 6, 'gold'],
      [-6, -5, 13, 16, 3, 5, 'skin'], [-6, -5, 17, 20, 3, 5, 'skin'], [5, 6, 12, 15, 3, 5, 'skin'], [5, 6, 10, 11, 3, 10, 'skin']
    ], mats, { f })
    for (const sx of [-1, 1]) put(sx * Math.max(1, Math.round(f)), Y + Math.round(19 * f), czN + 1 + Math.ceil(6 * f), 'lapis_block') // eyes
    // the bolt: a beacon on the raised fist, its beam inside a shaft of yellow glass and gold
    const bx = Math.max(-6, Math.floor(-5.5 * f)); const bz = czN + 1 + Math.round(4 * f); const by = Y + Math.ceil(20 * f) + 1
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        put(bx + dx, by, bz + dz, 'iron_block')
        if (dx || dz) put(bx + dx, by + 1, bz + dz, 'yellow_stained_glass')
        if ((dx === 0) !== (dz === 0)) put(bx + dx, by + 2, bz + dz, 'gold_block')
      }
    }
    put(bx, by + 1, bz, 'beacon')
    const peak = Math.max(roofTop(bx), by + 4)
    for (let y = by + 2; y <= peak; y++) {
      const e = bp.get(bx, y, bz)
      if (e && e.tier === 1) bp.delete(bx, y, bz)
      put(bx, y, bz, 'yellow_stained_glass')
      if (y > by + 2 && y < roofTop(bx) - 1) put(bx + (y % 2 ? 1 : -1), y, bz, 'gold_block')
    }
    T.bolt = { x: bx, y: by, z: bz }
    // sceptre in the left hand
    const sx = Math.min(6, Math.ceil(6 * f)); const sz = czN + 1 + Math.ceil(10 * f)
    for (let y = Y; y <= Y + Math.round(18 * f); y++) put(sx, y, sz, y % 5 === 0 ? 'gold_block' : PILLAR)
    T.sceptre = [sx, Y + Math.round(18 * f) + 1, sz]
    T.zeusTop = top
  }

  // the twelve thrones around the cella, each set into the wall in the colour of its god
  const thrones = []
  function throneSeats () {
    const { Y, czN, czS, colZ } = T
    const spots = []
    for (let j = 1; j < colZ.length - 2; j++) for (const s of [-1, 1]) spots.push([s * 8, colZ[j] - 3, s, 0])
    for (const x of [-6, -2, 2, 6]) spots.push([x, czN, 0, -1])
    for (const x of [-6, 6]) spots.push([x, czS, 0, 1])
    spots.slice(0, 12).forEach(([wx, wz, nx, nz], i) => {
      const [name, mat] = GODS[i]
      const tx = nz ? 1 : 0; const tz = nx ? 1 : 0
      for (let y = Y + 1; y <= Y + 3; y++) for (let a = -1; a <= 1; a++) if (a === 0 || y === Y + 3) swap(wx + a * tx, y, wz + a * tz, mat)
      swap(wx, Y + 4, wz, 'gold_block')
      put(wx + nx, Y, wz + nz, stairs('quartz_stairs', nx > 0 ? 'west' : nx < 0 ? 'east' : nz > 0 ? 'north' : 'south'))
      for (const a of [-1, 1]) put(wx + nx + a * tx, Y, wz + nz + a * tz, mat)
      thrones.push({ name, i, x: wx + nx, z: wz + nz, tx, tz })
    })
  }

  // ---- tier 2: rooms in the rock -----------------------------------------------------
  function enclose (r, floor, wall, ceil) {
    for (const [x, z] of r.cells.values()) {
      add(x, r.yw - 1, z, floor(x, z)); add(x, r.yc, z, ceil(x, z))
      for (const [dx, dz] of N4) {
        const a = x + dx; const b = z + dz
        if (r.cells.has(`${a},${b}`) || b > r.zf) continue // the mouth stays open
        for (let y = r.yw - 1; y <= r.yc; y++) add(a, y, b, wall(a, y, b))
      }
    }
  }
  const inRoom = (r, x, z) => r.cells.has(`${x},${z}`)

  function underworld () {
    enclose(U, UNDER, DEEP, DEEP)
    const zr = U.z2 - 10 // the Styx
    U.zr = zr
    for (let x = U.x1 + 2; x <= U.x2 - 2; x++) {
      for (let z = zr - 2; z <= zr + 2; z++) {
        if (!inRoom(U, x, z)) continue
        if (x >= -10 && x <= -6) { put(x, -1, z, 'polished_blackstone_bricks'); if (x === -10 || x === -6) put(x, 0, z, 'polished_blackstone_brick_wall'); continue }
        if (bp.get(x, 0, z) || N4.some(([a, b]) => !inRoom(U, x + a, z + b))) continue
        bp.water(x, -1, z, { tier: 2 })
      }
    }
    for (let z = U.z1 + 6; z <= S[1]; z++) for (let x = -9; x <= -7; x++) if (inRoom(U, x, z) && (z < zr - 2 || z > zr + 2)) put(x, -1, z, 'polished_blackstone_bricks')
    // Charon's boat at the south bank
    const bx = 2
    for (let i = 0; i <= 6; i++) {
      for (let j = 0; j <= 2; j++) {
        if ((i === 0 || i === 6) && j !== 1) continue
        const x = bx + i; const z = zr + j
        bp.set(x, -1, z, 'dark_oak_planks', { tier: 2 })
        if (i === 0 || i === 6 || j === 0) put(x, 0, z, i === 6 ? 'dark_oak_planks' : slab('dark_oak_slab'))
      }
    }
    put(bx + 6, 1, zr + 1, 'dark_oak_fence', LATE); put(bx + 6, 2, zr + 1, 'soul_lantern', LATE)
    // Cerberus guards the far bank
    sculpt('Cerberus', -2, 0, zr - 12, [[-1, 1, 1, 3, 0, 5, 'b'], [-1, -1, 0, 0, 0, 0, 'b'], [1, 1, 0, 0, 0, 0, 'b'], [-1, -1, 0, 0, 5, 5, 'b'], [1, 1, 0, 0, 5, 5, 'b'], [-3, -2, 2, 4, 5, 7, 'b'], [-1, 1, 3, 5, 6, 8, 'b'], [2, 3, 2, 4, 5, 7, 'b'], [0, 0, 2, 3, -2, -1, 'b']], { b: mix([['blackstone', 50], ['polished_blackstone', 30], ['gilded_blackstone', 20]]) })
    for (const [x, y, z] of [[-3, 4, 7], [-2, 4, 7], [-1, 5, 8], [1, 5, 8], [2, 4, 7], [3, 4, 7]]) swap(-2 + x, y, zr - 12 + z, 'redstone_block')
    // the thrones of Hades and Persephone on a dais at the far end
    const zt = U.z1 + 2
    U.zt = zt
    for (let x = -14; x <= -2; x++) for (let z = zt; z <= zt + 4; z++) put(x, 0, z, z === zt + 4 ? stairs('polished_blackstone_brick_stairs', 'north') : 'polished_blackstone')
    for (const [x, back, trim] of [[-10, 'obsidian', 'gold_block'], [-6, 'blackstone', 'redstone_block']]) {
      put(x, 1, zt + 1, stairs('polished_blackstone_brick_stairs', 'north'))
      for (const a of [-1, 1]) put(x + a, 1, zt + 1, trim)
      for (let y = 1; y <= Math.min(6, Hs - 3); y++) for (let a = -1; a <= 1; a++) put(x + a, y, zt, y >= 5 && a ? trim : back)
    }
    // Elysium: a bright garden in the north-east corner
    const E = { x1: U.x2 - 15, x2: U.x2 - 2, z1: U.z1 + 2, z2: U.z1 + 13 }
    U.E = E
    for (let x = E.x1; x <= E.x2; x++) {
      for (let z = E.z1; z <= E.z2; z++) {
        if (!inRoom(U, x, z) || bp.get(x, 0, z)) continue
        const rim = x === E.x1 || z === E.z2
        put(x, -1, z, rim ? 'smooth_quartz' : 'grass_block')
        if (rim && !(z === E.z2 && Math.abs(x - (E.x1 + 6)) <= 1)) put(x, 0, z, 'diorite_wall')
        if (mod(x, 4) === 0 && mod(z, 4) === 0) swap(x, Hs - 1, z, 'glowstone')
      }
    }
  }

  function labyrinth () {
    enclose(M, () => 'stone', (x, y) => y < Hs + 4 ? MAZE() : DEEP(), DEEP)
    const n = M.n
    const c1 = Math.floor(n / 2) - 1; const c2 = c1 + 2 // the chamber: 3 x 3 cells in the middle
    const inChamber = (i, j) => i >= c1 && i <= c2 && j >= c1 && j <= c2
    const openCell = new Set()
    const link = new Set()
    const ck = (i, j) => `${i},${j}`
    const seen = new Set()
    for (let i = c1; i <= c2; i++) for (let j = c1; j <= c2; j++) seen.add(ck(i, j))
    const ie = Math.floor(n / 2)
    const stack = [[ie, 0]]; seen.add(ck(ie, 0))
    const parent = new Map()
    while (stack.length) {
      const [i, j] = stack[stack.length - 1]
      const opts = N4.map(([a, b]) => [i + a, j + b]).filter(([a, b]) => a >= 0 && b >= 0 && a < n && b < n && !seen.has(ck(a, b)))
      if (!opts.length) { stack.pop(); continue }
      const [a, b] = pick(opts)
      seen.add(ck(a, b)); link.add(`${i + a},${j + b}`); parent.set(ck(a, b), [i, j]); stack.push([a, b])
    }
    // one door into the chamber, on the side away from the entrance
    const door = [c1 + 1, c2 + 1]
    link.add(`${2 * (c1 + 1)},${2 * c2 + 1}`)
    // lattice: cell (i, j) sits at (x0 + 1 + 2 i, z0 - 1 - 2 j); links between cells are passages too
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) openCell.add(`${2 * i + 1},${2 * j + 1}`)
    for (let a = 2 * c1 + 1; a <= 2 * c2 + 1; a++) for (let b = 2 * c1 + 1; b <= 2 * c2 + 1; b++) openCell.add(`${a},${b}`)
    for (const l of link) { const [a, b] = l.split(',').map(Number); openCell.add(`${a + 1},${b + 1}`) }
    for (let a = 1; a < 2 * n; a++) {
      for (let b = 1; b < 2 * n; b++) {
        if (openCell.has(`${a},${b}`)) continue
        for (let y = Hs; y <= Hs + 2; y++) add(M.x0 + a, y, M.z0 - b, MAZE())
      }
    }
    // Ariadne's thread: the way from the entrance to the chamber door
    M.thread = []
    let cur = door
    while (cur) {
      const p = parent.get(ck(cur[0], cur[1]))
      M.thread.push([M.x0 + 1 + 2 * cur[0], M.z0 - 1 - 2 * cur[1]])
      if (p) M.thread.push([M.x0 + 1 + cur[0] + p[0], M.z0 - 1 - cur[1] - p[1]])
      cur = p
    }
    M.thread.push([M.xe, M.z0]); for (let z = M.z0 + 1; z <= S[2]; z++) M.thread.push([M.xe, z])
    M.thread.push([M.x0 + 1 + 2 * door[0], M.z0 - 2 * door[1]])
    M.centre = [M.x0 + 1 + 2 * (c1 + 1), M.z0 - 1 - 2 * (c1 + 1)]
    // the Minotaur
    const [mx, mz] = M.centre
    box(mx - 2, mx + 2, Hs, Hs, mz + 1, mz + 2, 'polished_blackstone', add)
    sculpt('Minotaur', mx, Hs + 1, mz + 1, [[-1, -1, 0, 1, 0, 0, 'd'], [1, 1, 0, 1, 0, 0, 'd'], [-1, 1, 2, 3, 0, 1, 'b'], [-2, -2, 2, 3, 0, 0, 'b'], [2, 2, 2, 3, 0, 0, 'b'], [-1, 1, 4, 5, 0, 1, 'd'], [-2, -2, 5, 6, 0, 0, 'h'], [2, 2, 5, 6, 0, 0, 'h']], { b: 'brown_terracotta', d: 'dark_oak_planks', h: 'bone_block' })
  }

  function shrineRooms () {
    for (const r of shrines) {
      const { xc, w, h, yw, zf } = r
      const dark = r.theme === 'forge'
      enclose(r, (x, z) => dark ? 'polished_blackstone_bricks' : (x + z) & 1 ? 'smooth_quartz' : r.theme === 'poseidon' ? 'prismarine_bricks' : 'polished_diorite',
        (x, y) => dark ? DEEP() : y === yw ? 'polished_diorite' : r.theme === 'poseidon' && y === yw + 3 ? 'dark_prismarine' : MARBLE(), () => dark ? 'blackstone' : 'smooth_quartz')
      // portico: columns in front, a beam and a low pediment against the cliff
      const top = yw + h - 1
      for (const x of [xc - w, xc + w, xc - w + 3, xc + w - 3]) { if (Math.abs(x - xc) < 2) continue; for (let y = yw; y < top; y++) put(x, y, zf + 2, y === yw || y === top - 1 ? 'chiseled_quartz_block' : PILLAR) }
      for (let x = xc - w - 1; x <= xc + w + 1; x++) {
        const rise = Math.min(Math.floor((w + 1 - Math.abs(x - xc)) / 2), Hs - h - 2)
        for (let z = zf + 1; z <= zf + 2; z++) {
          put(x, top, z, z === zf + 2 && mod(x - xc, 2) === 0 ? (dark ? 'waxed_cut_copper' : 'lapis_block') : 'smooth_quartz')
          for (let y = top + 1; y <= top + rise; y++) put(x, y, z, z === zf + 2 && y < top + rise ? (x === xc ? 'gold_block' : 'quartz_bricks') : 'bricks')
          put(x, top + rise + 1, z, slab('brick_slab'))
        }
      }
      noFloor(`portico of the ${r.name}`, xc - w - 1, top + 1, zf + 1, xc + w + 1, top + Hs, zf + 2)
    }
  }

  // ---- tier 2: places on the terraces and at the foot -----------------------------------
  const places = {}
  function stoa () {
    const y = Hs; const z0 = S[2]
    const x2 = -(Hs + 8); const x1 = Math.max(-(AA(2) - 8), x2 - 28)
    places.stoa = { x1, x2, z: z0 + 2 }
    for (let x = x1; x <= x2; x++) {
      if (mod(x - x1, 4) === 0) for (let yy = y; yy < y + 5; yy++) put(x, yy, z0 + 5, yy === y || yy === y + 4 ? 'chiseled_quartz_block' : PILLAR)
      for (let z = z0 + 1; z <= z0 + 6; z++) put(x, y + 5, z, z === z0 + 5 ? 'smooth_quartz' : z === z0 + 6 ? slab('brick_slab') : 'bricks')
      if (mod(x - x1, 4) === 2) put(x, y + 5, z0 + 5, 'lapis_block')
    }
    noFloor('roof of the stoa', x1, y + 5, z0 + 1, x2, y + 8, z0 + 6)
  }

  function theatre () {
    const y = Hs; const R = Math.min(9, P.T1 - 6)
    const cx = Math.max(26, Hs + 18); const cz = S[1] - 3
    places.theatre = { x: cx, z: cz - 1 }
    for (let dx = -R; dx <= R; dx++) {
      for (let dz = -R; dz <= 0; dz++) {
        const r = Math.round(Math.hypot(dx, dz))
        const x = cx + dx; const z = cz + dz
        if (r > R || L(x, z) !== 1) continue
        if (r < 3) { swap(x, y - 1, z, (dx + dz) & 1 ? 'smooth_quartz' : 'polished_diorite'); continue }
        if (dz === 0) continue
        const h = r - 2
        for (let yy = y; yy < y + h - 1; yy++) put(x, yy, z, 'smooth_stone')
        put(x, y + h - 1, z, stairs('smooth_quartz_stairs', Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'east' : 'west') : 'north'))
      }
    }
    swap(cx, y - 1, cz - 1, 'gold_block')
    // the stage building: a wall with three doors
    for (let x = cx - 6; x <= cx + 6; x++) for (let yy = y; yy <= y + 3; yy++) { if (yy < y + 3 && [0, 4].includes(Math.abs(x - cx))) continue; put(x, yy, cz + 1, yy === y + 3 ? 'smooth_quartz' : mod(x - cx, 2) ? 'quartz_bricks' : PILLAR) }
    noFloor('stage wall of the theatre', cx - 6, y + 3, cz + 1, cx + 6, y + 5, cz + 1)
  }

  function waterfalls () {
    for (const f of falls) {
      const x = f.x + f.s
      for (let y = Hs * (f.k - 1); y <= Hs * f.k; y++) add(x, y, f.z, 'light_blue_stained_glass')
      // the stream across the terrace above
      for (let a = f.x; L(a, f.z) === f.k; a -= f.s) { swap(a, Hs * f.k - 1, f.z, 'light_blue_stained_glass'); add(a, Hs * f.k - 2, f.z, 'prismarine') }
    }
    // pools at the foot
    for (const s of [-1, 1]) {
      const at = falls.find(f => f.s === s && f.k === 1 && f.z === -22)
      if (!at) continue
      const x0 = Math.abs(at.x) + 1
      places[s > 0 ? 'eastPool' : 'westPool'] = { x: s * (x0 + 4), z: -18 }
      for (let a = x0; a <= Math.min(x0 + 3, LIM - 2); a++) {
        for (let z = -24; z <= -20; z++) {
          if (L(s * a, z) || N4.some(([p, q]) => L(s * a + p, z + q))) { if (!L(s * a, z)) put(s * a, -1, z, 'prismarine'); continue }
          bp.water(s * a, -1, z, { tier: 2 })
        }
      }
    }
  }

  function harbour () {
    const z0 = Math.max(S[1] + 6, 52) // the quay
    const x1 = 22; const x2 = 59
    places.quay = { x: 30, z: z0 }
    const hx = x1 + 5; const hz = z0 + 2 // the trireme: hull rows hz .. hz + 4
    const hull = (x, z) => { const i = x - hx; const j = Math.abs(z - (hz + 2)); return i >= 0 && i <= 18 && j <= (i < 2 || i > 16 ? 0 : i < 4 || i > 14 ? 1 : 2) }
    for (let x = -4; x <= x2 + 1; x++) put(x, -1, z0, x > x1 - 3 ? (mod(x, 4) === 0 ? 'chiseled_stone_bricks' : 'smooth_stone') : 'stone_bricks')
    for (let x = x1; x <= x2; x++) {
      for (let z = z0 + 1; z <= 59; z++) {
        if (hull(x, z) || (x === hx + 9 && z < hz)) bp.set(x, -1, z, z < hz ? 'spruce_planks' : 'dark_oak_planks', { tier: 2 })
        else bp.water(x, -1, z, { tier: 2 })
      }
    }
    for (let x = hx; x <= hx + 18; x++) {
      for (let z = hz; z <= hz + 4; z++) {
        if (!hull(x, z)) continue
        const rim = !hull(x + 1, z) || !hull(x - 1, z) || !hull(x, z + 1) || !hull(x, z - 1)
        if (rim && !(x === hx + 9 && z === hz)) put(x, 0, z, x - hx > 16 ? 'waxed_copper_block' : mod(x, 3) === 0 ? 'dark_oak_planks' : 'spruce_planks')
      }
    }
    for (let y = 1; y <= 3; y++) put(hx, y, hz + 2, 'dark_oak_planks') // stern post
    put(hx + 18, 1, hz + 2, 'waxed_copper_block'); put(hx + 16, 1, hz + 1, 'sea_lantern')
    const mx = hx + 8
    put(mx, 0, hz + 2, 'dark_oak_planks')
    for (let y = 1; y <= 8; y++) put(mx, y, hz + 2, 'spruce_fence', LATE)
    for (let y = 4; y <= 7; y++) for (let z = hz - 1; z <= hz + 5; z++) if (z !== hz + 2) put(mx, y, z, y === 5 ? 'red_wool' : 'white_wool', LATE)
    noFloor('rigging of the trireme', hx, 1, hz - 2, hx + 18, 12, hz + 6)
    places.deck = { x: hx + 6, z: hz + 2 }
  }

  function colossus () {
    const x = -38; const z = Math.min(57, S[1] + 10)
    places.colossus = { x, z: z - 5 }
    const top = sculpt('Colossus', x, 0, z, [[-3, 3, 0, 2, -3, 3, 'p'], [-3, -2, 3, 10, -1, 1, 'b'], [2, 3, 3, 10, -1, 1, 'b'], [-3, 3, 11, 12, -1, 1, 'b'], [-3, 3, 13, 18, -1, 1, 'b'], [-4, 4, 17, 18, -1, 1, 'b'],
      [-1, 1, 19, 21, -1, 1, 'b'], [4, 5, 19, 23, -1, 1, 'b'], [3, 6, 24, 24, -2, 2, 'g'], [-5, -4, 12, 17, -1, 1, 'b']], { p: 'polished_diorite', b: BRONZE, g: 'gold_block' }, { f: Hs >= 10 ? 1 : 0.75 })
    places.colossus.top = top
  }

  function bigFigures () {
    const zq = places.quay.z
    // the Trojan horse on the west side of the avenue
    sculpt('Trojan horse', -22, 0, Math.min(58, zq + 4), [[0, 0, 0, 3, 0, 0, 'd'], [0, 0, 0, 3, 2, 2, 'd'], [5, 5, 0, 3, 0, 0, 'd'], [5, 5, 0, 3, 2, 2, 'd'], [-1, 6, 4, 7, 0, 2, 'p'], [6, 7, 8, 10, 0, 2, 'p'], [7, 9, 10, 11, 0, 2, 'p'], [-2, -2, 5, 7, 1, 1, 'd']], { p: mix([['spruce_planks', 70], ['dark_oak_planks', 30]]), d: 'dark_oak_planks' })
    places.horse = { x: -19, z: Math.min(58, zq + 4) - 2 }
    // two sphinxes at the avenue
    for (const s of [-1, 1]) sculpt('Sphinx', s * 6, 0, zq + 6, [[0, 2, 0, 2, -5, 0, 's'], [0, 0, 0, 0, 1, 2, 's'], [2, 2, 0, 0, 1, 2, 's'], [0, 2, 3, 5, -1, 0, 'h'], [1, 1, 6, 6, -1, -1, 'g']], { s: mix([['smooth_sandstone', 60], ['cut_sandstone', 40]]), h: 'chiseled_sandstone', g: 'gold_block' }, { sx: s })
    // Pegasus on a terrace
    const kp = Math.min(4, K - 1); const px = (kp % 2 === 0 ? -1 : 1) * (Hs + 10)
    if (Math.abs(px) + 8 < AA(kp + 1)) {
      const y = Hs * kp; const z = S[kp] - 4
      sculpt('Pegasus', px, y, z, [[0, 0, 0, 1, 0, 0, 'q'], [0, 0, 0, 1, 1, 1, 'q'], [4, 4, 0, 1, 0, 0, 'q'], [4, 4, 0, 1, 1, 1, 'q'], [0, 4, 2, 3, 0, 1, 'q'], [4, 5, 4, 5, 0, 1, 'q'], [5, 6, 5, 6, 0, 1, 'q'], [1, 3, 4, 6, -1, -1, 'w'], [1, 3, 4, 6, 2, 2, 'w'], [1, 2, 6, 7, -2, -2, 'w'], [1, 2, 6, 7, 3, 3, 'w'], [-1, -1, 2, 3, 0, 0, 'w']], { q: 'quartz_block', w: 'white_wool' })
      places.pegasus = { x: px + 2, z: z + 3, y }
    }
    // Atlas carries the sky
    const ka = Math.min(3, K - 1); const ax = (ka % 2 === 0 ? -1 : 1) * (Hs + 12)
    if (Math.abs(ax) + 6 < AA(ka + 1)) {
      const y = Hs * ka; const z = S[ka] - 4
      sculpt('Atlas', ax, y, z, [[-1, -1, 0, 1, 0, 0, 'b'], [1, 1, 0, 1, 0, 0, 'b'], [-1, 1, 2, 4, 0, 0, 'b'], [-2, -2, 4, 5, 0, 0, 'b'], [2, 2, 4, 5, 0, 0, 'b'], [0, 0, 5, 5, 0, 0, 'b']], { b: BRONZE })
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let c = -2; c <= 2; c++) if (a * a + b * b + c * c <= 5) put(ax + a, y + 8 + b, z + c, (a + b + c) & 1 ? 'lapis_block' : rng() < 0.3 ? 'gold_block' : 'blue_stained_glass')
      noFloor('Atlas', ax - 3, y + 1, z - 3, ax + 3, y + 13, z + 3)
      places.atlas = { x: ax, z: z + 2, y }
    }
  }

  // ---- tier 3: decoration ------------------------------------------------------------
  const D = (x, y, z, b, flags) => add(x, y, z, b, flags)
  const lamp = (x, y, z, post = 'stone_brick_wall', light = 'lantern') => { if (!free(x, y, z, 3) || !solid(x, y - 1, z)) return; D(x, y, z, post); D(x, y + 1, z, post); D(x, y + 2, z, light, LATE) }
  const brazier = (x, y, z, soul) => { if (!free(x, y, z, 2) || !solid(x, y - 1, z)) return; D(x, y, z, soul ? 'polished_blackstone' : 'chiseled_quartz_block'); D(x, y + 1, z, soul ? 'soul_campfire' : 'campfire') }
  const statue = (x, y, z, kind = 0) => {
    if (!free(x, y, z, 4) || !solid(x, y - 1, z)) return
    const [body, head] = [['quartz_block', 'diorite_wall'], ['stone', 'cobblestone_wall'], ['polished_andesite', 'andesite_wall'], ['waxed_exposed_copper', 'stone_brick_wall']][kind]
    D(x, y, z, kind === 1 ? 'cobblestone' : 'chiseled_quartz_block'); D(x, y + 1, z, body); D(x, y + 2, z, body); D(x, y + 3, z, head)
    noFloor('statue', x, y + 1, z, x, y + 5, z)
  }
  const cypress = (x, y, z) => {
    const h = 6 + Math.floor(rng() * 4)
    for (let i = 0; i <= h + 1; i++) if (bp.get(x, y + i, z)) return
    for (let i = 0; i < h; i++) { D(x, y + i, z, 'spruce_log'); if (i >= 2) for (const [a, b] of N4) D(x + a, y + i, z + b, 'spruce_leaves') }
    D(x, y + h, z, 'spruce_leaves'); D(x, y + h + 1, z, 'spruce_leaves')
    noFloor('tree', x - 1, y + 1, z - 1, x + 1, y + h + 3, z + 1)
  }
  const olive = (x, y, z, leaves = 'azalea_leaves') => {
    for (let i = 0; i <= 4; i++) if (bp.get(x, y + i, z)) return
    D(x, y, z, 'oak_log'); D(x, y + 1, z, 'oak_log')
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { D(x + a, y + 2, z + b, leaves); if (!a || !b) D(x + a, y + 3, z + b, leaves) }
    noFloor('tree', x - 1, y + 1, z - 1, x + 1, y + 5, z + 1)
  }
  const flower = (x, y, z, list = FLOWERS) => { const e = bp.get(x, y - 1, z); if (free(x, y, z, 1) && (e ? /grass_block|moss_block|dirt/.test(e.name) : y === 0)) D(x, y, z, pick(list), LATE) }
  const pots = (x, y, z) => { if (free(x, y, z, 1) && solid(x, y - 1, z)) D(x, y, z, 'decorated_pot') }

  function templeDetails () {
    const { Y, zs, zNp, czS } = T
    thrones.forEach(t => {
      const g = GODS[t.i]
      ;[-1, 1].forEach((a, n) => { const b = g[2 + n]; D(t.x + a * t.tx, Y + 1, t.z + a * t.tz, b, typeof b === 'string' && /bars/.test(b) ? LATE : undefined) })
    })
    // gold on the roof, lightning rods on the bolt, a wreath at the feet of the god
    for (const z of [zs + 1, zNp - 1]) { D(0, roofTop(0) + 1, z, 'gold_block'); for (const x of [-14, 14]) D(x, T.ye + 1, z, 'gold_block') }
    const [sx, sy, sz] = T.sceptre
    D(sx, sy, sz, 'gold_block'); D(sx, sy + 1, sz, ROD, LATE)
    // braziers at the door and at the foot of the steps, an altar in the forecourt
    for (const x of [-4, 4]) { brazier(x, Y, czS + 2); brazier(x * 2, Hs * K, T.zS + 2) }
    for (let x = -1; x <= 1; x++) D(x, Hs * K, T.zS + 3, x ? stairs('smooth_quartz_stairs', x < 0 ? 'east' : 'west') : 'chiseled_quartz_block')
    D(0, Hs * K + 1, T.zS + 3, 'campfire')
    // lamps between the columns
    for (const z of T.colZ) for (const x of [-10, 10]) if (mod(z - zs, 10) === 5) lamp(x, Y, z - 3, 'diorite_wall')
  }

  function underworldDetails () {
    const { zr, zt, E } = U
    for (const [x, z] of U.cells.values()) {
      if (bp.get(x, 0, z) || z > U.z2) continue
      const e = bp.get(x, -1, z)
      if (!e || e.action !== 'place') continue
      const inE = x > E.x1 && x <= E.x2 && z >= E.z1 && z < E.z2
      if (inE) { if (rng() < 0.4 * P.density) flower(x, 0, z); else if (mod(x, 5) === 2 && mod(z, 5) === 2) olive(x, 0, z, 'flowering_azalea_leaves'); continue }
      if (x >= -11 && x <= -5) continue // the path
      // asphodel meadows on the west side
      if (x < -14 && z < zr - 4 && noise(x, z, 5, 90) > 0.45) { swap(x, -1, z, rng() < 0.5 ? 'coarse_dirt' : 'moss_block'); if (rng() < 0.55 * P.density) flower(x, 0, z, WHITEFLOWERS); continue }
      if (mod(x, 7) === 3 && mod(z, 7) === 3) lamp(x, 0, z, 'polished_blackstone_brick_wall', 'soul_lantern')
      else if (rng() < 0.012 * P.density) { D(x, 0, z, 'dripstone_block'); if (rng() < 0.5) D(x, 1, z, 'dripstone_block') } else if (rng() < 0.006 * P.density) D(x, 0, z, 'skeleton_skull', LATE)
    }
    for (const x of [-13, -3]) brazier(x, 1, zt + 2, true)
    for (const x of [-12, -4]) { brazier(x, 0, zr + 4, true); brazier(x, 0, zr - 4, true) }
    // Charon at the stern, Persephone's pomegranate, flowers at her throne
    D(3, 0, zr + 1, 'black_wool'); D(3, 1, zr + 1, 'skeleton_skull', LATE)
    D(-4, 2, zt + 1, 'decorated_pot'); D(-12, 2, zt + 1, 'wither_skeleton_skull', LATE)
    // Orpheus' lyre at the mouth of the cave
    const zc = S[1] + 2
    for (let y = 0; y <= 3; y++) for (const a of [-1, 1]) D(-13 + a, y, zc, y === 0 ? 'gold_block' : y === 3 ? 'gold_block' : 'quartz_pillar')
    D(-13, 0, zc, 'note_block'); D(-13, 3, zc, 'gold_block'); D(-13, 1, zc, 'iron_bars', LATE); D(-13, 2, zc, 'iron_bars', LATE)
    noFloor('lyre of Orpheus', -14, 1, zc, -12, 5, zc)
  }

  function labyrinthDetails () {
    for (const [x, z] of M.thread) if (free(x, Hs, z, 1)) D(x, Hs, z, 'red_carpet', LATE)
    const [mx, mz] = M.centre
    for (const [a, b] of [[-2, -1], [2, -2], [-2, 0], [1, -2]]) D(mx + a, Hs, mz + b, pick(['skeleton_skull', 'bone_block', 'skeleton_skull']), LATE)
    D(mx + 2, Hs + 1, mz + 1, 'iron_block'); D(mx + 2, Hs + 2, mz + 1, ROD, LATE)
    // lanterns on the walls
    for (let a = 2; a < 2 * M.n; a += 2) for (let b = 2; b < 2 * M.n; b += 2) if (mod(a + b, 8) === 0 && solid(M.x0 + a, Hs + 2, M.z0 - b)) D(M.x0 + a, Hs + 3, M.z0 - b, 'lantern', LATE)
    for (const a of [-2, 2]) { D(M.xe + a, Hs, S[2] + 1, 'mossy_stone_bricks'); D(M.xe + a, Hs + 1, S[2] + 1, 'chiseled_stone_bricks'); D(M.xe + a, Hs + 2, S[2] + 1, 'lantern', LATE) }
  }

  function shrineDetails () {
    for (const r of shrines) {
      const { xc, w, yw: y, z1, z2, h } = r
      const zb = z1 // the back row
      for (const a of [-w, w]) D(xc + a, y + h - 1, z2, hang('lantern'), LATE)
      if (r.theme === 'athena') {
        box(xc, xc, y, y + 2, zb, zb, 'quartz_block', D); D(xc, y + 3, zb, 'diorite_wall'); D(xc, y + 4, zb, 'gold_block') // the goddess with a golden helmet
        D(xc - 1, y + 1, zb, 'iron_block'); D(xc + 1, y, zb, 'quartz_pillar'); D(xc + 1, y + 1, zb, ROD, LATE); D(xc + 1, y + 2, zb, ROD, LATE) // shield and spear
        D(xc + w, y, zb, 'dark_oak_fence', LATE); D(xc + w, y + 1, zb, 'brown_wool') // the owl on its perch
        D(xc - w, y, zb, 'grass_block'); olive(xc - w, y + 1, zb); pots(xc - w, y, z2); pots(xc + w, y, zb + 2)
      } else if (r.theme === 'apollo') {
        for (let a = -2; a <= 2; a++) for (let b = 1; b <= 4; b++) if (a * a + (b - 3) * (b - 3) <= 4) swap(xc + a, y + b, zb - 1, a === 0 && b === 3 ? 'glowstone' : 'gold_block') // sun disc
        for (const a of [-1, 0, 1]) swap(xc + a, y - 1, zb + 2, a ? 'magma_block' : 'orange_stained_glass') // the fissure
        D(xc, y - 2, zb + 2, 'shroomlight'); D(xc, y, zb + 2, 'campfire'); D(xc, y + 1, zb + 2, 'cauldron'); D(xc, y + 3, zb + 2, 'cobweb')
        for (const a of [-1, 1]) D(xc + a, y, zb + 2, 'iron_bars', LATE)
        D(xc - w, y, zb, 'note_block'); D(xc - w, y + 1, zb, 'gold_block'); D(xc + w, y, zb, 'decorated_pot'); D(xc + w, y, z2, 'oak_leaves')
      } else if (r.theme === 'poseidon') {
        for (let a = -2; a <= 2; a++) for (let b = 1; b <= 5; b++) { const rim = Math.abs(a) === 2 || b === 1 || b === 5; if (rim) D(xc + a, y, zb + b, 'prismarine_bricks'); else { swap(xc + a, y - 1, zb + b, 'sea_lantern'); D(xc + a, y, zb + b, 'light_blue_stained_glass') } }
        box(xc, xc, y, y + 2, zb, zb, 'dark_prismarine', D); for (const a of [-1, 0, 1]) { if (a) D(xc + a, y + 2, zb, 'dark_prismarine'); D(xc + a, y + 3, zb, ROD, LATE) } // trident
        for (const a of [-w, w]) { D(xc + a, y, zb, 'sea_lantern'); D(xc + a, y + 1, zb, 'prismarine_wall') }
      } else if (r.theme === 'artemis') {
        for (const [a, b] of [[-w, 0], [w, 0], [-w, 2], [w, 2]]) { swap(xc + a, y - 1, zb + b, 'moss_block'); D(xc + a, y, zb + b, 'spruce_leaves') }
        D(xc, y, zb, 'chiseled_quartz_block'); D(xc, y + 1, zb, 'iron_block'); D(xc, y + 2, zb, 'pearlescent_froglight') // the moon
        D(xc - 1, y, zb + 1, 'brown_terracotta'); D(xc - 1, y + 1, zb + 1, 'dark_oak_fence', LATE) // a deer
      } else if (r.theme === 'hermes') {
        box(xc, xc, y, y + 2, zb, zb, 'waxed_copper_block', D); D(xc, y + 3, zb, 'stone_brick_wall')
        for (const a of [-1, 1]) D(xc + a, y + 3, zb, 'white_wool'); D(xc - w, y, zb, 'barrel'); D(xc + w, y, zb, 'gold_block'); pots(xc + w, y, zb + 1)
      } else if (r.theme === 'forge') {
        for (let a = -2; a <= 2; a++) for (let b = 2; b <= 4; b++) { if (Math.abs(a) === 2 || b === 2 || b === 4) D(xc + a, y, zb + b, 'polished_blackstone_bricks'); else { swap(xc + a, y - 1, zb + b, 'shroomlight'); D(xc + a, y, zb + b, 'orange_stained_glass') } }
        D(xc - w, y, zb, 'blast_furnace'); D(xc - w + 1, y, zb, 'blast_furnace'); D(xc + w, y, zb, 'smithing_table'); D(xc + w - 1, y, zb, 'cauldron')
        D(xc - w, y, zb + 4, 'anvil'); D(xc + w, y, zb + 4, 'anvil'); D(xc + w, y, zb + 6, 'grindstone')
        // a golden automaton, a bronze shield on the wall
        box(xc + 3, xc + 3, y, y + 1, zb, zb, 'gold_block', D); D(xc + 3, y + 2, zb, 'waxed_copper_block')
        for (let a = -1; a <= 1; a++) swap(xc + a, y + 2, zb - 1, 'waxed_copper_block')
        for (const a of [-3, 0]) { D(xc + a, y, zb, 'magma_block') }
      }
    }
  }

  function terraceDetails () {
    // agora on terrace 1: stalls in the stoa, an altar, statues
    const st = places.stoa
    for (let x = st.x1 + 2; x <= st.x2 - 1; x += 4) {
      const z = S[2] + 1
      const goods = pick([['barrel', 'hay_block'], ['decorated_pot', 'barrel'], ['melon', 'composter'], ['white_wool', 'decorated_pot']])
      D(x, Hs, z, goods[0]); D(x + 1, Hs, z, goods[1]); if (rng() < 0.5) D(x, Hs + 1, z, 'decorated_pot')
      D(x + 2, Hs, z + 1, stairs('polished_diorite_stairs', 'north'))
      if (mod(x - st.x1, 8) === 2) D(x, Hs + 4, S[2] + 3, hang('lantern'), LATE)
    }
    const ax = 12; const az = S[1] - 5
    box(ax - 1, ax + 1, Hs, Hs, az - 1, az + 1, (x, y, z) => x === ax && z === az ? 'chiseled_quartz_block' : stairs('smooth_quartz_stairs', x < ax ? 'east' : x > ax ? 'west' : z < az ? 'south' : 'north'), D)
    D(ax, Hs + 1, az, 'campfire')
    places.altar = { x: ax, z: az + 3 }
    // Artemis' grove in front of the first flight
    for (let x = -17; x <= -6; x++) for (let z = S[1] - 9; z <= S[1] - 4; z++) { if (L(x, z) !== 1 || bp.get(x, Hs, z)) continue; swap(x, Hs - 1, z, rng() < 0.6 ? 'grass_block' : 'moss_block'); if (mod(x, 4) === 0 && mod(z, 3) === 0) olive(x, Hs, z, pick(['oak_leaves', 'azalea_leaves'])); else if (rng() < 0.3) flower(x, Hs, z) }
    // every terrace: lamps on the parapet, statues and braziers on the south side, gardens elsewhere
    for (let x = -LIM; x <= LIM; x++) {
      for (let z = -LIM; z <= LIM; z++) {
        const l = L(x, z)
        if (!l) continue
        const y = Hs * l
        const dl = dLow(x, z); const dh = dHigh(x, z)
        const south = l === K || z > S[l + 1]
        if (dl === 1) { const e = bp.get(x, y, z); if (e && /_wall$/.test(e.name) && mod(x + z, 5) === 0) D(x, y + 1, z, 'lantern', LATE); continue }
        if (dl < 3 || !free(x, y, z, 2) || flights.some(f => x >= Math.min(f.x1, f.x2) - 2 && x <= Math.max(f.x1, f.x2) + 2 && z >= f.z1 - 1 && z <= f.z2 + 2)) continue
        if (south) {
          if (l === K || dh < 4) continue
          if (dl === 3 && mod(x, 7) === 0 && rng() < P.density) { const r = rng(); if (r < 0.4) statue(x, y, z, pick([0, 0, 2, 3])); else if (r < 0.6) brazier(x, y, z); else if (r < 0.8) { pots(x, y, z); pots(x + 1, y, z) } else { D(x, y, z, 'grass_block'); cypress(x, y + 1, z) } }
          continue
        }
        if (dh < 2) {
          // scree at the foot of the cliff, greenery hanging on it
          if (rng() < 0.3 * P.density) { D(x, y, z, rock(x, y, z)); if (rng() < 0.4) D(x, y + 1, z, rock(x, y, z)); noFloor('rocks at the foot of a cliff', x, y + 1, z, x, y + 2, z) }
          if (noise(x, z, 4, 77) > 0.5) { const n = 2 + Math.floor(rng() * (Hs - 5)); for (let i = 3; i < 3 + n; i++) D(x, y + i, z, rng() < 0.3 ? 'azalea_leaves' : 'oak_leaves'); noFloor('greenery on the cliffs', x, y + 3, z, x, y + Hs, z) }
          continue
        }
        const band = mod(Math.floor((z + 70) / 9) + l, 4)
        const grass = () => swap(x, y - 1, z, 'grass_block')
        if (band === 0) { if (mod(z, 2) === 0 && rng() < P.density) { grass(); D(x, y, z, 'oak_fence', LATE); D(x, y + 1, z, rng() < 0.4 ? 'flowering_azalea_leaves' : 'oak_leaves'); noFloor('vineyard', x, y + 1, z, x, y + 3, z) } } else if (band === 1) { if (mod(x, 3) === 0 && mod(z, 3) === 0 && rng() < P.density) { grass(); cypress(x, y, z) } } else if (band === 2) { if (rng() < 0.5 * P.density) { grass(); flower(x, y, z) } } else if (mod(x, 4) === 0 && mod(z, 4) === 1 && rng() < P.density) { grass(); olive(x, y, z, pick(['oak_leaves', 'azalea_leaves'])) }
      }
    }
  }

  function groundDetails () {
    const zq = places.quay.z
    // the avenue from the plot edge, a branch to the cave
    for (let z = S[1] + 1; z <= LIM; z++) for (let x = -3; x <= 3; x++) { if (bp.get(x, 0, z)) continue; add(x, -1, z, Math.abs(x) === 3 ? 'smooth_stone' : (x + z) & 1 ? 'polished_diorite' : 'calcite') }
    for (let x = -11; x <= -4; x++) for (let z = S[1] + 1; z <= S[1] + 3; z++) add(x, -1, z, 'stone_bricks')
    for (let z = S[1] + 8; z < LIM; z += 5) for (const x of [-4, 4]) { if (z === zq) continue; lamp(x, 0, z, 'diorite_wall') }
    for (const [x, z] of [[-LIM, -LIM], [LIM, -LIM], [-LIM, LIM], [LIM, LIM]]) { D(x, 0, z, 'chiseled_quartz_block'); D(x, 1, z, 'diorite_wall') } // boundary stones
    // quay: bollards, cargo, lamps
    for (let x = 22; x <= 58; x += 3) { if (Math.abs(x - 36) < 2) continue; const r = rng(); if (r < 0.35) D(x, 0, zq, 'stone_brick_wall'); else if (r < 0.6) { D(x, 0, zq - 1, 'barrel'); if (rng() < 0.5) D(x, 1, zq - 1, 'barrel') } else if (r < 0.8) pots(x, 0, zq - 1); else lamp(x, 0, zq - 1) }
    // the colossus holds a fire, a crown of rays
    const c = places.colossus
    for (const a of [-2, 0, 2]) D(c.x + a, c.top - 2, c.z - 5, 'gold_block')
    D(c.x + Math.round(4.5 * (Hs >= 10 ? 1 : 0.75)), c.top + 1, c.z - 5, 'shroomlight')
    // Medusa's garden on the west side: people turned to stone
    for (let z = -16; z <= 16; z += 4) { const x = -LIM + 1 + (mod(z, 8) ? 1 : 0); if (!L(x, z) && !L(x + 2, z)) statue(x, 0, z, 1) }
    if (!L(-59, 20) && !L(-57, 20)) { D(-59, 0, 20, 'prismarine_bricks'); D(-59, 1, 20, 'dark_prismarine'); D(-59, 2, 20, 'prismarine_wall'); for (const [a, b] of N4) D(-59 + a, 2, 20 + b, 'oak_leaves'); noFloor('Medusa', -60, 1, 19, -58, 5, 21); places.medusa = { x: -59, z: 22 } }
    // the golden fleece on a tree, Pandora's box, Narcissus at the pool
    if (!L(59, 12) && !L(57, 12)) { olive(59, 0, 12, 'oak_leaves'); D(59, 1, 13, 'gold_block'); D(59, 0, 13, 'yellow_wool'); places.fleece = { x: 59, z: 15 } }
    if (!L(59, 28) && !L(57, 28)) { D(59, 0, 28, 'chiseled_quartz_block'); D(59, 1, 28, 'chest'); D(58, 0, 28, 'cobweb'); D(60, 0, 28, 'soul_lantern', LATE); places.pandora = { x: 59, z: 30 } }
    const p = places.eastPool
    if (p && !L(p.x, p.z)) { D(p.x, 0, p.z, 'quartz_block'); D(p.x, 1, p.z, 'diorite_wall'); for (const [a, b] of [[1, 1], [-1, 1], [0, 2]]) flower(p.x + a, 0, p.z + b, ['dandelion']) }
    // meadow flowers and trees on the open ground
    for (let x = -LIM + 1; x < LIM; x++) {
      for (let z = -LIM + 1; z < LIM; z++) {
        if (L(x, z) || low(x, z, 2) !== high(x, z, 2) || bp.get(x, -1, z) || bp.get(x, 0, z) || Math.abs(x) < 6) continue
        if (N4.some(([a, b]) => { const e = bp.get(x + a, -1, z + b); return e && e.action !== 'place' })) continue
        const r = rng()
        if (r < 0.14 * P.density) flower(x, 0, z); else if (r < 0.155 * P.density && z < S[1]) cypress(x, 0, z)
      }
    }
    // Sisyphus and his boulder on the side wall of a flight
    const f = flights[Math.min(2, flights.length - 1)]
    const bx = f.dir * (2 + Math.floor(Hs / 2)); const by = Hs * f.k + Math.floor(Hs / 2) + 3
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c2 = -1; c2 <= 1; c2++) if (Math.abs(a) + Math.abs(b) + Math.abs(c2) <= 2) D(bx + a, by + 1 + b, f.z2 + c2, pick(['cobblestone', 'andesite', 'mossy_cobblestone']))
    noFloor('boulder of Sisyphus', bx - 2, by - 1, f.z2 - 1, bx + 2, by + 4, f.z2 + 1)
    // Icarus' wings on the top terrace
    const yi = Hs * (K - 1); const zi = S[K - 1] - 3; const xi = ((K - 1) % 2 === 0 ? -1 : 1) * 6
    if (free(xi, yi, zi, 3)) { D(xi, yi, zi, 'chiseled_quartz_block'); for (const a of [-1, 1]) { D(xi + a, yi + 1, zi, 'white_wool'); D(xi + 2 * a, yi + 2, zi, 'white_wool') } D(xi, yi + 1, zi, 'honeycomb_block'); noFloor('wings of Icarus', xi - 2, yi + 1, zi, xi + 2, yi + 4, zi) }
  }

  // ---- assemble ------------------------------------------------------------------
  mountain()
  for (let k = 0; k < K; k++) flight(k)
  parapets()
  temple(); roof(); zeus(); throneSeats()

  bp.tier = 2
  underworld(); labyrinth(); shrineRooms()
  stoa(); theatre(); waterfalls(); harbour(); colossus(); bigFigures()

  bp.tier = 3
  templeDetails(); underworldDetails(); labyrinthDetails(); shrineDetails(); terraceDetails(); groundDetails()

  // what a later tier would have to place under or inside finished earlier tiers is left out
  for (const e of buried(bp.list())) bp.delete(e.x, e.y, e.z)

  // light: wherever people walk under a roof or on a terrace and it is darker than 7, hang a
  // lantern under a low ceiling or set a glowing block into the floor
  const START = { x: 0, y: 0, z: LIM }
  let lamps = 0
  for (let round = 0; round < 6; round++) {
    const list = bp.list()
    const lm = lightMap(list)
    const res = walk(list, { start: START, half: LIM })
    const dark = res.reached.filter(c => lm.at(c.x, c.y, c.z) < 7 && (c.y > 0 || lm.roofed(c.x, c.y, c.z)))
    const placed = []
    for (const c of dark) {
      if (placed.some(p => Math.abs(p.x - c.x) + Math.abs(p.z - c.z) + Math.abs(p.y - c.y) < 7)) continue
      const roofB = bp.get(c.x, c.y + 4, c.z)
      if (roofB && roofB.action === 'place' && !NOT_FULL.test(roofB.name) && free(c.x, c.y, c.z, 4)) bp.set(c.x, c.y + 3, c.z, hang('lantern'), { tier: 3, late: true })
      else {
        const fl = bp.get(c.x, c.y - 1, c.z)
        if (!fl && c.y === 0 && !bp.get(c.x, 0, c.z)) { bp.set(c.x, -1, c.z, 'glowstone', { tier: 3 }); placed.push(c); lamps++; continue }
        if (!fl || fl.action !== 'place' || NOT_FULL.test(fl.name) || bp.get(c.x, c.y, c.z)) continue
        fl.name = c.y === 0 ? 'sea_lantern' : c.y === Hs && inRoom(M, c.x, c.z) ? 'shroomlight' : 'glowstone'; delete fl.props
      }
      placed.push(c); lamps++
    }
    if (!placed.length) break
  }
  // decoration that lost its support is left out
  let dropped = 0
  for (let pass = 0; pass < 6; pass++) {
    const loose = unsupported(bp.list()).filter(e => e.tier === 3)
    if (!loose.length) break
    for (const e of loose) { bp.delete(e.x, e.y, e.z); dropped++ }
  }

  // ---- waypoints --------------------------------------------------------------------
  const waypoints = []
  const standable = (x, y, z) => solid(x, y - 1, z) && !bp.get(x, y, z) && !bp.get(x, y + 1, z)
  const near = (name, y, cx, cz, r = 3) => {
    let best = null
    for (let x = cx - r; x <= cx + r; x++) for (let z = cz - r; z <= cz + r; z++) { if (!standable(x, y, z)) continue; const d = Math.abs(x - cx) + Math.abs(z - cz); if (!best || d < best[0]) best = [d, x, z] }
    if (best) waypoints.push({ name, x: best[1], y, z: best[2] }); else waypoints.push({ name, x: cx, y, z: cz })
  }
  near('quay of the harbour', 0, places.quay.x, places.quay.z - 1)
  near('deck of the trireme', 0, places.deck.x, places.deck.z, 1)
  near('colossus', 0, places.colossus.x, places.colossus.z)
  near('Trojan horse', 0, places.horse.x, places.horse.z)
  for (const n of ['medusa', 'fleece', 'pandora']) if (places[n]) near({ medusa: "Medusa's garden", fleece: 'golden fleece', pandora: "Pandora's box" }[n], 0, places[n].x, places[n].z)
  near('Underworld: cave mouth', 0, -8, S[1] - TH - 1)
  near('Underworld: bridge over the Styx', 0, -8, U.zr, 1)
  near("Underworld: Charon's boat", 0, 4, U.zr + 1, 1)
  near('Underworld: thrones of Hades and Persephone', 0, -8, U.zt + 6)
  near('Underworld: Elysium', 0, U.E.x1 + 6, U.E.z1 + 5, 4)
  near('Underworld: asphodel meadows', 0, U.x1 + 6, U.zr - 10, 4)
  for (let k = 1; k <= K; k++) {
    near(`terrace ${k} south`, Hs * k, k % 2 ? -6 : 6, S[k] - 2)
    if (k < K) { const z = Math.min(S[k + 1] - 8, 0); near(`terrace ${k} east`, Hs * k, AA(k) - 5, z, 5); near(`terrace ${k} west`, Hs * k, -AA(k) + 5, z, 5); near(`terrace ${k} north`, Hs * k, 0, NN(k) + 2, 4) }
  }
  near('stoa of the agora', Hs, Math.round((places.stoa.x1 + places.stoa.x2) / 2), places.stoa.z)
  near('altar of the agora', Hs, places.altar.x, places.altar.z)
  near('theatre: orchestra', Hs, places.theatre.x, places.theatre.z, 1)
  near('Labyrinth: entrance', Hs, M.xe, M.z0 + 1, 1)
  near('Labyrinth: chamber of the Minotaur', Hs, M.centre[0], M.centre[1] - 1, 1)
  for (const r of shrines) near(r.name, r.yw, r.xc, r.z2 - 1)
  for (const n of ['pegasus', 'atlas']) if (places[n]) near(n === 'atlas' ? 'Atlas' : 'Pegasus', places[n].y, places[n].x, places[n].z)
  near('temple: forecourt', Hs * K, 0, T.zS + 2)
  near('temple: porch', T.Y, 0, T.czS + 2)
  near('temple: before Zeus', T.Y, 0, T.czS - 2, 2)
  near('temple: thrones, east colonnade', T.Y, 10, T.colZ[2] - 1)
  near('temple: thrones, west colonnade', T.Y, -10, T.colZ[2] - 1)
  near('temple: back colonnade', T.Y, 0, T.czN - 2)

  const hollow = (x, y, z) => L(x, z) >= 1 && y < Hs * L(x, z) ? 'inside the hollow mountain' : null
  bp.meta = {
    design: 'olympus',
    size,
    levels: K,
    levelHeight: Hs,
    summit: Hs * K,
    walk: {
      start: START,
      half: LIM,
      notFloor,
      declared: (x, y, z) => { const b = notFloor.find(b => x >= b.min[0] && x <= b.max[0] && y >= b.min[1] && y <= b.max[1] && z >= b.min[2] && z <= b.max[2]); return b ? b.name : hollow(x, y, z) }
    },
    waypoints,
    places: rooms.map(r => r.name).concat(['Temple of Zeus', 'Stoa and agora', 'Theatre of Dionysus', 'Harbour', 'Colossus', 'Trojan horse', 'Sphinxes']).concat(Object.keys(places).filter(n => ['pegasus', 'atlas', 'medusa', 'fleece', 'pandora'].includes(n))),
    thrones: thrones.map(t => t.name),
    droppedDetails: dropped,
    addedLamps: lamps
  }
  return bp
}

const olympusPatterns = opts => patterns(olympus(opts).list()).map(p => ({ ...p, group: patternGroup(p.pattern) }))

module.exports = { olympus, SIZES, patterns: olympusPatterns }
