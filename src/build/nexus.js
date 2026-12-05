// "Nexus": a science-fiction landmark filling a 124 x 124 plot, placed block by block.
//   tier 1: plaza core (dark tiles with glowing circuit traces) and the central spire: a twisting
//           hyperboloid of glass with white fins, counter-rotating neon strips, observation decks,
//           a halo ring and a beacon on top
//   tier 2: rest of the plaza with its reflecting pools, the tilted orbital ring on glass spokes,
//           satellite towers (pods, stacked discs, orb, sail, double helix), glass sky-bridges
//   tier 3: hovering ship over its landing pad, maglev loop with a train, planet hologram over a
//           projector, beacons whose beams pass through the orbital ring, city blocks, light posts
// Local coordinates: origin = centre, y = 0 is the first layer above the flat ground. The plaza is
// laid ON the ground at y = 0 (a low podium); glowing inlays replace the ground block at y = -1.
// Colours: white / gray / black, cyan neon, magenta as the accent.
const { Blueprint, unsupported } = require('./blueprint')
const { mulberry32 } = require('../common')

const LIM = 61 // half width of the footprint: x and z run from -61 to 61
const MAX_Y = 125

const SIZES = {
  // H: top of the spire body (dome, beacon and spikes come on top), ringY/ringR/tilt/tube: orbital
  // ring, ring2: smaller second ring tilted the other way, towers: how many satellite towers,
  // floorEvery: interior floors of the spire (0 = none), fence: spacing of the light posts on the edge
  small: { H: 64, dome: 8, decks: [0.45, 0.8], floorEvery: 0, ringR: 43, ringY: 36, tilt: 19, tube: 1.0, ring2: null, towers: 3, towerH: 0.8, orbR: 6, traces: 5, shipY: 24, holoR: 6, pods: 4, city: 0, posts: false, fence: 0 },
  medium: { H: 84, dome: 9, decks: [0.32, 0.56, 0.8], floorEvery: 8, ringR: 44, ringY: 44, tilt: 20, tube: 1.35, ring2: { R: 24, y: 58, tilt: 30, tube: 1.0 }, towers: 4, towerH: 1, orbR: 7, traces: 7, shipY: 27, holoR: 7, pods: 5, city: 4, posts: true, fence: 16 },
  large: { H: 104, dome: 9, decks: [0.27, 0.48, 0.66, 0.82], floorEvery: 4, ringR: 44, ringY: 54, tilt: 22, tube: 1.75, ring2: { R: 26, y: 67, tilt: 30, tube: 1.35 }, towers: 5, towerH: 1.2, orbR: 8, traces: 9, shipY: 30, holoR: 7, pods: 7, city: 8, posts: true, fence: 8 }
}

const TAU = Math.PI * 2
const rad = deg => deg * Math.PI / 180
const angDiff = (a, b) => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d }
const GLASSY = /glass$/

