// League table from the recorded rounds (results/pvp/rounds.jsonl, one JSON object per round,
// appended by arena.js).
//
//   node src/pvp/league.js [--tag gen1[,gen2]] [--min-rounds 1]
//
// prints the table and the head-to-head matrix, and rewrites results/pvp/league.md and
// league.json (all rounds, plus one section per tag).
const fs = require('fs')
const path = require('path')

const RESULTS = path.join(__dirname, '..', '..', 'results', 'pvp')
const ROUNDS_FILE = path.join(RESULTS, 'rounds.jsonl')

function loadRounds (file = ROUNDS_FILE) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
}

const median = xs => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
const mode = xs => { const c = {}; for (const x of xs) c[x] = (c[x] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x${n}`) }
// 'player:Bob' -> 'player', 'mob:Zombie' stays
const causeClass = cause => !cause ? 'survived' : cause.startsWith('player') ? 'player' : cause

function buildLeague (rounds) {
  const E = {} // label -> stats
  const h2h = {} // a -> b -> { better, worse, tie, kills }
  const entry = label => (E[label] ||= {
    entry: label, rounds: 0, wins: 0, draws: 0, places: [], scores: [], survival: [], kills: 0, damage: [], causes: [], killedBy: [], failures: 0, milestones: {}, hunts: 0, huntT: [], toContact: [], toKill: [], diedHiding: [], diedHunting: [], capNoHunt: 0, capHunting: 0, huntKills: 0, killsBetterGear: 0
  })
  const cell = (a, b) => ((h2h[a] ||= {})[b] ||= { better: 0, worse: 0, tie: 0, kills: 0 })
  for (const r of rounds) {
    const n = r.bots.length
    for (const b of r.bots) {
      const e = entry(b.entry)
      e.rounds++
      if (b.place === 1) e.wins++
      else if (b.alive) e.draws++
      e.places.push(b.place)
      e.scores.push(n > 1 ? (n - b.place) / (n - 1) : 1) // 1 = won, 0 = out first
      e.survival.push(b.survivedS)
      e.kills += b.kills || 0
      if (b.damageDealt != null) e.damage.push(b.damageDealt)
      if (!b.alive) e.causes.push(causeClass(b.cause))
      if (b.killerEntry) e.killedBy.push(b.killerEntry)
      if (['crash', 'hang', 'disconnect', 'kicked'].includes(b.cause)) e.failures++
      for (const [item, t] of Object.entries(b.milestones || {})) (e.milestones[item] ||= []).push(t)
      if (b.variant === 'hider') {
        if (b.hunt) {
          e.hunts++
          e.huntT.push(b.hunt.t)
          if (b.contact) e.toContact.push(b.contact.t - b.hunt.t)
          const after = (b.killList || []).filter(k => k.t >= b.hunt.t)
          if (after.length) e.toKill.push(after[0].t - b.hunt.t)
          e.huntKills += after.length
          if (!b.alive) e.diedHunting.push(causeClass(b.cause) + (b.killerEntry ? ':' + b.killerEntry : ''))
          else if (b.place !== 1) e.capHunting++
        } else {
          if (!b.alive) e.diedHiding.push(causeClass(b.cause) + (b.killerEntry ? ':' + b.killerEntry : ''))
          else if (b.place !== 1) e.capNoHunt++
        }
      }
      for (const o of r.bots) {
        if (o === b || o.entry === b.entry) continue
        const c = cell(b.entry, o.entry)
        if (b.place < o.place) c.better++
        else if (b.place > o.place) c.worse++
        else c.tie++
        if (o.killer === b.name) c.kills++
      }
    }
  }
  const table = Object.values(E).map(e => ({
    entry: e.entry,
    rounds: e.rounds,
    wins: e.wins,
    draws: e.draws,
    winRate: e.wins / e.rounds,
    avgPlace: mean(e.places),
    score: mean(e.scores),
    medianSurvivalS: median(e.survival),
    kills: e.kills,
    killsPerRound: e.kills / e.rounds,
    avgDamage: mean(e.damage),
    deathCauses: mode(e.causes),
    killedBy: mode(e.killedBy),
    failures: e.failures,
    medianStoneSwordS: median(e.milestones.stone_sword || []),
    stoneSwordRate: (e.milestones.stone_sword || []).length / e.rounds,
    medianShieldS: median(e.milestones.shield || []),
    shieldRate: (e.milestones.shield || []).length / e.rounds,
    ironSwordRate: (e.milestones.iron_sword || []).length / e.rounds,
    medianIronSwordS: median(e.milestones.iron_sword || []),
    armourRate: ['iron_helmet', 'iron_boots', 'iron_chestplate', 'iron_leggings'].reduce((s, n) => Math.max(s, (e.milestones[n] || []).length), 0) / e.rounds,
    hunt: e.hunts || e.diedHiding.length || e.capNoHunt
      ? { hunts: e.hunts, medianHuntStartS: median(e.huntT), medianToContactS: median(e.toContact), contacts: e.toContact.length, medianToFirstKillS: median(e.toKill), huntsWithKill: e.toKill.length, killsAfterHunt: e.huntKills, diedHunting: mode(e.diedHunting), diedHiding: mode(e.diedHiding), drawStillHiding: e.capNoHunt, drawWhileHunting: e.capHunting }
      : null
  })).sort((a, b) => b.score - a.score || b.winRate - a.winRate)
  return { rounds: rounds.length, table, h2h }
}

const f = (x, d = 1) => x == null ? '-' : x.toFixed(d)
const pct = x => x == null ? '-' : Math.round(x * 100) + '%'

function renderLeague (league, title) {
  const out = [`## ${title} (${league.rounds} rounds)`, '']
  out.push('Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.')
  out.push('')
  out.push('| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |')
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const e of league.table) {
    out.push(`| ${e.entry} | ${e.rounds} | ${e.wins} | ${e.draws} | ${f(e.score, 2)} | ${f(e.avgPlace, 2)} | ${f(e.medianSurvivalS, 0)} | ${e.kills} | ${f(e.killsPerRound, 2)} | ${f(e.avgDamage, 0)} | ` +
      `${pct(e.stoneSwordRate)}, ${f(e.medianStoneSwordS, 0)} | ${pct(e.shieldRate)}, ${f(e.medianShieldS, 0)} | ${e.deathCauses.slice(0, 3).join(', ') || '-'} | ${e.failures} |`)
  }
  const hunters = league.table.filter(e => e.hunt)
  if (hunters.length) {
    out.push('', 'Hide-then-hunt entries. "hunts" = rounds in which the trigger fired; contact = first enemy in sight after that; draws are split into "still hiding at the cap" and "hunting at the cap, opponent not found/not beaten".', '')
    out.push('| entry | rounds | wins | hunts | median hunt start s | contact (n, median s after hunt) | first kill (n, median s after hunt) | kills after hunt | died hunting | died hiding | draw: still hiding | draw: hunting | iron sword (rate, s) | shield rate | armour rate |')
    out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
    for (const e of hunters) {
      const h = e.hunt
      out.push(`| ${e.entry} | ${e.rounds} | ${e.wins} | ${h.hunts} | ${f(h.medianHuntStartS, 0)} | ${h.contacts}, ${f(h.medianToContactS, 0)} | ${h.huntsWithKill}, ${f(h.medianToFirstKillS, 0)} | ${h.killsAfterHunt} | ${h.diedHunting.join(', ') || '-'} | ${h.diedHiding.join(', ') || '-'} | ${h.drawStillHiding} | ${h.drawWhileHunting} | ${pct(e.ironSwordRate)}, ${f(e.medianIronSwordS, 0)} | ${pct(e.shieldRate)} | ${pct(e.armourRate)} |`)
    }
  }
  const names = league.table.map(e => e.entry)
  out.push('', 'Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").', '')
  out.push('| | ' + names.join(' | ') + ' |')
  out.push('|---|' + names.map(() => '---').join('|') + '|')
  for (const a of names) {
    out.push(`| **${a}** | ` + names.map(b => {
      const c = league.h2h[a]?.[b]
      if (!c) return a === b ? '.' : '-'
      const n = c.better + c.worse + c.tie
      return `${pct((c.better + c.tie / 2) / n)} (${n}) k${c.kills}`
    }).join(' | ') + ' |')
  }
  out.push('')
  return out.join('\n')
}

