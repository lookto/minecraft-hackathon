// Challenge 2: last-bot-standing PvP bot. `npm run pvp` starts the competition entry; everything
// lives in run.js (one bot), brain.js (decision loop), skills/ (how to do things),
// variants/ (tactics) and arena.js (local tournaments). See the PvP section of the README.
//
//   npm run pvp -- [--variant <name>] [--params '<json>'] [--name BotName]
//
// This file only supervises run.js so the bot can be reset from chat:
//   "start"          in chat -> the preparation begins: run, gear up, attack no player
//   "tu es"          in chat -> fighting is allowed (also starts the round if "start" was missed)
//   "!reset lookto"  in chat -> the bot drops everything, rejoins and waits for "start" again
// After a death the bot stays out (connected, not respawned, doing nothing) until it is reset.
const { spawn } = require('child_process')
const path = require('path')

const RESET = 75 // run.js exit code: reset requested in chat
const DIED = 76 // run.js exit code: died in a round

function start (dead) {
  const child = spawn(process.execPath, [path.join(__dirname, 'run.js'), ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, PVP_MAIN: '1', PVP_SUPERVISED: '1', PVP_DEAD: dead ? '1' : '' }
  })
  const stop = () => child.kill('SIGTERM')
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  child.on('exit', code => {
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
    if (code === RESET) { console.log('[pvp] reset: rejoining, waiting for the start phrase'); setTimeout(() => start(false), 1500) } else if (code === DIED) { console.log('[pvp] out of this round, waiting for a reset'); setTimeout(() => start(true), 1500) } else process.exit(code ?? 0)
  })
}

start(false)
