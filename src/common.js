// Shared connection + small helpers for both bots.
// Everything is configured through env vars so the same code runs against the
// local test server and the hackathon server:
//   MC_HOST (localhost)  MC_PORT (25565)  MC_USERNAME  MC_VERSION (auto-detect)
//   MC_AUTH (offline | microsoft)
const mineflayer = require('mineflayer')

// opts.username   fixed name, ignores MC_USERNAME (needed when one process runs several bots)
// opts.exitOnEnd  false = do not exit the process on disconnect (the caller reconnects)
// opts.respawn    false = stay dead after dying (the caller calls bot.respawn() itself)
function createBot (defaultName, opts = {}) {
  const bot = mineflayer.createBot({
    host: process.env.MC_HOST || 'localhost',
    port: Number(process.env.MC_PORT || 25565),
    username: opts.username || process.env.MC_USERNAME || defaultName,
    auth: process.env.MC_AUTH || 'offline',
    version: process.env.MC_VERSION || false,
    respawn: opts.respawn !== false
  })
  bot.on('kicked', reason => console.log('[kicked]', JSON.stringify(reason)))
  bot.on('error', err => console.log('[error]', err.message))
  bot.on('end', reason => {
    console.log('[disconnected]', bot.username || opts.username || defaultName, reason)
    if (opts.exitOnEnd !== false) process.exit(0)
  })
  return bot
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Rejects with Error('timeout: <label>') if the promise takes longer than ms.
function withTimeout (promise, ms, label = 'operation') {
  let timer
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout: ${label}`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

// Deterministic RNG so a build looks the same on every run with the same seed.
function mulberry32 (seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

module.exports = { createBot, sleep, withTimeout, mulberry32 }
