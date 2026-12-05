// Offline look at a blueprint, no server needed:
//   node src/build/preview.js [size] [seed] [--design sith|olympus|nexus|castle] [--check] [--quiet]
//                             [--views top,south,east,north,west] [--scale N] [--plan y[,y...]]
//                             [--patterns] [--lava] [--sparse-water]
// Prints counts per tier, footprint, build time estimates and ASCII views (top-down and the four
// elevations; --views picks some, --quiet none). --scale N shows N x N blocks per character
// (default 2 for builds taller than 70).
//   --plan y     floor plan: the horizontal slice at level y (several levels: --plan 5,13,21),
//                one character per block, with the walk result for designs that declare one
//   --patterns   every distinct block + state combination the design uses, with counts and the
//                group it belongs to (see patternGroup in blueprint.js)
//   --lava       sith only: real lava instead of glowing glass
//   --check      validates the blueprint, including a walk simulation for designs that declare
//                waypoints (see walk.js), and exits with code 1 on problems
const { designs, DEFAULT } = require('./designs')
const { unsupported, buried, patterns, patternGroup } = require('./blueprint')
const { walk, kindOf, lightMap } = require('./walk')

const args = process.argv.slice(2)
const flags = new Set(); const values = {}; const pos = []
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (!a.startsWith('--')) { pos.push(a); continue }
  const eq = a.indexOf('=')
  if (eq !== -1) values[a.slice(2, eq)] = a.slice(eq + 1)
  else if (['design', 'views', 'scale', 'plan'].includes(a.slice(2))) values[a.slice(2)] = args[++i]
  else flags.add(a)
}
const size = pos[0] || 'medium'
const seed = Number(pos[1] || 7)
const design = values.design || DEFAULT
if (!designs[design]) { console.error(`unknown design "${design}" (${Object.keys(designs).join(' | ')})`); process.exit(2) }

const bp = designs[design]({ size, seed, sparseWater: flags.has('--sparse-water'), lava: flags.has('--lava') })
const entries = bp.list()
const { min, max } = bp.bounds()
const fp = bp.footprint()

// ---- counts ------------------------------------------------------------------
const tiers = {}
for (const e of entries) {
  const t = tiers[e.tier] || (tiers[e.tier] = { place: 0, late: 0, dig: 0, water: 0, lava: 0, total: 0 })
  t[e.action]++
  if (e.late) t.late++
  t.total++
}
console.log(`${design} ${size}, seed ${seed}`)
console.log('tier   place (late)    dig  water   lava   total')
let total = 0
for (const t of Object.keys(tiers).sort()) {
  const c = tiers[t]
  total += c.total
  console.log(`${t}     ${String(c.place).padStart(6)} ${('(' + c.late + ')').padStart(6)}  ${String(c.dig).padStart(5)}  ${String(c.water).padStart(5)}  ${String(c.lava).padStart(5)}  ${String(c.total).padStart(6)}`)
}
console.log(`all tiers: ${total} actions`)
console.log(`footprint: ${fp.width} x ${fp.depth}  (x ${fp.minX}..${fp.maxX}, z ${fp.minZ}..${fp.maxZ}), y ${min[1]}..${max[1]}`)
if (bp.meta) {
  // long lists are only counted here; --check prints the waypoints
  const short = {}
  for (const [k, v] of Object.entries(bp.meta)) short[k] = Array.isArray(v) && v.length > 8 ? `${v.length} entries` : v
  console.log('design notes: ' + JSON.stringify(short))
  if (Array.isArray(bp.meta.rooms)) console.log('rooms: ' + bp.meta.rooms.join('; '))
}
const upTo = t => Object.keys(tiers).filter(k => Number(k) <= t).reduce((s, k) => s + tiers[k].total, 0)
console.log('estimated minutes for ONE bot (tier 1 / tiers 1-2 / all):')
for (const rate of [10, 20, 50, 150]) console.log(`  ${String(rate).padStart(3)} blocks/s: ${[1, 2, 3].map(t => (upTo(t) / rate / 60).toFixed(1).padStart(6)).join(' / ')}`)

