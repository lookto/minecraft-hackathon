# Minecraft hackathon bots

## Competition day

```
npm install          # once
npm run final:build  # challenge 1: Sith_Lord builds the large Sith temple in the lookto plot
npm run final:fight  # challenge 2: lookto_behind_u joins the PvP server and waits for `start`
```

| | Build | Fight |
|---|---|---|
| Server | `flat.oforge.com:25566` | `minecraft.oforge.com:25565` |
| Bot name | `Sith_Lord` | `lookto_behind_u` |
| What it does | Plot X 176..303, Z -64..63, ground y -61. Every block placed by hand, about 6.5 minutes, recites the Sith Code in chat. | Stands still until somebody writes `start` in chat. Then the preparation runs: it runs off and gears up hidden, and it attacks no player (it moves away from them). Fighting is allowed from `tu es` on: it hits back when attacked, and it hunts once it has an iron sword and a shield, or 10 minutes after `tu es`. If `tu es` comes before `start`, both begin at once. |
| Controls | `--clear` is included: it empties the plot with `/fill` first if the bot has permission, otherwise it logs one line and builds anyway. Run the command again to resume or repair. `npm run final:unbuild` removes the temple by hand. | `!reset lookto` in chat: the bot drops everything, rejoins and waits for `start` again. After a death it stays out until reset. It announces in chat: each kill, its own death and who did it, and a call for help at 3 hearts or less (`-- --quiet` turns that off). Ctrl-C quits. |

Add options after `--`, e.g. `npm run final:build -- --rate 20` if the server kicks the bot for
placing too fast, or `npm run final:build -- --silent` to build without the chant.

