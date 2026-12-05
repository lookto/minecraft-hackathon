// Sith citadel: a dark stepped temple with a walkable interior, on scorched ground.
//   tier 1: the temple shell (crypt walls, storeys, terraces with parapets, roof), every stair and
//           doorway, and the main axis: entrance stair and portal, great hall, throne hall with
//           dais and throne, galleries around the hall
//   tier 2: partition walls and built-in structure of the other rooms, crypt floor and pillars,
//           scorched ground, avenue with molten channels, statues, obelisks with beacons,
//           crystals, the monolith hanging on chains above the roof
//   tier 3: decoration of every room and of the grounds
// Local coordinates: origin = centre of the plot, y = 0 is the first layer above the flat ground.
// The temple faces south (+z). Inside the temple (u, w) = (x, z - cz).
//
// Vertical layout: the crypt stands on the ground (walk level y = 0) under the whole temple.
// Storey L has its floor block at fy = 4 + 8 L, so people walk at fy + 1 with 7 blocks of
// headroom; the floor of storey L + 1 reaches out to the wall of storey L and is its terrace.
const { Blueprint, unsupported, buried, patterns, patternGroup } = require('./blueprint')
const { mulberry32 } = require('../common')
const { makeNoise, picker } = require('./terrain')
const { walk, lightMap } = require('./walk')

const LIM = 61
const MAX_Y = 125
const YB = 4 // floor block of storey 0
const SH = 8 // storey height

const SIZES = {
  // B: half width of the temple base, N: storeys, T: storeys the throne hall is high,
  // t: thickness of the outer walls, cz: z of the temple centre, density: share of wall places
  // that get a detail, statues: pairs along the avenue
  small: { B: 28, N: 4, T: 2, t: 1, cz: -10, density: 0.6, statues: 2, sideStatues: 0, curtain: 0, ruins: 6, ribs: false, rugs: false, obelisks: 2, crystals: 14, pilasters: false },
  medium: { B: 34, N: 5, T: 2, t: 2, cz: -12, density: 0.85, statues: 3, sideStatues: 1, curtain: 4, ruins: 14, ribs: true, rugs: true, obelisks: 4, crystals: 26, pilasters: true },
  large: { B: 40, N: 6, T: 3, t: 3, columns: true, buttresses: true, cz: -14, density: 1, statues: 3, sideStatues: 2, curtain: 6, ruins: 40, ribs: true, rugs: true, obelisks: 6, crystals: 60, pilasters: true }
}

const HB = -22 // w of the wall behind the throne hall
const VOID = { u: 9, w1: -19, w2: -3 } // opening in the upper floors over the throne hall
const DIRNAME = (du, dw) => du > 0 ? 'east' : du < 0 ? 'west' : dw > 0 ? 'south' : 'north'
const OPP = { north: 'south', south: 'north', east: 'west', west: 'east' }
const FLAMMABLE = /carpet|banner|wool|planks|bookshelf|_fence$|trapdoor|hay_block|barrel|lectern|leaves|dead_bush|target|loom|cobweb/
const NOT_FULL = /stairs|slab|_wall$|fence|pane$|iron_bars|chain|lantern|carpet|candle|torch|banner|skull|head$|pot$|button|lever|trapdoor|rod$|cluster|cobweb|vein|rose|bush|campfire|anvil|lectern|grindstone|cauldron|brewing_stand|bell$|beacon/

