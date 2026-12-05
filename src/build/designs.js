// The designs the builder knows. Each is a function ({ size, seed, ... }) -> Blueprint.
const { sith, SIZES: SITH_SIZES } = require('./sith')
const { nexus, SIZES: NEXUS_SIZES } = require('./nexus')
const { castle, SIZES: CASTLE_SIZES } = require('./castle')
const { olympus, SIZES: OLYMPUS_SIZES } = require('./olympus')

module.exports = {
  designs: { sith, olympus, nexus, castle },
  sizes: { sith: SITH_SIZES, olympus: OLYMPUS_SIZES, nexus: NEXUS_SIZES, castle: CASTLE_SIZES },
  DEFAULT: 'sith',
  // Lines the builder says in chat while it works, one after the other, in a loop
  // (plain chat, never a command). --silent turns it off.
  chants: {
    sith: [
      'Peace is a lie, there is only passion.',
      'Through passion, I gain strength.',
      'Through strength, I gain power.',
      'Through power, I gain victory.',
      'Through victory, my chains are broken.',
      'The Force shall free me.'
    ]
  }
}