const counts = {}
for (const e of entries) if (e.action === 'place') counts[e.name] = (counts[e.name] || 0) + 1
console.log(Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n}:${c}`).join('  '))

// ---- ASCII views ---------------------------------------------------------------
const glyph = e => {
  const n = e.name
  if (e.action === 'water' || e.action === 'dig') return '~'
  if (e.action === 'lava') return '!'
  if (n === 'beacon') return 'B'
  if (/sea_lantern|froglight|shroomlight|lantern|glowstone|end_rod/.test(n)) return '*'
  if (n.includes('glass')) return /magenta|purple|pink/.test(n) ? 'm' : 'o'
  if (n.includes('prismarine')) return '^'
  if (n.includes('leaves')) return '%'
  if (n.includes('wool') || n.includes('banner')) return 'F'
  if (n.includes('fence') || n.includes('iron_bars')) return '|'
  if (n.includes('_log')) return 'I'
  if (n.includes('planks')) return '='
  if (/quartz|white_concrete|iron_block/.test(n)) return '#'
  if (/black|deepslate|blackstone|gray|obsidian|amethyst/.test(n)) return '.'
  if (/cyan_concrete|magenta_concrete/.test(n)) return '+'
  if (n === 'grass_block' || n === 'moss_block') return ','
  if (n.includes('stairs')) return 'L'
  if (n.includes('slab')) return '_'
  if (n === 'stone_brick_wall' || n === 'cobblestone_wall') return 'i'
  if (!n.includes('stone') && !n.includes('andesite') && !n.includes('tuff') && !n.includes('brick')) return '"' // plants
  if (n.includes('brick')) return '#'
  return ':' // rough rock
}
// the glyph that says most about a group of blocks: light, then structure, then the rest
const RANK = 'B*m#o+^F%=LI|_i:,."~!'
const strongest = list => list.reduce((best, g) => (best === null || RANK.indexOf(g) < RANK.indexOf(best) ? g : best), null)

const views = flags.has('--quiet') ? [] : (values.views || 'top,south,east,north,west').split(',').map(s => s.trim())
const scale = Math.max(1, Number(values.scale) || (max[1] > 70 ? 2 : 1))
// u, v: screen axes as [axis index, direction]; d: the axis looked along, from which end
const VIEWS = {
  top: { title: 'Top-down (highest block per column, north at the top)', u: [0, 1], v: [2, 1], d: [1, -1] },
  south: { title: 'South elevation (looking north, west on the left)', u: [0, 1], v: [1, -1], d: [2, -1] },
  north: { title: 'North elevation (looking south, east on the left)', u: [0, -1], v: [1, -1], d: [2, 1] },
  east: { title: 'East elevation (looking west, south on the left)', u: [2, -1], v: [1, -1], d: [0, -1] },
  west: { title: 'West elevation (looking east, north on the left)', u: [2, 1], v: [1, -1], d: [0, 1] }
}
const range = ([axis, dir]) => { const out = []; if (dir > 0) for (let i = min[axis]; i <= max[axis]; i++) out.push(i); else for (let i = max[axis]; i >= min[axis]; i--) out.push(i); return out }
for (const name of views) {
  const V = VIEWS[name]
  if (!V) { console.log(`\nunknown view "${name}" (${Object.keys(VIEWS).join(', ')})`); continue }
  console.log(`\n${V.title}${scale > 1 ? `, ${scale} x ${scale} blocks per character` : ''}:`)
  const us = range(V.u); const vs = range(V.v); const ds = range(V.d)
  const hit = (u, v) => {
    const p = [0, 0, 0]
    p[V.u[0]] = u; p[V.v[0]] = v
    for (const d of ds) { p[V.d[0]] = d; const e = bp.get(p[0], p[1], p[2]); if (e) return glyph(e) }
    return null
  }
  for (let j = 0; j < vs.length; j += scale) {
    let row = ''
    for (let i = 0; i < us.length; i += scale) {
      const cell = []
      for (let a = 0; a < scale && j + a < vs.length; a++) for (let b = 0; b < scale && i + b < us.length; b++) { const g = hit(us[i + b], vs[j + a]); if (g) cell.push(g) }
      row += strongest(cell) || ' '
    }
    console.log(row.trimEnd())
  }
}

// ---- patterns ------------------------------------------------------------------
if (flags.has('--patterns')) {
  const list = patterns(entries)
  console.log(`\nBlock patterns (${list.length} distinct), group: confirmed = placed and read back on the server before, testing = being tested now, cube = plain full block, other = on neither list`)
  for (const g of ['testing', 'other', 'confirmed', 'cube']) {
    const part = list.filter(p => patternGroup(p.pattern) === g)
    console.log(`  ${g} (${part.length} patterns, ${part.reduce((s, p) => s + p.count, 0)} blocks):`)
    for (const p of part) console.log(`    ${String(p.count).padStart(6)}  ${p.pattern}`)
  }
}

// ---- walk simulation and floor plans ------------------------------------------------
const walkSpec = bp.meta && bp.meta.walk
const walked = walkSpec ? walk(entries, { start: walkSpec.start, half: walkSpec.half, waypoints: bp.meta.waypoints || [] }) : null
const SMALL_POCKET = 25 // smaller unreachable patches are tops of statues, crystals and furniture

if (values.plan !== undefined) {
  const planGlyph = e => {
    const k = kindOf(e)
    const n = e.name
    if (k === 'liquid') return e.action === 'lava' ? '!' : '~'
    if (k === 'stair') return { north: '^', south: 'v', east: '>', west: '<' }[e.props.facing]
    if (k === 'slab') return '_'
    if (k === 'pass') return /carpet/.test(n) ? '=' : /banner/.test(n) ? 'F' : /torch|candle/.test(n) ? "'" : ','
    if (n === 'beacon') return 'B'
    if (/lantern|shroomlight|campfire|end_rod/.test(n)) return '*'
    if (/glass/.test(n)) return 'o'
    if (/_wall$|fence/.test(n)) return 'i'
    if (/iron_bars|pane$/.test(n)) return '|'
    if (/chain/.test(n)) return ':'
    if (k === 'block') return '&' // furniture and other partial blocks
    if (/bookshelf|barrel|smithing|furnace|lodestone|anchor|target|amethyst|crying|wool|sculk/.test(n)) return '%'
    return '#'
  }
  for (const y of String(values.plan).split(',').map(Number)) {
    console.log(`\nPlan at y = ${y} (north at the top; # block, ^v<> stair pointing up, _ slab, i wall/fence, | bars, o glass, * light, & furniture, % special block, = carpet, F banner, ' torch/candle, : chain, ~ water, ! lava; empty cells: . floor reached on foot, j reached only with a jump, x floor not reached, blank no floor; @ waypoint)`)
    const marks = new Set(((bp.meta && bp.meta.waypoints) || []).filter(w => w.y === y).map(w => `${w.x},${w.z}`))
    for (let z = fp.minZ; z <= fp.maxZ; z++) {
      let row = ''
      for (let x = fp.minX; x <= fp.maxX; x++) {
        const e = bp.get(x, y, z)
        if (marks.has(`${x},${z}`)) row += '@'
        else if (e && !(walked && kindOf(e) === 'pass' && !/carpet|banner/.test(e.name))) row += planGlyph(e)
        else {
          const w = walked ? walked.has(x, y, z) : (bp.get(x, y - 1, z) ? 'strict' : null)
          row += e ? planGlyph(e) : w === 'strict' ? '.' : w === 'free' ? 'j' : w === 'lost' ? 'x' : ' '
        }
      }
      console.log(row.trimEnd())
    }
  }
}