function sith ({ size = 'medium', seed = 7, lava = false } = {}) {
  const P = SIZES[size] || SIZES.medium
  const { B, N, T, t, cz } = P
  const bp = new Blueprint()
  const rng = mulberry32((seed ^ 0x51748) >>> 0)
  const noise = makeNoise(seed + 77)
  const LV = []
  for (let L = 0; L < N; L++) LV.push({ h: B - 6 * L, ih: B - 6 * L - t, fy: YB + SH * L })
  const FYN = YB + SH * N // roof
  const F = cz + B // z of the front wall
  const mod = (a, n) => ((a % n) + n) % n

  // ---- drawing helpers ---------------------------------------------------------
  const ok = (x, y, z) => Math.abs(x) <= LIM && Math.abs(z) <= LIM && y >= -2 && y <= MAX_Y
  const put = (x, y, z, b, flags) => { // overwrites the current tier, never an earlier one
    if (!ok(x, y, z)) return
    const cur = bp.get(x, y, z)
    if (cur && cur.tier < bp.tier) return
    bp.set(x, y, z, b, flags)
  }
  const add = (x, y, z, b, flags) => { if (ok(x, y, z) && !bp.get(x, y, z)) { bp.set(x, y, z, b, flags); return true } return false }
  const W = (u, y, w, b, flags) => put(u, y, cz + w, b, flags)
  const A = (u, y, w, b, flags) => add(u, y, cz + w, b, flags)
  const G = (u, y, w) => bp.get(u, y, cz + w)
  const del = (u, y, w) => bp.delete(u, y, cz + w)
  // change the material of a block that is already there, whatever its tier
  const swap = (u, y, w, name) => { const e = G(u, y, w); if (e && e.action === 'place') { e.name = name; delete e.props } }
  const solid = (u, y, w) => { const e = G(u, y, w); return !!e && e.action === 'place' && !NOT_FULL.test(e.name) }
  const LATE = { late: true }
  const stairs = (name, facing, half = 'bottom') => ({ name, props: { facing, half } })
  const slab = (name, type = 'bottom') => ({ name, props: { type } })
  const PILLAR = { name: 'polished_basalt', props: { axis: 'y' } }
  const CHAIN = { name: 'iron_chain', props: { axis: 'y' } }
  const hang = name => ({ name, props: { hanging: 'true' } })

  const WALL = picker(rng, [['deepslate_bricks', 46], ['polished_blackstone_bricks', 22], ['cracked_deepslate_bricks', 10], ['deepslate_tiles', 10], ['cracked_polished_blackstone_bricks', 6], ['cobbled_deepslate', 6]])
  const ROUGH = picker(rng, [['cobbled_deepslate', 40], ['deepslate_bricks', 25], ['blackstone', 20], ['cracked_deepslate_bricks', 15]])
  const TERR = picker(rng, [['deepslate_tiles', 50], ['polished_blackstone', 24], ['cracked_deepslate_tiles', 14], ['smooth_basalt', 12]])
  const STATUE = picker(rng, [['deepslate_tiles', 40], ['polished_deepslate', 30], ['cobbled_deepslate', 15], ['cracked_deepslate_tiles', 15]])
  const floorMat = (u, w) => {
    const v = rng()
    if (v < 0.07) return 'cracked_deepslate_tiles'
    if (v < 0.11) return 'cracked_polished_blackstone_bricks'
    if (mod(u, 6) === 0 || mod(w, 6) === 0) return 'polished_blackstone_bricks'
    return (Math.floor(u / 6) + Math.floor(w / 6)) & 1 ? 'polished_deepslate' : 'polished_blackstone'
  }

  // "Lava": real lava in a closed basin, or orange glass over a light.
  const lavaCells = []
  function molten (x, y, z) {
    if (lava) { bp.lava(x, y, z, { tier: bp.tier, late: true }); lavaCells.push([x, y, z]) } else {
      put(x, y, z, rng() < 0.3 ? 'red_stained_glass' : 'orange_stained_glass')
      put(x, y - 1, z, rng() < 0.3 ? 'magma_block' : 'shroomlight')
    }
  }

  // ---- layout that has to be known before the floors are laid -----------------------
  // holes[L]: cells of floor L that stay open (stairwells, the void over the throne hall)
  const holes = []; const reserved = new Set(); const noRail = new Set()
  for (let L = 0; L <= N; L++) holes.push(new Set())
  const k2 = (u, w) => `${u},${w}`
  const rkey = (L, u, w) => `${L},${u},${w}`
  const reserve = (L, u, w, r = 1) => { for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) reserved.add(rkey(L, u + a, w + b)) }
  const flights = [] // { L, u0, w0, du, dw, y, rise, pu, pw, width }
  // a straight interior flight from storey L up to L + 1; the upper floor is open over its top five steps
  function flight (L, u0, w0, dw) {
    flights.push({ u0, w0, du: 0, dw, y: LV[L].fy + 1, rise: SH, pu: 1, pw: 0, width: 3, tier: 1 })
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < SH; i++) {
        reserve(L, u0 + k, w0 + dw * i)
        if (i >= 3) { holes[L + 1].add(k2(u0 + k, w0 + dw * i)); reserve(L + 1, u0 + k, w0 + dw * i) }
      }
      for (let i = -2; i < 0; i++) reserve(L, u0 + k, w0 + dw * i, 0) // the approach
      for (let i = SH; i < SH + 2; i++) { noRail.add(rkey(L + 1, u0 + k, w0 + dw * i)); reserve(L + 1, u0 + k, w0 + dw * i) }
    }
  }
  for (let L = 0; L < N; L++) {
    if (L < T) { // two flights beside the main axis
      for (const u0 of [13, -15]) flight(L, u0, L % 2 === 0 ? 12 : 3, -1)
    } else flight(L, -1, (L - T) % 2 === 0 ? 8 : -8, (L - T) % 2 === 0 ? -1 : 1) // one in the centre
  }
  for (let L = 1; L < T; L++) for (let u = -VOID.u; u <= VOID.u; u++) for (let w = VOID.w1; w <= VOID.w2; w++) { holes[L].add(k2(u, w)); reserve(L, u, w) }
  // crypt stairs: from the ground up through the floor of storey 0
  for (const u0 of [17, -19]) {
    flights.push({ u0, w0: 9, du: 0, dw: -1, y: 0, rise: YB + 1, pu: 1, pw: 0, width: 3, tier: 1 })
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i <= YB; i++) { reserve('C', u0 + k, 9 - i); reserve(0, u0 + k, 9 - i); holes[0].add(k2(u0 + k, 9 - i)) }
      reserve('C', u0 + k, 10); reserve('C', u0 + k, 11)
      noRail.add(rkey(0, u0 + k, 9 - YB - 1))
    }
  }

  // ---- tier 1: shell ---------------------------------------------------------------
  bp.tier = 1
  const cuts = [] // door openings: { L, u1, u2, w1, w2, height }
  function shell () {
    // floors, terraces, roof
    for (let L = 0; L <= N; L++) {
      const fy = YB + SH * L
      const ext = LV[Math.max(0, L - 1)].h
      const inner = L < N ? LV[L].h : -1
      for (let u = -ext; u <= ext; u++) {
        for (let w = -ext; w <= ext; w++) {
          if (holes[L].has(k2(u, w))) continue
          const m = Math.max(Math.abs(u), Math.abs(w))
          // a glowing red line runs up the front over every terrace and across the roof
          const seam = L > 0 && Math.abs(u) <= 1 && w > 0 && m > inner && m < ext
          if (seam) { W(u, fy, w, 'red_stained_glass'); if (m <= LV[L - 1].ih) W(u, fy - 1, w, 'shroomlight') } else W(u, fy, w, m <= inner - t ? floorMat(u, w) : TERR())
        }
      }
    }
    // walls
    for (let L = 0; L < N; L++) {
      const { h, ih, fy } = LV[L]
      for (let u = -h; u <= h; u++) {
        for (let w = -h; w <= h; w++) {
          const m = Math.max(Math.abs(u), Math.abs(w))
          if (m <= ih) continue
          const corner = Math.abs(u) > ih && Math.abs(w) > ih
          const along = Math.abs(u) > ih ? w : u
          const front = w > ih && Math.abs(u) <= 1
          for (let y = (L === 0 ? 0 : fy + 1); y <= fy + SH - 1; y++) {
            let name
            if (y < fy) name = ROUGH() // crypt
            else if (front && L > 0 && y >= fy + 2) name = 'red_stained_glass' // the cleft
            else if (corner) name = m === h ? PILLAR : WALL()
            else if (mod(along, 6) === 3 && y >= fy + 3 && y <= fy + 5 && Math.abs(along) < ih - 1) name = 'red_stained_glass' // window slits
            else if (y === fy + 6 && m === h) name = 'chiseled_deepslate'
            else if (P.pilasters && mod(along, 6) === 0 && m === h) name = 'polished_blackstone_bricks'
            else name = WALL()
            W(u, y, w, name)
          }
        }
      }
      // light behind the cleft
      if (L > 0) for (let u = -1; u <= 1; u++) { W(u, fy + 1, ih, 'chiseled_deepslate'); for (let y = fy + 2; y <= fy + SH - 1; y++) W(u, y, ih, 'shroomlight') }
    }
    // parapets on the outer edge of every terrace and of the roof
    for (let L = 1; L <= N; L++) {
      const fy = YB + SH * L
      const e = LV[L - 1].h
      for (let a = -e; a <= e; a++) {
        for (const [u, w] of [[a, -e], [a, e], [-e, a], [e, a]]) {
          W(u, fy + 1, w, Math.abs(a) === e ? PILLAR : WALL())
          if (Math.abs(a) === e) { W(u, fy + 2, w, PILLAR); W(u, fy + 3, w, 'chiseled_deepslate') } else if (mod(a, 3) === 0) W(u, fy + 2, w, 'deepslate_brick_wall')
        }
      }
    }
    // doorways
    const { ih: ih0 } = LV[0]
    cuts.push({ L: 0, u1: -2, u2: 2, w1: ih0 + 1, w2: B, height: 6 }) // the portal
    for (let L = 1; L < N; L++) {
      const { h, ih } = LV[L]
      for (const c of [-5, 5]) cuts.push({ L, u1: c - 1, u2: c + 1, w1: ih + 1, w2: h, height: 4 }) // front, beside the cleft
      cuts.push({ L, u1: 3, u2: 5, w1: -h, w2: -ih - 1, height: 4 }) // back
      cuts.push({ L, u1: ih + 1, u2: h, w1: 1, w2: 3, height: 4 }, { L, u1: -h, u2: -ih - 1, w1: 1, w2: 3, height: 4 }) // sides
    }
  }
  function cut ({ L, u1, u2, w1, w2, height }) {
    const fy = LV[L].fy
    for (let u = u1; u <= u2; u++) {
      for (let w = w1; w <= w2; w++) {
        for (let y = fy + 1; y <= fy + height; y++) del(u, y, w)
        const e = G(u, fy + height + 1, w)
        if (e && e.tier === bp.tier) W(u, fy + height + 1, w, 'chiseled_polished_blackstone')
        reserve(L, u, w, 2)
      }
    }
  }

  // steps i = 0 .. rise - 1 at (u0 + du i, w0 + dw i), block y = y + i, on a solid base
  function buildFlight ({ u0, w0, du, dw, y, rise, pu, pw, width, mat = 'deepslate_brick_stairs' }) {
    for (let i = 0; i < rise; i++) {
      for (let k = 0; k < width; k++) {
        const u = u0 + du * i + pu * k; const w = w0 + dw * i + pw * k
        for (let yy = y; yy < y + i; yy++) W(u, yy, w, WALL())
        W(u, y + i, w, stairs(mat, DIRNAME(du, dw)))
      }
    }
  }

  function circulation () {
    for (const f of flights) buildFlight(f)
    // railings around every opening in a floor, except where a flight arrives
    for (let L = 0; L <= N; L++) {
      const fy = YB + SH * L
      for (const key of holes[L]) {
        const [u, w] = key.split(',').map(Number)
        for (const [du, dw] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = u + du; const b = w + dw
          if (holes[L].has(k2(a, b)) || noRail.has(rkey(L, a, b)) || !G(a, fy, b) || G(a, fy + 1, b)) continue
          W(a, fy + 1, b, 'polished_blackstone_brick_wall')
        }
      }
    }
    // entrance stair in front of the portal
    buildFlight({ u0: -6, w0: B + YB + 1, du: 0, dw: -1, y: 0, rise: YB + 1, pu: 1, pw: 0, width: 13, mat: 'polished_blackstone_brick_stairs' })
    for (const u of [-7, 7]) for (let i = 0; i <= YB; i++) for (let y = 0; y <= i + 1; y++) W(u, y, B + YB + 1 - i, y === i + 1 ? 'chiseled_polished_blackstone' : WALL())
    // two flights along the front wall from the ground to the first terrace
    const rise1 = LV[1].fy + 1
    for (const s of [-1, 1]) {
      buildFlight({ u0: s * 9, w0: B + 1, du: s, dw: 0, y: 0, rise: rise1, pu: 0, pw: 1, width: 2 })
      for (let a = 0; a < 3; a++) { const u = s * (9 + rise1 - 1 + a - 1); del(u, LV[1].fy + 1, B); del(u, LV[1].fy + 2, B) }
      for (let k = 0; k < 2; k++) for (let y = 0; y <= LV[1].fy; y++) W(s * (9 + rise1), y, B + 1 + k, WALL()) // landing
    }
    // outside stairs from every terrace to the next one (and to the roof), on both sides
    for (let L = 1; L < N; L++) {
      const { h, fy } = LV[L]
      for (const s of [-1, 1]) {
        const w0 = Math.max(-2, SH + 2 - h) // the landing stays clear of the corner
        for (let k = 1; k <= 2; k++) buildFlight({ u0: s * (h + k), w0, du: 0, dw: -1, y: fy + 1, rise: SH, pu: 0, pw: 0, width: 1 })
        for (let k = 1; k <= 2; k++) for (let y = fy + 1; y <= fy + SH; y++) W(s * (h + k), y, w0 - SH, WALL()) // landing
        for (let w = w0 - SH; w <= w0 - SH + 2; w++) { del(s * h, fy + SH + 1, w); del(s * h, fy + SH + 2, w) } // gap in the parapet above
      }
    }
  }

  // walls with openings; arches: list of [from, to, height]
  function wallLine (L, fixed, a1, a2, alongU, arches, mat = WALL) {
    const fy = LV[L].fy
    for (let a = a1; a <= a2; a++) {
      const arch = arches.find(([p, q]) => a >= p && a <= q)
      const [u, w] = alongU ? [a, fixed] : [fixed, a]
      if (holes[L].has(k2(u, w)) || !G(u, fy, w)) continue
      for (let y = fy + 1; y <= fy + SH - 1; y++) {
        if (arch && y <= fy + arch[2]) { reserve(L, u, w, 2); continue }
        A(u, y, w, arch && y === fy + arch[2] + 1 ? 'chiseled_polished_blackstone' : y === fy + 1 ? 'polished_blackstone_bricks' : mat())
      }
    }
  }

  const throneY = LV[0].fy + 4 // feet on the top of the dais
  function mainAxis () {
    for (let L = 0; L < T; L++) {
      const { ih, fy } = LV[L]
      // the two long walls of the axis
      const arches = [[13, 14, 4], [2, 4, 4]]
      if (ih >= 21) arches.push([18, 20, 4])
      if (L === 0) arches.push([-12, -10, 4])
      else for (let w = HB + 2; w <= -2; w += 4) arches.push([w, w + 2, 5]) // an arcade towards the hall
      if (ih >= 28) arches.push([-27, -25, 4])
      for (const u of [-12, 12]) wallLine(L, u, -ih, ih, false, arches)
      if (-HB <= ih) wallLine(L, HB, -11, 11, true, [[7, 9, 4], [-9, -7, 4]])
      wallLine(L, 0, -11, 11, true, L === 0 ? [[-4, 4, 6]] : [[-2, 2, 4]])
      if (L === 0) {
        // colonnade of the great hall
        for (let w = 4; w <= ih - 2; w += 4) {
          for (const u of [-7, 7]) {
            for (let y = fy + 1; y <= fy + SH - 1; y++) W(u, y, w, y === fy + 1 || y === fy + SH - 1 ? 'chiseled_deepslate' : PILLAR)
            reserve(0, u, w, 0)
          }
        }
      }
    }
    // dais: three steps up, open to the south, east and west
    const fy = LV[0].fy
    for (let k = 0; k < 3; k++) {
      for (let u = -6 + k; u <= 6 - k; u++) {
        for (let w = VOID.w1; w <= -12 - k; w++) {
          const edge = w === -12 - k ? 'north' : u === -6 + k ? 'east' : u === 6 - k ? 'west' : null
          W(u, fy + 1 + k, w, edge ? stairs('polished_blackstone_stairs', edge) : 'polished_blackstone')
          reserve(0, u, w, 1)
        }
      }
    }
    // throne: seat, arm rests, a tall spiked back
    const ty = fy + 4
    W(0, ty, -18, stairs('polished_blackstone_stairs', 'north'))
    W(-1, ty, -18, stairs('polished_blackstone_stairs', 'east')); W(1, ty, -18, stairs('polished_blackstone_stairs', 'west'))
    for (let u = -2; u <= 2; u++) {
      const top = ty + [5, 9, 12, 9, 5][u + 2]
      for (let y = ty; y <= top; y++) W(u, y, -19, y === top ? 'crying_obsidian' : Math.abs(u) === 2 ? 'polished_blackstone_bricks' : 'obsidian')
    }
  }

  // ---- tier 2: rooms ---------------------------------------------------------------
  const rooms = []
  function partitions () {
    for (let L = 0; L < N; L++) {
      const { ih, fy } = LV[L]
      const room = (name, slot, u1, u2, w1, w2) => rooms.push({ name, slot, L, fy, u1, u2, w1, w2 })
      if (L >= T) { room(L === N - 1 ? 'sanctum' : `hall ${L}`, L === N - 1 ? 'sanctum' : 'hall', -ih, ih, -ih, ih); continue }
      const front = ih - 15 >= 5
      const rear = ih >= 28
      const arch = [[17, 19, 4], [-19, -17, 4]]
      for (const s of [-1, 1]) {
        const [a1, a2] = s > 0 ? [13, ih] : [-ih, -13]
        if (front) wallLine(L, 15, a1, a2, true, arch)
        wallLine(L, -7, a1, a2, true, arch)
        if (rear) wallLine(L, HB - 1, a1, a2, true, arch)
        const side = s > 0 ? 'east' : 'west'
        if (front) room(`${side} front ${L}`, 'front', a1, a2, 16, ih)
        room(`${side} stair hall ${L}`, 'stairhall', a1, a2, -6, front ? 14 : ih)
        room(`${side} back ${L}`, 'back', a1, a2, rear ? HB : -ih, -8)
        if (rear) room(`${side} rear ${L}`, 'rear', a1, a2, -ih, HB - 2)
      }
      if (L > 0) room(`front centre ${L}`, 'centre', -11, 11, 1, ih)
      if (ih + HB >= 4) room(`behind the throne ${L}`, 'apse', -11, 11, -ih, HB - 1)
    }
  }

  // columns on a six block grid carry the ceilings of the side rooms and upper halls
  function columns () {
    for (let L = 0; L < N; L++) {
      const { ih, fy } = LV[L]
      for (let u = -ih + 2; u <= ih - 2; u++) {
        for (let w = -ih + 2; w <= ih - 2; w++) {
          if (mod(u, 6) !== 0 || mod(w, 6) !== 0 || (L < T && Math.abs(u) <= 12)) continue
          if (reserved.has(rkey(L, u, w)) || holes[L].has(k2(u, w)) || !solid(u, fy, w) || !solid(u, fy + SH, w)) continue
          let free = true
          for (let y = fy + 1; y < fy + SH; y++) if (G(u, y, w)) free = false
          if (!free) continue
          for (let y = fy + 1; y < fy + SH; y++) W(u, y, w, y === fy + 1 || y === fy + SH - 1 ? 'chiseled_polished_blackstone' : PILLAR)
          reserved.add(rkey(L, u, w))
        }
      }
    }
  }

  function crypt () {
    const { ih } = LV[0]
    for (let u = -ih; u <= ih; u++) {
      for (let w = -ih; w <= ih; w++) {
        const v = rng()
        W(u, -1, w, v < 0.12 ? 'cracked_deepslate_tiles' : v < 0.2 ? 'cobbled_deepslate' : v < 0.23 ? 'soul_soil' : 'deepslate_tiles')
        if (mod(u, 6) === 0 && mod(w, 6) === 0 && !reserved.has(rkey('C', u, w)) && G(u, YB, w)) {
          for (let y = 0; y < YB; y++) W(u, y, w, y === 0 || y === YB - 1 ? 'chiseled_deepslate' : 'deepslate_bricks')
        }
      }
    }
  }

  // ---- tier 2: grounds ---------------------------------------------------------------
  const inTemple = (x, z) => Math.max(Math.abs(x), Math.abs(z - cz)) <= B
  function avenue () {
    for (let z = F + 1; z <= LIM; z++) {
      for (let x = -4; x <= 4; x++) {
        if (bp.get(x, 0, z)) continue
        add(x, -1, z, Math.abs(x) === 4 ? (z % 2 ? 'chiseled_polished_blackstone' : 'polished_blackstone_bricks') : rng() < 0.12 ? 'cracked_polished_blackstone_bricks' : 'polished_blackstone_bricks')
      }
    }
    for (let z = F + YB + 8; z <= LIM - 3; z++) for (const x of [-7, -6, 6, 7]) molten(x, -1, z)
  }

  function ground () {
    for (let x = -LIM; x <= LIM; x++) {
      for (let z = -LIM; z <= LIM; z++) {
        if (inTemple(x, z) || bp.get(x, -1, z)) continue
        if (P.curtain && Math.max(Math.abs(x), Math.abs(z)) >= LIM - 2 && bp.get(x, 0, z)) continue // under the curtain wall
        const n = noise(x, z, 9, 1) * 0.7 + rng() * 0.3
        const crack = Math.abs(noise(x, z, 14, 2) - 0.5) < 0.022
        const rim = LIM - Math.max(Math.abs(x), Math.abs(z))
        let name
        if (crack) name = 'magma_block'
        else if (rim < 7 && noise(x, z, 6, 3) > 0.62) name = 'sculk'
        else name = n < 0.3 ? 'blackstone' : n < 0.47 ? 'smooth_basalt' : n < 0.62 ? 'cobbled_deepslate' : n < 0.74 ? 'tuff' : n < 0.84 ? 'coarse_dirt' : n < 0.93 ? 'black_concrete' : 'gilded_blackstone'
        bp.set(x, -1, z, name, { tier: 2 })
      }
    }
  }

  // a 3 x 3 pillar with a beacon on top; the beam goes through red glass
  function beaconOn (x, y, z) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        put(x + dx, y, z + dz, 'iron_block')
        if (dx || dz) put(x + dx, y + 1, z + dz, 'red_stained_glass')
        if ((dx === 0) !== (dz === 0)) put(x + dx, y + 2, z + dz, 'red_stained_glass')
      }
    }
    put(x, y + 1, z, 'beacon'); put(x, y + 2, z, 'red_stained_glass')
  }
  function obelisk (x, z, h) {
    for (let y = 0; y < h; y++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const mid = (dx === 0) !== (dz === 0)
          put(x + dx, y, z + dz, y < 2 ? 'polished_blackstone' : mid && y % 4 === 3 ? 'crying_obsidian' : mid ? 'obsidian' : 'polished_blackstone_bricks')
        }
      }
    }
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) add(x + dx, 0, z + dz, Math.abs(dx) === 2 && Math.abs(dz) === 2 ? 'chiseled_polished_blackstone' : 'polished_blackstone')
    beaconOn(x, h, z)
  }

  // a hooded figure leaning on a red blade; s = +1 looks east, -1 looks west
  function statue (x0, z0, s) {
    const S = (f, y, a, b, flags) => put(x0 + s * f, y, z0 + a, b, flags)
    for (let f = -3; f <= 3; f++) for (let a = -3; a <= 3; a++) S(f, 0, a, Math.abs(f) === 3 || Math.abs(a) === 3 ? 'polished_blackstone_bricks' : 'polished_blackstone')
    for (let y = 1; y <= 15; y++) {
      const [hf, ha] = y <= 3 ? [2, 2] : y <= 9 ? [1, 2] : y <= 11 ? [1, 3] : [1, 1]
      for (let f = -hf; f <= hf; f++) {
        for (let a = -ha; a <= ha; a++) {
          if (y === 15 && (Math.abs(f) === 1 && Math.abs(a) === 1)) continue
          const face = y === 13 && f === 1 && a === 0
          S(f, y, a, face ? 'crying_obsidian' : y >= 12 ? 'polished_deepslate' : STATUE())
        }
      }
    }
    for (const a of [-2, 2]) for (let y = 9; y <= 10; y++) S(2, y, a, STATUE()) // arms
    for (let a = -2; a <= 2; a++) S(3, 10, a, a === 0 ? 'chiseled_polished_blackstone' : 'polished_blackstone') // hands on the cross-guard
    for (let y = 1; y <= 9; y++) { S(3, y, 0, 'red_stained_glass'); S(2, y, 0, 'shroomlight') } // blade with the light behind it
  }

  function crystal (x, z) {
    add(x, 0, z, 'shroomlight')
    const spikes = 3 + Math.floor(rng() * 3)
    for (let i = 0; i < spikes; i++) {
      const a = rng() * Math.PI * 2; const len = 3 + rng() * 7; const lean = 0.25 + rng() * 0.45
      let p = [x, 0, z]
      const steps = Math.ceil(len * 2)
      for (let j = 1; j <= steps; j++) {
        const q = [Math.round(x + Math.cos(a) * lean * len * j / steps), Math.round(len * j / steps), Math.round(z + Math.sin(a) * lean * len * j / steps)]
        while (p[0] !== q[0] || p[1] !== q[1] || p[2] !== q[2]) {
          p = [...p]
          const k = p[1] !== q[1] ? 1 : p[0] !== q[0] ? 0 : 2
          p[k] += Math.sign(q[k] - p[k])
          add(p[0], p[1], p[2], rng() < 0.12 ? 'red_nether_bricks' : 'red_stained_glass')
          if (j < steps / 3) add(p[0] + 1, p[1], p[2], 'red_stained_glass')
        }
      }
    }
  }

  function monolith () {
    const e = LV[N - 1].h
    const K = e - 2
    const y0 = FYN + 10
    const top = y0 + 2 * K + 2
    for (let k = 0; k <= K + 1; k++) {
      const half = Math.min(k, K)
      for (let dy = 0; dy < 2; dy++) {
        const y = y0 + 2 * k + dy
        if (y > top) break
        for (let u = -half; u <= half; u++) {
          for (let w = -half; w <= half; w++) {
            const edge = Math.abs(u) === half || Math.abs(w) === half
            W(u, y, w, u === 0 && w === 0 ? 'red_stained_glass' : edge ? (rng() < 0.1 ? 'crying_obsidian' : 'obsidian') : (mod(y, 6) === 0 && (Math.abs(u) === half - 1 || Math.abs(w) === half - 1)) ? 'red_stained_glass' : 'black_concrete')
          }
        }
      }
    }
    W(0, y0, 0, 'shroomlight')
    // a column of red light from the roof into the tip: it also lets the monolith be built upwards
    for (let y = FYN + 1; y < y0; y++) W(0, y, 0, 'red_stained_glass')
    // the beacon is inside: its beam leaves through the red glass in the top
    for (let u = -1; u <= 1; u++) for (let w = -1; w <= 1; w++) W(u, top - 2, w, 'iron_block')
    W(0, top - 1, 0, 'beacon')
    W(0, top, 0, 'red_stained_glass')
    // four pylons on the roof hold it on chains
    for (const su of [-1, 1]) {
      for (const sw of [-1, 1]) {
        const u = su * K; const w = sw * K
        for (let y = FYN + 1; y <= FYN + 6; y++) W(u, y, w, y === FYN + 6 ? 'chiseled_deepslate' : PILLAR)
        for (let y = FYN + 7; y < y0 + 2 * K; y++) W(u, y, w, CHAIN)
      }
    }
  }

  function grounds () {
    avenue()
    // statues along the avenue, obelisks, crystals; then the scorched ground around all of it
    const zs = []
    curtain()
    const edge = P.curtain ? LIM - 3 : LIM // the last free line inside the curtain wall
    const z1 = F + YB + 12; const z2 = edge - 8
    const count = Math.max(1, Math.min(P.statues, Math.floor((z2 - z1) / 9) + 1))
    for (let i = 0; i < count; i++) zs.push(Math.round(count === 1 ? (z1 + z2) / 2 : z1 + (z2 - z1) * i / (count - 1)))
    for (const z of zs) { statue(-13, z, 1); statue(13, z, -1) }
    // more of them guard the flanks of the temple, looking outwards
    for (let i = 0; i < P.sideStatues; i++) { const z = cz + (i === 0 ? 12 : -14); statue(-(B + 10), z, -1); statue(B + 10, z, 1) }
    const spots = [[-23, edge - 5], [23, edge - 5], [-edge + 6, edge - 6], [edge - 6, edge - 6], [-edge + 6, -edge + 6], [edge - 6, -edge + 6]].slice(0, P.obelisks)
    spots.forEach(([x, z], i) => obelisk(x, z, 13 + (i % 2) * 4 + (i >> 1) * 2))
    for (let n = 0, tries = 0; n < P.crystals && tries < 3000; tries++) {
      const x = Math.round((rng() * 2 - 1) * (edge - 7)); const z = Math.round((rng() * 2 - 1) * (edge - 7))
      let free = !inTemple(x, z) && Math.max(Math.abs(x), Math.abs(z - cz)) > B + 3 && Math.abs(x) > 19
      for (let dx = -4; dx <= 4 && free; dx++) for (let dz = -4; dz <= 4 && free; dz++) for (let y = -1; y <= 3; y++) if (bp.get(x + dx, y, z + dz)) { free = false; break }
      if (!free) continue
      crystal(x, z); n++
    }
    // broken columns
    for (let n = 0, tries = 0; n < P.ruins && tries < 3000; tries++) {
      const x = Math.round((rng() * 2 - 1) * (edge - 4)); const z = Math.round((rng() * 2 - 1) * (edge - 4))
      let free = Math.max(Math.abs(x), Math.abs(z - cz)) > B + 4 && Math.abs(x) > 19
      for (let dx = -2; dx <= 3 && free; dx++) for (let dz = -2; dz <= 3 && free; dz++) for (let y = -1; y <= 2; y++) if (bp.get(x + dx, y, z + dz)) { free = false; break }
      if (!free) continue
      const h = 2 + Math.floor(rng() * 7)
      for (let dx = 0; dx <= 1; dx++) for (let dz = 0; dz <= 1; dz++) { const top = h - Math.floor(rng() * 3); for (let y = 0; y < top; y++) put(x + dx, y, z + dz, y === 0 ? 'chiseled_polished_blackstone' : PILLAR) }
      for (const [dx, dz] of [[-1, 0], [2, 1], [0, 2]]) if (rng() < 0.6) put(x + dx, 0, z + dz, rng() < 0.5 ? 'cobbled_deepslate' : slab('deepslate_brick_slab'))
      n++
    }
    monolith()
    ground()
  }

  // the edge of the plot: a curtain wall with a walk on top and a gate on the avenue, or a row
  // of broken teeth
  function curtain () {
    const hw = P.curtain
    for (let x = -LIM; x <= LIM; x++) {
      for (let z = -LIM; z <= LIM; z++) {
        const m = Math.max(Math.abs(x), Math.abs(z))
        if (!hw) {
          if (m !== LIM || (z > 0 && Math.abs(x) <= 5)) continue
          const h = Math.floor(noise(x, z, 3, 5) * 7) - 2
          for (let y = 0; y < h; y++) put(x, y, z, y === h - 1 && rng() < 0.3 ? 'crying_obsidian' : rng() < 0.5 ? PILLAR : 'blackstone')
          continue
        }
        if (m < LIM - 2) continue
        const gate = z > 0 && Math.abs(x) <= 4
        const along = Math.abs(x) === m ? z : x
        for (let y = 0; y < hw; y++) {
          if (gate && y < hw - 1) continue
          put(x, y, z, gate ? 'chiseled_polished_blackstone' : y === hw - 1 ? TERR() : m === LIM && mod(along, 6) === 0 ? 'polished_blackstone_bricks' : m === LIM - 1 ? ROUGH() : WALL())
        }
        if (m === LIM) { put(x, hw, z, mod(along, 6) === 3 && !gate ? 'red_stained_glass' : WALL()); if (mod(along, 2) === 0) put(x, hw + 1, z, mod(along, 6) === 0 ? 'chiseled_deepslate' : 'deepslate_brick_wall') }
      }
    }
    if (!hw) return
    for (const s of [-1, 1]) {
      buildFlightXZ(s * 10, LIM - 3, s, hw)
      for (const x of [-5, 5]) for (let y = 0; y <= hw + 2; y++) put(x, y, LIM - 3, y === hw + 2 ? 'shroomlight' : PILLAR) // gate posts
    }
  }
  // a two wide flight in world coordinates, along x
  function buildFlightXZ (x0, z0, s, rise) {
    for (let i = 0; i < rise; i++) {
      for (let k = 0; k < 2; k++) {
        for (let y = 0; y < i; y++) put(x0 + s * i, y, z0 - k, WALL())
        put(x0 + s * i, i, z0 - k, stairs('deepslate_brick_stairs', s > 0 ? 'east' : 'west'))
      }
    }
  }

  // ---- tier 3: decoration -----------------------------------------------------------
  // Single details. (u, y, w) is a floor cell next to a wall, `face` points into the room.
  const D = (u, y, w, b, flags) => A(u, y, w, b, flags)
  const ITEMS = {
    holocron: (u, y, w) => { D(u, y, w, 'polished_blackstone_wall'); D(u, y + 1, w, rng() < 0.5 ? 'lantern' : 'soul_lantern', LATE) },
    shelf: (u, y, w, face) => { for (let i = 0; i < 3; i++) D(u, y + i, w, { name: 'chiseled_bookshelf', props: { facing: face } }) },
    lectern: (u, y, w, face) => D(u, y, w, { name: 'lectern', props: { facing: face } }),
    skull: (u, y, w) => { D(u, y, w, 'chiseled_deepslate'); D(u, y + 1, w, rng() < 0.5 ? 'skeleton_skull' : 'wither_skeleton_skull', LATE) },
    pot: (u, y, w) => D(u, y, w, 'decorated_pot'),
    candles: (u, y, w) => { D(u, y, w, 'polished_blackstone_wall'); D(u, y + 1, w, { name: rng() < 0.5 ? 'red_candle' : 'black_candle', props: { candles: String(1 + Math.floor(rng() * 4)) } }, LATE) },
    torch: (u, y, w, face) => D(u, y + 2, w, { name: 'redstone_wall_torch', props: { facing: face } }, LATE),
    soulTorch: (u, y, w, face) => D(u, y + 2, w, { name: 'soul_wall_torch', props: { facing: face } }, LATE),
    banner: (u, y, w, face) => D(u, y + 3, w, { name: 'red_wall_banner', props: { facing: face } }, LATE),
    blackBanner: (u, y, w, face) => D(u, y + 3, w, { name: 'black_wall_banner', props: { facing: face } }, LATE),
    cauldron: (u, y, w) => D(u, y, w, 'cauldron'),
    anvil: (u, y, w, face) => D(u, y, w, { name: 'anvil', props: { facing: face } }),
    brewing: (u, y, w) => { D(u, y, w, 'polished_deepslate'); D(u, y + 1, w, 'brewing_stand') },
    barrel: (u, y, w) => { D(u, y, w, 'barrel'); if (rng() < 0.4) D(u, y + 1, w, 'barrel') },
    grindstone: (u, y, w, face) => D(u, y, w, { name: 'grindstone', props: { face: 'floor', facing: face } }),
    smithing: (u, y, w) => D(u, y, w, 'smithing_table'),
    furnace: (u, y, w, face) => D(u, y, w, { name: 'blast_furnace', props: { facing: face } }),
    kyber: (u, y, w) => { D(u, y, w, 'chiseled_deepslate'); for (let i = 1; i <= 1 + Math.floor(rng() * 3); i++) D(u, y + i, w, 'red_stained_glass') },
    amethyst: (u, y, w) => { D(u, y, w, 'amethyst_block'); D(u, y + 1, w, { name: 'amethyst_cluster', props: { facing: 'up' } }, LATE) },
    crying: (u, y, w) => { D(u, y, w, 'crying_obsidian'); if (rng() < 0.5) D(u, y + 1, w, 'crying_obsidian') },
    rack: (u, y, w) => { D(u, y, w, 'iron_bars', LATE); D(u, y + 1, w, 'iron_bars', LATE); D(u, y + 2, w, { name: 'lightning_rod', props: { facing: 'up' } }, LATE) },
    roses: (u, y, w) => { D(u, y, w, 'soul_soil'); D(u, y + 1, w, 'wither_rose', LATE) },
    bush: (u, y, w) => { D(u, y, w, 'coarse_dirt'); D(u, y + 1, w, 'dead_bush', LATE) },
    panel: (u, y, w, face) => { D(u, y, w, { name: 'dark_oak_trapdoor', props: { facing: face, half: 'bottom', open: 'true' } }, LATE); D(u, y + 1, w, { name: 'dark_oak_trapdoor', props: { facing: face, half: 'bottom', open: 'true' } }, LATE) },
    console: (u, y, w, face) => { D(u, y, w, 'polished_deepslate'); D(u, y + 1, w, { name: rng() < 0.5 ? 'lever' : 'polished_blackstone_button', props: { face: 'floor', facing: face } }, LATE) },
    seat: (u, y, w, face) => D(u, y, w, stairs('polished_blackstone_brick_stairs', OPP[face])),
    bunk: (u, y, w) => { D(u, y, w, slab('deepslate_brick_slab')); D(u, y + 2, w, slab('deepslate_brick_slab')) },
    target: (u, y, w) => { D(u, y, w, 'dark_oak_fence', LATE); D(u, y + 1, w, 'target', LATE) },
    bell: (u, y, w) => { D(u, y, w, 'polished_blackstone'); D(u, y + 1, w, { name: 'bell', props: { attachment: 'floor' } }, LATE) },
    lamp: (u, y, w) => { D(u, y, w, 'polished_blackstone_brick_wall'); D(u, y + 1, w, 'polished_blackstone_brick_wall'); D(u, y + 2, w, 'lantern', LATE) },
    soulLamp: (u, y, w) => { D(u, y, w, 'polished_blackstone_brick_wall'); D(u, y + 1, w, 'soul_lantern', LATE) },
    web: (u, y, w) => D(u, y + 6, w, 'cobweb'),
    sarcophagus: (u, y, w) => { D(u, y, w, 'polished_blackstone'); D(u, y + 1, w, slab('polished_blackstone_slab')) },
    glow: (u, y, w) => { D(u, y, w, 'shroomlight'); D(u, y + 1, w, 'red_stained_glass') },
    anchor: (u, y, w) => D(u, y, w, 'respawn_anchor'),
    lodestone: (u, y, w) => { D(u, y, w, 'lodestone'); D(u, y + 1, w, 'end_rod', LATE) },
    enchant: (u, y, w) => D(u, y, w, 'enchanting_table'),
    catalyst: (u, y, w) => D(u, y, w, 'sculk_catalyst'),
    chains: (u, y, w, face, fy) => { for (let yy = fy + SH - 1; yy >= fy + 4; yy--) D(u, yy, w, CHAIN); D(u, fy + 3, w, hang('lantern'), LATE) }
  }

  // Focal pieces: (room, cu, cw, y, put) where put(du, dy, dw, block, flags) is relative to the
  // centre and refuses cells kept free for walking; hu, hw = half sizes it may use.
  const FOCAL = {
    forge: (p, hu, hw) => { // a basin of molten kyber with anvils around it
      let whole = true
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (!p.inside(a, b)) whole = false
      if (!whole) { p(0, 0, 0, { name: 'anvil', props: { facing: 'north' } }); return }
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (Math.abs(a) === 2 || Math.abs(b) === 2) p(a, 0, b, 'polished_blackstone_bricks'); else p.molten(a, 0, b)
      for (const [a, b] of [[-3, 0], [3, 0], [0, -3], [0, 3]]) if (Math.abs(a) <= hu && Math.abs(b) <= hw) p(a, 0, b, { name: 'anvil', props: { facing: a ? 'north' : 'east' } })
      for (const [a, b] of [[-2, -2], [2, 2], [-2, 2], [2, -2]]) { p(a, 1, b, 'polished_blackstone_brick_wall'); p(a, 2, b, 'lantern', LATE) }
    },
    arena: (p, hu, hw) => { // a ring of red stone with corner posts
      const a1 = Math.min(hu, 6); const b1 = Math.min(hw, 8)
      for (let a = -a1; a <= a1; a++) for (let b = -b1; b <= b1; b++) p.floor(a, b, Math.abs(a) === a1 || Math.abs(b) === b1 ? 'red_nether_bricks' : (a + b) & 1 ? 'smooth_red_sandstone' : 'red_terracotta')
      for (const [a, b] of [[-a1, -b1], [a1, b1], [-a1, b1], [a1, -b1]]) { p(a, 0, b, 'polished_blackstone_brick_wall'); p(a, 1, b, 'polished_blackstone_brick_wall'); p(a, 2, b, 'soul_lantern', LATE) }
    },
    council: (p, hu, hw) => { // round table with a glowing map, twelve seats
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (Math.abs(a) + Math.abs(b) <= 3) { if (a === 0 && b === 0) { p(0, 0, 0, 'shroomlight'); p(0, 1, 0, 'red_stained_glass') } else p(a, 0, b, slab('polished_blackstone_slab', 'top')) }
      for (let i = 0; i < 12; i++) {
        const a = Math.round(4 * Math.cos(i * Math.PI / 6)); const b = Math.round(4 * Math.sin(i * Math.PI / 6))
        if (Math.abs(a) > hu || Math.abs(b) > hw) continue
        p(a, 0, b, stairs('polished_blackstone_brick_stairs', Math.abs(a) > Math.abs(b) ? (a > 0 ? 'east' : 'west') : (b > 0 ? 'south' : 'north')))
      }
    },
    holocrons: p => { // a small pyramid carrying the master holocron
      for (let k = 0; k < 3; k++) for (let a = -2 + k; a <= 2 - k; a++) for (let b = -2 + k; b <= 2 - k; b++) p(a, k, b, k === 2 ? 'crying_obsidian' : (Math.abs(a) === 2 - k || Math.abs(b) === 2 - k) ? stairs('polished_blackstone_brick_stairs', Math.abs(a) >= Math.abs(b) ? (a > 0 ? 'west' : 'east') : (b > 0 ? 'north' : 'south')) : 'polished_blackstone')
      p(0, 3, 0, 'soul_lantern', LATE)
    },
    meditation: (p, hu, hw) => { // mats around a crystal
      p(0, 0, 0, 'amethyst_block'); p(0, 1, 0, { name: 'amethyst_cluster', props: { facing: 'up' } }, LATE)
      for (let i = 0; i < 8; i++) { const a = Math.round(3 * Math.cos(i * Math.PI / 4)); const b = Math.round(3 * Math.sin(i * Math.PI / 4)); if (Math.abs(a) <= hu && Math.abs(b) <= hw) p(a, 0, b, i % 2 ? 'black_carpet' : 'red_carpet', LATE) }
      for (const [a, b] of [[-1, -1], [1, 1], [-1, 1], [1, -1]]) p(a, 0, b, { name: 'red_candle', props: { candles: '3' } }, LATE)
    },
    trophy: p => { p(0, 0, 0, 'chiseled_polished_blackstone'); p(0, 1, 0, 'polished_blackstone_wall'); p(0, 2, 0, 'dragon_head', LATE); for (const [a, b] of [[-2, 0], [2, 0], [0, -2], [0, 2]]) { p(a, 0, b, 'chiseled_deepslate'); p(a, 1, b, 'wither_skeleton_skull', LATE) } },
    war: (p, hu, hw) => { // a map table with consoles
      for (let a = -2; a <= 2; a++) for (let b = -1; b <= 1; b++) { p(a, 0, b, a === 0 || b === 0 ? 'shroomlight' : 'polished_deepslate'); p(a, 1, b, a === 0 || b === 0 ? 'red_stained_glass' : 'black_stained_glass') }
      for (const a of [-3, 3]) { if (Math.abs(a) > hu) continue; p(a, 0, 0, 'polished_deepslate'); p(a, 1, 0, { name: 'lever', props: { face: 'floor', facing: 'north' } }, LATE) }
    },
    alchemy: p => { for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) p(a, 0, b, 'cauldron'); p(0, 0, 0, 'polished_deepslate'); p(0, 1, 0, 'brewing_stand') },
    bunks: (p, hu, hw) => { for (let a = -Math.min(hu, 4); a <= Math.min(hu, 4); a += 2) for (let b = -Math.min(hw, 6); b <= Math.min(hw, 6); b += 4) { p(a, 0, b, slab('deepslate_brick_slab')); p(a, 0, b + 1, slab('deepslate_brick_slab')); p(a, 1, b, 'black_wool') } },
    racks: (p, hu, hw) => { for (let b = -Math.min(hw, 6); b <= Math.min(hw, 6); b += 3) for (let a = -Math.min(hu, 3); a <= Math.min(hu, 3); a++) { p(a, 0, b, 'polished_blackstone_brick_wall'); if (a % 2 === 0) p(a, 1, b, { name: 'lightning_rod', props: { facing: 'up' } }, LATE); else p(a, 1, b, 'iron_bars', LATE) } },
    relic: p => { p(0, 0, 0, 'lodestone'); p(0, 1, 0, 'red_stained_glass'); p(0, 2, 0, 'red_stained_glass'); for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) p(a, 0, b, stairs('polished_blackstone_brick_stairs', a > 0 ? 'west' : a < 0 ? 'east' : b > 0 ? 'north' : 'south')) },
    altar: p => { // sanctum: an anchor on a dais between four crystal pillars
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) p(a, 0, b, a === 0 && b === 0 ? 'crying_obsidian' : slab('polished_blackstone_slab'))
      p(0, 1, 0, 'respawn_anchor')
      for (const [a, b] of [[-2, -2], [2, 2], [-2, 2], [2, -2]]) { p(a, 0, b, 'chiseled_deepslate'); for (let i = 1; i <= 4; i++) p(a, i, b, 'red_stained_glass'); p(a, 5, b, 'shroomlight') }
    },
    cells: null
  }

  const THEMES = {
    armoury: { focal: 'racks', wall: ['rack', 'barrel', 'anvil', 'banner', 'target', 'grindstone', 'torch', 'rack', 'lamp', 'panel', 'skull', 'chains'] },
    prison: { focal: 'cells', wall: ['torch', 'skull', 'cauldron', 'chains', 'web', 'soulLamp', 'bush', 'panel'] },
    forge: { focal: 'forge', wall: ['furnace', 'anvil', 'kyber', 'cauldron', 'smithing', 'grindstone', 'chains', 'barrel', 'kyber', 'torch', 'rack', 'glow'] },
    arena: { focal: 'arena', wall: ['seat', 'seat', 'banner', 'seat', 'rack', 'seat', 'torch', 'seat', 'lamp', 'target', 'seat', 'bell'] },
    barracks: { focal: 'bunks', wall: ['bunk', 'barrel', 'bunk', 'rack', 'banner', 'bunk', 'torch', 'lamp', 'pot', 'panel'] },
    alchemy: { focal: 'alchemy', wall: ['brewing', 'cauldron', 'shelf', 'amethyst', 'crying', 'pot', 'candles', 'catalyst', 'roses', 'soulTorch', 'kyber', 'lamp'] },
    relic: { focal: 'relic', wall: ['holocron', 'pot', 'crying', 'skull', 'kyber', 'candles', 'banner', 'amethyst', 'panel', 'glow', 'lamp', 'lodestone'] },
    council: { focal: 'council', wall: ['banner', 'console', 'lamp', 'blackBanner', 'candles', 'pot', 'torch', 'panel', 'holocron', 'seat', 'roses', 'bell'] },
    archive: { focal: 'holocrons', wall: ['shelf', 'shelf', 'holocron', 'shelf', 'lectern', 'shelf', 'candles', 'shelf', 'holocron', 'enchant', 'shelf', 'lamp', 'pot'] },
    meditation: { focal: 'meditation', wall: ['candles', 'amethyst', 'roses', 'soulLamp', 'blackBanner', 'pot', 'crying', 'bush', 'candles', 'soulTorch', 'holocron', 'bell'] },
    trophy: { focal: 'trophy', wall: ['skull', 'pot', 'banner', 'skull', 'rack', 'lamp', 'crying', 'candles', 'panel', 'skull', 'torch', 'chains'] },
    war: { focal: 'war', wall: ['console', 'console', 'banner', 'lamp', 'console', 'panel', 'torch', 'seat', 'holocron', 'blackBanner', 'glow', 'barrel'] },
    scriptorium: { focal: null, wall: ['lectern', 'shelf', 'candles', 'shelf', 'holocron', 'pot', 'torch', 'seat', 'lamp', 'banner'] },
    stairhall: { focal: null, wall: ['banner', 'lamp', 'pot', 'torch', 'skull', 'blackBanner', 'candles', 'crying', 'roses', 'panel', 'chains', 'kyber'] },
    sanctum: { focal: 'altar', wall: ['kyber', 'candles', 'banner', 'crying', 'holocron', 'roses', 'soulLamp', 'amethyst', 'blackBanner', 'glow', 'pot', 'catalyst'] }
  }
  // which theme goes where: [storey][slot + side]
  const PLAN = [
    { 'west front': 'armoury', 'east front': 'prison', 'west back': 'forge', 'east back': 'arena', 'west rear': 'barracks', 'east rear': 'alchemy', apse: 'relic' },
    { centre: 'council', 'west front': 'scriptorium', 'east front': 'trophy', 'west back': 'archive', 'east back': 'meditation', 'west rear': 'alchemy', 'east rear': 'barracks', apse: 'relic' },
    { centre: 'war', 'west front': 'trophy', 'east front': 'scriptorium', 'west back': 'barracks', 'east back': 'alchemy', apse: 'trophy' }
  ]
  const HALLS = ['barracks', 'war', 'trophy', 'alchemy']
  const themeOf = r => {
    if (r.slot === 'sanctum') return 'sanctum'
    if (r.slot === 'stairhall') return 'stairhall'
    if (r.slot === 'hall') return HALLS[(r.L - T) % HALLS.length]
    const side = r.u1 > 0 ? 'east ' : r.u2 < 0 ? 'west ' : ''
    return (PLAN[r.L] || PLAN[2])[side + r.slot] || 'trophy'
  }

  function furnish (r) {
    const theme = THEMES[r.theme]
    const { L, fy, u1, u2, w1, w2 } = r
    const y = fy + 1
    const edge = []
    for (let u = u1; u <= u2; u++) { edge.push({ u, w: w1, face: 'south', o: [u, w1 - 1] }); edge.push({ u, w: w2, face: 'north', o: [u, w2 + 1] }) }
    for (let w = w1 + 1; w < w2; w++) { edge.push({ u: u1, w, face: 'east', o: [u1 - 1, w] }); edge.push({ u: u2, w, face: 'west', o: [u2 + 1, w] }) }
    const doors = edge.filter(e => !solid(e.o[0], y, e.o[1]) || !solid(e.o[0], y + 1, e.o[1]))
    const kept = (u, w) => reserved.has(rkey(L, u, w)) || holes[L].has(k2(u, w)) || doors.some(c => Math.max(Math.abs(c.u - u), Math.abs(c.w - w)) <= 2)
    r.free = (u, w) => u >= u1 && u <= u2 && w >= w1 && w <= w2 && !kept(u, w)
    // details along the walls
    let n = Math.floor(rng() * theme.wall.length)
    for (const e of edge) {
      if (kept(e.u, e.w) || G(e.u, y, e.w) || !G(e.u, fy, e.w)) continue
      if (rng() > P.density) continue
      const name = theme.wall[n++ % theme.wall.length]
      if ((name === 'web' || name === 'chains') && !solid(e.u, fy + SH, e.w)) continue
      ITEMS[name](e.u, y, e.w, e.face, fy)
    }
    // the focal piece, in the largest free square around the middle
    const cu = Math.round((u1 + u2) / 2); const cw = Math.round((w1 + w2) / 2)
    const hu = Math.floor((u2 - u1) / 2) - 3; const hw = Math.floor((w2 - w1) / 2) - 3
    if (r.theme === 'prison') cells(r, kept)
    else if (theme.focal && hu >= 2 && hw >= 2) {
      const inside = (a, b) => Math.abs(a) <= hu && Math.abs(b) <= hw && !kept(cu + a, cw + b)
      const p = (a, dy, b, block, flags) => { if (inside(a, b)) D(cu + a, y + dy, cw + b, block, flags) }
      p.floor = (a, b, block) => { if (inside(a, b)) swap(cu + a, fy, cw + b, block) }
      p.inside = inside
      p.molten = (a, dy, b) => {
        if (!inside(a, b)) return
        if (lava) { bp.lava(cu + a, y + dy, cz + cw + b, { tier: 3, late: true }); lavaCells.push([cu + a, y + dy, cz + cw + b]) } else { swap(cu + a, fy, cw + b, 'shroomlight'); D(cu + a, y + dy, cw + b, rng() < 0.3 ? 'red_stained_glass' : 'orange_stained_glass') }
      }
      FOCAL[theme.focal](p, hu, hw)
      r.focal = [cu, cw, hu, hw]
    }
    lights(r, 'lantern')
    // a carpet band around the room, two cells from the walls
    if (P.rugs && u2 - u1 >= 8 && w2 - w1 >= 8) {
      for (let u = u1 + 2; u <= u2 - 2; u++) {
        for (let w = w1 + 2; w <= w2 - 2; w++) {
          if (u !== u1 + 2 && u !== u2 - 2 && w !== w1 + 2 && w !== w2 - 2) continue
          if (holes[L].has(k2(u, w)) || !solid(u, fy, w) || G(u, y, w)) continue
          D(u, y, w, (u + w) % 4 === 0 ? 'red_carpet' : 'black_carpet', LATE)
        }
      }
    }
    // corruption creeping in at the corners
    for (const [u, w] of [[u1, w1], [u2, w2], [u1, w2], [u2, w1]]) if (rng() < P.density * 0.6 && !kept(u, w) && !G(u, y, w)) { const e = G(u, fy, w); if (e) { swap(u, fy, w, 'sculk'); if (rng() < 0.5) D(u, y, w, 'sculk_vein', LATE) } }
  }

  // lanterns on chains from the ceiling, on a grid
  function lights (r, kind) {
    const { fy, u1, u2, w1, w2 } = r
    for (let u = u1 + 1; u < u2; u++) {
      for (let w = w1 + 1; w < w2; w++) {
        if (mod(u, 5) !== 2 || mod(w, 5) !== 2 || !solid(u, fy + SH, w)) continue
        if (G(u, fy + SH - 1, w) || G(u, fy + SH - 2, w) || G(u, fy + SH - 3, w)) continue
        D(u, fy + SH - 1, w, CHAIN); D(u, fy + SH - 2, w, CHAIN); D(u, fy + SH - 3, w, hang(kind), LATE)
      }
    }
  }

  // prison: cells along the outer wall, bars in front, each with an open doorway
  function cells (r, kept) {
    const { fy, u1, u2, w1, w2 } = r
    const y = fy + 1
    const outer = u1 > 0 ? u2 : u1; const s = u1 > 0 ? -1 : 1 // cells run along the outer wall, opening inwards
    for (let w = w1; w <= w2; w++) {
      const i = mod(w - w1, 5)
      for (let d = 0; d <= 3; d++) {
        const u = outer + s * d
        if (kept(u, w)) continue
        if (i === 4 && d < 3) { for (let yy = y; yy <= y + 3; yy++) W(u, yy, w, WALL()) } else if (d === 3 && i !== 1) { for (let yy = y; yy <= y + 3; yy++) W(u, yy, w, 'iron_bars', LATE) } else if (d === 0 && i === 0) { D(u, y, w, slab('deepslate_brick_slab')) } else if (d === 0 && i === 2) D(u, y, w, rng() < 0.5 ? 'skeleton_skull' : 'cauldron', LATE)
      }
    }
  }

  function decorate () {
    const { ih: ih0, fy: fy0 } = LV[0]
    for (const r of rooms) { r.theme = themeOf(r); furnish(r) }
    // red runner from the plot edge to the throne
    for (let u = -1; u <= 1; u++) {
      for (let z = LIM; z > F + YB + 1; z--) add(u, 0, z, 'red_carpet', LATE)
      for (let w = B; w >= -11; w--) if (!G(u, fy0 + 1, w)) D(u, fy0 + 1, w, 'red_carpet', LATE)
      for (let w = -15; w >= -17; w--) D(u, fy0 + 4, w, 'red_carpet', LATE)
    }
    // great hall: banners and lamps on the columns, statuettes in the aisles, chandeliers
    for (let w = 4; w <= ih0 - 2; w += 4) {
      for (const s of [-1, 1]) {
        D(s * 6, fy0 + 4, w, { name: 'red_wall_banner', props: { facing: s > 0 ? 'west' : 'east' } }, LATE)
        D(s * 8, fy0 + 3, w, { name: 'redstone_wall_torch', props: { facing: s > 0 ? 'east' : 'west' } }, LATE)
        if (w % 8 === 0) ITEMS.lamp(s * 10, fy0 + 1, w); else if (rng() < P.density) ITEMS[['skull', 'pot', 'kyber', 'candles', 'crying'][Math.floor(rng() * 5)]](s * 10, fy0 + 1, w)
      }
    }
    lights({ fy: fy0, u1: -11, u2: 11, w1: 1, w2: ih0 }, 'lantern')
    // throne hall: light pylons beside the throne, braziers on the dais, banners, long chandeliers
    const top = LV[T - 1].fy + SH
    for (const s of [-1, 1]) {
      for (let y = throneY; y <= throneY + 6; y++) D(s * 4, y, -19, y === throneY ? 'chiseled_deepslate' : y % 2 ? 'red_stained_glass' : 'shroomlight')
      D(s * 3, throneY, -15, 'polished_blackstone_brick_wall'); D(s * 3, throneY + 1, -15, 'lantern', LATE)
      D(s * 2, throneY + 4, -18, { name: 'red_wall_banner', props: { facing: 'south' } }, LATE)
      for (const w of [-17, -13, -9, -5]) {
        D(s * 11, fy0 + 4, w, { name: 'black_wall_banner', props: { facing: s > 0 ? 'west' : 'east' } }, LATE)
        if (solid(s * 12, fy0 + 2, w + 2)) D(s * 11, fy0 + 2, w + 2, { name: 'redstone_wall_torch', props: { facing: s > 0 ? 'west' : 'east' } }, LATE)
        ITEMS[w % 2 ? 'skull' : 'lamp'](s * 11, fy0 + 1, w + 1)
      }
      for (const w of [-16, -6]) {
        if (!solid(s * 5, top, w)) continue
        for (let y = top - 1; y >= fy0 + 9; y--) D(s * 5, y, w, CHAIN)
        // the chandelier hangs on its chain, so it comes after the chains: late
        D(s * 5, fy0 + 8, w, 'shroomlight', LATE)
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { D(s * 5 + a, fy0 + 8, w + b, 'polished_blackstone_brick_wall', LATE); D(s * 5 + a, fy0 + 7, w + b, hang('lantern'), LATE) }
      }
    }
    for (let u = -10; u <= 10; u += 4) { D(u, fy0 + 1, HB + 1, 'polished_blackstone_brick_wall'); D(u, fy0 + 2, HB + 1, { name: 'red_candle', props: { candles: '4' } }, LATE) }
    // galleries: lamps on the railing
    for (let L = 1; L < T; L++) {
      const fy = LV[L].fy
      for (let u = -10; u <= 10; u += 5) for (const w of [VOID.w1 - 1, VOID.w2 + 1]) { const e = G(u, fy + 1, w); if (e && /_wall$/.test(e.name)) D(u, fy + 2, w, 'lantern', LATE) }
      for (let w = VOID.w1; w <= VOID.w2; w += 4) for (const u of [-10, 10]) { const e = G(u, fy + 1, w); if (e && /_wall$/.test(e.name)) D(u, fy + 2, w, 'soul_lantern', LATE) }
      lights({ fy, u1: -12, u2: 12, w1: HB, w2: 0 }, 'lantern')
    }
    // crypt: sarcophagi between the pillars, soul lanterns, cobwebs, skulls
    for (let u = -ih0 + 2; u <= ih0 - 2; u++) {
      for (let w = -ih0 + 2; w <= ih0 - 2; w++) {
        if (reserved.has(rkey('C', u, w))) continue
        const a = mod(u, 6); const b = mod(w, 6)
        if (((a === 3 && b === 0) || (a === 0 && b === 3)) && solid(u, YB, w)) add(u, YB - 1, cz + w, hang(a === 3 ? 'lantern' : 'soul_lantern'), LATE)
        else if (a === 3 && (b === 2 || b === 3 || b === 4) && mod(Math.floor(u / 6) + Math.floor(w / 6), 2) === 0 && rng() < P.density + 0.2) {
          if ([2, 3, 4].every(q => !reserved.has(rkey('C', u, w - b + q)))) { A(u, 0, w, b === 2 ? 'chiseled_deepslate' : 'polished_blackstone'); A(u, 1, w, b === 2 ? { name: 'black_candle', props: { candles: '2' } } : slab('polished_blackstone_slab'), b === 2 ? LATE : undefined) }
        } else if (a === 1 && b === 0 && rng() < 0.5 * P.density && solid(u, YB, w)) A(u, YB - 1, w, 'cobweb')
        else if (a === 0 && b === 1 && rng() < 0.3 * P.density) A(u, 0, w, rng() < 0.5 ? 'skeleton_skull' : 'decorated_pot', LATE)
        else if (a === 5 && b === 5 && rng() < 0.25 * P.density) { swap(u, -1, w, 'sculk'); A(u, 0, w, 'sculk_vein', LATE) }
      }
    }
    // terraces and roof: lanterns on the parapet, banners on the walls, braziers at the doors
    for (let L = 1; L <= N; L++) {
      const fy = YB + SH * L
      const e = LV[L - 1].h
      for (let a = -e + 3; a <= e - 3; a += 6) for (const [u, w] of [[a, -e], [a, e], [-e, a], [e, a]]) { const top = G(u, fy + 2, w) ? fy + 3 : G(u, fy + 1, w) ? fy + 2 : 0; if (top) D(u, top, w, 'lantern', LATE) }
      for (const [u, w] of [[-e, -e], [e, e], [-e, e], [e, -e]]) D(u, fy + 4, w, 'soul_lantern', LATE)
      if (L < N) {
        const { h } = LV[L]
        for (let a = -h + 3; a <= h - 3; a += 6) {
          if (Math.abs(a) < 8) continue
          const f = ['south', 'north', 'east', 'west']
          ;[[a, h + 1], [a, -h - 1], [h + 1, a], [-h - 1, a]].forEach(([u, w], i) => { if (!G(u, fy + 1, w) && solid(u - (i === 2 ? 1 : i === 3 ? -1 : 0), fy + 5, w - (i === 0 ? 1 : i === 1 ? -1 : 0))) D(u, fy + 5, w, { name: 'red_wall_banner', props: { facing: f[i] } }, LATE) })
        }
      }
    }
    // ceilings: a cornice along the walls and ribs every six blocks
    if (P.ribs) {
      for (let L = 0; L < N; L++) {
        const { ih, fy } = LV[L]
        const y = fy + SH - 1
        for (let u = -ih; u <= ih; u++) {
          for (let w = -ih; w <= ih; w++) {
            if (G(u, y, w) || !solid(u, y + 1, w)) continue
            const wallAt = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([a, b]) => solid(u + a, y, w + b) && solid(u + a, y - 1, w + b))
            if (wallAt) D(u, y, w, stairs('deepslate_brick_stairs', DIRNAME(wallAt[0], wallAt[1]), 'top'))
            else if (mod(u, 6) === 0 || mod(w, 6) === 0) D(u, y, w, mod(u, 6) === 0 && mod(w, 6) === 0 ? 'chiseled_deepslate' : slab('deepslate_brick_slab', 'top'))
          }
        }
      }
    }
    // buttresses against the outer walls, at the pilasters
    if (P.buttresses) {
      for (let L = 0; L < N; L++) {
        const { h, fy } = LV[L]
        const y0 = L === 0 ? 0 : fy + 1
        for (let a = -h + 6; a <= h - 6; a++) {
          if (mod(a, 6) !== 0) continue
          for (const [du, dw] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
            if (dw > 0 && Math.abs(a) <= (L === 0 ? 26 : 8)) continue // portal, cleft, doors, front stairs
            if (dw < 0 && a >= 0 && a <= 8) continue
            if (du !== 0 && a >= -14 && a <= 6) continue // side doors and the outside stairs
            const at = k => du ? [du * (h + k), a] : [a, dw * (h + k)]
            const face = DIRNAME(-du, -dw)
            const [u1, w1] = at(1); const [u2, w2] = at(2)
            for (let y = y0; y <= fy + 4; y++) D(u1, y, w1, y === fy + 4 ? 'chiseled_deepslate' : 'polished_blackstone_bricks')
            D(u1, fy + 5, w1, stairs('polished_blackstone_brick_stairs', face))
            for (let y = y0; y <= fy + 1; y++) D(u2, y, w2, 'polished_blackstone_bricks')
            D(u2, fy + 2, w2, stairs('polished_blackstone_brick_stairs', face))
          }
        }
      }
    }
    // front facade: banners beside the portal
    for (const u of [-4, 4]) D(u, fy0 + 5, B + 1, { name: 'red_wall_banner', props: { facing: 'south' } }, LATE)
    // avenue: braziers and banner posts
    for (let z = F + YB + 9; z <= LIM - 2; z += 6) {
      for (const x of [-5, 5]) { add(x, 0, z, 'polished_blackstone'); add(x, 1, z, 'campfire') }
    }
    for (const x of [-9, 9]) { add(x, 0, F + YB + 4, 'polished_blackstone'); add(x, 1, F + YB + 4, 'polished_blackstone_brick_wall'); add(x, 2, F + YB + 4, 'lantern', LATE) }
    // the roof under the monolith: a ring of lamps
    for (const [u, w] of [[-4, 0], [4, 0], [0, 4], [0, -4]]) { if (G(u, FYN + 1, w) || !G(u, FYN, w)) continue; D(u, FYN + 1, w, 'polished_blackstone_brick_wall'); D(u, FYN + 2, w, 'soul_lantern', LATE) }
  }

  // ---- assemble ------------------------------------------------------------------
  shell()
  circulation()
  for (const c of cuts) cut(c)
  mainAxis()

  bp.tier = 2
  partitions()
  if (P.columns) columns()
  crypt()
  grounds()

  bp.tier = 3
  decorate()

  // what a later tier would have to place under or inside finished earlier tiers is left out
  for (const e of buried(bp.list())) bp.delete(e.x, e.y, e.z)

  // light: wherever people walk under a roof or on a terrace and it is darker than 7, hang a
  // lantern from the ceiling or set a glowing block into the floor
  let lamps = 0
  for (let round = 0; round < 6; round++) {
    const list = bp.list()
    const lm = lightMap(list)
    const res = walk(list, { start: { x: 0, y: 0, z: LIM }, half: LIM })
    const dark = res.reached.filter(c => lm.at(c.x, c.y, c.z) < 7 && (c.y > 0 || lm.roofed(c.x, c.y, c.z)))
    if (!dark.length) break
    const placed = []
    for (const c of dark) {
      if (placed.some(p => Math.abs(p.x - c.x) + Math.abs(p.z - c.z) + Math.abs(p.y - c.y) < 7)) continue
      let top = c.y + 2
      while (top <= c.y + 13 && !bp.get(c.x, top, c.z)) top++
      const roof = bp.get(c.x, top, c.z)
      if (roof && top >= c.y + 4 && roof.action === 'place' && !NOT_FULL.test(roof.name)) {
        for (let y = top - 1; y > c.y + 3; y--) bp.set(c.x, y, c.z, CHAIN, { tier: 3 })
        bp.set(c.x, c.y + 3, c.z, hang('lantern'), { tier: 3, late: true })
      } else {
        const fl = bp.get(c.x, c.y - 1, c.z)
        if (!fl || fl.action !== 'place' || NOT_FULL.test(fl.name) || bp.get(c.x, c.y, c.z)) continue
        fl.name = 'shroomlight'; delete fl.props
      }
      placed.push(c); lamps++
    }
    if (!placed.length) break
  }

  // lava: nothing that burns within four blocks
  let burnable = 0
  if (lavaCells.length) {
    for (const e of bp.list()) {
      if (e.action !== 'place' || !FLAMMABLE.test(e.name)) continue
      if (lavaCells.some(([x, y, z]) => Math.abs(x - e.x) <= 4 && Math.abs(y - e.y) <= 4 && Math.abs(z - e.z) <= 4)) { bp.delete(e.x, e.y, e.z); burnable++ }
    }
  }
  // decoration that lost its support (a detail next to a kept-free cell) is left out
  let dropped = 0
  for (let pass = 0; pass < 6; pass++) {
    const loose = unsupported(bp.list()).filter(e => e.tier === 3)
    if (!loose.length) break
    for (const e of loose) { bp.delete(e.x, e.y, e.z); dropped++ }
  }

  // ---- waypoints: one per room, terrace, and the special places -----------------------
  const waypoints = [{ name: 'throne dais', x: 0, y: throneY, z: cz - 16 }]
  const standable = (u, y, w) => solid(u, y - 1, w) && !G(u, y, w) && !G(u, y + 1, w)
  const near = (name, y, cu, cw, u1, u2, w1, w2) => {
    let best = null
    for (let u = u1; u <= u2; u++) for (let w = w1; w <= w2; w++) { if (!standable(u, y, w)) continue; const d = Math.abs(u - cu) + Math.abs(w - cw); if (!best || d < best[0]) best = [d, u, w] }
    if (best) waypoints.push({ name, x: best[1], y, z: cz + best[2] })
  }
  near('great hall', LV[0].fy + 1, 4, 10, -11, 11, 1, LV[0].ih)
  near('throne hall', LV[0].fy + 1, 0, -6, -11, 11, HB + 1, -1)
  near('crypt', 0, 5, 5, -LV[0].ih, LV[0].ih, -LV[0].ih, LV[0].ih)
  for (const r of rooms) near(`${r.name} (${r.theme})`, r.fy + 1, Math.round((r.u1 + r.u2) / 2) + 3, Math.round((r.w1 + r.w2) / 2) + 3, r.u1, r.u2, r.w1, r.w2)
  for (let L = 1; L < T; L++) near(`gallery ${L}`, LV[L].fy + 1, 10, -10, -11, 11, HB + 1, -1)
  for (let L = 1; L < N; L++) { const { h, fy } = LV[L]; for (const [n, u, w] of [['south', 8, h + 3], ['north', 0, -h - 3], ['east', h + 3, 6], ['west', -h - 3, 6]]) near(`terrace ${L} ${n}`, fy + 1, u, w, u - 2, u + 2, w - 2, w + 2) }
  near('roof', FYN + 1, 3, 3, -5, 5, -5, 5)
  if (P.curtain) for (const [n, x, z] of [['east', LIM - 1, 0], ['north', 0, -LIM + 1], ['west', -LIM + 1, 0], ['over the gate', 0, LIM - 1]]) waypoints.push({ name: `curtain wall ${n}`, x, y: P.curtain, z })

  bp.meta = {
    design: 'sith',
    size,
    lava,
    walk: { start: { x: 0, y: 0, z: LIM }, half: LIM, notFloor: [{ name: 'the monolith', min: [-LIM, FYN + 8, -LIM], max: [LIM, MAX_Y + 1, LIM] }] },
    waypoints,
    rooms: rooms.map(r => `${r.name}: ${r.theme}`),
    droppedDetails: dropped,
    addedLamps: lamps,
    removedNearLava: burnable
  }
  return bp
}

// every distinct block + state combination the design uses: [{ pattern, count, group }]
const sithPatterns = opts => patterns(sith(opts).list()).map(p => ({ ...p, group: patternGroup(p.pattern) }))

module.exports = { sith, SIZES, patterns: sithPatterns }