Two [mineflayer](https://github.com/PrismarineJS/mineflayer) bots:

| Challenge | Start | Code |
|---|---|---|
| 1. Creative build (Sith citadel) | `npm run build -- --from x,y,z --to x,y,z` | `src/build/` |
| 2. Last bot standing PvP | `npm run pvp` | `src/pvp/` |

## Connecting

Both bots read the same env vars:

| Var | Default | |
|---|---|---|
| `MC_HOST` / `MC_PORT` | `localhost` / `25565` | |
| `MC_USERNAME` | `Sith_Lord` / `lookto_behind_u` | |
| `MC_AUTH` | `offline` | `microsoft` for online-mode servers |
| `MC_VERSION` | auto-detect | mineflayer supports up to 26.1 |

Local test servers (offline mode, 26.1, nobody is op), started with `npm run server`:

- `mc` on port 25565: survival world for PvP
- `mc-creative` on port 25566: flat creative world for building (see Builder below)

Console via `docker exec -i mc rcon-cli` (or `mc-creative`).

## Builder

One bot in creative mode builds a Sith citadel for a 128x128 plot: a dark stepped temple on
scorched ground with a red cleft of light in its front, an avenue between molten channels and
hooded statues holding red blades, obelisks with red beacon beams, red crystals, and a black
inverted pyramid hanging on chains over the roof. The inside is made to be walked through: crypt,
great hall, throne hall with galleries, and around them an armoury, prison, kyber forge, duelling
arena, holocron archive, meditation chamber, council chamber and more, up to the sanctum under
the monolith. Every room, terrace and the roof is reached by stairs, without jumping.
It is built tier by tier (1 temple shell, all stairs and the main axis from the portal to the
throne; 2 room walls, crypt, grounds, statues, obelisks, monolith; 3 furniture, lamps, banners
and other details), so it looks finished whenever the time runs out. Every
block is placed by hand: the bot uses no commands and needs no op. It must already be in creative
mode, otherwise it logs an error and stops.

```
npm run build -- --from x,y,z --to x,y,z [--size medium] [--minutes 30] [--rate 20]
                 [--design sith] [--lava] [--seed 7] [--names Sith_Lord]
                 [--clear [--clear-top y] [--clear-ground grass_block]]
```

| Option | |
|---|---|
| `--from`, `--to` | the two corners of the area the bot may build in (128x128, flat, empty). y = y of the ground surface block. The build is centred in the area; nothing is ever placed outside it. If the design does not fit, the program says so and exits. |
| `--size` | `small`, `medium` (default), `large`: about 43,000 / 72,000 / 106,000 blocks. The citadel always covers 123x123 blocks; the sizes differ in the size and height of the temple (4 / 5 / 6 storeys), the number of rooms, the curtain wall around the plot (medium and large) and the amount of detail. |
| `--minutes` | time budget. The last 10% is kept for a repair pass, and a tier that cannot finish in time is not started. Without it the bot builds until everything is done. |
| `--rate` | cap on blocks per second (default: no cap). This is the knob to turn down if the real server kicks the bot; at 20 or below the bot also looks and swings like a human player. |
| `--chant-every`, `--silent` | while building, the bot says its design's chant in chat, one line every N seconds (default 20); the Sith temple recites the Sith Code. `--silent` turns it off. Plain chat, not a command. |
| `--lava` | real lava in the avenue channels and the forge (the bot pours it from buckets, after the basin is closed; nothing flammable is placed within 4 blocks). Default: glowing glass over a light, which looks similar and cannot burn or hurt anyone. |
| `--design` | `sith` (default), `olympus` (Mount Olympus: a terraced marble mountain with the temple of Zeus and a 22 block Zeus on the summit, shrines of the gods on the terraces, the Underworld and a real labyrinth inside the rock, a harbour with a trireme; about 53,000 / 83,000 / 119,000 blocks), `nexus` (the earlier science-fiction landmark) or `castle`, the earlier fairy-tale castle on a hill (83x85 / 124x127 / 145x147 blocks, so only `small` and `medium` fit a 128x128 plot; `--sparse-water` halves the buckets for its moat) |
| `--seed` | changes the random details (cracks in the ground, crystals, wall textures, furniture) |
| `--names` | the user name (default `MC_USERNAME` or `Sith_Lord`) |
| `--clear` | off by default. Before building, the bot empties the area with `/fill ... air` commands (boxes of at most 32x32x32, from the ground surface + 1 up to `--clear-top`), flying over each box so its chunks are loaded, and reads the world back to confirm. Needs op. Without permission it logs one line and builds anyway. This is the only command the bot ever sends. A run with `--clear` wipes an earlier attempt, so leave it off to resume. |
| `--clear-top` | highest y that `--clear` empties (default: ground + 130) |
| `--clear-ground` | with `--clear`: also reset the surface layer (the y of `--from`) to this block, e.g. `grass_block`, for a plot whose floor was dug up |
| `--selftest-freeze` | test switch: after this many seconds the bot's packets are dropped as if its connection hung, to watch the watchdog recover |

Several bots in one process still work (`--bots 4`, or several `--names`); one builder is the default.

Example on the local creative server (ground surface at y -61):

```
MC_PORT=25566 npm run build -- --from 100,-61,-300 --to 227,-61,-173 --minutes 30
MC_PORT=25566 npm run verify -- --from 100,-61,-300 --to 227,-61,-173
```

How it works (`src/build/`):

- `index.js` reads the options, places the design in the area and starts the bot.
- `sith.js` (or `olympus.js`, `nexus.js`, or `castle.js` with `terrain.js`) generates the blueprint; `designs.js` lists the designs.
- `walk.js` simulates a player walking through a blueprint (used by the preview check and by `sith.js` to place lamps where it is dark).
- `scheduler.js` cuts the blueprint into work units (8x8 columns x 8 layers x tier) and hands
  each free bot the nearest unit whose lower units are finished and that touches the ground or
  a finished unit (floors and roofs grow outward from their walls), keeping the bots apart.
  Order inside a tier: normal blocks, then hanging chains and lanterns (top-down), then `late`
  details, then water, then lava. Blocks that cannot be placed yet are retried later and given
  up (and counted) after several tries.
- `placer.js` is the per-bot placement engine (fly there, place, dig or pour water, read back).
- Progress is logged every 15 seconds: blocks per tier, blocks per second, ETA.
- A bot that is kicked gives its unit back, reconnects and continues; the others keep building.
- Stuck handling: if the server keeps throwing the bot back, or it is walled in deeper than a
  flight hop can pass, the placer hops up, side-steps or digs a shaft upward, puts the dug blocks
  back and carries on. A watchdog in `index.js` runs the same recovery when nothing has landed for
  20 s although work is queued, reconnects the bot after another 20 s, and after that gives up
  the unit the bot was working on and moves on (the repair pass tries it again). All of it is
  logged with `[stuck]`. `MC_PORT=25566 node src/build/stuck-test.js x y z` shows it with two bots.
- Blocks that cannot be placed are retried with growing pauses and given up after three fruitless
  visits or 6 s per unit; the log has one summary line per cause at the end of each tier.
- Blocks that are already right are skipped, so running the same command again after a crash
  resumes the build. Ctrl-C quits all bots cleanly.

`npm run verify -- --from ... --to ... [same --design/--size/--seed]` joins as one bot
(`Verifier`), flies over the build and compares every blueprint entry with the world, including
stair facing and slab halves. It prints totals per tier and the first 30 mismatches and exits
with code 1 if more than 1% is wrong.

`npm run preview -- [small|medium|large] [--design sith|olympus|nexus|castle] [--check] [--views top,south,east,north,west] [--plan y,y] [--patterns] [--lava]`
prints block counts, time estimates and ASCII views without a server. `--plan 5,13` prints floor
plans (the slice at those levels, with the cells a player can reach). `--patterns` lists every
block + state combination the design uses. `--check` validates the blueprint: block names and
states, face connectivity in building order, beacons, water and lava, supports of lanterns,
torches and banners, and a walk simulation (every room, terrace and the roof must be reachable
from the plot edge with stairs and slabs only; share of the floor reached; light on the floors).

## PvP

One bot = one **variant** (a tactic, `src/pvp/variants/<name>.js`) driven by a shared decision
loop, on top of a **skill library**. Variants fight each other in local tournaments
(`src/pvp/arena.js`) and the results accumulate in a league table.

```
npm run pvp -- [--variant sword_rush] [--params '{"chaseRange":64}'] [--name lookto_behind_u]
node src/pvp/run.js --list          # the variants with their parameters
```

The default variant is `DEFAULT_VARIANT` in `src/pvp/run.js` (or env `PVP_VARIANT`).
`--start chat` waits for "go" in chat. `ALLIES=name1,name2` are never attacked. Death is final:
the process exits when the bot dies.

| File | |
|---|---|
| `src/pvp/run.js` | starts one bot: connection, start signal, milestones, death, status lines |
| `src/pvp/brain.js` | the loop: calls the variant's `tick()` four times a second, starts and cancels jobs |
| `src/pvp/skills/` | how to do things (index and conventions at the top of `skills/index.js`) |
| `src/pvp/variants/` | what to do: one file per tactic, 30-100 lines |
| `src/pvp/arena.js` | rounds and tournaments on the arena servers |
| `src/pvp/league.js` | league table and head-to-head from all recorded rounds |

### Writing a variant

Copy `src/pvp/variants/runner.js`. A variant exports `{ name, description, params, create }`.
`create(bot, S, ctx)` returns `{ tick() }`. `tick()` is synchronous, looks at the world through
the skills (`S.enemies()`, `S.me()`, `S.hasStoneSword()` ...) and returns an intent, a named job:

```js
tick () {
  const enemy = ctx.target()                       // nearest enemy, sticky while fighting
  if (enemy && S.hasStoneSword()) return ctx.do.fight(enemy.entity, { crits: true })
  if (enemy && enemy.distance < 14) return ctx.do.flee(enemy.entity, { distance: 40 })
  return ctx.do.survive()                          // eat, monsters, creepers
      || ctx.do.job('gear', token => S.gearStone(token))
}
```

The loop keeps a job running while `tick()` returns the same name, and cancels it when the name
changes (details at the top of `brain.js`). Numbers belong in `params` at the top of the file:
they can be overridden per run (`--params`), so one variant with different numbers gives several
league entries. Files starting with `_` are not listed as variants.

### Tournaments

Six survival servers `arena1..arena6` (ports 25571-25576, `docker compose --profile arena up -d`)
are driven through rcon. A round: all bots are put on one fresh spot of land, state is reset,
everybody starts on "go", the last one alive wins. After `--cap-minutes` (default 12) the
survivors share the remaining places.

```
node src/pvp/arena.js --entries runner,hider,'far=runner:{"runDistance":300}' --rounds 12 --tag gen2
     [--fillers fists,sword_rush] [--bots-per-round 6] [--candidates-per-round 4]
     [--arenas 1,2,3,4,5,6] [--cap-minutes 12] [--time 1000] [--kit stone_sword,shield]
node src/pvp/league.js [--tag gen2]      # table again, from everything recorded
```

`--entries` are the candidates, `[label=]variant[:{json params}]`; `--fillers` fill each round up
with baseline bots (the crowd). All options are explained at the top of `arena.js`. Results:

- `results/pvp/rounds.jsonl`: one line per round (placement, survival time, cause of death and
  killer from the server log, kills, damage dealt/taken, time of each first item, gear at the end).
  Appended by every run, so later generations are compared with earlier ones.
- `results/pvp/league.md` / `league.json`: table over all rounds and per `--tag`.
- `results/pvp/rounds/<id>/`: every bot's full log and the server log of that round (not in git).

Duels with given gear, to test fight options without the gear-up lottery:

```
node src/pvp/arena.js --entries 'crit=fists:{"fight":{"crits":true}}',plain=fists --fillers none \
     --bots-per-round 2 --kit stone_sword --cap-minutes 2 --rounds 12 --tag duel-crits
```