function writeLeague (rounds = loadRounds()) {
  const tags = [...new Set(rounds.map(r => r.tag))]
  const all = buildLeague(rounds)
  const byTag = Object.fromEntries(tags.map(t => [t, buildLeague(rounds.filter(r => r.tag === t))]))
  const md = ['# PvP league', '', `Generated ${new Date().toISOString()} from results/pvp/rounds.jsonl by src/pvp/league.js.`, '',
    renderLeague(all, 'All rounds'), ...tags.slice().reverse().map(t => renderLeague(byTag[t], `Tag ${t}`))].join('\n')
  fs.mkdirSync(RESULTS, { recursive: true })
  fs.writeFileSync(path.join(RESULTS, 'league.md'), md)
  fs.writeFileSync(path.join(RESULTS, 'league.json'), JSON.stringify({ generated: new Date().toISOString(), all, byTag }, null, 1))
  return { all, byTag }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  const tagArg = args.includes('--tag') ? args[args.indexOf('--tag') + 1].split(',') : null
  const rounds = loadRounds()
  writeLeague(rounds)
  const shown = tagArg ? rounds.filter(r => tagArg.includes(r.tag)) : rounds
  console.log(renderLeague(buildLeague(shown), tagArg ? `Tags ${tagArg.join(', ')}` : 'All rounds'))
}

module.exports = { loadRounds, buildLeague, renderLeague, writeLeague, RESULTS, ROUNDS_FILE }