function nexus ({ size = 'medium', seed = 7, repair = true } = {}) {
  const P = SIZES[size] || SIZES.medium
  const bp = new Blueprint()
  const rng = mulberry32((seed ^ 0x4e455855) >>> 0)

  const ok = (x, y, z) => Math.abs(x) <= LIM && Math.abs(z) <= LIM && y >= -2 && y <= MAX_Y
  // put: overwrites blocks of the current tier, never those of an earlier one
  const put = (x, y, z, b, flags) => {
    if (!ok(x, y, z)) return
    const cur = bp.get(x, y, z)
    if (cur && cur.tier < bp.tier) return
    bp.set(x, y, z, b, flags)
  }
  // add: only into empty cells
  const add = (x, y, z, b, flags) => { if (ok(x, y, z) && !bp.get(x, y, z)) bp.set(x, y, z, b, flags) }
  const LATE = { late: true }
  // cells of a straight line, each touching the next by a face
  function line3 (a, b) {
    const n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), Math.abs(b[2] - a[2])) * 2) + 1
    let p = a.map(Math.round)
    const cells = [p]
    for (let i = 1; i <= n; i++) {
      const q = [0, 1, 2].map(k => Math.round(a[k] + (b[k] - a[k]) * i / n))
      while (p[0] !== q[0] || p[1] !== q[1] || p[2] !== q[2]) {
        p = [...p]
        const k = p[0] !== q[0] ? 0 : p[2] !== q[2] ? 2 : 1
        p[k] += Math.sign(q[k] - p[k])
        cells.push(p)
      }
    }
    return cells
  }
  // fn(x, z, d, theta) for every cell whose distance d from (cx, cz) is in (r0, r1]
  const annulus = (cx, cz, r0, r1, fn) => {
    const R = Math.ceil(r1)
    for (let dx = -R; dx <= R; dx++) {
      for (let dz = -R; dz <= R; dz++) {
        const d = Math.hypot(dx, dz)
        if (d > r0 && d <= r1) fn(cx + dx, cz + dz, d, Math.atan2(dz, dx))
      }
    }
  }
  const disc = (cx, cz, r, fn) => annulus(cx, cz, -1, r + 0.5, fn)
  const ring = (cx, cz, r, fn) => annulus(cx, cz, r - 0.5, r + 0.5, fn)
  // Surface cells of a solid given by inside(dx, dy, dz), searched in a box of half sizes bx, by, bz.
  // A cell counts when a face or edge neighbour is outside, which keeps the shell connected by faces.
  const N18 = []
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (Math.abs(a) + Math.abs(b) + Math.abs(c) === 1 || Math.abs(a) + Math.abs(b) + Math.abs(c) === 2) N18.push([a, b, c])
  const shell = (bx, by, bz, inside, fn) => {
    for (let dx = -bx; dx <= bx; dx++) {
      for (let dy = -by; dy <= by; dy++) {
        for (let dz = -bz; dz <= bz; dz++) {
          if (inside(dx, dy, dz) && N18.some(([a, b, c]) => !inside(dx + a, dy + b, dz + c))) fn(dx, dy, dz)
        }
      }
    }
  }
  // 3 x 3 iron base at y, beacon in a glass cage, coloured glass above it, light spikes at the corners
  const beacons = []
  function beacon (x, y, z, glass, spikes = 0) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        put(x + dx, y, z + dz, 'iron_block')
        if (dx || dz) put(x + dx, y + 1, z + dz, 'light_blue_stained_glass')
        if ((dx === 0) !== (dz === 0)) put(x + dx, y + 2, z + dz, 'light_blue_stained_glass')
        if (dx && dz) for (let i = 0; i < spikes; i++) put(x + dx, y + 2 + i, z + dz, 'end_rod', LATE)
      }
    }
    put(x, y + 1, z, 'beacon')
    put(x, y + 2, z, glass)
    beacons.push([x, y + 1, z, glass])
  }

  // ---- plaza -----------------------------------------------------------------
  const POOLS = []
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) POOLS.push([Math.min(sx * 14, sx * 34), Math.min(sz * 50, sz * 56), Math.max(sx * 14, sx * 34), Math.max(sz * 50, sz * 56)])
  const poolAt = (x, z, grow = 0) => POOLS.some(([x1, z1, x2, z2]) => x >= x1 - grow && x <= x2 + grow && z >= z1 - grow && z <= z2 + grow)
  const CORE_R = 36.5 // plaza inside this radius belongs to tier 1
  const vias = []
  function plaza () {
    // circuit traces: generated for one quadrant on the 8 compass directions, repeated four times
    const glow = new Map() // "x,z" -> 'c' cyan, 'm' magenta, 'v' via
    const D8 = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
    const k2 = (x, z) => `${x},${z}`
    const rot = (x, z, q) => { for (let i = 0; i < q; i++) [x, z] = [-z, x]; return [x, z] }
    const busy = (x, z, own) => {
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const g = glow.get(k2(x + dx, z + dz)); if (g && g.id !== own) return true }
      return false
    }
    for (let i = 0; i < P.traces; i++) {
      const a = (i + 0.5) / P.traces * Math.PI / 2
      const kind = i % 3 === 1 ? 'm' : 'c'
      let x = Math.round(17 * Math.cos(a)); let z = Math.round(17 * Math.sin(a))
      const radial = () => Math.round(Math.atan2(z, x) / (Math.PI / 4))
      let dir = radial()
      const cells = []
      const limit = 40 + Math.floor(rng() * 19)
      let run = 4 + Math.floor(rng() * 8)
      for (let step = 0; step < 90; step++) {
        if (Math.max(Math.abs(x), Math.abs(z)) > Math.min(58, limit) || x < 1 || z < 0 || busy(x, z, i) || poolAt(x, z, 2)) break
        cells.push([x, z])
        glow.set(k2(x, z), { kind, id: i })
        if (--run <= 0) {
          run = 4 + Math.floor(rng() * 9)
          const want = radial() + (rng() < 0.5 ? -1 : 1)
          dir = Math.max(radial() - 1, Math.min(radial() + 1, want))
        }
        const [dx, dz] = D8[((dir % 8) + 8) % 8]
        x += dx; z += dz
      }
      if (cells.length) { const [vx, vz] = cells[cells.length - 1]; glow.get(k2(vx, vz)).kind = 'v' }
    }
    const traces = new Map()
    for (const [k, g] of glow) {
      const [x, z] = k.split(',').map(Number)
      for (let q = 0; q < 4; q++) { const [rx, rz] = rot(x, z, q); traces.set(k2(rx, rz), g.kind); if (g.kind === 'v') vias.push([rx, rz]) }
    }
    for (let x = -LIM; x <= LIM; x++) {
      for (let z = -LIM; z <= LIM; z++) {
        const r = Math.hypot(x, z)
        const tier = r <= CORE_R ? 1 : 2
        const edge = Math.max(Math.abs(x), Math.abs(z))
        if (poolAt(x, z)) {
          bp.water(x, 0, z, { tier: 2 })
          bp.set(x, -1, z, ((x + z) % 3 + 3) % 3 === 0 ? 'sea_lantern' : 'dark_prismarine', { tier: 2 })
          continue
        }
        const t = traces.get(k2(x, z))
        let name
        if (edge === LIM) name = (x + z) % 4 === 0 ? 'sea_lantern' : 'smooth_quartz'
        else if (poolAt(x, z, 1)) name = 'smooth_quartz'
        else if (t === 'v') name = 'pearlescent_froglight'
        else if (t) {
          name = t === 'm' ? 'magenta_stained_glass' : 'cyan_stained_glass'
          bp.set(x, -1, z, 'sea_lantern', { tier }) // the light under the glass
        } else if (r < 16.5) name = r > 15.5 ? ((x + z) & 1 ? 'sea_lantern' : 'smooth_quartz') : 'polished_deepslate'
        else if (Math.abs(r - 36) < 0.6) name = 'gray_concrete'
        else if (Math.abs(r - P.ringR) < 0.6) name = Math.floor(Math.atan2(z, x) * 14 + 100) & 1 ? 'cyan_concrete' : 'gray_concrete'
        else if (x % 8 === 0 && z % 8 === 0) name = 'sea_lantern' // a grid of light points
        else if (x % 8 === 0 || z % 8 === 0) name = 'polished_blackstone'
        else name = (Math.floor(x / 8) + Math.floor(z / 8)) & 1 ? 'black_concrete' : 'deepslate_tiles'
        bp.set(x, 0, z, name, { tier })
      }
    }
  }

  // ---- spire -----------------------------------------------------------------
  const { H } = P
  const rB = 12; const rW = 5.5; const rT = 8; const tw = 0.6
  const spireR = y => {
    const t = Math.min(1, y / H)
    return t < tw ? rW + (rB - rW) * ((tw - t) / tw) ** 2 : rW + (rT - rW) * ((t - tw) / (1 - tw)) ** 2
  }
  const TWIST = rad(150)
  const finAngle = (k, y) => rad(15) + k * TAU / 6 + TWIST * y / H
  const neonAngle = (j, y) => rad(45) + j * TAU / 3 - 2 * TWIST * y / H
  const onFin = (theta, y, r, w = 0.8) => { for (let k = 0; k < 6; k++) if (Math.abs(angDiff(theta, finAngle(k, y))) * r < w) return true; return false }
  const onNeon = (theta, y, r) => { for (let j = 0; j < 3; j++) if (Math.abs(angDiff(theta, neonAngle(j, y))) * r < 0.65) return true; return false }
  function spire () {
    const skin = y => y > H * 0.8 ? 'white_stained_glass' : y % 8 === 0 ? 'cyan_stained_glass' : 'light_blue_stained_glass'
    for (let y = 1; y <= H; y++) {
      const r = spireR(y)
      annulus(0, 0, r - 0.7, r + 0.5, (x, z, d, th) => {
        const portal = Math.abs(x) <= 1 || Math.abs(z) <= 1
        if (y <= 4 && portal) return
        if (y === 5 && portal) return put(x, y, z, 'sea_lantern')
        put(x, y, z, onFin(th, y, d) ? 'white_concrete' : onNeon(th, y, d) ? 'sea_lantern' : skin(y))
      })
      // fins stand out from the skin and spread into buttresses at the foot
      const ext = y < H * 0.3 ? 1 + Math.round(4 * (1 - y / (H * 0.3)) ** 1.5) : y < H * 0.75 ? 1 : 0
      if (ext) {
        for (let k = 0; k < 6; k++) {
          const a = finAngle(k, y)
          const cells = line3([r * Math.cos(a), y, r * Math.sin(a)], [(r + ext) * Math.cos(a), y, (r + ext) * Math.sin(a)])
          cells.forEach(([x, , z], i) => put(x, y, z, i === cells.length - 1 && y % 4 === 0 ? 'sea_lantern' : 'white_concrete'))
        }
      }
      put(0, y, 0, y % 3 === 0 ? 'sea_lantern' : 'quartz_pillar')
      if (P.floorEvery && y % P.floorEvery === 0) annulus(0, 0, 0.5, r - 0.7, (x, z) => put(x, y, z, 'white_concrete'))
    }
    // observation decks: a saucer around the skin with a lit rim and a glass railing
    for (const f of P.decks) {
      const y = Math.round(f * H)
      const r = spireR(y)
      annulus(0, 0, r + 0.5, r + 5.5, (x, z, d) => put(x, y, z, d > r + 4.5 && (x + z) & 1 ? 'sea_lantern' : 'smooth_quartz'))
      annulus(0, 0, r + 4.5, r + 5.5, (x, z) => put(x, y + 1, z, 'light_blue_stained_glass_pane', LATE))
      annulus(0, 0, r + 0.5, r + 3.5, (x, z) => put(x, y - 1, z, 'white_concrete'))
      annulus(0, 0, r + 0.5, r + 2, (x, z) => put(x, y - 2, z, 'white_concrete'))
    }
    // halo: a ring held away from the tower on glass spokes
    const yh = Math.round(H * 0.91)
    const R = spireR(yh) + 9
    annulus(0, 0, R - 0.5, R + 0.5, (x, z) => { put(x, yh, z, 'smooth_quartz'); put(x, yh + 1, z, 'quartz_block') })
    annulus(0, 0, R - 1.5, R - 0.5, (x, z) => put(x, yh, z, 'sea_lantern'))
    for (let k = 0; k < 6; k++) {
      const a = finAngle(k, yh)
      for (const [x, y, z] of line3([spireR(yh) * Math.cos(a), yh, spireR(yh) * Math.sin(a)], [(R - 1) * Math.cos(a), yh, (R - 1) * Math.sin(a)])) add(x, y, z, 'light_blue_stained_glass')
    }
    // dome
    const domeR = i => Math.max(1.6, rT * Math.cos(i / P.dome * Math.PI / 2 * 0.95))
    for (let i = 1; i <= P.dome; i++) {
      const y = H + i
      const r = domeR(i)
      const inner = i === P.dome ? -1 : domeR(i + 1) - 0.7
      annulus(0, 0, Math.min(inner, r - 0.7), r + 0.5, (x, z, d, th) => put(x, y, z, i === P.dome || onFin(th, y, d) ? 'white_concrete' : onNeon(th, y, d) ? 'sea_lantern' : 'white_stained_glass'))
      if (i < P.dome) put(0, y, 0, y % 3 === 0 ? 'sea_lantern' : 'quartz_pillar')
    }
    beacon(0, H + P.dome + 1, 0, 'light_blue_stained_glass', 6)
  }

  // ---- orbital rings -----------------------------------------------------------
  // A circle of radius R around (0, y, 0) in a plane tilted by `tilt`, highest at azimuth `high`.
  function ringGeometry ({ R, y, tilt, high }) {
    const t = rad(tilt); const hi = rad(high)
    const n = [-Math.sin(t) * Math.cos(hi), Math.cos(t), -Math.sin(t) * Math.sin(hi)]
    const u = [-Math.sin(hi), 0, Math.cos(hi)]
    const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
    const point = a => [0, 1, 2].map(k => (k === 1 ? y : 0) + R * (Math.cos(a) * u[k] + Math.sin(a) * v[k]))
    // the point of the ring above the horizontal direction az
    const above = az => {
      let best = null
      for (let i = 0; i < 720; i++) { const p = point(i / 720 * TAU); const d = Math.abs(angDiff(Math.atan2(p[2], p[0]), az)); if (!best || d < best[0]) best = [d, p] }
      return best[1]
    }
    return { R, y, n, u, v, point, above, low: y - R * Math.sin(t) }
  }
  const RING = ringGeometry({ R: P.ringR, y: P.ringY, tilt: P.tilt, high: 105 })
  const RING2 = P.ring2 ? ringGeometry({ ...P.ring2, high: 285 }) : null
  function orbitalRing (G, tubeR, neon, accent) {
    const { R, n, u, v } = G
    const T = tubeR + 0.25
    const B = Math.ceil(T) + 1
    const steps = Math.ceil(R * TAU * 2)
    const mine = new Set()
    for (let i = 0; i < steps; i++) {
      const c = G.point(i / steps * TAU).map(Math.round)
      for (let dx = -B; dx <= B; dx++) {
        for (let dy = -B; dy <= B; dy++) {
          for (let dz = -B; dz <= B; dz++) {
            const x = c[0] + dx; const y = c[1] + dy; const z = c[2] + dz
            const k = `${x},${y},${z}`
            if (mine.has(k) || !ok(x, y, z)) continue
            const q = [x, y - G.y, z]
            const h = q[0] * n[0] + q[1] * n[1] + q[2] * n[2]
            const rho = Math.hypot(q[0] - h * n[0], q[1] - h * n[1], q[2] - h * n[2])
            if (Math.hypot(h, rho - R) > T) continue
            mine.add(k)
            if (bp.get(x, y, z)) continue
            const a = Math.atan2(q[0] * v[0] + q[1] * v[1] + q[2] * v[2], q[0] * u[0] + q[1] * u[1] + q[2] * u[2])
            const inner = rho < R - T + 1.1 && Math.abs(h) < 0.8
            const band = Math.abs(angDiff(a * 12, 0)) < 0.5 // twelve accent bands around the ring
            bp.set(x, y, z, inner ? (band ? accent : neon) : band ? 'cyan_concrete' : Math.abs(h) > T - 0.9 ? 'quartz_block' : 'smooth_quartz')
          }
        }
      }
    }
    // spokes: horizontal light beams from the ring to the spire
    for (let k = 0; k < 6; k++) {
      const p = G.point(rad(30) + k * TAU / 6)
      let m = 0
      for (const [x, y, z] of line3(p, [0, p[1], 0])) {
        const cur = bp.get(x, y, z)
        if (cur && cur.tier === 1) break
        if (!cur) bp.set(x, y, z, ++m % 6 === 0 ? neon : 'light_blue_stained_glass')
      }
    }
  }

  // ---- satellite towers --------------------------------------------------------
  // every tower returns { top, anchor(y) -> [x, z] of a solid cell a bridge can start from }
  const tube = (cx, cz, y, mat) => ring(cx, cz, 2, (x, z, d, th) => put(x, y, z, mat(x - cx, z - cz, y)))
  const cardinal = (dx, dz) => dx === 0 || dz === 0

  function podTower (cx, cz, h) {
    for (let y = 1; y <= h; y++) tube(cx, cz, y, (dx, dz) => cardinal(dx, dz) ? (y % 3 === 0 ? 'sea_lantern' : 'cyan_stained_glass') : 'white_concrete')
    ;[[0.36, 7], [0.62, 6], [0.87, 5]].forEach(([f, rx]) => {
      const yc = Math.round(h * f); const ry = 3
      const inside = (dx, dy, dz) => (dx * dx + dz * dz) / (rx * rx) + (dy * dy) / (ry * ry) <= 1
      shell(rx, ry, rx, inside, (dx, dy, dz) => {
        if (Math.hypot(dx, dz) <= 2.5) return
        put(cx + dx, yc + dy, cz + dz, dy > 0 ? 'cyan_stained_glass' : dy < 0 ? 'white_concrete' : ((dx + dz) % 3 === 0 ? 'sea_lantern' : 'smooth_quartz'))
      })
      annulus(cx, cz, 2.5, rx - 0.5, (x, z) => add(x, yc, z, (x + z) % 4 === 0 ? 'sea_lantern' : 'white_concrete'))
    })
    disc(cx, cz, 2, (x, z) => put(x, h + 1, z, 'white_concrete'))
    for (let i = 2; i <= 4; i++) put(cx, h + i, cz, 'white_concrete')
    for (let i = 5; i <= 9; i++) put(cx, h + i, cz, 'end_rod', LATE)
    return { top: h, anchor: () => [cx + 2, cz] }
  }

  function discTower (cx, cz, h) {
    for (let y = 1; y <= h; y++) {
      put(cx, y, cz, y % 3 === 0 ? 'sea_lantern' : 'white_concrete')
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(cx + dx, y, cz + dz, 'white_concrete')
    }
    const n = Math.floor((h - 6) / 6)
    for (let i = 0; i < n; i++) {
      const y = 5 + 6 * i
      const r = Math.round(8 - 5 * i / Math.max(1, n - 1))
      disc(cx, cz, r, (x, z, d) => { add(x, y, z, d > r - 0.5 && (x + z) & 1 ? 'sea_lantern' : 'smooth_quartz'); add(x, y + 2, z, 'white_concrete') })
      ring(cx, cz, r, (x, z) => add(x, y + 1, z, 'light_blue_stained_glass'))
    }
    for (let i = 1; i <= 6; i++) put(cx, h + i, cz, 'end_rod', LATE)
    return { top: h, anchor: () => [cx, cz] }
  }

  function orbTower (cx, cz, h) {
    const R = P.orbR
    const yc = h - R
    for (let y = 1; y <= yc - R; y++) {
      tube(cx, cz, y, (dx, dz) => cardinal(dx, dz) && y % 3 === 0 ? 'pearlescent_froglight' : 'white_concrete')
      if (y <= 3) ring(cx, cz, 3, (x, z) => put(x, y, z, 'white_concrete'))
    }
    const inside = (dx, dy, dz) => dx * dx + dy * dy + dz * dz <= (R + 0.3) * (R + 0.3)
    shell(R + 1, R + 1, R + 1, inside, (dx, dy, dz) => {
      const th = Math.atan2(dz, dx); const d = Math.hypot(dx, dz)
      const rib = d > 1 && Math.abs(angDiff(th * 8, 0)) / 8 * d < 0.55
      put(cx + dx, yc + dy, cz + dz, dy === 0 ? 'smooth_quartz' : rib ? 'white_concrete' : 'magenta_stained_glass')
    })
    // the glowing core on its stem
    for (let y = yc - R + 1; y < yc + R; y++) put(cx, y, cz, 'pearlescent_froglight')
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dz = -2; dz <= 2; dz++) {
          if (dx * dx + dy * dy + dz * dz > 6.5 || (dx === 0 && dz === 0)) continue
          const v = rng()
          put(cx + dx, yc + dy, cz + dz, v < 0.4 ? 'crying_obsidian' : v < 0.75 ? 'amethyst_block' : 'pearlescent_froglight')
        }
      }
    }
    beacon(cx, yc + R + 1, cz, 'magenta_stained_glass', 3)
    return { top: yc - R, anchor: () => [cx + 2, cz] }
  }

  function sailTower (cx, cz, h) {
    const W0 = 9
    const inv = 1 / Math.hypot(cx, cz)
    const e2 = [-cx * inv, -cz * inv] // towards the spire
    const e1 = [e2[1], -e2[0]]
    const at = (u, v) => [cx + u * e1[0] + v * e2[0], cz + u * e1[1] + v * e2[1]]
    const mast = at(W0, 0).map(Math.round)
    for (let y = 1; y <= h; y++) {
      const uL = -W0 + (2 * W0 - 2) * (y / h) ** 1.6
      const bulge = 4 * Math.sin(Math.PI * (0.08 + 0.92 * y / h))
      let prev = null
      const cells = []
      for (let u = uL; u <= W0 + 0.01; u += 0.3) {
        const [x, z] = at(u, -bulge * Math.sin(Math.PI * (u - uL) / (W0 - uL)))
        const cur = [x, y, z]
        if (prev) for (const c of line3(prev, cur)) cells.push(c)
        prev = cur
      }
      cells.forEach(([x, , z], i) => {
        const nearMast = Math.hypot(x - mast[0], z - mast[1]) < 1.5
        put(x, y, z, nearMast ? 'white_concrete' : i < 2 ? 'sea_lantern' : y % 6 === 0 ? 'white_concrete' : y > h * 0.55 ? 'white_stained_glass' : 'light_blue_stained_glass')
      })
      put(mast[0], y, mast[1], 'white_concrete')
    }
    for (let i = 1; i <= 3; i++) put(mast[0], h + i, mast[1], 'white_concrete')
    for (let i = 4; i <= 8; i++) put(mast[0], h + i, mast[1], 'end_rod', LATE)
    return { top: h, anchor: () => mast }
  }

  function helixTower (cx, cz, h) {
    const centre = (s, y) => { const a = y * TAU / 24 + s * Math.PI; return [cx + Math.round(4 * Math.cos(a)), cz + Math.round(4 * Math.sin(a))] }
    for (let y = 1; y <= h; y++) {
      for (const s of [0, 1]) {
        const [x, z] = centre(s, y)
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(x + dx, y, z + dz, 'white_concrete')
        put(x, y, z, y % 2 ? 'white_concrete' : s ? 'pearlescent_froglight' : 'sea_lantern')
      }
      if (y % 4 === 2) {
        const [x1, z1] = centre(0, y); const [x2, z2] = centre(1, y)
        const cells = line3([x1, y, z1], [x2, y, z2])
        cells.forEach(([x, , z], i) => add(x, y, z, i === cells.length >> 1 ? 'sea_lantern' : 'light_blue_stained_glass'))
      }
    }
    for (const s of [0, 1]) { const [x, z] = centre(s, h); for (let i = 1; i <= 4; i++) put(x, h + i, z, 'end_rod', LATE) }
    return { top: h, anchor: y => centre(0, y) }
  }

  // glass tube from a tower to the spire, passing below the orbital rings
  function bridge (tower, cx, cz) {
    const yr = RING.above(Math.atan2(cz, cx))[1]
    const y1 = Math.round(Math.min(yr - P.tube - 7, tower.top - 3))
    if (y1 < 15) return false
    const y2 = Math.round(Math.min(y1 + 8, RING2 ? RING2.low - 7 : Infinity))
    const [ax, az] = tower.anchor(y1)
    const side = Math.abs(cx) >= Math.abs(cz) ? [0, 1] : [1, 0]
    let n = 0
    for (const [x, y, z] of line3([ax, y1, az], [0, y2, 0])) {
      if (Math.hypot(x, z) < spireR(y) - 1) break
      n++
      for (let s = -1; s <= 1; s++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (s === 0 && dy === 0) continue
          add(x + s * side[0], y + dy, z + s * side[1], dy === -1 ? (s === 0 && n % 5 === 0 ? 'sea_lantern' : 'smooth_quartz') : 'light_blue_stained_glass')
        }
      }
    }
    return true
  }

  // ---- tier 3 ------------------------------------------------------------------
  function ship () {
    const cx = 50; const cz = 0; const yS = P.shipY
    // landing pad
    disc(cx, cz, 9, (x, z, d) => put(x, 1, z, d > 8.5 ? ((x + z) & 1 ? 'sea_lantern' : 'smooth_quartz') : Math.abs(d - 5) < 0.5 ? 'cyan_concrete' : (x === cx || z === cz) && d < 4 ? 'white_concrete' : 'gray_concrete'))
    const L = 13
    const half = dz => {
      const s = dz / L
      const nose = Math.max(0, s); const tail = Math.max(0, -s)
      return [5 * (1 - nose ** 2.2) * (1 - 0.3 * tail ** 2), 2.7 * (1 - nose ** 2) * (1 - 0.35 * tail ** 2)]
    }
    const inside = (dx, dy, dz) => { if (Math.abs(dz) > L) return false; const [w, h] = half(dz); return w > 0.4 && (dx * dx) / (w * w) + (dy * dy) / (h * h) <= 1 }
    let bottom = yS
    shell(6, 3, L, inside, (dx, dy, dz) => {
      const cockpit = dz > 3 && dz < 10 && dy >= 1
      put(cx + dx, yS + dy, cz + dz, cockpit ? 'light_blue_stained_glass' : dy === 0 ? 'cyan_concrete' : dy < 0 ? (dx === 0 && dz % 4 === 0 ? 'sea_lantern' : 'gray_concrete') : 'white_concrete')
      if (dx === 0 && dz === 0) bottom = Math.min(bottom, yS + dy)
    })
    // delta wings with lit tips
    for (let dz = -11; dz <= 3; dz++) {
      const span = Math.min(10, 5 + (3 - dz) * 0.55)
      for (let dx = -Math.round(span); dx <= Math.round(span); dx++) {
        const tip = Math.abs(dx) === Math.round(span)
        add(cx + dx, yS - 1, cz + dz, tip ? (dz % 3 === 0 ? 'sea_lantern' : 'cyan_concrete') : 'white_concrete')
      }
    }
    // engines: two nacelles with glowing exhausts
    for (const sx of [-3, 3]) {
      for (let dz = -L - 3; dz <= -L + 5; dz++) {
        ring(cx + sx, yS + 1, 1, () => {})
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const core = dx === 0 && dy === 0
            if (core) { if (dz <= -L - 2) put(cx + sx, yS + 1, cz + dz, dz === -L - 3 ? 'magenta_stained_glass' : 'pearlescent_froglight'); else add(cx + sx, yS + 1, cz + dz, 'gray_concrete') } else if (dx === 0 || dy === 0) { if (dz > -L - 3) add(cx + sx + dx, yS + 1 + dy, cz + dz, 'gray_concrete') }
          }
        }
      }
    }
    // tractor beam: a lit column in glass, which also carries the ship
    for (let y = 2; y < bottom; y++) {
      put(cx, y, cz, 'sea_lantern')
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(cx + dx, y, cz + dz, 'light_blue_stained_glass')
    }
  }

  function maglev () {
    const R = 27; const y = 9
    annulus(0, 0, R - 1.5, R + 1.5, (x, z, d, th) => add(x, y, z, Math.abs(d - R) > 0.5 ? 'smooth_quartz' : Math.floor(th * R / 2 + 1000) & 1 ? 'sea_lantern' : 'cyan_concrete'))
    for (let k = 0; k < 12; k++) {
      const a = rad(15) + k * TAU / 12
      const x = Math.round(R * Math.cos(a)); const z = Math.round(R * Math.sin(a))
      for (let yy = 1; yy < y; yy++) add(x, yy, z, yy === 1 ? 'sea_lantern' : 'white_concrete')
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) add(x + dx, y - 1, z + dz, 'white_concrete')
    }
    // train: pods following the curve
    const span = rad(9.5); const gap = rad(2.5)
    for (let p = 0; p < P.pods; p++) {
      const a0 = rad(200) + p * (span + gap)
      annulus(0, 0, R - 1.5, R + 1.5, (x, z, d, th) => {
        const t = angDiff(th, a0 + span / 2) / (span / 2) // -1 .. 1 along the pod
        if (Math.abs(t) > 1) return
        const end = Math.abs(t) > 0.72
        const nose = (p === 0 && t < -0.72) || (p === P.pods - 1 && t > 0.72)
        add(x, y + 1, z, 'white_concrete')
        add(x, y + 2, z, nose ? 'magenta_stained_glass' : end ? 'white_concrete' : 'cyan_stained_glass')
        if (Math.abs(d - R) <= 0.5) add(x, y + 3, z, Math.abs(t) < 0.2 ? 'pearlescent_froglight' : 'white_concrete')
      })
    }
  }

  function hologram () {
    const cx = -46; const cz = 0; const R = P.holoR; const yc = 21
    disc(cx, cz, 4, (x, z, d) => put(x, 1, z, d > 3.5 ? ((x + z) & 1 ? 'sea_lantern' : 'smooth_quartz') : 'polished_blackstone'))
    disc(cx, cz, 2, (x, z) => put(x, 2, z, 'smooth_quartz'))
    beacon(cx, 2, cz, 'magenta_stained_glass')
    for (let y = 5; y < yc - R; y++) put(cx, y, cz, 'magenta_stained_glass')
    const inside = (dx, dy, dz) => dx * dx + dy * dy + dz * dz <= (R + 0.3) * (R + 0.3)
    const BANDS = ['purple_stained_glass', 'magenta_stained_glass', 'pink_stained_glass', 'magenta_stained_glass']
    shell(R + 1, R + 1, R + 1, inside, (dx, dy, dz) => put(cx + dx, yc + dy, cz + dz, BANDS[Math.floor((dy + R + 0.3 * dx) / 2.2 + 8) % BANDS.length]))
    // the planet's ring: a tilted flat annulus of glass
    const n = [Math.sin(rad(24)) * 0.5, Math.cos(rad(24)), Math.sin(rad(24)) * 0.866]
    const thick = (Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2])) / 2
    const B = R + 6
    for (let dx = -B; dx <= B; dx++) {
      for (let dy = -B; dy <= B; dy++) {
        for (let dz = -B; dz <= B; dz++) {
          const h = dx * n[0] + dy * n[1] + dz * n[2]
          if (Math.abs(h) > thick) continue
          const rho = Math.hypot(dx - h * n[0], dy - h * n[1], dz - h * n[2])
          if (rho > R + 0.2 && rho <= R + 5.4) add(cx + dx, yc + dy, cz + dz, rho > R + 4.2 ? 'white_stained_glass' : rho > R + 2.4 ? 'light_blue_stained_glass' : 'cyan_stained_glass')
        }
      }
    }
  }

  // beacons on the plaza right below the orbital ring: their beams pass through it
  function ringBeacons () {
    ;[22, 112, 202, 292].forEach((deg, i) => {
      const p = RING.above(rad(deg))
      const x = Math.round(p[0]); const z = Math.round(p[2])
      disc(x, z, 3, (px, pz, d) => put(px, 1, pz, d > 2.5 ? 'smooth_quartz' : 'polished_blackstone'))
      beacon(x, 1, z, i % 2 ? 'magenta_stained_glass' : 'cyan_stained_glass')
    })
  }

  // dark blocks with lit windows on the east and west edge
  function city () {
    const slots = [[55, -30], [-55, 30], [55, 30], [-55, -30], [55, -18], [-55, 18], [55, 18], [-55, -18]].slice(0, P.city)
    for (const [cx, cz] of slots) {
      const h = 12 + Math.floor(rng() * 16)
      const w = 3
      for (let y = 1; y <= h; y++) {
        for (let dx = -w; dx <= w; dx++) {
          for (let dz = -w; dz <= w; dz++) {
            const wall = Math.abs(dx) === w || Math.abs(dz) === w
            const corner = Math.abs(dx) === w && Math.abs(dz) === w
            if (y === h) { put(cx + dx, y, cz + dz, wall ? 'smooth_quartz' : 'black_concrete'); continue }
            if (!wall) continue
            const v = rng()
            put(cx + dx, y, cz + dz, corner || y % 4 === 0 ? 'gray_concrete' : (dx + dz) & 1 ? 'black_concrete' : v < 0.22 ? 'sea_lantern' : v < 0.27 ? 'pearlescent_froglight' : 'gray_stained_glass')
          }
        }
      }
      put(cx, h + 1, cz, 'sea_lantern')
      for (let i = 2; i <= 4; i++) put(cx, h + i, cz, 'end_rod', LATE)
    }
  }

  // light posts on the pads at the ends of the circuit traces
  function posts () {
    for (const [x, z] of vias) {
      if (Math.hypot(x, z) < 30 || bp.get(x, 1, z)) continue
      let free = true
      for (let y = 1; y <= 6 && free; y++) for (let dx = -1; dx <= 1 && free; dx++) for (let dz = -1; dz <= 1; dz++) if (bp.get(x + dx, y, z + dz)) free = false
      if (!free) continue
      add(x, 1, z, 'smooth_quartz'); add(x, 2, z, 'sea_lantern')
      for (let y = 3; y <= 5; y++) add(x, y, z, 'end_rod', LATE)
    }
  }

  // light posts along the edge of the plaza
  function fence () {
    for (let t = -LIM + 5; t <= LIM - 5; t += P.fence) {
      for (const [x, z] of [[t, -LIM], [t, LIM], [-LIM, t], [LIM, t]]) {
        if (bp.get(x, 1, z)) continue
        add(x, 1, z, 'smooth_quartz'); add(x, 2, z, 'white_concrete'); add(x, 3, z, 'sea_lantern')
        for (let y = 4; y <= 6; y++) add(x, y, z, 'end_rod', LATE)
      }
    }
  }

  // ---- assemble ----------------------------------------------------------------
  bp.tier = 1
  plaza()
  spire()

  bp.tier = 2
  orbitalRing(RING, P.tube, 'sea_lantern', 'pearlescent_froglight')
  const th = v => Math.round(v * P.towerH)
  const TOWERS = [
    [podTower, 44, -44, th(56)],
    [orbTower, -44, 44, th(46)],
    [discTower, 44, 44, th(40)],
    [sailTower, -44, -44, th(60)],
    [helixTower, 0, -54, th(44)]
  ].slice(0, P.towers)
  const built = TOWERS.map(([fn, x, z, h]) => [fn(x, z, h), x, z])
  let bridges = 0
  for (const [t, x, z] of built) if (bridge(t, x, z)) bridges++
  if (RING2) orbitalRing(RING2, P.ring2.tube, 'pearlescent_froglight', 'sea_lantern')

  bp.tier = 3
  ship()
  maglev()
  hologram()
  ringBeacons()
  city()
  if (P.posts) posts()
  if (P.fence) fence()

  // nothing but glass may stand in a beacon beam
  for (const [x, y, z, glass] of beacons) {
    for (let yy = y + 2; yy <= MAX_Y; yy++) {
      const e = bp.get(x, yy, z)
      if (e && !GLASSY.test(e.name)) { e.name = glass; delete e.props; delete e.late }
    }
  }

  // Safety net for hand placement: anything that would not touch the ground or an earlier block
  // by a face gets a glass column down to the next block below it. The design is meant to need none.
  let pylons = 0
  for (let pass = 0; repair && pass < 8; pass++) {
    const loose = unsupported(bp.list()).filter(e => !e.late)
    if (!loose.length) break
    const byKey = new Map(loose.map(e => [`${e.x},${e.y},${e.z}`, e]))
    const done = new Set()
    for (const start of loose) {
      if (done.has(start)) continue
      // one connected group of loose blocks: drop a single column from its best cell
      const group = [start]; done.add(start)
      for (let i = 0; i < group.length; i++) {
        const g = group[i]
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          const o = byKey.get(`${g.x + dx},${g.y + dy},${g.z + dz}`)
          if (o && o.tier === start.tier && !done.has(o)) { done.add(o); group.push(o) }
        }
      }
      let best = null
      for (const g of group) {
        let y = g.y - 1
        while (y >= 1 && !bp.get(g.x, y, g.z)) y--
        const below = y >= 1 ? bp.get(g.x, y, g.z) : null
        if (below && (byKey.has(`${g.x},${y},${g.z}`) || below.tier > g.tier || below.late || below.action !== 'place')) continue
        if (!best || g.y - y < best[1]) best = [g, g.y - y]
      }
      if (!best) continue
      for (let y = best[0].y - 1; y > best[0].y - best[1]; y--) { bp.set(best[0].x, y, best[0].z, 'light_blue_stained_glass', { tier: start.tier }); pylons++ }
    }
  }
  bp.meta = { design: 'nexus', size, beacons: beacons.length, bridges, pylonBlocks: pylons, ringLow: Math.round(RING.low), ringEast: Math.round(RING.above(0)[1]) }
  return bp
}

module.exports = { nexus, SIZES }