// ---- validation ----------------------------------------------------------------
function check () {
  const problems = []
  const report = (what, list) => {
    if (!list.length) return
    const sample = list.slice(0, 6).map(e => `${e.name}@${e.x},${e.y},${e.z}`).join('  ')
    problems.push(`${what}: ${list.length}  e.g. ${sample}`)
  }
  const key = e => `${e.x},${e.y},${e.z}`

  // block names and state properties
  let mcData = null; let dataVersion = null
  for (const v of ['26.1', '1.21.11', '1.21.4']) {
    try { mcData = require('minecraft-data')(v) } catch (err) { mcData = null }
    if (mcData && mcData.blocksByName) { dataVersion = v; break }
  }
  if (!mcData) problems.push('minecraft-data could not be loaded, names not checked')
  else {
    const badName = []; const badProp = []
    for (const e of entries) {
      if (e.action === 'dig') continue
      const b = mcData.blocksByName[e.name]
      if (!b) { badName.push(e); continue }
      for (const [k, v] of Object.entries(e.props || {})) {
        const st = (b.states || []).find(s => s.name === k)
        const vals = st && (st.values || (st.type === 'bool' ? ['true', 'false'] : null))
        if (!st || typeof v !== 'string' || (vals && !vals.map(String).includes(v))) badProp.push({ ...e, name: `${e.name}[${k}=${v}]` })
      }
    }
    report('unknown block name', badName)
    report('invalid block state', badProp)
  }

  // shape of the entries, positions
  const seen = new Map()
  const dup = []; const deep = []; const badShape = []; const badLevel = []; const outside = []
  for (const e of entries) {
    if (!['place', 'dig', 'water', 'lava'].includes(e.action) || ![1, 2, 3].includes(e.tier) || ![e.x, e.y, e.z].every(Number.isInteger) || typeof e.name !== 'string' || e.name.includes('[')) badShape.push(e)
    if (e.y < -4) deep.push(e)
    if (e.action === 'dig' && (e.y > -1 || e.y < -3)) badLevel.push(e)
    if (e.action === 'water' && (e.y > 0 || e.y < -3)) badLevel.push(e)
    if (e.action === 'lava' && e.y < -2) badLevel.push(e)
    if (e.action === 'place' && e.y < -2) badLevel.push(e)
    if (design !== 'castle' && (Math.abs(e.x) > 61 || Math.abs(e.z) > 61 || e.y > 125)) outside.push(e)
    const k = key(e)
    const before = seen.get(k)
    // the one allowed pair: dig, then water, for a water cell below ground
    if (before && !(before.action === 'dig' && before.floods && (e.action === 'water' || e.action === 'lava') && e.y < 0)) dup.push(e)
    seen.set(k, e)
  }
  report('malformed entry', badShape)
  report('duplicate position', dup)
  report('below y = -4', deep)
  report('dig outside y -3..-1, water outside y -3..0, or block placed below y = -2', badLevel)
  report('outside the 124 x 124 x 125 box', outside)

  // Water must stay in its basin. Below ground the untouched ground is the wall; at y = 0 every
  // neighbour has to be a placed full block or more water. The floor is ground or a placed block.
  const at = (x, y, z) => seen.get(`${x},${y},${z}`)
  const rim = []; const dry = []; const leak = []
  const NB4 = [[1, 0], [-1, 0], [0, 1], [0, -1]]
  const wall = o => o && o.action === 'place' && !o.late && !/slab|stairs|pane|fence|_wall$/.test(o.name)
  for (const e of entries) {
    if (e.action === 'place') continue
    if (e.x <= fp.minX || e.x >= fp.maxX || e.z <= fp.minZ || e.z >= fp.maxZ) rim.push(e)
    if (e.action === 'dig' && at(e.x, e.y, e.z).action === 'dig') {
      const n = NB4.filter(([dx, dz]) => { const o = at(e.x + dx, e.y, e.z + dz); return o && (o.action === 'water' || o.action === 'lava') }).length
      if (n < 2) dry.push(e)
    }
    if (e.action === 'water' || e.action === 'lava') {
      const below = at(e.x, e.y - 1, e.z)
      if (below ? !wall(below) : e.y > 0) leak.push(e)
      for (const [dx, dz] of NB4) {
        const o = at(e.x + dx, e.y, e.z + dz)
        if (o ? !(o.action !== 'place' || wall(o)) : e.y >= 0) { leak.push(e); break }
      }
    }
  }
  report('basin cell on the rim of the footprint', rim)
  report('dug cell that will not fill with water', dry)
  report('water or lava that would run out of its basin', leak)

  // lava: placed after every normal block of its tier, nothing that burns within four blocks
  const lavas = entries.filter(e => e.action === 'lava')
  if (lavas.length) {
    const BURNS = /carpet|banner|wool|planks|bookshelf|fence$|trapdoor|_door$|hay_block|barrel|lectern|leaves|dead_bush|target|loom|cobweb|_log$|_wood$|composter|ladder|bamboo|scaffolding/
    const hot = new Set()
    for (const l of lavas) for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) for (let dz = -4; dz <= 4; dz++) hot.add(`${l.x + dx},${l.y + dy},${l.z + dz}`)
    report('lava not marked late', lavas.filter(e => !e.late))
    report('flammable block within 4 blocks of lava', entries.filter(e => e.action === 'place' && BURNS.test(e.name) && !/nether_brick/.test(e.name) && hot.has(key(e))))
  }

  // connectivity in building order
  const loose = unsupported(entries)
  for (const stage of [...new Set(loose.map(e => e.stage))]) report(`${stage}: not connected to the ground or to earlier blocks`, loose.filter(e => e.stage === stage))

  report('entry of a later tier enclosed by the ground and earlier tiers (cannot be reached)', buried(entries))

  // things that need something specific around them
  const PLANTS = /tulip|poppy|dandelion|bluet|daisy|cornflower|allium|lily_of_the_valley|short_grass|petals/
  const FULL = o => o && o.action === 'place' && !/stairs|slab|leaves|pane|glass_pane|end_rod|lantern|banner|beacon/.test(o.name)
  const floating = []; const noSoil = []; const lostLantern = []; const badBeacon = []; const badRod = []
  for (const e of entries) {
    if (e.action !== 'place') continue
    const below = at(e.x, e.y - 1, e.z)
    const solidBelow = below ? below.action === 'place' : e.y === 0
    if (/^(sand|red_sand|gravel)$|concrete_powder/.test(e.name) && !solidBelow) floating.push(e)
    if (PLANTS.test(e.name) && !(below ? /grass_block|moss_block|dirt/.test(below.name) : e.y === 0)) noSoil.push(e)
    if (e.name === 'lantern' || e.name === 'soul_lantern') {
      const above = at(e.x, e.y + 1, e.z)
      const hanging = e.props && e.props.hanging === 'true'
      // vanilla hangs a lantern under a full block, bottom-half stair, bottom slab, fence, wall, bars or chain
      const holds = o => o && o.action === 'place' && (FULL(o) || /fence|_wall$|iron_bars|chain/.test(o.name) || (/stairs/.test(o.name) && o.props && o.props.half === 'bottom') || (/slab/.test(o.name) && o.props && o.props.type === 'bottom'))
      if (hanging ? !holds(above) : !solidBelow) lostLantern.push(e)
    }
    if (e.name === 'end_rod' && !(below && below.action === 'place')) badRod.push(e)
    if ((/^(soul_)?lantern$/.test(e.name) || e.name === 'end_rod' || PLANTS.test(e.name) || /banner|iron_bars|fence/.test(e.name)) && !e.late) lostLantern.push(e)
    if (e.name === 'beacon') {
      let fine = true
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const o = at(e.x + dx, e.y - 1, e.z + dz); if (!o || o.name !== 'iron_block') fine = false }
      for (let y = e.y + 1; y <= max[1]; y++) { const o = at(e.x, y, e.z); if (o && !/glass$/.test(o.name)) fine = false }
      // the glass on top cannot be clicked onto the beacon itself: it needs a neighbour beside it
      const lid = at(e.x, e.y + 1, e.z)
      if (lid && !NB4.some(([dx, dz]) => FULL(at(e.x + dx, e.y + 1, e.z + dz)))) fine = false
      if (!fine) badBeacon.push(e)
    }
  }
  report('gravity block without support', floating)
  // torches, banners and skulls on a wall need a full block behind them; things standing on the
  // floor need something below
  const BACK = { north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0] }
  const noBack = []; const noFloor = []
  for (const e of entries) {
    if (e.action !== 'place') continue
    if (/wall_torch|wall_banner|wall_skull|wall_head/.test(e.name)) {
      const d = BACK[e.props && e.props.facing]
      if (!d || !FULL(at(e.x + d[0], e.y, e.z + d[1]))) noBack.push(e)
    } else if (/carpet$|candle$|skull$|head$|^lever$|button$|sculk_vein|decorated_pot|^bell$|cluster$|campfire$|brewing_stand|lectern$|^anvil$|cauldron$|wither_rose|dead_bush/.test(e.name)) {
      const o = at(e.x, e.y - 1, e.z)
      if (!(o ? o.action === 'place' && !/carpet|candle|torch|banner|lantern|vein|rose|bush/.test(o.name) : e.y === 0)) noFloor.push(e)
    }
  }
  report('wall torch, banner or skull without a full block behind it', noBack)
  report('floor detail with nothing to stand on', noFloor)
  report('plant not on soil', noSoil)
  report('lantern without a support it can hang from or stand on, or fragile block not marked late', lostLantern)
  report('end rod not standing on a block', badRod)
  report('beacon without 3 x 3 iron base, with a blocked beam, or with an unplaceable lid', badBeacon)

  // walking
  if (walked && walkSpec.declared) {
    // the design names every surface that is not meant to be walked on; the rest must be reached
    const pct = (a, b) => (100 * a / b).toFixed(1) + '%'
    const names = {}
    let floor = 0; let strictN = 0; let freeN = 0
    const lost = new Set()
    for (const n of walked.nodes) {
      const d = n.free ? null : walkSpec.declared(n.x, n.y, n.z)
      if (d) { names[d] = (names[d] || 0) + 1; continue }
      floor++
      if (n.strict) strictN++
      if (n.free) freeN++; else lost.add(`${n.x},${n.y},${n.z}`)
    }
    const pts = walked.points
    const bad = pts.filter(p => !p.strict)
    const open = walked.pockets.filter(p => lost.has(`${p.at.x},${p.at.h2 / 2},${p.at.z}`))
    console.log(`\nwalk from ${walkSpec.start.x},${walkSpec.start.y},${walkSpec.start.z}: ${walked.total} standable surfaces`)
    console.log(`  declared as not a floor and not reached: ${walked.total - floor} (${Object.entries(names).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', ') || 'nothing'})`)
    console.log(`  floor: ${floor}; reached with stairs and slabs only: ${strictN} (${pct(strictN, floor)}, target above 97%); with jumps of one block and drops up to three: ${freeN} (${pct(freeN, floor)})`)
    console.log(`  not reached and not declared: ${floor - freeN} in ${open.length} pockets; largest: ${open.slice(0, 10).map(p => `${p.cells} cells at ${p.min.join(',')} .. ${p.max.join(',')}`).join('; ') || 'none'}`)
    console.log(`  waypoints reached without jumping: ${pts.length - bad.length} of ${pts.length}`)
    console.log('    ' + pts.map(p => `${p.strict ? 'ok' : 'NO'} ${p.name} @${p.x},${p.y},${p.z}`).join('\n    '))
    if (bad.length) problems.push(`waypoint not reachable on foot without jumping: ${bad.length}  e.g. ${bad.slice(0, 6).map(p => `${p.name}@${p.x},${p.y},${p.z}${p.exists ? (p.free ? ' (only with a jump)' : '') : ' (nothing to stand on)'}`).join('  ')}`)
    if (strictN / floor < 0.97) problems.push(`only ${pct(strictN, floor)} of the floor is reached with stairs and slabs`)
    const big = open.filter(p => p.cells >= SMALL_POCKET)
    if (big.length) problems.push(`floor that cannot be reached: ${big.length} pockets  e.g. ${big.slice(0, 6).map(p => `${p.cells} cells at ${p.min.join(',')} .. ${p.max.join(',')}`).join('  ')}`)
  } else if (walked) {
    const pts = walked.points
    const bad = pts.filter(p => !p.strict)
    const big = walked.pockets.filter(p => p.cells >= SMALL_POCKET)
    const declared = p => (walkSpec.notFloor || []).find(b => [0, 1, 2].every(i => p.min[i] >= b.min[i] && p.max[i] <= b.max[i]))
    const real = big.filter(p => !declared(p))
    const smallCells = walked.pockets.filter(p => p.cells < SMALL_POCKET).reduce((s, p) => s + p.cells, 0)
    const declaredCells = big.filter(declared).reduce((s, p) => s + p.cells, 0)
    const floor = walked.total - smallCells - declaredCells
    const pct = (a, b) => (100 * a / b).toFixed(1) + '%'
    console.log(`\nwalk from ${walkSpec.start.x},${walkSpec.start.y},${walkSpec.start.z}: ${walked.total} standable surfaces`)
    console.log(`  reached with stairs and slabs only: ${walked.strict} (${pct(walked.strict, walked.total)}), with jumps of one block and drops up to three: ${walked.free} (${pct(walked.free, walked.total)})`)
    console.log(`  not reached: ${walked.total - walked.free} in ${walked.pockets.length} pockets; ${smallCells} of them in pockets under ${SMALL_POCKET} cells (tops of statues, crystals, furniture), ${declaredCells} declared as not a floor (${(walkSpec.notFloor || []).map(b => b.name).join(', ') || 'nothing'})`)
    console.log(`  share of floor reached: ${pct(Math.min(walked.free, floor), floor)} (target above 97%)`)
    console.log(`  largest pockets: ${walked.pockets.slice(0, 10).map(p => `${p.cells} cells at ${p.min.join(',')} .. ${p.max.join(',')}${declared(p) ? ' (' + declared(p).name + ')' : ''}`).join('; ') || 'none'}`)
    console.log(`  waypoints reached without jumping: ${pts.length - bad.length} of ${pts.length}`)
    console.log('    ' + pts.map(p => `${p.strict ? 'ok' : 'NO'} ${p.name} @${p.x},${p.y},${p.z}`).join('\n    '))
    if (bad.length) problems.push(`waypoint not reachable on foot without jumping: ${bad.length}  e.g. ${bad.slice(0, 6).map(p => `${p.name}@${p.x},${p.y},${p.z}${p.exists ? (p.free ? ' (only with a jump)' : '') : ' (nothing to stand on)'}`).join('  ')}`)
    if (real.length) problems.push(`floor that cannot be reached: ${real.length} pockets  e.g. ${real.slice(0, 6).map(p => `${p.cells} cells at ${p.min.join(',')} .. ${p.max.join(',')}`).join('  ')}`)
    if (walked.free / floor < 0.97) problems.push(`only ${pct(walked.free, floor)} of the floor is reached`)
  }
  if (walked) {
    const pct = (a, b) => (100 * a / b).toFixed(1) + '%'
    // light where people walk; outdoors the sky helps by day, so only roofed floor is judged
    const lm = lightMap(entries)
    const stat = { in: [0, 0], out: [0, 0] }
    const dark = []
    for (const c of walked.reached) {
      const l = lm.at(c.x, c.y, c.z)
      const where = lm.roofed(c.x, c.y, c.z) ? 'in' : 'out'
      stat[where][0]++
      if (l >= 7) stat[where][1]++
      else if (where === 'in') dark.push({ ...c, l })
    }
    dark.sort((a, b) => a.l - b.l)
    console.log(`  block light 7 or more (lamps only, no sky): under a roof ${pct(stat.in[1], stat.in[0] || 1)} of ${stat.in[0]} floor cells, in the open ${pct(stat.out[1], stat.out[0] || 1)} of ${stat.out[0]}`)
    if (dark.length) console.log(`    darkest roofed cells: ${dark.slice(0, 10).map(c => `${c.x},${c.y},${c.z} (${c.l})`).join('; ')}`)
    if (stat.in[0] && stat.in[1] / stat.in[0] < 0.95) problems.push(`only ${pct(stat.in[1], stat.in[0])} of the roofed floor has block light 7 or more`)
  }

  console.log(`\ncheck (${design} ${size}, seed ${seed}, block data ${dataVersion}): ${entries.length} entries`)
  if (!problems.length) { console.log('OK'); return true }
  for (const p of problems) console.log('PROBLEM ' + p)
  return false
}

if (flags.has('--check') && !check()) process.exit(1)
